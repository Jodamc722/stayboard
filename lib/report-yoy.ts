// A YEAR APART — the owner report's year-over-year slide (Jon, 2026-12-08: "for 17 West owner
// reports, if we have historical data, can we use that to look at year over year, maybe share it in
// a creative way on its own slide … for 17 West we should have some data for December").
//
// THREE NUMBERS FOR THE SAME MONTH, NOT TWO. Putting a month still in progress next to last year's
// finished month makes every early report read as "behind", and that is not true — it is early.
// So the slide holds:
//   now        this month as it stands: on the books as of the report date (final once it is over)
//   pace       last year's same month, counting only what had been BOOKED by this same date a
//              year ago — the like-for-like comparison while the month is still selling
//   lastFinal  last year's same month as it finished — the number to beat
// And a ribbon: every month from last year's to this one, so the owner sees the whole year they
// have had with us, both ends of it highlighted.
//
// Everything is stored as raw basis parts (lib/basis) so the slide prints revenue, ADR and RevPAR
// in whichever basis the report is set to, exactly like the snapshot. Same engine as the report:
// metricsFor() with the report's own CalcOpts, so availability honours each unit's live date.
//
// WHEN THERE IS NO SLIDE: no stays at all in last year's month (the building was not with us yet).
// A month where some units joined later is still shown, and says how many units were here then.
import 'server-only'
import { pullReservations, metricsFor, type CalcOpts, type ReportListing, type MetricSet } from './owner-report'
import { basisTriple, type Basis } from './basis'

export type YoyFig = {
  accomNum: number; accomGrossNum: number; cleaningNum: number; feeNum: number
  occNights: number; availNights: number; occPct: number; reservations: number
}
export type YoyMonth = YoyFig & { iso: string; label: string; short: string; onBooks: boolean; ly: YoyFig | null }
export type YoySection = {
  headline: string; subtitle: string
  /** The wording as computed, kept beside it: a refresh rewrites the headline only if nobody typed over it. */
  autoHeadline?: string; autoSubtitle?: string
  iso: string; label: string; lyIso: string; lyLabel: string
  /** True while this year's month is still running on the report date. */
  live: boolean
  asOf: string; lyAsOf: string
  now: YoyFig
  /** Booked by the same date last year. Null when the month is over (then `now` is final too) or
   *  when too few of last year's bookings carry a booking date to trust it. */
  pace: YoyFig | null
  lastFinal: YoyFig
  /** Units on the report now, and how many of them were with Stay for last year's month. */
  units: number; unitsLy: number
  months: YoyMonth[]
}

function iso(y: number, m: number): string { return y + '-' + String(m).padStart(2, '0') + '-01' }
function shiftMonth(monthIso: string, n: number): string {
  const y = Number(monthIso.slice(0, 4)), m = Number(monthIso.slice(5, 7)) - 1 + n
  return iso(y + Math.floor(m / 12), ((m % 12) + 12) % 12 + 1)
}
function minusYear(day: string): string {
  const y = Number(day.slice(0, 4)) - 1, md = day.slice(5)
  // 29 February has no twin: last year's 28th is the same point in the month.
  return md === '02-29' ? y + '-02-28' : y + '-' + md
}
function label(monthIso: string, opts: Intl.DateTimeFormatOptions): string {
  return new Date(monthIso.slice(0, 7) + '-15T12:00:00Z').toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' })
}
function fig(m: MetricSet): YoyFig {
  return {
    accomNum: m.accomRevenue, accomGrossNum: m.accomGrossRevenue, cleaningNum: m.cleaningRevenue, feeNum: m.channelFees,
    occNights: m.occupiedNights, availNights: m.availableNights, occPct: m.occupancyPct, reservations: m.reservations,
  }
}
const rev = (f: YoyFig, b: Basis) => basisTriple(f, b).revenue
const money = (n: number) => n >= 1000 ? '$' + (Math.round(n / 100) / 10).toLocaleString('en-US') + 'K' : '$' + Math.round(n).toLocaleString('en-US')

/** The year-over-year slide for one report month, or null when last year's month holds no stays. */
export async function yoySection(listings: ReportListing[], periodStart: string, asOf: string, calc?: CalcOpts, basis: Basis = 'netota'): Promise<YoySection | null> {
  const ids = listings.map(l => l.id)
  if (!ids.length) return null
  const units = listings.length
  const cur = periodStart.slice(0, 7) + '-01'
  const curEnd = shiftMonth(cur, 1)
  const ly = shiftMonth(cur, -12), lyEnd = shiftMonth(ly, 1)
  const lyAsOf = minusYear(asOf)
  const live = asOf < curEnd

  // One pull covers the ribbon and the year before each month on it.
  const resv = await pullReservations(ids, shiftMonth(cur, -24), curEnd)
  const lyAll = metricsFor(resv, units, ly, lyEnd, calc)
  if (lyAll.occupiedNights <= 0) return null

  // A unit was here last year if it went live before last year's month ended.
  const unitsLy = listings.filter(l => !l.liveFrom || l.liveFrom < lyEnd).length

  // Pace: only bookings made by this date last year. Trusted only if most of last year's stays
  // carry a booking date (imports from a previous manager can arrive without one).
  let pace: YoyFig | null = null
  if (live) {
    const lyStays = resv.filter(r => r.check_in < lyEnd && r.check_out > ly)
    const dated = lyStays.filter(r => !!r.created_at).length
    if (lyStays.length && dated / lyStays.length >= 0.8) {
      pace = fig(metricsFor(resv.filter(r => !!r.created_at && r.created_at <= lyAsOf), units, ly, lyEnd, calc))
    }
  }

  const months: YoyMonth[] = []
  for (let i = 12; i >= 0; i--) {
    const m = shiftMonth(cur, -i), mEnd = shiftMonth(m, 1)
    const f = fig(metricsFor(resv, units, m, mEnd, calc))
    const prev = shiftMonth(m, -12)
    const p = metricsFor(resv, units, prev, shiftMonth(prev, 1), calc)
    months.push({
      ...f, iso: m, label: label(m, { month: 'long', year: 'numeric' }), short: label(m, { month: 'short' }),
      onBooks: asOf < mEnd, ly: p.occupiedNights > 0 ? fig(p) : null,
    })
  }
  // The ribbon starts at the first month the building had stays with us, never on empty bars.
  while (months.length > 2 && months[0].occNights <= 0) months.shift()

  const now = fig(metricsFor(resv, units, cur, curEnd, calc))
  const mName = label(cur, { month: 'long' })
  const r0 = rev(now, basis), rF = rev(fig(lyAll), basis), rP = pace ? rev(pace, basis) : 0
  let headline: string
  if (r0 >= rF && rF > 0) headline = live ? mName + ' has already out-earned last ' + mName + '.' : mName + ' beat last ' + mName + '.'
  else if (live && pace && r0 >= rP) headline = mName + ' is ahead of where it stood a year ago.'
  else if (live && pace) headline = mName + ' is pacing behind last year, with time to close the gap.'
  else headline = mName + ', a year apart.'
  // The subtitle says what the three bars below it cannot: by how much, and how long is left.
  const daysLeft = live ? Math.max(0, Math.round((Date.parse(curEnd + 'T00:00:00Z') - Date.parse(asOf + 'T00:00:00Z')) / 86_400_000) - 1) : 0
  const vs = (a: number, b: number, what: string) => {
    if (b <= 0) return ''
    const x = a / b
    if (x >= 2) return 'More than double ' + what
    if (x >= 1.05) return Math.round((x - 1) * 100) + '% ahead of ' + what
    if (x > 0.95) return 'Level with ' + what
    return Math.round((1 - x) * 100) + '% behind ' + what
  }
  let subtitle = live && pace
    ? vs(r0, rP, 'what was booked by this date last year') + (daysLeft ? ', with ' + daysLeft + ' day' + (daysLeft === 1 ? '' : 's') + ' still to sell.' : '.')
    : live
      ? money(r0) + ' on the books so far against ' + money(rF) + ' for all of last ' + mName + '.'
      : vs(r0, rF, 'last ' + mName) + ': ' + money(r0) + ' against ' + money(rF) + '.'
  if (unitsLy < units) subtitle += ' ' + unitsLy + ' of these ' + units + ' units were with us last ' + mName + '.'

  return {
    headline, subtitle, autoHeadline: headline, autoSubtitle: subtitle, iso: cur, label: label(cur, { month: 'long', year: 'numeric' }), lyIso: ly, lyLabel: label(ly, { month: 'long', year: 'numeric' }),
    live, asOf, lyAsOf, now, pace, lastFinal: fig(lyAll), units, unitsLy, months,
  }
}
