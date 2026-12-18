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
export function runningLate(tasks: CcTask[], extra: TodayExtra, nowMin: number, nowMs: number): LateRow[] {
  const out: LateRow[] = []
  for (const t of tasks) {
    if (!isDep(t) || t.done) continue
    const arr = t.listingId ? extra.arrivals[t.listingId] : undefined
    if (!t.sameDay && arr == null) continue
    const ci = minsOf(arr)
    let why = ''
    if (!t.started && (nowMin >= 12 * 60 || nowMin >= ci - 180)) why = `Not started · guest at ${clock(ci)}`
    else if (t.started && t.startedAt && t.kpiMin) { const ran = Math.round((nowMs - Date.parse(t.startedAt)) / 60000); if (ran > t.kpiMin) why = `${ran - t.kpiMin} min over KPI · guest at ${clock(ci)}` }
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
