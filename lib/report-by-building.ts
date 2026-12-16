// SPLIT BY BUILDING — the owner review's arithmetic for a report whose units sit in more than one
// building (Jon, 2026-12-16: an owner with units at Capri AND Lucerne got one combined number and
// no way to see how each building did). Every slide that splits by building reads its numbers from
// here, so the rules live in one place and are tested (lib/__tests__/report-by-building.test.mjs).
//
// THREE RULES, AND THEY ARE THE WHOLE POINT OF THIS FILE:
//   1. GROUP BY THE BUILDING THE UNIT IS ALREADY IN. The rows come from lib/report-listings, whose
//      `building` is lib/owner-report resolveScope's rollup of guesty_listings.building — the same
//      name the report's own scope label is built from. Nothing here guesses a building from a name.
//   2. A SUBTOTAL IS A SUM OF RAW PARTS. Revenue, nights and reservations are added up; occupancy is
//      occupied ÷ available nights over the building, never an average of the units' percentages
//      (a studio at 100% and a penthouse at 40% are not "70%"). ADR and RevPAR follow the same way
//      in lib/basis basisTriple, which the slides already call on every other figure.
//   3. THE BUILDINGS ADD UP TO THE WHOLE. The combined row is the sum of the building subtotals,
//      so an owner who adds the building lines by hand lands on the combined line we printed.
//
// A single-building report is not split: `multi` is false and every caller draws today's slides.
// Pure: no imports, so the client deck, the server and the plain-node test all share it.

/** The raw parts every figure on these slides is derived from (the lib/basis BasisRaw shape). */
export type SplitFig = {
  accomNum: number
  accomGrossNum: number
  cleaningNum: number
  /** Absent when none of the rows carried a channel fee (reports saved before fees existed). */
  feeNum?: number
  occNights: number
  availNights: number
  reservations: number
  units: number
  /** Occupied ÷ available nights, whole percent. Recomputed here, never averaged. */
  occPct: number
}

export type SplitRow = {
  id?: string
  building?: string | null
  accomNum?: number | null
  accomGrossNum?: number | null
  cleaningNum?: number | null
  feeNum?: number | null
  occNights?: number | null
  availNights?: number | null
  reservations?: number | null
}

export type BuildingGroup<T> = { building: string; rows: T[]; subtotal: SplitFig }

/** The name a row is grouped under. A row with no building is kept, under "Other", never dropped. */
export const NO_BUILDING = 'Other'
export function buildingOf(row: { building?: string | null } | null | undefined): string {
  const b = String((row && row.building) || '').trim()
  return b || NO_BUILDING
}

const n = (v: unknown): number => {
  const x = Number(v)
  return Number.isFinite(x) ? x : 0
}

/** Occupied ÷ available, as a whole percent; 0 when nothing was available. */
export function occPctOf(occNights: number, availNights: number): number {
  return availNights > 0 ? Math.round((occNights / availNights) * 100) : 0
}

/** Add rows up into one figure. `units` counts the rows unless each row says how many it holds. */
export function sumFig(rows: (SplitRow & { units?: number | null })[]): SplitFig {
  let accomNum = 0, accomGrossNum = 0, cleaningNum = 0, feeNum = 0, occNights = 0, availNights = 0, reservations = 0, units = 0
  let anyFee = false
  for (const r of rows) {
    if (!r) continue
    accomNum += n(r.accomNum)
    // A row saved before accomGrossNum existed falls back to accomNum, as lib/basis does.
    accomGrossNum += r.accomGrossNum != null ? n(r.accomGrossNum) : n(r.accomNum)
    cleaningNum += n(r.cleaningNum)
    if (r.feeNum != null) { anyFee = true; feeNum += n(r.feeNum) }
    occNights += n(r.occNights)
    availNights += n(r.availNights)
    reservations += n(r.reservations)
    units += r.units != null ? n(r.units) : 1
  }
  const out: SplitFig = { accomNum, accomGrossNum, cleaningNum, occNights, availNights, reservations, units, occPct: occPctOf(occNights, availNights) }
  if (anyFee) out.feeNum = feeNum
  return out
}

/** How many distinct buildings the rows span. */
export function buildingCount(rows: { building?: string | null }[]): number {
  const seen: Record<string, true> = {}
  for (const r of rows || []) seen[buildingOf(r)] = true
  return Object.keys(seen).length
}

/** True when the report's units span more than one building — the only time anything is split. */
export function isMultiBuilding(rows: { building?: string | null }[]): boolean {
  return buildingCount(rows) > 1
}

/**
 * The per-unit rows grouped under their buildings, each with a subtotal, plus the combined figure.
 * Buildings are in name order (Capri before Lucerne, every time the page renders); rows keep the
 * order they arrived in, which for the per-unit table is biggest earner first. "Other" sorts last.
 */
export function groupByBuilding<T extends SplitRow>(rows: T[]): { multi: boolean; groups: BuildingGroup<T>[]; overall: SplitFig } {
  const list = Array.isArray(rows) ? rows.filter(Boolean) : []
  const by: Record<string, T[]> = {}
  const order: string[] = []
  for (const r of list) {
    const b = buildingOf(r)
    if (!by[b]) { by[b] = []; order.push(b) }
    by[b].push(r)
  }
  order.sort((a, b) => (a === NO_BUILDING ? 1 : b === NO_BUILDING ? -1 : a.localeCompare(b, 'en', { numeric: true })))
  const groups = order.map(b => ({ building: b, rows: by[b], subtotal: sumFig(by[b]) }))
  // The combined figure is the sum of the subtotals — rule 3 — not a fresh pass over the rows that
  // could round differently.
  const overall = sumFig(groups.map(g => ({ ...g.subtotal, units: g.subtotal.units })))
  return { multi: groups.length > 1, groups, overall }
}

/**
 * The owner statement's net, by building. The statement section carries a line per unit
 * (listingId + net) and one portfolio-level line that is not unit-attributed; that line, and any
 * unit not on this report, is returned as `unattributed` rather than spread across buildings.
 */
export function statementByBuilding(
  units: { listingId?: string | null; net?: number | null; paid?: number | null; portfolio?: boolean | null }[] | null | undefined,
  buildingOfId: Record<string, string>,
): { net: Record<string, number>; unattributed: number; any: boolean } {
  const net: Record<string, number> = {}
  let unattributed = 0
  let any = false
  for (const u of units || []) {
    if (!u) continue
    any = true
    const id = String(u.listingId || '')
    const b = !u.portfolio && id ? buildingOfId[id] : undefined
    if (b) net[b] = (net[b] || 0) + n(u.net)
    else unattributed += n(u.net)
  }
  for (const k of Object.keys(net)) net[k] = Math.round(net[k] * 100) / 100
  return { net, unattributed: Math.round(unattributed * 100) / 100, any }
}

/** listing id → building, from the per-unit rows. */
export function buildingMap(rows: { id?: string | null; building?: string | null }[]): Record<string, string> {
  const m: Record<string, string> = {}
  for (const r of rows || []) if (r && r.id) m[String(r.id)] = buildingOf(r)
  return m
}

// ---------- ONE SOURCE OF TRUTH (design audit, Jon approved 2026-12-16) ----------
// The Oct draft printed "$24K gross" on the cover, $17.8K / 55% on the snapshot and $20K / 61% on
// the per-unit table: the first two were frozen at generation from one pass over the scope, the
// table was recomputed live on every view from another. Now the generator freezes the per-unit
// rows (content.unitTable) and the snapshot, the cover and every total are derived FROM THOSE ROWS,
// so cover = snapshot = table total by construction. These two helpers are that derivation; the
// test asserts the equality.

/** The snapshot's raw metrics (content.snapshot.metrics) from the frozen unit rows' total. */
export function snapshotMetricsOf(f: SplitFig): { accomNum: number; accomGrossNum: number; cleaningNum: number; feeNum: number; occNights: number; availNights: number; reservations: number; units: number; occPct: number } {
  return {
    accomNum: f.accomNum, accomGrossNum: f.accomGrossNum, cleaningNum: f.cleaningNum, feeNum: f.feeNum || 0,
    occNights: f.occNights, availNights: f.availNights, reservations: f.reservations, units: f.units, occPct: f.occPct,
  }
}

/** A lib/owner-report MetricSet rebuilt from the unit rows' total, so the headline sentence, the AI
 *  prompt and the snapshot cards all quote the numbers the table adds up to. Owner/excluded night
 *  counts are carried over from the whole-scope pass (they are footnotes, not totals). */
export function metricSetFromFig(f: SplitFig, base?: { ownerNights?: number; excludedNights?: number } | null) {
  const gross = f.accomGrossNum + f.cleaningNum
  return {
    accomRevenue: f.accomNum, grossRevenue: gross, accomGrossRevenue: f.accomGrossNum, cleaningRevenue: f.cleaningNum,
    channelFees: f.feeNum || 0, occupiedNights: f.occNights, availableNights: f.availNights, occupancyPct: f.occPct,
    adr: f.occNights > 0 ? Math.round(f.accomNum / f.occNights) : 0,
    grossAdr: f.occNights > 0 ? Math.round(gross / f.occNights) : 0,
    revpar: f.availNights > 0 ? Math.round(f.accomNum / f.availNights) : 0,
    grossRevpar: f.availNights > 0 ? Math.round(gross / f.availNights) : 0,
    reservations: f.reservations,
    ownerNights: (base && base.ownerNights) || 0,
    excludedNights: (base && base.excludedNights) || 0,
  }
}
