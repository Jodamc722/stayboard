// PORTING GUESTY BOOKINGS INTO CLOUDBEDS AS REAL RESERVATIONS (Jon, 2026-12-08: "can we create real reservations with
// the net value in Cloudbeds from Guesty… port over past and future reservations"; the value is "what Airbnb pays out,
// not what the guest pays" — Guesty's money.hostPayout).
//
// One Guesty booking at a time:
//   1. Never twice: a booking already ported (garden_port) or already in Cloudbeds with the same channel code is skipped.
//   2. The calendar link's own block on those nights is taken off (Cloudbeds will not sell a blocked room), and put back
//      if the reservation is refused. A hotel block on those nights stops the port: a person decides about those.
//   3. postReservation on the room's VIRTUAL room type, the channel as source, the channel's code as its reference, and
//      NO confirmation email to the guest.
//   4. The room is assigned (the virtual room), the reservation read back, and a rate adjustment brings the room
//      charges to the payout.
// Cloudbeds' API cannot set a price on a new reservation, so step 4 is how the payout gets there.
import { supabaseAdmin } from '../supabase-admin'
import { cbGetV, cbPostV } from './cloudbeds'
import { roomMap, cbBlocks, cbBlockRoom, cbUnblock, isOurs, MARK } from './calendar-link'

const KEY = 'garden_port'
const DAY = 86400000
const s = (v: any) => (v == null ? '' : String(v))
const iso = (t: number) => new Date(t).toISOString().slice(0, 10)
const ms = (ymd: string) => Date.parse(ymd + 'T00:00:00Z')
const num = (v: string) => (s(v).match(/\b(\d{4})\b/) || [])[1] || ''
const money = (v: any) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : null }

/** Guesty channel → the Cloudbeds source it is entered under (the OTA collects the money: "Channel Collect"). */
const SOURCE: [RegExp, string, string][] = [
  [/airbnb/i, 'ss-285845939249280-0', 'Airbnb (API) (Channel Collect)'],
  [/booking/i, 'ss-285846157652160-0', 'Booking.com (Channel Collect)'],
  [/expedia|hotels\.?com/i, 'ss-285845759307968-0', 'Expedia (Channel Collect)'],
  [/agoda|priceline/i, 'ss-285846368755904-0', 'Agoda / Priceline (Channel Collect)'],
  [/hoteltonight/i, 'ss-285846524186816-0', 'HotelTonight (Channel Collect)'],
  [/.*/, 's-1', 'Website/Booking Engine'],
]
const sourceFor = (ch: string) => { const m = SOURCE.find(([re]) => re.test(ch))!; return { id: m[1], name: m[2] } }

export type PortPlan = {
  guestyId: string; code: string; channel: string; room: string; guest: string; email: string | null; phone: string | null
  checkIn: string; checkOut: string; nights: number; adults: number; children: number; payout: number | null
  source: { id: string; name: string }; virtualId: string | null; virtualTypeId: string | null
  state: 'ready' | 'done' | 'in_cloudbeds' | 'skip'; why?: string; cloudbedsId?: string
}
type PortRec = { cloudbedsId: string; at: string; by: string; payout: number | null; charged: number | null; adjusted: number | null; note?: string }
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

/** Every Botanica booking in Guesty that is confirmed or was stayed, with what porting it would do. */
export async function portPlans(scope: 'future' | 'past' | 'all' = 'future'): Promise<PortPlan[]> {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  let q = supabaseAdmin().from('guesty_reservations').select('id,listing_name,guest_name,guest_email,guest_phone,check_in,check_out,status,source,confirmation_code,raw')
    .ilike('listing_name', '%botanica%').in('status', ['confirmed', 'checked_in', 'checked_out', 'reserved']).order('check_in').limit(5000)
  if (scope === 'future') q = q.gte('check_out', today)
  if (scope === 'past') q = q.lt('check_out', today)
  const [{ data }, map, st] = await Promise.all([q, roomMap(), state()])
  const codes = Array.from(new Set(((data || []) as any[]).map(r => s(r.confirmation_code)).filter(Boolean)))
  // Already in Cloudbeds under the same channel code (e.g. Cloudbeds imported it when the channel was connected).
  const inCb: Record<string, string> = {}
  for (let i = 0; i < codes.length; i += 200) {
    const { data: c } = await supabaseAdmin().from('garden_reservations').select('id,raw').in('raw->>thirdPartyIdentifier', codes.slice(i, i + 200))
    for (const r of (c || []) as any[]) inCb[s(r.raw?.thirdPartyIdentifier)] = s(r.id)
  }
  return ((data || []) as any[]).map(r => {
    const raw = r.raw || {}, g = raw.guest || {}, room = num(r.listing_name), m = map[room]
    const ci = s(raw.checkInDateLocalized || r.check_in).slice(0, 10), co = s(raw.checkOutDateLocalized || r.check_out).slice(0, 10)
    const n = raw.numberOfGuests || {}
    const p: PortPlan = {
      guestyId: s(r.id), code: s(r.confirmation_code), channel: s(r.source), room,
      guest: s(g.fullName || r.guest_name).trim(), email: s(g.email || r.guest_email) || null, phone: s(g.phone || r.guest_phone) || null,
      checkIn: ci, checkOut: co, nights: Math.round((ms(co) - ms(ci)) / DAY),
      adults: Math.max(1, Number(n.numberOfAdults) || Number(raw.guestsCount) || 1), children: Number(n.numberOfChildren) || 0,
      payout: money(raw.money?.hostPayout), source: sourceFor(s(r.source)),
      virtualId: m?.virtualId || null, virtualTypeId: m?.virtualTypeId || null, state: 'ready',
    }
    if (st.done[p.guestyId]) { p.state = 'done'; p.cloudbedsId = st.done[p.guestyId].cloudbedsId }
    else if (p.code && inCb[p.code]) { p.state = 'in_cloudbeds'; p.cloudbedsId = inCb[p.code]; p.why = 'Cloudbeds already has a reservation with this channel code' }
    else if (/owner/i.test(p.channel)) { p.state = 'skip'; p.why = 'owner stay' }
    else if (!m?.virtualId || !m.virtualTypeId) { p.state = 'skip'; p.why = `no virtual room for ${room || r.listing_name}` }
    else if (!p.guest) { p.state = 'skip'; p.why = 'no guest name' }
    else if (!(p.nights > 0)) { p.state = 'skip'; p.why = 'no nights' }
    return p
  })
}

/** Port one Guesty booking. dry → only says what it would send. */
export async function portOne(guestyId: string, by: string, opts: { dry?: boolean; paymentMethod?: string } = {}) {
  const all = await portPlans('all')
  const p = all.find(x => x.guestyId === guestyId)
  if (!p) throw new Error('no such Botanica booking in Guesty (confirmed, checked in or checked out)')
  if (p.state !== 'ready') return { ok: false, plan: p, error: p.why || `already ${p.state}` }
  const lastNight = iso(ms(p.checkOut) - DAY)
  const [first, ...rest] = p.guest.split(/\s+/)
  const params: Record<string, string | number | boolean> = {
    sourceID: p.source.id, thirdPartyIdentifier: p.code, startDate: p.checkIn, endDate: p.checkOut,
    guestFirstName: first || p.guest, guestLastName: rest.join(' ') || '-', guestCountry: 'US', guestZip: '',
    guestEmail: p.email || '', guestPhone: p.phone || '',
    'rooms[0][roomTypeID]': p.virtualTypeId!, 'rooms[0][quantity]': 1,
    'adults[0][roomTypeID]': p.virtualTypeId!, 'adults[0][quantity]': p.adults,
    'children[0][roomTypeID]': p.virtualTypeId!, 'children[0][quantity]': p.children,
    paymentMethod: opts.paymentMethod || 'ebanking', sendEmailConfirmation: false,
  }
  // What stands on those nights in Cloudbeds, on this room.
  const blocks = (await cbBlocks(p.checkIn, lastNight)).filter(b => b.roomIds.includes(p.virtualId!) && b.start <= lastNight && b.end >= p.checkIn)
  const hotel = blocks.filter(b => !isOurs(b.reason))
  const ours = blocks.filter(b => isOurs(b.reason))
  if (hotel.length) return { ok: false, plan: p, error: `a hotel block is on these nights (${hotel.map(b => `"${b.reason || b.type}" ${b.start} to ${b.end}`).join('; ')}); remove it in Cloudbeds first` }
  if (opts.dry) return { ok: true, dry: true, plan: p, would: { unblock: ours.map(b => `${b.start} to ${b.end}`), postReservation: params, assign: p.virtualId, adjustTo: p.payout } }

  for (const b of ours) await cbUnblock(b.id)
  const putBack = async () => { for (const b of ours) { try { await cbBlockRoom(p.virtualId!, b.start, b.end, b.reason || `${MARK} · held in Guesty`) } catch { /* noted below */ } } }
  let res: any
  try { res = await cbPostV('v1.3', 'postReservation', params) }
  catch (e: any) { await putBack(); throw new Error(`Cloudbeds refused the reservation: ${String(e?.message || e).replace(/^Cloudbeds \w+: /, '')} (the link's blocks were put back)`) }
  const cbId = s(res?.reservationID || res?.data?.reservationID)
  if (!cbId) { await putBack(); throw new Error('Cloudbeds answered without a reservation number; the link\'s blocks were put back') }
  // Our blocks reached past this stay (two stays in one block): those nights are held again.
  for (const b of ours) {
    if (b.start < p.checkIn) await cbBlockRoom(p.virtualId!, b.start, iso(ms(p.checkIn) - DAY), b.reason).catch(() => null)
    if (b.end > lastNight) await cbBlockRoom(p.virtualId!, p.checkOut, b.end, b.reason).catch(() => null)
  }
  const notes: string[] = []
  try { await cbPostV('v1.3', 'postRoomAssign', { reservationID: cbId, newRoomID: p.virtualId!, roomTypeID: p.virtualTypeId! }) }
  catch (e: any) { notes.push(`room not assigned: ${String(e?.message || e).replace(/^Cloudbeds \w+: /, '').slice(0, 120)}`) }
  // Bring the room charges to the payout.
  let charged: number | null = null, adjusted: number | null = null
  try {
    const { data } = await cbGetV<any>('v1.3', 'getReservation', { reservationID: cbId })
    const bd = data?.balanceDetailed || {}
    charged = money(bd.subTotal ?? data?.total)
    if (p.payout != null && charged != null) {
      const diff = Math.round((p.payout - charged) * 100) / 100
      if (diff !== 0) {
        await cbPostV('v1.3', 'postAdjustment', { reservationID: cbId, type: 'rate', amount: diff, notes: `Ported from Guesty ${p.code}: set to the ${p.source.name.split(' (')[0]} payout $${p.payout.toFixed(2)}`, serviceDate: p.checkIn })
        adjusted = diff
      }
    }
  } catch (e: any) { notes.push(`payout not applied: ${String(e?.message || e).replace(/^Cloudbeds \w+: /, '').slice(0, 160)}`) }
  const rec: PortRec = { cloudbedsId: cbId, at: new Date().toISOString(), by, payout: p.payout, charged, adjusted, note: notes.join(' · ') || undefined }
  await remember(p.guestyId, rec)
  return { ok: true, plan: p, cloudbedsId: cbId, charged, adjusted, notes }
}
