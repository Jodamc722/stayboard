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
  { date: '2026-12-01', name: 'Alpha Test', staffName: 'Alpha Test', role: 'PM Housekeeper', hours: 8, open: false },
  { date: '2026-12-01', name: 'Bravo Test', role: 'PM Housekeeper', hours: 6, open: false },
  { date: '2026-12-01', name: 'Foxtrot House', role: 'PM Overnight Houseperson', hours: 4, open: false },
  { date: '2026-12-01', name: 'Echo Super', role: 'AS Housekeeping Supervisor', hours: 8, open: false },
  { date: '2026-12-02', name: 'Alpha Test', role: 'PM Housekeeper', hours: null, open: true },
  { date: '2026-12-03', name: 'Golf Desk', role: 'Front Desk Agent', hours: 8, open: false },
]
const C = [
  { date: '2026-12-01', room: '101', kind: 'checkout', housekeeper: 'Alpha Test', side: 'garden' },
  { date: '2026-12-01', room: '101', kind: 'dirty', housekeeper: null, side: 'garden' },
  { date: '2026-12-01', room: '102', kind: 'turn', housekeeper: 'Alpha Tést', side: 'garden' },
  { date: '2026-12-01', room: '103', kind: 'stayover', housekeeper: 'Bravo', side: 'garden' },
  { date: '2026-12-01', room: '6104', kind: 'dirty', housekeeper: null, side: 'botanica' },
  { date: '2026-12-01', room: '104', kind: 'arrival', housekeeper: 'Alpha Test', side: 'garden' },
  { date: '2026-12-03', room: '105', kind: 'checkout', housekeeper: 'Alpha Test', side: 'garden' },
]
const D = M.mporDays(P, C, '2026-12-01', '2026-12-03')
const d1 = D[0]
eq('day 1 rooms', [d1.serviced, d1.departures, d1.stayovers, d1.other, d1.arrivals, d1.noName], [4, 2, 1, 1, 1, 1])
eq('day 1 minutes: attendants 14h, support 4h, supervisor out', [d1.attMin, d1.supportMin], [840, 240])
eq('day 1: 3 rooms by attendants who punched, MPOR 840/3, all HK 1080/4', [d1.punchedRooms, d1.contractRooms, d1.mpor, d1.allMpor], [3, 0, 280, 270])
eq('provisional target (30×3 + 15×1)/4', d1.target, 26.3)
eq('open punch → partial, no minutes', [D[1].partial, D[1].attMin, D[1].mpor], [true, 0, null])
eq('rooms but no attendant hours → no MPOR', [D[2].serviced, D[2].mpor], [1, null])
eq('gaps list the roles punched', M.hourGaps(D, P), [{ date: '2026-12-03', rooms: 1, roles: ['Front Desk Agent'] }])
const w = M.windowMpor(D)
eq('window skips partial and hourless days', [w.days, w.rooms, w.mpor], [1, 3, 280])
const g = M.mporDays(P, C, '2026-12-01', '2026-12-01', 'garden')[0]
eq('a side: its rooms, no MPOR', [g.serviced, g.mpor, g.allMpor], [3, null, null])
eq('botanica side', M.mporDays(P, C, '2026-12-01', '2026-12-01', 'botanica')[0].serviced, 1)

const A = M.byAttendant(P, C, '2026-12-01', '2026-12-03')
const edith = A.find(a => a.name === 'Alpha'), belkys = A.find(a => a.name === 'Bravo')
eq('Alpha: 8h, 3 rooms (accent-insensitive), arrival not counted', [edith.hours, edith.rooms, edith.departures], [8, 3, 3])
eq('Alpha MPOR 480/3', edith.mpor, 160)
eq('Bravo: a first-name-only clean goes to the one Bravo who punched', [belkys.hours, belkys.rooms], [6, 1])
ok('first names only', A.every(a => !/\s\S{2,}/.test(a.name)))
ok('supervisor and houseperson not in the attendant table', !A.some(a => /Echo|Foxtrot/.test(a.name)))
ok('sorted by name, not ranked', A.map(a => a.name).join() === A.map(a => a.name).sort((a, b) => a.localeCompare(b)).join())
const two = M.byAttendant([{ date: '2026-12-01', name: 'Hotel Lopez', role: 'Housekeeper', hours: 8, open: false }, { date: '2026-12-01', name: 'Hotel Diaz', role: 'Housekeeper', hours: 8, open: false }], [], '2026-12-01', '2026-12-01')
eq('same first name → last initial', two.map(a => a.name), ['Hotel D.', 'Hotel L.'])
const drift = M.byAttendant([{ date: '2026-12-09', name: 'India Duval', role: 'PM Housekeeper', hours: 8, open: false }], [{ date: '2026-12-09', room: '4209', kind: 'checkout', housekeeper: 'Indya Duvall', side: 'garden' }], '2026-12-09', '2026-12-09')
eq('no spelling guesses (Hazel 12-11): drift without an alias stays apart', drift.length, 2)
const aliased = M.byAttendant([{ date: '2026-12-09', name: 'India Duval', role: 'PM Housekeeper', hours: 8, open: false, aliases: ['Indya Duvall'] }], [{ date: '2026-12-09', room: '4209', kind: 'checkout', housekeeper: 'Indya Duvall', side: 'garden' }], '2026-12-09', '2026-12-09')
eq('a manual alias matches one person', aliased.map(a => [a.name, a.hours, a.rooms]), [['India', 8, 1]])
eq('unmatched names listed', M.unmatchedNames([{ date: '2026-12-09', name: 'India Duval', role: 'PM Housekeeper', hours: 8, open: false }], [{ date: '2026-12-09', room: '4209', kind: 'checkout', housekeeper: 'Indya Duvall', side: 'garden' }, { date: '2026-12-09', room: '4210', kind: 'arrival', housekeeper: 'Zed Q', side: 'garden' }], '2026-12-09', '2026-12-09'), [{ name: 'Indya Duvall', rooms: 1 }])
const far = M.byAttendant([{ date: '2026-12-09', name: 'Juliet Jean', role: 'PM Housekeeper', hours: 8, open: false }], [{ date: '2026-12-09', room: '1', kind: 'checkout', housekeeper: 'Kilo Norbert', side: 'garden' }], '2026-12-09', '2026-12-09')
eq('a different person is not merged', far.length, 2)
// Contract staff (Hazel 12-11): named cleaners with no attendant punch stay out of the headline.
const CC = [...C, { date: '2026-12-01', room: '201', kind: 'checkout', housekeeper: 'Charlie Levy', side: 'garden' }, { date: '2026-12-01', room: '202', kind: 'turn', housekeeper: 'Charlie Levy', side: 'garden' }]
const k1 = M.mporDays(P, CC, '2026-12-01', '2026-12-01')[0]
eq('contract rooms counted apart, headline unchanged', [k1.serviced, k1.punchedRooms, k1.contractRooms, k1.mpor], [6, 3, 2, 280])
eq('all HK labor over rooms not by contract staff', k1.allMpor, 270)
const kA = M.byAttendant(P, CC, '2026-12-01', '2026-12-01')
eq('Charlie listed as contract, no minutes', kA.filter(a => a.name === 'Charlie').map(a => [a.contract, a.hours, a.rooms, a.mpor]), [[true, 0, 2, null]])
eq('Alpha not contract', kA.find(a => a.name === 'Alpha').contract, false)
eq('role map', M.roleMap(P).map(r => [r.role, r.cls]).slice(0, 2), [['PM Housekeeper', 'attendant'], ['AS Housekeeping Supervisor', 'other']])

// Short punches (Hazel 12-11): under 15 minutes leave the minutes and are listed.
const SP = [{ date: '2026-12-02', name: 'Alpha Roy', role: 'Housekeeper', hours: 8, open: false }, { date: '2026-12-02', name: 'Alpha Roy', role: 'Housekeeper', hours: 0.1, open: false }]
const SC = [{ date: '2026-12-02', room: '1', kind: 'checkout', housekeeper: 'Alpha Roy', side: 'garden' }]
eq('short punch out of the minutes', M.mporDays(SP, SC, '2026-12-02', '2026-12-02')[0].attMin, 480)
eq('short punch listed', M.shortPunches(SP, '2026-12-01', '2026-12-03'), [{ date: '2026-12-02', first: 'Alpha', role: 'Housekeeper', minutes: 6 }])
eq('short punch out of the attendant table', M.byAttendant(SP, SC, '2026-12-02', '2026-12-02')[0].hours, 8)
// Estimated stayovers (Hazel 12-11): due minus logged, whole property only, until logged reaches 90% for a week.
const EP = [{ date: '2026-12-03', name: 'Alpha Roy', role: 'Housekeeper', hours: 8, open: false }]
const EC = [{ date: '2026-12-03', room: '1', kind: 'checkout', housekeeper: 'Alpha Roy', side: 'garden' }, { date: '2026-12-03', room: '2', kind: 'stayover', housekeeper: 'Alpha Roy', side: 'garden' }]
const many0 = () => EC
const e1 = M.mporDays(EP, EC, '2026-12-03', '2026-12-03', 'all', { '2026-12-03': 10 })[0]
eq('estimate = due minus logged', e1.estStayovers, 9)
eq('headline ignores the estimate: 480 / 2', e1.mpor, 240)
eq('estimate line = 480 / (2 + 9)', e1.mporEst, 43.6)
eq('no estimate → no estimate line', M.mporDays(EP, many0(), '2026-12-03', '2026-12-03', 'all', {})[0].mporEst, null)
eq('window estimate line', M.windowMpor([e1]).mporEst, 43.6)
eq('window headline ignores the estimate', M.windowMpor([e1]).mpor, 240)
eq('no estimate on one side', M.mporDays(EP, EC, '2026-12-03', '2026-12-03', 'garden', { '2026-12-03': 10 })[0].estStayovers, 0)
const many = Array.from({ length: 10 }, (_, i) => ({ date: '2026-12-03', room: 's' + i, kind: 'stayover', housekeeper: 'Alpha Roy', side: 'garden' }))
eq('logged ≥ 90% of due → no estimate', M.mporDays(EP, many, '2026-12-03', '2026-12-03', 'all', { '2026-12-03': 10 })[0].estStayovers, 0)
eq('window reports the estimate', M.windowMpor([e1]).estimated, 9)

// Labor $ per room (Jon 12-12 via Adam): hours × Homebase rate, 90% coverage, contract apart, no guessed rates
{ const d = '2026-12-05'
  const P2 = [
    { date: d, name: 'Alpha One', role: 'Housekeeper', hours: 8, open: false, rate: 15 },
    { date: d, name: 'Bravo Two', role: 'Housekeeper', hours: 8, open: false, rate: 15 },
    { date: d, name: 'Charlie Three', role: 'Laundry', hours: 4, open: false, rate: 14 },
  ]
  const C2 = [
    ...Array.from({ length: 10 }, (_, i) => ({ date: d, room: 'A' + i, kind: 'checkout', housekeeper: 'Alpha One', side: 'garden' })),
    ...Array.from({ length: 6 }, (_, i) => ({ date: d, room: 'B' + i, kind: 'stayover', housekeeper: 'Bravo Two', side: 'garden' })),
    ...Array.from({ length: 4 }, (_, i) => ({ date: d, room: 'K' + i, kind: 'checkout', housekeeper: 'Delta Contract', side: 'garden' })),
  ]
  const ppl = M.byAttendant(P2, C2, d, d)
  const alpha = ppl.find(p => p.name === 'Alpha')
  eq('person $ per room = 8h × 15 ÷ 10', alpha.costPerRoom, 12)
  eq('contract has no $', ppl.find(p => p.name === 'Delta').costPerRoom, null)
  const L = M.laborPerRoom(ppl, P2, d, d, 16)
  eq('hotel $ per room = 240 ÷ 16', L.costPerRoom, 15)
  eq('all HK $ per room = (240 + 56) ÷ 16', L.allCostPerRoom, 18.5)
  eq('full coverage', L.coverage, 1)
  eq('no sample when covered', L.sample, null)
  const P3 = [{ ...P2[0] }, { ...P2[1], rate: null }, P2[2]]
  const L3 = M.laborPerRoom(M.byAttendant(P3, C2, d, d), P3, d, d, 16)
  eq('half the hours unrated → no hotel figure', L3.costPerRoom, null)
  eq('coverage shown', L3.coverage, 0.5)
  eq('sample from the rated attendant only', JSON.stringify(L3.sample), JSON.stringify({ costPerRoom: 12, attendants: 1, rooms: 10 }))
  eq('unrated attendant counted', L3.unratedAttendants, 1)
  eq('unrated person shows no $', M.byAttendant(P3, C2, d, d).find(p => p.name === 'Bravo').costPerRoom, null) }

console.log(`garden-mpor: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
