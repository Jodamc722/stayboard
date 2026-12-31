// node lib/__tests__/expedia-split.test.mjs
// THE EXPEDIA FEE SPLIT (Jon, 2026-12-16: "Build the Expedia fee split into Lighthouse, then let's test and
// audit"). The planner must reproduce Bernadette's split of EXP-2617813419-XT4WV (PT 205 Studio, paid $314.13)
// line for line, and refuse what it must not touch.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../expedia-split-rules.ts')
const { planSplit, planRepair, netOf, netSplit, cleanSettings, taxBody, checkFees, verifyFolio, auditSplit, wasSplit, isSplit, isPaid, proposeCleaning, typeKey, cents, splitByOf } = R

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
// The tax mechanics below are pinned with Bernadette's reversal rule; the live default is 'zero' since 2026-12-23.
const SR = cleanSettings({ autoTax: 'reverse-service' })

eq('defaults: PT studio 130, 1BR 150, $25, 2%, automatic taxes to zero (net rule), adjust', [S.cleaning['Park Towers|0'], S.cleaning['Park Towers|1'], S.plugMax, S.revenuePct, S.autoTax, S.taxMethod], [130, 150, 25, 2, 'zero', 'adjust'])
eq('cents rounds the float noise half up', [cents(0.06 * 132.9), cents(0.07 * 132.9), cents(-0.06 * 132.9), cents(0.02 * 181.37), cents(1.005)], [7.97, 9.3, -7.97, 3.63, 1.01])
ok('the before folio is paid', isPaid(money(before)))
eq('before totals 314.13', cents(before.reduce((t, x) => t + x.amount, 0)), 314.13)

const p = planSplit(res(), SR)
ok('XT4WV plans', p.ok === true)
// THE NET RULE (Jon, 2026-12-23): net = 139.52 + 41.85 - 36.27 = 145.10; 132.90 - 2.902 = 129.998 → cleaning 130.
eq('net = fare + markup + host channel fee', netOf(R.lineOf ? before.map(R.lineOf) : []).net, 145.1)
eq('Revenue Fee = Service - whole-dollar cleaning = 132.90 - 130', p.revenueFee, 2.9)
// THE REMAINDER RULE (Jon, 2026-12-16: "Start with the RMV (Revenue Fee), and then the rest should be the cleaning fee").
eq('Cleaning fee = Service - 2% x net, to the dollar (Bernadette\'s $130)', p.cleaning, 130)
eq('the fee lines net to the Service exactly', cents(p.revenueFee + p.cleaning), p.service)
eq('sanity check: table 130 is within $10, not flagged', p.check, { table: 130, guesty: null, flag: null })
eq('Guesty\'s automatic lines when the fees move (TT -7.97+0.17+7.80, CT -9.30+0.20+9.10)', p.autoPredicted, { 'Tourism Tax': 0, 'Florida State Tax': 0 })
eq('the first set ends at minus the Service\'s tax', p.autoFinal, { 'Tourism Tax': -7.97, 'Florida State Tax': -9.3 })
eq('the plug on the second Tourism Tax: the reversal of the Service\'s taxes, 7.97 + 9.30', p.plug, 17.27)
eq('expected total = paid', [p.expectedTotal, p.totalPaid], [314.13, 314.13])
// The final folio exactly as it reads in guesty_reservations.raw.money.invoiceItems today.
eq('after, line for line (remainder rule)', p.after.map(l => [l.title, l.origin, l.after]), [
  ['Accommodation fare', 'CHANNEL', 139.52], ['Host channel Fee', 'CHANNEL', -36.27], ['Service', 'CHANNEL', 0], ['Markup', 'CHANNEL', 41.85],
  ['Revenue Fee', 'MANUAL', 2.9], ['Cleaning fee', 'MANUAL', 130],
  ['Tourism Tax', 'CHANNEL', 33.95], ['Florida State Tax', 'CHANNEL', 19.45], ['Tourism Tax', 'AUTOMATIC', -7.97], ['Florida State Tax', 'AUTOMATIC', -9.3],
])
eq('before, line for line', p.before.map(l => [l.title, l.before]), before.map(x => [x.title, x.amount]))
eq('the steps in order', p.ops.map(o => [o.step, o.kind]), [[2, 'add'], [3, 'add'], [4, 'adjust'], [5, 'tax'], [5, 'tax'], [6, 'tax']])
eq('Revenue Fee body: AFE GUEST_SERVICE on the check-in date', p.ops[0].body, { title: 'Revenue Fee', normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE', amount: 2.9, description: 'Revenue Fee', realizationDates: [{ date: '2026-12-12' }] })
eq('Cleaning fee body: CF on the check-in date', p.ops[1].body, { title: 'Cleaning fee', normalType: 'CF', amount: 130, description: 'Cleaning fee', realizationDates: [{ date: '2026-12-12' }] })
eq('Revenue Fee goes to the invoice-items endpoint', p.ops[0].path, '/invoice-items/reservation/6b136b946c6d9700a0102a69')
eq('Service adjusted by -132.90 on the check-in date', [p.ops[2].path, p.ops[2].body.priceAdjustments[0].amount, p.ops[2].body.priceAdjustments[0].secondIdentifier, p.ops[2].body.priceAdjustments[0].realizationDates, p.ops[2].body.priceAdjustments[0].parentInvoiceItemId], ['/price-adjustments/manual-total-amount', -132.9, 'SERVICE', [{ date: '2026-12-12' }], 'svc'])
eq('tax steps: auto TT -7.97, auto CT -9.30, channel TT +17.27', p.ops.slice(3).map(o => [o.target, o.tax, o.delta]), [['auto', 'Tourism Tax', -7.97], ['auto', 'Florida State Tax', -9.3], ['channel', 'Tourism Tax', 17.27]])
ok('fingerprint is stable', planSplit(res(), SR).fingerprint === p.fingerprint)
ok('fingerprint moves with the folio', planSplit(res({ money: money(before.map(x => x._id === 'tt' ? { ...x, amount: 16.69 } : x), { totalPaid: 314.14 }) }), SR).fingerprint !== p.fingerprint)

// ── RUN TIME: the tax bodies against the live folio after steps 2-4 ──
const mid = before.map(x => x._id === 'svc' ? { ...x, amount: 0 } : x).concat([
  { _id: 'rf', title: 'Revenue Fee', amount: 2.9, origin: 'MANUAL', normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE', logs: { createdBy: 'Lighthouse' } },
  { _id: 'cf', type: 'CLEANING_FEE', title: 'Cleaning fee', amount: 130, origin: 'MANUAL', normalType: 'CF' },
  { _id: 'att', type: 'TAX', isTax: true, title: 'Tourism Tax', amount: 0.01, origin: 'AUTOMATIC', normalType: 'TT' },
  { _id: 'act', type: 'TAX', isTax: true, title: 'Florida State Tax', amount: 0, origin: 'AUTOMATIC', normalType: 'CT' },
])
eq('fees check out after steps 2-4', checkFees(p, mid), [])
eq('a wrong cleaning fee is caught before any tax moves', checkFees(p, mid.map(x => x._id === 'cf' ? { ...x, amount: 135 } : x)), ['Cleaning fee reads 135.00, expected 130.00'])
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
// BERNADETTE'S XT4WV vs THE NET RULE: she entered Cleaning fee 130.00 (the table) with Revenue Fee 3.63 (2% of the
// gross), 0.73 over the Service. The net rule lands on her $130 exactly and the fee lines net to the Service.
const hers = [139.52, -36.27, 0, 41.85, 3.63, 130, 33.22, 19.45, -7.97, -9.3]
eq('Bernadette\'s folio totals the amount paid', cents(hers.reduce((t, x) => t + x, 0)), 314.13)
eq('ours totals the same', cents(p.after.reduce((t, l) => t + l.after, 0)), 314.13)
eq('the net rule gives her cleaning fee, and the fee lines net to the Service', [p.cleaning, cents(p.revenueFee + p.cleaning)], [130, 132.9])

// ── REFUSALS ──
const code = (r, s = S) => { const x = planSplit(r, s); return x.ok ? 'ok' : x.code }
eq('unpaid', code(res({ money: money(before, { totalPaid: 0, balanceDue: 314.13, isFullyPaid: false }) })), 'not_paid')
eq('partly paid', code(res({ money: money(before, { totalPaid: 200, balanceDue: 114.13, isFullyPaid: false }) })), 'not_paid')
eq('already split', code(res({ money: money(finalItems) })), 'already_split')
eq('a Cleaning fee alone counts as split', code(res({ money: money(before.concat([{ title: 'Cleaning fee', normalType: 'CF', amount: 130, origin: 'MANUAL' }]), { totalPaid: 444.13 }) })), 'already_split')
eq('no table fee does not block any more', code(res({ building: 'Elser', bedrooms: 0 })), 'ok')
eq('… it is flagged instead', planSplit(res({ building: 'Elser', bedrooms: 0 }), S).check.flag, 'no table or Guesty cleaning fee to compare with')
eq('Guesty fee within $10 → no flag', planSplit(res({ building: 'Elser', bedrooms: 0, guestyCleaningFee: 135 }), S).check.flag, null)
eq('far from both → flagged, still planned', [code(res({ guestyCleaningFee: 175 }), cleanSettings({ cleaning: { 'Park Towers|0': 150 } })), planSplit(res({ guestyCleaningFee: 175 }), cleanSettings({ cleaning: { 'Park Towers|0': 150 } })).check.flag], ['ok', 'cleaning fee $130.00 is more than $10 from the table ($150.00) and Guesty ($175.00)'])
eq('Revenue Fee not under the Service → blocked', code(res({ money: money(before.map(x => x._id === 'svc' ? { ...x, amount: 3.63 } : x._id === 'tt' ? { ...x, amount: 145.95 } : x)) })), 'small_service')
eq('big plug (limit $10)', code(res(), cleanSettings({ plugMax: 10, autoTax: 'reverse-service' })), 'big_plug')
ok('… and says how big', /17\.27/.test(planSplit(res(), cleanSettings({ plugMax: 10, autoTax: 'reverse-service' })).reason))
eq('not Expedia', code(res({ source: 'airbnb2' })), 'not_expedia')
eq('Hotels.com is Expedia', code(res({ source: 'Hotels.com' })), 'ok')
eq('canceled', code(res({ status: 'canceled' })), 'not_confirmed')
eq('no Service line', code(res({ money: money(before.filter(x => x._id !== 'svc').map(x => x._id === 'tt' ? { ...x, amount: 149.58 } : x)) })), 'no_service')
eq('automatic tax lines already there', code(res({ money: money(before.map(x => x._id === 'tt' ? { ...x, amount: 16.63 } : x).concat([{ isTax: true, type: 'TAX', title: 'Tourism Tax', amount: 0.05, origin: 'AUTOMATIC', normalType: 'TT' }])) })), 'touched')
eq('no channel Tourism Tax', code(res({ money: money(before.filter(x => x._id !== 'tt').map(x => x._id === 'ct' ? { ...x, amount: 36.13, title: 'Florida State Tax' } : x), { settingsSnapshot: { taxes: [snapshot.taxes[1]] } }) })), 'no_tt')
eq('a flat tax is not ours to compute', code(res({ money: money(before, { settingsSnapshot: { taxes: [{ ...snapshot.taxes[0], units: 'FIXED' }, snapshot.taxes[1]] } }) })), 'tax_setup')

// ── THE DEFAULT SINCE 2026-12-23: automatic lines to 0, Expedia's tax lines keep Expedia's amounts ──
const z = planSplit(res(), S)
eq('zero rule: auto lines end at 0, and with the remainder no plug at all', [z.autoFinal, z.plug], [{ 'Tourism Tax': 0, 'Florida State Tax': 0 }, 0])
eq('zero rule: TT stays 16.68', z.after.filter(l => l.origin === 'CHANNEL' && l.normalType === 'TT')[0].after, 16.68)
// ── ADD-LINE METHOD: same money per tax, manual lines instead of adjustments ──
const a = planSplit(res(), cleanSettings({ taxMethod: 'add-line', autoTax: 'reverse-service' }))
const perTax = (pl, name) => cents(pl.after.filter(l => l.title === name).reduce((t, l) => t + l.after, 0))
eq('add-line: per-tax totals equal Bernadette\'s', [perTax(a, 'Tourism Tax'), perTax(a, 'Florida State Tax')], [perTax(p, 'Tourism Tax'), perTax(p, 'Florida State Tax')])
eq('add-line: total = paid', a.expectedTotal, 314.13)
eq('add-line ops post tax lines', a.ops.filter(o => o.kind === 'tax').map(o => [o.target, o.tax, o.delta]), [['add', 'Tourism Tax', 9.3], ['add', 'Florida State Tax', -9.3]])

// ── AUDIT ──
ok('XT4WV final was split', wasSplit(res({ money: money(finalItems) })))
ok('the before was not', !wasSplit(res()) && !isSplit(before))
eq('XT4WV audits clean', auditSplit(res({ money: money(finalItems) }), S).ok, true)
const au = auditSplit(res({ money: money(finalItems.map(x => x._id === 'rf' ? { ...x, amount: 3.6 } : x._id === 'cf' ? { ...x, amount: 135 } : x._id === 'svc' ? { ...x, amount: 1 } : x), { balanceDue: 5 }) }), S)
eq('audit lists every mismatch', au.issues.map(i => i.kind), ['service', 'revfee', 'cleaning', 'balance'])
eq('revenue fee within 2 cents passes', auditSplit(res({ money: money(finalItems.map(x => x._id === 'rf' ? { ...x, amount: 2.92 } : x)) }), S).issues.map(i => i.kind), ['balance'].slice(0, 0))
eq('unpaid is its own kind', auditSplit(res({ money: money(finalItems, { totalPaid: 0, balanceDue: 314.13 }) }), S).issues.map(i => i.kind), ['unpaid'])
eq('no table value does not matter when the Service is on record', auditSplit(res({ building: 'Elser', money: money(finalItems) }), S).issues.map(i => i.kind), [])
const herCf = finalItems.map(x => x._id === 'cf' ? { ...x, amount: 130 } : x._id === 'tt' ? { ...x, amount: 33.22 } : x)
eq('Bernadette\'s $130 on XT4WV (the table, the convention before the remainder rule) still passes', auditSplit(res({ money: money(herCf) }), S).ok, true)
eq('a fee that is neither the remainder nor the table is flagged', auditSplit(res({ money: money(herCf.map(x => x._id === 'cf' ? { ...x, amount: 140 } : x._id === 'tt' ? { ...x, amount: 23.22 } : x)) }), S).issues.map(i => i.text), ['Cleaning fee $140.00, remainder is $130.00 (Service $132.90 - Revenue Fee $2.90); table $130.00'])
eq('no Service amount on record → the table decides', auditSplit(res({ building: 'Elser', money: money(finalItems.map(x => x._id === 'svc' ? { ...x, baseAmount: undefined } : x)) }), S).issues.map(i => i.kind), ['no_fee'])
eq('who split it', splitByOf([{ title: 'Revenue Fee', logs: { createdBy: 'Bernadette Tan' } }]), 'Bernadette Tan')

// ── THE NET RULE ON 84ZI0-SHAPED NUMBERS (fake ids; the amounts Penny checked) ──
eq('netSplit: 160.86 - 2% x 543.01 = 150.00 cleaning, 10.86 Revenue Fee', netSplit(160.86, 543.01, 2), { cleaning: 150, revenueFee: 10.86, exact: 150, off: 0 })
const zBefore = [
  { _id: 'af', title: 'Accommodation fare', amount: 520.24, origin: 'CHANNEL', normalType: 'AF' },
  { _id: 'pcm', title: 'Host channel Fee', amount: -107.29, origin: 'CHANNEL', normalType: 'PCM' },
  { _id: 'svc', title: 'Service', amount: 160.86, baseAmount: 160.86, origin: 'CHANNEL', normalType: 'AFE', secondIdentifier: 'SERVICE' },
  { _id: 'mar', title: 'Markup', amount: 130.06, origin: 'CHANNEL', normalType: 'MAR' },
  { _id: 'tt', isTax: true, type: 'TAX', title: 'Tourism Tax', amount: 42.22, origin: 'CHANNEL', normalType: 'TT' },
  { _id: 'ct', isTax: true, type: 'TAX', title: 'Florida State Tax', amount: 49.26, origin: 'CHANNEL', normalType: 'CT' },
]
const zr = (items, o = {}) => res({ id: 'a'.repeat(24), code: 'EXP-TEST-ZZ', checkIn: '2026-12-20', building: 'Elser', bedrooms: 0, money: money(items, { totalPaid: 795.35, ...o }) })
eq('84ZI0 shape before totals 795.35', cents(zBefore.reduce((t, x) => t + x.amount, 0)), 795.35)
const zp = planSplit(zr(zBefore), S)
eq('84ZI0 shape: Revenue Fee 10.86, Cleaning 150, no plug, TT stays 42.22', [zp.revenueFee, zp.cleaning, zp.plug, zp.after.find(l => l.origin === 'CHANNEL' && l.normalType === 'TT').after], [10.86, 150, 0, 42.22])
// What the old gross split left on the folio (Rev 13.01, CF 147.85, TT 63.13, automatic TT -9.65, CT -11.26).
const zBad = zBefore.map(x => x._id === 'svc' ? { ...x, amount: 0 } : x._id === 'tt' ? { ...x, amount: 63.13 } : x).concat([
  { _id: 'rf', title: 'Revenue Fee', amount: 13.01, origin: 'MANUAL', normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE' },
  { _id: 'cf', title: 'Cleaning fee', amount: 147.85, origin: 'MANUAL', normalType: 'CF' },
  { _id: 'att', isTax: true, type: 'TAX', title: 'Tourism Tax', amount: -9.65, origin: 'AUTOMATIC', normalType: 'TT' },
  { _id: 'act', isTax: true, type: 'TAX', title: 'Florida State Tax', amount: -11.26, origin: 'AUTOMATIC', normalType: 'CT' },
])
eq('the gross split totals what was paid', cents(zBad.reduce((t, x) => t + x.amount, 0)), 795.35)
const rp = planRepair(zr(zBad), S)
eq('repair: Rev -2.15, CF +2.15, auto TT +9.65, auto CT +11.26, channel TT -20.91', rp.changes.map(c => [c.lineId, c.delta]), [['rf', -2.15], ['cf', 2.15], ['att', 9.65], ['act', 11.26], ['tt', -20.91]])
eq('repair lands on what was paid', [rp.totalAfter, rp.totalPaid, rp.clean], [795.35, 795.35, false])
eq('repair body adjusts the line it names', rp.changes[0].body.priceAdjustments[0], { normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE', amount: -2.15, description: 'Expedia fee split, net rule: Revenue Fee to 2% of the net', realizationDates: [{ date: '2026-12-20' }], parentInvoiceItemId: 'rf' })
const zGood = zBad.map(x => x._id === 'rf' ? { ...x, amount: 10.86 } : x._id === 'cf' ? { ...x, amount: 150 } : x._id === 'att' || x._id === 'act' ? { ...x, amount: 0 } : x._id === 'tt' ? { ...x, amount: 42.22 } : x)
const rg = planRepair(zr(zGood), S)
ok('repair fingerprint is stable and moves with the folio', planRepair(zr(zBad), S).fingerprint === rp.fingerprint && planRepair(zr(zGood), S).fingerprint !== rp.fingerprint)
eq('fee changes first, taxes marked', rp.changes.map(c => c.tax), [false, false, true, true, true])
eq('only 84ZI0 is open for the live repair', R.REPAIR_ALLOW, ['6af72410c0a0418b5d726e5c'])
eq('after the hand fix the dry run finds nothing to change', [rg.clean, rg.changes.length], [true, 0])
eq('a fixed folio audits clean', auditSplit(zr(zGood), S).ok, true)
eq('the gross split fails the audit on the Revenue Fee and the cleaning', auditSplit(zr(zBad), S).issues.map(i => i.kind), ['revfee', 'cleaning'])
const rcode = (r) => { const x = planRepair(r, S); return x.ok ? 'ok' : x.code }
eq('repair refuses an unsplit folio', rcode(zr(zBefore)), 'not_split')
eq('repair refuses a Service not at $0', rcode(zr(zGood.map(x => x._id === 'svc' ? { ...x, amount: 5 } : x))), 'mismatch')
eq('repair refuses fee lines that do not hold the Service', rcode(zr(zGood.map(x => x._id === 'cf' ? { ...x, amount: 140 } : x))), 'mismatch')
// A Service too small to hold a clean (the December Elser stays at about $18) is refused.
eq('tiny Service refused', code(zr(zBefore.map(x => x._id === 'svc' ? { ...x, amount: 18.4, baseAmount: 18.4 } : x._id === 'tt' ? { ...x, amount: 184.68 } : x))), 'small_service')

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


// ── ELSER BOOKING FEE (Bernadette 12-30: $158 = $140 cleaning + $18 Elser booking fee; Jon 12-30: its own line) ──
{ const BF = { buildings: ['Elser'], title: 'Elser booking fee', normalType: 'AFE', secondIdentifier: 'RESORT_FEE', tiers: [{ when: 158, cleaning: 140, fee: 18 }] }
  eq('booking fee off by default', S.bookingFee, null)
  ok('a tier that does not add up is refused', cleanSettings({ bookingFee: { ...BF, tiers: [{ when: 158, cleaning: 140, fee: 17 }] } }).bookingFee === null)
  ok('a fee typed as a tax, cleaning or service is refused', [{ normalType: 'TT' }, { normalType: 'CF' }, { secondIdentifier: 'SERVICE' }, { title: 'Cleaning fee' }].every(x => cleanSettings({ bookingFee: { ...BF, ...x } }).bookingFee === null))
  const E = cleanSettings({ bookingFee: BF })
  eq('setting cleans', E.bookingFee, BF)
  // 5RNPC-like (made-up id): Service 169.26 on a 562.80 net → Revenue Fee 11.26, remainder 158 → 140 + 18.
  const el = [
    { _id: 'af', title: 'Accommodation fare', amount: 600, origin: 'CHANNEL', normalType: 'AF' },
    { _id: 'pcm', title: 'Host channel Fee', amount: -217.2, origin: 'CHANNEL', normalType: 'PCM' },
    { _id: 'mar', title: 'Markup', amount: 180, origin: 'CHANNEL', normalType: 'MAR' },
    { _id: 'svc', title: 'Service', amount: 169.26, origin: 'CHANNEL', normalType: 'AFE', secondIdentifier: 'SERVICE' },
    { _id: 'tt', isTax: true, title: 'Tourism Tax', amount: 56.03, origin: 'CHANNEL', normalType: 'TT' },
    { _id: 'ct', isTax: true, title: 'Florida State Tax', amount: 65.37, origin: 'CHANNEL', normalType: 'CT' },
  ]
  const paid = cents(el.reduce((t, x) => t + x.amount, 0))
  const er = (o = {}) => res({ id: 'elser1', code: 'EXP-0000000000-TEST1', building: 'Elser', bedrooms: 0, money: money(el, { totalPaid: paid }), ...o })
  const q = planSplit(er(), E)
  ok('Elser plans', q.ok === true)
  eq('Revenue Fee 11.26, Cleaning 140, booking fee 18', [q.revenueFee, q.cleaning, q.bookingFee, q.bookingFeeTitle], [11.26, 140, 18, 'Elser booking fee'])
  eq('three fee lines net to the Service', cents(q.revenueFee + q.cleaning + q.bookingFee), q.service)
  eq('steps: Revenue Fee, Cleaning, booking fee, Service', q.ops.filter(o => o.kind !== 'tax').map(o => [o.step, o.label]), [[2, 'Add Revenue Fee $11.26'], [3, 'Add Cleaning fee $140.00'], [3, 'Add Elser booking fee $18.00'], [4, 'Set Service to $0 (adjust by -$169.26)']])
  eq('booking fee body', q.ops[2].body, { title: 'Elser booking fee', normalType: 'AFE', secondIdentifier: 'RESORT_FEE', amount: 18, description: 'Elser booking fee', realizationDates: [{ date: '2026-12-12' }] })
  eq('expected total = paid', q.expectedTotal, paid)
  ok('without the setting it stays two lines (158 cleaning)', (() => { const z = planSplit(er(), S); return z.ok && z.cleaning === 158 && z.bookingFee === 0 && z.ops.filter(o => o.kind === 'add').length === 2 })())
  ok('another building is not touched', (() => { const z = planSplit(er({ building: 'Arya' }), E); return z.ok && z.cleaning === 158 && z.bookingFee === 0 })())
  ok('another remainder is not touched', (() => { const z = planSplit(er({ money: money(el.map(x => x._id === 'svc' ? { ...x, amount: 141.26 } : x), { totalPaid: cents(paid - 28) }) }), E); return z.ok && z.cleaning === 130 && z.bookingFee === 0 })())
  ok('an existing booking-fee line refuses', (() => { const z = planSplit(er({ money: money(el.concat([{ _id: 'x', title: 'Elser booking fee', amount: 0, origin: 'MANUAL', normalType: 'AFE', secondIdentifier: 'RESORT_FEE' }]), { totalPaid: paid }) }), E); return !z.ok && z.code === 'already_split' })())
  const mid = el.map(x => x._id === 'svc' ? { ...x, amount: 0 } : x).concat([
    { title: 'Revenue Fee', amount: 11.26, origin: 'MANUAL', normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE' },
    { title: 'Cleaning fee', amount: 140, origin: 'MANUAL', normalType: 'CF' }])
  ok('checkFees misses the booking fee line', checkFees(q, mid).some(x => /Elser booking fee reads nothing/.test(x)))
  eq('checkFees passes with it', checkFees(q, mid.concat([{ title: 'Elser booking fee', amount: 18, origin: 'MANUAL', normalType: 'AFE', secondIdentifier: 'RESORT_FEE' }])), [])
}
console.log(`expedia-split: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
