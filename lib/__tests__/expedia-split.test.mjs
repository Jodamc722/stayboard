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
  { _id: 'svc', type: 'ADDITIONAL', title: 'Service', amount: 132.9, baseAmount: 132.9, origin: 'CHANNEL', normalType: 'AFE', secondIdentifier: 'SERVICE' },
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
// THE REMAINDER RULE (Jon, 2026-12-16: "Start with the RMV (Revenue Fee), and then the rest should be the cleaning fee").
eq('Cleaning fee = Service - Revenue Fee = 132.90 - 3.63', p.cleaning, 129.27)
eq('the fee lines net to the Service exactly', cents(p.revenueFee + p.cleaning), p.service)
eq('sanity check: table 130 is within $10, not flagged', p.check, { table: 130, guesty: null, flag: null })
eq('Guesty\'s automatic lines when the fees move (per-line rounding: TT -7.97+0.22+7.76, CT -9.30+0.25+9.05)', p.autoPredicted, { 'Tourism Tax': 0.01, 'Florida State Tax': 0 })
eq('the first set ends at minus the Service\'s tax', p.autoFinal, { 'Tourism Tax': -7.97, 'Florida State Tax': -9.3 })
eq('the plug on the second Tourism Tax: the reversal of the Service\'s taxes, 7.97 + 9.30', p.plug, 17.27)
eq('expected total = paid', [p.expectedTotal, p.totalPaid], [314.13, 314.13])
// The final folio exactly as it reads in guesty_reservations.raw.money.invoiceItems today.
eq('after, line for line (remainder rule)', p.after.map(l => [l.title, l.origin, l.after]), [
  ['Accommodation fare', 'CHANNEL', 139.52], ['Host channel Fee', 'CHANNEL', -36.27], ['Service', 'CHANNEL', 0], ['Markup', 'CHANNEL', 41.85],
  ['Revenue Fee', 'MANUAL', 3.63], ['Cleaning fee', 'MANUAL', 129.27],
  ['Tourism Tax', 'CHANNEL', 33.95], ['Florida State Tax', 'CHANNEL', 19.45], ['Tourism Tax', 'AUTOMATIC', -7.97], ['Florida State Tax', 'AUTOMATIC', -9.3],
])
eq('before, line for line', p.before.map(l => [l.title, l.before]), before.map(x => [x.title, x.amount]))
eq('the steps in order', p.ops.map(o => [o.step, o.kind]), [[2, 'add'], [3, 'add'], [4, 'adjust'], [5, 'tax'], [5, 'tax'], [6, 'tax']])
eq('Revenue Fee body: AFE GUEST_SERVICE on the check-in date', p.ops[0].body, { title: 'Revenue Fee', normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE', amount: 3.63, description: 'Revenue Fee', realizationDates: [{ date: '2026-12-12' }] })
eq('Cleaning fee body: CF on the check-in date', p.ops[1].body, { title: 'Cleaning fee', normalType: 'CF', amount: 129.27, description: 'Cleaning fee', realizationDates: [{ date: '2026-12-12' }] })
eq('Revenue Fee goes to the invoice-items endpoint', p.ops[0].path, '/invoice-items/reservation/6b136b946c6d9700a0102a69')
eq('Service adjusted by -132.90 on the check-in date', [p.ops[2].path, p.ops[2].body.priceAdjustments[0].amount, p.ops[2].body.priceAdjustments[0].secondIdentifier, p.ops[2].body.priceAdjustments[0].realizationDates, p.ops[2].body.priceAdjustments[0].parentInvoiceItemId], ['/price-adjustments/manual-total-amount', -132.9, 'SERVICE', [{ date: '2026-12-12' }], 'svc'])
eq('tax steps: auto TT -7.98, auto CT -9.30, channel TT +17.27', p.ops.slice(3).map(o => [o.target, o.tax, o.delta]), [['auto', 'Tourism Tax', -7.98], ['auto', 'Florida State Tax', -9.3], ['channel', 'Tourism Tax', 17.27]])
ok('fingerprint is stable', planSplit(res(), S).fingerprint === p.fingerprint)
ok('fingerprint moves with the folio', planSplit(res({ money: money(before.map(x => x._id === 'tt' ? { ...x, amount: 16.69 } : x), { totalPaid: 314.14 }) }), S).fingerprint !== p.fingerprint)

// ── RUN TIME: the tax bodies against the live folio after steps 2-4 ──
const mid = before.map(x => x._id === 'svc' ? { ...x, amount: 0 } : x).concat([
  { _id: 'rf', title: 'Revenue Fee', amount: 3.63, origin: 'MANUAL', normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE', logs: { createdBy: 'Lighthouse' } },
  { _id: 'cf', type: 'CLEANING_FEE', title: 'Cleaning fee', amount: 129.27, origin: 'MANUAL', normalType: 'CF' },
  { _id: 'att', type: 'TAX', isTax: true, title: 'Tourism Tax', amount: 0.01, origin: 'AUTOMATIC', normalType: 'TT' },
  { _id: 'act', type: 'TAX', isTax: true, title: 'Florida State Tax', amount: 0, origin: 'AUTOMATIC', normalType: 'CT' },
])
eq('fees check out after steps 2-4', checkFees(p, mid), [])
eq('a wrong cleaning fee is caught before any tax moves', checkFees(p, mid.map(x => x._id === 'cf' ? { ...x, amount: 135 } : x)), ['Cleaning fee reads 135.00, expected 129.27'])
const t1 = taxBody(p.ops[3], p.id, p.checkIn, mid)
eq('auto TT body targets its own line', t1.body, { reservationId: p.id, priceAdjustments: [{ normalType: 'TT', amount: -7.98, description: 'Expedia fee split', realizationDates: [{ date: '2026-12-12' }], parentInvoiceItemId: 'att' }] })
// Guesty computed a cent differently than predicted: the body still lands the line on the planned final value.
eq('auto line off by a cent still ends at -7.97', taxBody(p.ops[3], p.id, p.checkIn, mid.map(x => x._id === 'att' ? { ...x, amount: 0.02 } : x)).amount, -7.99)
// The CT on the moved lines nets to $0, so Guesty may make no automatic CT line: the -9.30 then goes on the channel CT.
const noAct = taxBody(p.ops[4], p.id, p.checkIn, mid.filter(x => x._id !== 'act'))
eq('no automatic CT line → the reversal goes on the channel CT', [noAct.amount, noAct.body.priceAdjustments[0].parentInvoiceItemId], [-9.3, 'ct'])
eq('channel TT body', taxBody(p.ops[5], p.id, p.checkIn, mid).body.priceAdjustments[0], { normalType: 'TT', amount: 17.27, description: 'Expedia fee split', realizationDates: [{ date: '2026-12-12' }], parentInvoiceItemId: 'tt' })
ok('no line of that tax at all → an error, not a guess', 'error' in taxBody(p.ops[3], p.id, p.checkIn, before.filter(x => x._id !== 'tt')))

// ── VERIFY: the real final folio passes; anything else is reported ──
const finalItems = mid.map(x => x._id === 'att' ? { ...x, amount: -7.97 } : x._id === 'act' ? { ...x, amount: -9.3 } : x._id === 'tt' ? { ...x, amount: 33.95 } : x)
const v = verifyFolio(p, money(finalItems))
ok('the planned final folio verifies' + JSON.stringify(v.problems), v.ok)
const v2 = verifyFolio(p, money(finalItems.filter(x => x._id !== 'act').map(x => x._id === 'ct' ? { ...x, amount: 10.15 } : x)))
ok('CT held on the channel line instead of an automatic one still verifies' + JSON.stringify(v2.problems), v2.ok)
const bad = verifyFolio(p, money(finalItems.map(x => x._id === 'tt' ? { ...x, amount: 33.93 } : x), { balanceDue: 0.02 }))
ok('a 2-cent miss fails verification', !bad.ok && bad.problems.some(s => /balance due is 0.02/.test(s)) && bad.problems.some(s => /tourism tax totals 25.96, expected 25.98/.test(s)))
// BERNADETTE'S XT4WV vs THE REMAINDER RULE, side by side (documented, both total the $314.13 paid):
//   hers: Cleaning fee 130.00 (the table), channel TT +16.54 → 33.22; Tourism Tax in all 25.25
//   ours: Cleaning fee 129.27 (132.90 - 3.63), channel TT +17.27 → 33.95; Tourism Tax in all 25.98
// The $0.73 she put on cleaning above the Service, the remainder rule leaves on the Tourism Tax.
const hers = [139.52, -36.27, 0, 41.85, 3.63, 130, 33.22, 19.45, -7.97, -9.3]
eq('Bernadette\'s folio totals the amount paid', cents(hers.reduce((t, x) => t + x, 0)), 314.13)
eq('ours totals the same', cents(p.after.reduce((t, l) => t + l.after, 0)), 314.13)
eq('the difference: 0.73 off cleaning, onto the Tourism Tax', [cents(130 - p.cleaning), cents(p.plug - 16.54)], [0.73, 0.73])
ok('Bernadette\'s folio does not pass the remainder plan (cleaning 130 vs 129.27)', !verifyFolio(p, money(mid.map(x => x._id === 'cf' ? { ...x, amount: 130 } : x._id === 'att' ? { ...x, amount: -7.97 } : x._id === 'act' ? { ...x, amount: -9.3 } : x._id === 'tt' ? { ...x, amount: 33.22 } : x))).ok)

// ── REFUSALS ──
const code = (r, s = S) => { const x = planSplit(r, s); return x.ok ? 'ok' : x.code }
eq('unpaid', code(res({ money: money(before, { totalPaid: 0, balanceDue: 314.13, isFullyPaid: false }) })), 'not_paid')
eq('partly paid', code(res({ money: money(before, { totalPaid: 200, balanceDue: 114.13, isFullyPaid: false }) })), 'not_paid')
eq('already split', code(res({ money: money(finalItems) })), 'already_split')
eq('a Cleaning fee alone counts as split', code(res({ money: money(before.concat([{ title: 'Cleaning fee', normalType: 'CF', amount: 130, origin: 'MANUAL' }]), { totalPaid: 444.13 }) })), 'already_split')
eq('no table fee does not block any more', code(res({ building: 'Elser', bedrooms: 0 })), 'ok')
eq('… it is flagged instead', planSplit(res({ building: 'Elser', bedrooms: 0 }), S).check.flag, 'no table or Guesty cleaning fee to compare with')
eq('Guesty fee within $10 → no flag', planSplit(res({ building: 'Elser', bedrooms: 0, guestyCleaningFee: 135 }), S).check.flag, null)
eq('far from both → flagged, still planned', [code(res({ guestyCleaningFee: 175 }), cleanSettings({ cleaning: { 'Park Towers|0': 150 } })), planSplit(res({ guestyCleaningFee: 175 }), cleanSettings({ cleaning: { 'Park Towers|0': 150 } })).check.flag], ['ok', 'cleaning fee $129.27 is more than $10 from the table ($150.00) and Guesty ($175.00)'])
eq('Revenue Fee not under the Service → blocked', code(res({ money: money(before.map(x => x._id === 'svc' ? { ...x, amount: 3.63 } : x._id === 'tt' ? { ...x, amount: 145.95 } : x)) })), 'no_remainder')
eq('big plug (limit $10)', code(res(), cleanSettings({ plugMax: 10 })), 'big_plug')
ok('… and says how big', /17\.27/.test(planSplit(res(), cleanSettings({ plugMax: 10 })).reason))
eq('not Expedia', code(res({ source: 'airbnb2' })), 'not_expedia')
eq('Hotels.com is Expedia', code(res({ source: 'Hotels.com' })), 'ok')
eq('canceled', code(res({ status: 'canceled' })), 'not_confirmed')
eq('no Service line', code(res({ money: money(before.filter(x => x._id !== 'svc').map(x => x._id === 'tt' ? { ...x, amount: 149.58 } : x)) })), 'no_service')
eq('automatic tax lines already there', code(res({ money: money(before.map(x => x._id === 'tt' ? { ...x, amount: 16.63 } : x).concat([{ isTax: true, type: 'TAX', title: 'Tourism Tax', amount: 0.05, origin: 'AUTOMATIC', normalType: 'TT' }])) })), 'touched')
eq('no channel Tourism Tax', code(res({ money: money(before.filter(x => x._id !== 'tt').map(x => x._id === 'ct' ? { ...x, amount: 36.13, title: 'Florida State Tax' } : x), { settingsSnapshot: { taxes: [snapshot.taxes[1]] } }) })), 'no_tt')
eq('a flat tax is not ours to compute', code(res({ money: money(before, { settingsSnapshot: { taxes: [{ ...snapshot.taxes[0], units: 'FIXED' }, snapshot.taxes[1]] } }) })), 'tax_setup')

// ── THE OLDER WAY: automatic lines to 0, a few cents on the TT ──
const z = planSplit(res(), cleanSettings({ autoTax: 'zero' }))
eq('zero rule: auto lines end at 0, and with the remainder no plug at all', [z.autoFinal, z.plug], [{ 'Tourism Tax': 0, 'Florida State Tax': 0 }, 0])
eq('zero rule: TT stays 16.68', z.after.filter(l => l.origin === 'CHANNEL' && l.normalType === 'TT')[0].after, 16.68)
// ── ADD-LINE METHOD: same money per tax, manual lines instead of adjustments ──
const a = planSplit(res(), cleanSettings({ taxMethod: 'add-line' }))
const perTax = (pl, name) => cents(pl.after.filter(l => l.title === name).reduce((t, l) => t + l.after, 0))
eq('add-line: per-tax totals equal Bernadette\'s', [perTax(a, 'Tourism Tax'), perTax(a, 'Florida State Tax')], [perTax(p, 'Tourism Tax'), perTax(p, 'Florida State Tax')])
eq('add-line: total = paid', a.expectedTotal, 314.13)
eq('add-line ops post tax lines', a.ops.filter(o => o.kind === 'tax').map(o => [o.target, o.tax, o.delta]), [['add', 'Tourism Tax', 9.29], ['add', 'Florida State Tax', -9.3]])

// ── AUDIT ──
ok('XT4WV final was split', wasSplit(res({ money: money(finalItems) })))
ok('the before was not', !wasSplit(res()) && !isSplit(before))
eq('XT4WV audits clean', auditSplit(res({ money: money(finalItems) }), S).ok, true)
const au = auditSplit(res({ money: money(finalItems.map(x => x._id === 'rf' ? { ...x, amount: 3.6 } : x._id === 'cf' ? { ...x, amount: 135 } : x._id === 'svc' ? { ...x, amount: 1 } : x), { balanceDue: 5 }) }), S)
eq('audit lists every mismatch', au.issues.map(i => i.kind), ['service', 'revfee', 'cleaning', 'balance'])
eq('revenue fee within 2 cents passes', auditSplit(res({ money: money(finalItems.map(x => x._id === 'rf' ? { ...x, amount: 3.65 } : x)) }), S).issues.map(i => i.kind), ['balance'].slice(0, 0))
eq('unpaid is its own kind', auditSplit(res({ money: money(finalItems, { totalPaid: 0, balanceDue: 314.13 }) }), S).issues.map(i => i.kind), ['unpaid'])
eq('no table value does not matter when the Service is on record', auditSplit(res({ building: 'Elser', money: money(finalItems) }), S).issues.map(i => i.kind), [])
const herCf = finalItems.map(x => x._id === 'cf' ? { ...x, amount: 130 } : x._id === 'tt' ? { ...x, amount: 33.22 } : x)
eq('Bernadette\'s $130 on XT4WV (the table, the convention before the remainder rule) still passes', auditSplit(res({ money: money(herCf) }), S).ok, true)
eq('a fee that is neither the remainder nor the table is flagged', auditSplit(res({ money: money(herCf.map(x => x._id === 'cf' ? { ...x, amount: 140 } : x._id === 'tt' ? { ...x, amount: 23.22 } : x)) }), S).issues.map(i => i.text), ['Cleaning fee $140.00, remainder is $129.27 (Service $132.90 - Revenue Fee $3.63); table $130.00'])
eq('no Service amount on record → the table decides', auditSplit(res({ building: 'Elser', money: money(finalItems.map(x => x._id === 'svc' ? { ...x, baseAmount: undefined } : x)) }), S).issues.map(i => i.kind), ['no_fee'])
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
