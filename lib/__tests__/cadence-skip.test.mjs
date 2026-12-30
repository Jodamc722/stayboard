// node lib/__tests__/cadence-skip.test.mjs
// "Not ours at these buildings" (Jon, 2026-12-08: 17 West's A/C filters are changed by a vendor).
const C = await import('../cadences.ts')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }

ok('a unit in the building is skipped, by its building', C.skipsBuilding(['17WEST'], ['17west', '17WEST', '17WEST - 517 - 2BR']))
ok('spacing and case do not matter', C.skipsBuilding(['17 West'], [null, null, '17WEST - 517 - 2BR']))
ok('a unit name counts by the part before its first dash', C.skipsBuilding(['17WEST'], ['17WEST - 904 - Studio']))
ok('another building is not skipped', !C.skipsBuilding(['17WEST'], ['elser', 'Elser', 'Elser 4708']))
ok('whole names only', !C.skipsBuilding(['Eden'], ['edenroc', 'Edenroc', 'Edenroc - 12']))
ok('no list: nothing is skipped', !C.skipsBuilding([], ['17west']) && !C.skipsBuilding(undefined, ['17west']) && !C.skipsBuilding(['', '  '], ['17west']))

const shipped = C.resolveCadences(null).cadences
const filter = shipped.find(c => c.key === 'ac_filter')
ok('as shipped, the A/C filter change is not ours at 17 West', C.skipsBuilding(filter.skipBuildings, ['17WEST - 517 - 2BR']))
ok('as shipped, the central A/C coil clean is not ours at 17 West', C.skipsBuilding(shipped.find(c => c.key === 'ac_deep').skipBuildings, ['17WEST - 517 - 2BR']))
ok('as shipped, no other program leaves 17 West out', shipped.filter(c => c.key !== 'ac_filter' && c.key !== 'ac_deep').every(c => !C.skipsBuilding(c.skipBuildings, ['17WEST - 517 - 2BR'])))
// A settings row saved before this rule existed has no list: the shipped one applies.
const old = C.resolveCadences({ cadences: [{ key: 'ac_filter', mode: 'suggest', scopeBuildings: [] }] }).cadences.find(c => c.key === 'ac_filter')
ok('a program saved before the rule existed still leaves 17 West out', C.skipsBuilding(old.skipBuildings, ['17WEST']) && old.mode === 'suggest')
// Saved with the list emptied on purpose: that is the answer.
const emptied = C.resolveCadences({ cadences: [{ key: 'ac_filter', skipBuildings: [] }] }).cadences.find(c => c.key === 'ac_filter')
ok('a list emptied on purpose stays empty', emptied.skipBuildings.length === 0)
const more = C.resolveCadences({ cadences: [{ key: 'batteries', skipBuildings: ['Salato', ' ', 7] }] }).cadences.find(c => c.key === 'batteries')
ok('any program can leave a building out; junk entries are dropped', JSON.stringify(more.skipBuildings) === JSON.stringify(['Salato', '7']))

// 2026-12-30: unit names that carry the building but a building field that doesn't
ok('a Lucerne unit whose building is a street number is in Lucerne', C.inBuildingList(['Capri', 'Lucerne'], ['101', '101', '101/1 Lucerne - STU']))
ok('a Capri pair with its number in the building field is in Capri', C.inBuildingList(['Capri'], ['capri 109', 'Capri 109', 'Capri 109/110 - 2br/2ba']))
ok('a word match is whole words only', !C.inBuildingList(['Eden'], ['edenroc', 'Edenroc', 'Edenroc 12 - 1BR']))
ok('a short number entry never word-matches', !C.inBuildingList(['101'], ['elser', 'Elser', 'Elser 1015 - 1BR']))
ok('skip lists read the same way', C.skipsBuilding(['Capri', 'Lucerne'], ['101', '101', '101/4 Lucerne - STU']))

console.log(`cadence skip: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
