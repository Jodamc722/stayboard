// node lib/__tests__/report-local-dates.test.mjs
// Local big dates (lib/report-calendar localEvents) and the "bookings since" window
// (lib/report-headlines bookingsWindow). Real building names; every stay is made up.
const C = await import('../report-calendar.ts')
const H = await import('../report-headlines.ts')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)

const stay = (u, ci, co, g = 100) => ({ u, ci, co, ch: '', own: false, g, f: 10, c: 20 })
// Four Capri units in Lake Worth Beach (market North), report window Dec 2026 – Feb 2027.
const capri = ['Capri 101 - 1BR', 'Capri 102 - Studio', 'Capri 109 - Studio', 'Capri 111 - Studio'].map((l, i) => ({ id: 'c' + i, label: l, building: 'Capri', beds: 1, liveFrom: null, market: 'North' }))
const base = {
  from: '2026-12-01', toIncl: '2027-02-28', asOf: '2026-11-26', units: capri,
  stays: [stay(0, '2026-12-10', '2026-12-20')],
  // Last New Year's Eve every unit sold, at a higher rate; nothing else much.
  ly: { from: '2025-12-01', toIncl: '2026-02-28', stays: [0, 1, 2, 3].map(u => stay(u, '2025-12-30', '2026-01-02', 250)) },
  shared: [],
}
const labels = r => r.shown.map(e => e.label)
const lw = C.localEvents(base, {}, 'netota')
ok('Art Basel Miami Beach is NOT shown for Lake Worth units', !labels(lw).includes('Art Basel Miami Beach'))
ok('…and is listed as dropped, with the reason', lw.dropped.some(d => d.e.label === 'Art Basel Miami Beach' && /Miami event/.test(d.why)))
ok("New Year's Eve is shown: last year it lifted these units", labels(lw).includes("New Year's Eve"))
eq("…seen in last year's bookings", C.eventLift(base, lw.shown.find(e => e.label === "New Year's Eve"), 'netota').seen, 'last year')
ok('Christmas is dropped: no lift here, last year or now', !labels(lw).includes('Christmas') && lw.dropped.some(d => d.e.label === 'Christmas'))
ok("Miami Boat Show / Miami Open are not Lake Worth events", !labels(lw).some(l => /Miami/.test(l)))

// The same calendar for Arya (Miami): the Miami events are local there.
const arya = { ...base, units: capri.map((u, i) => ({ ...u, label: 'Arya 1' + i + '04 - 1BR', building: 'Arya', market: 'Miami' })) }
ok('Art Basel IS shown for Miami units', labels(C.localEvents(arya, {}, 'netota')).includes('Art Basel Miami Beach'))

// A Miami event that DID lift Lake Worth units stays (demonstrated impact).
const busy = { ...base, ly: { ...base.ly, stays: base.ly.stays.concat([0, 1, 2, 3].map(u => stay(u, '2025-12-03', '2025-12-06', 220))) } }
ok('an out-of-market event shows when the data shows a lift here', labels(C.localEvents(busy, {}, 'netota')).includes('Art Basel Miami Beach'))

// The team decides last: their own events always show, and "Show anyway" puts one back.
const team = C.localEvents(base, { events: [{ label: 'SunFest', from: '2027-01-15', to: '2027-01-17' }], include: ['Art Basel Miami Beach|2026-12-02'] }, 'netota')
ok("a team-added event always shows", labels(team).includes('SunFest'))
ok('"Show anyway" brings a dropped event back', labels(team).includes('Art Basel Miami Beach'))
// A shared date that says where it is.
const shared = C.localEvents({ ...base, shared: [{ label: 'Palm Beach Boat Show', from: '2027-02-20', to: '2027-02-21', region: ['North'] }, { label: 'Coconut Grove Arts', from: '2027-02-13', to: '2027-02-14', region: ['Miami'] }] }, {}, 'netota')
ok('a shared North event shows for North units', labels(shared).includes('Palm Beach Boat Show'))
ok('a shared Miami event does not', !labels(shared).includes('Coconut Grove Arts'))
// Markets from the building when the calendar predates unit.market.
eq('markets fall back to the building lookup', C.calMarkets({ units: [{ building: 'Capri', label: 'x' }, { building: 'Arya', label: 'y' }] }, b => (b === 'Capri' ? 'North' : 'Miami')), ['North', 'Miami'])
eq('no lookup and no stored market: none', C.calMarkets({ units: [{ building: 'Capri', label: 'x' }] }), [])

// Lift rule and year shift.
const S = (occPct, adr, sold = 1, unitNights = 10) => ({ nights: 1, unitNights, sold, owner: 0, open: 0, occPct, adr, revenue: 0, unitsFull: 0, units: 1 })
ok('10 points over the average is a lift', C.showsLift(S(40, 100), S(30, 100)))
ok('9 points is not', !C.showsLift(S(39, 100), S(30, 100)))
ok('15% over the average rate is a lift', C.showsLift(S(30, 115), S(30, 100)))
ok('nothing sold is never a lift', !C.showsLift(S(90, 300, 0), S(30, 100)))
eq('Thanksgiving a year earlier is recomputed (it moves)', C.eventYearBefore({ label: 'Thanksgiving weekend', from: '2026-11-25', to: '2026-11-28', source: 'holiday' }).from, '2025-11-26')
eq('a market event a year earlier is moved back a year', C.eventYearBefore({ label: 'X', from: '2026-12-02', to: '2026-12-05' }).from, '2025-12-02')

// ---- "New bookings since <date>" ----
const W = H.bookingsWindow
eq('a date set on the slide: from it to today, pinned', W({ sinceDate: '2026-11-03', asOf: '2026-11-26', today: '2026-12-16' }), { since: '2026-11-03', until: '2026-12-16', pinned: true })
eq('a pinned date survives a plain refresh', W({ stored: { since: '2026-11-03', asOf: '2026-12-16', pinned: true }, asOf: '2026-11-26', today: '2026-12-20' }), { since: '2026-11-03', until: '2026-12-16', pinned: true })
eq('no date anywhere: since the last owner report, to the report date', W({ lastReport: '2026-10-28', asOf: '2026-11-26', today: '2026-12-16' }), { since: '2026-10-28', until: '2026-11-26', pinned: false })
eq('no last report either: 30 days back', W({ asOf: '2026-11-26', today: '2026-12-16' }).since, '2026-10-27')
eq('an explicit end date is kept', W({ sinceDate: '2026-11-01', to: '2026-11-15', asOf: '2026-11-26', today: '2026-12-16' }).until, '2026-11-15')
eq('a start after the end is pulled back', W({ sinceDate: '2026-12-20', to: '2026-12-01', asOf: '2026-11-26', today: '2026-12-16' }).since, '2026-12-01')
eq('garbage dates are ignored', W({ sinceDate: 'yesterday', asOf: '2026-11-26', today: '2026-12-16' }).pinned, false)
eq('title with the date', H.bookingsTitle('2026-11-03', '2026-12-16', '2026-12-16'), 'New bookings since Nov 3')
eq('title with an end date that is not today', H.bookingsTitle('2026-11-03', '2026-11-30', '2026-12-16'), 'New bookings since Nov 3 to Nov 30')

console.log(`report-local-dates: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
