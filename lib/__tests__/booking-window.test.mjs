// node --experimental-strip-types lib/__tests__/booking-window.test.mjs
// The booking window (Jon 2026-12-30; lib/garden/booking-window + the dates lib/garden/segment-stays puts on a stay). Fake data only.
const { register } = await import('node:module')
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { if (/^\\.\\.?\\//.test(s) && !/\\.[a-z]+$/.test(s)) { try { return await n(s + '.ts', c) } catch {} } return n(s, c) }"))
const W = await import('../garden/booking-window.ts')
const S = await import('../garden/segment-stays.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const cb = (id, booked_at, check_in, more = {}) => ({ id, booked_at, check_in, ...more })

// When it was booked
eq('Cloudbeds gives the hotel clock: read as it stands, never shifted', W.bookedInCloudbeds(cb('6C1', '2026-12-20T23:30:00+00:00', '2026-12-21')), { d: '2026-12-20', m: 1410, lead: 1 })
eq('a date-only booking from the old system has a day and no time', W.bookedInCloudbeds(cb('6BXAAA', '2026-10-13T00:00:01+00:00', '2026-10-20')), { d: '2026-10-13', m: null, lead: 7 })
eq('an imported booking re-dated later is counted from the import and has no day', W.bookedInCloudbeds(cb('6BXBBB', '2026-12-10T18:00:00+00:00', '2026-12-23')), { d: null, m: null, lead: 43, atLeast: true })
eq('booked after midnight, filed under the night before: same day', W.bookedInCloudbeds(cb('6C2', '2026-12-04T04:12:00+00:00', '2026-12-03')).lead, 0)
eq('entered the afternoon after arrival: not known', W.bookedInCloudbeds(cb('6C3', '2026-12-04T15:00:00+00:00', '2026-12-03')).lead, null)
eq('dated days after arrival: not known', W.bookedInCloudbeds(cb('6C4', '2026-12-08T09:00:00+00:00', '2026-12-03')).lead, null)
eq('no date at all', W.bookedInCloudbeds(cb('6C5', null, '2026-12-03')), { d: null, m: null, lead: null })
const g = { created_at: '2026-12-02T02:15:00+00:00', check_in: '2026-12-05' }
eq('Guesty is true UTC: 02:15 UTC is 9:15 PM the evening before in New York', W.bookedInGuesty(g), { d: '2026-12-01', m: 1275, lead: 4 })
eq('and in summer time', W.nyClock('2026-07-01T03:00:00Z'), { d: '2026-06-30', m: 1380 })
eq('a moved booking takes Guesty\'s date and arrival', W.bookedInCloudbeds(cb('6X1', '2026-12-08T10:45:00+00:00', '2026-12-08'), g), { d: '2026-12-01', m: 1275, lead: 4 })
eq('the move\'s noon stamp is a day without a time', W.bookedInCloudbeds(cb('6X2', '2026-11-24T07:00:00+00:00', '2026-12-24')), { d: '2026-11-24', m: null, lead: 30 })
eq('which rows to ask Guesty about', [cb('', '2026-11-24T07:00:00+00:00', ''), cb('', '2026-12-08T10:45:00+00:00', '', { source: 'Airbnb (API)' }), cb('', '2026-12-08T10:45:00+00:00', '', { source: 'Expedia' }), cb('', '2026-12-20T07:00:00+00:00', '')].map(W.maybePorted), [true, true, false, false])
const st = S.fromCb({ id: '6X3', status: 'confirmed', check_in: '2026-12-10', check_out: '2026-12-12', source: 'Airbnb (API)', room_names: ['4109'], booked_at: '2026-12-08T10:45:00+00:00', guesty: { created_at: '2026-12-07T15:00:00+00:00', check_in: '2026-12-10' } })
eq('a stay carries it', st.booked, { d: '2026-12-07', m: 600, lead: 3 })

// Adding it up
const row = (s, l, m, d = '2026-12-01', c = 'X') => ({ s, a: '2026-12-10', d, m, l, c, n: 1, id: s + l + m })
const R = [row('botanica', 0, 1200), row('botanica', 1, 30), row('botanica', 5, 1190), row('garden', 0, 600), row('garden', 8, null), row('garden', 40, 1210, '2026-12-02'), row('garden', null, null, null)]
const b = W.summarize(W.onSide(R, 'botanica')), ga = W.summarize(W.onSide(R, 'garden'))
eq('Botanica', [b.bookings, b.avg, b.median, b.sameDay, b.within1, b.within7, b.over7], [3, 2, 1, 33, 67, 100, 0])
eq('Garden: the unknown one is counted as a booking and never averaged', [ga.bookings, ga.known, ga.avg, ga.median, ga.within7, ga.over30, ga.timed], [4, 3, 16, 8, 33, 33, 2])
eq('average time: 8 PM, 12:30 AM and 7:50 PM average to the evening, not midday', W.clockLabel(b.usual), '9:27 PM')
eq('nothing booked', [W.summarize([]).avg, W.summarize([]).usual, W.summarize([]).busiest], [null, null, null])
eq('two-hour blocks', [W.hourBlocks(R, 2).length, W.hourBlocks(R, 2)[10], W.hourBlocks(R, 2)[0]], [12, 2, 1])
eq('one-hour blocks', [W.hourBlocks(R, 1).length, W.hourBlocks(R, 1)[20], W.hourBlocks(R, 1)[19]], [24, 2, 1])
eq('steps cover every window once', Math.round(W.leadShares(R).reduce((a, x) => a + x, 0)), 100)
const cu = W.curve(W.onSide(R, 'garden'), 30)
eq('the curve: 40-day booking in at day 30, 8-day at day 8, all by arrival', [cu[0], cu.find(x => x.d === 8), cu[30]].map(x => Math.round(x.pct)), [33, 67, 100])
const bd = W.byDate(R, 2)
eq('by date, newest first, undated left out', bd.map(x => [x.date, x.total, x.noTime]), [['2026-12-02', 1, 0], ['2026-12-01', 5, 1]])
eq('labels', [W.blockLabel(18, 2), W.blockLabel(22, 2), W.blockLabel(23, 1), W.blockLabel(0, 2), W.blockLabel(10, 2), W.clockLabel(0), W.clockLabel(1175)], ['6–8 PM', '10 PM–12 AM', '11 PM–12 AM', '12–2 AM', '10 AM–12 PM', '12:00 AM', '7:35 PM'])
console.log(`booking-window: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
