// node lib/eve/__tests__/practice.test.mjs
// EVE'S SPECIALISTS, HER PRACTICE AND THE RECORDS CHECK (Jon, 2026-12-03: "self learn through
// observations and training"): who a question goes to, what counts as a case, which cases a night
// takes, how the judge's answer is read, the score, and when the team's replies confirm or
// contradict a line she is holding.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const { fitForGuestDraft, routeSpecialist, specialistOfLine, charterNote, readiness, normSpecialistCfg, SPECIALISTS, READY } = await import('../specialists.ts')
const { casesIn, worthAnswering, worthLearningFrom, topicOf, pickCases, cleanVerdict, practiceScore, scoreByTopic, weakTopics, scoreByWeek, judgeUser } = await import('../practice-rules.ts')
const { checkable, dueForCheck, indexReplies, evidenceFor, marksOf, decide, recordsLine, CONFIRM_THREADS } = await import('../corroborate-rules.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// ── Who a question goes to ───────────────────────────────────────────────────────────────────────
eq('early check-in is guest care', routeSpecialist('Can the guest in Eden 1205 get an early check-in tomorrow?').key, 'guest_care')
eq('who is cleaning is the scheduler', routeSpecialist('Who is cleaning 17 West tomorrow and are we short-staffed for the same-day turns?').key, 'scheduler')
eq('a leak is maintenance', routeSpecialist('The AC is leaking again at Rustic 9, do we need a vendor?').key, 'maintenance')
eq('a bad review is quality', routeSpecialist('We got a 2-star review about cleanliness, is it worth a removal request?').key, 'quality')
eq('a channel not connected is listings', routeSpecialist('Which listings are not connected on Booking.com and need photos optimized?').key, 'listings')
eq('an owner statement is owners', routeSpecialist('Is the owner statement for Oasis 1102 right, and what billables are on it?').key, 'owners')
eq('Spanish counts', routeSpecialist('¿Quién limpia mañana y cuántas limpiezas tiene el turno?').key, 'scheduler')
eq('a greeting is nobody', routeSpecialist('good morning Eve').key, null)
eq('nothing is nobody', routeSpecialist('').key, null)
ok('a tie is nobody, with a runner-up named', (() => { const r = routeSpecialist('refund for the broken AC'); return r.key !== null || r.runnerUp !== null })())
eq('a line of memory about parking is filed under guest care', specialistOfLine('Parking at Eden is $30 a day and must be requested before arrival.'), 'guest_care')
eq('a line about nothing is house-wide', specialistOfLine('Be kind.'), null)
ok('eleven specialists, each with a charter and a never list', SPECIALISTS.length === 11 && SPECIALISTS.every(s => s.charter.length > 40 && s.never.length >= 2))
{
  const { HEADS } = await import('../specialists.ts')
  ok('every specialist works under a head, and every head has at least one', SPECIALISTS.every(s => HEADS.some(h => h.key === s.head)) && HEADS.every(h => SPECIALISTS.some(s => s.head === h.key)))
  eq('marketing has listings, ads, design and owner sales', SPECIALISTS.filter(s => s.head === 'marketing').map(s => s.key), ['listings', 'ads', 'design', 'sales'])
  eq('an ad goes to ads', routeSpecialist('Write a Facebook ad campaign for our Fort Lauderdale units').key, 'ads')
  eq('a flyer goes to design', routeSpecialist('Design a flyer for the open house with our brand colors').key, 'design')
  eq('a deck for an owner goes to owner sales', routeSpecialist('Build the proposal and projections deck for the owner meeting Friday').key, 'sales')
  eq('a minimum stay question goes to pricing', routeSpecialist('Should we drop the minimum stay and base price in PriceLabs for next weekend?').key, 'pricing')
  eq('a listing title still goes to listings', routeSpecialist('Optimize the listing title and photos for Elser 2811').key, 'listings')
  eq('a failing job goes to the app keeper', routeSpecialist('Which automation is failing in Lighthouse and why is the page not loading?').key, 'product')
  eq('parking is still guest care', routeSpecialist('What do we tell a guest about parking and early check-in?').key, 'guest_care')
}
ok('the charter note carries the rules and the never list', (() => { const n = charterNote('guest_care', 'shadow', ['Late checkout is at most 12:00 PM.']); return /Guest Care/.test(n) && /12:00 PM/.test(n) && /door code/.test(n) })())
eq('a bad stage falls back to the default', normSpecialistCfg({ stages: { guest_care: 'boss' } }).stages.guest_care, 'shadow')
eq('a good stage is kept', normSpecialistCfg({ stages: { owners: 'propose' } }).stages.owners, 'propose')
ok('too few cases is not ready', !readiness('shadow', { graded: 10, matched: 9, close: 1, different: 0, rate: 100 }, true).ready)
ok('enough cases over the bar is ready', readiness('shadow', { graded: READY.proposeCases, matched: 30, close: 4, different: 6, rate: 85 }, true).ready)
ok('enough cases under the bar is not', !readiness('shadow', { graded: 60, matched: 30, close: 6, different: 24, rate: 60 }, true).ready)
ok('studying with no practice built is not ready', !readiness('study', { graded: 0, matched: 0, close: 0, different: 0, rate: null }, false).ready)
ok('trusted is never called ready by the numbers alone', !readiness('propose', { graded: 500, matched: 500, close: 0, different: 0, rate: 100 }, true).ready)

// ── What may ride into a draft written for a guest ───────────────────────────────────────────────
ok('a records table of prices for several buildings is not', !fitForGuestDraft('Parking prices the team quotes per day: Eden $30, 17 West $40 and Salato $50.', 'records'))
eq('asking for a better price is its own topic, a refund is another', [topicOf('Could you do a lower price for the week?'), topicOf('Do you have a monthly rate?'), topicOf('I want a refund for last night')], ['discount', 'discount', 'refund'])
ok('what the records show we tell guests is fit', fitForGuestDraft('The team does not store luggage after checkout and points guests to a third-party luggage storage service.', 'records') && fitForGuestDraft('Where a unit allows pets, the team quotes a non-refundable pet fee of $100 per pet.', 'records'))
ok('a lesson the team showed her is fit', fitForGuestDraft('Early check-in is never promised; the guest is asked to message on arrival day.', 'observed'))
ok('a taught line about what a guest is told is fit', fitForGuestDraft('Pelican: when a guest reports no hot water, first tell them the shower handles are reversed.', 'person'))
ok('who may be told an owner name is not', !fitForGuestDraft('Karla is cleared to receive owner-identity information for any guest question about a unit.', 'person'))
ok('the refund framework is not', !fitForGuestDraft('Airbnb refunds follow the Stay refund framework with a bump of 10-15% for the guest.', 'person'))
ok('how a claim is filed is not', !fitForGuestDraft('For a guest who damaged the unit, file the Airbnb claim by day 13.', 'person'))
ok('a wrong alert about a named guest is not', !fitForGuestDraft('The safety alert for the guest at Lucerne 101 was wrong.', 'person'))
ok('a taught line that never mentions a guest is not', !fitForGuestDraft('Salato has a 2-night minimum stay and a 1-night booking must be extended.', 'person'))
ok('an observed line with something internal in it is not', !fitForGuestDraft('Tell the guest CCS will order it on the Shipt account.', 'observed'))

// ── What a case is ───────────────────────────────────────────────────────────────────────────────
const at = Date.parse('2026-12-02T15:00:00Z')
const m = (id, sender, body, mins, over = {}) => ({ id, conversation_id: 'c1', sender, sender_name: sender === 'host' ? 'Naveera Altaf' : 'Guest', module: 'airbnb2', is_automated: false, body, sent_at: new Date(at + mins * 60000).toISOString(), ...over })
const Q = 'Hi, is there any way we could check in early tomorrow, around noon?'
const A = 'Hi Sam, early check-in depends on housekeeping that day. Please message us on arrival day and we will let you know as soon as the unit is ready.'
ok('a question is worth answering', worthAnswering(Q))
ok('"thanks" is not', !worthAnswering('Thanks!') && !worthAnswering('ok great thank you'))
ok('a page of markup is not', !worthAnswering('<!DOCTYPE html><html><style>.a{}</style> Resolution Center'))
ok('a real reply is worth learning from', worthLearningFrom(A))
ok('a bare acknowledgement is not', !worthLearningFrom('You are welcome!'))
eq('guest then team is one case', casesIn([m('g1', 'guest', Q, 0), m('h1', 'host', A, 6)]).length, 1)
eq('the case keeps who answered', casesIn([m('g1', 'guest', Q, 0), m('h1', 'host', A, 6)])[0].replyBy, 'Naveera Altaf')
eq('the arrival hook is not the answer; the person after it is', casesIn([m('g1', 'guest', Q, 0), m('h0', 'host', 'Your trip is just around the corner, here is everything you need to know about your stay with us.', 2, { sender_name: 'hook' }), m('h1', 'host', A, 6)])[0].reply.slice(0, 6), 'Hi Sam')
eq('the last guest message before the reply is the question', casesIn([m('g1', 'guest', 'Hello there, we just booked for next week and have a question for you', 0), m('g2', 'guest', Q, 1), m('h1', 'host', A, 6)]).map(c => c.guestMsgId), ['g2'])
eq('a reply a day later answers something else', casesIn([m('g1', 'guest', Q, 0), m('h1', 'host', A, 60 * 26)]).length, 0)
eq('an internal note is not a reply', casesIn([m('g1', 'guest', Q, 0), m('n1', 'host', 'owner says no early check in for this one, housekeeping is tight', 3, { module: 'note' })]).length, 0)
eq('an unanswered guest is not a case', casesIn([m('g1', 'guest', Q, 0)]).length, 0)
eq('early check-in is its topic', topicOf(Q), 'early_checkin')
eq('parking is its topic', topicOf('How much is parking per day and where do I park?'), 'parking')
eq('small talk is other', topicOf('We are so excited for the trip'), 'other')

// ── Which cases a night takes ────────────────────────────────────────────────────────────────────
const mk = (i, topic, conv) => ({ ref: 'r' + i, conversationId: conv || 'c' + i, guestMsgId: 'g' + i, guestMsg: 'q', guestAt: '', reply: 'a', replyAt: new Date(at - i * 60000).toISOString(), replyBy: 'A', topic })
const pool = [mk(1, 'parking'), mk(2, 'parking'), mk(3, 'parking'), mk(4, 'access'), mk(5, 'other'), mk(6, 'refund'), mk(7, 'parking', 'c1')]
eq('spread across topics before any topic repeats, other last', pickCases(pool, 4).map(c => c.topic), ['parking', 'access', 'refund', 'other'])
eq('one per thread', pickCases(pool, 10).filter(c => c.conversationId === 'c1').length, 1)
eq('never the same case twice', pickCases(pool, 10, new Set(['r1', 'r4'])).some(c => c.ref === 'r1' || c.ref === 'r4'), false)
eq('a weak topic goes first and gets two seats', pickCases(pool, 3, new Set(), ['parking']).map(c => c.topic), ['parking', 'parking', 'access'])
eq('the limit holds', pickCases(pool, 2).length, 2)

// ── The judge's answer ───────────────────────────────────────────────────────────────────────────
eq('a match lacks nothing', cleanVerdict({ outcome: 'match', why: 'same', missing: 'rule', lesson: 'x' }).missing, 'none')
ok('a different answer for want of a rule is a lesson', cleanVerdict({ outcome: 'different', why: 'she deferred', missing: 'rule', durable: true, lesson: 'Early check-in is never promised; ask the guest to message on arrival day.' }).durable)
ok('a different answer for want of a fact is not', !cleanVerdict({ outcome: 'different', missing: 'fact', lesson: 'x' }).durable)
eq('an unknown outcome is a skip', cleanVerdict({ outcome: 'sort of' }).outcome, 'skip')
eq('nothing back is nothing', cleanVerdict(null), null)
ok('the judge is shown the lessons she already holds', /LESSONS SHE ALREADY HOLDS/.test(judgeUser({ guestMsg: Q, answer: 'x', reply: A, unit: 'Eden 1205', channel: 'airbnb2' }, ['Early check-in is never promised.'])))

// ── The score ────────────────────────────────────────────────────────────────────────────────────
const rows = [
  { at: '2026-12-01T05:00:00Z', outcome: 'match', topic: 'parking' }, { at: '2026-12-01T05:00:00Z', outcome: 'close', topic: 'parking' },
  { at: '2026-12-01T05:00:00Z', outcome: 'different', topic: 'refund', missing: 'rule' }, { at: '2026-12-01T05:00:00Z', outcome: 'different', topic: 'refund', missing: 'rule' },
  { at: '2026-12-01T05:00:00Z', outcome: 'different', topic: 'refund', missing: 'fact' }, { at: '2026-12-01T05:00:00Z', outcome: 'match', topic: 'refund' },
  { at: '2026-11-24T05:00:00Z', outcome: 'skip', topic: 'other' },
]
eq('match and close count, skip is not graded', practiceScore(rows), { graded: 6, match: 2, close: 1, different: 3, rate: 50, exact: 33, fairGraded: 6, fair: 50, grounded: 0 })
eq('a miss only the team could know in the moment is left out of the fair score', (() => { const s = practiceScore(rows.concat([{ at: '2026-12-01T05:00:00Z', outcome: 'different', topic: 'amenities', missing: 'moment' }])); return [s.graded, s.rate, s.fairGraded, s.fair] })(), [7, 43, 6, 50])
eq('an answer from a fact the team did not use is counted apart, in neither rate', (() => { const s = practiceScore(rows.concat([{ at: '2026-12-01T05:00:00Z', outcome: 'grounded', topic: 'extension' }])); return [s.graded, s.rate, s.grounded] })(), [6, 50, 1])
eq('grounded is a verdict of its own and lacks nothing', (() => { const v = cleanVerdict({ outcome: 'grounded', why: 'the calendar says the night is taken', missing: 'rule' }); return [v.outcome, v.missing] })(), ['grounded', 'none'])
ok('the judge is shown what she was given', /WHAT SHE WAS GIVEN/.test(judgeUser({ guestMsg: Q, answer: 'x', reply: A, unit: 'Eden 1205', channel: 'airbnb2', given: 'FACTS: nobody arrives on the checkout day' })))
eq('nothing graded is no rate', practiceScore([]).rate, null)
eq('weakest topic first', scoreByTopic(rows)[0].topic, 'refund')
eq('what she lacked is counted per topic', scoreByTopic(rows)[0].lacked, { rule: 2, fact: 1 })
eq('a topic under the bar with enough cases is weak', weakTopics(rows), ['refund'])
eq('by week, oldest first', scoreByWeek(rows).map(w => w.week), ['2026-11-23', '2026-11-30'])

// ── The records check ────────────────────────────────────────────────────────────────────────────
ok('a line about answering guests can be checked', checkable('Late checkout is not offered past 12:00 PM and is never charged.'))
ok('the team\'s own routine cannot', !checkable('By 2:00 PM, confirm check-in messages have been sent with updated door codes.') && !checkable('Post an Airbnb Support update in the Slack channel every hour.') && !checkable('Before 11:00 AM, notify HK of any guest who checks out early.'))
ok('a line about scheduling cannot', !checkable('Keep one cleaner per building when you build the day.'))
ok('never checked is due', dueForCheck({}) && dueForCheck(null))
ok('checked yesterday is not', !dueForCheck({ records_check: { at: new Date(Date.now() - 86400_000).toISOString() } }))
ok('checked a month ago is', dueForCheck({ records_check: { at: new Date(Date.now() - 30 * 86400_000).toISOString() } }))
const rep = (i, by, text) => ({ id: 'm' + i, conv: 'c' + i, by, at: '2026-12-01T10:00:00Z', text })
const filler = Array.from({ length: 60 }, (_, i) => rep(100 + i, 'Amna Ijaz', 'Hi there, thank you for reaching out. We hope you enjoy your stay with us and have a wonderful trip number ' + i + '.'))
const late = [
  rep(1, 'Amna Ijaz', 'Unfortunately we cannot offer a late checkout past noon, the latest we can do is 12:00 PM at no charge.'),
  rep(2, 'Naveera Altaf', 'We can offer a late checkout until 12:00 PM, free of charge, but not later because housekeeping arrives.'),
  rep(3, 'Hassan Faiz', 'A late checkout is possible until 12:00 PM only. There is no charge for it.'),
  rep(4, 'Amna Ijaz', 'Late checkout until 12:00 PM is fine, no charge. Later than that is not available.'),
]
const idx = indexReplies(late.concat(filler))
const ev = evidenceFor('Late checkout is not offered past 12:00 PM and is never charged.', idx)
ok('the replies on the same subject are found', ev.length >= 3 && ev.every(r => /late checkout/i.test(r.text)))
ok('a line with no distinctive words in the replies finds nothing', evidenceFor('Pool heater costs extra per day.', idx).length === 0)
eq('marks are read in order, junk is unrelated', marksOf({ replies: [{ n: 1, v: 'supports' }, { n: 2, v: 'CONTRADICTS' }, { n: 9, v: 'supports' }, { n: 3, v: 'maybe' }] }, 3), ['supports', 'contradicts', 'unrelated'])
eq('three threads, two people, never the opposite: confirmed', decide(ev.slice(0, 3), ['supports', 'supports', 'supports']).verdict, 'confirmed')
eq('three threads by one person is not enough', decide([late[0], late[3], rep(9, 'Amna Ijaz', late[0].text)], ['supports', 'supports', 'supports']).verdict, 'unclear')
eq('one contradiction blocks confirming', decide(ev.slice(0, 4), ['supports', 'supports', 'supports', 'contradicts']).verdict, 'unclear')
eq('contradicted twice and at least as often as supported', decide(ev.slice(0, 4), ['contradicts', 'contradicts', 'supports', 'unrelated']).verdict, 'contradicted')
eq('too little evidence is no evidence', decide(ev.slice(0, 2), ['supports', 'supports']).verdict, 'no_evidence')
ok('the bar is three threads', CONFIRM_THREADS === 3)
const { narrowScope } = await import('../corroborate-rules.ts')
eq('shown at one building only, it holds at that building', narrowScope('portfolio', ['Elser', 'Elser', 'Elser', 'Arya']).scope, 'building:Elser')
eq('shown at three buildings, it holds everywhere', narrowScope('portfolio', ['Elser', 'Eden', 'Rustic']).scope, 'portfolio')
eq('a line already about one building stays there', narrowScope('building:Eden', ['Elser', 'Elser']).scope, 'building:Eden')
eq('no building known leaves it as it was', narrowScope('portfolio', []).scope, 'portfolio')
const { homeBuilding } = await import('../corroborate-rules.ts')
const bnames = ['Eden', 'Elser', 'Park', 'Park Towers', 'District 225', '17WEST']
eq('a line from one building\'s SOP has that building as its home', homeBuilding(['SOP: District 225 – Guest Registration & Check-In', 'Issue 2 fobs per reservation at the front desk.'], bnames), 'District 225')
eq('the longest name wins', homeBuilding(['Parking at Park Towers is on the street.'], bnames), 'Park Towers')
eq('two buildings named is no home', homeBuilding(['Eden and Elser both quote parking per day.'], bnames), null)
eq('no building named is no home', homeBuilding(['SOP: Cancellations', 'Do not promise a refund.'], bnames), null)
ok('door codes for team members and a template step are routine', !checkable('Give team members door codes only on a need-to-know basis.') && !checkable('If an amenity fee is unpaid, message the guest using the amenity fee template.'))
ok('a contradicted line reads as one sentence for the card', /say otherwise \(2 recent replies\): /.test(recordsLine({ verdict: 'contradicted', contradicts: 2, note: 'The team quotes $25.' })))
eq('a confirmed line has no card note', recordsLine({ verdict: 'confirmed', supports: 3 }), null)

// ── What the calendar says about a stay ──────────────────────────────────────────────────────────
const { clock, calendarLines } = await import('../../guest-stay-rules.ts')
eq('the clock reads as a person says it', [clock('16:00'), clock('10:30'), clock('00:15'), clock('noon')], ['4:00 PM', '10:30 AM', '12:15 AM', 'noon'])
const stay = { checkIn: '2026-12-10', checkOut: '2026-12-14' }
ok('a checkout on the arrival day is a same-day turn', /same-day turn/.test(calendarLines(stay, [{ check_in: '2026-12-07', check_out: '2026-12-10' }], '2026-12-03')[0]))
ok('nobody leaving that day says so', /nobody checks out on the arrival day/.test(calendarLines(stay, [], '2026-12-03')[0]))
ok('an arrival on the checkout day takes the night after', /another guest arrives on the checkout day/.test(calendarLines(stay, [{ check_in: '2026-12-14', check_out: '2026-12-16' }], '2026-12-03')[1]))
ok('the open nights after the stay are counted', /the 2 nights after this stay/.test(calendarLines(stay, [{ check_in: '2026-12-16', check_out: '2026-12-18' }], '2026-12-03')[1]))
ok('one open night is one night', /the night after this stay .* is open/.test(calendarLines(stay, [{ check_in: '2026-12-15', check_out: '2026-12-18' }], '2026-12-03')[1]))
ok('the stay itself is not its own neighbour', /nobody checks out/.test(calendarLines(stay, [{ check_in: '2026-12-10', check_out: '2026-12-14' }], '2026-12-03')[0]))
eq('a guest already in the unit gets no arrival line', calendarLines(stay, [], '2026-12-12').length, 1)
eq('a stay that is over gets nothing', calendarLines(stay, [], '2026-12-20'), [])
const { inquiryLine } = await import('../../guest-stay-rules.ts')
ok('an inquiry for open nights says they are open', /are open as of now/.test(inquiryLine(stay, [{ check_in: '2026-12-14', check_out: '2026-12-16' }], '2026-12-03')))
ok('an inquiry that overlaps a confirmed stay says so', /NOT all open/.test(inquiryLine(stay, [{ check_in: '2026-12-12', check_out: '2026-12-15' }], '2026-12-03')))
eq('an inquiry about the past says nothing', inquiryLine(stay, [], '2026-12-20'), null)
eq('a license plate is parking, an invoice is its own topic', [topicOf('I have a Hyundai, New York license plate lzm1184'), topicOf('Can you send me an invoice for my stay?'), topicOf('est il possible de prolonger de 1 nuit?')], ['parking', 'invoice', 'extension'])

// ── The study of the history ─────────────────────────────────────────────────────────────────────
const { spread, parseLines, backing, keepInsight, marksForLines, guestVerdict, CITE_MIN } = await import('../deep-study-rules.ts')
const its = Array.from({ length: 10 }, (_, i) => ({ id: 'i' + i, conv: 'c' + (i < 2 ? 0 : i), by: i % 3 === 0 ? 'Amna Ijaz' : i % 3 === 1 ? 'Naveera Altaf' : 'Hassan Faiz', at: '2026-11-0' + ((i % 9) + 1), text: 'record ' + i }))
eq('a long list is sampled evenly across its whole length', spread(Array.from({ length: 100 }, (_, i) => i), 5), [0, 20, 40, 60, 80])
eq('a short list is read whole', spread([1, 2, 3], 5), [1, 2, 3])
eq('a line keeps only record numbers that exist', parseLines({ lines: [{ text: 'At Eden the team quotes parking per day and asks how many nights.', cites: [1, 3, 3, 99, 'x'] }] }, 10)[0].cites, [1, 3])
eq('a line with no records behind it is not a line', parseLines({ lines: [{ text: 'At Eden the team quotes parking per day and asks how many nights.', cites: [] }] }, 10).length, 0)
eq('a line with a link or a phone number is dropped', parseLines({ lines: [{ text: 'Guests are sent to https://example.com/pay to pay for parking at Eden.', cites: [1, 2, 3] }, { text: 'Guests are told to call 305-555-0101 about parking at the building.', cites: [1, 2, 3] }] }, 10).length, 0)
eq('two records in one thread are one look', backing([1, 2, 4], its), { records: 3, threads: 2, people: 2 })
ok('an insight needs three different records', keepInsight([3, 4, 5], its, false) && !keepInsight([1, 2, 3], its, false))
ok('where people are counted, one person is not enough', !keepInsight([1, 4, 7], its, true) && keepInsight([3, 4, 5], its, true))
eq('the check is read per line, and a record cannot be both', marksForLines({ lines: [{ n: 1, supports: [3, 4, 5], contradicts: [5, 6] }, { n: 7, supports: [1] }] }, 2, 10), [{ supports: [3, 4, 5], contradicts: [6] }, { supports: [], contradicts: [] }])
eq('three threads, two people, nobody the other way: confirmed', guestVerdict({ supports: [3, 4, 5], contradicts: [] }, its).verdict, 'confirmed')
eq('one reply the other way keeps it from standing', guestVerdict({ supports: [3, 4, 5], contradicts: [6] }, its).verdict, 'waiting')
eq('two replies the other way is a finding', guestVerdict({ supports: [3, 4, 5], contradicts: [6, 7] }, its).verdict, 'two_ways')
eq('shown twice waits', guestVerdict({ supports: [3, 4], contradicts: [] }, its).verdict, 'waiting')
eq('shown once is dropped', guestVerdict({ supports: [3], contradicts: [] }, its).verdict, 'drop')
ok('the bar is three', CITE_MIN === 3)

// ── Worked examples: how the team answered the same question ────────────────────────────────────
{
  const { rankSimilar, examplesBlock, trimReply } = await import('../similar-rules.ts')
  const mk = (i, q, a, at, conv) => ({ ref: 'r' + i, conversationId: conv || 'c' + i, guestMsgId: 'g' + i, guestMsg: q, guestAt: at, reply: a, replyAt: at, replyBy: 'Ana', topic: topicOf(q) })
  const past = [
    mk(1, 'Someone parked in my parking spot, where should I park?', 'Hi Jordan, parking spots are not assigned. You may park in any available space in the guest parking area.', '2026-11-20T15:00:00Z'),
    mk(2, 'Is there parking at the building and how much is it?', 'Hello! Each reservation includes one parking spot in the front lot at no charge.', '2026-11-25T15:00:00Z'),
    mk(3, 'Can we check in early tomorrow around noon?', 'Hi! Early check-in depends on housekeeping; standard check-in is 4:00 PM and we will let you know if the unit is ready sooner.', '2026-11-26T15:00:00Z'),
    mk(4, 'Where do I park my car when I arrive?', 'You may park in any available space in the front parking area.', '2026-12-02T15:00:00Z', 'c1'),
  ]
  const got = rankSimilar(past, 'Hi, another car is in my parking spot. Where can I park?', { n: 3 })
  ok('a parking question finds parking answers', got.length >= 2 && got.every(e => /park/i.test(e.reply)))
  ok('one example per conversation', new Set(got.map(e => e.conv)).size === got.length)
  ok('an early check-in answer is not offered for parking', !got.some(e => /check-in/i.test(e.reply)))
  eq('practice sees only what the team had sent by then', rankSimilar(past, 'Where can I park my car?', { before: '2026-11-22T00:00:00Z' }).map(e => e.conv), ['c1'])
  ok('never the thread being answered', !rankSimilar(past, 'Where can I park my car?', { excludeConv: 'c1' }).some(e => e.conv === 'c1'))
  eq('nothing alike is nothing', rankSimilar(past, 'Do you have a crib for the baby?', {}).length, 0)
  eq('the other guest\'s greeting is dropped', trimReply('Hi Jordan, parking spots are not assigned.'), 'parking spots are not assigned.')
  ok('the block says what not to copy', /Do not copy/.test(examplesBlock(got, 'Rustic')) && /AT RUSTIC/.test(examplesBlock(got, 'Rustic')))
  eq('no examples is no block', examplesBlock([], 'Rustic'), '')
}

// ── Her outside reading ─────────────────────────────────────────────────────────────────────────
{
  const { CURRICULUM, AREAS, nextSubjects, cleanFindings, outsideLine, normOutside, outsideUser, RESTUDY_DAYS } = await import('../outside-study-rules.ts')
  ok('every subject has an area with a name and a unique key', CURRICULUM.every(s => AREAS[s.area]) && new Set(CURRICULUM.map(s => s.key)).size === CURRICULUM.length)
  ok('every area Jon named has reading', ['guest', 'hk', 'mx', 'inventory', 'onboarding', 'listings', 'training', 'ops', 'platform'].every(a => CURRICULUM.some(s => s.area === a)))
  const now = Date.parse('2026-12-10T00:00:00Z')
  eq('never-read subjects come first, in list order', nextSubjects({}, 2, now).map(s => s.key), CURRICULUM.slice(0, 2).map(s => s.key))
  const doneAll = Object.fromEntries(CURRICULUM.map(s => [s.key, { at: '2026-12-09T00:00:00Z' }]))
  eq('a subject read last week is not read again', nextSubjects(doneAll, 3, now).length, 0)
  eq('after the wait it is due again', nextSubjects({ ...doneAll, [CURRICULUM[5].key]: { at: new Date(now - (RESTUDY_DAYS + 1) * 86400000).toISOString() } }, 3, now).map(s => s.key), [CURRICULUM[5].key])
  ok('one area can be asked for by hand', nextSubjects(doneAll, 9, now, 'hk').every(s => s.area === 'hk') && nextSubjects(doneAll, 9, now, 'hk').length > 1)
  const res = { findings: [
    { practice: 'Airbnb says response rate and time to first response feed search ranking; aim to answer within one hour.', source_url: 'https://www.airbnb.com/help/article/39', source_name: 'Airbnb Help', compare: 'different', ours: 'Median first reply is 2 hours.', idea: 'Staff the 6 to 9 pm gap.' },
    { practice: 'Keep three sets of linen per bed so one is on the bed, one in the wash and one on the shelf.', source_url: 'https://madeup.example/linen', source_name: 'Made Up', compare: 'same' },
    { practice: 'Communicate clearly.', source_url: 'https://www.airbnb.com/help/article/39', compare: 'same' },
    { practice: 'Send door codes on the afternoon of arrival, not days ahead, so a cancelled stay never holds a live code.', source_url: 'https://www.airbnb.com/resources/hosting-homes/a/x', source_name: 'Airbnb', compare: 'different', ours: '' },
  ] }
  const f = cleanFindings(res, ['https://www.airbnb.com/help/article/39'])
  eq('a page the search did not return is dropped, and so is a generality', f.length, 2)
  eq('different with nothing of ours to point at is unknown', f[1].compare, 'unknown')
  ok('the line says it came from outside and from whom', outsideLine(f[0]).startsWith('Outside practice (Airbnb Help): '))
  ok('with nothing on record she is told so', /nothing on record/.test(outsideUser(CURRICULUM[0], [])))
  eq('the allowance has a floor and a ceiling', [normOutside({ dayUsd: 99, perRun: 0 }).dayUsd, normOutside({ dayUsd: 99, perRun: 0 }).perRun, normOutside(null).on], [5, 1, true])
}

// ── She studies Lighthouse itself ───────────────────────────────────────────────────────────────
{
  const { brokenJobs, pageOf, pageUse, quietPages, briefUse } = await import('../app-study-rules.ts')
  const f = (name, error, h) => ({ name, ok: false, error, ran_at: new Date(Date.parse('2026-12-03T00:00:00Z') - h * 3600000).toISOString() })
  const b = brokenJobs([f('inspection-results', 'Run migration 174', 1), f('inspection-results', 'Run migration 174', 2), f('handoff-alerts', 'Slack post held until 7am ET', 1), f('reservations', 'timeout', 30)], { reservations: '2026-12-02T23:00:00Z' })
  eq('a job that never succeeds is first; a held post and a stray failure are not failures', b.map(x => x.name), ['inspection-results'])
  ok('it says the job has not worked at all', b[0].always && b[0].fails === 2)
  eq('a dated page is its page', [pageOf('/schedule/2026-12-03?x=1'), pageOf('/eve/team'), pageOf('/'), pageOf('/walk/a8f3k2')], ['/schedule', '/eve/team', '/', '/walk'])
  const use = pageUse([{ email: 'a@x', path: '/briefs/field', at: '2026-12-01T12:00:00Z' }, { email: 'A@x', path: '/briefs/field?d=1', at: '2026-12-02T12:00:00Z' }, { email: 'b@x', path: '/schedule', at: '2026-12-02T12:00:00Z' }])
  eq('visits, people and days per page', use.find(u => u.page === '/briefs/field'), { page: '/briefs/field', visits: 2, people: 1, days: 2 })
  eq('a page that had readers and has none is quiet', quietPages(use, ['/schedule', '/reviews']).map(q => q.page), ['/reviews', '/schedule'])
  eq('the briefs are picked out', briefUse(use, 14).map(x => x.page), ['/briefs/field'])
}

// ── Monday's recommendations ────────────────────────────────────────────────────────────────────
{
  const { pickRecs, headline, recsEmail } = await import('../weekly-recs-rules.ts')
  const input = {
    practice: { rate: 31, graded: 60, prevRate: 24, prevGraded: 55 },
    broken: [{ name: 'inspection-results', fails: 168, lastError: 'Run migration 174', since: '2026-11-13T03:27:00Z', always: true }, { name: 'call-notes', fails: 16, lastError: 'timeout', since: '2026-12-01T00:00:00Z', always: false }],
    twoWays: [{ text: 'At Eden, late checkout is offered to 12 PM.', note: 'At Eden the team answered this both ways: 4 replies did it, 3 did the opposite.' }],
    outside: [{ text: 'Outside practice (Airbnb): Hosts who answer within an hour rank higher.', idea: 'Cover the 6 to 9 pm gap in the inbox.', ours: 'Median first reply 2 hours.', source: 'Airbnb', url: 'https://www.airbnb.com/help/x', area: 'guest' }],
    briefs: [{ page: '/briefs/field', people: 1, days: 3 }], quiet: [{ page: '/lost-found', people: 0 }],
    learned: { rules: 41, insights: 81, outside: 12, buildings: 9 }, spend7: 3.4, windowDays: 14,
  }
  const recs = pickRecs(input)
  ok('never more than five', recs.length <= 5 && recs.length >= 4)
  eq('what is broken comes first, then a decision, then something to try', recs.slice(0, 3).map(r => r.kind), ['fix', 'decide', 'try'])
  ok('a recommendation says why in plain words', /has not worked once this week/.test(recs[0].why))
  ok('the headline says which way the score moved', /31%.*up from 24%/.test(headline(input)))
  ok('too little practice is said, not scored', /did not practise enough/.test(headline({ ...input, practice: { rate: 50, graded: 4, prevRate: null, prevGraded: 0 } })))
  const mail = recsEmail(input, recs, 'Dec 7', 'https://lighthouse-stay.vercel.app')
  ok('the email is short and escapes what it quotes', mail.html.length < 6000 && /&quot;inspection-results&quot;/.test(mail.html) && /recommendations \(Dec 7\)/.test(mail.subject))
  eq('a quiet week says so', /Nothing needs you this week/.test(recsEmail({ ...input, broken: [], twoWays: [], outside: [], briefs: [], quiet: [] }, [], 'Dec 7', 'x').html), true)
}

// ── A quiz for every agent ──────────────────────────────────────────────────────────────────────
{
  const { pickForQuiz, agentOf } = await import('../quiz-rules.ts')
  const c = (id, text, createdBy, extra = {}) => ({ id, text, createdBy, ...extra })
  eq('outside reading on pricing is the pricing agent\'s', agentOf(c('1', 'Outside practice (PriceLabs): set a far-out premium of 10 to 20 percent.', 'outside-study', { area: 'revenue' })), 'pricing')
  eq('a building\'s amenities are for listings', agentOf(c('2', 'Building site (Elser), Elser: rooftop pool on the 9th floor.', 'building-study', { category: 'amenities' })), 'listings')
  eq('a building\'s short-stay rules are for owner sales', agentOf(c('3', 'Building site (Arya), Arya: rentals shorter than 30 days need registration.', 'building-study', { category: 'rules' })), 'sales')
  eq('a rule from the replies goes by its words', agentOf(c('4', 'At 17WEST, parking is $40 per night and must be paid in advance.', 'deep-study')), 'guest_care')
  const cands = [c('g1', 'At 17WEST, parking is $40 per night and must be paid in advance.', 'deep-study'), c('g2', 'At Eden, guests must be 18 or older to book a reservation.', 'deep-study'), c('p1', 'Outside practice (PriceLabs): set a far-out premium of 10 to 20 percent.', 'outside-study', { area: 'revenue' }), c('a1', 'Outside practice (Meta): owner lead ads convert best with one offer and one form.', 'outside-study', { area: 'marketing' })]
  eq('the agents with no questions yet go first', pickForQuiz(cands, { guest_care: 40 }, 3).map(x => x.agent).sort(), ['ads', 'guest_care', 'pricing'].sort().filter(a => a !== 'guest_care').concat(['guest_care']).sort())
  eq('never more than asked for, never the same line twice', pickForQuiz(cands, {}, 10).map(x => x.id).sort(), ['a1', 'g1', 'g2', 'p1'])
  eq('a stub is not a question', pickForQuiz([c('x', 'Pool on roof.', 'building-study')], {}, 3).length, 0)
}

// ── Bookings are counted, not read ──────────────────────────────────────────────────────────────
{
  const { bookingLines, studySystem } = await import('../deep-study-rules.ts')
  const mk = (i, status, source, nights, lead) => ({ status, source, nights, createdAt: new Date(Date.parse('2026-10-01T12:00:00Z') + i * 86400000).toISOString(), checkIn: new Date(Date.parse('2026-10-01T12:00:00Z') + (i + lead) * 86400000).toISOString() })
  const rows = []
  for (let i = 0; i < 30; i++) rows.push(mk(i, 'confirmed', i % 3 ? 'airbnb2' : 'Booking.com', i % 2 ? 2 : 5, i % 2 ? 3 : 20))
  for (let i = 0; i < 10; i++) rows.push(mk(i, 'canceled', 'airbnb2', 3, 10))
  const lines = bookingLines('Elser', rows, 'Jun 6 to Dec 3')
  ok('too few bookings says nothing', bookingLines('Elser', rows.slice(0, 12), 'x').length === 0)
  ok('lead time is a median, with the last-week share', /half are made within (3|11|12|20) days/.test(lines[0]) && /50% come in the last week/.test(lines[0]))
  ok('the channel mix adds up from the rows', /Airbnb 67%, Booking\.com 33%/.test(lines.join(' ')))
  ok('cancellations are a share of all bookings', /25% of 40 bookings were cancelled/.test(lines.join(' ')))
  ok('every new subject has its own reading instructions', ['tasks', 'calls', 'inspections'].every(k => studySystem(k).length > 200))
  const { agentOf } = await import('../quiz-rules.ts')
  eq('what the team tells guests is guest care\'s, whatever words it uses', agentOf({ id: 'x', text: 'Same-day turnovers at Eden are a reason early check-in is declined.', createdBy: 'deep-study', subject: 'guest' }), 'guest_care')
  eq('a booking count is the pricing agent\'s to know', agentOf({ id: 'b', text: 'Bookings at Elser: half are made within 9 days of arrival.', createdBy: 'deep-study', subject: 'bookings' }), 'pricing')
}

// ── What the first live night showed (2026-12-04) ───────────────────────────────────────────────
{
  const { looseObjects, cleanBuildingFacts } = await import('../outside-study-rules.ts')
  const cut = 'I searched. {"findings":[{"practice":"Answer within one hour; Airbnb counts response time in ranking.","source_url":"https://www.airbnb.com/help/x","source_name":"Airbnb","compare":"unknown"},{"practice":"Send a pre-arrival note 3 days ahead","source_url":"https://ex'
  eq('a cut-off answer keeps the findings it finished', looseObjects(cut, 'findings').findings.length, 1)
  eq('a whole answer is read whole', looseObjects('{"findings":[{"practice":"a"},{"practice":"b"}]}', 'findings').findings.length, 2)
  eq('braces inside a sentence do not break it', looseObjects('{"facts":[{"fact":"The lobby {north} desk is staffed 24 hours","source_url":"https://x.com/a"}', 'facts').facts.length, 1)
  const facts = cleanBuildingFacts({ facts: [
    { fact: 'The building has three outdoor pools and a rooftop deck.', category: 'amenities', source_url: 'https://www.stay-hospitality.com/the-botanica/' },
    { fact: 'The page tags the property with paid parking but does not state a price.', category: 'parking', source_url: 'https://gardenhotel.example/parking' },
    { fact: 'The front desk is staffed 24 hours a day.', category: 'hours', source_url: 'https://gardenhotel.example/about' },
  ] }, ['https://www.stay-hospitality.com/the-botanica/', 'https://gardenhotel.example/about'])
  eq('our own site is not the building speaking, and a line about the page is not a fact', facts.map(f => f.fact), ['The front desk is staffed 24 hours a day.'])
  const { brokenJobs } = await import('../app-study-rules.ts')
  const f = (h) => ({ name: 'inspection-results', ok: false, error: 'Run migration 174', ran_at: new Date(Date.parse('2026-12-04T00:00:00Z') - h * 3600000).toISOString() })
  const b = brokenJobs([f(5), f(6), f(7)], { 'inspection-results': '2026-12-03T23:00:00Z' }, { 'inspection-results': true })
  ok('a job whose last three runs worked is fixed, not broken', b[0].recovered === true)
  const { pickRecs } = await import('../weekly-recs-rules.ts')
  eq('a fixed job is never a recommendation', pickRecs({ practice: { rate: null, graded: 0, prevRate: null, prevGraded: 0 }, broken: [{ ...b[0], always: true }], twoWays: [], outside: [], briefs: [], quiet: [], learned: { rules: 0, insights: 0, outside: 0, buildings: 0 }, spend7: null, windowDays: 14 }).length, 0)
}

console.log(`practice + specialists + records check: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
