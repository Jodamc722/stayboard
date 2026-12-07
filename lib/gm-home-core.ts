// GM HOME — the rules, with no imports (Jon, 2026-12-07: "the GM page should be high level KPI.
// Revenue, Admin, Review scores, think full high level… team, onboarding owners, etc. Verify if
// listing live, how long from created. The goal is to manage important things, track high level
// KPI and be able to manage workflows from there").
//
// Everything here is a pure function over rows the app already holds, so plain node can test it
// (lib/__tests__/gm-home.test.mjs). The reads are in lib/gm-home.ts; the page is components/GmHome.tsx.
//
// THREE RULES THE PAGE STANDS ON
//   1. IS A LISTING LIVE? Live means a guest can book it: active in Guesty, listed, and connected on
//      at least one channel. "Connected" is a channel cell that reads live or no-bookings (lib/
//      channel-types: both are a completed connection). Anything else says why it is not, in words.
//   2. HOW LONG FROM CREATED? Days from the day the listing was created in Guesty to today, and —
//      when it has one — to its first confirmed booking. A listing with no booking shows a dash,
//      never a zero.
//   3. A NUMBER THAT COULD NOT BE READ IS NOT A ZERO. Every block the page draws carries its own
//      "could not read" line; the counts here return null for it.

export type ListingStateKey = 'live' | 'not_connected' | 'unlisted' | 'inactive'
export type CellLite = { verdict?: string | null }
export type ListingState = { key: ListingStateKey; label: string; why: string; liveOn: string[] }

/** A completed connection: selling (`live`) or connected with no recent booking (`stale`). */
export const CONNECTED_VERDICTS: readonly string[] = ['live', 'stale']
const WHY_NOT: [string, string][] = [
  ['suspended', 'Suspended on a channel'],
  ['delisted', 'Channel page removed'],
  ['failed', 'Channel sync failed'],
  ['disconnected', 'Channel disconnected'],
]

export function listingState(i: { active: boolean; listed?: boolean | null; cells?: Record<string, CellLite | undefined | null> | null; labels?: Record<string, string> }): ListingState {
  if (!i || !i.active) return { key: 'inactive', label: 'Inactive', why: 'Inactive in Guesty', liveOn: [] }
  if (i.listed === false) return { key: 'unlisted', label: 'Unlisted', why: 'Unlisted in Guesty', liveOn: [] }
  const cells = i.cells && typeof i.cells === 'object' ? i.cells : {}
  const keys = Object.keys(cells)
  const liveOn = keys.filter(k => CONNECTED_VERDICTS.indexOf(String(cells[k]?.verdict || '')) >= 0).map(k => (i.labels && i.labels[k]) || k)
  if (liveOn.length) return { key: 'live', label: 'Live', why: 'On ' + liveOn.join(', '), liveOn }
  const verdicts = keys.map(k => String(cells[k]?.verdict || ''))
  const hit = WHY_NOT.find(w => verdicts.indexOf(w[0]) >= 0)
  return { key: 'not_connected', label: 'Not connected', why: hit ? hit[1] : 'No channel connected', liveOn: [] }
}

const ms = (v: any): number => { const t = Date.parse(String(v == null ? '' : v)); return Number.isFinite(t) ? t : NaN }
/** Whole days from a to b; null when either is not a date or b is before a. */
export function daysFrom(a: any, b: any): number | null {
  const x = ms(a), y = ms(b)
  if (!Number.isFinite(x) || !Number.isFinite(y) || y < x) return null
  return Math.floor((y - x) / 86400000)
}

export type ListingIn = {
  id: string; name: string; building: string; market: string
  active: boolean; listed?: boolean | null
  cells?: Record<string, CellLite | undefined | null> | null
  createdAt: string | null
  firstBookingAt?: string | null
}
export type ListingRow = {
  id: string; name: string; building: string; market: string
  state: ListingStateKey; stateLabel: string; why: string; liveOn: string[]
  createdAt: string | null
  /** Days since it was created in Guesty; null when the date is missing. */
  age: number | null
  firstBookingAt: string | null
  /** Days from created to its first confirmed booking; null when it has none. */
  toFirstBooking: number | null
}

export function listingRow(l: ListingIn, now: string, labels?: Record<string, string>): ListingRow {
  const s = listingState({ active: l.active, listed: l.listed, cells: l.cells, labels })
  const first = l.firstBookingAt || null
  return {
    id: l.id, name: l.name, building: l.building, market: l.market,
    state: s.key, stateLabel: s.label, why: s.why, liveOn: s.liveOn,
    createdAt: l.createdAt || null, age: daysFrom(l.createdAt, now),
    firstBookingAt: first, toFirstBooking: first ? daysFrom(l.createdAt, first) : null,
  }
}

export type ListingSummary = {
  total: number; active: number; live: number
  notConnected: number; unlisted: number; inactive: number
  /** Created inside the window. */
  newCount: number; newLive: number; newNotLive: number
  /** Median days from created to first booking over the new listings that have one; null under 3. */
  medianToFirstBooking: number | null
  sample: number
}

export function median(xs: number[]): number | null {
  const v = xs.filter(n => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b)
  if (!v.length) return null
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : Math.round(((v[m - 1] + v[m]) / 2) * 10) / 10
}

/** The whole portfolio in counts, and the listings created inside `windowDays`, not-live first then oldest first. */
export function listingBoard(rows: ListingRow[], windowDays: number): { summary: ListingSummary; fresh: ListingRow[]; stuck: ListingRow[] } {
  const by = (k: ListingStateKey) => rows.filter(r => r.state === k).length
  const fresh = rows.filter(r => r.age != null && r.age <= windowDays)
  const order = (a: ListingRow, b: ListingRow) => (a.state === 'live' ? 1 : 0) - (b.state === 'live' ? 1 : 0) || (b.age ?? -1) - (a.age ?? -1) || a.name.localeCompare(b.name)
  const firsts = fresh.map(r => r.toFirstBooking).filter((n): n is number => n != null)
  // Active in Guesty and still not bookable, whatever its age: the ones a person has to act on.
  const stuck = rows.filter(r => r.state === 'not_connected' || r.state === 'unlisted').sort((a, b) => (b.age ?? -1) - (a.age ?? -1) || a.name.localeCompare(b.name))
  return {
    summary: {
      total: rows.length, active: rows.length - by('inactive'), live: by('live'),
      notConnected: by('not_connected'), unlisted: by('unlisted'), inactive: by('inactive'),
      newCount: fresh.length, newLive: fresh.filter(r => r.state === 'live').length, newNotLive: fresh.filter(r => r.state !== 'live').length,
      medianToFirstBooking: firsts.length >= 3 ? median(firsts) : null, sample: firsts.length,
    },
    fresh: fresh.slice().sort(order),
    stuck,
  }
}

// ---- Owner onboarding ----------------------------------------------------------------------------

export type OnboardIn = {
  code: string; ownerName?: string; property?: string; unitLabel?: string
  createdAt?: string; updatedAt?: string; stage?: string; archived?: boolean
  agreement?: boolean; liveDate?: string; fee?: number | null; units?: number
  track?: { agreement?: boolean; w9?: boolean | 'na'; ach?: boolean | 'na'; inventory?: string; signedIn?: number; invited?: number; home?: boolean } | null
}
export type OnboardRow = {
  code: string; owner: string; property: string; stage: string; live: boolean
  /** Days since the onboarding was opened. */
  daysOpen: number | null
  liveDate: string | null
  /** Days until the live date (negative = it has passed); null with no live date. */
  daysToLive: number | null
  /** The live date has passed and the home is not live. */
  late: boolean
  /** What is still owed, in the page's words. */
  missing: string[]
  units: number
  /** Days since anyone touched it. */
  quietDays: number | null
}

const isYmd = (s: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))

export function onboardRow(r: OnboardIn, today: string): OnboardRow {
  const live = String(r.stage || '') === 'Live'
  const t = r.track || {}
  const missing: string[] = []
  if (!(r.agreement || t.agreement)) missing.push('Agreement')
  if (!(typeof r.fee === 'number' && r.fee > 0)) missing.push('Management fee')
  if (!isYmd(r.liveDate)) missing.push('Live date')
  if (t.w9 === false) missing.push('W-9')
  if (t.ach === false) missing.push('Bank details')
  if (t.inventory === 'no' || t.inventory === 'started') missing.push('Supplies check')
  const liveDate = isYmd(r.liveDate) ? String(r.liveDate) : null
  const toLive = liveDate ? Math.round((Date.parse(liveDate + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400000) : null
  return {
    code: String(r.code || ''), owner: String(r.ownerName || '').trim() || 'Owner', property: [r.property, r.unitLabel].map(x => String(x || '').trim()).filter(Boolean).join(' · '),
    stage: String(r.stage || '') || 'Not started', live,
    daysOpen: daysFrom(r.createdAt, today + 'T23:59:59Z'), liveDate, daysToLive: toLive,
    late: !live && toLive != null && toLive < 0,
    missing: live ? [] : missing,
    units: Math.max(1, Math.round(Number(r.units) || 1)),
    quietDays: daysFrom(r.updatedAt, today + 'T23:59:59Z'),
  }
}

export type OnboardBoard = { open: number; live: number; late: number; dueSoon: number; rows: OnboardRow[] }

/** Open onboardings first: late, then by live date soonest, then the ones with no date, oldest first. Live ones last. */
export function onboardBoard(list: OnboardIn[], today: string): OnboardBoard {
  const rows = (Array.isArray(list) ? list : []).filter(r => r && !r.archived && r.code).map(r => onboardRow(r, today))
  const rank = (r: OnboardRow) => (r.live ? 3 : r.late ? 0 : r.daysToLive != null ? 1 : 2)
  rows.sort((a, b) => rank(a) - rank(b) || (a.daysToLive ?? 99999) - (b.daysToLive ?? 99999) || (b.daysOpen ?? 0) - (a.daysOpen ?? 0))
  const open = rows.filter(r => !r.live)
  return {
    open: open.length, live: rows.length - open.length, late: open.filter(r => r.late).length,
    dueSoon: open.filter(r => r.daysToLive != null && r.daysToLive >= 0 && r.daysToLive <= 14).length, rows,
  }
}

// ---- Small formatters the page and the tests share ------------------------------------------------

/** "12 days", "1 day", "today"; a dash for null. */
export function daysText(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  if (n === 0) return 'today'
  return n === 1 ? '1 day' : `${n} days`
}

/** +4.2% / -3% / a dash. One decimal under 10, none above. */
export function pctText(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const a = Math.abs(n)
  const v = a >= 10 ? Math.round(a) : Math.round(a * 10) / 10
  return (n > 0 ? '+' : n < 0 ? '-' : '') + v + '%'
}

/** $1,234 / $12.3k / $1.2M; a dash for null. */
export function moneyText(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const a = Math.abs(n), s = n < 0 ? '-' : ''
  if (a >= 1_000_000) return s + '$' + (Math.round(a / 100_000) / 10) + 'M'
  if (a >= 100_000) return s + '$' + Math.round(a / 1000) + 'k'
  if (a >= 10_000) return s + '$' + (Math.round(a / 100) / 10) + 'k'
  return s + '$' + Math.round(a).toLocaleString('en-US')
}
