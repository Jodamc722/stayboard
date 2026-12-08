// node lib/__tests__/market-board.test.mjs
// The Market board's rules (lib/market-board-core.ts). Every figure here is made up.
const K = await import('../market-board-core.ts')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)

// ---- The catalog ----
eq('every key is unique', new Set(K.KPI_KEYS).size, K.KPI_KEYS.length)
ok('every KPI says how it is counted', K.KPI_DEFS.every(d => d.label && d.hint.length > 20 && /^\//.test(d.href)))
ok('no KPI is about time in Breezeway (Jon: not a stat)', !K.KPI_DEFS.some(d => /minutes|time in breezeway/i.test(d.label + d.hint)))
ok('inspections never count housekeeper audits', /supervisor or manager/i.test(K.kpiDef('checked').hint) && /not count/i.test(K.kpiDef('checked').hint))
ok('the overdue count is a ceiling', K.kpiDef('overdue').better === 'down')
eq('targets fall back to the starting ones', K.targetsFrom(null).by4, 95)
eq('a saved target wins', K.targetsFrom({ by4: 90 }).by4, 90)
eq('a junk saved target is ignored', K.targetsFrom({ by4: 'x' }).by4, 95)
ok('only catalog keys', K.isKpiKey('by4') && !K.isKpiKey('__proto__') && !K.isKpiKey(null))

// ---- Verdicts ----
const by4 = K.kpiDef('by4'), overdue = K.kpiDef('overdue'), guest = K.kpiDef('guest')
eq('on target', K.verdictOf(by4, { value: 96, n: 20, prev: null, prevN: 0 }, 95), 'hit')
eq('off target', K.verdictOf(by4, { value: 80, n: 20, prev: null, prevN: 0 }, 95), 'miss')
eq('too few to judge is neither', K.verdictOf(by4, { value: 50, n: 2, prev: null, prevN: 0 }, 95), 'thin')
eq('nothing read is none', K.verdictOf(by4, { value: null, n: 0, prev: null, prevN: 0 }, 95), 'none')
eq('a ceiling: zero overdue is a hit', K.verdictOf(overdue, { value: 0, n: 0, prev: null, prevN: 0 }, 0), 'hit')
eq('a ceiling: three overdue is a miss', K.verdictOf(overdue, { value: 3, n: 3, prev: null, prevN: 0 }, 0), 'miss')
eq('par against the normal is a hit', K.verdictOf(guest, { value: 0.001, n: 9, prev: null, prevN: 0 }, 0), 'hit')
eq('a change up on a share is good', K.changeTone(by4, K.changeOf(by4, { value: 96, n: 20, prev: 90, prevN: 20 })), 'good')
eq('more overdue is bad', K.changeTone(overdue, 2), 'bad')
eq('no change with a thin side', K.changeOf(by4, { value: 96, n: 20, prev: 90, prevN: 1 }), null)
eq('stars formatting', K.fmtKpi('stars', -0.123), '−0.12')
eq('pct formatting', K.fmtKpi('pct', 95.4), '95%')
eq('change in points', K.fmtChange(by4, 4.6), '+5 pts')

// ---- The schedule, day by day ----
K.setNowMinutes(17 * 60) // 5 pm today
const c = (scheduled, finishedDay, finishedMin, turn = false, o = {}) => ({ scheduled, finishedDay, finishedMin, started: !!finishedDay, assigned: true, turn, ...o })
const rows = K.dayRows([
  c('2026-12-01', '2026-12-01', 600), c('2026-12-01', '2026-12-01', 15 * 60 + 42, true),            // done, last at 3:42 pm
  c('2026-12-02', '2026-12-02', 900, true), c('2026-12-02', '2026-12-03', 600),                       // one finished the next day
  c('2026-12-03', '2026-12-03', 17 * 60, true),                                                       // turn finished 5 pm: late
  c('2026-12-04', null, null, false, { started: true }), c('2026-12-04', '2026-12-04', 700),         // today: one in progress
  c('2026-12-04', null, null, true, { started: false, assigned: false }),                             // today: a turn, nobody on it, 5 pm now
  c('2026-12-05', null, null),                                                                         // tomorrow
], ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'], '2026-12-04')
eq('a finished day says when it was done', [rows[0].completeAt, rows[0].done, rows[0].total], [942, 2, 2])
eq('a day with a clean done late has no complete time', [rows[1].completeAt, rows[1].onDay], [null, 1])
eq('a turn after 4 pm is late', [rows[2].turnsBy4, rows[2].turnsLate], [0, 1])
eq('today is live', [rows[3].when, rows[3].done, rows[3].started, rows[3].unassigned, rows[3].open], ['today', 1, 1, 1, 2])
eq('today after 4 pm, an unfinished turn is late', rows[3].turnsLate, 1)
eq('tomorrow is future', [rows[4].when, rows[4].total], ['future', 1])
const sh = K.scheduleShares(rows)
// past days: 2 + 2 + 1 due, 2 + 1 + 1 on day; today: 1 done, on day → 5 of 6
eq('on-the-day share counts past days and what is done today', [sh.onDay.n, Math.round(sh.onDay.value)], [6, 83])
// turns: day1 1 by 4; day2 1 by 4; day3 1 late; today 1 late → 2 of 4
eq('by-4 share', [sh.by4.n, sh.by4.value], [4, 50])
K.setNowMinutes(10 * 60)
const morning = K.dayRows([c('2026-12-04', null, null, true)], ['2026-12-04'], '2026-12-04')
eq('this morning an open turn is not late yet', morning[0].turnsLate, 0)
eq('and not counted in the share yet', K.scheduleShares(morning).by4.n, 0)
eq('time words', [K.hm(942), K.hm(600), K.hm(0), K.hm(12 * 60 + 5)], ['3:42 pm', '10:00 am', '12:00 am', '12:05 pm'])

// ---- Each unit's normal ----
const ratings = [
  ...Array.from({ length: 20 }, () => ({ listing: 'a1', building: 'Waves', group: 'other', v: 4.2 })),
  ...Array.from({ length: 20 }, () => ({ listing: 'b1', building: 'West', group: 'other', v: 5 })),
  { listing: 'b2', building: 'West', group: 'other', v: 4 },
  ...Array.from({ length: 5 }, () => ({ listing: 'k1', building: 'West', group: 'booking', v: 4 })),
]
const nm = K.normsOf(ratings)
ok('a unit with many reviews sits near its own average', Math.abs(nm('a1', 'Waves', 'other') - 4.2) < 0.1)
ok('a unit with one review leans on its building', nm('b2', 'West', 'other') > 4.5)
ok('a unit with no reviews takes its building', Math.abs(nm('zz', 'West', 'other') - nm('zz2', 'West', 'other')) < 1e-9)
ok('Booking is compared with Booking only', nm('k1', 'West', 'booking') < 4.2)
ok('the low Waves unit has a lower bar than West', nm('a1', 'Waves', 'other') < nm('b1', 'West', 'other'))
eq('channel group', [K.channelGroup('Booking.com'), K.channelGroup('airbnb2')], ['booking', 'other'])
eq('a low review is on its own scale', [K.isLowReview(3, 'airbnb'), K.isLowReview(3.5, 'airbnb'), K.isLowReview(3.5, 'booking')], [true, false, true])

console.log(`market-board: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
