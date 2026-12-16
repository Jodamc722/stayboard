// node lib/__tests__/report-combined.test.mjs
// Combined / whole-building listings and never-sellable units in the owner review's denominator
// (lib/report-combined.ts). Names are the real Capri and Lucerne shapes; every figure is made up.
const C = await import('../report-combined.ts')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)

eq('unit keys', ['Capri 101 - 1BR', '101/1 Lucerne - STU', 'Capri 115/116', 'Capri 109/110 - 2br/2ba', '101 Lucerne FULL 4BR', 'Capri 205 - 30day min', 'No number'].map(C.unitKey),
  ['101', '101/1', '115/116', '109/110', '101', '205', null])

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
eq('a FULL with no numbered rooms takes the whole building', C.findCombos([L('a', 'Tower 1', 'T'), L('b', 'Tower 2', 'T'), L('f', 'Tower FULL', 'T')])[0].components, ['a', 'b'])
eq('components never cross buildings', C.findCombos([L('x', 'Capri 115', 'Capri'), L('y', 'Other 116', 'Other'), L('z', 'Other 115/116', 'Other')])[0].components, ['y'])
eq('a pair with neither half on the account is not combined', C.findCombos([L('p', 'Nomad 801/802', 'Nomad'), L('q', 'Nomad 409', 'Nomad')]), [])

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

// ---- Never-sellable units ----
eq('30-night minimum, no stays -> left out', C.notSellableWhy({ minNights: 30 }, 0), '30-night minimum')
eq('unlisted, no stays -> left out', C.notSellableWhy({ isListed: false }, 0), 'not listed for booking')
eq('a long-stay unit that DID have a stay stays in', C.notSellableWhy({ minNights: 30 }, 31), null)
eq('an ordinary empty unit stays in (empty is a result, not an excuse)', C.notSellableWhy({ minNights: 2 }, 0), null)

console.log(`report-combined: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
