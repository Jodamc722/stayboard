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
  assert.equal(R.assignSub([{ done: true, assignees: ['A'] }, { done: false, assignees: ['B'] }, { done: false, assignees: ['C'] }]), 'All 2 open cleans have someone')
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
  assert.deepEqual(r[0], { name: 'Ana', cleans: 1, cleaning: 0, toClean: 0, shared: false, inspections: 1, other: 0, hours: 1.5, kpiHours: 2, withinPct: 100 })
  assert.equal(r[1].other, 1); assert.equal(r[1].withinPct, 0)
})
ok('mid-day (Jon 12-21): cleaning now, everyone with work, turns not yet due', () => {
  const mid = [
    T({ done: false, started: true, assignees: ['Ana Diaz'] }),
    T({ listingId: 'L2', done: false, assignees: ['Bo Lee', 'Cy Ray'] }),
    T({ listingId: 'L3', done: false, assignees: ['Dee Fox'] }),
    T({ listingId: 'L4', startedAt: '2026-12-18T13:00:00Z', finishedAt: '2026-12-18T14:30:00Z', assignees: ['Ana Diaz'] }),
  ]
  const a = { 'L1|2026-12-18': 960, 'L2|2026-12-18': 900 }
  const r = R.dashRoll(mid, a, true, { today, nowMin: 11 * 60 + 20 })
  const t = Object.fromEntries(r.tiles.map(x => [x.key, x]))
  assert.ok(!t.assign, 'no assign tile when everyone has someone'); assert.equal(t.cleans.sub, '1 done · 1 cleaning · 2 to clean · all have someone'); assert.deepEqual(t.cleans.bar, { done: 1, doing: 1, total: 4 })
  assert.equal(t.ready.value, '0 of 2'); assert.equal(t.ready.sub, 'Check-ins from 3 PM · ready so far')
  assert.ok(r.tiles.every(x => x.what), 'every tile says what it counts')
  assert.deepEqual(r.team.map(x => x.name), ['Ana', 'Bo', 'Cy', 'Dee'])
  assert.equal(r.team[0].cleaning, 1); assert.equal(r.team[1].toClean, 1); assert.equal(r.team[1].shared, true)
  // After check-in has passed, a turn not ready is a miss again (percent).
  assert.equal(Object.fromEntries(R.dashRoll(mid, a, true, { today, nowMin: 17 * 60 }).tiles.map(x => [x.key, x])).ready.value, '0%')
  const nt = Object.fromEntries(R.dashRoll([T({ done: false, started: true, startedAt: '2026-12-18T15:00:00Z' })], {}, true, { today, nowMin: 660 }).tiles.map(x => [x.key, x]))
  assert.equal(nt.hours.value, 'Not yet'); assert.equal(nt.hours.sub, 'First clean due to finish ~12 PM'); assert.equal(nt.within.value, 'Not yet')
  // A due time already past is never shown (12:30 PM now, due 12 PM).
  assert.equal(Object.fromEntries(R.dashRoll([T({ done: false, started: true, startedAt: '2026-12-18T15:00:00Z' })], {}, true, { today, nowMin: 750 }).tiles.map(x => [x.key, x])).hours.sub, '1 cleaning now')
  assert.equal(R.clockWord(15 * 60 + 30), '3:30 PM'); assert.equal(R.clockWord(9 * 60), '9 AM')
})
console.log(`one-page-dash: ${pass} pass`)
