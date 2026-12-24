// THE CALENDAR LINK — Guesty ⇄ Cloudbeds, room by room (Jon, 2026-11-24: "would it be possible to sync
// Guesty calendar with Cloudbeds? … if those virtual rooms get booked, block that virtual room in
// Cloudbeds; if there's a block in Cloudbeds for that virtual room, block the calendar in Guesty … this
// would have to be instant" · 2026-11-25: "this should be a trigger … instant … have Adam audit this …
// prevent failures … double bookings can disrupt everything").
//
// THE CONNECTIONS
//   a Botanica unit        one Guesty listing whose name carries a room number ("Botanica 1001")
//   the same room          in Cloudbeds twice: the physical room "1001" (inside a shared room type) and a
//                          VIRTUAL room, a room type of its own named "1001" — the one sold on the channels.
//                          Cloudbeds links the pair: blocking one blocks the other.
//   so                     room number → { Guesty listing id, Cloudbeds virtual room id, physical room id }
//
// ONE RULE, RUN FOR ONE ROOM OVER A STRETCH OF NIGHTS (reconcileRoom):
//   a night Guesty holds (a booking, or a block somebody made there)        → a block on the room in Cloudbeds
//   a night Cloudbeds holds (a booking in the room, or a block made there)   → the night closed in Guesty
//   a block THIS FILE made whose reason has gone                             → removed
// What this file makes is marked ("Lighthouse link" in the Cloudbeds reason and the Guesty note), so it
// never mistakes its own block for the other side's booking. A night with a GUEST on both sides is a double
// booking: reported at once, nothing written.
//
// THE TRIGGER. Guesty and Cloudbeds each call a webhook the moment a booking or a block changes. The webhook
// runs the rule for just the nights that changed (a few seconds), then for the whole year behind it.
//
// WHAT KEEPS IT FROM FAILING
//   never trusts a message     a webhook only says "look"; every decision is made from a fresh read of both systems
//   never acts on a bad read   if Guesty or Cloudbeds answers short, nothing is written (an empty answer would
//                              otherwise look like "no bookings" and take our blocks off)
//   one at a time per room     a lock, so two messages about the same booking cannot write two blocks
//   every write is retried     three tries, then the room is marked "pending"
//   every write is checked     the room is read again afterwards; if it does not show what was written → pending + alert
//   pending is retried         every five minutes until it goes through, and the half-hourly sync re-checks every linked room
//   a ceiling on closing       it will not close more than CLOSE_CAP nights of one Guesty calendar in a run
//   only its own blocks        it never removes or edits a block it did not make
//   the audit                  every half hour ALL Botanica rooms are compared (written to nothing): double bookings,
//                              nights one side has sold that the other still offers, linked rooms out of step. Adam
//                              reads it (his calendar_link tool) and the Cloudbeds & feeds page shows it.
//
// SAFE BY DEFAULT: it only ever writes for rooms switched on in the list, and it ignores Cloudbeds blocks whose
// reason is on the ignore list — today the hotel's blanket "AIRBNB" blocks.
import 'server-only'
import { supabaseAdmin } from '../supabase-admin'
import { getSettingFresh, setSetting } from '../app-settings'
import { cbGet, cbPostV, cbDeleteV, cbPutV } from './cloudbeds'
import { botanicaListings } from './guesty-bridge'
import { getMultiCalendar, guestyWrite, isOpsBlock, type MultiCalDay } from '../guesty'

export const MARK = 'Lighthouse link'
/** How far ahead the link looks: a year covers every booking Guesty can hold. */
export const HORIZON_DAYS = 365
/** The most nights of one Guesty calendar a single run may close. Past it, nothing is written and a person is told. */
export const CLOSE_CAP = 120
const KEY = 'garden_calendar_link'
// DOUBLE BOOKINGS ARE TOLD IN SLACK (Jon, 2026-12-03: "any double booking should be indicated in the Slack for Botanica
// and tag Bernadette, Karla, CCS, Laronda and Margaux"). #vr-botanica-garden; both can be changed on the settings row
// (slackChannel, slackTags). An empty slackChannel switches it off.
const SLACK_CHANNEL = 'C0B1H079CF3'
const SLACK_TAGS = ['U0A0MS29MNG', 'U0AFT9LM0RH', 'U07PXLLK0LR', 'U0BD03LS88P', 'U071SGTHRK3']
const DAY = 86400000
const D = /^\d{4}-\d{2}-\d{2}$/
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const ms = (ymd: string) => Date.parse(ymd + 'T00:00:00Z')
const s = (v: any) => (v == null ? '' : String(v))
const num = (name: string) => (s(name).match(/\b(\d{3,4})\b/) || [])[1] || ''
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const sleep = (n: number) => new Promise(r => setTimeout(r, n))

export type Pending = { since: string; tries: number; error: string }
/** One side's booking, safe to show or send: channel, first name, the code, the stay. Never a surname or phone. */
export type Party = { channel: string; first: string; code: string; checkIn: string; checkOut: string }
export type AuditItem = { room: string; from: string; to: string; kind: 'double' | 'guesty_open' | 'cloudbeds_open' | 'drift' | 'same_guest'; detail: string; guesty?: Party[]; cloudbeds?: Party[] }
export type Audit = { at: string; rooms: number; nights: number; ok: boolean; counts: Record<string, number>; items: AuditItem[]; errors: string[]; ms: number }
export type LinkSettings = { rooms: string[]; ignore: string[]; log: { at: string; room: string; what: string; by: string }[]; alertTo: string[]; alerted: string[]; pending: Record<string, Pending>; audit: Audit | null; slackChannel: string; slackTags: string[]; slackTold: string[]; slackSeeded: boolean; labelOff: string[] }
export type LinkedRoom = { room: string; listingId: string; listingName: string; virtualId: string | null; physicalId: string | null; virtualTypeId: string | null }
export type Night = { date: string; guesty: 'free' | 'booked' | 'blocked' | 'ours'; cloudbeds: 'free' | 'booked' | 'blocked' | 'ours' | 'ignored'; detail?: string; gWho?: string; cWho?: string; gNote?: string; gCode?: string; cRef?: string; gParty?: Party; cParty?: Party }

export async function linkSettings(): Promise<LinkSettings> {
  const v = await getSettingFresh<Partial<LinkSettings> | null>(KEY, null).catch(() => null)
  return {
    rooms: Array.isArray(v?.rooms) ? v!.rooms!.map(String) : [], ignore: Array.isArray(v?.ignore) ? v!.ignore!.map(String) : ['AIRBNB'], log: Array.isArray(v?.log) ? v!.log! : [],
    alertTo: Array.isArray(v?.alertTo) ? v!.alertTo!.map(String) : [], alerted: Array.isArray(v?.alerted) ? v!.alerted!.map(String) : [],
    pending: v?.pending && typeof v.pending === 'object' ? v.pending as Record<string, Pending> : {}, audit: (v?.audit as Audit) || null,
    slackChannel: typeof v?.slackChannel === 'string' ? v.slackChannel : SLACK_CHANNEL, slackTags: Array.isArray(v?.slackTags) ? v!.slackTags!.map(String) : SLACK_TAGS,
    slackTold: Array.isArray(v?.slackTold) ? v!.slackTold!.map(String) : [], slackSeeded: !!v?.slackSeeded,
    labelOff: Array.isArray(v?.labelOff) ? v!.labelOff!.map(String) : [],
  }
}
/** Read, change, write — the settings row is small and written by few things; every writer goes through here. */
async function patch(f: (cur: LinkSettings) => Partial<LinkSettings>): Promise<LinkSettings> {
  const cur = await linkSettings(), next = { ...cur, ...f(cur) }
  await setSetting(KEY, next, 'calendar-link')
  return next
}
const note = (room: string, what: string, by: string) => patch(c => ({ log: [{ at: new Date().toISOString(), room, what: what.slice(0, 600), by }, ...c.log].slice(0, 120) })).catch(() => null)
export async function setLinkedRooms(rooms: string[], by: string): Promise<LinkSettings> {
  const all = await roomMap()
  const ok = Array.from(new Set(rooms.map(String))).filter(r => all[r]?.virtualId || all[r]?.physicalId)
  return patch(c => ({ rooms: ok, pending: Object.fromEntries(Object.entries(c.pending).filter(([r]) => ok.includes(r))), log: [{ at: new Date().toISOString(), room: ok.join(', ') || '—', what: 'linked rooms set', by }, ...c.log].slice(0, 120) }))
}

/** room number → the Guesty listing and the two Cloudbeds rooms. Only rooms that have a Botanica listing.
 *  history: also rooms whose Guesty listing is now inactive (Botanica is Cloudbeds-only since Dec 8, so the port of a
 *  Guesty booking must still find its virtual room; 6103, 12-23). An active listing always wins its room number. */
export async function roomMap(opts: { history?: boolean } = {}): Promise<Record<string, LinkedRoom>> {
  const [units, old, { data }] = await Promise.all([botanicaListings(), opts.history ? botanicaListings({ history: true }) : Promise.resolve([]), supabaseAdmin().from('garden_rooms').select('id,name,room_type_id,virtual:raw->>isVirtual')])
  const out: Record<string, LinkedRoom> = {}
  for (const u of units) { const n = num(u.name); if (n) out[n] = { room: n, listingId: u.id, listingName: u.name, virtualId: null, physicalId: null, virtualTypeId: null } }
  for (const u of old) { const n = num(u.name); if (n && !out[n]) out[n] = { room: n, listingId: u.id, listingName: u.name, virtualId: null, physicalId: null, virtualTypeId: null } }
  for (const r of ((data || []) as any[])) { const o = out[s(r.name)]; if (!o) continue; if (r.virtual === 'true' || r.virtual === true) { o.virtualId = s(r.id); o.virtualTypeId = s(r.room_type_id) || s(r.id).replace(/-\d+$/, '') || null } else o.physicalId = s(r.id) }
  return out
}

// ── One at a time per room ─────────────────────────────────────────────────────────────────────
// app_settings.key is unique, so INSERTING a row is an atomic "is anyone else here?": the second insert fails.
const lockKey = (room: string) => `${KEY}_lock_${room}`
async function lock(room: string): Promise<boolean> {
  const db = supabaseAdmin()
  const row = { key: lockKey(room), value: JSON.stringify({ at: new Date().toISOString() }), updated_by: 'calendar-link', updated_at: new Date().toISOString() }
  for (let i = 0; i < 40; i++) {                       // up to ~20 seconds: a run is a few seconds
    const { error } = await db.from('app_settings').insert(row)
    if (!error) return true
    // A lock nobody released (a run that died) is taken over after 90 seconds.
    const { data } = await db.from('app_settings').select('updated_at').eq('key', row.key).maybeSingle()
    if (data?.updated_at && Date.now() - Date.parse(data.updated_at) > 90_000) await db.from('app_settings').delete().eq('key', row.key).lt('updated_at', new Date(Date.now() - 90_000).toISOString())
    else await sleep(500)
  }
  return false
}
const unlock = (room: string) => supabaseAdmin().from('app_settings').delete().eq('key', lockKey(room)).then(() => null, () => null)

/** Three tries, a little longer apart each time. */
async function attempt<T>(label: string, f: () => Promise<T>): Promise<T> {
  let last: any
  for (let i = 0; i < 3; i++) { try { return await f() } catch (e) { last = e; await sleep(400 * (i + 1) * (i + 1)) } }
  throw new Error(`${label}: ${String(last?.message || last).slice(0, 200)}`)
}

// ── Cloudbeds ───────────────────────────────────────────────────────────────────────────────────
export type CbBlock = { id: string; reason: string; type: string; start: string; end: string; roomIds: string[] }
/**
 * Cloudbeds blocks touching [from, to], read live (35 days a call is Cloudbeds' limit; four calls at a time).
 *
 * TWO THINGS LEARNT THE DAY THE LINK WAS SWITCHED ON FOR EVERY ROOM (2026-12-03):
 *   pages      getRoomBlocks answers 20 blocks a page. Reading only the first page hid most of the blocks once
 *              there were more than 20 in a window: the link then tried to block nights it had already blocked
 *              ("Some date has another event assigned") and could not see its own blocks to take them off.
 *              Every page is read; a window that is still full at the last page allowed is an error, never "no more".
 *   end date   Cloudbeds' endDate is the day the block ENDS, like a checkout: a block 10 → 12 holds the nights of
 *              the 10th and 11th. Tested live: a block ending on another booking's arrival day is accepted, a
 *              block with the same start and end day is refused. Everywhere in this file a block's `end` is the
 *              LAST NIGHT HELD, so one day comes off here and goes back on in cbBlockRoom.
 */
const CB_PAGE = 100
export async function cbBlocks(from: string, to: string): Promise<CbBlock[]> {
  const seen = new Map<string, CbBlock>()
  const wins: [string, string][] = []
  for (let a = ms(from); a <= ms(to); a += 34 * DAY) wins.push([iso(a), iso(Math.min(ms(to), a + 33 * DAY))])
  const rowsOf = (data: any): any[] => (Array.isArray(data) ? data : data ? [data] : []).flatMap((y: any) => Array.isArray(y?.roomBlocks) ? y.roomBlocks : [y]).filter((x: any) => x && (x.roomBlockID || x.id))
  const win = async ([x, y]: [string, string]) => {
    for (let page = 1; ; page++) {
      if (page > 30) throw new Error('Cloudbeds has more room blocks than the link reads in one go — nothing was changed.')
      const { data } = await attempt('Cloudbeds getRoomBlocks', () => cbGet<any>('getRoomBlocks', { startDate: x, endDate: y, pageNumber: page, pageSize: CB_PAGE }))
      const rows = rowsOf(data)
      let fresh = 0
      for (const b of rows) {
        const id = s(b.roomBlockID || b.id); if (!seen.has(id)) fresh++
        const start = s(b.startDate).slice(0, 10), endDay = s(b.endDate).slice(0, 10)
        const end = D.test(endDay) && D.test(start) && endDay > start ? iso(ms(endDay) - DAY) : start
        seen.set(id, { id, reason: s(b.roomBlockReason || b.reason), type: s(b.roomBlockType || b.type), start, end, roomIds: (Array.isArray(b.rooms) ? b.rooms : []).map((r: any) => s(r.roomID)).filter(Boolean) })
      }
      // The last page is the one that adds nothing. The page size Cloudbeds really uses is not assumed (it may cap what is asked for).
      if (!rows.length || !fresh) break
    }
  }
  for (let i = 0; i < wins.length; i += 4) await Promise.all(wins.slice(i, i + 4).map(win))
  return Array.from(seen.values())
}
/**
 * A block on one room in Cloudbeds, `from` → `to` being the FIRST and LAST NIGHT held. Cloudbeds wants the day the
 * block ends (the morning after the last night), so one day is added; that is also what lets one night be held.
 * The virtual room is the one blocked; Cloudbeds carries it to the linked physical room.
 */
export async function cbBlockRoom(roomId: string, from: string, to: string, reason: string): Promise<string | null> {
  if (!D.test(from) || !D.test(to) || to < from) throw new Error('a block needs a first and a last night')
  const j: any = await cbPostV('v1.3', 'postRoomBlock', { roomBlockType: 'blocked_dates', roomBlockReason: reason.slice(0, 120), startDate: from, endDate: iso(ms(to) + DAY), 'rooms[0][roomID]': roomId })
  return s(j?.roomBlockID || j?.data?.roomBlockID) || null
}
/**
 * Change what a Cloudbeds block says, in place (the nights stay held throughout). Cloudbeds' reference does not say
 * whether the reason can be sent alone, so it is tried alone first and then with the block's own nights and room.
 */
export async function cbRelabel(b: { id: string; start: string; end: string }, roomId: string, reason: string): Promise<void> {
  try { await cbPutV('v1.3', 'putRoomBlock', { roomBlockID: b.id, roomBlockReason: reason.slice(0, 120) }) }
  catch { await cbPutV('v1.3', 'putRoomBlock', { roomBlockID: b.id, roomBlockReason: reason.slice(0, 120), startDate: b.start, endDate: iso(ms(b.end) + DAY), 'rooms[0][roomID]': roomId }) }
}
export async function cbUnblock(blockId: string): Promise<void> {
  // Cloudbeds' reference shows deleteRoomBlock under DELETE and, in its menu, under POST: try one, then the other.
  try { await cbDeleteV('v1.3', 'deleteRoomBlock', { roomBlockID: blockId }) }
  catch { await cbPostV('v1.3', 'deleteRoomBlock', { roomBlockID: blockId }) }
}
/** Cloudbeds' side for the whole property, read once and shared by every room in a run. */
export type CbRes = { id: string; status: string; checkIn: string | null; checkOut: string | null; roomNames: string[]; raw: any }
export type CbSide = { blocks: CbBlock[]; res: CbRes[]; at: number }
/**
 * Cloudbeds bookings arriving OR departing in [from, to], read live. Both questions are asked at the same time and
 * without guest details (the link needs rooms and dates only), which is what makes the instant pass quick. A full
 * last page means the answer was cut short, and that is an error — never "no more bookings".
 */
async function cbStays(from: string, to: string): Promise<CbRes[]> {
  const seen = new Map<string, CbRes>()
  const pull = async (axis: Record<string, string>) => {
    for (let page = 1; ; page++) {
      if (page > 40) throw new Error('Cloudbeds has more bookings than the link reads in one go — nothing was changed.')
      const { data } = await attempt('Cloudbeds getReservations', () => cbGet<any[]>('getReservations', { ...axis, includeAllRooms: 'true', pageNumber: page, pageSize: 100 }))
      const rows = Array.isArray(data) ? data : []
      for (const r of rows) { const id = s(r?.reservationID); if (id) seen.set(id, { id, status: s(r?.status).toLowerCase(), checkIn: s(r?.startDate).slice(0, 10) || null, checkOut: s(r?.endDate).slice(0, 10) || null, roomNames: (Array.isArray(r?.rooms) ? r.rooms : []).map((x: any) => s(x?.roomName)).filter(Boolean), raw: r }) }
      if (rows.length < 100) break
    }
  }
  await Promise.all([pull({ checkInFrom: from, checkInTo: to }), pull({ checkOutFrom: from, checkOutTo: to })])
  // Bookings that come back with no room lines at all mean Cloudbeds left them off the answer: every room would look empty.
  const all = Array.from(seen.values())
  if (all.length && !all.some(x => Array.isArray(x.raw?.rooms) && x.raw.rooms.length)) throw new Error('Cloudbeds returned bookings without their rooms — nothing was changed.')
  return Array.from(seen.values())
}
/**
 * Cloudbeds can only be asked for bookings by arrival date or by departure date, so a stay that began before the
 * window and ends after it would be missed by both questions. The window is therefore widened by `pad` days each
 * side before asking (the longest stay on the books is 28 nights; the pad is 35 to 45).
 */
export async function readCloudbeds(from: string, to: string, pad?: number): Promise<CbSide> {
  const span = Math.round((ms(to) - ms(from)) / DAY), p = pad ?? Math.max(0, Math.min(45, 370 - span))
  const [blocks, res] = await Promise.all([cbBlocks(from, to), cbStays(iso(ms(from) - p * DAY), iso(ms(to) + (p + 1) * DAY))])
  return { blocks, res, at: Date.now() }
}

// ── Guesty ──────────────────────────────────────────────────────────────────────────────────────
const gyPath = (listingId: string) => `/availability-pricing/api/calendar/listings/${encodeURIComponent(listingId)}`
/** Close nights in Guesty (endDate is the last night closed). */
export async function gyBlock(listingId: string, from: string, to: string, text: string): Promise<void> { await guestyWrite(gyPath(listingId), { startDate: from, endDate: to, status: 'unavailable', blockReason: 'Other', note: text.slice(0, 300) }, 'PUT') }
export async function gyOpen(listingId: string, from: string, to: string): Promise<void> { await guestyWrite(gyPath(listingId), { startDate: from, endDate: to, status: 'available' }, 'PUT') }
export type GySide = Record<string, Record<string, MultiCalDay>>
/** Guesty calendars for several listings at once: listing id → date → day. */
export async function readGuesty(listingIds: string[], from: string, to: string): Promise<GySide> {
  const out: GySide = {}
  for (const d of await getMultiCalendar(listingIds, from, to)) (out[d.listingId] = out[d.listingId] || {})[d.date] = d
  return out
}

export const isOurs = (t: string | null | undefined) => s(t).startsWith(MARK)
/** Runs of consecutive dates → [first, last] pairs. */
function runs(dates: string[]): [string, string][] {
  const out: [string, string][] = []
  for (const d of dates.slice().sort()) { const last = out[out.length - 1]; if (last && ms(d) - ms(last[1]) === DAY) last[1] = d; else out.push([d, d]) }
  return out
}

type Pre = { cb?: CbSide; gy?: GySide; map?: Record<string, LinkedRoom>; st?: LinkSettings; pad?: number }
/** How a run behaves. person: someone pressed the button (no ceiling). protect: only ever adds blocks and closes nights, never releases. */
export type RunOpts = { person?: boolean; protect?: boolean; labelBudget?: { left: number } }
const RES_KEYS = ['r', 'reserved', 'reservation', 'booked']
/** A Guesty night with a guest in it, whether or not Guesty attached the reservation id to the day. */
const gyBooked = (g: MultiCalDay) => !!g.reservationId || g.status === 'booked' || g.status === 'reserved' || Object.keys(g.blocks || {}).some(k => RES_KEYS.includes(k.toLowerCase()) && !!(g.blocks as any)[k])
/*
 * WHO IS IN THE ROOM, WRITTEN ON THE BLOCK (Jon, 2026-12-07: "add guest details both ways so we can confirm the
 * booking, also any booking confirmations"). A block in Cloudbeds says which Guesty booking it stands for (channel,
 * guest, confirmation code, stay, phone when there is room); a closed night in Guesty says which Cloudbeds booking
 * (source, guest, Cloudbeds reservation, the channel's own reference, stay). The text always STARTS with the link's
 * mark, which is how the link knows a block is its own.
 */
const CHANNEL: Record<string, string> = { airbnb: 'Airbnb', airbnb2: 'Airbnb', 'booking.com': 'Booking.com', bookingcom: 'Booking.com', homeaway: 'Vrbo', vrbo: 'Vrbo', expedia: 'Expedia', manual: 'Direct', website: 'Direct', direct: 'Direct' }
const channel = (x: string) => { const k = s(x).toLowerCase().trim(); return CHANNEL[k] || CHANNEL[k.split(' ')[0]] || s(x).trim() }
const md = (ymd: string) => { const d = new Date(ymd + 'T12:00:00Z'); return isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) }
const stayText = (a: string, b: string) => a && b ? `${md(a)} to ${md(b)}` : ''
const clean = (x: unknown) => s(x).replace(/[|·\n\r]+/g, ' ').replace(/\s+/g, ' ').trim()
/** Guesty bookings by id, from the mirror (one read, kept five minutes): the words that go on a Cloudbeds block. */
let whoCache: { at: number; by: Record<string, string>; code: Record<string, string>; party: Record<string, Party> } | null = null
async function guestyWho(): Promise<Record<string, string>> { return (await guestyMirror()).by }
/** Guesty reservation id → its confirmation code (the channel's own code: HM…, BC-…), from the same read. */
async function guestyCodes(): Promise<Record<string, string>> { return (await guestyMirror()).code }
async function guestyParties(): Promise<Record<string, Party>> { return (await guestyMirror()).party }
/** "Airbnb · Ana · HMYTDAAAZK · Dec 10 to Dec 13" */
export const partyText = (p: Party) => [p.channel, p.first, p.code, stayText(p.checkIn, p.checkOut)].filter(Boolean).join(' · ')
const firstOf = (x: unknown) => clean(x).split(' ')[0]?.slice(0, 30) || ''
async function guestyMirror(): Promise<{ by: Record<string, string>; code: Record<string, string>; party: Record<string, Party> }> {
  if (whoCache && Date.now() - whoCache.at < 5 * 60_000) return whoCache
  const by: Record<string, string> = {}, code: Record<string, string> = {}, party: Record<string, Party> = {}
  try {
    const { data } = await supabaseAdmin().from('guesty_reservations').select('id,guest_name,guest_phone,source,confirmation_code,check_in,check_out').ilike('listing_name', '%botanica%').gte('check_out', todayET()).limit(4000)
    for (const r of (data || []) as any[]) {
      const phone = clean(r.guest_phone).replace(/[^0-9+]/g, '')
      if (clean(r.confirmation_code)) code[String(r.id)] = clean(r.confirmation_code)
      party[String(r.id)] = { channel: channel(r.source), first: firstOf(r.guest_name), code: clean(r.confirmation_code), checkIn: s(r.check_in).slice(0, 10), checkOut: s(r.check_out).slice(0, 10) }
      by[String(r.id)] = [channel(r.source), clean(r.guest_name), clean(r.confirmation_code), stayText(s(r.check_in).slice(0, 10), s(r.check_out).slice(0, 10)), phone.length >= 10 ? (phone.startsWith('+') ? phone : '+' + phone) : ''].filter(Boolean).join(' · ')
    }
  } catch { /* no details: the block still goes on, with the plain words */ }
  whoCache = { at: Date.now(), by, code, party }
  return whoCache
}
/** The words for one Cloudbeds booking, from the booking itself. Placeholder contacts are left out. */
function cloudbedsWho(x: CbRes | undefined, stay: Stay): string {
  const r: any = x?.raw || {}
  return [clean(r.sourceName), clean(r.guestName), `Cloudbeds ${stay.id}`, clean(r.thirdPartyIdentifier) ? `ref ${clean(r.thirdPartyIdentifier)}` : '', stayText(stay.from, stay.to)].filter(Boolean).join(' · ')
}
const LABEL_MAX = 118
/** What a Cloudbeds block over these nights should say. Two back-to-back stays share one block, so both are named. */
function reasonFor(nights: Night[]): string {
  const who = Array.from(new Set(nights.map(n => n.gWho).filter(Boolean))) as string[]
  if (!who.length) return `${MARK} · held in Guesty`
  let out = `${MARK} · ${who[0]}`
  for (let i = 1; i < who.length; i++) { const more = ` | ${who[i]}`; if ((out + more).length > LABEL_MAX) { out = `${out} | +${who.length - i} more`; break } out += more }
  // The phone is the first thing to go when the words do not fit; the mark, guest and code never do.
  if (out.length > LABEL_MAX) out = `${MARK} · ${who.map(w => w.split(' · ').filter(x => !/^\+\d{10,}$/.test(x)).join(' · ')).join(' | ')}`
  return out.slice(0, LABEL_MAX)
}
const noteFor = (n: Night) => n.cWho ? `${MARK} · held in Cloudbeds · ${n.cWho}`.slice(0, 280) : `${MARK} · held in Cloudbeds`
/**
 * Two labels are the same if their letters and digits are (the first 80). What comes back from Cloudbeds or Guesty is
 * not always character for character what went in (accents, dashes, spacing), and a label that never "matches" would
 * be written again on every pass.
 */
const bare = (x: string | null | undefined) => s(x).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 80)
const same = (a: string | null | undefined, b: string | null | undefined) => bare(a) === bare(b)
/** Runs of consecutive dates that share a key → [first, last, key]. */
function runsBy(items: { date: string; key: string }[]): [string, string, string][] {
  const out: [string, string, string][] = []
  for (const x of items.slice().sort((a, b) => a.date.localeCompare(b.date))) { const last = out[out.length - 1]; if (last && last[2] === x.key && ms(x.date) - ms(last[1]) === DAY) last[1] = x.date; else out.push([x.date, x.date, x.key]) }
  return out
}

type Stay = { id: string; from: string; to: string; unassigned: boolean }
/**
 * The Cloudbeds bookings that hold THIS room, taken from each booking's own room lines (a booking can hold several
 * rooms, each with its own dates). A line counts when it names either of the room's two Cloudbeds ids, or the room
 * number, or — for a booking not yet given a room — the virtual room's own room type, which has only this room in it.
 */
function staysFor(r: LinkedRoom, cb: CbSide): Stay[] {
  const ids = [r.virtualId, r.physicalId].filter(Boolean) as string[], out: Stay[] = []
  for (const x of cb.res) {
    if (x.status === 'canceled' || x.status === 'cancelled' || x.status === 'no_show') continue
    const lines: any[] = Array.isArray((x as any).raw?.rooms) ? (x as any).raw.rooms : []
    if (!lines.length) { if ((x.roomNames || []).map(String).includes(r.room) && x.checkIn && x.checkOut) out.push({ id: x.id, from: x.checkIn, to: x.checkOut, unassigned: false }); continue }
    for (const e of lines) {
      if (/cancel|no_show/i.test(s(e?.roomStatus))) continue
      const rid = s(e?.roomID), named = (rid && ids.includes(rid)) || (s(e?.roomName) && s(e?.roomName) === r.room)
      const byType = !rid && !s(e?.roomName) && ((!!r.virtualTypeId && s(e?.roomTypeID) === r.virtualTypeId) || s(e?.roomTypeName) === r.room)
      if (!named && !byType) continue
      const a = s(e?.roomCheckIn).slice(0, 10) || x.checkIn, b = s(e?.roomCheckOut).slice(0, 10) || x.checkOut
      if (a && b && D.test(a) && D.test(b)) out.push({ id: x.id, from: a, to: b, unassigned: byType })
    }
  }
  return out
}
/** Both calendars for one room, night by night, read live from both systems. Throws if either side answers short. */
export async function readRoom(room: string, from: string, to: string, pre?: Pre): Promise<{ room: LinkedRoom; nights: Night[]; blocks: CbBlock[]; ours: CbBlock[] }> {
  if (!D.test(from) || !D.test(to) || to < from) throw new Error('from and to (YYYY-MM-DD) are needed')
  if ((ms(to) - ms(from)) / DAY > 400) throw new Error('400 nights at most at a time')
  const map = pre?.map || await roomMap(), r = map[room]
  if (!r) throw new Error(`Room ${room} has no Botanica listing in Guesty.`)
  const cbIds = [r.virtualId, r.physicalId].filter(Boolean) as string[]
  if (!cbIds.length) throw new Error(`Room ${room} was not found in Cloudbeds.`)
  const st = pre?.st || await linkSettings()
  const want = Math.round((ms(to) - ms(from)) / DAY) + 1
  const full = (g?: GySide) => Object.keys(g?.[r.listingId] || {}).filter(d => d >= from && d <= to).length >= want
  // A shared Guesty read that is missing this room's nights is not trusted: the room is read on its own instead.
  const [cb, gy] = await Promise.all([pre?.cb ? Promise.resolve(pre.cb) : readCloudbeds(from, to, pre?.pad), pre?.gy && full(pre.gy) ? Promise.resolve(pre.gy) : attempt('Guesty calendar', async () => { const g = await readGuesty([r.listingId], from, to); if (!full(g)) throw new Error(`Guesty answered ${Object.keys(g[r.listingId] || {}).length} of ${want} nights for room ${room} — nothing was changed`); return g })])
  const days = gy[r.listingId] || {}
  // A SHORT ANSWER IS NOT AN EMPTY CALENDAR. Guesty must have a day for every night asked for; if it does not,
  // the read failed, and acting on it would take our Cloudbeds blocks off nights that are really booked.
  if (!full(gy)) throw new Error(`Guesty answered short for room ${room} — nothing was changed.`)
  const blocks = cb.blocks.filter(b => b.roomIds.some(id => cbIds.includes(id)))
  const stays = staysFor(r, cb)
  const ignored = (b: CbBlock) => st.ignore.some(x => x && b.reason.toLowerCase().includes(x.toLowerCase()))
  const nights: Night[] = []
  const [gWhoBy, gCodeBy, gPartyBy] = await Promise.all([guestyWho(), guestyCodes(), guestyParties()])
  for (let t = ms(from); t <= ms(to); t += DAY) {
    const date = iso(t), g = days[date]
    const gOurs = isOurs(g.note) || g.refs.some(x => isOurs(x.note))
    const gb = gyBooked(g)
    const guesty: Night['guesty'] = gb ? 'booked' : gOurs ? 'ours' : isOpsBlock(g) ? 'blocked' : 'free'
    const stay = stays.find(x => x.from <= date && x.to > date)
    const who = stay ? cb.res.find(x => x.id === stay.id)?.raw : null, whoSays = who ? [s(who.sourceName), s(who.guestName)].filter(Boolean).join(', ') : ''
    const on = blocks.filter(b => b.start <= date && b.end >= date)
    const cloudbeds: Night['cloudbeds'] = stay ? 'booked' : on.some(b => !isOurs(b.reason) && !ignored(b)) ? 'blocked' : on.some(b => isOurs(b.reason)) ? 'ours' : on.length ? 'ignored' : 'free'
    const gWho = gb ? (gWhoBy[s(g.reservationId)] || '') : guesty === 'blocked' ? clean(`Guesty block${g.refs[0]?.reason ? ' ' + g.refs[0].reason : ''}`) : ''
    const hotelBlock = on.find(b => !isOurs(b.reason) && !ignored(b))
    const cWho = stay ? cloudbedsWho(cb.res.find(x => x.id === stay.id), stay) : hotelBlock ? clean(`Cloudbeds block ${hotelBlock.reason || hotelBlock.type}`) : ''
    const gNote = isOurs(g.note) ? s(g.note) : s(g.refs.find(x => isOurs(x.note))?.note)
    const gCode = gb ? s(gCodeBy[s(g.reservationId)]) : '', cRef = who ? clean(who.thirdPartyIdentifier) : ''
    const gParty = gb ? gPartyBy[s(g.reservationId)] : undefined
    const cParty: Party | undefined = stay && who ? { channel: clean(who.sourceName) || 'Cloudbeds', first: firstOf(who.guestName), code: cRef || stay.id, checkIn: stay.from, checkOut: stay.to } : undefined
    nights.push({ date, guesty, cloudbeds, gWho: gWho || undefined, cWho: cWho || undefined, gNote: gNote || undefined, gCode: gCode || undefined, cRef: cRef || undefined, gParty, cParty, detail: [stay ? `Cloudbeds booking ${stay.id}${whoSays ? ' (' + whoSays + ')' : ''}${stay.unassigned ? ' (no room given yet)' : ''}` : '', on.map(b => `Cloudbeds block "${b.reason || b.type}"`).join(', '), gb ? 'Guesty booking' : guesty === 'blocked' ? `Guesty block${g.refs[0]?.reason ? ' "' + g.refs[0].reason + '"' : ''}` : ''].filter(Boolean).join(' · ') || undefined })
  }
  return { room: r, nights, blocks, ours: blocks.filter(b => isOurs(b.reason)) }
}

const gHolds = (n: Night) => n.guesty === 'booked' || n.guesty === 'blocked'
const cHolds = (n: Night) => n.cloudbeds === 'booked' || n.cloudbeds === 'blocked'
// A DOUBLE BOOKING is a guest on each side for the same night. A booking on one side and a block made by hand on
// the other is the opposite: somebody already closed it, which is what the link would have done.
const both = (n: Night) => n.guesty === 'booked' && n.cloudbeds === 'booked'
/**
 * THE SAME GUEST ON BOTH SIDES IS NOT A DOUBLE (Adam, 2026-12-09). A Guesty booking ported into Cloudbeds carries
 * the channel's own code (HM…, BC-…) as Cloudbeds' thirdPartyIdentifier. When that matches the Guesty booking's
 * confirmation code it is one guest held twice, not two guests in one room. The 238 "double" nights the audit
 * showed on Dec 9 were almost all this; six were real.
 */
export const codeKey = (x: string | null | undefined) => s(x).toUpperCase().replace(/[^A-Z0-9]/g, '')
export const sameGuest = (n: Pick<Night, 'gCode' | 'cRef'>) => { const a = codeKey(n.gCode), b = codeKey(n.cRef); return a.length >= 5 && a === b }
/**
 * What the rule says should be done for these nights (nothing is done here).
 * `protect` (the instant pass over a few nights): only ever ADD — block Cloudbeds, close Guesty. Releasing waits for
 * the whole-year pass, which sees everything. A block of ours that reaches outside the nights being looked at is
 * never removed here either: taking it off would open nights nobody looked at.
 */
function plan(R: { nights: Night[]; ours: CbBlock[] }, from: string, to: string, protect = false, labels = true) {
  const today = todayET()
  // CLOUDBEDS REFUSES A BLOCK ON A NIGHT THAT IS ALREADY BLOCKED (tested live, 2026-11-25). So a night under one of
  // the hotel's blanket blocks needs nothing from us and gets nothing; and a block of ours is never laid over another.
  const wanted = new Set(R.nights.filter(n => gHolds(n) && (n.cloudbeds === 'free' || n.cloudbeds === 'ours')).map(n => n.date))
  const inWin = R.ours.filter(b => b.end >= from && b.start <= to)
  const edge = (b: CbBlock) => (b.start < from && from > today) || b.end > to
  const nightsOf = (b: CbBlock) => { const c: string[] = []; for (let t = Math.max(ms(b.start), ms(from)); t <= Math.min(ms(b.end), ms(to)); t += DAY) c.push(iso(t)); return c }
  // A block of ours is kept while every night of it is still held in Guesty. One that covers a night no longer held
  // comes off, and what is still held under it goes straight back on. In `protect`, and for a block reaching outside
  // the nights being looked at, nothing comes off.
  const removeCb = protect ? [] : inWin.filter(b => !edge(b) && nightsOf(b).some(d => !wanted.has(d)))
  const kept = new Set<string>(); for (const b of inWin) if (!removeCb.includes(b)) for (const d of nightsOf(b)) kept.add(d)
  const byDate = new Map(R.nights.map(n => [n.date, n] as const))
  const of = (ds: string[]) => ds.map(d => byDate.get(d)).filter(Boolean) as Night[]
  // LABELS TO PUT RIGHT (whole-year passes only): a block of ours that is staying, whose words are not the guest's
  // details it should carry; and a night of ours in Guesty likewise. Nothing is opened or released to do it.
  const relabelCb = protect || !labels ? [] : inWin.filter(b => !removeCb.includes(b) && !edge(b) && !same(b.reason, reasonFor(of(nightsOf(b))))).map(b => ({ block: b, reason: reasonFor(of(nightsOf(b))) }))
  const relabelGy = protect || !labels ? [] as [string, string, string][] : runsBy(R.nights.filter(n => n.guesty === 'ours' && cHolds(n) && !same(n.gNote, noteFor(n))).map(n => ({ date: n.date, key: noteFor(n) })))
  return {
    // One block a stay, so each carries its own guest: back-to-back stays are two blocks, not one long one.
    removeCb, addCb: runsBy(Array.from(wanted).filter(d => !kept.has(d)).map(d => ({ date: d, key: reasonFor(of([d])) }))),
    close: runsBy(R.nights.filter(n => cHolds(n) && n.guesty === 'free').map(n => ({ date: n.date, key: noteFor(n) }))),
    relabelCb, relabelGy,
    open: protect ? [] as [string, string][] : runs(R.nights.filter(n => !cHolds(n) && n.guesty === 'ours').map(n => n.date)),
    conflicts: R.nights.filter(n => both(n) && !sameGuest(n)),
  }
}
const count = (rs: [string, string, ...string[]][]) => rs.reduce((a, [x, y]) => a + (ms(y) - ms(x)) / DAY + 1, 0)

async function setPending(room: string, error: string | null) {
  await patch(c => { const p = { ...c.pending }; if (error == null) delete p[room]; else p[room] = { since: p[room]?.since || new Date().toISOString(), tries: (p[room]?.tries || 0) + 1, error: error.slice(0, 240) }; return { pending: p } }).catch(() => null)
}
/** Tell a person, once per subject (an in-app notice). */
async function alert(subject: string, title: string, body: string): Promise<void> {
  const st = await linkSettings()
  if (st.alerted.includes(subject)) return
  await patch(c => ({ alerted: [subject, ...c.alerted].slice(0, 400) }))
  const { notify } = await import('../notify')
  await notify(st.alertTo.length ? st.alertTo : ['jon@stay-hospitality.com'], { kind: 'calendar_link', title, body, link: '/garden/users?tab=settings&panel=feeds', entity: { type: 'calendar_link', id: subject } }).catch(() => null)
}

const nice = (ymd: string) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
/**
 * A double booking: the in-app notice (once per room and first night), and one Slack post per stretch of newly
 * double-booked nights. Until a whole pass has seen every room it only remembers what is already double-booked (those
 * were posted by hand the day the link was switched on); from then on nights it has not posted before are posted once.
 */
async function tellDouble(room: string, conflicts: Night[]): Promise<void> {
  if (!conflicts.length) return
  const stretches = runs(conflicts.map(n => n.date))
  await alert(`double|${room}|${conflicts[0].date}`, `Double booking: room ${room}, ${stretches.map(([a, b]) => a === b ? a : `${a} → ${b}`).join(', ')}`, `Guesty and Cloudbeds each have a guest in room ${room} on ${conflicts.length === 1 ? 'this night' : 'these nights'}. ${conflicts[0].detail || ''} Nothing was changed; one of the two has to be moved.`)
  try {
    const st = await linkSettings()
    if (!st.slackChannel) return
    // Told night by night, so a stretch that only got shorter (one of its nights was fixed) is not posted again as new.
    const untold = conflicts.map(n => n.date).filter(d => !st.slackTold.includes(`${room}|${d}`))
    if (!untold.length) return
    const fresh = runs(untold)
    await patch(c => ({ slackTold: [...untold.map(d => `${room}|${d}`), ...c.slackTold].slice(0, 1500) }))
    if (!st.slackSeeded) return
    const { postToChannel, mention } = await import('../slack')
    for (const [a, b] of fresh) {
      const detail = conflicts.find(n => n.date === a)?.detail || ''
      const r = await postToChannel(st.slackChannel, `:warning: *Double booking: Botanica ${room}, ${a === b ? nice(a) : `${nice(a)} to ${nice(b)}`}*\nGuesty and Cloudbeds each have a guest in this room on ${a === b ? 'this night' : 'these nights'}. ${detail}\nOne of the two has to be moved. Nothing was changed.\n${st.slackTags.map(mention).filter(Boolean).join(' ')}`, undefined, { agent: 'Adam, Garden Hotel' })
      if (!r.ok) await note(room, `Slack post for the double booking ${a} → ${b} failed: ${r.error || 'unknown'}`, 'calendar-link')
    }
  } catch { /* Slack never stops the link */ }
}
/** After a whole pass or an audit has seen every room: from here on a new double booking is posted. */
async function slackSeeded(): Promise<void> { const st = await linkSettings(); if (!st.slackSeeded) await patch(() => ({ slackSeeded: true })).catch(() => null) }

/**
 * Make each side show what the other holds, for one room. `dry` only says what it would do.
 * Locked per room, every write retried, the result read back; a failure marks the room pending and tells someone.
 *
 * A run handed a read made a moment ago (one read shared by every room in a pass) may use it to decide there is
 * NOTHING to do, or to ADD protection. It may never RELEASE on it: before a block comes off or a night reopens,
 * both systems are read again inside the lock.
 */
export async function reconcileRoom(room: string, from: string, to: string, by: string, dry = false, pre?: Pre, opts: RunOpts = {}): Promise<{ room: string; did: string[]; conflicts: string[]; nights: Night[]; ms: number; verified?: boolean }> {
  const t0 = Date.now(), base: Pre = { map: pre?.map, st: pre?.st, pad: opts.protect ? 35 : undefined }
  const says = (p: ReturnType<typeof plan>) => p.conflicts.map(n => `${n.date}: a booking on both sides (${n.detail || 'see both calendars'})`)
  if (dry) { const R = await readRoom(room, from, to, pre), p = plan(R, from, to, opts.protect); return { room, did: describe(room, p), conflicts: says(p), nights: R.nights, ms: Date.now() - t0 } }
  // The shared read, if it is under a minute old: when it shows nothing to do and no double booking, the room is done without a lock or a write.
  const shared = pre?.cb && pre?.gy && Date.now() - pre.cb.at < 60_000 ? pre : undefined
  // GUEST DETAILS ON THE BLOCKS are put right a few rooms a pass (labelBudget), so the first passes after they were
  // introduced do not rewrite every block in the hotel at once; and never for a room where they did not take (labelOff).
  const stNow = pre?.st || await linkSettings()
  const labels = !opts.protect && !stNow.labelOff.includes(room) && (!opts.labelBudget || opts.labelBudget.left > 0)
  const onlyLabels = (p: ReturnType<typeof plan>) => (p.relabelCb.length || p.relabelGy.length) && !p.addCb.length && !p.removeCb.length && !p.close.length && !p.open.length
  if (shared) {
    try {
      const R = await readRoom(room, from, to, shared), p = plan(R, from, to, opts.protect, labels)
      if (onlyLabels(p) && opts.labelBudget) opts.labelBudget.left--
      if (!describe(room, p).length) {
        // Nothing to write. A double booking is told to a person (once per night it starts on) and the room is left alone:
        // it used to take the lock and read both systems again on every pass, for every double-booked room.
        if (p.conflicts.length) await tellDouble(room, p.conflicts)
        return { room, did: [], conflicts: says(p), nights: R.nights, ms: Date.now() - t0, verified: true }
      }
    }
    catch { /* the room is read on its own below */ }
  }
  if (!(await lock(room))) { await setPending(room, 'busy: another run held the room for 20 seconds'); throw new Error(`Room ${room} is busy; it will be retried.`) }
  try {
    // Inside the lock the read is always fresh: what was read before the lock may be what the other run just changed.
    const R = await readRoom(room, from, to, base)
    const p = plan(R, from, to, opts.protect, labels)
    const did = describe(room, p), conflicts = says(p)
    if (p.conflicts.length) await tellDouble(room, p.conflicts)
    // THE CEILING, on anything that runs by itself: a run about to hold more than CLOSE_CAP nights on either side stops and asks a person.
    const closing = count(p.close), blocking = count(p.addCb) - p.removeCb.reduce((a, b) => a + (ms(b.end) - ms(b.start)) / DAY + 1, 0), releasing = p.removeCb.reduce((a, b) => a + (ms(b.end) - ms(b.start)) / DAY + 1, 0) - count(p.addCb) + count(p.open)
    if (!opts.person && (closing > CLOSE_CAP || blocking > CLOSE_CAP || releasing > CLOSE_CAP)) {
      const what = closing > CLOSE_CAP ? `close ${closing} nights of the Guesty calendar` : blocking > CLOSE_CAP ? `block ${blocking} more nights in Cloudbeds` : `release ${releasing} nights it was holding`
      await alert(`cap|${room}|${from}`, `Calendar link stopped: room ${room}`, `It was about to ${what} for room ${room}, more than the ${CLOSE_CAP} it may do by itself in one go. Nothing was written. If that is right (a newly linked room, a long hold), open Cloudbeds & feeds and press Refresh now; a person's Refresh has no ceiling.`)
      throw new Error(`Would ${what} (ceiling ${CLOSE_CAP}) — nothing was written.`)
    }
    const cbRoom = R.room.virtualId || R.room.physicalId!
    // Cloudbeds will not take two blocks on one night, so a block that has to shrink comes off first and what is still
    // held goes straight back on (about a second). If that second step fails the room is pending and retried.
    // EVERY WRITE IS TRIED. One that is refused (a night Cloudbeds will not take) used to stop the run there, leaving the
    // room's other nights unheld and its Guesty nights open. Now the rest still go through and the failures are raised at the end.
    const failed: string[] = []
    const each = async (label: string, f: () => Promise<unknown>) => { try { await attempt(label, f) } catch (e: any) { failed.push(String(e?.message || e).slice(0, 200)) } }
    for (const b of p.removeCb) await each(`Cloudbeds unblock ${room} ${b.start}→${b.end}`, () => cbUnblock(b.id))
    for (const [a, b, reason] of p.addCb) await each(`Cloudbeds block ${room} ${a}→${b}`, () => cbBlockRoom(cbRoom, a, b, reason))
    for (const [a, b, text] of p.close) await each(`Guesty close ${room} ${a}→${b}`, () => gyBlock(R.room.listingId, a, b, text))
    for (const [a, b] of p.open) await each(`Guesty open ${room} ${a}→${b}`, () => gyOpen(R.room.listingId, a, b))
    // Guest details on blocks that are staying: the words change, the nights stay held. A label that will not go on
    // is not a failure of the link, so it never leaves the room pending; it is noted and the room is left as it is.
    const unlabelled: string[] = []
    const label = async (what: string, f: () => Promise<unknown>) => { try { await attempt(what, f) } catch (e: any) { unlabelled.push(String(e?.message || e).slice(0, 160)) } }
    for (const x of p.relabelCb) await label(`Cloudbeds label ${room} ${x.block.start}→${x.block.end}`, () => cbRelabel(x.block, cbRoom, x.reason))
    for (const [a, b, text] of p.relabelGy) await label(`Guesty label ${room} ${a}→${b}`, () => gyBlock(R.room.listingId, a, b, text))
    let nights = R.nights, verified = true
    if (failed.length) {
      await note(room, [...did, `${failed.length} OF THESE REFUSED: ${failed.join(' | ')}`].join(' · '), by)
      throw new Error(failed.join(' | ').slice(0, 230))
    }
    if (did.length) {
      // READ IT BACK. What was written has to be there; if the rule would still do something, it did not take.
      const after = await readRoom(room, from, to, base), left = plan(after, from, to, opts.protect, labels)
      nights = after.nights
      verified = !left.addCb.length && !left.removeCb.length && !left.close.length && !left.open.length
      // A label that was written and still reads as wrong would be written again on every pass, for ever. It is
      // tried once; if it did not take, guest details are switched off for this room and a person is told.
      if ((p.relabelCb.length || p.relabelGy.length) && (unlabelled.length || left.relabelCb.length || left.relabelGy.length)) {
        await patch(c => ({ labelOff: Array.from(new Set([...c.labelOff, room])) })).catch(() => null)
        await note(room, `Guest details did not go on for this room and are switched off for it${unlabelled.length ? ': ' + unlabelled.join(' | ') : ' (written, but they read back differently)'}. The blocks themselves are in place.`, by)
        await alert(`label|${room}`, `Calendar link: guest details did not go on for room ${room}`, `The link tried to write the guest's details on room ${room}'s blocks and they did not take. The blocks are in place and the calendars match; only the words are missing.`)
      }
      await note(room, [...did, ...conflicts.map(c => 'DOUBLE BOOKING ' + c), verified ? '' : 'NOT CONFIRMED on read-back'].filter(Boolean).join(' · '), by)
      if (!verified) { await alert(`verify|${room}|${new Date().toISOString().slice(0, 13)}`, `Calendar link: room ${room} did not confirm`, `A change was written for room ${room} but reading it back did not show it. It is being retried; check the room in both systems.`); throw new Error('Written, but the read-back did not show it.') }
    }
    await setPendingIf(room)
    return { room, did, conflicts, nights, ms: Date.now() - t0, verified }
  } catch (e: any) {
    await setPending(room, String(e?.message || e))
    throw e
  } finally { await unlock(room) }
}
/** Clear a room's pending mark only if it has one (saves a write on every clean run). */
async function setPendingIf(room: string) { const st = await linkSettings(); if (st.pending[room]) await setPending(room, null) }
function describe(room: string, p: ReturnType<typeof plan>): string[] {
  return [
    ...p.addCb.map(([a, b]) => `Cloudbeds: blocked room ${room} ${a} → ${b} (held in Guesty)`), ...p.removeCb.map(b => `Cloudbeds: removed block ${b.start} → ${b.end}`),
    ...p.close.map(([a, b]) => `Guesty: closed ${a} → ${b} (held in Cloudbeds)`), ...p.open.map(([a, b]) => `Guesty: opened ${a} → ${b}`),
    ...p.relabelCb.map(x => `Cloudbeds: guest details put on the block ${x.block.start} → ${x.block.end}`), ...p.relabelGy.map(([a, b]) => `Guesty: guest details put on ${a} → ${b}`),
  ]
}

/**
 * ONE PASS OVER THE LINKED ROOMS AT A TIME, whoever asks (the Cloudbeds trigger, the sync that follows every Cloudbeds
 * message, the half-hourly safety net, Refresh). With all 53 rooms linked several of these ran at once: each read both
 * systems for the whole year, rooms were written by two runs at the same moment (which left odd blocks behind that the
 * next pass took off and put back), and Cloudbeds and Guesty stopped answering (2026-12-03). A caller that finds a
 * pass running leaves a note ("look again") and goes; the running pass is followed by one more.
 */
const PASS = `${KEY}_cbpass`, AGAIN = `${KEY}_cbpass_again`
const stamp = () => new Date().toISOString()
const passRow = (key: string) => ({ key, value: JSON.stringify({ at: stamp() }), updated_by: 'calendar-link', updated_at: stamp() })
async function takePass(): Promise<boolean> {
  const db = supabaseAdmin()
  if (!(await db.from('app_settings').insert(passRow(PASS))).error) return true
  // A pass that died without letting go is taken over after four minutes.
  const { data } = await db.from('app_settings').delete().eq('key', PASS).lt('updated_at', new Date(Date.now() - 240_000).toISOString()).select('key')
  return !!data?.length && !(await db.from('app_settings').insert(passRow(PASS))).error
}
const dropPass = () => supabaseAdmin().from('app_settings').delete().eq('key', PASS).then(() => null, () => null)
const askAgain = () => supabaseAdmin().from('app_settings').upsert(passRow(AGAIN), { onConflict: 'key' }).then(() => null, () => null)
/** Was "look again" left while a pass ran? Reading it clears it. */
async function wantedAgain(): Promise<boolean> {
  const { data } = await supabaseAdmin().from('app_settings').delete().eq('key', AGAIN).select('key').then(r => r, () => ({ data: null as any }))
  return !!data?.length
}

/**
 * The safety net (the Garden sync) runs a pass at most every 25 minutes. The sync itself now follows every Cloudbeds
 * message, as often as once a minute, and the trigger already runs its own pass for each of those.
 */
export async function safetyNetDue(): Promise<boolean> {
  const key = `${KEY}_net`, db = supabaseAdmin()
  const { data } = await db.from('app_settings').select('updated_at').eq('key', key).maybeSingle().then(r => r, () => ({ data: null as any }))
  if (data?.updated_at && Date.now() - Date.parse(data.updated_at) < 25 * 60_000) return false
  await db.from('app_settings').upsert(passRow(key), { onConflict: 'key' }).then(() => null, () => null)
  return true
}

/**
 * THE SAFETY NET, ON ITS OWN CLOCK: a whole pass and the audit, each at most every 25 minutes, called from the
 * five-minute reservations job. They used to run only at the very end of the hotel's sync; when that sync ran long it
 * was cut off before it got to them, and for two days (2026-12-05 to 12-07) no safety-net pass and no audit ran at
 * all, with nothing to say so.
 */
export async function safetyNet(): Promise<{ pass?: { rooms: number; did: number; errors: string[]; skipped?: boolean }; audited?: boolean }> {
  const st = await linkSettings(); if (!st.rooms.length) return {}
  const out: { pass?: { rooms: number; did: number; errors: string[]; skipped?: boolean }; audited?: boolean } = {}
  if (await safetyNetDue()) { const r = await reconcileLinked('safety net'); out.pass = { rooms: r.rooms, did: r.did.length, errors: r.errors.slice(0, 5), skipped: r.skipped } }
  const a = (await linkSettings()).audit
  if (!a || Date.now() - Date.parse(a.at) > 25 * 60_000) { await auditAll(); out.audited = true }
  return out
}

/**
 * Every linked room over [from, to] — the Refresh button, the half-hourly safety net and the Cloudbeds trigger.
 * Both systems are read ONCE for all the rooms; a room that read shows in step is done there and then. Only a room
 * with something to write takes its lock and reads again for itself.
 *
 * If either shared read fails, the pass stops there. It used to let every room read both systems for itself, which
 * is 53 whole-year reads at the very moment Cloudbeds or Guesty was already refusing to answer.
 */
export async function reconcileLinked(by: string, days = HORIZON_DAYS, window?: { from: string; to: string }, opts: RunOpts = {}): Promise<{ rooms: number; did: string[]; conflicts: string[]; errors: string[]; skipped?: boolean }> {
  const st = await linkSettings(), from = window?.from || todayET(), to = window?.to || iso(ms(from) + days * DAY)
  const did: string[] = [], conflicts: string[] = [], errors: string[] = []
  if (!st.rooms.length) return { rooms: 0, did, conflicts, errors }
  if (!(await takePass())) { await askAgain(); return { rooms: st.rooms.length, did, conflicts, errors, skipped: true } }
  try {
    const map = await roomMap()
    // A whole-year pass that was asked to "look again" while it ran goes round again before letting go (twice at most).
    const budget = { left: 8 }   // rooms a pass that may have guest details put on blocks already in place
    for (let round = 0; round < 3; round++) {
      if (round) { did.length = 0; conflicts.length = 0; errors.length = 0 }
      const [cb, gy] = await Promise.all([readCloudbeds(from, to, opts.protect ? 35 : undefined), readGuesty(st.rooms.map(r => map[r]?.listingId).filter(Boolean) as string[], from, to)])
      for (let i = 0; i < st.rooms.length; i += 2) {
        await Promise.all(st.rooms.slice(i, i + 2).map(async room => {
          try { const r = await reconcileRoom(room, from, to, by, false, { map, st, cb, gy }, { ...opts, labelBudget: budget }); did.push(...r.did.map(x => `${room}: ${x}`)); conflicts.push(...r.conflicts.map(x => `${room}: ${x}`)) }
          catch (e: any) { errors.push(`${room}: ${String(e?.message || e).slice(0, 160)}`) }
        }))
      }
      if (window || !(await wantedAgain())) break
    }
    if (!window && !errors.length) await slackSeeded()
  } catch (e: any) { errors.push(`Could not read both systems, so nothing was changed: ${String(e?.message || e).slice(0, 160)}`) }
  finally { await dropPass() }
  return { rooms: st.rooms.length, did, conflicts, errors }
}
/** Rooms a run failed on, tried again (every five minutes). After six failures a person is told. */
export async function retryPending(): Promise<{ tried: number; cleared: number }> {
  const st = await linkSettings(), rooms = Object.keys(st.pending).filter(r => st.rooms.includes(r))
  let cleared = 0
  const from = todayET(), to = iso(ms(from) + HORIZON_DAYS * DAY)
  for (const room of rooms) {
    try { await reconcileRoom(room, from, to, 'retry'); cleared++ }
    catch { const p = (await linkSettings()).pending[room]; if (p && p.tries >= 6) await alert(`stuck|${room}|${p.since}`, `Calendar link: room ${room} is not syncing`, `Room ${room} has failed ${p.tries} times since ${p.since}. Last error: ${p.error}. Until it clears, check the room's calendar in both Guesty and Cloudbeds by hand.`) }
  }
  return { tried: rooms.length, cleared }
}

/** The nights a message names, checked and padded a day each side. Anything odd → null, and the whole year is done instead. */
const hintWindow = (h?: { from?: string; to?: string } | null): { from: string; to: string } | null => {
  try {
    const t = todayET(), a = s(h?.from), b = s(h?.to)
    if (!D.test(a) || !D.test(b) || !Number.isFinite(ms(a)) || !Number.isFinite(ms(b)) || iso(ms(a)) !== a || iso(ms(b)) !== b) return null
    if (b < a || (ms(b) - ms(a)) / DAY > 370 || b < t) return null
    const from = iso(Math.max(ms(t), ms(a) - DAY)), to = iso(Math.min(ms(t) + HORIZON_DAYS * DAY, ms(b) + DAY))
    return to < from ? null : { from, to }
  } catch { return null }
}
/**
 * THE GUESTY TRIGGER. A booking or a calendar change on a listing: the nights named in the message are protected at
 * once (blocks added, never released), and `rest` (the whole year, which also releases what is no longer held) is
 * handed back for the caller to finish after it has answered Guesty. A message that does not say which listing it is
 * about is not dropped: every linked room is checked.
 */
export async function onGuestyEvent(listingId: string, hint?: { from?: string; to?: string } | null): Promise<{ room: string | null; fast?: string[]; rest?: () => Promise<unknown> }> {
  const st = await linkSettings(); if (!st.rooms.length) return { room: null }
  if (!listingId) return { room: 'all linked rooms', rest: () => reconcileLinked('guesty trigger').catch(() => null) }
  const map = await roomMap(), hit = Object.values(map).find(r => r.listingId === listingId)
  if (!hit || !st.rooms.includes(hit.room)) return { room: null }
  const from = todayET(), to = iso(ms(from) + HORIZON_DAYS * DAY), w = hintWindow(hint)
  const full = () => reconcileRoom(hit.room, from, to, 'guesty trigger', false, { map, st }).catch(() => null)
  if (!w) { await full(); return { room: hit.room } }
  let fast: string[] = []
  try { fast = (await reconcileRoom(hit.room, w.from, w.to, 'guesty trigger', false, { map, st }, { protect: true })).did } catch { /* marked pending; the full pass and the retry follow */ }
  return { room: hit.room, fast, rest: full }
}
/**
 * THE CLOUDBEDS TRIGGER. Its messages do not name the room reliably, so every linked room is checked: the named
 * nights first (protect only), then the year. Every block the link writes in Cloudbeds comes back here as a message;
 * reconcileLinked runs one pass at a time, so those only ask the running pass to go round once more.
 */
export async function onCloudbedsEvent(hint?: { from?: string; to?: string } | null): Promise<number> {
  const st = await linkSettings(); if (!st.rooms.length) return 0
  const w = hintWindow(hint)
  if (w) { const r = await reconcileLinked('cloudbeds trigger', HORIZON_DAYS, w, { protect: true }).catch(() => null); if (r?.skipped) return 0 }
  await reconcileLinked('cloudbeds trigger').catch(() => null)
  return st.rooms.length
}

/**
 * THE AUDIT (Jon: "have Adam audit this"). Every Botanica room, the next `days` nights, both systems read live and
 * NOTHING written: nights with a guest on both sides, nights one side has sold that the other still offers, and
 * linked rooms where the rule would still change something. Kept on the settings row for Adam and the page.
 */
export async function auditAll(days = 120): Promise<Audit> {
  const t0 = Date.now(), from = todayET(), to = iso(ms(from) + days * DAY)
  const items: AuditItem[] = [], errors: string[] = [], counts: Record<string, number> = { double: 0, guesty_open: 0, cloudbeds_open: 0, drift: 0, same_guest: 0 }
  let rooms = 0
  try {
    const [map, st] = await Promise.all([roomMap(), linkSettings()])
    const list = Object.values(map).filter(r => r.virtualId || r.physicalId)
    const [cb, gy] = await Promise.all([readCloudbeds(from, to), readGuesty(list.map(r => r.listingId), from, to)])
    for (const r of list) {
      try {
        const R = await readRoom(r.room, from, to, { cb, gy, map, st }); rooms++
        const linked = st.rooms.includes(r.room)
        const add = (kind: AuditItem['kind'], dates: string[], detail: string) => { for (const [a, b] of runs(dates)) { counts[kind] += (ms(b) - ms(a)) / DAY + 1; items.push({ room: r.room, from: a, to: b, kind, detail }) } }
        // A double names both bookings (channel, first name, code, stay; never a surname or phone) so the email and the page say who is in the way.
        const dbl = R.nights.filter(n => both(n) && !sameGuest(n))
        const uniq = (ps: (Party | undefined)[]) => { const m = new Map<string, Party>(); for (const p of ps) if (p) m.set(p.code + '|' + p.checkIn, p); return Array.from(m.values()) }
        for (const [a, b] of runs(dbl.map(n => n.date))) {
          const inRun = dbl.filter(n => n.date >= a && n.date <= b), gp = uniq(inRun.map(n => n.gParty)), cp = uniq(inRun.map(n => n.cParty))
          counts.double += (ms(b) - ms(a)) / DAY + 1
          items.push({ room: r.room, from: a, to: b, kind: 'double', detail: `a guest on both sides. Guesty: ${gp.map(partyText).join(' | ') || 'a booking'}. Cloudbeds: ${cp.map(partyText).join(' | ') || 'a booking'}`, guesty: gp, cloudbeds: cp })
        }
        // Shown, never alerted on: the same booking held in both systems (ported, or booked through Cloudbeds' channel manager).
        add('same_guest', R.nights.filter(n => both(n) && sameGuest(n)).map(n => n.date), 'the same booking in both systems (codes match)')
        // Sold or held on one side, still on sale on the other. For a linked room that is drift; for an unlinked one it is the exposure the link exists to close.
        add(linked ? 'drift' : 'guesty_open', R.nights.filter(n => cHolds(n) && n.guesty === 'free').map(n => n.date), 'held in Cloudbeds, still open in Guesty')
        add(linked ? 'drift' : 'cloudbeds_open', R.nights.filter(n => gHolds(n) && n.cloudbeds === 'free').map(n => n.date), 'held in Guesty, nothing blocking it in Cloudbeds')
      } catch (e: any) { errors.push(`${r.room}: ${String(e?.message || e).slice(0, 120)}`) }
    }
    const linkedBad = items.filter(x => st.rooms.includes(x.room) && (x.kind === 'double' || x.kind === 'drift'))
    if (linkedBad.length) await alert(`audit|${linkedBad[0].room}|${linkedBad[0].from}|${linkedBad[0].kind}`, `Calendar link audit: ${linkedBad.length} problem${linkedBad.length === 1 ? '' : 's'} on linked rooms`, linkedBad.slice(0, 6).map(x => `Room ${x.room} ${x.from}${x.to !== x.from ? ' → ' + x.to : ''}: ${x.detail}`).join('. ') + '.')
  } catch (e: any) { errors.push(String(e?.message || e).slice(0, 200)) }
  const order = { double: 0, drift: 1, guesty_open: 2, cloudbeds_open: 3, same_guest: 4 } as Record<string, number>
  const audit: Audit = { at: new Date().toISOString(), rooms, nights: days, ok: !errors.length && !counts.double && !counts.drift, counts, items: items.sort((a, b) => order[a.kind] - order[b.kind] || a.from.localeCompare(b.from)).slice(0, 80), errors: errors.slice(0, 10), ms: Date.now() - t0 }
  await patch(() => ({ audit })).catch(() => null)
  // NEW REAL DOUBLES WITHIN 60 DAYS ARE EMAILED (Adam / Jon, 2026-12-09), once each, only while garden_double_mail.on.
  if (!errors.length) { try { const { mailNewDoubles } = await import('./double-mail'); await mailNewDoubles(items.filter(x => x.kind === 'double')) } catch { /* the audit never fails on the email */ } }
  return audit
}

const GY_EVENTS = ['reservation.new', 'reservation.updated', 'listing.calendar.updated']
/** Where the two "tell me at once" connections stand. */
export async function notificationState(): Promise<{ guesty: { connected: boolean; bookings: boolean; lastEventAt: string | null }; cloudbeds: { subscribed: boolean; lastEventAt: string | null } }> {
  const { getSetting } = await import('../app-settings')
  const [g, c] = await Promise.all([getSetting<any>('guesty_webhook', null).catch(() => null), getSetting<any>('garden_cb_webhook', null).catch(() => null)])
  return { guesty: { connected: !!g?.subscriptionId, bookings: !!g?.linkEvents, lastEventAt: g?.lastEventAt || null }, cloudbeds: { subscribed: !!c?.subscribedAt || !!c?.lastEventAt, lastEventAt: c?.lastEventAt || null } }
}
/** Add booking and calendar events to Lighthouse's existing Guesty subscription (it carries guest messages today). */
export async function enableGuestyEvents(by: string): Promise<{ events: string[] }> {
  const { listGuestyWebhooks } = await import('../guesty-webhooks')
  const cur = await getSettingFresh<any>('guesty_webhook', null)
  if (!cur?.subscriptionId || !cur?.url) throw new Error('Guesty notifications are not connected yet (Inbox → Connect sources).')
  const sub = (await listGuestyWebhooks()).find(w => w.id === cur.subscriptionId)
  if (!sub) throw new Error('Lighthouse\'s Guesty subscription was not found in Guesty.')
  // GUESTY V3 (2026-12-16): with `guesty_v3.webhooks` on, the v2 booking events are ADDED beside the legacy ones
  // (the handler reads both shapes). Guesty: update the existing subscription, never delete and recreate it.
  const v3 = await import('../guesty-v3').then(m => m.v3Switches(true)).catch(() => null)
  const { V2_RESERVATION_EVENTS } = await import('../guesty-v3-rules')
  const events = Array.from(new Set([...sub.events, ...GY_EVENTS, ...(v3?.webhooks ? V2_RESERVATION_EVENTS : [])]))
  await guestyWrite('/webhooks/' + encodeURIComponent(sub.id), { url: sub.url, events }, 'PUT')
  await setSetting('guesty_webhook', { ...cur, linkEvents: true, linkEventsAt: new Date().toISOString(), linkEventsBy: by }, by)
  return { events }
}
