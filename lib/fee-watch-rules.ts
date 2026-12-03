// THE CLEANING FEE WATCH — the rules, pure, so plain node can test them (lib/__tests__/fee-watch.test.mjs).
// The reading and the Slack posting are lib/fee-watch.ts.
//
// Jon, 2026-12-02: "We need an audit too of any reservations that come in with a lower cleaning fee,
// need to do some basic math and flag them in admin tab and slack the issues." It followed nine days
// in which Expedia bookings at Elser came in with an $18 cleaning fee instead of $140 and nobody saw.
//
// THE MATH. Each booking made in the last FEE_DAYS days: the cleaning fee the guest was charged
// (Guesty money.fareCleaning) against the cleaning fee on the listing in Guesty. It is flagged when
// it is at least $MIN_SHORT short AND under PCT of the listing's fee, so a channel that rounds a fee
// a few dollars down is not a flag and a fee a fifth low is. Short = listing fee − charged.
//
// THE BUNDLED FEE (Jon, 2026-12-02: "if the bulk fee is less than normal, we have to split it out, it
// should flag cleaning fee error"). Expedia sends many bookings with no cleaning fee and one "Service"
// line that carries it instead (every Expedia booking since Nov 29, 2026). That line is split out and
// counted as the cleaning fee: charged = cleaning fee + Service line. A booking whose Service line is
// $18 on a $140 listing is the same error as an $18 cleaning fee, and is flagged the same way; so is
// an Expedia booking with neither line.
//
// NOT FLAGGED: owner stays and bookings typed in by hand (no fee is expected), a listing marked "no
// fee needed" on the Listing desk, and a listing with no fee at all (the listing watch already says so).
//
// WHEN IT SPEAKS. Once for each new flagged booking, and on Mondays while any are in the window.
export const FEE_WATCH_KEY = 'fee_watch'
export const FEE_DAYS = 30
export const MIN_SHORT = 20
export const PCT = 0.85

export type FBooking = { id: string; code: string; name: string; building: string; source: string; day: string; checkIn: string; nights: number; charged: number; service?: number; listingFee: number | null; exempt?: boolean }
export type FFlag = { id: string; code: string; name: string; building: string; channel: string; day: string; checkIn: string; nights: number; charged: number; expected: number; short: number; bundled?: boolean }
export type FGroup = { key: string; building: string; channel: string; n: number; short: number; minCharged: number; maxCharged: number; minExpected: number; maxExpected: number; first: string; last: string }
export type FStudy = { from: string; to: string; looked: number; flags: FFlag[]; groups: FGroup[]; short: number; bundled: { n: number; of: number } }
export type FState = { seen: Record<string, string>; lastDay: string; lastRun: string | null; lastError: string | null; last: FStudy | null }

export const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const windowStart = (today: string) => addDays(today, -FEE_DAYS)
const r2 = (n: number) => Math.round(n * 100) / 100

export function channelOf(source: unknown): string {
  const s = String(source || '').toLowerCase()
  if (/expedia|hotels\.com|hotels$|orbitz|travelocity|egencia/.test(s)) return 'Expedia'
  if (s.startsWith('airbnb')) return 'Airbnb'
  if (s.includes('booking')) return 'Booking.com'
  if (/vrbo|homeaway/.test(s)) return 'Vrbo'
  if (/marriott/.test(s)) return 'Marriott'
  if (/^(be-api|website|direct)/.test(s)) return 'Direct'
  return String(source || 'Other')
}
/** No cleaning fee is expected on these: the owner's own stay, and a booking the team typed in. */
export const noFeeExpected = (source: unknown) => /^(owner|manual)/i.test(String(source || '').trim())

/** The bundled fee on a booking: its "Service" invoice lines, added up. Guesty lists the line at 0 on bookings that itemize the cleaning fee. */
export function serviceOf(items: unknown): number {
  if (!Array.isArray(items)) return 0
  let t = 0
  for (const i of items) { if (i && /^service\b/i.test(String(i.title || '').trim())) { const a = Number(i.amount); if (Number.isFinite(a) && a > 0) t += a } }
  return r2(t)
}

/** The flag for one booking, or null. */
export function flagOf(b: FBooking): FFlag | null {
  const expected = Number(b.listingFee) || 0, service = Math.max(0, Number(b.service) || 0), charged = (Number(b.charged) || 0) + service
  if (expected <= 0 || b.exempt || noFeeExpected(b.source)) return null
  const channel = channelOf(b.source)
  const short = r2(expected - charged)
  if (short < MIN_SHORT || charged >= expected * PCT) return null
  return { id: b.id, code: b.code, name: b.name, building: b.building, channel, day: b.day, checkIn: b.checkIn, nights: b.nights, charged: r2(charged), expected: r2(expected), short, ...(service > 0 ? { bundled: true } : {}) }
}

export function study(bookings: FBooking[], today: string): FStudy {
  const from = windowStart(today)
  const inWin = bookings.filter(b => b.day >= from && b.day <= today && !noFeeExpected(b.source))
  const flags = inWin.map(flagOf).filter((f): f is FFlag => !!f).sort((a, b) => b.day.localeCompare(a.day) || b.short - a.short || a.id.localeCompare(b.id))
  const by = new Map<string, FGroup>()
  for (const f of flags) {
    const key = f.building + '|' + f.channel
    const g = by.get(key) || { key, building: f.building, channel: f.channel, n: 0, short: 0, minCharged: f.charged, maxCharged: f.charged, minExpected: f.expected, maxExpected: f.expected, first: f.day, last: f.day }
    g.n++; g.short = r2(g.short + f.short)
    g.minCharged = Math.min(g.minCharged, f.charged); g.maxCharged = Math.max(g.maxCharged, f.charged)
    g.minExpected = Math.min(g.minExpected, f.expected); g.maxExpected = Math.max(g.maxExpected, f.expected)
    if (f.day < g.first) g.first = f.day
    if (f.day > g.last) g.last = f.day
    by.set(key, g)
  }
  const exp = inWin.filter(b => channelOf(b.source) === 'Expedia')
  return {
    from, to: today, looked: inWin.length, flags,
    groups: Array.from(by.values()).sort((a, b) => b.short - a.short || a.key.localeCompare(b.key)),
    short: r2(flags.reduce((s, f) => s + f.short, 0)),
    bundled: { n: exp.filter(b => Number(b.service) > 0).length, of: exp.length },
  }
}

export function cleanState(v: unknown): FState {
  const x = (v && typeof v === 'object' ? v : {}) as any
  return { seen: x.seen && typeof x.seen === 'object' ? { ...x.seen } : {}, lastDay: String(x.lastDay || ''), lastRun: x.lastRun || null, lastError: x.lastError || null, last: x.last && Array.isArray(x.last.flags) ? x.last : null }
}
const isMonday = (ymd: string) => new Date(ymd + 'T12:00:00Z').getUTCDay() === 1
export function decide(s: FStudy, st: FState, today: string): { post: boolean; fresh: string[]; why: string } {
  if (!s.flags.length) return { post: false, fresh: [], why: 'no low fees' }
  const fresh = s.flags.filter(f => !st.seen[f.id]).map(f => f.id)
  if (fresh.length) return { post: true, fresh, why: fresh.length + ' new' }
  if (isMonday(today) && st.lastDay !== today) return { post: true, fresh: [], why: 'Monday recap' }
  return { post: false, fresh: [], why: 'nothing new' }
}
/** A booking is marked as said only when its message went out; one that left the window is forgotten. */
export function nextState(s: FStudy, st: FState, today: string, nowIso: string, posted: boolean): FState {
  const seen: Record<string, string> = {}
  for (const f of s.flags) { if (st.seen[f.id]) seen[f.id] = st.seen[f.id]; else if (posted) seen[f.id] = nowIso }
  return { seen, lastDay: posted ? today : st.lastDay, lastRun: nowIso, lastError: null, last: s }
}

// ── The words ───────────────────────────────────────────────────────────────────────────────────
const esc = (v: string) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const usd = (n: number) => '$' + (Math.round(n * 100) % 100 === 0 ? Math.round(n).toLocaleString('en-US') : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
export const span = (a: number, b: number) => (a === b ? usd(a) : usd(a) + ' to ' + usd(b))
const shortDay = (ymd: string) => (/^\d{4}-\d{2}-\d{2}$/.test(ymd) ? new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '')
const MAX_GROUPS = 12, MAX_NEW = 12

export function watchMessage(s: FStudy, fresh: string[], appUrl: string, cc = ''): { body: string; summary: string } {
  const n = s.flags.length, isNew = new Set(fresh)
  const summary = n + (n === 1 ? ' booking' : ' bookings') + ' with a low cleaning fee, ' + usd(Math.round(s.short)) + ' short'
  const out: string[] = [':red_circle: *' + n + (n === 1 ? ' booking came in' : ' bookings came in') + ' with a low cleaning fee* · ' + usd(Math.round(s.short)) + ' short' + (fresh.length && fresh.length < n ? ' · ' + fresh.length + ' new' : '')]
  for (const g of s.groups.slice(0, MAX_GROUPS)) {
    out.push('• *' + esc(g.building) + ' · ' + esc(g.channel) + '* · ' + g.n + (g.n === 1 ? ' booking' : ' bookings') + ' charged ' + span(g.minCharged, g.maxCharged) + ', listing fee ' + span(g.minExpected, g.maxExpected) + ' · ' + usd(Math.round(g.short)) + ' short · booked ' + shortDay(g.first) + (g.last !== g.first ? ' to ' + shortDay(g.last) : ''))
  }
  if (s.groups.length > MAX_GROUPS) out.push('…and ' + (s.groups.length - MAX_GROUPS) + ' more')
  // On a first message everything is new, and the groups above already say it.
  if (fresh.length && fresh.length < n) {
    out.push('*New:*')
    const fr = s.flags.filter(f => isNew.has(f.id))
    for (const f of fr.slice(0, MAX_NEW)) out.push('• ' + esc(f.name) + ' · ' + esc(f.channel) + (f.code ? ' ' + esc(f.code) : '') + ' · charged ' + usd(f.charged) + (f.bundled ? ' (as a Service line)' : '') + ' of ' + usd(f.expected) + ' · arrives ' + shortDay(f.checkIn))
    if (fr.length > MAX_NEW) out.push('…and ' + (fr.length - MAX_NEW) + ' more')
  }
  if (s.bundled.n) out.push(s.bundled.n + ' of ' + s.bundled.of + ' Expedia bookings carry the fee as one "Service" line and no cleaning fee. It is split out and counted as the cleaning fee here.')
  out.push('Bookings made in the last ' + FEE_DAYS + ' days, each against the cleaning fee on its listing in Guesty. The fee a channel charges is set on that channel: check it there and in Guesty before more bookings come in.')
  out.push('<' + appUrl + '/admin|Open the list>' + (cc && fresh.length ? '\n' + cc : ''))
  return { body: out.join('\n'), summary }
}
