// node lib/__tests__/guesty-v3.test.mjs
// GUESTY V3 (Jon, 2026-12-16): the new reads rebuilt into the legacy booking shape every screen reads.
// The money fixtures are REAL folios from our own stored legacy bookings (amounts and line types only —
// no names, ids or dates), each with the legacy totals Guesty computed for it. The rebuilt numbers have
// to land on Guesty's own to the cent.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const V = await import('../guesty-v3-rules.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`, JSON.stringify(got) === JSON.stringify(want))
const near = (name, got, want) => ok(name + ` (got ${got}, want ${want})`, typeof got === 'number' && Math.abs(got - want) < 0.015)

// ── switches: everything OFF unless set exactly ──
eq('defaults off', V.readSwitches(null), { customFields: false, payments: false, sync: 'off', webhooks: false })
eq('truthy strings are not on', V.readSwitches({ customFields: 'yes', payments: 1, sync: 'ON', webhooks: 'true' }), { customFields: false, payments: false, sync: 'off', webhooks: false })
eq('shadow kept', V.readSwitches({ sync: 'shadow', customFields: true }).sync, 'shadow')

// ── search query ──
const q = decodeURIComponent(V.searchQs({ since: '2026-12-16T00:00:00.000Z', limit: 500, skip: -3 }))
ok('since filter', q.includes('filter[lastUpdatedAt][gte]=2026-12-16T00:00:00.000Z'))
ok('incremental sorts newest first', q.includes('sort=-lastUpdatedAt'))
ok('limit capped at 100', q.includes('limit=100'))
ok('skip floored at 0', q.includes('skip=0'))
const q2 = decodeURIComponent(V.searchQs({ checkOutFrom: '2026-12-13T05:00:00Z', skip: 200 }))
ok('window filter is a date', q2.includes('filter[checkOut][gte]=2026-12-13') && !q2.includes('T05'))
ok('window sorts by checkOut', q2.includes('sort=checkOut') && q2.includes('skip=200'))
const ids = Array.from({ length: 130 }, (_, i) => 'r' + i)
ok('ids capped at 100', decodeURIComponent(V.searchQs({ ids })).includes('r99') && !decodeURIComponent(V.searchQs({ ids })).includes('r100'))
eq('chunk', V.chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]])

// ── custom-field answers in every documented wrapper ──
eq('v3 get all', V.customFieldsOf({ reservationId: 'x', customFields: [{ _id: 'a', fieldId: 'f1', value: 'yes' }] }), [{ fieldId: 'f1', value: 'yes' }])
eq('v3 get one', V.customFieldsOf({ reservationId: 'x', customField: { _id: 'a', fieldId: 'f2', value: 3 } }), [{ fieldId: 'f2', value: 3 }])
eq('legacy bare array', V.customFieldsOf([{ fieldId: 'f3', value: 'n' }]), [{ fieldId: 'f3', value: 'n' }])
eq('populated fieldId object', V.customFieldsOf([{ fieldId: { _id: 'f4' }, value: 1 }]), [{ fieldId: 'f4', value: 1 }])
eq('garbage is unreadable, not empty', V.customFieldsOf({ nope: 1 }), null)
eq('null body is unreadable', V.customFieldsOf(null), null)
eq('empty list is a real empty', V.customFieldsOf({ customFields: [] }), [])

// ── invoice lines ──
const li = V.legacyInvoiceItem({ normalType: 'CT', title: 'City tax', totalPrice: 12.345, secondIdentifier: 'CITY' }, 'USD')
eq('amount from totalPrice', li.amount, 12.345)
eq('tax line flagged', li.isTax, true)
eq('legacy type', li.type, 'TAX')
eq('AF type', V.legacyInvoiceItem({ normalType: 'AF', totalPrice: 1 }, 'USD').type, 'ACCOMMODATION_FARE')

// ── REAL FOLIOS: [lines], legacy totals (fareAccommodationAdjusted, totalTaxes, subTotalPrice, totalPaid, balanceDue) ──
const REAL = [
  { it: [['AF', 168], ['PCM', -33.27], ['AFE', 0], ['MAR', 33.6], ['AFE', 4.03], ['CF', 150], ['TT', 18.63], ['CT', 22.52], ['TT', 0], ['CT', 0]], faa: 201.6, tt: 41.15, st: 322.36, tp: 363.51, bd: 0 },
  { it: [['AFE', 8.44], ['AF', 419.98], ['CF', 79], ['PCM', -79.03], ['LOSD', -74.55], ['MAR', 77.02]], faa: 422.45, tt: 0, st: 430.86, tp: 430.86, bd: 0 },
  { it: [['AF', 1278.69], ['PCM', -319.29], ['AFE', 31.2], ['CF', 145], ['MAR', 281.31], ['TT', 104.17], ['CT', 121.53]], faa: 1560, tt: 225.7, st: 1416.91, tp: 0, bd: 1642.61 },
  { it: [['AFE', 52.92], ['AF', 2484.37], ['CF', 212], ['PCM', -451.19], ['PRO', -294], ['MAR', 455.63], ['LT', 116.44]], faa: 2646, tt: 116.44, st: 2459.73, tp: 0, bd: 2576.17 },
  { it: [['AF', 2533.33], ['AFE', 0], ['MAR', 506.67], ['AFE', 60.8], ['CF', 225], ['TRT', 465.6], ['CT', 0], ['TT', 0], ['LT', 0]], faa: 3040, tt: 465.6, st: 3325.8, tp: 3791.4, bd: 0 },
  { it: [['PRO', -296.18], ['GCD', -402], ['CF', 135], ['AF', 2325.25], ['MAR', 354.73], ['AFE', 39.64], ['CT', 150.95], ['LT', 129.39]], faa: 1981.8, tt: 280.34, st: 2156.44, tp: 2436.78, bd: 0 },
  { it: [['CF', 140], ['AF', 956.37], ['MAR', 149.93], ['AFE', 22.13], ['AFE', 21], ['MARF', 21]], faa: 1106.3, tt: 0, st: 1310.43, tp: 1310.43, bd: 0 },
  { it: [['CF', 135], ['AF', 1485.73], ['MAR', 228], ['AFE', 34.27], ['MARF', 20.25], ['TAX', 247.42]], faa: 1713.73, tt: 247.42, st: 1903.25, tp: 0, bd: 2150.67 },
  { it: [['AFE', 14.12], ['AF', 662.5], ['CF', 136], ['PCM', -132.64], ['LOSD', -78.4], ['ARC', -215.91], ['MAR', 121.5]], faa: 705.6, tt: 0, st: 507.17, tp: 507.17, bd: 0 },
  { it: [['AF', 6174], ['CF', 225], ['AFD', -509.78], ['AFE', 396.5], ['AFE', 113.28], ['TT', 191.97], ['LT', 255.96], ['CT', 447.93]], faa: 5664.22, tt: 895.86, st: 6399, tp: 0, bd: 7294.86 },
  { it: [['AF', 297.6], ['PCM', -61.32], ['AFE', 0], ['MAR', 74.4], ['AFE', 7.44], ['CF', 130], ['TT', 25.37], ['CT', 31.3], ['TT', 0.08], ['CT', 0.09]], faa: 372, tt: 56.84, st: 448.12, tp: 504.96, bd: 0 },
  { it: [['PRO', -2665.65], ['CF', 280], ['AF', 16432.25], ['MAR', 1338.75], ['AFE', 302.11], ['CT', 1098.12], ['TT', 941.25]], faa: 15105.35, tt: 2039.37, st: 15687.46, tp: 17726.83, bd: 0 },
]
REAL.forEach((x, n) => {
  const items = x.it.map(([nt, a]) => ({ normalType: nt, totalPrice: a, title: nt }))
  // No folio totals and no balance from /payments: the lines and totalPaid alone must rebuild Guesty's numbers.
  const m = V.legacyMoney({ items, pay: { totalPaid: x.tp, payments: [] } })
  near(`real #${n + 1} fareAccommodationAdjusted`, m.fareAccommodationAdjusted, x.faa)
  near(`real #${n + 1} totalTaxes`, m.totalTaxes, x.tt)
  near(`real #${n + 1} subTotalPrice`, m.subTotalPrice, x.st)
  near(`real #${n + 1} balanceDue`, m.balanceDue, x.bd)
  eq(`real #${n + 1} isFullyPaid`, m.isFullyPaid, x.bd <= 0.005)
  eq(`real #${n + 1} sources`, [m._v3.from.fareAccommodationAdjusted, m._v3.from.balanceDue], ['derived', 'derived'])
})

// ── folio totals win where they are the match; payments' own balance wins over the formula ──
const mf = V.legacyMoney({
  folio: { currency: 'USD', rawAccommodationFare: 146.5, rawCleaningFee: 125, accommodationFareNet: 999, channelCommission: 22.1, channelCommissionIncTax: 24.3, hostPayout: 300, netIncome: 250 },
  items: [{ normalType: 'AF', totalPrice: 143.2 }, { normalType: 'AFE', totalPrice: 3.3 }, { normalType: 'MAR', totalPrice: 21.98 }, { normalType: 'CF', totalPrice: 0 }],
  pay: { totalPaid: 10, balanceDue: 7.77, isFullyPaid: false, payments: [{ _id: 'p', status: 'SUCCEEDED', amount: 10, paymentMethodId: 'pm1' }] },
})
eq('fareAccommodation from folio', [mf.fareAccommodation, mf._v3.from.fareAccommodation], [146.5, 'folio'])
eq('fareCleaning keeps the BASE amount on a zeroed line', [mf.fareCleaning, mf._v3.from.fareCleaning], [125, 'folio'])
eq('fareAccommodationAdjusted from the lines (proven formula), not the folio', mf.fareAccommodationAdjusted, 165.18)
eq('hostPayout is the guest total, like legacy (not the folio value)', [mf.hostPayout, mf._v3.from.hostPayout], [168.48, 'derived'])
eq('hostServiceFee is the channel commission', [mf.hostServiceFee, mf.hostServiceFeeIncTax], [22.1, 24.3])
eq('balance from payments', [mf.balanceDue, mf._v3.from.balanceDue], [7.77, 'payments'])
eq('payment method shape kept for readers', mf.payments[0].paymentMethod, { _id: 'pm1' })

eq('totalPrice = subtotal + taxes', V.legacyMoney({ items: [{ normalType: 'AF', totalPrice: 100 }, { normalType: 'CT', totalPrice: 12.5 }] }).totalPrice, 112.5)
eq('folio tax total wins over the line list', V.legacyMoney({ folio: { totalTaxes: 20, subTotalPrice: 100 }, items: [{ normalType: 'AF', totalPrice: 100 }, { normalType: 'XTAX', totalPrice: 20 }] }).totalTaxes, 20)
eq('an unknown line type is reported', V.legacyMoney({ items: [{ normalType: 'XTAX', totalPrice: 1 }] })._v3.unknownTypes, ['XTAX'])
eq('nights from local dates', V.legacyReservation({ res: { checkInDateLocalized: '2026-12-20', checkOutDateLocalized: '2026-12-23' } }).nightsCount, 3)
eq('full guest object kept', V.legacyReservation({ res: { guestId: 'G' }, guest: { _id: 'G', fullName: 'A B', address: { city: 'Miami' } } }).guest.address, { city: 'Miami' })

// ── no payments read: money-in stays UNKNOWN, never 0 ──
const mn = V.legacyMoney({ items: [{ normalType: 'AF', totalPrice: 100 }] })
eq('unknown balance is null', [mn.totalPaid, mn.balanceDue, mn.isFullyPaid], [null, null, null])

// ── the whole booking ──
const L = V.legacyReservation({
  res: { reservationId: 'R1', status: 'confirmed', source: 'Airbnb2', channel: 'airbnb2', confirmationCode: 'HM1', checkIn: '2026-12-20T20:00:00.000Z', checkOut: '2026-12-23T15:00:00.000Z', checkInDateLocalized: '2026-12-20', checkOutDateLocalized: '2026-12-23', guestId: 'G1', customFields: [{ fieldId: 'f1', value: 'x' }], notes: { notes: 'late arrival', specialRequests: 'crib' }, lastUpdatedAt: '2026-12-16T10:00:00Z', stay: [{ listingId: 'L1', numberOfGuests: { numberOfAdults: 2, numberOfChildren: 1 } }] },
  guest: { _id: 'G1', firstName: 'Ana', lastName: 'Ruiz', email: 'a@x.co', phone: '+1 555' },
  listing: { nickname: 'Elser 1203', title: 'Elser' },
  items: [{ normalType: 'AF', totalPrice: 300 }],
})
eq('ids', [L._id, L.listingId, L.guestId], ['R1', 'L1', 'G1'])
eq('listing nickname from our table', L.listing.nickname, 'Elser 1203')
eq('guest name built', L.guest.fullName, 'Ana Ruiz')
eq('guest count from the stay breakdown', L.guestsCount, 3)
eq('note kept at legacy parity (null); v3 notes kept aside', [L.note, L.v3Notes.specialRequests], [null, 'crib'])
eq('guest breakdown stored in the legacy keys', L.numberOfGuests, { numberOfAdults: 2, numberOfChildren: 1, numberOfInfants: null, numberOfPets: null, totalNumberOfGuests: 3 })
eq('custom fields given', L.customFields, [{ fieldId: 'f1', value: 'x' }])
eq('custom fields NOT given stay undefined (assemble keeps the stored ones)', V.legacyReservation({ res: { reservationId: 'R9' } }).customFields, undefined)
eq('guestsCount excludes infants, like legacy', V.legacyReservation({ res: { stay: [{ numberOfGuests: { adults: 2, children: 1, infants: 1 } }] } }).guestsCount, 3)
eq('legacy keys pass through', V.legacyGuests({ numberOfAdults: 4, numberOfChildren: 0 }).numberOfAdults, 4)
eq('integration platform from channel', L.integration.platform, 'airbnb2')
eq('local dates', [L.checkInDateLocalized, L.checkOutDateLocalized], ['2026-12-20', '2026-12-23'])

// ── the audit ──
const legacy = { status: 'confirmed', source: 'airbnb2', listingId: 'L1', guest: { fullName: 'Ana Ruiz', email: 'A@x.co ' }, money: { fareAccommodationAdjusted: '300', balanceDue: 0, invoiceItems: [{ normalType: 'AF', amount: 300 }] }, customFields: [{ fieldId: { _id: 'f1' }, value: 'x' }] }
const same = { status: 'Confirmed', source: 'airbnb2', listingId: 'L1', guest: { fullName: 'Ana Ruiz', email: 'a@x.co' }, money: { fareAccommodationAdjusted: 300.004, balanceDue: 0, invoiceItems: [{ normalType: 'AF', amount: 300 }], _v3: { from: {} } }, customFields: [{ fieldId: 'f1', value: 'x' }] }
eq('identical after normalising', V.diffReservation(legacy, same), [])
const off = { ...same, money: { ...same.money, balanceDue: null, _v3: { from: { balanceDue: 'payments' } } } }
const d = V.diffReservation(legacy, off)
eq('a missing balance is a difference', d.map(x => x.field), ['money.balanceDue'])
eq('and says where it came from', d[0].source, 'payments')
const s = V.summarize([{ id: 'a', diffs: d }, { id: 'b', diffs: [] }])
eq('summary worst first', [s[0].field, s[0].differ, s[0].of], ['money.balanceDue', 1, 2])

// ── payments ──
eq('only SUCCEEDED is money in; unreadable is unknown, never failed', ['SUCCEEDED', 'PENDING', 'PROCESSING', 'AUTHORIZATION_HOLD_SUCCEEDED', 'FAILED', 'ERROR', 'CANCELLED', '', 'WEIRD'].map(V.chargeOutcome), ['paid', 'pending', 'pending', 'pending', 'failed', 'failed', 'failed', 'unknown', 'unknown'])
eq('wrapped payment', V.paymentOf({ payment: { status: 'SUCCEEDED' } }).status, 'SUCCEEDED')
eq('data-wrapped payment', V.paymentOf({ data: { _id: 'x' } })._id, 'x')
eq('bare payment', V.paymentOf({ _id: 'y' })._id, 'y')
ok('same charge found', !!V.sameChargeOnFile([{ amount: 45, note: 'Guest order A', status: 'SUCCEEDED' }], 45.001, 'Guest order A'))
ok('a refused charge is not a match', !V.sameChargeOnFile([{ amount: 45, note: 'Guest order A', status: 'FAILED' }], 45, 'Guest order A'))
ok('a pending charge IS a match', !!V.sameChargeOnFile([{ amount: 45, note: 'Guest order A', status: 'PENDING' }], 45, 'Guest order A'))
ok('different amount is not', !V.sameChargeOnFile([{ amount: 40, note: 'Guest order A', status: 'SUCCEEDED' }], 45, 'Guest order A'))
eq('recorded methods', ['CASH', 'zelle', 'OTHER', 'CHECK', 'weird'].map(V.recordedMethod), ['RECORDED_CASH', 'BANK_TRANSFER', 'OTHER', 'CHECK', 'OTHER'])

ok('order token matches even if Guesty re-encodes the note', !!V.sameChargeOnFile([{ amount: 45, note: 'Guest order 2 x Towels - Lighthouse order 1a2b3c4d', status: 'SUCCEEDED' }], 45, 'Guest order 2 × Towels · Lighthouse order 1a2b3c4d'))
ok('another order is not a match', !V.sameChargeOnFile([{ amount: 45, note: 'Guest order · Lighthouse order 99999999', status: 'SUCCEEDED' }], 45, 'Guest order · Lighthouse order 1a2b3c4d'))
// the real api() error format is "Guesty <path> <status>: <body>"
eq('402 decline = failed, nothing charged', V.v3WriteError('Guesty /payments 402: {"message":"card declined"}', 'charge').status, 'FAILED')
eq('422 = failed', V.v3WriteError('Guesty /payments 422: amount exceeds balance', 'charge').status, 'FAILED')
ok('503 = not ready, nothing created', /not ready/.test(V.v3WriteError('Guesty /payments 503: PAYMENT_RESERVATION_NOT_READY', 'charge').error) && V.v3WriteError('Guesty /payments 503: x', 'charge').status === 'FAILED')
eq('500 = unknown (may have gone through)', V.v3WriteError('Guesty /payments 500: oops', 'charge').status, 'UNKNOWN')
eq('timeout = unknown', V.v3WriteError('Guesty /payments timed out after 20000ms', 'charge').status, 'UNKNOWN')

// ── webhooks in both shapes ──
eq('v2 event', V.webhookBooking({ event: 'reservation.updated.v2', data: { reservationId: 'R1', unitId: 'L1', checkIn: '2026-12-20', checkOut: '2026-12-23', status: 'Confirmed' }, meta: { changedFields: ['dates'] } }),
  { reservationId: 'R1', listingId: 'L1', checkIn: '2026-12-20', checkOut: '2026-12-23', status: 'confirmed', changedFields: ['dates'] })
eq('legacy event', V.webhookBooking({ event: 'reservation.updated', reservation: { _id: 'R2', listingId: 'L2', checkInDateLocalized: '2026-12-01', checkOutDateLocalized: '2026-12-04', status: 'canceled' } }),
  { reservationId: 'R2', listingId: 'L2', checkIn: '2026-12-01', checkOut: '2026-12-04', status: 'canceled', changedFields: [] })

// Check-in / check-out: v3 gives the listing's wall clock (shadow run, Dec 16); legacy stored the true instant.
const NY = 'America/New_York'
eq('v3 local Z -> EST instant', V.v3LocalToUtc('2026-12-07T16:00:00.000Z', NY, '2026-12-07'), '2026-12-07T21:00:00.000Z')
eq('v3 bare local -> EST instant', V.v3LocalToUtc('2026-12-11T11:00:00', NY, '2026-12-11'), '2026-12-11T16:00:00.000Z')
eq('v3 local in summer -> EDT instant', V.v3LocalToUtc('2027-07-04T16:00:00.000Z', NY, '2027-07-04'), '2027-07-04T20:00:00.000Z')
eq('explicit offset trusted', V.v3LocalToUtc('2026-12-07T16:00:00-05:00', NY), '2026-12-07T21:00:00.000Z')
eq('no time zone left alone', V.v3LocalToUtc('2026-12-07T16:00:00.000Z', null), '2026-12-07T16:00:00.000Z')
eq('empty stays null', V.v3LocalToUtc(undefined, NY), null)
eq('DST start morning', V.v3LocalToUtc('2027-03-14T10:00:00', NY, '2027-03-14'), '2027-03-14T14:00:00.000Z')
const R3 = V.legacyReservation({ res: { reservationId: 'R3', checkIn: '2026-12-15T16:00:00.000Z', checkOut: '2026-12-17T11:00:00.000Z', checkInDateLocalized: '2026-12-15', checkOutDateLocalized: '2026-12-17', stay: [{ listingId: 'L9' }] }, listing: { timezone: NY } })
eq('rebuilt booking matches legacy times', [R3.checkIn, R3.checkOut], ['2026-12-15T21:00:00.000Z', '2026-12-17T16:00:00.000Z'])
eq('raw v3 times kept aside', [R3._v3.rawCheckIn, R3._v3.rawCheckOut], ['2026-12-15T16:00:00.000Z', '2026-12-17T11:00:00.000Z'])

// Stay's PM commission (audit Dec 16): owner statement first, then same-price carry, listing rate, carry, formula.
const M1 = { fareAccommodationAdjusted: 341.1, hostServiceFee: 74.85, hostServiceFeeIncTax: 74.85 }   // Airbnb booking, legacy commission 39.94
eq('commission base = adjusted fare - channel fee', V.commissionBase(M1), 266.25)
eq('base uses the tax-inclusive fee', V.commissionBase({ fareAccommodationAdjusted: 100, hostServiceFee: 10, hostServiceFeeIncTax: 12 }), 88)
eq('base null without a fare', V.commissionBase({ hostServiceFee: 5 }), null)
eq('usual rate 15%', V.usualRate([{ commission: 39.94, base: 266.25 }, { commission: 10.48, base: 69.85 }, { commission: 167.28, base: 1115.19 }, { commission: 36.11, base: 240.71 }]), 0.15)
eq('usual rate needs 3 samples', V.usualRate([{ commission: 15, base: 100 }, { commission: 15, base: 100 }]), null)
eq('usual rate needs a clear majority', V.usualRate([{ commission: 15, base: 100 }, { commission: 10, base: 100 }, { commission: 14, base: 100 }]), null)
eq('usual rate ignores small bases', V.usualRate([{ commission: 1, base: 10 }, { commission: 15, base: 100 }, { commission: 15, base: 200 }, { commission: 30, base: 200 }]), 0.15)
eq('ledger wins', V.pmCommission(M1, { ledger: 39.94, rate: 0.1, prior: { commission: 1, base: 266.25 } }, 19.14), { value: 39.94, source: 'ledger' })
eq('ledger of 0 is respected', V.pmCommission(M1, { ledger: 0, rate: 0.15 }, 19.14), { value: 0, source: 'ledger' })
eq('same price keeps what we held', V.pmCommission(M1, { rate: 0.1, prior: { commission: 39.94, base: 266.25 } }, 19.14), { value: 39.94, source: 'held' })
eq('price moved: listing rate on new base', V.pmCommission(M1, { rate: 0.15, prior: { commission: 30, base: 200 } }, 19.14), { value: 39.94, source: 'rate' })
eq('no rate, price moved: keep what we held', V.pmCommission(M1, { prior: { commission: 30, base: 200 } }, 19.14), { value: 30, source: 'held-stale' })
eq('nothing known: Guesty formula', V.pmCommission(M1, {}, 19.14), { value: 19.14, source: 'formula' })
eq('nothing at all', V.pmCommission(M1, null, null), { value: null, source: 'none' })
const MC = V.legacyMoney({ folio: { commission: 19.14, commissionIncTax: 19.14, channelCommission: 74.85, channelCommissionIncTax: 74.85, accommodationFareNet: 341.1 }, items: [], commission: { rate: 0.15 } })
eq('rebuilt money carries Stay commission, formula kept aside', [MC.commission, MC._v3.from.commission, MC._v3.formulaCommission, MC.commissionIncTax], [39.94, 'rate', 19.14, 19.14])

eq('double-counted statement lines are not believed', V.pmCommission(M1, { ledger: 119.82, rate: 0.15 }, 19.14), { value: 39.94, source: 'rate' })
eq('statement above 1.1x base is not believed', V.pmCommission(M1, { ledger: 400 }, 19.14), { value: 19.14, source: 'formula' })
eq('pass-through statement (about the whole base) is believed', V.pmCommission(M1, { ledger: 266.25 }, 19.14), { value: 266.25, source: 'ledger' })
eq('a held figure that was Guesty formula is not held', V.pmCommission(M1, { rate: 0.15, prior: { commission: 19.14, base: 266.25, from: 'formula' } }, 19.14), { value: 39.94, source: 'rate' })
eq('a held figure from the old feed is held', V.pmCommission(M1, { prior: { commission: 39.94, base: 266.25, from: 'legacy' } }, 19.14), { value: 39.94, source: 'held' })
eq('negative base gives 0, never a negative fee', V.pmCommission({ fareAccommodationAdjusted: 10, hostServiceFeeIncTax: 30 }, { rate: 0.15 }, 1), { value: 0, source: 'rate' })
eq('empty-string fare is missing, not 0', V.commissionBase({ fareAccommodationAdjusted: '', hostServiceFee: 5 }), null)
eq('origin of an old-feed row', V.commissionOrigin({ commission: 5 }), 'legacy')
eq('origin of a held row', V.commissionOrigin({ commission: 5, _v3: { from: { commission: 'held' }, commissionHeldFrom: 'ledger' } }), 'ledger')
eq('origin of a formula row', V.commissionOrigin({ commission: 5, _v3: { from: { commission: 'formula' } } }), 'formula')
eq('usual rate counts pass-through units', V.usualRate([{ commission: 100, base: 100 }, { commission: 200, base: 200 }, { commission: 300, base: 300 }]), 1)
eq('fresh figure ignores the held value', MC._v3.commissionFresh, { value: 39.94, source: 'rate' })
eq('newest three agree when no clear majority', V.usualRate([{ commission: 13, base: 100 }, { commission: 13, base: 100 }, { commission: 13, base: 100 }, { commission: 10, base: 100 }, { commission: 7, base: 100 }, { commission: 10, base: 100 }, { commission: 14, base: 100 }, { commission: 15, base: 100 }]), 0.13)
eq('mixed newest with no majority stays unknown', V.usualRate([{ commission: 13, base: 100 }, { commission: 13, base: 100 }, { commission: 10, base: 100 }, { commission: 7, base: 100 }, { commission: 10, base: 100 }]), null)
eq('owner rate when the unit has none', V.pmCommission({ fareAccommodationAdjusted: 1694.56, hostServiceFeeIncTax: 0 }, { ownerRate: 0.1 }, 132.9), { value: 169.46, source: 'owner-rate' })
eq('unit rate beats owner rate', V.pmCommission(M1, { rate: 0.15, ownerRate: 0.1 }, 19.14), { value: 39.94, source: 'rate' })
eq('a held owner-rate figure is held', V.pmCommission(M1, { prior: { commission: 26.63, base: 266.25, from: 'owner-rate' } }, 19.14), { value: 26.63, source: 'held' })
eq('statement is checked against the unit rate only, never the owner rate', V.pmCommission({ fareAccommodationAdjusted: 166.62, hostServiceFeeIncTax: 0 }, { ledger: 33.32, ownerRate: 0.1 }, 11.32), { value: 33.32, source: 'ledger' })
eq('held-stale comes before an owner-rate guess', V.pmCommission(M1, { ownerRate: 0.1, prior: { commission: 30, base: 200 } }, 19.14), { value: 30, source: 'held-stale' })
eq('owner rate when all sibling units agree', V.ownerRateOf([0.1, null, 0.1]), 0.1)
eq('no owner rate when sibling units differ', V.ownerRateOf([0.1, 0.2]), null)
eq('no owner rate from pass-through units', V.ownerRateOf([1, 1]), null)
eq('no owner rate without a clear sibling', V.ownerRateOf([null]), null)
eq('rate samples: old-feed row', V.rateSampleOk(null, null), true)
eq('rate samples: statement and rate rows', [V.rateSampleOk('ledger'), V.rateSampleOk('rate')], [true, true])
eq('rate samples: never an owner-rate guess or the formula', [V.rateSampleOk('owner-rate'), V.rateSampleOk('formula'), V.rateSampleOk('held-stale')], [false, false, false])
eq('rate samples: a held figure only if it came from something real', [V.rateSampleOk('held', 'ledger'), V.rateSampleOk('held', 'owner-rate'), V.rateSampleOk('held', null)], [true, false, true])
eq('newest three win over an older majority', V.usualRate([{ commission: 13, base: 100 }, { commission: 13, base: 100 }, { commission: 13, base: 100 }, { commission: 14, base: 100 }, { commission: 14, base: 100 }, { commission: 14, base: 100 }, { commission: 14, base: 100 }, { commission: 14, base: 100 }]), 0.13)

// Nightly rehearsal: screen-level totals
{
  const T = '2026-12-18'
  const L1 = { status: 'confirmed', listingId: 'U1', checkInDateLocalized: '2026-12-20', checkOutDateLocalized: '2026-12-23', money: { fareAccommodationAdjusted: 300, hostServiceFeeIncTax: 45, commission: 38.25, fareCleaning: 100, totalTaxes: 40, hostPayout: 440 }, customFields: [{ fieldId: 'door', value: '1234' }] }
  const same = JSON.parse(JSON.stringify(L1))
  const A = V.rehearsalAggregates([{ id: 'a', legacy: L1, v3: same }], T)
  eq('rehearsal: same booking, no month differs', A.months['2026-12'].differs, [])
  eq('rehearsal: arrival counted both ways', [A.days['2026-12-20'].arrLegacy, A.days['2026-12-20'].arrV3, A.days['2026-12-20'].unitMoved], [1, 1, 0])
  eq('rehearsal: custom fields sent and same', A.customFields, { sent: 1, same: 1, different: 0, notSent: 0 })
  const moved = { ...same, listingId: 'U2', money: { ...same.money, commission: 20 }, customFields: [{ fieldId: 'door', value: '9999' }] }
  const B = V.rehearsalAggregates([{ id: 'a', legacy: L1, v3: moved }], T)
  eq('rehearsal: commission total differs by month', B.months['2026-12'].differs, ['commission'])
  eq('rehearsal: unit moved on an arrival', B.days['2026-12-20'].unitMoved, 1)
  eq('rehearsal: door code differs', B.customFields.different, 1)
  const canceled = { ...same, status: 'canceled' }
  const C = V.rehearsalAggregates([{ id: 'a', legacy: L1, v3: canceled }], T)
  eq('rehearsal: canceled in v3 drops from v3 arrivals and totals', [C.days['2026-12-20'].arrV3, C.months['2026-12'].v3.fareAccommodationAdjusted, C.months['2026-12'].legacy.fareAccommodationAdjusted], [0, 0, 300])
  const carried = { ...same, _v3: { carried: ['customFields'] } }
  eq('rehearsal: custom fields v3 did not send are counted apart', V.rehearsalAggregates([{ id: 'a', legacy: L1, v3: carried }], T).customFields, { sent: 0, same: 0, different: 0, notSent: 1 })
  const objIds = { ...same, customFields: [{ fieldId: { _id: 'door' }, value: '1234' }] }
  eq('rehearsal: custom field ids given as objects compare by id', V.rehearsalAggregates([{ id: 'a', legacy: objIds, v3: same }], T).customFields.same, 1)
  eq('rehearsal: past arrival not counted', Object.keys(V.rehearsalAggregates([{ id: 'a', legacy: { ...L1, checkInDateLocalized: '2026-12-01', checkOutDateLocalized: '2026-12-05' }, v3: { ...same, checkInDateLocalized: '2026-12-01', checkOutDateLocalized: '2026-12-05' } }], T).days), [])
}
console.log(`guesty-v3: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)

// Completeness (Jon 12-17: calendar sync must not miss a change)
{
  const R = await import('../guesty-v3-rules.ts')
  const ok = (c, m) => { if (!c) { console.error('FAIL completeness:', m); process.exitCode = 1 } }
  const old = { listing_id: 'L', check_in: '2026-12-20T21:00:00.000Z', check_out: '2026-12-23T15:00:00.000Z', nights: 3, status: 'confirmed', money_total: 500, guests: 2 }
  ok(R.materialChange(null, old)[0] === 'new', 'new booking')
  ok(!R.materialChange(old, { ...old, check_in: '2026-12-20T21:00:00Z' }).length, 'same instant, other spelling')
  ok(R.materialChange(old, { ...old, check_out: '2026-12-24T15:00:00.000Z', nights: 4 }).join() === 'check_out,nights', 'date move')
  ok(!R.materialChange(old, { ...old, money_total: 500.004 }).length && R.materialChange(old, { ...old, money_total: 510 })[0] === 'money_total', 'money to the cent')
  ok(R.materialChange(old, { ...old, status: 'canceled' })[0] === 'status', 'cancel')
  const at = '2026-12-17T18:00:00.000Z', since = '2026-12-17T17:55:00.000Z'
  let c = R.foldCompleteness(null, { at, since, changed: new Map([['a', ['check_out']], ['b', []], ['c', ['new']]]), v3Ids: new Set(['c']) })
  ok(c.runs === 1 && c.legacyChanged === 3 && c.missed === 2 && c.materialMissed === 1 && c.misses.length === 2, 'fold')
  c = R.foldCompleteness(c, { at: '2026-12-17T18:05:00.000Z', since: at, changed: new Map([['a', ['check_out']]]), v3Ids: new Set() })
  ok(c.misses.filter(m => m.id === 'a').length === 1 && c.missed === 3, 'pending miss not duplicated, still counted')
  ok(!R.missesDue(c, Date.parse(at) + 10 * 60_000).length && R.missesDue(c, Date.parse(at) + 31 * 60_000).length === 2, 'recheck after 30 min')
  const s = R.settleMisses(c, new Map([['a', '2026-12-17T17:58:00.000Z'], ['b', '2026-12-11T00:00:00.000Z']]), ['a', 'b'])
  ok(s.late === 1 && s.never === 1 && s.neverMaterial === 0 && s.misses.find(m => m.id === 'a').state === 'late', 'settle late vs never')
  const s2 = R.settleMisses(c, new Map([['a', null]]), ['a'])
  ok(s2.never === 1 && s2.neverMaterial === 1, 'unreadable stamp = never, material counted')
  console.log('guesty-v3 completeness: done')
}
{
  const R = await import('../guesty-v3-rules.ts')
  const ok = (c, m) => { if (!c) { console.error('FAIL platform:', m); process.exitCode = 1 } }
  ok(R.v3Platform('direct') === 'manual' && R.v3Platform('DIRECT') === 'manual' && R.v3Platform('airbnb2') === 'airbnb2' && R.v3Platform(null) === null, 'direct → manual')
  console.log('guesty-v3 platform: done')
}
