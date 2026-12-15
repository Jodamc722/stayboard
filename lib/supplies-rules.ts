// SUPPLIES, THE PURE PART (Jon, 2026-12-15: "assign quantities per unit in Lighthouse and make assumptions of how much
// we're using of each item based on departure cleans" + "assign properties to particular hubs ... assign supply type by
// property"). Spec: Ivy, /mnt/project-files/inventory/lighthouse-inventory-spec.md v2. No imports, so the node tests
// (lib/__tests__/supplies-rules.test.mjs) load it as is.
//
// One departure clean = one kit: for each item, the rules of the unit's supply type (plus rules for every type) give
// qty × (1 | baths | bedrooms | guests), only when the unit has the rule's condition (dishwasher, washer, ...).
// A per-unit override replaces the rules for that item. The kit is drawn from the hub the property points at.
// Expected on hand = last count − draws since that count. The gap at the next count is the waste signal.

export type Basis = 'per_unit' | 'per_bath' | 'per_bedroom' | 'per_guest'
export type Condition = 'dishwasher' | 'washer' | 'drip_coffee' | 'nespresso'
export const BASES: Basis[] = ['per_unit', 'per_bath', 'per_bedroom', 'per_guest']
export const CONDITIONS: Condition[] = ['dishwasher', 'washer', 'drip_coffee', 'nespresso']
export const CATEGORIES = ['consumable', 'bath', 'cleaning', 'laundry', 'tool', 'parts'] as const
export const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,40}$/
export const SUPPLY_SCOPE_RE = /^supplies:([a-z0-9][a-z0-9_-]{1,40})$/

export type KitRule = { id?: string; item_id: string; profile_id: string | null; basis: Basis; qty: number; condition: Condition | null; active: boolean }
export type UnitOverride = { listing_id: string; item_id: string; qty: number }
export type PropertySetting = { building: string | null; listing_id: string | null; hub_id: string; profile_id: string }
export type UnitFacts = { listingId: string; label?: string; building: string | null; bedrooms: number; bathrooms: number; guests: number; amenities: string[] }
export type KitLine = { itemId: string; qty: number }

/**
 * Which amenity text means which condition. Guesty amenity names, matched case-blind as whole phrases. Ivy can widen
 * these in app_settings supply_conditions ({dishwasher: ["Dishwasher"], ...}); this is the default.
 */
export const DEFAULT_CONDITION_WORDS: Record<Condition, string[]> = {
  dishwasher: ['dishwasher'],
  washer: ['washer', 'washing machine'],          // NOT "Washer in common space": that load isn't ours
  drip_coffee: ['coffee maker', 'drip coffee maker'],
  nespresso: ['nespresso', 'espresso machine'],   // Guesty has no such amenity today (12-15): set it per unit or by type
}

const n0 = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0 }
const norm = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

export function hasCondition(amenities: string[], cond: Condition, words: Record<Condition, string[]> = DEFAULT_CONDITION_WORDS): boolean {
  const list = (words[cond] || []).map(norm).filter(Boolean)
  const am = (amenities || []).map(norm)
  // Whole amenity only: "Washer" must not match "Dishwasher" or "Washer in common space".
  return am.some(a => list.includes(a))
}

/** The setting a unit falls under: its own listing row beats its building's row. Neither = null (flag it, never guess). */
export function settingFor(unit: { listingId: string; building: string | null }, settings: PropertySetting[]): PropertySetting | null {
  const own = settings.find(s => s.listing_id && s.listing_id === unit.listingId)
  if (own) return own
  const b = norm(unit.building)
  if (!b) return null
  return settings.find(s => s.building && norm(s.building) === b) || null
}

/** One departure clean's kit for this unit. Items with no rule and no override are simply not in it. */
export function kitFor(unit: UnitFacts, profileId: string, rules: KitRule[], overrides: UnitOverride[] = [], words: Record<Condition, string[]> = DEFAULT_CONDITION_WORDS): KitLine[] {
  const qtyBy: Record<string, number> = {}
  for (const r of rules) {
    if (!r.active) continue
    if (r.profile_id && r.profile_id !== profileId) continue
    if (r.condition && !hasCondition(unit.amenities, r.condition, words)) continue
    const mult = r.basis === 'per_bath' ? Math.max(1, n0(unit.bathrooms))
      : r.basis === 'per_bedroom' ? Math.max(1, n0(unit.bedrooms)) // a studio still gets one bedroom's worth
      : r.basis === 'per_guest' ? Math.max(1, n0(unit.guests))
      : 1
    qtyBy[r.item_id] = (qtyBy[r.item_id] || 0) + n0(r.qty) * mult
  }
  for (const o of overrides) if (o.listing_id === unit.listingId) qtyBy[o.item_id] = n0(o.qty)
  return Object.entries(qtyBy).filter(([, q]) => q > 0).map(([itemId, qty]) => ({ itemId, qty: Math.round(qty * 1000) / 1000 }))
}

/** Expected on the shelf: the last count minus what cleans drew since. Never counted = null (unknown, not zero). */
export function expectedOnHand(counted: number | null | undefined, drawnSince: number): number | null {
  if (counted === null || counted === undefined || !Number.isFinite(Number(counted))) return null
  return Math.round((Number(counted) - (Number(drawnSince) || 0)) * 100) / 100
}

/** Packs to order: what the next days need plus par, less what is expected on the shelf, rounded up to whole packs. */
export function packsToOrder(o: { expected: number | null; par: number | null; need: number; unitsPerPack: number }): number {
  const have = o.expected === null ? 0 : Math.max(0, o.expected)
  const short = (Number(o.par) || 0) + (Number(o.need) || 0) - have
  if (short <= 0) return 0
  return Math.ceil(short / Math.max(1, Math.floor(Number(o.unitsPerPack) || 1)))
}

/** Clean the editor's input for a rule. Returns an error string or the row. */
export function cleanRule(x: any): { ok: true; row: Omit<KitRule, 'id'> } | { ok: false; error: string } {
  const item_id = String(x?.item_id || '')
  if (!/^[0-9a-f-]{36}$/i.test(item_id)) return { ok: false, error: 'Pick an item.' }
  const basis = String(x?.basis || '') as Basis
  if (!BASES.includes(basis)) return { ok: false, error: 'Pick per unit, per bath, per bedroom or per guest.' }
  const qty = Number(x?.qty)
  if (!Number.isFinite(qty) || qty < 0 || qty > 1000) return { ok: false, error: 'Quantity must be 0 to 1000.' }
  const condition = x?.condition ? String(x.condition) as Condition : null
  if (condition && !CONDITIONS.includes(condition)) return { ok: false, error: 'Unknown condition.' }
  const profile_id = x?.profile_id ? String(x.profile_id) : null
  if (profile_id && !SLUG_RE.test(profile_id)) return { ok: false, error: 'Unknown supply type.' }
  return { ok: true, row: { item_id, profile_id, basis, qty: Math.round(qty * 1000) / 1000, condition, active: x?.active !== false } }
}
