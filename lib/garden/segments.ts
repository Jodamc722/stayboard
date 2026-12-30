// GARDEN vs BOTANICA vs THE WHOLE PROPERTY (Jon, 2026-11-23: "make sure we can separate Botanica units
// vs Garden and whole data").
//
// One property, two businesses on it:
//   Botanica   the rooms Stay Hospitality sells as "Botanica" through Guesty — today the 1000s, the
//              2000s and the 6000s (53 rooms). The list is not typed in here: a room is Botanica when a
//              live Guesty listing named Botanica carries its room number, so it follows Guesty.
//   Garden     every other physical room (the hotel's own, sold through Cloudbeds).
//   Whole      both.
// A STAY IS PLACED BY ITS CHANNEL (Jon, 2026-12-21: "Botanica is Airbnb"; lib/garden/botanica-rule): an Airbnb
// booking is Botanica's, HotelTonight and every other channel is the Garden's, whatever room it sits in. Guesty is
// read only for Airbnb nights before the Cloudbeds cutover (Dec 8 2026). Botanica has no inventory of its own (Jon
// 20:40Z: one hotel, split by source): every side divides by the hotel's rooms, so the two shares add up to the hotel.
// A room's `segment` below only says it was a Botanica listing in Guesty (a label for the by-room table).
//
// loadStays() is the one reader for reporting: Cloudbeds reservations + the Guesty Botanica stays
// Cloudbeds does not hold, each cut into per-room parts with a segment. Guesty units are matched to
// Cloudbeds rooms by number, so a room is never counted twice (it was, 2026-11-11 → 11-23: the Guesty
// units were added on top of the 155 and occupancy read low).
import 'server-only'
import { supabaseAdmin } from '../supabase-admin'
import { pageRows } from '../db-page'
import { botanicaListings } from './guesty-bridge'
import { hotelKeptRooms } from './botanica-active'
import { codeKey, nameKey } from './botanica-rule'
import { fromCb, fromGy, holdCb, emptyHeld, type CbHeld } from './segment-stays'
import { maybePorted, type Booked } from './booking-window'
export { fromCb, fromGy, holdCb, emptyHeld, type CbHeld }

export type Segment = 'garden' | 'botanica'
export type Scope = 'all' | Segment
export type SegRoom = { id: string; name: string; type: string; segment: Segment; blocked: boolean; wing: string }
// RENT AND FEE INCOME (the revenue team, 2026-11-23: "can we get fee income added to this report … fees
// accounted for an additional +26.1% of revenue on top of rent"). Every stay carries both:
//   rent   Cloudbeds: the room subtotal before taxes and fees · Guesty: accommodation as the guest paid it
//   fees   the CLEANING fee (Guesty fareCleaning). Cloudbeds does not itemise one: its rate already carries it.
//   other  PARKING (Guesty invoice lines titled Parking) and, in Cloudbeds, what is on the reservation beyond
//          rooms and taxes (add-on items).
// Jon, 2026-11-23: "parking and cleaning is rev but cleaning is part of ADR … parking separate … rev fee
// leave out". So `total` — what revenue, ADR and RevPAR add up — is rent + cleaning (or rent alone on "rent
// only"); parking and add-ons are revenue shown on their own line, never in ADR; Guesty's revenue fee,
// service, marketing and the other pass-through lines are not counted anywhere.
// `from`/`to` are a room's OWN nights when they differ from the booking's (a room move, a second room for part of the
// stay): Cloudbeds counts a room only on the nights it is held, and so does everything here (roomsOn / roomNights).
export type StayPart = { room: string; segment: Segment; total: number; rent: number; fees: number; other: number; from?: string; to?: string }
type Dated = { checkIn: string; checkOut: string; parts: StayPart[] }
const _ms = (d: string) => Date.parse(d + 'T00:00:00Z'), _iso = (t: number) => new Date(t).toISOString().slice(0, 10)
/** How many of a stay's rooms are held on the night `t` (ms, UTC midnight). */
export function roomsOn(x: Dated, t: number): number { const d = _iso(t); let n = 0; for (const p of x.parts) if ((p.from || x.checkIn) <= d && d < (p.to || x.checkOut)) n++; return n }
/** A stay's room nights inside [lo, hi) — each room on its own nights. */
export function roomNights(x: Dated, lo: number, hi: number): number { let n = 0; for (const p of x.parts) n += partNights(x, p, lo, hi); return n }
/** One room's nights inside [lo, hi). */
export function partNights(x: Dated, p: StayPart, lo: number, hi: number): number { return Math.max(0, Math.round((Math.min(hi, _ms(p.to || x.checkOut)) - Math.max(lo, _ms(p.from || x.checkIn))) / 86400000)) }
export type SegStay = {
  id: string; origin: 'cloudbeds' | 'guesty'; status: string; guest: string | null; checkIn: string; checkOut: string; nights: number
  source: string | null; bookedAt: string | null; balance: number | null; total: number; rent: number; fees: number; other: number; parts: StayPart[]
  /** When it was really booked, New York time, and how far ahead (lib/garden/booking-window): `bookedAt` is each system's raw stamp. */
  booked: Booked
  /** What `total` is: 'room' = room revenue before taxes and fees, 'gross' = Cloudbeds' reservation total (taxes and fees in it). */
  basis: 'room' | 'gross'
  /** A Cloudbeds stay with about $0 room revenue (lib/garden/botanica-rule rateMissing): its nights count, its $0 is never averaged into ADR. */
  rateMissing?: boolean
}
/** FILTERS (Jon, 2026-11-23: "make sure we have filter options always, for any report"). Every field
 *  optional; an empty filter changes nothing. Channel names are the grouped ones (lib/garden/revenue
 *  channelName). los = nights of the whole stay; lead = days between booking and arrival. */
export type StayFilter = { rentOnly?: boolean; channels?: string[]; types?: string[]; wings?: string[]; losMin?: number; losMax?: number; leadMin?: number; leadMax?: number; origin?: 'cloudbeds' | 'guesty' }
export const filterActive = (f?: StayFilter | null) => !!f && !!(f.rentOnly || (f.channels && f.channels.length) || (f.types && f.types.length) || (f.wings && f.wings.length) || f.losMin != null || f.losMax != null || f.leadMin != null || f.leadMax != null || f.origin)
const D = /^\d{1,4}$/
/** Read a filter from a query string: ch, rt, wing (| separated), los and lead ("min-max", either side blank), origin. */
export function parseFilter(sp: { get(k: string): string | null }): StayFilter {
  const list = (k: string) => (sp.get(k) || '').split('|').map(x => x.trim()).filter(Boolean).slice(0, 60)
  const range = (k: string): [number | undefined, number | undefined] => { const m = (sp.get(k) || '').split('-'); const a = D.test(m[0] || '') ? Number(m[0]) : undefined, b = D.test(m[1] || '') ? Number(m[1]) : undefined; return [a, b] }
  const [losMin, losMax] = range('los'), [leadMin, leadMax] = range('lead')
  const o = sp.get('origin')
  const f: StayFilter = {}
  if (list('ch').length) f.channels = list('ch'); if (list('rt').length) f.types = list('rt'); if (list('wing').length) f.wings = list('wing')
  if (losMin != null) f.losMin = losMin; if (losMax != null) f.losMax = losMax; if (leadMin != null) f.leadMin = leadMin; if (leadMax != null) f.leadMax = leadMax
  if (o === 'cloudbeds' || o === 'guesty') f.origin = o
  if (sp.get('rev') === 'rent') f.rentOnly = true
  return f
}
/** Days between the booking and the arrival, the one figure every report uses (lib/garden/booking-window). */
export const leadDays = (st: { booked: Booked }): number | null => st.booked.lead
const s = (v: any) => (v == null ? '' : String(v))
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export const roomNumber = (name: string) => (s(name).match(/\b(\d{3,4})\b/) || [])[1] || ''
export const wingOf = (name: string) => { const d = s(name).replace(/\D/g, ''); return d.length >= 4 ? d[0] + '000s' : d.length === 3 ? d[0] + '00s' : 'Other' }
/** The hotel's SELLABLE rooms: every room less the ones blocked in Cloudbeds (Jon 2026-12-21: occupancy = nights sold ÷
 *  (155 − blocked) × days). Every side divides by these, so Botanica + Garden = the hotel. */
export const sellableRooms = (rooms: SegRoom[]) => rooms.filter(r => !r.blocked).length
export const SEGMENT_LABEL: Record<Scope, string> = { all: 'Whole property', garden: 'Garden', botanica: 'Botanica' }

/** Every physical room with its segment. */
export async function segmentRooms(): Promise<{ rooms: SegRoom[]; botanica: Set<string>; listingRoom: Record<string, string> }> {
  const db = supabaseAdmin()
  const [{ data }, units, kept] = await Promise.all([
    db.from('garden_rooms').select('id,name,room_type,blocked,status,rt:raw->>roomTypeName').or('raw->>isVirtual.is.null,raw->>isVirtual.eq.false').order('name'),
    botanicaListings({ history: true }).catch(() => []),
    hotelKeptRooms(),
  ])
  const botanica = new Set<string>(), listingRoom: Record<string, string> = {}
  // A unit Guesty lists that the hotel keeps and sells itself (lib/garden/botanica-active) is a Garden ROOM: occupancy
  // does not divide Botanica by it. Any Guesty stay it ever had is still a Botanica stay.
  for (const u of units) { const n = roomNumber(u.name); if (n) { if (!kept.has(n)) botanica.add(n); listingRoom[u.id] = n } }
  const rooms = ((data || []) as any[]).map(r => ({ id: s(r.id), name: s(r.name), type: s(r.rt || r.room_type) || 'Room', segment: (botanica.has(s(r.name)) ? 'botanica' : 'garden') as Segment, blocked: !!r.blocked || (r.status && r.status !== 'active'), wing: wingOf(r.name) }))
  // A Botanica unit Guesty has that Cloudbeds does not list is still a room of the property.
  const have = new Set(rooms.map(r => r.name))
  for (const n of Array.from(botanica)) if (!have.has(n)) rooms.push({ id: 'gy:' + n, name: n, type: 'Botanica unit', segment: 'botanica', blocked: false, wing: wingOf(n) })
  return { rooms, botanica, listingRoom }
}

const CB_COLS = 'id,status,guest_name,check_in,check_out,nights,total,balance,source,room_names,booked_at,lines:raw->rooms,tpi:raw->>thirdPartyIdentifier'
const GY_COLS = 'id,listing_id,status,check_in,check_out,nights,source,guest_name,confirmation_code,created_at,accom:raw->money->>fareAccommodationAdjusted,clean:raw->money->>fareCleaning,items:raw->money->invoiceItems,balance:raw->money->>balanceDue'

let _netCol: { at: number; has: boolean } | null = null
/** Is garden_reservations.room_revenue there yet (migration 181)? Asked once every ten minutes. */
export async function hasRoomRevenue(): Promise<boolean> {
  if (_netCol && Date.now() - _netCol.at < 600000) return _netCol.has
  let has = false
  try { const { error } = await supabaseAdmin().from('garden_reservations').select('room_revenue').limit(1); has = !error } catch { has = false }
  _netCol = { at: Date.now(), has }
  return has
}

// Guesty is only read for nights before the cutover: a stay must check in before it.
const BEFORE_CUTOVER = '2026-12-07'
/** Add to `held` every Guesty confirmation code Cloudbeds holds under its thirdPartyIdentifier, whatever its dates. */
/** false when a read failed: a ported stay could then count twice, so the caller marks the numbers partial (Vic 12-21). */
async function holdCodes(held: CbHeld, codes: unknown[]): Promise<boolean> {
  const want = Array.from(new Set(codes.map(codeKey).filter(c => c && !held.codes.has(c))))
  let ok = true
  for (let i = 0; i < want.length; i += 150) {
    const { data, error } = await supabaseAdmin().from('garden_reservations').select('tpi:raw->>thirdPartyIdentifier').in('raw->>thirdPartyIdentifier', want.slice(i, i + 150)).limit(1000)
    if (error) { ok = false; continue }
    for (const r of ((data || []) as any[])) { const c = codeKey(r.tpi); if (c) held.codes.add(c) }
  }
  return ok
}

/** Bookings moved over from Guesty carry the move's date in Cloudbeds: put Guesty's own record on them (`r.guesty`).
 *  false when the read failed (those bookings then keep the date Cloudbeds has, and the caller marks the numbers partial). */
async function addGuestyDates(rows: any[]): Promise<boolean> {
  const want = rows.filter(r => maybePorted(r) && codeKey(r.tpi)), codes = Array.from(new Set(want.map(r => s(r.tpi).trim())))
  let ok = true
  for (let i = 0; i < codes.length; i += 150) {
    const { data, error } = await supabaseAdmin().from('guesty_reservations').select('confirmation_code,created_at,check_in').in('confirmation_code', codes.slice(i, i + 150)).limit(1000)
    if (error) { ok = false; continue }
    const by = new Map(((data || []) as any[]).map(g => [codeKey(g.confirmation_code), g]))
    for (const r of want) { const g = by.get(codeKey(r.tpi)); if (g) r.guesty = g }
  }
  return ok
}

export async function loadStays(from: string, to: string, opts: { payout?: boolean } = {}): Promise<{ rooms: SegRoom[]; stays: SegStay[]; partial: boolean }> {
  const db = supabaseAdmin()
  const { rooms, botanica, listingRoom } = await segmentRooms()
  const ids = Object.keys(listingRoom)
  // room_revenue (migration 181) is Cloudbeds' own figure before taxes and fees. Until the column exists
  // the read falls back to the reservation total, and every stay says which one it carries (basis).
  const cols = CB_COLS + ((await hasRoomRevenue()) ? ',room_revenue,taxes_fees' : '')
  const [cb, gy] = await Promise.all([
    pageRows<any>((a, b) => db.from('garden_reservations').select(cols).lte('check_in', to).gte('check_out', from).order('id').range(a, b), 20),
    ids.length ? pageRows<any>((a, b) => db.from('guesty_reservations')
      .select(GY_COLS)
      .in('listing_id', ids).lte('check_in', to < BEFORE_CUTOVER ? to : BEFORE_CUTOVER).gt('check_out', from).order('id').range(a, b), 20) : Promise.resolve({ rows: [] as any[], truncated: false }),
  ])
  const dated = await addGuestyDates(cb.rows as any[])
  const held = emptyHeld()
  const stays: SegStay[] = []
  for (const r of (cb.rows as any[])) { const st = fromCb(r, botanica, opts); if (st) { holdCb(held, r); stays.push(st) } }
  // A ported Guesty stay can sit in Cloudbeds under a check-in outside this window: also hold every code Cloudbeds has for these.
  const matched = await holdCodes(held, (gy.rows as any[]).map(r => r.confirmation_code))
  for (const r of (gy.rows as any[])) { const st = fromGy(r, listingRoom, held); if (st) stays.push(st) }
  // partial = a read stopped early (an error or the page ceiling) or the code match failed: say so.
  return { rooms, stays, partial: !!(cb as any).truncated || !!(gy as any).truncated || !matched || !dated }
}

/** Bookings MADE in [from, to], for any stay date (Cloudbeds by its created date, Guesty Botanica by
 *  its own), cancelled ones included by status — the same stay shape, so scope and filters apply. */
export async function loadBooked(from: string, to: string): Promise<{ stays: SegStay[]; partial: boolean }> {
  const db = supabaseAdmin()
  const { botanica, listingRoom } = await segmentRooms()
  const ids = Object.keys(listingRoom)
  const end = new Date(Date.parse(to + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10)
  const cols = CB_COLS + ((await hasRoomRevenue()) ? ',room_revenue,taxes_fees' : '')
  const [cb, gy] = await Promise.all([
    pageRows<any>((a, b) => db.from('garden_reservations').select(cols).gte('booked_at', from).lt('booked_at', end).order('id').range(a, b), 20),
    ids.length ? pageRows<any>((a, b) => db.from('guesty_reservations').select(GY_COLS).in('listing_id', ids).lte('check_in', BEFORE_CUTOVER).gte('created_at', from).lt('created_at', end).order('id').range(a, b), 20) : Promise.resolve({ rows: [] as any[], truncated: false }),
  ])
  const held = emptyHeld(), stays: SegStay[] = []
  let matchFailed = !(await addGuestyDates(cb.rows as any[]))
  for (const r of (cb.rows as any[])) { const st = fromCb(r, botanica); if (st) { holdCb(held, r); stays.push(st) } }
  // A Guesty stay Cloudbeds holds may have been created outside this window there: check by code, then guest + arrival.
  const gyRows = gy.rows as any[]
  if (gyRows.length) {
    if (!(await holdCodes(held, gyRows.map(r => r.confirmation_code)))) matchFailed = true
    const cis = Array.from(new Set(gyRows.map(r => s(r.check_in).slice(0, 10)).filter(Boolean)))
    for (let i = 0; i < cis.length; i += 150) { const { data, error } = await db.from('garden_reservations').select('guest_name,check_in').in('check_in', cis.slice(i, i + 150)).limit(1000); if (error) matchFailed = true; for (const r of ((data || []) as any[])) held.names.add(nameKey(r.guest_name, s(r.check_in).slice(0, 10))) }
  }
  for (const r of gyRows) { const st = fromGy(r, listingRoom, held); if (st) stays.push(st) }
  return { stays, partial: !!(cb as any).truncated || !!(gy as any).truncated || matchFailed }
}

/** A stay as one scope sees it: only its rooms in the scope, with their share of the money. null = not in scope. */
export function inScope(st: SegStay, scope: Scope): (SegStay & { rooms: string[] }) | null {
  const parts = scope === 'all' ? st.parts : st.parts.filter(p => p.segment === scope)
  if (!parts.length) return null
  return { ...st, parts, total: parts.reduce((a, p) => a + p.total, 0), rent: parts.reduce((a, p) => a + p.rent, 0), fees: parts.reduce((a, p) => a + p.fees, 0), other: parts.reduce((a, p) => a + p.other, 0), rooms: parts.map(p => p.room).filter(Boolean) }
}


/** The rooms and stays a scope + filter leaves. Room type and wing narrow the ROOMS too (so occupancy
 *  divides by the rooms being looked at); channel, length of stay, booking window and system narrow
 *  only the stays. `chan` is lib/garden/revenue channelName, passed in to keep this file free of it. */
export function narrow(all: { rooms: SegRoom[]; stays: SegStay[] }, scope: Scope, f: StayFilter | null | undefined, chan: (src: string | null) => string): { rooms: SegRoom[]; stays: (SegStay & { rooms: string[] })[] } {
  const types = f?.types?.length ? new Set(f.types) : null, wings = f?.wings?.length ? new Set(f.wings) : null, chans = f?.channels?.length ? new Set(f.channels) : null
  // ONE HOTEL (Jon, 2026-12-21 20:40Z: "Botanica is garden. They're the same property"): every side divides by the
  // same rooms, so Botanica's share + the Garden's share = the hotel's occupancy. Scope narrows the stays, never the rooms.
  const rooms = all.rooms.filter(r => (!types || types.has(r.type)) && (!wings || wings.has(r.wing)))
  // By room type or wing, a stay is kept by the room it is in whichever side that room is listed on (a hotel booking can sit in a Botanica room).
  const roomOk = types || wings ? new Set(all.rooms.filter(r => (!types || types.has(r.type)) && (!wings || wings.has(r.wing))).map(r => r.name)) : null
  const stays: (SegStay & { rooms: string[] })[] = []
  // Rent only: the same stays with the fee income left out of what is added up (it is still carried, to show).
  const src = f?.rentOnly ? all.stays.map(st => ({ ...st, total: st.rent, parts: st.parts.map(p => ({ ...p, total: p.rent })) })) : all.stays
  for (const st of src) {
    if (f?.origin && st.origin !== f.origin) continue
    if (chans && !chans.has(chan(st.source))) continue
    if (f?.losMin != null && st.nights < f.losMin) continue
    if (f?.losMax != null && st.nights > f.losMax) continue
    if (f?.leadMin != null || f?.leadMax != null) { const d = leadDays(st); if (d == null || (f.leadMin != null && d < f.leadMin) || (f.leadMax != null && d > f.leadMax)) continue }
    const x = inScope(st, scope); if (!x) continue
    if (roomOk) { const parts = x.parts.filter(p => roomOk.has(p.room)); if (!parts.length) continue; stays.push({ ...x, parts, total: parts.reduce((a, p) => a + p.total, 0), rent: parts.reduce((a, p) => a + p.rent, 0), fees: parts.reduce((a, p) => a + p.fees, 0), other: parts.reduce((a, p) => a + p.other, 0), rooms: parts.map(p => p.room).filter(Boolean) }) }
    else stays.push(x)
  }
  return { rooms, stays }
}
