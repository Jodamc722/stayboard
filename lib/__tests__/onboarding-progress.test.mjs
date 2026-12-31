// Onboarding progress in the owner's report, and who may put a report in the portal (lib/onboarding-progress).
// Made-up owners only.
import assert from 'node:assert/strict'
import { buildProgress, applyProgress, progressChanged, ownerCopy, reportState, actionBlocked, dayText, callText } from '../onboarding-progress.ts'
let n = 0
const t = (name, fn) => { fn(); n++; void name }

const unit = { label: 'Unit 12', bedrooms: 2, bathrooms: 2, guests: 6, beds: { king: 1, queen: 1, twin: 0 }, sofaBed: true, washer: true }
const facts = (x = {}) => ({
  today: '2027-03-10', paperworkOnly: false, notAsked: [], units: [unit], liveDate: '2027-04-02', callAt: '', order: '', walkedOn: '',
  steps: [{ key: 'details', status: 'done', date: '2027-03-01' }, { key: 'photos', status: 'doing', date: '' }],
  supplies: { total: 40, have: 30, toGet: 8, toCheck: 2, answered: true }, work: [], ...x,
})

t('steps, in order, with the day each was finished', () => {
  const p = buildProgress(facts())
  assert.deepEqual(p.rows.map(r => r.key), ['details', 'supplies', 'paperwork', 'photos', 'listing', 'guesty', 'call', 'live'])
  assert.equal(p.done, 1); assert.equal(p.total, 8)
  assert.equal(p.rows[0].date, '2027-03-01')
  assert.equal(p.subtitle, '1 of 8 steps done as of Mar 10.')
  assert.match(p.rows[1].line, /^30 of 40 items ready, 8 still to get, 2 to check\.$/)
  assert.equal(p.rows[7].line, 'Planned for Apr 2.')
  assert.deepEqual(p.home[0], { k: 'Size', v: '2 bedrooms, 2 baths, sleeps 6' })
})
t('steps the link does not ask for are left out, and paperwork-only has one', () => {
  assert.equal(buildProgress(facts({ notAsked: ['supplies'] })).rows.some(r => r.key === 'supplies'), false)
  assert.deepEqual(buildProgress(facts({ paperworkOnly: true })).rows.map(r => r.key), ['paperwork'])
})
t('nothing outside the short list of facts can reach the report', () => {
  const p = buildProgress({ ...facts(), wifi: 'SECRET-WIFI', notes: 'SECRET-NOTE', steps: [{ key: 'photos', status: 'doing', date: '', note: 'SECRET-STEP' }], units: [{ ...unit, access: 'SECRET-DOOR' }] })
  assert.equal(/SECRET/.test(JSON.stringify(p)), false)
})
t('a junk status or date reads as not done', () => {
  const p = buildProgress(facts({ steps: [{ key: 'photos', status: 'whatever', date: 'soon' }, { key: 'listing', status: 'done', date: 'soon' }] }))
  assert.equal(p.rows.find(r => r.key === 'photos').status, 'todo')
  assert.equal(p.rows.find(r => r.key === 'listing').date, '')
})
t('typed-over lines stay until the step moves', () => {
  const one = applyProgress({}, buildProgress(facts()))
  one.progress.rows.find(r => r.key === 'photos').line = 'The photographer comes Friday.'
  one.progress.note = 'Call us any time.'
  const same = applyProgress(one, buildProgress(facts({ today: '2027-03-11' })))
  assert.equal(same.progress.rows.find(r => r.key === 'photos').line, 'The photographer comes Friday.')
  assert.equal(same.progress.note, 'Call us any time.')
  const moved = applyProgress(one, buildProgress(facts({ steps: [{ key: 'photos', status: 'done', date: '2027-03-12' }] })))
  assert.equal(moved.progress.rows.find(r => r.key === 'photos').line, 'Your listing photos are finished.')
})
t('a new day alone is not news, a finished step is', () => {
  const p = buildProgress(facts())
  assert.equal(progressChanged(p, buildProgress(facts({ today: '2027-03-20' }))), false)
  assert.equal(progressChanged(p, buildProgress(facts({ steps: [{ key: 'details', status: 'done', date: '2027-03-01' }, { key: 'photos', status: 'done', date: '2027-03-12' }] }))), true)
  assert.equal(progressChanged(null, p), true)
})
t('the go-live date and the open list follow the onboarding', () => {
  const c = { nextup: { rows: [{ k: 'Target go-live', v: 'To be set on this call' }] }, checklist: { rows: [{ item: 'W9' }, { item: 'Professional photos' }, { item: 'Keys and fobs' }] } }
  const a = applyProgress(c, buildProgress(facts({ steps: [{ key: 'paperwork', status: 'done', date: '2027-03-02' }] })))
  assert.equal(a.nextup.rows[0].v, dayText('2027-04-02'))
  assert.deepEqual(a.checklist.rows, [{ item: 'W9', done: true }, { item: 'Professional photos' }, { item: 'Keys and fobs' }])
  const b = applyProgress(a, buildProgress(facts({ liveDate: '2027-04-09', steps: [] })))
  assert.equal(b.nextup.rows[0].v, dayText('2027-04-09'))
  assert.equal(b.checklist.rows[0].done, undefined)
  b.nextup.rows[0].v = 'After Easter'
  assert.equal(applyProgress(b, buildProgress(facts({ liveDate: '2027-05-01' }))).nextup.rows[0].v, 'After Easter')
  assert.equal(c.checklist.rows[0].done, undefined, 'the report passed in is not changed')
})
t('the owner’s copy holds no hidden slide, no working notes and no statement', () => {
  const live = {
    meta: { kind: 'onboarding', ooCode: 'abc' }, omit: ['money', 'meta'], money: { body: 'HIDDEN' }, comms: { asks: [{ a: 'HIDDEN' }] }, statement: { kpis: ['HIDDEN'] },
    notes: { recap: ['ok'], recapDraft: ['HIDDEN'] }, slideNotes: { a: 'HIDDEN' }, uploads: ['HIDDEN'], listings: { catalog: ['HIDDEN'], items: [{ name: 'x', allPhotos: ['HIDDEN'] }] },
    progress: { rows: [{ key: 'photos', line: 'ok', auto: 'HIDDEN' }] },
  }
  const o = ownerCopy(live)
  assert.equal(/HIDDEN/.test(JSON.stringify(o)), false)
  assert.equal(o.meta.kind, 'onboarding'); assert.equal(o.meta.ooCode, undefined)
  assert.ok(o.omit.includes('statement'))
  assert.equal(live.money.body, 'HIDDEN', 'the live report is not changed')
})
t('draft, waiting, sent back, approved, edited after approval', () => {
  const at = '2027-03-10T12:00:00.000Z', later = '2027-03-10T12:05:00.000Z'
  assert.deepEqual(reportState({ updated_at: at }), { state: 'draft', inPortal: false, edited: false })
  assert.equal(reportState({ approval: 'waiting', updated_at: at }).state, 'waiting')
  assert.equal(reportState({ approval: 'waiting', updated_at: at }).inPortal, false)
  assert.equal(reportState({ approval: 'changes', updated_at: at }).state, 'changes')
  assert.deepEqual(reportState({ approved_at: at, updated_at: at }), { state: 'approved', inPortal: true, edited: false })
  assert.deepEqual(reportState({ approved_at: at, updated_at: later }), { state: 'draft', inPortal: true, edited: true })
})
t('only Jon approves, sends back or takes down', () => {
  for (const a of ['approve', 'sendback', 'takedown']) assert.match(actionBlocked(a, { approval: 'waiting', approved_at: '2027-03-10T12:00:00Z', updated_at: '2027-03-11T12:00:00Z' }, false), /Only Jon/)
  assert.equal(actionBlocked('approve', { approval: 'waiting' }, true), '')
  assert.equal(actionBlocked('submit', {}, false), '')
  assert.notEqual(actionBlocked('submit', { approval: 'waiting' }, false), '')
  assert.notEqual(actionBlocked('takedown', {}, true), '')
})
t('call time: zone-less booking time is Miami wall time (12-31, 10:30 printed as 5:30)', () => {
  assert.equal(callText('2027-03-12T10:30'), 'Fri, Mar 12, 10:30 AM')
  assert.equal(callText('2027-03-12T13:00:00'), 'Fri, Mar 12, 1:00 PM')
  assert.equal(callText('2027-01-08T15:30:00Z'), 'Fri, Jan 8, 10:30 AM')
  assert.equal(callText('nope'), '')
  const p = buildProgress(facts({ callAt: '2027-03-12T10:30' }))
  assert.ok(JSON.stringify(p).includes('10:30 AM') && !JSON.stringify(p).includes('5:30 AM'))
})
console.log('onboarding-progress: ' + n + ' checks passed')
