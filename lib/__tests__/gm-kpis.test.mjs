// node lib/__tests__/gm-kpis.test.mjs
// The GM dashboard's KPI catalog and rules (lib/gm-kpis.ts). Every figure here is made up.
const K = await import('../gm-kpis.ts')
let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`)

// ---- The catalog is well formed ----
eq('every key is unique', new Set(K.KPI_KEYS).size, K.KPI_KEYS.length)
ok('every KPI belongs to a tab that exists', K.KPIS.every(k => K.TABS.some(t => t.key === k.tab)))
ok('every tab has at least one KPI', K.TABS.every(t => K.KPIS.some(k => k.tab === t.key)))
ok('every KPI opens a page', K.KPIS.every(k => /^\/[a-z]/.test(k.href)))
ok('every KPI says what it is', K.KPIS.every(k => k.label && k.hint && k.hint.length > 10))
ok('no KPI is about time spent in Breezeway (Jon: not a stat)', !K.KPIS.some(k => /minutes|time in breezeway|hours per/i.test(k.label + ' ' + k.hint)))
ok('the labor numbers are a guide, never a miss', K.KPIS.filter(k => k.tab === 'team').every(k => k.quiet === true && k.better === 'none'))
ok('between six and ten tiles on the overview', (() => { const h = K.KPIS.filter(k => k.headline).length; return h >= 6 && h <= 10 })())
ok('a key check that accepts only catalog keys', K.isKpiKey('occupancy') && !K.isKpiKey('nope') && !K.isKpiKey(null) && !K.isKpiKey('__proto__'))

// ---- Reading, change, targets ----
const src = {
  kpi: { revenue: { total: 120000, totalPrev: 100000, occupancy: 66.5, occupancyPrev: 70, adr: 150, adrPrev: 150, revpar: 99, revparPrev: 0, guestNights: 800, ownerNights: 40 },
    cleaning: { revenue: 9000, revenuePrev: 9900, turns: 60, turnsPrev: 50 }, work: { completed: 90, completedPrev: 100, completionRate: 97, completionRatePrev: 99, onTimeRate: 98, onTimeRatePrev: 98, maintenance: 12, maintenancePrev: 10, inspections: 8, inspectionsPrev: 8 },
    sentiment: { happyPct: 80, happyPctPrev: 90 }, welcome: { pct: 70, pctPrev: 80 }, glitches: { opened: 30, openedPrev: 20, open: 4, cost: 0, costPrev: 300 }, labor: { cost: 20000, costPrev: 15000, costRatio: 16.4, people: 12 } },
  rev: { headline: { avg: 4.47, prevAvg: 4.6, fiveShare: 75.5, prevFiveShare: 78.2, n: 80, lowCount: 9, replyCoverage: 95, awaitingReply: 4 } },
  day: { tiles: { glitches: { overdue: 5 }, claims: { open: 11, dueSoon: 0 } } },
  listings: { live: 40, notConnected: 2, unlisted: 0, inactive: 5, newCount: 6, medianToFirstBooking: 11 },
  onboarding: { open: 3, late: 1 }, queue: { statements: { review: 2, action: 1 }, unpaid: { count: 1 } },
}
const rows = K.kpiRows(src, { occupancy: 75, review_avg: 4.4, not_connected: 0, labor_cost: 10000, revenue: 'x', five_star: 150, completion: 95 })
const R = Object.fromEntries(rows.map(r => [r.key, r]))
eq('revenue reads value and previous, +20%', [R.revenue.value, R.revenue.prev, R.revenue.delta, R.revenue.trend], [120000, 100000, 20, 1])
eq('occupancy changes in points and went the wrong way', [R.occupancy.delta, R.occupancy.trend], [-3.5, -1])
eq('no change is flat, not a win', [R.adr.delta, R.adr.trend], [0, 0])
eq('a previous value of zero gives no percentage', [R.revpar.delta, R.revpar.trend], [null, null])
eq('a score changes as the number itself', R.review_avg.delta, -0.13)
eq('fewer is better for issues opened: more is worse', [R.issues_opened.delta, R.issues_opened.trend], [50, -1])
eq('a volume has no good direction', [R.departure_cleans.delta, R.departure_cleans.trend], [20, 0])
eq('a field the board did not send is null, not 0', [R.reply_coverage.prev, R.guest_nights.prev, R.guest_nights.delta], [null, null, null])
eq('statement items add review and action', R.statements_flagged.value, 3)
eq('under an up-target: off, with how far', [R.occupancy.status, R.occupancy.miss], ['off', 0.113])
eq('over an up-target: on', [R.review_avg.status, R.review_avg.miss], ['on', null])
eq('over a down-target of zero: off', [R.not_connected.status, R.not_connected.miss], ['off', 1])
eq('a labor target never marks a miss', R.labor_cost.status, 'none')
eq('a target that is not a number, or out of range, is no target', [R.revenue.target, R.five_star.target], [null, null])
eq('no target: no status', R.adr.status, 'none')
const hidden = Object.fromEntries(K.kpiRows(src, {}, { showMoney: false }).map(r => [r.key, r]))
eq('money is blank for someone who does not see dollars; the rest stands', [hidden.revenue.value, hidden.revenue.hidden, hidden.adr.hidden, hidden.occupancy.value], [null, true, true, 66.5])
eq('nothing came back at all: every value is null and nothing throws', K.kpiRows({}, null).every(r => r.value === null && r.status === 'none'), true)
eq('targets are cleaned', [K.cleanTarget('money', '$1,250'), K.cleanTarget('pct', '75%'), K.cleanTarget('pct', 120), K.cleanTarget('score', 4.8), K.cleanTarget('score', 9), K.cleanTarget('num', -1), K.cleanTarget('num', ''), K.cleanTarget('num', null)], [1250, 75, null, 4.8, null, null, 0, null])

// ---- Words ----
eq('values in words', [K.fmtValue('money', 258000), K.fmtValue('money', 1250000), K.fmtValue('money', 9380), K.fmtValue('pct', 66.64), K.fmtValue('score', 4.5), K.fmtValue('days', 11), K.fmtValue('days', 1), K.fmtValue('hours', 20), K.fmtValue('hours', 220.4), K.fmtValue('num', 1234.4), K.fmtValue('num', null)], ['$258k', '$1.25M', '$9,380', '66.6%', '4.50', '11 days', '1 day', '20 h', '9.2 days', '1,234', '—'])
eq('changes in words', [K.fmtDelta(R.revenue, 20), K.fmtDelta(R.revenue, -8.24), K.fmtDelta(R.occupancy, -3.5), K.fmtDelta(R.review_avg, -0.13), K.fmtDelta(R.first_booking, 2), K.fmtDelta(R.revenue, null)], ['+20%', '-8.2%', '-3.5 pts', '-0.13', '+2', ''])

// ---- Signals ----
const sg = K.signals(rows, 'vs the prior 30 days')
eq('off-target comes first, furthest off first', sg.attention.slice(0, 2).map(s => s.key), ['not_connected', 'occupancy'])
ok('an off-target line names the value and the target', /Occupancy: 66.5%, under the 75% target and -3.5 pts vs the prior 30 days/.test(sg.attention.find(s => s.key === 'occupancy').text))
ok('a big wrong-way move is raised without a target', sg.attention.some(s => s.key === 'issues_opened' && /Guest issues opened: 30, \+50% vs the prior 30 days/.test(s.text)))
ok('a small move is not raised', !sg.attention.some(s => s.key === 'on_time') && !sg.wins.some(s => s.key === 'on_time') && !sg.attention.some(s => s.key === 'completion'))
ok('a win: on target', sg.wins.some(s => s.key === 'completion' && /Work completed: 97%, at or above the 95% target/.test(s.text)))
ok('on target but sliding is still raised', sg.attention.some(s => s.key === 'review_avg' && /-0.13/.test(s.text)) && !sg.wins.some(s => s.key === 'review_avg'))
ok('a win: a big move the right way', sg.wins.some(s => s.key === 'revenue' && /\+20%/.test(s.text)))
ok('a volume going up is neither', !sg.attention.some(s => s.key === 'departure_cleans') && !sg.wins.some(s => s.key === 'departure_cleans'))
ok('labor is never raised', !sg.attention.some(s => s.key === 'labor_cost') && !sg.wins.some(s => s.key === 'labor_cost'))
ok('a KPI appears once', new Set(sg.attention.concat(sg.wins).map(s => s.key)).size === sg.attention.length + sg.wins.length)
{
  const zero = K.signals(K.kpiRows({ kpi: { glitches: { cost: 0, costPrev: 800, opened: 10, openedPrev: 10 } } }, {}), 'x')
  ok('money that fell to exactly nothing is not called a win', !zero.wins.some(s => s.key === 'issue_cost') && !zero.attention.some(s => s.key === 'issue_cost'))
  const some = K.signals(K.kpiRows({ kpi: { glitches: { cost: 200, costPrev: 800 } } }, {}), 'x')
  ok('money that fell but is not nothing still is', some.wins.some(s => s.key === 'issue_cost'))
}
eq('money hidden: no money signal', K.signals(K.kpiRows(src, {}, { showMoney: false }), 'x').wins.some(s => s.key === 'revenue'), false)

// ---- The read ----
{
  const rd = K.readout(rows, 'vs the prior 30 days')
  ok('the lead is revenue and its change, in words', /^Revenue is \$\d.*, up 20% on the prior 30 days\.$/.test(rd.lead), rd.lead)
  ok('occupancy and rate share a sentence', rd.rest.some(t => /^Occupancy is 66.5%, down 3.5 pts, at an average rate of \$/.test(t)), JSON.stringify(rd.rest))
  ok('reviews in words', rd.rest.some(t => /^Guests rate us \d\.\d\d/.test(t)))
  const noMoney = K.readout(K.kpiRows(src, {}, { showMoney: false }), 'vs the prior 30 days')
  ok('without dollars the lead is occupancy; no dollar figure appears anywhere', /^Occupancy is 66.5%/.test(noMoney.lead) && !/\$/.test(noMoney.lead + noMoney.rest.join(' ')), noMoney.lead + ' | ' + noMoney.rest.join(' | '))
  eq('nothing came back: nothing is said', K.readout(K.kpiRows({}, null), 'x'), { lead: '', rest: [] })
  eq('moved, in words', [K.movedWords({ change: 'pct', fmt: 'money', delta: 24 }), K.movedWords({ change: 'pts', fmt: 'pct', delta: -2.7 }), K.movedWords({ change: 'abs', fmt: 'score', delta: 0.02 }), K.movedWords({ change: 'pct', fmt: 'num', delta: 0 }), K.movedWords({ change: 'pct', fmt: 'num', delta: null })], ['up 24%', 'down 2.7 pts', 'up 0.02', '', ''])
}

// ---- The date range ----
const T = '2026-12-07'
eq('30 days ends today and is 30 days long', K.rangeDates('30', T), { from: '2026-11-08', to: '2026-12-07' })
eq('7 and 90 days', [K.rangeDates('7', T).from, K.rangeDates('90', T).from], ['2026-12-01', '2026-09-09'])
eq('this month', K.rangeDates('mtd', T), { from: '2026-12-01', to: '2026-12-07' })
eq('last month is the whole month', K.rangeDates('lastm', T), { from: '2026-11-01', to: '2026-11-30' })
eq('last month across a year end', K.rangeDates('lastm', '2027-01-03'), { from: '2026-12-01', to: '2026-12-31' })
eq('year to date', K.rangeDates('ytd', T), { from: '2026-01-01', to: '2026-12-07' })
eq('a custom range, either order', K.rangeDates('custom', T, { from: '2026-11-20', to: '2026-11-01' }), { from: '2026-11-01', to: '2026-11-20' })
eq('a custom range never runs past today', K.rangeDates('custom', T, { from: '2026-12-01', to: '2026-12-31' }), { from: '2026-12-01', to: '2026-12-07' })
eq('a custom range is cut to a year', K.rangeDates('custom', T, { from: '2024-01-01', to: '2026-12-01' }), { from: '2025-12-01', to: '2026-12-01' })
eq('a bad custom range falls back to 30 days', K.rangeDates('custom', T, { from: 'x', to: '' }), { from: '2026-11-08', to: '2026-12-07' })

console.log(`gm kpis: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
