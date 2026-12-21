import assert from 'node:assert/strict'
import * as R from '../one-page-dash-rules.ts'
let pass = 0
const ok = (name, fn) => { fn(); pass++ }
const today = '2026-12-18' // Friday
ok('ranges', () => {
  assert.deepEqual(R.dashRange('today', today), { from: today, to: today })
  assert.deepEqual(R.dashRange('yesterday', today), { from: '2026-12-17', to: '2026-12-17' })
  assert.deepEqual(R.dashRange('week', today), { from: '2026-12-13', to: today }) // KPI week starts Sunday
  assert.deepEqual(R.dashRange('lastweek', today), { from: '2026-12-06', to: '2026-12-12' })
  assert.deepEqual(R.dashRange('week', '2026-12-20'), { from: '2026-12-20', to: '2026-12-20' }) // a Sunday is day one
  assert.deepEqual(R.dashRange('week', '2026-12-26'), { from: '2026-12-20', to: '2026-12-26' }) // Saturday closes it
  assert.deepEqual(R.kpiWeek('2026-12-23'), { from: '2026-12-20', to: '2026-12-26' })
  assert.deepEqual(R.dashRange('last7', today), { from: '2026-12-12', to: today })
  assert.deepEqual(R.dashRange('custom', today, '2026-12-01', '2027-01-05'), { from: '2026-12-01', to: today })
  assert.deepEqual(R.dashRange('custom', today, '2026-01-01', '2026-12-10').from, '2026-09-10')
  assert.deepEqual(R.dashRange('custom', today, 'bad'), { from: today, to: today })
})
const T = (o) => ({ kind: 'departures', name: 'Departure Clean', date: today, listingId: 'L1', done: true, startedAt: null, finishedAt: null, kpiMin: 120, assignees: ['Ana Diaz'], ...o })
const tasks = [
  T({ startedAt: '2026-12-18T15:00:00Z', finishedAt: '2026-12-18T16:30:00Z' }), // 90 min, done 11:30 AM ET, turn ready
  T({ listingId: 'L2', startedAt: '2026-12-18T17:00:00Z', finishedAt: '2026-12-18T21:30:00Z', assignees: ['Bo Lee'] }), // 270 min, 4:30 PM ET, late
  T({ listingId: 'L3', done: false, assignees: [] }),
  T({ kind: 'inspections', name: 'Arrival inspection', done: true, assignees: ['Ana Diaz'] }),
  T({ kind: 'maintenance', name: 'PM: AC filter', done: false, assignees: [] }),
  T({ kind: 'maintenance', name: 'Deep clean', done: true, assignees: ['Bo Lee'] }),
]
const arr = { 'L1|2026-12-18': 960, 'L2|2026-12-18': 960 }
ok('tiles with KPI view', () => {
  const t = Object.fromEntries(R.dashRoll(tasks, arr, true).tiles.map(x => [x.key, x]))
  assert.equal(t.hours.value, '3 h'); assert.equal(t.hours.sub, 'KPI 2 h'); assert.equal(t.within.value, '50%')
  assert.equal(t.cleans.value, '2 / 3'); assert.equal(t.ready.value, '50%'); assert.equal(t.insp.value, '1 / 1')
  assert.equal(t.assign.value, '1'); assert.equal(t.assign.tab, 'schedule'); assert.ok(!t.pm && !t.deep, 'RETHINK: no draft PM / deep tiles')
  assert.equal(t.assign.sub, '1 still open, 1 with nobody')
})
ok('assign line says what is left', () => {
  assert.equal(R.assignSub([{ done: true, assignees: ['A'] }, { done: false, assignees: ['B'] }, { done: false, assignees: ['C'] }]), '2 still open, all assigned')
  assert.equal(R.assignSub([{ done: true, assignees: [] }]), 'All 1 done')
  assert.equal(R.assignSub([]), 'No departures in range')
})
ok('no KPI view: hours hidden, team hours null', () => {
  const r = R.dashRoll(tasks, arr, false)
  assert.equal(r.tiles.find(x => x.key === 'hours').value, '—'); assert.equal(r.team[0].hours, null)
})
ok('team: first names, counts', () => {
  const r = R.dashRoll(tasks, arr, true).team
  assert.deepEqual(r.map(x => x.name), ['Ana', 'Bo'])
  assert.deepEqual(r[0], { name: 'Ana', cleans: 1, inspections: 1, other: 0, hours: 1.5, kpiHours: 2, withinPct: 100 })
  assert.equal(r[1].other, 1); assert.equal(r[1].withinPct, 0)
})
console.log(`one-page-dash: ${pass} pass`)
