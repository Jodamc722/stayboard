// LEAD WITH THE FINDING (design audit, Jon approved 2026-12-16): every owner-review slide opens on
// one sentence that carries its number — "Revenue $24.1K at 61% occupancy, up 12% on last
// October" — instead of leaving the owner to read a grid and work out what it says. The verdict
// slide stays off the deck (Jon, 2026-09-28: "slide 2 is stupid"); these sentences are the
// lighter version of it, one per slide, each editable on the slide (content.ov).
//
// Also here: the one "as of" stamp every slide carries, and the wording for a month on the pacing
// chart that has nothing booked yet. Pure; tested in lib/__tests__/report-headlines.test.mjs.

/** Money the way the deck prints it: $940, $17.8K, $182K, $1.20M. */
export function money(n: number): string {
  const v = Number(n) || 0
  const a = Math.abs(v), sign = v < 0 ? '−' : ''
  if (a >= 999_500) return sign + '$' + (a / 1_000_000).toFixed(2) + 'M'
  if (a >= 99_950) return sign + '$' + Math.round(a / 1000) + 'K'
  if (a >= 10_000) return sign + '$' + (a / 1000).toFixed(1).replace(/\.0$/, '') + 'K'
  return sign + '$' + Math.round(a).toLocaleString('en-US')
}
const day = (iso: string, year = true) => new Date(String(iso).slice(0, 10) + 'T12:00:00Z')
  .toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' })
const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null)

/**
 * The stamp on every slide. A period that has not closed on the as-of date is labelled for what it
 * is — "Month to date through Oct 26, 2026" — so a report cut with five days left never reads as
 * the finished month. A closed period says "Final · as of <date>".
 */
export function periodStamp(p: { periodStart?: string | null; periodEnd?: string | null; asOf?: string | null }): string {
  const s = String(p.periodStart || '').slice(0, 10), e = String(p.periodEnd || '').slice(0, 10), a = String(p.asOf || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a)) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(e) && a < e) {
    const oneMonth = s && s.slice(0, 7) === e.slice(0, 7)
    return (oneMonth ? 'Month' : 'Period') + ' to date through ' + day(a)
  }
  return 'Final · as of ' + day(a)
}

/** True when the period had not closed on the as-of date. */
export function periodOpen(p: { periodEnd?: string | null; asOf?: string | null }): boolean {
  const e = String(p.periodEnd || '').slice(0, 10), a = String(p.asOf || '').slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(e) && /^\d{4}-\d{2}-\d{2}$/.test(a) && a < e
}

/** Snapshot: "Revenue $24.1K at 61% occupancy across 17 units, up 12% on last October." */
export function snapshotHeadline(x: { revenue: number; occPct: number; units: number; toDate?: boolean; ly?: { revenue: number; label: string; pace?: boolean } | null }): string {
  let s = 'Revenue ' + money(x.revenue) + (x.toDate ? ' so far' : '') + ' at ' + Math.round(x.occPct) + '% occupancy across ' + x.units + ' unit' + (x.units === 1 ? '' : 's')
  const d = x.ly ? pct(x.revenue, x.ly.revenue) : null
  if (x.ly && d != null) {
    const vs = x.ly.pace ? 'where ' + x.ly.label + ' stood on this date' : x.ly.label
    s += d === 0 ? ', level with ' + vs : ', ' + (d > 0 ? 'up ' : 'down ') + Math.abs(d) + '% on ' + vs
  }
  return s + '.'
}

/** By building: "Capri led with $14.2K at 64% occupancy; Lucerne $6.1K at 52%." */
export function buildingsHeadline(rows: { building: string; revenue: number; occPct: number }[]): string {
  const r = (rows || []).slice().sort((a, b) => b.revenue - a.revenue)
  if (!r.length) return ''
  const [top, ...rest] = r
  return top.building + ' led with ' + money(top.revenue) + ' at ' + Math.round(top.occPct) + '% occupancy'
    + (rest.length ? '; ' + rest.map(x => x.building + ' ' + money(x.revenue) + ' at ' + Math.round(x.occPct) + '%').join(', ') : '') + '.'
}

/** Per unit: "Unit 515 earned the most, $3.2K at 84% occupancy, of 17 units." */
export function unitsHeadline(top: { label: string; revenue: number; occPct: number } | null, units: number): string {
  if (!top) return ''
  return top.label + ' earned the most, ' + money(top.revenue) + ' at ' + Math.round(top.occPct) + '% occupancy, of ' + units + ' unit' + (units === 1 ? '' : 's') + '.'
}

/** On the books by building: "January is 48% booked so far: Capri 55%, Lucerne 31%." */
export function aheadHeadline(month: string, combinedOcc: number, rows: { building: string; occPct: number }[]): string {
  if (!month) return ''
  return month + ' is ' + Math.round(combinedOcc) + '% booked so far' + (rows && rows.length ? ': ' + rows.map(r => r.building + ' ' + Math.round(r.occPct) + '%').join(', ') : '') + '.'
}

/** A year apart by building: "Capri is up 18% on last year; Lucerne is new this year." */
export function yoyBuildingsHeadline(rows: { building: string; now: number; then: number | null }[]): string {
  const bits = (rows || []).map(r => {
    if (r.then == null || r.then <= 0) return r.building + ' is new this year'
    const d = pct(r.now, r.then) as number
    return r.building + (d === 0 ? ' is level with last year' : ' is ' + (d > 0 ? 'up ' : 'down ') + Math.abs(d) + '% on last year')
  })
  return bits.length ? bits.join('; ') + '.' : ''
}

/**
 * A month on the pacing chart with nothing booked yet is not a dead month — it has not sold yet.
 * Said with the scope's own booking window when there is one ("Books late — typically within
 * 21 days of arrival"), plainly when there is not.
 */
export function lateBookingNote(windowDays: number | null | undefined): string {
  const w = Number(windowDays)
  if (Number.isFinite(w) && w > 0) return 'Books late — typically within ' + Math.max(1, Math.round(w)) + ' days of arrival'
  return 'Books late — most stays here are booked in the final weeks'
}

/** The booking window in days from the snapshot's YTD stats ("BOOK WINDOW" "21.5 d"), or null. */
export function bookWindowOf(snapshot: any): number | null {
  const stats: any[] = Array.isArray(snapshot?.ytd?.stats) ? snapshot.ytd.stats : []
  const s = stats.find(x => /book\s*window/i.test(String(x?.label || '')))
  const n = s ? parseFloat(String(s.value || '')) : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}

/** The pacing strip starts at the first full month after the as-of date — no past months. */
export function futureMonths<T extends { iso?: string | null }>(strip: T[], asOf: string): T[] {
  const cut = String(asOf || '').slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(cut)) return strip
  const withIso = (strip || []).filter(x => x && x.iso)
  if (!withIso.length) return (strip || []).slice(2) // pre-iso strips run [previous, current, …]
  return withIso.filter(x => String(x.iso).slice(0, 7) > cut)
}
