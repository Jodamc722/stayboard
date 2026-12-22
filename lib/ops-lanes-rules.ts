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

// ---- What Push will send, drawn on the lanes (piece 1: "the screen = what Push sends") ----
export type StagedView = {
  moves: { taskId: string; ids: number[]; date: string; time: string; cancel: boolean; replaced?: boolean }[]
  deps: { listingId: string; date: string; ids: number[] }[]
  creates: { key: string; listingId: string; unit: string; name: string; department: string; date: string; assigneeId: number | null }[]
}
export type Pending = 'move' | 'cancel' | 'new'
type OT = { id: string; kind: string; listingId: string | null; assignees: string[]; assigneeIds?: number[]; done: boolean }
/**
 * The day's tasks with the staged changes on top: a staged move puts the task on its new people (and off this day if
 * its day changed); a staged departure pick (the Scheduler's row) does the same for that unit's clean; a staged cancel
 * stays where it is, marked; a staged new task joins. `nameOf` turns a Breezeway id into the name the lanes use.
 * Done tasks are never changed (Push skips them too).
 */
export function applyStaged<T extends OT>(tasks: T[], st: StagedView | null, day: string, nameOf: (id: number) => string | null,
  mkNew: (c: StagedView['creates'][number]) => T): (T & { pending?: Pending; replaced?: boolean })[] {
  if (!st) return tasks
  const mv = new Map(st.moves.map(m => [m.taskId, m]))
  const dep = new Map(st.deps.filter(d => d.date === day).map(d => [d.listingId, d]))
  const named = (t: T, ids: number[]) => ids.map((id, i) => nameOf(id) || (t.assigneeIds && t.assigneeIds.indexOf(id) >= 0 ? t.assignees[t.assigneeIds.indexOf(id)] : null) || 'Someone ' + (i + 1))
  const out: (T & { pending?: Pending; replaced?: boolean })[] = []
  for (const t of tasks) {
    if (t.done) { out.push(t); continue }
    const m = mv.get(t.id)
    if (m?.cancel) { out.push({ ...t, pending: 'cancel' }); continue }
    if (m) { if (m.date !== day) continue; out.push({ ...t, assigneeIds: m.ids, assignees: named(t, m.ids), pending: 'move', ...(m.replaced ? { replaced: true } : {}) }); continue }
    const d = t.kind === 'departures' && t.listingId ? dep.get(t.listingId) : undefined
    if (d) { out.push({ ...t, assigneeIds: d.ids, assignees: named(t, d.ids), pending: 'move' }); continue }
    out.push(t)
  }
  for (const c of st.creates) if (c.date === day) out.push({ ...mkNew(c), pending: 'new' })
  return out
}
