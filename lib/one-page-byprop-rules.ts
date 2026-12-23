// ONE-PAGE DESK, SCHEDULE "BY PROPERTY" (Jon, 2026-12-18 21:25Z: "my property should only show ones with a departure
// clean first and then it should show vacant ones so that you can add tasks"). Pure: groups the market's units for
// one day from the guard's day facts and that day's tasks. Order: departure-clean units, then vacant units, then the
// rest (in house / owner block / unknown), folded by default.
import type { WeekCard } from './one-page-move-rules'

export type PropState = 'departure' | 'vacant' | 'inhouse' | 'owner' | 'unknown'
export type PropFacts = { inHouse: boolean; departing: boolean; ownerBlock: boolean; carryOver: boolean; gapNights: number }
export type PropUnit = { id: string; unit: string; building: string; state?: PropState | null; arriving?: boolean | null }
export type PropRow = PropUnit & { state: PropState; tasks: WeekCard[]; open: WeekCard[] }
export type PropGroup = { key: 'departure' | 'vacant' | 'rest'; label: string; rows: PropRow[] }

/** The unit's state that day. A departure clean on the board counts even when the booking read failed. */
export function propState(f: PropFacts | null | undefined, hasDepartureTask = false): PropState {
  if (hasDepartureTask) return 'departure'
  if (!f) return 'unknown'
  if (f.departing || f.carryOver) return 'departure'
  if (f.ownerBlock) return 'owner'
  if (f.inHouse) return 'inhouse'
  return 'vacant'
}

const isDep = (c: WeekCard) => c.kind === 'departures'
/** Tasks a bulk Assign / Move may touch: not done, not started. */
export const isOpen = (c: WeekCard) => !c.done && !c.started

export function propGroups(units: PropUnit[], cards: WeekCard[], date: string): PropGroup[] {
  const byL = new Map<string, WeekCard[]>()
  for (const c of cards) if (c.listingId && c.date === date) byL.set(c.listingId, (byL.get(c.listingId) || []).concat(c))
  const rows: PropRow[] = units.map(u => {
    const tasks = (byL.get(u.id) || []).slice().sort((a, b) => Number(isDep(b)) - Number(isDep(a)) || (a.time || '').localeCompare(b.time || ''))
    const st = tasks.some(isDep) ? 'departure' : (u.state || 'unknown')
    return { ...u, state: st, tasks, open: tasks.filter(isOpen) }
  })
  const by = (a: PropRow, b: PropRow) => a.building.localeCompare(b.building) || a.unit.localeCompare(b.unit, undefined, { numeric: true })
  return [
    { key: 'departure' as const, label: 'Departure cleans', rows: rows.filter(r => r.state === 'departure').sort(by) },
    { key: 'vacant' as const, label: 'Vacant', rows: rows.filter(r => r.state === 'vacant').sort(by) },
    { key: 'rest' as const, label: 'In house or blocked', rows: rows.filter(r => r.state !== 'departure' && r.state !== 'vacant').sort(by) },
  ]
}

/** The open tasks a bulk action works on, for the ticked units. Departure cleans only unless `all`. */
export function bulkTargets(rows: PropRow[], ticked: Record<string, boolean>, all = false): WeekCard[] {
  return rows.filter(r => ticked[r.id]).flatMap(r => r.open.filter(c => all || isDep(c)))
}

/** Can a bulk action do anything here? Departure rows need an open task; vacant rows can take a new task. */
export const actionable = (r: PropRow) => r.open.length > 0 || r.state === 'vacant'
/** The line after the unit: what decides priority (Mia 12-18), not the group name again. */
export function arrivalWord(r: PropRow): string {
  if (r.state === 'inhouse') return 'Guest in house'
  if (r.state === 'owner') return 'Owner block'
  if (r.arriving === true) return 'Next guest today'
  if (r.arriving === false) return 'No arrival today'
  return ''
}
export const STATE_WORD: Record<PropState, string> = { departure: 'Departure', vacant: 'Vacant', inhouse: 'Guest in house', owner: 'Owner block', unknown: 'Not read' }

// SCHEDULE TYPE FILTERS (Jon, 2026-12-18 20:48Z: "right now it's only showing departure cleans and that should be the
// default for scheduling, but then you should be able to select Inspections or maintenance and they should populate
// with the person they're assigned to"). Strips ride with departure cleans; anything else is "Other".
export type TypeKey = 'departures' | 'inspections' | 'maintenance' | 'other'
export const TYPE_FILTERS: { key: TypeKey; label: string }[] = [
  { key: 'departures', label: 'Departure cleans' }, { key: 'inspections', label: 'Inspections' }, { key: 'maintenance', label: 'Maintenance' }, { key: 'other', label: 'Other' },
]
export const DEFAULT_TYPES: TypeKey[] = ['departures']
/** SCHEDULE SECTIONS (Jon 12-21, ops thread list: "Departure cleans / Housekeeping / Maintenance / Inspections"): one
 *  pick on the Schedule tab that every desk view follows. Housekeeping = the housekeeping work that is not a departure
 *  clean or strip (stayovers, deep cleans, audits: the 'other' bucket). Departure cleans stay the default. */
export type Section = 'all' | TypeKey
export const SECTIONS: { key: Section; label: string }[] = [
  { key: 'departures', label: 'Departure cleans' }, { key: 'other', label: 'Housekeeping' }, { key: 'maintenance', label: 'Maintenance' }, { key: 'inspections', label: 'Inspections' }, { key: 'all', label: 'All' },
]
export const sectionTypes = (s: Section): TypeKey[] => s === 'all' ? ['departures', 'other', 'maintenance', 'inspections'] : [s]
export function typeKey(c: { kind: string }): TypeKey {
  if (c.kind === 'departures' || c.kind === 'strips') return 'departures'
  if (c.kind === 'inspections' || c.kind === 'maintenance') return c.kind
  return 'other'
}
export function filterTypes<T extends { kind: string }>(cards: T[], on: TypeKey[]): T[] {
  const s = new Set(on.length ? on : DEFAULT_TYPES)
  return cards.filter(c => s.has(typeKey(c)))
}
