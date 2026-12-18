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
ok(q.m === 'North' && q.sub === 'Palm Beach' && q.tab === 'board', 'query read back')
const d = R.readOpQuery({ m: 'Mars', sub: 'x', tab: 'y' }, 'Miami')
ok(d.m === 'Miami' && d.sub === 'Broward' && d.tab === 'today', 'unknowns fall to defaults')
ok(R.OP_TABS.length === 11 && R.OP_TABS.every(t => R.OP_TAB_LABEL[t]), 'every tab has a label')
ok(R.readOpQuery({ m: 'All', tab: 'brief' }).tab === 'today', 'old brief tab link falls back')
ok(R.readOpQuery({ m: 'Miami', tab: 'newprops' }).tab === 'newprops', 'new tabs read back')
console.log(`${pass} passed`); if (fail) process.exit(1)
