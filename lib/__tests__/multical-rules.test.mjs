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

// ---- What a stay's notes put on its bar ----
eq('system lines stay off the bar; the latest sentiment becomes the dot', M.noteBits('[2026-11-24] Guest sentiment: Neutral (Lighthouse)\n[2026-12-01] Guest sentiment: Frustrated — guest app sign-off delay (Lighthouse)'), { sentiment: 'Frustrated', line: '', count: 2 })
eq('the newest line a person wrote, without its date stamp', M.noteBits('[2026-12-01] Late checkout approved until 1pm\n[2026-12-02] Guest sentiment: Happy (Lighthouse)\nCrib delivered'), { sentiment: 'Happy', line: 'Crib delivered', count: 3 })
eq('a phone-system line is not a person\'s note', M.noteBits('[2026-12-07] Guest call by Talkroute: 2 min, asked about parking'), { sentiment: null, line: '', count: 1 })
eq('a plain note with no stamp', M.noteBits('BFM'), { sentiment: null, line: 'BFM', count: 1 })
eq('no note', [M.noteBits(null), M.noteBits('')], [{ sentiment: null, line: '', count: 0 }, { sentiment: null, line: '', count: 0 }])

// ---- Nights, short gaps, occupancy ----
const D = (a, n) => Array.from({ length: n }, (_, i) => M.plusDay(a, i))
const days = D('2026-12-07', 14) // Dec 7 .. Dec 20
const st2 = [{ ci: '2026-12-05', co: '2026-12-09' }, { ci: '2026-12-11', co: '2026-12-14' }, { ci: '2026-12-18', co: '2026-12-22' }]
eq('the checkout day is not a slept night', [M.nightTaken(st2, [], '2026-12-08'), M.nightTaken(st2, [], '2026-12-09')], ['guest', null])
eq('a block holds the night', M.nightTaken([], [{ from: '2026-12-09', to: '2026-12-10' }], '2026-12-10'), 'blocked')
eq('a 2-night gap between two stays is found; the 4-night one is too long', M.gapRuns(st2, [], days, '2026-12-07'), [{ from: '2026-12-09', to: '2026-12-10', nights: 2 }])
eq('raise the limit and the 4-night gap counts', M.gapRuns(st2, [], days, '2026-12-07', 4).map(g => g.nights), [2, 4])
eq('a gap bounded by a block counts', M.gapRuns([{ ci: '2026-12-05', co: '2026-12-09' }], [{ from: '2026-12-10', to: '2026-12-12' }], days, '2026-12-07'), [{ from: '2026-12-09', to: '2026-12-09', nights: 1 }])
eq('open nights at the start of the window are not a gap (what came before is unknown)', M.gapRuns([{ ci: '2026-12-09', co: '2026-12-25' }], [], days, '2026-12-07'), [])
eq('open nights at the end of the window are not a gap', M.gapRuns([{ ci: '2026-12-01', co: '2026-12-19' }], [], days, '2026-12-07'), [])
eq('a gap already in the past is not offered', M.gapRuns(st2, [], days, '2026-12-11'), [])
eq('an empty unit has no gap', M.gapRuns([], [], days, '2026-12-07'), [])
const fleet = [{ stays: st2, blocks: [] }, { stays: [], blocks: [{ from: '2026-12-07', to: '2026-12-09' }] }, { stays: [], blocks: [] }, { stays: [{ ci: '2026-12-01', co: '2026-12-30' }], blocks: [] }]
eq('occupancy leaves blocked units out of the count', M.occupancyOn(fleet, '2026-12-08'), { pct: 67, guests: 2, blocked: 1, open: 1, total: 4 })
eq('nothing to sell: no percentage, not a zero', M.occupancyOn([{ stays: [], blocks: [{ from: '2026-12-07', to: '2026-12-09' }] }], '2026-12-08').pct, null)

console.log(`multical rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
