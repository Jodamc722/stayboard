// SLIDE STYLE VARIANTS FOR THE OWNER REVIEW (Jon approved, 2026-12-16). Six slides — the cover,
// the snapshot, by listing, looking ahead, guest voices and the work — can each be drawn three ways:
// "Classic" (exactly today's slide, and the default for every report, old and new), "A" or "B".
// The choice is stored per slide on the report, content.variant = { [slideKey]: 'classic'|'a'|'b' };
// a report without it renders exactly as it always has.
//
// A VARIANT ONLY DRAWS WHAT THE REPORT ALREADY HAS. Each one says what data it needs; when that data
// is missing the slide falls back to Classic rather than printing an empty frame (effectiveVariant).
//
// Also here: the three optional slides (off by default, added from the editor — content.extraSlides)
// and the arithmetic behind them and the variants: the revenue-to-net waterfall, which must tie to
// the owner statement to the cent, the 6-month sparkline series and the booked-nights heat strip.
// Pure: no imports; tested in lib/__tests__/report-variants.test.mjs.

export type Variant = 'classic' | 'a' | 'b'
export const VARIANTS: Variant[] = ['classic', 'a', 'b']
export const VARIANT_SLIDES = ['hero', 'snapshot', 'listings', 'ahead', 'voices', 'projects'] as const
export type VariantSlide = typeof VARIANT_SLIDES[number]

/** What each variant is, in a line, for the picker's hover text. */
export const VARIANT_HELP: Record<VariantSlide, { a: string; b: string }> = {
  hero: { a: 'Split: the photo on one side, the property, period and as-of stamp on the other', b: 'Type only: the property set large on the accent colour, no photo' },
  snapshot: { a: 'Three big numbers, each with its change against last year', b: 'Cards with a six-month trend line under each figure' },
  listings: { a: 'Grouped by building, a subtotal each, an occupancy bar per unit', b: 'A card per unit' },
  ahead: { a: 'Bars, with last year’s final for the same month as a ghost bar', b: 'A heat strip: every night of the coming months, shaded by how much is booked' },
  voices: { a: 'The score, the last 90 days against lifetime, and the top themes', b: 'Quote cards' },
  projects: { a: 'Three columns: what we did, what’s next, decisions for you', b: 'A timeline, week by week' },
}

/** The variant picked for a slide, as stored. Anything missing or unknown is Classic. */
export function chosenVariant(content: any, key: string): Variant {
  const v = content && content.variant && typeof content.variant === 'object' ? String(content.variant[key] || '') : ''
  return v === 'a' || v === 'b' ? v : 'classic'
}

/** The variant that will actually draw: the chosen one if its data is there, else Classic. */
export function effectiveVariant(content: any, key: string, avail: { a?: boolean; b?: boolean }): Variant {
  const v = chosenVariant(content, key)
  if (v === 'a' && avail && avail.a) return 'a'
  if (v === 'b' && avail && avail.b) return 'b'
  return 'classic'
}

// ---------- optional slides ----------
export const EXTRA_SLIDES = ['waterfall', 'compare', 'decisions'] as const
export type ExtraSlide = typeof EXTRA_SLIDES[number]
export const EXTRA_LABEL: Record<ExtraSlide, string> = {
  waterfall: 'Revenue to net payout',
  compare: 'Building comparison',
  decisions: 'Decisions for you',
}
/** Optional slides are OFF unless the report lists them in content.extraSlides. */
export function extraOn(content: any, key: string): boolean {
  return !!(content && Array.isArray(content.extraSlides) && content.extraSlides.indexOf(key) >= 0)
}
export function toggleExtra(list: unknown, key: string): string[] {
  const cur = Array.isArray(list) ? list.map(String) : []
  return cur.indexOf(key) >= 0 ? cur.filter(k => k !== key) : cur.concat(key)
}

// ---------- the waterfall ----------
export type WaterStep = { key: string; label: string; value: number; kind: 'total' | 'down' | 'up'; from: number; to: number }

/**
 * Revenue to net payout. The top is the report's own gross (accommodation + cleaning) for the period;
 * channel fees and cleaning come off it; then ONE reconciling line takes that to the statement's
 * rental income (the statement covers its own months and books on its own basis — stays split
 * across months, refunds, taxes — so the two are not the same number and we say so rather than
 * hiding the gap); then the statement's commission and charges come off to land EXACTLY on the
 * statement's net. Charges are rental − commission − net, so the slide ties to the cent whatever
 * sign convention the ledger used for "other".
 */
export function waterfallSteps(x: {
  gross: number; fees: number; cleaning: number
  statement: { rental: number; commission: number; net: number }
}): { steps: WaterStep[]; ties: boolean } {
  const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100
  const gross = r2(x.gross), fees = r2(x.fees), cleaning = r2(x.cleaning)
  const rental = r2(x.statement.rental), commission = r2(x.statement.commission), net = r2(x.statement.net)
  const afterOps = r2(gross - fees - cleaning)
  const adjust = r2(rental - afterOps)
  const charges = r2(rental - commission - net)
  const steps: WaterStep[] = []
  let run = 0
  let ties = true
  const total = (key: string, label: string, v: number) => {
    // Every total after the first must be exactly where the steps above it ran to.
    if (steps.length && Math.abs(run - v) >= 0.01) ties = false
    steps.push({ key, label, value: v, kind: 'total', from: 0, to: v }); run = v
  }
  const delta = (key: string, label: string, v: number) => {
    if (Math.abs(v) < 0.005) return
    steps.push({ key, label, value: v, kind: v < 0 ? 'down' : 'up', from: run, to: r2(run + v) }); run = r2(run + v)
  }
  total('gross', 'Gross revenue', gross)
  delta('fees', 'Channel fees', -fees)
  delta('cleaning', 'Cleaning', -cleaning)
  delta('adjust', 'Statement timing and adjustments', adjust)
  total('rental', 'Rental income (statement)', rental)
  delta('commission', 'Management commission', -commission)
  delta('charges', 'Expenses and other charges', -charges)
  total('net', 'Net to owner (statement)', net)
  return { steps, ties }
}

// ---------- sparklines ----------
/** SVG polyline points for a series, drawn from ZERO (an honest baseline, never the series minimum). */
export function sparkPoints(values: number[], w: number, h: number): string {
  const v = (values || []).map(n => (Number.isFinite(Number(n)) ? Math.max(0, Number(n)) : 0))
  if (!v.length) return ''
  const top = Math.max(1, ...v)
  const step = v.length > 1 ? w / (v.length - 1) : 0
  return v.map((n, i) => (Math.round(i * step * 10) / 10) + ',' + (Math.round((h - (n / top) * h) * 10) / 10)).join(' ')
}

/** The last `n` months of a year-over-year ribbon (content.yoy.months), oldest first. */
export function lastMonths<T>(months: T[] | null | undefined, n: number): T[] {
  const m = Array.isArray(months) ? months : []
  return m.slice(Math.max(0, m.length - n))
}

// ---------- the booked-nights heat strip ----------
export type HeatDay = { date: string; booked: number; units: number; pct: number }
const addDay = (iso: string) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }

/**
 * For each night in [from, toIncl], how many of the units were booked (owner stays left out, as on
 * the snapshot) out of the units live that night. Built from content.calendar (lib/report-calendar).
 */
export function heatDays(cal: { units: { liveFrom?: string | null }[]; stays: { u: number; ci: string; co: string; own?: boolean }[] } | null | undefined, from: string, toIncl: string): HeatDay[] {
  if (!cal || !Array.isArray(cal.units) || !Array.isArray(cal.stays) || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(toIncl)) return []
  const out: HeatDay[] = []
  for (let d = from, g = 0; d <= toIncl && g < 400; d = addDay(d), g++) {
    let units = 0, booked = 0
    cal.units.forEach((u, ui) => {
      if (u && u.liveFrom && u.liveFrom > d) return
      units++
      if (cal.stays.some(s => s.u === ui && !s.own && s.ci <= d && s.co > d)) booked++
    })
    out.push({ date: d, booked, units, pct: units ? Math.round((booked / units) * 100) : 0 })
  }
  return out
}
