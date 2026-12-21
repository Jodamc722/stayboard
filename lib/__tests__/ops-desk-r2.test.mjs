// Ops desk round 2 rules (lib/ops-desk-r2-rules.ts). Fake names only.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../ops-desk-r2-rules.ts')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }
const T = (id, o) => ({ id, name: o.name || 'Departure Clean', kind: o.kind || 'departures', unit: o.unit || id, building: o.b || 'Elser', listingId: o.l || id, assignees: o.a || [], done: !!o.done, started: !!o.started, kpiMin: o.k ?? 120, guestReported: o.gr })
const stays = { u1: { out: '10:00', checkedOut: false, in: '16:00', nextIn: null, occupied: true }, u2: { out: '11:00', checkedOut: false, in: null, nextIn: null, occupied: true }, u3: { out: '11:00', checkedOut: false, in: '15:00', nextIn: null, occupied: true }, u4: { out: null, checkedOut: false, in: null, nextIn: null, occupied: false } }
const label = t => t.unit
const tasks = [
  T('u1', { a: ['Ann Fake'], k: 180 }), T('u2', { a: ['Ann Fake'], k: 300 }), T('s1', { kind: 'strips', l: 'u4', a: ['Bo Test'], k: 60 }),
  T('u3', { k: 90 }), T('i1', { kind: 'inspections', l: 'u1', a: ['Cy Sample'] }), T('i2', { kind: 'inspections', l: 'u3' }),
  T('g1', { kind: 'maintenance', l: 'u2', gr: true, name: 'Crib' }),
]
const people = ['Ann Fake', 'Bo Test'] // the crew (inspectors, maintenance) is left out by the caller
const rows = R.cleanerRows(tasks, stays, people, 9 * 60, 480, label)
const ann = rows.find(r => r.person === 'Ann Fake'), bo = rows.find(r => r.person === 'Bo Test')
ok(ann.kpiMin === 480 && ann.otherMin === 0, 'departures are KPI')
ok(bo.kpiMin === 0 && bo.otherMin === 60, 'strip is other, not KPI')
ok(ann.chips.length === 2 && ann.chips.every(c => c.kpi), 'chips per task')
ok(ann.room === 0 && bo.room === 420, 'room left')
ok(R.chipLook(T('x', { kind: 'maintenance' }), [], undefined, 0) === 'other', 'maintenance chip is other')
ok(R.chipLook(T('x', { done: true, l: 'u1' }), [T('i', { kind: 'inspections', l: 'u1', done: true })], stays.u1, 600) === 'inspected', 'inspected')
ok(R.chipLook(T('x', { done: true, l: 'u1' }), [T('i', { kind: 'inspections', l: 'u1' })], stays.u1, 600) === 'clean', 'clean not inspected')
ok(R.chipLook(T('x', { l: 'u1' }), [], stays.u1, 600) === 'atRisk', 'nobody holds a turn = at risk')
ok(R.chipLook(T('x', { l: 'u2', a: ['A'] }), [], stays.u2, 600) === 'toClean', 'no arrival = to clean')
const mv = R.suggestMoves(tasks, stays, rows, 480, label)
ok(mv.length >= 1 && mv[0].taskId === 'u3' && mv[0].turn, 'unassigned turn suggested first')
ok(mv[0].to === 'Bo Test', 'given to most room (same building tie)')
ok(R.suggestMoves(tasks, stays, rows, 480, label, new Set(['u3'])).every(m => m.taskId !== 'u3'), 'staged skipped')
// overbooked: Ann 480 + 60 extra other > 480 → her last departure goes to someone in the same building
const t2 = [...tasks, T('m2', { kind: 'maintenance', a: ['Ann Fake'], l: 'u2' })]
const rows2 = R.cleanerRows(t2, stays, people, 9 * 60, 480, label)
const mv2 = R.suggestMoves(t2, stays, rows2, 480, label, new Set(['u3']))
ok(mv2.some(m => m.from === 'Ann Fake' && m.to !== 'Ann Fake'), 'overbooked move suggested')
const st = R.kpiStrip(rows, tasks, stays, 480)
ok(st.kpiMin === 480 && st.capMin === 960 && st.pctOnKpi === 50, 'strip totals')
ok(st.turns === 2 && st.turnsHeld === 1, 'turns with a cleaner')
ok(st.withRoom[0].person === 'Bo Test', 'room list')
const b = R.briefToday(tasks, stays, label)
ok(b.checkIns === 2 && b.turns === 2 && b.firstIn === 900, 'brief counts')
ok(b.insp[0].taskId === 'i2', 'unassigned inspection first')
ok(b.requests.length === 1 && b.requests[0].taskId === 'g1', 'guest request')
ok(R.inspectorFor(tasks) === 'Cy Sample', 'inspector')
ok(R.inspectorFor([]) === null, 'no inspector')
ok(R.homeBuilding([T('a', { b: 'X' }), T('b', { b: 'Y' }), T('c', { b: 'Y' })]) === 'Y', 'home building')
ok(R.laborPct('84 h / 81 h') === 104, 'labor pct')
ok(R.laborPct('7.5 h / 0 h') === null && R.laborPct(null) === null, 'labor pct missing')
ok(R.chipLabel(T('x', { kind: 'strips', unit: '17 West 514' }), label) === 'Strip · 17 West 514', 'strip label')
ok(R.chipLabel(T('x', { kind: 'maintenance', unit: '17 West 409', name: 'Guest Reported / Glitch - shower drain slow' }), label) === 'Fix · 17 West 409', 'fix label')
ok(R.chipLabel(T('x', { kind: 'inspections', unit: 'Arya 1907' }), label) === 'Inspect · Arya 1907', 'inspect label')
ok(R.chipLabel(T('x', { kind: 'other', name: 'Rustic Property Exterior Clean:' }), label) === 'Rustic Property Exterior…', 'long label cut')
ok(R.chipLook(T('x', { kind: 'strips' }), [], undefined, 0) === 'other', 'strip chip is other')
ok(R.briefName('Inspección de Llegada de HK || Arrival Inspection HK') === 'Arrival inspection', 'brief arrival')
ok(R.briefName('DBPR State Inspection - meet inspector 9 AM - Elser 4708') === 'DBPR state inspection · 9 AM', 'brief dbpr')
ok(R.briefName('Guest Reported / Glitch - Broken Cabinet latch.') === 'Broken Cabinet latch.', 'brief request')
ok(R.briefName('[Moved to Dec 21] Pre-arrival inspection — Eden 2301 - 2BR') === 'Pre-arrival inspection', 'brief moved pre-arrival')
ok(R.ownerPrepDay('2026-12-27', '2026-12-21') === '2026-12-26' && R.ownerPrepDay('2026-12-21', '2026-12-21') === '2026-12-21', 'owner prep day')
ok(R.onboardCleanDay('2026-12-28', '2026-12-21') === '2026-12-26' && R.onboardCleanDay(null, '2026-12-21') === '2026-12-22' && R.onboardCleanDay('2026-12-22', '2026-12-21') === '2026-12-21', 'onboard clean day')
ok(R.dayWord('2026-12-26', '2026-12-21') === 'Sat' && R.dayWord('2027-01-04', '2026-12-21') === 'Jan 4' && R.dayWord('2026-12-22', '2026-12-21') === 'tomorrow', 'day word')
console.log(`ops desk r2: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
