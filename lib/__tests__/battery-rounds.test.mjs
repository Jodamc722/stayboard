// node lib/__tests__/battery-rounds.test.mjs
// Capri and Lucerne lock batteries every three months, one job per front door, made only once due
// (Jon, 2026-12-31).
const C = await import('../cadences.ts')
const { riderDay } = await import('../pm-rider.ts')
const { frontDoors } = await import('../unit-doors.ts')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, a, b) => ok(name, JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a))

const KEY = 'batteries_capri_lucerne'
const shipped = C.resolveCadences(null).cadences
const prog = shipped.find(c => c.key === KEY), yearly = shipped.find(c => c.key === 'batteries')
ok('every 90 days, automatic, only once due, one per door', prog.everyDays === 90 && prog.mode === 'auto' && prog.atMark && prog.onePerDoor && prog.ridesDeparture)
ok('the yearly program leaves Capri and Lucerne alone', C.skipsBuilding(yearly.skipBuildings, ['101', '101/1 Lucerne - STU']) && C.skipsBuilding(yearly.skipBuildings, ['Capri']) && !C.skipsBuilding(yearly.skipBuildings, ['Elser']))
ok('the yearly program is still yearly', yearly.everyDays === 365 && yearly.mode === 'suggest' && !yearly.atMark)

// The program was first saved from the settings page, before it shipped in code.
const saved = C.resolveCadences({ enabled: true, cadences: [{ key: KEY, dept: 'housekeeping', mode: 'auto', label: 'Mine', match: 'batter(y|ies)', everyDays: 90, ridesDeparture: true, needsVacant: true, scopeBuildings: ['Capri', 'Lucerne'], teamBy: [{ kind: 'building', ref: 'Capri', label: 'Capri', names: ['Ann A', 'Bea B'] }, { kind: 'building', ref: 'Lucerne', label: 'Lucerne', names: ['Bea B'] }] }] })
const mine = saved.cadences.filter(c => c.key === KEY)
ok('the saved program is the shipped one, once', mine.length === 1)
ok('its loose pattern is replaced, its other edits stay', mine[0].match === prog.match && mine[0].label === 'Mine' && mine[0].atMark && mine[0].onePerDoor)
ok('a pattern typed on purpose stays', C.resolveCadences({ cadences: [{ key: KEY, match: 'new cells' }] }).cadences.find(c => c.key === KEY).match === 'new cells')
ok('saving the settings page keeps the new fields', (() => { const r = C.resolveCadences(JSON.parse(JSON.stringify(saved))).cadences.find(c => c.key === KEY); return r.atMark && r.onePerDoor && r.howTo === prog.howTo })())

const re = C.cadenceRe(prog.match)
for (const n of ['Replace batteries — door lock, smoke alarm, remotes (after checkout)', 'Replace batteries - door lock, smoke alarm, remotes', 'Change batteries (door lock)', 'Change batteries (door lock) / pest control', 'Unit Check / change batteries', prog.label + ' — Capri 9 - Studio']) ok('a battery round: ' + n, re.test(n))
for (const n of ['Guest Reported / Glitch - lock battery dead', 'Guest Reported / Glitch - Door lock battery change.', "Battery package will arrive at this unit's door on Saturday", 'Change batteries in the TV remote', 'Replace remote batteries', 'Departure Clean', 'Pest control']) ok('not a battery round: ' + n, !re.test(n))

// Which program reads a task: the scoped one at its own buildings, the same as before everywhere else.
const order = C.matchOrder(shipped)
const first = (names, task) => C.orderForUnit(order, c => c, 'L', names).find(c => C.cadenceRe(c.match).test(task))?.key
ok('at Capri a battery change is the 90-day round', first(['Capri', 'Capri 9 - Studio'], 'Change batteries (door lock)') === KEY)
ok('at Lucerne too, though the unit is filed under its street number', first(['101', '101/1 Lucerne - STU'], 'Change batteries (door lock)') === KEY)
ok('elsewhere it is still the yearly one', first(['Elser', 'Elser 12 - Studio'], 'Change batteries (door lock)') === 'batteries')
ok('a unit with no scoped program keeps the very same order', C.orderForUnit(order, c => c, 'L', ['Elser']) === order)

// The team.
eq('a unit in the building', C.teamFor(mine[0], 'L', 'Capri', 'Capri 9 - Studio'), ['Ann A', 'Bea B'])
eq('a pair filed under its own number', C.teamFor(mine[0], 'L', 'Capri 9', 'Capri 9/10 - 2BR'), ['Ann A', 'Bea B'])
eq('a unit filed under a street number', C.teamFor(mine[0], 'L', '101', '101/1 Lucerne - STU'), ['Bea B'])
ok('without the unit name: as before', C.teamFor(mine[0], 'L', '101') === null)

// The day.
const T = '2027-03-18'
eq('a checkout today, even on a same-day turn', riderDay(T, [{ checkIn: '2027-03-10', checkOut: T }, { checkIn: T, checkOut: '2027-03-25' }]), { date: T, why: 'checkout', until: null })
eq('empty tonight: today', riderDay(T, [{ checkIn: '2027-03-20', checkOut: '2027-03-25' }]), { date: T, why: 'empty', until: null })
eq('nothing booked at all: today', riderDay(T, []), { date: T, why: 'empty', until: null })
eq('a guest in house: their checkout', riderDay(T, [{ checkIn: '2027-03-10', checkOut: '2027-03-22' }]), { date: '2027-03-22', why: 'checkout', until: null })
eq('a guest arriving today: their checkout', riderDay(T, [{ checkIn: T, checkOut: '2027-03-21' }]), { date: '2027-03-21', why: 'checkout', until: null })
eq('a long stay: today, and it says until when', riderDay(T, [{ checkIn: '2027-01-02', checkOut: '2027-07-14' }]), { date: T, why: 'occupied', until: '2027-07-14' })
ok('never a day before today', riderDay(T, [{ checkIn: '2027-01-02', checkOut: '2027-03-01' }]).date === T)

// One job per front door.
const U = (listingId, unit, building) => ({ listingId, unit, building })
const d = frontDoors([
  U('p1', 'Grove 109/110 - 2br', 'Grove'), U('r109', 'Grove 109 - Studio', 'Grove'),
  U('p2', 'Grove 115/116', 'Grove'), U('r115', 'Grove 115 - 1BR', 'Grove'), U('r116', 'Grove 116 - Suite', 'Grove'),
  U('r111', 'Grove 111 - Studio', 'Grove'), U('x115', 'Tower 115 - 1BR', 'Tower'),
  U('f', '101 Palm FULL 4BR', 'Palm'), U('f1', '101/1 Palm - STU', 'Palm'), U('f2', '101/2 Palm - STU', 'Palm'), U('g101', 'Grove 101 - 1BR', 'Grove'),
])
eq('who does not carry the job', d.carriedBy, { r109: 'p1', p2: 'r115', f: 'f1' })
eq('a room knows its whole', [d.wholesOf.r115, d.wholesOf.r116, d.wholesOf.f1], [['p2'], ['p2'], ['f']])
ok('an ordinary unit, and the same number elsewhere, stand alone', !d.sameDoor.r111 && !d.sameDoor.x115 && !d.sameDoor.g101)
eq('an open job on either listing is found from the other', [d.sameDoor.p1, d.sameDoor.r109], [['r109'], ['p1']])

console.log(`battery rounds: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
