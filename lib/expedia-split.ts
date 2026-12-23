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
  SPLIT_SETTINGS_KEY, SPLIT_LOG_KEY, LOG_MAX, cleanSettings, planSplit, planRepair, taxBody, checkFees, verifyFolio, auditSplit, wasSplit,
  splitByOf, proposeCleaning, typeKey, lineOf, folioTotal, isSplit, cents,
  type SplitSettings, type SplitInput, type Plan, type Refusal, type AuditRow, type FeeProposal, type Line, type RepairPlan,
} from './expedia-split-rules'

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
}

/** Paid Expedia bookings that still need the split (and the ones blocked, with why). Newest check-in first. */
export async function splitQueue(o: { month?: string; building?: string } = {}): Promise<{ rows: QueueRow[]; unpaid: number; truncated: boolean; settings: SplitSettings; buildings: string[] }> {
  const settings = await getSplitSettings()
  const range = /^\d{4}-\d{2}$/.test(o.month || '') ? { from: o.month + '-01', to: o.month + '-31' } : {}
  const { rows, truncated } = await readRows({ ...range, split: false })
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
 * Guesty. Writes nothing; Lighthouse has no live repair yet (a person makes the changes in Guesty).
 */
export async function repairDryRun(id: string): Promise<{ ok: boolean; reason?: string; plan?: RepairPlan }> {
  if (!/^[a-f0-9]{24}$/.test(id)) return { ok: false, reason: 'not a Guesty reservation id' }
  const settings = await getSplitSettings()
  let live: SplitInput & { raw: any }
  try { live = await readLive(id, 'Unassigned', null) } catch (e: any) { return { ok: false, reason: 'could not read the booking from Guesty: ' + str(e?.message).slice(0, 200) } }
  const plan = planRepair(live, settings)
  return plan.ok ? { ok: true, plan } : { ok: false, reason: plan.reason }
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
  entry.plan = { revenueFee: plan.revenueFee, cleaning: plan.cleaning, service: plan.service, plug: plan.plug, totalPaid: plan.totalPaid, check: plan.check }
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
