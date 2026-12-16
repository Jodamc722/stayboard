// node lib/__tests__/report-headlines.test.mjs
// One-sentence slide headlines, the as-of stamp and the pacing chart's months (lib/report-headlines.ts).
const H = await import('../report-headlines.ts')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)

eq('money', [940, 17840, 182300, 1204000, -2500].map(H.money), ['$940', '$17.8K', '$182K', '$1.20M', '−$2,500'])
// The Oct draft: generated Oct 26 with five days left.
// Whole month as booked on Oct 26 (future booked nights over full-month available nights): NOT "to date".
eq('an open month says on the books as of', H.periodStamp({ periodStart: '2026-10-01', periodEnd: '2026-10-31', asOf: '2026-10-26' }), 'On the books as of Oct 26, 2026')
eq('an open multi-month period says the same', H.periodStamp({ periodStart: '2026-09-01', periodEnd: '2026-10-31', asOf: '2026-10-26' }), 'On the books as of Oct 26, 2026')
ok('never says "to date"', !/to date/i.test(H.periodStamp({ periodStart: '2026-10-01', periodEnd: '2026-10-31', asOf: '2026-10-26' })))
eq('a closed period says final', H.periodStamp({ periodStart: '2026-10-01', periodEnd: '2026-10-31', asOf: '2026-11-02' }), 'Final · as of Nov 2, 2026')
eq('the last day itself is closed', H.periodOpen({ periodEnd: '2026-10-31', asOf: '2026-10-31' }), false)
eq('no as-of date: no stamp', H.periodStamp({ periodEnd: '2026-10-31' }), '')

eq('snapshot headline with last year', H.snapshotHeadline({ revenue: 24100, occPct: 61, units: 17, ly: { revenue: 21500, label: 'last October' } }), 'Revenue $24.1K at 61% occupancy across 17 units, up 12% on last October.')
eq('snapshot headline, open month vs pace', H.snapshotHeadline({ revenue: 17800, occPct: 55, units: 17, toDate: true, ly: { revenue: 20000, label: 'last October', pace: true } }), 'Revenue $17.8K on the books at 55% occupancy across 17 units, down 11% on where last October stood on this date.')
eq('snapshot headline, no history', H.snapshotHeadline({ revenue: 940, occPct: 40, units: 1 }), 'Revenue $940 at 40% occupancy across 1 unit.')
eq('buildings headline leads with the biggest', H.buildingsHeadline([{ building: 'Lucerne', revenue: 6100, occPct: 52 }, { building: 'Capri', revenue: 14200, occPct: 64.4 }]), 'Capri led with $14.2K at 64% occupancy; Lucerne $6,100 at 52%.')
eq('units headline', H.unitsHeadline({ label: 'Unit 515', revenue: 3200, occPct: 84 }, 17), 'Unit 515 earned the most, $3,200 at 84% occupancy, of 17 units.')
eq('ahead headline', H.aheadHeadline('January 2027', 48, [{ building: 'Capri', occPct: 55 }, { building: 'Lucerne', occPct: 31 }]), 'January 2027 is 48% booked so far: Capri 55%, Lucerne 31%.')
eq('yoy by building', H.yoyBuildingsHeadline([{ building: 'Capri', now: 11800, then: 10000 }, { building: 'Lucerne', now: 5000, then: null }]), 'Capri is up 18% on last year; Lucerne is new this year.')

eq('late-booking note with a window', H.lateBookingNote(21.4), 'Books late — typically within 21 days of arrival')
eq('late-booking note without one', H.lateBookingNote(null), 'Books late — most stays here are booked in the final weeks')
eq('book window from the YTD stats', H.bookWindowOf({ ytd: { stats: [{ value: '61%', label: 'OCCUPANCY' }, { value: '21.5 d', label: 'BOOK WINDOW' }] } }), 21.5)
eq('no YTD: no window', H.bookWindowOf({ ytd: null }), null)

const strip = [{ iso: '2026-09-01' }, { iso: '2026-10-01' }, { iso: '2026-11-01' }, { iso: '2027-01-01' }]
eq('the pacing strip starts at the next full month', H.futureMonths(strip, '2026-10-26').map(x => x.iso), ['2026-11-01', '2027-01-01'])
eq('old strips without dates drop the past and current month', H.futureMonths([{ m: 'Sep' }, { m: 'Oct' }, { m: 'Nov' }], '2026-10-26').length, 1)

console.log(`report-headlines: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
