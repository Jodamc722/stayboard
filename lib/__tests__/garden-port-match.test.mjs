import * as R from '../garden/port-match.ts'
let pass = 0, fail = 0
const ok = (c, n) => { if (c) pass++; else { fail++; console.log('FAIL', n) } }
// Fake codes only.
const m = R.cbByCode([
  { id: '1', status: 'confirmed', code: 'AAA111' },
  { id: '2', status: 'canceled', code: 'BBB222' },
  { id: '3', status: 'canceled', code: 'CCC333' }, { id: '4', status: 'checked_in', code: 'CCC333' },
  { id: '5', status: 'cancelled', code: 'DDD444' },
  { id: '6', status: 'confirmed', code: '' },
])
ok(m.live.AAA111 === '1' && !m.canceled.AAA111, 'live code is live')
ok(m.canceled.BBB222 === '2' && !m.live.BBB222, 'only-canceled code is check the channel')
ok(m.live.CCC333 === '4' && !m.canceled.CCC333, 'a live row wins over a canceled one (re-booked)')
ok(m.canceled.DDD444 === '5', 'British spelling counts as canceled')
ok(!('' in m.live), 'empty code ignored')
const k = R.cbByCode([{ id: '7', status: 'canceled', code: 'hm-abc12' }], c => c.replace(/[^a-z0-9]/gi, '').toUpperCase())
ok(k.canceled.HMABC12 === '7', 'key function applied')
ok(/check the channel/.test(R.CHECK_CHANNEL) && /do not re-port/.test(R.CHECK_CHANNEL), 'label says check the channel, no re-port')
console.log(`garden port match: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
