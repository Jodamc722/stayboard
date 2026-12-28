// THE EXPEDIA WATCH — the rules, pure, so plain node can test them (lib/__tests__/expedia-watch.test.mjs).
// The reading and the Slack posting are lib/expedia-watch.ts.
//
// Jon, 2026-12-01: "can we add a audit of any promotion on Expedia? I need you to read every Expedia
// reservations and see if there's any influx in reservations and see if there's a promotion attached
// to it if so, I need you to flag it in the listing channel and send an automation in Slack to our
// team." And: "if you look at some of the Expedia reservations, there's a promotion for the Christmas
// time on some of the bookings."
//
// WHERE A PROMOTION SHOWS. Expedia applies its sales in Partner Central, not in Guesty, so Guesty has
// no promotion record for them. What it does keep is a line in the booking's notes: "Applied
// promotion: <name>". The watch reads that line off every Expedia booking.
//
// WHAT COUNTS AS A JUMP. Bookings MADE in the last seven full days, by building, against a typical
// week: the middle of the eight weeks before. Twice the typical week and at least six bookings is a
// jump. A level that holds for about a month becomes the typical week, and the jump ends.
//
// WHEN IT SPEAKS. The first time a promotion name is seen on a booking, the first time a building
// jumps, and once each Monday while a promotion is still landing on bookings or a building is still
// up. A week with neither says nothing.

export const EXPEDIA_KEY = 'expedia_watch'
export const WEEKS_BACK = 8
export const JUMP_TIMES = 2
export const JUMP_MIN = 6
/** Same-unit price comparison: bookings made in this many days, and at least this many units in both. */
export const PRICE_DAYS = 21
export const PRICE_MIN_UNITS = 3

export type XChannel = 'expedia' | 'airbnb'
/** One booking as the watch reads it. `day` is the day it was MADE (Eastern), not the stay. */
export type XBooking = { id: string; listingId: string; building: string; day: string; nights: number; fare: number; channel: XChannel }
/** Reservation id → the promotion on it; '' means its notes were read and name none. */
export type XPromos = Record<string, string>

export type XBuilding = {
  building: string; week: number; typical: number; jump: boolean
  /** Of this week's bookings: how many had their notes read, and how many of those carry a promotion. */
  looked: number; onPromo: number; promos: { name: string; count: number }[]
  /** Average night on the same units, booked the same three weeks. Null when too few units sold on both. */
  expNight: number | null; airNight: number | null; units: number
}
export type XStudy = {
  day: string; from: string; to: string
  week: number; typical: number; jump: boolean
  looked: number; onPromo: number
  /** Every promotion seen on a booking in the whole window read, newest first. `week` is this week's count. */
  promos: { name: string; week: number; total: number; first: string; last: string }[]
  buildings: XBuilding[]
}
export type XState = {
  promos: Record<string, string>; jumps: Record<string, string>
  lastDay: string; lastRun: string | null; lastError: string | null
  cache: XPromos; last: XStudy | null
  /** Bookings already announced one by one (booking id → the day it was posted). */
  alerted: Record<string, string>
}

const str = (v: any) => (v == null ? '' : String(v)).trim()
const YMD = /^\d{4}-\d{2}-\d{2}$/

/** Expedia and the sites it sells through. */
export function isExpedia(source: unknown): boolean {
  return /expedia|hotels\.com|orbitz|travelocity|egencia|ebookers|wotif/i.test(str(source))
}
export function isAirbnb(source: unknown): boolean { return /^airbnb/i.test(str(source)) }

/**
 * The promotion named in a booking's notes, or ''. Guesty writes "Applied promotion: Black Friday Sale
 * 2026" into the notes of an Expedia booking; the notes may arrive as one string or as an object of
 * strings (notes.other is where it has been seen).
 */
export function promoOf(notes: unknown): string {
  const texts: string[] = []
  if (typeof notes === 'string') texts.push(notes)
  else if (notes && typeof notes === 'object') for (const v of Object.values(notes as Record<string, unknown>)) if (typeof v === 'string') texts.push(v)
  for (const t of texts) {
    const m = /applied\s+promotions?\s*[:\-]\s*([^\n\r]+)/i.exec(t)
    if (!m) continue
    const name = m[1].replace(/\s+/g, ' ').replace(/[\s.;,|]+$/, '').trim().slice(0, 80)
    if (name) return name
  }
  return ''
}

export function addDays(ymd: string, n: number): string {
  const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
/** The first day the watch needs bookings from: this week and the eight before it. */
export function windowStart(today: string): string { return addDays(today, -7 * (WEEKS_BACK + 1)) }

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = xs.slice().sort((a, b) => a - b), m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
export function isJump(week: number, typical: number): boolean {
  return week >= JUMP_MIN && week >= JUMP_TIMES * Math.max(typical, 1)
}
/** Which of the nine weeks a day falls in: 0 is the last seven full days, 1 the week before, …; -1 is outside. */
function weekIndex(day: string, today: string): number {
  if (!YMD.test(day) || day >= today) return -1
  const gap = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(day + 'T12:00:00Z')) / 86400000)
  const w = Math.floor((gap - 1) / 7)
  return w > WEEKS_BACK ? -1 : w
}

/** The whole picture from the bookings and the promotions read so far. `today` (Eastern) is not counted: the week is the seven full days before it. */
export function study(bookings: XBooking[], promos: XPromos, today: string): XStudy {
  const exp = bookings.filter(b => b.channel === 'expedia')
  const perB = new Map<string, number[]>()
  const all = new Array(WEEKS_BACK + 1).fill(0) as number[]
  for (const b of exp) {
    const w = weekIndex(b.day, today); if (w < 0) continue
    all[w]++
    let arr = perB.get(b.building); if (!arr) { arr = new Array(WEEKS_BACK + 1).fill(0); perB.set(b.building, arr as number[]) }
    (arr as number[])[w]++
  }
  // Promotions, over everything read.
  const pAll = new Map<string, { name: string; week: number; total: number; first: string; last: string }>()
  const pByB = new Map<string, Map<string, number>>()
  const lookedB = new Map<string, number>(), onB = new Map<string, number>()
  let looked = 0, onPromo = 0
  for (const b of exp) {
    if (!(b.id in promos)) continue
    const name = str(promos[b.id]), w = weekIndex(b.day, today)
    if (w === 0) { looked++; lookedB.set(b.building, (lookedB.get(b.building) || 0) + 1) }
    if (!name || w < 0) continue
    const key = name.toLowerCase()
    const p = pAll.get(key) || { name, week: 0, total: 0, first: b.day, last: b.day }
    p.total++; if (b.day < p.first) p.first = b.day; if (b.day > p.last) p.last = b.day
    if (w === 0) {
      p.week++; onPromo++; onB.set(b.building, (onB.get(b.building) || 0) + 1)
      let m = pByB.get(b.building); if (!m) { m = new Map(); pByB.set(b.building, m) }
      m.set(name, (m.get(name) || 0) + 1)
    }
    pAll.set(key, p)
  }
  // Price on the same units: Expedia against Airbnb, bookings made in the same three weeks.
  const since = addDays(today, -PRICE_DAYS)
  const unit = new Map<string, { building: string; e: [number, number]; a: [number, number] }>()
  for (const b of bookings) {
    if (b.day < since || b.day >= today || !(b.nights > 0) || !(b.fare > 0) || !b.listingId) continue
    let u = unit.get(b.listingId); if (!u) { u = { building: b.building, e: [0, 0], a: [0, 0] }; unit.set(b.listingId, u) }
    const side = b.channel === 'expedia' ? u.e : u.a
    side[0] += b.fare; side[1] += b.nights
  }
  const price = new Map<string, { ef: number; en: number; af: number; an: number; units: number }>()
  for (const u of Array.from(unit.values())) {
    if (!(u.e[1] > 0) || !(u.a[1] > 0)) continue
    const p = price.get(u.building) || { ef: 0, en: 0, af: 0, an: 0, units: 0 }
    p.ef += u.e[0]; p.en += u.e[1]; p.af += u.a[0]; p.an += u.a[1]; p.units++
    price.set(u.building, p)
  }
  const buildings: XBuilding[] = Array.from(perB.entries()).map(([building, arr]) => {
    const week = arr[0], typical = median(arr.slice(1))
    const pr = price.get(building)
    const showPrice = !!pr && pr.units >= PRICE_MIN_UNITS
    return {
      building, week, typical: Math.round(typical * 10) / 10, jump: isJump(week, typical),
      looked: lookedB.get(building) || 0, onPromo: onB.get(building) || 0,
      promos: Array.from((pByB.get(building) || new Map<string, number>()).entries()).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      expNight: showPrice ? Math.round(pr!.ef / pr!.en) : null, airNight: showPrice ? Math.round(pr!.af / pr!.an) : null, units: showPrice ? pr!.units : 0,
    }
  }).filter(b => b.week > 0 || b.typical > 0)
    .sort((a, b) => Number(b.jump) - Number(a.jump) || b.onPromo - a.onPromo || b.week - a.week || a.building.localeCompare(b.building))
  const typical = median(all.slice(1))
  return {
    day: today, from: addDays(today, -7), to: addDays(today, -1),
    week: all[0], typical: Math.round(typical * 10) / 10, jump: isJump(all[0], typical),
    looked, onPromo,
    promos: Array.from(pAll.values()).sort((a, b) => b.last.localeCompare(a.last) || b.week - a.week || b.total - a.total),
    buildings,
  }
}

/** A promotion still landing on bookings this week, or a building still up: something to say. */
export function live(s: XStudy): { promos: string[]; jumps: string[] } {
  return { promos: s.promos.filter(p => p.week > 0).map(p => p.name), jumps: s.buildings.filter(b => b.jump).map(b => b.building) }
}

export function cleanState(v: unknown): XState {
  const x = (v && typeof v === 'object' ? v : {}) as any
  const rec = (o: any): Record<string, string> => {
    const out: Record<string, string> = {}
    if (o && typeof o === 'object') for (const k of Object.keys(o)) out[k] = str(o[k])
    return out
  }
  return { promos: rec(x.promos), jumps: rec(x.jumps), lastDay: str(x.lastDay), lastRun: x.lastRun || null, lastError: x.lastError || null, cache: rec(x.cache), last: x.last && typeof x.last === 'object' && Array.isArray(x.last.buildings) ? x.last as XStudy : null, alerted: rec(x.alerted) }
}

const isMonday = (ymd: string) => YMD.test(ymd) && new Date(ymd + 'T12:00:00Z').getUTCDay() === 1

/** Should the room hear about it now? `reminder` is the morning run; it repeats on Mondays only. */
export function decide(s: XStudy, st: XState, today: string, reminder: boolean): { post: boolean; newPromos: string[]; newJumps: string[]; why: string } {
  const now = live(s)
  const known = new Set(Object.keys(st.promos).map(k => k.toLowerCase()))
  const newPromos = now.promos.filter(n => !known.has(n.toLowerCase()))
  const newJumps = now.jumps.filter(b => !st.jumps[b])
  if (newPromos.length || newJumps.length) return { post: true, newPromos, newJumps, why: [newPromos.length ? newPromos.length + ' new promotion' + (newPromos.length === 1 ? '' : 's') : '', newJumps.length ? newJumps.length + ' new jump' + (newJumps.length === 1 ? '' : 's') : ''].filter(Boolean).join(', ') }
  if (!now.promos.length && !now.jumps.length) return { post: false, newPromos, newJumps, why: 'no promotion on this week\'s bookings and no jump' }
  if (reminder && isMonday(today) && st.lastDay !== today) return { post: true, newPromos, newJumps, why: 'Monday reminder' }
  return { post: false, newPromos, newJumps, why: reminder && isMonday(today) ? 'already said today' : 'nothing new' }
}

/** What is remembered after a run. A building that came back down is forgotten, so it is new if it jumps again; a promotion name is kept, so it is announced once. Only a message that went out marks anything as said. */
export function nextState(s: XStudy, st: XState, today: string, nowIso: string, posted: boolean, cache: XPromos): XState {
  const now = live(s)
  const promos = { ...st.promos }
  const jumps: Record<string, string> = {}
  if (posted) for (const n of now.promos) if (!Object.keys(promos).some(k => k.toLowerCase() === n.toLowerCase())) promos[n] = today
  for (const b of now.jumps) { if (st.jumps[b]) jumps[b] = st.jumps[b]; else if (posted) jumps[b] = today }
  // A booking announced on its own stays remembered, by the day it was said, for as long as it could be
  // announced again. It used to be kept only while its id was in `cache`, which holds Expedia bookings
  // alone, so an Airbnb or Vrbo booking was forgotten an hour later and announced again every other hour.
  const alerted: Record<string, string> = {}
  const keepFrom = addDays(today, -(ALERT_DAYS + 1))
  for (const id of Object.keys(st.alerted || {})) if (st.alerted[id] >= keepFrom) alerted[id] = st.alerted[id]
  return { promos, jumps, lastDay: posted ? today : st.lastDay, lastRun: nowIso, lastError: null, cache, last: s, alerted }
}

// ── The words ───────────────────────────────────────────────────────────────────────────────────
const esc = (v: string) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const shortDay = (ymd: string) => YMD.test(ymd) ? new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : ''
const wk = (n: number) => (Math.round(n * 10) / 10).toString()
const MAX_LINES = 3
/** Expedia cheaper than Airbnb on the same units is the channel working as priced. Under this share of the Airbnb night, it looks off. */
export const PRICE_OFF = 0.6
export const priceOff = (b: XBuilding) => b.expNight != null && b.airNight != null && b.airNight > 0 && b.expNight < b.airNight * PRICE_OFF

/** One building, as one line. Shared by Slack (bold, escaped) and anything that wants plain text. */
export function buildingLine(b: XBuilding, slack = true): string {
  const name = slack ? '*' + esc(b.building) + '*' : b.building
  const bits = [b.week + ' booked, a typical week is ' + wk(b.typical)]
  if (b.onPromo) bits.push(b.onPromo + ' on ' + (b.promos.length === 1 ? (slack ? esc(b.promos[0].name) : b.promos[0].name) : 'a promotion'))
  // THE PRICE IS SAID ONLY WHEN IT LOOKS OFF (Jon, 2026-12-07: "just because something is cheaper than
  // the other units doesn't mean it's wrong … it's OK to mention it if it looks suspiciously off").
  // The desk still shows both nights for every building; Slack and this line say it under PRICE_OFF.
  if (priceOff(b)) bits.push('looks off: $' + b.expNight + ' a night against $' + b.airNight + ' on Airbnb, same ' + b.units + ' units')
  return name + ' · ' + bits.join(' · ')
}

// SHORT (2026-12-07). The post was a title, a count, a line per promotion, a line that none was named,
// up to eight buildings each with a price comparison, and two sentences of background, every time.
// Now: the title, one line of the week, the promotion, the three buildings that moved most, the link.
export function watchMessage(s: XStudy, d: { newPromos: string[]; newJumps: string[] }, appUrl: string, cc = ''): { body: string; summary: string } {
  const title = d.newPromos.length ? 'Expedia: ' + d.newPromos.map(esc).join(', ') + (d.newPromos.length === 1 ? ' is' : ' are') + ' on our bookings'
    : d.newJumps.length ? 'Expedia bookings jumped at ' + d.newJumps.map(esc).join(', ')
    : 'Expedia this week'
  const out: string[] = [':label: *' + title + '*']
  const promos = s.promos.filter(x => x.week > 0)
  out.push(s.week + ' bookings ' + shortDay(s.from) + ' to ' + shortDay(s.to) + ', a typical week is ' + wk(s.typical)
    + (promos.length ? ' · ' + promos.slice(0, 2).map(p => '*' + esc(p.name) + '* on ' + p.week).join(', ') : s.looked ? ' · no promotion named' : ' · notes not read, a promotion is not ruled out'))
  const lines = s.buildings.filter(b => b.jump || b.onPromo > 0).sort((a, b) => Number(priceOff(b)) - Number(priceOff(a)) || (b.week - b.typical) - (a.week - a.typical))
  for (const b of lines.slice(0, MAX_LINES)) out.push('• ' + buildingLine(b))
  if (lines.length > MAX_LINES) out.push('…and ' + (lines.length - MAX_LINES) + ' more buildings on the desk.')
  out.push('<' + appUrl + '/admin|Open the Listing desk>' + (d.newPromos.length ? ' · set in Expedia Partner Central, not Guesty.' : '') + (cc && (d.newPromos.length || d.newJumps.length) ? ' ' + cc : ''))
  const summary = d.newPromos.length ? 'Expedia promotion on our bookings: ' + d.newPromos.join(', ')
    : d.newJumps.length ? 'Expedia bookings jumped at ' + d.newJumps.join(', ')
    : 'Expedia: ' + s.week + ' bookings this week, typical ' + wk(s.typical)
  return { body: out.join('\n'), summary }
}

// ── Each new booking on a promotion (Jon, 2026-12-09: "send alert if any new bookings get Expedia promotions, in
// Slack"). The watch now runs every hour; every Expedia booking made in the last two days whose notes name a
// promotion is posted once, as one short line each. Older bookings are never announced, so the first run does
// not flood the room with the backlog.
export const ALERT_DAYS = 2
export type XAlert = { id: string; unit: string; building: string; day: string; nights: number; fare: number; promo: string; channel?: string }

// ── EVERY OTA, NOT ONLY EXPEDIA (Jon, 2026-12-17: "build into Lighthouse a way to catch promotions on all the OTAs,
// but specifically Expedia"). Expedia names its promotion only in the booking notes (promoOf, above). Airbnb, Vrbo,
// Booking.com and the rest put it on the booking itself, as a discount line: "Early bird", "Last Minute", "Member
// Price", "Mobile Price", "New listing promotion", a generic channel discount. Our own discounts are NOT promotions:
// the length-of-stay discount, a weekly/monthly discount, a manual fare cut, a refund. Direct bookings are ours too.
const OWN_SOURCE = /^(manual|direct|website|be-api|owner|guesty)/i
const PROMO_TYPE = /^(PROMOTION|GENERIC_CHANNEL_DISCOUNT|CHANNEL_PROMOTION|COUPON)$/i
const NOT_PROMO = /length\s*of\s*stay|weekly|monthly|refund|resolution|channel\s*fee|tax/i
const PROMO_WORDS = /promo|early\s*(bird|booking)|last\s*minute|member|mobile|genius|deal|campaign|sale|offer/i
/** The site a booking came from, as people say it. */
export function channelLabel(source: unknown): string {
  const s = str(source)
  if (isExpedia(s)) return 'Expedia'
  if (isAirbnb(s)) return 'Airbnb'
  if (/vrbo|homeaway/i.test(s)) return 'Vrbo'
  if (/booking/i.test(s)) return 'Booking.com'
  if (/marriott/i.test(s)) return 'Homes & Villas by Marriott'
  if (/whimstay/i.test(s)) return 'Whimstay'
  if (/blueground|nestpick/i.test(s)) return 'Blueground'
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'OTA'
}
/** The promotion lines on a non-Expedia OTA booking, one per name with its dollars off. Empty when none (or it is ours). */
export function otaPromoLines(source: unknown, items: unknown): { name: string; off: number }[] {
  if (isExpedia(source) || OWN_SOURCE.test(str(source)) || !Array.isArray(items)) return []
  const lines: { name: string; off: number }[] = []
  for (const i of items as any[]) {
    const title = str(i?.title), type = str(i?.type), amount = Number(i?.amount)
    if (!title || !(amount < 0) || NOT_PROMO.test(title)) continue
    if (!PROMO_TYPE.test(type) && !PROMO_WORDS.test(title)) continue
    const name = type.toUpperCase() === 'GENERIC_CHANNEL_DISCOUNT' && /^discount$/i.test(title) ? 'Channel discount' : title.slice(0, 60)
    const had = lines.find(l => l.name === name)
    if (had) had.off += -amount; else lines.push({ name, off: -amount })
  }
  return lines
}
/** The promotions on a non-Expedia OTA booking, from its invoice lines: names joined, or '' when none (or it is ours). */
export function otaPromoOf(source: unknown, items: unknown): string {
  return otaPromoLines(source, items).map(l => l.name).join(', ')
}
export function newPromoBookings(bookings: XBooking[], promos: XPromos, alerted: Record<string, string>, today: string): XBooking[] {
  const from = addDays(today, -ALERT_DAYS)
  return bookings.filter(b => b.channel === 'expedia' && b.day >= from && !!(promos[b.id] || '').trim() && !alerted[b.id])
    .sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))
}
const money0 = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
export function bookingAlert(list: XAlert[], appUrl: string, cc = ''): { body: string; summary: string } {
  const ota = list.some(a => a.channel && a.channel !== 'Expedia')
  const head = ':label: *New ' + (ota ? 'OTA ' : 'Expedia ') + 'booking' + (list.length === 1 ? '' : 's') + ' on a promotion*'
  const lines = list.slice(0, 8).map(a => '• ' + (ota ? (a.channel || 'Expedia') + ' · ' : '') + '*' + esc(a.unit || a.building) + '* · ' + a.nights + ' night' + (a.nights === 1 ? '' : 's') + (a.fare ? ' · ' + money0(a.fare) : '') + ' · _' + esc(a.promo) + '_ · booked ' + shortDay(a.day))
  if (list.length > 8) lines.push('…and ' + (list.length - 8) + ' more.')
  lines.push('<' + appUrl + '/admin|Listing desk> · ' + (ota ? 'each promotion is set on that site (Expedia in Partner Central), not in Guesty.' : 'promotions are set in Expedia Partner Central, not Guesty.'))
  if (cc) lines.push(cc)
  return { body: [head, ...lines].join('\n'), summary: list.length + ' new ' + (ota ? 'OTA' : 'Expedia') + ' booking' + (list.length === 1 ? '' : 's') + ' on a promotion: ' + Array.from(new Set(list.map(a => a.promo))).join(', ') }
}

/** The same alert as an email (Jon, 2026-12-09: "Send email too"). Plain HTML, escaped. */
export function bookingAlertEmail(list: XAlert[], appUrl: string): { subject: string; html: string } {
  const h = (t: string) => String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const ota = list.some(a => a.channel && a.channel !== 'Expedia')
  const rows = list.map(a => '<li>' + (ota ? h(a.channel || 'Expedia') + ' · ' : '') + '<b>' + h(a.unit || a.building) + '</b> · ' + a.nights + ' night' + (a.nights === 1 ? '' : 's') + (a.fare ? ' · ' + h(money0(a.fare)) : '') + ' · <i>' + h(a.promo) + '</i> · booked ' + h(shortDay(a.day)) + '</li>').join('')
  const subject = 'New ' + (ota ? 'OTA' : 'Expedia') + ' booking' + (list.length === 1 ? '' : 's') + ' on a promotion' + (list.length === 1 ? ': ' + (list[0].unit || list[0].building) : ' (' + list.length + ')')
  const html = '<p>' + (list.length === 1 ? 'A new ' + (ota ? 'OTA' : 'Expedia') + ' booking came in' : list.length + ' new ' + (ota ? 'OTA' : 'Expedia') + ' bookings came in') + ' on a promotion:</p><ul>' + rows + '</ul><p><a href="' + h(appUrl) + '/admin">Listing desk</a> · ' + (ota ? 'each promotion is set on that site (Expedia in Partner Central), not in Guesty.' : 'promotions are set in Expedia Partner Central, not Guesty.') + '</p>'
  return { subject, html }
}
