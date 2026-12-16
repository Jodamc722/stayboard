// node lib/__tests__/botanica-turnover.test.mjs
// BOTANICA CHECKOUTS & STAYOVERS FOR SLACK (lib/garden/botanica-turnover-rules.ts, Jon 2026-12-16).
const R = await import('../garden/botanica-turnover-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const date = '2026-12-16'
const rooms = [
  { id: 'p203', name: '203', occupied: true },
  { id: 'p218', name: '218', occupied: true },
  { id: 'p2108', name: '2108', occupied: true },
  { id: 'p301', name: '301', occupied: true },
  { id: 'p302', name: '302', occupied: true },
  { id: 'p1109', name: '1109', occupied: true, dnd: true },
  { id: 'p411', name: '411', occupied: true, refused: true },
  { id: 'p412', name: '412', occupied: false },
  { id: 'p5101', name: '5101', occupied: true },
  { id: 'p5103', name: '5103', occupied: null },
  { id: 'p6102', name: '6102', occupied: true },
  { id: 'p6203', name: '6203', occupied: true },
  { id: 'p1105', name: '1105', occupied: true },
  { id: 'v6102', name: '6102', virtual: true },
  { id: 'v6203', name: '6203', virtual: true },
  { id: 'v1105', name: '1105', virtual: true },
  { id: 'p6105', name: '6105', occupied: true },
  { id: 'v6105', name: '6105', virtual: true },
  { id: 'p316', name: '316', occupied: true },
  { id: 'p4106', name: '4106', occupied: true },
  { id: 'p1106', name: '1106', occupied: true },
  { id: 'p5205', name: '5205', occupied: true },
  { id: 'v5205', name: '5205', virtual: true },
  { id: 'p6103', name: '6103', occupied: true },
]
const res = [
  // Checkouts
  { id: 'h1', guest_name: 'CLAUDIA maria PEREZ', check_in: '2026-12-12', check_out: date, status: 'checked_in', room_ids: ['p203'], source: 'Expedia' },
  { id: 'h2', guest_name: 'Victoria Smith', check_in: '2026-12-15', check_out: date, status: 'checked_out', room_ids: ['p301'], source: 'HotelTonight' },
  { id: 'h3', guest_name: 'Two Rooms', check_in: '2026-12-14', check_out: date, status: 'checked_in', room_ids: ['p2108', 'p218'], source: 'Booking.com' },
  { id: 'a1', guest_name: 'Taniyah Jones', check_in: '2026-12-12', check_out: date, status: 'checked_in', room_ids: ['v6102'], source: 'Airbnb (API)' },
  { id: 'a2', guest_name: 'Expedia OnVirtual', check_in: '2026-12-14', check_out: date, status: 'confirmed', room_ids: ['v1105'], source: 'Expedia' },
  { id: 'a3', guest_name: 'nora noroom', check_in: '2026-12-15', check_out: date, status: 'checked_in', room_ids: [], source: 'Airbnb (API)' },
  { id: 'x1', guest_name: 'Cancelled Out', check_in: '2026-12-14', check_out: date, status: 'canceled', room_ids: ['p302'], source: 'Expedia' },
  { id: 'x2', guest_name: 'Same Day', check_in: date, check_out: date, status: 'confirmed', room_ids: ['p302'], source: 'Expedia' },
  // Stayovers
  { id: 's1', guest_name: 'Stay One', check_in: '2026-12-14', check_out: '2026-12-18', status: 'checked_in', room_ids: ['p302'], source: 'Expedia' },
  { id: 's2', guest_name: 'Airbnb Stay', check_in: '2026-12-09', check_out: '2026-12-20', status: 'checked_in', room_ids: ['v6203'], source: 'Airbnb (API)' },
  { id: 's3', guest_name: 'Dnd Guest', check_in: '2026-11-30', check_out: '2026-12-21', status: 'checked_in', room_ids: ['p1109'], source: 'Walk-In' },
  { id: 's4', guest_name: 'Refused', check_in: '2026-12-06', check_out: '2027-01-05', status: 'checked_in', room_ids: ['p411'], source: 'Walk-In' },
  { id: 's5', guest_name: 'Empty Room', check_in: '2026-12-15', check_out: '2026-12-19', status: 'checked_in', room_ids: ['p412'], source: 'Expedia' },
  { id: 's6', guest_name: 'Never Came', check_in: '2026-12-15', check_out: '2026-12-18', status: 'confirmed', room_ids: ['p5103'], source: 'Expedia' },
  { id: 's7', guest_name: 'Left Early', check_in: '2026-12-14', check_out: '2026-12-18', status: 'checked_out', room_ids: ['p5101'], source: 'Expedia' },
  { id: 's8', guest_name: 'No Service', check_in: '2026-12-15', check_out: '2026-12-18', status: 'checked_in', room_ids: ['p5101'], source: 'Expedia' },
  { id: 's10', guest_name: 'Ht Virtual', check_in: '2026-12-15', check_out: '2026-12-18', status: 'checked_in', room_ids: ['v6105'], source: 'HotelTonight' },
  { id: 's11', guest_name: 'Ht Physical', check_in: '2026-12-14', check_out: '2026-12-20', status: 'checked_in', room_ids: ['p316'], source: 'Hotel Tonight' },
  { id: 's12', guest_name: 'Airbnb Physical', check_in: '2026-12-14', check_out: '2026-12-17', status: 'checked_in', room_ids: ['p4106'], source: 'Airbnb (API)' },
  { id: 's13', guest_name: 'Vrbo NoRoomType', check_in: '2026-12-14', check_out: '2026-12-18', status: 'checked_in', room_ids: ['p1106'], source: 'Vrbo' },
  { id: 'h4', guest_name: 'Tonya HotelTonight', check_in: '2026-12-14', check_out: date, status: 'checked_in', room_ids: ['v1105'], source: 'HotelTonight' },
  { id: 's14', guest_name: 'Expedia Virtual', check_in: '2026-12-13', check_out: '2026-12-19', status: 'checked_in', room_ids: ['v5205'], source: 'Expedia' },
  { id: 'a4', guest_name: 'Abe AirbnbPhysical', check_in: '2026-12-13', check_out: date, status: 'checked_in', room_ids: ['p6103'], source: 'Airbnb (API)' },
  { id: 's9', guest_name: 'Arrives Today', check_in: date, check_out: '2026-12-18', status: 'confirmed', room_ids: ['p5103'], source: 'Expedia' },
]
const notes = { h1: { lco: '1 PM' }, a1: { lco: 'late' }, s8: { nohk: true } }
const m = R.turnoverModel({ date, live: true, reservations: res, rooms, notes, checkOutTime: '11:00' })

// The split
// By SOURCE, never by room (2026-12-16 data check: virtual rooms carry Expedia, Booking.com, website and HotelTonight too).
eq('hotel checkouts, by room, one line per room', m.hotel.map(l => l.room), ['203', '218', '301', '1105', '1105', '2108'])
ok('an Expedia checkout on a virtual room is Hotel', m.hotel.some(l => l.guest === 'Expedia' && l.room === '1105'))
ok('the HotelTonight checkout on a virtual room is Hotel', m.hotel.some(l => l.guest === 'Tonya' && l.room === '1105'))
ok('an Airbnb (API) checkout on a physical room is Airbnb', m.airbnb.some(l => l.guest === 'Abe' && l.room === '6103'))
eq('airbnb checkouts: virtual twin room number, then no-room last', m.airbnb.map(l => l.room), ['6102', '6103', 'no room yet'])
ok('an Airbnb source with no room is Airbnb side', m.airbnb.some(l => l.guest === 'Nora' && l.room === 'no room yet'))
ok('cancelled and same-day bookings are not checkouts', ![...m.hotel, ...m.airbnb].some(l => /Cancelled|Same/.test(l.guest)))
eq('first name only, case calmed', m.hotel[0].guest, 'Claudia')
eq('late checkout time from the notes', m.hotel[0].time, 'late checkout 1 PM')
eq('late checkout with no time', m.airbnb.find(l => l.room === '6102').time, 'late checkout')
ok('checked out already is marked', m.hotel.find(l => l.room === '301').left === true)
eq('counts', m.counts, { checkouts: 9, hotel: 6, airbnb: 3, stayovers: 4, skipped: 3 })

// The stayover rule
// Jon 12-16: Airbnb gets a checkout clean only; HotelTonight keeps its stayover, on a virtual room or a physical one.
eq('stayovers (no Airbnb; HotelTonight and Expedia on virtual rooms kept)', m.stayovers, [{ room: '302', night: 3, of: 4, guest: 'Stay' }, { room: '316', night: 3, of: 6, guest: 'Ht' }, { room: '5205', night: 4, of: 6, guest: 'Expedia' }, { room: '6105', night: 2, of: 3, guest: 'Ht' }])
ok('an Expedia stay on a virtual room gets its stayover', m.stayovers.some(x => x.room === '5205'))
ok('an Airbnb stay on a virtual room gets no stayover', !m.stayovers.some(x => x.room === '6203'))
ok('an Airbnb-source stay on a physical room gets no stayover', !m.stayovers.some(x => x.room === '4106'))
ok('a Vrbo stay gets no stayover', !m.stayovers.some(x => x.room === '1106'))
ok('Airbnb stays are not on the skip line either', !m.skipped.some(x => ['6203', '4106', '1106'].includes(x.room)))
eq('noStayoverClean by source', ['Airbnb (API)', 'Vrbo', 'Expedia', 'HotelTonight', 'Hotel Tonight', 'Booking.com', 'Website/Booking Engine', null].map(R.noStayoverClean), [true, true, false, false, false, false, false, false])
const GM = await import('../briefs/garden-morning-rules.ts')
eq('the morning email uses the same rule', ['Airbnb (API)', 'Vrbo', 'Expedia', 'HotelTonight', 'Hotel Tonight', 'Booking.com', 'Website/Booking Engine', null].map(GM.noStayoverClean), ['Airbnb (API)', 'Vrbo', 'Expedia', 'HotelTonight', 'Hotel Tonight', 'Booking.com', 'Website/Booking Engine', null].map(R.noStayoverClean))
eq('skipped (DND, refused, no-service note)', m.skipped, [{ room: '411', why: 'refused' }, { room: '1109', why: 'DND' }, { room: '5101', why: 'no service' }])
ok('a checked-in guest in a room Cloudbeds shows empty is left off', !m.stayovers.some(x => x.room === '412'))
ok('a confirmed booking that never arrived is not a stayover', !m.stayovers.some(x => x.room === '5103'))
ok('an arrival today is not a stayover', !m.stayovers.some(x => x.room === '5103'))

// Forecast (not today): no room flags, confirmed counts
const f = R.turnoverModel({ date, live: false, reservations: res, rooms, notes })
ok('forecast counts a confirmed stay', f.stayovers.some(x => x.room === '5103'))
ok('forecast ignores DND (a live flag)', f.stayovers.some(x => x.room === '1109'))
ok('forecast still honours a no-service note', f.skipped.some(x => x.room === '5101' && x.why === 'no service'))

// Night x of y
const one = R.turnoverModel({ date, live: false, reservations: [{ id: 'n', guest_name: 'N', check_in: '2026-12-15', check_out: '2026-12-17', status: 'confirmed', room_ids: ['p302'] }], rooms })
eq('night 2 of 2 on the last night', one.stayovers[0], { room: '302', night: 2, of: 2, guest: 'N' })

// Late checkout parsing
eq('LCO 1pm', R.lateCheckout(['PP - LCO 1pm JL']), '1 PM')
eq('late check out until 12:30', R.lateCheckout(['Late check out until 12:30']), '12:30 PM')
eq('LCO @ 2', R.lateCheckout(['LCO @ 2']), '2 PM')
eq('LCO alone', R.lateCheckout(['Premium VIP - LCO']), 'late')
eq('LCO with vouchers is not a time', R.lateCheckout(['LCO, 2 Vouchers']), 'late')
eq('no LCO', R.lateCheckout(['PP - (2 Vouchers)']), null)
eq('clock', [R.clock('11:00'), R.clock('13:30'), R.clock('00:15')], ['11 AM', '1:30 PM', '12:15 AM'])

// The message: clean tables (Jon 12-16: "Make it a clean table", "super clean")
const text = R.turnoverText(m)
const lines = text.split('\n')
eq('header and summary', lines.slice(0, 2), ['*Botanica · Wed, Dec 16*', '9 checkouts (6 hotel · 3 Airbnb) · 4 stayovers · 3 skip'])
ok('sections in order, one blank line between', /\n\n\*Checkouts \(11 AM\)\*\n```\n/.test(text) && /```\n\n\*Stayover cleans\*\n```\n/.test(text) && /```\n\nSkip today \(DND \/ no service\): 411, 1109, 5101$/.test(text))
ok('no double blank lines, no trailing spaces', !/\n\n\n/.test(text) && !/ +\n/.test(text) && !/ $/.test(text))
const outTable = text.split('```')[1].trim().split('\n')
eq('checkouts table header', outTable[0], 'Room  Guest     Type    Note')
eq('a checkout row: room right-aligned, late time', outTable.find(l => /Claudia/.test(l)), ' 203  Claudia   Hotel   late 1 PM')
eq('checked out note', outTable.find(l => /Victoria/.test(l)), ' 301  Victoria  Hotel   checked out')
eq('airbnb row', outTable.find(l => /Taniyah/.test(l)), '6102  Taniyah   Airbnb  late')
eq('no room sorts last as a dash', outTable[outTable.length - 1], '   —  Nora      Airbnb')
eq('checkouts sorted by room, both types together', outTable.slice(1).map(l => l.trim().split(/\s+/)[0]), ['203', '218', '301', '1105', '1105', '2108', '6102', '6103', '—'])
const stayTable = text.split('```')[3].trim().split('\n')
eq('stayover table', stayTable, ['Room  Night  Guest', ' 302  3/4    Stay', ' 316  3/6    Ht', '5205  4/6    Expedia', '6105  2/3    Ht'])
ok('every row fits a phone (36 wide or less)', [...outTable, ...stayTable].every(l => l.length <= 36))
ok('names cut to 10', R.cut('Christopherson') === 'Christophe')
ok('no emoji', !/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(text))
ok('the skip line names rooms only', !/Dnd Guest|Refused|No Service/.test(text))
ok('no surnames in the post', !/Perez|Smith|Jones/.test(text))
const empty = R.turnoverText(R.turnoverModel({ date, live: true, reservations: [], rooms }))
ok('empty sections say none', (empty.match(/_none_/g) || []).length === 2 && empty.startsWith('*Botanica · Wed, Dec 16*\n0 checkouts (0 hotel · 0 Airbnb) · 0 stayovers'))
// A very full day: the stayover table moves to the thread; everything stays under the outbox limit.
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i))
const big = { ...m, hotel: many(60, i => ({ room: String(1000 + i), guest: 'Guestname', time: null, left: false, side: 'hotel' })), stayovers: many(90, i => ({ room: String(2000 + i), night: 2, of: 4, guest: 'Guestname' })) }
big.counts = { ...m.counts, hotel: 60, checkouts: 63, stayovers: 90 }
const bp = R.turnoverParts(big)
ok('full day: body and thread each fit', bp.body.length <= R.MAX_CHARS && !!bp.thread && bp.thread.length <= R.MAX_CHARS)
ok('full day: body points at the thread', bp.body.includes('_Stayover cleans (90) are in the thread._') && bp.thread.startsWith('*Stayover cleans*'))
const huge = { ...big, hotel: many(155, i => ({ room: String(1000 + i), guest: 'Guestname', time: null, left: false, side: 'hotel' })) }
const hp = R.turnoverParts(huge)
ok('huge day: cut with +N more and still fits', hp.body.length <= R.MAX_CHARS && /\+\d+ more/.test(hp.body))
ok('a normal day is one post', R.turnoverParts(m).thread === null)

// When it posts
eq('off', R.postDue({ on: false, time: '07:15', nowMin: 7 * 60 + 15, alreadyToday: false }).due, false)
eq('due at the time', R.postDue({ on: true, time: '07:15', nowMin: 7 * 60 + 15, alreadyToday: false }).due, true)
eq('not before', R.postDue({ on: true, time: '07:15', nowMin: 7 * 60, alreadyToday: false }).due, false)
eq('once a day', R.postDue({ on: true, time: '07:15', nowMin: 8 * 60, alreadyToday: true }).due, false)
eq('not 3 hours late', R.postDue({ on: true, time: '07:15', nowMin: 10 * 60 + 15, alreadyToday: false }).due, false)

// Settings ship off, on #vr-botanica, 7:15
eq('defaults', R.mergeSlackSettings(null), { on: false, time: '07:15', channel: 'C0B8VTD0BFC' })
eq('bad values fall back', R.mergeSlackSettings({ on: 'yes', time: '03:00', channel: 'general' }), { on: false, time: '07:15', channel: 'C0B8VTD0BFC' })
eq('kept values', R.mergeSlackSettings({ on: true, time: '7:30', channel: 'C0B1H079CF3' }), { on: true, time: '07:30', channel: 'C0B1H079CF3' })

console.log(`botanica-turnover: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
