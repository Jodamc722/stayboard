// One Cloudbeds or Guesty reservation as a SegStay (lib/garden/segments): pure, so the plain-node tests load it.
// The channel rule, the cutover and the matching are lib/garden/botanica-rule.
import { isBotanicaSource, guestyUntil, heldInCloudbeds, codeKey, nameKey, rateMissing, grossRent } from './botanica-rule'
import { bookedInCloudbeds, bookedInGuesty } from './booking-window'
import type { SegStay, StayPart, Segment } from './segments'

const s = (v: any) => (v == null ? '' : String(v))
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
/** Stays touching [from, to] (cancelled included, by status), each split into rooms with a segment. */
const nightsOf = (ci: string, co: string, n: any) => Math.max(1, num(n) || Math.round((Date.parse(co) - Date.parse(ci)) / 86400000))
/**
 * One Cloudbeds reservation as a stay, cut by room. BY CHANNEL (Jon, 2026-12-21, replaces "always the Garden's"):
 * an Airbnb booking is Botanica's, everything else (HotelTonight included) is the Garden's.
 * Botanica money is on the Botanica basis: room revenue + the fee Cloudbeds adds (the cleaning fee; Airbnb remits
 * the tax), the same thing as Guesty's accommodation + cleaning. The Garden's stays as it was: room revenue alone.
 */
/** `payout: true` keeps Botanica on Airbnb's payout (the Pacer email's basis until Jon decides; Adam 12-30). */
export function fromCb(r: any, _botanica?: Set<string>, opts: { payout?: boolean } = {}): SegStay | null {
  const ci = s(r.check_in).slice(0, 10), co = s(r.check_out).slice(0, 10)
  if (!ci || !co) return null
  const names: string[] = Array.isArray(r.room_names) ? r.room_names.map(s).filter(Boolean) : []
  const net = r.room_revenue != null && Number.isFinite(Number(r.room_revenue)) ? Number(r.room_revenue) : null
  const paid = net != null ? net : num(r.total)
  // Beyond rooms and taxes: only knowable once Cloudbeds' breakdown has been read for the reservation.
  const other = net != null && r.taxes_fees != null ? Math.max(0, Math.round((num(r.total) - net - num(r.taxes_fees)) * 100) / 100) : 0
  const seg: Segment = isBotanicaSource(r.source) ? 'botanica' : 'garden'
  const fees = seg === 'botanica' && net != null ? Math.round(num(r.taxes_fees) * 100) / 100 : 0
  const missing = seg === 'botanica' && net != null && rateMissing(net, nightsOf(ci, co, r.nights))
  // GROSS (Jon 12-30, card "Yes, show gross (labelled est.)"): Cloudbeds' Airbnb amounts are Airbnb's payout after its
  // host-only fee, so Botanica is grossed up: (rent + fees) ÷ (1 − fee), the whole add-back on rent, cleaning unchanged.
  // Rate-missing stays are left as they are (they are excluded anyway). Guesty's pre-cutover path is already gross.
  const rent = seg === 'botanica' && !missing && !opts.payout ? grossRent(paid, fees) : paid
  const total = rent + fees
  const k = Math.max(1, names.length)
  let parts: StayPart[] = names.length ? names.map(nm => ({ room: nm, segment: seg, total: total / k, rent: rent / k, fees: fees / k, other: other / k })) : [{ room: '', segment: seg, total, rent, fees, other }]
  // ROOM BY ROOM, EACH ON ITS OWN NIGHTS (2026-11-25, checked against the GM's Cloudbeds occupancy report: counting
  // every room for the whole booking read 20 room nights high over 15 days; this matches it to the room). Cloudbeds
  // gives each room line its own check-in and check-out. The money is shared by each line's nights.
  const D10 = /^\d{4}-\d{2}-\d{2}$/
  const lines = (Array.isArray(r.lines) ? r.lines : []).filter((e: any) => !/cancel|no_show/i.test(s(e?.roomStatus))).map((e: any) => ({ room: s(e?.roomName), a: s(e?.roomCheckIn).slice(0, 10) || ci, b: s(e?.roomCheckOut).slice(0, 10) || co })).filter((e: any) => D10.test(e.a) && D10.test(e.b) && e.b > e.a)
  if (lines.length) {
    const ln = lines.map((e: any) => Math.round((Date.parse(e.b) - Date.parse(e.a)) / 86400000)), sum = ln.reduce((a: number, b: number) => a + b, 0) || 1
    parts = lines.map((e: any, i: number) => ({ room: e.room, segment: seg, total: total * ln[i] / sum, rent: rent * ln[i] / sum, fees: fees * ln[i] / sum, other: other * ln[i] / sum, ...(e.a !== ci || e.b !== co ? { from: e.a, to: e.b } : {}) }))
  }
  return { id: s(r.id), origin: 'cloudbeds', status: s(r.status), guest: r.guest_name || null, checkIn: ci, checkOut: co, nights: nightsOf(ci, co, r.nights), source: r.source || null, bookedAt: r.booked_at || null, booked: bookedInCloudbeds(r, r.guesty), balance: r.balance != null ? num(r.balance) : null, total, rent, fees, other, parts, basis: net != null ? 'room' : 'gross', ...(missing ? { rateMissing: true } : {}) }
}
/** What Cloudbeds holds, for matching Guesty stays against it: channel codes and guest + check-in keys. */
export type CbHeld = { codes: Set<string>; names: Set<string> }
export const emptyHeld = (): CbHeld => ({ codes: new Set(), names: new Set() })
export function holdCb(held: CbHeld, r: any) { const c = codeKey(r.tpi); if (c) held.codes.add(c); held.names.add(nameKey(r.guest_name, s(r.check_in).slice(0, 10))) }
/** One Guesty Botanica reservation as a stay: AIRBNB ONLY, NIGHTS BEFORE THE CUTOVER ONLY (lib/garden/botanica-rule).
 *  null when Cloudbeds already holds it (by confirmation code, then guest + check-in), it is another channel, every
 *  night is after the cutover, or it is not a booking. A stay crossing the cutover keeps its nights before it, with
 *  their share of the money. */
export function fromGy(r: any, listingRoom: Record<string, string>, held: CbHeld): SegStay | null {
  const ci = s(r.check_in).slice(0, 10), co = s(r.check_out).slice(0, 10)
  if (!ci || !co) return null
  if (!isBotanicaSource(r.source)) return null
  const until = guestyUntil(ci, co); if (!until) return null
  if (heldInCloudbeds({ code: r.confirmation_code, guest: r.guest_name, checkIn: ci }, held)) return null
  const st = s(r.status).toLowerCase()
  const status = /cancel|declin|expired|closed/.test(st) ? 'canceled' : st === 'checked_in' || st === 'checked_out' ? st : /confirm|reserv/.test(st) ? 'confirmed' : 'other'
  if (status === 'other') return null   // inquiries and unconfirmed holds are not bookings
  // The Botanica deal: the owner keeps cleaning, so a stay's revenue is accommodation + cleaning.
  const rent = Math.round(num(r.accom) * 100) / 100, fees = Math.round(num(r.clean) * 100) / 100
  const other = Math.round((Array.isArray(r.items) ? r.items : []).reduce((a: number, it: any) => a + (/park/i.test(s(it?.title)) ? num(it?.amount) : 0), 0) * 100) / 100
  const total = Math.round((rent + fees) * 100) / 100
  const nights = nightsOf(ci, co, r.nights)
  if (until !== co) {
    // Crossing the cutover: only the nights before it, with their share of the money.
    const k = Math.max(0, Math.min(nights, Math.round((Date.parse(until) - Date.parse(ci)) / 86400000))) / nights
    const sh = (x: number) => Math.round(x * k * 100) / 100
    const T = sh(total), R = sh(rent), F = sh(fees), O = sh(other)
    return { id: 'gy:' + s(r.id), origin: 'guesty', status, guest: r.guest_name || null, checkIn: ci, checkOut: until, nights: Math.max(1, Math.round(nights * k)), source: r.source || null, bookedAt: r.created_at || null, booked: bookedInGuesty(r), balance: r.balance != null ? num(r.balance) : null, total: T, rent: R, fees: F, other: O, basis: 'room', parts: [{ room: listingRoom[s(r.listing_id)] || '', segment: 'botanica', total: T, rent: R, fees: F, other: O }] }
  }
  return { id: 'gy:' + s(r.id), origin: 'guesty', status, guest: r.guest_name || null, checkIn: ci, checkOut: co, nights, source: r.source || null, bookedAt: r.created_at || null, booked: bookedInGuesty(r), balance: r.balance != null ? num(r.balance) : null, total, rent, fees, other, basis: 'room', parts: [{ room: listingRoom[s(r.listing_id)] || '', segment: 'botanica', total, rent, fees, other }] }
}

