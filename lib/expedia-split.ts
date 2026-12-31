// THE EXPEDIA FEE SPLIT — reading, writing and the log. The rules are lib/expedia-split-rules.ts; the page is
// /owner-audit/expedia-split (components/ExpediaSplit.tsx); the route is app/api/expedia-split.
//
// Jon, 2026-12-16: "Build the Expedia fee split into Lighthouse, then let's test and audit."
//
// THE LIST comes from the reservation mirror (guesty_reservations.raw.money). NOTHING WRITES until a person
// with edit access on Statement review presses Split and says yes. Then, for that one booking:
//   1. the booking is read LIVE from Guesty (GET /reservations/{id}) and planned again; if the plan differs from
//      the one the person saw, or it is not paid, nothing is written;
//   2. steps 2-4, in order: POST /invoice-items/reservation/{id} (Revenue Fee), POST /invoice-items/reservation/{id}
//      (Cleaning fee), POST /price-adjustments/manual-total-amount (Service by -Service);
//   3. read live again: the three fee lines must be what the plan said, or it stops before any tax moves;
//   4. steps 5-6 against the lines Guesty actually made: POST /price-adjustments/manual-total-amount per tax
//      line (or POST /invoice-items with a tax type, when settings say 'add-line');
//   5. read live again and verify: balance 0, folio total = paid, every line as planned. A failure stops there
//      and the page shows exactly what is on the folio. Nothing tries to repair it.
// Every Guesty call is logged (who, booking, the body, Guesty's answer, before/after) in app_settings
// `expedia_split_log` and in the admin activity log.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { guestyGet, guestyWrite, pullReservationsByIds } from './guesty'
import { getSettingFresh, setSetting } from './app-settings'
import { rollupBuilding } from './optimize-score'
import { logAdmin } from './activity'
import {
  SPLIT_SETTINGS_KEY, SPLIT_LOG_KEY, LOG_MAX, cleanSettings, planSplit, planRepair, REPAIR_ALLOW, taxBody, checkFees, verifyFolio, auditSplit, wasSplit,
  splitByOf, proposeCleaning, typeKey, lineOf, folioTotal, isSplit, cents,
  type SplitSettings, type SplitInput, type Plan, type Refusal, type AuditRow, type FeeProposal, type Line, type RepairPlan,
} from './expedia-split-rules'
import { EXPECTED_FEES_KEY, cleanExpected, sheetFee, unitType, feeCheck, type FeeCheck } from './expedia-fee-check-rules'

const str = (v: any) => (v == null ? '' : String(v)).trim()
const EXP_OR = 'source.ilike.%expedia%,source.ilike.%hotels%,source.ilike.%orbitz%,source.ilike.%travelocity%,source.ilike.%egencia%,source.ilike.%ebookers%,source.ilike.%wotif%'
const LIVE_STATUS = ['confirmed', 'checked_in', 'checked_out', 'closed']
const RES_FIELDS = encodeURIComponent('confirmationCode status source listingId checkIn checkInDateLocalized money')

export async function getSplitSettings(): Promise<SplitSettings> {
  return cleanSettings(await getSettingFresh<any>(SPLIT_SETTINGS_KEY, null))
}
export async function saveSplitSettings(patch: Partial<SplitSettings>, by: string): Promise<{ ok: boolean; error?: string; settings?: SplitSettings }> {
  const cur = await getSplitSettings()
  const next = cleanSettings({ ...cur, ...patch, cleaning: patch.cleaning ? patch.cleaning : cur.cleaning })
  const r = await setSetting(SPLIT_SETTINGS_KEY, next, by)
  return r.ok ? { ok: true, settings: next } : { ok: false, error: r.error }
}

// ─── THE MIRROR ─────────────────────────────────────────────────────────────────────────────────

export type Row = SplitInput & { unit: string; guest: string; listingId: string; splitBy: string | null }

async function listingMap(): Promise<Map<string, { building: string; bedrooms: number | null; unit: string; fee: number | null }>> {
  const sb = supabaseAdmin()
  const { rows } = await pageRows<any>((a, b) => sb.from('guesty_listings').select('id, building, nickname, title, bedrooms, fee:raw->prices->cleaningFee').order('id').range(a, b))
  const m = new Map<string, { building: string; bedrooms: number | null; unit: string; fee: number | null }>()
  for (const l of rows) {
    const unit = str(l.nickname) || str(l.title)
    m.set(str(l.id), { building: rollupBuilding(l.building, unit), bedrooms: l.bedrooms == null ? null : Number(l.bedrooms), unit, fee: l.fee == null || !Number.isFinite(Number(l.fee)) ? null : Number(l.fee) })
  }
  return m
}

/** Expedia bookings that carry a Service line, from the mirror. `split`: only those already split / not split. */
async function readRows(o: { from?: string; to?: string; split?: boolean } = {}): Promise<{ rows: Row[]; truncated: boolean }> {
  const sb = supabaseAdmin()
  const lm = await listingMap()
  const { rows, truncated } = await pageRows<any>((a, b) => {
    let q = sb.from('guesty_reservations')
      .select('id, confirmation_code, listing_id, source, status, check_in, guest_name, money:raw->money')
      .or(EXP_OR).in('status', LIVE_STATUS)
      .filter('raw->money->invoiceItems', 'cs', JSON.stringify([{ secondIdentifier: 'SERVICE' }]))
    if (o.from) q = q.gte('check_in', o.from)
    if (o.to) q = q.lte('check_in', o.to)
    return q.order('check_in', { ascending: false }).order('id').range(a, b)
  }, 8)
  const out: Row[] = []
  for (const r of rows) {
    const items = Array.isArray(r.money?.invoiceItems) ? r.money.invoiceItems : []
    if (o.split != null && isSplit(items) !== o.split) continue
    const l = lm.get(str(r.listing_id))
    out.push({
      id: str(r.id), code: str(r.confirmation_code), source: str(r.source), status: str(r.status), checkIn: str(r.check_in).slice(0, 10),
      building: l?.building || 'Unassigned', bedrooms: l?.bedrooms ?? null, unit: l?.unit || '', guest: str(r.guest_name), listingId: str(r.listing_id), guestyCleaningFee: l?.fee ?? null,
      money: r.money || {}, splitBy: splitByOf(items),
    })
  }
  return { rows: out, truncated }
}

const lineView = (ls: Line[]) => ls.map(l => ({ title: l.title, normalType: l.normalType, origin: l.origin, amount: l.amount }))

export type QueueRow = {
  id: string; code: string; unit: string; building: string; guest: string; checkIn: string; unitType: string
  paid: number; service: number
  plan: Plan | null; blocked: Refusal | null
  /** The cleaning-fee check against the team's fee sheet and the unit's earlier splits. A flag only. */
  fee: FeeCheck | null
}

/** Each listing's cleaning fees on its split Expedia bookings, newest check-in first. */
async function splitHistory(): Promise<Map<string, number[]>> {
  const { rows } = await readRows({ split: true })
  const m = new Map<string, number[]>()
  for (const r of rows) {
    const cf = cents(((r.money?.invoiceItems || []) as any[]).map(lineOf).filter((l: Line) => l.normalType === 'CF' && !l.isTax).reduce((t: number, l: Line) => t + l.amount, 0))
    if (!(cf > 0) || !r.listingId) continue
    const a = m.get(r.listingId) || []
    a.push(cf)
    m.set(r.listingId, a)
  }
  return m
}

/** Paid Expedia bookings that still need the split (and the ones blocked, with why). Newest check-in first. */
export async function splitQueue(o: { month?: string; building?: string } = {}): Promise<{ rows: QueueRow[]; unpaid: number; truncated: boolean; settings: SplitSettings; buildings: string[] }> {
  const settings = await getSplitSettings()
  const range = /^\d{4}-\d{2}$/.test(o.month || '') ? { from: o.month + '-01', to: o.month + '-31' } : {}
  const [{ rows, truncated }, history, expected] = await Promise.all([
    readRows({ ...range, split: false }),
    splitHistory().catch(() => new Map<string, number[]>()),
    getSettingFresh<any>(EXPECTED_FEES_KEY, null).then(cleanExpected),
  ])
  const out: QueueRow[] = []
  let unpaid = 0
  const buildings = new Set<string>()
  for (const r of rows) {
    const p = planSplit(r, settings)
    if (!p.ok && (p.code === 'no_service' || p.code === 'already_split' || p.code === 'not_expedia' || p.code === 'not_confirmed')) continue
    if (!p.ok && p.code === 'not_paid') { unpaid++; continue }
    buildings.add(r.building)
    if (o.building && r.building !== o.building) continue
    const ls: Line[] = (r.money?.invoiceItems || []).map(lineOf)
    out.push({
      id: r.id, code: r.code, unit: r.unit, building: r.building, guest: r.guest, checkIn: r.checkIn, unitType: typeKey(r.building, r.bedrooms),
      paid: cents(Number(r.money?.totalPaid) || 0), service: cents(ls.filter((l: Line) => l.secondIdentifier === 'SERVICE').reduce((t: number, l: Line) => t + l.amount, 0)),
      plan: p.ok ? p : null, blocked: p.ok ? null : p,
      fee: p.ok ? feeCheck(p.cleaning, sheetFee(expected, r.building, unitType(r.bedrooms, r.unit)), history.get(r.listingId) || []) : null,
    })
  }
  return { rows: out, unpaid, truncated, settings, buildings: Array.from(buildings).sort() }
}

/** Every Expedia booking already split (by Bernadette or Lighthouse), checked against the rules. */
export async function splitAudit(o: { month?: string; building?: string } = {}): Promise<{ rows: (AuditRow & { unit: string; building: string })[]; truncated: boolean }> {
  const settings = await getSplitSettings()
  const range = /^\d{4}-\d{2}$/.test(o.month || '') ? { from: o.month + '-01', to: o.month + '-31' } : {}
  const { rows, truncated } = await readRows({ ...range, split: true })
  const lighthouse = new Set((await readLog()).filter(e => e.status === 'done').map(e => e.reservationId))
  const out: (AuditRow & { unit: string; building: string })[] = []
  for (const r of rows) {
    if (!wasSplit(r)) continue
    if (o.building && r.building !== o.building) continue
    const a = auditSplit({ ...r, splitBy: lighthouse.has(r.id) ? 'Lighthouse' : r.splitBy }, settings)
    out.push({ ...a, unit: r.unit, building: r.building })
  }
  return { rows: out, truncated }
}

/** The proposed cleaning-fee table from Bernadette's past splits, with the listing's Guesty fee beside it. */
export async function cleaningProposals(): Promise<FeeProposal[]> {
  const sb = supabaseAdmin()
  const lm = await listingMap()
  const { rows } = await pageRows<any>((a, b) => sb.from('guesty_reservations')
    .select('id, listing_id, check_in, inv:raw->money->invoiceItems')
    .or(EXP_OR).not('status', 'in', '(canceled,cancelled,inquiry,declined,expired)')
    .filter('raw->money->invoiceItems', 'cs', JSON.stringify([{ title: 'Revenue Fee' }]))
    .order('id').range(a, b), 10)
  const samples: { building: string; bedrooms: number | null; cleaning: number; checkIn: string }[] = []
  for (const r of rows) {
    const ls: Line[] = (Array.isArray(r.inv) ? r.inv : []).map(lineOf)
    const cf = ls.filter((l: Line) => l.normalType === 'CF').reduce((t: number, l: Line) => t + l.amount, 0)
    if (!(cf > 0)) continue
    const l = lm.get(str(r.listing_id))
    samples.push({ building: l?.building || 'Unassigned', bedrooms: l?.bedrooms ?? null, cleaning: cents(cf), checkIn: str(r.check_in).slice(0, 10) })
  }
  const fees: Record<string, number[]> = {}
  for (const l of Array.from(lm.values())) if (l.fee != null) (fees[typeKey(l.building, l.bedrooms)] = fees[typeKey(l.building, l.bedrooms)] || []).push(l.fee)
  const mode: Record<string, number> = {}
  for (const k of Object.keys(fees)) {
    const c = new Map<number, number>(); for (const f of fees[k]) c.set(f, (c.get(f) || 0) + 1)
    mode[k] = Array.from(c.entries()).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]
  }
  return proposeCleaning(samples, mode)
}

// ─── THE LOG ────────────────────────────────────────────────────────────────────────────────────

export type LogOp = { step: number; label: string; method: 'POST'; path: string; body: any; ok: boolean; status: string; at: string }
export type LogEntry = {
  at: string; by: string; reservationId: string; code: string
  status: 'done' | 'refused' | 'stopped'
  reason: string | null
  plan: { revenueFee: number; cleaning: number; service: number; plug: number; totalPaid: number; check?: Plan['check'] } | null
  before: ReturnType<typeof lineView> | null
  after: ReturnType<typeof lineView> | null
  balanceAfter: number | null
  ops: LogOp[]
  /** GET /price-adjustments/adjustable-line-items/{id}, first part, kept so the shape Guesty returns is on record. */
  adjustable?: string | null
}
export async function readLog(): Promise<LogEntry[]> {
  const v = await getSettingFresh<any>(SPLIT_LOG_KEY, null)
  return Array.isArray(v?.entries) ? v.entries : []
}
async function writeLog(e: LogEntry): Promise<void> {
  // Read-modify-write on the fresh value (lib/app-settings getSettingFresh), newest first, capped.
  const cur = await readLog()
  await setSetting(SPLIT_LOG_KEY, { entries: [e].concat(cur).slice(0, LOG_MAX) }, e.by)
  await logAdmin({ email: e.by, area: 'guesty', action: 'expedia-split-' + e.status, target: e.reservationId, detail: { code: e.code, reason: e.reason, plan: e.plan, ops: e.ops.map(o => ({ step: o.step, label: o.label, ok: o.ok, status: o.status })), balanceAfter: e.balanceAfter } }).catch(() => {})
}

// ─── THE SPLIT ──────────────────────────────────────────────────────────────────────────────────

async function readLive(id: string, building: string, bedrooms: number | null): Promise<SplitInput & { raw: any }> {
  const r: any = await guestyGet('/reservations/' + encodeURIComponent(id) + '?fields=' + RES_FIELDS)
  if (!r || !str(r._id || r.id)) throw new Error('Guesty did not return the booking')
  const checkIn = str(r.checkInDateLocalized) || str(r.checkIn).slice(0, 10)
  return { id, code: str(r.confirmationCode), source: str(r.source), status: str(r.status), checkIn, building, bedrooms, money: r.money || {}, raw: r }
}

/** The listing's cleaning fee as Guesty has it now (Jon, 2026-12-16: "pull the data from Guesty each time"). Null when unread. */
async function liveListingFee(listingId: string): Promise<number | null> {
  if (!listingId) return null
  try {
    const l: any = await guestyGet('/listings/' + encodeURIComponent(listingId) + '?fields=' + encodeURIComponent('prices'))
    const n = Number(l?.prices?.cleaningFee)
    return Number.isFinite(n) ? n : null
  } catch { return null }
}

/**
 * REPAIR, DRY RUN ONLY (2026-12-23): what it takes to bring an already-split folio to the net rule, read live from
 * Guesty. Writes nothing. runRepair below writes, only for ids in REPAIR_ALLOW.
 */
export async function repairDryRun(id: string): Promise<{ ok: boolean; reason?: string; plan?: RepairPlan; liveAllowed: boolean }> {
  const liveAllowed = REPAIR_ALLOW.indexOf(id) >= 0
  if (!/^[a-f0-9]{24}$/.test(id)) return { ok: false, reason: 'not a Guesty reservation id', liveAllowed: false }
  const settings = await getSplitSettings()
  let live: SplitInput & { raw: any }
  try { live = await readLive(id, 'Unassigned', null) } catch (e: any) { return { ok: false, reason: 'could not read the booking from Guesty: ' + str(e?.message).slice(0, 200), liveAllowed } }
  const plan = planRepair(live, settings)
  return plan.ok ? { ok: true, plan, liveAllowed } : { ok: false, reason: plan.reason, liveAllowed }
}

/**
 * THE LIVE REPAIR (Jon, 2026-12-23, on 84ZI0: "Go ahead and adjust this folio"). Only for ids in REPAIR_ALLOW.
 * `fingerprint` is the dry run the person saw; the live folio must still match it. The folio before is saved on the
 * log first. Two passes, each planned against the live folio: (1) the Revenue Fee and Cleaning fee lines, then a
 * re-read; (2) whatever the re-read still needs (automatic taxes to $0, the Tourism Tax to what makes the folio equal
 * what was paid). Then a re-read that must show nothing left to change, the same total paid, and balance $0.
 * Any refusal from Guesty stops at once; nothing further is sent.
 */
export async function runRepair(id: string, fingerprint: string, by: string, resume = false): Promise<SplitResult> {
  const now = () => new Date().toISOString()
  const entry: LogEntry = { at: now(), by, reservationId: id, code: '', status: 'refused', reason: null, plan: null, before: null, after: null, balanceAfter: null, ops: [] }
  const finish = async (status: LogEntry['status'], reason: string | null, live?: any): Promise<SplitResult> => {
    entry.status = status; entry.reason = reason ? 'repair: ' + reason : 'repair to the net rule'
    let folio: SplitResult['folio']
    if (live) {
      const ls: Line[] = (Array.isArray(live.invoiceItems) ? live.invoiceItems : []).map(lineOf)
      entry.after = lineView(ls); entry.balanceAfter = cents(Number(live.balanceDue) || 0)
      folio = { lines: entry.after, balanceDue: entry.balanceAfter, totalPaid: cents(Number(live.totalPaid) || 0), total: folioTotal(ls) }
    }
    await writeLog(entry)
    if (entry.ops.length) await pullReservationsByIds([id]).catch(() => 0)
    return { ok: status === 'done', status, reason, entry, folio }
  }
  if (!/^[a-f0-9]{24}$/.test(id)) return finish('refused', 'not a Guesty reservation id')
  if (REPAIR_ALLOW.indexOf(id) < 0) return finish('refused', 'the live repair is only open for the booking Jon named')
  const stops = (await readLog()).filter(e => e.reservationId === id && e.status === 'stopped')
  if (stops.length) {
    // RESUME (2026-12-23, 84ZI0): a person who has looked at the folio may resume a REPAIR that stopped. Only
    // repair stops qualify (never a split's); the fingerprint below still pins the folio they looked at.
    // Never resume over a run that may still be live (Vic, PR 614): an in-flight marker younger than 3 minutes
    // (maxDuration 120 s plus a margin) blocks.
    const live = stops.find(e => /in flight/.test(e.reason || '') && Date.now() - Date.parse(e.at) < 180_000)
    if (live) return finish('refused', 'a repair of this booking started at ' + live.at.slice(0, 16) + ' may still be running; wait 3 minutes and look again')
    if (!resume || stops.some(e => !/^repair/.test(e.reason || ''))) return finish('refused', 'an earlier change to this booking stopped (' + stops[0].at.slice(0, 16) + '); a person must check it in Guesty first')
    const ats = new Set(stops.map(e => e.at))
    const cur = await readLog()
    await setSetting(SPLIT_LOG_KEY, { entries: cur.map(e => e.reservationId === id && e.status === 'stopped' && ats.has(e.at) ? { ...e, status: 'refused' as const, reason: (e.reason || '') + ' [cleared to resume by ' + by + ' ' + entry.at.slice(0, 16) + ']' } : e) }, by)
  }
  const settings = await getSplitSettings()
  const read = async () => { try { return await readLive(id, 'Unassigned', null) } catch { return null } }

  const live = await read()
  if (!live) return finish('refused', 'could not read the booking from Guesty')
  entry.code = live.code
  entry.before = lineView((live.money.invoiceItems || []).map(lineOf))
  const p0 = planRepair(live, settings)
  if (!p0.ok) return finish('refused', p0.reason)
  entry.plan = { revenueFee: p0.revenueFee, cleaning: p0.cleaning, service: p0.service, plug: 0, totalPaid: p0.totalPaid }
  if (p0.fingerprint !== fingerprint) return finish('refused', 'the booking changed in Guesty since the dry run; run it again and look')
  if (p0.clean) return finish('refused', 'nothing to change: the folio is already on the net rule', live.money)

  // RUN LOCK (Vic, PR 613): a 'stopped' entry marked in flight goes on the log BEFORE any write, so a second click,
  // tab or person is refused by the prior-stop check above. A clean finish logs 'done' on top; if the run dies
  // half way, the in-flight entry stays and a person must check the folio before anyone runs it again.
  await writeLog({ ...entry, status: 'stopped', reason: 'repair: in flight (started ' + entry.at.slice(0, 16) + ' by ' + by + ')', ops: [] })
  const lock = (await readLog()).filter(e => e.reservationId === id && e.status === 'stopped')
  if (lock.length !== 1 || lock[0].at !== entry.at || lock[0].by !== by) return finish('refused', 'another repair of this booking started at the same time; a person checks it in Guesty')

  const write = async (step: number, label: string, body: any): Promise<boolean> => {
    const { path, ...rest } = body
    const op: LogOp = { step, label, method: 'POST', path, body: rest, ok: false, status: '', at: now() }
    entry.ops.push(op)
    try { await guestyWrite(path, rest); op.ok = true; op.status = 'ok'; return true }
    catch (e: any) { op.status = str(e?.message).slice(0, 400); return false }
  }
  // Pass 1: the two fee lines.
  let step = 1
  for (const c of p0.changes) {
    if (c.tax) continue
    if (!(await write(step++, c.line + ' ' + c.now.toFixed(2) + ' -> ' + c.target.toFixed(2), c.body))) return finish('stopped', 'Guesty refused ' + c.line + '; nothing further was changed', (await read())?.money)
  }
  // Guesty can take a few seconds to show an adjustment (84ZI0, 2026-12-23: the Cleaning fee read 147.85 right
  // after an accepted +2.15, and 150.00 seconds later). Re-read until the fee lines are as planned, up to ~10 s.
  let mid = await read()
  for (let i = 0; i < 4 && mid; i++) {
    const t = planRepair(mid, settings)
    if (t.ok && !t.changes.some(c => !c.tax)) break
    await new Promise(r => setTimeout(r, 2500))
    mid = await read()
  }
  if (!mid) return finish('stopped', 'could not read the booking back after the fee lines; check it in Guesty')
  const p1 = planRepair(mid, settings)
  if (!p1.ok) return finish('stopped', 'after the fee lines: ' + p1.reason, mid.money)
  if (p1.changes.some(c => !c.tax)) return finish('stopped', 'after the fee lines they are not as planned: ' + p1.changes.filter(c => !c.tax).map(c => c.line + ' reads ' + c.now.toFixed(2) + ', expected ' + c.target.toFixed(2)).join('; '), mid.money)
  // Pass 2: the taxes, against the folio Guesty actually holds now.
  for (const c of p1.changes) {
    if (Math.abs(c.delta) > settings.plugMax + 25 + 1e-9) return finish('stopped', c.line + ' would move by ' + c.delta.toFixed(2) + ', more than expected; a person should look', mid.money)
    if (!(await write(step++, c.line + ' (' + c.origin.toLowerCase() + ') ' + c.now.toFixed(2) + ' -> ' + c.target.toFixed(2), c.body))) return finish('stopped', 'Guesty refused ' + c.line + '; nothing further was changed', (await read())?.money)
  }
  let fin = await read()
  for (let i = 0; i < 4 && fin; i++) {
    const t = planRepair(fin, settings)
    if (t.ok && t.clean) break
    await new Promise(r => setTimeout(r, 2500))
    fin = await read()
  }
  if (!fin) return finish('stopped', 'could not read the booking back after the repair; check it in Guesty')
  const p2 = planRepair(fin, settings)
  const bal = cents(Number(fin.money?.balanceDue) || 0), paid = cents(Number(fin.money?.totalPaid) || 0)
  const problems: string[] = []
  if (!p2.ok) problems.push(p2.reason)
  else if (!p2.clean) problems.push('still to change: ' + p2.changes.map(c => c.line + ' ' + c.now.toFixed(2) + ' -> ' + c.target.toFixed(2)).join('; '))
  if (Math.abs(bal) > 0.005) problems.push('balance due is ' + bal.toFixed(2))
  if (Math.abs(paid - p0.totalPaid) > 0.005) problems.push('total paid moved to ' + paid.toFixed(2))
  if (problems.length) return finish('stopped', 'the folio does not match the net rule: ' + problems.join('; '), fin.money)
  const res = await finish('done', null, fin.money)
  await clearInFlight(id, entry.at)
  return res
}

/** After a clean repair, the in-flight marker becomes a plain record so it no longer reads as a stop. */
async function clearInFlight(id: string, at: string): Promise<void> {
  const cur = await readLog()
  const next = cur.map(e => e.reservationId === id && e.at === at && e.status === 'stopped' && /in flight/.test(e.reason || '') ? { ...e, status: 'refused' as const, reason: 'repair: in-flight marker, run finished' } : e)
  await setSetting(SPLIT_LOG_KEY, { entries: next }, 'lighthouse')
}

export type SplitResult = { ok: boolean; status: LogEntry['status']; reason: string | null; entry: LogEntry; folio?: { lines: ReturnType<typeof lineView>; balanceDue: number; totalPaid: number; total: number } }

/**
 * Split one booking. `fingerprint` is the plan the person saw; the live plan must match it.
 * Never runs twice on a booking whose last Lighthouse attempt stopped: that one needs a person.
 */
export async function runSplit(id: string, fingerprint: string, by: string): Promise<SplitResult> {
  const now = () => new Date().toISOString()
  const entry: LogEntry = { at: now(), by, reservationId: id, code: '', status: 'refused', reason: null, plan: null, before: null, after: null, balanceAfter: null, ops: [] }
  const finish = async (status: LogEntry['status'], reason: string | null, live?: any): Promise<SplitResult> => {
    entry.status = status; entry.reason = reason
    let folio: SplitResult['folio']
    if (live) {
      const ls: Line[] = (Array.isArray(live.invoiceItems) ? live.invoiceItems : []).map(lineOf)
      entry.after = lineView(ls); entry.balanceAfter = cents(Number(live.balanceDue) || 0)
      folio = { lines: entry.after, balanceDue: entry.balanceAfter, totalPaid: cents(Number(live.totalPaid) || 0), total: folioTotal(ls) }
    }
    await writeLog(entry)
    // Keep the mirror in step so the page and the statement desk see the change (the normal targeted re-pull).
    if (status !== 'refused') await pullReservationsByIds([id]).catch(() => 0)
    return { ok: status === 'done', status, reason, entry, folio }
  }

  if (!/^[a-f0-9]{24}$/.test(id)) return finish('refused', 'not a Guesty reservation id')
  const prior = (await readLog()).find(e => e.reservationId === id && (e.status === 'stopped' || e.status === 'done'))
  if (prior) return finish('refused', prior.status === 'done' ? 'Lighthouse already split this booking (' + prior.at.slice(0, 16) + ')' : 'an earlier split of this booking stopped (' + prior.at.slice(0, 16) + '); a person must check it in Guesty first')

  // The unit type from the mirror's listing (building + bedrooms do not live on the reservation).
  const { data: mr } = await supabaseAdmin().from('guesty_reservations').select('listing_id').eq('id', id).limit(1)
  const lm = await listingMap()
  const l = lm.get(str((mr || [])[0]?.listing_id))
  const settings = await getSplitSettings()

  let live: SplitInput & { raw: any }
  try { live = await readLive(id, l?.building || 'Unassigned', l?.bedrooms ?? null); live.guestyCleaningFee = await liveListingFee(str(live.raw?.listingId) || str((mr || [])[0]?.listing_id)) } catch (e: any) { return finish('refused', 'could not read the booking from Guesty: ' + str(e?.message).slice(0, 200)) }
  entry.code = live.code
  entry.before = lineView((live.money.invoiceItems || []).map(lineOf))
  const plan = planSplit(live, settings)
  if (!plan.ok) return finish('refused', plan.reason)
  entry.plan = { revenueFee: plan.revenueFee, cleaning: plan.cleaning, ...(plan.bookingFee ? { bookingFee: plan.bookingFee } : {}), service: plan.service, plug: plan.plug, totalPaid: plan.totalPaid, check: plan.check }
  if (plan.fingerprint !== fingerprint) return finish('refused', 'the booking changed in Guesty since the page was loaded; reload and look again')

  // Read-only: what Guesty offers to adjust on this booking, kept on the log so the shape is on record.
  try { const adj = await guestyGet('/price-adjustments/adjustable-line-items/' + encodeURIComponent(id)); entry.adjustable = JSON.stringify(adj).slice(0, 1500) } catch (e: any) { entry.adjustable = 'read failed: ' + str(e?.message).slice(0, 200) }

  const write = async (step: number, label: string, path: string, body: any): Promise<boolean> => {
    const op: LogOp = { step, label, method: 'POST', path, body, ok: false, status: '', at: now() }
    entry.ops.push(op)
    try { await guestyWrite(path, body); op.ok = true; op.status = 'ok'; return true }
    catch (e: any) { op.status = str(e?.message).slice(0, 400); return false }
  }
  const reread = async () => { try { return (await readLive(id, live.building, live.bedrooms)).money } catch { return null } }

  // Steps 2-4.
  for (const op of plan.ops) {
    if (op.kind === 'tax') continue
    if (!(await write(op.step, op.label, op.path, op.body))) return finish('stopped', 'Guesty refused step ' + op.step + ' (' + op.label + '); nothing further was changed', await reread())
  }
  const mid = await reread()
  if (!mid) return finish('stopped', 'could not read the booking back after steps 2-4; check it in Guesty')
  const feeProblems = checkFees(plan, mid.invoiceItems)
  if (feeProblems.length) return finish('stopped', 'after steps 2-4 the fees are not as planned: ' + feeProblems.join('; '), mid)

  // Steps 5-6, against the lines Guesty actually made.
  for (const op of plan.ops) {
    if (op.kind !== 'tax') continue
    const b = taxBody(op, id, plan.checkIn, mid.invoiceItems)
    if ('error' in b) return finish('stopped', 'step ' + op.step + ' (' + op.label + '): ' + b.error, mid)
    if (Math.abs(b.amount) < 0.005) continue
    if (!(await write(op.step, op.label, op.path, b.body))) return finish('stopped', 'Guesty refused step ' + op.step + ' (' + op.label + '); nothing further was changed', await reread())
  }

  const fin = await reread()
  if (!fin) return finish('stopped', 'could not read the booking back after the split; check it in Guesty')
  const v = verifyFolio(plan, fin)
  if (!v.ok) return finish('stopped', 'the folio does not match the plan: ' + v.problems.join('; '), fin)
  return finish('done', null, fin)
}
