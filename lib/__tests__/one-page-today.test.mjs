import assert from 'node:assert/strict'
import * as R from '../one-page-today-rules.ts'
let pass = 0
const ok = (name, fn) => { fn(); pass++ }
const T = (o) => ({ id: 'x', name: 'Departure Clean', kind: 'departures', unit: 'Arya 906', building: 'Arya', market: 'Miami', listingId: 'L1', assignees: [], status: 'open', done: false, started: false, sameDay: false, ai: false, aiSource: null, offShift: [], reportUrl: null, kpiMin: 120, ...o })
const ex = { arrivals: { L1: '16:00', L3: '15:00' }, issues: [], openClose: { opened: false, closed: false, openedBy: null, closedBy: null } }
const tasks = [
  T({ id: '1', listingId: 'L1', sameDay: true, assignees: ['Ana Diaz'], started: true, startedAt: '2026-12-18T14:00:00Z' }),
  T({ id: '2', listingId: 'L2', done: true, assignees: ['Bo Lee'], startedAt: '2026-12-18T13:00:00Z', finishedAt: '2026-12-18T14:30:00Z' }),
  T({ id: '3', listingId: 'L3', unit: 'Eden 2' }),
  T({ id: '4', kind: 'inspections', name: 'Arrival inspection', listingId: 'L1' }),
  T({ id: '5', market: 'Broward', listingId: 'L9' }),
]
const mine = R.inMarket(tasks, 'Miami')
ok('market filter', () => assert.equal(mine.length, 4))
ok('tiles: cleans, to assign red, KPI, turns, inspections', () => {
  const t = Object.fromEntries(R.todayTiles(mine, ex, true).map(x => [x.key, x]))
  assert.equal(t.cleans.value, '1 / 3'); assert.equal(t.assign.value, '1'); assert.equal(t.assign.now, true)
  assert.equal(t.hours.value, '1.5 h'); assert.equal(t.within.value, '100%'); assert.equal(t.ready.value, '0%'); assert.equal(t.insp.value, '0 / 1')
  assert.ok(R.todayTiles(mine, ex, true).filter(x => x.now).length === 1, 'only To assign is red')
})
ok('KPI tiles hidden without the owner view', () => { const t = Object.fromEntries(R.todayTiles(mine, ex, false).map(x => [x.key, x])); assert.equal(t.hours.value, '—'); assert.equal(t.within.value, '—') })
ok('turns first: soonest arrival first', () => { const r = R.turnsFirst(mine, ex); assert.deepEqual(r.map(x => x.id), ['3', '1']); assert.equal(r[0].time, '3 PM'); assert.equal(r[1].state, 'in progress') })
ok('to assign: unassigned open departures, turns first', () => assert.deepEqual(R.toAssign(mine, ex).map(t => t.id), ['3']))
ok('running late: not started by noon, or over KPI', () => {
  const now = Date.parse('2026-12-18T17:30:00Z') // 12:30 PM ET
  const r = R.runningLate(mine, ex, 12 * 60 + 30, now)
  assert.deepEqual(r.map(x => x.id).sort(), ['1', '3'])
  assert.match(r.find(x => x.id === '1').why, /over KPI/)
  assert.equal(R.runningLate(mine, ex, 9 * 60, Date.parse('2026-12-18T14:30:00Z')).length, 0)
})
ok('inspections due', () => assert.deepEqual(R.inspectionsDue(mine).map(t => t.id), ['4']))
ok('loads: KPI minutes against the shift', () => { const l = R.loads(mine, 480); assert.equal(l[0].kpiMin, 120); assert.equal(l[0].pct, 25) })
ok('time parsing', () => { assert.equal(R.minsOf('16:00'), 960); assert.equal(R.minsOf('3:30 PM'), 930); assert.equal(R.minsOf(''), 960); assert.equal(R.clock(930), '3:30 PM') })
ok('field category: maintenance and safety only', () => { assert.ok(R.FIELD_CATEGORY.test('Maintenance - HVAC')); assert.ok(!R.FIELD_CATEGORY.test('Cleanliness - Inadequate Cleaning')); assert.ok(!R.FIELD_CATEGORY.test('Other')) })
ok('round 3 counts line', () => { const c = R.todayCounts(mine, ex); assert.deepEqual(c, { departures: 3, arrivals: 2, turnsReady: 0, turns: 2, unassigned: 2, inspDone: 0, insp: 1 }) })
ok('round 3 work by building: late first, then by arrival, done last', () => {
  const g = R.workByBuilding(mine, ex, 12 * 60 + 30, Date.parse('2026-12-18T17:30:00Z'))
  assert.equal(g.length, 1); assert.equal(g[0].building, 'Arya'); assert.equal(g[0].late, 2)
  assert.deepEqual(g[0].rows.map(r => r.id), ['3', '1', '4', '2'])
  assert.match(g[0].rows[0].what, /guest at 3 PM/); assert.equal(g[0].rows[2].what, 'Arrival inspection')
  const two = R.workByBuilding([T({ id: 'a', building: 'Zed', listingId: 'L3' }), T({ id: 'b', building: 'Bay', listingId: 'Lx' })], ex, 8 * 60, 0)
  assert.deepEqual(two.map(x => x.building), ['Bay', 'Zed'])
})
ok('rethink needs you: late first, then unassigned turns by arrival', () => {
  const g = R.workByBuilding(mine, ex, 12 * 60 + 30, Date.parse('2026-12-18T17:30:00Z'))
  const n = R.needsYou(g)
  assert.ok(n.length >= 1 && n.every(x => x.row && x.row.state !== 'done'))
  assert.ok(n.findIndex(x => !x.late) === -1 || n.findIndex(x => !x.late) > n.findLastIndex(x => x.late))
  const free = R.needsYou(R.workByBuilding([T({ id: 'z', building: 'Bay', listingId: 'L3', assigneeIds: [], assignees: [] })], ex, 8 * 60, 0))
  assert.equal(free.length, 1); assert.match(free[0].why, /^No one/)
})
ok('needs you: off shift holder, open issue on an arrival unit; over KPI words', () => {
  const g = R.workByBuilding([T({ id: 'o', building: 'Bay', listingId: 'L3', assigneeIds: [9], assignees: ['Jorge Soto'] })], ex, 8 * 60, 0)
  assert.match(R.needsYou(g, { onShift: {} })[0].why, /^Jorge is off shift/)
  assert.equal(R.needsYou(g, { onShift: { 'Jorge Soto': {} } }).length, 0)
  const iss = R.needsYou([], { issues: [{ id: 'i', unit: 'Bay 1', listingId: 'L9', category: 'Maintenance', since: '2026-12-16' }], arrivals: { L9: '16:00' } })
  assert.equal(iss[0].why, 'Open issue · guest 4 PM'); assert.equal(iss[0].row, null)
  const both = R.needsYou(R.workByBuilding([T({ id: 'q', building: 'Bay', listingId: 'L9', assigneeIds: [], assignees: [] })], ex, 8 * 60, 0), { issues: [{ id: 'i', unit: 'Bay 1', listingId: 'L9', category: 'Maintenance', since: '2026-12-16' }], arrivals: { L9: '16:00' } })
  assert.equal(both.length, 1); assert.match(both[0].why, /open issue$/)
  assert.equal(R.overWord(25), '25 min over KPI'); assert.equal(R.overWord(65), '1 h 5 min over KPI'); assert.equal(R.overWord(330), '2 h+ over, check time')
})
ok('needsYou: urgent hook puts a door or guest issue in red, even with someone on it', () => {
  const g = R.workByBuilding([T({ id: 'd', building: 'Bay', kind: 'maintenance', name: 'Door not locking', assigneeIds: [1], assignees: ['Ana'] }), T({ id: 'e', building: 'Bay', kind: 'maintenance', name: 'Paint wall', assigneeIds: [1], assignees: ['Ana'] })], ex, 8 * 60, 0)
  const n = R.needsYou(g, { urgent: r => /door/i.test(r.task.name) ? 'Door/lock' : '' })
  assert.equal(n.length, 1); assert.equal(n[0].id, 'd'); assert.equal(n[0].why, 'Door/lock · Ana · not started'); assert.equal(n[0].late, false)
  // ops thread 12-21: a same-day turn not started inside 3 h of the guest is red and ranks above the guest issue.
  const g2 = R.workByBuilding([T({ id: 't', building: 'Bay', listingId: 'L1', sameDay: true, assigneeIds: [2], assignees: ['Bo Lee'] }), T({ id: 'd', building: 'Bay', kind: 'maintenance', name: 'Door not locking', assigneeIds: [1], assignees: ['Ana'] })], ex, 13 * 60, 0)
  const n2 = R.needsYou(g2, { urgent: r => /door/i.test(r.task.name) ? 'Door/lock' : '', nowMin: 13 * 60 + 30 })
  assert.deepEqual(n2.map(x => x.id), ['t', 'd']); assert.equal(n2[0].late, true)
  const early = R.workByBuilding([T({ id: 't', building: 'Bay', listingId: 'L1', sameDay: true, assigneeIds: [2], assignees: ['Bo Lee'] })], ex, 9 * 60, 0)
  assert.equal(R.needsYou(early, { nowMin: 9 * 60 }).length, 0)
  const soon = R.needsYou(early, { nowMin: 13 * 60 + 30 }); assert.equal(soon[0].why, 'Bo · not started · guest 4 PM'); assert.equal(soon[0].late, true)
})
ok('today by person: tray of no-one jobs, housekeepers first, shared job under both, done last', () => {
  const g = R.workByBuilding([
    T({ id: 'a', listingId: 'L1', assignees: ['Ana Diaz'] }),
    T({ id: 'b', listingId: 'L3', assignees: ['Ana Diaz'], done: true }),
    T({ id: 'c', kind: 'maintenance', name: 'Fix door', listingId: 'L5', assignees: ['Gus Pena'] }),
    T({ id: 'd', listingId: 'L6', assignees: [] }),
    T({ id: 'e', listingId: 'L7', assignees: [], done: true }),
    T({ id: 'f', listingId: 'L8', assignees: ['Bo Lee', 'Ana Diaz'] }),
  ], ex, 8 * 60, 0)
  const v = R.workByPerson(g)
  assert.deepEqual(v.unassigned.map(r => r.id), ['d'])
  assert.deepEqual(v.people.map(p => p.person), ['Ana Diaz', 'Bo Lee', 'Gus Pena'])
  assert.equal(v.people[2].hk, false)
  const ana = v.people[0]; assert.equal(ana.open, 2); assert.equal(ana.done, 1); assert.equal(ana.rows[ana.rows.length - 1].id, 'b')
})
ok('by property: units inside a building, all-done unit last; note line only', () => {
  const g = R.workByBuilding([T({ id: 'a', unit: 'Arya 1', listingId: 'L1', done: true }), T({ id: 'b', unit: 'Arya 2', listingId: 'L2' }), T({ id: 'c', kind: 'inspections', name: 'Arrival inspection', unit: 'Arya 2', listingId: 'L2' })], ex, 8 * 60, 0)
  const u = R.unitsOf(g[0]); assert.deepEqual(u.map(x => x.unit), ['Arya 2', 'Arya 1']); assert.equal(u[0].rows.length, 2); assert.equal(u[1].done, true)
  assert.equal(R.noteOf('NOTE (ana, Dec 21, 9:10 AM): unit already clean\nDoor code 1234'), 'Ana: unit already clean')
  assert.equal(R.noteOf('Door code 1234\nbring towels'), '')
  assert.equal(R.noteOf(null), '')
})
ok('red rule: lock/AC/water not started with a guest in house is red and first; otherwise navy', () => {
  const g = R.workByBuilding([T({ id: 'ac', building: 'Bay', kind: 'maintenance', name: 'Guest issue: AC not cooling', listingId: 'L5', assigneeIds: [1], assignees: ['Ana'] }), T({ id: 'tv', building: 'Bay', kind: 'maintenance', name: 'Guest issue: TV remote', listingId: 'L5', assigneeIds: [1], assignees: ['Ana'] })], ex, 8 * 60, 0)
  const urgent = r => /^guest issue/i.test(r.task.name) ? 'Guest issue' : ''
  const a = R.needsYou(g, { urgent, occupied: ['L5'] })
  assert.equal(a[0].id, 'ac'); assert.equal(a[0].late, true); assert.match(a[0].why, /guest in$/)
  assert.equal(a.find(x => x.id === 'tv').late, false)
  assert.equal(R.needsYou(g, { urgent, occupied: [] })[0].late, false)
})
console.log(`one-page-today: ${pass} pass`)
