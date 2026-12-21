import assert from 'node:assert/strict'
import { inspState, inspectionsView, newPropsFor, firstNameOnly, stepChips } from '../one-page-tabs-rules.ts'
let n = 0; const t = (name, f) => { f(); n++; console.log('ok', name) }
const c = (o) => ({ id: 'x', unit: 'Test 101', name: 'Unit Check', kind: 'inspections', date: '2026-12-18', time: null, done: false, started: false, assigneeIds: [], assignees: [], ...o })
const today = '2026-12-18'
t('state', () => {
  assert.equal(inspState(c({ done: true }), today), 'done')
  assert.equal(inspState(c({ started: true }), today), 'started')
  assert.equal(inspState(c({ date: '2026-12-17' }), today), 'late')
  assert.equal(inspState(c({}), today), 'due')
})
t('only inspections, by day, late first', () => {
  const v = inspectionsView([c({ id: 'a', done: true, assignees: ['Ana'] }), c({ id: 'b', assignees: ['Bo'] }), c({ id: 'z', kind: 'departures' }), c({ id: 'c', date: '2026-12-20' }), c({ id: 'd', date: '2026-12-17' })], today)
  assert.deepEqual(v.days.map(d => d.date), ['2026-12-17', '2026-12-18', '2026-12-20'])
  assert.deepEqual(v.days[1].rows.map(r => r.id), ['b', 'a'])
  assert.deepEqual(v.tiles, { today: 2, todayDone: 1, week: 4, late: 1, open: 2 })
})
const r = (o) => ({ code: 'k', name: 'Test 1', status: { key: 'on-track', label: 'On track' }, next: { text: 'Photos', who: 'us' }, complete: false, market: 'Miami', ...o })
t('new props filter + sort', () => {
  const rows = [r({ code: 'a', liveDate: '2027-01-04' }), r({ code: 'b', market: 'Broward', liveDate: '2026-12-28' }), r({ code: 'c', market: null }), r({ code: 'd', complete: true }), r({ code: 'e', status: { key: 'archived', label: 'Archived' } }), r({ code: 'f', liveDate: '2026-12-20', status: { key: 'late', label: '2 days past live date' } })]
  const name = (o) => o.liveDate || 'none'
  assert.deepEqual(newPropsFor(rows, 'Miami').map(name), ['2026-12-20', '2027-01-04', 'none'])
  assert.deepEqual(newPropsFor(rows, 'All').map(name), ['2026-12-20', '2026-12-28', '2027-01-04', 'none'])
  assert.equal(newPropsFor(rows, 'Miami')[0].late, true)
})
t('no field carries the onboarding code; owner only when allowed', () => {
  const rows = [r({ code: 'SECRETCODE123', ownerName: 'Ana López' })]
  for (const show of [false, true]) for (const x of newPropsFor(rows, 'All', show)) for (const v of Object.values(x)) assert.ok(!String(v).includes('SECRETCODE123'))
  assert.equal(newPropsFor(rows, 'All')[0].owner, null)
  assert.equal(newPropsFor(rows, 'All', true)[0].owner, 'Ana')
})
t('first name only', () => {
  assert.equal(firstNameOnly('Ana María López'), 'Ana')
  assert.equal(firstNameOnly('ana@x.com'), null)
  assert.equal(firstNameOnly(''), null)
})
t("step chips", () => {
  const c = stepChips('ddgtt')
  assert.equal(c.length, 8)
  assert.deepEqual(c.slice(0, 4).map(x => x.state), ['done', 'done', 'doing', 'todo'])
  assert.equal(c[7].state, 'todo')
})
console.log(n + ' pass')
