// node lib/__tests__/market-labor.test.mjs
// LABOR PER CLEAN FROM THE HOURS ACTUALLY WORKED (Jon, 2026-12-28): each day's clocked hours go to the
// market cleaned that day, a building that came in house is ours from its first in-house day whatever
// day the report starts, and the weekly snapshot is the KPI week, Sunday to Saturday.
const M = await import('../market-labor-rules.ts')
const P = await import('../ops-presets.ts')
const D = await import('../one-page-dash-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const near = (a, b) => Math.abs((a ?? NaN) - b) < 1e-9
const total = (s, k) => Object.values(s).reduce((a, x) => a + x[k], 0)

// Two markets in one week: 10 h in one, 4 h in the other, two cleans each. By cleans it would be 50/50.
let s = M.marketLaborShares([{ day: '2026-12-21', hours: 10, wages: 200 }, { day: '2026-12-22', hours: 4, wages: 80 }],
  { '2026-12-21': { north: 2 }, '2026-12-22': { broward: 2 } }, 'broward')
ok('each day goes to the market cleaned that day', near(s.north.hours, 10 / 14) && near(s.broward.hours, 4 / 14) && near(s.north.wages, 200 / 280))
s = M.marketLaborShares([{ day: 'a', hours: 8, wages: 160 }], { a: { north: 1, broward: 3 } }, 'north')
ok('a day in two markets splits by that day\'s cleans', near(s.north.hours, 0.25) && near(s.broward.hours, 0.75))
s = M.marketLaborShares([{ day: 'a', hours: 6, wages: 120 }, { day: 'b', hours: 6, wages: 120 }], { a: { north: 1 } }, 'miami')
ok('a day with no clean follows the person\'s cleans in the window', near(s.north.hours, 1) && !s.miami)
s = M.marketLaborShares([{ day: 'a', hours: 6, wages: 120 }], {}, 'miami')
ok('nobody\'s hours are lost: no cleans at all means the home market', near(s.miami.hours, 1) && near(s.miami.wages, 1))
s = M.marketLaborShares([{ day: 'a', hours: 8, wages: 160 }, { day: 'b', hours: 8, wages: 240 }], { a: { x: 1 }, b: { y: 1 } }, 'x')
ok('an overtime day carries more of the pay than of the hours', near(s.y.hours, 0.5) && near(s.y.wages, 0.6))
s = M.marketLaborShares([], { a: { north: 1 }, b: { broward: 1 } }, 'north')
ok('pay with no clocked day (a salary) follows the cleans', near(s.north.wages, 0.5) && near(s.broward.hours, 0.5))
s = M.marketLaborShares([{ day: 'a', hours: 0, wages: 50 }], { a: { north: 1 } }, 'miami')
ok('hours and pay each still add up to one', near(total(s, 'hours'), 1) && near(total(s, 'wages'), 1))

const reg = P.mergePresets(null).vendorBuildings
ok('Capri and Lucerne are ours since Dec 7, Park Towers since Dec 22',
  P.inHouseSince(reg, 'Capri 114 - Suite') === '2026-12-07' && P.inHouseSince(reg, '101/2 Lucerne - STU') === '2026-12-07' && P.inHouseSince(reg, 'PT 712 - Studio') === '2026-12-22')
ok('a building that never changed hands has no such day', P.inHouseSince(reg, 'Eden 1202 - Suite') === null && P.inHouseSince(reg, 'Surfside 9 - 2BR') === null)
ok('nor has one a vendor still cleans', P.inHouseSince(reg, 'Amrit 1205 - 2BR') === null && P.inHouseSince(reg, 'Botanica 1106') === null)

ok('the KPI week holding Mon Dec 28 starts Sun Dec 27', D.kpiWeek('2026-12-28').from === '2026-12-27')
ok('the last full KPI week is Dec 20 to 26', JSON.stringify(D.kpiWeek('2026-12-26')) === JSON.stringify({ from: '2026-12-20', to: '2026-12-26' }))

console.log(`market labor: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
