// THE BOOKING WINDOW (Jon, 2026-12-30: "what the average booking window is … show it by the date and the time that they
// were booked … two hour blocks or an hour block"): Botanica, the Garden and the whole property side by side.
// Pure, no imports, so the plain-node tests load it; lib/garden/segments reads the rows, the page adds them up with this.
//
// WHEN WAS IT BOOKED. Each system says it differently, and two imports overwrote it (all checked 2026-12-30):
//   Cloudbeds   gives the hotel's own clock (New York), stored here with a UTC label. Read it as it stands: a booking
//               reaches Lighthouse a few minutes after it only when read that way. Never convert it.
//   Before Nov 10 2026 the hotel was on another system. Those bookings came over with a date and no time (00:00:01).
//   The Nov 10 import (reservation numbers 6BX…): when Expedia later changed one, Cloudbeds put a new creation date on it.
//               A 6BX number with a real time on it was therefore booked on or BEFORE Nov 10, day unknown: its window is
//               counted from Nov 10 (so it is a little short) and it is left out of the by-date view.
//   Botanica's move from Guesty (Dec 8 2026) stamped the moved bookings with the move, or with noon of the booking day.
//               Guesty still has the real minute (a true UTC time), matched by the channel's confirmation code.
// HOW FAR AHEAD = nights between the booking day and the arrival day. A guest who books after midnight and walks in is
// filed under the night before by the hotel: that is a same-day booking, not a minus-one.

export type Booked = { d: string | null; m: number | null; lead: number | null; atLeast?: true }
/** One booking for the page: side, arrival, day and minute booked, days ahead, channel, nights, reservation number. */
export type BwRow = { s: 'garden' | 'botanica'; a: string; d: string | null; m: number | null; l: number | null; x?: 1; c: string; n: number; id: string }
export type Side = 'botanica' | 'garden' | 'all'

export const HOTEL_IMPORT = '2026-11-10'   // the hotel's first day in Cloudbeds: times of day exist from here on
const PORT_DAY = '2026-12-08'
const s = (v: unknown) => (v == null ? '' : String(v))
const days = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000)
const D = /^\d{4}-\d{2}-\d{2}$/

/** Days ahead, or null when the booking is dated after the arrival for no good reason. */
export function leadOf(day: string, minute: number | null, checkIn: string): number | null {
  if (!D.test(day) || !D.test(checkIn)) return null
  const n = days(day, checkIn)
  return n >= 0 ? n : n === -1 && minute != null && minute < 720 ? 0 : null
}
/** A true UTC time as New York's day and minute. */
export function nyClock(ts: string): { d: string; m: number } | null {
  const t = Date.parse(ts); if (!Number.isFinite(t)) return null
  const p: Record<string, string> = {}
  for (const x of new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t))) p[x.type] = x.value
  return { d: `${p.year}-${p.month}-${p.day}`, m: Number(p.hour) * 60 + Number(p.minute) }
}
/** Could this Cloudbeds row be one of Botanica's bookings moved over from Guesty? (Then ask Guesty when it was booked.) */
export function maybePorted(r: { booked_at?: unknown; source?: unknown }): boolean {
  const t = s(r.booked_at)
  return t.slice(0, 10) <= PORT_DAY && (/^0[78]:00:00$/.test(t.slice(11, 19)) || (t.slice(0, 10) === PORT_DAY && /airbnb/i.test(s(r.source))))
}
/** When a Cloudbeds reservation was booked. `guesty` = the same booking in Guesty, when it was moved over. */
export function bookedInCloudbeds(r: { id?: unknown; booked_at?: unknown; check_in?: unknown }, guesty?: { created_at?: unknown; check_in?: unknown } | null): Booked {
  if (guesty?.created_at) return bookedInGuesty({ created_at: guesty.created_at, check_in: guesty.check_in || r.check_in })
  const t = s(r.booked_at), d = t.slice(0, 10), clock = t.slice(11, 19), ci = s(r.check_in).slice(0, 10)
  if (!D.test(d)) return { d: null, m: null, lead: null }
  const none = clock === '00:00:01' || clock === '' || (/^0[78]:00:00$/.test(clock) && d <= PORT_DAY)
  if (/^6BX/.test(s(r.id)) && !none) { const lead = leadOf(HOTEL_IMPORT, null, ci); return { d: null, m: null, lead, ...(lead == null ? {} : { atLeast: true as const }) } }
  const m = none ? null : Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))
  return { d, m, lead: leadOf(d, m, ci) }
}
export function bookedInGuesty(r: { created_at?: unknown; check_in?: unknown }): Booked {
  const c = nyClock(s(r.created_at))
  return c ? { d: c.d, m: c.m, lead: leadOf(c.d, c.m, s(r.check_in).slice(0, 10)) } : { d: null, m: null, lead: null }
}

// ── Adding it up ─────────────────────────────────────────────────────────────────────────────────
export const LEADS: { label: string; min: number; max: number }[] = [
  { label: 'Same day', min: 0, max: 0 }, { label: '1 day', min: 1, max: 1 }, { label: '2–3 days', min: 2, max: 3 }, { label: '4–7 days', min: 4, max: 7 },
  { label: '8–14 days', min: 8, max: 14 }, { label: '15–30 days', min: 15, max: 30 }, { label: '31–60 days', min: 31, max: 60 }, { label: '61+ days', min: 61, max: Infinity },
]
export const onSide = (rows: BwRow[], side: Side) => (side === 'all' ? rows : rows.filter(r => r.s === side))
const share = (n: number, of: number) => (of ? Math.round((n / of) * 100) : null)
// A booking day runs 5 AM to 5 AM, the quietest hour, so 12:30 AM is late evening and does not drag the average to noon.
const DAY_STARTS = 300

export type Summary = {
  bookings: number; known: number; atLeast: number
  avg: number | null; median: number | null; sameDay: number | null; within1: number | null; within7: number | null; over7: number | null; over30: number | null
  timed: number; usual: number | null; busiest: { from: number; share: number } | null
}
export function summarize(rows: BwRow[]): Summary {
  const L = rows.map(r => r.l).filter((x): x is number => x != null).sort((a, b) => a - b), n = L.length
  const upTo = (d: number) => L.filter(x => x <= d).length
  const T = rows.map(r => r.m).filter((x): x is number => x != null)
  const blocks = hourBlocks(rows, 2), top = blocks.reduce((b, x, i) => (x > blocks[b] ? i : b), 0)
  return {
    bookings: rows.length, known: n, atLeast: rows.filter(r => r.x).length,
    avg: n ? Math.round((L.reduce((a, x) => a + x, 0) / n) * 10) / 10 : null,
    median: n ? (n % 2 ? L[(n - 1) / 2] : (L[n / 2 - 1] + L[n / 2]) / 2) : null,
    sameDay: share(upTo(0), n), within1: share(upTo(1), n), within7: share(upTo(7), n), over7: share(n - upTo(7), n), over30: share(n - upTo(30), n),
    timed: T.length, usual: T.length ? Math.round(T.reduce((a, m) => a + ((m - DAY_STARTS + 1440) % 1440), 0) / T.length + DAY_STARTS) % 1440 : null,
    busiest: T.length ? { from: top * 2, share: share(blocks[top], T.length)! } : null,
  }
}
/** Bookings per block of the day (size 1 or 2 hours), midnight first. */
export function hourBlocks(rows: BwRow[], size: 1 | 2): number[] {
  const out = Array.from({ length: 24 / size }, () => 0)
  for (const r of rows) if (r.m != null) out[Math.floor(r.m / 60 / size)]++
  return out
}
/** Bookings per how-far-ahead step, as whole percentages of the ones with a known window. */
export function leadShares(rows: BwRow[]): number[] {
  const L = rows.filter(r => r.l != null)
  return LEADS.map(b => (L.length ? (L.filter(r => r.l! >= b.min && r.l! <= b.max).length / L.length) * 100 : 0))
}
/** THE BOOKING CURVE: of the bookings that came, the share already made `d` days before arrival, for d = from … 0. */
export function curve(rows: BwRow[], from = 30): { d: number; pct: number }[] {
  const L = rows.map(r => r.l).filter((x): x is number => x != null)
  return Array.from({ length: from + 1 }, (_, i) => { const d = from - i; return { d, pct: L.length ? (L.filter(x => x >= d).length / L.length) * 100 : 0 } })
}
/** Each day bookings were made, newest first: a count per block, and the ones that carry no time. */
export function byDate(rows: BwRow[], size: 1 | 2): { date: string; total: number; blocks: number[]; noTime: number }[] {
  const by: Record<string, BwRow[]> = {}
  for (const r of rows) if (r.d) (by[r.d] = by[r.d] || []).push(r)
  return Object.keys(by).sort().reverse().map(date => ({ date, total: by[date].length, blocks: hourBlocks(by[date], size), noTime: by[date].filter(r => r.m == null).length }))
}
export function byChannel(rows: BwRow[]): { channel: string; side: 'garden' | 'botanica'; sum: Summary }[] {
  const by: Record<string, BwRow[]> = {}
  for (const r of rows) (by[r.c] = by[r.c] || []).push(r)
  return Object.entries(by).map(([channel, x]) => ({ channel, side: x[0].s, sum: summarize(x) })).sort((a, b) => b.sum.bookings - a.sum.bookings || a.channel.localeCompare(b.channel))
}
const h12 = (h: number) => `${h % 12 || 12}${h % 24 < 12 ? ' AM' : ' PM'}`
/** 1175 → "7:35 PM" */
export const clockLabel = (m: number) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'AM' : 'PM'}`
/** Block starting at hour 18, two hours long → "6–8 PM"; 23, one hour → "11 PM–12 AM". */
export const blockLabel = (h: number, size: number) => { const a = h12(h), b = h12((h + size) % 24); return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}` }
export const daysLabel = (n: number | null) => (n == null ? '—' : `${n} day${n === 1 ? '' : 's'}`)
