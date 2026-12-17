// node lib/__tests__/drr-feeds.test.mjs
// THE DRR LIVE API (lib/drr-feeds.ts): reservation exports to unit-month by the DRR's rules, budgets, P&L, pace log.
const D = await import('../drr-feeds.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

eq('csv inside {csv:[string]}', D.csvOf({ csv: ['A,B\n1,2'], names: [], timestamp: 1 }), 'A,B\n1,2')
eq('no csv', D.csvOf({ snapshots: [] }), null)
eq('snapshots array', D.recordsOf({ snapshots: [{ date: '2026-12-01' }] }).length, 1)
eq('day from US date', D.dayOf('12/3/2026'), '2026-12-03')
eq('day from ISO time', D.dayOf('2026-12-03T15:00:00Z'), '2026-12-03')
eq('nights across a month', D.nightsOf('2026-12-30', '2027-01-02'), ['2026-12-30', '2026-12-31', '2027-01-01'])
eq('no nights when out <= in', D.nightsOf('2026-12-03', '2026-12-03'), [])
eq('money with $ and commas', D.money('$1,234.50'), 1234.5)
eq('money in brackets', D.money('(20)'), -20)

const rows = [
  // 3 nights: 2 in Dec, 1 in Jan. Accommodation split by night; cleaning and fees whole to December (check-in).
  { listing: 'Harbor 101', check_in: '2026-12-30', check_out: '2027-01-02', accommodation_fare: '300', net_accommodation_fare: '255', cleaning_fare: '90', fee_parking: '30', fee_detail: 'x' },
  { listing: 'Harbor 101', check_in: '2026-12-10', check_out: '2026-12-12', accommodation_fare: '200', net_accommodation_fare: '170', cleaning_fare: '90' },
  { listing: 'Harbor 102', check_in: '2027-01-05', check_out: '2027-01-06', accommodation_fare: '100', net_accommodation_fare: '100', cleaning_fare: '80' },
  { listing: '', check_in: '2026-12-01', check_out: '2026-12-02', accommodation_fare: '999' },
]
const all = D.unitMonthsFromReservations(rows, () => true)
const dec = all.find(u => u.listing === 'Harbor 101' && u.month === '2026-12')
const jan = all.find(u => u.listing === 'Harbor 101' && u.month === '2027-01')
eq('Dec nights', dec.nights_sold, 4)
eq('Dec gross accom (200 + 2/3 of 300)', dec.gross_accom, 400)
eq('Dec net accom (170 + 2/3 of 255)', dec.net_accom, 340)
eq('Dec cleaning, both check-ins', dec.gross_cleaning, 180)
eq('Dec check-ins', dec.check_ins, 2)
eq('fees go to the check-in month', dec.fees, { fee_parking: 30 })
eq('Dec net ADR', dec.net_adr, 85)
eq('Jan gets the third night only', [jan.nights_sold, jan.gross_accom, jan.net_accom, jan.gross_cleaning, jan.check_ins], [1, 100, 85, 0, 0])
ok('a row with no listing is skipped', !all.some(u => !u.listing))
const onlyJan = D.unitMonthsFromReservations(rows, m => m === '2027-01')
eq('keep() limits months', onlyJan.map(u => u.listing + ' ' + u.month), ['Harbor 101 2027-01', 'Harbor 102 2027-01'])

const baseline = { key: 'pnl-budget-2026', months: {
  '2026-01': { sec: { income: 500000, ni: 20000 }, dash: { net: 400000, mgmtFee: 60000, netClean: 30000, other: 10000 }, drivers: { Elser: { units: 10, nights: 250, occ: 80.6, adr: 150, net: 37500, clean: 3000 } }, accts: { '4101': 400000, '5107': 1200 } },
  '2026-02': { sec: { income: 450000 }, dash: { net: 360000 } },
} }
const b = D.budgetRows(baseline, 'pnl-budget-2026')
eq('budget rows: 2 portfolio + 1 building', b.map(r => r.month + ' ' + r.scope), ['2026-01 portfolio', '2026-01 building:Elser', '2026-02 portfolio'])
eq('portfolio budget', [b[0].net_accom, b[0].mgmt_fee, b[0].net_cleaning, b[0].other_revenue, b[0].total], [400000, 60000, 30000, 10000, 500000])
eq('building drivers', [b[1].nights_sold, b[1].occupancy, b[1].adr, b[1].net_accom], [250, 80.6, 150, 37500])
eq('budget accounts', D.pnlLines(baseline, 'budget', 'accts').map(l => l.account + '=' + l.amount), ['4101=400000', '5107=1200'])
eq('a wrapped document still finds its months', D.budgetRows({ doc: baseline }, 'v').length, 3)
eq('qb actuals by month and account', D.pnlLines({ actuals: { '2026-10': { '4101': 1000, note: 'x' }, '2026-11': { '4101': '1100.5' } } }, 'actual').map(l => l.month + ' ' + l.amount), ['2026-10 1000', '2026-11 1100.5'])
eq('budget years', D.budgetYears({ budgets: [{ year: 2026 }, { year: 2025 }, { year: 'x' }] }), [2025, 2026])

const pace = { history: [
  { date: '2026-12-09', live: { Y: 2026, M: 12, fcNetAccom: 1, fcOcc: 1 }, forward: {} },
  { date: '2026-12-10', live: { Y: 2026, M: 12, netAccom: 300000, fcNetAccom: 420000, fcOcc: 71.2 }, forward: { '2027-01': { netAccom: 150000, nights: 2000 }, '2027-02': { netAccom: 90000, nights: 1200 } } },
] }
const p = D.paceProjections(pace)
eq('pace as of the newest day', p.asOf, '2026-12-10')
eq('this month forecast + forward booked', p.rows.map(r => r.month + ' ' + r.scenario + ' ' + r.net_accom), ['2026-12 base 420000', '2027-01 booked 150000', '2027-02 booked 90000'])
eq('no history, no rows', D.paceProjections({}).rows.length, 0)

// plan documents (Dana 12-11)
const L = { budgets: [{ key: 'pnl-budget-2026', year: 2026 }, { key: 'pnl-budget-2027', year: 2027 }], snaps: ['pnl-fcst-snap-2026-10', { key: 'pnl-fcst-snap-2026-11' }] }
eq('plan keys: next year budget + newest snap', D.planDocKeys(L, 2027), { budget: 'pnl-budget-2027', fcstSnap: 'pnl-fcst-snap-2026-11' })
eq('plan keys: budget not listed', D.planDocKeys(L, 2028).budget, null)
eq('plan keys: nothing', D.planDocKeys(null, 2027), { budget: null, fcstSnap: null })
eq('plan keys: no partial match', D.planDocKeys({ k: 'pnl-budget-20271' }, 2027).budget, null)

// Mapping fixes (Dana 12-11): roster ids, short names, nights available, QB names, GP/NOI, budget KPIs.
{
  const roster = D.rosterUnits({ units: JSON.stringify({ 'Harbor - 101 - 1BR': { building: 'Harbor', status: 'live', listingId: 'L101' }, 'Harbor - 102 - 1BR': { status: 'offboarded', listingId: 'L102' } }) })
  const nick = new Map([['harbor 201', 'G201']])
  eq('short listing', D.shortListing('Harbor - 101 - 1BR / Bright 1BR | Pool'), 'Harbor - 101 - 1BR')
  eq('roster id wins', D.listingIdFor('Harbor - 101 - 1BR / Bright 1BR', roster, nick), 'L101')
  eq('nickname on short name', D.listingIdFor('Harbor 201 / Sunny', roster, nick), 'G201')
  eq('no match', D.listingIdFor('Nowhere 9 / x', roster, nick), null)
  eq('days in Feb 2028', D.daysInMonth('2028-02'), 29)
  eq('live unit available all month', D.nightsAvailable(roster.get('harbor - 101 - 1br'), '2026-11'), 30)
  eq('not live = unknown', D.nightsAvailable(roster.get('harbor - 102 - 1br'), '2026-11'), null)
  const qb = D.qbActuals({ year: '2026', accounts: JSON.stringify({ '4101': { label: 'Cleaning Income/Misc', byMonth: { '1': 100, '2': 200 } }, '6000': { label: 'Payroll', byMonth: { '1': 40 } } }), layout: JSON.stringify([{ code: '5100', label: '5100 Cost of Rentals' }]) })
  eq('qb lines', qb.lines.map(l => l.month + ' ' + l.account + ' ' + l.amount + ' ' + l.account_name), ['2026-01 4101 100 Cleaning Income/Misc', '2026-02 4101 200 Cleaning Income/Misc', '2026-01 6000 40 Payroll'])
  eq('qb names from layout too', qb.names['5100'], 'Cost of Rentals')
  eq('gp and noi', D.gpNoi([{ account: '4101', amount: 1000 }, { account: '5100', amount: 300 }, { account: '6000', amount: 200 }, { account: '7000', amount: 50 }]), { income: 1000, cogs: 300, opex: 200, other: 50, gp: 700, noi: 500 })
  const lay = [
    { code: null, kind: 'open', depth: 0, label: 'Expenses' },
    { code: '6800', kind: 'open', depth: 1, label: '6800 Payroll Expenses' },
    { code: null, kind: 'account', depth: 2, label: 'Recruiting/screening', byMonth: { '6': 65.98, '7': 101.99 } },
    { code: null, kind: 'total', depth: 1, label: 'Total for 6800 Payroll Expenses', byMonth: { '6': 65.98 } },
    { code: null, kind: 'account', depth: 1, label: 'Interest Paid', byMonth: { '3': 0 } },
    { code: null, kind: 'open', depth: 0, label: 'Mystery' },
    { code: null, kind: 'account', depth: 1, label: 'Orphan', byMonth: { '1': 5 } },
  ]
  eq('uncoded take parent code', D.uncodedAccounts(lay).map(u => u.code), ['6800:recruiting-screening', '6000:interest-paid'])
  const qb2 = D.qbActuals({ year: 2026, accounts: {}, layout: lay })
  eq('uncoded lines', qb2.lines.map(l => l.month + ' ' + l.account + ' ' + l.amount), ['2026-06 6800:recruiting-screening 65.98', '2026-07 6800:recruiting-screening 101.99', '2026-03 6000:interest-paid 0'])
  eq('uncoded counts as opex', D.gpNoi(qb2.lines).opex, 167.97)
  const b2 = D.budgetRows(baseline, 'v')
  eq('portfolio KPIs from drivers', [b2[0].nights_sold, b2[0].adr, b2[0].occupancy], [250, 150, 0.806])
  eq('budget derived gp/noi in raw', b2[0].raw.derived, { income: 400000, cogs: 1200, opex: 0, other: 0, gp: 398800, noi: 398800 })
}
{
  // kpi-scorecard: one document, kept only when it has people; an empty or odd pull keeps the last good copy.
  eq('scorecard kept', D.scorecardDocToKeep({ housekeepers: [{ name: 'A' }, { name: 'B' }], meta: {} })?.people, 2)
  eq('empty pull keeps last copy', [D.scorecardDocToKeep({ housekeepers: [] }), D.scorecardDocToKeep(null), D.scorecardDocToKeep([1]), D.scorecardDocToKeep({ rows: [] })], [null, null, null, null])
  eq('one fixed slot, so a second pull overwrites the first', D.KPI_SCORECARD_DOC, { feed: 'doc:kpi-scorecard', month: '', row_key: 'doc' })
}
console.log(`drr-feeds: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
