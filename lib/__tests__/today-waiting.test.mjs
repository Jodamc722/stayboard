// node lib/__tests__/today-waiting.test.mjs
// TODAY v2 (lib/today-waiting.ts): missed calls and messages past an hour.
const W = await import('../today-waiting.ts')
const { missedCalls, lateCount, waited, numKey, showNumber } = W
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const NOW = Date.parse('2026-12-10T15:00:00Z')
const at = (h) => new Date(NOW - h * 3600000).toISOString()
const C = (o) => ({ id: Math.random().toString(36), direction: 'inbound', result: 'missed', call_at: at(1), external_number: '+13055551234', external_name: null, reservation_id: null, voicemail: false, ...o })

eq('a missed call counts', missedCalls([C({})], NOW).length, 1)
eq('a hang-up counts', missedCalls([C({ result: 'hangup' })], NOW).length, 1)
eq('an answered call does not', missedCalls([C({ result: 'answered' })], NOW).length, 0)
eq('older than 24h does not', missedCalls([C({ call_at: at(25) })], NOW).length, 0)
eq('two misses from one number are one row', missedCalls([C({}), C({ call_at: at(2), external_number: '3055551234' })], NOW).length, 1)
eq('tries counted', missedCalls([C({}), C({ call_at: at(2) })], NOW)[0].tries, 2)
eq('a later call back clears it', missedCalls([C({ call_at: at(3) }), C({ direction: 'outbound', result: null, call_at: at(2) })], NOW).length, 0)
eq('a later answered call clears it', missedCalls([C({ call_at: at(3) }), C({ result: 'answered', call_at: at(1) })], NOW).length, 0)
eq('a call back BEFORE the miss does not clear it', missedCalls([C({ call_at: at(1) }), C({ direction: 'outbound', result: null, call_at: at(2) })], NOW).length, 1)
eq('the name and reservation are carried', (({ name, reservationId }) => ({ name, reservationId }))(missedCalls([C({ external_name: 'Sam', reservation_id: 'r1' })], NOW)[0]), { name: 'Sam', reservationId: 'r1' })
eq('newest first', missedCalls([C({ external_number: '3055550001', call_at: at(5) }), C({ external_number: '3055550002', call_at: at(1) })], NOW).map(m => m.number), ['3055550002', '3055550001'])
eq('short junk numbers are ignored', missedCalls([C({ external_number: 'anonymous' })], NOW).length, 0)
eq('numKey keeps the last 10', numKey('+1 (305) 555-1234'), '3055551234')
eq('showNumber', showNumber('3055551234'), '(305) 555-1234')
eq('past an hour', lateCount([at(0.5), at(2), at(30), 'junk'], NOW), 2)
eq('waited minutes', waited(at(0.25), NOW), '15 min')
eq('waited hours', waited(at(5), NOW), '5 h')
eq('waited days', waited(at(72), NOW), '3 d')

console.log(`today-waiting: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
