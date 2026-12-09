// EACH UNIT ITS OWN GUESTY LISTING (Jon via Remy, 2026-12-09: "attach listing to the guesty listings, for all owners").
// A link used to hold one listing (attach.listingId). An owner with several units now carries a listingId on each
// unit (OOHome.listingId); the first unit falls back to attach.listingId, which stays the link's main listing.
// Pure helpers, no I/O: the desk and the API routes share them.

export type GListing = { id: string; building: string; unit: string; nickname: string; active?: boolean }
type HomeLike = { uid?: string; unit: string; listingId?: string }

/** A Guesty listing id as Guesty writes it (24 hex), or one from older imports: letters and digits only. */
export const cleanListingId = (v: unknown): string => (typeof v === 'string' && /^[A-Za-z0-9]{6,40}$/.test(v.trim()) ? v.trim() : '')

/** The listing a unit is attached to: its own, else (first unit only) the link's. */
export const unitListing = (attachListingId: string, h: HomeLike | null | undefined, i: number): string => cleanListingId(h?.listingId) || (i === 0 ? cleanListingId(attachListingId) : '')

/** The owner portal never sets a listing: carry the team's choices over from the saved units (same uid, else same place). */
export function keepListings<T extends HomeLike>(prev: HomeLike[], next: T[]): T[] {
  return next.map((h, i) => {
    const was = (h.uid ? prev.find(p => p.uid === h.uid) : undefined) || (!h.uid ? prev[i] : undefined)
    const id = cleanListingId(was?.listingId)
    const { listingId: _drop, ...rest } = h as T & { listingId?: string }
    void _drop
    return (id ? { ...rest, listingId: id } : rest) as T
  })
}

const GENERIC = new Set(['street', 'st', 'road', 'rd', 'avenue', 'ave', 'drive', 'dr', 'unit', 'units', 'the', 'and', 'of', 'to', 'ne', 'nw', 'se', 'sw', 'n', 's', 'e', 'w', 'blvd', 'boulevard', 'court', 'ct', 'place', 'pl', 'lane', 'ln', 'way', 'terrace', 'ter', 'apt', 'suite', 'fort', 'lauderdale', 'miami', 'beach', 'fl', 'florida'])
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

/** The listings that could belong to a property: its building named in the property, or a distinctive word of it in the nickname. */
export function listingsFor(property: string, all: GListing[]): GListing[] {
  const pw = words(property)
  if (!pw.length) return []
  const keys = pw.filter(w => !GENERIC.has(w) && (w.length >= 4 || /^\d{3,}$/.test(w)))
  return all.filter(l => {
    const b = words(l.building).join(' ')
    if (b && (` ${pw.join(' ')} `).includes(` ${b} `)) return true
    const nw = words(l.nickname)
    return keys.some(k => nw.includes(k))
  })
}

/** The unit's own number or name: the last word of its label ("Surfside 2" → "2", "2023/6" → "6", "PH4" → "ph4"). */
export const unitKey = (label: string) => { const w = words(label); return w.length ? w[w.length - 1] : '' }

export type UnitMatch = { index: number; listingId: string; nickname: string }

/** A Guesty listing for each unit that has none, by unit number within the property's listings. One listing per unit;
 *  a unit with two possible listings, or none, is left for a person. Units already attached keep theirs. */
export function matchUnits(units: HomeLike[], attachListingId: string, property: string, all: GListing[]): UnitMatch[] {
  const pool = listingsFor(property, all).filter(l => l.active !== false)
  const taken = new Set(units.map((h, i) => unitListing(attachListingId, h, i)).filter(Boolean))
  const out: UnitMatch[] = []
  units.forEach((h, i) => {
    if (unitListing(attachListingId, h, i)) return
    const key = unitKey(h.unit) || (units.length > 1 ? String(i + 1) : '')
    if (!key) return
    const hits = pool.filter(l => !taken.has(l.id) && (words(l.unit).join('') === key || (() => { const nw = words(l.nickname); const bw = words(l.building); return nw.filter(w => !bw.includes(w)).slice(0, 1)[0] === key })()))
    if (hits.length !== 1) return
    taken.add(hits[0].id)
    out.push({ index: i, listingId: hits[0].id, nickname: hits[0].nickname || [hits[0].building, hits[0].unit].filter(Boolean).join(' ') })
  })
  return out
}
