// REVENUE APP SYNC — pulls the boss's revenue app into Lighthouse's rev_* mirror (migration 051).
//
// Runs every 4 hours at :38 UTC (vercel.json). The DRR asks for at most one read an hour (its reservations
// refresh hourly, snapshots each morning, eom at month close), so never schedule this faster than hourly.
// Also callable by a signed-in owner/admin for "Sync now".
//
// LIVE API (2026-12-10, Eric's walkthrough): reservations = 'current', eom = the closed month's reservation
// export, budget = the locked 'pnl-baseline' (years from 'pnl-baselines'), pnl = 'qb-actuals' + the budget's
// accounts, projections = 'pace-log', unit-roster lands raw (the occupancy denominator for the side-by-side).
// unit-month is computed here from 'current' (this month on) and 'eom' (closed months) by LISTING and month,
// with the DRR's rules in lib/drr-feeds.
//
// It never fails the whole run because one feed is missing: each feed gets its own status row
// (ok | missing | error) so the status card can say exactly which of the eleven feeds he has
// wired and which are still on the request list. A feed he has not built yet is `missing`; a
// wrong key is `error` — those are different problems and are shown differently.
//
// Auth matches the other crons: the scheduler's bearer (lib/cron-auth requireCron — a missing
// CRON_SECRET in production denies, it no longer runs open). A signed-in user with full access on
// the Revenue tab may also trigger it (the Sync-now button).
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireLevel } from '@/lib/access'
import { recordRun } from '@/lib/automation-runs'
import { requireCron } from '@/lib/cron-auth'
import {
  fetchFeed, fetchType, parseFeed, parseJson, rowKey, pick, num, bool, coverage, monthsBack,
  FEEDS_LIVE, FEEDS_REQUESTED, revenueAppConfig, type Feed, type Row,
} from '@/lib/revenue-app'
import { unitMonthsFromReservations, budgetRows, budgetYears, pnlLines, paceProjections, planDocKeys, rosterUnits, listingIdFor, nightsAvailable, shortListing, qbActuals, scorecardDocToKeep, KPI_SCORECARD_DOC, type UnitMonth, type RosterUnit } from '@/lib/drr-feeds'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

type FeedReport = { feed: Feed; month?: string; status: 'ok' | 'missing' | 'error'; items: number; ms: number; http?: number; error?: string; found?: string[]; missing?: string[]; unitMonths?: number; lines?: number }

function todayET(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
}

async function landRaw(feed: Feed, month: string, rows: Row[]) {
  if (!rows.length) return
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  const recs = rows.map((row, i) => ({ feed, month, row_key: rowKey(row), row_no: i, row, synced_at: now }))
  for (let i = 0; i < recs.length; i += 500) {
    const { error } = await db.from('rev_feed_row').upsert(recs.slice(i, i + 500), { onConflict: 'feed,month,row_key' })
    if (error) throw new Error('rev_feed_row: ' + error.message)
  }
}

async function upsert(table: string, recs: any[], onConflict: string) {
  if (!recs.length) return
  const db = supabaseAdmin()
  for (let i = 0; i < recs.length; i += 500) {
    const { error } = await db.from(table).upsert(recs.slice(i, i + 500), { onConflict })
    if (error) throw new Error(table + ': ' + error.message)
  }
}

// ---- typed mappers (best-effort; the raw row always lands first) ----

function snapshotRec(r: Row, month: string, scope: string) {
  const d = (pick(r, 'as_of') || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null
  return {
    month, snapshot_date: d, scope,
    nights_sold: num(pick(r, 'nights_sold')), nights_available: num(pick(r, 'nights_available')),
    occupancy: num(pick(r, 'occupancy')), gross_accom: num(pick(r, 'gross_accom')), net_accom: num(pick(r, 'net_accom')),
    net_cleaning: num(pick(r, 'net_cleaning')), mgmt_fee: num(pick(r, 'mgmt_fee')),
    reservations: num(pick(r, 'reservations')), open_nights: num(pick(r, 'open_nights')),
    forecast_net_accom: num(pick(r, 'forecast_net_accom')),
    raw: r, synced_at: new Date().toISOString(),
  }
}

/**
 * DRR listing names → Guesty listing ids (the DRR's reservation export names the listing, it has no id).
 * Dana 12-11: the export's name is "<short name> / <title>". The unit roster maps the short name to a listingId;
 * failing that, the short name (then the full name) is matched to a Guesty nickname. No match → "name:<listing>".
 */
let listingIds: Map<string, string> | null = null
let roster: Map<string, RosterUnit> | null = null
async function loadNames() {
  if (listingIds && roster) return
  const db = supabaseAdmin()
  listingIds = new Map()
  const { data } = await db.from('guesty_listings').select('id, nickname').limit(5000)
  for (const l of (data || []) as any[]) if (l.nickname) listingIds.set(String(l.nickname).trim().toLowerCase(), String(l.id))
  const { data: r } = await db.from('rev_feed_row').select('row').eq('feed', 'unit-roster').eq('month', '').limit(1)
  roster = rosterUnits(((r || []) as any[])[0]?.row)
}
async function landUnitMonths(list: UnitMonth[], kind: 'live' | 'eom', source: string, today: string) {
  await loadNames()
  const recs: any[] = []
  const used = new Set<string>()
  for (const u of list) {
    // Two DRR names on one listing in the same month would collide on the upsert key: the second keeps its name key.
    let id = listingIdFor(u.listing, roster!, listingIds!)
    if (id && used.has(id + '|' + u.month)) id = null
    if (id) used.add(id + '|' + u.month)
    const ru = roster!.get(shortListing(u.listing).toLowerCase())
    const avail = nightsAvailable(ru, u.month)
    recs.push({
      guesty_listing_id: id || 'name:' + u.listing.trim(), month: u.month, kind, unit_name: u.listing, building: ru?.building ?? null,
      nights_sold: u.nights_sold, check_ins: u.check_ins, gross_accom: u.gross_accom, net_accom: u.net_accom,
      gross_adr: u.gross_adr, net_adr: u.net_adr, gross_cleaning: u.gross_cleaning,
      // fee_rev_mgmt ties to QB 4106 Revenue Management Fees (Dana 12-11), not the management fee (4109).
      // mgmt_fee, net_cleaning and stay_revenue stay null until Eric confirms their rules.
      other_revenue: u.fees.fee_rev_mgmt ?? null,
      nights_available: avail, occupancy: avail ? Math.round((u.nights_sold / avail) * 10000) / 10000 : null,
      as_of: today, raw: { source, reservations: u.reservations, fees: u.fees }, synced_at: new Date().toISOString(),
    })
  }
  await upsert('rev_unit_month', recs, 'guesty_listing_id,month,kind')
  // A unit that now has its Guesty id drops its old "name:" row for the same month and kind.
  const db = supabaseAdmin()
  const byMonth = new Map<string, string[]>()
  for (const r of recs) if (!String(r.guesty_listing_id).startsWith('name:')) byMonth.set(r.month, [...(byMonth.get(r.month) || []), 'name:' + String(r.unit_name).trim()])
  for (const [month, keys] of Array.from(byMonth.entries())) for (let i = 0; i < keys.length; i += 200) {
    const { error } = await db.from('rev_unit_month').delete().eq('kind', kind).eq('month', month).in('guesty_listing_id', keys.slice(i, i + 200))
    if (error) throw new Error('rev_unit_month cleanup: ' + error.message)
  }
}

/** QuickBooks account names by code, from the 'pnl' feed (runs before the budget so its lines get names). */
let acctNames: Record<string, string> = {}

/** Budget: the locked budget for this year and next, where the DRR has one. */
async function syncBudget(today: string): Promise<FeedReport[]> {
  const list = await fetchType('pnl-baselines')
  if (!list.ok) return [{ feed: 'budget', status: list.missing ? 'missing' : 'error', items: 0, ms: list.ms, http: list.status, error: list.error }]
  const y = Number(today.slice(0, 4))
  const years = budgetYears(parseJson(list)).filter(x => x === y || x === y + 1)
  if (!years.length) years.push(y)
  const reps: FeedReport[] = []
  for (const yr of years) {
    const key = 'pnl-budget-' + yr
    const res = await fetchType('pnl-baseline', { key })
    if (!res.ok) { reps.push({ feed: 'budget', month: String(yr), status: res.missing ? 'missing' : 'error', items: 0, ms: res.ms, http: res.status, error: res.error }); continue }
    const doc = parseJson(res)
    const now = new Date().toISOString()
    const rows = budgetRows(doc, key)
    await upsert('rev_budget_month', rows.map(r => ({ ...r, raw: r.raw ?? null, synced_at: now })), 'month,scope,version')
    const lines = pnlLines(doc, 'budget', 'accts')
    await upsert('rev_pnl_line', lines.map(l => ({ year: Number(l.month.slice(0, 4)), month: l.month, account: l.account, account_name: acctNames[l.account] ?? null, kind: l.kind, amount: l.amount, synced_at: now })), 'month,account,kind')
    reps.push({ feed: 'budget', month: String(yr), status: 'ok', items: rows.length, ms: res.ms, http: res.status })
  }
  return reps
}

/** One DRR document stored whole in rev_feed_row (feed 'doc:<type>', month = its key, row_key 'doc'). Read-only GETs. */
async function landDoc(type: string, key: string, doc: any) {
  if (doc == null) return
  const { error } = await supabaseAdmin().from('rev_feed_row').upsert({ feed: 'doc:' + type, month: key, row_key: 'doc', row_no: 0, row: doc, synced_at: new Date().toISOString() }, { onConflict: 'feed,month,row_key' })
  if (error) throw new Error('rev_feed_row: ' + error.message)
}

/**
 * PLAN DOCUMENTS for Data (Dana 12-11, Jon's 2027 EBITDA work): the live plan (pnl-assumptions), the list of locked
 * budgets and forecast snaps (pnl-baselines), next year's locked budget when it exists, the newest forecast snap,
 * and this year's QuickBooks actuals by year. Landed raw, no mapping yet. Reported as one status line, 'plan-docs'.
 */
async function syncPlanDocs(today: string): Promise<FeedReport> {
  const y = Number(today.slice(0, 4))
  const t0 = Date.now()
  const got: string[] = [], miss: string[] = []
  const one = async (type: string, key: string, params: Record<string, string> = {}) => {
    const r = await fetchType(type, params)
    if (!r.ok) { miss.push(type + (key ? ':' + key : '') + (r.missing ? '' : ' (' + r.status + ')')); return null }
    const doc = parseJson(r)
    if (doc == null) { miss.push(type + (key ? ':' + key : '') + ' (not JSON)'); return null }
    await landDoc(type, key, doc); got.push(type + (key ? ':' + key : ''))
    return doc
  }
  await one('pnl-assumptions', '')
  const list = await one('pnl-baselines', '')
  const keys = planDocKeys(list, y + 1)
  if (keys.budget) await one('pnl-baseline', keys.budget, { key: keys.budget })
  else miss.push('pnl-baseline:pnl-budget-' + (y + 1) + ' (not listed)')
  if (keys.fcstSnap) await one('pnl-baseline', keys.fcstSnap, { key: keys.fcstSnap })
  await one('qb-actuals-year', String(y), { year: String(y) })
  return { feed: 'plan-docs' as Feed, status: got.length ? 'ok' : 'error', items: got.length, ms: Date.now() - t0, found: got, missing: miss, error: got.length ? undefined : 'no plan document came back' }
}

const GUEST_KEY = /^(guest|guest_name|guest_email|guest_phone|email|phone|phone_number)$/

async function syncFeed(feed: Feed, month: string, today: string): Promise<FeedReport> {
  const res = await fetchFeed(feed, month ? { month } : {})
  // kpi-scorecard (Eric's housekeeper score, 12-17) is new: until he shares it with our read key a 401/403 means
  // "not shared yet", not a broken key, so it reads as missing and the hourly run stays green. The code is kept.
  const notShared = feed === 'kpi-scorecard' && !res.ok && (res.status === 401 || res.status === 403)
  if (!res.ok) return { feed, month: month || undefined, status: res.missing || notShared ? 'missing' : 'error', items: 0, ms: res.ms, http: res.status, error: notShared ? 'not shared with this key yet' : res.error }
  if (feed === 'kpi-scorecard') {
    // One document, overwritten in place (Vic 12-17: never delete, so an empty pull can't wipe the last good copy).
    // Stored under 'doc:kpi-scorecard', which only app/api/scorecards/kpi reads (owner/admin).
    const keep = scorecardDocToKeep(parseJson(res))
    if (!keep) return { feed, status: 'error', items: 0, ms: res.ms, http: res.status, error: 'no housekeepers in the scorecard; kept the last copy' }
    const d = KPI_SCORECARD_DOC
    const { error } = await supabaseAdmin().from('rev_feed_row').upsert({ ...d, row_no: 0, row: keep.doc, synced_at: new Date().toISOString() }, { onConflict: 'feed,month,row_key' })
    if (error) throw new Error('rev_feed_row: ' + error.message)
    return { feed, status: 'ok', items: keep.people, ms: res.ms, http: res.status }
  }
  const rows = parseFeed(res)
  // Reservation exports name the guest. Nothing here reads that, and the DRR and Guesty keep it: don't store it.
  if (feed === 'reservations' || feed === 'eom' || feed === 'official-prior') for (const r of rows) for (const k of Object.keys(r)) if (GUEST_KEY.test(k)) delete r[k]
  await landRaw(feed, month, rows)
  const rep: FeedReport = { feed, month: month || undefined, status: 'ok', items: rows.length, ms: res.ms, http: res.status }
  const now = new Date().toISOString()

  switch (feed) {
    case 'snapshots': {
      // One portfolio row per day of the month ({snapshots:[...]}), frozen each morning → rev_snapshot_day.
      await upsert('rev_snapshot_day', rows.filter(r => !pick(r, 'listing_id')).map(r => snapshotRec(r, month, 'portfolio')).filter(Boolean), 'month,snapshot_date,scope')
      Object.assign(rep, coverage(rows, ['as_of', 'net_accom', 'gross_accom', 'nights_sold', 'occupancy', 'net_cleaning', 'mgmt_fee', 'forecast_net_accom', 'open_nights']))
      break
    }
    case 'eom': {
      // The closed month's reservation export → that month's actual by unit, kind 'eom' (DRR rules, lib/drr-feeds).
      const units = unitMonthsFromReservations(rows, m => m === month)
      await landUnitMonths(units, 'eom', 'drr:eom', today)
      rep.unitMonths = units.length
      break
    }
    case 'reservations': {
      // The live export → this month and later by unit, kind 'live'.
      const thisMonth = today.slice(0, 7)
      const units = unitMonthsFromReservations(rows, m => m >= thisMonth)
      await landUnitMonths(units, 'live', 'drr:current', today)
      rep.unitMonths = units.length
      break
    }
    case 'pnl': {
      // QuickBooks actuals (the qb-actuals-year document: accounts {code: {label, byMonth}} and year), kind 'actual',
      // with account names (Dana 12-11). The older months-map shape still works through pnlLines.
      const qb = qbActuals(rows[0] || parseJson(res))
      acctNames = { ...acctNames, ...qb.names }
      const lines = qb.lines.length ? qb.lines : pnlLines(parseJson(res), 'actual').map(l => ({ ...l, account_name: null as string | null }))
      await upsert('rev_pnl_line', lines.map(l => ({ year: Number(l.month.slice(0, 4)), month: l.month, account: l.account, account_name: l.account_name ?? acctNames[l.account] ?? null, kind: l.kind, amount: l.amount, synced_at: now })), 'month,account,kind')
      rep.lines = lines.length
      break
    }
    case 'projections': {
      // The pace log's newest day: this month's forecast (scenario base) and each later month's booked so far (booked).
      // Every vintage is kept (as_of is part of the key) so a forecast can be judged later.
      const p = paceProjections(parseJson(res))
      const asOf = p.asOf || today
      await upsert('rev_projection', p.rows.map(r => ({ month: r.month, scenario: r.scenario, as_of: asOf, scope: 'portfolio', net_accom: r.net_accom, nights_sold: r.nights_sold, occupancy: r.occupancy, raw: null, synced_at: now })), 'month,scenario,as_of,scope')
      rep.lines = p.rows.length
      break
    }
    case 'owner-map': {
      await upsert('rev_owner_map', rows.map(r => {
        const id = pick(r, 'listing_id'); if (!id) return null
        return { guesty_listing_id: id, unit_name: pick(r, 'unit_name') ?? null, building: pick(r, 'building') ?? null,
          owner_id: pick(r, 'owner_id') ?? null, owner_name: pick(r, 'owner_name') ?? null, commission_pct: num(pick(r, 'fee_basis')),
          raw: r, synced_at: now }
      }).filter(Boolean), 'guesty_listing_id')
      Object.assign(rep, coverage(rows, ['listing_id', 'unit_name', 'building', 'owner_id', 'owner_name']))
      break
    }
    case 'building-config': {
      await upsert('rev_building_config', rows.map(r => {
        const b = pick(r, 'building'); if (!b) return null
        return { building: b, fee_pct: num(pick(r, 'fee_basis')), fee_basis: pick(r, 'fee_basis') ?? null,
          owner_clean: bool(pick(r, 'owner_clean')), city: pick(r, 'city') ?? null, notes: null,
          raw: r, synced_at: now }
      }).filter(Boolean), 'building')
      Object.assign(rep, coverage(rows, ['building', 'fee_basis', 'owner_clean', 'city']))
      break
    }
    default:
      // official-prior · assumptions · unit-roster — raw landing only (rev_feed_row). The side-by-side reads
      // unit-roster from there as the occupancy denominator.
      break
  }
  return rep
}

async function writeStatus(reps: FeedReport[]) {
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  // One status row per feed (the month-scoped feeds collapse to their worst status).
  const byFeed = new Map<string, FeedReport[]>()
  for (const r of reps) byFeed.set(r.feed, [...(byFeed.get(r.feed) || []), r])
  for (const [feed, list] of Array.from(byFeed.entries())) {
    const worst = list.find((r: FeedReport) => r.status === 'error') || list.find((r: FeedReport) => r.status === 'missing') || list[0]
    const items = list.reduce((s: number, r: FeedReport) => s + r.items, 0)
    const rec: any = { feed, status: worst.status, last_sync_at: now, items, http_status: worst.http ?? null, last_error: worst.error ?? null, updated_at: now }
    if (worst.status === 'ok') rec.last_ok_at = now
    await db.from('rev_sync_status').upsert(rec, { onConflict: 'feed' })
  }
}

async function run(req: NextRequest) {
  // The scheduler's bearer, or a signed-in user with full access on Revenue (the Sync-now button).
  // No secret in a production build now denies instead of running open (lib/cron-auth).
  const gate = await requireCron(req, { fallback: () => requireLevel('revenue', 'full') })
  if (!gate.ok) return gate.res

  const cfg = revenueAppConfig()
  if (!cfg.configured) {
    await writeStatus([{ feed: 'status', status: 'error', items: 0, ms: 0, error: 'DRR_API_KEY not set in Vercel' }])
    return NextResponse.json({ ok: false, error: 'DRR not configured: set DRR_API_KEY in Vercel' }, { status: 200 })
  }
  listingIds = null; roster = null; acctNames = {}

  const today = todayET()
  const only = (req.nextUrl.searchParams.get('only') || '').split(',').map(s => s.trim()).filter(Boolean) as Feed[]
  const want = (f: Feed) => !only.length || only.includes(f)
  const months = monthsBack(2, today)          // current + previous month for the live snapshot
  const closed = monthsBack(4, today).slice(1) // three closed months for eom

  // unit-month is computed from reservations (this month on) and eom (closed months): asking for it runs both.
  const unitMonth = want('unit-month')
  const jobs: Array<() => Promise<FeedReport | FeedReport[]>> = []
  if (want('reservations') || unitMonth) jobs.push(() => syncFeed('reservations', '', today))
  if (want('snapshots')) for (const m of months) jobs.push(() => syncFeed('snapshots', m, today))
  if (want('eom') || unitMonth) for (const m of closed) jobs.push(() => syncFeed('eom', m, today))
  if (want('pnl')) jobs.push(() => syncFeed('pnl', '', today))
  if (want('budget')) jobs.push(() => syncBudget(today))
  for (const f of ['projections', 'unit-roster', 'owner-map', 'building-config', 'official-prior', 'assumptions', 'kpi-scorecard'] as Feed[]) if (want(f)) jobs.push(() => syncFeed(f, '', today))

  // Last, so the feeds the boards read never wait on it.
  if (want('plan-docs' as Feed)) jobs.push(() => syncPlanDocs(today))
  const reps: FeedReport[] = []
  const t0 = Date.now()
  for (const job of jobs) {
    if (Date.now() - t0 > 50_000) { reps.push({ feed: 'status', status: 'error', items: 0, ms: 0, error: 'out of time — remaining feeds skipped this run' }); break }
    try { const r = await job(); reps.push(...(Array.isArray(r) ? r : [r])) }
    catch (e: any) { reps.push({ feed: 'status', status: 'error', items: 0, ms: 0, error: String(e?.message || e) }) }
  }
  // unit-month's own status line: the unit-month rows the reservation exports produced.
  const um = reps.filter(r => (r.feed === 'reservations' || r.feed === 'eom') && r.status === 'ok')
  if (um.length) reps.push({ feed: 'unit-month', status: 'ok', items: um.reduce((s, r) => s + (r.unitMonths || 0), 0), ms: 0 })
  await writeStatus(reps)
  // A run that got this far has a key: drop the stale "key not set" row (Dana 12-11). Other 'status' errors stay.
  if (!reps.some(r => r.feed === 'status')) await supabaseAdmin().from('rev_sync_status').delete().eq('feed', 'status').like('last_error', 'DRR_API_KEY not set%')

  const okFeeds = Array.from(new Set(reps.filter(r => r.status === 'ok').map(r => r.feed)))
  const missing = Array.from(new Set(reps.filter(r => r.status === 'missing').map(r => r.feed)))
  const errors = reps.filter(r => r.status === 'error')
  recordRun({ name: 'revenue-sync', ok: errors.length === 0, itemCount: okFeeds.length, detail: { okFeeds, missing, errors: errors.length }, ms: Date.now() - t0, error: errors.length ? errors.map(e => e.feed).join(', ') : null })
  return NextResponse.json({
    ok: errors.length === 0, today, ms: Date.now() - t0,
    live: FEEDS_LIVE, requested: FEEDS_REQUESTED,
    okFeeds, missing, errors, reports: reps,
  })
}

export const GET = run
export const POST = run
