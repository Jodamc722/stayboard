// node lib/__tests__/linen-pull-rules.test.mjs
// LINEN PULL LIST (lib/linen-pull-rules.ts): the port of Ivy's pull_list.py. Fake units and names only.
// Parity with the Python script was checked on a real day's 17 cleans (12-17): every total matched.
const R = await import('../linen-pull-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const std = { par: 3, items: [
  { id: 'fitted-sheet', qty: 1 }, { id: 'flat-sheet', qty: 2 }, { id: 'duvet-cover', qty: 1 },
  { id: 'pillows', qty: 3, qtyBySize: { Full: 4, King: 5, Twin: 2, Queen: 5 } },
  { id: 'bath-towels', qty: 2 }, { id: 'hand-towels', qty: 2 }, { id: 'washcloths', qty: 2 },
  { id: 'makeup-cloths', qty: 2 }, { id: 'bath-mat', qty: 1 }, { id: 'kitchen-towels', qty: 2 } ] }
const Q = R.qtyFromStandard(std)
eq('qty', [Q.fit, Q.flat, Q.cover, Q.bath, Q.wash, Q.hand, Q.makeup, Q.mat, Q.kit], [1, 2, 1, 2, 2, 2, 2, 1, 2])
eq('pillows', Q.pillows, { K: 5, Q: 5, F: 4, T: 2 })
eq('inactive item counts 0', R.qtyFromStandard({ items: [...std.items.filter(i => i.id !== 'flat-sheet'), { id: 'flat-sheet', qty: 2, active: false }] }).flat, 0)
eq('missing item counts 0', R.qtyFromStandard({ items: [{ id: 'fitted-sheet', qty: 1 }] }).flat, 0)
eq('no standard = script defaults', R.qtyFromStandard(null).flat, 2)

eq('beds', R.bedsFromRooms([{ beds: [{ type: 'KING_BED', quantity: 1 }, { type: 'SOFA_BED', quantity: 1 }] }, { beds: [{ type: 'BUNK_BED', quantity: 1 }] }]), ['K', 'S', 'T', 'T'])
eq('no beds = one queen', R.bedsFromRooms([{ beds: [] }]), ['Q'])
eq('unknown type = queen', R.bedsFromRooms([{ beds: [{ type: 'MYSTERY', quantity: 2 }] }]), ['Q', 'Q'])
eq('double = full', R.bedsFromRooms([{ beds: [{ type: 'DOUBLE_BED', quantity: 1 }] }]), ['F'])

const u = (o) => ({ cleaner: 'Pat Sample', unit: 'Test 1', hub: 'Miami', baths: 1, beds: ['Q'], nextGuests: 2, nextArrival: null, ...o })
const a = R.unitNeed(u({}), Q).n
eq('1 queen 1 bath 2 guests', a, { 'Fitted Q': 1, 'Flat Q': 2, 'Duvet cvr Q': 1, 'Pillowcase Std': 5, 'Bath towel': 4, 'Washcloth': 4, 'Hand towel': 2, 'Makeup towel': 2, 'Bath mat': 1, 'Kitchen towel': 2 })
eq('king pillowcases', R.unitNeed(u({ beds: ['K'] }), Q).n['Pillowcase K'], 5)
eq('no guest count = 2', R.unitNeed(u({ nextGuests: null }), Q).guests, 2)
eq('baths round up', R.unitNeed(u({ baths: 2.5 }), Q).n['Bath mat'], 3)
eq('sofa only when group exceeds beds', R.unitNeed(u({ beds: ['Q', 'S'], nextGuests: 2 }), Q).n['Sofa bed set (Q)'], undefined)
eq('sofa when 3 guests on a queen', R.unitNeed(u({ beds: ['Q', 'S'], nextGuests: 3 }), Q).n['Sofa bed set (Q)'], 1)
eq('sofas capped by count', R.unitNeed(u({ beds: ['T', 'S'], nextGuests: 9 }), Q).n['Sofa bed set (Q)'], 1)

eq('buffer 0', R.buffer(0), 0)
eq('buffer min 1', R.buffer(4), 5)
eq('buffer 10% up', R.buffer(22), 25)

const L = R.pullList('2026-12-18', [
  u({ unit: 'Test 1', nextArrival: '2026-12-18' }), u({ unit: 'Test 2' }),
  u({ cleaner: 'Lee Example', unit: 'Shore 1', hub: 'Broward', beds: ['K'] }),
], Q)
eq('cleans', L.cleans, 3)
eq('cleaners', L.cleaners.map(c => c.hub + ':' + c.cleaner + ':' + c.units.join('|')), ['Broward:Lee Example:Shore 1', 'Miami:Pat Sample:Test 1|Test 2'])
eq('pull first', L.cleaners[1].inToday, ['Test 1'])
eq('buffer on cleaner total', L.cleaners[1].withBuffer['Flat Q'], 5)
eq('hub totals', L.hubs.Miami.totals['Bath towel'], 9)
eq('grand total = sum of hubs', L.totals['Bath towel'], L.hubs.Miami.totals['Bath towel'] + L.hubs.Broward.totals['Bath towel'])

const t = R.hubSlackText(L, 'Miami', null)
ok('slack head', t.startsWith('*MIAMI linen to pull today* (2 departure cleans, +10% buffer):'))
ok('first names only', t.includes('- Pat: 2 cleans (pull first: Test 1)') && !t.includes('Sample'))
ok('spanish', t.includes('\nES: *MIAMI ropa de cama para hoy*'))
ok('sheets line', t.includes('Q: 3 fitted / 5 flat / 3 duvet'))
eq('no hub = null', R.hubSlackText(L, 'Palm Beach', null), null)
const many = R.pullList('2026-12-18', Array.from({ length: 8 }, (_, i) => u({ cleaner: 'C' + i + ' X', unit: 'U' + i })), Q)
const mt = R.hubSlackText(many, 'Miami', null)
eq('max 5 cleaner lines per language', mt.split('\n').filter(l => l.startsWith('- ')).length, 10)
ok('overflow', mt.includes('+3 more cleaners.'))

console.log(`linen-pull-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
