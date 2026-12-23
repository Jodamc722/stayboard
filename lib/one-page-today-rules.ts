// THE OPS VIEW OF TODAY for a market desk (Jon, 2026-12-18 8:34 AM ET: "Their today board should be very very
// different. It should be the ops view of today... the today board you're showing is really the customer service
// board."). Pure, so tests run it. Inputs are the day's Breezeway tasks as /api/command-center gives them (CcTask) and
// the small extras from /api/one-page/today (arrival times, field issues, open/close). No guest names anywhere here.
import type { CcTask } from './command-center-rules'

export type TodayExtra = {
  /** listingId → check-in time "16:00" for today's arrivals in the market */
  arrivals: Record<string, string>
  /** maintenance / safety glitches open on a unit that turns or arrives today: unit + category only */
  issues: { id: string; unit: string; listingId: string | null; category: string; since: string }[]
  openClose: { opened: boolean; closed: boolean; openedBy: string | null; closedBy: string | null }
  /** listingIds with a guest in house tonight (check-in on or before today, check-out after today). */
  occupied?: string[]
}
export type Tile = { key: string; label: string; value: string; sub?: string; now?: boolean }
export type CleanState = 'not started' | 'in progress' | 'done'
export type TurnRow = { id: string; unit: string; time: string; mins: number; state: CleanState; who: string; task: CcTask }
export type LateRow = { id: string; unit: string; why: string; who: string; task: CcTask }
export type LoadRow = { person: string; kpiMin: number; doneMin: number; pct: number; cleans: number; open: number }

const isDep = (t: CcTask) => t.kind === 'departures'
export const unitLabel = (t: Pick<CcTask, 'unit' | 'building'>) => t.unit || t.building || 'Unit'
/** "16:00" / "4:00 PM" → minutes after midnight; 4 PM when unknown (the default check-in). */
export function minsOf(time: string | null | undefined): number {
  const s = String(time || '').trim().toLowerCase()
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/.exec(s)
  if (!m) return 16 * 60
  let h = Number(m[1]) % 24; const mm = Number(m[2] || 0)
  if (m[3] === 'pm' && h < 12) h += 12
  if (m[3] === 'am' && h === 12) h = 0
  return h * 60 + mm
}
export function clock(mins: number): string { const h = Math.floor(mins / 60), m = mins % 60, ap = h >= 12 ? 'PM' : 'AM'; const h12 = h % 12 || 12; return m ? `${h12}:${String(m).padStart(2, '0')} ${ap}` : `${h12} ${ap}` }
export const stateOf = (t: CcTask): CleanState => t.done ? 'done' : t.started ? 'in progress' : 'not started'
const whoOf = (t: CcTask) => t.assignees.length ? t.assignees.map(a => a.split(/\s+/)[0]).join(' + ') : ''
/** Actual minutes of a finished clean, when both stamps exist and make sense (5 min to 12 h). */
export function actualMin(t: CcTask): number | null {
  if (!t.startedAt || !t.finishedAt) return null
  const m = Math.round((Date.parse(t.finishedAt) - Date.parse(t.startedAt)) / 60000)
  return Number.isFinite(m) && m >= 5 && m <= 720 ? m : null
}

/** One market's tasks: the desk's board market (Miami | Broward | North), or everything on All. */
export const inMarket = (tasks: CcTask[], market: string) => market === 'All' ? tasks : tasks.filter(t => t.market === market)

/** The six tiles, left to right. Only "To assign" can be red. KPI tiles say "—" when the stamps aren't visible. */
export function todayTiles(tasks: CcTask[], extra: TodayExtra, kpiView: boolean): Tile[] {
  const dep = tasks.filter(isDep)
  const done = dep.filter(t => t.done)
  const toAssign = dep.filter(t => !t.done && !t.assignees.length).length
  const timed = done.map(t => ({ a: actualMin(t), k: t.kpiMin || 0 })).filter(x => x.a != null && x.k > 0) as { a: number; k: number }[]
  const avg = (xs: number[]) => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0
  const turns = dep.filter(t => t.sameDay || (t.listingId && extra.arrivals[t.listingId] != null))
  const insp = tasks.filter(t => t.kind === 'inspections')
  const h = (m: number) => (m / 60).toFixed(1) + ' h'
  return [
    { key: 'cleans', label: 'Cleans done', value: `${done.length} / ${dep.length}` },
    { key: 'assign', label: 'To assign', value: String(toAssign), now: toAssign > 0 },
    { key: 'hours', label: 'Hours per clean', value: kpiView && timed.length ? h(avg(timed.map(x => x.a))) : '—', sub: kpiView && timed.length ? 'KPI ' + h(avg(timed.map(x => x.k))) : kpiView ? 'No finished cleans yet' : 'Owner view only' },
    { key: 'within', label: 'Within KPI', value: kpiView && timed.length ? Math.round(100 * timed.filter(x => x.a <= x.k).length / timed.length) + '%' : '—', sub: kpiView && timed.length ? `${timed.length} timed` : undefined },
    { key: 'ready', label: 'Turns ready', value: turns.length ? Math.round(100 * turns.filter(t => t.done).length / turns.length) + '%' : '—', sub: turns.length ? `${turns.filter(t => t.done).length} of ${turns.length} before check-in` : 'No turns today' },
    { key: 'insp', label: 'Inspections done', value: `${insp.filter(t => t.done).length} / ${insp.length}` },
  ]
}

/** Same-day turns, soonest arrival first. */
export function turnsFirst(tasks: CcTask[], extra: TodayExtra): TurnRow[] {
  return tasks.filter(t => isDep(t) && (t.sameDay || (t.listingId && extra.arrivals[t.listingId] != null)))
    .map(t => { const mins = minsOf(t.listingId ? extra.arrivals[t.listingId] : null); return { id: t.id, unit: unitLabel(t), time: clock(mins), mins, state: stateOf(t), who: whoOf(t), task: t } })
    .sort((a, b) => Number(a.state === 'done') - Number(b.state === 'done') || a.mins - b.mins || a.unit.localeCompare(b.unit))
}

/** Departure cleans nobody holds yet (turns first). */
export function toAssign(tasks: CcTask[], extra: TodayExtra): CcTask[] {
  const arr = (t: CcTask) => !!(t.sameDay || (t.listingId && extra.arrivals[t.listingId] != null))
  return tasks.filter(t => isDep(t) && !t.done && !t.assignees.length).sort((a, b) => Number(arr(b)) - Number(arr(a)) || unitLabel(a).localeCompare(unitLabel(b)))
}

/**
 * Running late: a turn (guest arrives today) that is not started by noon, not started within 3 h of check-in, or in
 * progress longer than its KPI minutes.
 */
/** "25 min over KPI", "1 h 5 min over KPI"; past 2 h the start stamp is likely wrong (Mia 12-18). */
export function overWord(min: number): string {
  if (min > 120) return '2 h+ over, check time'
  if (min >= 60) return `${Math.floor(min / 60)} h${min % 60 ? ' ' + (min % 60) + ' min' : ''} over KPI`
  return `${min} min over KPI`
}
export function runningLate(tasks: CcTask[], extra: TodayExtra, nowMin: number, nowMs: number): LateRow[] {
  const out: LateRow[] = []
  for (const t of tasks) {
    if (!isDep(t) || t.done) continue
    const arr = t.listingId ? extra.arrivals[t.listingId] : undefined
    if (!t.sameDay && arr == null) continue
    const ci = minsOf(arr)
    let why = ''
    if (!t.started && (nowMin >= 12 * 60 || nowMin >= ci - 180)) why = `Not started · guest at ${clock(ci)}`
    else if (t.started && t.startedAt && t.kpiMin) { const ran = Math.round((nowMs - Date.parse(t.startedAt)) / 60000); if (ran > t.kpiMin) why = `${overWord(ran - t.kpiMin)} · guest at ${clock(ci)}` }
    if (why) out.push({ id: t.id, unit: unitLabel(t), why, who: whoOf(t) || 'No one', task: t })
  }
  return out
}

/** Inspections still due today (done ones drop off). */
export const inspectionsDue = (tasks: CcTask[]) => tasks.filter(t => t.kind === 'inspections' && !t.done).sort((a, b) => unitLabel(a).localeCompare(unitLabel(b)))

/** Load per person holding work in this market: their departure cleans' KPI minutes against the shift. */
export function loads(tasks: CcTask[], shiftMin: number): LoadRow[] {
  const by = new Map<string, LoadRow>()
  for (const t of tasks) for (const p of t.assignees) {
    const r = by.get(p) || { person: p, kpiMin: 0, doneMin: 0, pct: 0, cleans: 0, open: 0 }
    if (isDep(t)) { r.cleans++; r.kpiMin += t.kpiMin || 0; if (t.done) r.doneMin += t.kpiMin || 0 }
    if (!t.done) r.open++
    by.set(p, r)
  }
  const shift = shiftMin > 0 ? shiftMin : 480
  return Array.from(by.values()).map(r => ({ ...r, pct: Math.round(100 * r.kpiMin / shift) })).sort((a, b) => b.kpiMin - a.kpiMin || a.person.localeCompare(b.person))
}

/** Field issues the API returns are already scoped; the view drops any on a unit whose clean is done and has no arrival. */
export function fieldIssues(extra: TodayExtra): TodayExtra['issues'] { return extra.issues.slice().sort((a, b) => a.since.localeCompare(b.since)) }

/** Is this glitch a field issue? Maintenance or safety categories only; never guest-service, cleanliness or refund rows. */
export const FIELD_CATEGORY = /^(maintenance|safety)/i

// ROUND 3 (Jon 2026-12-18 10:39 AM ET: "the today page should also be very clean"). Today = one counts line, then the
// day's work by building, time-ordered, the at-risk ones first. KPIs moved to the Dashboard tab.
export type CountsLine = { departures: number; arrivals: number; turnsReady: number; turns: number; unassigned: number; inspDone: number; insp: number }
export function todayCounts(tasks: CcTask[], extra: TodayExtra): CountsLine {
  const dep = tasks.filter(isDep)
  const turns = dep.filter(t => t.sameDay || (t.listingId && extra.arrivals[t.listingId] != null))
  const insp = tasks.filter(t => t.kind === 'inspections')
  return { departures: dep.length, arrivals: Object.keys(extra.arrivals).length, turnsReady: turns.filter(t => t.done).length, turns: turns.length,
    unassigned: tasks.filter(t => !t.done && !t.assignees.length).length, inspDone: insp.filter(t => t.done).length, insp: insp.length }
}

export type WorkRow = { id: string; unit: string; what: string; when: string; mins: number; who: string; state: CleanState; late: string; task: CcTask }
export type WorkGroup = { building: string; late: number; first: number; rows: WorkRow[] }
const KIND_WORD: Record<string, string> = { departures: 'Departure clean', strips: 'Strip' }
/**
 * The day's work grouped by building. Inside a building: late rows first, then open rows by guest arrival (turns) or
 * 11 AM, then done rows. Buildings: any with a late row first, then by their earliest open row.
 */
export function workByBuilding(tasks: CcTask[], extra: TodayExtra, nowMin: number, nowMs: number): WorkGroup[] {
  const lateBy = new Map(runningLate(tasks, extra, nowMin, nowMs).map(r => [r.id, r.why]))
  const groups = new Map<string, WorkGroup>()
  for (const t of tasks) {
    const arr = t.listingId ? extra.arrivals[t.listingId] : undefined
    const turn = isDep(t) && (t.sameDay || arr != null)
    const mins = turn ? minsOf(arr) : 11 * 60
    const b = t.building || unitLabel(t)
    const g = groups.get(b) || { building: b, late: 0, first: 24 * 60, rows: [] }
    const late = lateBy.get(t.id) || ''
    if (late) g.late++
    if (!t.done) g.first = Math.min(g.first, mins)
    g.rows.push({ id: t.id, unit: unitLabel(t), what: (KIND_WORD[t.kind] || t.name || (t.kind === 'inspections' ? 'Inspection' : 'Task')) + (turn ? ' · guest at ' + clock(mins) : ''), when: turn ? clock(mins) : '', mins,
      who: whoOf(t), state: stateOf(t), late, task: t })
    groups.set(b, g)
  }
  const rank = (r: WorkRow) => (r.late ? 0 : r.state === 'done' ? 2 : 1)
  for (const g of Array.from(groups.values())) g.rows.sort((a, b) => rank(a) - rank(b) || a.mins - b.mins || a.unit.localeCompare(b.unit))
  return Array.from(groups.values()).sort((a, b) => Number(b.late > 0) - Number(a.late > 0) || a.first - b.first || a.building.localeCompare(b.building))
}
/** RETHINK (Jon 12-18 20:42Z "too long"): the "Needs you" box = running late, or open with no one on it. Turns
 *  (a guest arriving) first by arrival, then the rest. Each says why in a few words: "No one · by 4 PM". */
export type NeedRow = { id: string; unit: string; why: string; row: WorkRow | null; mins: number; late: boolean }
/** Mia 12-18: also a same-day job held only by people who are off shift ("Jorge is off shift"), and an open field
 *  issue on a unit with a guest arriving today ("Open issue · guest 4 PM"). */
/** Mia live review 12-18: opts.urgent(row) names a reason a job always needs a lead (a guest-reported issue not started,
 *  a door or lock). Those rows sort right after the late ones. */
/** Minutes before a guest arrives that a not-started same-day turn turns red in Needs you. */
export const AT_RISK_MIN = 180
/** Issues a guest in the unit is waiting on: lock/door, AC, water / hot water. */
export const WAITING = /\b(?:door|locks?|locking|locked out|keypad|a\/?c|air ?con\w*|hvac|cooling|not cooling|thermostat|water|hot water|no water|leak\w*)\b/i
export function needsYou(groups: WorkGroup[], opts: { onShift?: Record<string, unknown> | null; issues?: TodayExtra['issues']; arrivals?: Record<string, string>; urgent?: (r: WorkRow) => string; nowMin?: number; occupied?: string[] } = {}): NeedRow[] {
  // ORDER (ops thread 12-21): 0 running late or a same-day turn not started (the only red lines), 1 a job with no one
  // on it, 2 a guest/door issue not started (navy), 3 off-shift holders and open issues on arrival units.
  const out: (NeedRow & { rank: number })[] = []
  const shift = opts.onShift || null
  const occ = new Set(opts.occupied || [])
  for (const g of groups) for (const r of g.rows) {
    if (r.state === 'done') continue
    const base = { id: r.id, unit: r.unit, row: r, mins: r.mins }
    const urgent = opts.urgent ? opts.urgent(r) : ''
    if (r.late) out.push({ ...base, why: r.late, late: true, rank: 0 })
    // A same-day turn not started with the guest due within 3 hours is at risk (red, first).
    else if (opts.nowMin != null && r.when && r.state === 'not started' && isDep(r.task) && r.mins - opts.nowMin <= AT_RISK_MIN) {
      const off = shift && r.task.assignees.length && r.task.assignees.every(p => !shift[p])
      out.push({ ...base, why: (!r.who ? 'No one' : off ? r.who + (r.task.assignees.length > 1 ? ' are' : ' is') + ' off shift' : r.who.split(/\s+/)[0] + ' · not started') + ' · guest ' + r.when, late: true, rank: 0 })
    }
    else if (!r.who) out.push({ ...base, why: 'No one' + (r.when ? ' · by ' + r.when : ''), late: false, rank: 1 })
    // Mia 12-18: the reason says who holds it and the state, not the title again: "Door/lock · Ernesto · not started".
    else if (urgent) {
      // RED RULE (ops thread + Mia 12-21): a guest waiting on a lock/door, AC or water fix (not started, guest in house) is "now".
      const waiting = r.state === 'not started' && !!r.task.listingId && occ.has(r.task.listingId) && WAITING.test(r.task.name || '')
      out.push({ ...base, why: [urgent === 'Door/lock' ? urgent : '', r.who.split(/\s+/)[0], r.state].filter(Boolean).join(' · ') + (waiting ? ' · guest in' : ''), late: waiting, rank: waiting ? 0 : 2 })
    }
    else if (shift && r.task.assignees.length && r.task.assignees.every(p => !shift[p])) out.push({ ...base, why: r.task.assignees.map(p => p.split(/\s+/)[0]).join(' + ') + (r.task.assignees.length > 1 ? ' are' : ' is') + ' off shift', late: false, rank: 3 })
  }
  for (const i of opts.issues || []) {
    const at = i.listingId && opts.arrivals ? opts.arrivals[i.listingId] : undefined
    if (at == null) continue
    const m = minsOf(at)
    // One row per unit (Mia 12-18): an issue on a unit already listed joins that row's reason.
    const same = out.find(n => n.row?.task.listingId === i.listingId)
    if (same) { if (!/open issue/.test(same.why)) same.why += ' · open issue'; continue }
    out.push({ id: 'issue-' + i.id, unit: i.unit, why: 'Open issue · guest ' + clock(m), row: null, mins: m, late: false, rank: 3 })
  }
  return out.sort((a, b) => a.rank - b.rank || a.mins - b.mins || a.unit.localeCompare(b.unit)).map(({ rank: _r, ...n }) => n)
}

/* ── Today in place (Jon 12-21 "Mefge" on the ops thread's list): grouped by team member by default, By property as
   a switch. Housekeepers first (anyone holding a departure clean today, most cleans first), then everyone else; the jobs with
   no one on them sit in a tray on top. Finished jobs stay, faded, at the bottom of each card. ── */
export type PersonGroup = { person: string; hk: boolean; cleans: number; open: number; done: number; rows: WorkRow[] }
const rowRank = (r: WorkRow) => (r.late ? 0 : r.state === 'done' ? 2 : 1)
const byTime = (a: WorkRow, b: WorkRow) => rowRank(a) - rowRank(b) || a.mins - b.mins || a.unit.localeCompare(b.unit)
/** Rows by person. A shared job sits under each person on it. `unassigned` = open jobs with no one (done ones drop). */
export function workByPerson(groups: WorkGroup[]): { unassigned: WorkRow[]; people: PersonGroup[] } {
  const unassigned: WorkRow[] = []
  const map = new Map<string, PersonGroup>()
  for (const g of groups) for (const r of g.rows) {
    if (!r.task.assignees.length) { if (r.state !== 'done') unassigned.push(r); continue }
    for (const p of r.task.assignees) {
      const pg = map.get(p) || { person: p, hk: false, cleans: 0, open: 0, done: 0, rows: [] }
      if (r.task.kind === 'departures') { pg.hk = true; pg.cleans++ }
      if (r.state === 'done') pg.done++; else pg.open++
      pg.rows.push(r)
      map.set(p, pg)
    }
  }
  const people = Array.from(map.values())
  for (const p of people) p.rows.sort(byTime)
  unassigned.sort(byTime)
  // People with open work first (all-done cards sink), then housekeepers (most departure cleans first: a supervisor helping on one clean comes after the cleaners), then
  // people with a late job, then most open work, then name.
  people.sort((a, b) => Number(b.open > 0) - Number(a.open > 0) || b.cleans - a.cleans || Number(b.rows.some(r => r.late)) - Number(a.rows.some(r => r.late)) || b.open - a.open || a.person.localeCompare(b.person))
  return { unassigned, people }
}
export type UnitGroup = { unit: string; rows: WorkRow[]; done: boolean }
/** By property: inside a building, one entry per unit with its jobs (building > unit > tasks). Units keep the
 *  building's order (late, then guest arrival); a unit with everything done goes last. */
export function unitsOf(g: WorkGroup): UnitGroup[] {
  const map = new Map<string, UnitGroup>()
  for (const r of g.rows) { const u = map.get(r.unit) || { unit: r.unit, rows: [], done: true }; u.rows.push(r); if (r.state !== 'done') u.done = false; map.set(r.unit, u) }
  return Array.from(map.values()).sort((a, b) => Number(a.done) - Number(b.done))
}
/** A team-written Breezeway note ("NOTE (ana, Dec 21, 9:10 AM): unit already clean") from the task description.
 *  Only NOTE lines come back (never the rest of the description, which can hold codes); the newest first line. */
export function noteOf(description: string | null | undefined): string {
  const line = String(description || '').split('\n').find(l => /^NOTE \([^)]*\):/.test(l.trim()))
  return line ? line.trim().replace(/^NOTE \(([^,)]*)[^)]*\):\s*/, (_m, who) => (who ? who.charAt(0).toUpperCase() + who.slice(1) + ': ' : '')).slice(0, 160) : ''
}
