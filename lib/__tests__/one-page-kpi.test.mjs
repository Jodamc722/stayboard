import assert from 'node:assert/strict'
import { kpiDays, hrs, roomWord, gapWord, budgetWord, fullNamesByFirst, otherTaskMin } from '../one-page-kpi-rules.ts'
const T = (o) => ({ kind: 'departures', done: false, kpiMin: 120, assignees: ['Ana Ruiz'], ...o })
const d = kpiDays([T({}), T({}), T({ done: true }), T({ done: true }), T({ kind: 'inspections', kpiMin: null }), T({ assignees: ['Ana Ruiz', 'Bo Lee'], kpiMin: 180 })])
const ana = d.find(x => x.person === 'Ana Ruiz'), bo = d.find(x => x.person === 'Bo Lee')
assert.equal(ana.kpiMin, 4 * 120 + 90); assert.equal(ana.cleans, 5); assert.equal(ana.other, 1); assert.equal(ana.doneKpiMin, 240)
assert.equal(bo.kpiMin, 90)
assert.equal(hrs(480), '8 h'); assert.equal(hrs(90), '1.5 h')
assert.deepEqual(roomWord(360, 480), { text: 'room for 2 h', over: false })
assert.deepEqual(roomWord(570, 480), { text: '1.5 h over KPI', over: true })
assert.deepEqual(roomWord(470, 480), { text: '', over: false })
assert.deepEqual(gapWord(510, 480), { text: '0.5 h over KPI', over: true })
assert.deepEqual(gapWord(420, 480), { text: '1 h under KPI', over: false })
assert.equal(gapWord(null, 480), null)
assert.deepEqual(fullNamesByFirst(['Ana Ruiz', 'Ana Ruiz', 'Bo Lee']), { Ana: ['Ana Ruiz'], Bo: ['Bo Lee'] })
// KPI BUDGET (Jon 12-21): 40 h budget, 39 h clocked = 1 h left; past it, "+N h over budget".
assert.deepEqual(budgetWord(39 * 60, 40 * 60), { text: '1 h left', over: false })
assert.deepEqual(budgetWord(41 * 60, 40 * 60), { text: '+1 h over budget', over: true })
assert.deepEqual(budgetWord(600, 610), { text: 'at budget', over: false })
assert.equal(budgetWord(null, 600), null)
// Other tasks: timed, non-departure, split when shared, a forgotten 9 h timer dropped, departures never counted.
const at = (h) => `2026-12-29T${String(h).padStart(2, '0')}:00:00Z`
assert.equal(otherTaskMin([
  { kind: 'inspections', assignees: ['Ana Ruiz'], startedAt: at(10), finishedAt: at(11) },
  { kind: 'other', assignees: ['Ana Ruiz', 'Zed Out'], startedAt: at(12), finishedAt: at(14) },
  { kind: 'inspections', assignees: ['Ana Ruiz'], startedAt: at(1), finishedAt: at(10) },
  { kind: 'departures', assignees: ['Ana Ruiz'], startedAt: at(8), finishedAt: at(10) },
  { kind: 'inspections', assignees: ['Zed Out'], startedAt: at(8), finishedAt: at(10) },
], new Set(['Ana'])), 120)
console.log('one-page-kpi: all pass')
