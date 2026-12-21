import assert from 'node:assert/strict'
import { calendarWeeks, rowDay, missingSpans } from '../homebase-weeks.ts'
import { missingWord } from '../one-page-kpi-rules.ts'
// 2026-12-21 is a Monday
assert.deepEqual(calendarWeeks('2026-12-21', '2026-12-21'), [['2026-12-21', '2026-12-27']])
assert.deepEqual(calendarWeeks('2026-12-15', '2026-12-21'), [['2026-12-14', '2026-12-20'], ['2026-12-21', '2026-12-27']])
const m30 = calendarWeeks('2026-11-22', '2026-12-21')
assert.equal(m30[0][0], '2026-11-16'); assert.equal(m30.at(-1)[0], '2026-12-21'); assert.equal(m30.length, 6)
// 7 days and 30 days share weeks
const k7 = new Set(calendarWeeks('2026-12-15', '2026-12-21').map(w => w.join()))
assert.ok(m30.filter(w => k7.has(w.join())).length === 2)
assert.equal(rowDay({ date: '2026-12-19' }), '2026-12-19')
assert.equal(rowDay({ clock_in: '2026-12-20T02:30:00Z' }), '2026-12-19')   // 9:30 PM ET
assert.equal(rowDay({}), null)
assert.deepEqual(missingSpans([['2026-12-14', '2026-12-20']], '2026-12-15', '2026-12-21'), ['2026-12-15..2026-12-20'])
assert.deepEqual(missingSpans([['2026-12-21', '2026-12-27']], '2026-12-15', '2026-12-21'), ['2026-12-21'])
assert.equal(missingWord(['2026-12-15..2026-12-20', '2026-12-21']), 'Dec 15–20, Dec 21')
assert.equal(missingWord(['2026-11-30..2026-12-02']), 'Nov 30–Dec 2')
console.log('homebase-weeks ok')
// Building homes (Dana 12-21): common-area homes land in their building's market.
const { buildingHome } = await import('../segments.ts')
assert.deepEqual(buildingHome('17 West Property'), { building: '17WEST', market: 'Miami' })
assert.deepEqual(buildingHome('Eden Building'), { building: 'Eden', market: 'Broward' })
assert.equal(buildingHome('Some Random Place'), null)
console.log('buildingHome ok')
