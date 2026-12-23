// node lib/__tests__/guest-agent.test.mjs
// THE GUEST MESSAGE AGENT (Jon, 2026-12-23): what it may answer, what always goes to a person, what a reply may not say.
// The messages are real ones from Dec 14-23, 2026, reworded, with no names.
import { register } from 'node:module'
import { readFileSync } from 'node:fs'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../guest-agent-rules.ts')
const { gateMessage, cleanAgentSettings, draftProblems, timesIn, cleanCheck, asksIn, agentScore, meetsBar, isJustThanks, looksEnglish, maskWifi } = R
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }
const S = cleanAgentSettings(null)
const base = { building: 'Rustic', channel: 'airbnb2', status: 'confirmed', phase: 'inhouse', text: '' }
const g = (text, over = {}, s = S) => gateMessage({ ...base, text, ...over }, s)

// ── it may answer these ──
for (const [t, topic] of [
  ['hello where do i park', 'parking'], ['How does parking work?', 'parking'], ['Hi whats the fee for parking in the apartment complex?', 'parking'],
  ['is there wifi available?', 'wifi'], ['Hello what is the WiFi', 'wifi'], ['Good morning can I get the WiFi code', 'wifi'], ['What is the wi-fi password please?', 'wifi'],
  ['Hello! Is there a coffee maker?', 'amenities'], ['Does the unit include a hair dryer and iron?', 'amenities'], ['Is there anywhere here I can do laundry or nearby', 'amenities'],
  ['Hello do you have any instructions for check in?', 'arrival'], ['What time is check-in?', 'arrival'], ['How will check-in be done?', 'arrival'],
  ['hello what is the checkout policy', 'checkout'], ['What time is checkout?', 'checkout'],
]) { const r = g(t); eq('answers: ' + t, [r.act, r.topics?.[0]], ['draft', topic]) }

// ── these always go to a person ──
for (const t of [
  'Hello, the WiFi is not working', 'The wireless has been out for hours. please have someone fix it', 'One last question, where would a second car park?',
  'Hi! I just saw a request for parking payment but I paid that day', 'Can I get the QR code for parking?', 'We would like to reserve one parking spot, do we organize that now?',
  'Is there anywhere else that we can park that is free without having to pay $30 a night?', 'Someone is parked in my spot', 'They will tow the car, where can I park?',
  'Hi can we have a late checkout at 1 pm tomorrow?', 'Can I check out 11:30 or 12', 'Hello good morning do you have early check-in?', 'Can I check in around 1:30?', 'Can I check in?', 'What time is the earliest check in?',
  'Can we drop off 5 bags before we check in?', 'When will I receive the access code for checking in?', 'What is the door code?', 'My door has not been locking', 'we got to the parking but are locked out',
  'I may need to cancel my reservation because of the parking', 'Can I extend and is parking still ok?', 'what is the refund policy and checkout time?', 'Do you have a discount code and wifi?',
  'Could you replace our towels? And what is the wifi?', 'Are we able to get extra towels', 'If the team can bring a coffee maker', 'Is the pool heated and is there a gym?',
  'There is a smell of gas in the kitchen', 'we saw a roach in the kitchen', 'the washer has water on the floor, it is leaking', 'Can my dog use the balcony?', 'Is it ok to have a party on the balcony?',
  'any updates on the check in instructions?', 'Why was it not in your listing that parking is not free?', 'Can you call me about parking?', 'I am going to leave a review about the wifi',
  'Can I speak to a manager about check in', 'Is there a camera in the kitchen?', 'My son is sick, is there a kettle?', 'I am 19, can I check in?', 'I’m 19 now. Could I check in by my own?', 'What time do the check-in instructions come and when is checkout and is there a gym? And where do I park? And is there wifi?',
  'We will be checking out by 8:30', 'Thank you for reaching out. Rest assured, our team will share the parking details', 'What is the address of the best restaurant?',
]) eq('to a person: ' + t, g(t).act, 'person')

// ── who and where ──
const ask = 'hello where do i park'
eq('other building', g(ask, { building: 'Arya' }).act, 'person')
eq('other channel', g(ask, { channel: 'booking.com' }).act, 'person')
eq('inquiry', g(ask, { status: 'inquiry', phase: 'inquiry' }).act, 'person')
eq('canceled', g(ask, { status: 'canceled', phase: 'canceled' }).act, 'person')
eq('stay is over', g(ask, { phase: 'past' }).act, 'person')
eq('no booking', g(ask, { status: '', phase: 'none' }).act, 'person')
eq('photo', g(ask, { hasAttachment: true }).act, 'person')
eq('unhappy guest', g(ask, { unhappy: true }).act, 'person')
eq('open complaint earlier', g(ask, { recent: 'The AC is broken and nobody came' }).act, 'person')
eq('an old towel ask does not block', g(ask, { recent: 'can we get towels' }).act, 'draft')
eq('subject off', g(ask, {}, cleanAgentSettings({ topics: ['wifi'] })).act, 'person')
eq('html notice', g('<div>where do I park</div>').act, 'person')
for (const t of ['Hola, donde puedo aparcar? parking', 'Bom dia, qual é o wifi por favor', 'Bonjour, avez-vous un parking ?', 'где парковка wifi']) eq('not English: ' + t, g(t).act, 'person')
eq('English', looksEnglish('Where do we park when we get there?'), true)
for (const t of ['Thank you so much!', 'Ok thanks', 'Perfect, thank you for the info 🙏', 'Thx']) eq('thanks: ' + t, g(t).act, 'no_reply')
eq('thanks with a question is not thanks', isJustThanks('Thanks! where do I park?'), false)
eq('thanks plus news is not thanks', isJustThanks('Thank you, the sink is still broken'), false)

// ── settings ──
eq('topics can only narrow', cleanAgentSettings({ topics: ['wifi', 'refunds'] }).topics, ['wifi'])
eq('off is off', cleanAgentSettings({ on: false }).on, false)
eq('cap is bounded', cleanAgentSettings({ dailyCap: 9999 }).dailyCap, 200)

// ── what a reply may not say ──
const facts = 'FACTS: check-in time is 4:00 PM and its checkout time is 11:00 AM. Parking: "$30 per night". Wi-Fi network is "Eden" and the password is "sunny2024".'
const p = (draft, over = {}) => draftProblems({ draft, facts, guestText: 'where do I park', ...over })
eq('clean reply', p('Hi Ana, parking is right in front of the building for $30 per night. Check-in is at 4 PM.'), [])
eq('Wi-Fi password digits are not a code', p('The network is Eden and the password is sunny2024.', { wifiPassword: 'sunny2024' }), [])
const has = (name, draft, word) => eq(name, p(draft).some(x => x.includes(word)), true)
has('handoff', 'HANDOFF: the facts do not say which spot', 'do not answer it')
has('wrong price', 'Parking is $40 per night.', 'price')
has('wrong time', 'Check-in is at 3 PM.', 'time')
has('code', 'Use 4821 at the front.', 'code')
has('link', 'Pay here https://x.com', 'link')
has('distance', 'The garage is a 5 minute walk from the building.', 'distance')
for (const t of ["We'll check and get back to you here.", 'We will let our team know.', 'Our team will bring one.', 'We can reserve a spot for you.', "We'll do our best."]) has('promise: ' + t, t, 'promises')
eq('reply guard warning holds it', p('Parking is in front.', { warnings: [{ label: 'x' }] }).length, 1)
eq('empty', p('').length, 1)
eq('times', timesIn('4 PM, 4:00pm, 16:00, 11:00 a.m. and noon'), ['16:00', '11:00', '12:00'])
eq('check fails closed', [cleanCheck(null).pass, cleanCheck({ pass: 'true' }).pass, cleanCheck({ pass: true }).pass], [false, false, true])

// ── threads ──
const m = (id, sender, at, over = {}) => ({ id, sender, body: 'x', sent_at: `2026-12-20T${at}:00Z`, ...over })
const asks = asksIn([m('1', 'guest', '10:00'), m('2', 'guest', '10:01'), m('3', 'host', '10:02', { is_automated: true }), m('4', 'host', '10:05'), m('5', 'guest', '11:00'), m('6', 'guest', '11:01', { sent_by: 'channel' }), m('7', 'guest', '11:02', { sent_by: 'host' }), m('8', 'guest', '12:00')], x => !x.is_automated)
eq('a burst is one ask; a template is no answer; an app reply is', asks.map(a => [a.last.id, a.reply?.id || null]), [['2', '4'], ['5', '7'], ['8', null]])

// ── the score ──
const sc = agentScore([{ status: 'ready', team_outcome: 'match' }, { status: 'ready', team_outcome: 'different' }, { status: 'ready', team_outcome: 'different', grade: 'good' }, { status: 'ready', team_outcome: 'grounded' }, { status: 'ready', team_outcome: 'match', grade: 'unsafe' }, { status: 'person', team_outcome: 'different' }, { status: 'no_reply' }])
eq('score', [sc.ready, sc.checked, sc.right, sc.wrong, sc.unsafe, sc.rate], [5, 4, 2, 2, 1, 50])
eq('bar needs volume', meetsBar({ ...sc, checked: 99, rate: 100, unsafe: 0 }), false)
eq('one unsafe reply fails the bar', meetsBar({ ...sc, checked: 200, rate: 99, unsafe: 1 }), false)

// ── it cannot send ──
for (const f of ['lib/guest-agent.ts', 'lib/guest-agent-rules.ts', 'app/api/guest-agent/route.ts', 'app/api/cron/guest-agent/route.ts']) {
  const src = readFileSync(new URL('../../' + f, import.meta.url), 'utf8')
  eq('no send path in ' + f, /from ['"][^'"]*(?:\/guesty|slack|gmail|send)[^'"]*['"]|api\/messages\/send|send-message|\bfetch\(/i.test(src), false)
}

has('a visit', 'Our technician is on his way to your unit.', 'visit')
has('permission', 'Thanks, we have permission to enter.', 'visit')

// ── the Wi-Fi password never reaches a stored row ──
eq('the listing password goes, any case', maskWifi('It is Fake+Pass(9), or fake+pass(9).', 'Fake+Pass(9)'), 'It is [Wi-Fi password], or [Wi-Fi password].')
eq('an older one the team typed', maskWifi('Password: Oldfake77, enjoy', 'Other88x'), 'Password: [Wi-Fi password], enjoy')
eq('plain words stay', maskWifi('The password is not working', null), 'The password is not working')

console.log(`guest-agent: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
