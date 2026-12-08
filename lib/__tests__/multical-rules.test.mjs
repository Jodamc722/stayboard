// node lib/__tests__/multical-rules.test.mjs
// What a unit is doing on a day (lib/multical-rules.ts): the rule the multi-calendar and the map share.
const M = await import('../multical-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log('  FAIL  ' + name + `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

const stays = [{ ci: '2026-12-05', co: '2026-12-08' }, { ci: '2026-12-08', co: '2026-12-10' }, { ci: '2026-12-12', co: '2026-12-14' }]
eq('a guest in all day', M.dayState(stays, [], '2026-12-06'), 'stay')
eq('arrival day', M.dayState(stays, [], '2026-12-05'), 'in')
eq('out and in the same day is a turn', M.dayState(stays, [], '2026-12-08'), 'turn')
eq('checkout day with nobody arriving', M.dayState(stays, [], '2026-12-10'), 'out')
eq('nobody and nothing: vacant', M.dayState(stays, [], '2026-12-11'), 'vacant')
eq('a block wins over a stay', M.dayState(stays, [{ from: '2026-12-06', to: '2026-12-06' }], '2026-12-06'), 'blocked')
eq('a block covers its last night', M.dayState([], [{ from: '2026-12-01', to: '2026-12-03' }], '2026-12-03'), 'blocked')
eq('the day after a block is vacant', M.dayState([], [{ from: '2026-12-01', to: '2026-12-03' }], '2026-12-04'), 'vacant')
eq('nothing passed: vacant', M.dayState(null, undefined, '2026-12-04'), 'vacant')

eq('six filters, in the calendar order', M.DAY_FILTERS.map(f => f.k), ['out', 'turn', 'in', 'vacant', 'stay', 'blocked'])
eq('a turn counts as a checkout and an arrival', [M.passesDayFilter('out', 'turn'), M.passesDayFilter('in', 'turn'), M.passesDayFilter('turn', 'turn'), M.passesDayFilter('stay', 'turn')], [true, true, true, false])
eq('a plain checkout is not a turn', [M.passesDayFilter('turn', 'out'), M.passesDayFilter('out', 'out')], [false, true])
eq('all passes everything, even a unit the calendar does not hold', [M.passesDayFilter('all', null), M.passesDayFilter('all', 'vacant')], [true, true])
eq('a unit the calendar does not hold passes no filter', M.DAY_FILTERS.map(f => M.passesDayFilter(f.k, null)), [false, false, false, false, false, false])
eq('one word per state', Object.keys(M.DAY_WORD).sort(), ['blocked', 'in', 'out', 'stay', 'turn', 'vacant'])

console.log(`multical rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
