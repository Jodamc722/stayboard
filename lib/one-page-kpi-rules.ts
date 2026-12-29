// KPI DAY (Jon 2026-12-18 22:27Z): "We need to schedule based on the KPI hours for their day, so if they have four cleans
// at two hours, they should work eight hours." Plan = the KPI hours of the departure cleans on a person's day (labor
// $/clean ÷ $20, the same as /api/hk-kpi). Other tasks still show and count, but labelled apart. Track = Homebase total
// clocked hours vs the KPI hours earned (done cleans). Over/under is a navy bold flag, never red. Pure, so tests run it.

export type KpiTask = { kind: string; done?: boolean; kpiMin?: number | null; assignees: string[] }
export type KpiDay = { person: string; kpiMin: number; cleans: number; other: number; doneKpiMin: number }

const isClean = (k: string) => k === 'departures'
/** Each person's KPI day. A clean held by two people splits its KPI minutes between them. */
export function kpiDays(tasks: KpiTask[]): KpiDay[] {
  const by = new Map<string, KpiDay>()
  for (const t of tasks) {
    const n = t.assignees.length
    for (const p of t.assignees) {
      const r = by.get(p) || { person: p, kpiMin: 0, cleans: 0, other: 0, doneKpiMin: 0 }
      if (isClean(t.kind)) { const m = (t.kpiMin || 0) / n; r.cleans++; r.kpiMin += m; if (t.done) r.doneKpiMin += m }
      else r.other++
      by.set(p, r)
    }
  }
  return Array.from(by.values()).map(r => ({ ...r, kpiMin: Math.round(r.kpiMin), doneKpiMin: Math.round(r.doneKpiMin) }))
    .sort((a, b) => b.kpiMin - a.kpiMin || a.person.localeCompare(b.person))
}
/** "1.5 h", "8 h". */
export const hrs = (min: number) => { const h = Math.round(min / 6) / 10; return (Number.isInteger(h) ? String(h) : h.toFixed(1)) + ' h' }
/** Scheduling hint against the shift: "room for 2 h" below it, "1.5 h over KPI" above it, '' when within 15 min. */
export function roomWord(kpiMin: number, shiftMin: number): { text: string; over: boolean } {
  const gap = shiftMin - kpiMin
  if (Math.abs(gap) < 15) return { text: '', over: false }
  return gap > 0 ? { text: 'room for ' + hrs(gap), over: false } : { text: hrs(-gap) + ' over KPI', over: true }
}
/** Clocked vs earned KPI: "2.5 h over KPI" / "1 h under KPI" / "on KPI". null when either side is unknown. */
export function gapWord(clockedMin: number | null, earnedMin: number | null): { text: string; over: boolean } | null {
  if (clockedMin == null || earnedMin == null) return null
  const gap = clockedMin - earnedMin
  if (Math.abs(gap) < 15) return { text: 'on KPI', over: false }
  return gap > 0 ? { text: hrs(gap) + ' over KPI', over: true } : { text: hrs(-gap) + ' under KPI', over: false }
}
/** KPI BUDGET (Jon 2026-12-21 12:25 PM ET): the day's KPI is fixed up front = the KPI hours of every clean scheduled that
 *  day (10 cleans x 2 h = 20 h). Clocked hours count against it: "1 h left", or "+N h over budget" once past. */
export function budgetWord(clockedMin: number | null, budgetMin: number | null): { text: string; over: boolean } | null {
  if (clockedMin == null || budgetMin == null) return null
  const left = budgetMin - clockedMin
  if (Math.abs(left) < 15) return { text: 'at budget', over: false }
  return left > 0 ? { text: hrs(left) + ' left', over: false } : { text: '+' + hrs(-left) + ' over budget', over: true }
}
/** First-name key the desk tables use, plus every full spelling seen, so Homebase names can be matched. */
export function fullNamesByFirst(names: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const n of names) { const f = String(n || '').trim().split(/\s+/)[0]; if (!f) continue; (out[f] ||= []); if (!out[f].includes(n)) out[f].push(n) }
  return out
}
/** Missing Homebase date spans ("2026-12-15..2026-12-16") as short words ("Dec 15–16", "Dec 20"). */
export function missingWord(spans: string[]): string {
  const md = (iso: string) => { const d = new Date(iso + 'T12:00:00Z'); return { m: d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), d: d.getUTCDate() } }
  return spans.map(s => {
    const [a, b] = s.split('..'); const x = md(a)
    if (!b || b === a) return `${x.m} ${x.d}`
    const y = md(b)
    return x.m === y.m ? `${x.m} ${x.d}–${y.d}` : `${x.m} ${x.d}–${y.m} ${y.d}`
  }).join(', ')
}
/** OTHER TASKS, CONTEXT ONLY (Jon 12-29 17:04Z: "KPI's are to track our labor versus revenue. We don't generate revenue for
 *  Inspections so we don't care"). Timed minutes (Breezeway start to finish) on everything that is NOT a departure clean,
 *  for the people in `firsts` (first names, as the team table keys them), split when shared. Never part of the budget.
 *  A timer over 8 h is a forgotten stop and is left out. */
export function otherTaskMin(tasks: { kind: string; assignees: string[]; startedAt: string | null; finishedAt: string | null }[], firsts: Set<string>): number {
  let m = 0
  for (const t of tasks) {
    if (isClean(t.kind) || !t.startedAt || !t.finishedAt || !t.assignees.length) continue
    const d = (Date.parse(t.finishedAt) - Date.parse(t.startedAt)) / 60000
    if (!(d > 0 && d <= 480)) continue
    const mine = t.assignees.filter(p => firsts.has(String(p).split(/\s+/)[0])).length
    if (mine) m += d * mine / t.assignees.length
  }
  return Math.round(m)
}
