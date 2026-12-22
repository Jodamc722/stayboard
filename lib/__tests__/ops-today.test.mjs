// node --experimental-strip-types lib/__tests__/ops-today.test.mjs
// /ops piece 2: VIP list, owners, "multiple items" (lib/ops-today-rules). Fake names only.
const R = await import('../ops-today-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Guest names: first name + last initial only
eq('two words', R.guestShort('Testa Fakename'), 'Testa F.')
eq('three words', R.guestShort('Ana Maria Pruebas'), 'Ana P.')
eq('one word', R.guestShort('Zed'), 'Zed')
eq('email', R.guestShort('someone@example.com'), 'Guest')
eq('digits', R.guestShort('Guest 1234'), 'Guest')
eq('N/A N/A', R.guestShort('N/A N/A'), 'Guest')
eq('empty', R.guestShort(''), 'Guest')

// Reason
eq('vip wins', R.vipReason(true, 5000), 'VIP')
eq('big', R.vipReason(false, 1000), 'Big booking')
eq('small', R.vipReason(false, 999), '')

// Inspection + clean states
const T = (o) => ({ status: 'created', assignees: 0, startedAt: null, finishedAt: null, ...o })
eq('insp none', R.inspStateOf(null, null), 'none')
eq('insp cancelled = none', R.inspStateOf(T({ status: 'cancelled', assignees: 1 }), null), 'none')
eq('insp nobody', R.inspStateOf(T({}), null), 'nobody')
eq('insp assigned', R.inspStateOf(T({ assignees: 1 }), null), 'assigned')
eq('insp started', R.inspStateOf(T({ assignees: 1, startedAt: 'x' }), null), 'in progress')
eq('insp done no score', R.inspStateOf(T({ finishedAt: 'x' }), null), 'done')
eq('insp passed', R.inspStateOf(T({ finishedAt: 'x' }), { pass: 0.95, misses: 0 }), 'passed')
eq('insp misses', R.inspStateOf(T({ status: 'finished' }), { pass: 0.95, misses: 2 }), 'misses')
eq('insp low', R.inspStateOf(T({ status: 'finished' }), { pass: 0.8, misses: 0 }), 'misses')
eq('clean nobody', R.cleanStateOf(T({})), 'nobody')
eq('clean done', R.cleanStateOf(T({ status: 'finished' })), 'done')
eq('clean deleted', R.cleanStateOf(T({ status: 'deleted' })), 'none')
const picked = R.pickFor([{ date: '2026-12-22', status: 'cancelled' }, { date: '2026-12-21', status: 'created' }, { date: '2026-12-24', status: 'created' }], '2026-12-22')
eq('pick live, on or before check-in', picked, { date: '2026-12-21', status: 'created' })

// Red only for now
ok('today, nobody, 2h out = red', R.vipAtRisk('2026-12-22', '2026-12-22', 'nobody', 'assigned', 600, 720))
ok('today, 5h out = navy', !R.vipAtRisk('2026-12-22', '2026-12-22', 'nobody', 'assigned', 600, 900))
ok('tomorrow never red', !R.vipAtRisk('2026-12-22', '2026-12-23', 'none', 'none', 600, 620))
ok('all set = navy', !R.vipAtRisk('2026-12-22', '2026-12-22', 'not started', 'assigned', 600, 620))

// Owners: stays + blocks, arriving or in house, deduped
const rows = R.ownerRows(
  [{ listingId: 'a', ci: '2026-12-20', co: '2026-12-24', nights: 4, owner: true }, { listingId: 'b', ci: '2026-12-25', co: '2026-12-27', nights: 2, owner: true },
   { listingId: 'c', ci: '2026-12-23', co: '2026-12-25', nights: 2, owner: false }, { listingId: 'd', ci: '2026-12-18', co: '2026-12-22', nights: 4, owner: true }],
  [{ listingId: 'b', from: '2026-12-25', to: '2026-12-26', kind: 'owner' }, { listingId: 'e', from: '2026-12-21', to: '2026-12-23', kind: 'owner' },
   { listingId: 'f', from: '2026-12-23', to: '2026-12-23', kind: 'hold' }, { listingId: 'g', from: '2026-12-26', to: '2026-12-28', kind: 'owner' }, { listingId: 'h', from: '2026-12-30', to: '2027-01-02', kind: 'owner' }],
  '2026-12-22', '2026-12-29')
eq('owner rows', rows.map(r => `${r.listingId}:${r.kind}:${r.inHouse ? 'in' : r.from}`), ['a:stay:in', 'e:block:in', 'b:stay:2026-12-25', 'g:block:2026-12-26'])
eq('block nights', rows.find(r => r.listingId === 'g').nights, 3)

// Multiple items
eq('list', R.firstItems('The guest reported towels, sheets, and dish soap. We can collect the old ones.'), { first: 'Towels', more: 2 })
eq('additional', R.firstItems('Team, the guest requested additional bedding and pillows, as the current supply is low.'), { first: 'Bedding', more: 1 })
eq('missing', R.firstItems('The guest reported that the pillow covers and a blanket are missing. Awaiting PTE.'), { first: 'Pillow covers', more: 1 })
eq('one item', R.firstItems('The guest requested a crib.'), { first: 'Crib', more: 0 })
eq('nothing', R.firstItems('Please check the unit.'), null)
eq('name', R.multiName('Guest Requested - multiple items', 'The guest requested additional coffee mugs and a replacement shower gel dispenser, as the current one is not working.'), 'Guest request · Coffee mugs and 1 more')
eq('issue name', R.multiName('Guest Reported / Glitch- multiple issues', 'Guest reported the TV, the AC remote.'), 'Guest issue · TV and 1 more')
eq('other names untouched', R.multiName('Departure clean', 'The guest reported towels.'), 'Departure clean')
eq('no description keeps name', R.multiName('Guest Requested - multiple items', ''), 'Guest Requested - multiple items')

// Guest data guard (Vic 591): phones, emails, links, names never become a short name
eq('phone', R.firstItems('The guest requested a call back at 305 555 1234.'), null)
eq('name', R.firstItems('The guest needs Maria Lopez to call.'), null)
eq('email', R.firstItems('The guest requested a receipt to someone@example.com, and towels.'), null)
eq('link', R.firstItems('The guest requested http stuff, and towels.'), null)
eq('code-ish', R.firstItems('The guest reported code 4411 not working, and towels.'), null)
eq('falls back to the plain name', R.multiName('Guest Requested - multiple items', 'The guest needs Maria Lopez to call, and towels.'), 'Guest Requested - multiple items')
eq('one-word capital ok', R.firstItems('Guest reported the TV, the AC remote.'), { first: 'TV', more: 1 })

console.log(`ops-today: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
