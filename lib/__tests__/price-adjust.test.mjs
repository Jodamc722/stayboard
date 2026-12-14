// node lib/__tests__/price-adjust.test.mjs — guesty_price_adjust (fake ids and amounts only)
import * as R from '../agent-ops-rules.ts'
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }
const RID = 'aaaaaaaaaaaaaaaaaaaaaaaa'
const items = [
  { normalType: 'AF', title: 'Accommodation fare', amount: 1000 },
  { normalType: 'PRO', title: 'Monthly Discount', amount: -100 },
  { normalType: 'AFE', secondIdentifier: 'COMMUNITY', title: 'Fee A', amount: 63 },
  { normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE', title: 'Fee B', amount: 18 },
  { normalType: 'LT', isTax: true, type: 'TAX', title: 'Tax', amount: 100 },
]
const sub = 981
const adj = [{ normalType: 'PRO', secondIdentifier: null, amount: 100, description: null }, { normalType: 'AF', secondIdentifier: null, amount: -10, description: null }, { normalType: 'AFE', secondIdentifier: 'COMMUNITY', amount: 7, description: null }, { normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE', amount: 3, description: null }]
const p = R.paPlan(items, sub, adj, 1081)
ok(p.ok && p.subTotalAfter === 1081, 'plan subtotal')
ok(p.ok && p.lines.find(l => l.normalType === 'PRO').after === 0 && p.lines.find(l => l.normalType === 'AF').after === 990, 'lines after')
ok(!R.paPlan(items, sub, adj, 1080).ok, 'wrong expected subtotal refused')
ok(!R.paPlan(items, sub, [{ normalType: 'CF', secondIdentifier: null, amount: 5, description: null }], 986).ok, 'missing line refused')
ok(!R.paPlan(items, sub, [adj[0], adj[0]], 1181).ok, 'same line twice refused')
ok(!R.paPlan(items, sub, [{ normalType: 'AFE', secondIdentifier: 'PET', amount: 5, description: null }], 986).ok, 'unknown fee refused')
const c = R.cleanArgs('guesty_price_adjust', { reservationId: RID, adjustments: [{ normalType: 'pro', amount: 100 }], expectSubTotal: 1081 })
ok(c.ok && c.args.adjustments[0].normalType === 'PRO', 'clean args')
ok(!R.cleanArgs('guesty_price_adjust', { reservationId: RID, adjustments: [{ normalType: 'LT', amount: 1 }], expectSubTotal: 1 }).ok, 'no tax lines')
ok(!R.cleanArgs('guesty_price_adjust', { reservationId: RID, adjustments: [{ normalType: 'AFE', amount: 1 }], expectSubTotal: 1 }).ok, 'fee needs its type')
ok(!R.cleanArgs('guesty_price_adjust', { reservationId: RID, adjustments: [{ normalType: 'AF', amount: 1.005 }], expectSubTotal: 1 }).ok, 'cents only')
ok(!R.cleanArgs('guesty_price_adjust', { reservationId: RID, adjustments: [{ normalType: 'AF', amount: 20000 }], expectSubTotal: 1 }).ok, 'amount cap')
ok(!R.cleanArgs('guesty_price_adjust', { reservationId: RID, adjustments: [{ normalType: 'AF', amount: 1 }] }).ok, 'expected subtotal required')
ok(!R.cleanArgs('guesty_price_adjust', { reservationId: 'x', adjustments: [{ normalType: 'AF', amount: 1 }], expectSubTotal: 1 }).ok, 'bad id')
ok(!R.STANDING_OPS.includes('guesty_price_adjust') && !R.STANDING_OPS.includes('training_seed'), 'never standing')
ok(R.cleanArgs('training_seed', {}).ok, 'seed args')
console.log(`price adjust: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
