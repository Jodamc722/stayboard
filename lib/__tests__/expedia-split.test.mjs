// node lib/__tests__/expedia-split.test.mjs
// THE EXPEDIA FEE SPLIT (Jon, 2026-12-16: "Build the Expedia fee split into Lighthouse, then let's test and
// audit"). The planner must reproduce Bernadette's split of EXP-2617813419-XT4WV (PT 205 Studio, paid $314.13)
// line for line, and refuse what it must not touch.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../expedia-split-rules.ts')
const { planSplit, cleanSettings, taxBody, checkFees, verifyFolio, auditSplit, wasSplit, isSplit, isPaid, proposeCleaning, typeKey, cents, splitByOf } = R

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// ── XT4WV BEFORE, rebuilt from the final folio (the channel lines as Expedia sent them) ──
const TAX_FEES = ['AF', 'SERVICE', 'GUEST_SERVICE', 'CF', 'CLEANING', 'PET']
const snapshot = { taxes: [
  { name: 'Tourism Tax', type: 'TOURISM_TAX', units: 'PERCENTAGE', amount: 6, isInclusive: false, appliedOnFees: TAX_FEES.filter(f => f !== 'CLEANING'), appliedToAllFees: false },
  { name: 'Florida State Tax', type: 'CITY_TAX', units: 'PERCENTAGE', amount: 7, isInclusive: false, appliedOnFees: TAX_FEES, appliedToAllFees: false },
] }
const before = [
  { _id: 'af', type: 'ACCOMMODATION_FARE', title: 'Accommodation fare', amount: 139.52, origin: 'CHANNEL', normalType: 'AF' },
  { _id: 'pcm', type: 'ADDITIONAL', title: 'Host channel Fee', amount: -36.27, origin: 'CHANNEL', normalType: 'PCM' },
  { _id: 'svc', type: 'ADDITIONAL', title: 'Service', amount: 132.9, origin: 'CHANNEL', normalType: 'AFE', secondIdentifier: 'SERVICE' },
  { _id: 'mar', title: 'Markup', amount: 41.85, origin: 'CHANNEL', normalType: 'MAR' },
  { _id: 'tt', type: 'TAX', isTax: true, title: 'Tourism Tax', amount: 16.68, origin: 'CHANNEL', normalType: 'TT', internalIndex: 1 },
  { _id: 'ct', type: 'TAX', isTax: true, title: 'Florida State Tax', amount: 19.45, origin: 'CHANNEL', normalType: 'CT' },
]
const money = (items, o = {}) => ({ invoiceItems: items, totalPaid: 314.13, balanceDue: 0, isFullyPaid: true, settingsSnapshot: snapshot, ...o })
const res = (o = {}) => ({ id: '6b136b946c6d9700a0102a69', code: 'EXP-2617813419-XT4WV', source: 'expedia', status: 'confirmed', checkIn: '2026-12-12', building: 'Park Towers', bedrooms: 0, money: money(before), ...o })
const S = cleanSettings(null)

eq('defaults: PT studio 130, 1BR 150, $25, 2%, Bernadette\'s tax rule, adjust', [S.cleaning['Park Towers|0'], S.cleaning['Park Towers|1'], S.plugMax, S.revenuePct, S.autoTax, S.taxMethod], [130, 150, 25, 2, 'reverse-service', 'adjust'])
eq('cents rounds the float noise half up', [cents(0.06 * 132.9), cents(0.07 * 132.9), cents(-0.06 * 132.9), cents(0.02 * 181.37), cents(1.005)], [7.97, 9.3, -7.97, 3.63, 1.01])
ok('the before folio is paid', isPaid(money(before)))
eq('before totals 314.13', cents(before.reduce((t, x) => t + x.amount, 0)), 314.13)

const p = planSplit(res(), S)
ok('XT4WV plans', p.ok === true)
eq('Revenue Fee = 2% x (139.52 + 41.85)', p.revenueFee, 3.63)
eq('Cleaning fee from the table', p.cleaning, 130)
eq('Guesty\'s automatic lines when the fees move (per-line rounding)', p.autoPredicted, { 'Tourism Tax': 0.05, 'Florida State Tax': 0.05 })
eq('the first set ends at minus the Service\'s tax', p.autoFinal, { 'Tourism Tax': -7.97, 'Florida State Tax': -9.3 })
eq('the plug on the second Tourism Tax', p.plug, 16.54)
eq('expected total = paid', [p.expectedTotal, p.totalPaid], [314.13, 314.13])
// The final folio exactly as it reads in guesty_reservations.raw.money.invoiceItems today.
eq('after, line for line, as Bernadette left it', p.after.map(l => [l.title, l.origin, l.after]), [
  ['Accommodation fare', 'CHANNEL', 139.52], ['Host channel Fee', 'CHANNEL', -36.27], ['Service', 'CHANNEL', 0], ['Markup', 'CHANNEL', 41.85],
  ['Revenue Fee', 'MANUAL', 3.63], ['Cleaning fee', 'MANUAL', 130],
  ['Tourism Tax', 'CHANNEL', 33.22], ['Florida State Tax', 'CHANNEL', 19.45], ['Tourism Tax', 'AUTOMATIC', -7.97], ['Florida State Tax', 'AUTOMATIC', -9.3],
])
eq('before, line for line', p.before.map(l => [l.title, l.before]), before.map(x => [x.title, x.amount]))
eq('the steps in order', p.ops.map(o => [o.step, o.kind]), [[2, 'add'], [3, 'add'], [4, 'adjust'], [5, 'tax'], [5, 'tax'], [6, 'tax']])
eq('Revenue Fee body: AFE GUEST_SERVICE on the check-in date', p.ops[0].body, { title: 'Revenue Fee', normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE', amount: 3.63, description: 'Revenue Fee', realizationDates: [{ date: '2026-12-12' }] })
eq('Cleaning fee body: CF on the check-in date', p.ops[1].body, { title: 'Cleaning fee', normalType: 'CF', amount: 130, description: 'Cleaning fee', realizationDates: [{ date: '2026-12-12' }] })
eq('Revenue Fee goes to the invoice-items endpoint', p.ops[0].path, '/invoice-items/reservation/6b136b946c6d9700a0102a69')
eq('Service adjusted by -132.90 on the check-in date', [p.ops[2].path, p.ops[2].body.priceAdjustments[0].amount, p.ops[2].body.priceAdjustments[0].secondIdentifier, p.ops[2].body.priceAdjustments[0].realizationDates, p.ops[2].body.priceAdjustments[0].parentInvoiceItemId], ['/price-adjustments/manual-total-amount', -132.9, 'SERVICE', [{ date: '2026-12-12' }], 'svc'])
eq('tax steps: auto TT -8.02, auto CT -9.35, channel TT +16.54 (the sizes Guesty logged)', p.ops.slice(3).map(o => [o.target, o.tax, o.delta]), [['auto', 'Tourism Tax', -8.02], ['auto', 'Florida State Tax', -9.35], ['channel', 'Tourism Tax', 16.54]])
ok('fingerprint is stable', planSplit(res(), S).fingerprint === p.fingerprint)
ok('fingerprint moves with the folio', planSplit(res({ money: money(before.map(x => x._id === 'tt' ? { ...x, amount: 16.69 } : x), { totalPaid: 314.14 }) }), S).fingerprint !== p.fingerprint)

// ── RUN TIME: the tax bodies against the live folio after steps 2-4 ──
const mid = before.map(x => x._id === 'svc' ? { ...x, amount: 0 } : x).concat([
  { _id: 'rf', title: 'Revenue Fee', amount: 3.63, origin: 'MANUAL', normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE', logs: { createdBy: 'Lighthouse' } },
  { _id: 'cf', type: 'CLEANING_FEE', title: 'Cleaning fee', amount: 130, origin: 'MANUAL', normalType: 'CF' },
  { _id: 'att', type: 'TAX', isTax: true, title: 'Tourism Tax', amount: 0.05, origin: 'AUTOMATIC', normalType: 'TT' },
  { _id: 'act', type: 'TAX', isTax: true, title: 'Florida State Tax', amount: 0.05, origin: 'AUTOMATIC', normalType: 'CT' },
])
eq('fees check out after steps 2-4', checkFees(p, mid), [])
eq('a wrong cleaning fee is caught before any tax moves', checkFees(p, mid.map(x => x._id === 'cf' ? { ...x, amount: 135 } : x)), ['Cleaning fee reads 135.00, expected 130.00'])
const t1 = taxBody(p.ops[3], p.id, p.checkIn, mid)
eq('auto TT body targets its own line', t1.body, { reservationId: p.id, priceAdjustments: [{ normalType: 'TT', amount: -8.02, description: 'Expedia fee split', realizationDates: [{ date: '2026-12-12' }], parentInvoiceItemId: 'att' }] })
// Guesty computed a cent differently than predicted: the body still lands the line on the planned final value.
eq('auto line off by a cent still ends at -7.97', taxBody(p.ops[3], p.id, p.checkIn, mid.map(x => x._id === 'att' ? { ...x, amount: 0.06 } : x)).amount, -8.03)
eq('channel TT body', taxBody(p.ops[5], p.id, p.checkIn, mid).body.priceAdjustments[0], { normalType: 'TT', amount: 16.54, description: 'Expedia fee split', realizationDates: [{ date: '2026-12-12' }], parentInvoiceItemId: 'tt' })
ok('no automatic line → an error, not a guess', 'error' in taxBody(p.ops[3], p.id, p.checkIn, before))

// ── VERIFY: the real final folio passes; anything else is reported ──
const finalItems = mid.map(x => x._id === 'att' ? { ...x, amount: -7.97 } : x._id === 'act' ? { ...x, amount: -9.3 } : x._id === 'tt' ? { ...x, amount: 33.22 } : x)
const v = verifyFolio(p, money(finalItems))
ok('Bernadette\'s final folio verifies' + JSON.stringify(v.problems), v.ok)
const bad = verifyFolio(p, money(finalItems.map(x => x._id === 'tt' ? { ...x, amount: 33.2 } : x), { balanceDue: 0.02 }))
ok('a 2-cent miss fails verification', !bad.ok && bad.problems.some(s => /balance due is 0.02/.test(s)) && bad.problems.some(s => /33\.22/.test(s)))

// ── REFUSALS ──
const code = (r, s = S) => { const x = planSplit(r, s); return x.ok ? 'ok' : x.code }
eq('unpaid', code(res({ money: money(before, { totalPaid: 0, balanceDue: 314.13, isFullyPaid: false }) })), 'not_paid')
eq('partly paid', code(res({ money: money(before, { totalPaid: 200, balanceDue: 114.13, isFullyPaid: false }) })), 'not_paid')
eq('already split', code(res({ money: money(finalItems) })), 'already_split')
eq('a Cleaning fee alone counts as split', code(res({ money: money(before.concat([{ title: 'Cleaning fee', normalType: 'CF', amount: 130, origin: 'MANUAL' }]), { totalPaid: 444.13 }) })), 'already_split')
eq('missing cleaning fee', code(res({ building: 'Elser', bedrooms: 0 })), 'no_fee')
const miss = planSplit(res({ building: 'Elser', bedrooms: 0 }), S)
eq('… with the words Jon asked for', miss.reason, 'set the Expedia cleaning fee for this unit type (Elser Studio)')
eq('big plug (limit $10)', code(res(), cleanSettings({ plugMax: 10 })), 'big_plug')
ok('… and says how big', /16\.54/.test(planSplit(res(), cleanSettings({ plugMax: 10 })).reason))
eq('not Expedia', code(res({ source: 'airbnb2' })), 'not_expedia')
eq('Hotels.com is Expedia', code(res({ source: 'Hotels.com' })), 'ok')
eq('canceled', code(res({ status: 'canceled' })), 'not_confirmed')
eq('no Service line', code(res({ money: money(before.filter(x => x._id !== 'svc').map(x => x._id === 'tt' ? { ...x, amount: 149.58 } : x)) })), 'no_service')
eq('automatic tax lines already there', code(res({ money: money(before.map(x => x._id === 'tt' ? { ...x, amount: 16.63 } : x).concat([{ isTax: true, type: 'TAX', title: 'Tourism Tax', amount: 0.05, origin: 'AUTOMATIC', normalType: 'TT' }])) })), 'touched')
eq('no channel Tourism Tax', code(res({ money: money(before.filter(x => x._id !== 'tt').map(x => x._id === 'ct' ? { ...x, amount: 36.13, title: 'Florida State Tax' } : x), { settingsSnapshot: { taxes: [snapshot.taxes[1]] } }) })), 'no_tt')
eq('a flat tax is not ours to compute', code(res({ money: money(before, { settingsSnapshot: { taxes: [{ ...snapshot.taxes[0], units: 'FIXED' }, snapshot.taxes[1]] } }) })), 'tax_setup')

// ── THE OLDER WAY: automatic lines to 0, a few cents on the TT ──
const z = planSplit(res(), cleanSettings({ autoTax: 'zero' }))
eq('zero rule: auto lines end at 0, plug -0.73', [z.autoFinal, z.plug], [{ 'Tourism Tax': 0, 'Florida State Tax': 0 }, -0.73])
eq('zero rule: TT 15.95', z.after.filter(l => l.origin === 'CHANNEL' && l.normalType === 'TT')[0].after, 15.95)
// ── ADD-LINE METHOD: same money per tax, manual lines instead of adjustments ──
const a = planSplit(res(), cleanSettings({ taxMethod: 'add-line' }))
const perTax = (pl, name) => cents(pl.after.filter(l => l.title === name).reduce((t, l) => t + l.after, 0))
eq('add-line: per-tax totals equal Bernadette\'s', [perTax(a, 'Tourism Tax'), perTax(a, 'Florida State Tax')], [perTax(p, 'Tourism Tax'), perTax(p, 'Florida State Tax')])
eq('add-line: total = paid', a.expectedTotal, 314.13)
eq('add-line ops post tax lines', a.ops.filter(o => o.kind === 'tax').map(o => [o.target, o.tax, o.delta]), [['add', 'Tourism Tax', 8.52], ['add', 'Florida State Tax', -9.35]])

// ── AUDIT ──
ok('XT4WV final was split', wasSplit(res({ money: money(finalItems) })))
ok('the before was not', !wasSplit(res()) && !isSplit(before))
eq('XT4WV audits clean', auditSplit(res({ money: money(finalItems) }), S).ok, true)
const au = auditSplit(res({ money: money(finalItems.map(x => x._id === 'rf' ? { ...x, amount: 3.6 } : x._id === 'cf' ? { ...x, amount: 135 } : x._id === 'svc' ? { ...x, amount: 1 } : x), { balanceDue: 5 }) }), S)
eq('audit lists every mismatch', au.issues.map(i => i.kind), ['service', 'revfee', 'cleaning', 'balance'])
eq('revenue fee within 2 cents passes', auditSplit(res({ money: money(finalItems.map(x => x._id === 'rf' ? { ...x, amount: 3.65 } : x)) }), S).issues.map(i => i.kind), ['balance'].slice(0, 0))
eq('unpaid is its own kind', auditSplit(res({ money: money(finalItems, { totalPaid: 0, balanceDue: 314.13 }) }), S).issues.map(i => i.kind), ['unpaid'])
eq('no table value', auditSplit(res({ building: 'Elser', money: money(finalItems) }), S).issues.map(i => i.kind), ['no_fee'])
eq('who split it', splitByOf([{ title: 'Revenue Fee', logs: { createdBy: 'Bernadette Tan' } }]), 'Bernadette Tan')

// ── PROPOSED TABLE ──
const sm = (b, br, fee, d) => ({ building: b, bedrooms: br, cleaning: fee, checkIn: d })
const prop = proposeCleaning([
  sm('PT', 0, 130, '2026-12-01'), sm('PT', 0, 130, '2026-11-01'), sm('PT', 1, 150, '2026-12-01'),
  ...Array.from({ length: 25 }, (_, i) => sm('17WEST', 2, 197, '2025-0' + (1 + (i % 9)) + '-01')),
  ...Array.from({ length: 20 }, (_, i) => sm('17WEST', 2, 225, '2026-1' + (i % 2) + '-0' + (1 + (i % 9)))),
  sm('Elser', 0, 13.96, '2026-10-01'), sm('Elser', 0, 130, '2026-10-02'),
], { 'PT|0': 135 })
eq('keys', prop.map(x => x.key), ['17WEST|2', 'Elser|0', 'PT|0', 'PT|1'])
eq('newest 20 decide (225 over the older 197)', [prop[0].proposed, prop[0].note], [225, 'all-time most common is $197 (25)'])
eq('refund leftovers under $20 ignored', prop[1].proposed, 130)
eq('Guesty fee shown beside it', [prop[2].proposed, prop[2].guestyFee], [130, 135])
eq('typeKey', [typeKey('Park Towers', 0), typeKey('PT', null)], ['Park Towers|0', 'PT|?'])
// An automatic line expected at $0 that Guesty never made is not a failure.
ok('absent $0 automatic line is fine', verifyFolio({ ...p, after: p.after.concat([{ title: 'Miami Beach City Tax', normalType: 'LT', secondIdentifier: null, origin: 'AUTOMATIC', before: null, after: 0 }]) }, money(finalItems)).ok)

console.log(`expedia-split: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
