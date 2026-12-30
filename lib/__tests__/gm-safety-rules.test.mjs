// node --experimental-strip-types --no-warnings lib/__tests__/gm-safety-rules.test.mjs
// Fake units and ids only (the repo is public).
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const S = await import('../gm-safety-rules.ts')
let pass = 0, fail = 0
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('  FAIL ', n) } }
const eq = (n, a, b) => ok(n + ` (got ${JSON.stringify(a)})`, JSON.stringify(a) === JSON.stringify(b))

// Kinds
eq('scald: no cold water', S.safetyKind('Guest Reported / Glitch - The shower does not have cold water and that t'), 'Scald risk')
eq('no hot water', S.safetyKind('Guest Reported / Glitch - No hot water in the unit'), 'Hot water')
eq('scalding word', S.safetyKind('Guest Reported / Glitch - water is scalding in the tub'), 'Scald risk')
eq('fridge leak', S.safetyKind('Field Reported Priority/fridge is leaking'), 'Water leak')
eq('lock beats nothing, leak beats lock', S.safetyKind('Guest Reported / Glitch - leak by the door lock'), 'Water leak')
eq('gas', S.safetyKind('Guest Reported / Glitch - smell of gas in kitchen'), 'Gas')
eq('smoke', S.safetyKind('Guest Reported / Glitch - smoke alarm keeps going off'), 'Smoke or fire')
eq('breaker', S.safetyKind('Field Reported Priority/freezer breaker tripping'), 'Electrical')
eq('outlet sparks', S.safetyKind('Guest Reported / Glitch - outlet sparks when used'), 'Electrical')
eq('door lock', S.safetyKind('Guest Reported / Glitch - Door lock not working'), 'Lock or door')
eq('unable to unlock', S.safetyKind('Guest Reported / Glitch - She is unable to unlock the door of the bu'), 'Lock or door')
eq('ceiling leak', S.safetyKind('Guest Reported / Glitch - A ceiling leak in the unit'), 'Water leak')
eq('washer locking is not a hazard', S.safetyKind('washer machine keeps locking and unlocking'), null)
eq('AC is not safety', S.safetyKind('Guest Reported / Glitch - AC is not cooling properly'), null)
eq('dishwasher is not safety', S.safetyKind('Guest Reported / Glitch - The dishwasher is out of service'), null)
eq('low pressure is not a leak', S.safetyKind('Guest Reported / Glitch - The water pressure in the shower is low'), null)
eq('wifi is not safety', S.safetyKind('Guest Reported / Glitch - The internet is not working'), null)

// Reported
ok('guest reported', S.isReported({ name: 'Guest Reported / Glitch - x' }))
ok('reported flag', S.isReported({ name: 'Leak under sink', reported: true }))
ok('field reported urgent', S.isReported({ name: 'Field Reported Priority/fridge is leaking', priority: 'urgent' }))
ok('field reported normal is not', !S.isReported({ name: 'Field Reported Priority/leak', priority: 'normal' }))
ok('battery swap is not reported', !S.isReported({ name: 'Replace batteries — door lock, smoke alarm, remotes (after checkout)' }))
ok('lock delivery is not reported', !S.isReported({ name: 'New lock arriving at laundry (2 items)', priority: 'normal' }))

// Names
eq('lead-in removed', S.cleanName('Guest Reported / Glitch - Door lock not working'), 'Door lock not working')
eq('slash lead-in', S.cleanName('Guest Reported / Glitch/leak inside the bedroom '), 'Leak inside the bedroom')
eq('field lead-in', S.cleanName('Field Reported Priority/fridge is leaking '), 'Fridge is leaking')
eq('team the guest reports', S.cleanName('Guest Reported / Glitch - Team, the guest has reported that water from all faucets…'), 'Water from all faucets')
eq('empty', S.cleanName('Guest Reported / Glitch - '), 'Reported issue')

// Rows
const now = '2026-12-30T15:00:00.000Z', today = '2026-12-30'
const live = s => !['canceled', 'cancelled', 'declined', 'expired', 'inquiry', 'closed'].includes(s)
const stays = [
  { listing_id: 'L1', check_in: '2026-12-28', check_out: '2027-01-02', status: 'confirmed' },
  { listing_id: 'L2', check_in: '2026-12-30', check_out: '2027-01-01', status: 'confirmed' },
  { listing_id: 'L3', check_in: '2026-12-25', check_out: '2026-12-30', status: 'confirmed' },   // left this morning
  { listing_id: 'L4', check_in: '2026-12-29', check_out: '2027-01-03', status: 'canceled' },
]
const T = (id, name, extra = {}) => ({ id, name, status: 'created', priority: 'high', created: '2026-12-29T13:00:00', synced_at: '2026-12-30T14:50:00Z', listing_id: 'L1', ...extra })
const unitOf = t => ({ L1: 'Fake Tower 101', L2: 'Fake Tower 202' })[t.listing_id] || ''
const rows = S.safetyRows({
  tasks: [
    T('101', 'Guest Reported / Glitch - The shower does not have cold water'),
    T('102', 'Guest Reported / Glitch - Door lock not working', { priority: 'urgent', listing_id: 'L2' }),
    T('103', 'Guest Reported / Glitch - Ceiling leak', { listing_id: 'L3' }),                    // nobody in now
    T('104', 'Guest Reported / Glitch - Ceiling leak', { listing_id: 'L4' }),                    // canceled stay
    T('105', 'Guest Reported / Glitch - Ceiling leak', { status: 'finished' }),                  // closed in Breezeway
    T('106', 'Guest Reported / Glitch - Ceiling leak', { created: '2026-11-18T03:00:00' }),     // old backlog
    T('111', 'Guest Reported / Glitch - No hot water in the shower', { priority: 'urgent', created: '2026-12-12T15:00:00' }), // 18 days, still kept
    T('107', 'Guest Reported / Glitch - Ceiling leak', { synced_at: '2026-12-20T00:00:00Z' }),  // mirror lost it
    T('108', 'Guest Reported / Glitch - AC not cooling'),                                        // not safety
    T('109', 'Replace batteries — door lock, smoke alarm'),                                      // not reported
    T('101', 'Guest Reported / Glitch - duplicate'),
    T('x1', 'Guest Reported / Glitch - Ceiling leak'),                                          // bad id
    T('110', 'Guest Reported / Glitch - Gas smell', { status: 'in_progress', created: '2026-12-27T10:00:00' }),
  ],
  stays, today, now, live, unitOf,
})
eq('kept rows: harm first, then urgent, then oldest', rows.map(r => r.taskId), ['110', '101', '111', '102'])
eq('arriving guest', rows[3].guest, 'arriving')
eq('in house guest', rows[1].guest, 'in_house')
eq('key', rows[1].key, 'bz:101')
eq('link', rows[1].link, 'https://app.breezeway.io/task/101')
eq('unit', rows[1].unit, 'Fake Tower 101')
eq('title cleaned', rows[1].title, 'The shower does not have cold water')
eq('line in house', S.safetyLine(rows[1], today), 'Guest in the unit until Jan 2 · Open 1 day · Not started')
eq('line arriving', S.safetyLine(rows[3], today), 'Guest checks in today · Open 1 day · Not started')
eq('line in progress', S.safetyLine(rows[0], today), 'Guest in the unit until Jan 2 · Open 3 days · In progress')
eq('kind on row', rows[0].kind, 'Gas')
eq('no hot water is not harm', rows[2].kind, 'Hot water')
eq('nothing occupied, nothing shown', S.safetyRows({ tasks: [T('201', 'Guest Reported / Glitch - Ceiling leak', { listing_id: 'L9' })], stays, today, now, live, unitOf }).length, 0)

// The guest's own words (GM desk 12-30: the Bunkhouse case, name cut to "water from all faucets…")
const DESC = 'Guest: Fake Person · phone 555-0100\nReservation FAKE123\n\nWHAT THE GUEST SAID\n────────────\nTeam, the guest has reported that water from all faucets, including the bathroom and kitchen, is coming out extremely hot regardless of whether they turn it to the hot or cold side. They also reported very low water pressure in the shower.\n\n? TROUBLESHOOT FIRST\nCheck the breaker and the water heater valve.'
const said = S.guestSaid(DESC)
ok('header dropped', !/Fake Person|555-0100|FAKE123/.test(said))
ok('tips dropped', !/breaker|valve/i.test(said))
ok('guest words kept', /extremely hot regardless/.test(said))
eq('no markers, nothing', S.guestSaid('Guest: Fake Person, the breaker tripped'), '')
eq('tips alone never match', S.guestSaid('WHAT THE GUEST SAID\nAC is warm\nTROUBLESHOOT FIRST\nreset the breaker'), 'AC is warm')
{
  const d2 = 'Guest: Fake Person\nWHAT THE GUEST SAID\n────\nDoor lock not working.\nUNIT HISTORY & ACCESS\n────\nACCESS: Guest is in the unit all day (Fake Person). Code 1234#\nTROUBLESHOOT FIRST\nreset the breaker'
  const w = S.guestSaid(d2)
  eq('ends at unit history', w, 'Door lock not working.')
  ok('no access block', !/Fake Person|1234|breaker/.test(w))
  eq('no end marker, nothing', S.guestSaid('WHAT THE GUEST SAID\nsmoke in the hall, guest Fake Person'), '')
}
eq('name cut without an ellipsis uses the words', S.titleOf('Guest Reported / Glitch - The shower does not have cold water and that t', 'The guest reported that the shower does not have cold water and that the kitchen is not working. Please check.'), 'The shower does not have cold water and that the kitchen is not working')
eq('a whole different name stays', S.titleOf('Guest Reported / Glitch - Door lock not working', 'Hi, we cannot get in.'), 'Door lock not working')
eq('phone and email out of the extract', S.extract('Please call me at (305) 555-0100 or mail fake.person@example.com about the leak.'), 'Please call me at [phone] or mail [email] about the leak')
eq('short numbers stay', S.extract('Unit 1103 has 2 keys.'), 'Unit 1103 has 2 keys')
ok('cut name', S.nameCut('Guest Reported / Glitch - Team, the guest has reported that water from all faucets…'))
eq('words beat a milder name', S.worse('Lock or door', 'Gas'), 'Gas')
eq('one side empty', S.worse(null, 'Water leak'), 'Water leak')
ok('whole name', !S.nameCut('Guest Reported / Glitch - Door lock not working'))
{
  const bunk = { id: '120', name: 'Guest Reported / Glitch - Team, the guest has reported that water from all faucets…', said, status: 'created', priority: 'urgent', created: '2026-12-27T23:26:00', synced_at: '2026-12-30T14:50:00Z', listing_id: 'L1' }
  const r = S.safetyRows({ tasks: [T('121', 'Guest Reported / Glitch - Door lock not working'), T('122', 'Guest Reported / Glitch - Freezer breaker tripping'), bunk], stays, today, now, live, unitOf })
  eq('bunkhouse case first', r[0].taskId, '120')
  eq('bunkhouse is scald risk', r[0].kind, 'Scald risk')
  eq('extract as title', r[0].title, 'Water from all faucets, including the bathroom and kitchen, is coming out extremely hot regardless of whether they turn…')
  ok('extract short', r[0].title.length <= 121)
  const tips = { ...bunk, id: '123', said: S.guestSaid('WHAT THE GUEST SAID\nAC is warm\nTROUBLESHOOT FIRST\nreset the breaker') }
  eq('tips do not make a match', S.safetyRows({ tasks: [tips], stays, today, now, live, unitOf }).length, 0)
}
// Feed
{
  const many = Array.from({ length: 15 }, (_, i) => T(String(300 + i), 'Guest Reported / Glitch - Ceiling leak'))
  const f = S.safetyFeed(S.safetyRows({ tasks: many, stays, today, now, live, unitOf }))
  eq('twelve shown', f.rows.length, 12); eq('three more', f.more, 3); eq('no problem', f.problem, null)
  ok('fresh mirror', !S.mirrorStale('2026-12-30T14:00:00Z', now))
  ok('stale mirror', S.mirrorStale('2026-12-28T20:00:00Z', now))
  ok('no sync at all is stale', S.mirrorStale(null, now))
}

console.log(`gm-safety-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
