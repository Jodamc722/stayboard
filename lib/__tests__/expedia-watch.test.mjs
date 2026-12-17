// node lib/__tests__/expedia-watch.test.mjs
// THE EXPEDIA WATCH (Jon, 2026-12-01): which bookings are Expedia's, the promotion Guesty notes on a
// booking, what counts as a jump, when the leadership room hears about it, and what the message reads.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const W = await import('../expedia-watch-rules.ts')
const { isExpedia, isAirbnb, promoOf, addDays, windowStart, isJump, study, live, decide, nextState, cleanState, watchMessage, buildingLine } = W

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Whose booking
ok('expedia', isExpedia('expedia'))
ok('Expedia Affiliate Network', isExpedia('Expedia Affiliate Network'))
ok('hotels.com', isExpedia('Hotels.com'))
ok('orbitz, travelocity, egencia', isExpedia('orbitz') && isExpedia('Travelocity') && isExpedia('egencia'))
ok('airbnb is not expedia', !isExpedia('airbnb2'))
ok('booking.com is not expedia', !isExpedia('booking.com'))
ok('nothing is not expedia', !isExpedia(null) && !isExpedia(''))
ok('airbnb2 is airbnb', isAirbnb('airbnb2') && !isAirbnb('expedia'))

// The promotion in the notes
eq('the line as Guesty writes it', promoOf({ other: 'Applied promotion: Black Friday Sale 2026' }), 'Black Friday Sale 2026')
eq('a plain string', promoOf('Applied promotion: January Sale'), 'January Sale')
eq('first line only, trailing dot dropped', promoOf({ other: 'Guest asked for a crib.\nApplied promotion:  Member Only  Deal.\nNon-smoking' }), 'Member Only Deal')
eq('plural', promoOf({ guest: 'late arrival', other: 'Applied promotions: Buen Fin Sale 2026' }), 'Buen Fin Sale 2026')
eq('no promotion named', promoOf({ other: 'Guest asked for a late checkout' }), '')
eq('no notes', promoOf(null), '')
eq('an object with no strings', promoOf({ other: { a: 1 } }), '')
ok('a long name is cut', promoOf('Applied promotion: ' + 'x'.repeat(200)).length === 80)

// Days and weeks
eq('addDays back', addDays('2026-12-01', -7), '2026-11-24')
eq('addDays across a month', addDays('2026-11-30', 1), '2026-12-01')
eq('nine weeks back', windowStart('2026-12-01'), '2026-09-29')
ok('twice typical and six is a jump', isJump(14, 7))
ok('under twice is not', !isJump(13, 7))
ok('five bookings is not, whatever the typical', !isJump(5, 0))
ok('six from nothing is', isJump(6, 0))
ok('typical under one counts as one', isJump(6, 0.5) && !isJump(6, 3.5))

// A portfolio: Elser steady at 7 a week then 50; Eden steady at 5.
const today = '2026-12-01'
let n = 0
const mk = (building, day, over = {}) => ({ id: 'r' + (++n), listingId: building + '-1', building, day, nights: 3, fare: 300, channel: 'expedia', ...over })
const bookings = []
for (let w = 1; w <= 8; w++) {
  for (let i = 0; i < 7; i++) bookings.push(mk('Elser', addDays(today, -7 * w - 1 - (i % 7))))
  for (let i = 0; i < 5; i++) bookings.push(mk('Eden', addDays(today, -7 * w - 1 - i)))
}
const thisWeek = []
for (let i = 0; i < 50; i++) { const b = mk('Elser', addDays(today, -1 - (i % 7)), { listingId: 'Elser-' + (i % 5), fare: 450 }); bookings.push(b); thisWeek.push(b) }
for (let i = 0; i < 5; i++) bookings.push(mk('Eden', addDays(today, -1 - i)))
// Made today: not counted (the week is seven full days).
bookings.push(mk('Elser', today))
// Too old: outside the nine weeks.
bookings.push(mk('Elser', addDays(today, -80)))
// Airbnb on the same Elser units, same weeks, dearer.
for (let i = 0; i < 5; i++) bookings.push(mk('Elser', addDays(today, -3), { listingId: 'Elser-' + i, fare: 660, channel: 'airbnb' }))
const promos = {}
thisWeek.forEach((b, i) => { promos[b.id] = i < 40 ? 'Black Friday Sale 2026' : '' })
// An older promotion, three weeks ago.
const older = bookings.filter(b => b.building === 'Elser' && b.day === addDays(today, -22))
older.forEach(b => { promos[b.id] = 'Buen Fin Sale 2026' })

const s = study(bookings, promos, today)
eq('the week is the seven full days before today', [s.from, s.to], ['2026-11-24', '2026-11-30'])
eq('this week, all buildings', s.week, 55)
eq('a typical week, all buildings', s.typical, 12)
ok('the portfolio jumped', s.jump)
const elser = s.buildings.find(b => b.building === 'Elser'), eden = s.buildings.find(b => b.building === 'Eden')
eq('Elser this week and typical', [elser.week, elser.typical, elser.jump], [50, 7, true])
eq('Eden is flat', [eden.week, eden.typical, eden.jump], [5, 5, false])
eq('Elser comes first', s.buildings[0].building, 'Elser')
eq('how many were read, how many carry a promotion', [elser.looked, elser.onPromo, s.looked, s.onPromo], [50, 40, 50, 40])
eq('the promotion on the building', elser.promos, [{ name: 'Black Friday Sale 2026', count: 40 }])
// Three weeks of Expedia on those units: 50 at $150 a night and 14 older ones at $100 = $139.
eq('same-unit price: Expedia 139 a night, Airbnb 220', [elser.expNight, elser.airNight, elser.units], [139, 220, 5])
eq('no price where Airbnb sold none of the same units', [eden.expNight, eden.airNight], [null, null])
eq('promotions, newest first', s.promos.map(p => [p.name, p.week, p.total]), [['Black Friday Sale 2026', 40, 40], ['Buen Fin Sale 2026', 0, older.length]])
ok('the older promotion has its days', s.promos[1].first === addDays(today, -22) && s.promos[1].last === addDays(today, -22))
eq('what is live', live(s), { promos: ['Black Friday Sale 2026'], jumps: ['Elser'] })

// When it speaks
const empty = cleanState(null)
const d1 = decide(s, empty, today, false)
eq('first sight: a new promotion and a new jump', [d1.post, d1.newPromos, d1.newJumps], [true, ['Black Friday Sale 2026'], ['Elser']])
const st1 = nextState(s, empty, today, '2026-12-01T14:17:00Z', true, promos)
eq('remembered after it was said', [st1.promos['Black Friday Sale 2026'], st1.jumps.Elser, st1.lastDay], [today, today, today])
ok('the older promotion is not marked as said (it is not on this week\'s bookings)', !('Buen Fin Sale 2026' in st1.promos))
ok('the picture is kept for the desk', st1.last && st1.last.week === 55)
const d2 = decide(s, st1, today, true)
eq('nothing new the same day', [d2.post, d2.why], [false, 'nothing new'])
const wed = '2026-12-02', mon = '2026-12-07'
ok('a Wednesday morning with nothing new is quiet', !decide(study(bookings, promos, wed), st1, wed, true).post)
const sMon = study(bookings.concat(Array.from({ length: 20 }, (_, i) => mk('Elser', addDays(mon, -1 - (i % 7))))), { ...promos }, mon)
ok('Elser is still up the next Monday', sMon.buildings.find(b => b.building === 'Elser').jump)
const dMon = decide(sMon, st1, mon, true)
eq('Monday reminder while it is live', [dMon.post, dMon.why], [true, 'Monday reminder'])
ok('no Monday reminder from a run that is not the morning one', !decide(sMon, st1, mon, false).post)
ok('said once a Monday', !decide(sMon, { ...st1, lastDay: mon }, mon, true).post)
const notSaid = nextState(s, empty, today, 'x', false, promos)
ok('a message that did not go out marks nothing', !Object.keys(notSaid.promos).length && !Object.keys(notSaid.jumps).length && notSaid.lastDay === '')
const quiet = study(bookings.filter(b => b.building === 'Eden'), {}, today)
eq('a flat week says nothing, Monday or not', decide(quiet, empty, '2026-12-07', true).post, false)
// A building that came down is forgotten; the promotion name is kept.
const stDown = nextState(quiet, st1, wed, 'x', false, {})
ok('the jump is forgotten once the building is back down', !stDown.jumps.Elser && stDown.promos['Black Friday Sale 2026'] === today)
// The same promotion in different capitals is not new.
const sCase = study(bookings, Object.fromEntries(Object.entries(promos).map(([k, v]) => [k, v.toUpperCase()])), today)
ok('a known promotion in capitals is not announced again', !decide(sCase, st1, today, false).newPromos.length)

// The words
const m = watchMessage(s, d1, 'https://x.test', '<@U1>')
ok('the promotion is the headline', m.body.split('\n')[0] === ':label: *Expedia: Black Friday Sale 2026 is on our bookings*')
ok('the week, a typical week and the promotion are one line', m.body.split('\n')[1] === '55 bookings Nov 24 to Nov 30, a typical week is 12 · *Black Friday Sale 2026* on 40')
ok('the building line: cheaper than Airbnb is not said (63% of it is the channel as priced)', m.body.includes('• *Elser* · 50 booked, a typical week is 7 · 40 on Black Friday Sale 2026') && !m.body.includes('on Airbnb'))
ok('a price that looks off is said', buildingLine({ building: 'Elser', week: 50, typical: 7, jump: true, onPromo: 0, promos: [], expNight: 120, airNight: 318, units: 10 }).endsWith('looks off: $120 a night against $318 on Airbnb, same 10 units') && W.priceOff({ expNight: 120, airNight: 318 }) && !W.priceOff({ expNight: 190, airNight: 207 }))
ok('the post is short: five lines at most', m.body.split('\n').length <= 5 && m.body.length < 520)
ok('a flat building with no promotion is not listed', !m.body.includes('Eden'))
ok('the link and the cc', m.body.includes('<https://x.test/admin|Open the Listing desk>') && m.body.trim().endsWith('<@U1>'))
eq('the summary', m.summary, 'Expedia promotion on our bookings: Black Friday Sale 2026')
const mRem = watchMessage(sMon, { newPromos: [], newJumps: [] }, 'https://x.test', '<@U1>')
ok('the reminder has its own headline and tags nobody', mRem.body.startsWith(':label: *Expedia this week*') && !mRem.body.includes('<@U1>'))
const sJump = study(bookings, {}, today)
const mJump = watchMessage(sJump, decide(sJump, empty, today, false), 'https://x.test')
ok('a jump with no notes read says a promotion is not ruled out', mJump.body.startsWith(':label: *Expedia bookings jumped at Elser*') && mJump.body.includes('notes not read, a promotion is not ruled out'))
const sNone = study(bookings, Object.fromEntries(thisWeek.map(b => [b.id, ''])), today)
ok('a jump with the notes read and none named says so', watchMessage(sNone, decide(sNone, empty, today, false), 'https://x.test').body.includes(' · no promotion named'))
ok('names are escaped for Slack', watchMessage(study(bookings, Object.fromEntries(thisWeek.map(b => [b.id, 'A <b> & C'])), today), { newPromos: ['A <b> & C'], newJumps: [] }, 'https://x.test').body.includes('A &lt;b&gt; &amp; C'))
eq('a plain line for anything that is not Slack', buildingLine(eden, false), 'Eden · 5 booked, a typical week is 5')

// The saved state survives junk
eq('junk in, an empty state out', cleanState('nope'), { promos: {}, jumps: {}, lastDay: '', lastRun: null, lastError: null, cache: {}, last: null, alerted: {} })
ok('a saved picture without its buildings is dropped', cleanState({ last: { week: 3 } }).last === null)


// Each new booking on a promotion (Jon, 2026-12-09)
{
  const { newPromoBookings, bookingAlert } = W
  const today = '2026-12-09'
  const bk = (id, day, ch = 'expedia') => ({ id, listingId: 'L' + id, building: 'Arya', day, nights: 3, fare: 420, channel: ch })
  const all = [bk('a', '2026-12-09'), bk('b', '2026-12-08'), bk('c', '2026-12-01'), bk('d', '2026-12-09'), bk('e', '2026-12-09', 'airbnb')]
  const promos = { a: 'Black Friday Sale', b: 'Member Deal', c: 'Old Deal', d: '', e: 'x' }
  eq('only recent Expedia bookings that name a promotion', newPromoBookings(all, promos, {}, today).map(b => b.id), ['b', 'a'])
  eq('never twice', newPromoBookings(all, promos, { a: today }, today).map(b => b.id), ['b'])
  const m = bookingAlert([{ id: 'a', unit: 'Arya 1012/1 - Studio', building: 'Arya', day: today, nights: 3, fare: 420, promo: 'Black Friday Sale' }], 'https://x')
  ok('one short line names the unit, nights, money and promotion', /Arya 1012\/1 - Studio\* · 3 nights · \$420 · _Black Friday Sale_/.test(m.body))
  ok('the alert stays short', m.body.split('\n').length === 3)
  const t = bookingAlert([{ id: 'a', unit: 'U', building: 'Arya', day: today, nights: 1, fare: 0, promo: 'P' }], 'https://x', 'cc <@B>')
  ok('Bernadette is tagged on the last line', t.body.split('\n').pop() === 'cc <@B>')
  const e = W.bookingAlertEmail([{ id: 'a', unit: 'Arya <1>', building: 'Arya', day: today, nights: 2, fare: 300, promo: 'Deal & Co' }], 'https://x')
  ok('the email names the unit in the subject', e.subject === 'New Expedia booking on a promotion: Arya <1>')
  ok('the email escapes what it shows', e.html.includes('Arya &lt;1&gt;') && e.html.includes('Deal &amp; Co'))
  ok('the state keeps what was announced', W.cleanState({ alerted: { a: today } }).alerted.a === today)
}

console.log(`expedia-watch: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)

// ── every OTA (2026-12-17)
{
  const { otaPromoOf, channelLabel, bookingAlert } = await import('../expedia-watch-rules.ts')
  const eq = (a, b, m) => { if (JSON.stringify(a) !== JSON.stringify(b)) { console.error('FAIL', m, a, b); process.exit(1) } else console.log('ok', m) }
  eq(otaPromoOf('airbnb2', [{ title: 'Early bird', type: 'PROMOTION', amount: -300 }, { title: 'Length of stay discount', type: 'LENGTH_OF_STAY_DISCOUNT', amount: -80 }, { title: 'Host channel fee', amount: -140 }]), 'Early bird', 'airbnb early bird, not LOS or fee')
  eq(otaPromoOf('VRBO', [{ title: 'Member Price', type: 'PROMOTION', amount: -177 }, { title: 'Mobile Price', type: 'PROMOTION', amount: -40 }]), 'Member Price, Mobile Price', 'vrbo two promos')
  eq(otaPromoOf('VRBO', [{ title: 'Discount', type: 'GENERIC_CHANNEL_DISCOUNT', amount: -300 }]), 'Channel discount', 'generic discount')
  eq(otaPromoOf('BE-API', [{ title: '10% Off', type: 'DISCOUNT', amount: -39 }]), '', 'direct is ours')
  eq(otaPromoOf('manual', [{ title: 'Monthly Discount', type: 'PROMOTION', amount: -2000 }]), '', 'manual is ours')
  eq(otaPromoOf('expedia', [{ title: 'Early bird', type: 'PROMOTION', amount: -1 }]), '', 'expedia read from notes instead')
  eq(otaPromoOf('airbnb2', [{ title: 'Weekly / Monthly discount', type: 'PROMOTION', amount: -50 }]), '', 'weekly is ours')
  eq(channelLabel('VRBO'), 'Vrbo', 'label vrbo'); eq(channelLabel('airbnb2'), 'Airbnb', 'label airbnb')
  const m = bookingAlert([{ id: 'a', unit: 'Elser 1801', building: 'Elser', day: '2026-12-16', nights: 3, fare: 900, promo: 'Early bird', channel: 'Airbnb' }], 'https://x')
  eq(m.body.includes('New OTA booking') && m.body.includes('Airbnb · *Elser 1801*'), true, 'ota alert names the site')
  const e = bookingAlert([{ id: 'b', unit: 'Elser 1801', building: 'Elser', day: '2026-12-16', nights: 3, fare: 900, promo: 'Black Friday', channel: 'Expedia' }], 'https://x')
  eq(e.body.startsWith(':label: *New Expedia booking on a promotion*'), true, 'expedia-only alert unchanged')
}
