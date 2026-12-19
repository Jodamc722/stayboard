// OPS BOARD v3.3 · + Add tasks (build list 5): new tasks are STAGED like moves (one save model) and only reach
// Breezeway on Push. Stored in app_settings `desk_staged_creates` = { [key]: StagedCreate }. Pure; tests in node.
export const DESK_CREATES_KEY = 'desk_staged_creates'
export const CREATES_CAP = 200
export const ADD_MAX = 40
export type StagedCreate = {
  key: string; listingId: string; unit: string; market: string; name: string; department: 'housekeeping' | 'inspection' | 'maintenance'
  priority: 'urgent' | 'high' | 'normal' | 'low'; date: string; time: string | null; assigneeId: number | null; assignee: string | null
  note: string; warn: string | null; by: string; at: string
  /** The guard type decided at staging (from the preset); Push re-checks with the same one. Absent on old rows. */
  guardType?: string | null
}
const DEPTS = ['housekeeping', 'inspection', 'maintenance'] as const
const PRIOS = ['urgent', 'high', 'normal', 'low'] as const
const s = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))

/** The stored list, cleaned (anything malformed is dropped, never thrown on). */
export function readCreates(raw: unknown): Record<string, StagedCreate> {
  let v: any = raw
  if (typeof v === 'string') { try { v = JSON.parse(v) } catch { return {} } }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: Record<string, StagedCreate> = {}
  for (const [k, e] of Object.entries(v as Record<string, any>)) {
    if (!e || typeof e !== 'object' || !/^c[a-z0-9]{6,30}$/.test(k)) continue
    if (!/^[A-Za-z0-9]{6,40}$/.test(s(e.listingId)) || !/^\d{4}-\d{2}-\d{2}$/.test(s(e.date)) || !s(e.name)) continue
    out[k] = {
      key: k, listingId: s(e.listingId), unit: s(e.unit).slice(0, 80), market: s(e.market), name: s(e.name).slice(0, 120),
      department: (DEPTS as readonly string[]).includes(e.department) ? e.department : 'maintenance',
      priority: (PRIOS as readonly string[]).includes(e.priority) ? e.priority : 'normal', date: s(e.date),
      time: /^\d{2}:\d{2}$/.test(s(e.time)) ? s(e.time) : null, assigneeId: Number(e.assigneeId) > 0 ? Number(e.assigneeId) : null,
      assignee: e.assignee ? s(e.assignee).slice(0, 80) : null, note: s(e.note).slice(0, 300), warn: e.warn ? s(e.warn).slice(0, 200) : null,
      by: s(e.by), at: s(e.at), guardType: /^[a-z_]{2,20}$/.test(s(e.guardType)) ? s(e.guardType) : null,
    }
  }
  return out
}
/** Add new entries; oldest dropped past the cap. Keys are unique per entry. */
export function addCreates(store: Record<string, StagedCreate>, items: Omit<StagedCreate, 'key'>[], mkKey: () => string, cap = CREATES_CAP): Record<string, StagedCreate> {
  const next = { ...store }
  for (const it of items) { let k = mkKey(); while (next[k]) k = mkKey(); next[k] = { ...it, key: k } }
  const keys = Object.keys(next).sort((a, b) => next[a].at.localeCompare(next[b].at))
  while (keys.length > cap) delete next[keys.shift()!]
  return next
}
/** Which staged creates a market's Push sends (NorthAll = Broward + Palm Beach), oldest first. */
export function createsFor(store: Record<string, StagedCreate>, market: string): StagedCreate[] {
  const inM = (m: string) => market === 'All' || m === market || (market === 'NorthAll' && (m === 'Broward' || m === 'North'))
  return Object.values(store).filter(e => inM(e.market)).sort((a, b) => a.at.localeCompare(b.at))
}
/** Planned KPI minutes a new task adds to a person's day (build list 5 preview): cleans 2 h, inspections 30 min,
 *  everything else 1 h. */
export function addMinutes(department: string, name: string): number {
  if (department === 'inspection') return 30
  if (department === 'housekeeping') return /strip|clean|deep/i.test(name) ? 120 : 60
  return 60
}
