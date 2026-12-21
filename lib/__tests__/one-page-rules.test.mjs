import * as R from '../one-page-rules.ts'
let pass = 0, fail = 0
const ok = (c, m) => { if (c) { pass++; console.log('ok', m) } else { fail++; console.log('FAIL', m) } }
ok(R.boardMarket('All', 'Broward') === 'All', 'All stays All')
ok(R.boardMarket('Miami', 'Palm Beach') === 'Miami', 'Miami ignores sub')
ok(R.boardMarket('North', 'Broward') === 'Broward', 'North + Broward')
ok(R.boardMarket('North', 'Palm Beach') === 'North', 'North + Palm Beach = board North')
ok(R.briefPlan('All', 'Broward') === null, 'no brief on All')
ok(R.briefPlan('North', 'Palm Beach') === 'north', 'PB brief')
const q = R.readOpQuery({ m: 'North', sub: 'Palm Beach', tab: 'board' })
ok(q.m === 'North' && q.sub === 'Palm Beach' && q.tab === 'today', 'old Day board link opens Today')
const d = R.readOpQuery({ m: 'Mars', sub: 'x', tab: 'y' }, 'Miami')
ok(d.m === 'Miami' && d.sub === 'Both' && d.tab === 'dashboard', 'unknowns fall to defaults (Dashboard first)')
ok(R.OP_TABS.length === 9 && R.OP_TABS[0] === 'dashboard' && R.OP_MORE.every(t => R.OP_TABS.includes(t)) && R.readOpQuery({ m: 'Miami', tab: 'calendar' }).tab === 'schedule' && R.OP_TABS.every(t => R.OP_TAB_LABEL[t]), 'every tab has a label')
ok(R.readOpQuery({ m: 'All', tab: 'brief' }).tab === 'today', 'old brief tab link falls back')
ok(R.readOpQuery({ m: 'Miami', tab: 'newprops' }).tab === 'newprops', 'new tabs read back')
// Jon 12-21: the "North" desk is labelled Broward and opens on Broward + Palm Beach together.
ok(R.boardMarket('North', 'Both') === 'NorthAll' && R.readOpQuery({ m: 'North' }).sub === 'Both', 'Broward desk defaults to both areas')
ok(R.opMarketLabel('North') === 'Broward' && R.opTitle('North', 'Both') === 'Broward' && R.opTitle('North', 'Palm Beach') === 'Broward · Palm Beach', 'labels say Broward, not North')
ok(R.boardMarkets('NorthAll').join() === 'Broward,North' && R.boardMarkets('Miami').join() === 'Miami', 'NorthAll stacks Broward then Palm Beach')
ok(R.briefPlans('North', 'Both').join() === 'broward,north' && R.briefPlan('North', 'Both') === null && R.briefPlan('North', 'Broward') === 'broward', 'both briefs on both areas')
ok(R.railStays([{ reservation_id: '1', unit_name: 'A 1', guest_name: 'Fake Guest', check_in: '2026-12-21', reason: 'VIP', market: 'North' }, { reservation_id: '2', unit_name: 'B 2', guest_name: 'Test', check_in: '2026-12-21', reason: 'VIP', market: 'Miami' }], 'NorthAll').length === 1, 'stays on NorthAll = Broward + Palm Beach')
ok(R.deskOfBoardMarket('NorthAll').sub === 'Both', 'NorthAll opens the Broward desk on both')
console.log(`${pass} passed`); if (fail) process.exit(1)
