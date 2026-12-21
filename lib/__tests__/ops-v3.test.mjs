// node --experimental-strip-types lib/__tests__/ops-v3.test.mjs
import assert from 'node:assert/strict'
import { freeAt, unitState, atRisk, readiness, needsNow, smartOrder, layDay, suggestFill, dashTiles, v3People, clock, arrivalWord } from '../ops-v3-rules.ts'

let n = 0
const t = (name, fn) => { fn(); n++ }
const task = (o) => ({ id: o.id || 'x', name: 'Departure', kind: 'departures', unit: o.unit || 'Unit 1', building: o.building || 'Alpha', listingId: o.lid ?? 'L1', assignees: o.a || [], done: !!o.done, started: !!o.started, kpiMin: o.kpi ?? 120, ...o })
const stay = (o) => ({ out: null, checkedOut: false, in: null, nextIn: null, occupied: false, ...o })
const H = (h) => h * 60

t('clock + arrival word', () => {
  assert.equal(clock('15:00'), '3 PM'); assert.equal(clock('12:30'), '12:30 PM'); assert.equal(clock(9 * 60), '9 AM')
  assert.equal(arrivalWord(stay({ in: '16:00' })), 'in 4 PM'); assert.equal(arrivalWord(undefined), 'no arrival today')
})
t('freeAt: vacant = day start, checkout pending waits, checked out early = now', () => {
  assert.deepEqual(freeAt(undefined, H(8)), { min: H(9), waiting: false })
  assert.deepEqual(freeAt(stay({ out: '11:00' }), H(10)), { min: H(11), waiting: true })
  assert.deepEqual(freeAt(stay({ out: '11:00', checkedOut: true }), H(10)), { min: H(10), waiting: false })
})
t('unitState order', () => {
  assert.equal(unitState([], undefined, H(9)), 'noWork')
  assert.equal(unitState([task({ done: true }), task({ kind: 'inspections', done: true })], undefined, H(9)), 'inspected')
  assert.equal(unitState([task({ done: true })], undefined, H(9)), 'clean')
  assert.equal(unitState([task({ started: true, a: ['Ana P.'] })], undefined, H(9)), 'cleaning')
  assert.equal(unitState([task({ a: ['Ana P.'] })], stay({ out: '11:00', in: '16:00' }), H(9)), 'toClean')
  assert.equal(unitState([task({})], stay({ out: '11:00', in: '16:00' }), H(9)), 'atRisk') // nobody holds it
  assert.equal(unitState([task({ a: ['Ana P.'], kpi: 240 })], stay({ out: '11:00', in: '15:00' }), H(9)), 'atRisk') // 11+4h > 15-0:30
})
t('atRisk false without an arrival', () => assert.equal(atRisk([task({})], stay({ out: '11:00' }), H(9)), false))
t('readiness counts', () => {
  const tasks = [task({ id: 'a', lid: 'L1', done: true, a: ['A'] }), task({ id: 'b', lid: 'L2' }), task({ id: 'c', lid: 'L3', a: ['B'], kpi: 60 })]
  const stays = { L1: stay({ in: '16:00' }), L2: stay({ out: '11:00', in: '16:00' }), L3: stay({ out: '11:00' }), L4: stay({ in: '16:00' }) }
  const r = readiness(tasks, stays, H(9), { A: 480, B: 480 })
  assert.equal(r.checkIns, 3); assert.equal(r.ready, 2) // L1 clean, L4 no work
  assert.equal(r.atRisk, 1); assert.equal(r.unassigned, 1); assert.equal(r.kpiBooked, 180); assert.equal(r.capacity, 960)
})
t('needsNow: unassigned with arrival, at-risk not started, max 5, late first', () => {
  const stays = { L1: stay({ out: '11:00', in: '16:00' }), L2: stay({ out: '11:00', in: '13:00' }), L3: stay({}) }
  const nn = needsNow([task({ id: '1', lid: 'L1' }), task({ id: '2', lid: 'L2', a: ['Ana Perez'] }), task({ id: '3', lid: 'L3' })], stays, H(10), x => x.unit)
  assert.deepEqual(nn.map(x => [x.taskId, x.action]), [['2', 'Move'], ['1', 'Assign']])
  assert.match(nn[0].line, /Ana/)
})
t('smartOrder: building by earliest arrival, no arrival last', () => {
  const stays = { a: stay({ in: '16:00' }), b: stay({ in: '14:00' }), c: stay({}) }
  const rows = [{ listingId: 'c', building: 'Z' }, { listingId: 'a', building: 'A' }, { listingId: 'b', building: 'B' }]
  assert.deepEqual(smartOrder(rows, stays).map(r => r.listingId), ['b', 'a', 'c'])
})
t('layDay waits for checkout and flags late', () => {
  const stays = { L1: stay({ out: '11:00', in: '12:00' }) }
  const b = layDay([task({ lid: 'L1', a: ['A'] })], stays, H(8))
  assert.equal(b[0].start, H(11)); assert.equal(b[0].waitFrom, H(9)); assert.equal(b[0].late, true)
})
t('suggestFill: same building gap only', () => {
  const stays = { L1: stay({ out: '13:00' }), L2: stay({}) }
  const blocks = layDay([task({ id: 'm', lid: 'L1', a: ['A'] })], stays, H(9))
  const s = suggestFill('A', blocks, [task({ id: 'f', lid: 'L2', kpi: 90 })], stays, H(9), x => x.unit)
  assert.equal(s?.taskId, 'f')
  assert.equal(suggestFill('A', blocks, [task({ id: 'g', lid: 'L2', building: 'Other' })], stays, H(9), x => x.unit), null)
})
t('v3People + dashTiles', () => {
  const hk = [
    { name: 'Ana Perez', region: 'MIAMI', cleans: 20, minutesPerClean: 120, vsBudget: 1.0, hoursClocked: 44, score: 72, ranked: true, turns: 10, turnsOnTime: 9, untimedShare: 0.1, noTaskShare: 0.3, avgStars: 4.8, reviewsVsUnit: 0.1, scoredReviews: 5 },
    { name: 'Bea Cruz', region: 'BROWARD', cleans: 10, minutesPerClean: 90, vsBudget: 1.2, hoursClocked: 20, score: 60, ranked: true },
    { name: 'Agency Co', region: 'MIAMI', cleans: 5, shared: true },
  ]
  const { people, team } = v3People(hk, ['Miami'], true)
  assert.equal(people.length, 2); assert.equal(people[0].name, 'Ana P.'); assert.equal(people[0].kpiH, 40); assert.equal(people[0].laborPct, 110)
  assert.equal(people[1].counted, false); assert.equal(team.turns, 10); assert.equal(team.norm, 4.7); assert.equal(team.score, 72)
  const tiles = dashTiles({ people, minPerCleanBudget: null, ...team, inspPassed: 9, inspTotal: 10, reclean: 1, owner: true })
  assert.equal(tiles.length, 8); assert.equal(tiles[0].value, '110%'); assert.equal(tiles[0].flag, true)
  assert.equal(tiles.find(x => x.key === 'turns').value, '90%'); assert.equal(tiles.find(x => x.key === 'notask').flag, true)
  assert.equal(dashTiles({ people, minPerCleanBudget: null, ...team, inspPassed: 0, inspTotal: 0, reclean: 0, owner: false }).length, 7)
  assert.equal(v3People(hk, null, false).people.every(p => p.score == null), true)
})
console.log(`ops-v3: ${n} pass`)
import { suggestPerson } from '../ops-v3-rules.ts'
{
  const ts = [task({ id: 'a', building: 'Alpha', a: ['Bea'] }), task({ id: 'b', building: 'Beta', a: ['Cy'] }), task({ id: 'x', building: 'Alpha' })]
  assert.deepEqual(suggestPerson(ts[2], ['Ana', 'Bea', 'Cy'], ts, 480), { person: 'Bea', why: 'same building · 2 h booked' })
  assert.deepEqual(suggestPerson(task({ id: 'y', building: 'Gamma' }), ['Ana', 'Bea', 'Cy'], ts, 480), { person: 'Ana', why: 'free all day' })
  assert.equal(suggestPerson(task({ id: 'z', building: 'Alpha', kpi: 400 }), ['Bea'], ts, 480), null)
  console.log('ops-v3 suggestPerson: 3 pass')
}
import { layLane, typeOf, durOf } from '../ops-v3-rules.ts'
{
  const stays = { L1: { out: '11:00', checkedOut: false, in: '16:00', nextIn: null, occupied: false }, L2: { out: null, checkedOut: false, in: null, nextIn: null, occupied: true } }
  const lane = layLane([task({ id: 'i', kind: 'inspections', lid: 'L1' }), task({ id: 'c', lid: 'L1' }), task({ id: 'm', kind: 'maintenance', lid: 'L2' })], stays, 8 * 60)
  assert.deepEqual(lane.map(b => [b.task.id, b.start, b.end]), [['c', 660, 780], ['i', 780, 810], ['m', 810, 870]])
  assert.equal(typeOf('strips'), 'clean'); assert.equal(typeOf('other'), 'other'); assert.equal(durOf(task({ kind: 'inspections' })), 30)
  console.log('ops-v3 layLane: 3 pass')
}
import { inspOrder } from '../ops-v3-rules.ts'
{
  const stays = { L1: stay({ in: '16:00' }), L2: stay({ in: '13:00' }), L3: stay({}), L4: stay({ in: '12:00' }) }
  const ins = (id, lid, o = {}) => task({ id, lid, kind: 'inspections', ...o })
  const rows = inspOrder([ins('a', 'L1'), ins('b', 'L2'), ins('c', 'L3'), ins('d', 'L4', { done: true }), ins('e', 'L1', { started: true }), task({ id: 'z', lid: 'L1' })], stays, 12 * 60 + 40, true)
  assert.deepEqual(rows.map(r => [r.t.id, r.state]), [['b', 'late'], ['e', 'started'], ['a', 'due'], ['c', 'due'], ['d', 'done']])
  assert.equal(inspOrder([ins('b', 'L2')], stays, 23 * 60, false)[0].state, 'due')
  console.log('ops-v3 inspOrder: 2 pass')
}
import { departureQueue, depLine, crewQueue } from '../ops-v3-rules.ts'
{
  const stays = { L1: stay({ out: '11:00', in: '16:00' }), L2: stay({ out: '10:00', in: '15:00' }), L3: stay({ out: '11:00' }), L4: stay({ out: '11:00', in: '16:00' }) }
  const ts = [task({ id: 'a', lid: 'L1', a: ['Ana'] }), task({ id: 'b', lid: 'L2' }), task({ id: 'c', lid: 'L3' }), task({ id: 'd', lid: 'L4', done: true }),
    task({ id: 'e', lid: 'L1', kind: 'inspections' }), task({ id: 'f', lid: 'L3', kind: 'strips', a: ['Bo'], started: true })]
  const q = departureQueue(ts, stays, H(9))
  // turns by check-in (3 PM before 4 PM), then the rest, done last; inspections never in the list
  assert.deepEqual(q.rows.map(r => [r.t.id, r.status]), [['b', 'toAssign'], ['a', 'assigned'], ['c', 'toAssign'], ['f', 'cleaning'], ['d', 'done']])
  assert.deepEqual(q.sum, { total: 5, turns: 3, toAssign: 2, turnsToAssign: 1, done: 1, atRisk: 1 })
  assert.equal(depLine(q.sum), '5 departures · 3 same-day turns · 2 to assign')
  assert.equal(depLine({ total: 0, turns: 0, toAssign: 0, turnsToAssign: 0, done: 0, atRisk: 0 }), 'No departures on this day')
  assert.equal(depLine({ total: 2, turns: 1, toAssign: 0, turnsToAssign: 0, done: 2, atRisk: 0 }), '2 departures · 1 same-day turn · all done')
  const crew = [{ name: 'George Paz', dept: 'maintenance' }, { name: 'Yoslenis R', dept: 'supervision' }]
  const m = crewQueue([task({ id: 'm1', kind: 'maintenance', a: ['George Paz'] }), task({ id: 'm2', kind: 'maintenance', unit: 'Unit 2' }), task({ id: 'o', kind: 'other', a: ['George Paz'], done: true }), ...ts], crew)
  assert.deepEqual(m.rows.map(t => t.id), ['m2', 'm1', 'o'])
  assert.deepEqual(m.load, { 'George Paz': 1, 'Yoslenis R': 0 })
  console.log('ops-v3 departureQueue + crewQueue: 7 pass')
}
