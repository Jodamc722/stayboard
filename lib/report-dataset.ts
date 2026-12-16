// THE OWNER REVIEW'S FROZEN DATASET (design audit, Jon approved 2026-12-16: "every slide's numbers
// MATCH each other"). One pass at generation decides which units are in the denominator and which
// stays count, and every figure on the review — cover, snapshot, per-building, per-unit, totals —
// is computed from what this returns and stored on the report (content.unitTable). Nothing on a
// generated review is recomputed live afterwards, so the slides cannot drift apart.
//
// What it decides (rules in lib/report-combined, tested there):
//   · combined / whole-building listings ("Capri 115/116", "101 Lucerne FULL 4BR") are not units:
//     their stays are handed to their component units so nothing they earned is lost;
//   · a unit that is unlisted or long-stay-only (30-night minimum) and had no stay in the period is
//     left out of available nights;
//   · cancelled stays never arrive (pullReservations reads confirmed / checked in / checked out),
//     and under engine 2 no-rate owner stays leave both occupied and available nights.
// Each of those is written as a footnote line the report prints.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pullReservations, metricsFor, type CalcOpts, type ReportListing } from '@/lib/owner-report'
import { rollupBuilding } from '@/lib/optimize-score'
import { findCombos, attributeCombined, notSellableWhy, isLive, type ListingLite, type Combo } from '@/lib/report-combined'
import { sumFig, occPctOf, metricSetFromFig } from '@/lib/report-by-building'
import { buildingSplitFor } from '@/lib/report-buildings'
import type { ListingRow, ListingTable } from '@/lib/report-listings'

type Resv = Awaited<ReturnType<typeof pullReservations>>[number]

export type ReviewDataset = {
  listings: ReportListing[]
  resv: Resv[]
  notes: string[]
  /** Combined listings whose stays were handed to these units. Passed on (CalcOpts.combos) to every
   *  other read the review makes — YTD, months ahead, YoY, per building — so they count the same. */
  combos: Combo[]
}

const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US')

/** Units, stays and footnotes for an owner review over [from, toExcl). */
export async function reviewDataset(scopeListings: ReportListing[], from: string, toExcl: string, engine: number): Promise<ReviewDataset> {
  const notes: string[] = []
  const buildings = Array.from(new Set(scopeListings.map(l => l.building)))
  // Every listing in the scope's buildings, sellable or not: combined listings and FULL ones are
  // not in the scope (resolveScope drops FULL) but their stays belong to the scope's units.
  let all: ListingLite[] = []
  try {
    const { data } = await supabaseAdmin().from('guesty_listings')
      .select('id, title, nickname, building, status, minNights:raw->terms->>minNights, isListed:raw->>isListed')
      .limit(1000) // deliberate cap: one row per listing, ~290 in the portfolio
    all = ((data || []) as any[]).map(l => ({
      id: String(l.id), name: String(l.nickname || l.title || l.id), building: rollupBuilding(String(l.building || '').trim()),
      status: l.status, minNights: l.minNights == null ? null : Number(l.minNights),
      isListed: l.isListed == null ? null : String(l.isListed) !== 'false',
    }))
      // Switched-off listings are never parts and never add available nights (review 2026-12-16).
      .filter(l => buildings.indexOf(l.building) >= 0 && isLive(l))
  } catch { all = [] }

  const combos = findCombos(all)
  const comboIds = new Set(combos.map(c => c.id))
  let units = scopeListings.filter(l => !comboIds.has(l.id))
  if (!units.length) units = scopeListings // a scope of nothing but a combined listing: leave it be
  const unitIds = new Set(units.map(l => l.id))
  const relevant = combos.filter(c => c.components.some(id => unitIds.has(id)))

  const pulled = await pullReservations(Array.from(unitIds).concat(relevant.map(c => c.id)), from, toExcl)
  const comboResv = pulled.filter(r => comboIds.has(String(r.listing_id)))
  const resv = attributeCombined(pulled, relevant, unitIds)
  for (const c of relevant) {
    const mine = comboResv.filter(r => String(r.listing_id) === c.id)
    if (!mine.length) continue
    const m = metricsFor(mine, 1, from, toExcl)
    if (m.occupiedNights > 0) notes.push(c.name + ' (sold as one listing): ' + m.occupiedNights + ' night' + (m.occupiedNights === 1 ? '' : 's') + ', ' + money(m.accomGrossRevenue) + ', counted on its units rather than as an extra unit.')
  }
  const droppedCombos = scopeListings.filter(l => comboIds.has(l.id))
  if (droppedCombos.length && units !== scopeListings) notes.push('Not counted as separate units (they are the same rooms sold together): ' + droppedCombos.map(l => l.name).join(', ') + '.')

  // Never-sellable units with no stay this period leave the denominator.
  const meta: Record<string, ListingLite> = {}
  for (const l of all) meta[l.id] = l
  const out: string[] = []
  const kept = units.filter(l => {
    const m = metricsFor(resv.filter(r => String(r.listing_id) === l.id), 1, from, toExcl, { engine, listings: [l] })
    const why = meta[l.id] ? notSellableWhy(meta[l.id], m.occupiedNights) : null
    if (why) out.push(l.name + ' (' + why + ')')
    return !why
  })
  if (out.length && kept.length) {
    notes.push('Left out of available nights, with no stays this period: ' + out.join(', ') + '.')
    units = kept
  }
  const finalIds = new Set(units.map(l => l.id))
  return { listings: units, resv: resv.filter(r => finalIds.has(String(r.listing_id))), notes, combos: relevant }
}

/** The frozen per-unit table: one metricsFor per unit under the report's engine, biggest first,
 *  and a total that is the sum of the rows (lib/report-by-building). */
export function unitTableFor(ds: ReviewDataset, from: string, toExcl: string, endIncl: string, engine: number): ListingTable & { notes: string[] } {
  const byId: Record<string, Resv[]> = {}
  for (const r of ds.resv) (byId[String(r.listing_id)] = byId[String(r.listing_id)] || []).push(r)
  const rows: ListingRow[] = ds.listings.map(l => {
    const one: CalcOpts = { engine, listings: [l] }
    const m = metricsFor(byId[l.id] || [], 1, from, toExcl, one)
    return {
      id: l.id, name: l.name, unit: l.unit, bedrooms: l.bedrooms ?? null, building: l.building,
      accomNum: m.accomRevenue, accomGrossNum: m.accomGrossRevenue, cleaningNum: m.cleaningRevenue, feeNum: m.channelFees,
      occNights: m.occupiedNights, availNights: m.availableNights, occPct: m.occupancyPct, reservations: m.reservations,
    }
  })
  rows.sort((a, b) => (b.accomGrossNum + b.cleaningNum) - (a.accomGrossNum + a.cleaningNum))
  const t = sumFig(rows)
  return {
    rows,
    totals: {
      accomNum: t.accomNum, accomGrossNum: t.accomGrossNum, cleaningNum: t.cleaningNum, feeNum: t.feeNum || 0,
      occNights: t.occNights, availNights: t.availNights, occPct: occPctOf(t.occNights, t.availNights),
      reservations: t.reservations, units: rows.length,
    },
    from, to: endIncl, notes: ds.notes,
  }
}

/**
 * Re-freeze a review's figures for a period (review 2026-12-16): the reperiod and refresh-section
 * routes call this, so a report whose period or numbers are refreshed gets a NEW unit table and
 * per-building split rather than serving the old one under the new snapshot. Writes
 * content.unitTable and content.buildingSplit in place and returns the dataset, the CalcOpts every
 * other read must use, and the period MetricSet that IS the table's total.
 */
export async function freezeReview(content: any, scopeListings: ReportListing[], from: string, toExcl: string, endIncl: string, engine: number, asOf: string) {
  const ds = await reviewDataset(scopeListings, from, toExcl, engine)
  const calc: CalcOpts = { engine, listings: ds.listings, combos: ds.combos }
  const table = unitTableFor(ds, from, toExcl, endIncl, engine)
  const period = metricSetFromFig(sumFig(table.rows), metricsFor(ds.resv, ds.listings.length, from, toExcl, calc))
  let split: Awaited<ReturnType<typeof buildingSplitFor>> = null
  try { split = await buildingSplitFor(ds.listings, engine, asOf, from, !!(content && content.yoy), ds.combos) } catch { split = null }
  if (content && typeof content === 'object') {
    content.unitTable = { ...table, asOf, engine }
    content.buildingSplit = split
  }
  return { ds, calc, period, table, split }
}
