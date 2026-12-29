// node lib/__tests__/field-run-rules.test.mjs
// FIELD RUN RULES (lib/briefs/field-run-rules.ts): guest in house, extension asks, recent review walks, default check-in.
const R = await import('../briefs/field-run-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const today = '2026-12-11'

// in house
const stays = [
  { listing_id: 'A', check_in: '2026-12-06', check_out: '2026-12-20', status: 'confirmed' },
  { listing_id: 'B', check_in: '2026-12-08', check_out: '2026-12-11', status: 'confirmed' },
  { listing_id: 'C', check_in: '2026-12-11', check_out: '2026-12-14', status: 'confirmed' },
  { listing_id: 'D', check_in: '2026-12-01', check_out: '2026-12-30', status: 'canceled' },
  { listing_id: 'E', check_in: '2026-12-01', check_out: '2026-12-15', status: 'inquiry' },
  { listing_id: 'F', check_in: '2026-12-09', check_out: '2026-12-13', status: 'checked_in' },
]
eq('in house to Dec 20 only for mid-stay rows', R.inHouseUntil(stays, today), { A: '2026-12-20', F: '2026-12-13' })
eq('empty', R.inHouseUntil([], today), {})

// extension asks
const msgs = [
  { reservation_id: 'r1', sender: 'guest', body: 'Can I pay to extend my stay by one day?', sent_at: '2026-12-10T19:32:55Z' },
  { reservation_id: 'r2', sender: 'host', body: 'Would you like to extend your stay?', sent_at: '2026-12-11T04:03:21Z' },
  { reservation_id: 'r3', sender: 'guest', body: 'I would like a late check-out at 4 PM', sent_at: '2026-12-10T01:00:00Z' },
  { reservation_id: 'r4', sender: 'guest', body: 'How much for one more night?', sent_at: '2026-12-01T01:00:00Z' },
  { reservation_id: 'r5', sender: 'guest', body: 'I will need to extend my stay', sent_at: '2026-12-11T02:31:43Z', is_automated: false },
  { reservation_id: 'r6', sender: 'guest', body: 'quisiera otra noche', sent_at: '2026-12-10T10:00:00Z' },
  { reservation_id: 'r9', sender: 'guest', body: 'extend please', sent_at: '2026-12-10T10:00:00Z' },
]
const asks = R.extensionAsks(['r1', 'r2', 'r3', 'r4', 'r5', 'r6'], msgs, '2026-12-08T00:00:00Z')
eq('guest asks only, recent, departing', [...asks].sort(), ['r1', 'r5', 'r6'])
ok('host offer does not count', !asks.has('r2'))
ok('late checkout does not count', !asks.has('r3'))
ok('old ask does not count', !asks.has('r4'))
ok('not departing today ignored', !asks.has('r9'))
const upd = R.extensionAsks(['r1', 'r5', 'r6'], msgs, '2026-12-08T00:00:00Z', { r1: '2026-12-11T19:30:58Z', r5: '2026-12-10T00:00:00Z' })
eq('ask handled after: reservation changed after the ask drops it (17W 401)', [...upd].sort(), ['r5', 'r6'])

// recent reviews
const rows = [
  { unit_name: 'Old', created_at: '2026-10-08T10:00:00Z' },
  { unit_name: 'A', created_at: '2026-12-10T10:00:00Z' },
  { unit_name: 'B', created_at: '2026-11-28T10:00:00Z' },
  { unit_name: 'C', created_at: '2026-11-26T10:00:00Z' },
  { unit_name: 'D', created_at: '2026-12-01T10:00:00Z' },
  { unit_name: 'E', created_at: '2026-12-02T10:00:00Z' },
  { unit_name: 'F', created_at: '2026-12-03T10:00:00Z' },
  { unit_name: 'G', created_at: '2026-12-04T10:00:00Z' },
]
eq('14 days, newest first, cap 5', R.recentReviewWalks(rows, today).map(r => r.unit_name), ['A', 'G', 'F', 'E', 'D'])
ok('two months old dropped', !R.recentReviewWalks(rows, today, 14, 50).some(r => r.unit_name === 'Old'))
ok('27 Nov is the edge', R.recentReviewWalks([{ unit_name: 'X', created_at: '2026-11-27T01:00:00Z' }], today).length === 1 && R.recentReviewWalks([{ unit_name: 'X', created_at: '2026-11-26T23:00:00Z' }], today).length === 0)

// default check-in
for (const t of ['4:00 PM', '4 PM', '4:00 pm', '', null, '16:00']) ok('default: ' + t, R.isDefaultCheckIn(t))
for (const t of ['3:00 PM', '11:00 AM', '5:00 PM', '4:30 PM']) ok('not default: ' + t, !R.isDefaultCheckIn(t))
eq('short day', R.shortDay('2026-12-20'), 'Dec 20')
eq('days before', R.daysBefore(today, 14), '2026-11-27')

// access details
eq('key sentence dropped', R.stripAccess('Guest arriving late. The key is inside the unit drawer. Extra towels.'), 'Guest arriving late. Extra towels.')
eq('lockbox clause dropped', R.stripAccess('Use the lockbox by the gate; crib requested.'), 'crib requested.')
eq('gate dropped', R.stripAccess('Crib requested. Gate opens slowly.'), 'Crib requested.')
eq('plain kept', R.stripAccess('He asked for extra towels and a crib.'), 'He asked for extra towels and a crib.')

// one row per unit (Bree 12-13: two live cleans on one unit)
const mc = R.mergeCleansByUnit([
  { lid: 'U1', unit: '17W 401', assignee: 'Alpha One', lead: 'Alpha One', state: 'scheduled', sameDayArrival: false },
  { lid: 'U2', unit: 'X 2', assignee: 'UNASSIGNED', lead: '', state: 'scheduled', sameDayArrival: false },
  { lid: 'U1', unit: '17W 401', assignee: 'Bravo Two', lead: 'Bravo Two', state: 'running', sameDayArrival: true },
  { lid: '', unit: 'no id', assignee: 'Alpha One', lead: 'Alpha One', state: 'done', sameDayArrival: false },
  { lid: 'U2', unit: 'X 2', assignee: 'Charlie Three', lead: 'Charlie Three', state: 'done', sameDayArrival: false },
])
eq('merged count', mc.length, 3)
eq('first lead keeps it, the other rides along', [mc[0].lead, mc[0].assignee], ['Alpha One', 'Alpha One, Bravo Two'])
eq('same-day and in progress carry', [mc[0].sameDayArrival, mc[0].state], [true, 'running'])
eq('an unassigned twin takes the assigned one; open while one is open', [mc[1].assignee, mc[1].lead, mc[1].state], ['Charlie Three', 'Charlie Three', 'scheduled'])
eq('no id left alone', mc[2].unit, 'no id')

// guests by first name only
eq('full name trimmed', R.firstNamesOnly('Guest Alpha Bravo called about towels.'), 'Guest Alpha called about towels.')
eq('three names trimmed', R.firstNamesOnly('guest Alpha Bee Charlie, late arrival'), 'guest Alpha, late arrival')
eq('first name alone kept', R.firstNamesOnly('Guest Alpha called.'), 'Guest Alpha called.')
eq('spanish', R.firstNamesOnly('Huésped Alpha Bravo llamó'), 'Huésped Alpha llamó')

// hidden people
eq('hidden by first + last', R.visibleNames(['Alpha One', 'Bravo Two'], ['alpha one']), ['Bravo Two'])
eq('first name alone is not enough to hide someone else', R.visibleNames(['Alpha Seven'], ['Alpha One']), ['Alpha Seven'])
eq('accents', R.visibleNames(['Ángel Three'], ['Angel Three']), [])
eq('empty list hides nothing', R.visibleNames(['Alpha One'], []), ['Alpha One'])
eq('first name alone (auto-inspection rows) is hidden', R.visibleNames(['Alpha', 'Bravo'], ['Alpha One']), ['Bravo'])
eq('first name + initial is hidden', R.visibleNames(['Alpha O.', 'Alpha Seven'], ['Alpha One']), ['Alpha Seven'])
eq('first name alone of someone else stays', R.visibleNames(['Bravo'], ['Alpha One']), ['Bravo'])

// hidden people filtered at the source (Vic 12-13): a clean led by a hidden name renders without it
const hr = R.hideInRows([
  { assignee: 'Alpha One, Bravo Two', lead: 'Alpha One', unit: 'A' },
  { assignee: 'Alpha One', lead: 'Alpha One', unit: 'B' },
  { assignee: 'UNASSIGNED', lead: '', unit: 'C' },
  { assignee: 'Bravo Two', lead: 'Bravo Two', unit: 'D' },
], ['Alpha One'], 'Office')
eq('co-held: the other person leads', [hr[0].assignee, hr[0].lead], ['Bravo Two', 'Bravo Two'])
eq('only hidden: Office, never unassigned', [hr[1].assignee, hr[1].lead], ['Office', 'Office'])
eq('unassigned untouched', hr[2].assignee, 'UNASSIGNED')
eq('others untouched', [hr[3].assignee, hr[3].lead], ['Bravo Two', 'Bravo Two'])
ok('hidden name appears nowhere', !JSON.stringify(hr).includes('Alpha'))
eq('no hidden list: same rows', R.hideInRows(hr, [], 'Office'), hr)
const merged = R.mergeCleansByUnit(R.hideInRows([
  { lid: 'U9', assignee: 'Alpha One', lead: 'Alpha One', state: 'scheduled', sameDayArrival: false },
  { lid: 'U9', assignee: 'Bravo Two', lead: 'Bravo Two', state: 'scheduled', sameDayArrival: false },
], ['Alpha One'], 'Office'))
ok('merge after hiding never brings the name back', !JSON.stringify(merged).includes('Alpha'))
// guestFirstOnly (Bree 12-23): exception lines carry the full guest name; staff see the first name only (fake names).
{
  const names = ['Zara Q. Fakename', 'Zara Fakename', 'Solo', 'Lee  Testperson']
  const d = 'Zara Q. Fakename checks out and books straight back in today, so nobody actually leaves.'
  const a = 'Do not strip the unit. Ask Zara Q. Fakename whether they want a clean.'
  ok('full name with initial -> first name', R.guestFirstOnly(d, names) === 'Zara checks out and books straight back in today, so nobody actually leaves.')
  ok('action line too', !R.guestFirstOnly(a, names).includes('Fakename') && R.guestFirstOnly(a, names).includes('Ask Zara whether'))
  ok('double spaces in the stored name still match', R.guestFirstOnly('Lee Testperson was here 9 nights.', names) === 'Lee was here 9 nights.')
  ok('case differences still match', R.guestFirstOnly('ZARA FAKENAME checks out.', names) === 'Zara checks out.')
  ok('one-word name and other text untouched', R.guestFirstOnly('Solo arrives at 4:00 PM.', names) === 'Solo arrives at 4:00 PM.')
}
console.log(`field-run-rules: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
