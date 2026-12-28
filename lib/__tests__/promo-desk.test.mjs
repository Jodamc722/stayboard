// node lib/__tests__/promo-desk.test.mjs
// NEW BOOKINGS ON A PROMOTION (Jon, 2026-12-22 and 2026-12-28): what waits for an answer, one press for a
// whole promotion, the opt-out list, a promotion that is still on after opting out, and answers that last.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const P = await import('../promo-desk-rules.ts')
const X = await import('../expedia-watch-rules.ts')
const D = await import('../desk-extras-rules.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const today = '2026-12-28', now = '2026-12-28T17:00:00.000Z'
const row = (id, o = {}) => ({ id, listingId: 'L' + id, unit: 'Unit ' + id, building: 'Marlin', channel: 'Airbnb', promo: 'Early bird', off: 100, pct: 10, nights: 3, booked: '2026-12-27', checkIn: '2027-02-10', ...o })
const saved = (rows, first = {}) => ({ at: now, rows, first, error: null })
const old = { 'airbnb|early bird': '2026-10-01' }

// What waits
const v = P.promoView(saved([row('a'), row('b', { off: 50 }), row('c', { channel: 'Expedia', promo: 'New Year Sale', off: null, pct: null, booked: today }), row('d', { checkIn: '2026-12-20' }), row('e', { booked: '2026-11-01' })], { ...old, 'expedia|new year sale': today }), {}, today)
eq('arrived stays and bookings older than the window are not on it', v.waiting, 3)
eq('a promotion never seen before comes first', v.groups.map(g => g.promo), ['New Year Sale', 'Early bird'])
eq('first time we see it', v.groups.map(g => g.isNew), [true, false])
eq('dollars off add up, and Expedia has none', [v.off, v.groups[0].off, v.groups[1].off], [150, 0, 150])
eq('arriving today still counts', P.promoView(saved([row('t', { checkIn: today })]), {}, today).waiting, 1)
ok('a promotion with no first day known is not called new', P.promoView(saved([row('a')]), {}, today).groups[0].isNew === false)

// Answers
const rows = [row('a'), row('b'), row('c', { promo: 'EARLY  BIRD' })]
eq('capitals and spacing are one promotion', P.promoView(saved(rows, old), {}, today).groups.length, 1)
const kept = P.answer({}, rows, ['a', 'b', 'nope'], 'keep', 'b@x.test', now)
eq('only bookings on the desk can be answered', [kept.changed, Object.keys(kept.next)], [2, ['a', 'b']])
const v2 = P.promoView(saved(rows, old), kept.next, today)
eq('answered bookings leave; the next one still shows, with the last answer', [v2.waiting, v2.groups[0].said.v, v2.groups[0].said.day], [1, 'keep', today])
eq('undo puts them back', P.promoView(saved(rows, old), P.answer(kept.next, rows, ['a', 'b'], null, 'b@x.test', now).next, today).waiting, 3)
ok('the answers handed in are not changed', Object.keys(kept.next).length === 2)

// Opting out
const out = P.answer({}, rows, ['a', 'b'], 'optout', 'b@x.test', now)
const v3 = P.promoView(saved(rows, old), out.next, today)
eq('an opt-out waits as a job, one line per promotion with its listings', v3.optouts.map(o => [o.channel, o.promo, o.units, o.ids]), [['Airbnb', 'Early bird', ['Unit a', 'Unit b'], ['a', 'b']]])
const done = P.optOutDone(out.next, ['a', 'b', 'zz'], 'b@x.test', now)
eq('done clears it', [done.changed, P.promoView(saved(rows, old), done.next, today).optouts.length], [2, 0])
const later = [row('n', { listingId: 'La', booked: '2026-12-30' }), row('m', { listingId: 'Lm', booked: '2026-12-30' }), row('s', { listingId: 'Lb', booked: today })]
const v4 = P.promoView(saved(later, old), done.next, '2026-12-31')
eq('a booking made after the opt-out on that listing is still on it; other listings and the same day are not', [v4.groups[0].back, v4.groups[0].lines.filter(l => l.back).map(l => l.id)], [1, ['n']])

// Keeping
const ancient = { k: { ...kept.next.a, at: '2026-06-01T00:00:00Z' }, o: { ...out.next.a, at: '2026-06-01T00:00:00Z' }, od: { ...done.next.a, at: '2026-06-01T00:00:00Z' } }
eq('old answers go, an opt-out nobody did stays', Object.keys(P.prune(ancient, now)), ['o'])
eq('junk in, nothing out', [P.cleanAnswers('x'), P.cleanAnswers([1]), P.cleanAnswers({ a: { v: 'maybe' } }), P.cleanSaved(null)], [{}, {}, {}, { at: null, rows: [], first: {}, error: null }])
eq('answers survive the round trip', P.cleanAnswers(JSON.parse(JSON.stringify(done.next))), done.next)
eq('first seen moves earlier only', P.firstSeen({ 'airbnb|early bird': '2026-12-01' }, [row('a'), row('b', { booked: '2026-11-02' })]), { 'airbnb|early bird': '2026-11-02' })
eq('percent is off the rent before the promotion', [P.pctOff(110.7, 996.3), P.pctOff(98.2, 883.8), P.pctOff(null, 500), P.pctOff(50, 0)], [10, 10, null, null])

// The lines it reads
eq('two promotions on one booking, length of stay left out', X.otaPromoLines('vrbo', [{ title: 'Member Price', type: 'PROMOTION', amount: -177 }, { title: 'Mobile Price', type: 'PROMOTION', amount: -40 }, { title: 'Length of stay discount', type: 'LENGTH_OF_STAY_DISCOUNT', amount: -9 }]), [{ name: 'Member Price', off: 177 }, { name: 'Mobile Price', off: 40 }])
eq('the same line twice is one promotion', X.otaPromoLines('airbnb2', [{ title: 'Early bird', type: 'PROMOTION', amount: -10 }, { title: 'Early bird', type: 'PROMOTION', amount: -5 }]), [{ name: 'Early bird', off: 15 }])

// The Slack and email alert says a booking once, whatever site it came from (it forgot every site but Expedia)
{
  const st = X.cleanState({ alerted: { airbnb1: today, exp1: '2026-12-26', gone: '2026-12-20' } })
  eq('said yesterday or today is remembered without being in the Expedia cache; long past is dropped', Object.keys(X.nextState(X.study([], {}, today), st, today, now, false, {}).alerted), ['airbnb1', 'exp1'])
}

// Onboarding to-dos
const td = (id, due, high = false) => ({ id, title: id, owner: 'O', home: '', due, high, assignee: '' })
eq('soonest due first, high first on a day, no date last', D.sortTodos([td('none', ''), td('b', today), td('late', '2026-12-20'), td('a', today, true)]).map(x => x.id), ['late', 'a', 'b', 'none'])
eq('due words', [D.dueText('2026-12-27', today).text, D.dueText('2026-12-20', today).text, D.dueText(today, today).text, D.dueText('2027-01-04', today).text, D.dueText('', today)], ['1 day late', '8 days late', 'due today', 'due Jan 4', null])

console.log(`promo-desk: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
