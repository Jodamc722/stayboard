import { stampCancellations, cleanCancelState, unposted, cancelMessage } from '../cancel-watch-rules.ts'
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  FAIL ', m) } }
const now = '2026-12-23T16:00:00.000Z', today = '2026-12-23'
const rows = [{ id: 'a', status: 'canceled', checkIn: '2026-12-25', checkOut: '2026-12-28' }, { id: 'b', status: 'confirmed', checkIn: '2026-12-25', checkOut: '2026-12-28' }, { id: 'c', status: 'canceled', checkIn: '2026-12-01', checkOut: '2026-12-05' }]
const s0 = stampCancellations(rows, cleanCancelState(null), now, today)
ok(s0.fresh.length === 0 && s0.state.seeded && s0.state.seen.a?.posted === true && !s0.state.seen.c, 'seeding run stamps quietly, skips past stays')
const s1 = stampCancellations(rows.concat([{ id: 'd', status: 'canceled', checkIn: '2026-12-24', checkOut: '2026-12-26' }]), s0.state, now, today)
ok(s1.fresh.length === 1 && s1.fresh[0] === 'd' && unposted(s1.state).join() === 'd', 'new cancellation is fresh and unposted')
const s2 = stampCancellations(rows, s1.state, now, today)
ok(s2.fresh.length === 0, 'said once')
const old = stampCancellations([], { seeded: true, seen: { z: { at: '2026-10-01T00:00:00.000Z', posted: true } } }, now, today)
ok(!old.state.seen.z, 'ledger trims after 30 days')
const msg = cancelMessage({ unit: 'Pelican 1', guest: 'Ann', checkIn: '2026-12-25', checkOut: '2026-12-28', nights: 3, source: 'Airbnb', code: 'HM1', total: 512, cleanTaskDate: '2026-12-28' })
ok(msg.startsWith("Jon's AI assistant (Reese") && /ES:/.test(msg) && /Departure clean/.test(msg), 'message shape')
console.log('cancel-watch: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
