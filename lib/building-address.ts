// THE UNIT'S ADDRESS COMES FROM ITS BUILDING (Jon, 2026-12-10: "unit address should auto update", after a Gale unit
// sat under Salato's name). When the team sets or changes a link's building, its address follows: from this list
// for buildings we are just starting in, else from the building's Guesty listings. A home address the owner or the
// team typed for another place is kept; only an empty one, or one that was the old building's, is replaced.
// Pure, no imports, so the plain-node tests load it (lib/__tests__/building-address.test.mjs).

export type KnownBuilding = { name: string; keys: string[]; address: string }
/** Buildings whose address Guesty may not have yet (no live listing there). */
export const KNOWN_BUILDINGS: KnownBuilding[] = [
  { name: 'Gale Hotel & Residences', keys: ['gale'], address: '601 NE 1st Ave, Miami, FL 33132' },
  { name: 'Salato Residences', keys: ['salato'], address: '305 Briny Ave, Pompano Beach, FL 33062' },
]
const GENERIC = new Set(['the', 'residences', 'residence', 'hotel', 'building', 'tower', 'towers', 'condo', 'condos', 'at', 'of', 'and', 'apartments', 'suites', 'unit'])
const words = (v: string) => String(v || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
/** "Gale Hotel & Residences" → "gale"; "101 SE 23rd Street (Bunkhouse)" → "bunkhouse" (a name in brackets wins). */
export function buildingKey(v: string): string {
  const br = /\(([^)]+)\)/.exec(String(v || ''))
  const src = br ? br[1] : String(v || '')
  return words(src).split(' ').find(x => x && !GENERIC.has(x) && !/^\d+$/.test(x)) || ''
}
/** "601 NE 1st Ave, Miami, Florida 33132, United States" → "601 NE 1st Ave, Miami, Florida 33132" */
const tidy = (a: string) => String(a || '').replace(/,\s*(United States|USA|US)\s*$/i, '').replace(/\s+/g, ' ').trim()

export type ListingAddr = { nickname: string; building?: string | null; address?: string | null }
/** The building's street address: the known list first, else the most common address among its Guesty listings. */
export function buildingAddress(property: string, listings: ListingAddr[] = []): string {
  const key = buildingKey(property)
  if (!key) return ''
  const k = KNOWN_BUILDINGS.find(b => b.keys.indexOf(key) >= 0)
  if (k) return k.address
  const tally = new Map<string, number>()
  for (const l of listings) {
    const lk = buildingKey(String(l.building || '').split(/\s+/)[0] || '') || buildingKey(l.nickname)
    if (lk !== key || !l.address) continue
    const a = tidy(l.address)
    // a listing address that carries its own unit ("398 NE 5th Street 2014, Miami") is not the building's
    tally.set(a, (tally.get(a) || 0) + 1)
  }
  let best = '', n = 0
  tally.forEach((c, a) => { if (c > n) { best = a; n = c } })
  return best
}

/** A unit label that is a count ("2 units") is not a unit. */
const isCount = (u: string) => /\bunits\b/i.test(u)

type Home = { address: string; unit: string; lat?: number | null; lng?: number | null }
type Rec = { attach: { property: string; unitLabel: string }; deal?: { address?: string } | null; home: Home | null; more?: Home[] }
/**
 * After the team sets the building or unit: the link's address and each home's address follow the building, and an
 * empty home unit takes the link's unit. `before` is the record's building and address before the change.
 * Returns what changed, for the log.
 */
export function followBuilding(r: Rec, before: { property: string; address: string }, addr: string): string[] {
  const changed: string[] = []
  const oldAddr = String(before.address || '').trim()
  const isOld = (a: string) => !String(a || '').trim() || (!!oldAddr && tidy(a).toLowerCase() === tidy(oldAddr).toLowerCase()) || (buildingKey(before.property) !== buildingKey(r.attach.property) && !!before.property)
  if (addr && r.deal && (isOld(r.deal.address || '') || !r.deal.address)) { if (r.deal.address !== addr) { r.deal.address = addr; changed.push('address') } }
  const unit = isCount(r.attach.unitLabel) ? '' : String(r.attach.unitLabel || '').trim()
  for (const h of [r.home, ...(r.more || [])]) {
    if (!h) continue
    if (addr && isOld(h.address) && h.address !== addr) { h.address = addr; h.lat = null; h.lng = null; changed.push('home address') }
  }
  if (r.home && unit && !r.more?.length && !String(r.home.unit || '').trim()) { r.home.unit = unit; changed.push('home unit') }
  return changed
}
