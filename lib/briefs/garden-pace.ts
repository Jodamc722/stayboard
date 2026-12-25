// REVENUE AND PACE for the Garden Hotel morning email: this month and next month on the books, split Airbnb and
// Garden, which add up to the whole property. The numbers are the nightly report's own (lib/garden/nightly: same
// stays, same rooms, revenue before taxes), so the email and Lighthouse's Garden report agree. Pure and tested
// (lib/__tests__/garden-pace.test.mjs); lib/briefs/garden-morning.ts loads the rows.
export type PaceNight = { date: string; inv: number; rns: number; rev: number; /** Room nights with no rate in Cloudbeds: sold, but kept out of the average rate, as on the nightly report. */ unpriced?: number }
export type PaceBooked = { side: 'garden' | 'botanica'; status: string; checkIn: string; checkOut: string; nights: number; total: number }
export type PaceRow = { label: string; revenue: number; occ: number; nights: number; added: number }
export type PaceMonth = { key: string; name: string; rows: PaceRow[] }
/** Tonight and the six nights after it, for the top of the email. `rate` is null when no night carries a rate. */
export type PaceWeek = { from: string; to: string; revenue: number; occ: number; rate: number | null; airbnb: number; garden: number }
export type Pace = {
  week: PaceWeek | null
  month: PaceMonth; next: PaceMonth
  /** Revenue of the nights already behind us this month, and how many nights are still to come (tonight included). */
  earned: number; nightsLeft: number
  last: { name: string; revenue: number; occ: number } | null
}
const DAY = 86400000
const ms = (d: string) => Date.parse(d + 'T00:00:00Z')
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
/** First and last day of the month `n` months from the one `ymd` is in. */
export function monthSpan(ymd: string, n = 0): { from: string; to: string } {
  const y = Number(ymd.slice(0, 4)), m = Number(ymd.slice(5, 7)) - 1 + n
  return { from: iso(Date.UTC(y, m, 1)), to: iso(Date.UTC(y, m + 1, 0)) }
}
const nameOf = (ymd: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long' }).format(new Date(ymd + 'T12:00:00Z'))

/** What bookings made in the past week put into [from, to]: each stay's money spread evenly over its nights. */
export function addedIn(booked: PaceBooked[], from: string, to: string): number {
  let sum = 0
  for (const b of booked) {
    if (/^(canceled|no_show)$/i.test(b.status)) continue
    const n = Math.max(0, Math.round((Math.min(ms(to) + DAY, ms(b.checkOut)) - Math.max(ms(from), ms(b.checkIn))) / DAY))
    sum += (b.total / Math.max(1, b.nights)) * n
  }
  return sum
}

export function paceModel(input: { today: string; days: Record<'all' | 'garden' | 'botanica', PaceNight[]>; booked: PaceBooked[] }): Pace {
  const { today, days, booked } = input
  const sum = (rows: PaceNight[]) => {
    let rev = 0, rns = 0, inv = 0
    for (const d of rows) { rev += d.rev; rns += d.rns; inv += d.inv }
    return { rev, rns, occ: inv > 0 ? rns / inv : 0 }
  }
  const within = (k: 'all' | 'garden' | 'botanica', from: string, to: string) => (days[k] || []).filter(d => d.date >= from && d.date <= to)
  const month = (n: number): PaceMonth => {
    const { from, to } = monthSpan(today, n)
    const row = (label: string, k: 'garden' | 'botanica'): PaceRow => {
      const a = sum(within(k, from, to))
      return { label, revenue: Math.round(a.rev), occ: a.occ, nights: a.rns, added: Math.round(addedIn(booked.filter(b => b.side === k), from, to)) }
    }
    const air = row('Airbnb', 'botanica'), gar = row('Garden', 'garden')
    // The whole is the two lines added up, so the column always foots.
    const whole: PaceRow = { label: 'Whole property', revenue: air.revenue + gar.revenue, occ: air.occ + gar.occ, nights: air.nights + gar.nights, added: air.added + gar.added }
    return { key: from.slice(0, 7), name: nameOf(from), rows: [air, gar, whole] }
  }
  // The next 7 nights, only when every one of them was read: a short week would look like a slow one.
  const week = (): PaceWeek | null => {
    const from = today, to = iso(ms(today) + 6 * DAY), all = within('all', from, to)
    if (all.length !== 7) return null
    const a = sum(all), priced = all.reduce((n, d) => n + Math.max(0, d.rns - (d.unpriced || 0)), 0)
    const airbnb = Math.round(sum(within('botanica', from, to)).rev), garden = Math.round(sum(within('garden', from, to)).rev)
    return { from, to, revenue: airbnb + garden, occ: a.occ, rate: priced > 0 ? Math.round(a.rev / priced) : null, airbnb, garden }
  }
  const cur = monthSpan(today), prev = monthSpan(today, -1)
  const lastRows = within('all', prev.from, prev.to), last = sum(lastRows)
  return {
    week: week(),
    month: month(0), next: month(1),
    earned: Math.round(sum(within('all', cur.from, cur.to).filter(d => d.date < today)).rev),
    nightsLeft: Math.round((ms(cur.to) - ms(today)) / DAY) + 1,
    last: lastRows.length && last.rev > 0 ? { name: nameOf(prev.from), revenue: Math.round(last.rev), occ: last.occ } : null,
  }
}
