// node lib/__tests__/garden-mpor.test.mjs
// Garden MPOR (lib/garden/mpor.ts): Hazel's role classes, rooms once a day, arrivals apart, the provisional target,
// weighted windows, sides never get an MPOR, by-attendant matching with first names only.
const M = await import('../garden/mpor.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

eq('roles', ['PM Housekeeper', 'Room Attendant', 'AS Housekeeping Supervisor', 'PM Overnight Houseperson', 'Laundry Attendant', 'Public Area Cleaner', 'Front Desk Agent', 'Line Cook', 'Housekeeping Inspector', null].map(M.roleClass),
  ['attendant', 'attendant', 'other', 'support', 'support', 'support', 'other', 'other', 'other', 'other'])

const P = [
  { date: '2026-12-01', name: 'Edith Martinez', staffName: 'Edith Martinez', role: 'PM Housekeeper', hours: 8, open: false },
  { date: '2026-12-01', name: 'Belkys Perez', role: 'PM Housekeeper', hours: 6, open: false },
  { date: '2026-12-01', name: 'Joe House', role: 'PM Overnight Houseperson', hours: 4, open: false },
  { date: '2026-12-01', name: 'Ana Super', role: 'AS Housekeeping Supervisor', hours: 8, open: false },
  { date: '2026-12-02', name: 'Edith Martinez', role: 'PM Housekeeper', hours: null, open: true },
  { date: '2026-12-03', name: 'Sam Desk', role: 'Front Desk Agent', hours: 8, open: false },
]
const C = [
  { date: '2026-12-01', room: '101', kind: 'checkout', housekeeper: 'Edith Martinez', side: 'garden' },
  { date: '2026-12-01', room: '101', kind: 'dirty', housekeeper: null, side: 'garden' },
  { date: '2026-12-01', room: '102', kind: 'turn', housekeeper: 'Edith Martínez', side: 'garden' },
  { date: '2026-12-01', room: '103', kind: 'stayover', housekeeper: 'Belkys', side: 'garden' },
  { date: '2026-12-01', room: '6104', kind: 'dirty', housekeeper: null, side: 'botanica' },
  { date: '2026-12-01', room: '104', kind: 'arrival', housekeeper: 'Edith Martinez', side: 'garden' },
  { date: '2026-12-03', room: '105', kind: 'checkout', housekeeper: 'Edith Martinez', side: 'garden' },
]
const D = M.mporDays(P, C, '2026-12-01', '2026-12-03')
const d1 = D[0]
eq('day 1 rooms', [d1.serviced, d1.departures, d1.stayovers, d1.other, d1.arrivals, d1.noName], [4, 2, 1, 1, 1, 1])
eq('day 1 minutes: attendants 14h, support 4h, supervisor out', [d1.attMin, d1.supportMin], [840, 240])
eq('day 1 MPOR = 840/4, all HK = 1080/4', [d1.mpor, d1.allMpor], [210, 270])
eq('provisional target (30×3 + 15×1)/4', d1.target, 26.3)
eq('open punch → partial, no minutes', [D[1].partial, D[1].attMin, D[1].mpor], [true, 0, null])
eq('rooms but no attendant hours → no MPOR', [D[2].serviced, D[2].mpor], [1, null])
eq('gaps list the roles punched', M.hourGaps(D, P), [{ date: '2026-12-03', rooms: 1, roles: ['Front Desk Agent'] }])
const w = M.windowMpor(D)
eq('window skips partial and hourless days', [w.days, w.rooms, w.mpor], [1, 4, 210])
const g = M.mporDays(P, C, '2026-12-01', '2026-12-01', 'garden')[0]
eq('a side: its rooms, no MPOR', [g.serviced, g.mpor, g.allMpor], [3, null, null])
eq('botanica side', M.mporDays(P, C, '2026-12-01', '2026-12-01', 'botanica')[0].serviced, 1)

const A = M.byAttendant(P, C, '2026-12-01', '2026-12-03')
const edith = A.find(a => a.name === 'Edith'), belkys = A.find(a => a.name === 'Belkys')
eq('Edith: 8h, 3 rooms (accent-insensitive), arrival not counted', [edith.hours, edith.rooms, edith.departures], [8, 3, 3])
eq('Edith MPOR 480/3', edith.mpor, 160)
eq('Belkys: a first-name-only clean goes to the one Belkys who punched', [belkys.hours, belkys.rooms], [6, 1])
ok('first names only', A.every(a => !/\s\S{2,}/.test(a.name)))
ok('supervisor and houseperson not in the attendant table', !A.some(a => /Ana|Joe/.test(a.name)))
ok('sorted by name, not ranked', A.map(a => a.name).join() === A.map(a => a.name).sort((a, b) => a.localeCompare(b)).join())
const two = M.byAttendant([{ date: '2026-12-01', name: 'Maria Lopez', role: 'Housekeeper', hours: 8, open: false }, { date: '2026-12-01', name: 'Maria Diaz', role: 'Housekeeper', hours: 8, open: false }], [], '2026-12-01', '2026-12-01')
eq('same first name → last initial', two.map(a => a.name), ['Maria D.', 'Maria L.'])
const drift = M.byAttendant([{ date: '2026-12-09', name: 'Imoslene Etienne', role: 'PM Housekeeper', hours: 8, open: false }], [{ date: '2026-12-09', room: '4209', kind: 'checkout', housekeeper: 'Imoselene Ettiene', side: 'garden' }], '2026-12-09', '2026-12-09')
eq('spelling drift still matches one person', drift.map(a => [a.name, a.hours, a.rooms]), [['Imoslene', 8, 1]])
const far = M.byAttendant([{ date: '2026-12-09', name: 'Chideline Jean', role: 'PM Housekeeper', hours: 8, open: false }], [{ date: '2026-12-09', room: '1', kind: 'checkout', housekeeper: 'Chandeline Norvilus', side: 'garden' }], '2026-12-09', '2026-12-09')
eq('a different person is not merged', far.length, 2)
eq('role map', M.roleMap(P).map(r => [r.role, r.cls]).slice(0, 2), [['PM Housekeeper', 'attendant'], ['AS Housekeeping Supervisor', 'other']])

console.log(`garden-mpor: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
