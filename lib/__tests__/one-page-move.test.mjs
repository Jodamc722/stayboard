// node --experimental-strip-types lib/__tests__/one-page-move.test.mjs
import { guardSentence, hhmm, planDeskMove, guardOutcome, needsGuard, weekRows, weekDays, idsAfterDrop, addDays, MOVE_DAYS_AHEAD } from '../one-page-move-rules.ts'
let pass = 0, fail = 0
const ok = (n, c, x) => { if (c) pass++; else { fail++; console.error('FAIL', n, x === undefined ? '' : JSON.stringify(x)) } }
const today = '2026-12-17'
const strip = { id: 't1', name: 'Strip unit', kind: 'housekeeping', date: today, done: false, started: false, listingId: 'L1', assigneeIds: [11] }
const dep = { ...strip, id: 't2', name: 'Departure Clean', kind: 'departures' }

let m = planDeskMove(strip, { date: '2026-12-18' }, today)
ok('move a strip to tomorrow', m.ok && m.patch.scheduled_date === '2026-12-18' && m.dateChanged && !m.peopleChanged && !('assignments' in m.patch))
ok('undo keeps the old day + people', m.ok && m.undo.date === today && m.undo.assigneeIds[0] === 11)
m = planDeskMove(strip, { assigneeIds: [22] }, today)
ok('change person only', m.ok && m.patch.assignments[0] === 22 && !m.dateChanged && !('scheduled_date' in m.patch))
m = planDeskMove(strip, { assigneeIds: [] }, today)
ok('take everyone off is allowed', m.ok && m.patch.assignments.length === 0)
ok('nothing to change', !planDeskMove(strip, { date: today, assigneeIds: [11] }, today).ok)
ok('done stays', !planDeskMove({ ...strip, done: true }, { date: '2026-12-18' }, today).ok)
m = planDeskMove(dep, { date: '2026-12-18' }, today)
ok('departure clean never changes day', !m.ok && /checkout/.test(m.reason))
ok('departure clean can change person', planDeskMove(dep, { assigneeIds: [22] }, today).ok)
ok('started stays on its day', !planDeskMove({ ...strip, started: true }, { date: '2026-12-18' }, today).ok)
ok('started can change person', planDeskMove({ ...strip, started: true }, { assigneeIds: [22] }, today).ok)
ok('no past days', !planDeskMove(strip, { date: '2026-12-16' }, today).ok)
ok('two weeks max', !planDeskMove(strip, { date: addDays(today, MOVE_DAYS_AHEAD + 1) }, today).ok && planDeskMove(strip, { date: addDays(today, MOVE_DAYS_AHEAD) }, today).ok)
ok('bad date refused', !planDeskMove(strip, { date: '12/18' }, today).ok)
ok('ids capped at 3 + deduped', (() => { const r = planDeskMove(strip, { assigneeIds: [1, 1, 2, 3, 4] }, today); return r.ok && r.patch.assignments.join() === '1,2,3' })())

ok('guard ok goes', guardOutcome({ level: 'ok', reason: '' }, true, false).go === true)
ok('guard null goes (common area, no unit)', guardOutcome(null, true, false).go === true)
let g = guardOutcome({ level: 'block', reason: 'Guest in house' }, true, true)
ok('block on a new day is refused even confirmed', g.go === false && !g.needsConfirm && g.reason === 'Guest in house')
g = guardOutcome({ level: 'block', reason: 'Guest in house' }, false, false)
ok('block on same day (hand-off only) asks', g.go === false && g.needsConfirm)
ok('block on same day confirmed goes', guardOutcome({ level: 'block', reason: 'x' }, false, true).go === true)
g = guardOutcome({ level: 'warn', reason: 'Turn day' }, true, false)
ok('warn asks', g.go === false && g.needsConfirm)
ok('warn confirmed goes', guardOutcome({ level: 'warn', reason: 'Turn day' }, true, true).go === true)

const days = weekDays(today)
ok('7 days', days.length === 7 && days[6] === '2026-12-23')
const cards = [
  { id: 'a', unit: 'Arya 906', name: 'Strip', kind: 'housekeeping', date: today, done: false, started: false, assigneeIds: [], assignees: [] },
  { id: 'b', unit: 'Eden 2', name: 'Inspection', kind: 'inspections', date: '2026-12-18', done: false, started: false, assigneeIds: [5, 7], assignees: ['Zoe Test', 'Ana Test'] },
  { id: 'c', unit: 'Eden 1', name: 'Clean', kind: 'departures', date: '2026-12-18', done: true, started: false, assigneeIds: [7], assignees: ['Ana Test'] },
  { id: 'd', unit: 'Old', name: 'x', kind: 'x', date: '2026-12-30', done: false, started: false, assigneeIds: [], assignees: [] },
]
const rows = weekRows(cards, days, [{ id: 9, name: 'Bea Test' }, { id: 7, name: 'dup' }])
ok('tray first', rows[0].key === 'tray' && rows[0].count === 1)
ok('people sorted by name', rows.slice(1).map(r => r.person).join() === 'Ana Test,Bea Test,Zoe Test', rows.map(r => r.person))
ok('two people = both rows', rows.find(r => r.personId === 5).byDay['2026-12-18'].length === 1 && rows.find(r => r.personId === 7).count === 2)
ok('done sorts last', rows.find(r => r.personId === 7).byDay['2026-12-18'].map(c => c.id).join() === 'b,c')
ok('off-week card dropped', !rows.some(r => Object.values(r.byDay).flat().some(c => c.id === 'd')))
ok('extra person gets an empty row', rows.find(r => r.personId === 9).count === 0)

ok('drop to person from tray', idsAfterDrop([], null, 5).join() === '5')
ok('drop swaps the person', idsAfterDrop([5, 7], 5, 9).join() === '7,9')
ok('drop to tray removes that person only', idsAfterDrop([5, 7], 5, null).join() === '7')
ok('drop onto someone already on it keeps one copy', idsAfterDrop([5, 7], 5, 7).join() === '7')
const ro = weekRows([{ id: 'e', unit: 'X 1', name: 'Clean', kind: 'housekeeping', date: today, done: false, started: false, assigneeIds: [], assignees: ['Old Name'] }], days)
ok('names without ids go to a read-only row, not To assign', ro[0].count === 0 && ro[1].readOnly === true && ro[1].person === 'Old Name')
ok('taking everyone off on the same day skips the guard', needsGuard({ dateChanged: false, patch: { assignments: [] } }) === false)
ok('a hand-off runs the guard', needsGuard({ dateChanged: false, patch: { assignments: [3] } }) === true)
ok('a new day runs the guard even with nobody', needsGuard({ dateChanged: true, patch: { assignments: [] } }) === true)
ok('time only on the same day skips the guard', needsGuard({ dateChanged: false, patch: {} }) === false)
ok('hhmm', hhmm('9:05') === '09:05' && hhmm('16:00:00') === '16:00' && hhmm('25:00') === '' && hhmm('x') === '')
m = planDeskMove({ ...dep, time: '11:00:00' }, { time: '13:30' }, today)
ok('departure clean can change time', m.ok && m.patch.scheduled_time === '13:30:00' && m.timeChanged && m.undo.time === '11:00')
ok('bad time refused', !planDeskMove(strip, { time: '7pm' }, today).ok)
ok('same time = nothing to change', !planDeskMove({ ...strip, time: '10:00:00' }, { time: '10:00' }, today).ok)
ok('started can change time', planDeskMove({ ...strip, started: true }, { time: '15:00' }, today).ok)
ok('turn-day sentence', guardSentence('17 West 305', 'Sat 12/19', 'turn day: done before arrival') === '17 West 305 is a turn day on Sat 12/19 (done before arrival).', guardSentence('17 West 305', 'Sat 12/19', 'turn day: done before arrival'))
ok('other check, one colon max', !/:.*:/.test(guardSentence('Eden 1101', 'Fri 12/18', 'bookings are in Cloudbeds: check who is in house')))
ok('today -> that day', /that day/.test(guardSentence('A', 'Fri 12/18', 'guest leaves today')))
console.log(`one-page-move: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
