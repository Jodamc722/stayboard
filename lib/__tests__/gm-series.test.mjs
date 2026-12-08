// node lib/__tests__/gm-series.test.mjs
// The GM dashboard's trend buckets and chart arithmetic (lib/gm-series.ts). Every figure is made up.
const S = await import('../gm-series.ts')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)

// ---- The grain ----
eq('a week, a month and 45 days are drawn by day', [S.grainFor(7), S.grainFor(30), S.grainFor(45)], ['day', 'day', 'day'])
eq('a quarter is drawn by week', [S.grainFor(46), S.grainFor(90), S.grainFor(190)], ['week', 'week', 'week'])
eq('a year is drawn by month', [S.grainFor(191), S.grainFor(341), S.grainFor(366)], ['month', 'month', 'month'])
eq('a range counts both ends', [S.spanDays('2026-12-01', '2026-12-07'), S.spanDays('2026-12-07', '2026-12-07')], [7, 1])

// ---- Buckets ----
const d30 = S.bucketsFor('2026-11-08', '2026-12-07')
eq('30 days is 30 points, oldest first', [d30.length, d30[0].from, d30[29].to, d30[0].label, d30[29].label], [30, '2026-11-08', '2026-12-07', 'Nov 8', 'Dec 7'])
ok('a day is never partial', d30.every(b => !b.partial && b.days === 1))
const w90 = S.bucketsFor('2026-09-09', '2026-12-07')
eq('90 days is 13 weeks: the newest is whole, the oldest is short', [w90.length, w90[12].from, w90[12].to, w90[12].partial, w90[0].from, w90[0].to, w90[0].days, w90[0].partial], [13, '2026-12-01', '2026-12-07', false, '2026-09-09', '2026-09-14', 6, true])
ok('weeks tile the range with no gap and no overlap', w90.every((b, i) => i === 0 || S.addDays(w90[i - 1].to, 1) === b.from) && w90.reduce((s, b) => s + b.days, 0) === 90)
const ytd = S.bucketsFor('2026-01-01', '2026-12-07')
eq('year to date is 12 months; the last is cut and says so', [ytd.length, ytd[0].label, ytd[0].partial, ytd[10].partial, ytd[11].from, ytd[11].to, ytd[11].partial, ytd[11].days], [12, 'Jan', false, false, '2026-12-01', '2026-12-07', true, 7])
eq('a month range starting mid-month marks the first month', S.bucketsFor('2026-03-15', '2026-11-30', 'month').map(b => b.partial).filter(Boolean).length, 1)
eq('February in a leap year', S.bucketsFor('2028-02-01', '2028-02-29', 'month')[0].days, 29)
eq('a range that is not two dates in order is nothing', [S.bucketsFor('', '2026-12-07'), S.bucketsFor('2026-12-08', '2026-12-07'), S.bucketsFor('2026-13-40', '2026-12-07')], [[], [], []])
eq('hover words', [S.bucketWords(d30[0]), S.bucketWords(w90[12]), S.bucketWords(w90[0])], ['Nov 8', 'Dec 1 to Dec 7', 'Sep 9 to Sep 14 (6 days)'])

// ---- The period before ----
eq('days line up from the start', [S.prevIndex('day', 0, 30, 30), S.prevIndex('day', 29, 30, 30), S.prevIndex('day', 30, 31, 30)], [0, 29, null])
eq('weeks line up from the end', [S.prevIndex('week', 12, 13, 13), S.prevIndex('week', 12, 13, 12), S.prevIndex('week', 0, 13, 12)], [12, 11, null])

// ---- Axes ----
eq('money starts at nothing and ends on a round number', S.axisFor([12000, 31000, 28000], { zero: true }), { min: 0, max: 40000, ticks: [0, 10000, 20000, 30000, 40000] })
const occ = S.axisFor([61.2, 66.6, 72.4])
ok('a rate hugs its data', occ.min >= 55 && occ.min <= 61.2 && occ.max >= 72.4 && occ.max <= 80, JSON.stringify(occ))
ok('a share never passes 100', S.axisFor([92, 97.8, 100], { cap: 100 }).max === 100)
ok('a score never passes 5', S.axisFor([4.4, 4.9], { cap: 5 }).max <= 5)
eq('nothing to draw still gives an axis', S.axisFor([null, undefined]), { min: 0, max: 1, ticks: [0, 1] })
ok('one flat value gets room either side', (() => { const a = S.axisFor([4.5, 4.5]); return a.min < 4.5 && a.max > 4.5 })())
ok('a rate that is all positive never shows a negative floor', S.axisFor([0.4, 2.1]).min === 0)
eq('where a value sits', [S.place(50, 0, 100), S.place(0, 0, 100), S.place(140, 0, 100), S.place(3, 3, 3)], [0.5, 0, 1, 0.5])
eq('round steps', [S.niceStep(100), S.niceStep(37000), S.niceStep(0.9), S.niceStep(0)], [25, 10000, 0.25, 1])

// ---- Lines ----
const x = i => i * 10, y = v => 100 - v
const whole = S.linePieces([10, 20, 30], x, y)
eq('an unbroken row is one line', [whole.paths, whole.dots], [['M0 90 L10 80 L20 70'], []])
const gap = S.linePieces([10, null, 30, 40, undefined, 50], x, y)
eq('a missing value breaks the line; a lone point is a dot, never a line through zero', [gap.paths, gap.dots], [['M20 70 L30 60'], [{ x: 0, y: 90 }, { x: 50, y: 50 }]])
eq('nothing at all draws nothing', S.linePieces([null, null], x, y), { paths: [], dots: [], runs: [] })

// ---- Reviews: a trailing average that skips empty days ----
eq('a day with no reviews is skipped, not averaged as zero', S.trailing([10, null, 4, 0], [2, 0, 1, 0], 3).map(v => (v == null ? null : Math.round(v * 100) / 100)), [5, 5, 4.67, 4])
eq('no reviews in reach: no point', S.trailing([null, null], [0, 0], 7), [null, null])
eq('totals skip what is missing', [S.total([1, null, 2]), S.total([null])], [3, null])

// ---- On the books ----
{
  const units = [{ listingId: 'a' }, { listingId: 'b' }, { listingId: 'c' }, { listingId: 'd' }]
  const stays = [{ listingId: 'a', ci: '2026-12-07', co: '2026-12-09' }, { listingId: 'b', ci: '2026-12-08', co: '2026-12-09' }, { listingId: 'zz', ci: '2026-12-07', co: '2026-12-20' }]
  const blocks = [{ listingId: 'd', from: '2026-12-07', to: '2026-12-08' }, { listingId: 'a', from: '2026-12-10', to: '2026-12-10' }]
  const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']
  const ahead = S.nightsAhead(units, stays, blocks, days)
  eq('a guest holds the night of arrival, not the night of departure', ahead.map(r => r.guests), [1, 2, 0, 0])
  eq('a blocked unit is out of what could be sold', ahead.map(r => r.sellable), [3, 3, 4, 3])
  eq('share of what could be sold', ahead.map(r => r.pct), [33.3, 66.7, 0, 0])
  ok('a stay at a unit that is not in the set is not counted', ahead[2].guests === 0)
  eq('booked share of the first nights is nights over nights, not an average of days', [S.aheadShare(ahead, 2), S.aheadShare(ahead, 4), S.aheadShare([], 7)], [50, 23.1, null])
  eq('no units: no share', S.nightsAhead([], stays, blocks, days).map(r => r.pct), [null, null, null, null])
}

console.log(`gm series: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
