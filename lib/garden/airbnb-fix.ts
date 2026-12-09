// CLOUDBEDS' OWN AIRBNB IMPORTS, PUT RIGHT (Jon via Adam, 2026-12-09). Cloudbeds imports some Airbnb bookings itself
// (confirmation codes 6XJ…): some land with no room, some with a $0 total. Two fixes, each with a dry run:
//   assignVirtual(id)  → into the single room of its virtual room type ("1206", "6104 (Airbnb)"), never a physical room,
//                        and never over another live reservation on that room
//   settleToPayout(id) → a rate adjustment so the grand total = Guesty money.hostPayout for the same booking
//                        (found by thirdPartyIdentifier = Guesty confirmation_code); works without garden_port
// Rule: Airbnb / Guesty stays always go on virtual rooms, never physical (Adam, 2026-12-09).
import { supabaseAdmin } from '../supabase-admin'
import { cbGetV, cbPostV, cbPutV, getRooms, getReservations } from './cloudbeds'
import { cbBlocks } from './calendar-link'

const s = (v: any) => (v == null ? '' : String(v))
const money = (v: any) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : null }
const day = (v: any) => s(v).slice(0, 10)
const DAY = 86400000
const shift = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
/** A per-room virtual type: its name is a room number, optionally with the channel ("1206", "6104 (Airbnb)"). */
export const VIRTUAL_TYPE_RE = /^\d{3,4}[A-Za-z]?(\s*\([^)]*\))?$/

async function readRes(id: string): Promise<any> { const { data } = await cbGetV<any>('v1.3', 'getReservation', { reservationID: id }); return data || {} }
const isLive = (st: string) => !/cancel|no.?show/i.test(st)
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

/** The one Guesty booking for a Cloudbeds reservation, by its thirdPartyIdentifier (= Guesty confirmation_code). */
async function guestyFor(code: string): Promise<{ row: any } | { error: string }> {
  if (!code) return { error: 'the reservation has no thirdPartyIdentifier to find it in Guesty' }
  const { data } = await supabaseAdmin().from('guesty_reservations').select('id,confirmation_code,source,check_in,check_out,status,raw').eq('confirmation_code', code).limit(2)
  const rows = (data || []) as any[]
  return rows.length === 1 ? { row: rows[0] } : { error: rows.length ? `${rows.length} Guesty bookings have code ${code}` : `no Guesty booking with code ${code}` }
}

/**
 * A NO-SHOW THAT IS IN THE HOUSE (Adam, 2026-12-09): Cloudbeds' night audit marked in-progress Airbnb imports no_show
 * while the guests are staying. With reinstate, such a reservation is checked back in first, but only when Guesty
 * has the same booking confirmed, checked in or checked out, with the same dates, begun by today. A stay whose
 * checkout is today or past is restored too (Jon: "if it's a reservation it's a reservation"): checked in, placed on
 * its virtual room, then checked out.
 */
export async function assignVirtual(reservationID: string, dry: boolean, opts: { reinstate?: boolean } = {}) {
  const id = s(reservationID).trim()
  if (!id) return { ok: false, error: 'reservationID is required' }
  const d = await readRes(id)
  if (!d?.reservationID) return { ok: false, error: 'no such reservation in Cloudbeds' }
  const status = s(d.status).toLowerCase()
  let reinstate: null | { guestyId: string; checkIn: string; checkOut: string; out: boolean } = null
  // a reservation an earlier reinstate left at confirmed (it went no_show → confirmed, then check-in was refused) can be
  // reinstated again: the same Guesty checks apply, and it is placed and checked in from where it stands
  const stuck = opts.reinstate && /^confirmed$/.test(status) && day(d.startDate) <= todayET()
  if ((/no.?show/.test(status) || stuck) && opts.reinstate) {
    const g = await guestyFor(s(d.thirdPartyIdentifier).trim())
    if ('error' in g) return { ok: false, error: `not reinstated: ${g.error}` }
    const gi = day(g.row.check_in || g.row.raw?.checkInDateLocalized), go = day(g.row.check_out || g.row.raw?.checkOutDateLocalized), t = todayET()
    const gs = s(g.row.status || g.row.raw?.status).toLowerCase()
    if (!/confirmed|checked.?in|checked.?out/.test(gs)) return { ok: false, error: `not reinstated: Guesty has it ${gs || 'with no status'}` }
    if (gi !== day(d.startDate) || go !== day(d.endDate)) return { ok: false, error: `not reinstated: Guesty's dates ${gi} to ${go} are not Cloudbeds' ${day(d.startDate)} to ${day(d.endDate)}` }
    if (gi > t) return { ok: false, error: `not reinstated: the stay starts ${gi}, after today (${t})` }
    reinstate = { guestyId: s(g.row.id), checkIn: gi, checkOut: go, out: go <= t }
  } else if (!isLive(status)) return { ok: false, error: `the reservation is ${status}${/no.?show/.test(status) ? ' (send reinstate: true if the guest is in house)' : ''}` }
  const assigned = Array.isArray(d.assigned) ? d.assigned : []
  const open = Array.isArray(d.unassigned) ? d.unassigned : []
  // a reinstate that got its room but not its check-in finishes from there
  if (reinstate && assigned.length) {
    const has = assigned.map((a: any) => s(a.roomName || a.roomID)).join(', ')
    // virtual rooms only (Jon's rule): a stay Cloudbeds put on a physical room is reported, never checked in there,
    // because a check-in on a physical door can tie a lock code to it (Security, PR 190)
    const all = await getRooms()
    const typeOf = (a: any) => s(all.find(r => r.id === s(a.roomID))?.roomType || a.roomTypeName)
    const physical = assigned.filter((a: any) => !VIRTUAL_TYPE_RE.test(typeOf(a).trim()))
    if (physical.length) return { ok: false, error: `not reinstated: it sits on ${physical.map((a: any) => `${s(a.roomName || a.roomID)} (${typeOf(a) || 'unknown type'})`).join(', ')}, not a virtual room; move it to its virtual room by hand first` }
    const steps = `${/no.?show/.test(status) ? 'confirmed → ' : ''}checked_in${reinstate.out ? ' → checked_out' : ''}`
    if (dry) return { ok: true, dry: true, plan: { reservationID: id, status, room: has, reinstate: `${status} → ${steps} (room already on it)` } }
    const notes: string[] = []
    const put = async (st: string) => { await cbPutV('v1.3', 'putReservation', { reservationID: id, status: st, sendStatusChangeEmail: false }) }
    let inHouse = false
    try { if (/no.?show/.test(status)) await put('confirmed'); await put('checked_in'); inHouse = true } catch (e: any) { notes.push(`not checked in: ${String(e?.message || e).slice(0, 200)}`) }
    if (inHouse && reinstate.out) { try { await put('checked_out') } catch (e: any) { notes.push(`not checked out: ${String(e?.message || e).slice(0, 200)}`) } }
    const after = await readRes(id).catch(() => null)
    return { ok: inHouse, room: has, status: s(after?.status) || undefined, ...(notes.length ? { notes } : {}) }
  }
  if (assigned.length) return { ok: false, error: 'it already has a room: ' + assigned.map((a: any) => s(a.roomName || a.roomID)).join(', ') }
  if (open.length !== 1) return { ok: false, error: open.length ? `it has ${open.length} rooms to place; only one is handled here` : 'Cloudbeds shows no room to place' }
  const sub = open[0], typeId = s(sub.roomTypeID)
  const ci = day(d.startDate || sub.startDate), co = day(d.endDate || sub.endDate)
  const rooms = (await getRooms()).filter(r => r.roomTypeId === typeId)
  const typeName = s(rooms[0]?.roomType || sub.roomTypeName)
  if (rooms.length !== 1 || !VIRTUAL_TYPE_RE.test(typeName.trim())) return { ok: false, error: `room type "${typeName || typeId}" is not a one-room virtual type (${rooms.length} rooms); Airbnb stays only go on virtual rooms` }
  const room = rooms[0]
  // anyone else on that room for any of these nights (a stay that began up to 90 days before is caught too)
  const near = await getReservations({ from: shift(ci, -90), to: shift(co, 90) })
  const clash = near.filter(r => r.id !== id && isLive(r.status) && r.roomIds.includes(room.id) && s(r.checkIn) < co && s(r.checkOut) > ci)
  if (clash.length) return { ok: false, error: 'another reservation is on that room for overlapping nights', clash: clash.map(r => ({ id: r.id, status: r.status, checkIn: r.checkIn, checkOut: r.checkOut })) }
  // blocks are reported, not refused: the calendar link blocks virtual rooms for Guesty stays, which can be this very one
  const blocks = (await cbBlocks(ci, shift(co, -1)).catch(() => [])).filter(b => b.roomIds.includes(room.id)).map(b => ({ id: b.id, reason: b.reason, start: b.start, end: b.end }))
  const subId = s(sub.subReservationID)
  const plan = { reservationID: id, status, ...(reinstate ? { reinstate: `${status}${/no.?show/.test(status) ? ' → confirmed' : ''} → room → checked_in${reinstate.out ? ' → checked_out' : ''} (Guesty ${reinstate.guestyId}, ${reinstate.checkIn} to ${reinstate.checkOut})` } : {}), code: s(d.thirdPartyIdentifier), checkIn: ci, checkOut: co, roomTypeID: typeId, roomType: typeName, roomID: room.id, room: room.name, subReservationID: subId || undefined, blocks }
  if (dry) return { ok: true, dry: true, plan }
  // Cloudbeds checks a guest in only once a room is on the reservation (6XJ5UPBHP4, 2026-12-09), so a reinstate runs:
  // no_show → confirmed (no email) → room → checked_in → checked_out if the stay is over. If Cloudbeds will not move
  // the no_show to confirmed, the room goes on first and confirmed is tried again after.
  const notes: string[] = []
  const msg = (e: any) => String(e?.message || e).slice(0, 200)
  const put = async (st: string) => { await cbPutV('v1.3', 'putReservation', { reservationID: id, status: st, sendStatusChangeEmail: false }) }
  let confirmed = !/no.?show/.test(status)
  if (reinstate && !confirmed) {
    try { await put('confirmed'); confirmed = true } catch (e: any) { notes.push(`no_show → confirmed refused before the room (${msg(e)}); placing the room first`) }
  }
  try { await cbPostV('v1.3', 'postRoomAssign', { reservationID: id, ...(subId ? { subReservationID: subId } : {}), newRoomID: room.id, roomTypeID: typeId }) }
  catch (e: any) { notes.push(`room not assigned: ${msg(e)}`) }
  let after = await readRes(id).catch(() => null)
  const now: string[] = (Array.isArray(after?.assigned) ? after.assigned : []).map((a: any) => s(a.roomID))
  const placed = now.includes(room.id)
  if (reinstate && placed) {
    let inHouse = false
    try {
      if (!confirmed) { await put('confirmed'); confirmed = true }
      await put('checked_in'); inHouse = true
    } catch (e: any) { notes.push(`not checked in: ${msg(e)}; it has its room, status ${confirmed ? 'confirmed' : status}`) }
    if (inHouse && reinstate.out) {
      try { await put('checked_out') } catch (e: any) { notes.push(`not checked out: ${msg(e)}`) }
    }
    after = await readRes(id).catch(() => after)
  } else if (reinstate && !placed) notes.push(`no room, so not checked in; status is now ${s(after?.status) || (confirmed ? 'confirmed' : status)}`)
  return { ok: placed, plan, status: s(after?.status) || undefined, assigned: now, ...(notes.length ? { notes } : {}), ...(placed ? {} : { error: 'Cloudbeds took the call but the room does not show on the reservation yet' }) }
}

export async function settleToPayout(reservationID: string, dry: boolean, by: string) {
  const id = s(reservationID).trim()
  if (!id) return { ok: false, error: 'reservationID is required' }
  const d = await readRes(id)
  if (!d?.reservationID) return { ok: false, error: 'no such reservation in Cloudbeds' }
  const code = s(d.thirdPartyIdentifier).trim()
  if (!code) return { ok: false, error: 'the reservation has no thirdPartyIdentifier to find it in Guesty' }
  const { data } = await supabaseAdmin().from('guesty_reservations').select('id,confirmation_code,source,check_in,status,raw').eq('confirmation_code', code).limit(2)
  const rows = (data || []) as any[]
  if (rows.length !== 1) return { ok: false, error: rows.length ? `${rows.length} Guesty bookings have code ${code}` : `no Guesty booking with code ${code}` }
  const g = rows[0], payout = money(g.raw?.money?.hostPayout)
  if (payout == null) return { ok: false, error: `Guesty has no host payout on ${code}` }
  const charged = money(d?.balanceDetailed?.grandTotal ?? d?.total)
  if (charged == null) return { ok: false, error: 'Cloudbeds shows no total to adjust' }
  const cut = Math.round((charged - payout) * 100) / 100
  const channel = s(g.source || 'Airbnb').split(' (')[0]
  const plan = { reservationID: id, code, guestyId: s(g.id), payout, charged, adjustment: cut, serviceDate: day(d.startDate || g.check_in) }
  if (cut === 0) return { ok: true, dry, plan, note: 'already equal to the payout' }
  if (dry) return { ok: true, dry: true, plan }
  // Cloudbeds subtracts an adjustment's amount: a positive cut lowers the total, a negative one (a $0 total) raises it
  await cbPostV('v1.3', 'postAdjustment', { reservationID: id, type: 'rate', amount: cut, notes: `Total = ${channel} payout $${payout.toFixed(2)} (Guesty ${code}), set by ${by}`, serviceDate: plan.serviceDate })
  const after = await readRes(id).catch(() => null)
  return { ok: true, plan, total: money(after?.balanceDetailed?.grandTotal ?? after?.total), balance: money(after?.balance) }
}

/**
 * TAKE ONE ROOM OUT OF A BLOCK THAT HAS ALREADY STARTED (Adam, 2026-12-09). In-house Airbnb imports cannot be placed on
 * their virtual room while an old block covers it (the Nov 10 "AIRBNB" block over 32 rooms, the per-room "Lighthouse
 * link" holds), and deleteRoomBlock refuses a started block. Cloudbeds' reference for putRoomBlock sends the block's
 * whole room list ("All rooms for room block"), so this re-sends the block with the same dates and reason minus one
 * room. Whether Cloudbeds accepts an edit to a started or ended block is not documented (its help centre says a
 * block past its end date can no longer be edited), so the call is tried and Cloudbeds' own answer is returned.
 * With ending:true and a block that is that room alone, the block is cut to end today instead (the nights already
 * gone stay held; it frees today onward). Dry run first: it changes nothing and says what would be sent.
 */
export async function releaseBlockRoom(input: { blockId: string; roomId: string; near?: string; ending?: boolean }, dry: boolean, by: string) {
  const blockId = s(input.blockId).trim(), roomId = s(input.roomId).trim()
  if (!/^\d+$/.test(blockId) || !roomId) return { ok: false, error: 'blockId (digits) and roomId are required' }
  const t = todayET()
  const near = /^\d{4}-\d{2}-\d{2}$/.test(s(input.near)) ? s(input.near) : t
  const found = (await cbBlocks(shift(near, -45), shift(near, 30))).find(b => b.id === blockId)
  if (!found) return { ok: false, error: `no block ${blockId} touches ${shift(near, -45)} to ${shift(near, 30)}; send near: a date inside the block` }
  const cbEnd = shift(found.end, 1)   // Cloudbeds' endDate: the morning after the last night held
  const plan: any = { blockId, reason: found.reason, type: found.type, start: found.start, lastNight: found.end, ended: found.end < t, rooms: found.roomIds.length }
  if (!found.roomIds.includes(roomId)) {
    const rooms = await getRooms().catch(() => [])
    const r = rooms.find(x => x.id === roomId)
    return { ok: false, plan, error: `room ${r ? r.name : roomId} is not listed on this block (it may be held through its linked physical room: ${found.roomIds.slice(0, 40).join(', ')})` }
  }
  const rest = found.roomIds.filter(id => id !== roomId)
  let body: Record<string, string>
  if (rest.length) {
    body = { roomBlockID: blockId, roomBlockReason: found.reason.slice(0, 120), startDate: found.start, endDate: cbEnd }
    rest.forEach((id, i) => { body[`rooms[${i}][roomID]`] = id })
    plan.change = `re-send the block with ${rest.length} rooms (room ${roomId} taken out), same dates and reason`
  } else if (input.ending) {
    if (found.end < t) return { ok: false, plan, error: 'this one-room block is already over; there is nothing left to cut' }
    body = { roomBlockID: blockId, roomBlockReason: found.reason.slice(0, 120), startDate: found.start, endDate: t > found.start ? t : shift(found.start, 1), 'rooms[0][roomID]': roomId }
    plan.change = `end the block on ${body.endDate} (frees ${body.endDate} onward; earlier nights stay held)`
  } else return { ok: false, plan, error: 'this room is the only one on the block; send ending: true to cut it to end today instead' }
  if (dry) return { ok: true, dry: true, plan }
  try { await cbPutV('v1.3', 'putRoomBlock', body) }
  catch (e: any) { return { ok: false, plan, error: `Cloudbeds refused: ${String(e?.message || e).slice(0, 300)}` } }
  const after = (await cbBlocks(shift(near, -45), shift(near, 30)).catch(() => [])).find(b => b.id === blockId)
  const freed = !after || !after.roomIds.includes(roomId) || (input.ending && after.end < found.end)
  // The whole list was re-sent, so the block must now hold exactly the other rooms: one that dropped off is named so it
  // can be put back (Security, PR 192), never left unblocked in silence.
  const lost = after && rest.length ? rest.filter(id => !after.roomIds.includes(id)) : []
  console.log('[garden] releaseBlockRoom', JSON.stringify({ by, blockId, roomId, change: plan.change, freed, lost }))
  if (lost.length) return { ok: false, plan, by, freed: !!freed, lost, error: `the block lost ${lost.length} other room(s) as well: ${lost.join(', ')}; put them back on block ${blockId}` }
  return { ok: !!freed, plan, by, after: after ? { rooms: after.roomIds.length, lastNight: after.end } : 'block gone', ...(freed ? {} : { error: 'Cloudbeds took the call but the room is still on the block' }) }
}
