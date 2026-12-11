// THE SHAPE OF THE PORTFOLIO FOR THE PROPERTY FAQ (Properties, 2026-12-09, after the first fill). Three corrections to
// "one Guesty listing = one unit, one Guesty building text = one building":
//   · BUILDINGS are dim_unit.building_id → dim_building.label (32 real buildings), not the Guesty building text (90:
//     "Botanica 1101", "Arya 1002 Full"…). Building questions are asked once per real building. Placeholder labels
//     (Unassigned, full, Use) fall back to the Guesty text.
//   · COMBINED LISTINGS ("Full" / parent listings, dim_unit.is_parent) get no unit questions: the answers live on
//     their halves. Lock-off halves that share a physical unit (dim_unit.physical_unit_id) share the breaker, water
//     shutoff and water heater: asked once, on the first half, and answered for both.
//   · WHAT WE ALREADY KNOW is not asked: the A/C type comes from dim_unit.ac_type (when a building's units agree), and
//     the 17 West filters are the vendor's job, so its A/C question is not asked at all.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import type { Question } from './unit-facts-rules'

const str = (v: any) => (v == null ? '' : String(v)).trim()
export const SHARED_PHYS_KEYS = ['u_breaker', 'u_water_shutoff', 'u_water_heater']
const PLACEHOLDER = /^(unassigned|full|use|none|n\/a)$/i
/** Buildings whose A/C filters are a vendor's job (Properties, 2026-12-09: 17 West). */
const FILTERS_BY_VENDOR = new Set(['17WEST'])

export type FaqShape = {
  buildingOf: Record<string, string>   // listing → real building label
  parent: Set<string>                  // combined / parent listings
  primaryOf: Record<string, string>    // listing → the half that answers the shared physical questions
  halvesOf: Record<string, string[]>   // listing → every half of its physical unit (itself included)
  acTypeOf: Record<string, string>     // building → its A/C type, when every unit that has one agrees
}

export async function faqShape(): Promise<FaqShape> {
  const db = supabaseAdmin()
  const [du, db_] = await Promise.all([
    db.from('dim_unit').select('listing_id,building_id,is_parent,physical_unit_id,ac_type').limit(5000).then(r => (r.data || []) as any[], () => [] as any[]),
    db.from('dim_building').select('id,label').then(r => (r.data || []) as any[], () => [] as any[]),
  ])
  const label: Record<string, string> = {}
  for (const b of db_) if (str(b.label) && !PLACEHOLDER.test(str(b.label))) label[str(b.id)] = str(b.label)
  const shape: FaqShape = { buildingOf: {}, parent: new Set(), primaryOf: {}, halvesOf: {}, acTypeOf: {} }
  const phys: Record<string, string[]> = {}
  const ac: Record<string, Set<string>> = {}
  for (const d of du) {
    const id = str(d.listing_id); if (!id) continue
    const b = label[str(d.building_id)]
    if (b) shape.buildingOf[id] = b
    if (d.is_parent === true) { shape.parent.add(id); continue }
    if (str(d.physical_unit_id)) (phys[str(d.physical_unit_id)] = phys[str(d.physical_unit_id)] || []).push(id)
    if (b && str(d.ac_type)) (ac[b] = ac[b] || new Set()).add(str(d.ac_type))
  }
  for (const ids of Object.values(phys)) {
    if (ids.length < 2) continue
    const sorted = ids.slice().sort()
    for (const id of sorted) { shape.primaryOf[id] = sorted[0]; shape.halvesOf[id] = sorted }
  }
  for (const [b, set] of Object.entries(ac)) if (set.size === 1) shape.acTypeOf[b] = Array.from(set)[0]
  return shape
}

/** An answer on one half counts for its sibling halves (the shared physical questions only). */
export function shapeAnswered(answered: Set<string>, shape: FaqShape): Set<string> {
  const out = new Set(answered)
  for (const [id, halves] of Object.entries(shape.halvesOf)) {
    for (const key of SHARED_PHYS_KEYS) if (halves.some(h => answered.has(h + '|' + key))) out.add(id + '|' + key)
  }
  return out
}

/** The questions really worth asking for this listing, given the shape. */
export function shapeQuestions(listingId: string, building: string, qs: Question[], shape: FaqShape): Question[] {
  const parent = shape.parent.has(listingId)
  const primary = shape.primaryOf[listingId]
  return qs.flatMap(q => {
    if (q.level !== 'building') {
      if (parent) return []
      if (primary && primary !== listingId && SHARED_PHYS_KEYS.includes(q.key)) return []
      return [q]
    }
    if (q.key === 'b_ac') {
      if (FILTERS_BY_VENDOR.has(building)) return []
      const t = shape.acTypeOf[building]
      if (t) return [{ ...q, question: `Who changes the A/C filters here (us, a vendor, the building)? The units are on file as ${t}.` }]
    }
    return [q]
  })
}
