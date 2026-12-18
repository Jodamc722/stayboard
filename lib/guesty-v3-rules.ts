// GUESTY RESERVATIONS V3 — THE PURE PART (no network, no database; tested in lib/__tests__/guesty-v3.test.mjs).
//
// WHY THIS EXISTS (Jon, 2026-12-16: "don't get rid of the other API connection yet, but start to build a
// new one … audit and triple audit"). Guesty retires its legacy reservation API on 1 March 2027 and
// starts serving it in a "limited-service phase" from January 2027 (Guesty CX, 16 Dec 2026). The new
// API splits one legacy booking into several reads:
//
//   GET /reservations-v3/search          the stay (status, dates, source, customFields, guestId, stay[])
//   GET /guest-folio/overview            the folio totals, up to 200 bookings a call
//   GET /guest-folio/invoice-items       the folio lines, up to 200 bookings a call
//   GET /payments?reservationId=         payments + totalPaid / balanceDue, ONE booking a call
//   GET /guests/{id}                     the guest (name, email, phone)
//
// Everything Lighthouse reads today comes off the LEGACY shape stored in guesty_reservations.raw
// (raw.money.fareAccommodation, raw.money.invoiceItems[].amount, raw.guest.fullName …), from ~40
// files and many PostgREST selects (raw->money->>fareAccommodationAdjusted). So the new connection
// rebuilds that legacy shape from the new reads, and nothing downstream has to change.
//
// HOW THE MONEY MAPPING WAS CHECKED (2026-12-16, against 4,663 stored legacy bookings, checkout in the
// last 120 days, confirmed / checked in / checked out). On every one of them:
//   sum(invoiceItems.amount) == subTotalPrice + totalTaxes == totalPaid + balanceDue     (4,663 / 4,663)
//   totalTaxes == sum of the tax lines                                                   (4,662 / 4,663)
//   fareAccommodationAdjusted == AF+MAR+PRO+LOSD+AFD+GCD+CO+AFA+AFWD+AFED (not MARF)     (4,663 / 4,663)
//   fareCleaning == sum of the CF lines                                                  (4,435 / 4,663 — the rest
//                   are zeroed or reduced cleaning lines: legacy keeps the BASE amount)
//   fareAccommodation == AF + fareAccommodationBundleFeesApplied                         (4,007 / 4,663)
// The ones that do NOT reconcile by a formula are exactly why the folio's own totals are preferred
// when Guesty returns them, and why nothing switches until the side-by-side audit
// (app/api/admin/guesty-v3) shows the rebuilt shape matching the legacy read on real bookings.

export type V3Switches = {
  /** Custom-field reads/writes go to /reservations-v3/{id}/custom-fields. */
  customFields: boolean
  /** Guest-order charges, recorded payments and saved cards go to /payments and /payment-methods. */
  payments: boolean
  /** off = legacy only; shadow = legacy writes the table, v3 is read beside it and compared; on = v3 writes the table. */
  sync: 'off' | 'shadow' | 'on'
  /** The calendar link also subscribes to (and reads) reservation.created.v2 / reservation.updated.v2. */
  webhooks: boolean
}
export const V3_SWITCHES_KEY = 'guesty_v3'
export const V3_SHADOW_KEY = 'guesty_v3_shadow'
export const V3_DEFAULTS: V3Switches = { customFields: false, payments: false, sync: 'off', webhooks: false }

/** Read the stored switches; anything missing or malformed is OFF, so the legacy path is the default. */
export function readSwitches(v: any): V3Switches {
  const o = v && typeof v === 'object' ? v : {}
  const sync = o.sync === 'shadow' || o.sync === 'on' ? o.sync : 'off'
  return { customFields: o.customFields === true, payments: o.payments === true, sync, webhooks: o.webhooks === true }
}

// ─── QUERIES ────────────────────────────────────────────────────────────────────────────────────

export type SearchOpts = { since?: string | null; checkOutFrom?: string | null; ids?: string[]; skip?: number; limit?: number; sort?: string }
/** The query string for GET /reservations-v3/search (offset paging, limit 1–100, explicit filter operators). */
export function searchQs(o: SearchOpts): string {
  const p: string[] = []
  const add = (k: string, v: string) => p.push(encodeURIComponent(k) + '=' + encodeURIComponent(v))
  if (o.since) add('filter[lastUpdatedAt][gte]', o.since)
  if (o.checkOutFrom) add('filter[checkOut][gte]', String(o.checkOutFrom).slice(0, 10))
  if (o.ids && o.ids.length) add('filter[reservationId][in]', o.ids.slice(0, 100).join(','))
  // Newest-first for incremental runs, as the legacy feed does: with offset paging, a booking edited
  // mid-run then shifts the pages so one is READ TWICE, never skipped (oldest-first would skip one).
  add('sort', o.sort || (o.since ? '-lastUpdatedAt' : 'checkOut'))
  add('skip', String(Math.max(0, Math.floor(o.skip || 0))))
  add('limit', String(Math.min(100, Math.max(1, Math.floor(o.limit || 100)))))
  return p.join('&')
}

/** Folio totals we ask for. Unknown names make Guesty answer 400, so this list is exactly the documented enum. */
export const FOLIO_FIELDS = [
  'rawAccommodationFare', 'accommodationFareNet', 'accommodationFareIncTax', 'totalBundledFees', 'rawCleaningFee',
  'cleaningFeeIncTax', 'totalFees', 'totalFeesIncTax', 'totalTaxes', 'guestFeeBase', 'guestFeeVat', 'subTotalPrice',
  'hostPayout', 'hostPayoutUsd', 'hostOriginalPayout', 'netIncome', 'commission', 'commissionTax', 'commissionIncTax',
  'channelCommission', 'channelCommissionTax', 'channelCommissionIncTax', 'ownerRevenue', 'currency',
  'netIncomeFormula', 'commissionFormula', 'ownerRevenueFormula',
]
export const INVOICE_FIELDS = ['normalType', 'origin', 'title', 'description', 'secondIdentifier', 'totalPrice', 'isDeducted', 'isDeductedV2', 'stayIndex', 'listingId', 'realizationDates.date', 'realizationDates.to', 'logs.createdAt', 'logs.updatedAt', 'logs.createdBy', 'logs.updatedBy']

export function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n))
  return out
}

// ─── RESPONSE READERS (defensive: Guesty's wrappers move between versions) ──────────────────────

export function listOf(payload: any, ...keys: string[]): any[] {
  if (Array.isArray(payload)) return payload
  for (const k of [...keys, 'results', 'data', 'items']) {
    const v = payload?.[k]
    if (Array.isArray(v)) return v
    if (v && typeof v === 'object') for (const k2 of [...keys, 'results', 'data', 'items']) if (Array.isArray(v[k2])) return v[k2]
  }
  return []
}

/**
 * The v3 custom-field answers: {reservationId, customFields:[…]} / {reservationId, customField:{…}} / a bare array.
 * NULL when no such list is there at all: an unreadable answer must stop a write (the append path would
 * otherwise take an unread note as empty and overwrite it).
 */
export function customFieldsOf(payload: any): { fieldId: string; value: any }[] | null {
  const arr: any[] | null = Array.isArray(payload) ? payload
    : Array.isArray(payload?.customFields) ? payload.customFields
    : Array.isArray(payload?.data?.customFields) ? payload.data.customFields
    : Array.isArray(payload?.data) ? payload.data
    : payload?.customField ? [payload.customField]
    : null
  if (!arr) return null
  return arr
    .map((c: any) => ({ fieldId: String((c?.fieldId && typeof c.fieldId === 'object' ? c.fieldId._id : c?.fieldId) || ''), value: c?.value }))
    .filter(c => c.fieldId)
}

// ─── INVOICE LINES: new → legacy ───────────────────────────────────────────────────────────────

// The legacy `type` for each normalType, as Guesty itself paired them on our 32,197 stored lines.
// AFE / PCM / GCD carried two types there; the more common one is used. Readers here key on
// normalType + title + amount; `type` is only a fallback (owner-audit, folio route).
const TYPE_OF: Record<string, string> = {
  AF: 'ACCOMMODATION_FARE', CF: 'CLEANING_FEE', AFE: 'ADDITIONAL', CFE: 'MANUAL', ARC: 'MANUAL', PCM: 'ADDITIONAL',
  LT: 'TAX', CT: 'TAX', TT: 'TAX', TRT: 'TAX', ST: 'TAX', TAX: 'TAX', GCD: 'GENERIC_CHANNEL_DISCOUNT', CO: 'DISCOUNT',
  PRO: 'PROMOTION', AFA: 'ACCOMMODATION_FARE_ADJUSTMENT', AFD: 'ACCOMMODATION_FARE_DISCOUNT', LOSD: 'LENGTH_OF_STAY_DISCOUNT', SDC: 'DEPOSIT',
}
export const TAX_TYPES = new Set(['LT', 'CT', 'TT', 'TRT', 'ST', 'TAX'])
/** Every normalType seen on our stored folios (400 days). A line outside this list is reported by the audit. */
export const KNOWN_TYPES = new Set(['AF', 'AFA', 'AFD', 'AFE', 'AFED', 'AFWD', 'ARC', 'CF', 'CFE', 'CO', 'CT', 'GCD', 'LOSD', 'LT', 'MAR', 'MARF', 'PCM', 'PRO', 'SDC', 'ST', 'TAX', 'TRT', 'TT'])
// fareAccommodationAdjusted = the accommodation lines after markups, promotions and discounts.
// MARF (markup on fees) is NOT part of it — on our data every MARF booking reconciles only without it.
export const ADJUSTED_FARE_TYPES = new Set(['AF', 'MAR', 'PRO', 'LOSD', 'AFD', 'GCD', 'CO', 'AFA', 'AFWD', 'AFED'])

const num = (v: any): number => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const r2 = (n: number) => Math.round(n * 100) / 100

/** One new invoice line in the legacy shape (amount ← totalPrice, type and isTax from normalType). */
export function legacyInvoiceItem(i: any, currency: string): any {
  const nt = String(i?.normalType || '')
  return {
    _id: i?._id || i?.id || null,
    title: i?.title ?? null,
    description: i?.description ?? null,
    normalType: nt || null,
    type: TYPE_OF[nt] || null,
    secondIdentifier: i?.secondIdentifier ?? null,
    amount: num(i?.totalPrice ?? i?.amount),
    currency,
    isTax: TAX_TYPES.has(nt),
    origin: i?.origin ?? null,
    ...(i?.isDeducted != null ? { isDeducted: i.isDeducted } : {}),
    ...(i?.isDeductedV2 != null ? { isDeductedV2: i.isDeductedV2 } : {}),
    ...(i?.realizationDates ? { realizationDates: i.realizationDates } : {}),
    ...(i?.logs ? { logs: i.logs } : {}),
    _v3: true,
  }
}

export function sumBy(items: any[], pick: (i: any) => boolean): number {
  return r2(items.reduce((a, i) => a + (pick(i) ? num(i.amount) : 0), 0))
}

// ─── THE LEGACY `money` OBJECT, REBUILT ─────────────────────────────────────────────────────────

export type MoneyParts = {
  folio?: any | null      // one /guest-folio/overview result
  items?: any[] | null    // the booking's /guest-folio/invoice-items lines (new shape)
  pay?: any | null        // the /payments?reservationId= answer
  currency?: string | null
  commission?: CommissionFacts | null   // what we know of Stay's real PM commission (see pmCommission)
}

// ─── STAY'S PM COMMISSION ───────────────────────────────────────────────────────────────────────
// Audit Dec 16 (stored legacy rows + the owner-statement mirror, guesty_owner_ledger):
//   legacy money.commission == the owner statement's CMS line on 12,869 of 13,105 bookings, and is
//   the owner's rate x (fareAccommodationAdjusted - hostServiceFeeIncTax): 15% on 7,172 bookings,
//   10% on 4,087, then 14 / 13 / 18%. One rate per listing on 6,712 of 6,995 bookings since June.
//   The folio's "commission" is the per-booking commissionFormula (mostly net_income*0.1) run on a
//   netIncome that takes the Airbnb fee off twice: it matched the owner statement on 1,022 of 13,105
//   and would understate the management fee by about 38%. It is kept under _v3.formulaCommission only.
export type CommissionFacts = {
  ledger?: number | null                          // net CMS on the owner statements for this booking
  rate?: number | null                            // this listing's usual rate (usualRate)
  ownerRate?: number | null                       // the owner's usual rate across their units, when the unit has none
  // What we stored before, on what base, and where that figure first came from ('legacy' for a row the
  // old feed wrote). Only a figure that came from the statements, a rate or the old feed is held over.
  prior?: { commission: any; base: number | null; from?: string | null } | null
}
const isNum = (v: any) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))
/** The base Stay's commission is charged on: room revenue after the channel's fee (tax included). */
export function commissionBase(m: any): number | null {
  if (!m || !isNum(m.fareAccommodationAdjusted)) return null
  const fee = isNum(m.hostServiceFeeIncTax) ? m.hostServiceFeeIncTax : isNum(m.hostServiceFee) ? m.hostServiceFee : 0
  return r2(Number(m.fareAccommodationAdjusted) - Number(fee))
}
/** A listing's usual rate from its recent bookings: the most common commission / base, if clear. Pass-through
 *  units (Stay keeps the rent, about 1.0) count too; anything above 1.1 is junk. */
export function usualRate(samples: { commission: any; base: any }[]): number | null {
  // `samples` come NEWEST FIRST. If the three newest agree, that is the rate (an owner's new rate shows there first);
  // otherwise the most common rate when it is clear (60% of 3 or more). Checked on 604 upcoming bookings using only
  // bookings made before each one: 548 exact this way, 540 with the majority first.
  const counts = new Map<number, number>()
  const order: number[] = []
  for (const x of samples) {
    if (!isNum(x?.commission) || !isNum(x?.base)) continue
    const c = Number(x.commission), b = Number(x.base)
    if (b < 50 || c < 0) continue
    const r = Math.round((c / b) * 100) / 100
    if (r <= 0 || r > 1.1) continue
    counts.set(r, (counts.get(r) || 0) + 1); order.push(r)
  }
  const n = order.length
  if (n < 3) return null
  if (order[0] === order[1] && order[1] === order[2]) return order[0]
  let best = 0, bestN = 0
  counts.forEach((k, r) => { if (k > bestN) { best = r; bestN = k } })
  return bestN / n >= 0.6 ? best : null
}
/** The owner's rate for a unit with none of its own: only when every sibling unit with a clear rate agrees, and
 *  never a pass-through-like rate (0.5 or more). */
export function ownerRateOf(siblingRates: (number | null)[]): number | null {
  const clear = siblingRates.filter((r): r is number => r !== null && Number.isFinite(r))
  if (!clear.length) return null
  if (!clear.every(r => r === clear[0])) return null
  return clear[0] < 0.5 ? clear[0] : null
}
/** Commission sources a unit's own rate may be learned from: real figures only, never a guess (owner rate,
 *  formula) or anything held over from one. */
export function rateSampleOk(src: any, heldFrom: any): boolean {
  if (src === null || src === undefined || src === '') return true      // a row the old feed wrote
  const s = String(src)
  if (s === 'ledger' || s === 'rate') return true
  if (s === 'held') return ['ledger', 'rate', 'legacy'].includes(String(heldFrom || 'legacy'))
  return false
}
export const HOLDABLE_COMMISSION = new Set(['ledger', 'rate', 'owner-rate', 'legacy'])
/** Is a statement total believable for this booking? Never above 1.1x the base (pass-through is ~1.0),
 *  never far above what the listing's rate says (a double-counted mirror line reads 2-3x). */
function ledgerBelievable(ledger: number, base: number | null, rate: number | null | undefined): boolean {
  if (base === null || base <= 0) return ledger >= -0.015
  if (ledger < -0.015 || ledger > 1.1 * base + 0.015) return false
  if (isNum(rate) && Number(rate) > 0 && ledger > 1.5 * Number(rate) * base + 1) return false
  return true
}
/**
 * Stay's PM commission for one booking. Order: the owner statement (if believable); what we held before
 * when the price has not moved and that figure came from the statements, a rate or the old feed; the
 * listing's usual rate on today's base; what we held before; the owner's rate when all their other units agree;
 * Guesty's formula.
 */
export function pmCommission(m: any, f: CommissionFacts | null | undefined, formula: number | null): { value: number | null; source: string } {
  const base = commissionBase(m)
  if (f && isNum(f.ledger) && ledgerBelievable(Number(f.ledger), base, f.rate)) return { value: r2(Number(f.ledger)), source: 'ledger' }
  const prior = f?.prior && isNum(f.prior.commission) ? Number(f.prior.commission) : null
  const priorFrom = String(f?.prior?.from || 'legacy')
  if (prior !== null && base !== null && isNum(f?.prior?.base) && Math.abs(Number(f!.prior!.base) - base) < 0.015 && HOLDABLE_COMMISSION.has(priorFrom)) return { value: prior, source: 'held' }
  if (f && isNum(f.rate) && base !== null) return { value: base > 0 ? r2(Number(f.rate) * base) : 0, source: 'rate' }
  if (prior !== null) return { value: prior, source: 'held-stale' }
  if (f && isNum(f.ownerRate) && base !== null) return { value: base > 0 ? r2(Number(f.ownerRate) * base) : 0, source: 'owner-rate' }
  return { value: formula, source: formula === null ? 'none' : 'formula' }
}
/** Where a stored row's commission first came from, for the next run's hold rule. */
export function commissionOrigin(m: any): string {
  if (!m || typeof m !== 'object') return 'unknown'
  if (!m._v3) return 'legacy'
  const f = m._v3?.from?.commission
  if (f === 'held' || f === 'held-stale') return String(m._v3?.commissionHeldFrom || 'unknown')
  return f ? String(f) : 'unknown'
}
/**
 * The legacy `money` object from the new reads. The folio's own totals win where Guesty gives them;
 * the formulas proven on stored data fill the rest. `_v3` lists which fields came from where, so the
 * audit can say "derived" rather than pretend.
 */
export function legacyMoney(p: MoneyParts): any {
  const f = p.folio || {}
  const pay = p.pay || {}
  const currency = String(f.currency || pay.currency || p.currency || 'USD')
  const items = (p.items || []).map(i => legacyInvoiceItem(i, currency))
  const from: Record<string, string> = {}
  const okNum = (v: any) => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))
  const pick = (key: string, folioVal: any, derived: () => number | null, src: 'folio' | 'payments' = 'folio'): number | null => {
    if (okNum(folioVal)) { from[key] = src; return Number(folioVal) }
    const d = derived(); if (d === null) return null
    from[key] = 'derived'; return d
  }
  // The other way round, for the fields whose formula reconciled on EVERY stored legacy booking: the
  // lines decide, the folio total is only the fallback (and the audit still compares both).
  const pickDerived = (key: string, derived: () => number | null, folioVal: any): number | null => {
    const d = derived()
    if (d !== null) { from[key] = 'derived'; return d }
    if (okNum(folioVal)) { from[key] = 'folio'; return Number(folioVal) }
    return null
  }
  const haveItems = items.length > 0
  const sumAll = sumBy(items, () => true)
  // Taxes: Guesty's own folio total first. The tax-line list (CT LT ST TAX TRT TT — the only types that ever
  // carried isTax on our stored lines, 400 days) is the fallback, so a new tax type can never silently
  // move money from taxes into the subtotal.
  const taxes = pick('totalTaxes', f.totalTaxes, () => haveItems ? sumBy(items, i => i.isTax) : null)
  const subTotal = pick('subTotalPrice', f.subTotalPrice, () => haveItems ? r2(sumAll - (taxes || 0)) : null)
  const unknownTypes = Array.from(new Set(items.map(i => String(i.normalType || '')).filter(t => t && !KNOWN_TYPES.has(t))))
  const m: any = {
    currency,
    // Legacy fareAccommodation / fareCleaning are the BASE amounts before adjustments (a zeroed cleaning
    // line still reads fareCleaning 125 on the legacy booking) — the folio's raw* totals are the match;
    // the line sums are a last resort and are flagged "derived" in the audit.
    fareAccommodation: pick('fareAccommodation', f.rawAccommodationFare, () => haveItems ? r2(sumBy(items, i => i.normalType === 'AF') + num(f.totalBundledFees)) : null),
    fareAccommodationAdjusted: pickDerived('fareAccommodationAdjusted', () => haveItems ? sumBy(items, i => ADJUSTED_FARE_TYPES.has(i.normalType)) : null, f.accommodationFareNet),
    fareCleaning: pick('fareCleaning', f.rawCleaningFee, () => haveItems ? sumBy(items, i => i.normalType === 'CF') : null),
    totalTaxes: taxes,
    subTotalPrice: subTotal,
    totalFees: pick('totalFees', f.totalFees, () => null),
    // Legacy hostPayout is the GUEST TOTAL (subTotalPrice + totalTaxes on 4,518 of 4,518 stored bookings,
    // every channel — it is not net of the channel fee), and money_total is built on it. The folio's
    // hostPayout may well be net of commission, so it is only the fallback; the audit compares both.
    hostPayout: (() => { if (subTotal !== null && taxes !== null) { from.hostPayout = 'derived'; return r2(subTotal + taxes) } return pick('hostPayout', f.hostPayout ?? pay.hostPayout, () => null) })(),
    hostPayoutUsd: pick('hostPayoutUsd', f.hostPayoutUsd, () => null),
    hostOriginalPayout: pick('hostOriginalPayout', f.hostOriginalPayout, () => null),
    netIncome: pick('netIncome', f.netIncome, () => null),
    commission: pick('commission', f.commission, () => null),
    commissionTax: pick('commissionTax', f.commissionTax, () => null),
    commissionIncTax: pick('commissionIncTax', f.commissionIncTax, () => null),
    // Legacy "hostServiceFee" is the CHANNEL's commission (Guesty's own sync guide files it under channel commission).
    hostServiceFee: pick('hostServiceFee', f.channelCommission, () => null),
    hostServiceFeeTax: pick('hostServiceFeeTax', f.channelCommissionTax, () => null),
    hostServiceFeeIncTax: pick('hostServiceFeeIncTax', f.channelCommissionIncTax, () => null),
    ownerRevenue: pick('ownerRevenue', f.ownerRevenue, () => null),
    guestFeeBase: pick('guestFeeBase', f.guestFeeBase, () => null),
    guestFeeVat: pick('guestFeeVat', f.guestFeeVat, () => null),
    netIncomeFormula: f.netIncomeFormula ?? null,
    commissionFormula: f.commissionFormula ?? null,
    ownerRevenueFormula: f.ownerRevenueFormula ?? null,
    invoiceItems: items,
  }
  // Stay's real commission (see pmCommission); Guesty's formula figure is kept aside for the audit.
  const formulaCommission = m.commission
  const pm = pmCommission(m, p.commission, formulaCommission)
  m.commission = pm.value
  from.commission = pm.source
  // The same figure WITHOUT anything we held: what a brand-new booking would get. The parallel run
  // compares this one too, because the held figure is just the old feed's value copied back.
  const fresh = pmCommission(m, p.commission ? { ...p.commission, prior: null } : null, formulaCommission)
  // Legacy money.totalPrice (the Botanica export's "Room Total") is everything the guest is charged.
  m.totalPrice = subTotal !== null && taxes !== null ? r2(subTotal + taxes) : null
  // Money in: only /payments knows it. Without that read the fields stay null (never 0 — a 0 balance
  // would tell the Unpaid board a booking is settled when we simply did not look).
  if (p.pay) {
    const totalPaid = pick('totalPaid', pay.totalPaid, () => null, 'payments')
    m.totalPaid = totalPaid
    m.balanceDue = pick('balanceDue', pay.balanceDue, () => (haveItems && totalPaid !== null ? r2(sumAll - totalPaid) : null), 'payments')
    m.paymentsDue = pay.paymentsDue ?? null
    m.totalRefunded = pay.totalRefunded ?? null
    m.totalPaymentFees = pay.totalPaymentFees ?? null
    m.isFullyPaid = typeof pay.isFullyPaid === 'boolean' ? pay.isFullyPaid : (m.balanceDue !== null ? m.balanceDue <= 0.005 : null)
    m.isTouchedPayments = pay.isTouchedPayments ?? null
    m.payments = listOf(pay, 'payments').map((x: any) => ({ ...x, paymentMethod: x?.paymentMethod || (x?.paymentMethodId ? { _id: x.paymentMethodId } : null) }))
  } else {
    m.totalPaid = null; m.balanceDue = null; m.isFullyPaid = null; m.payments = null
  }
  m._v3 = { from, formulaCommission, commissionFresh: fresh, ...(pm.source.startsWith('held') ? { commissionHeldFrom: p.commission?.prior?.from || 'legacy' } : {}), haveFolio: !!p.folio, haveItems, havePayments: !!p.pay, ...(unknownTypes.length ? { unknownTypes } : {}) }
  return m
}

// ─── THE WHOLE LEGACY RESERVATION, REBUILT ──────────────────────────────────────────────────────

export type ReservationParts = MoneyParts & {
  res: any                 // one /reservations-v3/search result
  guest?: any | null       // /guests/{id}
  listing?: any | null     // our guesty_listings row's raw (nickname, title, timezone, address)
}
export function legacyGuests(n: any): any {
  if (!n || typeof n !== 'object') return null
  const pick = (a: any, b: any) => (a !== undefined && a !== null ? a : b)
  const out: any = {
    numberOfAdults: pick(n.numberOfAdults, n.adults) ?? null,
    numberOfChildren: pick(n.numberOfChildren, n.children) ?? null,
    numberOfInfants: pick(n.numberOfInfants, n.infants) ?? null,
    numberOfPets: pick(n.numberOfPets, n.pets) ?? null,
  }
  out.totalNumberOfGuests = n.totalNumberOfGuests ?? (num(out.numberOfAdults) + num(out.numberOfChildren) + num(out.numberOfInfants))
  return out
}
function nightsOf(a: any, b: any): number | null {
  const x = Date.parse(String(a || '').slice(0, 10) + 'T12:00:00Z'), y = Date.parse(String(b || '').slice(0, 10) + 'T12:00:00Z')
  return Number.isFinite(x) && Number.isFinite(y) && y > x ? Math.round((y - x) / 86_400_000) : null
}
/** Offset (ms) of `tz` from UTC at instant `t`, via Intl. */
function tzOffsetMs(tz: string, t: number): number {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const v: any = {}
  for (const x of f.formatToParts(new Date(t))) v[x.type] = x.value
  return Date.UTC(+v.year, +v.month - 1, +v.day, +v.hour, +v.minute, +v.second) - Math.floor(t / 1000) * 1000
}
/**
 * v3 gives checkIn / checkOut as the LISTING'S wall-clock time (the shadow run, Dec 16: all 10 bookings in
 * America/New_York were exactly 5 hours early when read as UTC; legacy 21:00Z = 4 PM EST, v3 16:00).
 * Legacy stored the true instant. So: an explicit offset like -05:00 is trusted as-is; a bare time or one
 * ending in Z is read as local clock in the listing's time zone. With no time zone known it is left alone.
 */
export function v3LocalToUtc(v: any, tz: string | null | undefined, localDate?: string | null): string | null {
  if (v === undefined || v === null || v === '') return null
  const s = String(v)
  if (/[+-]\d\d:?\d\d$/.test(s)) { const t = Date.parse(s); return Number.isFinite(t) ? new Date(t).toISOString() : s }
  const m = s.match(/^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d))?)?/)
  if (!m || !tz) return s
  let y = +m[1], mo = +m[2], d = +m[3]
  const lm = String(localDate || '').match(/^(\d{4})-(\d\d)-(\d\d)$/)
  if (lm) { y = +lm[1]; mo = +lm[2]; d = +lm[3] }
  const wall = Date.UTC(y, mo - 1, d, +(m[4] || 0), +(m[5] || 0), +(m[6] || 0))
  try {
    let t = wall - tzOffsetMs(tz, wall)
    t = wall - tzOffsetMs(tz, t)          // second pass settles daylight-saving edges
    return new Date(t).toISOString()
  } catch { return s }
}
/** v3 channel name → the legacy integration.platform word. */
export function v3Platform(v: any): string | null {
  if (v === undefined || v === null || v === '') return null
  return String(v).toLowerCase() === 'direct' ? 'manual' : String(v)
}
/** A v3 stay in the legacy shape mapReservation (lib/guesty.ts) and every raw-> reader expect. */
export function legacyReservation(p: ReservationParts): any {
  const r = p.res || {}
  const stay0 = Array.isArray(r.stay) && r.stay.length ? r.stay[0] : {}
  const id = String(r.reservationId || r._id || r.id || '')
  const listingId = String(stay0?.listingId || r.listingId || r.unitId || '') || null
  const g = p.guest || null
  const guestId = String(r.guestId || r.bookerId || g?._id || '') || null
  const L = p.listing || null
  // Legacy spells the breakdown numberOfAdults / numberOfChildren / numberOfInfants / numberOfPets (6,616 stored
  // rows); v3 says adults / children / infants / pets. The Cloudbeds port and the Botanica export read the
  // legacy keys, so the legacy keys are what is stored. guestsCount = adults + children (legacy: 6,609 of 6,616).
  const nog = legacyGuests(stay0?.numberOfGuests ?? r.numberOfGuests ?? null)
  const gcRaw = stay0?.guestsCount ?? r.guestsCount
  const gc = typeof gcRaw === 'number' ? gcRaw : (nog ? (num(nog.numberOfAdults) + num(nog.numberOfChildren)) || null : null)
  const notes = r.notes && typeof r.notes === 'object' ? r.notes : null
  const out: any = {
    _id: id,
    accountId: r.accountId ?? null,
    status: r.status ?? null,
    source: r.source ?? null,
    confirmationCode: r.confirmationCode ?? null,
    checkIn: v3LocalToUtc(r.checkIn ?? stay0?.checkIn, L?.timezone, r.checkInDateLocalized ?? stay0?.checkInDateLocalized),
    checkOut: v3LocalToUtc(r.checkOut ?? stay0?.checkOut, L?.timezone, r.checkOutDateLocalized ?? stay0?.checkOutDateLocalized),
    checkInDateLocalized: r.checkInDateLocalized ?? stay0?.checkInDateLocalized ?? null,
    checkOutDateLocalized: r.checkOutDateLocalized ?? stay0?.checkOutDateLocalized ?? null,
    nightsCount: r.nightsCount ?? stay0?.nightsCount ?? nightsOf(r.checkInDateLocalized ?? stay0?.checkInDateLocalized, r.checkOutDateLocalized ?? stay0?.checkOutDateLocalized),
    plannedArrival: r.plannedArrival ?? stay0?.plannedArrival ?? null,
    plannedDeparture: r.plannedDeparture ?? stay0?.plannedDeparture ?? null,
    guestsCount: gc,
    numberOfGuests: nog,
    listingId,
    listing: listingId ? { _id: listingId, nickname: L?.nickname ?? null, title: L?.title ?? null, timezone: L?.timezone ?? null, address: L?.address ?? null } : null,
    guestId,
    guest: guestId ? {
      ...(g && typeof g === 'object' ? g : {}),
      _id: guestId,
      fullName: g?.fullName ?? ([g?.firstName, g?.lastName].filter(Boolean).join(' ') || null),
      firstName: g?.firstName ?? null,
      lastName: g?.lastName ?? null,
      email: g?.email ?? (Array.isArray(g?.emails) ? g.emails[0] : null) ?? null,
      phone: g?.phone ?? (Array.isArray(g?.phones) ? g.phones[0] : null) ?? null,
      ...(g?.hometown ? { hometown: g.hometown } : {}),
      ...(g?.picture ? { picture: g.picture } : {}),
    } : null,
    // v3 says 'direct' where legacy said 'manual' for every non-channel booking (shadow 12-17: 122 of 1,342,
    // all manual→direct). Legacy's word is kept so every 'manual' check downstream keeps working.
    integration: { platform: v3Platform(r.channel ?? r.source ?? null), ...(r.channelMetadata?.confirmationCode ? { confirmationCode: r.channelMetadata.confirmationCode } : {}) },
    // undefined = "search did not say": assemble() then keeps the stored fields rather than wiping them.
    customFields: Array.isArray(r.customFields) ? r.customFields : undefined,
    // Parity: the legacy feed never filled `note` (0 of 25,746 stored rows), and several screens and the
    // Botanica export would start showing it. v3's notes are kept aside under v3Notes until that is decided.
    note: r.note ?? null,
    ...(notes ? { v3Notes: notes } : {}),
    ...(Array.isArray(r.tags) ? { tags: r.tags } : {}),
    createdAt: r.createdAt ?? null,
    bookingDate: r.bookingDate ?? null,
    lastUpdatedAt: r.lastUpdatedAt ?? null,
    money: legacyMoney(p),
    _v3: { at: new Date().toISOString(), keys: Object.keys(r).sort(), rawCheckIn: r.checkIn ?? stay0?.checkIn ?? null, rawCheckOut: r.checkOut ?? stay0?.checkOut ?? null },
  }
  return out
}

// ─── THE AUDIT: legacy vs rebuilt, field by field ───────────────────────────────────────────────

/** Every field Lighthouse reads off a stored booking (from the code + PostgREST selects, 2026-12-16). */
export const AUDIT_FIELDS: string[] = [
  'status', 'source', 'confirmationCode', 'checkIn', 'checkOut', 'checkInDateLocalized', 'checkOutDateLocalized',
  'nightsCount', 'listingId', 'listing.nickname', 'guestId', 'guest.fullName', 'guest.email', 'guest.phone',
  'guestsCount', 'numberOfGuests', 'guest.firstName', 'guest.lastName', 'integration.platform', 'createdAt', 'lastUpdatedAt', 'tags', 'customFields',
  'money.currency', 'money.fareAccommodation', 'money.fareAccommodationAdjusted', 'money.fareCleaning',
  'money.totalTaxes', 'money.subTotalPrice', 'money.totalFees', 'money.hostPayout', 'money.netIncome',
  'money.commission', 'money.commissionIncTax', 'money.hostServiceFee', 'money.hostServiceFeeTax', 'money.hostServiceFeeIncTax', 'money.ownerRevenue',
  'money.totalPaid', 'money.balanceDue', 'money.isFullyPaid', 'money.invoiceItems', 'money.payments',
]
export function at(o: any, path: string): any {
  return path.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o)
}
function norm(path: string, v: any): any {
  if (v === undefined || v === null || v === '') return null
  if (path === 'money.invoiceItems') {
    return (Array.isArray(v) ? v : []).map((i: any) => `${i?.normalType || ''}|${r2(num(i?.amount ?? i?.totalPrice)).toFixed(2)}`).sort().join(',')
  }
  if (path === 'money.payments') {
    return (Array.isArray(v) ? v : []).map((x: any) => `${String(x?.status || '').toUpperCase()}|${r2(num(x?.amount)).toFixed(2)}|${x?.isSecurityDeposit ? 'dep' : ''}|${x?.isAuthorizationHold ? 'hold' : ''}|${String(x?.shouldBePaidAt || '').slice(0, 10)}`).sort().join(',')
  }
  if (path === 'customFields') {
    return (Array.isArray(v) ? v : []).map((c: any) => `${(c?.fieldId && typeof c.fieldId === 'object') ? c.fieldId._id : c?.fieldId}=${JSON.stringify(c?.value)}`).sort().join(',')
  }
  if (path === 'tags') return (Array.isArray(v) ? v : []).map(String).sort().join(',')
  if (path === 'guestsCount' && typeof v === 'object') return num(v.adults) + num(v.children)
  if (path === 'numberOfGuests') { const g = legacyGuests(v); return g ? `${num(g.numberOfAdults)}/${num(g.numberOfChildren)}/${num(g.numberOfInfants)}` : null }
  if (path === 'status' || path === 'source' || path === 'integration.platform') return String(v).toLowerCase()
  if (path === 'checkIn' || path === 'checkOut' || path === 'createdAt' || path === 'lastUpdatedAt') { const t = Date.parse(String(v)); return Number.isFinite(t) ? new Date(t).toISOString() : String(v) }
  if (path === 'guest.phone') return String(v).replace(/[^\d+]/g, '')
  if (path === 'guest.email') return String(v).trim().toLowerCase()
  if (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v))) return r2(Number(v))
  return typeof v === 'object' ? JSON.stringify(v) : String(v)
}
export type FieldDiff = { field: string; legacy: any; v3: any; source?: string }
/** Fields where the rebuilt booking differs from the legacy read. Money compares to the cent. */
export function diffReservation(legacy: any, v3: any, fields = AUDIT_FIELDS): FieldDiff[] {
  const out: FieldDiff[] = []
  for (const f of fields) {
    const a = norm(f, at(legacy, f)), b = norm(f, at(v3, f))
    if (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.015 : a === b) continue
    const key = f.startsWith('money.') ? f.slice(6) : ''
    out.push({ field: f, legacy: a, v3: b, ...(key && v3?.money?._v3?.from?.[key] ? { source: v3.money._v3.from[key] } : {}) })
  }
  return out
}
/** Roll many per-booking diffs up to "field → how many bookings differ", worst first. */
export function summarize(perBooking: { id: string; diffs: FieldDiff[] }[]): { field: string; differ: number; of: number; example?: { id: string; legacy: any; v3: any; source?: string } }[] {
  const n = perBooking.length
  const by = new Map<string, { differ: number; example?: any }>()
  for (const b of perBooking) for (const d of b.diffs) {
    const cur = by.get(d.field) || { differ: 0 }
    cur.differ++
    if (!cur.example) cur.example = { id: b.id, legacy: d.legacy, v3: d.v3, source: d.source }
    by.set(d.field, cur)
  }
  return AUDIT_FIELDS.map(f => ({ field: f, differ: by.get(f)?.differ || 0, of: n, ...(by.get(f)?.example ? { example: by.get(f)!.example } : {}) }))
    .sort((a, b) => b.differ - a.differ)
}

// ─── PAYMENTS ───────────────────────────────────────────────────────────────────────────────────

/**
 * v3 payment status → did money actually arrive? Only SUCCEEDED is money in (PENDING is "not yet charged").
 * Only a status Guesty states as a refusal is 'failed'. Anything we cannot read is 'unknown' — never
 * 'failed', because a failed order can be approved again and that would charge the card twice.
 */
export function chargeOutcome(status: any): 'paid' | 'pending' | 'failed' | 'unknown' {
  const s = String(status || '').toUpperCase()
  if (s === 'SUCCEEDED') return 'paid'
  if (s === 'PENDING' || s === 'PENDING_AUTH' || s === 'PROCESSING' || s === 'AUTHORIZATION_HOLD_SUCCEEDED') return 'pending'
  if (s === 'FAILED' || s === 'ERROR' || s === 'CANCELLED') return 'failed'
  return 'unknown'
}
/** The payment object out of a POST answer, wrapped or not. */
export function paymentOf(p: any): any {
  return (p && typeof p === 'object' && (p.payment || (p.data && !Array.isArray(p.data) ? p.data : null))) || p || {}
}
/** A payment already on the booking that matches this charge (same amount, same note, not refused) — the double-charge guard. */
export function sameChargeOnFile(payments: any[], amount: number, note: string): any | null {
  const want = Math.round(Number(amount) * 100) / 100, n = String(note || '').slice(0, 500).trim()
  // The order's own token ("Lighthouse order 1a2b3c4d") also counts, in case Guesty trims or re-encodes the note.
  const tok = (t: string) => (t.match(/Lighthouse order [0-9a-f]{6,}/i) || [''])[0].toLowerCase()
  const mine = tok(n)
  return (payments || []).find(x => {
    if (Math.abs(num(x?.amount) - want) >= 0.005 || chargeOutcome(x?.status) === 'failed') return false
    const theirs = String(x?.note || '').trim()
    return theirs === n || (!!mine && tok(theirs) === mine)
  }) || null
}
/** The legacy free-text methods our callers pass → the v3 recorded-payment enum (legacy CASH is refused there). */
export function recordedMethod(m: any): string {
  const s = String(m || 'OTHER').toUpperCase()
  const ok = ['RECORDED_CASH', 'ECHECK', 'DEBIT', 'CREDIT', 'BANK_TRANSFER', 'CREDIT_NOTE', 'VOUCHER', 'CHECK', 'OTHER']
  if (ok.includes(s)) return s
  if (s === 'CASH') return 'RECORDED_CASH'
  if (/BANK|WIRE|ZELLE|ACH/.test(s)) return 'BANK_TRANSFER'
  return 'OTHER'
}

/**
 * What a thrown v3 money write means. api() throws "Guesty <path> <status>: <body>". A refusal Guesty
 * states (4xx) or a 503 "reservation not ready" created nothing; a timeout or other 5xx might have.
 */
export function v3WriteError(msg: string, what: 'charge' | 'record'): { ok: false; status: string; error: string } {
  const m = msg.match(/Guesty \S+ (\d{3}):/)
  const code = m ? Number(m[1]) : 0
  if (code === 503) return { ok: false, status: 'FAILED', error: 'Guesty says the reservation is not ready for payments yet; nothing was ' + (what === 'charge' ? 'charged' : 'recorded') + '. Try again in a minute.' }
  if (code >= 400 && code < 500) return { ok: false, status: 'FAILED', error: msg.slice(0, 240) }
  return { ok: false, status: 'UNKNOWN', error: 'Guesty did not confirm the ' + what + ' (' + msg.slice(0, 160) + '). Check the reservation in Guesty before trying again.' }
}
// ─── WEBHOOKS ───────────────────────────────────────────────────────────────────────────────────

export const V2_RESERVATION_EVENTS = ['reservation.created.v2', 'reservation.updated.v2']
/** The booking a reservation webhook is about, in either shape (legacy carries the whole booking, v2 only `data`). */
export function webhookBooking(body: any): { reservationId: string; listingId: string; checkIn: string; checkOut: string; status: string; changedFields: string[] } {
  const d = body?.data && typeof body.data === 'object' ? body.data : {}
  const R = body?.reservation && typeof body.reservation === 'object' ? body.reservation : {}
  const s = (v: any) => (v == null ? '' : String(v))
  return {
    reservationId: s(d.reservationId || R._id || body?.reservationId),
    listingId: s(d.unitId || d.listingId || R.listingId || R.listing?._id || body?.listingId),
    checkIn: s(d.checkIn || R.checkInDateLocalized || R.checkIn).slice(0, 10),
    checkOut: s(d.checkOut || R.checkOutDateLocalized || R.checkOut).slice(0, 10),
    status: s(d.status || R.status).toLowerCase(),
    changedFields: Array.isArray(body?.meta?.changedFields) ? body.meta.changedFields.map(String) : [],
  }
}

// ─── COMPLETENESS: does v3's incremental feed see every change the legacy feed sees? ─────────────
//
// Jon 2026-12-17: "calendar synchronization is super super important". The shadow showed v3's lastUpdatedAt
// lagging the legacy one, sometimes by days. The v3 incremental sync filters on lastUpdatedAt >= since, so
// a lagging stamp means a change Lighthouse never reads. Each shadow run asks v3 for the same window the
// legacy feed just read and records every booking legacy saw that v3 did not. MATERIAL = the change moved
// something a clean, a calendar or a payout depends on (listing, dates, nights, status, guests, total).

/** The stored-row columns a change is judged on. */
export const MATERIAL_COLS = ['listing_id', 'check_in', 'check_out', 'nights', 'status', 'money_total', 'guests'] as const
/** The material fields that differ between the row we held and the row legacy just wrote. A booking we did not hold is 'new'. */
export function materialChange(old: any, neu: any): string[] {
  if (!old) return ['new']
  const out: string[] = []
  for (const k of MATERIAL_COLS) {
    const a = old[k], b = neu?.[k]
    if (k === 'money_total') { if (Math.abs(num(a) - num(b)) >= 0.015) out.push(k); continue }
    if (k === 'check_in' || k === 'check_out') { const x = Date.parse(String(a ?? '')), y = Date.parse(String(b ?? '')); if ((Number.isFinite(x) ? x : String(a ?? '')) !== (Number.isFinite(y) ? y : String(b ?? ''))) out.push(k); continue }
    if (String(a ?? '') !== String(b ?? '')) out.push(k)
  }
  return out
}
export type MissRow = { id: string; at: string; since: string; fields: string[]; state: 'pending' | 'late' | 'never' }
export type Completeness = { version: 1; from: string; runs: number; legacyChanged: number; v3Returned: number; missed: number; materialMissed: number; late: number; never: number; neverMaterial: number; misses: MissRow[]; lastAt?: string }
export const COMPLETENESS_RECHECK_MS = 30 * 60_000
/** Fold one run into the running tally. `changed` = legacy ids with their material fields ([] = only a stamp moved). */
export function foldCompleteness(cur: Completeness | null | undefined, run: { at: string; since: string; changed: Map<string, string[]>; v3Ids: Set<string> }): Completeness {
  const c: Completeness = cur && cur.version === 1 ? { ...cur, misses: [...(cur.misses || [])] } : { version: 1, from: run.at, runs: 0, legacyChanged: 0, v3Returned: 0, missed: 0, materialMissed: 0, late: 0, never: 0, neverMaterial: 0, misses: [] }
  c.runs++; c.lastAt = run.at; c.legacyChanged += run.changed.size; c.v3Returned += run.v3Ids.size
  for (const [id, fields] of Array.from(run.changed.entries())) {
    if (run.v3Ids.has(id)) continue
    c.missed++
    if (fields.length) c.materialMissed++
    if (!c.misses.some(m => m.id === id && m.state === 'pending')) c.misses.unshift({ id, at: run.at, since: run.since, fields, state: 'pending' })
  }
  c.misses = c.misses.slice(0, 60)
  return c
}
/** Pending misses old enough to ask v3 again. */
export function missesDue(c: Completeness | null | undefined, nowMs: number, max = 20): MissRow[] {
  return (c?.misses || []).filter(m => m.state === 'pending' && nowMs - Date.parse(m.at) >= COMPLETENESS_RECHECK_MS).slice(0, max)
}
/** Settle re-checked misses: v3 now stamps the booking at/after the window it was missed in = late (seen later); else never. */
export function settleMisses(c: Completeness, v3Stamp: Map<string, string | null>, checked: string[]): Completeness {
  const out: Completeness = { ...c, misses: c.misses.map(m => ({ ...m })) }
  for (const m of out.misses) {
    if (m.state !== 'pending' || !checked.includes(m.id)) continue
    const st = v3Stamp.get(m.id)
    const t = st ? Date.parse(st) : NaN
    if (Number.isFinite(t) && t >= Date.parse(m.since)) { m.state = 'late'; out.late++ }
    else { m.state = 'never'; out.never++; if (m.fields.length) out.neverMaterial++ }
  }
  return out
}

// ─── THE NIGHTLY REHEARSAL (Jon, 12-18: "Fix it") ────────────────────────────────────────────────
// Every booking in the window, rebuilt through v3 and set beside the legacy row we hold: per field, per
// channel, and the totals the screens show. Reads only; the summary lives in app_settings `guesty_v3_rehearsal`.
export const V3_REHEARSAL_KEY = 'guesty_v3_rehearsal'
const LIVE = /^(confirmed|checked_?in|checked_?out)$/i
const MONEY_TOTALS = ['fareAccommodationAdjusted', 'hostServiceFeeIncTax', 'commission', 'fareCleaning', 'totalTaxes', 'hostPayout'] as const
export type RehearsalPair = { id: string; legacy: any; v3: any }
/**
 * The screen-level check. For live bookings present both ways: money totals by check-in month (Revenue,
 * owner reports), arrivals and departures per day for the next 14 days (Today, Schedule), and the custom
 * fields v3 actually sent (door codes, welcome-call flags). Each says where old and new would differ.
 */
export function rehearsalAggregates(pairs: RehearsalPair[], today: string): {
  months: Record<string, { bookings: number; legacy: Record<string, number>; v3: Record<string, number>; differs: string[] }>
  days: Record<string, { arrLegacy: number; arrV3: number; depLegacy: number; depV3: number; unitMoved: number }>
  customFields: { sent: number; same: number; different: number; notSent: number }
} {
  const months: any = {}, days: any = {}
  const cf = { sent: 0, same: 0, different: 0, notSent: 0 }
  const end = new Date(Date.parse(today + 'T12:00:00Z') + 14 * 86_400_000).toISOString().slice(0, 10)
  const day = (k: string) => (days[k] ||= { arrLegacy: 0, arrV3: 0, depLegacy: 0, depV3: 0, unitMoved: 0 })
  const num0 = (v: any) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? 0 : Number(v))
  for (const { legacy: a, v3: b } of pairs) {
    const liveA = LIVE.test(String(a?.status || '')), liveB = LIVE.test(String(b?.status || ''))
    if (liveA || liveB) {
      const k = String(b?.checkInDateLocalized || a?.checkInDateLocalized || '').slice(0, 7)
      if (k) {
        const m = (months[k] ||= { bookings: 0, legacy: Object.fromEntries(MONEY_TOTALS.map(f => [f, 0])), v3: Object.fromEntries(MONEY_TOTALS.map(f => [f, 0])), differs: [] })
        m.bookings++
        for (const f of MONEY_TOTALS) { if (liveA) m.legacy[f] = r2(m.legacy[f] + num0(a?.money?.[f])); if (liveB) m.v3[f] = r2(m.v3[f] + num0(b?.money?.[f])) }
      }
    }
    const ai = String(a?.checkInDateLocalized || '').slice(0, 10), bi = String(b?.checkInDateLocalized || '').slice(0, 10)
    const ao = String(a?.checkOutDateLocalized || '').slice(0, 10), bo = String(b?.checkOutDateLocalized || '').slice(0, 10)
    if (liveA && ai >= today && ai < end) day(ai).arrLegacy++
    if (liveB && bi >= today && bi < end) day(bi).arrV3++
    if (liveA && ao >= today && ao < end) day(ao).depLegacy++
    if (liveB && bo >= today && bo < end) day(bo).depV3++
    if (liveA && liveB && ai >= today && ai < end && String(a?.listingId || '') !== String(b?.listingId || '')) day(ai).unitMoved++
    const carried = Array.isArray(b?._v3?.carried) && b._v3.carried.includes('customFields')
    if (carried) cf.notSent++
    else {
      cf.sent++
      const fid = (f: any) => { const v = f?.fieldId ?? f?._id ?? ''; return String(v && typeof v === 'object' ? (v._id ?? v.id ?? '') : v) }
      const key = (x: any) => JSON.stringify((Array.isArray(x) ? x : []).map((f: any) => [fid(f), f?.value ?? null]).sort())
      if (key(a?.customFields) === key(b?.customFields)) cf.same++; else cf.different++
    }
  }
  for (const m of Object.values(months) as any[]) for (const f of MONEY_TOTALS) if (Math.abs(m.legacy[f] - m.v3[f]) >= 0.5) m.differs.push(f)
  return { months, days, customFields: cf }
}
