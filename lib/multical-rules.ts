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

// ---- 2026-12-07 visual pass (Jon: "run a visual audit and pass, make it nicer and more functional") ----

export type Sentiment = 'Happy' | 'Neutral' | 'Frustrated' | 'Sensitive'
const SENTIMENT_RE = /guest sentiment:\s*(happy|neutral|frustrated|sensitive)/i
/** Lines the systems write on their own: they belong in the side panel, not on the bar. */
const SYSTEM_LINE_RE = /guest sentiment:|guest call by talkroute|welcome call|\(lighthouse\)\s*$|^auto[- ]/i
const STAMP_RE = /^\[\d{4}-\d{2}-\d{2}[^\]]*\]\s*/

/**
 * What a stay's notes put ON its bar. The notes field collects date-stamped system lines ("[2026-12-01]
 * Guest sentiment: Frustrated — …"); printed raw on every bar they bury the notes a person typed.
 *   sentiment  the latest "Guest sentiment" label, drawn as a small dot
 *   line       the newest line a person wrote, without its date stamp ('' when there is none)
 *   count      how many lines the note holds in all (the side panel shows every one)
 */
export function noteBits(note: string | null | undefined): { sentiment: Sentiment | null; line: string; count: number } {
  const lines = String(note || '').split('\n').map(x => x.trim()).filter(Boolean)
  let sentiment: Sentiment | null = null
  let line = ''
  for (const raw of lines) {
    const m = raw.match(SENTIMENT_RE)
    if (m) { const w = m[1].toLowerCase(); sentiment = (w.charAt(0).toUpperCase() + w.slice(1)) as Sentiment }
    const body = raw.replace(STAMP_RE, '')
    if (body && !SYSTEM_LINE_RE.test(body)) line = body
  }
  return { sentiment, line, count: lines.length }
}

const plusDay = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
/** Does somebody sleep in the unit that night, or does a block hold it? */
export function nightTaken(stays: readonly StayLite[] | null | undefined, blocks: readonly BlockLite[] | null | undefined, day: string): 'guest' | 'blocked' | null {
  if ((blocks || []).some(b => b.from <= day && b.to >= day)) return 'blocked'
  if ((stays || []).some(s => s.ci <= day && s.co > day)) return 'guest'
  return null
}

export type GapRun = { from: string; to: string; nights: number }
/**
 * SHORT GAPS — open nights squeezed between two bookings (or a booking and a block): 1 to `max` nights,
 * taken on both sides, starting today or later. These are the nights that go unsold unless someone
 * acts (a minimum-stay change, a discount, an offer to the guest before or after). A run that touches
 * either end of the window is not counted: what lies beyond the window is unknown.
 */
export function gapRuns(stays: readonly StayLite[] | null | undefined, blocks: readonly BlockLite[] | null | undefined, days: readonly string[], today: string, max = 3): GapRun[] {
  const out: GapRun[] = []
  if (!days || days.length < 3) return out
  let i = 0
  while (i < days.length) {
    if (nightTaken(stays, blocks, days[i])) { i++; continue }
    let j = i
    while (j + 1 < days.length && !nightTaken(stays, blocks, days[j + 1])) j++
    const nights = j - i + 1
    const bounded = i > 0 && j < days.length - 1 // a taken night on each side, inside the window
    if (bounded && nights <= max && days[i] >= today) out.push({ from: days[i], to: days[j], nights })
    i = j + 1
  }
  return out
}

/** Share of a set of units with a guest that night; blocked units are out of the count. Null with nothing to sell. */
export function occupancyOn(units: readonly { stays?: readonly StayLite[] | null; blocks?: readonly BlockLite[] | null }[], day: string): { pct: number | null; guests: number; blocked: number; open: number; total: number } {
  let guests = 0, blocked = 0
  for (const u of units) { const t = nightTaken(u.stays, u.blocks, day); if (t === 'guest') guests++; else if (t === 'blocked') blocked++ }
  const sellable = units.length - blocked
  return { pct: sellable > 0 ? Math.round((guests / sellable) * 100) : null, guests, blocked, open: sellable - guests, total: units.length }
}
export { plusDay }
