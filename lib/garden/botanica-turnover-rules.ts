// BOTANICA CHECKOUTS & STAYOVERS, FOR SLACK — the rules (Jon, 2026-12-16: "Create an automation that gets sent to the
// VR Botanica Slack chat sharing all of the checkouts for the property. Delineate between a hotel checkout and an Airbnb
// checkout (the virtual rooms). Then delineate all of the active reservations that need a stayover clean."; and "This
// should be built in Lighthouse and triggered from Lighthouse").
//
// Pure, no imports, so it is tested in plain node (lib/__tests__/botanica-turnover.test.mjs). The loader, the switch and
// the send live in lib/garden/botanica-turnover.ts; the Slack post goes through the outbox (lib/slack-queue).
//
// HOTEL vs AIRBNB — BY THE BOOKING'S SOURCE, NEVER BY THE ROOM (2026-12-16 data check: virtual rooms are not Airbnb-only.
// Over 30 days, on virtual rooms: Airbnb (API) 84 of 122, Expedia 6 of 613, Booking.com 5 of 158, Website 3 of 79,
// HotelTonight 1 of 669; and 38 Airbnb (API) bookings sit on physical rooms). A checkout is AIRBNB when its Cloudbeds
// source names Airbnb or Vrbo ("Airbnb (API)"); everything else is a HOTEL checkout, whatever room it is on, and
// HotelTonight is always hotel (Jon, 2026-12-16: "unless it's a HotelTonight booking").
//
// AIRBNB GETS NO STAYOVER CLEAN (Jon, 2026-12-16: "Airbnb bookings through the Airbnb API connection (direct, not through
// HotelTonight) get no stayover clean. Airbnbs only get a checkout clean unless it's a HotelTonight booking."). An Airbnb
// booking is never on the stayover list; it still shows under Checkouts on its last day. The housekeeping board
// (lib/garden/hk-plan) and the morning email (lib/briefs/garden-morning-rules) ask the same question, noStayoverClean(),
// so all three agree. A virtual room still counts as its physical twin for the room number (its name is the unit number).
//
// THE STAYOVER RULE is the housekeeping board's (lib/garden/hk-plan, Jon 2026-11-20), so the Slack list and the board
// never disagree. The hotel services every occupied room every day:
//   - a booking that was in the room last night and stays tonight (check-in before today, checkout after today)
//   - and someone is actually in it: checked in in Cloudbeds (or, not yet marked in, but Cloudbeds shows the room
//     occupied). A "confirmed" booking that never arrived is not a stayover; one that checked out early is not either;
//     a checked-in booking whose room Cloudbeds shows EMPTY is left off (the board flags it for the desk).
//   - every physical room of the booking counts (a two-room stay is two stayover cleans); a virtual room counts as its
//     physical twin.
//   - never an Airbnb booking (by source, above): Airbnbs get a checkout clean only.
//   - SKIPPED, listed on one line by room number only: Do not disturb, refused service, or a desk note saying no
//     housekeeping ("NO HKS").
// A date other than today is a forecast from the bookings: no room flags, any confirmed or checked-in stay counts.
//
// NAMES. First names only in Slack, never a surname, phone, email or code (Jon's rule for the hotel's briefs).

export type TRes = { id: string; guest_name?: string | null; check_in: string; check_out: string; status?: string | null; room_ids?: string[] | null; source?: string | null }
export type TRoom = { id: string; name: string; virtual?: boolean; dnd?: boolean | null; refused?: boolean | null; occupied?: boolean | null }
/** Per reservation id: what the desk's notes say (lib/garden/notes-read). */
export type TNotes = Record<string, { lco?: string | null; nohk?: boolean }>

export type CheckoutLine = { room: string; guest: string; time: string | null; left: boolean; side: 'hotel' | 'airbnb' }
export type StayLine = { room: string; night: number; of: number; guest: string }
export type SkipLine = { room: string; why: 'DND' | 'refused' | 'no service' }
export type TurnoverModel = {
  date: string
  checkoutTime: string
  hotel: CheckoutLine[]
  airbnb: CheckoutLine[]
  stayovers: StayLine[]
  skipped: SkipLine[]
  counts: { checkouts: number; hotel: number; airbnb: number; stayovers: number; skipped: number }
}

const LIVE = /^(confirmed|not_confirmed|checked_in|checked_out)$/i
const s = (v: any) => (v == null ? '' : String(v))
const DAY = 86400000
const days = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / DAY)
const roomCmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

/** "ana MARÍA pérez" → "Ana". Cloudbeds names come in all caps or all lower. */
export const firstName = (n: any) => { const w = s(n).trim().split(/\s+/)[0] || ''; return w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : '' }

/** An Airbnb-side source in Cloudbeds ("Airbnb (API)", "Airbnb", "Vrbo", "Guesty"). */
export const isAirbnbSource = (src: any) => /\b(airbnb|vrbo|homeaway)\b/i.test(s(src))
/** A HotelTonight booking ("HotelTonight", "Hotel Tonight"): always the hotel's, and it keeps its stayover clean. */
export const isHotelTonight = (src: any) => /hotel\s*tonight/i.test(s(src))
/** Airbnb side: an Airbnb / Vrbo source, never HotelTonight. The room (virtual or physical) does not decide it. */
export const isAirbnbBooking = (source: any) => !isHotelTonight(source) && isAirbnbSource(source)
/** Jon 2026-12-16: an Airbnb booking gets a checkout clean only, never a stayover clean. Shared with hk-plan. */
export const noStayoverClean = (source: any) => isAirbnbBooking(source)

/** "11:00" → "11 AM", "13:30" → "1:30 PM". */
export function clock(hhmm: any): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(s(hhmm))
  if (!m) return s(hhmm)
  const h = Number(m[1]), mi = Number(m[2])
  const ap = h >= 12 ? 'PM' : 'AM', h12 = h % 12 || 12
  return mi ? `${h12}:${String(mi).padStart(2, '0')} ${ap}` : `${h12} ${ap}`
}

/**
 * A late checkout the desk wrote in the notes, with its time when one is given: "LCO 1pm" → "1 PM", "late check out
 * until 12:30" → "12:30 PM", "LCO" alone → "late". Null when no note asks for one. Hours 1–7 with no AM/PM are read as
 * PM (nobody gets a late checkout at 2 in the morning); 8–11 as AM; 12 as noon.
 */
export function lateCheckout(notes: string[]): string | null {
  for (const raw of notes || []) {
    const t = s(raw)
    const at = /\b(?:LCO|late\s*check[\s-]?out)\b/i.exec(t)
    if (!at) continue
    const tail = t.slice(at.index, at.index + 60)
    // A time only when it reads as one: "1pm", "12:30", or "at / until / till / to / @ 2". "LCO, 2 vouchers" is no time.
    const m = /(?:LCO|out)\b[^0-9\n]{0,15}?(?:\b(?:at|until|till|til|to)\s+|@\s*)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?|noon)?/i.exec(tail)
    if (!m || !(m[2] || m[3] || /(?:\b(?:at|until|till|til|to)\s+|@\s*)\d/i.test(m[0]))) return 'late'
    let h = Number(m[1]); const mi = m[2] ? Number(m[2]) : 0, ap = s(m[3]).toLowerCase()
    if (h < 1 || h > 12 || mi > 59) return 'late'
    if (ap.startsWith('p') && h < 12) h += 12
    else if (ap.startsWith('a') && h === 12) h = 0
    else if (!ap && h <= 7) h += 12
    return clock(`${h}:${String(mi).padStart(2, '0')}`)
  }
  return null
}

export function turnoverModel(input: {
  date: string
  /** Is this today (Cloudbeds room flags are live)? A future date is a forecast. */
  live: boolean
  reservations: TRes[]
  rooms: TRoom[]
  notes?: TNotes
  /** The hotel's standard checkout (garden_hotel.checkOutTime), "11:00". */
  checkOutTime?: string
}): TurnoverModel {
  const { date, live } = input
  const notes = input.notes || {}
  const byId: Record<string, TRoom> = {}
  for (const r of input.rooms || []) byId[s(r.id)] = r
  // A virtual room counts as its physical twin (same name), for the room number and for Cloudbeds' DND / occupied flags.
  const physByName: Record<string, TRoom> = {}
  for (const r of input.rooms || []) if (!r.virtual) physByName[s(r.name)] = r
  const physOf = (id: string): TRoom | null => { const r = byId[s(id)]; if (!r) return null; return r.virtual ? physByName[s(r.name)] || r : r }
  const roomsOf = (r: TRes): TRoom[] => { const out: TRoom[] = []; for (const id of r.room_ids || []) { const p = physOf(s(id)); if (p && !out.some(x => x.name === p.name)) out.push(p) } return out }
  const live_ = (input.reservations || []).filter(r => LIVE.test(s(r.status)))

  // Checkouts: the guest was in last night and leaves today. One line per room.
  const hotel: CheckoutLine[] = [], airbnb: CheckoutLine[] = []
  for (const r of live_.filter(x => s(x.check_out) === date && s(x.check_in) < date)) {
    const side: 'hotel' | 'airbnb' = isAirbnbBooking(r.source) ? 'airbnb' : 'hotel'
    const lco = notes[s(r.id)]?.lco || null
    const base = { guest: firstName(r.guest_name) || 'Guest', time: lco ? (lco === 'late' ? 'late checkout' : `late checkout ${lco}`) : null, left: /checked_out/i.test(s(r.status)), side }
    const rms = roomsOf(r)
    for (const rm of rms.length ? rms : [null]) (side === 'airbnb' ? airbnb : hotel).push({ ...base, room: rm ? rm.name : 'no room yet' })
  }
  const lineCmp = (a: CheckoutLine, b: CheckoutLine) => (a.room === 'no room yet' ? 1 : 0) - (b.room === 'no room yet' ? 1 : 0) || roomCmp(a.room, b.room) || a.guest.localeCompare(b.guest)
  hotel.sort(lineCmp); airbnb.sort(lineCmp)

  // Stayovers (the housekeeping board's rule, above).
  const stayBy: Record<string, StayLine> = {}, skipBy: Record<string, SkipLine> = {}
  const outRooms = new Set([...hotel, ...airbnb].map(l => l.room))
  for (const r of live_.filter(x => s(x.check_in) < date && s(x.check_out) > date)) {
    const st = s(r.status).toLowerCase()
    if (st === 'checked_out') continue                                        // left early
    if (noStayoverClean(r.source)) continue                     // Airbnb: checkout clean only (Jon 12-16)
    for (const rm of roomsOf(r)) {
      if (outRooms.has(rm.name)) continue                                     // the room is a checkout today: no stayover
      if (live) {
        if (st !== 'checked_in' && rm.occupied !== true) continue             // never arrived
        if (st === 'checked_in' && rm.occupied === false) continue            // Cloudbeds shows it empty: the board flags it
        const why: SkipLine['why'] | null = rm.dnd ? 'DND' : rm.refused ? 'refused' : notes[s(r.id)]?.nohk ? 'no service' : null
        if (why) { skipBy[rm.name] = { room: rm.name, why }; continue }
      } else if (notes[s(r.id)]?.nohk) { skipBy[rm.name] = { room: rm.name, why: 'no service' }; continue }
      // Night x of y: tonight is night x of the stay's y nights (in Dec 14, out Dec 18 → Dec 16 is night 3 of 4).
      if (!stayBy[rm.name]) stayBy[rm.name] = { room: rm.name, night: days(s(r.check_in), date) + 1, of: Math.max(1, days(s(r.check_in), s(r.check_out))), guest: firstName(r.guest_name) || 'Guest' }
    }
  }
  const stayovers = Object.values(stayBy).sort((a, b) => roomCmp(a.room, b.room))
  const skipped = Object.values(skipBy).filter(x => !stayBy[x.room]).sort((a, b) => roomCmp(a.room, b.room))
  return {
    date, checkoutTime: clock(input.checkOutTime || '11:00'), hotel, airbnb, stayovers, skipped,
    counts: { checkouts: hotel.length + airbnb.length, hotel: hotel.length, airbnb: airbnb.length, stayovers: stayovers.length, skipped: skipped.length },
  }
}

/** "Wed, Dec 16" from YYYY-MM-DD. */
export function niceDay(ymd: string): string {
  const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const d = new Date(s(ymd) + 'T12:00:00Z')
  return isNaN(d.getTime()) ? s(ymd) : `${D[d.getUTCDay()]}, ${M[d.getUTCMonth()]} ${d.getUTCDate()}`
}

/** The outbox keeps 3,500 characters of a post (and as much again for its thread reply); the text is fitted under this. */
export const MAX_CHARS = 3400
/** Names are cut to this many characters so a table row stays about 36 characters wide (a phone in portrait). */
export const NAME_W = 10

/** "Christopher" → "Christophe" (10). Cut on characters, not bytes; never pads. */
export const cut = (v: any, n = NAME_W) => Array.from(s(v)).slice(0, n).join('')
const padR = (v: string, n: number) => v + ' '.repeat(Math.max(0, n - Array.from(v).length))
const padL = (v: string, n: number) => ' '.repeat(Math.max(0, n - Array.from(v).length)) + v
/**
 * Columns padded to their widest cell, two spaces apart; the first column (the room) right-aligned so 203 and 1209 end
 * in the same place (Jon 12-16: "super clean"); the last column never padded (no trailing spaces).
 */
export function table(head: string[], rows: string[][]): string {
  const w = head.map((h, i) => Math.max(Array.from(h).length, ...rows.map(r => Array.from(r[i] || '').length)))
  const line = (r: string[]) => r.map((c, i) => i === 0 ? padL(c, w[i]) : i === r.length - 1 ? c : padR(c, w[i])).join('  ').replace(/\s+$/, '')
  return ['```', line(head), ...rows.map(line), '```'].join('\n')
}

/** "late checkout 1 PM" → "late 1 PM"; a guest already gone → "checked out". */
const noteOf = (l: CheckoutLine) => [l.left ? 'checked out' : '', l.time ? (l.time === 'late checkout' ? 'late' : l.time.replace(/^late checkout /, 'late ')) : ''].filter(Boolean).join(', ')

/**
 * THE SLACK MESSAGE AS CLEAN TABLES (Jon, 2026-12-16: "Make it a clean table"). Monospace code blocks, so the columns line
 * up on a phone and on a desktop; about 36 characters wide, names cut to 10:
 *
 *   *Botanica · Wed, Dec 16*
 *   23 checkouts (15 hotel · 8 Airbnb) · 20 stayovers · 3 skip
 *   *Checkouts (11 AM)*      Room | Guest | Type (Hotel / Airbnb) | Note (checked out, late 1 PM), by room
 *   *Stayover cleans*        Room | Night (3/4) | Guest, by room
 *   Skip today (DND / no service): 202, 411, 1109
 *
 * The outbox keeps MAX_CHARS of a post. A day too full for one post (about 70 rooms of tables) moves the stayover table
 * into the thread reply under the post, which the outbox also carries; past that, each table is cut with "+N more".
 */
export function turnoverParts(m: TurnoverModel): { body: string; thread: string | null } {
  const c = m.counts
  const head = [
    `*Botanica · ${niceDay(m.date)}*`,
    `${c.checkouts} ${c.checkouts === 1 ? 'checkout' : 'checkouts'} (${c.hotel} hotel · ${c.airbnb} Airbnb) · ${c.stayovers} ${c.stayovers === 1 ? 'stayover' : 'stayovers'}${c.skipped ? ` · ${c.skipped} skip` : ''}`,
  ].join('\n')
  const roomCell = (r: string) => r === 'no room yet' ? '—' : r
  const outs = [...m.hotel, ...m.airbnb].sort((a, b) => (a.room === 'no room yet' ? 1 : 0) - (b.room === 'no room yet' ? 1 : 0) || roomCmp(a.room, b.room) || a.guest.localeCompare(b.guest))
  const outRows = outs.map(l => [roomCell(l.room), cut(l.guest), l.side === 'airbnb' ? 'Airbnb' : 'Hotel', noteOf(l)])
  const stayRows = m.stayovers.map(l => [l.room, `${l.night}/${l.of}`, cut(l.guest)])
  const fit = (rows: string[][], max: number) => rows.length <= max ? rows : [...rows.slice(0, max), [`+${rows.length - max} more`, '', '', ''].slice(0, rows[0].length)]
  const outBlock = (rows: string[][]) => `*Checkouts (${m.checkoutTime})*\n` + (outs.length ? table(['Room', 'Guest', 'Type', 'Note'], rows) : '_none_')
  const stayBlock = (rows: string[][]) => `*Stayover cleans*\n` + (m.stayovers.length ? table(['Room', 'Night', 'Guest'], rows) : '_none_')
  const skip = m.skipped.length ? `Skip today (DND / no service): ${m.skipped.map(x => x.room).join(', ')}` : ''
  const join = (...xs: string[]) => xs.filter(Boolean).join('\n\n')

  const one = join(head, outBlock(outRows), stayBlock(stayRows), skip)
  if (one.length <= MAX_CHARS) return { body: one, thread: null }
  // Too full for one post: the stayover table goes in the thread; each table is cut to fit if it must be.
  const shrink = (build: (n: number) => string, n: number) => { let k = n; while (k > 0 && build(k).length > MAX_CHARS) k -= 5; return build(Math.max(0, k)) }
  const body = shrink(k => join(head, outBlock(fit(outRows, k)), `_Stayover cleans (${c.stayovers}) are in the thread._`, skip), outRows.length)
  const thread = shrink(k => stayBlock(fit(stayRows, k)), stayRows.length)
  return { body, thread }
}

/** The post as one text (the preview shows the thread part under the post). */
export function turnoverText(m: TurnoverModel): string {
  const p = turnoverParts(m)
  return p.thread ? `${p.body}\n\n(thread reply)\n${p.thread}` : p.body
}

/** "07:15" → minutes after midnight; null when it is not a time. */
export function timeToMin(hhmm: any): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s(hhmm).trim())
  if (!m) return null
  const h = Number(m[1]), mi = Number(m[2])
  return h < 24 && mi < 60 ? h * 60 + mi : null
}

/**
 * IS THE MORNING POST DUE? The cron runs every 15 minutes through the morning; the post goes on the first run at or
 * after the set time, and not more than three hours late (a missed morning is not posted at lunch). Once a day: the
 * caller passes whether today's post already went out (or is queued).
 */
export function postDue(opts: { on: boolean; time: string; nowMin: number; alreadyToday: boolean }): { due: boolean; why: string } {
  if (!opts.on) return { due: false, why: 'switched off' }
  if (opts.alreadyToday) return { due: false, why: 'already posted today' }
  const t = timeToMin(opts.time)
  if (t == null) return { due: false, why: 'no post time set' }
  if (opts.nowMin < t) return { due: false, why: `not yet (posts at ${opts.time} ET)` }
  if (opts.nowMin >= t + 180) return { due: false, why: 'missed this morning (more than 3 hours past the post time)' }
  return { due: true, why: 'due' }
}

/** The settings row (app_settings garden_botanica_slack), whole and safe. Ships OFF. */
export const BOTANICA_SLACK_DEFAULT_CHANNEL = 'C0B8VTD0BFC'   // #vr-botanica
export type BotanicaSlackSettings = { on: boolean; time: string; channel: string }
export function mergeSlackSettings(v: any): BotanicaSlackSettings {
  const o = v && typeof v === 'object' ? v : {}
  const t = timeToMin(o.time)
  const ch = s(o.channel).trim()
  return {
    on: o.on === true,
    time: t != null && t >= 7 * 60 && t <= 12 * 60 + 45 ? `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` : '07:15',
    channel: /^[CG][A-Z0-9]{8,12}$/.test(ch) ? ch : BOTANICA_SLACK_DEFAULT_CHANNEL,
  }
}
