import assert from 'node:assert/strict'
import { weekChip, hoursByPerson } from '../schedule-week-assign.ts'
let n = 0
const t = (name, fn) => { fn(); n++; console.log('ok', name) }
const T = '2026-12-17'
t('assigned shows first name, +N for a crew', () => {
  assert.deepEqual(weekChip({ assignedNames: ['Dana Fake'], date: '2026-12-18' }, T).label, 'Dana')
  assert.equal(weekChip({ assignedNames: ['Dana Fake', 'Lee Test'], date: '2026-12-18' }, T).label, 'Dana +1')
})
t('unassigned is red only today/tomorrow', () => {
  assert.equal(weekChip({ assignedNames: [], date: T }, T).urgent, true)
  assert.equal(weekChip({ assignedNames: [], date: '2026-12-18' }, T).urgent, true)
  assert.equal(weekChip({ assignedNames: [], date: '2026-12-19' }, T).urgent, false)
  assert.equal(weekChip({ assignedNames: [], date: '2026-12-16' }, T).urgent, false)
})
t('vendor and moved-off rows get no chip', () => {
  assert.equal(weekChip({ date: T, vendor: 'X' }, T).kind, 'none')
  assert.equal(weekChip({ date: T, movedTo: '2026-12-18' }, T).kind, 'none')
})
t('hours add up per first assignee', () => {
  const h = hoursByPerson([{ assignedNames: ['Dana Fake'], b: 2 }, { assignedNames: ['dana fake', 'Lee'], b: 1.5 }, { assignedNames: [], b: 3 }, { assignedNames: ['Lee'], vendor: 'V', b: 9 }], c => c.b)
  assert.deepEqual(h, { 'dana fake': 3.5 })
})
console.log(n + ' passed')
