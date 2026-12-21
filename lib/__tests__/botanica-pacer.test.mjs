// node --experimental-strip-types lib/__tests__/botanica-pacer.test.mjs
// Botanica daily pickup to Pacer (lib/botanica-pacer-rules). Fake rooms and money only; no guest data.
const { register } = await import('node:module')
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { if (/^\\.\\.?\\//.test(s) && !/\\.[a-z]+$/.test(s)) { try { return await n(s + '.ts', c) } catch {} } return n(s, c) }"))
const P = await import('../botanica-pacer-rules.ts')
const L = await import('../share-links.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Booked times are UTC; the day is Eastern. 2026-12-21T03:00Z = Dec 20, 10 PM ET.
const r = (id, o) => ({ id, status: 'confirmed', source: 'Airbnb (API)', check_in: '2026-12-22', check_out: '2026-12-25', nights: 3, room_revenue: 300, room_names: ['1203'], booked_at: '2026-12-20T15:00:00Z', modified_at: null, ...o })
const rows = [
  r('a'),
  r('b', { booked_at: '2026-12-21T03:00:00Z', room_names: ['2102'], check_in: '2026-12-21', check_out: '2026-12-23', nights: 2, room_revenue: 60 }),
  r('c', { source: 'HotelTonight', room_names: ['6106'] }),
  r('d', { source: 'Booking.com' }),
  r('e', { status: 'canceled', modified_at: '2026-12-20T18:00:00Z', nights: 2 }),
  r('f', { booked_at: '2026-12-15T12:00:00Z', room_revenue: 600, check_in: '2026-12-28', check_out: '2027-01-02', nights: 5, room_names: ['6205'] }),
  r('g', { booked_at: '2026-12-13T12:00:00Z' }),
]
const y = P.newRows(rows, '2026-12-20')
eq('yesterday = Airbnb only, booked that ET day, live, earliest arrival first', y.map(x => x.room), ['2102', '1203'])
eq('10 PM Eastern counts as that day', y[0].dates, 'Dec 21–23')
eq('nightly and total are room revenue', [y[1].nightly, y[1].total, y[1].nights], [100, 300, 3])
eq('cancellations of the day', P.cancelled(rows, '2026-12-20'), { bookings: 1, nights: 2 })
const pk = P.pickup(rows, '2026-12-14', '2026-12-20')
eq('7-day pickup: bookings, nights, revenue', [pk.bookings, pk.nights, pk.revenue], [3, 10, 960])
eq('ADR over every night', Math.round(pk.adr), 96)
eq('a $30 night is a low rate; ADR without it', [pk.low, Math.round(pk.adrWithoutLow)], [1, 113])
eq('HotelTonight is never Botanica pickup', P.pickup([r('x', { source: 'HotelTonight' })], '2026-12-20', '2026-12-20').bookings, 0)
eq('month-crossing dates read Dec 28–Jan 2', P.newRows(rows, '2026-12-15')[0].dates, 'Dec 28–Jan 2')

// On the books: one hotel, 10 sellable rooms, 2 days.
const stays = [
  { status: 'confirmed', checkIn: '2026-12-21', checkOut: '2026-12-23', nights: 2, rent: 200, parts: [{ segment: 'botanica', rent: 200 }] },
  { status: 'confirmed', checkIn: '2026-12-20', checkOut: '2026-12-24', nights: 4, rent: 400, parts: [{ segment: 'garden', rent: 400 }] },
  { status: 'canceled', checkIn: '2026-12-21', checkOut: '2026-12-23', nights: 2, rent: 999, parts: [{ segment: 'botanica', rent: 999 }] },
  { status: 'confirmed', checkIn: '2026-12-22', checkOut: '2026-12-26', nights: 4, rent: 400, parts: [{ segment: 'botanica', rent: 400 }] },
]
const o = P.onTheBooks(stays, 10, '2026-12-21', '2026-12-23')
eq('Botanica nights in the window, clipped', o.nights, 3)
eq('revenue is each night\'s share', o.revenue, 300)
eq('share = Botanica nights ÷ sellable room nights', o.share, 0.15)
eq('hotel occupancy counts every channel', o.hotelOcc, 0.25)
eq('periods', P.periods('2026-12-21').map(p => [p.label, p.from, p.toExcl]), [['Dec 21–27', '2026-12-21', '2026-12-28'], ['Dec 21–31', '2026-12-21', '2027-01-01'], ['January', '2027-01-01', '2027-02-01']])

// The email
const d = { today: '2026-12-21', yday: '2026-12-20', site: 'https://example.test', link: 'https://example.test/report/botanica?k=0123456789abcdef',
  yRows: y, yPick: P.pickup(rows, '2026-12-20', '2026-12-20'), cxl: P.cancelled(rows, '2026-12-20'), week: pk, weekFrom: '2026-12-14',
  otb: P.periods('2026-12-21').map(p => ({ label: p.label, ...o })) }
const m = P.buildPacerEmail(d)
eq('subject', m.subject, 'Botanica daily pickup · Dec 21')
ok('header date', m.html.includes('Monday, December 21'))
ok('labels', m.html.includes('Yesterday, Sun Dec 20') && m.html.includes('Last 7 days, Dec 14–20'))
ok('low-rate note only when there are some', m.html.includes('1 of the 3 bookings came in under $50 a night'))
ok('no low-rate note at zero', !P.buildPacerEmail({ ...d, week: { ...pk, low: 0 } }).html.includes('came in under'))
ok('report button carries the link', m.html.includes('href="https://example.test/report/botanica?k=0123456789abcdef"'))
ok('brand navy, no gold', m.html.includes('#0A175F') && !/gold|#C9A|#D4AF/i.test(m.html))
ok('image alt text is the brand and Jon', m.html.includes('alt="Stay Hospitality"') && m.html.includes('alt="Jon McGill"'))
ok('escapes text', P.buildPacerEmail({ ...d, yRows: [{ ...y[0], room: '<b>x' }] }).html.includes('&lt;b&gt;x'))
ok('plain text version', m.text.includes('Last 7 days: 3 bookings, 10 nights, $960'))
ok('no rows says so', P.buildPacerEmail({ ...d, yRows: [] }).html.includes('No new Botanica reservations yesterday.'))
eq('defaults: off, no recipients in code', [P.PACER_DEFAULT.on, P.PACER_DEFAULT.to, P.PACER_DEFAULT.cc], [false, [], []])
ok('greeting comes from settings, escaped', P.buildPacerEmail({ ...d, greeting: 'Hi <Team>,' }).html.includes('Hi &lt;Team&gt;,') && m.html.includes('Hello,'))

// What we're watching
const iv = { date: '2026-12-21', by: 'ray', items: ['New Year\'s Eve is 80% on the books; raise Dec 31 Botanica rates $40.', 'Call (954) 555-0100 about rates.', 'Door code 4821 changed.', 'Guest HMABC12345 extended.', 'x'.repeat(400), 'Fourth good item.', 'Fifth good item.'] }
const ins = P.pickInsights(iv, '2026-12-21')
eq('today only, at most 3, money allowed', ins.length, 3)
ok('phone, door code and confirmation code items are dropped', !ins.some(x => /555|4821|HMABC/.test(x)))
ok('long item cut to 300 characters', ins[1].length <= 300 && ins[1].endsWith('…'))
eq('stale date = no block', P.pickInsights({ ...iv, date: '2026-12-20' }, '2026-12-21'), [])
eq('missing row = no block', P.pickInsights(null, '2026-12-21'), [])
const mi = P.buildPacerEmail({ ...d, insights: ['Hold <rates> & watch'] })
ok('block shows, escaped, above the button', mi.html.includes("What we&#39;re watching") && mi.html.includes('Hold &lt;rates&gt; &amp; watch') && mi.html.indexOf('watching') < mi.html.indexOf('Open the Botanica report'))
ok('credited to the agent, not Jon', P.buildPacerEmail({ ...d, insights: ['Hold rates'], insightsBy: 'ray' }).html.includes('From Ray, Stay Hospitality&#39;s AI revenue assistant'))
eq('credit default and cleaning', [P.insightCredit(null), P.insightCredit('Jon McGill'), P.insightCredit('eve')], ["From Ray, Stay Hospitality's AI revenue assistant", "From Ray, Stay Hospitality's AI revenue assistant", "From Eve, Stay Hospitality's AI revenue assistant"])
ok('no block without insights', !m.html.includes('watching'))
ok('plain text carries them', mi.text.includes("What we're watching:"))

const nm = P.guestNameSet(['Pat Garcia', 'N/A N/A', 'May Smith-Jones', null, 'Al Bo'])
ok('names: first and last of 3+ letters, calendar words skipped', nm.has('pat') && nm.has('garcia') && nm.has('smith-jones') && !nm.has('may') && !nm.has('al') && !nm.has('n/a'))
eq('an item naming a guest is dropped, others kept', P.pickInsights({ date: '2026-12-21', items: ['The Garcia group extended to Dec 30.', 'May demand is soft; open promotions.', 'Hold rates for New Year.'] }, '2026-12-21', nm), ['May demand is soft; open promotions.', 'Hold rates for New Year.'])

// The agent op that writes them
const A = await import('../agent-ops-rules.ts')
eq('op accepted, money allowed', A.cleanArgs('set_pacer_insights', { date: '2026-12-22', items: ['Raise Dec 31 $40.'], by: 'ray' }).ok, true)
eq('phone refused', A.cleanArgs('set_pacer_insights', { date: '2026-12-22', items: ['Call 954-555-0100'] }).ok, false)
eq('4 items refused', A.cleanArgs('set_pacer_insights', { date: '2026-12-22', items: ['a', 'b', 'c', 'd'] }).ok, false)
eq('long item refused', A.cleanArgs('set_pacer_insights', { date: '2026-12-22', items: ['x'.repeat(301)] }).ok, false)
ok('standing op', A.STANDING_OPS.includes('set_pacer_insights'))

// Which Botanica link
eq('a minted code opens its own row', L.botanicaCode('0123456789abcdef'), '0123456789abcdef')
eq('anything else is the standing row', ['', null, 'botanica-report', '../x', 'ABCDEF0123456789'].map(L.botanicaCode), Array(5).fill('botanica-report'))
eq('hub path for a partner link', L.pathFor('botanica', '0123456789abcdef'), '/report/botanica?k=0123456789abcdef')
eq('hub path for the standing link', L.pathFor('botanica', 'botanica-report'), '/report/botanica')

console.log(`botanica-pacer: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
