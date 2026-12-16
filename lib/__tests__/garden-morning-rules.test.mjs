// node lib/__tests__/garden-morning-rules.test.mjs
// GARDEN HOTEL MORNING rules (lib/briefs/garden-morning-rules.ts).
const R = await import('../briefs/garden-morning-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const today = '2026-12-11', tomorrow = '2026-12-12'
const roomName = { r101: '101', r102: '102', r201: '201', r202: '202', r1101: '1101', v1: 'Virtual 1' }
const physical = new Set(['r101', 'r102', 'r201', 'r202', 'r1101'])
const G = (name, people = '2') => ({ name, people })
const rows = [
  { room: '201', roomId: 'r201', area: '200s', type: 'checkout', state: 'todo', out: G('Zed Out'), in: null },
  { room: '101', roomId: 'r101', area: '100s', type: 'turn', state: 'waiting', out: G('Ann Out'), in: G('Bo In', '3'), assignedTo: 'Maria Clean' },
  { room: '102', roomId: 'r102', area: '100s', type: 'stayover', state: 'todo', out: null, in: null },
  { room: '202', roomId: 'r202', area: '200s', type: 'arrival', state: 'ready', out: null, in: G('Cy In') },
  { room: '1101', roomId: 'r1101', area: '1000s', type: 'turn', state: 'todo', out: G('Di Out'), in: G('Ed In', '2+1') },
]
const tomorrowRows = [
  { room: '102', roomId: 'r102', area: '100s', type: 'arrival', state: 'planned', out: null, in: G('T1') },
  { room: '201', roomId: 'r201', area: '200s', type: 'arrival', state: 'planned', out: null, in: G('T2') },
]
const reservations = [
  { id: 'n1', guest_name: 'Fay Noroom Smith', check_in: today, check_out: '2026-12-14', status: 'confirmed', room_ids: [], adults: 2, children: 1 },
  { id: 'n2', guest_name: 'Virtual Only', check_in: today, check_out: '2026-12-12', status: 'confirmed', room_ids: ['v1'], adults: 1 },
  { id: 'n3', guest_name: 'Cancelled', check_in: today, check_out: '2026-12-12', status: 'canceled', room_ids: [], adults: 1 },
  { id: 'v9', guest_name: 'Vera Virtual', check_in: '2026-12-08', check_out: today, status: 'checked_in', room_ids: ['v1'], adults: 2 },
  { id: 't1', guest_name: 'Tom Noroom', check_in: tomorrow, check_out: '2026-12-13', status: 'confirmed', room_ids: [], adults: 1 },
]
const blocks = [
  { room_ids: ['r202'], kind: 'out_of_service', reason: 'AC leak, door code 4821 changed', start_date: '2026-12-09', end_date: '2026-12-13' },
  { room_ids: ['r102'], kind: 'blocked', reason: 'Old block', start_date: '2026-11-01', end_date: '2026-11-05' },
  { room_ids: ['v1'], kind: 'blocked', reason: 'virtual', start_date: '2026-12-01', end_date: null },
  { room_ids: ['r201'], kind: 'blocked', reason: 'Lighthouse link · Direct · Mel Guest · GY-abc123', start_date: '2026-12-10', end_date: '2026-12-12' },
  { room_ids: ['r1101'], kind: 'blocked', reason: 'AIRBNB', start_date: '2026-12-10', end_date: '2026-12-12' },
]
const doubles = [{ room: '1101', from: '2026-12-12', to: '2026-12-14', kind: 'double' }, { room: '201', from: '2026-12-20', to: '2026-12-22', kind: 'double' }, { room: '102', from: today, to: tomorrow, kind: 'drift' }]
const m = R.gardenModel({ today, tomorrow, rows, tomorrowRows, reservations, blocks, roomName, physical, doubles, stayoverSkipped: 0, extraOos: ['r201'] })

eq('counts', m.counts, { arrivals: 5, departures: 4, turns: 2, checkouts: 1, virtualOut: 1, stayovers: 1, stayoversSkipped: 0, oos: 1, held: 0, noRoom: 2 })
eq('fix first kinds in order', m.fixFirst.map(f => f.kind), ['noroom', 'noroom', 'double', 'oos'])
ok('no-room line uses first name and guests', m.fixFirst[0].fact.startsWith('Fay (3 guests) arrives today, 3 nights'))
ok('virtual-room booking counts as no room', m.fixFirst.some(f => f.fact.startsWith('Virtual (1 guest)')))
ok('cancelled not counted', !m.fixFirst.some(f => /Cancelled/.test(f.fact)))
eq('only doubles overlapping today or tomorrow', m.fixFirst.filter(f => f.kind === 'double').map(f => f.room), ['1101'])
ok('arrival into OOS room flagged', m.fixFirst.some(f => f.kind === 'oos' && f.room === '202'))
eq('turns first, then checkouts; by floor', m.turns.map(t => t.room), ['101', '1101', '201'])
eq('turn row', m.turns[0], { room: '101', area: '100s', kind: 'turn', out: 'Ann', in: 'Bo', party: '3 guests', state: 'waiting', who: 'Maria' })
eq('oos list (expired and virtual dropped)', m.oos.map(o => o.room), ['202'])
eq('oos shows the category only', m.oos[0].reason, 'maintenance')
eq('oos until', m.oos[0].until, 'Dec 13')
eq('tomorrow', m.tomorrow, { arrivals: 3, rooms: ['102', '201'], more: 1 })
eq('header departures equal the turns section', m.counts.departures, m.turns.length + m.virtualOut.length)
eq('virtual checkouts by first name', m.virtualOut, ['Vera'])
eq('header no-room equals fix-first no-room lines', m.counts.noRoom, m.fixFirst.filter(f => f.kind === 'noroom').length)
eq('subject', R.gardenSubject(m, 'Fri, Dec 11'), 'Garden Hotel · Fri, Dec 11 · 5 in · 4 out · 2 turns · 2 unassigned rooms')
eq('first name', R.firstName('  ana María Pérez '), 'Ana')
eq('caps calmed', R.firstName('MONICA'), 'Monica')
ok('booking holds are not out of service', !m.oos.some(o => /Mel|GY-|AIRBNB/.test(o.reason + o.room)) && !m.oos.some(o => o.room === '201' || o.room === '1101'))
eq('party', R.partyOf(2, 0), '2')
ok('long reason cut at a word', R.blockReason('Water damage in the bathroom ceiling after the unit above flooded, contractor booked').endsWith('…'))
eq('empty reason', R.blockReason(''), 'Out of service')
eq('pest', R.oosCategory('Guest checked out reported bedbugs. Blocking it'), 'pest check')
eq('owner', R.oosCategory('Owner stay hold'), 'owner hold')
eq('heater', R.oosCategory('Replacing Hot water Heater'), 'maintenance')
eq('other', R.oosCategory('Hold for Mel'), 'blocked')
eq('guests word', [R.guestsWord('1+1'), R.guestsWord('1'), R.guestsWord('')], ['2 guests', '1 guest', ''])
ok('no-room fix row has no room label', m.fixFirst[0].room === '')

const many = R.gardenModel({ today, tomorrow, rows: [], tomorrowRows: Array.from({ length: 8 }, (_, i) => ({ room: String(300 + i), roomId: 'x' + i, area: '300s', type: 'arrival', state: 'planned', out: null, in: G('X') })), reservations: [], blocks: [], roomName, physical })
eq('tomorrow first five + more', many.tomorrow, { arrivals: 8, rooms: ['300', '301', '302', '303', '304'], more: 3 })

console.log(`garden-morning-rules: ${pass}/${pass + fail}`)
if (fail) process.exit(1)

// Virtual twins (Adam, 12-11): a booking on a virtual room is in the physical room of the same name.
{
  const rn = { p1102: '1102', p1205: '1205', p6103: '6103' }
  const ph = new Set(['p1102', 'p1205', 'p6103'])
  const vn = { v1102: '1102', v1205: '1205', v6103: '6103' }
  const rws = [{ room: '1102', roomId: 'p1102', area: '1000s', type: 'arrival', state: 'ready', out: null, in: { name: 'New Guest', people: '2' } }]
  const res = [
    { id: 'a', guest_name: 'OLD guest', check_in: '2026-12-08', check_out: today, status: 'checked_in', room_ids: ['v1102'], adults: 2 },
    { id: 'b', guest_name: 'Solo Out', check_in: '2026-12-09', check_out: today, status: 'checked_out', room_ids: ['v1205'], adults: 1 },
    { id: 'c', guest_name: 'Virt In', check_in: today, check_out: '2026-12-13', status: 'confirmed', room_ids: ['v6103'], adults: 2 },
  ]
  const mv = R.gardenModel({ today, tomorrow, rows: rws, tomorrowRows: [], reservations: res, blocks: [], roomName: rn, physical: ph, virtualName: vn })
  eq('virtual checkout + physical arrival = turn', mv.turns.find(t => t.room === '1102'), { room: '1102', area: '1000s', kind: 'turn', out: 'Old', in: 'New', party: '2 guests', state: 'waiting', who: '' })
  eq('virtual checkout alone = checkout by room', mv.turns.find(t => t.room === '1205')?.kind, 'checkout')
  eq('virtual arrival counted, not no-room', [mv.counts.arrivals, mv.counts.noRoom], [2, 0])
  eq('nothing left on "no room"', mv.virtualOut, [])
  eq('departures', mv.counts.departures, 2)
}
// Virtual stayovers (Adam, 12-11): a checked-in guest on a virtual room is a stayover in its twin, once.
{
  const rn = { p1: '1203', p2: '2209', p3: '6101' }
  const ph = new Set(['p1', 'p2', 'p3'])
  const vn = { v1: '1203', v2: '2209', v3: '6101' }
  const rws = [
    { room: '1203', roomId: 'p1', area: '1000s', type: 'stayover', state: 'skip', out: null, in: null },
    { room: '6101', roomId: 'p3', area: '6000s', type: 'arrival', state: 'ready', out: null, in: { name: 'Arr', people: '1' } },
  ]
  const res = [
    { id: 's1', guest_name: 'Dup', check_in: '2026-12-08', check_out: '2026-12-14', status: 'checked_in', room_ids: ['v1'], adults: 1 },
    { id: 's2', guest_name: 'Air', check_in: '2026-12-08', check_out: '2026-12-14', status: 'checked_in', room_ids: ['v2'], adults: 2 },
    { id: 's3', guest_name: 'Busy', check_in: '2026-12-08', check_out: '2026-12-14', status: 'checked_in', room_ids: ['v3'], adults: 2 },
    { id: 's4', guest_name: 'Never', check_in: '2026-12-08', check_out: '2026-12-14', status: 'confirmed', room_ids: ['v2'], adults: 2 },
  ]
  const ms = R.gardenModel({ today, tomorrow, rows: rws, tomorrowRows: [], reservations: res, blocks: [], roomName: rn, physical: ph, virtualName: vn, stayoverSkipped: 1 })
  const mvac = R.gardenModel({ today, tomorrow, rows: [], tomorrowRows: [], reservations: [], blocks: [], roomName: {}, physical: new Set(), vacantCheckedIn: ['417', '221'] })
  eq('vacant checked-in rooms = one fix line', mvac.fixFirst.map(f => [f.kind, f.room]), [['vacant', '221, 417']])
  const mvo = R.gardenModel({ today, tomorrow, rows: [], tomorrowRows: [], reservations: [], blocks: [{ start_date: today, end_date: tomorrow, room_ids: ['p203'], reason: 'AC leak' }], roomName: { p203: '203' }, physical: new Set(['p203']), vacantCheckedIn: ['203', '221'] })
  eq('vacant + blocked = one Check room line, not in Out of service (Bree/Adam 12-12, 203)', [mvo.fixFirst.map(f => [f.kind, f.room]), mvo.oos.length], [[['vacant', '203'], ['vacant', '221']], 0])
  ok('conflict line names the block', /checked in, but the room is blocked \(maintenance, until Dec 12\) and shows vacant/.test(mvo.fixFirst[0].fact), mvo.fixFirst[0].fact)
  // Adam 12-12: end date works like a checkout; guest holds apart; a blocked room with a checked-in guest is a conflict;
  // every room of a multi-room stay is a stayover.
  const T2 = '2026-12-12', T3 = '2026-12-13'
  const rn2 = { a: '4103', b: '1206', c: '2206', d: '203', e: '218', f: '1204' }
  const ph2 = new Set(Object.keys(rn2))
  const bl2 = [
    { room_ids: ['a'], reason: 'AC repair', start_date: '2026-12-08', end_date: T2 },
    { room_ids: ['b'], reason: 'same guest extended his stay through Airbnb', start_date: '2026-12-10', end_date: '2026-12-14' },
    { room_ids: ['c'], reason: 'Held for direct Stay guest', start_date: '2026-12-10', end_date: '2026-12-16' },
    { room_ids: ['d'], reason: 'shower not working', start_date: '2026-12-10', end_date: T3 },
    { room_ids: ['f'], reason: 'Owner use', start_date: '2026-12-10', end_date: '2026-12-20' },
  ]
  const rs2 = [{ id: 'm1', guest_name: 'Alpha', check_in: '2026-12-10', check_out: '2026-12-15', status: 'checked_in', room_ids: ['d', 'e'], adults: 3 }]
  const m2 = R.gardenModel({ today: T2, tomorrow: T3, rows: [], tomorrowRows: [], reservations: rs2, blocks: bl2, roomName: rn2, physical: ph2 })
  eq('out of service tonight only: start <= today < end, owner hold stays', m2.oos.map(o => o.room), ['1204'])
  eq('guest holds listed apart, no names', m2.held.map(h => [h.room, h.reason]), [['1206', 'held for a guest'], ['2206', 'held for a guest']])
  eq('blocked room with a checked-in guest = one Check room line', m2.fixFirst.map(f => [f.kind, f.room]), [['vacant', '203']])
  eq('multi-room stay counts both rooms', m2.counts.stayovers, 2)
  ok('guest hold reason never printed', !JSON.stringify(m2).includes('Airbnb'))
  eq('virtual stayover added once, twin with work not doubled', [ms.counts.stayovers, ms.counts.stayoversSkipped], [2, 1])
  // Jon 12-16: an Airbnb (API) stay gets no stayover clean, by source; an Expedia stay on a virtual room keeps it.
  const resAir = res.map(r => r.id === 's2' ? { ...r, source: 'Airbnb (API)' } : r.id === 's1' ? { ...r, source: 'Expedia' } : r)
  const ma = R.gardenModel({ today, tomorrow, rows: rws, tomorrowRows: [], reservations: resAir, blocks: [], roomName: rn, physical: ph, virtualName: vn, stayoverSkipped: 1 })
  eq('an Airbnb stay on a virtual room is not a stayover; Expedia on a virtual room is', ma.counts.stayovers, ms.counts.stayovers - 1)
}
eq('guesty out of order', R.oosCategory('Lighthouse link · Guesty block Emergency out of order'), 'out of order')
eq('guesty other', R.oosCategory('Lighthouse link · Guesty block Other'), 'blocked')
eq('guesty real reason', R.oosCategory('Lighthouse link · Guesty block Pipe leak'), 'blocked (reason: Pipe Leak)')
ok('guesty block is not a hold', !R.isBookingHold({ reason: 'Lighthouse link · Guesty block Other' }))
ok('booking hold is a hold', R.isBookingHold({ reason: 'Lighthouse link · Direct · Mel · GY-1' }))
console.log(`garden-morning-rules (virtual): ${pass}/${pass + fail}`)
if (fail) process.exit(1)
