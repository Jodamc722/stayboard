// COMBINED AND NEVER-SELLABLE LISTINGS IN THE OCCUPANCY DENOMINATOR (design audit, Jon approved
// 2026-12-16). Three things inflated "available nights" on owner reviews:
//   · combined listings — "Capri 115/116", "Capri 109/110 - 2br/2ba", "101 Lucerne FULL 4BR" — are
//     the same rooms sold a second way. Counting their nights on top of their halves counted the
//     building twice. (The FULL ones were dropped entirely, which lost their bookings instead.)
//   · units that cannot be sold as short stays this period — unlisted, or a 30-night minimum like
//     Capri 205 — added 31 empty nights each.
// The rule now: a combined listing is NEVER a unit in the denominator; each of its stays is handed
// to its component units (same nights for each, money split evenly between them), so nothing it
// earned is lost. A unit that is unlisted or long-stay-only AND had no stay in the period is left
// out of available nights, and the report says so in a footnote.
//
// Pure: the generator (lib/report-dataset) reads the rows; this file decides. Tested in
// lib/__tests__/report-combined.test.mjs.

export type ListingLite = { id: string; name: string; building: string; status?: string | null; minNights?: number | null; isListed?: boolean | null }
export type Combo = { id: string; name: string; building: string; components: string[] }

/** The unit part of a listing name: "Capri 101 - 1BR" → "101", "101/1 Lucerne - STU" → "101/1",
 *  "Capri 115/116" → "115/116", "101 Lucerne FULL 4BR" → "101". Null when there is no number. */
export function unitKey(name: string): string | null {
  const head = String(name || '').split(/\s+[-–—]\s+/)[0]
  const m = head.match(/\b(\d{1,5}(?:\s*\/\s*\d{1,5})?)\b/)
  return m ? m[1].replace(/\s+/g, '') : null
}

/** True for a whole-building / whole-apartment listing ("FULL"). */
export function isFull(name: string): boolean { return /\bfull\b/i.test(String(name || '')) }

/** A slash pair of real unit numbers ("115/116", "109/110") — not "101/1", which is a room in 101. */
function pairOf(key: string | null): [string, string] | null {
  const m = String(key || '').match(/^(\d{2,5})\/(\d{2,5})$/)
  return m ? [m[1], m[2]] : null
}

/**
 * Every combined listing among `all` (one building or many), with the ids of its component units
 * in the same building. A FULL listing's components are the units numbered under it ("101/1",
 * "101/2" under "101"), else every other unit in its building. A pair's components are the units
 * whose number is either half; a pair with neither half on the account is not treated as combined.
 */
export function findCombos(all: ListingLite[]): Combo[] {
  const list = (all || []).filter(l => l && l.id)
  const keyOf: Record<string, string | null> = {}
  for (const l of list) keyOf[l.id] = unitKey(l.name)
  const comboish = (l: ListingLite) => isFull(l.name) || !!pairOf(keyOf[l.id])
  const out: Combo[] = []
  for (const c of list) {
    if (!comboish(c)) continue
    const peers = list.filter(u => u.id !== c.id && u.building === c.building && !comboish(u))
    let comps: ListingLite[] = []
    if (isFull(c.name)) {
      const k = keyOf[c.id]
      const under = k ? peers.filter(u => String(keyOf[u.id] || '').indexOf(k + '/') === 0) : []
      comps = under.length ? under : peers
    } else {
      const pair = pairOf(keyOf[c.id]) as [string, string]
      comps = peers.filter(u => {
        const k = String(keyOf[u.id] || '')
        return k === pair[0] || k === pair[1]
      })
    }
    if (comps.length) out.push({ id: c.id, name: c.name, building: c.building, components: comps.map(u => u.id) })
  }
  return out
}

type MoneyResv = { listing_id: string; fare: number; grossFare: number; fee: number; cleaning: number }

/**
 * Stays on combined listings handed to their components: each component in scope gets the stay's
 * nights and an even share of its money (fare, adjusted fare, channel fee, cleaning). A component
 * outside the scope keeps its share out of this report (it belongs to another owner's units).
 * Stays on anything else pass through unchanged.
 */
export function attributeCombined<T extends MoneyResv>(resv: T[], combos: Combo[], inScope: Set<string>): T[] {
  const byId: Record<string, Combo> = {}
  for (const c of combos || []) byId[c.id] = c
  const out: T[] = []
  for (const r of resv || []) {
    const c = byId[String(r.listing_id)]
    if (!c) { out.push(r); continue }
    const k = c.components.length
    if (!k) continue
    for (const comp of c.components) {
      if (!inScope.has(comp)) continue
      out.push({ ...r, listing_id: comp, fare: r.fare / k, grossFare: r.grossFare / k, fee: r.fee / k, cleaning: r.cleaning / k })
    }
  }
  return out
}

/** The minimum stay above which a unit is a monthly rental, not a short-stay unit. */
export const LONG_STAY_MIN = 28

/** Why a unit with no stays this period is left out of available nights, or null to keep it. */
export function notSellableWhy(l: ListingLite, occupiedNights: number): string | null {
  if (occupiedNights > 0) return null
  if (l.isListed === false) return 'not listed for booking'
  const mn = Number(l.minNights)
  if (Number.isFinite(mn) && mn >= LONG_STAY_MIN) return mn + '-night minimum'
  return null
}
