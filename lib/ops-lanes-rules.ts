// /ops piece 1 (Jon 2026-12-22 18:43Z "scheduling is the most important", "by team member"): the Day view's lanes.
// Every on-shift person in scope gets a lane, grouped by team, with their hours as KPI BUDGET (their assigned departure
// cleans, split when shared, housekeepers only; Jon 12-21), Homebase CLOCKED, and "N h left / +N h over budget".
// People are matched by Breezeway id (person_xref -> Homebase), never by first name. Pure, so tests run it
// (lib/__tests__/ops-lanes.test.mjs).
import { budgetWord } from './one-page-kpi-rules'

export type LaneGroup = 'hk' | 'insp' | 'maint' | 'other'
export const LANE_GROUPS: { k: LaneGroup; label: string }[] = [
  { k: 'hk', label: 'Housekeeping' }, { k: 'insp', label: 'Inspectors and supervisors' }, { k: 'maint', label: 'Maintenance' }, { k: 'other', label: 'Other' },
]
/** What /api/ops-v3/lanes says about one person. */
export type LaneInfo = { id: number | null; dept: string | null; area: string | null; kpi: boolean; clockedMin: number | null }
type T = { kind: string; assignees: string[]; assigneeIds?: number[]; kpiMin?: number | null; done?: boolean }

// The KPI budget is departure cleans only (Jon 12-21); strips and deep cleans are not in it.
const isDep = (kind: string) => kind === 'departures'

/** The team a lane sits under: the crew's department, else a cleaner if they hold departure cleans today. */
export function laneGroup(dept: string | null | undefined, holdsCleans: boolean): LaneGroup {
  const d = String(dept || '').toLowerCase()
  if (d === 'housekeeping') return 'hk'
  if (d === 'inspection' || d === 'supervision') return 'insp'
  if (d === 'maintenance') return 'maint'
  return holdsCleans ? 'hk' : 'other'
}

/** Does this task sit with this person? By Breezeway id when both sides have one, else by exact name. */
export function holds(t: T, name: string, id: number | null): boolean {
  if (id != null && Array.isArray(t.assigneeIds) && t.assigneeIds.length === t.assignees.length) return t.assigneeIds.includes(id)
  return t.assignees.includes(name)
}

/** KPI budget minutes: each departure clean they hold, its KPI minutes split evenly among everyone on it. */
export function budgetMin(tasks: T[], name: string, id: number | null, fallbackMin = 120): number {
  let m = 0
  for (const t of tasks) {
    if (!isDep(t.kind) || !t.assignees.length || !holds(t, name, id)) continue
    m += (t.kpiMin || fallbackMin) / t.assignees.length
  }
  return Math.round(m)
}

const h1 = (min: number) => String(Math.round(min / 6) / 10)
/** The lane's hours line. Housekeepers: "Budget 6 h · 3.5 h clocked" + "2.5 h left" (over = navy bold). No departure
 *  cleans, or not on the KPI: clocked only (their hours are never on the housekeeping KPI). `clockedMin` null = Homebase not read for them. */
export function laneHours(kpi: boolean, budget: number, clockedMin: number | null, homebaseRead: boolean): { parts: string[]; word: { text: string; over: boolean } | null } {
  const clocked = clockedMin == null ? (homebaseRead ? 'not clocked in' : 'clocked: loading') : h1(clockedMin) + ' h clocked'
  if (!kpi) return { parts: [clocked], word: null }
  if (!budget) return { parts: [clocked], word: null }
  return { parts: ['Budget ' + h1(budget) + ' h', clocked], word: clockedMin == null ? null : budgetWord(clockedMin, budget) }
}

/**
 * Who gets a lane: everyone on shift whose area is on screen (or who holds work on screen), plus anyone holding work on
 * screen. All markets (`markets` null) = everyone on shift. Someone with no known area shows only on All markets or when
 * they hold work in it, so a single market never fills with people from the other one.
 */
export function laneNames(onShift: string[], holding: string[], info: Record<string, LaneInfo | undefined>, markets: string[] | null): string[] {
  const out = new Set<string>(holding)
  for (const p of onShift) {
    if (!markets) { out.add(p); continue }
    const a = info[p]?.area
    if (a && markets.includes(a)) out.add(p)
  }
  return Array.from(out)
}

/** Lanes in their groups, each group by name. Empty groups are left out. */
export function groupLanes<R extends { p: string; group: LaneGroup }>(rows: R[]): { k: LaneGroup; label: string; rows: R[] }[] {
  return LANE_GROUPS.map(g => ({ ...g, rows: rows.filter(r => r.group === g.k).sort((a, b) => a.p.localeCompare(b.p)) })).filter(g => g.rows.length)
}
