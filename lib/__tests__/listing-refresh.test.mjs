// node --experimental-strip-types lib/__tests__/listing-refresh.test.mjs
// THE TWO-HOUR LISTINGS PULL (Jon, 2026-12-30): the pace, giving way to the booking feed, when the wider pass runs,
// and the "Guesty as of" line.
import { readFileSync } from 'node:fs'
const R = await import('../listing-refresh-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const at = s => new Date(s)

// What Guesty says is left
const H = o => new Headers(o)
eq('both headers', R.readQuota(H({ 'X-RateLimit-Remaining-Minute': '119', 'X-RateLimit-Remaining-Hour': '4996' })), { minute: 119, hour: 4996 })
eq('no headers = unknown, not zero', R.readQuota(H({})), { minute: null, hour: null })
eq('junk = unknown', R.readQuota(H({ 'x-ratelimit-remaining-minute': 'soon' })), { minute: null, hour: null })
ok('29 left: the booking feed goes first', R.shouldYield({ minute: 29, hour: 4000 }))
ok('30 left: go on', !R.shouldYield({ minute: 30, hour: 4000 }))
ok('unknown: go on', !R.shouldYield({ minute: null, hour: null }))

// The wider pass: once per slot, on its first run
eq('slot at 4:03 UTC', new Date(R.lastSlot(at('2026-12-31T04:03:10Z'))).toISOString(), '2026-12-31T04:00:00.000Z')
eq('slot at 1:44 UTC is yesterday 16:00', new Date(R.lastSlot(at('2026-12-31T01:44:00Z'))).toISOString(), '2026-12-30T16:00:00.000Z')
const y16 = '2026-12-30T16:03:22Z'
ok('8:43 PM ET: not due', !R.fullPassDue(at('2026-12-31T01:43:00Z'), y16, y16))
ok('11:03 PM ET: due', R.fullPassDue(at('2026-12-31T04:03:00Z'), y16, y16))
ok('11:13 PM ET, just done: not due', !R.fullPassDue(at('2026-12-31T04:13:00Z'), '2026-12-31T04:03:30Z', '2026-12-31T04:03:30Z'))
ok('failed at 11:03, at 11:13: wait', !R.fullPassDue(at('2026-12-31T04:13:00Z'), y16, '2026-12-31T04:03:30Z'))
ok('failed at 11:03, at 12:03: again', R.fullPassDue(at('2026-12-31T05:03:00Z'), y16, '2026-12-31T04:03:30Z'))
ok('never ran: due', R.fullPassDue(at('2026-12-31T01:43:00Z'), null, null))

// A whole day on the real schedule: 12 runs, two of them wide
const cron = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')).crons
const mine = cron.filter(c => c.path === '/api/cron/guesty-catalog')
eq('one schedule entry, every two hours', mine.map(c => c.schedule), ['3 */2 * * *'])
ok('within Vercel\'s 100 cron entries', cron.length <= 100)
let lastOk = y16, wide = [], runs = 0
for (let t = Date.parse('2026-12-31T00:03:00Z'); t < Date.parse('2027-01-01T00:00:00Z'); t += 7_200_000) {
  runs++
  if (R.fullPassDue(new Date(t), lastOk, lastOk)) { lastOk = new Date(t + 10_000).toISOString(); wide.push(new Date(t).toISOString().slice(11, 16)) }
}
eq('12 runs a day', runs, 12)
eq('the wider pass keeps its two times', wide, ['04:03', '16:03'])

// Never in the same minute as the booking feed or the message feed
const minutes = s => { const f = s.split(' ')[0], out = []; for (const p of f.split(',')) { const [r, step] = p.split('/'); const [a, b] = r === '*' ? [0, 59] : r.includes('-') ? r.split('-').map(Number) : [Number(r), step ? 59 : Number(r)]; for (let i = a; i <= b; i += Number(step || 1)) out.push(i) } return out }
const lst = minutes(mine[0].schedule)
eq('at three past', lst, [3])
for (const p of ['/api/cron/reservations', '/api/cron/guest-comms', '/api/cron/agent-ops']) {
  const c = cron.find(x => x.path === p); ok(p + ' starts on other minutes', !!c && !minutes(c.schedule).some(m => lst.includes(m)))
}

// When the channel check runs
ok('a connection moved', R.channelsMoved({ fresh: [], changed: [{ keys: ['integrations', 'lastUpdatedAt'] }] }))
ok('listed or active moved', R.channelsMoved({ fresh: [], changed: [{ keys: ['isListed'] }] }) && R.channelsMoved({ fresh: [], changed: [{ keys: ['active'] }] }))
ok('a new listing', R.channelsMoved({ fresh: ['a'], changed: [] }))
ok('a price only: no', !R.channelsMoved({ fresh: [], changed: [{ keys: ['prices', 'lastUpdatedAt'] }] }))
ok('moved after the last look: owed', R.channelCheckDue('2026-12-31T01:43:00Z', '2026-12-31T01:33:00Z'))
ok('looked since: not owed', !R.channelCheckDue('2026-12-31T01:33:00Z', '2026-12-31T01:33:05Z'))
ok('never looked: owed · never moved: not', R.channelCheckDue('2026-12-31T01:33:00Z', null) && !R.channelCheckDue(null, null))
eq('fields counted, most first', R.countKeys([{ keys: ['prices', 'lastUpdatedAt'] }, { keys: ['lastUpdatedAt'] }]), { lastUpdatedAt: 2, prices: 1 })

// The line on the page
const now = at('2026-12-31T01:36:00Z')
eq('today: just the time', R.refreshedLabel('2026-12-31T01:33:00Z', now), '8:33 PM')
eq('the copy that started this', R.refreshedLabel('2026-12-29T16:03:00Z', now), 'Dec 29, 11:03 AM')
eq('unknown: nothing', R.refreshedLabel(null, now), '')
ok('two hours old, about to refresh: fine', !R.isLate('2026-12-30T23:33:00Z', now))
ok('a missed run is late', R.isLate('2026-12-30T23:03:00Z', now))
ok('hours old is late', R.isLate('2026-12-30T16:03:00Z', now))
ok('never is late', R.isLate(null, now))

console.log(`listing-refresh: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
