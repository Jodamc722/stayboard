// THE SCHEDULER'S TASK TABS — pure, tested (lib/__tests__/task-tabs.test.mjs).
//
// Jon, 2026-12-16: "Assign tasks other than departure cleans in the scheduler without impacting its primary goal
// (departure cleans and KPIs). Keep the same format, but in the daily scheduler have the ability to click a tab to
// move to Inspections: see all assigned inspections, use an AI prompt to create inspections for units, label them
// and assign to a team member, click Go → it drafts the plan → I click Yes → it auto-assigns and creates the
// inspections in the format we want. Same with stripping units, or any task we want."
//
// ONE CLASSIFIER. A task belongs to exactly one tab: Departures is decided by lib/task-names' isDepartureCleanName
// — the very rule the departure board and its KPIs count with — so a task on a new tab can never be a departure
// clean, and a departure clean never shows on a new tab. Strips by isStripName (the billing rule), inspections by
// department or name, maintenance by department, everything else under Other.
//
// THE FORMAT. Each tab creates its tasks from one template: the team's most-used task of that kind (Breezeway's
// own template id, name, department and priority, read from the task mirror), overridable in the setting
// 'schedule_task_templates'. A label typed in the prompt goes after the name the way the team already writes it:
// "Unit Check / long stay arrival", "Strip & Walkthrough: Linens, Trash, & Report / change door code".
import { isDepartureCleanName, isStripName } from './task-names'
import { isInspectionTask } from './occupancy-rules'

export type TaskTab = 'departures' | 'inspections' | 'strips' | 'maintenance' | 'other'
export type PlanTab = Exclude<TaskTab, 'departures'>
export const PLAN_TABS: PlanTab[] = ['inspections', 'strips', 'maintenance', 'other']
export const TAB_LABEL: Record<TaskTab, string> = { departures: 'Departures', inspections: 'Inspections', strips: 'Strips', maintenance: 'Maintenance', other: 'Other' }
export const TAB_NOUN: Record<PlanTab, string> = { inspections: 'inspection', strips: 'strip', maintenance: 'maintenance task', other: 'task' }
export const TAB_EXAMPLE: Record<PlanTab, string> = {
  inspections: 'Create inspections for 17 West, label long stay arrival, assign to Guillermo next week',
  strips: 'Strip every 17 West unit checking out this week, assign to Maria',
  maintenance: 'Preventative maintenance for 17 West 403 and 407 next week to Jean',
  other: 'Pest control at Eden next week to Jean',
}

export function taskTabOf(name: string | null | undefined, department: string | null | undefined): TaskTab {
  const n = String(name || '')
  if (isDepartureCleanName(n)) return 'departures'
  if (isStripName(n)) return 'strips'
  // Department first (Dana 12-21): "Field reported: inspect unit" is a MAINTENANCE task; the name's "inspect" made it count as
  // an inspection. A task filed under maintenance is maintenance whatever its name says.
  if (String(department || '').toLowerCase() === 'maintenance') return 'maintenance'
  if (isInspectionTask(n, department)) return 'inspections'
  return 'other'
}

// ── THE TEMPLATE PER TAB ──────────────────────────────────────────────────────────────────────────
export type TabTemplate = { title: string; department: 'inspection' | 'maintenance' | 'housekeeping' | 'safety'; priority: 'urgent' | 'high' | 'normal' | 'low'; templateId: number | null }
/** Read from the mirror on 2026-12-16 (Sep–Dec): the most-used task of each kind and its Breezeway template. */
export const STATIC_TEMPLATES: Record<Exclude<PlanTab, 'other'>, TabTemplate> = {
  inspections: { title: 'Unit Check', department: 'inspection', priority: 'normal', templateId: 401372 },
  strips: { title: 'Strip & Walkthrough: Linens, Trash, & Report', department: 'housekeeping', priority: 'normal', templateId: 289609 },
  maintenance: { title: 'Preventative Maintenance Task', department: 'maintenance', priority: 'normal', templateId: 356708 },
}
const DEPTS = ['inspection', 'maintenance', 'housekeeping', 'safety']
const PRIOS = ['urgent', 'high', 'normal', 'low']

/** A template from the setting, checked; null when unusable. */
export function cleanTemplate(v: any): TabTemplate | null {
  if (!v || typeof v !== 'object') return null
  const title = String(v.title || '').replace(/\s+/g, ' ').trim().slice(0, 100)
  if (!title) return null
  const department = DEPTS.indexOf(String(v.department)) >= 0 ? v.department : null
  if (!department) return null
  const priority = PRIOS.indexOf(String(v.priority)) >= 0 ? v.priority : 'normal'
  const id = Number(v.templateId)
  return { title, department, priority, templateId: Number.isFinite(id) && id > 0 ? Math.floor(id) : null }
}

export type NameCount = { name: string; type_department: string | null; template_id: number | string | null; priority: string | null; n: number }
/**
 * The default for a tab: the most-used name of that kind WITHOUT a label suffix (" / …"), with its most-used
 * template and priority. Falls back to STATIC_TEMPLATES when the mirror has nothing.
 */
export function pickDefaultTemplate(rows: readonly NameCount[], tab: PlanTab): TabTemplate | null {
  const mine = rows.filter(r => taskTabOf(r.name, r.type_department) === tab && !/\s\/\s/.test(r.name) && r.name.trim())
  const byName: Record<string, { n: number; rows: NameCount[] }> = {}
  for (const r of mine) { const k = r.name.trim(); (byName[k] = byName[k] || { n: 0, rows: [] }).n += r.n; byName[k].rows.push(r) }
  const top = Object.keys(byName).sort((a, b) => byName[b].n - byName[a].n)[0]
  if (!top) return tab === 'other' ? null : STATIC_TEMPLATES[tab]
  const best = (key: (r: NameCount) => string) => { const c: Record<string, number> = {}; for (const r of byName[top].rows) { const k = key(r); if (k) c[k] = (c[k] || 0) + r.n } return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || '' }
  return cleanTemplate({ title: top, department: best(r => String(r.type_department || '')), priority: best(r => String(r.priority || '')) || 'normal', templateId: best(r => (r.template_id == null ? '' : String(r.template_id))) })
}
/** The setting wins where it holds a usable template; otherwise the default. */
export function templatesFor(setting: any, defaults: Partial<Record<PlanTab, TabTemplate | null>>): Record<PlanTab, TabTemplate | null> {
  const out = {} as Record<PlanTab, TabTemplate | null>
  for (const t of PLAN_TABS) out[t] = cleanTemplate(setting && setting[t]) || defaults[t] || (t === 'other' ? null : STATIC_TEMPLATES[t])
  return out
}
/** "Unit Check" + "long stay arrival" → "Unit Check / long stay arrival" (the team's own way). */
export function withLabel(title: string, label: string | null | undefined): string {
  const l = String(label || '').replace(/\s+/g, ' ').trim().replace(/^[/\-–—:]+\s*/, '')
  return (l ? title.trim() + ' / ' + l : title.trim()).slice(0, 120)
}

// ── THE TAB'S LIST: the same day, grouped by building ─────────────────────────────────────────────
export type TabTask = { id: string; name: string; department: string | null; status: string | null; date: string | null; listingId: string | null; unit: string; building: string; market: string; assignees: string[]; reportUrl: string | null; done: boolean }
export const isDoneStatus = (s: any, finishedAt?: any) => !!finishedAt || /complet|finish|close|approv/i.test(String(s || ''))
export const isDeadStatus = (s: any) => /delet|cancel|void/i.test(String(s || ''))

export function tabList(tasks: readonly TabTask[], tab: TaskTab): { groups: { building: string; tasks: TabTask[] }[]; counts: { total: number; assigned: number; unassigned: number; done: number } } {
  const mine = tasks.filter(t => taskTabOf(t.name, t.department) === tab && !isDeadStatus(t.status))
  const by: Record<string, TabTask[]> = {}
  for (const t of mine) (by[t.building || 'Other'] = by[t.building || 'Other'] || []).push(t)
  const groups = Object.keys(by).sort().map(b => ({ building: b, tasks: by[b].sort((x, y) => String(x.date).localeCompare(String(y.date)) || x.unit.localeCompare(y.unit, 'en', { numeric: true })) }))
  const assigned = mine.filter(t => t.assignees.length > 0).length
  return { groups, counts: { total: mine.length, assigned, unassigned: mine.length - assigned, done: mine.filter(t => t.done).length } }
}
