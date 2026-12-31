// THE BOOKING AUDIT — the rules, pure, so plain node can test them (lib/__tests__/fee-watch.test.mjs).
// The reading, the Slack posting and the email are lib/fee-watch.ts.
//
// Jon, 2026-12-02: "We need an audit too of any reservations that come in with a lower cleaning fee,
// need to do some basic math and flag them in admin tab and slack the issues." It followed twelve days
// in which Expedia bookings at Elser came in with an $18 cleaning fee instead of $140 and nobody saw.
// Then: "I need an auditor that checks this daily and looks for issues, flags them and notifies us in
// Slack and tags leadership team. We need to catch promotions, low rates, missing fees, taxes, etc."
// And: "This should also be an email brief, drafted and sent to Bethany, Bernadette, CCS, Karla and I."
//
// Every confirmed booking made in the last FEE_DAYS days is checked five ways:
//
// LOW CLEANING FEE ('fee'). The cleaning fee charged against the cleaning fee on the listing in
//   Guesty. Flagged when at least $MIN_SHORT short AND under PCT of the listing's fee, so a channel
//   that rounds a fee a few dollars down is not a flag and a fee a fifth low is. Short = listing fee
//   − charged. THE BUNDLED FEE (Jon: "if the bulk fee is less than normal, we have to split it out,
//   it should flag cleaning fee error"): Expedia sends many bookings with no cleaning fee and one
//   "Service" line that carries it (every Expedia booking since Nov 29, 2026). That line is split
//   out and counted: charged = cleaning fee + Service line. A booking with neither is flagged too.
// NET UNDER WHAT WE PUSHED ('net'). Jon, 2026-12-02: "It needs to be smart enough to look at other
//   bookings, what's pushed to Guesty vs what guest paid matters. Meaning we are trying to net about
//   the amount we push." What we PUSHED is the rate Guesty holds before the channel markup, less
//   our own length-of-stay discount, plus the cleaning fee. What we NET is what the guest paid for
//   the stay and the clean (the marked-up rate after every discount and promotion) less the
//   channel's fee. The markup exists to pay the channel, so net ÷ pushed should sit near 100%. Each
//   channel's usual figure is read off its other bookings (the median), and a booking is flagged
//   when it nets under NET_PCT of what was pushed, at least NET_GAP points under what that channel
//   usually nets, and at least $MIN_SHORT short. The channel's own figure is in the channel map:
//   a channel that usually nets 93% is a markup that does not cover the fee, on every booking.
// NO TAX OR LOW TAX ('tax'). Jon, 2026-12-03, on a line that said "check whether Booking.com collects
//   the tax": "You should know how all OTAs work." So it does, two ways.
//   WHAT IS KNOWN (CHANNEL_KNOWN, with where it was read). Airbnb collects and pays Florida's 6%
//   state tax and the county surtax itself everywhere, and the county tourist tax where it has an
//   agreement with the county: Broward and Miami-Dade, not Palm Beach County, and not Miami Beach's
//   city resort tax. So an Airbnb booking in Miami or Fort Lauderdale rightly carries no tax, one
//   in Miami Beach must carry the city tax, and one in Palm Beach County must carry the county tax.
//   WHAT THE OTHER BOOKINGS SHOW (taxNorms). For each channel in each city, how many of its bookings
//   carry tax and at what share of the taxable amount (fare after discounts + cleaning + Service
//   line). Where most of them carry it, that share is what a booking there should carry, and one
//   with none, or under LOW_TAX of it, is flagged with the figure: "other Booking.com bookings in
//   Miami carry about 10.3%". Where an Airbnb city carries none, none is expected. Where there are
//   too few bookings to say, any channel but Airbnb is held to the old line: none, or under
//   TAX_PCT, is a flag. Stays over 182 nights are exempt and not checked.
// LOW RATE ('rate'). The nightly rate (accommodation fare after discounts ÷ nights) under RATE_PCT of
//   what that listing usually books at: the median nightly rate of its bookings in the last RATE_DAYS
//   days, when it has at least RATE_MIN of them. Stays of 28 nights or more are not checked (monthly
//   rates are meant to be low). The listing's base price in Guesty is NOT used: it is a placeholder
//   ($500, $999, $1,000) on dozens of listings.
// LARGE PROMOTION ('promo'). A channel promotion or channel discount that took PROMO_PCT or more off
//   the fare. Every promotion in the window, large or not, is also counted by channel and name, with
//   the Expedia promotions the Expedia watch reads from the booking notes.
// NO REVENUE FEE ('revfee'). A booking with no "Revenue Fee" line on a channel where nearly every
//   booking has one (REV_NORM of them or more). A channel where only some bookings carry it is said
//   once as a note, not booking by booking.
//
// NOT CHECKED AT ALL: owner stays and bookings typed in by hand. A listing marked "no fee needed" on
// the Listing desk, or with no cleaning fee at all (the listing watch says so), skips the fee check.
//
// IT LEARNS (Jon, 2026-12-02: "we need a watcher that looks at these details, learns from it, and
// continues to improve … learns how OTAs work, how it's pushing to OTA from Guesty").
//   VERDICTS. A person marks a line (one check at one building on one channel) Real, Expected or
//   False alarm, with a sentence why. Expected and False alarm lines are set aside from then on: off
//   the Slack message and the email, kept on the desk under "Learned". The sentence is also taught
//   to Eve, so she answers with it. Real keeps the line open and asks for a fix.
//   FIXES ARE CHECKED. A line marked fixed is watched: a flagged booking made after the fix reopens
//   it and says so; three clean bookings after it verify it. A line nobody marked is called "looks
//   fixed" once three clean bookings follow its last flag.
//   THE CHANNEL MAP. From the same bookings, what each channel actually does: whether the cleaning
//   fee follows the Guesty listing or is set on the channel, how it arrives (a cleaning line or the
//   bundled Service line), how much tax it passes to us, and whether it carries the Revenue Fee.
//   Read fresh every run, so it follows the channels as they change.
//
// WHAT IT SAYS IS A LIST OF THINGS TO DO, BIGGEST FIRST (Jon, 2026-12-03, on the first morning's
// post: "This needs to be easier to read, also needs to make sense. We need to take actionable steps
// and should be organized by importance or impact"). The first post listed 136 issues under five
// headings in the audit's own vocabulary and told nobody what to do. Now every line (one check at
// one building on one channel) carries the dollars at stake and the step that fixes it, and the
// message is those lines ranked by dollars: the top few in full, the rest counted. The dollars:
//   fee, net, promo   what was short, under or taken off, as counted
//   tax               about TAX_USUAL of the taxable amount, less any tax that was charged
//   rate              (usual nightly rate − the rate booked) × nights
//   revfee            not priced
// A line that has gone quiet (three clean bookings since) says so instead of asking for a change,
// and says how many of its guests have not arrived yet, because those bookings can still be corrected.
//
// WHEN IT SPEAKS (rewritten 2026-12-07). Jon: "The watcher that sends the long Slack messages to
// Leadership regarding promotions feels broken and clunky and repetitive. It needs to be clear, clean
// and shorter. Just because something is cheaper than the other units doesn't mean it's wrong. It
// should be catching trends. It's OK to mention it if it looks suspiciously off, but you have to
// consider the difference with direct bookings."
//   What had happened: 18 posts to Leadership in five days, 14 of them set off by one to three new
//   bookings, and every one re-sent the same six-item list with a step under each. The top lines were
//   discounted bookings, which are a choice, not an error.
//   Slack now says a LINE, not a booking, and says it once: when a line is NEW, when it is GROWING
//   (three more bookings and half again as many since it was last said), or when it CAME BACK after
//   a fix. One post a day at most, four bullets at most, each one line: where, what, how much. The
//   steps and every booking stay on the Listing desk and in the morning email.
//   WHAT IS WORTH A LINE IN SLACK (slackWorthy). A wrong cleaning fee, missing tax or missing Revenue
//   Fee: twice, or $150. A low rate, a discount or a promotion: only a pattern (three bookings, two
//   of them this week) or one that looks off (a rate under RATE_OFF of what that listing books at on
//   the same kind of channel; a booking that netted under OFF_NET of what was set and $500 short).
//   DIRECT BOOKINGS ARE THEIR OWN YARDSTICK. A direct booking carries no channel markup and pays no
//   channel fee, so its rate sits under the same unit on Airbnb by design. Its rate is compared with
//   that listing's other direct bookings only, and its net is questioned only under DIRECT_NET.
//   Mondays: a recap of the three largest open lines and the promotions running. Email: one brief
//   each morning to the people in the setting.
export const FEE_WATCH_KEY = 'fee_watch'
export const FEE_EMAIL_KEY = 'fee_watch_email'
export const FEE_LEARN_KEY = 'fee_watch_learned'
/** Clean bookings after a fix (or after the last flag) before a line is called fixed. */
export const FIX_CLEAN = 3
export const FEE_DAYS = 30
export const MIN_SHORT = 20
export const PCT = 0.85
export const RATE_DAYS = 90
export const RATE_PCT = 0.5
export const RATE_MIN = 5
export const PROMO_PCT = 0.2
/** A rate this far under what the listing books at is said even once: it looks off. */
export const RATE_OFF = 0.3
/** A booking that netted this little of what was set, and OFF_SHORT short, looks off even alone. */
export const OFF_NET = 0.6
export const OFF_SHORT = 500
/** A direct booking pays no channel fee and carries no markup: only a discount this deep is questioned. */
export const DIRECT_NET = 0.75
/** A line is growing when it has this many more bookings, and this share more, than when it was last said. */
export const GROW_MIN = 3
export const GROW_PCT = 0.5
export const TAX_PCT = 0.08
export const NET_PCT = 0.9
export const NET_GAP = 0.05
/** What the channels that pass tax to us usually carry, for pricing a booking that carried none. */
export const TAX_USUAL = 0.12
/** Under this much of what the channel's other bookings in that city carry is a tax missing. */
export const LOW_TAX = 0.6
/** What is known about how each channel handles Florida tax, and where it was read. Checked 2026-12-03. */
export const CHANNEL_KNOWN: Record<string, { says: string; source: string }> = {
  Airbnb: { says: 'Airbnb collects and pays Florida\u2019s 6% state tax and county surtax itself, and the county tourist tax in Broward and Miami-Dade. It does not collect Miami Beach\u2019s city resort tax or Palm Beach County\u2019s tourist tax: those must come through on the booking.', source: 'https://www.airbnb.com/help/article/2301' },
}
export const REV_NORM = 0.9
/** Who the morning brief goes to until the setting says otherwise (Jon, 2026-12-02): Bethany, Bernadette, CCS and Jon.
 *  (Jon 2026-12-31: people who have left come off every brief.) */
export const BRIEF_TO = ['bethany@stay-hospitality.com', 'bernadette@stay-hospitality.com', 'support@stay-hospitality.com', 'jon@stay-hospitality.com']

export type Kind = 'fee' | 'net' | 'tax' | 'rate' | 'promo' | 'revfee'
export const KINDS: Kind[] = ['fee', 'net', 'tax', 'rate', 'promo', 'revfee']
export const KIND_NAME: Record<Kind, string> = { fee: 'Low cleaning fee', net: 'Net under what we pushed', tax: 'No tax or low tax', rate: 'Low rate', promo: 'Large promotion', revfee: 'No Revenue Fee' }
export const KIND_WHY: Record<Kind, string> = {
  fee: 'Cleaning fee charged (with Expedia’s bundled Service line split out) at least $' + MIN_SHORT + ' short and under ' + Math.round(PCT * 100) + '% of the fee on the listing in Guesty.',
  net: 'After the channel\u2019s fee the booking nets under ' + Math.round(NET_PCT * 100) + '% of what we pushed (the Guesty rate before markup, plus the cleaning fee), and well under what that channel usually nets.',
  tax: 'No tax, or well under what that channel\u2019s other bookings in the same city carry. Airbnb pays Florida\u2019s state tax and the Broward and Miami-Dade county taxes itself, so it is only held to what must come through: Miami Beach\u2019s city tax and Palm Beach County\u2019s tourist tax.',
  rate: 'Nightly rate under ' + Math.round(RATE_PCT * 100) + '% of what that listing usually books at (median of its last ' + RATE_DAYS + ' days).',
  promo: 'A channel promotion or discount took ' + Math.round(PROMO_PCT * 100) + '% or more off the fare.',
  revfee: 'No Revenue Fee line on a channel where nearly every booking has one.',
}

export type FBooking = {
  id: string; code: string; listingId?: string; name: string; building: string; source: string; day: string; checkIn: string; nights: number
  /** The listing's city, for what tax a booking there should carry. */
  city?: string
  charged: number; service?: number; listingFee: number | null; exempt?: boolean
  /** Accommodation fare after discounts, and before them. Absent = not read, and the rate and promotion checks are skipped. */
  fare?: number; fareGross?: number
  /** Total tax on the booking. Absent = not read, and the tax check is skipped. */
  tax?: number
  /** Channel promotions and channel discounts on the invoice, as a positive number, and the first one's name. */
  promo?: number; promoName?: string
  /** The promotion named in the booking notes (Expedia). */
  notePromo?: string
  /** Has a Revenue Fee line above $0. Absent = not read. */
  revFee?: boolean
  /** What we pushed (Guesty rate before markup, less our own length-of-stay discount, plus cleaning) and what we net after the channel's fee. Absent = not read. */
  pushed?: number; net?: number
}
export type FFlag = { id: string; resId: string; kind: Kind; listingId?: string; code: string; name: string; building: string; channel: string; day: string; checkIn: string; nights: number; charged: number; expected: number; short: number; bundled?: boolean; detail: string
  /** Tax only: the share of the taxable amount this booking should carry, and the step that fixes it. */
  rate?: number; hint?: string }
export type Verdict = 'real' | 'expected' | 'false'
export const VERDICT_NAME: Record<Verdict, string> = { real: 'Real', expected: 'Expected', false: 'False alarm' }
/** What a person said about one line (a group key: kind|building|channel), and whether it was fixed. */
export type FLearned = { key: string; verdict?: Verdict; note?: string; by?: string; at?: string; fixedAt?: string; fixedBy?: string; fixNote?: string }
export type FLearnedMap = Record<string, FLearned>
export type FFix = { state: 'waiting' | 'verified' | 'reopened' | 'looks-fixed'; since: string; clean: number; flagged: number }
export type FGroup = { key: string; kind: Kind; building: string; channel: string; n: number; short: number; minCharged: number; maxCharged: number; minExpected: number; maxExpected: number; first: string; last: string; verdict?: Verdict; note?: string; by?: string; fix?: FFix
  /** Dollars at stake on this line, and how many of its guests have not arrived yet. */
  impact: number; upcoming: number
  /** The step that fixes it, when the flags carry one (tax). */
  hint?: string }
/** What one channel does, read off the window's bookings. Shares are 0 to 1; null = too few to say. */
export type FChan = { channel: string; n: number; net: number | null; netGap: number; feeFollows: number | null; feeDiff: number | null; bundled: number; taxPct: number | null; noTax: number; revFee: number | null; promo: number; says: string[] }
export type FPromo = { channel: string; name: string; n: number; amount: number }
export type FStudy = { from: string; to: string; looked: number; flags: FFlag[]; groups: FGroup[]; short: number; counts: Record<Kind, number>; bookings: number; promos: FPromo[]; notes: string[]; bundled: { n: number; of: number }; muted: FGroup[]; mutedFlags: number; channels: FChan[] }
/** What Slack was last told about one line: how many bookings it had, the day, and whether its return after a fix was said. */
export type FTold = { n: number; day: string; back?: boolean }
export type FState = { seen: Record<string, string>; lastDay: string; emailDay: string; lastRun: string | null; lastError: string | null; last: FStudy | null; /** null until the short message's first run, which says nothing and remembers every line. */ told: Record<string, FTold> | null }
export type FEmail = { auto: boolean; to: string[] }

export const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const windowStart = (today: string) => addDays(today, -FEE_DAYS)
export const historyStart = (today: string) => addDays(today, -RATE_DAYS)
const r2 = (n: number) => Math.round(n * 100) / 100
const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many)
const fin = (v: unknown): number | null => { const n = Number(v); return v == null || v === '' || !Number.isFinite(n) ? null : n }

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
/** Nothing is expected of these: the owner's own stay, and a booking the team typed in. */
export const noFeeExpected = (source: unknown) => /^(owner|manual)/i.test(String(source || '').trim())

/** The bundled fee on a booking: its "Service" invoice lines, added up. Guesty lists the line at 0 on bookings that itemize the cleaning fee. */
export function serviceOf(items: unknown): number {
  if (!Array.isArray(items)) return 0
  let t = 0
  for (const i of items) { if (i && /^service\b/i.test(String(i.title || '').trim())) { const a = Number(i.amount); if (Number.isFinite(a) && a > 0) t += a } }
  return r2(t)
}
/** Channel promotions and discounts on the invoice (a length-of-stay discount is our own pricing, not a promotion), and whether a Revenue Fee was charged. */
export function invoiceOf(items: unknown): { promo: number; promoName: string; revFee: boolean; los: number; feeMarkup: number } {
  let promo = 0, promoName = '', revFee = false, los = 0, feeMarkup = 0
  if (Array.isArray(items)) for (const i of items) {
    if (!i) continue
    const a = Number(i.amount), type = String(i.type || '')
    if (!Number.isFinite(a)) continue
    if ((type === 'PROMOTION' || type === 'GENERIC_CHANNEL_DISCOUNT') && a < 0) { promo += -a; if (!promoName) promoName = String(i.title || 'Promotion').trim() }
    if (/LENGTH_OF_STAY/i.test(type) && a < 0) los += -a
    // Booking.com and Vrbo carry the channel markup on the cleaning fee as its own line; Guesty's cleaning total includes it.
    if (/^markups? on fees$/i.test(String(i.title || '').trim()) && a > 0) feeMarkup += a
    if (/^revenue fee$/i.test(String(i.title || '').trim()) && a > 0) revFee = true
  }
  return { promo: r2(promo), promoName, revFee, los: r2(los), feeMarkup: r2(feeMarkup) }
}

const base0 = (b: FBooking, kind: Kind) => ({ id: kind + ':' + b.id, resId: b.id, kind, ...(b.listingId ? { listingId: b.listingId } : {}), code: b.code, name: b.name, building: b.building, channel: channelOf(b.source), day: b.day, checkIn: b.checkIn, nights: b.nights })

/** Dollars at stake on one flag. */
export function impactOf(f: FFlag): number {
  if (f.kind === 'fee' || f.kind === 'net' || f.kind === 'promo') return Math.max(0, f.short)
  if (f.kind === 'tax') return r2(Math.max(0, f.expected * (f.rate || TAX_USUAL) - f.charged))
  if (f.kind === 'rate') return r2(Math.max(0, (f.expected - f.charged) * Math.max(1, f.nights)))
  return 0
}
/** The cleaning fee flag for one booking, or null. */
export function flagOf(b: FBooking): FFlag | null {
  const expected = Number(b.listingFee) || 0, service = Math.max(0, Number(b.service) || 0), charged = (Number(b.charged) || 0) + service
  if (expected <= 0 || b.exempt || noFeeExpected(b.source)) return null
  const short = r2(expected - charged)
  if (short < MIN_SHORT || charged >= expected * PCT) return null
  return { ...base0(b, 'fee'), charged: r2(charged), expected: r2(expected), short, ...(service > 0 ? { bundled: true } : {}), detail: 'charged ' + usd(r2(charged)) + (service > 0 ? ' as a Service line' : '') + ' of ' + usd(r2(expected)) + ' · ' + usd(short) + ' short' }
}
const taxable = (b: FBooking) => (fin(b.fare) ?? 0) + (Number(b.charged) || 0) + Math.max(0, Number(b.service) || 0)
const cityOf = (b: FBooking) => String(b.city || '').trim()
export type TaxNorm = { n: number; withTax: number; pct: number | null }
/** For each channel in each city: how many bookings carry tax, and at what share of the taxable amount (the median of those that do). */
export function taxNorms(bookings: FBooking[]): Map<string, TaxNorm> {
  const by = new Map<string, number[]>(), all = new Map<string, number>()
  for (const b of bookings) {
    const tax = fin(b.tax), fare = fin(b.fare), city = cityOf(b)
    if (tax == null || fare == null || fare <= 0 || !city || noFeeExpected(b.source) || b.nights > 182) continue
    const k = channelOf(b.source) + '|' + city
    all.set(k, (all.get(k) || 0) + 1)
    if (tax > 0) { const a = by.get(k) || []; a.push(tax / taxable(b)); by.set(k, a) }
  }
  const out = new Map<string, TaxNorm>()
  all.forEach((n, k) => { const a = by.get(k) || []; out.set(k, { n, withTax: a.length, pct: a.length ? Math.round((median(a) as number) * 1000) / 1000 : null }) })
  return out
}
const pct1 = (x: number) => (Math.round(x * 1000) / 10) + '%'
export function taxFlag(b: FBooking, norms: Map<string, TaxNorm> = new Map()): FFlag | null {
  const tax = fin(b.tax), fare = fin(b.fare)
  if (tax == null || fare == null || fare <= 0 || noFeeExpected(b.source) || b.nights > 182) return null
  const channel = channelOf(b.source), city = cityOf(b), base = taxable(b)
  const norm = city ? norms.get(channel + '|' + city) : undefined
  // Most of this channel's bookings in this city carry tax: that share is what this one should carry.
  const set = !!norm && norm.n >= 6 && norm.pct != null && norm.withTax / norm.n >= 0.5
  if (set) {
    const want = norm!.pct as number
    if (tax >= base * want * LOW_TAX) return null
    const others = 'other ' + channel + ' bookings in ' + city + ' carry about ' + pct1(want)
    const hint = channel === 'Airbnb'
      ? 'Airbnb does not collect this tax in ' + city + ': it has to come through on the booking. Add it to the Airbnb tax setup for ' + b.building + ' in Guesty (Pricing & policies, Tax configuration).'
      : 'Add the missing tax for ' + b.building + ' on ' + channel + ' (Guesty: Pricing & policies, Tax configuration, then check it reached ' + channel + ').'
    return { ...base0(b, 'tax'), charged: r2(tax), expected: r2(base), short: 0, rate: want, hint, detail: (tax <= 0 ? 'no tax on ' + usd(Math.round(base)) : usd(Math.round(tax)) + ' tax on ' + usd(Math.round(base)) + ' (' + pct1(tax / base) + ')') + ' · ' + others }
  }
  // Airbnb pays the tax itself wherever its bookings carry none (and it is not judged on a handful).
  if (channel === 'Airbnb') return null
  if (tax <= 0) return { ...base0(b, 'tax'), charged: 0, expected: r2(base), short: 0, hint: 'No ' + channel + ' booking' + (city ? ' in ' + city : '') + ' shows what tax to expect yet. Check the tax setup for ' + b.building + ' on ' + channel + ' in Guesty (Pricing & policies, Tax configuration).', detail: 'no tax on ' + usd(Math.round(base)) }
  if (tax >= base * TAX_PCT) return null
  return { ...base0(b, 'tax'), charged: r2(tax), expected: r2(base), short: 0, detail: usd(Math.round(tax)) + ' tax on ' + usd(Math.round(base)) + ' (' + pct1(tax / base) + ')' }
}
export const nightly = (b: FBooking): number | null => { const f = fin(b.fare); return f == null || !(b.nights > 0) ? null : f / b.nights }
/** What each listing usually books at: the median nightly rate of its bookings, where it has enough of them. */
/** Direct bookings and channel bookings are priced differently on purpose, so each is its own yardstick. */
export const rateClass = (source: unknown) => (channelOf(source) === 'Direct' ? 'direct' : 'ota')
const rateKey = (b: FBooking) => b.listingId + '|' + rateClass(b.source)
export function usualRates(bookings: FBooking[]): Map<string, number> {
  const by = new Map<string, number[]>()
  for (const b of bookings) {
    const n = nightly(b)
    if (n == null || n <= 0 || !b.listingId || b.nights >= 28 || noFeeExpected(b.source)) continue
    const k = rateKey(b)
    const a = by.get(k) || []; a.push(n); by.set(k, a)
  }
  const out = new Map<string, number>()
  by.forEach((a, id) => { if (a.length < RATE_MIN) return; a.sort((x, y) => x - y); const m = a.length >> 1; out.set(id, a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) })
  return out
}
export function rateFlag(b: FBooking, usual: Map<string, number>): FFlag | null {
  const n = nightly(b), u = b.listingId ? usual.get(rateKey(b)) : undefined
  if (n == null || !u || b.nights >= 28 || noFeeExpected(b.source) || n >= u * RATE_PCT) return null
  return { ...base0(b, 'rate'), charged: r2(n), expected: r2(u), short: 0, detail: usd(Math.round(n)) + ' a night · usually ' + usd(Math.round(u)) + ' (' + Math.round((n / u) * 100) + '%)' }
}
/**
 * What we pushed and what we net on one booking, from Guesty's own figures.
 *   pushed = rate before the channel markup − our own length-of-stay discount + the cleaning fee we set
 *   net    = marked-up rate after every discount + cleaning as charged − the channel's fee
 * THE CLEANING FEE WE SET is not always the one charged: Booking.com and Vrbo add the channel markup
 * to it (the "Markups on fees" line), and Airbnb carries its own, higher fee on the listing. Both are
 * there to pay the channel, so the pushed side takes the markup off and never counts more than the
 * fee on the listing in Guesty. A fee charged UNDER the listing's is the fee check's business: here
 * the pushed side follows it down, so one wrong fee is not counted twice.
 */
export function pushedNet(x: { gross: number; adjusted: number; los: number; cleaning: number; feeMarkup: number; listingFee: number | null; channelFee: number }): { pushed: number; net: number } {
  const set = Math.max(0, x.cleaning - x.feeMarkup)
  const cleanPushed = (Number(x.listingFee) || 0) > 0 ? Math.min(set, Number(x.listingFee)) : set
  return { pushed: r2(x.gross - x.los + cleanPushed), net: r2(x.adjusted + x.cleaning - x.channelFee) }
}
/** Net ÷ pushed for one booking, or null when it was not read. */
export const netRatio = (b: FBooking): number | null => { const p = fin(b.pushed), n = fin(b.net); return p == null || n == null || p <= 0 ? null : n / p }
/** What each channel usually nets of what we push: the median over its bookings, with ten or more. */
export function usualNet(bookings: FBooking[]): Map<string, number> {
  const by = new Map<string, number[]>()
  for (const b of bookings) { const r = netRatio(b); if (r == null || noFeeExpected(b.source)) continue; const c = channelOf(b.source), a = by.get(c) || []; a.push(r); by.set(c, a) }
  const out = new Map<string, number>()
  by.forEach((a, c) => { if (a.length >= 10) out.set(c, median(a) as number) })
  return out
}
export function netFlag(b: FBooking, usual: Map<string, number>): FFlag | null {
  const r = netRatio(b)
  if (r == null || noFeeExpected(b.source) || r >= NET_PCT) return null
  // No markup and no channel fee on a direct booking: under what was set is our own discount, a choice.
  if (channelOf(b.source) === 'Direct' && r >= DIRECT_NET) return null
  const u = usual.get(channelOf(b.source))
  if (u != null && r >= u - NET_GAP) return null
  const short = r2((b.pushed as number) - (b.net as number))
  if (short < MIN_SHORT) return null
  return { ...base0(b, 'net'), charged: r2(b.net as number), expected: r2(b.pushed as number), short, detail: 'netted ' + usd(Math.round(b.net as number)) + ' of ' + usd(Math.round(b.pushed as number)) + ' pushed (' + Math.round(r * 100) + '%)' + (u != null ? ' · this channel usually nets ' + Math.round(u * 100) + '%' : '') + ((Number(b.promo) || 0) > 0 ? ' · ' + (b.promoName || 'promotion') + ' ' + usd(Math.round(Number(b.promo))) + ' off' : '') }
}
export function promoFlag(b: FBooking): FFlag | null {
  const p = Number(b.promo) || 0, gross = fin(b.fareGross) ?? fin(b.fare) ?? 0
  if (p <= 0 || gross <= 0 || noFeeExpected(b.source) || p < gross * PROMO_PCT) return null
  return { ...base0(b, 'promo'), charged: r2(gross - p), expected: r2(gross), short: r2(p), detail: (b.promoName || 'Promotion') + ' · ' + usd(Math.round(p)) + ' off (' + Math.round((p / gross) * 100) + '%)' }
}

const median = (a: number[]): number | null => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const pct = (x: number) => Math.round(x * 100) + '%'
/** The channel map: what each channel with ten bookings or more actually does with the fee, the tax and the Revenue Fee. */
export function channelMap(inWin: FBooking[]): FChan[] {
  const by = new Map<string, FBooking[]>()
  for (const b of inWin) { const c = channelOf(b.source), a = by.get(c) || []; a.push(b); by.set(c, a) }
  const out: FChan[] = []
  by.forEach((a, channel) => {
    if (a.length < 10) return
    const fee = a.filter(b => (Number(b.listingFee) || 0) > 0 && !b.exempt)
    const got = (b: FBooking) => (Number(b.charged) || 0) + Math.max(0, Number(b.service) || 0)
    const feeFollows = fee.length >= 5 ? fee.filter(b => Math.abs(got(b) - Number(b.listingFee)) <= 1).length / fee.length : null
    // The usual gap, leaving out the bookings that are plainly errors (under half the listing fee).
    const feeDiff = median(fee.filter(b => got(b) >= Number(b.listingFee) * 0.5).map(b => got(b) - Number(b.listingFee)))
    const bundled = a.filter(b => Number(b.service) > 0).length / a.length
    const taxed = a.filter(b => fin(b.tax) != null && fin(b.fare) != null && (fin(b.fare) as number) > 0)
    const share = (b: FBooking) => (fin(b.tax) as number) / ((fin(b.fare) as number) + got(b))
    const taxPct = median(taxed.filter(b => (fin(b.tax) as number) > 0).map(share))
    const noTax = taxed.length ? taxed.filter(b => !((fin(b.tax) as number) > 0)).length / taxed.length : 0
    const rv = a.filter(b => b.revFee != null)
    const revFee = rv.length >= 5 ? rv.filter(b => b.revFee).length / rv.length : null
    const promo = a.filter(b => (Number(b.promo) || 0) > 0 || !!b.notePromo).length / a.length
    // What the channel nets of what we push: the markup is there to pay the channel's fee.
    const rs = a.map(b => ({ r: netRatio(b), gap: (fin(b.pushed) ?? 0) - (fin(b.net) ?? 0) })).filter(x => x.r != null)
    const net = rs.length >= 10 ? median(rs.map(x => x.r as number)) : null
    const netGap = r2(rs.reduce((s, x) => s + x.gap, 0))
    const says: string[] = []
    if (net != null) says.push(net >= 0.995 ? 'Nets ' + (Math.round(net * 1000) / 10) + '% of what we push after its fee: the markup covers the channel' + (netGap < 0 ? ', ' + usd(Math.round(-netGap)) + ' over across ' + rs.length + ' bookings.' : '.')
      : 'Nets ' + (Math.round(net * 1000) / 10) + '% of what we push after its fee: the markup does not cover the channel, ' + usd(Math.round(Math.max(0, netGap))) + ' under across ' + rs.length + ' bookings.')
    if (feeFollows != null) says.push(feeFollows >= 0.8 ? 'Cleaning fee follows the Guesty listing (' + pct(feeFollows) + ' match it to the dollar).'
      : 'Cleaning fee does not follow the Guesty listing (' + pct(feeFollows) + ' match)' + (feeDiff != null && Math.abs(feeDiff) >= 1 ? ': it usually arrives ' + usd(Math.abs(Math.round(feeDiff))) + (feeDiff < 0 ? ' under' : ' over') + ' it' : '') + ', so it is set or marked up on the channel side.')
    if (bundled >= 0.05) says.push(pct(bundled) + ' of bookings carry the fee as one bundled Service line, not a cleaning fee.')
    if (noTax >= 0.8) says.push('Passes no tax to us on ' + pct(noTax) + ' of bookings (the channel remits it).')
    else if (taxPct != null) says.push('Tax passed to us is usually ' + (Math.round(taxPct * 1000) / 10) + '% of fare and cleaning' + (noTax >= 0.05 ? '; ' + pct(noTax) + ' of bookings carry none' : '') + '.')
    if (revFee != null) says.push(revFee >= REV_NORM ? 'Carries the Revenue Fee.' : revFee <= 0.05 ? 'Does not carry the Revenue Fee.' : 'Carries the Revenue Fee on ' + pct(revFee) + ' of bookings only.')
    if (promo >= 0.05) says.push(pct(promo) + ' of bookings came in on a promotion.')
    // What is known about the channel, beside what its bookings show.
    if (CHANNEL_KNOWN[channel]) says.push(CHANNEL_KNOWN[channel].says)
    out.push({ channel, n: a.length, net: net == null ? null : Math.round(net * 1000) / 1000, netGap, feeFollows, feeDiff: feeDiff == null ? null : r2(feeDiff), bundled: r2(bundled), taxPct: taxPct == null ? null : Math.round(taxPct * 1000) / 1000, noTax: r2(noTax), revFee: revFee == null ? null : r2(revFee), promo: r2(promo), says })
  })
  return out.sort((x, y) => y.n - x.n)
}
export function cleanLearned(v: unknown): FLearnedMap {
  const out: FLearnedMap = {}
  if (!v || typeof v !== 'object') return out
  for (const [key, raw] of Object.entries(v as Record<string, any>)) {
    if (!raw || typeof raw !== 'object' || key.split('|').length !== 3) continue
    const x: FLearned = { key }
    if (raw.verdict === 'real' || raw.verdict === 'expected' || raw.verdict === 'false') { x.verdict = raw.verdict; x.note = String(raw.note || '').slice(0, 400); x.by = String(raw.by || ''); x.at = String(raw.at || '') }
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(raw.fixedAt || ''))) { x.fixedAt = raw.fixedAt; x.fixedBy = String(raw.fixedBy || ''); x.fixNote = String(raw.fixNote || '').slice(0, 400) }
    if (x.verdict || x.fixedAt) out[key] = x
  }
  return out
}
/** The sentence Eve is taught when a person gives a verdict. */
export function verdictLesson(key: string, verdict: Verdict, note: string): string {
  const [kind, building, channel] = key.split('|') as [Kind, string, string]
  const what = { fee: 'bookings with a cleaning fee well under the listing\u2019s fee', net: 'bookings that net well under what we pushed after the channel\u2019s fee', tax: 'bookings with no tax or low tax', rate: 'bookings at under half the usual nightly rate', promo: 'bookings with a promotion of 20% or more', revfee: 'bookings with no Revenue Fee' }[kind] || 'flagged bookings'
  const head = 'Booking audit, ' + building + ' on ' + channel + ': ' + what
  const tail = note.trim() ? ' ' + note.trim().replace(/\.*$/, '.') : ''
  if (verdict === 'expected') return head + ' are expected and not a problem.' + tail
  if (verdict === 'false') return head + ' were a false alarm: the check was wrong there.' + tail
  return head + ' are a real problem that needs fixing.' + tail
}

export function study(bookings: FBooking[], today: string, learned: FLearnedMap = {}): FStudy {
  const from = windowStart(today)
  const live = bookings.filter(b => b.day <= today && !noFeeExpected(b.source))
  const inWin = live.filter(b => b.day >= from)
  const usual = usualRates(live.filter(b => b.day >= historyStart(today)))
  const nets = usualNet(inWin)
  const taxes = taxNorms(inWin)
  // The Revenue Fee: which channels nearly always carry it.
  const rev = new Map<string, { n: number; has: number }>()
  for (const b of inWin) { if (b.revFee == null) continue; const c = channelOf(b.source), x = rev.get(c) || { n: 0, has: 0 }; x.n++; if (b.revFee) x.has++; rev.set(c, x) }
  const notes: string[] = []
  const revNorm = new Set<string>()
  rev.forEach((x, c) => {
    if (x.n >= 10 && x.has / x.n >= REV_NORM) revNorm.add(c)
    else if (x.n >= 10 && x.has > 0 && x.has < x.n) notes.push((x.n - x.has) + ' of ' + x.n + ' ' + c + ' bookings have no Revenue Fee line.')
  })
  const flags: FFlag[] = []
  for (const b of inWin) {
    // ONE BOOKING, ONE LINE FOR ITS PROMOTION: a booking that nets well under what we pushed because of
    // a promotion is already on the list for that, with the promotion named. Listing it a second time
    // as a large promotion counted the same dollars twice.
    const nf = netFlag(b, nets)
    for (const f of [flagOf(b), nf, taxFlag(b, taxes), rateFlag(b, usual), nf ? null : promoFlag(b)]) if (f) flags.push(f)
    if (b.revFee === false && revNorm.has(channelOf(b.source))) flags.push({ ...base0(b, 'revfee'), charged: 0, expected: 0, short: 0, detail: 'no Revenue Fee line' })
  }
  const all = flags.slice()
  // What people said: an Expected or False alarm line is set aside.
  const isMuted = (f: FFlag) => { const v = learned[f.kind + '|' + f.building + '|' + f.channel]?.verdict; return v === 'expected' || v === 'false' }
  const mutedList = flags.filter(isMuted)
  for (let i = flags.length - 1; i >= 0; i--) if (isMuted(flags[i])) flags.splice(i, 1)
  flags.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || b.day.localeCompare(a.day) || b.short - a.short || a.id.localeCompare(b.id))
  const by = new Map<string, FGroup>()
  const counts: Record<Kind, number> = { fee: 0, net: 0, tax: 0, rate: 0, promo: 0, revfee: 0 }
  for (const f of all) {
    if (!isMuted(f)) counts[f.kind]++
    const key = f.kind + '|' + f.building + '|' + f.channel
    const g = by.get(key) || { key, kind: f.kind, building: f.building, channel: f.channel, n: 0, short: 0, minCharged: f.charged, maxCharged: f.charged, minExpected: f.expected, maxExpected: f.expected, first: f.day, last: f.day, impact: 0, upcoming: 0 }
    g.n++; g.short = r2(g.short + f.short); g.impact = r2(g.impact + impactOf(f)); if (f.checkIn > today) g.upcoming++; if (f.hint && !g.hint) g.hint = f.hint
    g.minCharged = Math.min(g.minCharged, f.charged); g.maxCharged = Math.max(g.maxCharged, f.charged)
    g.minExpected = Math.min(g.minExpected, f.expected); g.maxExpected = Math.max(g.maxExpected, f.expected)
    if (f.day < g.first) g.first = f.day
    if (f.day > g.last) g.last = f.day
    by.set(key, g)
  }
  // Every promotion in the window, by channel and name.
  const pm = new Map<string, FPromo>()
  for (const b of inWin) {
    const c = channelOf(b.source)
    const add = (name: string, amount: number) => { const k = c + '|' + name, x = pm.get(k) || { channel: c, name, n: 0, amount: 0 }; x.n++; x.amount = r2(x.amount + amount); pm.set(k, x) }
    if ((Number(b.promo) || 0) > 0) add(b.promoName || 'Promotion', Number(b.promo))
    if (b.notePromo) add(b.notePromo, 0)
  }
  // Each line: what was said about it, and whether a fix held. A booking is clean for a line when
  // it is at that building on that channel and carries no flag of that kind.
  const flagged = new Set(all.map(f => f.id))
  by.forEach(g => {
    const l = learned[g.key]
    if (l?.verdict) { g.verdict = l.verdict; g.note = l.note || ''; g.by = l.by || '' }
    const since = l?.fixedAt || g.last
    // THE SAME LISTINGS (2026-12-03). "Three clean bookings at that building" called a line fixed when
    // the clean ones were other units: Eden's suites book clean while its one-bedrooms still come in
    // $38 short, and the first morning's post said "looks fixed" on nearly every line. A clean booking
    // now counts only on a listing that was flagged on this line.
    const mine = new Set(all.filter(f => f.kind === g.kind && f.building === g.building && f.channel === g.channel).map(f => f.listingId || ''))
    const after = inWin.filter(b => b.building === g.building && channelOf(b.source) === g.channel && b.day > since && (!b.listingId || mine.has(b.listingId)))
    const bad = after.filter(b => flagged.has(g.kind + ':' + b.id)).length, clean = after.length - bad
    if (l?.fixedAt) g.fix = { state: bad > 0 ? 'reopened' : clean >= FIX_CLEAN ? 'verified' : 'waiting', since, clean, flagged: bad }
    else if (clean >= FIX_CLEAN) g.fix = { state: 'looks-fixed', since, clean, flagged: 0 }
  })
  const groupOrder = (a: FGroup, b: FGroup) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || b.short - a.short || b.n - a.n || a.key.localeCompare(b.key)
  const mutedGroups = Array.from(by.values()).filter(g => g.verdict === 'expected' || g.verdict === 'false').sort(groupOrder)
  if (mutedList.length) notes.push(mutedList.length + (mutedList.length === 1 ? ' flag is' : ' flags are') + ' set aside on ' + plural(mutedGroups.length, 'line', 'lines') + ' the team marked expected or a false alarm.')
  const exp = inWin.filter(b => channelOf(b.source) === 'Expedia')
  const bundled = { n: exp.filter(b => Number(b.service) > 0).length, of: exp.length }
  if (bundled.n) notes.unshift(bundled.n + ' of ' + bundled.of + ' Expedia bookings carry the cleaning fee as one "Service" line and no cleaning fee. It is split out and counted as the cleaning fee here.')
  return {
    from, to: today, looked: inWin.length, flags,
    groups: Array.from(by.values()).filter(g => g.verdict !== 'expected' && g.verdict !== 'false').sort(groupOrder),
    short: r2(flags.filter(f => f.kind === 'fee').reduce((s, f) => s + f.short, 0)),
    counts, bookings: new Set(flags.map(f => f.resId)).size,
    promos: Array.from(pm.values()).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)),
    notes, bundled, muted: mutedGroups, mutedFlags: mutedList.length, channels: channelMap(inWin),
  }
}

export function cleanState(v: unknown): FState {
  const x = (v && typeof v === 'object' ? v : {}) as any
  return { seen: x.seen && typeof x.seen === 'object' ? { ...x.seen } : {}, lastDay: String(x.lastDay || ''), emailDay: String(x.emailDay || ''), lastRun: x.lastRun || null, lastError: x.lastError || null, last: x.last && Array.isArray(x.last.flags) && x.last.counts && Array.isArray(x.last.channels) ? x.last : null, told: cleanTold(x.told) }
}
function cleanTold(v: unknown): Record<string, FTold> | null {
  if (!v || typeof v !== 'object') return null
  const out: Record<string, FTold> = {}
  for (const [k, t] of Object.entries(v as Record<string, any>)) if (t && Number.isFinite(Number(t.n))) out[k] = { n: Number(t.n), day: String(t.day || ''), ...(t.back ? { back: true } : {}) }
  return out
}
export function cleanEmail(v: unknown): FEmail {
  const x = (v && typeof v === 'object' ? v : {}) as any
  const to = Array.isArray(x.to) ? x.to.map((t: any) => String(t || '').trim().toLowerCase()).filter((t: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t)) : BRIEF_TO.slice()
  return { auto: x.auto !== false, to: Array.from(new Set<string>(to)) }
}
const isMonday = (ymd: string) => new Date(ymd + 'T12:00:00Z').getUTCDay() === 1
const flagsOf = (s: FStudy, g: FGroup) => s.flags.filter(f => f.kind === g.kind && f.building === g.building && f.channel === g.channel)
/** Is this line worth a place in Slack at all? A mistake in the setup, a pattern, or one booking that looks off. */
export function slackWorthy(s: FStudy, g: FGroup): boolean {
  if (settled(g)) return false
  if (g.fix && g.fix.state === 'reopened') return true
  if (g.kind === 'fee' || g.kind === 'tax') return g.n >= 2 || (g.impact || 0) >= 150
  if (g.kind === 'revfee') return g.n >= 2
  const fl = flagsOf(s, g)
  const week = addDays(s.to, -7)
  const pattern = g.n >= 3 && fl.filter(f => f.day >= week).length >= 2
  if (g.kind === 'rate') return pattern || fl.some(f => f.expected > 0 && f.charged < f.expected * RATE_OFF)
  // net and promo: a discount is a choice. A pattern, or one that took most of the booking.
  return pattern || fl.some(f => f.expected > 0 && f.charged < f.expected * OFF_NET && f.short >= OFF_SHORT)
}
export type SlackLine = { key: string; why: 'new' | 'growing' | 'back'; was: number; g: FGroup }
/** The lines Slack has not been told, or has more to say about, biggest first. */
export function slackLines(s: FStudy, st: FState): SlackLine[] {
  const told = st.told || {}
  const out: SlackLine[] = []
  for (const g of s.groups) {
    if (!slackWorthy(s, g)) continue
    const t = told[g.key]
    if (!t) out.push({ key: g.key, why: 'new', was: 0, g })
    else if (g.fix && g.fix.state === 'reopened' && !t.back) out.push({ key: g.key, why: 'back', was: t.n, g })
    else if (g.n - t.n >= GROW_MIN && g.n >= t.n * (1 + GROW_PCT)) out.push({ key: g.key, why: 'growing', was: t.n, g })
  }
  const rank = { back: 0, new: 1, growing: 2 } as const
  return out.sort((a, b) => rank[a.why] - rank[b.why] || (b.g.impact || 0) - (a.g.impact || 0) || b.g.n - a.g.n || a.key.localeCompare(b.key))
}
export function decide(s: FStudy, st: FState, today: string): { post: boolean; fresh: string[]; lines: SlackLine[]; monday: boolean; why: string } {
  const none = { fresh: [] as string[], lines: [] as SlackLine[], monday: false }
  if (!s.flags.length) return { post: false, ...none, why: 'no issues' }
  // The first run of the short message says nothing: every line already there has been posted many times.
  if (st.told == null) return { post: false, ...none, why: 'first run of the short message: lines remembered, nothing said' }
  if (st.lastDay === today) return { post: false, ...none, why: 'already said today' }
  const lines = slackLines(s, st)
  const monday = isMonday(today)
  if (lines.length) return { post: true, fresh: lines.map(l => l.key), lines, monday, why: lines.length + (lines.length === 1 ? ' line' : ' lines') + ' to say' }
  if (monday && s.groups.some(g => slackWorthy(s, g))) return { post: true, ...none, monday: true, why: 'Monday recap' }
  return { post: false, ...none, why: 'nothing new' }
}
/** The morning email: once a day, on the first run between 8 am and noon Eastern, while it is switched on and has someone to go to. */
export function emailDue(st: FState, e: FEmail, today: string, hourET: number): boolean {
  // MORNING ONLY (2026-12-03). "At or after 8" sent the first brief at 11:23 pm on the night it went
  // live, and a second one the next morning. A day whose morning runs were missed gets no brief that
  // day rather than one at night.
  return e.auto && e.to.length > 0 && st.emailDay !== today && hourET >= 8 && hourET < 12
}
/** A flag is marked as said only when its message went out; one that left the window is forgotten. */
export function nextState(s: FStudy, st: FState, today: string, nowIso: string, posted: boolean, emailed = false, said: SlackLine[] = []): FState {
  const seen: Record<string, string> = {}
  for (const f of s.flags) { if (st.seen[f.id]) seen[f.id] = st.seen[f.id]; else if (posted) seen[f.id] = nowIso }
  // What Slack has been told, line by line. A line that left the window is forgotten.
  const told: Record<string, FTold> = {}
  const mark = (g: FGroup) => ({ n: g.n, day: today, ...(g.fix && g.fix.state === 'reopened' ? { back: true } : {}) })
  if (st.told == null) { for (const g of s.groups) if (slackWorthy(s, g)) told[g.key] = mark(g) }
  else {
    const saidNow = new Set(posted ? said.map(l => l.key) : [])
    for (const g of s.groups) { if (saidNow.has(g.key)) told[g.key] = mark(g); else if (st.told[g.key]) told[g.key] = st.told[g.key] }
  }
  return { seen, lastDay: posted ? today : st.lastDay, emailDay: emailed ? today : st.emailDay, lastRun: nowIso, lastError: null, last: s, told }
}

// ── The words ───────────────────────────────────────────────────────────────────────────────────
const esc = (v: string) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const usd = (n: number) => '$' + (Math.round(n * 100) % 100 === 0 ? Math.round(n).toLocaleString('en-US') : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
export const span = (a: number, b: number) => (a === b ? usd(a) : usd(a) + ' to ' + usd(b))
export const shortDay = (ymd: string) => (/^\d{4}-\d{2}-\d{2}$/.test(ymd) ? new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '')
export function fixText(g: FGroup): string {
  const f = g.fix
  if (!f) return ''
  if (f.state === 'reopened') return 'still coming in after the fix on ' + shortDay(f.since) + ' (' + f.flagged + ' since)'
  if (f.state === 'verified') return 'fix verified: ' + plural(f.clean, 'clean booking', 'clean bookings') + ' since ' + shortDay(f.since)
  if (f.state === 'waiting') return 'marked fixed ' + shortDay(f.since) + ': ' + f.clean + ' of ' + FIX_CLEAN + ' clean bookings so far'
  return 'looks fixed: ' + plural(f.clean, 'clean booking', 'clean bookings') + ' since ' + shortDay(f.since)
}
/** One group in words, after its name: how many, the numbers, when. */
export function groupText(g: FGroup): string {
  const when = 'booked ' + shortDay(g.first) + (g.last !== g.first ? ' to ' + shortDay(g.last) : '')
  const n = plural(g.n, 'booking', 'bookings')
  if (g.kind === 'fee') return n + ' charged ' + span(g.minCharged, g.maxCharged) + ', listing fee ' + span(g.minExpected, g.maxExpected) + ' · ' + usd(Math.round(g.short)) + ' short · ' + when
  if (g.kind === 'net') return n + ' netted ' + usd(Math.round(g.short)) + ' under what we pushed · ' + when
  if (g.kind === 'rate') return n + ' at ' + span(Math.round(g.minCharged), Math.round(g.maxCharged)) + ' a night, usually ' + span(Math.round(g.minExpected), Math.round(g.maxExpected)) + ' · ' + when
  if (g.kind === 'promo') return n + ' · ' + usd(Math.round(g.short)) + ' off · ' + when
  if (g.kind === 'tax') return n + (g.maxCharged <= 0 ? ' with no tax' : g.minCharged <= 0 ? ' with no tax or low tax' : ' with low tax') + ' · ' + when
  return n + ' · ' + when
}
export const shortOf = (s: FStudy, k: Kind) => s.groups.filter(g => g.kind === k).reduce((a, g) => a + g.short, 0)
export const kindHead = (s: FStudy, k: Kind) => KIND_NAME[k] + ' (' + (s.counts[k] || 0) + (k === 'fee' ? ', ' + usd(Math.round(s.short)) + ' short' : k === 'net' ? ', ' + usd(Math.round(shortOf(s, 'net'))) + ' under' : '') + ')'
export const headline = (s: FStudy) => plural(s.flags.length, 'issue', 'issues') + ' on ' + plural(s.bookings, 'booking', 'bookings')
export const promoText = (p: FPromo) => p.channel + ' ' + p.name + ': ' + p.n + (p.amount > 0 ? ' (' + usd(Math.round(p.amount)) + ' off)' : '')

/** A line that needs nothing changed any more: it went quiet by itself, or a marked fix held. */
export const settled = (g: FGroup) => !!g.fix && (g.fix.state === 'looks-fixed' || g.fix.state === 'verified')
/** One line as a headline a person can read cold: where, and what is wrong. */
export function lineTitle(g: FGroup): string {
  const where = g.building + ' on ' + g.channel + ': '
  const n = plural(g.n, 'booking', 'bookings')
  if (g.kind === 'fee') return where + 'cleaning fee charged ' + span(g.minCharged, g.maxCharged) + ' instead of ' + span(g.minExpected, g.maxExpected)
  if (g.kind === 'net') return where + n + ' discounted well under the rate we set'
  if (g.kind === 'tax') return where + n + (g.maxCharged <= 0 ? ' with no tax' : ' with little or no tax')
  if (g.kind === 'rate') return where + n + ' at under half the usual rate (' + span(Math.round(g.minCharged), Math.round(g.maxCharged)) + ' a night, usually ' + span(Math.round(g.minExpected), Math.round(g.maxExpected)) + ')'
  if (g.kind === 'promo') return where + n + ' with a promotion of ' + Math.round(PROMO_PCT * 100) + '% or more'
  return where + n + ' with no Revenue Fee'
}
/** What it costs, in a few words. */
export function impactText(g: FGroup): string {
  const n = plural(g.n, 'booking', 'bookings')
  const d = usd(Math.round(g.impact))
  if (g.kind === 'fee') return d + ' short on ' + n
  if (g.kind === 'net') return d + ' under on ' + n
  if (g.kind === 'tax') return 'about ' + d + ' of tax not collected'
  if (g.kind === 'rate') return 'about ' + d + ' under the usual rate'
  if (g.kind === 'promo') return d + ' taken off'
  return 'not priced'
}
/** The step that fixes it. */
export function actionText(g: FGroup): string {
  const f = g.fix
  if (f && f.state === 'reopened') return 'It came back after the fix on ' + shortDay(f.since) + ' (' + f.flagged + ' since). The change did not hold: check it again where it was made.'
  if (settled(g)) return 'Back to normal since ' + shortDay((f as FFix).since) + '. ' + (g.upcoming ? plural(g.upcoming, 'of these guests has', 'of these guests have') + ' not arrived yet: correct ' + (g.upcoming === 1 ? 'that booking' : 'those bookings') + ' in Guesty.' : 'Nothing to change.')
  const wait = f && f.state === 'waiting' ? ' Marked fixed ' + shortDay(f.since) + ': ' + f.clean + ' of ' + FIX_CLEAN + ' clean bookings so far.' : ''
  const still = g.upcoming ? ' ' + plural(g.upcoming, 'guest has', 'guests have') + ' not arrived yet, so ' + (g.upcoming === 1 ? 'that booking' : 'those bookings') + ' can still be corrected.' : ''
  if (g.kind === 'fee') return (g.channel === 'Expedia' ? 'Set the cleaning fee for ' + g.building + ' in Expedia Partner Central to match Guesty.' : g.channel === 'Airbnb' ? 'Check the Airbnb cleaning fee on these listings in Guesty (Pricing, Basic fees).' : 'Check the cleaning fee ' + g.channel + ' is charging against the listing in Guesty.') + still + wait
  if (g.kind === 'net') return 'Open these bookings: most are a promotion or discount on ' + g.channel + '. Decide whether it stays on.' + wait
  if (g.kind === 'tax') return (g.hint || 'Check the tax setup for ' + g.building + ' on ' + g.channel + ' in Guesty (Pricing & policies, Tax configuration).') + still + wait
  if (g.kind === 'rate') return 'Check the rate that was live for those dates. If it was meant, mark this Expected.' + wait
  if (g.kind === 'promo') return 'Decide whether this promotion stays on for ' + g.building + '.' + wait
  return 'Add the Revenue Fee on ' + g.channel + ' for these listings, or mark this Expected if it is off on purpose.' + wait
}
/** Every open line, biggest first: dollars, then bookings. A line that needs nothing changed goes last. */
export function actions(s: FStudy): FGroup[] {
  const quiet = (g: FGroup) => (settled(g) && !g.upcoming ? 1 : 0)
  return s.groups.slice().sort((a, b) => quiet(a) - quiet(b) || (b.impact || 0) - (a.impact || 0) || b.n - a.n || a.key.localeCompare(b.key))
}
/** A channel whose markup does not cover its fee: under on every booking, so it is one setting, not a list. */
export const standing = (s: FStudy) => s.channels.filter(c => c.net != null && c.net < 0.995 && c.netGap > 0).sort((a, b) => b.netGap - a.netGap)
export const standingText = (c: FChan) => c.channel + ' nets ' + (Math.round((c.net as number) * 1000) / 10) + '% of what we push, ' + usd(Math.round(c.netGap)) + ' under in ' + FEE_DAYS + ' days. Raise the ' + c.channel + ' markup in Guesty so it covers the channel’s fee.'
export const atStake = (s: FStudy) => Math.round(s.groups.reduce((a, g) => a + (g.impact || 0), 0))
export const headline2 = (s: FStudy) => plural(s.groups.length, 'thing', 'things') + ' to act on, about ' + usd(atStake(s)) + ' at stake'
const TOP = 3, MAX_SAY = 4
/** Under the outbox's 3,500-character cut (lib/slack-queue). The short message sits far under it. */
export const SLACK_ROOM = 3300
const WHY_TAG: Record<SlackLine['why'], string> = { new: 'New', growing: 'Growing', back: 'Back after a fix' }
/** One line as one bullet: the tag, where and what, and the dollars. No step: the desk has the step. */
export function slackBullet(l: SlackLine): string {
  const g = l.g
  const more = l.why === 'growing' ? ' (was ' + l.was + ')' : ''
  const money = g.kind === 'revfee' || !(g.impact > 0) ? '' : ' · ' + (g.kind === 'tax' || g.kind === 'rate' ? 'about ' : '') + usd(Math.round(g.impact))
  return '• *' + WHY_TAG[l.why] + '* · ' + esc(lineTitle(g)) + more + money
}
const cut = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t)

export function watchMessage(s: FStudy, lines: SlackLine[], appUrl: string, cc = '', monday = false): { body: string; summary: string } {
  const out: string[] = []
  const count = (w: SlackLine['why']) => lines.filter(l => l.why === w).length
  const parts = [count('new') ? count('new') + ' new' : '', count('growing') ? count('growing') + ' growing' : '', count('back') ? count('back') + ' back after a fix' : ''].filter(Boolean)
  const summary = 'Booking audit: ' + (parts.length ? parts.join(', ') : 'weekly recap')
  out.push(':mag: *Booking audit, ' + shortDay(s.to) + '* · ' + (parts.length ? parts.join(', ') : 'this week'))
  for (const l of lines.slice(0, MAX_SAY)) out.push(cut(slackBullet(l), 260))
  if (lines.length > MAX_SAY) out.push('…and ' + plural(lines.length - MAX_SAY, 'more line', 'more lines') + ' on the list.')
  if (monday) {
    // The Monday recap: the largest open lines that are worth saying, not already said above, then what is running.
    const said = new Set(lines.map(l => l.key))
    const open = actions(s).filter(g => slackWorthy(s, g) && !said.has(g.key))
    if (open.length) {
      out.push('*Still open, largest first*')
      for (const g of open.slice(0, TOP)) out.push(cut('• ' + esc(lineTitle(g)) + (g.impact > 0 ? ' · ' + usd(Math.round(g.impact)) : ''), 240))
      if (open.length > TOP) out.push('…and ' + plural(open.length - TOP, 'more', 'more') + ' on the list.')
    }
    const pr = s.promos.filter(p => p.n >= 3).slice(0, 2)
    if (pr.length) out.push('Promotions running: ' + cut(pr.map(p => esc(promoText(p))).join(' · '), 220))
    const stg = standing(s)[0]
    if (stg) out.push(esc(stg.channel) + ' nets ' + (Math.round((stg.net as number) * 1000) / 10) + '% of the rate we set on every booking: the markup does not cover its fee.')
  }
  out.push('<' + appUrl + '/admin|Open the list> for every booking and the step for each line.' + (cc && lines.some(l => l.why !== 'growing') ? ' ' + cc : ''))
  return { body: out.join('\n'), summary }
}

export const briefSubject = (s: FStudy) => 'Booking audit, ' + shortDay(s.to) + ': ' + (s.flags.length ? headline2(s) : 'no issues')
/** The morning email. `since` is the day after the last brief: flags booked on or after it are listed one by one as new. */
export function briefHtml(s: FStudy, appUrl: string, since: string): string {
  const td = 'padding:6px 10px;border-bottom:1px solid #e5e7eb;font-size:13px;vertical-align:top'
  const h: string[] = ['<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111827;max-width:760px">']
  h.push('<h2 style="margin:0 0 4px;font-size:18px">Booking audit, ' + esc(shortDay(s.to)) + '</h2>')
  h.push('<p style="margin:0 0 14px;font-size:13px;color:#4b5563">' + (s.flags.length ? '<b style="color:#b91c1c">' + esc(headline2(s)) + '</b> (' + esc(headline(s)) + ') among ' : 'No issues among ') + s.looked.toLocaleString('en-US') + ' bookings made ' + esc(shortDay(s.from)) + ' to ' + esc(shortDay(s.to)) + '.</p>')
  const list = actions(s)
  if (list.length) {
    h.push('<h3 style="margin:16px 0 6px;font-size:14px">What to do, biggest first</h3><table style="border-collapse:collapse;width:100%">')
    list.slice(0, 25).forEach((g, i) => h.push('<tr><td style="' + td + ';width:22px;color:#6b7280">' + (i + 1) + '</td><td style="' + td + '"><b>' + esc(lineTitle(g)) + '</b><br><span style="color:#b91c1c">' + esc(impactText(g)) + '</span><span style="color:#6b7280"> · booked ' + esc(shortDay(g.first)) + (g.last !== g.first ? ' to ' + esc(shortDay(g.last)) : '') + '</span><br><span style="color:' + (settled(g) ? '#047857' : '#111827') + '">' + esc(actionText(g)) + '</span></td></tr>'))
    h.push('</table>')
    if (list.length > 25) h.push('<p style="font-size:12px;color:#6b7280">…and ' + (list.length - 25) + ' smaller ones on the list.</p>')
  }
  const st = standing(s)
  if (st.length) h.push('<h3 style="margin:18px 0 6px;font-size:14px">Every booking, not just these</h3><p style="margin:0;font-size:13px">' + st.map(c => esc(standingText(c))).join('<br>') + '</p>')
  const fresh = s.flags.filter(f => f.day >= since)
  if (fresh.length) {
    h.push('<h3 style="margin:18px 0 6px;font-size:14px">Booked since the last brief (' + fresh.length + ')</h3><table style="border-collapse:collapse;width:100%">')
    for (const f of fresh.slice(0, 60)) h.push('<tr><td style="' + td + '">' + esc(KIND_NAME[f.kind]) + '</td><td style="' + td + '"><a href="https://app.guesty.com/reservations/' + encodeURIComponent(f.resId) + '/summary" style="color:#1d4ed8">' + esc(f.name) + '</a><br><span style="color:#6b7280;font-size:12px">' + esc(f.channel + (f.code ? ' ' + f.code : '')) + ' · arrives ' + esc(shortDay(f.checkIn)) + '</span></td><td style="' + td + '">' + esc(f.detail) + '</td></tr>')
    h.push('</table>')
    if (fresh.length > 60) h.push('<p style="font-size:12px;color:#6b7280">…and ' + (fresh.length - 60) + ' more on the list.</p>')
  }
  if (s.promos.length) h.push('<h3 style="margin:18px 0 6px;font-size:14px">Promotions on these bookings</h3><p style="margin:0;font-size:13px">' + s.promos.slice(0, 14).map(p => esc(promoText(p))).join('<br>') + '</p>')
  if (s.channels.length) {
    h.push('<h3 style="margin:18px 0 6px;font-size:14px">How each channel is behaving</h3><table style="border-collapse:collapse;width:100%">')
    for (const c of s.channels) h.push('<tr><td style="' + td + ';white-space:nowrap"><b>' + esc(c.channel) + '</b><br><span style="color:#6b7280;font-size:12px">' + c.n + ' bookings</span></td><td style="' + td + '">' + c.says.map(esc).join('<br>') + '</td></tr>')
    h.push('</table>')
  }
  if (s.notes.length) h.push('<p style="margin:14px 0 0;font-size:12px;color:#6b7280">' + s.notes.map(esc).join('<br>') + '</p>')
  h.push('<p style="margin:16px 0 0;font-size:13px"><a href="' + appUrl + '/admin" style="color:#1d4ed8">Open the full list in Lighthouse</a></p>')
  h.push('<p style="margin:10px 0 0;font-size:11px;color:#9ca3af">Sent each morning by Lighthouse. Owner stays and manual bookings are not checked.</p></div>')
  return h.join('')
}
