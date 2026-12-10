// node lib/__tests__/schedule-next.test.mjs
// The "Next:" line on an unassigned clean (Lighthouse revamp PR 3).
const { nextForUnassigned, clockLabel } = await import('../schedule-next.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

eq('clock 16:00', clockLabel('16:00'), '4 PM')
eq('clock 15:30', clockLabel('15:30'), '3:30 PM')
eq('clock 4:00 PM', clockLabel('4:00 PM'), '4 PM')
eq('clock 12:00', clockLabel('12:00'), '12 PM')
eq('clock 00:15', clockLabel('00:15'), '12:15 AM')
eq('clock 12:00 am', clockLabel('12:00 am'), '12 AM')
eq('clock junk', clockLabel('soon'), '')
eq('clock null', clockLabel(null), '')
eq('clock 25:00', clockLabel('25:00'), '')

const base = { date: '2026-12-10', breezewayTaskId: '123' }
eq('past day says nothing', nextForUnassigned(base, { isPast: true }), null)
eq('plain', nextForUnassigned(base), 'pick a cleaner, then Push')
eq('no task yet', nextForUnassigned({ date: '2026-12-10' }), 'pick a cleaner; Push creates the Breezeway task')
eq('guesty-only building has no task to create', nextForUnassigned({ date: '2026-12-10', guestyOnly: true }), 'pick a cleaner, then Push')
eq('same-day turn with time', nextForUnassigned({ ...base, sameDayTurn: true, checkInTime: '16:00' }), 'pick a cleaner first: the next guest arrives today at 4 PM, then Push')
eq('same-day turn no time', nextForUnassigned({ ...base, sameDayTurn: true }), 'pick a cleaner first: the next guest arrives today, then Push')
eq('arrival same date counts as same-day', nextForUnassigned({ ...base, nextArrival: '2026-12-10' }), 'pick a cleaner first: the next guest arrives today, then Push')
eq('arrives tomorrow', nextForUnassigned({ ...base, nextArrival: '2026-12-11' }), 'pick a cleaner: the next guest arrives tomorrow, then Push')
eq('arrives tomorrow across month', nextForUnassigned({ date: '2026-12-31', breezewayTaskId: '1', nextArrival: '2027-01-01' }), 'pick a cleaner: the next guest arrives tomorrow, then Push')
eq('arrives later is plain', nextForUnassigned({ ...base, nextArrival: '2026-12-14' }), 'pick a cleaner, then Push')
eq('walk-in risk wins', nextForUnassigned({ ...base, walkInRisk: true, sameDayTurn: true }), 'confirm the guest has left before anyone goes in')

console.log(`schedule-next: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
