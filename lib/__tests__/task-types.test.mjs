// node lib/__tests__/task-types.test.mjs
// Maintenance task types and deadlines (Jon 2026-12-11 "Yes, all of it"; Gus's task-process audit).
const T = await import('../task-types.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }
const M = 'maintenance'
const ty = (name, description = '', ctx) => T.typeOf({ name, description, type_department: M }, ctx)

// types
eq('leak = safety', ty('Kitchen sink leaking'), 'safety')
eq('door lock = safety', ty('Front door lock not working'), 'safety')
eq('no hot water = safety', ty('No hot water in master bath'), 'safety')
eq('mold = safety', ty('Mold behind toilet'), 'safety')
eq('AC down, guest in = safety', ty('AC not cooling', '', { guestInHouse: true }), 'safety')
eq('AC down, empty unit = repair', ty('AC not cooling'), 'repair')
eq('guest reported = guest', ty('Guest Reported / TV remote missing'), 'guest')
eq('moved guest reported = guest', ty('[Moved to Dec 2] Guest Reported - blinds'), 'guest')
eq('guest complains anywhere = guest (Gus 12-12)', ty('Field Reported Priority/bed frame needs fixing the guest complains it squeaks'), 'guest')
eq('bed frame alone is a repair, not cosmetic', ty('bed frame loose'), 'repair')
eq('picture frame is cosmetic', ty('rehang picture frame in living room'), 'cosmetic')
eq('guest bathroom is not a guest report', ty('guest bathroom faucet drip slow'), 'repair')
eq('check-in in 48h = guest', ty('Replace shower head', '', { checkInWithin48h: true }), 'guest')
eq('field reported priority = repair', ty('Field Reported Priority/Replace kitchen faucet cartridge'), 'repair')
eq('unit review = cosmetic', ty('Unit Review - 1204'), 'cosmetic')
eq('paint touch-up = cosmetic', ty('Paint touch-ups hallway'), 'cosmetic')
eq('shelf = cosmetic', ty('Install shelf in closet'), 'cosmetic')
eq('filter change = planned (null)', ty('Filter change'), null)
eq('inspections plural = planned', ty('Field Reported Priority/Plumbing inspections to identify any potential leaks.'), null)
eq('deep clean = planned', ty('Deep clean a/c'), null)
eq('housekeeping = null', T.typeOf({ name: 'Leak', type_department: 'housekeeping' }), null)
eq('description boilerplate does not make safety', ty('Replace towel bar', 'Check for leaks and gas smell while on site'), 'repair')
eq('generic name reads the description', ty('Field Reported Priority', 'Toilet leaking onto the floor'), 'safety')
eq('Lighthouse blocks are not read', ty('Guest Reported / Glitch', 'Blinds stuck\n\n🔧 TROUBLESHOOT FIRST — check the breaker'), 'guest')

// deadlines (Eastern dates)
eq('safety same day', T.dueBy('safety', '2026-12-11T15:00:00Z'), '2026-12-11')
eq('guest 24h', T.dueBy('guest', '2026-12-11T15:00:00Z'), '2026-12-12')
eq('repair 7d', T.dueBy('repair', '2026-12-11T15:00:00Z'), '2026-12-18')
eq('cosmetic 30d', T.dueBy('cosmetic', '2026-12-11T15:00:00Z'), '2027-01-10')
eq('late evening UTC is still the Eastern day', T.dueBy('safety', '2026-12-12T03:00:00Z'), '2026-12-11')
eq('overdue', T.isOverdue('repair', '2026-12-01T15:00:00Z', '2026-12-11'), true)
eq('not overdue', T.isOverdue('repair', '2026-12-08T15:00:00Z', '2026-12-11'), false)

// priority: only over Breezeway's default
eq('normal → urgent', T.priorityFor('safety', 'normal'), 'urgent')
eq('empty → high', T.priorityFor('guest', ''), 'high')
eq('normal → low for cosmetic', T.priorityFor('cosmetic', 'normal'), 'low')
eq('repair on normal: nothing to do', T.priorityFor('repair', 'normal'), null)
eq('a person chose high: kept', T.priorityFor('safety', 'high'), null)
eq('a person chose low: kept', T.priorityFor('safety', 'low'), null)

// the stamp
const d1 = T.withTypeLine('Sink leaking', 'safety', '2026-12-11')
eq('stamp appended', d1, 'Sink leaking\n\nType: Safety · due Dec 11')
eq('stamp once', T.withTypeLine(d1, 'repair', '2026-12-18'), d1)
eq('stamped type read back', T.stampedType(d1), 'safety')
eq('empty description', T.withTypeLine('', 'repair', '2026-12-18'), 'Type: Repair · due Dec 18')

// moves and escalation
const moved2 = 'Fix door\n— Lighthouse 2026-12-01: moved this from 2026-11-30 to 2026-12-03. x\n— Lighthouse 2026-12-03: moved this from 2026-12-03 to 2026-12-08. y'
eq('two moves counted', T.moveCount(moved2), 2)
eq('title marker alone = 1', T.moveCount('', '[Moved to Dec 3] Fix door'), 1)
eq('2nd move escalates', T.shouldEscalate({ name: 'Fix closet door', description: moved2, type_department: M, created_at: '2026-12-09T12:00:00Z' }, '2026-12-11').escalate, true)
eq('past deadline escalates', T.shouldEscalate({ name: 'Fix closet door', description: '', type_department: M, created_at: '2026-12-01T12:00:00Z' }, '2026-12-11').escalate, true)
eq('fresh repair rides along', T.shouldEscalate({ name: 'Fix closet door', description: '', type_department: M, created_at: '2026-12-09T12:00:00Z' }, '2026-12-11').escalate, false)

// close-out gate
eq('all there', T.closeOutOf({ photos: [{}], costs: [{ cost: 10 }] }, 30).ok, true)
eq('missing all three', T.closeOutOf({ photos: [], costs: [], supplies: [] }, 0).missing, ['photo', 'time', 'cost'])
eq('"no cost" note counts', T.closeOutOf({ photos: [{}], costs: [], summary: 'No cost, just reset breaker' }, 15).ok, true)
eq('total_time string counts', T.closeOutOf({ photos: [{}], costs: [{}], total_time: '00:25:00' }, null).time, true)

// GUEST REQUESTS IN ANY DEPARTMENT (Gus + Hazel 12-12; fixture: a supply request at 10:46 PM ET mid-stay)
const HK = 'housekeeping'
const req = (name, ctx) => T.typeOf({ name, type_department: HK }, ctx)
const IN = { guestInHouse: true, checkOut: '2026-11-27' }
eq('hk guest request, guest in = guest', req('Guest Request - silverware, pots, towels', IN), 'guest')
eq('hk glitch, guest in = guest', req('Glitch: missing towels', IN), 'guest')
eq('hk request, empty unit = null', req('Guest Request - towels'), null)
eq('hk departure clean, guest in = null', req('Departure Clean', IN), null)
eq('hk deep clean request is planned = null', req('Deep clean requested by owner', IN), null)
eq('isGuestRequest plain name', T.isGuestRequest({ name: 'Replace bulb' }), false)
// 10:46 PM ET Nov 25 = 03:46 UTC Nov 26
eq('after 4 PM -> next day', T.guestDue('2026-11-26T03:46:00Z'), '2026-11-26')
eq('before 4 PM -> same day', T.guestDue('2026-11-25T15:00:00Z'), '2026-11-25')
eq('3:59 PM ET -> same day', T.guestDue('2026-11-25T20:59:00Z'), '2026-11-25')
eq('4:00 PM ET -> next day', T.guestDue('2026-11-25T21:00:00Z'), '2026-11-26')
eq('capped at checkout', T.guestDue('2026-11-27T22:00:00Z', '2026-11-27'), '2026-11-27')
eq('dueFor guest in house', T.dueFor('guest', '2026-11-26T03:46:00Z', IN), '2026-11-26')
eq('dueFor guest arriving uses 24h', T.dueFor('guest', '2026-11-25T15:00:00Z', { checkInWithin48h: true }), '2026-11-26')
eq('scheduled after checkout -> moved to due', T.scheduleFix('2026-11-28', '2026-11-26', IN), '2026-11-26')
eq('scheduled on checkout day -> left', T.scheduleFix('2026-11-27', '2026-11-26', IN), null)
eq('no guest -> left', T.scheduleFix('2026-11-28', '2026-11-26', {}), null)
eq('guestUntil round trip', T.guestUntil('x\n' + T.guestUntilLine('2026-11-27')), '2026-11-27')
const gdesc = T.withTypeLine('Bring towels', 'guest', '2026-11-26') + '\n' + T.guestUntilLine('2026-11-27')
eq('open at checkout escalates', T.shouldEscalate({ name: 'Guest Request', description: gdesc, type_department: HK, created_at: '2026-11-26T03:46:00Z' }, '2026-11-27').escalate, true)
eq('before checkout, before due: no escalation', T.shouldEscalate({ name: 'Guest Request', description: gdesc, type_department: HK, created_at: '2026-11-26T03:46:00Z' }, '2026-11-26').escalate, false)

console.log(`task types: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
