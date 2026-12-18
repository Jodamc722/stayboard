// START HERE rules (lib/bfc-start-here-rules.ts). Fake units only.
const R = await import('../bfc-start-here-rules.ts')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }
const today = '2026-12-15'
const stays = [
  { listingId: 'A', checkIn: '2026-12-10', checkOut: '2026-12-14' },   // out yesterday, empty last night: BFC
  { listingId: 'B', checkIn: '2026-12-12', checkOut: '2026-12-15' },   // out today: normal turn
  { listingId: 'C', checkIn: '2026-12-08', checkOut: '2026-12-12' },   // out 3 days ago: BFC
  { listingId: 'C', checkIn: '2026-12-15', checkOut: '2026-12-18' },   // arriving tonight: still BFC this morning
  { listingId: 'D', checkIn: '2026-12-10', checkOut: '2026-12-13' }, { listingId: 'D', checkIn: '2026-12-13', checkOut: '2026-12-17' }, // in house
]
ok(R.vacantSince('A', today, stays) === '2026-12-14', 'A since')
ok(R.vacantSince('B', today, stays) === null, 'B not vacant')
ok(R.vacantSince('C', today, stays) === '2026-12-12', 'C since')
ok(R.vacantSince('D', today, stays) === null, 'D in house')
ok(R.vacantSince('E', today, stays) === null, 'E no stays')
const cleans = [
  { id: '1', listingId: 'A', unit: 'Alpha 1', description: 'Bring towels' },
  { id: '2', listingId: 'B', unit: 'Beta 2', description: '' },
  { id: '3', listingId: 'C', unit: 'Gamma 3', description: 'START HERE: vacant since Sat, Dec 12' },
  { id: '4', listingId: 'A', unit: 'Alpha 1', description: '' },
]
const p = R.pickStartHere({ today, cleans, stays, isVendor: () => false, max: 10 })
ok(p.notes.length === 1 && p.notes[0].id === '1', 'only A noted once: ' + JSON.stringify(p.notes.map(n => n.id)))
ok(p.notes[0].description.startsWith('START HERE: vacant since Mon, Dec 14 (guest checked out). Clean this unit first.\nEMPIECE AQUÍ:'), 'note text: ' + p.notes[0].description)
ok(p.notes[0].description.endsWith('\nBring towels'), 'keeps old description')
ok(p.skipped.marked === 1, 'already marked skipped')
const v = R.pickStartHere({ today, cleans, stays, isVendor: u => u === 'Alpha 1', max: 10 })
ok(v.notes.length === 0 && v.skipped.vendor === 1, 'vendor skipped')
const c = R.pickStartHere({ today, cleans: [cleans[0], { id: '5', listingId: 'C', unit: 'Gamma 3', description: '' }], stays, isVendor: () => false, max: 1 })
ok(c.notes.length === 1 && c.skipped.overCap === 1, 'cap')
// Vic 12-15: owner stays, in-house extensions and unknown statuses hold the unit (lib/stay-status isLiveStay).
const S = await import('../stay-status.ts')
ok(S.isLiveStay('confirmed') && S.isLiveStay('reserved') && S.isLiveStay('checked_in') && S.isLiveStay('owner') && S.isLiveStay('awaiting_payment'), 'live statuses')
ok(!S.isLiveStay('canceled') && !S.isLiveStay('inquiry') && !S.isLiveStay('closed') && !S.isLiveStay('declined'), 'dead statuses')
// An owner stay (live) that ran through last night, and an extension (check-out moved to Dec 16): never noted.
const held = [{ listingId: 'O', checkIn: '2026-12-11', checkOut: '2026-12-16' }, { listingId: 'X', checkIn: '2026-12-09', checkOut: '2026-12-16' }]
ok(R.vacantSince('O', today, held) === null && R.vacantSince('X', today, held) === null, 'owner stay / extension held')
console.log(`bfc start here: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
