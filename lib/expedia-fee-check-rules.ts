// THE EXPEDIA CLEANING-FEE CHECK. A flag only: it never blocks a split and never changes the net-rule result
// (lib/expedia-split-rules planSplit). It gives a person a reason to look before they press Split.
//
// The expected fees are the team's "Expedia Fees" sheet: one Expedia cleaning fee per building and unit type
// (read 2026-12-30). They live in app_settings `expedia_expected_fees` as {building: {type: fee}}; with no row
// the copy below is used. A planned cleaning fee is OK when it equals the sheet fee for its building and type,
// or equals the unit's most common cleaning fee on its earlier splits. Older bookings keep the fee they were sold
// with: Elser studios sold before the $158 change still carry $130, and 1615 and 4715 had $150.
// Anything else is flagged, and a type the sheet doesn't list gets its own "no sheet fee" flag.

export const EXPECTED_FEES_KEY = 'expedia_expected_fees'
/** Building (as the sheet names it) → unit type label ("Studio", "1BR", "Whole house") → fee. */
export type ExpectedFees = Record<string, Record<string, number>>

/** The sheet, 2026-12-30. Building names are matched loosely ("17 West" = 17WEST, "Park towers" = Park Towers). */
export const SHEET_FEES: ExpectedFees = {
  'Elser': { 'Studio': 158, '2BR': 193, '3BR': 213 },
  '17 West': { '1BR': 165, '2BR': 225, '3BR': 275 },
  '906': { 'Studio': 110, '1BR': 120, '2BR': 130 },
  'Capri': { 'Studio': 125, '1BR': 150 },
  'Eden': { 'Studio': 110, '2BR': 145 },
  'Lucerne': { 'Studio': 125, 'Whole house': 450 },
  'Nomad': { '1BR': 150 },
  'Oasis': { 'Studio': 135, '2BR': 160 },
  'Park Towers': { '1BR': 130, '2BR': 150 },
  'Pelican': { '1BR': 110, '2BR': 125 },
  'Rustic': { '1BR': 130, '2BR': 165 },
  'Salato': { '3BR': 300 },
  'Arya': { 'Studio': 150, '2BR': 280 },
  '2023 Miami Rd': { '1BR': 115, '2BR': 149 },
  'Hendricks': { '1BR': 120 },
  'Amrit': { '2BR': 275 },
  'Surfside': { '1BR': 115, '2BR': 150 },
}

const str = (v: any) => (v == null ? '' : String(v)).trim()
const norm = (s: string) => str(s).toLowerCase().replace(/[^a-z0-9]/g, '')
const same = (a: number, b: number) => Math.abs(a - b) < 0.005
const money = (n: number) => '$' + (Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, '')

/** "Studio" → '0', "2BR" / "2 BR" / "2 bedroom" → '2', "Whole house" / "Full" → 'full'; anything else null. */
export function sheetType(label: string): string | null {
  const s = str(label).toLowerCase()
  if (/^(studio|stu)$/.test(s)) return '0'
  if (/^(whole\s*house|full)$/.test(s)) return 'full'
  const m = s.match(/^(\d+)\s*(br|bd|bed|beds|bedroom|bedrooms)$/)
  return m ? String(Number(m[1])) : null
}

/** The unit's type, the way the sheet counts it: a whole-house listing ("FULL" in its name) is 'full'; else bedrooms. */
export function unitType(bedrooms: number | null | undefined, unitName?: string | null): string | null {
  if (/\b(full|whole\s*house)\b/i.test(str(unitName))) return 'full'
  if (bedrooms == null || !Number.isFinite(Number(bedrooms))) return null
  return String(Math.max(0, Math.round(Number(bedrooms))))
}

/** A stored value, cleaned. Anything that is not {building: {type: fee}} with a positive fee is dropped; no usable
 *  row (missing, wrong shape, empty) means the sheet copy above. */
export function cleanExpected(v: any): ExpectedFees {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return SHEET_FEES
  const out: ExpectedFees = {}
  for (const b of Object.keys(v)) {
    const types = v[b]
    if (!str(b) || !types || typeof types !== 'object' || Array.isArray(types)) continue
    for (const t of Object.keys(types)) {
      const n = Number(types[t])
      if (sheetType(t) == null || !Number.isFinite(n) || n <= 0 || n >= 2000) continue
      ;(out[str(b)] ||= {})[str(t)] = Math.round(n * 100) / 100
    }
  }
  return Object.keys(out).length ? out : SHEET_FEES
}

/** The sheet's fee for a building (as Lighthouse rolls it up) and unit type, or null when the sheet has none. */
export function sheetFee(fees: ExpectedFees, building: string, type: string | null): number | null {
  if (type == null) return null
  const nb = norm(building)
  const key = Object.keys(fees).find(b => norm(b) === nb)
  if (!key) return null
  const t = Object.keys(fees[key]).find(x => sheetType(x) === type)
  return t ? fees[key][t] : null
}

/** The most common cleaning fee among a unit's earlier splits (newest first; a tie goes to the newer fee). */
export function usualFee(history: number[]): { fee: number | null; n: number; of: number } {
  const counts = new Map<number, number>()
  const order: number[] = []
  for (const h of history) {
    const x = Math.round(Number(h) * 100) / 100
    if (!(x > 0)) continue
    if (!counts.has(x)) order.push(x)
    counts.set(x, (counts.get(x) || 0) + 1)
  }
  let best: number | null = null, bn = 0
  for (const x of order) { const c = counts.get(x)!; if (c > bn) { best = x; bn = c } }
  return { fee: best, n: bn, of: order.reduce((t, x) => t + counts.get(x)!, 0) }
}

export type FeeCheck = {
  status: 'ok' | 'flag' | 'no_sheet'
  sheet: number | null
  usual: number | null
  /** How many earlier splits of this unit carry the usual fee, out of how many. */
  usualN: number; usualOf: number
  text: string
}

/** The check on one planned cleaning fee. Never blocks: the caller only shows it. */
export function feeCheck(cleaning: number, sheet: number | null, history: number[]): FeeCheck {
  const u = usualFee(history)
  const base = { sheet, usual: u.fee, usualN: u.n, usualOf: u.of }
  const usualText = u.fee != null ? 'the unit\u2019s usual ' + money(u.fee) + ' (' + u.n + ' of ' + u.of + ' earlier splits)' : 'no earlier splits on this unit'
  if (sheet == null) {
    return { ...base, status: 'no_sheet', text: 'No sheet fee for this unit type. Cleaning ' + money(cleaning) + (u.fee != null && same(cleaning, u.fee) ? ' matches ' : '; ') + usualText + '.' }
  }
  if (same(cleaning, sheet)) return { ...base, status: 'ok', text: 'Matches the sheet fee ' + money(sheet) + '.' }
  if (u.fee != null && same(cleaning, u.fee)) return { ...base, status: 'ok', text: 'Matches ' + usualText + '. Sheet fee is ' + money(sheet) + '.' }
  return { ...base, status: 'flag', text: 'Cleaning ' + money(cleaning) + ' matches neither the sheet fee ' + money(sheet) + ' nor ' + usualText + '. A person should look.' }
}
