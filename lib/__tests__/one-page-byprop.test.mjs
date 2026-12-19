import assert from 'node:assert/strict'
import { propState, propGroups, bulkTargets, filterTypes, typeKey } from '../one-page-byprop-rules.ts'
let n = 0; const t = (name, fn) => { fn(); n++ }
const F = (o = {}) => ({ inHouse: false, departing: false, ownerBlock: false, carryOver: false, gapNights: 3, ...o })
const card = (o) => ({ id: 'c', unit: 'U', name: 'Departure Clean', kind: 'departures', date: '2026-12-19', listingId: 'a', done: false, started: false, assigneeIds: [], assignees: [], ...o })
t('departing = departure', () => assert.equal(propState(F({ departing: true, inHouse: true })), 'departure'))
t('carry over = departure', () => assert.equal(propState(F({ carryOver: true })), 'departure'))
t('empty = vacant', () => assert.equal(propState(F()), 'vacant'))
t('in house', () => assert.equal(propState(F({ inHouse: true })), 'inhouse'))
t('owner block beats vacant', () => assert.equal(propState(F({ ownerBlock: true })), 'owner'))
t('no facts = unknown, but a departure task wins', () => { assert.equal(propState(null), 'unknown'); assert.equal(propState(null, true), 'departure') })
t('groups: departure first, then vacant, rest last', () => {
  const units = [{ id: 'v', unit: '2', building: 'B', state: 'vacant' }, { id: 'h', unit: '3', building: 'A', state: 'inhouse' }, { id: 'a', unit: '1', building: 'C', state: 'vacant' }]
  const g = propGroups(units, [card({ listingId: 'a' })], '2026-12-19')
  assert.deepEqual(g.map(x => x.rows.map(r => r.id)), [['a'], ['v'], ['h']])
})
t('other days ignored', () => {
  const g = propGroups([{ id: 'a', unit: '1', building: 'C', state: 'vacant' }], [card({ date: '2026-12-20' })], '2026-12-19')
  assert.equal(g[1].rows.length, 1); assert.equal(g[1].rows[0].tasks.length, 0)
})
t('bulk targets: ticked, open, departures unless all', () => {
  const g = propGroups([{ id: 'a', unit: '1', building: 'C' }], [card({ id: 'd' }), card({ id: 'i', kind: 'inspections' }), card({ id: 'x', done: true })], '2026-12-19')
  const rows = g.flatMap(x => x.rows)
  assert.deepEqual(bulkTargets(rows, { a: true }).map(c => c.id), ['d'])
  assert.deepEqual(bulkTargets(rows, { a: true }, true).map(c => c.id).sort(), ['d', 'i'])
  assert.deepEqual(bulkTargets(rows, {}), [])
})
t('type filter: departures default, strips ride along', () => {
  const cs = [{ kind: 'departures' }, { kind: 'strips' }, { kind: 'inspections' }, { kind: 'maintenance' }, { kind: 'other' }]
  assert.equal(filterTypes(cs, []).length, 2)
  assert.deepEqual(filterTypes(cs, ['inspections', 'maintenance']).map(c => c.kind), ['inspections', 'maintenance'])
  assert.equal(typeKey({ kind: 'weird' }), 'other')
})
console.log('one-page-byprop', n, 'pass')
