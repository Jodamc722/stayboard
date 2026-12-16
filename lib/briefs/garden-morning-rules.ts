// GARDEN HOTEL MORNING — the rules (Jon, 2026-12-11: "kill the Botanica one, re-create the Garden one from
// Cloudbeds"; scope: the whole hotel, all 155 rooms; format by Team Briefs,
// /mnt/project-files/team-briefs/garden-morning-brief-format.md). Pure, so it is tested
// (lib/__tests__/garden-morning-rules.test.mjs). lib/briefs/garden-morning.ts loads the Cloudbeds rows
// (lib/garden/hk-plan, garden_reservations, garden_room_blocks, the calendar audit) and renders the model.
// No money, no reviews, no Guesty data, no other buildings, guest first names only, never a door code.

export type GRow = {
  room: string; roomId: string; area: string; type: 'turn' | 'checkout' | 'stayover' | 'arrival' | 'dirty'; state: string
  out: { name: string; people: string } | null; in: { name: string; people: string; checkIn?: string } | null
  assignedTo?: string | null
}
export type GRes = { id: string; guest_name?: string | null; check_in: string; check_out: string; status?: string | null; room_ids?: string[] | null; adults?: number | null; children?: number | null; source?: string | null }
export type GBlock = { room_ids?: string[] | null; kind?: string | null; reason?: string | null; start_date?: string | null; end_date?: string | null }
export type GDouble = { room: string; from: string; to: string; kind: string; detail?: string }

export type FixLine = { kind: 'noroom' | 'double' | 'oos' | 'vacant'; room: string; fact: string; next: string }
export type TurnLine = { room: string; area: string; kind: 'turn' | 'checkout'; out: string; in: string; party: string; state: string; who: string }
export type OosLine = { room: string; reason: string; until: string }
export type GardenModel = {
  date: string
  counts: { arrivals: number; departures: number; turns: number; checkouts: number; virtualOut: number; stayovers: number; stayoversSkipped: number; oos: number; held: number; noRoom: number }
  fixFirst: FixLine[]
  turns: TurnLine[]
  /** Checkouts today booked on a virtual room (ported Guesty bookings): Cloudbeds doesn't say which room to clean. First names. */
  virtualOut: string[]
  oos: OosLine[]
  /** Blocks that hold a room for a guest (an extension, a direct hold): not broken rooms, listed apart. No names. */
  held: OosLine[]
  tomorrow: { arrivals: number; rooms: string[]; more: number }
}

const LIVE = /^(confirmed|not_confirmed|checked_in|checked_out)$/i
const s = (v: any) => (v == null ? '' : String(v))
/**
 * AIRBNB GETS NO STAYOVER CLEAN (Jon, 2026-12-16: "Airbnbs only get a checkout clean unless it's a HotelTonight booking").
 * By the booking's SOURCE (an Airbnb / Vrbo source, never HotelTonight), never by the room: virtual rooms also carry
 * Expedia, Booking.com, website and HotelTonight bookings. The same rule as noStayoverClean() in
 * lib/garden/botanica-turnover-rules.ts (written out here because this file imports nothing, so its tests run in plain
 * node); lib/__tests__/garden-morning-rules.test.mjs checks the two agree.
 */
export const noStayoverClean = (source: any) => !/hotel\s*tonight/i.test(s(source)) && /\b(airbnb|vrbo|homeaway)\b/i.test(s(source))
/** "ana MARÍA pérez" → "Ana". Calmed case: Cloudbeds names come in all caps or all lower. */
export const firstName = (n: any) => { const w = s(n).trim().split(/\s+/)[0] || ''; return w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : '' }

/**
 * A block that holds a booking is not out of service (12-11 preview: "Lighthouse link · Direct · <guest> · <code>"
 * and bare channel names like "AIRBNB" are the calendar link holding a Guesty or channel booking). Those are
 * left out of Out of service and never printed (they carry guest names and booking codes).
 */
export const isBookingHold = (b: { reason?: any; kind?: any }) => {
  const r = s(b.reason)
  // "Lighthouse link · Guesty block …" is a real Guesty block mirrored (Adam, 12-11: 2205 "Emergency out of order").
  if (/^\s*lighthouse link\b/i.test(r)) return !/guesty block/i.test(r)
  return /^\s*(airbnb\d?|vrbo|homeaway|booking(\.com)?|expedia|guesty|hoteltonight|direct)\s*$/i.test(r)
}
/** A block that holds a room for a GUEST (Adam 12-12: 1206 "same guest extended his stay through Airbnb", 2206 held
 *  for a direct guest): not out of service; its own "held for a guest" line. An owner hold stays out of service. */
export const isGuestHold = (b: { reason?: any; kind?: any }) => {
  const t = s(b.reason) + ' ' + s(b.kind)
  if (/\bowner\b/i.test(t)) return false
  return /\b(guest|extend(?:ed|ing|s)?|extension|held for|hold for|reserved for)\b/i.test(t)
}
export const partyOf = (adults: any, children: any) => `${Number(adults) || 0}${Number(children) ? '+' + Number(children) : ''}`
/** "Dec 20" from YYYY-MM-DD. */
export function mdy(ymd: string): string {
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s(ymd))
  return m ? `${M[Number(m[2]) - 1]} ${Number(m[3])}` : s(ymd)
}
/**
 * OUT OF SERVICE, CATEGORY ONLY (Team Briefs, PR 254): the block note is free text ("guest reported bedbugs…") and
 * this email goes to vendor recipients. The email says the kind; the full note stays on the board.
 */
export function oosCategory(reason: any, kind?: any): string {
  const t = (s(reason) + ' ' + s(kind)).toLowerCase()
  // A mirrored Guesty block names its type: "Guesty block Emergency out of order", "Guesty block Other".
  const gb = /guesty block\s+([a-z /-]{1,40})/i.exec(s(reason))
  if (gb) { const kindTxt = gb[1].trim().toLowerCase(); if (/out of order|emergency/.test(kindTxt)) return 'out of order'; if (/owner/.test(kindTxt)) return 'owner hold'; if (/maint/.test(kindTxt)) return 'maintenance'; if (/^(other|blocked?|none|n\/?a|-)?$/i.test(gb[1].trim())) return 'blocked'; return `blocked (reason: ${gb[1].trim().split(/\s+/).slice(0, 3).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ')})` }
  if (/pest|bed ?bugs?|roach|termite|rodent|mice|\brats?\b|exterminat|fumigat/.test(t)) return 'pest check'
  if (/\bowner\b/.test(t)) return 'owner hold'
  if (/repair|leak|water|heater|\bac\b|a\/c|hvac|plumb|electric|paint|maint|broken|replac|fix|mold|ceiling|renovat|construct/.test(t)) return 'maintenance'
  return 'blocked'
}
/** "1+1" → "2 guests", "1" → "1 guest". */
export function guestsWord(people: any): string {
  const n = s(people).split('+').reduce((a, x) => a + (Number(x) || 0), 0)
  return n ? `${n} ${n === 1 ? 'guest' : 'guests'}` : ''
}
/** A block's reason, without anything that looks like a code, at most 60 characters on a word. */
export function blockReason(r: any): string {
  let t = s(r).replace(/\s+/g, ' ').trim()
  t = t.replace(/\b(?:code|c[oó]digo|pin|clave|lockbox|keypad|combo|door|gate|lock)\b[^.;,]{0,20}\d{3,8}/gi, m => m.replace(/\d{3,8}/g, '').trim())
  t = t.replace(/\b\d{4,8}\s*#/g, '').trim()
  if (t.length > 60) { const c = t.slice(0, 59); const sp = c.lastIndexOf(' '); t = (sp > 30 ? c.slice(0, sp) : c).replace(/[\s,;:·—-]+$/, '') + '…' }
  return t || 'Out of service'
}

/** 216 → "200s", 2207 → "2000s" (lib/garden/hk-plan areaOf). */
const areaOfName = (name: string) => { const d = s(name).replace(/\D/g, ''); return d.length >= 4 ? d[0] + '000s' : d.length === 3 ? d[0] + '00s' : 'Other' }
const ORDER: Record<string, number> = { todo: 0, cleaning: 1, waiting: 2, inspect: 3, planned: 4, ready: 5, skip: 6, done: 7 }
const roomCmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

export function gardenModel(input: {
  today: string; tomorrow: string
  rows: GRow[]; tomorrowRows: GRow[]
  reservations: GRes[]            // live and cancelled rows that touch today or tomorrow, any room
  blocks: GBlock[]                // garden_room_blocks overlapping today
  roomName: Record<string, string>
  physical: Set<string>           // physical room ids (155)
  virtualName?: Record<string, string>  // virtual room id → its name, which is the unit number of its physical twin
  extraOos?: string[]             // rooms Cloudbeds marks blocked or not active, by id
  doubles?: GDouble[]             // calendar audit items of kind 'double'
  stayoverSkipped?: number
  vacantCheckedIn?: string[]     // rooms with a checked-in guest that Cloudbeds shows vacant (hkPlan)
}): GardenModel {
  const { today, tomorrow, rows, tomorrowRows, reservations, blocks, roomName, physical } = input
  const live = (reservations || []).filter(r => LIVE.test(s(r.status)))
  // VIRTUAL ROOMS (Adam, 12-11): Guesty bookings ported into Cloudbeds sit on virtual rooms, whose name is the unit
  // number of their physical twin. A booking on one is in that physical room.
  const physByName: Record<string, string> = {}
  for (const id of Array.from(physical)) if (roomName[id]) physByName[roomName[id]] = id
  const twinOf = (id: string): string | null => physical.has(id) ? id : (input.virtualName && input.virtualName[id] && physByName[input.virtualName[id]]) || null
  const roomOf = (r: GRes): string | null => { for (const id of (r.room_ids || [])) { const t = twinOf(s(id)); if (t) return t } return null }
  /** Every physical room a booking sits on (Adam 12-12: 2108+220 and 203+218 are one reservation, two rooms). */
  const roomsOf = (r: GRes): string[] => Array.from(new Set((r.room_ids || []).map(id => twinOf(s(id))).filter((x): x is string => !!x)))
  // Rooms with a checked-in guest tonight (in before today or today, out after today).
  const inHouseIds = new Set<string>()
  for (const r of live.filter(x => /checked_in/i.test(s(x.status)) && s(x.check_in) <= today && s(x.check_out) > today)) for (const id of roomsOf(r)) inHouseIds.add(id)
  const onPhysical = (r: GRes) => !!roomOf(r)

  // Out of service TONIGHT: a block counts when start <= today < end. The end date works like a checkout (Adam 12-12:
  // 6201's block ends Dec 12 and it has an arrival tonight), so a block ending today has freed the room.
  const tonight = (b: GBlock) => (!b.start_date || s(b.start_date) <= today) && (!b.end_date || s(b.end_date) > today)
  const oosBy: Record<string, OosLine> = {}
  const heldBy: Record<string, OosLine> = {}
  const holdIds = new Set<string>()
  for (const b of blocks || []) {
    if (isBookingHold(b)) { if (tonight(b)) for (const id of (b.room_ids || [])) holdIds.add(s(id)); continue }
    if (!tonight(b)) continue
    const guestHold = isGuestHold(b)
    for (const id of (b.room_ids || [])) {
      if (!physical.has(s(id))) continue
      const until = b.end_date ? mdy(s(b.end_date)) : 'no end date'
      if (guestHold) { holdIds.add(s(id)); if (!heldBy[s(id)]) heldBy[s(id)] = { room: roomName[s(id)] || s(id), reason: 'held for a guest', until }; continue }
      if (!oosBy[s(id)]) oosBy[s(id)] = { room: roomName[s(id)] || s(id), reason: oosCategory(b.reason, b.kind), until }
    }
  }
  // A room Cloudbeds flags blocked only because a booking hold sits on it is not out of service either.
  for (const id of input.extraOos || []) if (physical.has(s(id)) && !oosBy[s(id)] && !holdIds.has(s(id))) oosBy[s(id)] = { room: roomName[s(id)] || s(id), reason: 'blocked', until: 'no end date' }
  // A blocked room with a guest checked in is a CONFLICT, not out of service (Adam/Bree 12-12, 203: guest in 203+218,
  // 203 blocked "shower not working"). Said once, under Check room, with the block's category; never in Out of service.
  const vacNames = new Set((input.vacantCheckedIn || []).filter(Boolean).map(s))
  const conflicts: OosLine[] = []
  for (const [id, o] of Object.entries(oosBy)) if (inHouseIds.has(id) || vacNames.has(o.room)) { conflicts.push(o); delete oosBy[id] }
  const oos = Object.values(oosBy).sort((a, b) => roomCmp(a.room, b.room))
  const held = Object.entries(heldBy).filter(([id]) => !oosBy[id] && !inHouseIds.has(id)).map(([, h]) => h).sort((a, b) => roomCmp(a.room, b.room))
  const oosIds = new Set(Object.keys(oosBy))

  // Fix first.
  const fixFirst: FixLine[] = []
  const noRoomToday = live.filter(r => s(r.check_in) === today && !onPhysical(r))
  for (const r of noRoomToday.sort((a, b) => s(a.guest_name).localeCompare(s(b.guest_name)))) {
    fixFirst.push({ kind: 'noroom', room: '', fact: `${firstName(r.guest_name) || 'Guest'} (${guestsWord(partyOf(r.adults, r.children))}) arrives today, ${(() => { const n = Math.round((Date.parse(r.check_out) - Date.parse(r.check_in)) / 86400000); return n + (n === 1 ? ' night' : ' nights') })()}, with no room assigned`, next: 'Assign a room in Cloudbeds before check-in.' })
  }
  for (const d of (input.doubles || []).filter(x => x.kind === 'double' && s(x.from) <= tomorrow && s(x.to) > today).sort((a, b) => roomCmp(a.room, b.room))) {
    fixFirst.push({ kind: 'double', room: d.room, fact: `double booked ${mdy(d.from)} to ${mdy(d.to)}`, next: 'Move one booking in Cloudbeds.' })
  }
  for (const r of rows.filter(x => x.in && oosIds.has(x.roomId)).sort((a, b) => roomCmp(a.room, b.room))) {
    fixFirst.push({ kind: 'oos', room: r.room, fact: `${firstName(r.in!.name) || 'Guest'} arrives today into a room that is out of service (${oosBy[r.roomId].reason})`, next: 'Move the guest or clear the block.' })
  }

  // A checked-in guest in a room Cloudbeds shows vacant (Adam, 12-11): a missed status or a guest in the wrong room.
  // A blocked room with a guest in it: one Check room line each (Bree 12-12: 203 sat in Out of service AND check room).
  for (const c of conflicts.sort((a, b) => roomCmp(a.room, b.room))) fixFirst.push({ kind: 'vacant', room: c.room, fact: `guest checked in, but the room is blocked (${c.reason}, until ${c.until})${vacNames.has(c.room) ? ' and shows vacant' : ''}`, next: 'Confirm where the guest is, then clear the block or move the guest in Cloudbeds.' })
  const conflictNames = new Set(conflicts.map(c => c.room))
  const vac = Array.from(vacNames).filter(x => !conflictNames.has(x)).sort(roomCmp)
  if (vac.length) fixFirst.push({ kind: 'vacant', room: vac.join(', '), fact: 'guest checked in but the room shows vacant in Cloudbeds', next: 'Confirm the guest is in this room and fix the status.' })

  // Turns today: same-day turns first, then checkouts with no arrival. Grouped by floor in the renderer.
  const allRows: GRow[] = rows.map(r => ({ ...r }))
  const byRoomId: Record<string, GRow> = {}
  for (const r of allRows) byRoomId[r.roomId] = r
  const guestOf = (r: GRes) => ({ name: s(r.guest_name), people: partyOf(r.adults, r.children) })
  const isVirtualOnly = (r: GRes) => !(r.room_ids || []).some(id => physical.has(s(id))) && !!roomOf(r)
  for (const r of live.filter(x => s(x.check_out) === today && s(x.check_in) < today && isVirtualOnly(x))) {
    const id = roomOf(r)!, row = byRoomId[id]
    const st = /checked_in/i.test(s(r.status)) ? 'waiting' : 'todo'
    if (row && row.type === 'arrival') { row.type = 'turn'; row.out = guestOf(r); row.state = st === 'waiting' ? 'waiting' : row.state }
    else if (!row) { const nr: GRow = { room: roomName[id] || id, roomId: id, area: areaOfName(roomName[id] || id), type: 'checkout', state: st, out: guestOf(r), in: null }; allRows.push(nr); byRoomId[id] = nr }
  }
  for (const r of live.filter(x => s(x.check_in) === today && isVirtualOnly(x))) {
    const id = roomOf(r)!, row = byRoomId[id]
    if (row && row.type === 'checkout') { row.type = 'turn'; row.in = guestOf(r) }
    else if (!row) { const nr: GRow = { room: roomName[id] || id, roomId: id, area: areaOfName(roomName[id] || id), type: 'arrival', state: 'todo', out: null, in: guestOf(r) }; allRows.push(nr); byRoomId[id] = nr }
  }
  const turns: TurnLine[] = allRows.filter(r => r.type === 'turn' || r.type === 'checkout')
    .map(r => ({ room: r.room, area: r.area, kind: r.type as 'turn' | 'checkout', out: firstName(r.out?.name), in: r.type === 'turn' ? firstName(r.in?.name) : '', party: guestsWord((r.type === 'turn' ? r.in?.people : r.out?.people) || ''), state: r.state, who: firstName(r.assignedTo) }))
    .sort((a, b) => (a.kind === 'turn' ? 0 : 1) - (b.kind === 'turn' ? 0 : 1) || roomCmp(a.area, b.area) || (ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9) || roomCmp(a.room, b.room))

  // Departures on a virtual room (Guesty bookings ported to Cloudbeds go to virtual rooms, Jon 2026-12-09): the
  // guest leaves a real room today, but Cloudbeds doesn't say which. Counted in departures and listed by name.
  // Any departure still on no room at all (not even a virtual twin) is listed by name.
  const virtualOut = live.filter(r => s(r.check_out) === today && s(r.check_in) < today && !onPhysical(r)).map(r => firstName(r.guest_name) || 'Guest').sort()
  const nTurn = turns.filter(t => t.kind === 'turn').length
  const nOut = turns.filter(t => t.kind === 'checkout').length
  // Stayovers: hkPlan's physical rows, plus guests in house on a virtual room whose physical twin has no other work
  // today. Skipped stayovers stay in the count. Airbnb stays (by source) are not stayovers (Jon 12-16, noStayoverClean).
  const stayRooms = new Set(rows.filter(r => r.type === 'stayover').map(r => r.roomId))
  // Every room of an in-house booking counts (multi-room stays, and a blocked room a guest is in: Adam 12-12).
  for (const r of live.filter(x => s(x.check_in) < today && s(x.check_out) > today && /checked_in/i.test(s(x.status)) && !noStayoverClean(x.source))) {
    for (const id of roomsOf(r)) if (!byRoomId[id]) stayRooms.add(id)
  }
  const stayovers = stayRooms.size
  const arrivalsRoomed = allRows.filter(r => !!r.in).length

  // Tomorrow: arrivals by room (forecast), first five rooms, plus bookings with no room.
  const tomSet = new Set(tomorrowRows.filter(r => !!r.in).map(r => r.room))
  // Tomorrow's arrivals on a virtual room are in their physical twin (hkPlan reads physical rooms only).
  for (const r of live.filter(x => s(x.check_in) === tomorrow && isVirtualOnly(x))) tomSet.add(roomName[roomOf(r)!] || '')
  tomSet.delete('')
  const tomIn = Array.from(tomSet).sort(roomCmp)
  const noRoomTom = live.filter(r => s(r.check_in) === tomorrow && !onPhysical(r)).length
  const tomTotal = tomIn.length + noRoomTom

  return {
    date: today,
    counts: { arrivals: arrivalsRoomed + noRoomToday.length, departures: nTurn + nOut + virtualOut.length, turns: nTurn, checkouts: nOut, virtualOut: virtualOut.length, stayovers, stayoversSkipped: input.stayoverSkipped || 0, oos: oos.length, held: held.length, noRoom: noRoomToday.length },
    fixFirst, turns, virtualOut, oos, held,
    tomorrow: { arrivals: tomTotal, rooms: tomIn.slice(0, 5), more: Math.max(0, tomTotal - Math.min(5, tomIn.length)) },
  }
}

/**
 * The plain subject (format: "Garden Hotel · Fri, Dec 11 · 46 in · 33 out · N turns · N unassigned rooms").
 * "Unassigned rooms" = arrivals with no room assigned, the same number as the header and Fix first.
 */
export function gardenSubject(m: GardenModel, niceDay: string): string {
  const u = m.counts.noRoom
  return `Garden Hotel · ${niceDay} · ${m.counts.arrivals} in · ${m.counts.departures} out · ${m.counts.turns} ${m.counts.turns === 1 ? 'turn' : 'turns'} · ${u} unassigned ${u === 1 ? 'room' : 'rooms'}`
}
