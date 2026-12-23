// node lib/__tests__/garden-v1.test.mjs
// /api/v1/garden/* shaping (lib/garden/v1-feed.ts): no guest details ever, ranges capped, sides and virtual rooms right.
const F = await import('../garden/v1-feed.ts')
const S = await import('../api-key-scope.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// A row as the database could return it if someone widened the select: every PII field present.
const row = { id: 'R1', status: 'confirmed', check_in: '2026-12-20', check_out: '2026-12-23', nights: 3, room_ids: ['p1', 'v1'], room_names: ['1206', '6104 (Airbnb)'],
  source: 'Airbnb', total: 900.5, room_revenue: 800, taxes_fees: 100.5, balance: 0, booked_at: '2026-12-01T10:00:00Z', modified_at: null, tpi: 'HMABC123',
  guest_name: 'Jane Guest', guest_email: 'jane@example.com', guest_phone: '+1 555 0100', raw: { guest: 'x' }, note: 'door code 4821', adults: 2 }
const rooms = new Map([['p1', { id: 'p1', name: '1206', type: 'King Suite', virtual: false, side: 'garden' }], ['v1', { id: 'v1', name: '6104 (Airbnb)', type: '6104 (Airbnb)', virtual: true, side: 'botanica' }]])
const bot = new Set(['6104'])
const id = x => x
const out = F.shapeGardenRes(row, rooms, bot, true, id)
const keys = Object.keys(out)
ok('no PII key in a row', F.PII_KEYS.every(k => !keys.includes(k)))
ok('no guest value anywhere in a row', !/Jane|example\.com|555 0100|4821/.test(JSON.stringify(out)))
ok('the select itself never names a guest column', !/guest|email|phone|note|adults|children/.test(F.GARDEN_RES_COLS.replace('thirdPartyIdentifier', '')))
eq('rooms, types, virtual flags', [out.room_names, out.room_types, out.virtual], [['1206', '6104 (Airbnb)'], ['King Suite', '6104 (Airbnb)'], [false, true]])
eq('side is by channel: an Airbnb stay is botanica whatever its rooms', out.scope, 'botanica')
eq('HotelTonight is garden, even on a Botanica room', F.shapeGardenRes({ ...row, source: 'HotelTonight', room_ids: ['v1'], room_names: ['6104 (Airbnb)'] }, rooms, bot, true, id).scope, 'garden')
eq('every other channel is garden', ['Expedia', 'Booking.com', 'Walk-In', ''].map(src => F.shapeGardenRes({ ...row, source: src }, rooms, bot, true, id).scope), ['garden', 'garden', 'garden', 'garden'])
eq('money when the key has dollars', [out.total, out.room_revenue, out.taxes_fees, out.balance], [900.5, 800, 100.5, 0])
eq('booking id and OTA id kept', [out.id, out.third_party_id], ['R1', 'HMABC123'])
const noMoney = F.shapeGardenRes(row, rooms, bot, false, id)
eq('no dollars without money on the key', [noMoney.total, noMoney.room_revenue, noMoney.taxes_fees, noMoney.balance], [null, null, null, null])
const unknownRoom = F.shapeGardenRes({ ...row, room_ids: ['zz'], room_names: ['6104'] }, rooms, bot, true, id)
eq('a room not in the index: side still by channel, virtual unknown', [unknownRoom.scope, unknownRoom.virtual], ['botanica', [null]])
eq('free text goes through the cleaner', F.shapeGardenRes({ ...row, source: 'call 305-555-0100' }, rooms, bot, true, x => x.replace(/\d/g, '#')).source, 'call ###-###-####')

// ranges
eq('default range is today → +30', F.gardenRange({}, '2026-12-11'), { from: '2026-12-11', to: '2027-01-10' })
ok('366 days is allowed', !('error' in F.gardenRange({ from: '2026-12-11', to: '2027-12-11' }, '2026-12-11')))
ok('367 days is refused', 'error' in F.gardenRange({ from: '2026-12-11', to: '2027-12-12' }, '2026-12-11'))
ok('from after to is refused', 'error' in F.gardenRange({ from: '2026-12-11', to: '2026-12-10' }, '2026-12-11'))

// OOO
const blocks = [
  { room_ids: ['p1', 'v1'], kind: 'out_of_service', start_date: '2026-12-10', end_date: '2026-12-12' },
  { room_ids: ['p2'], kind: 'blocked_dates', start_date: '2026-12-11', end_date: '2026-12-11' },
  { room_ids: ['p1'], kind: 'out_of_service', start_date: '2026-12-11', end_date: '2026-12-11' },
]
eq('OOO counts physical rooms once a day; date blocks are not OOO', F.oooByDay(blocks, '2026-12-11', '2026-12-13', new Set(['v1'])), { '2026-12-11': 1, '2026-12-12': 1 })

// daily
eq('daily row', F.dailyRow({ date: '2026-12-11', inv: 100, rns: 80, rev: 16000, cleaning: 1200 }, 3, true), { date: '2026-12-11', rooms_available: 100, rooms_sold: 80, ooo: 3, rate_missing_nights: 0, occupancy: 80, adr: 200, revpar: 160, room_revenue: 16000, cleaning: 1200 })
const um = F.dailyRow({ date: 'd', inv: 100, rns: 80, rev: 16000, cleaning: 0, unpriced: 16 }, 0, true, 400)
eq('nights with no rate are sold but out of ADR; share of hotel nights', [um.rooms_sold, um.rate_missing_nights, um.adr, um.share_of_hotel_nights], [80, 16, 250, 20])
const dn = F.dailyRow({ date: 'd', inv: 0, rns: 0, rev: 0, cleaning: 0 }, 0, false)
eq('daily without dollars or rooms', [dn.occupancy, dn.adr, dn.revpar, dn.room_revenue], [null, null, null, null])

// scope
ok('garden is a key scope', S.cleanFeatures(['garden']).includes('garden'))
ok('a key without garden cannot read it', !S.scopeAllows(['reservations', 'money'], 'garden'))
ok('a key with garden can', S.scopeAllows(['garden'], 'garden'))

console.log(`garden-v1: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
