// THE MARKET BOARD — the reads (Jon, 2026-12-08: "create a market dashboard… each supervisor should
// manage… track when schedule is completed, how they are tracking toward KPIs, inspections, units
// onboarded, guest satisfaction (smart based on properties)… Look at upkeep etc.").
//
// One payload per period: every market's KPIs (this period and the one before), the schedule day by day
// (when each day's cleans were all done), today live, open inspections, guest satisfaction against each
// unit's normal, guest issues, new units, and every supervisor's own work. The rules are in
// lib/market-board-core.ts; this file only reads and counts. Upkeep is not read here: the page reads the
// Upkeep board itself (/api/upkeep?market=), so its numbers are that page's numbers.
//
// SAME RULES AS EVERYWHERE ELSE
//   departure clean       lib/breezeway isDepartureCleanName, housekeeping department, on a unit
//   market                lib/segments marketOf (the building registry); vendor-run buildings are left out
//                         (Botanica, Park Towers: their cleans are not our supervisors' to manage)
//   supervisor / manager  lib/team-portal isInspector (no housekeeper audits — Jon, 2026-12-07)
//   same-day turn         a live stay checks in to that unit on the clean's day
//   new unit live         lib/gm-home listing state (live = selling on at least one channel)
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { isDepartureCleanName } from './breezeway'
import { marketOf, isVendorManaged, buildingOf } from './segments'
import { LIVE_STAY_STATUSES } from './basis'
import { primeAliases, primeInspectors, isInspector, isPerson } from './team-portal'
import { getSettingFresh } from './app-settings'
import {
  BOARD_MARKETS, dayRows, scheduleShares, setNowMinutes, normsOf, channelGroup, isLowReview, pct, targetsFrom,
  type MarketKey, type KpiKey, type Reading, type DayRow, type CleanIn, type RatingIn, type Targets,
} from './market-board-core'

export const SUPERVISORS_KEY = 'market_supervisors'
export const TARGETS_KEY = 'market_targets'
/** Who manages which market, until it is changed on the page. 'All' = every market (maintenance). */
export const SUPERVISORS_DEFAULT: Record<string, string[]> = {
  Miami: ['Yoslenis Rodriguez', 'Ernesto Torres'],
  Broward: ['Guillermo Hernandez', 'Oscar Arciniegas', 'Maribel Alvarez'],
  North: [],
  All: ['Gehron Regis'],
}
export const NEW_UNIT_DAYS = 90
const CHECK_WINDOW_DAYS = 3
const FIXED_WITHIN_H = 48

const TZ = 'America/New_York'
const str = (v: any) => (v == null ? '' : String(v)).trim()
const etDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(iso))
const etMin = (iso: string) => {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(new Date(iso))
  const g = (t: string) => Number(p.find(x => x.type === t)?.value || 0)
  return (g('hour') % 24) * 60 + g('minute')
}
export const todayET = () => etDay(new Date().toISOString())
export const plusDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5)
const dayList = (from: string, to: string) => { const out: string[] = []; for (let d = from; d <= to && out.length < 400; d = plusDays(d, 1)) out.push(d); return out }
const whoOf = (t: any): string[] => {
  const a = (Array.isArray(t.assignees) ? t.assignees : []).map((x: any) => str(x && typeof x === 'object' ? (x.name || [x.first_name, x.last_name].filter(Boolean).join(' ')) : x)).filter(Boolean)
  const f = str(t.finished_by_name)
  return f && a.indexOf(f) < 0 ? [f].concat(a) : a
}

export type OpenInspection = { id: string; name: string; unit: string; building: string; date: string; daysLate: number; who: string[] }
export type UnitBelow = { listingId: string; unit: string; building: string; n: number; avg: number; norm: number; gap: number; low: number }
export type NewUnit = { id: string; unit: string; building: string; createdAt: string | null; age: number | null; live: boolean; state: string; why: string; toFirstBooking: number | null }
export type MarketBlock = {
  market: MarketKey | 'All'
  units: number
  supervisors: string[]
  kpis: Partial<Record<KpiKey, Reading>>
  days: DayRow[]
  /** Departure cleans due today, live. */
  today: DayRow | null
  inspections: { supervisorDone: number; afterClean: number; passAvg: number | null; scored: number; overdue: OpenInspection[]; dueToday: number }
  guests: { reviews: number; avg: number | null; vsNorm: number | null; cleanN: number; cleanVsNorm: number | null; low: number; below: UnitBelow[]; issues: number; issuesOpen: number; fixed48: number; issuesPer100: number | null; stays: number }
  newUnits: NewUnit[]
}
export type SupervisorRow = {
  name: string; markets: string[]
  /** Supervisor inspections they finished in the period, and the period before. */
  inspections: number; prevInspections: number
  /** Of those, the ones that checked a departure clean finished in the 3 days before. */
  afterClean: number
  daysActive: number
  passAvg: number | null; scored: number
  /** Unit inspections assigned to them and still open after their day. */
  overdue: number
  dueToday: number
  lastAt: string | null
  /** Inspections they did per market, this period. */
  byMarket: Record<string, number>
}
export type MarketBoard = {
  ok: true
  at: string; today: string
  from: string; to: string; prevFrom: string; prevTo: string
  targets: Targets
  supervisorsSetting: Record<string, string[]>
  markets: MarketBlock[]
  all: MarketBlock
  supervisors: SupervisorRow[]
  degraded: string[]
}

type Unit = { id: string; unit: string; building: string; market: MarketKey }

async function readUnits(): Promise<Record<string, Unit>> {
  const db = supabaseAdmin()
  const { rows } = await pageRows<any>((a, b) => db.from('guesty_listings').select('id,nickname,title,building,address_city,status').order('id').range(a, b), 5)
  const out: Record<string, Unit> = {}
  for (const l of rows) {
    const name = str(l.nickname || l.title)
    if (isVendorManaged(l.building, name)) continue
    const m = marketOf(l.building, l.address_city, name) as MarketKey
    if (BOARD_MARKETS.indexOf(m) < 0) continue
    out[str(l.id)] = { id: str(l.id), unit: name || 'Unit', building: buildingOf(l.building, name) || str(l.building) || '—', market: m }
    ;(out[str(l.id)] as any).active = str(l.status) === 'active'
  }
  return out
}

function blankBlock(market: MarketKey | 'All', supervisors: string[]): MarketBlock {
  return {
    market, units: 0, supervisors, kpis: {}, days: [], today: null,
    inspections: { supervisorDone: 0, afterClean: 0, passAvg: null, scored: 0, overdue: [], dueToday: 0 },
    guests: { reviews: 0, avg: null, vsNorm: null, cleanN: 0, cleanVsNorm: null, low: 0, below: [], issues: 0, issuesOpen: 0, fixed48: 0, issuesPer100: null, stays: 0 },
    newUnits: [],
  }
}

export async function buildMarketBoard(from: string, to: string): Promise<MarketBoard> {
  const db = supabaseAdmin()
  const at = new Date().toISOString()
  const today = todayET()
  setNowMinutes(etMin(at))
  const span = daysBetween(from, to) + 1
  const prevTo = plusDays(from, -1), prevFrom = plusDays(from, -span)
  const degraded: string[] = []
  await primeAliases(); await primeInspectors()

  const [units, supSet, tgtSet] = await Promise.all([
    readUnits(),
    getSettingFresh<any>(SUPERVISORS_KEY, null).catch(() => null),
    getSettingFresh<any>(TARGETS_KEY, null).catch(() => null),
  ])
  const supervisorsSetting: Record<string, string[]> = {}
  for (const k of Object.keys(SUPERVISORS_DEFAULT)) {
    const v = supSet && Array.isArray(supSet[k]) ? supSet[k].map(str).filter(Boolean) : SUPERVISORS_DEFAULT[k]
    supervisorsSetting[k] = v
  }
  const targets = targetsFrom(tgtSet)
  const unitIds = Object.keys(units)
  const mkt = (lid: any): MarketKey | null => { const u = units[str(lid)]; return u ? u.market : null }

  // ---- Breezeway: every task due in either period (and a few days after, for the checks that follow a clean),
  // plus the unit inspections still open from the last 45 days.
  const tFrom = plusDays(prevFrom, -1), tTo = plusDays(to > today ? to : today, CHECK_WINDOW_DAYS + 1)
  const [tasksRes, finishedRes, openInspRes, staysRes] = await Promise.all([
    pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,status,scheduled_date,started_at,finished_at,finished_by_name,assignees,type_department,reference_property_id')
      .gte('scheduled_date', tFrom).lte('scheduled_date', tTo).order('scheduled_date').order('id').range(a, b), 20),
    // Finished in the window but scheduled earlier (a clean moved, an inspection done late): still counted where it finished.
    pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,status,scheduled_date,started_at,finished_at,finished_by_name,assignees,type_department,reference_property_id')
      .gte('finished_at', new Date(prevFrom + 'T00:00:00-05:00').toISOString()).lt('scheduled_date', tFrom).order('finished_at').order('id').range(a, b), 5),
    pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,status,scheduled_date,finished_at,assignees,type_department,reference_property_id')
      .eq('type_department', 'inspection').is('finished_at', null).gte('scheduled_date', plusDays(today, -45)).lte('scheduled_date', today).order('scheduled_date').order('id').range(a, b), 3),
    pageRows<any>((a, b) => db.from('guesty_reservations').select('id,listing_id,check_in,check_out,status').in('status', LIVE_STAY_STATUSES)
      .gte('check_in', prevFrom).lte('check_in', to > today ? to : today).order('check_in').order('id').range(a, b), 10),
  ])
  if (tasksRes.truncated || finishedRes.truncated) degraded.push('Breezeway: more tasks than could be read; the oldest days may be short')
  const seenTask: Record<string, boolean> = {}
  const tasks = tasksRes.rows.concat(finishedRes.rows).filter(t => {
    const id = str(t.id)
    if (seenTask[id]) return false
    seenTask[id] = true
    return !/delet|cancel/i.test(str(t.status))
  })
  const arriving: Record<string, boolean> = {}
  const staysBy: Record<string, { cur: number; prev: number }> = {}
  for (const s of staysRes.rows) {
    const ci = str(s.check_in).slice(0, 10)
    arriving[str(s.listing_id) + '|' + ci] = true
    const m = mkt(s.listing_id)
    if (!m) continue
    const x = (staysBy[m] = staysBy[m] || { cur: 0, prev: 0 })
    if (ci >= from && ci <= to) x.cur++
    else if (ci >= prevFrom && ci <= prevTo) x.prev++
  }

  const blocks: Record<string, MarketBlock> = {}
  for (const m of BOARD_MARKETS) blocks[m] = blankBlock(m, supervisorsSetting[m] || [])
  for (const id of unitIds) { const u = units[id] as any; if (u.active) blocks[u.market].units++ }

  // ---- The schedule, day by day, per market (and the period before, for the change).
  const cleansIn: Record<string, CleanIn[]> = {}
  const depDone: { prop: string; at: string; who: string[]; m: MarketKey }[] = []
  for (const t of tasks) {
    if (str(t.type_department) !== 'housekeeping' || !isDepartureCleanName(t.name) || !t.reference_property_id) continue
    const m = mkt(t.reference_property_id)
    if (!m) continue
    const fin = t.finished_at ? str(t.finished_at) : ''
    if (fin) depDone.push({ prop: str(t.reference_property_id), at: fin, who: whoOf(t), m })
    const sd = str(t.scheduled_date).slice(0, 10)
    if (!sd) continue
    ;(cleansIn[m] = cleansIn[m] || []).push({
      scheduled: sd,
      finishedDay: fin ? etDay(fin) : null,
      finishedMin: fin ? etMin(fin) : null,
      started: !!t.started_at,
      assigned: whoOf(t).length > 0,
      turn: !!arriving[str(t.reference_property_id) + '|' + sd],
    })
  }
  const curDays = dayList(from, to), prevDays = dayList(prevFrom, prevTo)
  const allClean: CleanIn[] = []
  for (const m of BOARD_MARKETS) {
    const list = cleansIn[m] || []
    allClean.push(...list)
    const b = blocks[m]
    b.days = dayRows(list, curDays, today)
    b.today = dayRows(list, [today], today)[0]
    const cur = scheduleShares(b.days), prev = scheduleShares(dayRows(list, prevDays, today))
    b.kpis.onDay = { ...cur.onDay, prev: prev.onDay.value, prevN: prev.onDay.n }
    b.kpis.by4 = { ...cur.by4, prev: prev.by4.value, prevN: prev.by4.n }
  }

  // ---- Inspections: supervisor checks after a clean, what each supervisor did, what is open.
  const insp = tasks.filter(t => str(t.type_department) === 'inspection' && t.finished_at && whoOf(t).some(isInspector))
  const scoreOf: Record<string, number> = {}
  {
    const ids = insp.map(t => str(t.id))
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await db.from('inspection_results').select('task_id,pass_rate').in('task_id', ids.slice(i, i + 200))
      for (const r of (data || []) as any[]) if (r.pass_rate != null && Number.isFinite(Number(r.pass_rate))) scoreOf[str(r.task_id)] = Number(r.pass_rate)
    }
  }
  const inspByProp: Record<string, { at: string; who: string[] }[]> = {}
  for (const t of insp) if (t.reference_property_id) (inspByProp[str(t.reference_property_id)] = inspByProp[str(t.reference_property_id)] || []).push({ at: str(t.finished_at), who: whoOf(t) })
  const checkedOf = (c: { prop: string; at: string; who: string[] }) => {
    const lim = new Date(new Date(c.at).getTime() + CHECK_WINDOW_DAYS * 864e5).toISOString()
    return (inspByProp[c.prop] || []).some(i => i.at > c.at && i.at <= lim && i.who.some(w => isInspector(w) && !c.who.some(x => x === w)))
  }
  const chk: Record<string, { cur: number; curN: number; prev: number; prevN: number }> = {}
  for (const c of depDone) {
    const d = etDay(c.at)
    const x = (chk[c.m] = chk[c.m] || { cur: 0, curN: 0, prev: 0, prevN: 0 })
    if (d >= from && d <= to && d <= today) { x.curN++; if (checkedOf(c)) x.cur++ }
    else if (d >= prevFrom && d <= prevTo) { x.prevN++; if (checkedOf(c)) x.prev++ }
  }
  for (const m of BOARD_MARKETS) {
    const x = chk[m] || { cur: 0, curN: 0, prev: 0, prevN: 0 }
    blocks[m].kpis.checked = { value: pct(x.cur, x.curN), n: x.curN, prev: pct(x.prev, x.prevN), prevN: x.prevN }
  }

  // Supervisors: everyone named on the market list, plus anyone else who counts as an inspector and did one.
  const supNames: string[] = []
  const supMarkets: Record<string, string[]> = {}
  for (const k of Object.keys(supervisorsSetting)) for (const n of supervisorsSetting[k]) {
    if (supNames.indexOf(n) < 0) supNames.push(n)
    ;(supMarkets[n] = supMarkets[n] || []).push(k === 'All' ? 'All markets' : k)
  }
  const supOf = (raw: string): string | null => supNames.find(n => isPerson(raw, n)) || null
  const sups: Record<string, SupervisorRow> = {}
  const sup = (n: string) => (sups[n] = sups[n] || { name: n, markets: supMarkets[n] || [], inspections: 0, prevInspections: 0, afterClean: 0, daysActive: 0, passAvg: null, scored: 0, overdue: 0, dueToday: 0, lastAt: null, byMarket: {} })
  for (const n of supNames) sup(n)
  const passSum: Record<string, number> = {}, activeDays: Record<string, Record<string, boolean>> = {}
  const mPass: Record<string, { s: number; n: number }> = {}
  for (const t of insp) {
    const fin = str(t.finished_at), d = etDay(fin)
    const inCur = d >= from && d <= to, inPrev = d >= prevFrom && d <= prevTo
    if (!inCur && !inPrev) continue
    const m = mkt(t.reference_property_id)
    const prop = str(t.reference_property_id)
    // Did it follow a departure clean finished in the 3 days before?
    const floor = new Date(new Date(fin).getTime() - CHECK_WINDOW_DAYS * 864e5).toISOString()
    const after = !!prop && depDone.some(c => c.prop === prop && c.at < fin && c.at >= floor)
    const names = whoOf(t).filter(isInspector)
    const credited: Record<string, boolean> = {}
    for (const raw of names) {
      const n = supOf(raw) || raw
      if (credited[n]) continue
      credited[n] = true
      const s = sup(n)
      if (inPrev) { s.prevInspections++; continue }
      s.inspections++
      if (after) s.afterClean++
      ;(activeDays[n] = activeDays[n] || {})[d] = true
      if (!s.lastAt || fin > s.lastAt) s.lastAt = fin
      if (m) s.byMarket[m] = (s.byMarket[m] || 0) + 1
      const sc = scoreOf[str(t.id)]
      if (sc != null) { s.scored++; passSum[n] = (passSum[n] || 0) + sc }
    }
    if (inCur && m) {
      blocks[m].inspections.supervisorDone++
      if (after) blocks[m].inspections.afterClean++
      const sc = scoreOf[str(t.id)]
      if (sc != null) { const x = (mPass[m] = mPass[m] || { s: 0, n: 0 }); x.s += sc; x.n++ }
    }
  }
  for (const n of Object.keys(sups)) {
    const s = sups[n]
    s.daysActive = Object.keys(activeDays[n] || {}).length
    s.passAvg = s.scored ? Math.round((passSum[n] / s.scored) * 10) / 10 : null
  }
  for (const m of BOARD_MARKETS) { const x = mPass[m]; blocks[m].inspections.scored = x ? x.n : 0; blocks[m].inspections.passAvg = x ? Math.round((x.s / x.n) * 10) / 10 : null }

  // Open unit inspections: overdue (day passed) and due today, by market and by the supervisor on them.
  for (const t of openInspRes.rows) {
    if (/delet|cancel/i.test(str(t.status)) || !t.reference_property_id) continue
    const u = units[str(t.reference_property_id)]
    if (!u) continue
    const date = str(t.scheduled_date).slice(0, 10)
    const who = whoOf(t)
    const b = blocks[u.market]
    if (date === today) {
      b.inspections.dueToday++
      for (const raw of who) { const n = supOf(raw); if (n) sup(n).dueToday++ }
      continue
    }
    b.inspections.overdue.push({ id: str(t.id), name: str(t.name).slice(0, 140), unit: u.unit, building: u.building, date, daysLate: daysBetween(date, today), who })
    for (const raw of who) { const n = supOf(raw); if (n) sup(n).overdue++ }
  }
  for (const m of BOARD_MARKETS) {
    const b = blocks[m]
    b.inspections.overdue.sort((a, c) => c.daysLate - a.daysLate || a.unit.localeCompare(c.unit))
    b.kpis.overdue = { value: b.inspections.overdue.length, n: b.inspections.overdue.length, prev: null, prevN: 0 }
  }

  // ---- Guests: reviews against each unit's normal, low reviews, guest issues.
  try {
    const since = plusDays(prevFrom, -365)
    const { rows: revs, truncated } = await pageRows<any>((a, b) => db.from('guesty_reviews')
      .select('id,listing_id,rating,channel,created_at,removed_at,excluded_from_score,cc:raw->rawReview->>category_ratings_cleanliness')
      .gte('created_at', since).order('created_at').order('id').range(a, b), 20)
    if (truncated) degraded.push('Reviews: more than could be read; the normals lean on fewer reviews')
    const kept = revs.filter(r => !r.removed_at && !r.excluded_from_score && units[str(r.listing_id)])
    const bld = (lid: string) => units[lid]?.building || ''
    const normalsFor = (end: string) => {
      const start = plusDays(end, -365)
      const base = kept.filter(r => { const d = str(r.created_at).slice(0, 10); return d >= start && d < end })
      const overall: RatingIn[] = base.filter(r => Number(r.rating) > 0).map(r => ({ listing: str(r.listing_id), building: bld(str(r.listing_id)), group: channelGroup(r.channel), v: Math.min(5, Number(r.rating)) }))
      const clean: RatingIn[] = base.filter(r => Number(r.cc) > 0).map(r => ({ listing: str(r.listing_id), building: bld(str(r.listing_id)), group: 'airbnb', v: Math.min(5, Number(r.cc)) }))
      return { overall: normsOf(overall), clean: normsOf(clean) }
    }
    const nCur = normalsFor(from), nPrev = normalsFor(prevFrom)
    type Acc = { n: number; sum: number; gap: number; cn: number; cgap: number; low: number }
    const acc = (): Acc => ({ n: 0, sum: 0, gap: 0, cn: 0, cgap: 0, low: 0 })
    const cur: Record<string, Acc> = {}, prev: Record<string, Acc> = {}
    const perUnit: Record<string, { n: number; sum: number; normSum: number; low: number }> = {}
    for (const r of kept) {
      const d = str(r.created_at).slice(0, 10)
      const isCur = d >= from && d <= to, isPrev = d >= prevFrom && d <= prevTo
      if (!isCur && !isPrev) continue
      const lid = str(r.listing_id), u = units[lid]
      const norms = isCur ? nCur : nPrev
      const x = isCur ? (cur[u.market] = cur[u.market] || acc()) : (prev[u.market] = prev[u.market] || acc())
      const v = Number(r.rating)
      if (v > 0) {
        const nm = norms.overall(lid, u.building, channelGroup(r.channel))
        x.n++; x.sum += Math.min(5, v); x.gap += Math.min(5, v) - nm
        if (isLowReview(v, r.channel)) x.low++
        if (isCur) { const p = (perUnit[lid] = perUnit[lid] || { n: 0, sum: 0, normSum: 0, low: 0 }); p.n++; p.sum += Math.min(5, v); p.normSum += nm; if (isLowReview(v, r.channel)) p.low++ }
      }
      const c = Number(r.cc)
      if (c > 0) { x.cn++; x.cgap += Math.min(5, c) - norms.clean(lid, u.building, 'airbnb') }
    }
    for (const m of BOARD_MARKETS) {
      const c = cur[m] || acc(), p = prev[m] || acc()
      const g = blocks[m].guests
      g.reviews = c.n; g.avg = c.n ? Math.round((c.sum / c.n) * 100) / 100 : null
      g.vsNorm = c.n ? c.gap / c.n : null; g.cleanN = c.cn; g.cleanVsNorm = c.cn ? c.cgap / c.cn : null; g.low = c.low
      blocks[m].kpis.guest = { value: g.vsNorm, n: c.n, prev: p.n ? p.gap / p.n : null, prevN: p.n }
      blocks[m].kpis.clean = { value: g.cleanVsNorm, n: c.cn, prev: p.cn ? p.cgap / p.cn : null, prevN: p.cn }
    }
    for (const lid of Object.keys(perUnit)) {
      const p = perUnit[lid], u = units[lid]
      const avg = p.sum / p.n, norm = p.normSum / p.n, gap = avg - norm
      if (gap <= -0.15 || p.low) blocks[u.market].guests.below.push({ listingId: lid, unit: u.unit, building: u.building, n: p.n, avg: Math.round(avg * 100) / 100, norm: Math.round(norm * 100) / 100, gap: Math.round(gap * 100) / 100, low: p.low })
    }
    for (const m of BOARD_MARKETS) blocks[m].guests.below.sort((a, b) => a.gap - b.gap).splice(12)
  } catch (e: any) { degraded.push('Reviews: ' + str(e?.message || e).slice(0, 120)) }

  try {
    const { rows: gl } = await pageRows<any>((a, b) => db.from('glitches').select('id,listing_id,status,created_at,closed_at')
      .gte('created_at', new Date(prevFrom + 'T00:00:00-05:00').toISOString()).order('created_at').order('id').range(a, b), 5)
    const { rows: openGl } = await pageRows<any>((a, b) => db.from('glitches').select('id,listing_id,status').not('status', 'in', '("done","resolved","closed")').order('id').range(a, b), 3)
    const nowMs = Date.now()
    const fx: Record<string, { cur: number; curN: number; prev: number; prevN: number; issues: number }> = {}
    for (const g of gl) {
      const m = mkt(g.listing_id)
      if (!m) continue
      const d = etDay(str(g.created_at))
      const isCur = d >= from && d <= to, isPrev = d >= prevFrom && d <= prevTo
      if (!isCur && !isPrev) continue
      const opened = Date.parse(str(g.created_at)), closed = g.closed_at ? Date.parse(str(g.closed_at)) : NaN
      const closedDone = Number.isFinite(closed) || /done|resolved|closed/i.test(str(g.status))
      const within = Number.isFinite(closed) && closed - opened <= FIXED_WITHIN_H * 3600e3
      const decided = within || nowMs - opened > FIXED_WITHIN_H * 3600e3 || (closedDone && !Number.isFinite(closed))
      const x = (fx[m] = fx[m] || { cur: 0, curN: 0, prev: 0, prevN: 0, issues: 0 })
      if (isCur) { x.issues++; if (decided) { x.curN++; if (within) x.cur++ } }
      else if (decided) { x.prevN++; if (within) x.prev++ }
    }
    const openBy: Record<string, number> = {}
    for (const g of openGl) { const m = mkt(g.listing_id); if (m) openBy[m] = (openBy[m] || 0) + 1 }
    for (const m of BOARD_MARKETS) {
      const x = fx[m] || { cur: 0, curN: 0, prev: 0, prevN: 0, issues: 0 }
      const g = blocks[m].guests
      g.issues = x.issues; g.issuesOpen = openBy[m] || 0; g.fixed48 = x.cur
      g.stays = staysBy[m]?.cur || 0
      g.issuesPer100 = g.stays ? Math.round((x.issues / g.stays) * 1000) / 10 : null
      blocks[m].kpis.fixed48 = { value: pct(x.cur, x.curN), n: x.curN, prev: pct(x.prev, x.prevN), prevN: x.prevN }
    }
  } catch (e: any) { degraded.push('Guest issues: ' + str(e?.message || e).slice(0, 120)) }

  // ---- New units: created in Guesty in the last 90 days, live or not (the GM page's own listing states).
  try {
    const { buildGmHome } = await import('./gm-home')
    const gm = await Promise.race([buildGmHome(), new Promise<null>(r => setTimeout(() => r(null), 25_000))])
    const rows = gm && gm.listings ? gm.listings.rows : null
    if (!rows) degraded.push('New units: the listing states took too long')
    else {
      for (const r of rows) {
        const u = units[r.id]
        if (!u || r.age == null || r.age > NEW_UNIT_DAYS || r.state === 'inactive') continue
        blocks[u.market].newUnits.push({ id: r.id, unit: u.unit, building: u.building, createdAt: r.createdAt, age: r.age, live: r.state === 'live', state: r.stateLabel, why: r.why, toFirstBooking: r.toFirstBooking })
      }
      for (const m of BOARD_MARKETS) {
        const list = blocks[m].newUnits
        list.sort((a, b) => (a.live ? 1 : 0) - (b.live ? 1 : 0) || (b.age ?? 0) - (a.age ?? 0))
        const live = list.filter(x => x.live).length
        blocks[m].kpis.newLive = { value: pct(live, list.length), n: list.length, prev: null, prevN: 0 }
      }
    }
  } catch (e: any) { degraded.push('New units: ' + str(e?.message || e).slice(0, 120)) }

  // ---- All markets together: the same counts summed (never an average of percentages).
  const all = blankBlock('All', [])
  all.units = BOARD_MARKETS.reduce((s, m) => s + blocks[m].units, 0)
  all.days = dayRows(allClean, curDays, today)
  all.today = dayRows(allClean, [today], today)[0]
  {
    const cur = scheduleShares(all.days), prev = scheduleShares(dayRows(allClean, prevDays, today))
    all.kpis.onDay = { ...cur.onDay, prev: prev.onDay.value, prevN: prev.onDay.n }
    all.kpis.by4 = { ...cur.by4, prev: prev.by4.value, prevN: prev.by4.n }
  }
  const sumRead = (k: KpiKey, wt: 'n' | 'count' = 'n'): Reading => {
    let vs = 0, n = 0, ps = 0, pn = 0, any = false, anyP = false
    for (const m of BOARD_MARKETS) {
      const r = blocks[m].kpis[k]
      if (!r) continue
      if (wt === 'count') { if (r.value != null) { vs += r.value; any = true } continue }
      if (r.value != null && r.n) { vs += r.value * r.n; n += r.n; any = true }
      if (r.prev != null && r.prevN) { ps += r.prev * r.prevN; pn += r.prevN; anyP = true }
    }
    if (wt === 'count') return { value: any ? vs : null, n: vs, prev: null, prevN: 0 }
    return { value: any && n ? vs / n : null, n, prev: anyP && pn ? ps / pn : null, prevN: pn }
  }
  for (const k of ['checked', 'guest', 'clean', 'fixed48', 'newLive'] as KpiKey[]) all.kpis[k] = sumRead(k)
  all.kpis.overdue = sumRead('overdue', 'count')
  for (const m of BOARD_MARKETS) {
    const b = blocks[m]
    all.inspections.supervisorDone += b.inspections.supervisorDone
    all.inspections.afterClean += b.inspections.afterClean
    all.inspections.scored += b.inspections.scored
    all.inspections.dueToday += b.inspections.dueToday
    all.inspections.overdue.push(...b.inspections.overdue)
    all.guests.reviews += b.guests.reviews; all.guests.low += b.guests.low; all.guests.cleanN += b.guests.cleanN
    all.guests.issues += b.guests.issues; all.guests.issuesOpen += b.guests.issuesOpen; all.guests.fixed48 += b.guests.fixed48; all.guests.stays += b.guests.stays
    all.guests.below.push(...b.guests.below)
    all.newUnits.push(...b.newUnits)
  }
  {
    let s = 0, n = 0
    for (const m of BOARD_MARKETS) { const b = blocks[m]; if (b.inspections.passAvg != null) { s += b.inspections.passAvg * b.inspections.scored; n += b.inspections.scored } }
    all.inspections.passAvg = n ? Math.round((s / n) * 10) / 10 : null
    let rs = 0
    for (const m of BOARD_MARKETS) { const g = blocks[m].guests; if (g.avg != null) rs += g.avg * g.reviews }
    all.guests.avg = all.guests.reviews ? Math.round((rs / all.guests.reviews) * 100) / 100 : null
    all.guests.vsNorm = all.kpis.guest?.value ?? null
    all.guests.cleanVsNorm = all.kpis.clean?.value ?? null
    all.guests.issuesPer100 = all.guests.stays ? Math.round((all.guests.issues / all.guests.stays) * 1000) / 10 : null
    all.inspections.overdue.sort((a, c) => c.daysLate - a.daysLate)
    all.guests.below.sort((a, c) => a.gap - c.gap).splice(15)
  }

  const supervisors = Object.keys(sups).map(n => sups[n])
    .filter(s => s.markets.length || s.inspections || s.overdue || s.prevInspections)
    .sort((a, b) => (b.markets.length ? 1 : 0) - (a.markets.length ? 1 : 0) || b.inspections - a.inspections || a.name.localeCompare(b.name))

  return { ok: true, at, today, from, to, prevFrom, prevTo, targets, supervisorsSetting, markets: BOARD_MARKETS.map(m => blocks[m]), all, supervisors, degraded }
}

