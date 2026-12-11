import * as P from '../private-tracker.ts'
let pass = 0, fail = 0
const ok = (n, c) => { if (c) pass++; else { fail++; console.log('FAIL', n) } }
const eq = (n, g, w) => ok(n + ` (got ${JSON.stringify(g)})`, JSON.stringify(g) === JSON.stringify(w))
// Made-up numbers only (this repository is public).
eq('net income', P.netIncome([{ month: 'm', account: '4101', amount: 100 }, { month: 'm', account: '7000', amount: 5 }, { month: 'm', account: '5102', amount: 30 }, { month: 'm', account: '6000', amount: 20 }, { month: 'm', account: '8100', amount: 1 }, { month: 'm', account: 'Misc', amount: 999 }]), 54)
ok('bad plan rejected', typeof P.parsePlan({ rows: [{ ym: '2026-13', plan_ni: 1, cleans: 1, hk_labor: 1 }] }, 'now', 'me') === 'string')
const plan = P.parsePlan({ shareRate: 0.5, shareLabel: 'Test share', rows: [
  { ym: '2030-01', plan_ni: 100, cleans: 10, hk_labor: 500 }, { ym: '2030-02', plan_ni: 200, cleans: 10, hk_labor: 500 },
  { ym: '2031-01', plan_ni: 300, cleans: 10, hk_labor: 300 }, { ym: '2031-02', plan_ni: 400, cleans: 20, hk_labor: 600 },
] }, 'now', 'me')
ok('plan parsed', typeof plan === 'object')
const lines = [{ month: '2030-01', account: '4101', amount: 1000 }, { month: '2030-01', account: '5102', amount: 880 }]
const t = P.tracker(plan, lines, 2030)
eq('base uses actual for closed months', t.base, 120 + 200)
eq('proj from plan', t.proj, 700)
eq('growth and share', [t.growth, t.share], [380, 190])
// labor 2030: (880 actual + 500 plan) / 20 = 69; 2031: 900 / 30 = 30
eq('labor per clean', [t.laborBase, t.laborNext], [69, 30])
// risk: 700 − 30 open cleans × 39 = −470; share 0.5 × (−470 − 320)
eq('risk case', [t.risk, t.riskShare], [-470, -395])
eq('month row', t.months.base[0], { ym: '2030-01', plan: 100, actual: 120, used: 120, variance: 20, laborPlan: 50, laborActual: 88, cleans: 10 })
console.log(`private-tracker: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
