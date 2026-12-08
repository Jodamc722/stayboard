// WHAT A UNIT IS DOING ON A DAY — one rule, shared by the multi-calendar (components/ScheduleMultiCal)
// and the map that sits above it (components/PropertiesMap). Pure, no imports, so plain node can
// test it (lib/__tests__/multical-rules.test.mjs) and the map can never disagree with the calendar.
//
//   blocked  an owner block or a Guesty hold covers the day (wins over everything)
//   turn     a guest leaves and another arrives the same day
//   out      a guest leaves
//   in       a guest arrives
//   stay     a guest is in all day
//   vacant   nobody, and nothing holding it

export type DayState = 'out' | 'turn' | 'in' | 'vacant' | 'stay' | 'blocked'
export type StayLite = { ci: string; co: string }
export type BlockLite = { from: string; to: string }

export function dayState(stays: readonly StayLite[] | null | undefined, blocks: readonly BlockLite[] | null | undefined, day: string): DayState {
  const ss = stays || []
  if ((blocks || []).some(b => b.from <= day && b.to >= day)) return 'blocked'
  const out = ss.some(s => s.co === day), arr = ss.some(s => s.ci === day)
  if (out && arr) return 'turn'
  if (out) return 'out'
  if (arr) return 'in'
  if (ss.some(s => s.ci < day && s.co > day)) return 'stay'
  return 'vacant'
}

/** The six day filters, in the order the calendar draws them. A same-day turn counts as a checkout AND an arrival. */
export const DAY_FILTERS: { k: DayState; label: string; s: string; match: (x: DayState) => boolean }[] = [
  { k: 'out', label: 'Checkouts', s: 'Guest leaves', match: x => x === 'out' || x === 'turn' },
  { k: 'turn', label: 'Out + in', s: 'Same-day turn', match: x => x === 'turn' },
  { k: 'in', label: 'Arrivals', s: 'Guest arrives', match: x => x === 'in' || x === 'turn' },
  { k: 'vacant', label: 'Vacant', s: 'Empty all day', match: x => x === 'vacant' },
  { k: 'stay', label: 'Occupied', s: 'Guest in all day', match: x => x === 'stay' },
  { k: 'blocked', label: 'Blocked', s: 'Owner or hold', match: x => x === 'blocked' },
]

/** Does a unit in state `x` pass the filter `k`? 'all' passes everything; an unknown unit passes nothing but 'all'. */
export function passesDayFilter(k: DayState | 'all', x: DayState | null | undefined): boolean {
  if (k === 'all') return true
  if (!x) return false
  const f = DAY_FILTERS.find(d => d.k === k)
  return !!f && f.match(x)
}

/** One word for a unit's day, for a list row. */
export const DAY_WORD: Record<DayState, string> = { out: 'Checkout', turn: 'Out + in', in: 'Arrival', vacant: 'Vacant', stay: 'Occupied', blocked: 'Blocked' }
