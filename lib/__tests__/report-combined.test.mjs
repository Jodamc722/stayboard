// node lib/__tests__/report-combined.test.mjs
// Combined / whole-building listings and never-sellable units in the owner review's denominator
// (lib/report-combined.ts). Names are the real Capri and Lucerne shapes; every figure is made up.
const C = await import('../report-combined.ts')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)

eq('unit keys', ['Capri 101 - 1BR', '101/1 Lucerne - STU', 'Capri 115/116', 'Capri 109/110 - 2br/2ba', '101 Lucerne FULL 4BR', 'Capri 205 - 30day min', 'No number', 'Arya 1002-1 - Studio', 'Arya 1002 Full - 2BR', 'Arya 2004/1 - Studio'].map(C.unitKey),
  ['101', '101/1', '115/116', '109/110', '101', '205', null, '1002/1', '1002', '2004/1'])

const L = (id, name, building, o = {}) => ({ id, name, building, ...o })
const all = [
  L('c109', 'Capri 109 - Studio', 'Capri'), L('c115', 'Capri 115 - 1BR', 'Capri'), L('c116', 'Capri 116 - Suite', 'Capri'),
  L('c205', 'Capri 205 - 30day min', 'Capri', { minNights: 30 }),
  L('c109110', 'Capri 109/110 - 2br/2ba', 'Capri'), L('c115116', 'Capri 115/116', 'Capri'),
  L('l1', '101/1 Lucerne - STU', 'Lucerne'), L('l2', '101/2 Lucerne - STU', 'Lucerne'), L('l3', '101/3 Lucerne - STU', 'Lucerne'), L('l4', '101/4 Lucerne - STU', 'Lucerne'),
  L('lfull', '101 Lucerne FULL 4BR', 'Lucerne'),
]
const combos = C.findCombos(all)
const by = Object.fromEntries(combos.map(c => [c.id, c.components]))
eq('three combined listings found', combos.map(c => c.id).sort(), ['c109110', 'c115116', 'lfull'])
eq('115/116 -> its two halves', by.c115116, ['c115', 'c116'])
eq('109/110 -> the half we have (110 is not on the account)', by.c109110, ['c109'])
eq('FULL -> the rooms numbered under it', by.lfull, ['l1', 'l2', 'l3', 'l4'])
ok('a Lucerne room "101/1" is a unit, not a combined listing', !combos.some(c => c.id === 'l1'))
eq('a FULL with no numbered parts is NOT spread over the building', C.findCombos([L('a', 'Tower 1', 'T'), L('b', 'Tower 2', 'T'), L('f', 'Tower FULL', 'T')]), [])
eq('components never cross buildings', C.findCombos([L('x', 'Capri 115', 'Capri'), L('y', 'Other 116', 'Other'), L('z', 'Other 115/116', 'Other')])[0].components, ['y'])
eq('a pair with neither half on the account is not combined', C.findCombos([L('p', 'Nomad 801/802', 'Nomad'), L('q', 'Nomad 409', 'Nomad')]), [])

// ---- Arya: the real names (guesty_listings, 2026-12-16), building rolled up to "Arya" ----
const A = (id, name, status = 'active') => L(id, name, 'Arya', { status })
const arya = [
  A('a1001', 'Arya 1001 - 2BR', 'inactive'), A('a1002f', 'Arya 1002 Full - 2BR'), A('a1002_1', 'Arya 1002-1 - Studio'), A('a1002_2', 'Arya 1002-2 - 1BR'),
  A('a1003', 'Arya 1003 - Studio', 'inactive'), A('a1012_1', 'Arya 1012/1 - Studio'), A('a1012_2', 'Arya 1012/2 - Studio'), A('a1115', 'Arya 1115 - Studio'),
  A('a1404', 'Arya 1404 - 1BR'), A('a1418f', 'Arya 1418 Full - 2BR'), A('a1418_1', 'Arya 1418/1 - Studio'), A('a1418_2', 'Arya 1418/2 - 1BR'),
  A('a1704f', 'Arya 1704 Full - 2BR'), A('a1704_1', 'Arya 1704/1 - Studio'), A('a1704_2', 'Arya 1704/2 - Studio'),
  A('a1705', 'Arya 1705 - 2BR'), A('a1705_1', 'Arya 1705/1 - Suite'), A('a1705_2', 'Arya 1705/2 - Studio'),
  A('a1908_1', 'Arya 1908/1 - Studio', 'inactive'), A('a1908_2', 'Arya 1908/2 - Studio', 'inactive'),
  A('a2004f', 'Arya 2004 FULL - 2BR'), A('a2004_1', 'Arya 2004/1 - Studio'), A('a2004_2', 'Arya 2004/2 - Studio'),
  A('a906_1', 'Arya 906/1 - Studio'), A('a906_2', 'Arya 906/2 - Studio'), A('a915', 'Arya 915 - Studio'),
]
const ac = Object.fromEntries(C.findCombos(arya).map(c => [c.id, c.components]))
eq('Arya 1002 Full -> its hyphenated halves only (not 1115, 1404, 1705, 2004/1…)', ac.a1002f, ['a1002_1', 'a1002_2'])
eq('Arya 1418 Full -> 1418/1, 1418/2', ac.a1418f, ['a1418_1', 'a1418_2'])
eq('Arya 2004 FULL -> 2004/1, 2004/2', ac.a2004f, ['a2004_1', 'a2004_2'])
eq('Arya 1705 (a parent unit, not named FULL) -> 1705/1, 1705/2', ac.a1705, ['a1705_1', 'a1705_2'])
eq('exactly the five combined Arya listings, nothing else', Object.keys(ac).sort(), ['a1002f', 'a1418f', 'a1704f', 'a1705', 'a2004f'])
ok('no plain Arya unit is ever a part of anything it does not sit under', !Object.values(ac).flat().some(id => ['a1115', 'a1404', 'a915', 'a1012_1', 'a906_1'].includes(id)))
ok('inactive listings are never parts', !Object.values(ac).flat().some(id => ['a1001', 'a1003', 'a1908_1', 'a1908_2'].includes(id)))
eq('a parent whose parts are all inactive is not combined', C.findCombos([A('p', 'Arya 1908 - 2BR'), A('a1908_1', 'Arya 1908/1 - Studio', 'inactive'), A('a1908_2', 'Arya 1908/2 - Studio', 'inactive')]), [])
ok('isLive', C.isLive({ status: 'active' }) && C.isLive({}) && !C.isLive({ status: 'Inactive' }) && !C.isLive({ status: 'archived' }))

// ---- Attribution: nothing lost, nothing counted twice ----
const R = (listing_id, fare, o = {}) => ({ listing_id, check_in: '2026-10-03', check_out: '2026-10-07', nights: 4, fare, grossFare: fare, fee: fare / 10, cleaning: 100, ...o })
const resv = [R('c115', 400), R('c115116', 1000), R('lfull', 2000), R('c205', 0, { fare: 0 })]
const scope = new Set(['c115', 'c116', 'l1', 'l2', 'l3', 'l4'])
const out = C.attributeCombined(resv, combos, scope)
ok('no stay is left on a combined listing', !out.some(r => ['c115116', 'lfull', 'c109110'].includes(r.listing_id)))
eq('115/116 stay split between 115 and 116', out.filter(r => r.fare === 500 && r.listing_id.startsWith('c')).map(r => r.listing_id), ['c115', 'c116'])
eq('FULL stay split four ways', out.filter(r => r.fare === 500 && r.listing_id.startsWith('l')).length, 4)
const sum = (rs, k) => rs.reduce((s, r) => s + r[k], 0)
ok('money in = money out when every component is in scope', Math.abs(sum(out.filter(r => r.listing_id !== 'c205'), 'fare') - 3400) < 1e-9)
ok('cleaning and fees split the same way', Math.abs(sum(out.filter(r => r.listing_id.startsWith('l')), 'cleaning') - 100) < 1e-9 && Math.abs(sum(out.filter(r => r.listing_id.startsWith('l')), 'fee') - 200) < 1e-9)
ok('each component keeps the stay\'s nights', out.filter(r => r.listing_id.startsWith('l')).every(r => r.nights === 4 && r.check_in === '2026-10-03'))
const partial = C.attributeCombined([R('c115116', 1000)], combos, new Set(['c115']))
eq('a component outside the scope keeps its share out of this report', partial.map(r => [r.listing_id, r.fare]), [['c115', 500]])
eq('stays on ordinary units pass through untouched', C.attributeCombined([R('c115', 400)], combos, scope), [R('c115', 400)])
// One reservation stays one reservation: the copies share it out (countAs 1 on the first, 0 after).
const cnt = rs => rs.reduce((s, r) => s + (r.countAs == null ? 1 : r.countAs), 0)
eq('the FULL stay is still ONE reservation across its four parts', cnt(out.filter(r => r.listing_id.startsWith('l'))), 1)
eq('the 115/116 stay is one reservation (plus 115\'s own stay)', cnt(out.filter(r => r.listing_id === 'c115' || r.listing_id === 'c116')), 2)
eq('the count goes to the first part that is in scope', C.attributeCombined([R('c115116', 1000)], combos, new Set(['c116'])).map(r => r.countAs), [1])
// Arya 1705 booked as the 2BR: both halves occupied for those nights, money split, counted once.
const a1705 = C.attributeCombined([R('a1705', 800)], C.findCombos(arya), new Set(['a1705_1', 'a1705_2']))
eq('Arya 1705 2BR stay -> each half gets the nights, half the money, one reservation', a1705.map(r => [r.listing_id, r.nights, r.fare, r.countAs]), [['a1705_1', 4, 400, 1], ['a1705_2', 4, 400, 0]])

// ---- Never-sellable units ----
eq('30-night minimum, no stays -> left out', C.notSellableWhy({ minNights: 30 }, 0), '30-night minimum')
eq('unlisted, no stays -> left out', C.notSellableWhy({ isListed: false }, 0), 'not listed for booking')
eq('a long-stay unit that DID have a stay stays in', C.notSellableWhy({ minNights: 30 }, 31), null)
eq('an ordinary empty unit stays in (empty is a result, not an excuse)', C.notSellableWhy({ minNights: 2 }, 0), null)

console.log(`report-combined: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
