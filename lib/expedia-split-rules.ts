// THE EXPEDIA FEE SPLIT — the rules, pure, so plain node can test them (lib/__tests__/expedia-split.test.mjs).
// The reading, the Guesty writes and the log are lib/expedia-split.ts; the page is /owner-audit/expedia-split.
//
// Jon, 2026-12-16: "Build the Expedia fee split into Lighthouse, then let's test and audit."
//
// WHAT IT REPLACES. Expedia sends one "Service" line (normalType AFE, secondIdentifier SERVICE) that
// lumps the cleaning fee and our revenue fee together. The accounting team splits it by hand in Guesty.
// The procedure Jon and Bernadette confirmed on EXP-2617813419-XT4WV (PT 205 Studio, paid $314.13):
//   1. Only bookings that are already PAID (fully paid, balance 0), from Expedia, with a Service line
//      above $0 and no Revenue Fee / Cleaning fee line yet.
//   2. Add "Revenue Fee" (see NET, NOT GROSS below: Service - the whole-dollar cleaning fee), realized on the check-in date.
//   3. Add "Cleaning fee", realized on the check-in date (one date, not spread by night). Jon, 2026-12-16: "Start
//      with the RMV (Revenue Fee), and then the rest should be the cleaning fee": Cleaning fee = Service - Revenue
//      Fee, from the live booking, so the fee lines net to the Service exactly and only the taxes can need a plug.
//      The cleaning-fee table and the listing's own Guesty fee are only a check now: a remainder more than $10 from
//      both is flagged on the row, never blocked. Only a remainder of $0 or less blocks. (On XT4WV the remainder
//      is 132.90 - 3.63 = 129.27, where Bernadette entered the table's $130; the $0.73 lands on the Tourism Tax.)
//   4. Set Service to 0 (adjust it by -Service, on the check-in date).
//   5. Remove the first set of Tourism Tax / Florida State Tax.
//   6. Put whatever is left over on the second Tourism Tax, so the folio total equals what the guest
//      paid and the balance stays 0.
//
// HOW GUESTY SHOWS STEPS 5 AND 6 (read off XT4WV's folio, before vs after, 2026-12-16):
//   before  AF 139.52 | Host channel Fee -36.27 | Service 132.90 | Markup 41.85 | TT 16.68 | CT 19.45   = 314.13
//   after   AF 139.52 | Host channel Fee -36.27 | Service 0 | Markup 41.85 | Revenue Fee 3.63 | Cleaning fee 130
//           | TT 33.22 (CHANNEL) | CT 19.45 (CHANNEL) | TT -7.97 (AUTOMATIC) | CT -9.30 (AUTOMATIC)        = 314.13
//   The folio taxes per line item. Moving Service, Revenue Fee and Cleaning fee makes Guesty add one
//   AUTOMATIC line per tax: the tax on each moved line, rounded per line, summed (TT: -7.97 + 0.22 + 7.80
//   = 0.05; CT: -9.30 + 0.25 + 9.10 = 0.05; the folio keeps that 0.05 as the line's baseAmount).
//   Step 5 ("the first set") is that AUTOMATIC set: each is adjusted to minus the tax Guesty put on the
//   Service line (TT -7.97 = -6% x 132.90, CT -9.30 = -7% x 132.90), i.e. the tax on the new lines is
//   taken out and only the reversal of the Service's tax stays. Step 6 ("the second Tourism Tax") is
//   Expedia's own CHANNEL Tourism Tax line (internalIndex 1 on the folio): 16.68 + 16.54 = 33.22.
//   The channel Florida State Tax is not touched.
//   Older splits (most of the 2,300 before 2026-12-16) zeroed the AUTOMATIC lines instead and plugged
//   the channel TT by a few cents; `autoTax: 'zero'` in settings does that. The audit accepts both.
//
// THE PLUG. The difference put on the channel Tourism Tax. It must bring the folio to exactly the amount
// paid; above `plugMax` (default $25) the booking is not split here: a person looks at it.
//
// NET, NOT GROSS (Jon, 2026-12-23: "moving forward let's calculate it on the net"). Penny's check of 786 Expedia
// stays: Service - 2% x (Accommodation fare + Markup + Host channel Fee, which is negative) lands on a whole-dollar
// cleaning fee to the cent on 765 of them; on the gross, none do. So:
//   Cleaning fee = Service - 2% x net, ROUNDED TO THE WHOLE DOLLAR; Revenue Fee = Service - Cleaning fee.
// The fee lines still net to the Service exactly. Guesty's automatic tax lines go to $0 (autoTax 'zero', the
// default now), so Expedia's own tax lines keep Expedia's amounts. A Service too small to hold a clean (the
// December Elser stays at about $18) is refused: a person decides.
// REPAIR (same day): planRepair() takes a folio that is ALREADY split (by anyone, on the old gross rule) to the
// net rule: the two fee lines are adjusted, the automatic tax lines go to $0 and the Expedia Tourism Tax goes
// back to what makes the folio equal what was paid. Dry run first; nothing writes without a person's click.
import { isExpedia } from './expedia-watch-rules'

export const SPLIT_SETTINGS_KEY = 'expedia_split'
export const SPLIT_LOG_KEY = 'expedia_split_log'
export const LOG_MAX = 2000
export const PLUG_MAX_DEFAULT = 25
export const REVENUE_PCT_DEFAULT = 2
/** Revenue Fee within this of the net rule passes the audit. */
export const AUDIT_REV_TOL = 0.02
export const REV_TITLE = 'Revenue Fee'
export const CF_TITLE = 'Cleaning fee'
/** Below this the Service cannot hold a clean (December Elser stays carried about $18): refused, a person decides. */
export const MIN_CLEANING = 40
/** The net rule lands within cents of a whole dollar; further than this is flagged on the plan (never blocked). */
export const WHOLE_TOL = 0.05

export type AutoTaxRule = 'reverse-service' | 'zero'
/** 'adjust': adjust the existing tax lines (Bernadette's way). 'add-line': add a manual tax line per tax instead. */
export type TaxMethod = 'adjust' | 'add-line'
export type SplitSettings = {
  /** Unit type key (building|bedrooms, see typeKey) → the Expedia cleaning fee. */
  cleaning: Record<string, number>
  plugMax: number
  revenuePct: number
  autoTax: AutoTaxRule
  taxMethod: TaxMethod
  /** BOOKING FEE (Bernadette 12-30, Jon 12-30 "split out as a resort fee"): for the listed buildings, when the cleaning
   *  remainder equals a tier's `when`, it is written as that tier's cleaning plus a separate fee line (Elser $158 =
   *  $140 cleaning + $18 Elser booking fee). Off (null) unless set: the fee type and the tiers are a person's call. */
  bookingFee: BookingFee | null
}
export type BookingFee = { buildings: string[]; title: string; normalType: string; secondIdentifier: string | null; tiers: { when: number; cleaning: number; fee: number }[] }
/** Park Towers, from Jon (2026-12-16): Studio $130, 1BR $150. Everything else waits for a person to set it.
 *  Keys use the building as Lighthouse rolls it up (lib/segments buildingOf: "PT 205 - Studio" → "Park Towers"). */
export const DEFAULT_CLEANING: Record<string, number> = { 'Park Towers|0': 130, 'Park Towers|1': 150 }

const str = (v: any) => (v == null ? '' : String(v)).trim()
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
/** Cents, half away from zero, with the float noise taken out first (6% of 132.90 = 7.974 → 7.97). */
export function cents(x: number): number {
  const v = Math.round(Math.abs(x) * 1e6) / 1e6
  return (x < 0 ? -1 : 1) * Math.round(v * 100 + 1e-9) / 100
}
const same = (a: number, b: number, tol = 0.005) => Math.abs(a - b) < tol

/** The unit type a cleaning fee belongs to: the building as Lighthouse rolls it up, and the bedroom count (0 = studio). */
export function typeKey(building: string, bedrooms: number | null | undefined): string {
  return str(building) + '|' + (bedrooms == null || !Number.isFinite(Number(bedrooms)) ? '?' : Math.max(0, Math.round(Number(bedrooms))))
}
export function typeLabel(key: string): string {
  const [b, n] = key.split('|')
  return b + ' ' + (n === '0' ? 'Studio' : n === '?' ? '(bedrooms unknown)' : n + 'BR')
}

export function cleanSettings(v: any): SplitSettings {
  const o = v && typeof v === 'object' ? v : {}
  const cleaning: Record<string, number> = {}
  const src = o.cleaning && typeof o.cleaning === 'object' ? o.cleaning : DEFAULT_CLEANING
  for (const k of Object.keys(src)) {
    const n = Number(src[k])
    if (/^.+\|(\d+|\?)$/.test(k) && Number.isFinite(n) && n > 0 && n < 2000) cleaning[k] = cents(n)
  }
  const plugMax = Number(o.plugMax)
  const revenuePct = Number(o.revenuePct)
  return {
    cleaning,
    plugMax: Number.isFinite(plugMax) && plugMax >= 0 && plugMax <= 500 ? plugMax : PLUG_MAX_DEFAULT,
    revenuePct: Number.isFinite(revenuePct) && revenuePct > 0 && revenuePct <= 20 ? revenuePct : REVENUE_PCT_DEFAULT,
    // 'zero' by default since 2026-12-23 (net rule): Expedia's own tax lines keep Expedia's amounts.
    autoTax: o.autoTax === 'reverse-service' ? 'reverse-service' : 'zero',
    taxMethod: o.taxMethod === 'add-line' ? 'add-line' : 'adjust',
    bookingFee: cleanBookingFee(o.bookingFee),
  }
}
/** The booking-fee setting, or null when anything in it is off (then the split stays two lines). */
export function cleanBookingFee(v: any): BookingFee | null {
  if (!v || typeof v !== 'object') return null
  const buildings = (Array.isArray(v.buildings) ? v.buildings : []).map(str).filter(Boolean)
  const title = str(v.title), normalType = str(v.normalType).toUpperCase(), secondIdentifier = str(v.secondIdentifier).toUpperCase() || null
  if (!buildings.length || !title || title.length > 60 || /[<>]/.test(title) || /^(revenue\s*fee|cleaning\s*fee|service)$/i.test(title)) return null
  if (!/^[A-Z_]{2,30}$/.test(normalType) || TAX_TYPES.indexOf(normalType) >= 0 || ['AF', 'CF', 'PCM', 'MAR'].indexOf(normalType) >= 0) return null
  if (secondIdentifier && (!/^[A-Z_]{2,40}$/.test(secondIdentifier) || ['SERVICE', 'GUEST_SERVICE'].indexOf(secondIdentifier) >= 0)) return null
  const tiers: BookingFee['tiers'] = []
  for (const t of Array.isArray(v.tiers) ? v.tiers : []) {
    const when = Number(t?.when), cleaning = Number(t?.cleaning), fee = Number(t?.fee)
    if (![when, cleaning, fee].every(n => Number.isFinite(n) && n > 0 && n < 2000)) return null
    if (!same(cents(cleaning + fee), cents(when)) || cleaning < MIN_CLEANING) return null
    if (tiers.some(x => same(x.when, when))) return null
    tiers.push({ when: cents(when), cleaning: cents(cleaning), fee: cents(fee) })
  }
  return tiers.length ? { buildings, title, normalType, secondIdentifier, tiers } : null
}
/** The tier that applies to this booking, if any. */
export function bookingFeeTier(bf: BookingFee | null, building: string, cleaning: number): BookingFee['tiers'][number] | null {
  if (!bf || !bf.buildings.some(b => b.toLowerCase() === str(building).toLowerCase())) return null
  return bf.tiers.find(t => same(t.when, cleaning)) || null
}

// ─── THE FOLIO ──────────────────────────────────────────────────────────────────────────────────

export type Line = {
  id: string
  title: string
  normalType: string
  secondIdentifier: string | null
  origin: string            // CHANNEL | AUTOMATIC | MANUAL | ''
  amount: number
  isTax: boolean
}
export function lineOf(x: any): Line {
  const normalType = str(x?.normalType).toUpperCase()
  return {
    id: str(x?._id || x?.id),
    title: str(x?.title || x?.name),
    normalType,
    secondIdentifier: str(x?.secondIdentifier).toUpperCase() || null,
    origin: str(x?.origin).toUpperCase(),
    amount: cents(num(x?.amount ?? x?.totalPrice)),
    isTax: x?.isTax === true || str(x?.type).toUpperCase() === 'TAX' || TAX_TYPES.indexOf(normalType) >= 0,
  }
}
export const TAX_TYPES = ['TT', 'CT', 'LT', 'ST', 'TAX', 'TRT', 'VAT', 'GST', 'COT', 'OCT', 'TOT', 'HSHAT', 'HST', 'MAT']
export const folioTotal = (lines: Line[]) => cents(lines.reduce((t, l) => t + l.amount, 0))
const isService = (l: Line) => !l.isTax && l.normalType === 'AFE' && (l.secondIdentifier === 'SERVICE' || (!l.secondIdentifier && /^service$/i.test(l.title)))
const isRevFee = (l: Line) => !l.isTax && /^revenue\s*fee$/i.test(l.title)
const isHostFee = (l: Line) => !l.isTax && (l.normalType === 'PCM' || /^host\s*channel\s*fee$/i.test(l.title))
const isCleaning = (l: Line) => !l.isTax && (l.normalType === 'CF' || /^cleaning\s*fee$/i.test(l.title))
/** The net the Revenue Fee is taken on: Accommodation fare + Markup + Host channel Fee (negative). */
export function netOf(lines: Line[]): { fare: number; markup: number; hostFee: number; net: number } {
  const sum = (f: (l: Line) => boolean) => cents(lines.filter(l => !l.isTax && f(l)).reduce((t, l) => t + l.amount, 0))
  const fare = sum(l => l.normalType === 'AF'), markup = sum(l => l.normalType === 'MAR'), hostFee = sum(isHostFee)
  return { fare, markup, hostFee, net: cents(fare + markup + hostFee) }
}
/** The net rule: cleaning = Service - pct x net to the whole dollar; Revenue Fee = Service - cleaning. */
export function netSplit(service: number, net: number, pct: number): { cleaning: number; revenueFee: number; exact: number; off: number } {
  const exact = cents(service - (pct / 100) * net)
  const cleaning = Math.round(exact)
  return { cleaning, revenueFee: cents(service - cleaning), exact, off: cents(Math.abs(exact - cleaning)) }
}

/** The fee code a tax's appliedOnFees names a line by: AF / CF, or the AFE's own fee type. */
const feeCode = (normalType: string, second: string | null) => normalType === 'AFE' ? (second || '') : normalType

/** A tax from the booking's settings snapshot. */
export type TaxRule = { name: string; normalType: string; pct: number | null; inclusive: boolean; all: boolean; on: string[] }
const TAX_NORMAL: Record<string, string> = { TOURISM_TAX: 'TT', CITY_TAX: 'CT', LOCAL_TAX: 'LT', STATE_TAX: 'ST', VAT: 'VAT', GOODS_AND_SERVICES_TAX: 'GST', GST: 'GST', OCCUPANCY_TAX: 'TOT', TRANSIENT_OCCUPANCY_TAX: 'TOT', HST: 'HST' }
export function taxRules(snapshot: any): TaxRule[] {
  const arr = Array.isArray(snapshot?.taxes) ? snapshot.taxes : []
  return arr.map((t: any) => ({
    name: str(t?.name),
    normalType: TAX_NORMAL[str(t?.type).toUpperCase()] || str(t?.type).toUpperCase(),
    pct: str(t?.units).toUpperCase() === 'PERCENTAGE' && Number.isFinite(Number(t?.amount)) ? Number(t.amount) : null,
    inclusive: t?.isInclusive === true,
    all: t?.appliedToAllFees === true,
    on: Array.isArray(t?.appliedOnFees) ? t.appliedOnFees.map((x: any) => str(x).toUpperCase()) : [],
  }))
}
const applies = (t: TaxRule, code: string) => t.all || t.on.indexOf(code) >= 0
/** Guesty's per-line tax: rounded per line. */
const taxOn = (t: TaxRule, amount: number) => cents(((t.pct || 0) / 100) * amount)

// ─── THE PLAN ───────────────────────────────────────────────────────────────────────────────────

export type SplitInput = {
  id: string
  code: string
  source: string
  status: string
  checkIn: string           // YYYY-MM-DD, the listing's local check-in date
  building: string
  bedrooms: number | null
  money: any                // the reservation's money: invoiceItems, totalPaid, balanceDue, isFullyPaid, settingsSnapshot
  /** The listing's own cleaning fee in Guesty (prices.cleaningFee), read live at split time. Shown beside the remainder only. */
  guestyCleaningFee?: number | null
}
export type RefusalCode = 'small_service' | 'not_split' | 'nothing_to_fix' | 'not_expedia' | 'not_confirmed' | 'not_paid' | 'no_service' | 'already_split' | 'touched' | 'no_remainder' | 'tax_setup' | 'no_tt' | 'big_plug' | 'mismatch'
export type Refusal = { ok: false; code: RefusalCode; reason: string }

/** One Guesty call. `body` is sent as is; a 'tax' op's body is filled in at run time against the live line. */
export type Op =
  | { step: number; kind: 'add'; label: string; path: string; body: any }
  | { step: number; kind: 'adjust'; label: string; path: string; body: any; lineId: string }
  | { step: number; kind: 'tax'; label: string; path: string; tax: string; target: 'auto' | 'channel' | 'add'; delta: number; final: number }

export type ExpectedLine = { title: string; normalType: string; secondIdentifier: string | null; origin: string; before: number | null; after: number }
export type Plan = {
  ok: true
  id: string; code: string; checkIn: string; unitType: string
  service: number; fare: number; markup: number; hostFee: number; net: number; revenueFee: number; cleaning: number
  /** The booking-fee line (0 = none): cleaning already excludes it. */
  bookingFee: number; bookingFeeTitle: string | null
  /** The sanity check on the cleaning fee (the remainder): the table's value, the listing's Guesty fee, and a flag
   *  when the remainder is more than CHECK_TOL away from both (flagged, never blocked). */
  check: { table: number | null; guesty: number | null; flag: string | null }
  /** What Guesty will put on its AUTOMATIC tax lines when the fees move, by tax name. */
  autoPredicted: Record<string, number>
  /** What those lines end at after step 5. */
  autoFinal: Record<string, number>
  plug: number
  totalPaid: number
  expectedTotal: number
  before: ExpectedLine[]
  after: ExpectedLine[]
  ops: Op[]
  /** Changes when anything the plan rests on changes: the page sends it back, the server refuses on a mismatch. */
  fingerprint: string
}

/** Flag (never block) a remainder more than this far from both the table and the listing's Guesty cleaning fee. */
export const CHECK_TOL = 10
export function cleaningCheck(remainder: number, table: number | null, guesty: number | null): { table: number | null; guesty: number | null; flag: string | null } {
  const refs = [table, guesty].filter((x): x is number => x != null && x > 0)
  const far = (x: number) => Math.abs(remainder - x) > CHECK_TOL + 1e-9
  const flag = !refs.length ? 'no table or Guesty cleaning fee to compare with'
    : refs.every(far) ? 'cleaning fee $' + remainder.toFixed(2) + ' is more than $' + CHECK_TOL + ' from ' + [table != null ? 'the table ($' + table.toFixed(2) + ')' : '', guesty != null ? 'Guesty ($' + guesty.toFixed(2) + ')' : ''].filter(Boolean).join(' and ')
    : null
  return { table, guesty, flag }
}

const ADD_PATH = (id: string) => '/invoice-items/reservation/' + id
const ADJ_PATH = '/price-adjustments/manual-total-amount'

export function isPaid(money: any): boolean {
  const items = (Array.isArray(money?.invoiceItems) ? money.invoiceItems : []).map(lineOf)
  const total = folioTotal(items)
  const paid = cents(num(money?.totalPaid))
  return money?.isFullyPaid === true && paid >= total - 0.005 && same(num(money?.balanceDue), 0) && paid > 0
}

/** Is the split already on this folio (any Revenue Fee or Cleaning fee line, at any amount)? */
export function isSplit(items: any[]): boolean {
  const ls: Line[] = (Array.isArray(items) ? items : []).map(lineOf)
  return ls.some(l => isRevFee(l) || isCleaning(l))
}

function fp(parts: any): string {
  // A short stable hash (FNV-1a) of the plan's inputs and outputs.
  const s = JSON.stringify(parts)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(16).padStart(8, '0')
}

export function planSplit(r: SplitInput, s: SplitSettings): Plan | Refusal {
  const no = (code: RefusalCode, reason: string): Refusal => ({ ok: false, code, reason })
  if (!isExpedia(r.source)) return no('not_expedia', 'not an Expedia booking (source ' + (r.source || 'none') + ')')
  if (['confirmed', 'checked_in', 'checked_out', 'closed'].indexOf(str(r.status).toLowerCase()) < 0) return no('not_confirmed', 'booking is ' + (r.status || 'of no status'))
  const m = r.money || {}
  const raw: any[] = Array.isArray(m.invoiceItems) ? m.invoiceItems : []
  const lines: Line[] = raw.map(lineOf)
  if (isSplit(raw)) return no('already_split', 'already split (a Revenue Fee or Cleaning fee line is on the folio)')
  const svc = lines.filter(isService)
  if (svc.length !== 1 || svc[0].amount <= 0) return no('no_service', svc.length > 1 ? 'more than one Service line' : svc.length ? 'Service is already $0' : 'no Service line to split')
  if (!isPaid(m)) return no('not_paid', 'not fully paid (paid ' + cents(num(m.totalPaid)).toFixed(2) + ' of ' + folioTotal(lines).toFixed(2) + ', balance ' + cents(num(m.balanceDue)).toFixed(2) + ')')
  if (lines.some(l => l.isTax && l.origin === 'AUTOMATIC'))
    return no('touched', 'the folio already has automatic tax lines from an earlier change; split it in Guesty')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.checkIn)) return no('mismatch', 'no check-in date')
  const unitType = typeKey(r.building, r.bedrooms)

  const service = svc[0].amount
  // THE NET RULE (Jon, 2026-12-23: "moving forward let's calculate it on the net"). The Revenue Fee is 2% of what
  // Expedia actually pays for the room: Accommodation fare + Markup + Host channel Fee (negative). The cleaning fee
  // is the rest of the Service to the whole dollar, and the Revenue Fee takes the cents, so the fee lines still net
  // to the Service exactly; only taxes can need a plug.
  const { fare, markup, hostFee, net } = netOf(lines)
  if (!(net > 0)) return no('mismatch', 'no accommodation fare to take the Revenue Fee from')
  const ns = netSplit(service, net, s.revenuePct)
  const revenueFee = ns.revenueFee
  // Elser (Bernadette 12-30): the $158 remainder is $140 cleaning + the $18 booking fee on its own line.
  const tier = bookingFeeTier(s.bookingFee, r.building, ns.cleaning)
  const bf = tier && s.bookingFee ? s.bookingFee : null
  const fee = tier ? tier.fee : 0
  const cleaning = tier ? tier.cleaning : ns.cleaning
  if (!(revenueFee > 0)) return no('no_remainder', 'the Service ($' + service.toFixed(2) + ') does not hold a Revenue Fee on the net ($' + net.toFixed(2) + ')')
  if (cleaning < MIN_CLEANING) return no('small_service', 'the Service ($' + service.toFixed(2) + ') is too small to hold a clean: after 2% of the net it leaves $' + Math.max(0, cleaning).toFixed(2) + '; a person decides')
  const check = cleaningCheck(cleaning, s.cleaning[unitType] ?? null, r.guestyCleaningFee ?? null)
  if (bf && lines.some(l => !l.isTax && l.title.toLowerCase() === bf.title.toLowerCase())) return no('already_split', 'the folio already has a ' + bf.title + ' line')

  // The taxes Guesty will move. Every tax that touches Service, the Revenue Fee or the Cleaning fee must be a
  // plain exclusive percentage, or the arithmetic below is not Guesty's.
  const rules = taxRules(m.settingsSnapshot)
  const moved: { code: string; amount: number }[] = [{ code: 'SERVICE', amount: -service }, { code: 'GUEST_SERVICE', amount: revenueFee }, { code: 'CF', amount: cleaning }, ...(bf ? [{ code: feeCode(bf.normalType, bf.secondIdentifier), amount: fee }] : [])]
  const hit = rules.filter(t => moved.some(x => applies(t, x.code)))
  for (const t of hit) if (t.pct == null || t.inclusive) return no('tax_setup', 'tax "' + t.name + '" is not a plain exclusive percentage; split it in Guesty')
  const autoPredicted: Record<string, number> = {}
  const autoFinal: Record<string, number> = {}
  for (const t of hit) {
    autoPredicted[t.name] = cents(moved.reduce((sum, x) => sum + (applies(t, x.code) ? taxOn(t, x.amount) : 0), 0))
    autoFinal[t.name] = s.autoTax === 'zero' ? 0 : (applies(t, 'SERVICE') ? taxOn(t, -service) : 0)
  }
  // Every tax that moves needs its own line on the folio already (the channel line), so the after-picture is Guesty's.
  for (const t of hit) if (!lines.some(l => l.isTax && l.origin === 'CHANNEL' && (l.title.toLowerCase() === t.name.toLowerCase() || l.normalType === t.normalType)))
    return no('tax_setup', 'tax "' + t.name + '" has no line on this folio; split it in Guesty')

  const tt = lines.filter(l => l.isTax && l.origin === 'CHANNEL' && l.normalType === 'TT')
  if (tt.length !== 1) return no('no_tt', tt.length ? 'more than one Expedia Tourism Tax line' : 'no Expedia Tourism Tax line to carry the difference')

  const totalPaid = cents(num(m.totalPaid))
  const nonTaxAfter = cents(lines.filter(l => !l.isTax).reduce((t, l) => t + (isService(l) ? 0 : l.amount), 0) + revenueFee + cleaning + fee)
  const taxesBefore = cents(lines.filter(l => l.isTax).reduce((t, l) => t + l.amount, 0))
  const autoSum = cents(Object.keys(autoFinal).reduce((t, k) => t + autoFinal[k], 0))
  const plug = cents(totalPaid - (nonTaxAfter + taxesBefore + autoSum))
  if (Math.abs(plug) > s.plugMax + 1e-9) return no('big_plug', 'the difference to put on the Tourism Tax is $' + plug.toFixed(2) + ', over the $' + s.plugMax.toFixed(2) + ' limit; a person should look')

  // The picture before and after, in the folio's own order: fees, then the new fees, then taxes, then Guesty's automatic taxes.
  const row = (l: Line, after: number): ExpectedLine => ({ title: l.title, normalType: l.normalType, secondIdentifier: l.secondIdentifier, origin: l.origin, before: l.amount, after })
  const before = lines.map(l => row(l, l.amount))
  const after: ExpectedLine[] = []
  for (const l of lines) if (!l.isTax) after.push(row(l, isService(l) ? 0 : l.amount))
  after.push({ title: REV_TITLE, normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE', origin: 'MANUAL', before: null, after: revenueFee })
  after.push({ title: CF_TITLE, normalType: 'CF', secondIdentifier: null, origin: 'MANUAL', before: null, after: cleaning })
  if (bf) after.push({ title: bf.title, normalType: bf.normalType, secondIdentifier: bf.secondIdentifier, origin: 'MANUAL', before: null, after: fee })
  const ruleFor = (l: Line) => hit.find(t => t.name.toLowerCase() === l.title.toLowerCase()) || hit.find(t => t.normalType === l.normalType) || null
  for (const l of lines) if (l.isTax) after.push(row(l, l === tt[0] && s.taxMethod === 'adjust' ? cents(l.amount + plug) : l.amount))
  for (const t of hit) {
    const ch = lines.find(l => l.isTax && l.origin === 'CHANNEL' && ruleFor(l) === t)!
    if (s.taxMethod === 'adjust') {
      after.push({ title: t.name, normalType: ch.normalType, secondIdentifier: null, origin: 'AUTOMATIC', before: null, after: autoFinal[t.name] })
    } else {
      after.push({ title: t.name, normalType: ch.normalType, secondIdentifier: null, origin: 'AUTOMATIC', before: null, after: autoPredicted[t.name] })
      const extra = cents(autoFinal[t.name] - autoPredicted[t.name] + (ch === tt[0] ? plug : 0))
      if (!same(extra, 0)) after.push({ title: t.name, normalType: ch.normalType, secondIdentifier: null, origin: 'MANUAL', before: null, after: extra })
    }
  }
  const expectedTotal = cents(after.reduce((t, l) => t + l.after, 0))
  if (!same(expectedTotal, totalPaid)) return no('mismatch', 'the folio after would be $' + expectedTotal.toFixed(2) + ', not the $' + totalPaid.toFixed(2) + ' paid')

  const realize = [{ date: r.checkIn }]
  const ops: Op[] = [
    { step: 2, kind: 'add', label: 'Add Revenue Fee $' + revenueFee.toFixed(2), path: ADD_PATH(r.id),
      body: { title: REV_TITLE, normalType: 'AFE', secondIdentifier: 'GUEST_SERVICE', amount: revenueFee, description: REV_TITLE, realizationDates: realize } },
    { step: 3, kind: 'add', label: 'Add Cleaning fee $' + cleaning.toFixed(2), path: ADD_PATH(r.id),
      body: { title: CF_TITLE, normalType: 'CF', amount: cleaning, description: CF_TITLE, realizationDates: realize } },
    ...(bf ? [{ step: 3, kind: 'add' as const, label: 'Add ' + bf.title + ' $' + fee.toFixed(2), path: ADD_PATH(r.id),
      body: { title: bf.title, normalType: bf.normalType, ...(bf.secondIdentifier ? { secondIdentifier: bf.secondIdentifier } : {}), amount: fee, description: bf.title, realizationDates: realize } }] : []),
    { step: 4, kind: 'adjust', label: 'Set Service to $0 (adjust by -$' + service.toFixed(2) + ')', path: ADJ_PATH, lineId: svc[0].id,
      body: { reservationId: r.id, priceAdjustments: [{ normalType: 'AFE', secondIdentifier: 'SERVICE', amount: -service, description: 'Expedia fee split: Service moved to Cleaning fee and Revenue Fee', realizationDates: realize, ...(svc[0].id ? { parentInvoiceItemId: svc[0].id } : {}) }] } },
  ]
  for (const t of hit) {
    const ch = lines.find(l => l.isTax && l.origin === 'CHANNEL' && ruleFor(l) === t)!
    const delta = cents(autoFinal[t.name] - autoPredicted[t.name] + (s.taxMethod === 'add-line' && ch === tt[0] ? plug : 0))
    if (s.taxMethod === 'adjust') {
      if (!same(delta, 0)) ops.push({ step: 5, kind: 'tax', label: 'Remove the first ' + t.name + ': automatic line to $' + autoFinal[t.name].toFixed(2), path: ADJ_PATH, tax: t.name, target: 'auto', delta, final: autoFinal[t.name] })
    } else if (!same(delta, 0)) {
      ops.push({ step: ch === tt[0] ? 6 : 5, kind: 'tax', label: 'Add a manual ' + t.name + ' line of $' + delta.toFixed(2), path: ADD_PATH(r.id), tax: t.name, target: 'add', delta, final: delta })
    }
  }
  if (s.taxMethod === 'adjust' && !same(plug, 0)) ops.push({ step: 6, kind: 'tax', label: 'Put $' + plug.toFixed(2) + ' on the Expedia Tourism Tax (to $' + cents(tt[0].amount + plug).toFixed(2) + ')', path: ADJ_PATH, tax: tt[0].title, target: 'channel', delta: plug, final: cents(tt[0].amount + plug) })

  return {
    ok: true, id: r.id, code: r.code, checkIn: r.checkIn, unitType,
    service, fare, markup, hostFee, net, revenueFee, cleaning, bookingFee: fee, bookingFeeTitle: bf ? bf.title : null, check, autoPredicted, autoFinal, plug, totalPaid, expectedTotal,
    before, after, ops,
    fingerprint: fp([r.id, r.checkIn, lines.map(l => [l.title.toLowerCase(), l.normalType, l.secondIdentifier, l.origin, l.amount]), totalPaid, cents(num(m.balanceDue)), s.revenuePct, s.plugMax, s.autoTax, s.taxMethod, ops.map(o => [o.kind, o.label])]),
  }
}

// ─── RUN TIME: THE TAX STEPS AGAINST THE LIVE FOLIO ─────────────────────────────────────────────

/**
 * The tax step's Guesty body, built against the folio as it reads AFTER steps 2-4. 'auto' adjusts Guesty's
 * AUTOMATIC line for that tax to the plan's final value (whatever Guesty actually computed); 'channel' moves
 * the Expedia Tourism Tax by the plug; 'add' posts a manual tax line. Returns an error string when the line
 * is not on the folio the way the plan expects.
 */
export function taxBody(op: Extract<Op, { kind: 'tax' }>, reservationId: string, checkIn: string, liveItems: any[]): { body: any; amount: number; lineId: string | null } | { error: string } {
  const lines: Line[] = (Array.isArray(liveItems) ? liveItems : []).map(lineOf)
  const realize = [{ date: checkIn }]
  const name = op.tax.toLowerCase()
  if (op.target === 'add') {
    const ch = lines.find(l => l.isTax && l.origin === 'CHANNEL' && l.title.toLowerCase() === name)
    if (!ch) return { error: 'no ' + op.tax + ' line on the folio' }
    return { body: { title: op.tax, normalType: ch.normalType, amount: op.delta, description: 'Expedia fee split', realizationDates: realize }, amount: op.delta, lineId: null }
  }
  const origin = op.target === 'auto' ? 'AUTOMATIC' : 'CHANNEL'
  let hits = lines.filter(l => l.isTax && l.origin === origin && l.title.toLowerCase() === name)
  // Guesty adds an automatic line only when the tax on the moved lines is not $0 (with the remainder rule it can
  // net to $0). Then the same amount goes on that tax's own channel line: the money per tax is the same.
  let onChannel = false
  if (op.target === 'auto' && !hits.length) { hits = lines.filter(l => l.isTax && l.origin === 'CHANNEL' && l.title.toLowerCase() === name); onChannel = true }
  if (hits.length !== 1) return { error: (hits.length ? 'more than one ' : 'no ') + origin.toLowerCase() + ' ' + op.tax + ' line on the folio' }
  const l = hits[0]
  const amount = op.target === 'auto' ? (onChannel ? op.final : cents(op.final - l.amount)) : op.delta
  return {
    body: { reservationId, priceAdjustments: [{ normalType: l.normalType, amount, description: 'Expedia fee split', realizationDates: realize, ...(l.id ? { parentInvoiceItemId: l.id } : {}) }] },
    amount, lineId: l.id || null,
  }
}

/** After steps 2-4: the fee lines must be what the plan said before any tax is touched. */
export function checkFees(plan: Plan, liveItems: any[]): string[] {
  const ls: Line[] = (Array.isArray(liveItems) ? liveItems : []).map(lineOf)
  const out: string[] = []
  const svc = ls.filter(isService)
  if (svc.length !== 1 || !same(svc[0].amount, 0)) out.push('Service reads ' + svc.map(l => l.amount.toFixed(2)).join(', ') + ', expected 0.00')
  const rf = ls.filter(isRevFee)
  if (rf.length !== 1 || !same(rf[0].amount, plan.revenueFee)) out.push('Revenue Fee reads ' + (rf.map(l => l.amount.toFixed(2)).join(', ') || 'nothing') + ', expected ' + plan.revenueFee.toFixed(2))
  const cf = ls.filter(isCleaning)
  if (cf.length !== 1 || !same(cf[0].amount, plan.cleaning)) out.push('Cleaning fee reads ' + (cf.map(l => l.amount.toFixed(2)).join(', ') || 'nothing') + ', expected ' + plan.cleaning.toFixed(2))
  if (plan.bookingFeeTitle) {
    const t = plan.bookingFeeTitle.toLowerCase(), bfl = ls.filter(l => !l.isTax && l.title.toLowerCase() === t)
    if (bfl.length !== 1 || !same(bfl[0].amount, plan.bookingFee)) out.push(plan.bookingFeeTitle + ' reads ' + (bfl.map(l => l.amount.toFixed(2)).join(', ') || 'nothing') + ', expected ' + plan.bookingFee.toFixed(2))
  }
  return out
}

/** The final check: balance 0, the folio total equal to what was paid, and every line as the plan said. */
export function verifyFolio(plan: Plan, money: any): { ok: boolean; problems: string[]; lines: Line[] } {
  const ls: Line[] = (Array.isArray(money?.invoiceItems) ? money.invoiceItems : []).map(lineOf)
  const problems: string[] = []
  if (!same(num(money?.balanceDue), 0)) problems.push('balance due is ' + cents(num(money?.balanceDue)).toFixed(2))
  const total = folioTotal(ls)
  if (!same(total, plan.totalPaid)) problems.push('folio total is ' + total.toFixed(2) + ', paid ' + plan.totalPaid.toFixed(2))
  if (!same(cents(num(money?.totalPaid)), plan.totalPaid)) problems.push('total paid moved to ' + cents(num(money?.totalPaid)).toFixed(2))
  // Fee lines line by line (same title + type + origin + amount, as a multiset, so order does not matter).
  const key = (l: { title: string; normalType: string; origin: string }) => l.title.toLowerCase() + '|' + l.normalType + '|' + (l.origin || '')
  const want = plan.after.filter(l => !TAX_TYPES.includes(l.normalType)).map(l => key(l) + '|' + l.after.toFixed(2)).sort()
  const got = ls.filter(l => !l.isTax).map(l => key(l) + '|' + l.amount.toFixed(2)).sort()
  const miss = want.filter(w => { const i = got.indexOf(w); if (i < 0) return true; got.splice(i, 1); return false })
  if (miss.length) problems.push('expected but not on the folio: ' + miss.join('; '))
  if (got.length) problems.push('on the folio but not expected: ' + got.join('; '))
  // Taxes per tax: the money on each tax must be what the plan said (Guesty may hold it on the automatic line or,
  // when it made none, on the channel line).
  const perTax = (xs: { title: string; amt: number }[]) => { const m: Record<string, number> = {}; for (const x of xs) m[x.title.toLowerCase()] = cents((m[x.title.toLowerCase()] || 0) + x.amt); return m }
  const wantTax = perTax(plan.after.filter(l => TAX_TYPES.includes(l.normalType)).map(l => ({ title: l.title, amt: l.after })))
  const gotTax = perTax(ls.filter(l => l.isTax).map(l => ({ title: l.title, amt: l.amount })))
  for (const k of Array.from(new Set(Object.keys(wantTax).concat(Object.keys(gotTax))))) if (!same(wantTax[k] || 0, gotTax[k] || 0)) problems.push(k + ' totals ' + (gotTax[k] || 0).toFixed(2) + ', expected ' + (wantTax[k] || 0).toFixed(2))
  return { ok: problems.length === 0, problems, lines: ls }
}

// ─── THE AUDIT OF SPLITS ALREADY MADE ───────────────────────────────────────────────────────────

export type AuditInput = SplitInput & { splitBy?: string | null }
export type AuditKind = 'service' | 'revfee' | 'cleaning' | 'balance' | 'unpaid' | 'no_fee'
export type AuditRow = { id: string; code: string; checkIn: string; unitType: string; splitBy: string | null; ok: boolean; issues: { kind: AuditKind; text: string }[] }

/** Is this an Expedia booking whose Service was split (by anyone)? */
export function wasSplit(r: SplitInput): boolean {
  if (!isExpedia(r.source)) return false
  const raw: any[] = Array.isArray(r.money?.invoiceItems) ? r.money.invoiceItems : []
  return isSplit(raw) && raw.map(lineOf).some(isService)
}

export function auditSplit(r: AuditInput, s: SplitSettings): AuditRow {
  const ls: Line[] = (Array.isArray(r.money?.invoiceItems) ? r.money.invoiceItems : []).map(lineOf)
  const issues: AuditRow['issues'] = []
  const svc = cents(ls.filter(isService).reduce((t, l) => t + l.amount, 0))
  if (!same(svc, 0)) issues.push({ kind: 'service', text: 'Service is $' + svc.toFixed(2) + ', not $0' })
  // On the net since 2026-12-23 (Jon: "moving forward let's calculate it on the net").
  const { net } = netOf(ls)
  const raw0: any[] = Array.isArray(r.money?.invoiceItems) ? r.money.invoiceItems : []
  const svc0 = raw0.find(x => isService(lineOf(x)))
  const orig0 = svc0 && Number(svc0.baseAmount) > 0 ? cents(Number(svc0.baseAmount)) : null
  const wantRf = orig0 != null ? netSplit(orig0, net, s.revenuePct).revenueFee : cents((s.revenuePct / 100) * net)
  const rf = cents(ls.filter(isRevFee).reduce((t, l) => t + l.amount, 0))
  if (Math.abs(rf - wantRf) > AUDIT_REV_TOL + 1e-9) issues.push({ kind: 'revfee', text: 'Revenue Fee $' + rf.toFixed(2) + ', expected $' + wantRf.toFixed(2) + ' (' + s.revenuePct + '% of the net $' + net.toFixed(2) + (orig0 != null ? ', cleaning to the whole dollar' : '') + ')' })
  const unitType = typeKey(r.building, r.bedrooms)
  const table = s.cleaning[unitType]
  const cf = cents(ls.filter(isCleaning).reduce((t, l) => t + l.amount, 0))
  // The remainder rule (Jon, 2026-12-16): Cleaning fee = the Service Expedia sent - the Revenue Fee. The Service's
  // original amount stays on its line as baseAmount after it is set to $0.
  const raw: any[] = Array.isArray(r.money?.invoiceItems) ? r.money.invoiceItems : []
  const svcRaw = raw.find(x => isService(lineOf(x)))
  const orig = svcRaw && Number(svcRaw.baseAmount) > 0 ? cents(Number(svcRaw.baseAmount)) : null
  if (orig != null) {
    const want = cents(orig - wantRf)
    // Splits made before 2026-12-16 used the table's fee instead; that still passes (Bernadette's convention then).
    if (Math.abs(cf - want) > AUDIT_REV_TOL + 1e-9 && !(table > 0 && same(cf, table))) issues.push({ kind: 'cleaning', text: 'Cleaning fee $' + cf.toFixed(2) + ', remainder is $' + want.toFixed(2) + ' (Service $' + orig.toFixed(2) + ' - Revenue Fee $' + wantRf.toFixed(2) + ')' + (table > 0 ? '; table $' + table.toFixed(2) : '') })
  } else if (!(table > 0)) issues.push({ kind: 'no_fee', text: 'no Service amount on record and no Expedia cleaning fee set for ' + typeLabel(unitType) + ' (folio has $' + cf.toFixed(2) + ')' })
  else if (!same(cf, table)) issues.push({ kind: 'cleaning', text: 'Cleaning fee $' + cf.toFixed(2) + ', table says $' + table.toFixed(2) + ' (no Service amount on record)' })
  const bal = cents(num(r.money?.balanceDue))
  const paid = cents(num(r.money?.totalPaid))
  if (!same(bal, 0)) issues.push(paid <= 0 ? { kind: 'unpaid', text: 'nothing paid yet (balance $' + bal.toFixed(2) + ')' } : { kind: 'balance', text: 'balance due $' + bal.toFixed(2) + ' (paid $' + paid.toFixed(2) + ')' })
  return { id: r.id, code: r.code, checkIn: r.checkIn, unitType, splitBy: r.splitBy || null, ok: issues.length === 0, issues }
}

// ─── REPAIR: AN ALREADY-SPLIT FOLIO TO THE NET RULE (DRY RUN) ──────────────────────────────────────

export type RepairChange = { line: string; lineId: string; origin: string; tax: boolean; now: number; target: number; delta: number; body: any }
export type RepairPlan = {
  ok: true; id: string; code: string; checkIn: string
  service: number; net: number; revenueFee: number; cleaning: number
  totalPaid: number; totalNow: number; totalAfter: number
  changes: RepairChange[]
  /** True when the folio already matches the net rule: nothing to change. */
  clean: boolean
  /** Changes when the folio or the settings change: the live repair refuses on a mismatch. */
  fingerprint: string
}

/**
 * The ONLY bookings the live repair may write (Jon, 2026-12-23, on EXP-2602041069-84ZI0: "Go ahead and adjust this
 * folio"). Widening this list is a code change with its own review and Jon's yes.
 */
export const REPAIR_ALLOW: readonly string[] = ['6af72410c0a0418b5d726e5c']

/**
 * What it takes to bring a folio that is ALREADY split (by anyone, e.g. on the old gross rule) to the net rule:
 * Revenue Fee and Cleaning fee to their net amounts, Guesty's automatic tax lines to $0, and the Expedia Tourism
 * Tax (channel line) set so the folio equals what was paid. Pure: a dry run that changes nothing. A folio with
 * more than one Revenue Fee or Cleaning fee line, or none, is refused (a person looks).
 */
export function planRepair(r: SplitInput, s: SplitSettings): RepairPlan | Refusal {
  const no = (code: RefusalCode, reason: string): Refusal => ({ ok: false, code, reason })
  if (!isExpedia(r.source)) return no('not_expedia', 'not an Expedia booking (source ' + (r.source || 'none') + ')')
  const m = r.money || {}
  const raw: any[] = Array.isArray(m.invoiceItems) ? m.invoiceItems : []
  const lines: Line[] = raw.map(lineOf)
  if (!isSplit(raw)) return no('not_split', 'not split yet: use the normal split')
  const rfs = lines.filter(isRevFee), cfs = lines.filter(isCleaning)
  if (rfs.length !== 1 || cfs.length !== 1) return no('mismatch', 'expected one Revenue Fee and one Cleaning fee line, found ' + rfs.length + ' and ' + cfs.length + '; a person looks')
  const svcRaw = raw.filter(x => isService(lineOf(x)))
  if (svcRaw.length > 1) return no('mismatch', 'more than one Service line')
  const svcNow = cents(lines.filter(isService).reduce((t, l) => t + l.amount, 0))
  if (!same(svcNow, 0)) return no('mismatch', 'Service is $' + svcNow.toFixed(2) + ', not $0; a person looks')
  // The Service Expedia sent: its original amount when Guesty kept it, else what the two fee lines hold now.
  const held = cents(rfs[0].amount + cfs[0].amount)
  const base = svcRaw[0] && Number(svcRaw[0].baseAmount) > 0 ? cents(Number(svcRaw[0].baseAmount)) : null
  const service = base ?? held
  if (base != null && !same(base, held)) return no('mismatch', 'the fee lines hold $' + held.toFixed(2) + ' but the Service was $' + base.toFixed(2) + '; a person looks')
  const { net } = netOf(lines)
  if (!(net > 0)) return no('mismatch', 'no accommodation fare to take the Revenue Fee from')
  const ns = netSplit(service, net, s.revenuePct)
  if (ns.cleaning < MIN_CLEANING) return no('small_service', 'the Service ($' + service.toFixed(2) + ') is too small to hold a clean; a person decides')
  const tt = lines.filter(l => l.isTax && l.origin === 'CHANNEL' && l.normalType === 'TT')
  if (tt.length !== 1) return no('no_tt', tt.length ? 'more than one Expedia Tourism Tax line' : 'no Expedia Tourism Tax line to carry the difference')

  const realize = /^\d{4}-\d{2}-\d{2}$/.test(r.checkIn) ? [{ date: r.checkIn }] : undefined
  const adj = (l: Line, delta: number, why: string) => ({ reservationId: r.id, priceAdjustments: [{ normalType: l.normalType, ...(l.secondIdentifier ? { secondIdentifier: l.secondIdentifier } : {}), amount: delta, description: 'Expedia fee split, net rule: ' + why, ...(realize ? { realizationDates: realize } : {}), ...(l.id ? { parentInvoiceItemId: l.id } : {}) }] })
  const changes: RepairChange[] = []
  const want = (l: Line, target: number, why: string) => {
    const delta = cents(target - l.amount)
    if (!same(delta, 0)) changes.push({ line: l.title, lineId: l.id, origin: l.origin, tax: l.isTax, now: l.amount, target, delta, body: { path: ADJ_PATH, ...adj(l, delta, why) } })
  }
  want(rfs[0], ns.revenueFee, 'Revenue Fee to ' + s.revenuePct + '% of the net')
  want(cfs[0], ns.cleaning, 'Cleaning fee = Service - Revenue Fee')
  for (const l of lines) if (l.isTax && l.origin === 'AUTOMATIC') want(l, 0, 'automatic tax to $0')
  const totalPaid = cents(num(m.totalPaid))
  const totalNow = folioTotal(lines)
  const sumDelta = cents(changes.reduce((t, c) => t + c.delta, 0))
  const ttTarget = cents(tt[0].amount + (totalPaid - (totalNow + sumDelta)))
  want(tt[0], ttTarget, 'Tourism Tax set so the folio equals what was paid')
  const totalAfter = cents(totalNow + changes.reduce((t, c) => t + c.delta, 0))
  if (!same(totalAfter, totalPaid)) return no('mismatch', 'the folio after would be $' + totalAfter.toFixed(2) + ', not the $' + totalPaid.toFixed(2) + ' paid')
  return { ok: true, id: r.id, code: r.code, checkIn: r.checkIn, service, net, revenueFee: ns.revenueFee, cleaning: ns.cleaning, totalPaid, totalNow, totalAfter, changes, clean: changes.length === 0,
    fingerprint: fp([r.id, lines.map(l => [l.id, l.title.toLowerCase(), l.normalType, l.origin, l.amount]), totalPaid, s.revenuePct]) }
}

/** Who made the split, read off the folio: the person Guesty logged on the Revenue Fee line. */
export function splitByOf(items: any[]): string | null {
  const rf = (Array.isArray(items) ? items : []).find(x => /^revenue\s*fee$/i.test(str(x?.title)))
  return str(rf?.logs?.createdBy) || null
}

// ─── THE PROPOSED CLEANING-FEE TABLE ────────────────────────────────────────────────────────────

export type FeeSample = { building: string; bedrooms: number | null; cleaning: number; checkIn: string }
export type FeeProposal = { key: string; label: string; proposed: number; n: number; recent: number; dist: { fee: number; n: number }[]; guestyFee: number | null; note: string }
/** How many of the newest splits of a unit type decide its proposed fee (Bernadette's current practice). */
export const RECENT_N = 20

/**
 * From past splits: per building + bedrooms, the most common cleaning fee among the newest RECENT_N splits
 * (ties go to the newest). Fees under $20 are partial-refund leftovers and are not counted.
 */
export function proposeCleaning(samples: FeeSample[], guestyFees: Record<string, number> = {}): FeeProposal[] {
  const by = new Map<string, FeeSample[]>()
  for (const x of samples) {
    if (!(x.cleaning >= 20)) continue
    const k = typeKey(x.building, x.bedrooms)
    const a = by.get(k) || []; a.push(x); by.set(k, a)
  }
  const out: FeeProposal[] = []
  for (const [key, arr] of Array.from(by.entries())) {
    arr.sort((a, b) => b.checkIn.localeCompare(a.checkIn))
    const count = (xs: FeeSample[]) => { const m = new Map<number, number>(); for (const x of xs) m.set(cents(x.cleaning), (m.get(cents(x.cleaning)) || 0) + 1); return m }
    const recentArr = arr.slice(0, RECENT_N)
    const rc = count(recentArr)
    let best = 0, bestN = -1
    for (const x of recentArr) { const f = cents(x.cleaning); const n = rc.get(f) || 0; if (n > bestN) { best = f; bestN = n } }
    const all = count(arr)
    const dist = Array.from(all.entries()).map(([fee, n]) => ({ fee, n })).sort((a, b) => b.n - a.n || b.fee - a.fee)
    const g = guestyFees[key]
    const notes: string[] = []
    if (dist[0] && dist[0].fee !== best) notes.push('all-time most common is $' + dist[0].fee + ' (' + dist[0].n + ')')
    if (arr.length < 3) notes.push('only ' + arr.length + ' past split' + (arr.length === 1 ? '' : 's'))
    out.push({ key, label: typeLabel(key), proposed: best, n: arr.length, recent: bestN, dist: dist.slice(0, 6), guestyFee: g == null ? null : g, note: notes.join('; ') })
  }
  return out.sort((a, b) => a.key.localeCompare(b.key))
}
