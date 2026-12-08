// THE GM DASHBOARD'S TRENDS: how a date range is cut into points, and the arithmetic of drawing them.
// Pure — no database, no React — so every rule here is a test (lib/__tests__/gm-series.test.mjs).
//
// A trend is the same numbers the KPI board prints, cut into buckets: lib/kpi.ts runs its own stay,
// work and issue rules once per bucket, so a chart can never disagree with the tile above it.
//
//   up to 45 days    one point a day
//   up to 190 days   one point a week (seven-day blocks counted back from the last day, so the newest
//                    block is always a whole week; the oldest may be short and says so)
//   longer           one point a calendar month (a month cut by the range says so)

export type Grain = 'day' | 'week' | 'month'
export type Bucket = { from: string; to: string; label: string; days: number; partial: boolean }

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const isYmd = (s: any): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s + 'T12:00:00Z'))
export function addDays(iso: string, n: number): string { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
/** Days in a range, both ends counted: Dec 1 to Dec 7 is 7. */
export function spanDays(from: string, to: string): number { return Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86400000) + 1 }
export const dayLabel = (iso: string): string => (isYmd(iso) ? `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}` : '')
const lastOfMonth = (iso: string): string => { const y = +iso.slice(0, 4), m = +iso.slice(5, 7); return new Date(Date.UTC(y, m, 0, 12)).toISOString().slice(0, 10) }

export function grainFor(days: number): Grain { return days <= 45 ? 'day' : days <= 190 ? 'week' : 'month' }

/** The range as buckets, oldest first. Nothing for a range that is not two real dates in order. */
export function bucketsFor(from: string, to: string, grain?: Grain): Bucket[] {
  if (!isYmd(from) || !isYmd(to) || from > to) return []
  const g = grain || grainFor(spanDays(from, to))
  const out: Bucket[] = []
  if (g === 'day') {
    for (let d = from; d <= to; d = addDays(d, 1)) out.push({ from: d, to: d, label: dayLabel(d), days: 1, partial: false })
    return out
  }
  if (g === 'week') {
    for (let end = to; end >= from; end = addDays(end, -7)) {
      const start = addDays(end, -6) < from ? from : addDays(end, -6)
      const days = spanDays(start, end)
      out.unshift({ from: start, to: end, label: dayLabel(start), days, partial: days < 7 })
    }
    return out
  }
  for (let start = from; start <= to;) {
    const eom = lastOfMonth(start)
    const end = eom < to ? eom : to
    const whole = start.slice(8) === '01' && end === eom
    out.push({ from: start, to: end, label: MON[+start.slice(5, 7) - 1], days: spanDays(start, end), partial: !whole })
    start = addDays(end, 1)
  }
  return out
}

/**
 * Which point of the period before sits behind point `i` of this one. Days and months line up from
 * the start (day 1 against day 1); weeks are counted back from the end, so they line up from the end.
 * Null when the period before has no such point.
 */
export function prevIndex(grain: Grain, i: number, curLen: number, prevLen: number): number | null {
  const j = grain === 'week' ? i - (curLen - prevLen) : i
  return j >= 0 && j < prevLen ? j : null
}

/** What a point says when hovered: "Dec 7", "Nov 30 to Dec 6", "November (to the 12th)". */
export function bucketWords(b: Bucket): string {
  if (b.from === b.to) return dayLabel(b.from)
  return `${dayLabel(b.from)} to ${dayLabel(b.to)}` + (b.partial ? ` (${b.days} days)` : '')
}

// ---- Drawing ----

export type Num = number | null | undefined
const ok = (v: Num): v is number => typeof v === 'number' && Number.isFinite(v)

/** A round step for an axis: 1, 2, 2.5 or 5 times a power of ten. */
export function niceStep(range: number, ticks = 4): number {
  if (!(range > 0)) return 1
  const raw = range / ticks
  const pow = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / pow
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow
}

/**
 * The axis for a set of values. `zero` pins the floor at nothing (money, counts: the height of the
 * line is the amount). Otherwise the axis hugs the data so a rate's movement can be seen, and the
 * labels say where it starts. `cap` is a ceiling the axis never passes (100 for a share, 5 for a score).
 */
export function axisFor(values: Num[], opts?: { zero?: boolean; cap?: number; ticks?: number }): { min: number; max: number; ticks: number[] } {
  const vs = values.filter(ok)
  const ticksWanted = (opts && opts.ticks) || 4
  if (!vs.length) return { min: 0, max: 1, ticks: [0, 1] }
  let lo = Math.min(...vs), hi = Math.max(...vs)
  if (opts && opts.zero) lo = Math.min(0, lo)
  if (hi === lo) { const pad = Math.abs(hi) * 0.1 || 1; hi += pad; if (!(opts && opts.zero)) lo -= pad }
  const step = niceStep(hi - lo, ticksWanted)
  let min = Math.floor(lo / step + 1e-9) * step
  let max = Math.ceil(hi / step - 1e-9) * step
  if (opts && opts.cap != null && max > opts.cap) max = opts.cap
  if (!(opts && opts.zero) && min < 0 && lo >= 0) min = 0
  const ticks: number[] = []
  for (let t = min; t <= max + step * 1e-6; t += step) ticks.push(Math.round(t * 1e6) / 1e6)
  if (opts && opts.cap != null && ticks[ticks.length - 1] > opts.cap) ticks.pop()
  return { min, max, ticks }
}

/** Where value `v` sits between the axis ends, as 0 (bottom) to 1 (top). */
export const place = (v: number, min: number, max: number): number => (max === min ? 0.5 : Math.max(0, Math.min(1, (v - min) / (max - min))))

/**
 * The line through a row of values as SVG path pieces. A missing value BREAKS the line — it is never
 * drawn through as a zero. One piece per unbroken run; a lone point comes back as a dot instead.
 */
export function linePieces(values: Num[], x: (i: number) => number, y: (v: number) => number): { paths: string[]; dots: { x: number; y: number }[]; runs: { from: number; to: number }[] } {
  const paths: string[] = [], dots: { x: number; y: number }[] = [], runs: { from: number; to: number }[] = []
  let run: number[] = []
  const flush = () => {
    if (run.length === 1) dots.push({ x: x(run[0]), y: y(values[run[0]] as number) })
    else if (run.length > 1) { paths.push(run.map((i, k) => `${k ? 'L' : 'M'}${r1(x(i))} ${r1(y(values[i] as number))}`).join(' ')); runs.push({ from: run[0], to: run[run.length - 1] }) }
    run = []
  }
  values.forEach((v, i) => { if (ok(v)) run.push(i); else flush() })
  flush()
  return { paths, dots, runs }
}
const r1 = (n: number) => Math.round(n * 10) / 10

/** A trailing average over `n` points that have a count behind them (reviews: a day with none is skipped, not a zero). */
export function trailing(sums: Num[], counts: Num[], n: number): (number | null)[] {
  return sums.map((_, i) => {
    let s = 0, c = 0
    for (let k = Math.max(0, i - n + 1); k <= i; k++) if (ok(sums[k]) && ok(counts[k]) && (counts[k] as number) > 0) { s += sums[k] as number; c += counts[k] as number }
    return c > 0 ? s / c : null
  })
}

/** Sum of the values that are there; null when none are. */
export function total(values: Num[]): number | null { const vs = values.filter(ok); return vs.length ? vs.reduce((a, b) => a + b, 0) : null }

// ---- On the books: the nights ahead ----

type AheadUnit = { listingId: string }
type AheadStay = { listingId: string; ci: string; co: string }
type AheadBlock = { listingId: string; from: string; to: string }
export type AheadDay = { day: string; guests: number; sellable: number; pct: number | null }

/**
 * For each night ahead: how many of these units have a guest, over how many could be sold. A unit
 * blocked that night (owner stay, hold) is out of both — the same rule as the calendar's Occupied row.
 */
export function nightsAhead(units: readonly AheadUnit[], stays: readonly AheadStay[], blocks: readonly AheadBlock[], days: readonly string[]): AheadDay[] {
  const mine: Record<string, true> = {}
  for (const u of units) mine[u.listingId] = true
  const sOf: Record<string, AheadStay[]> = {}, bOf: Record<string, AheadBlock[]> = {}
  for (const s of stays) if (mine[s.listingId]) (sOf[s.listingId] = sOf[s.listingId] || []).push(s)
  for (const b of blocks) if (mine[b.listingId]) (bOf[b.listingId] = bOf[b.listingId] || []).push(b)
  return days.map(day => {
    let guests = 0, blocked = 0
    for (const u of units) {
      if ((bOf[u.listingId] || []).some(b => b.from <= day && b.to >= day)) blocked++
      else if ((sOf[u.listingId] || []).some(s => s.ci <= day && s.co > day)) guests++
    }
    const sellable = units.length - blocked
    return { day, guests, sellable, pct: sellable > 0 ? Math.round((guests / sellable) * 1000) / 10 : null }
  })
}

/** Booked share of the first `n` nights: guest nights over sellable nights. Null with nothing to sell. */
export function aheadShare(rows: readonly AheadDay[], n: number): number | null {
  const part = rows.slice(0, n)
  const sell = part.reduce((s, r) => s + r.sellable, 0), g = part.reduce((s, r) => s + r.guests, 0)
  return part.length && sell > 0 ? Math.round((g / sell) * 1000) / 10 : null
}
