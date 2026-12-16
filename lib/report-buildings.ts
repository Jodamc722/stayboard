// SPLIT BY BUILDING, THE PARTS THAT NEED THE DATABASE (Jon, 2026-12-16). The snapshot and the
// per-unit table split straight off the per-unit rows the page already reads (lib/report-listings,
// grouped by lib/report-by-building). The on-the-books months and the year-over-year slide are
// stored on the report for the whole scope only, so their per-building versions are derived here,
// at render, the way the per-unit table is — every multi-building review that already exists gets
// them without being regenerated.
//
// SAME ENGINE, SAME WINDOWS. Each building runs through metricsFor / yoySection with the report's
// own engine (meta.engine) and that building's listings, over the report's own as-of months, so a
// building's figures are measured exactly the way the combined ones were. The combined line on
// each per-building slide is the sum of the buildings (lib/report-by-building sumFig), from the
// same read, so the slide always adds up on its face.
//
// Returns null for a single-building report: nothing is split and nothing extra is read.
import 'server-only'
import { pullScoped, metricsFor, resolveScope, engineOf, type CalcOpts, type ReportListing } from '@/lib/owner-report'
import type { Combo } from '@/lib/report-combined'
import { yoySection, type YoyFig } from '@/lib/report-yoy'
import { sumFig, buildingOf, type SplitFig } from '@/lib/report-by-building'

export type AheadFig = SplitFig
export type BuildingSplit = {
  /** Building names, in the order the slides list them. */
  buildings: string[]
  /** listing id → building, for the statement split and anything else keyed by unit. */
  buildingOfId: Record<string, string>
  /** On the books for the three full months after the as-of date, per building and combined. */
  ahead: { asOf: string; months: { iso: string; label: string }[]; rows: { building: string; units: number; months: AheadFig[] }[]; combined: AheadFig[] } | null
  /** The year-over-year comparison per building. Null when the report has no year-over-year slide. */
  yoy: {
    label: string; lyLabel: string; live: boolean
    rows: { building: string; units: number; unitsLy: number; now: YoyFig; pace: YoyFig | null; lastFinal: YoyFig | null }[]
    combined: { now: SplitFig; pace: SplitFig | null; lastFinal: SplitFig | null }
  } | null
}

function monthStart(iso: string): string { return iso.slice(0, 7) + '-01' }
function shiftMonth(monthIso: string, k: number): string {
  const y = Number(monthIso.slice(0, 4)), m = Number(monthIso.slice(5, 7)) - 1 + k
  return (y + Math.floor(m / 12)) + '-' + String((((m % 12) + 12) % 12) + 1).padStart(2, '0') + '-01'
}
function monthLabel(iso: string): string {
  return new Date(iso.slice(0, 7) + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)

function figOf(m: ReturnType<typeof metricsFor>, units: number): SplitFig {
  return {
    accomNum: m.accomRevenue, accomGrossNum: m.accomGrossRevenue, cleaningNum: m.cleaningRevenue, feeNum: m.channelFees,
    occNights: m.occupiedNights, availNights: m.availableNights, reservations: m.reservations, units, occPct: m.occupancyPct,
  }
}

/** The per-building on-the-books and year-over-year parts for an owner_reports row, or null. */
export async function reportBuildingSplit(report: any): Promise<BuildingSplit | null> {
  const content = report?.content || {}
  const eng = engineOf(content)
  // Engine 2 honours the report's own exclusions, exactly as the per-unit table does.
  const exclude: string[] = eng >= 2 && Array.isArray(content.excludeListings) ? content.excludeListings.map(String) : []
  const ids: string[] = (Array.isArray(report?.listing_ids) ? report.listing_ids : [])
    .map((x: any) => String(x || '')).filter(Boolean).filter((x: string) => exclude.indexOf(x) < 0)
  if (ids.length < 2) return null
  const { listings } = await resolveScope(ids, [])
  const asOf = String(report?.as_of || content?.meta?.asOf || '').slice(0, 10)
  const periodStart = String(report?.period_start || content?.meta?.periodStart || '').slice(0, 10)
  return buildingSplitFor(listings, eng, asOf, periodStart, !!content.yoy)
}

/** The per-building parts for a set of units. Called by the generator on the frozen dataset (and
 *  stored as content.buildingSplit), and at render for reviews generated before that existed. */
export async function buildingSplitFor(listings: ReportListing[], eng: number, asOf: string, periodStart: string, withYoy: boolean, combos?: Combo[]): Promise<BuildingSplit | null> {
  const byB: Record<string, ReportListing[]> = {}
  for (const l of listings) (byB[buildingOf(l)] = byB[buildingOf(l)] || []).push(l)
  const buildings = Object.keys(byB).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  if (buildings.length < 2) return null
  const buildingOfId: Record<string, string> = {}
  for (const l of listings) buildingOfId[l.id] = buildingOf(l)
  // Combined listings ride along, so their stays land on their parts here too (review 2026-12-16).
  const calcFor = (ls: ReportListing[]): CalcOpts => ({ engine: eng, listings: ls, combos })

  // ---- on the books: the as-of month and the two after it, one read for every building ----
  const aheadPart = async (): Promise<BuildingSplit['ahead']> => {
    if (!isDay(asOf)) return null
    const first = monthStart(asOf)
    // From the first FULL month after the as-of date (design audit, 2026-12-16: no past months).
    const months = [1, 2, 3].map(k => shiftMonth(first, k))
    const resv = await pullScoped(listings.map(l => l.id), months[0], shiftMonth(first, 4), { combos })
    const rows = buildings.map(b => {
      const ls = byB[b]
      const want = new Set(ls.map(l => l.id))
      const mine = resv.filter(r => want.has(String(r.listing_id)))
      return { building: b, units: ls.length, months: months.map(m => figOf(metricsFor(mine, ls.length, m, shiftMonth(m, 1), calcFor(ls)), ls.length)) }
    })
    const combined = months.map((_, i) => sumFig(rows.map(r => r.months[i])))
    return { asOf, months: months.map(m => ({ iso: m, label: monthLabel(m) })), rows, combined }
  }

  // ---- a year apart, per building — only when the report carries the slide at all ----
  const yoyPart = async (): Promise<BuildingSplit['yoy']> => {
    if (!withYoy || !isDay(asOf) || !isDay(periodStart)) return null
    const each = await Promise.all(buildings.map(b => yoySection(byB[b], periodStart, asOf, calcFor(byB[b])).catch(() => null)))
    const rows: NonNullable<BuildingSplit['yoy']>['rows'] = []
    let label = '', lyLabel = '', live = false
    for (let i = 0; i < buildings.length; i++) {
      const y = each[i]
      if (y) { label = label || y.label; lyLabel = lyLabel || y.lyLabel; live = live || y.live }
      // A building with no stays last year (yoySection returns null) still shows this year's month,
      // with nothing to compare it to — the slide says "new" rather than dropping the building.
      rows.push({
        building: buildings[i], units: byB[buildings[i]].length, unitsLy: y ? y.unitsLy : 0,
        now: y ? y.now : { accomNum: 0, accomGrossNum: 0, cleaningNum: 0, feeNum: 0, occNights: 0, availNights: 0, occPct: 0, reservations: 0 },
        pace: y ? y.pace : null, lastFinal: y ? y.lastFinal : null,
      })
    }
    if (!label) return null
    // Rows for a building that had no slide carry a zero "now"; recompute it so the combined line
    // still counts that building's month.
    const missing = rows.filter((_, i) => !each[i])
    if (missing.length) {
      const cur = monthStart(periodStart)
      const ids2 = missing.flatMap(r => byB[r.building].map(l => l.id))
      const resv: any[] = await pullScoped(ids2, cur, shiftMonth(cur, 1), { combos }).catch(() => [])
      for (const r of missing) {
        const ls = byB[r.building]
        const want = new Set(ls.map(l => l.id))
        const m = metricsFor(resv.filter((x: any) => want.has(String(x.listing_id))), ls.length, cur, shiftMonth(cur, 1), calcFor(ls))
        const f = figOf(m, ls.length)
        r.now = { accomNum: f.accomNum, accomGrossNum: f.accomGrossNum, cleaningNum: f.cleaningNum, feeNum: f.feeNum || 0, occNights: f.occNights, availNights: f.availNights, occPct: f.occPct, reservations: f.reservations }
      }
    }
    const withUnits = (f: YoyFig, units: number) => ({ ...f, units })
    const allHave = (k: 'pace' | 'lastFinal') => rows.every(r => !!r[k])
    return {
      label, lyLabel, live, rows,
      combined: {
        now: sumFig(rows.map(r => withUnits(r.now, r.units))),
        // A combined comparison only when every building has one: a sum that silently leaves out a
        // building would compare this year's whole against last year's part.
        pace: allHave('pace') ? sumFig(rows.map(r => withUnits(r.pace as YoyFig, r.units))) : null,
        lastFinal: allHave('lastFinal') ? sumFig(rows.map(r => withUnits(r.lastFinal as YoyFig, r.units))) : null,
      },
    }
  }

  const [ahead, yoy] = await Promise.all([aheadPart().catch(() => null), yoyPart().catch(() => null)])
  return { buildings, buildingOfId, ahead, yoy }
}
