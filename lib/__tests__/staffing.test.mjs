import assert from 'node:assert/strict'
import { deriveStaffing, sharedLogin } from '../staffing-rules.ts'
let n = 0; const ok = (f) => { f(); n++ }
const same = (a, b) => a.toLowerCase().split(' ')[0] === b.toLowerCase().split(' ')[0]
const rows = deriveStaffing({ today: '2026-12-18', same,
  employees: [{ name: 'Ana Ruiz', role: 'Housekeeper', hiredOn: '2026-03-01', active: true }, { name: 'Gil Mora', role: 'Supervisor', active: true }, { name: 'Old Timer', active: true }],
  cards: [{ name: 'Ana Ruiz', date: '2026-12-10', hours: 8 }, { name: 'Gil Mora', date: '2026-12-17', hours: 9 }, { name: 'Old Timer', date: '2026-11-20', hours: 5 }],
  assignments: [
    { name: 'Ana', market: 'Broward', kind: 'departures', date: '2026-12-10' }, { name: 'Ana', market: 'Broward', kind: 'departures', date: '2026-12-11' }, { name: 'Ana', market: 'North', kind: 'inspections', date: '2026-12-12' },
    { name: 'Gil Mora', market: 'Miami', kind: 'departures', date: '2026-12-12' },
    { name: 'Old Timer', market: 'Miami', kind: 'departures', date: '2026-11-20' },
    { name: 'CleanTeam', market: 'Miami', kind: 'departures', date: '2026-12-12' }],
  shifts: [{ name: 'Ana Ruiz', startAt: '2026-12-19T13:00:00Z', endAt: '2026-12-19T21:00:00Z' }, { name: 'Open', startAt: '2026-12-19T13:00:00Z', endAt: '2026-12-19T21:00:00Z', open: true }],
  staff: [{ name: 'Ana Ruiz', role: 'Housekeeper', agency: null }], salaried: ['Gil Mora'] })
const by = Object.fromEntries(rows.map(r => [r.name, r]))
ok(() => assert.equal(by['Ana Ruiz'].homeMarket, 'Broward'))
ok(() => assert.equal(by['Ana Ruiz'].kpiApplies, true))
ok(() => assert.equal(by['Ana Ruiz'].departureCleans, 2))
ok(() => assert.equal(by['Ana Ruiz'].start, '2026-03-01'))
ok(() => assert.equal(by['Ana Ruiz'].plannedHours['2026-12-19'], 8))
ok(() => assert.equal(by['Ana Ruiz'].plannedPerDay, 8))
ok(() => assert.equal(by['Gil Mora'].kpiApplies, false))
ok(() => assert.equal(by['Gil Mora'].why, 'not on hourly KPI'))
const r2 = deriveStaffing({ today: '2026-12-18', same, employees: [], cards: [], shifts: [], salaried: [],
  staff: [{ name: 'Sup Person', role: 'Supervisor' }],
  assignments: [{ name: 'Sup Person', market: 'Miami', kind: 'departures', date: '' }, { name: 'Odd  Job', market: 'Miami', kind: 'departures', date: '' }, ...Array(9).fill({ name: 'Odd Job', market: 'Miami', kind: 'other', date: '' }), { name: 'New Hk', market: 'Miami', kind: 'departures', date: '' }] })
const b2 = Object.fromEntries(r2.map(r => [r.name, r]))
ok(() => assert.equal(b2['Sup Person'].kpiApplies, true))
const r3 = deriveStaffing({ today: '2026-12-18', same, employees: [], cards: [], shifts: [], salaried: [], managers: ['Gil Mora', 'Ana'], include: ['Mo Fix'], exclude: [42],
  staff: [{ name: 'Gil Mora', role: 'Supervisor' }, { name: 'Mo Fix', role: 'Maintenance' }],
  assignments: [{ name: 'Gil Mora', market: 'Miami', kind: 'departures', date: '' }, { name: 'Mo Fix', market: 'Miami', kind: 'other', date: '' }, { name: 'Ex Id', id: 42, market: 'Miami', kind: 'departures', date: '' }] })
const b3 = Object.fromEntries(r3.map(r => [r.name, r]))
ok(() => assert.equal(b3['Gil Mora'].why, 'not on housekeeping KPI'))
ok(() => assert.equal(b3['Mo Fix'].kpiApplies, true))
ok(() => assert.equal(b3['Ex Id'].why, 'excluded by override'))
ok(() => assert.equal(b2['Odd Job'].why, 'mostly other work'))
ok(() => assert.equal(b2['New Hk'].kpiApplies, true))
ok(() => assert.equal(by['Old Timer'].end, '2026-11-20'))
ok(() => assert.equal(by['Old Timer'].why, 'no longer working'))
ok(() => assert.equal(by['CleanTeam'].why, 'shared login'))
ok(() => assert.equal(sharedLogin('Maria Lopez'), false))
ok(() => assert.equal(sharedLogin('Sparkle Cleaning Services'), true))
ok(() => assert.equal(rows.some(r => r.name === 'Open'), false))
ok(() => assert.equal(sharedLogin('Opal Works Opal Works'), true))
ok(() => assert.equal(sharedLogin('Maria Fernanda Castillo'), false))
// Dana 12-29: an inactive old staff row under the Breezeway spelling, plus one active row with the same first name.
const r4 = deriveStaffing({ today: '2026-12-29', same, employees: [], cards: [], shifts: [], salaried: [],
  staff: [{ name: 'tara oldname', role: 'Housekeeper', active: false }, { name: 'Tara Newname', role: 'Housekeeper', active: true }, { name: 'gone person', role: 'Housekeeper', active: false }, { name: 'Gone Twin', active: true }],
  assignments: [{ name: 'tara oldname', market: 'Miami', kind: 'departures', date: '2026-12-27' }, { name: 'gone person', market: 'Miami', kind: 'departures', date: '2026-12-01' }] })
const b4 = Object.fromEntries(r4.map(r => [r.name, r]))
ok(() => assert.equal(b4['tara oldname'].kpiApplies, true))
ok(() => assert.equal(b4['tara oldname'].active, true))
ok(() => assert.equal(b4['gone person'].why, 'no longer working'))
console.log(`staffing: ${n} pass`)
