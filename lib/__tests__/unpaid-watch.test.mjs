// node lib/__tests__/unpaid-watch.test.mjs
// THE UNPAID WATCH (Jon, 2026-12-02): which unpaid reservations are ours to chase, the 48 hours, when
// the customer care room hears about it, and what the message reads.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const W = await import('../unpaid-watch-rules.ts')
const { dueOf, openPayments, watchItems, watchLines, lineText, decide, nextWatchState, cleanWatchState, watchMessage, dailyItems, shortGuest, channelWord, lateWord, COLLECT_HOURS, MORNING_HOUR } = W

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const now = '2026-12-02T20:00:00.000Z'   // Wed Dec 2, 3:00 PM Eastern
const hoursAgo = (h) => new Date(Date.parse(now) - h * 3600_000).toISOString()
const hoursOn = (h) => new Date(Date.parse(now) + h * 3600_000).toISOString()
let n = 0
const row = (over = {}) => ({ id: 'r' + (++n), unit: 'Capri 205', guest: 'Maria Gonzalez', source: 'vrbo', checkIn: '2026-12-20', balance: 412, paid: 0, bookedAt: hoursAgo(10), bucket: 'later', tracking: 'open', payments: [], ...over })

// The 48 hours from booking, when nothing is paid
const fresh = dueOf(row(), now)
eq('booked ten hours ago, nothing paid: collect, with the deadline 48 hours after booking', [fresh.state, fresh.deadline, fresh.why], ['collect', hoursOn(38), 'nothing paid'])
const old = dueOf(row({ bookedAt: hoursAgo(120) }), now)
eq('booked five days ago, nothing paid: overdue by 72 hours', [old.state, old.hoursLate], ['overdue', 72])
eq('exactly at 48 hours it is still inside', dueOf(row({ bookedAt: hoursAgo(48) }), now).state, 'collect')
const close = dueOf(row({ checkIn: '2026-12-04', bookedAt: hoursAgo(2), bucket: 'week' }), now)
eq('booked inside three days of arrival: due at once', [close.state, close.hoursLate], ['overdue', 2])
eq('no booking time on record: due now', dueOf(row({ bookedAt: null }), now).state, 'overdue')

// Guests here or arriving today
eq('in the unit with money owed', [dueOf(row({ bucket: 'in_house', bookedAt: hoursAgo(1) }), now).state, dueOf(row({ bucket: 'in_house' }), now).why], ['overdue', 'guest is in the unit'])
eq('arrives today', dueOf(row({ bucket: 'today', checkIn: '2026-12-02' }), now).why, 'arrives today')

// Guesty's payment schedule
const pay = (status, amount, dueAt, paidAt = null, hold = false) => ({ status, amount, dueAt, paidAt, hold })
const onPlan = dueOf(row({ paid: 400, balance: 400, bookedAt: hoursAgo(400), payments: [pay('SUCCEEDED', 400, hoursAgo(400), hoursAgo(400)), pay('PENDING', 400, hoursOn(200))] }), now)
eq('half paid, the rest scheduled for later: on schedule, nobody chased', [onPlan.state, onPlan.nextPayment], ['scheduled', hoursOn(200)])
const second = dueOf(row({ paid: 400, balance: 400, bookedAt: hoursAgo(400), payments: [pay('SUCCEEDED', 400, hoursAgo(400), hoursAgo(400)), pay('PENDING', 400, hoursAgo(10))] }), now)
eq('the second payment has come due: 48 hours from its day', [second.state, second.deadline, second.why], ['collect', hoursOn(38), 'a scheduled payment is past its day'])
eq('and overdue after those 48 hours', dueOf(row({ paid: 400, payments: [pay('PENDING', 400, hoursAgo(60))] }), now).hoursLate, 12)
eq('nothing paid and the first payment scheduled for later: the booking clock still runs', dueOf(row({ bookedAt: hoursAgo(72), payments: [pay('PENDING', 412, hoursOn(300))] }), now).state, 'overdue')
eq('nothing paid, the charge pending since the day it was booked: the booking clock', [dueOf(row({ bookedAt: hoursAgo(300), payments: [pay('PENDING_AUTH', 412, hoursAgo(300))] }), now).state, dueOf(row({ bookedAt: hoursAgo(300), payments: [pay('PENDING_AUTH', 412, hoursAgo(300))] }), now).hoursLate], ['overdue', 252])
eq('part paid with no schedule for the rest: the booking clock', dueOf(row({ paid: 100, bookedAt: hoursAgo(72) }), now).why, 'balance with no payment scheduled')
// A three-month stay: a third paid, and the only thing on the schedule is the deposit hold at arrival.
const longStay = dueOf(row({ paid: 10000, balance: 20000, bookedAt: hoursAgo(1900), payments: [pay('SUCCEEDED', 10000, hoursAgo(1900), hoursAgo(1900)), pay('PENDING', 350, hoursOn(700), null, true)] }), now)
eq('the deposit hold is not a payment plan', [longStay.state, longStay.why], ['overdue', 'balance with no payment scheduled'])
eq('a schedule that covers only part of the balance is not on schedule', dueOf(row({ paid: 100, balance: 900, bookedAt: hoursAgo(100), payments: [pay('PENDING', 300, hoursOn(50))] }), now).state, 'overdue')
// A failed charge that was retried and paid leaves only the small remainder, with no failure to report.
const retried = dueOf(row({ paid: 5897.87, balance: 109.37, bookedAt: hoursAgo(260), payments: [pay('FAILED', 5897.87, hoursAgo(270)), pay('SUCCEEDED', 5897.87, hoursAgo(250), hoursAgo(250))] }), now)
eq('failed, then paid: the remainder is a balance with nothing scheduled', [retried.state, retried.why], ['overdue', 'balance with no payment scheduled'])
eq('failed and never paid says so', dueOf(row({ bookedAt: hoursAgo(5), payments: [pay('FAILED', 412, hoursAgo(5))] }), now).why, 'the payment failed')
eq('a paid, a cancelled, a failed, a zero and a hold are not open', openPayments([pay('SUCCEEDED', 5, hoursAgo(1)), pay('PENDING', 5, hoursAgo(1), hoursAgo(1)), pay('CANCELLED', 5, hoursAgo(1)), pay('FAILED', 5, hoursAgo(1)), pay('PENDING', 0, hoursAgo(1)), pay('PENDING', 350, hoursOn(9), null, true)]), [])
eq('open payments, earliest first', openPayments([pay('PENDING', 5, hoursOn(9)), pay('PENDING_AUTH', 7, hoursAgo(3))]).map(p => p.amount), [7, 5])

// Left alone
eq('waived', dueOf(row({ tracking: 'waived', bookedAt: hoursAgo(500) }), now).state, 'skip')
eq('a dollar or less is nothing owed', dueOf(row({ balance: 0.5 }), now).state, 'skip')

// The list
const A = row({ id: 'A', unit: 'Eden 1101', bookedAt: hoursAgo(120) })                         // overdue 72h
const B = row({ id: 'B', unit: 'Capri 205', guest: 'John Smith', source: 'manual', balance: 1240 })  // collect, 38h left
const C = row({ id: 'C', unit: 'Arya 1704', bucket: 'in_house', checkIn: '2026-11-30', balance: 90 }) // in the unit
const D = row({ id: 'D', paid: 400, balance: 400, payments: [pay('PENDING', 400, hoursOn(200))] })           // on schedule
const E = row({ id: 'E', tracking: 'waived' })
const items = watchItems([B, D, A, E, C], now)
eq('in the unit first, then overdue, then inside the 48 hours; scheduled and waived are out', items.map(i => i.id), ['C', 'A', 'B'])

// When it speaks
const empty = cleanWatchState(null)
const d1 = decide(items, empty, '2026-12-02', 15)
eq('first sight: everything is new, in the morning list', [d1.post, d1.fresh, d1.crossed, d1.why], [true, ['C', 'A', 'B'], [], 'morning list (3 new)'])
const s1 = nextWatchState(items, empty, '2026-12-02', now, true)
eq('remembered, with which were said as overdue', [s1.seen.A.overdueSaid, s1.seen.C.overdueSaid, s1.seen.B.overdueSaid, s1.lastDay], [true, true, false, '2026-12-02'])
eq('an hour later, nothing', [decide(items, s1, '2026-12-02', 16).post, decide(items, s1, '2026-12-02', 16).why], [false, 'already said today'])
const later = '2026-12-04T22:00:00.000Z'
const items2 = watchItems([B, A, C], later)
const d2 = decide(items2, s1, '2026-12-04', 17)
eq('B passes its 48 hours: it leads the next morning list', [d2.post, d2.crossed, d2.why], [true, ['B'], 'morning list (1 now overdue)'])
ok('once a day: a new one the same day waits for tomorrow (2026-12-13)', !decide(items.concat(watchItems([row({ id: 'N' })], now)), s1, '2026-12-02', 18).post)
eq('the next morning, before nine: not yet', [decide(items, s1, '2026-12-03', MORNING_HOUR - 1).post, decide(items, s1, '2026-12-03', MORNING_HOUR - 1).why], [false, 'before the morning list'])
eq('at nine: the morning list', [decide(items, s1, '2026-12-03', MORNING_HOUR).post, decide(items, s1, '2026-12-03', MORNING_HOUR).why], [true, 'morning list'])
ok('a new one before nine waits for nine', !decide(items.concat(watchItems([row({ id: 'N' })], now)), s1, '2026-12-03', 8).post)
eq('nothing owed: nothing said, morning or not', decide([], s1, '2026-12-03', 10).post, false)
const paidOff = nextWatchState(watchItems([A], now), s1, '2026-12-02', now, false)
ok('a paid reservation is forgotten', !paidOff.seen.B && !paidOff.seen.C && !!paidOff.seen.A)
const notSent = nextWatchState(items, empty, '2026-12-02', now, false)
ok('a message that did not go out marks nothing', !Object.keys(notSent.seen).length && notSent.lastDay === '')
ok('so it is said on the next run', decide(items, notSent, '2026-12-02', 16).post)
// Group blocks weekly (2026-12-13)
const wkBlk = ['G1', 'G2', 'G3'].map((id, k) => row({ id, unit: '17WEST ' + (401 + k), guest: 'Alpha Group', source: 'manual', balance: 1000, checkIn: '2027-02-10', bookedAt: '2026-12-01T15:00:00Z' }))
const wkItems = watchItems([...wkBlk, B], now)
const wkState = nextWatchState(wkItems, empty, '2026-12-08', now, true)
const wkTue = dailyItems(wkItems, { fresh: [], crossed: [] }, '2026-12-15')
eq('Tuesday: the unchanged group block is held back', [wkTue.shown.map(i => i.id), wkTue.held.length, wkTue.held[0].ids.length], [['B'], 1, 3])
eq('Monday: everything', dailyItems(wkItems, { fresh: [], crossed: [] }, '2026-12-14').shown.length, 4)
eq('a new group block shows any day', dailyItems(wkItems, { fresh: ['G2'], crossed: [] }, '2026-12-15').shown.length, 4)
ok('held blocks are one line at the bottom', /1 group block \(17WEST · 3 reservations\) listed Mondays\./.test(watchMessage(wkTue.shown, { fresh: [], crossed: [] }, 'u', '', wkTue.held).body))
ok('state keeps the block', !!wkState.seen.G1)

// The words
const m = watchMessage(items, d1, 'https://x.test', '<!subteam^S1> <@U1>')
const L = m.body.split('\n')
eq('the headline counts both kinds', L[0], ':credit_card: *Unpaid reservations: 2 overdue, 1 to collect within 48 hours*')
eq('in the unit: collect now', L[1], '• *Arya 1704* · Maria G. · Vrbo · in the unit now · *$90 owed* · collect now')
eq('overdue by days', L[2], '• *Eden 1101* · Maria G. · Vrbo · arrives Dec 20 · *$412 owed* · overdue 3 days')
eq('inside the 48 hours: collect by, in Eastern time', L[3], '• *Capri 205* · John S. · Direct · arrives Dec 20 · *$1,240 owed* · collect by Fri 5:00 AM')
ok('the total, the link and the tags', L[4].startsWith('$1,742 owed in all. Collect each within 48 hours') && L[5] === '<https://x.test/reservations/unpaid|Open Unpaid>' && L[6] === '<!subteam^S1> <@U1>')
eq('the summary', m.summary, '3 unpaid reservations: 2 overdue, 1 to collect within 48 hours')
const mNew = watchMessage(items2, { fresh: [], crossed: ['B'] }, 'https://x.test', 'T')
ok('what changed leads the list', mNew.body.split('\n')[1].startsWith('• *Capri 205*') && mNew.body.split('\n')[1].includes('overdue 12 hours'))
const one = watchMessage(watchItems([row({ id: 'Z', bookedAt: hoursAgo(1) })], now), { fresh: ['Z'], crossed: [] }, 'https://x.test')
ok('one reservation reads singular and has no new tag on its only line', one.body.startsWith(':credit_card: *Unpaid reservation: 1 to collect within 48 hours*') && !one.body.includes('*new*'))
const mix = watchMessage(items, { fresh: ['B'], crossed: [] }, 'https://x.test')
ok('a new one among old ones is marked new and comes first', mix.body.split('\n')[1].includes('Capri 205') && mix.body.split('\n')[1].endsWith('*new*'))
ok('what CCS already did shows on the line', lineText(watchLines([{ ...items[1], tracking: 'promised' }])[0], false).endsWith('overdue 3 days · promised'))
ok('a failed charge is named on the line', lineText(watchLines(watchItems([row({ bookedAt: hoursAgo(5), payments: [pay('FAILED', 412, hoursAgo(5))] })], now))[0], false).endsWith('· payment failed'))
const many = watchItems(Array.from({ length: 15 }, (_, i) => row({ id: 'M' + i, guest: 'Person' + i + ' Smith', bookedAt: hoursAgo(100 + i) })), now)
ok('twelve lines, then the count of the rest', watchMessage(many, { fresh: [], crossed: [] }, 'u').body.includes('…and 3 more on the Unpaid page'))
ok('names are escaped for Slack', lineText(watchLines([{ ...items[0], unit: 'A <b> & C' }])[0], false).includes('A &lt;b&gt; &amp; C'))

// One guest, many units booked the same day: one line
const gblk = watchItems([
  row({ id: 'G1', unit: '17WEST - 404 - 2BR', guest: 'Hawk Eye', source: 'manual', checkIn: '2027-02-28', balance: 7000, bookedAt: hoursAgo(336) }),
  row({ id: 'G2', unit: '17WEST - 501 - 3BR', guest: 'Hawk Eye', source: 'manual', checkIn: '2027-03-07', balance: 9000, bookedAt: hoursAgo(336.1) }),
  row({ id: 'G3', unit: '17WEST - 502 - 3BR', guest: 'Hawk Eye', source: 'manual', checkIn: '2027-03-16', balance: 14000, bookedAt: hoursAgo(336.2) }),
  row({ id: 'G4', unit: 'Eden 1101', guest: 'Someone Else', bookedAt: hoursAgo(336) }),
], now)
const gl = watchLines(gblk)
eq('three reservations, one line, with the place, the dates and the total', lineText(gl.find(l => l.ids.length === 3), false), '• *17WEST · 3 reservations* · Hawk E. · Direct · arrives Feb 28 to Mar 16 · *$30,000 owed* · overdue 12 days')
eq('another guest keeps a line of their own', gl.length, 2)
ok('the headline still counts reservations, not lines', watchMessage(gblk, { fresh: [], crossed: [] }, 'u').body.startsWith(':credit_card: *Unpaid reservations: 4 overdue*'))
ok('units in different buildings group without a place', lineText(watchLines(watchItems([row({ id: 'H1', unit: 'Eden 1', guest: 'Pat Doe', bookedAt: hoursAgo(100) }), row({ id: 'H2', unit: 'Capri 9', guest: 'Pat Doe', bookedAt: hoursAgo(100) })], now))[0], false).startsWith('• *2 reservations* · Pat D.'))
ok('a group is new when any of its reservations is', watchMessage(gblk, { fresh: ['G2'], crossed: [] }, 'u').body.split('\n')[1].includes('17WEST · 3 reservations') && watchMessage(gblk, { fresh: ['G2'], crossed: [] }, 'u').body.split('\n')[1].endsWith('*new*'))
eq('guest names are cut to a first name and an initial', [shortGuest('Maria Gonzalez'), shortGuest('Cher'), shortGuest('  '), shortGuest('Ana María de la Cruz'), shortGuest('antonio'), shortGuest('david lee')], ['Maria G.', 'Cher', 'Guest', 'Ana C.', 'Antonio', 'David L.'])
eq('channel words', [channelWord('vrbo'), channelWord('HomeAway'), channelWord('google'), channelWord('manual'), channelWord('website')], ['Vrbo', 'Vrbo', 'Google', 'Direct', 'Direct'])
eq('how late', [lateWord(0), lateWord(1), lateWord(47), lateWord(48), lateWord(200)], ['overdue', 'overdue 1 hour', 'overdue 47 hours', 'overdue 2 days', 'overdue 8 days'])
ok('48 hours', COLLECT_HOURS === 48)

// The saved state survives junk
eq('junk in, an empty state out', cleanWatchState('nope'), { seen: {}, lastDay: '', lastRun: null, lastError: null })

// ── channel and window (Jon 2026-12-15: "push to unpaid chat ... should show next 7 days") ──────
eq('unset config keeps the old way', W.cleanUnpaidConfig(null), { channelId: null, days: null })
eq('a channel and days', W.cleanUnpaidConfig({ channelId: 'C0TESTCHAN1', days: 7 }), { channelId: 'C0TESTCHAN1', days: 7 })
eq('as text JSON too', W.cleanUnpaidConfig('{"channelId":"G0TESTCHAN2","days":"7"}'), { channelId: 'G0TESTCHAN2', days: 7 })
eq('a name is not a channel id', W.cleanUnpaidConfig({ channelId: '#unpaid', days: 0 }), { channelId: null, days: null })
const R = (id, checkIn) => ({ id, checkIn })
const win = W.withinDays([R('a', '2026-12-14'), R('b', '2026-12-15'), R('c', '2026-12-22'), R('d', '2026-12-23'), R('e', '2027-03-01')], '2026-12-15', 7)
eq('in-house, today and the 7th day are in', win.near.map(x => x.id), ['a', 'b', 'c'])
eq('the rest are counted', [win.later, win.until], [2, '2026-12-22'])
eq('no window, everything', W.withinDays([R('a', '2027-03-01')], '2026-12-15', null).near.length, 1)
eq('a stay with no date stays in', W.withinDays([R('x', '')], '2026-12-15', 7).near.length, 1)
const DUE = { state: 'overdue', why: 'test', deadline: null }
const oneU = { id: 'z1', unit: 'Harbor 101', guest: 'Pat Q', source: 'Vrbo', checkIn: '2026-12-16', balance: 100, paid: 0, bookedAt: '2026-12-01T00:00:00Z', bucket: 'upcoming', tracking: 'none', payments: [], due: DUE }
const msg = W.watchMessage([oneU], { fresh: [], crossed: [] }, 'https://x.test', '', [], { count: 3, until: '2026-12-22' }).body
ok('the message counts the later ones', /3 more unpaid reservations arrive after Dec 22/.test(msg))
ok('none later, no line', !/more unpaid reservation/.test(W.watchMessage([oneU], { fresh: [], crossed: [] }, 'https://x.test').body))

const CH = (o) => ({ ok: true, channel: { id: 'G0TESTCHAN2', is_private: true, ...o } })
ok('a private room is used', W.safeUnpaidChannel(CH({}), 'G0TESTCHAN2'))
ok('a public room is not', !W.safeUnpaidChannel(CH({ is_private: false }), 'G0TESTCHAN2'))
ok('a shared room is not', !W.safeUnpaidChannel(CH({ is_ext_shared: true }), 'G0TESTCHAN2'))
ok('no answer is not', !W.safeUnpaidChannel({ ok: false, error: 'not_in_channel' }, 'G0TESTCHAN2'))
ok('another id is not', !W.safeUnpaidChannel(CH({}), 'G0OTHER0001'))
ok('#vr-gm never', !W.safeUnpaidChannel({ ok: true, channel: { id: 'C04JB4FG6JD', is_private: true } }, 'C04JB4FG6JD'))

console.log(`unpaid-watch: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
