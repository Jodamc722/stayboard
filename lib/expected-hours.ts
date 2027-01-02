// EXPECTED HOURS: the server read. Rules are lib/expected-hours-rules (Hazel, 12-30). One day, one market: every
// Breezeway departure clean on that day (the mirror), with the Scheduler's staged picks on top (schedule_staged, the
// same pending work the Week plan shows), priced from Eric's DRR unit budgets only. Read-only.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { rollupBuilding } from './optimize-score'
import { marketOf } from './segments'
import { pageRows } from './db-page'
import { taskTabOf, isDoneStatus } from './task-tabs-rules'
import { noCodes } from './briefs/field-recap'
import { unitLabel } from './segments'
import { getDrrKpi } from './drr-kpi'
import { unitKey } from './drr-kpi-rules'
import { getSetting, getSettingFresh, getOpsPresets, setSetting } from './app-settings'
import { vendorRegex } from './ops-presets'
import { getShifts } from './homebase'
import { getCrew } from './crew'
import { getTaskAutomation } from './auto-inspections'
import { nameMatches } from './person-name'
import { listBreezewayPeople } from './breezeway'
import { DESK_STAGED_KEY, readStaged } from './desk-stage-rules'
import { isWorkListing, lockOffParents, withCombinedMinutes, sameSizeMinutes, mergeAssumed, EH_ASSUMED_KEY, EXPECTED_HOURS_KEY, readExpectedCfg, notFieldOf, allowOf, expectedDay, briefMarkets, briefTotals, shiftMinutes, shiftMarket, staffingLine, type StaffingLine, type EhCard, type EhDay, type EhClean } from './expected-hours-rules'

const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
export const EH_MARKETS = ['All', 'Miami', 'Broward', 'North'] as const

/** Every listing a clean can sit on. NOT liveListings(): the calendar drops combined "Full" lock-off listings (Arya
 *  1002 Full, Capri 109/110 …), but their departure cleans are real work (Hazel 12-30: Arya 1002 Full went missing). */
async function workListings(): Promise<{ listingId: string; unit: string; building: string; market: string; bedrooms: number | null }[]> {
  const db = supabaseAdmin()
  const r = await pageRows<any>((a, b) => db.from('guesty_listings').select('id,nickname,title,building,unit,status,address_city,bedrooms').order('id').range(a, b), 3)
  return (r.rows as any[]).filter(l => isWorkListing(l.status)).map(l => ({
    listingId: str(l.id),
    unit: str(l.nickname) || str(l.title) || str(l.unit),
    building: rollupBuilding(str(l.building), str(l.nickname || l.title)) || 'Other',
    market: String(marketOf(l.building, l.address_city, l.nickname || l.title) || ''),
    bedrooms: Number.isFinite(Number(l.bedrooms)) && l.bedrooms != null ? Number(l.bedrooms) : null,
  }))
}

export async function expectedHours(date: string, market: string, opts: { skipVendor?: boolean; asBreezeway?: boolean } = {}): Promise<EhDay & { estimated: { listingId: string; unit: string; sameSize?: boolean; from?: string }[]; date: string; market: string; drrSyncedAt: string | null; drrOk: boolean; unitMin: Record<string, number>; unitMinEst: Record<string, number>; skip: string[]; rate: number | null }> {
  const db = supabaseAdmin()
  const [units, r, props, drr, cfgRaw, auto, kpiCfg, sched, stagedRaw] = await Promise.all([
    workListings(),
    pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,reference_property_id,home_id,assignees,assignee_name,finished_at,linked_reservation_id')
      .eq('scheduled_date', date).neq('status', 'deleted').order('id').range(a, b), 10),
    db.from('breezeway_properties').select('home_id,reference_property_id,name').limit(3000),
    getDrrKpi(),
    getSettingFresh<any>(EXPECTED_HOURS_KEY, null).catch(() => null),
    getTaskAutomation().catch(() => null),
    getSetting<any>('hk_kpi_alerts', null).catch(() => null),
    db.from('schedule_staged').select('listing_id,date,cleaner_name,helper_names').eq('date', date).not('cleaner_id', 'is', null).limit(500),
    getSettingFresh<unknown>(DESK_STAGED_KEY, null).catch(() => null),
  ])
  // Desk moves staged but not pushed yet (same as the Week plan): a task moved INTO this day is read too, one moved out is dropped.
  // asBreezeway (Bree 1-1, the Field Run): the brief lists cleans as Breezeway has them, so it reads no staged desk moves
  // and no Scheduler picks that are not pushed yet. A pick on an unassigned clean stays under "no one assigned" there.
  const staged = opts.asBreezeway ? {} as ReturnType<typeof readStaged> : readStaged(stagedRaw)
  const rows = r.rows as any[]
  const have = new Set(rows.map(t => str(t.id)))
  const pull = Object.values(staged).filter(e => e.op !== 'cancel' && !have.has(e.taskId) && e.after.date === date).map(e => e.taskId).slice(0, 200)
  if (pull.length) {
    const { data } = await db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,reference_property_id,home_id,assignees,assignee_name,finished_at,linked_reservation_id').in('id', pull).neq('status', 'deleted')
    for (const t of (data || []) as any[]) rows.push(t)
  }
  const roster: Record<number, string> = {}
  if (Object.keys(staged).length) { try { for (const p of await listBreezewayPeople()) roster[Number((p as any).id)] = str((p as any).name) } catch { /* names fall back */ } }
  const cfg = readExpectedCfg(cfgRaw)
  // Vendor buildings (Amrit) are cleaned by the vendor's crew, not ours: left out of the staffing line (Hazel 12-30).
  const vendorRe = opts.skipVendor ? vendorRegex((await getOpsPresets().catch(() => ({} as any)))?.vendorBuildings, date) : null
  const allow = allowOf(cfg, drr.meta && typeof drr.meta === 'object' ? (drr.meta as any) : null)
  const byL: Record<string, { label: string; raw: string; market: string }> = {}
  for (const u of units) byL[u.listingId] = { label: unitLabel(u.unit, u.building), raw: u.unit, market: u.market }
  const byHome: Record<string, { lid: string; name: string }> = {}
  for (const p of ((props.data || []) as any[])) byHome[String(p.home_id)] = { lid: str(p.reference_property_id), name: str(p.name) }
  const schedBy = new Map<string, string[]>()
  for (const x of ((sched.data || []) as any[])) schedBy.set(str(x.listing_id), [str(x.cleaner_name), ...(Array.isArray(x.helper_names) ? x.helper_names.map(str) : [])].filter(Boolean))

  // Not credited: each market's supervisor, people who work mostly off Breezeway, and accounts that are not staff.
  const list = (x: any): string[] => (Array.isArray(x) ? x.map(str).filter(Boolean).slice(0, 50) : [])
  const not = { sup: Object.values(auto?.supervisors || {}).map(str).filter(Boolean), list: [...list(kpiCfg?.outsideBreezeway), ...list(kpiCfg?.excludeStaff)] }
  const notField = notFieldOf(not, nameMatches)

  const cards: EhCard[] = []
  for (const t of rows) {
    const lid = str(t.reference_property_id) || byHome[String(t.home_id)]?.lid || ''
    const place = byL[lid]
    if (!place || (market !== 'All' && place.market !== market)) continue
    if (vendorRe && (vendorRe.test(place.label) || vendorRe.test(place.raw))) continue
    const kind = taskTabOf(str(t.name), t.type_department)
    if (kind !== 'departures') continue
    const done = isDoneStatus(t.status, t.finished_at)
    const e = !done ? staged[str(t.id)] : undefined
    if (e && e.op !== 'cancel' && e.after.date !== date) continue
    const asg = Array.isArray(t.assignees) ? t.assignees : []
    let names: string[] = asg.map((a: any) => str(a?.name)).filter(Boolean)
    if (!names.length && str(t.assignee_name)) names = [str(t.assignee_name)]
    if (e && e.op !== 'cancel') names = e.after.ids.map(id => roster[id] || 'Someone')
    const picks = !done && !opts.asBreezeway ? schedBy.get(lid) : undefined
    if (picks && picks.length) names = picks
    cards.push({ id: str(t.id), unit: noCodes(place.label), listingId: lid, kind, done, assignees: names, linked: !!str(t.linked_reservation_id) })
  }
  const parentOf = lockOffParents(units)
  const own = (lid: string) => { const u = byL[lid]; if (!u) return null; const m = drr.unitMin.get(unitKey(u.raw)); return m == null ? null : m }
  const withEric = withCombinedMinutes(parentOf, own)
  // SAME-SIZE FALLBACK (Jon 1-2: a cleaner showed 3 hours for her day because one clean had no time in Eric's scorecard
  // and counted 0). A unit Eric has no time for borrows the median of the same building's units with the same bedrooms
  // that do. Labelled "est.", kept out of the Breezeway task line and the Scheduler's unitMin (those stay Eric-only), and
  // still listed under "No time in Eric's scorecard" so Eric can add it.
  const sibling = sameSizeMinutes(units.map(u => ({ listingId: u.listingId, building: u.building, bedrooms: u.bedrooms, market: u.market, unit: u.unit })), lid => withEric(lid))
  const withParts = Object.assign((lid: string) => { const m = withEric(lid); return m != null ? m : (sibling.get(lid)?.min ?? null) }, { estimated: (lid: string) => withEric.estimated(lid) || (withEric(lid) == null && sibling.has(lid)) })
  const unitMin = (lid: string | null) => (lid ? withParts(lid) : null)
  const day0 = expectedDay(cards, unitMin, notField, allow, parentOf)
  // Mark the cleans whose time is our sides-added estimate, and list the combined names Eric's app is missing (for Dana/Eric).
  const estCard = new Set(cards.filter(c => c.listingId && withParts.estimated(c.listingId)).map(c => c.id))
  const lidOf = new Map(cards.map(c => [c.id, c.listingId || ''] as [string, string]))
  const mark = (c: EhClean): EhClean => { if (!estCard.has(c.id)) return c; const lid = lidOf.get(c.id) || ''; const s = lid && withEric(lid) == null ? sibling.get(lid) : undefined; return { ...c, est: true, ...(s ? { estFrom: s.from } : {}) } }
  const day = { ...day0, people: day0.people.map(p => ({ ...p, cleans: p.cleans.map(mark) })), unassigned: { ...day0.unassigned, cleans: day0.unassigned.cleans.map(mark) } }
  const estimated = units.filter(u => (market === 'All' || u.market === market) && withParts.estimated(u.listingId)).map(u => ({ listingId: u.listingId, unit: u.unit, ...(withEric(u.listingId) == null && sibling.has(u.listingId) ? { sameSize: true, from: sibling.get(u.listingId)!.from } : {}) }))
  // For the Scheduler's live label: Eric's minutes per listing in this market (no fallback), and which of the day's
  // names are never credited (Vic 12-30: only those names, never the whole supervisor / exclude lists).
  const um: Record<string, number> = {}
  const umEst: Record<string, number> = {}
  for (const u of units) { if (market !== 'All' && u.market !== market) continue; const m = withEric(u.listingId); if (m != null) um[u.listingId] = m; else { const s = sibling.get(u.listingId); if (s) umEst[u.listingId] = s.min } }
  return { ...day, estimated, date, market, drrSyncedAt: drr.syncedAt, drrOk: drr.ok, unitMin: um, unitMinEst: umEst, skip: Array.from(new Set(cards.flatMap(c => c.assignees).filter(n => notField(n)))), rate: market === 'All' ? null : (cfg.rates[market] ?? null) }
}

/** For the Field Run (ops_brief.show_expected_hours): the whole day (person chips, unit times, who isn't credited) and
 *  the brief's own market days (the total line). Null when Eric's feed is not current, so the brief shows nothing. */
export async function briefHours(date: string, market: string) {
  const [all, st, ...days] = await Promise.all([expectedHours(date, 'All', { asBreezeway: true }), turnsStaffing(date).catch(() => null), ...briefMarkets(market).map(m => expectedHours(date, m, { asBreezeway: true }))])
  if (!all.drrOk) return null
  // Bree 12-31: the total and headcount cover only the cleans this brief lists (its own market). North keeps its own
  // staffing line below and is never summed into the Broward total.
  return { all, days, totals: briefTotals(days.filter(d => d.market === market)), staffing: st ? briefMarkets(market).filter(m => st.markets[m]).map(m => ({ market: m, line: st.markets[m] })) : null }
}

/** CLEANS FIRST (Jon 12-30; Hazel's rules): one staffing line per market for a day. Expected = that market's departure
 *  cleans and same-day turns from this calc, vendor buildings out. On shift = scheduled Homebase hours of field cleaners
 *  only (crew = housekeeping, never a supervisor, an off-Breezeway name or an excluded account). Null when Eric's feed is
 *  not current. Read-only; no names leave this function. */
export const STAFF_MARKETS = ['Miami', 'Broward', 'North'] as const
export async function turnsStaffing(date: string, label?: { en: string; es: string }): Promise<{ date: string; markets: Record<string, StaffingLine & { expectedMin: number; shiftMin: number }> } | null> {
  const [days, shifts, crew, auto, kpiCfg] = await Promise.all([
    Promise.all(STAFF_MARKETS.map(m => expectedHours(date, m, { skipVendor: true }))),
    getShifts(date).catch(() => [] as Awaited<ReturnType<typeof getShifts>>),
    getCrew().catch(() => null),
    getTaskAutomation().catch(() => null),
    getSetting<any>('hk_kpi_alerts', null).catch(() => null),
  ])
  if (days.some(d => !d.drrOk)) return null
  const list = (x: any): string[] => (Array.isArray(x) ? x.map(str).filter(Boolean).slice(0, 50) : [])
  const notField = notFieldOf({ sup: Object.values(auto?.supervisors || {}).map(str).filter(Boolean), list: [...list(kpiCfg?.outsideBreezeway), ...list(kpiCfg?.excludeStaff)] }, nameMatches)
  const shiftMin: Record<string, number> = { Miami: 0, Broward: 0, North: 0 }
  for (const s of shifts) {
    if (s.open || !s.name) continue
    if (notField(s.name)) continue
    const cleansIn: Record<string, number> = {}
    STAFF_MARKETS.forEach((m, i) => { const p = days[i].people.find(x => nameMatches(x.name, s.name)); if (p) cleansIn[m] = p.cleans.length })
    // Hazel 12-30: anyone holding departure cleans that day is crew, whatever the roster says. Otherwise the roster decides.
    const holds = Object.keys(cleansIn).length > 0
    if (!holds && crew && crew.deptOf(s.name, s.role) !== 'housekeeping') continue
    if (!holds && !crew && !/clean|housekeep/i.test(str(s.role))) continue
    const staff = crew ? Object.values(crew.staff).find(r => nameMatches(r.name, s.name)) : undefined
    const mk = shiftMarket(cleansIn, staff?.area || s.department || s.role)
    if (mk && mk in shiftMin) shiftMin[mk] += shiftMinutes(s.startAt, s.endAt)
  }
  const markets: Record<string, StaffingLine & { expectedMin: number; shiftMin: number }> = {}
  STAFF_MARKETS.forEach((m, i) => {
    const d = days[i]
    markets[m] = { ...staffingLine({ expectedMin: d.total.expectedMin, shiftMin: shiftMin[m], noTime: d.missing.length }, label), expectedMin: d.total.expectedMin, shiftMin: shiftMin[m] }
  })
  return { date, markets }
}

/** The same line for several markets summed (kept for callers that want one total; the Field Run shows one line per market). */
export function combinedLine(st: NonNullable<Awaited<ReturnType<typeof turnsStaffing>>>, markets: string[], label?: { en: string; es: string }): StaffingLine {
  let e = 0, sh = 0, nt = 0
  for (const m of markets) { const x = st.markets[m]; if (x) { e += x.expectedMin; sh += x.shiftMin; nt += x.noTime } }
  return staffingLine({ expectedMin: e, shiftMin: sh, noTime: nt }, label)
}

/** Evening pass (Jon 1-2 "notify me"): record every unit that has an assumed time, with the first day it was seen. Every
 *  unit Eric has no time for, not only the ones with a clean that day. Writes app_settings eh_assumed_units only. */
export async function recordAssumed(date: string): Promise<{ ok: boolean; total: number; added: string[]; error?: string }> {
  const day = await expectedHours(date, 'All')
  if (!day.drrOk) return { ok: false, total: 0, added: [], error: "Eric's DRR feed is not current" }
  const now = day.estimated.filter(e => e.sameSize && e.from).map(e => ({ listingId: e.listingId, unit: e.unit, from: String(e.from) }))
  // Read directly (getSetting swallows errors into the fallback). A failed read must not reset every firstSeen, or the
  // morning list would raise every unit again: skip this evening instead.
  const rd = await supabaseAdmin().from('app_settings').select('value').eq('key', EH_ASSUMED_KEY).limit(1).then(r => r, (e: any) => ({ data: null, error: e }))
  if (rd.error || !Array.isArray(rd.data)) return { ok: false, total: now.length, added: [], error: 'could not read eh_assumed_units; nothing written' }
  const raw = rd.data[0] ? (rd.data[0] as any).value : null
  let prev: unknown = raw
  if (typeof raw === 'string') { try { prev = JSON.parse(raw) } catch { return { ok: false, total: now.length, added: [], error: 'eh_assumed_units is not readable; nothing written' } } }
  const { units, added } = mergeAssumed(prev, now, date)
  const w = await setSetting(EH_ASSUMED_KEY, { units, updatedAt: new Date().toISOString() }, 'expected-hours')
  return { ok: w.ok, total: now.length, added: added.map(id => units[id].unit), ...(w.ok ? {} : { error: w.error }) }
}
