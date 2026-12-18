import assert from 'node:assert/strict'
import * as R from '../desk-stage-rules.ts'
let pass = 0
const ok = (name, fn) => { fn(); pass++ }
const M = { date: '2026-12-19', ids: [11], time: '' }
const base = { taskId: '100', listingId: 'L1', name: 'Arrival inspection', kind: 'inspections', market: 'Miami', mirror: M, names: ['Ana'], by: 'ana@example.com' }
ok('stage a new person', () => {
  const r = R.stageChange({}, { ...base, after: { ...M, ids: [12] }, at: '2026-12-18T20:00:00Z' })
  assert.ok(r.staged); assert.deepEqual(R.patchOf(r.store['100']), { assignments: [12] })
})
ok('moving it back un-stages', () => {
  const a = R.stageChange({}, { ...base, after: { ...M, ids: [12] }, at: '1' }).store
  const b = R.stageChange(a, { ...base, mirror: { ...M, ids: [12] }, after: { ...M }, at: '2' })
  assert.equal(b.staged, false); assert.deepEqual(b.store, {})
})
ok('before is kept from the first staging', () => {
  const a = R.stageChange({}, { ...base, after: { ...M, ids: [12] }, at: '1' }).store
  const b = R.stageChange(a, { ...base, mirror: { ...M, ids: [12] }, after: { date: '2026-12-20', ids: [12], time: '10:30' }, at: '2' }).store
  assert.deepEqual(b['100'].before, M)
  assert.deepEqual(R.patchOf(b['100']), { scheduled_date: '2026-12-20', assignments: [12], scheduled_time: '10:30:00' })
})
ok('current = staged over the mirror', () => {
  const a = R.stageChange({}, { ...base, after: { ...M, ids: [12] }, at: '1' }).store
  assert.deepEqual(R.currentOf(M, a['100']).ids, [12]); assert.deepEqual(R.currentOf(M, undefined).ids, [11])
})
ok('cap drops the oldest', () => {
  let s = {}
  for (let i = 1; i <= 5; i++) s = R.stageChange(s, { ...base, taskId: String(i), after: { ...M, ids: [12] }, at: '2026-12-18T20:0' + i }, 3).store
  assert.deepEqual(Object.keys(s).sort(), ['3', '4', '5'])
})
ok('read back drops junk', () => {
  const s = R.readStaged({ '1': { before: M, after: { ...M, ids: [12] } }, x: {}, '2': { before: { date: 'bad' } } })
  assert.deepEqual(Object.keys(s), ['1'])
})
ok('push batch by market, oldest first', () => {
  let s = {}
  s = R.stageChange(s, { ...base, taskId: '1', market: 'Broward', after: { ...M, ids: [12] }, at: '2' }).store
  s = R.stageChange(s, { ...base, taskId: '2', market: 'Miami', after: { ...M, ids: [12] }, at: '1' }).store
  s = R.stageChange(s, { ...base, taskId: '3', market: 'North', after: { ...M, ids: [12] }, at: '3' }).store
  assert.deepEqual(R.pushBatch(s, 'Miami').map(e => e.taskId), ['2'])
  assert.deepEqual(R.pushBatch(s, 'NorthAll').map(e => e.taskId), ['1', '3'])
  assert.deepEqual(R.pushBatch(s, 'All', ['3']).map(e => e.taskId), ['3'])
})
ok('push log + stamp', () => {
  const log = R.logPush([], { at: '2026-12-18T20:12:00Z', by: 'ana@example.com', market: 'Miami', tried: 15, pushed: 14, failed: 1 })
  assert.equal(R.lastPushLine(log, 'Miami', '2026-12-18'), 'Last push 3:12 PM by Ana · 14 of 15 in Breezeway')
  assert.equal(R.lastPushLine([], 'Miami', '2026-12-18'), 'No desk push yet')
  assert.equal(R.logPush(log, log[0], 1).length, 1)
})
console.log(`desk-stage: ${pass} pass`)
