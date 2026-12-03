// node lib/__tests__/fee-watch.test.mjs
// THE CLEANING FEE WATCH (Jon, 2026-12-02): which bookings came in with a low cleaning fee, the math,
// when the leadership room hears about it, and what the message reads.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const { flagOf, serviceOf, study, decide, nextState, cleanState, watchMessage, channelOf, noFeeExpected, usd } = await import('../fee-watch-rules.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const today = '2026-12-02'
let n = 0
const bk = (over = {}) => ({ id: 'r' + (++n), code: 'EXP-' + n, name: 'Elser 1712 - Studio', building: 'Elser', source: 'expedia', day: '2026-11-20', checkIn: '2026-11-22', nights: 2, charged: 18, listingFee: 140, ...over })

eq('channels', ['expedia', 'airbnb2', 'booking.com', 'vrbo', 'homeaway ca', 'be-api', 'Hotels.com'].map(channelOf), ['Expedia', 'Airbnb', 'Booking.com', 'Vrbo', 'Vrbo', 'Direct', 'Expedia'])
ok('owner stay expects no fee', noFeeExpected('owner-guest') && noFeeExpected('manual') && !noFeeExpected('airbnb2'))

// The math
const f = flagOf(bk())
eq('the $18 booking: short is listing fee minus charged', [f.charged, f.expected, f.short, f.channel], [18, 140, 122, 'Expedia'])
eq('cents are kept', flagOf(bk({ charged: 13.96 })).short, 126.04)
ok('Expedia at $130 on a $140 listing is not a flag ($10 short)', flagOf(bk({ charged: 130 })) === null)
ok('$110 on $136 is a flag ($26, 81%)', !!flagOf(bk({ charged: 110, listingFee: 136 })))
ok('$120 on $140 is not a flag (86%)', flagOf(bk({ charged: 120 })) === null)
ok('$40 on a $50 listing is not a flag ($10 short)', flagOf(bk({ charged: 40, listingFee: 50 })) === null)
eq('the Service line is split out of the invoice', serviceOf([{ title: 'Accommodation fare', amount: 208.92 }, { title: 'Host channel Fee', amount: -44.82 }, { title: 'Service', amount: 154.54 }, { title: 'Markup', amount: 62.68 }]), 154.54)
eq('no Service line', [serviceOf([{ title: 'Service', amount: 0 }, { title: 'Cleaning fee', amount: 130 }]), serviceOf(null)], [0, 0])
ok('a bundled fee at the normal amount is not a flag', flagOf(bk({ charged: 0, service: 172.18 })) === null)
eq('a bundled fee of $18 is the same error', (x => [x.charged, x.short, x.bundled])(flagOf(bk({ charged: 0, service: 18 }))), [18, 122, true])
ok('a bundled $112 on a $150 listing is a flag', flagOf(bk({ charged: 0, service: 112.15, listingFee: 150 }))?.short === 37.85)
ok('Expedia with neither line is a flag', flagOf(bk({ charged: 0 }))?.short === 140)
ok('Airbnb with no cleaning fee is a flag', flagOf(bk({ charged: 0, source: 'airbnb2' }))?.short === 140)
ok('owner stay is not a flag', flagOf(bk({ charged: 0, source: 'owner' })) === null)
ok('manual booking is not a flag', flagOf(bk({ charged: 0, source: 'manual' })) === null)
ok('exempt listing is not a flag', flagOf(bk({ exempt: true })) === null)
ok('listing with no fee is not a flag here', flagOf(bk({ listingFee: null })) === null)
ok('a higher fee is not a flag', flagOf(bk({ charged: 161 })) === null)

// The study
const all = [bk(), bk({ charged: 18, listingFee: 175, day: '2026-11-22' }), bk({ charged: 130 }), bk({ charged: 0, service: 141 }), bk({ charged: 0, service: 139.5 }),
  bk({ name: 'Capri 115/116', building: 'Capri', source: 'airbnb2', charged: 0, listingFee: 180, day: '2026-11-14' }),
  bk({ day: '2026-10-20' }), bk({ source: 'owner', charged: 0 })]
const s = study(all, today)
eq('window', [s.from, s.to], ['2026-11-02', '2026-12-02'])
eq('looked leaves out the old booking and the owner stay', s.looked, 6)
eq('three flags', s.flags.length, 3)
eq('total short', s.short, 122 + 157 + 180)
eq('groups, largest first', s.groups.map(g => [g.building, g.channel, g.n, g.short]), [['Elser', 'Expedia', 2, 279], ['Capri', 'Airbnb', 1, 180]])
eq('group ranges', [s.groups[0].minExpected, s.groups[0].maxExpected, s.groups[0].first, s.groups[0].last], [140, 175, '2026-11-20', '2026-11-22'])
eq('bundled Expedia bookings are counted', s.bundled, { n: 2, of: 5 })
eq('newest first', s.flags[0].day, '2026-11-22')

// When it speaks
let st = cleanState(null)
let d = decide(s, st, today)
ok('first sight posts all three', d.post && d.fresh.length === 3)
ok('a message that did not go out marks nothing', Object.keys(nextState(s, st, today, 'now', false).seen).length === 0)
st = nextState(s, st, today, '2026-12-02T15:00:00Z', true)
ok('said once', !decide(s, st, today).post)
ok('the desk picture is kept', cleanState(JSON.parse(JSON.stringify(st))).last.flags.length === 3)
const more = study(all.concat([bk({ id: 'new1', day: '2026-12-02', charged: 15.86 })]), today)
d = decide(more, st, today)
eq('only the new booking is new', d.fresh, ['new1'])
ok('Monday recap once', decide(s, st, '2026-12-07').post && decide(s, st, '2026-12-07').why === 'Monday recap' && !decide(s, { ...st, lastDay: '2026-12-07' }, '2026-12-07').post)
ok('a quiet window says nothing, Monday or not', !decide(study([bk({ charged: 130 })], '2026-12-07'), cleanState(null), '2026-12-07').post)
ok('a booking that left the window is forgotten', !('r1' in nextState(study(all, '2026-12-25'), st, '2026-12-25', 'now', true).seen))

// The words
const m = watchMessage(more, d.fresh, 'https://x.test', 'cc <@U1>')
ok('headline counts and totals', m.body.startsWith(':red_circle: *4 bookings came in with a low cleaning fee* · $583 short · 1 new'))
ok('group line', m.body.includes('• *Elser · Expedia* · 3 bookings charged $15.86 to $18, listing fee $140 to $175 · $403 short · booked Nov 20 to Dec 2'))
ok('new booking line', m.body.includes('*New:*') && m.body.includes('charged $15.86 of $140'))
ok('Expedia note, link and cc', m.body.includes('2 of 6 Expedia bookings carry the fee as one "Service" line') && m.body.includes('<https://x.test/admin|Open the list>') && m.body.endsWith('cc <@U1>'))
eq('summary', m.summary, '4 bookings with a low cleaning fee, $583 short')
ok('first message has no separate New list', !watchMessage(s, s.flags.map(x => x.id), 'https://x.test').body.includes('*New:*'))
eq('usd', [usd(18), usd(13.96), usd(2941)], ['$18', '$13.96', '$2,941'])

console.log(`fee-watch: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
