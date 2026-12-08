// THE MARKET BOARD — the rules, with no database in them (client-safe, and tested on its own:
// lib/__tests__/market-board.test.mjs).
//
// Jon, 2026-12-08: "create a market dashboard, should have KPI, should have overall key measurement and
// each supervisor should manage. It should track when schedule is completed, how they are tracking toward
// KPIs, inspections, units onboarded, guest satisfaction (smart based on properties). This should be a
// robust board. Look at upkeep etc."
//
// WHAT A MARKET IS MEASURED ON. Nine numbers, each with a target and a direction. Every one of them is a
// count of real work, read the same way the rest of Lighthouse reads it:
//   onDay        departure cleans finished on (or before) the day they were scheduled
//   by4          same-day turns (a guest arrives in that unit that day) finished by 4 pm Eastern
//   checked      departure cleans a supervisor or manager inspected within 3 days after (no HK audits)
//   overdue      unit inspections still open after their day (a count: the target is a ceiling)
//   upkeep       recurring programs current — the Upkeep page's own numbers, by market
//   guest        guest rating against THAT UNIT'S normal (see below), in stars
//   clean        Airbnb cleanliness rating against that unit's cleanliness normal, in stars
//   fixed48      guest issues (glitches) closed within 48 hours of being opened
//   newLive      units created in the last 90 days that are live on a channel
//
// SMART ON THE PROPERTY. A 4.6 at Waves and a 4.6 at 17WEST are not the same stay: guests there rate
// differently, year round. So a review is measured against what that unit usually gets — its own last
// 12 months, leaning on its building when it has few reviews (5 reviews' worth) and the building on the
// portfolio (10 reviews' worth) — and Booking.com is compared only with Booking.com (its guests rate
// hard, lib/review-scale). "+0.10" means guests rated the stay a tenth of a star above that unit's
// normal. The market's number is the average of those gaps. Zero is par.
//
// TARGETS. Each KPI starts with a target (below) so "tracking toward" has something to track toward;
// all of them are changed on the page (Targets) and saved for everyone. A KPI with too little behind it
// in the period says so instead of passing or failing.

export type MarketKey = 'Miami' | 'Broward' | 'North'
export const BOARD_MARKETS: MarketKey[] = ['Miami', 'Broward', 'North']
export const MARKET_NAME: Record<MarketKey, string> = { Miami: 'Miami', Broward: 'Broward', North: 'North' }

export type KpiKey = 'onDay' | 'by4' | 'checked' | 'overdue' | 'upkeep' | 'guest' | 'clean' | 'fixed48' | 'newLive'
export type KpiFmt = 'pct' | 'count' | 'stars'
export type KpiDef = {
  key: KpiKey; label: string; short: string; fmt: KpiFmt
  /** 'up' = higher is better; 'down' = lower is better (a count with a ceiling). */
  better: 'up' | 'down'
  /** The starting target, until somebody sets one on the page. */
  target: number
  /** Below this many things behind it, the KPI is shown but not judged. */
  minN: number
  hint: string
  href: string
}

export const KPI_DEFS: KpiDef[] = [
  { key: 'onDay', label: 'Cleans done on their day', short: 'On the day', fmt: 'pct', better: 'up', target: 98, minN: 5, href: '/schedule',
    hint: 'Departure cleans finished on (or before) the day they were scheduled, out of every departure clean due in the period.' },
  { key: 'by4', label: 'Ready by 4 pm', short: 'By 4 pm', fmt: 'pct', better: 'up', target: 95, minN: 3, href: '/plan',
    hint: 'Same-day turns (a guest arrives in that unit that day) finished by 4 pm Eastern.' },
  { key: 'checked', label: 'Cleans checked by a supervisor', short: 'Checked', fmt: 'pct', better: 'up', target: 30, minN: 5, href: '/training?tab=team',
    hint: 'Departure cleans a supervisor or manager inspected within 3 days after. Housekeeper audits do not count.' },
  { key: 'overdue', label: 'Inspections overdue', short: 'Overdue checks', fmt: 'count', better: 'down', target: 0, minN: 0, href: '/plan',
    hint: 'Unit inspections in Breezeway still open after the day they were scheduled. Right now, not for the period.' },
  { key: 'upkeep', label: 'Upkeep current', short: 'Upkeep', fmt: 'pct', better: 'up', target: 90, minN: 5, href: '/upkeep',
    hint: 'Recurring programs (PM, deep cleans, A/C filters and coils, batteries, FF&E) on track or booked, out of every unit with a record — the Upkeep page’s own numbers.' },
  { key: 'guest', label: 'Guest rating vs the unit’s normal', short: 'Guests vs normal', fmt: 'stars', better: 'up', target: 0, minN: 5, href: '/reviews',
    hint: 'Each review against what that unit usually gets (its last 12 months, leaning on its building when it has few reviews; Booking against Booking). Zero is par.' },
  { key: 'clean', label: 'Cleanliness vs the unit’s normal', short: 'Clean vs normal', fmt: 'stars', better: 'up', target: 0, minN: 5, href: '/reviews',
    hint: 'Airbnb cleanliness ratings against that unit’s usual cleanliness rating. Zero is par.' },
  { key: 'fixed48', label: 'Guest issues fixed in 48 h', short: 'Fixed in 48 h', fmt: 'pct', better: 'up', target: 85, minN: 3, href: '/glitches',
    hint: 'Glitches opened in the period and closed within 48 hours. One still open after 48 hours counts as missed.' },
  { key: 'newLive', label: 'New units live', short: 'New units live', fmt: 'pct', better: 'up', target: 100, minN: 1, href: '/gm',
    hint: 'Units created in Guesty in the last 90 days that are live on at least one channel.' },
]
export const KPI_KEYS: KpiKey[] = KPI_DEFS.map(k => k.key)
export const isKpiKey = (k: any): k is KpiKey => typeof k === 'string' && KPI_KEYS.indexOf(k as KpiKey) >= 0
export const kpiDef = (k: KpiKey): KpiDef => KPI_DEFS.find(d => d.key === k) as KpiDef

export type Targets = Record<KpiKey, number>
export function targetsFrom(saved: any): Targets {
  const out = {} as Targets
  for (const d of KPI_DEFS) {
    const v = saved && typeof saved === 'object' ? Number(saved[d.key]) : NaN
    out[d.key] = Number.isFinite(v) ? v : d.target
  }
  return out
}

/** One KPI's reading for a market: the value, how many things are behind it, and the period before. */
export type Reading = { value: number | null; n: number; prev: number | null; prevN: number }
export type Verdict = 'hit' | 'miss' | 'thin' | 'none'

/** Did the reading meet its target? Too little behind it is 'thin', never a pass or a miss. */
export function verdictOf(def: KpiDef, r: Reading | null | undefined, target: number): Verdict {
  if (!r || r.value == null) return 'none'
  if (def.better === 'up' && r.n < def.minN) return 'thin'
  if (def.better === 'up') return r.value >= target - 1e-9 ? 'hit' : 'miss'
  return r.value <= target + 1e-9 ? 'hit' : 'miss'
}

/** The move from the period before, in the KPI's own unit; null when either side is missing or thin. */
export function changeOf(def: KpiDef, r: Reading | null | undefined): number | null {
  if (!r || r.value == null || r.prev == null) return null
  if (def.better === 'up' && (r.n < def.minN || r.prevN < def.minN)) return null
  return r.value - r.prev
}
export function changeTone(def: KpiDef, d: number | null): 'good' | 'bad' | 'flat' {
  if (d == null) return 'flat'
  const eps = def.fmt === 'stars' ? 0.02 : def.fmt === 'pct' ? 0.5 : 0
  if (Math.abs(d) <= eps) return 'flat'
  return (d > 0) === (def.better === 'up') ? 'good' : 'bad'
}

export function fmtKpi(fmt: KpiFmt, v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—'
  if (fmt === 'pct') return Math.round(v) + '%'
  if (fmt === 'count') return String(Math.round(v))
  const r = Math.round(v * 100) / 100
  return (r > 0 ? '+' : r < 0 ? '−' : '±') + Math.abs(r).toFixed(2)
}
export function fmtChange(def: KpiDef, d: number | null): string {
  if (d == null) return ''
  if (def.fmt === 'pct') return (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(Math.round(d)) + ' pts'
  if (def.fmt === 'count') return (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(Math.round(d))
  return (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(Math.round(d * 100) / 100).toFixed(2)
}

/** A share in 0–100, or null with nothing behind it. */
export const pct = (num: number, den: number): number | null => (den > 0 ? (num / den) * 100 : null)

// ---------------------------------------------------------------- the schedule, day by day
// "Track when the schedule is completed": for each day, how many departure cleans were due in the market,
// how many are done, and — once the last one is done — the time it finished. That time is when the
// market's schedule was complete.
export type CleanIn = {
  scheduled: string            // YYYY-MM-DD the clean was due
  finishedDay: string | null   // ET day it finished
  finishedMin: number | null   // ET minutes after midnight it finished
  started: boolean
  assigned: boolean
  turn: boolean                // a guest arrives in that unit that day
}
export type DayRow = {
  date: string; total: number; done: number; onDay: number
  turns: number; turnsBy4: number; turnsLate: number
  /** Cleans still open (for today: not finished yet; for a past day: never finished on it). */
  open: number
  started: number; unassigned: number
  /** ET minutes after midnight when the day's last clean finished — only when every clean is done. */
  completeAt: number | null
  /** Day is in the future, today, or past. */
  when: 'past' | 'today' | 'future'
}

export const BY4_MIN = 16 * 60

export function dayRows(cleans: CleanIn[], days: string[], today: string): DayRow[] {
  const by: Record<string, CleanIn[]> = {}
  for (const c of cleans) (by[c.scheduled] = by[c.scheduled] || []).push(c)
  return days.map(date => {
    const list = by[date] || []
    const when: DayRow['when'] = date < today ? 'past' : date === today ? 'today' : 'future'
    let done = 0, onDay = 0, turns = 0, turnsBy4 = 0, turnsLate = 0, started = 0, unassigned = 0, last = -1, open = 0
    for (const c of list) {
      const fin = !!c.finishedDay
      if (fin) {
        done++
        if ((c.finishedDay as string) <= date) {
          onDay++
          if (c.finishedMin != null && (c.finishedDay as string) === date && c.finishedMin > last) last = c.finishedMin
        }
      } else {
        open++
        if (c.started) started++
        if (!c.assigned) unassigned++
      }
      if (c.turn) {
        turns++
        const inTime = fin && ((c.finishedDay as string) < date || ((c.finishedDay as string) === date && (c.finishedMin ?? 0) <= BY4_MIN))
        if (inTime) turnsBy4++
        else if (fin || when === 'past' || (when === 'today' && nowPastDeadline(today, date))) turnsLate++
      }
    }
    const completeAt = list.length && done === list.length && onDay === list.length && last >= 0 ? last : null
    return { date, total: list.length, done, onDay, turns, turnsBy4, turnsLate, open, started, unassigned, completeAt, when }
  })
}
// Today's same-day turns only count as late once 4 pm has passed; the caller passes the clock in through
// `setNowMinutes` so this stays pure and testable.
let _nowMin: number | null = null
export function setNowMinutes(m: number | null): void { _nowMin = m }
function nowPastDeadline(today: string, date: string): boolean { return date === today && _nowMin != null && _nowMin > BY4_MIN }

/** On-the-day and by-4 shares over the days that are over (today counts once its cleans are all in, or after 4 pm for turns). */
export function scheduleShares(rows: DayRow[]): { onDay: Reading; by4: Reading } {
  let due = 0, onDay = 0, turns = 0, by4 = 0
  for (const r of rows) {
    if (r.when === 'future') continue
    if (r.when === 'past') { due += r.total; onDay += r.onDay }
    else { due += r.done; onDay += r.onDay } // today: what is done so far, and whether it was on time
    if (r.when === 'past') { turns += r.turns; by4 += r.turnsBy4 }
    else { turns += r.turnsBy4 + r.turnsLate; by4 += r.turnsBy4 }
  }
  return {
    onDay: { value: pct(onDay, due), n: due, prev: null, prevN: 0 },
    by4: { value: pct(by4, turns), n: turns, prev: null, prevN: 0 },
  }
}

export function hm(min: number | null | undefined): string {
  if (min == null) return '—'
  const h = Math.floor(min / 60), m = min % 60
  const h12 = h % 12 === 0 ? 12 : h % 12
  return h12 + ':' + String(m).padStart(2, '0') + (h < 12 ? ' am' : ' pm')
}

// ---------------------------------------------------------------- each unit's normal
// The rating a unit usually gets, shrunk toward its building (UNIT_WEIGHT reviews' worth) and the
// building toward the portfolio (BUILDING_WEIGHT), within one channel group. Pure: the caller hands in
// the 12 months of ratings.
export const UNIT_WEIGHT = 5
export const BUILDING_WEIGHT = 10
export type RatingIn = { listing: string; building: string; group: string; v: number }
export function normsOf(rows: RatingIn[], fallback = 4.8): (listing: string, building: string, group: string) => number {
  const p: Record<string, { n: number; s: number }> = {}, b: Record<string, { n: number; s: number }> = {}, u: Record<string, { n: number; s: number }> = {}
  const add = (m: Record<string, { n: number; s: number }>, k: string, v: number) => { const x = (m[k] = m[k] || { n: 0, s: 0 }); x.n++; x.s += v }
  const unitBuilding: Record<string, string> = {}
  for (const r of rows) {
    if (!(r.v > 0)) continue
    add(p, r.group, r.v); add(b, r.group + '|' + r.building, r.v); add(u, r.group + '|' + r.listing, r.v)
    unitBuilding[r.listing] = r.building
  }
  return (listing: string, building: string, group: string) => {
    const pg = p[group]
    const port = pg ? pg.s / pg.n : fallback
    const bk = b[group + '|' + (unitBuilding[listing] ?? building)]
    const bNorm = bk ? (BUILDING_WEIGHT * port + bk.s) / (BUILDING_WEIGHT + bk.n) : port
    const uk = u[group + '|' + listing]
    return uk ? (UNIT_WEIGHT * bNorm + uk.s) / (UNIT_WEIGHT + uk.n) : bNorm
  }
}
/** Booking.com is compared only with Booking.com; everything else together. */
export const channelGroup = (ch: any): string => (/booking/i.test(String(ch || '')) ? 'booking' : 'other')
/** A low review on its own channel's scale (stored on 5): 3 or under, Booking 3.5 (7/10) or under. */
export const isLowReview = (rating: number, ch: any): boolean => rating <= (channelGroup(ch) === 'booking' ? 3.5 : 3)
