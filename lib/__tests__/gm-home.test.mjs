// node lib/__tests__/gm-home.test.mjs
//
// The GM home's rules (lib/gm-home-core.ts): when a listing counts as live, how long from created,
// what an owner onboarding still owes. Plain node, no deps; every name here is made up.
const G = await import('../gm-home-core.ts')

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)

// ---- Is the listing live? ------------------------------------------------------------------------
const labels = { a: 'Airbnb', b: 'Booking.com', v: 'Vrbo' }
eq('active, listed, one channel live: live', G.listingState({ active: true, listed: true, cells: { a: { verdict: 'live' }, b: { verdict: 'missing' } }, labels }), { key: 'live', label: 'Live', why: 'On Airbnb', liveOn: ['Airbnb'] })
eq('connected with no bookings yet is still live', G.listingState({ active: true, listed: true, cells: { a: { verdict: 'stale' }, v: { verdict: 'live' } }, labels }).liveOn, ['Airbnb', 'Vrbo'])
eq('inactive beats everything', G.listingState({ active: false, listed: true, cells: { a: { verdict: 'live' } } }).key, 'inactive')
eq('unlisted beats a live channel', G.listingState({ active: true, listed: false, cells: { a: { verdict: 'live' } } }).why, 'Unlisted in Guesty')
eq('no channel at all', G.listingState({ active: true, listed: true, cells: { a: { verdict: 'missing' }, b: { verdict: 'missing' } } }), { key: 'not_connected', label: 'Not connected', why: 'No channel connected', liveOn: [] })
eq('a failed sync says so', G.listingState({ active: true, listed: true, cells: { a: { verdict: 'failed' }, b: { verdict: 'missing' } } }).why, 'Channel sync failed')
eq('suspended is named before failed', G.listingState({ active: true, listed: true, cells: { a: { verdict: 'failed' }, b: { verdict: 'suspended' } } }).why, 'Suspended on a channel')
eq('listed unknown (older rows) is treated as listed', G.listingState({ active: true, cells: { a: { verdict: 'live' } } }).key, 'live')
eq('no cells: not connected, not a crash', G.listingState({ active: true, listed: true }).key, 'not_connected')
eq('nothing passed: inactive', G.listingState(null).key, 'inactive')

// ---- How long from created -----------------------------------------------------------------------
eq('whole days', G.daysFrom('2026-11-01T10:00:00Z', '2026-11-11T09:00:00Z'), 9)
eq('same day is 0', G.daysFrom('2026-11-01T10:00:00Z', '2026-11-01T22:00:00Z'), 0)
eq('a missing date is null, not 0', [G.daysFrom(null, '2026-11-01'), G.daysFrom('2026-11-01', ''), G.daysFrom('nope', '2026-11-01')], [null, null, null])
eq('b before a is null', G.daysFrom('2026-11-10', '2026-11-01'), null)

const NOW = '2026-12-07T17:00:00Z'
const L = (o) => ({ id: o.id, name: o.name || 'Unit ' + o.id, building: 'Test House', market: 'Miami', active: o.active !== false, listed: o.listed, cells: o.cells || { a: { verdict: 'live' } }, createdAt: o.createdAt, firstBookingAt: o.first || null })
const r1 = G.listingRow(L({ id: '1', createdAt: '2026-11-27T12:00:00Z', first: '2026-12-02T12:00:00Z' }), NOW, labels)
eq('age and days to first booking', [r1.age, r1.toFirstBooking, r1.state], [10, 5, 'live'])
const r2 = G.listingRow(L({ id: '2', createdAt: '2026-10-08T12:00:00Z', cells: { a: { verdict: 'missing' } } }), NOW, labels)
eq('no booking is a null, never 0', [r2.age, r2.toFirstBooking, r2.state, r2.why], [60, null, 'not_connected', 'No channel connected'])

const rows = [
  r1, r2,
  G.listingRow(L({ id: '3', createdAt: '2026-11-17T12:00:00Z', first: '2026-11-20T12:00:00Z' }), NOW, labels),
  G.listingRow(L({ id: '4', createdAt: '2026-11-07T12:00:00Z', first: '2026-11-18T12:00:00Z' }), NOW, labels),
  G.listingRow(L({ id: '5', createdAt: '2025-09-01T12:00:00Z' }), NOW, labels),
  G.listingRow(L({ id: '6', createdAt: '2025-09-01T12:00:00Z', active: false }), NOW, labels),
  G.listingRow(L({ id: '7', createdAt: '2026-01-01T12:00:00Z', listed: false }), NOW, labels),
]
const board = G.listingBoard(rows, 90)
eq('portfolio counts', [board.summary.total, board.summary.active, board.summary.live, board.summary.notConnected, board.summary.unlisted, board.summary.inactive], [7, 6, 4, 1, 1, 1])
eq('new listings: inside the window only', [board.summary.newCount, board.summary.newLive, board.summary.newNotLive], [4, 3, 1])
eq('not-live first, then oldest first', board.fresh.map(r => r.id), ['2', '4', '3', '1'])
eq('median days to first booking over the new ones', [board.summary.medianToFirstBooking, board.summary.sample], [5, 3])
eq('stuck = active but not bookable, oldest first', board.stuck.map(r => r.id), ['7', '2'])
eq('a median off two bookings is not printed', G.listingBoard([r1, r2, rows[2]], 90).summary.medianToFirstBooking, null)
eq('median of an even set', G.median([1, 2, 3, 10]), 2.5)
eq('median of nothing', G.median([]), null)

// ---- Owner onboarding ----------------------------------------------------------------------------
const TODAY = '2026-12-07'
const o1 = G.onboardRow({ code: 'aaa', ownerName: 'Pat Example', property: 'Test House', unitLabel: 'Unit 4', createdAt: '2026-11-17T12:00:00Z', updatedAt: '2026-12-01T12:00:00Z', stage: 'Your home', agreement: true, fee: 15, liveDate: '2026-12-01', track: { w9: false, ach: true, inventory: 'started' } }, TODAY)
eq('a passed live date on an open onboarding is late', [o1.late, o1.daysToLive, o1.daysOpen, o1.quietDays], [true, -6, 20, 6])
eq('what is still owed', o1.missing, ['W-9', 'Supplies check'])
eq('who and where', [o1.owner, o1.property, o1.stage], ['Pat Example', 'Test House · Unit 4', 'Your home'])
const o2 = G.onboardRow({ code: 'bbb', ownerName: '', createdAt: '2026-12-05T12:00:00Z', stage: 'Onboarding call', track: { w9: 'na', ach: 'na', inventory: 'na' } }, TODAY)
eq('the three things a new owner must have', o2.missing, ['Agreement', 'Management fee', 'Live date'])
eq('no live date: no countdown and not late', [o2.daysToLive, o2.late, o2.owner], [null, false, 'Owner'])
const o3 = G.onboardRow({ code: 'ccc', ownerName: 'Sam Sample', createdAt: '2026-10-01T12:00:00Z', stage: 'Live', liveDate: '2026-11-01' }, TODAY)
eq('a live home owes nothing and is never late', [o3.live, o3.late, o3.missing], [true, false, []])
const ob = G.onboardBoard([
  { code: 'ccc', ownerName: 'Sam Sample', createdAt: '2026-10-01T12:00:00Z', stage: 'Live', liveDate: '2026-11-01' },
  { code: 'bbb', createdAt: '2026-12-05T12:00:00Z', stage: 'Onboarding call' },
  { code: 'ddd', createdAt: '2026-11-20T12:00:00Z', stage: 'Your home', liveDate: '2026-12-15', agreement: true, fee: 15 },
  { code: 'aaa', createdAt: '2026-11-17T12:00:00Z', stage: 'Your home', liveDate: '2026-12-01', agreement: true, fee: 15 },
  { code: 'zzz', createdAt: '2026-11-17T12:00:00Z', stage: 'Your home', archived: true },
  null,
], TODAY)
eq('late first, then by live date, then undated, live last; archived out', ob.rows.map(r => r.code), ['aaa', 'ddd', 'bbb', 'ccc'])
eq('onboarding counts', [ob.open, ob.live, ob.late, ob.dueSoon], [3, 1, 1, 1])
eq('nothing passed', G.onboardBoard(null, TODAY), { open: 0, live: 0, late: 0, dueSoon: 0, rows: [] })

// ---- Formatters ----------------------------------------------------------------------------------
eq('days in words', [G.daysText(0), G.daysText(1), G.daysText(12), G.daysText(null)], ['today', '1 day', '12 days', '—'])
eq('percent change', [G.pctText(4.23), G.pctText(-3), G.pctText(0), G.pctText(503.9), G.pctText(null)], ['+4.2%', '-3%', '0%', '+504%', '—'])
eq('money', [G.moneyText(1234), G.moneyText(20143), G.moneyText(255918), G.moneyText(1250000), G.moneyText(-48), G.moneyText(null)], ['$1,234', '$20.1k', '$256k', '$1.3M', '-$48', '—'])

console.log(`gm home: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
