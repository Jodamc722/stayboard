// PORTING GUESTY BOOKINGS INTO CLOUDBEDS AS REAL RESERVATIONS (Jon, 2026-12-08, moving Botanica off Guesty).
//
// What he asked for:
//   "create real reservations with the net value in Cloudbeds from Guesty" — the value is "what Airbnb pays out, not
//   what the guest pays" (Guesty money.hostPayout).
//   "use these fields" — the team's sheet: First/Last Name, Email, Phone, Check-in, Check-out, Booking date, Room
//   Number, Adults, Children, Reservation Source, Reservation Status, Third-Party ID, Room Total, Amount Paid,
//   Payment Type, Payment Date. Room Total = Amount Paid = the payout; the payment is the channel's (Channel Collect).
//   "all Airbnb are virtual rooms, no physical rooms, so the reservation should live in the virtual rooms."
//   "Cloudbeds you need to check it out, payment recording … manual" — a past stay is paid and checked out.
//   "6103 test and bring in historicals last 30 days only."
//
// One Guesty booking at a time, every write listed by dry: true first:
//   1. Never twice: skipped if already ported (garden_port) or if Cloudbeds already has a reservation with the same
//      channel code.
//   2. What stands on those nights on that room in Cloudbeds comes off: the calendar link's own blocks, and the
//      hotel's placeholder "AIRBNB" blocks (they stood in for these very Guesty stays). A block that also covers other
//      rooms or other nights is put back for them, from today on (a block in the past sells nothing). Any other hotel
//      block stops the port for a person to decide.
//   3. postReservation on the room's VIRTUAL room type: guest, dates, adults/children, the channel as source, the
//      channel's code as its reference, the booking date, NO confirmation email.
//   4. The virtual room is assigned; a rate adjustment brings the room charges to the payout; for a stay that has
//      started, the payout is recorded as paid (the channel's payment method); then the status: checked in, and
//      checked out once the stay is over.
// Cloudbeds' API cannot price a new reservation, which is why step 4 adjusts it.
import { supabaseAdmin } from '../supabase-admin'
import { cbGetV, cbPostV, cbPutV } from './cloudbeds'
import { settleFactor, settleFix } from './port-rules'
import { roomMap, cbBlocks, cbBlockRoom, cbUnblock, isOurs, MARK, type CbBlock } from './calendar-link'

const KEY = 'garden_port'
const DAY = 86400000
const s = (v: any) => (v == null ? '' : String(v))
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const ms = (ymd: string) => Date.parse(ymd + 'T00:00:00Z')
const num = (v: string) => (s(v).match(/\b(\d{4})\b/) || [])[1] || ''
const money = (v: any) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : null }
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const msg = (e: any) => String(e?.message || e).replace(/^Cloudbeds \w+: /, '').slice(0, 200)

/** Guesty channel → the Cloudbeds source it is entered under (the OTA collects the money: "Channel Collect"). */
const SOURCE: [RegExp, string, string][] = [
  [/airbnb/i, 'ss-285845939249280-0', 'Airbnb (Channel Collect)'],
  [/booking/i, 'ss-285846157652160-0', 'Booking.com (Channel Collect)'],
  [/expedia|hotels\.?com|travelocity/i, 'ss-285845759307968-0', 'Expedia (Channel Collect)'],
  [/agoda|priceline/i, 'ss-285846368755904-0', 'Agoda / Priceline (Channel Collect)'],
  [/hoteltonight/i, 'ss-285846524186816-0', 'HotelTonight (Channel Collect)'],
  [/.*/, 's-1', 'Website/Booking Engine'],
]
const sourceFor = (ch: string) => { const m = SOURCE.find(([re]) => re.test(ch))!; return { id: m[1], name: m[2] } }
/** The hotel's own placeholder blocks for Guesty's Airbnb stays: "AIRBNB", "Airbnb". */
const isPlaceholder = (b: CbBlock) => /^\s*airbnb\s*$/i.test(b.reason)

export type PortPlan = {
  guestyId: string; code: string; channel: string; room: string; firstName: string; lastName: string; email: string | null; phone: string | null
  checkIn: string; checkOut: string; booked: string | null; nights: number; adults: number; children: number; payout: number | null
  status: 'checked_out' | 'checked_in' | 'confirmed'
  source: { id: string; name: string }; virtualId: string | null; virtualTypeId: string | null; physicalId: string | null
  state: 'ready' | 'done' | 'in_cloudbeds' | 'skip'; why?: string; cloudbedsId?: string
}
type PortRec = { cloudbedsId: string; at: string; by: string; payout: number | null; charged: number | null; adjusted: number | null; paid: number | null; status: string; balance: number | null; notes?: string }
type PortState = { done: Record<string, PortRec> }

async function state(): Promise<PortState> {
  const { data } = await supabaseAdmin().from('app_settings').select('value').eq('key', KEY).maybeSingle()
  const v: any = data?.value
  const o = typeof v === 'string' ? (() => { try { return JSON.parse(v) } catch { return null } })() : v
  return { done: o?.done && typeof o.done === 'object' ? o.done : {} }
}
async function remember(gid: string, rec: PortRec) {
  const st = await state()
  st.done[gid] = rec
  await supabaseAdmin().from('app_settings').upsert({ key: KEY, value: JSON.stringify(st), updated_by: 'port', updated_at: new Date().toISOString() }, { onConflict: 'key' })
}

/**
 * The Botanica bookings in Guesty that porting covers: confirmed or stayed, checking out no earlier than `days` ago
 * (30 by default, Jon 2026-12-08: "historicals last 30 days only"), plus everything upcoming.
 */
export async function portPlans(days = 30, onlyId?: string): Promise<PortPlan[]> {
  const today = todayET(), since = iso(ms(today) - Math.max(0, days) * DAY)
  // Supabase returns at most 1,000 rows a call, so read in pages (or just the one booking asked for).
  const page = (from: number) => {
    let q = supabaseAdmin().from('guesty_reservations').select('id,listing_name,guest_name,guest_email,guest_phone,check_in,check_out,status,source,confirmation_code,raw')
      .ilike('listing_name', '%botanica%').in('status', ['confirmed', 'checked_in', 'checked_out', 'reserved'])
    q = onlyId ? q.eq('id', onlyId) : q.gte('check_out', since)
    return q.order('check_in').order('id').range(from, from + 999)
  }
  const read = async () => { const all: any[] = []; for (let f = 0; ; f += 1000) { const { data: d, error } = await page(f); if (error) throw new Error(error.message); all.push(...(d || [])); if (!d || d.length < 1000) break } return { data: all } }
  const [{ data }, map, st] = await Promise.all([read(), roomMap({ history: true }), state()])
  const codes = Array.from(new Set(((data || []) as any[]).map(r => s(r.confirmation_code)).filter(Boolean)))
  const inCb: Record<string, string> = {}
  for (let i = 0; i < codes.length; i += 200) {
    const { data: c } = await supabaseAdmin().from('garden_reservations').select('id,status,raw').in('raw->>thirdPartyIdentifier', codes.slice(i, i + 200))
    for (const r of (c || []) as any[]) if (!/cancel/i.test(s(r.status))) inCb[s(r.raw?.thirdPartyIdentifier)] = s(r.id)
  }
  return ((data || []) as any[]).map(r => {
    const raw = r.raw || {}, g = raw.guest || {}, room = num(r.listing_name), m = map[room]
    const ci = s(raw.checkInDateLocalized || r.check_in).slice(0, 10), co = s(raw.checkOutDateLocalized || r.check_out).slice(0, 10)
    const n = raw.numberOfGuests || {}
    const full = s(g.fullName || r.guest_name).trim(), parts = full.split(/\s+/)
    const created = s(raw.createdAt) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(raw.createdAt)) : null
    const email = s(g.email || r.guest_email).trim()
    const p: PortPlan = {
      guestyId: s(r.id), code: s(r.confirmation_code), channel: s(r.source), room,
      firstName: s(g.firstName).trim() || parts[0] || '', lastName: s(g.lastName).trim() || parts.slice(1).join(' ') || '',
      email: email && !/noemail|example\.com/i.test(email) ? email : null, phone: s(g.phone || r.guest_phone) || null,
      checkIn: ci, checkOut: co, booked: created, nights: Math.round((ms(co) - ms(ci)) / DAY),
      adults: Math.max(1, Number(n.numberOfAdults) || Number(raw.guestsCount) || 1), children: Number(n.numberOfChildren) || 0,
      payout: money(raw.money?.hostPayout), status: co <= today ? 'checked_out' : ci <= today ? 'checked_in' : 'confirmed',
      source: sourceFor(s(r.source)), virtualId: m?.virtualId || null, virtualTypeId: m?.virtualTypeId || null, physicalId: m?.physicalId || null, state: 'ready',
    }
    if (st.done[p.guestyId]) { p.state = 'done'; p.cloudbedsId = st.done[p.guestyId].cloudbedsId }
    else if (p.code && inCb[p.code]) { p.state = 'in_cloudbeds'; p.cloudbedsId = inCb[p.code]; p.why = 'Cloudbeds already has a reservation with this channel code' }
    else if (/owner/i.test(p.channel)) { p.state = 'skip'; p.why = 'owner stay' }
    else if (!m?.virtualId || !m.virtualTypeId) { p.state = 'skip'; p.why = `no virtual room for ${room || r.listing_name}` }
    else if (!p.firstName) { p.state = 'skip'; p.why = 'no guest name' }
    else if (!(p.nights > 0)) { p.state = 'skip'; p.why = 'no nights' }
    return p
  })
}

/** The property's payment methods, and the one a channel-collected payment is recorded under. */
export async function paymentMethods(): Promise<{ methods: { method: string; code: string; name: string }[]; channel: string | null }> {
  const { data } = await cbGetV<any>('v1.3', 'getPaymentMethods')
  const methods = (Array.isArray(data?.methods) ? data.methods : []).map((m: any) => ({ method: s(m.method), code: s(m.code), name: s(m.name) }))
  const pick = methods.find((m: any) => /airbnb/i.test(m.name)) || methods.find((m: any) => /channel|ota/i.test(m.name)) || null
  return { methods, channel: pick ? pick.method || pick.code : null }
}

/** One block on several rooms (the hotel's placeholder blocks span many rooms). `to` = last night held. */
async function blockRooms(roomIds: string[], from: string, to: string, reason: string): Promise<void> {
  if (!roomIds.length || to < from) return
  const p: Record<string, string> = { roomBlockType: 'blocked_dates', roomBlockReason: reason.slice(0, 120), startDate: from, endDate: iso(ms(to) + DAY) }
  ;(await sourceRooms(roomIds)).forEach((id, i) => { p[`rooms[${i}][roomID]`] = id })
  await cbPostV('v1.3', 'postRoomBlock', p)
}

type Write = { what: string; run: () => Promise<unknown>; undo?: () => Promise<unknown> }

/**
 * Cloudbeds links each virtual room to its physical room and adds the linked one itself; a block request that names
 * both is refused ("Please only include source rooms"). Drop a virtual room whose same-named physical room is listed.
 */
async function sourceRooms(ids: string[]): Promise<string[]> {
  const { data } = await supabaseAdmin().from('garden_rooms').select('id,name,virtual:raw->>isVirtual').in('id', ids)
  const info = new Map(((data || []) as any[]).map(r => [s(r.id), { name: s(r.name), virtual: r.virtual === 'true' || r.virtual === true }]))
  const physNames = new Set(ids.filter(id => info.get(id) && !info.get(id)!.virtual).map(id => info.get(id)!.name))
  const out = ids.filter(id => { const i = info.get(id); return !(i?.virtual && physNames.has(i.name)) })
  return out.length ? out : ids
}
const roomParams = (ids: string[]) => Object.fromEntries(ids.map((id, i) => [`rooms[${i}][roomID]`, id]))

const OTA: Record<string, string> = { airbnb: 'Airbnb', airbnb2: 'Airbnb', 'booking.com': 'Booking.com', expedia: 'Expedia', 'hotels.com': 'Hotels.com', vrbo: 'Vrbo', homeaway: 'Vrbo', 'homeaway ca': 'Vrbo', website: 'Direct (website)', direct: 'Direct', whimstay: 'Whimstay', agoda: 'Agoda', hoteltonight: 'HotelTonight' }
function otaNote(p: { channel: string; code: string; payout: number | null }): string {
  const ota = OTA[p.channel.toLowerCase()] || p.channel || 'unknown channel'
  return `OTA: ${ota} · confirmation ${p.code} · booked on the AIRBNB rate plan for every channel · total = ${ota} payout${p.payout != null ? ` $${p.payout.toFixed(2)}` : ''} · ported from Guesty`
}
/** Add the OTA note to a reservation already ported. */
export async function portNote(guestyId: string) {
  const rec = (await state()).done[guestyId]
  if (!rec?.cloudbedsId) return { ok: false, error: 'not ported yet' }
  const p = (await portPlans(0, guestyId))[0]
  if (!p) return { ok: false, error: 'no such Botanica booking in Guesty' }
  await cbPostV('v1.3', 'postReservationNote', { reservationID: rec.cloudbedsId, reservationNote: otaNote(p) })
  return { ok: true, cloudbedsId: rec.cloudbedsId, note: otaNote(p) }
}

async function readRes(cbId: string): Promise<any> { const { data } = await cbGetV<any>('v1.3', 'getReservation', { reservationID: cbId }); return data || {} }
function assignedRooms(d: any): string[] { return (Array.isArray(d?.assigned) ? d.assigned : []).map((a: any) => s(a.roomID)).filter(Boolean) }

/**
 * Bring the reservation's grand total to the channel payout (Jon 2026-12-08: total = what Airbnb pays out; the $60
 * cleaning fee stays inside it, as on Cloudbeds' own Airbnb imports; a few cents off is fine). Cloudbeds subtracts an
 * adjustment's amount, so a positive amount lowers the total.
 */
async function settleTotal(cbId: string, p: { payout: number | null; code: string; checkIn: string; source: { name: string } }, dry = false): Promise<{ charged: number | null; adjusted: number | null; after?: number | null; planned?: number | null; needsLook?: boolean }> {
  const d = await readRes(cbId)
  const charged = money(d?.balanceDetailed?.grandTotal ?? d?.total)
  if (p.payout == null || charged == null) return { charged, adjusted: null }
  const gap = Math.round((charged - p.payout) * 100) / 100
  if (Math.abs(gap) < 0.01) return { charged, adjusted: null, after: charged }
  // Cloudbeds also takes the tax off a rate adjustment (Adam 12-24, 6103: a $76.39 cut moved the total $86.31), so
  // gross the cut down by the reservation's own tax share: cut = gap / (1 + taxes / room revenue).
  const sub = Number(d?.balanceDetailed?.subTotal), tax = Number(d?.balanceDetailed?.taxesFees)
  const f = settleFactor(sub, tax)
  const cut = Math.round(gap / f * 100) / 100
  if (dry) return { charged, adjusted: null, planned: cut }
  const note = `Ported from Guesty ${p.code}: total = ${p.source.name.split(' (')[0]} payout $${p.payout.toFixed(2)}`
  await cbPostV('v1.3', 'postAdjustment', { reservationID: cbId, type: 'rate', amount: cut, notes: note, serviceDate: p.checkIn })
  let adjusted = cut
  // Read back once; if the estimate missed by more than 50 cents, post one correction scaled by what the first moved.
  let after = money((await readRes(cbId))?.balanceDetailed?.grandTotal)
  if (after != null && Math.abs(after - p.payout) > 0.5) {
    const r = settleFix({ gap, cut, moved: charged - after, after, payout: p.payout, f })
    if ('needsLook' in r) return { charged, adjusted, after, needsLook: true }
    if (Math.abs(r.fix) >= 0.01) {
      await cbPostV('v1.3', 'postAdjustment', { reservationID: cbId, type: 'rate', amount: r.fix, notes: note + ' (tax correction)', serviceDate: p.checkIn })
      adjusted = Math.round((cut + r.fix) * 100) / 100
      after = money((await readRes(cbId))?.balanceDetailed?.grandTotal)
    }
  }
  return { charged, adjusted, after }
}

/**
 * The Airbnb rate plan on a room type (Jason 2026-12-08: imports go on the Airbnb rate plan, never Base Rate).
 * No Airbnb plan → error, never a silent fall back to Base Rate.
 */
export async function airbnbRate(roomTypeID: string, from: string, to: string): Promise<{ rateID: string; name: string } | null> {
  // Cloudbeds wants endDate after startDate (a one-night stay's last night is its first).
  const { data } = await cbGetV<any>('v1.3', 'getRatePlans', { startDate: from, endDate: to > from ? to : iso(ms(from) + DAY), roomTypeID })
  const plans = (Array.isArray(data) ? data : []).filter((rp: any) => s(rp.roomTypeID) === roomTypeID)
  const hit = plans.find((rp: any) => /airbnb/i.test(`${s(rp.ratePlanNamePublic)} ${s(rp.ratePlanNamePrivate)}`))
  return hit ? { rateID: s(hit.rateID), name: s(hit.ratePlanNamePublic || hit.ratePlanNamePrivate) } : null
}

/** Every rate plan on a room type, to see what Cloudbeds offers. */
export async function ratePlans(roomTypeID: string, from: string, to: string) {
  const { data } = await cbGetV<any>('v1.3', 'getRatePlans', { startDate: from, endDate: to, roomTypeID, detailedRates: true })
  return (Array.isArray(data) ? data : []).filter((rp: any) => !roomTypeID || s(rp.roomTypeID) === roomTypeID).map((rp: any) => ({
    rateID: s(rp.rateID), ratePlanID: s(rp.ratePlanID), public: s(rp.ratePlanNamePublic), private: s(rp.ratePlanNamePrivate), roomTypeID: s(rp.roomTypeID), derived: !!rp.isDerived,
    available: rp.roomsAvailable ?? null, total: rp.totalRate ?? null, raw: Object.fromEntries(Object.entries(rp).filter(([k]) => k !== 'roomRateDetailed')),
    days: (Array.isArray(rp.roomRateDetailed) ? rp.roomRateDetailed : []).map((d: any) => ({ date: d.date, rate: d.rate, available: d.roomsAvailable, minLos: d.minLos, maxLos: d.maxLos, cta: d.closedToArrival, ctd: d.closedToDeparture, closed: d.closed ?? d.isClosed ?? null })),
  }))
}

/** Move a reservation already ported onto the Airbnb rate plan, then bring its total back to the payout. */
export async function portRatePlan(guestyId: string, by: string) {
  const st = await state(), rec = st.done[guestyId]
  if (!rec?.cloudbedsId) return { ok: false, error: 'not ported yet' }
  const p = (await portPlans(0, guestyId))[0]
  if (!p) return { ok: false, error: 'no such Botanica booking in Guesty' }
  const rate = await airbnbRate(p.virtualTypeId!, p.checkIn, iso(ms(p.checkOut) - DAY))
  if (!rate) return { ok: false, error: `no Airbnb rate plan on room type ${p.room} in Cloudbeds` }
  const d = await readRes(rec.cloudbedsId)
  const sub = s((Array.isArray(d?.assigned) && d.assigned[0]?.subReservationID) || (Array.isArray(d?.unassigned) && d.unassigned[0]?.subReservationID))
  try {
    await cbPutV('v1.3', 'putReservation', { reservationID: rec.cloudbedsId, sendStatusChangeEmail: false, 'rooms[0][subReservationID]': sub || undefined, 'rooms[0][roomTypeID]': p.virtualTypeId!, 'rooms[0][checkinDate]': p.checkIn, 'rooms[0][checkoutDate]': p.checkOut, 'rooms[0][adults]': p.adults, 'rooms[0][children]': p.children, 'rooms[0][rateID]': rate.rateID })
  } catch (e: any) { return { ok: false, cloudbedsId: rec.cloudbedsId, rate, error: `Cloudbeds would not change the rate plan: ${msg(e)}` } }
  const after = await readRes(rec.cloudbedsId)
  const r = await settleTotal(rec.cloudbedsId, p).catch((e: any) => ({ charged: null, adjusted: null, error: msg(e) }))
  const balance = money((await readRes(rec.cloudbedsId))?.balance)
  await remember(guestyId, { ...rec, by, balance, at: new Date().toISOString(), notes: [rec.notes, `rate plan → ${rate.name}`].filter(Boolean).join(' · ') })
  return { ok: true, cloudbedsId: rec.cloudbedsId, rate, roomsNow: (after?.assigned || after?.unassigned || []).map((a: any) => ({ rateID: a.rateID ?? a.roomRateID, plan: a.ratePlanName ?? a.rateName })), ...r, balance }
}

/**
 * Cloudbeds won't move an existing reservation to another rate plan (Jon 2026-12-08: "update the rate plan, go for it"),
 * so: cancel the ported one (no email) and book it again on the Airbnb plan at the payout. If the new booking is
 * refused, the old one is reinstated, or failing that the room's upcoming nights are blocked so nothing is sold over it.
 */
export async function portRebook(guestyId: string, by: string) {
  const st = await state(), rec = st.done[guestyId]
  if (!rec?.cloudbedsId) return { ok: false, error: 'not ported yet' }
  const p = (await portPlans(0, guestyId))[0]
  if (!p) return { ok: false, error: 'no such Botanica booking in Guesty' }
  const rate = await airbnbRate(p.virtualTypeId!, p.checkIn, iso(ms(p.checkOut) - DAY))
  if (!rate) return { ok: false, error: `no Airbnb rate plan on room type ${p.room} in Cloudbeds` }
  const old = rec.cloudbedsId, was = s((await readRes(old))?.status) || rec.status
  if (/airbnb/i.test(s((await readRes(old))?.assigned?.[0]?.rateName ?? ''))) return { ok: true, cloudbedsId: old, already: true }
  try { await cbPutV('v1.3', 'putReservation', { reservationID: old, status: 'canceled', sendStatusChangeEmail: false }) }
  catch (e: any) { return { ok: false, cloudbedsId: old, error: `Cloudbeds would not cancel ${old}: ${msg(e)}` } }
  const r: any = await portOne(guestyId, by, { rebookOf: old })
  if (r.ok) {
    const now = (await state()).done[guestyId]
    if (now) await remember(guestyId, { ...now, notes: [now.notes, `re-booked on ${rate.name}; replaces canceled ${old}`].filter(Boolean).join(' · ') })
    return { ...r, replaced: old, rate }
  }
  const notes: string[] = [...(r.notes || [])]
  try { await cbPutV('v1.3', 'putReservation', { reservationID: old, status: was === 'canceled' ? 'confirmed' : was, sendStatusChangeEmail: false }); notes.push(`${old} reinstated`) }
  catch (e: any) {
    notes.push(`COULD NOT REINSTATE ${old}: ${msg(e)}`)
    const today = todayET(), from = p.checkIn > today ? p.checkIn : today, last = iso(ms(p.checkOut) - DAY)
    if (last >= from) await cbBlockRoom(p.virtualId!, from, last, `${MARK} · ${p.source.name.split(' (')[0]} · ${p.firstName} ${p.lastName} · ${p.code}`).then(() => notes.push(`room blocked ${from} to ${last}`)).catch((x: any) => notes.push(`COULD NOT BLOCK ${from} to ${last}: ${msg(x)}`))
  }
  return { ok: false, cloudbedsId: old, error: `re-booking refused: ${r.error}`, notes }
}

/** Re-settle a reservation already ported (e.g. the first 6103 test, whose adjustment went the wrong way). */
export async function portSettle(guestyId: string, by: string, opts: { dry?: boolean } = {}) {
  const st = await state(), rec = st.done[guestyId]
  if (!rec?.cloudbedsId) return { ok: false, error: 'not ported yet' }
  const p = (await portPlans(0, guestyId))[0]
  if (!p) return { ok: false, error: 'no such Botanica booking in Guesty' }
  if (opts.dry) return { ok: true, dry: true, cloudbedsId: rec.cloudbedsId, payout: p.payout, ...(await settleTotal(rec.cloudbedsId, p, true)) }
  const r = await settleTotal(rec.cloudbedsId, p)
  const balance = money((await readRes(rec.cloudbedsId))?.balance)
  await remember(guestyId, { ...rec, by, adjusted: r.adjusted, balance, at: new Date().toISOString() })
  return { ok: true, cloudbedsId: rec.cloudbedsId, ...r, balance }
}

/** Port one Guesty booking. dry → every write it would make, nothing done. */
export async function portOne(guestyId: string, by: string, opts: { dry?: boolean; paymentType?: string; rebookOf?: string; baseFallback?: boolean; fromToday?: boolean } = {}) {
  const p = (await portPlans(0, guestyId)).find(x => x.guestyId === guestyId)
  if (!p) return { ok: false, error: 'no such Botanica booking in Guesty (confirmed or stayed)' }
  // Re-booking: the reservation being replaced (already canceled) doesn't count as "already in Cloudbeds".
  if (opts.rebookOf && (p.state === 'done' || p.state === 'in_cloudbeds') && p.cloudbedsId === opts.rebookOf) { p.state = 'ready'; p.why = undefined }
  if (p.state !== 'ready') return { ok: false, plan: p, error: p.why || `already ${p.state}` }
  // IN-HOUSE GUESTS FROM TODAY (Jon via Adam, 2026-12-09: in-house guests need real reservations so door codes can go out).
  // Cloudbeds refuses postReservation for a stay that started in the past ("could not accommodate"), so the reservation
  // starts today ET and keeps its end; the total is still the full payout (settleTotal), it is checked in, and a note
  // keeps the real check-in. Only a stay in progress: one not started yet, or already over, goes in as usual.
  const realIn = p.checkIn
  const fromToday = !!opts.fromToday && p.checkIn < todayET() && p.checkOut > todayET()
  if (fromToday) p.checkIn = todayET()
  const today = todayET(), lastNight = iso(ms(p.checkOut) - DAY), stayed = p.checkIn <= today
  const pay = stayed && p.payout ? (opts.paymentType || (await paymentMethods()).channel) : null
  if (stayed && p.payout && !pay) {
    const { methods } = await paymentMethods()
    return { ok: false, plan: p, error: `no payment method for the channel's payment in Cloudbeds; send paymentType (one of: ${methods.map(m => m.method || m.code).join(', ')})` }
  }
  const mine = [p.virtualId!, p.physicalId].filter(Boolean) as string[]

  // ── What stands on those nights on this room ──
  const onRoom = (await cbBlocks(p.checkIn, lastNight)).filter(b => b.start <= lastNight && b.end >= p.checkIn && b.roomIds.some(id => mine.includes(id)))
  const stops = onRoom.filter(b => !isOurs(b.reason) && !isPlaceholder(b))
  if (stops.length) return { ok: false, plan: p, error: `a hotel block is on these nights (${stops.map(b => `"${b.reason || b.type}" ${b.start} to ${b.end}`).join('; ')}); a person decides about it first` }
  const lift: Write[] = [], putBack: Write[] = []
  for (const b of onRoom) {
    const others = b.roomIds.filter(id => !mine.includes(id)), from = b.start > today ? b.start : today
    const before = iso(ms(p.checkIn) - DAY)
    if (b.start < today) {
      // Cloudbeds won't delete a block that has started; edit it instead (Cloudbeds' own advice): take this room off,
      // or, when it holds only this room, end it the night before the stay.
      const base = { roomBlockID: b.id, roomBlockReason: b.reason.slice(0, 120), startDate: b.start, endDate: iso(ms(b.end) + DAY) }
      const original = async () => ({ ...base, ...roomParams(await sourceRooms(b.roomIds)) })
      // Cloudbeds answers OK to a room change on a started block without always making it, so check, and fall back
      // to ending the block the night before the stay (its other rooms only lose nights already past, put back from today on).
      const clear = async () => !(await cbBlocks(p.checkIn, lastNight)).some(x => x.id === b.id && x.start <= lastNight && x.end >= p.checkIn && x.roomIds.some(id => mine.includes(id)))
      if (others.length || b.start < p.checkIn) lift.push({
        what: others.length ? `take this room off started block "${b.reason}" ${b.start} to ${b.end}${b.start < p.checkIn ? `, or else end it on ${before}` : ''}` : `end started block "${b.reason}" ${b.start} to ${b.end} on ${before} instead`,
        run: async () => {
          if (others.length) { await cbPutV('v1.3', 'putRoomBlock', { ...base, ...roomParams(await sourceRooms(others)) }); if (await clear()) return }
          if (b.start < p.checkIn) {
            await cbPutV('v1.3', 'putRoomBlock', { ...(await original()), endDate: p.checkIn })
            if (others.length) { const f = p.checkIn > today ? p.checkIn : today; if (b.end >= f) await blockRooms(others, f, b.end, b.reason) }
            if (await clear()) return
          }
          await cbPutV('v1.3', 'putRoomBlock', await original()).catch(() => {})
          throw new Error(`Cloudbeds kept this room on started block "${b.reason}" ${b.start} to ${b.end}; a person takes it off in Cloudbeds`)
        },
        undo: async () => cbPutV('v1.3', 'putRoomBlock', await original()),
      })
      else return { ok: false, plan: p, error: `block "${b.reason}" ${b.start} to ${b.end} started on the stay's first night and Cloudbeds can't remove a started block; a person removes this room from it first` }
      const after0 = p.checkOut > today ? p.checkOut : today
      if (b.end > lastNight && b.end >= after0) putBack.push({ what: `put "${b.reason}" back on this room ${after0} to ${b.end}`, run: () => isOurs(b.reason) ? cbBlockRoom(p.virtualId!, after0, b.end, b.reason) : blockRooms(b.roomIds.filter(id => mine.includes(id)), after0, b.end, b.reason) })
      continue
    }
    lift.push({ what: `remove block "${b.reason}" ${b.start} to ${b.end} (${b.roomIds.length} room ids)`, run: () => cbUnblock(b.id), undo: () => (isOurs(b.reason) ? cbBlockRoom(p.virtualId!, from, b.end, b.reason) : blockRooms(b.roomIds, from, b.end, b.reason)) })
    if (others.length && b.end >= from) putBack.push({ what: `put "${b.reason}" back for the other ${others.length} room ids ${from} to ${b.end}`, run: () => blockRooms(others, from, b.end, b.reason) })
    if (b.start < p.checkIn && before >= from) putBack.push({ what: `put "${b.reason}" back on this room ${from} to ${before}`, run: () => isOurs(b.reason) ? cbBlockRoom(p.virtualId!, from, before, b.reason) : blockRooms(b.roomIds.filter(id => mine.includes(id)), from, before, b.reason) })
    const after0 = p.checkOut > today ? p.checkOut : today
    if (b.end > lastNight && b.end >= after0) putBack.push({ what: `put "${b.reason}" back on this room ${after0} to ${b.end}`, run: () => isOurs(b.reason) ? cbBlockRoom(p.virtualId!, after0, b.end, b.reason) : blockRooms(b.roomIds.filter(id => mine.includes(id)), after0, b.end, b.reason) })
  }

  const rate = await airbnbRate(p.virtualTypeId!, p.checkIn, lastNight)
  if (!rate) return { ok: false, plan: p, error: `no Airbnb rate plan on room type ${p.room} in Cloudbeds; not importing on Base Rate` }
  const params: Record<string, string | number | boolean> = {
    sourceID: p.source.id, thirdPartyIdentifier: p.code, startDate: p.checkIn, endDate: p.checkOut,
    guestFirstName: p.firstName, guestLastName: p.lastName || '-', guestCountry: 'US', guestZip: '',
    // Cloudbeds requires an email; Airbnb often shares none. A Stay-domain stand-in keeps any Cloudbeds mail off strangers' inboxes.
    guestEmail: p.email || `noemail+${(p.code || p.guestyId).replace(/[^A-Za-z0-9-]/g, '')}@stay-hospitality.com`, guestPhone: p.phone || '',
    'rooms[0][roomTypeID]': p.virtualTypeId!, 'rooms[0][quantity]': 1, 'rooms[0][roomRateID]': rate.rateID,
    'adults[0][roomTypeID]': p.virtualTypeId!, 'adults[0][quantity]': p.adults,
    'children[0][roomTypeID]': p.virtualTypeId!, 'children[0][quantity]': p.children,
    paymentMethod: 'cash', sendEmailConfirmation: false,
  }
  if (p.booked) params.dateCreated = `${p.booked} 12:00:00`
  const after = [
    `rate plan: ${rate.name} (${rate.rateID})`,
    `note: ${otaNote(p)}`,
    `assign virtual room ${p.room} (${p.virtualId})`,
    `rate adjustment so the room charges equal the payout $${p.payout?.toFixed(2) ?? '?'}`,
    ...(pay ? [`record payment $${p.payout!.toFixed(2)} as "${pay}" (paid by the channel, stay of ${p.checkIn})`] : ['no payment yet (stay not started)']),
    ...(p.status === 'confirmed' ? [] : ['status: checked in', ...(p.status === 'checked_out' ? ['status: checked out'] : [])]),
    ...(fromToday ? [`entered from today ${p.checkIn} (stay began ${realIn}); note: "stay began ${realIn}; entered from today"`] : []),
  ]
  if (opts.dry) return { ok: true, dry: true, plan: p, would: { lift: lift.map(w => w.what), putBack: putBack.map(w => w.what), postReservation: params, then: after } }

  // ── Do it ──
  const notes: string[] = []
  const done: Write[] = []
  try { for (const w of lift) { await w.run(); done.push(w) } }
  catch (e: any) {
    for (const w of done) await w.undo?.().catch(x => notes.push(`COULD NOT UNDO ${w.what}: ${msg(x)}`))
    return { ok: false, plan: p, error: `could not clear the room: ${msg(e)}`, notes }
  }
  let cbId = ''
  try {
    let res: any
    try { res = await cbPostV('v1.3', 'postReservation', params) }
    catch (e: any) {
      // Jon 2026-12-08: upcoming bookings go in however they can. The AIRBNB plan only takes the Airbnb source, so
      // other channels fall back to the room's base rate (their real source and the OTA note still say where they came from).
      if (!opts.baseFallback || !/Rate \d+ is not available/i.test(msg(e))) throw e
      const { ['rooms[0][roomRateID]']: _drop, ...base } = params
      res = await cbPostV('v1.3', 'postReservation', base)
      notes.push('AIRBNB rate plan refused this channel; booked on Base Rate')
    }
    cbId = s(res?.reservationID || res?.data?.reservationID)
    if (!cbId) throw new Error('Cloudbeds answered without a reservation number')
  } catch (e: any) {
    // Refused: everything that was lifted goes back exactly as it was (from today on).
    for (const w of done) await w.undo?.().catch(x => notes.push(`COULD NOT UNDO ${w.what}: ${msg(x)}`))
    return { ok: false, plan: p, error: `Cloudbeds refused the reservation: ${msg(e)}`, notes }
  }
  for (const w of putBack) await w.run().catch(x => notes.push(`COULD NOT ${w.what}: ${msg(x)}`))
  // Every channel goes on the AIRBNB rate plan (Jon 2026-12-08), so a note says which OTA it really came from.
  await cbPostV('v1.3', 'postReservationNote', { reservationID: cbId, reservationNote: otaNote(p) }).catch((e: any) => notes.push(`OTA note not added: ${msg(e)}`))
  if (fromToday) await cbPostV('v1.3', 'postReservationNote', { reservationID: cbId, reservationNote: `stay began ${realIn}; entered from today` }).catch((e: any) => notes.push(`from-today note not added: ${msg(e)}`))
  // A type with one room books straight into it; only move it when Cloudbeds put it somewhere else.
  const where = await readRes(cbId).then(d => assignedRooms(d)).catch(() => [] as string[])
  if (!where.includes(p.virtualId!)) {
    try { await cbPostV('v1.3', 'postRoomAssign', { reservationID: cbId, newRoomID: p.virtualId!, roomTypeID: p.virtualTypeId! }) }
    catch (e: any) { notes.push(`room not assigned: ${msg(e)}`) }
  }
  let charged: number | null = null, adjusted: number | null = null, paid: number | null = null, balance: number | null = null, status = 'confirmed'
  const read = () => readRes(cbId)
  try { const r = await settleTotal(cbId, p); charged = r.charged; adjusted = r.adjusted } catch (e: any) { notes.push(`payout not applied: ${msg(e)}`) }
  if (pay) {
    try { await cbPostV('v1.3', 'postPayment', { reservationID: cbId, type: pay, amount: p.payout!, description: `${p.source.name.split(' (')[0]} payout (channel collect) for ${p.code}, stay ${realIn} to ${p.checkOut}; ported from Guesty` }); paid = p.payout }
    catch (e: any) { notes.push(`payment not recorded: ${msg(e)}`) }
  }
  if (p.status !== 'confirmed') {
    try { await cbPutV('v1.3', 'putReservation', { reservationID: cbId, status: 'checked_in', sendStatusChangeEmail: false }); status = 'checked_in' } catch (e: any) { notes.push(`not checked in: ${msg(e)}`) }
    if (p.status === 'checked_out' && status === 'checked_in') { try { await cbPutV('v1.3', 'putReservation', { reservationID: cbId, status: 'checked_out', sendStatusChangeEmail: false }); status = 'checked_out' } catch (e: any) { notes.push(`not checked out: ${msg(e)}`) } }
  }
  try { const d = await read(); balance = money(d?.balance) } catch { /* shown as unknown */ }
  if (fromToday) notes.unshift(`entered from today; stay began ${realIn}`)
  await remember(p.guestyId, { cloudbedsId: cbId, at: new Date().toISOString(), by, payout: p.payout, charged, adjusted, paid, status, balance, notes: notes.join(' · ') || undefined })
  return { ok: true, plan: p, cloudbedsId: cbId, charged, adjusted, paid, status, balance, notes }
}
