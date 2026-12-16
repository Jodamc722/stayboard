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

/** The unit part of a listing name, with a part written either way normalised to "/":
 *  "Capri 101 - 1BR" → "101", "101/1 Lucerne - STU" → "101/1", "Arya 1002-1 - Studio" → "1002/1",
 *  "Capri 115/116" → "115/116", "Arya 1002 Full - 2BR" → "1002". Null when there is no number.
 *  (Review 2026-12-16: Arya names its halves with a hyphen, "1002-1", not a slash.) */
export function unitKey(name: string): string | null {
  const head = String(name || '').split(/\s+[-–—]\s+/)[0]
  const m = head.match(/\b(\d{1,5}(?:\s*[\/-]\s*\d{1,5})?)\b/)
  return m ? m[1].replace(/\s+/g, '').replace('-', '/') : null
}

const INACTIVE = ['inactive', 'disabled', 'archived', 'deleted']
/** A listing that is switched off is never a part and never adds available nights. */
export function isLive(l: { status?: string | null }): boolean {
  return INACTIVE.indexOf(String((l && l.status) || '').toLowerCase()) < 0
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
 * in the same building:
 *   · a FULL listing, or a parent unit that has numbered parts under it ("Arya 1705 - 2BR" over
 *     "Arya 1705/1" and "Arya 1705/2"; "Arya 1002 Full" over "Arya 1002-1" / "1002-2"): its parts;
 *   · a pair ("Capri 115/116"): the units whose number is either half.
 * Parts are LIVE listings only. NO FALLBACK: a FULL listing with no parts found is not treated as
 * combined, so its stays are never spread across a whole building (review 2026-12-16: "Arya 1002
 * Full" once came back with every Arya unit as its parts).
 */
export function findCombos(all: ListingLite[]): Combo[] {
  const list = (all || []).filter(l => l && l.id)
  const keyOf: Record<string, string | null> = {}
  for (const l of list) keyOf[l.id] = unitKey(l.name)
  const partsUnder = (c: ListingLite): ListingLite[] => {
    const k = keyOf[c.id]
    if (!k || k.indexOf('/') >= 0) return []
    return list.filter(u => u.id !== c.id && u.building === c.building && isLive(u) && !isFull(u.name) && String(keyOf[u.id] || '').indexOf(k + '/') === 0 && !pairOf(keyOf[u.id]))
  }
  const comboish = (l: ListingLite) => isFull(l.name) || !!pairOf(keyOf[l.id]) || partsUnder(l).length > 0
  const out: Combo[] = []
  for (const c of list) {
    if (!comboish(c)) continue
    const peers = list.filter(u => u.id !== c.id && u.building === c.building && isLive(u) && !comboish(u))
    let comps: ListingLite[] = []
    if (!pairOf(keyOf[c.id])) {
      comps = partsUnder(c)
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

type MoneyResv = { listing_id: string; fare: number; grossFare: number; fee: number; cleaning: number; countAs?: number }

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
    // ONE RESERVATION STAYS ONE RESERVATION (review 2026-12-16): nights and money are shared out,
    // but only the first part in scope counts it (countAs 1); the others carry countAs 0.
    let counted = false
    for (const comp of c.components) {
      if (!inScope.has(comp)) continue
      out.push({ ...r, listing_id: comp, fare: r.fare / k, grossFare: r.grossFare / k, fee: r.fee / k, cleaning: r.cleaning / k, countAs: counted ? 0 : 1 })
      counted = true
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
