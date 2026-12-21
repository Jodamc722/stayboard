// SUPPLIES, THE PURE PART (Jon, 2026-12-15: "assign quantities per unit in Lighthouse and make assumptions of how much
// we're using of each item based on departure cleans" + "assign properties to particular hubs ... assign supply type by
// property"). Spec: Ivy, /mnt/project-files/inventory/lighthouse-inventory-spec.md v2. No imports, so the node tests
// (lib/__tests__/supplies-rules.test.mjs) load it as is.
//
// One departure clean = one kit: for each item, the rules of the unit's supply type (plus rules for every type) give
// qty × (1 | baths | bedrooms | guests), only when the unit has the rule's condition (dishwasher, washer, ...).
// A per-unit override replaces the rules for that item. The kit is drawn from the hub the property points at.
// Expected on hand = last count − draws since that count. The gap at the next count is the waste signal.

export type Basis = 'per_unit' | 'per_bath' | 'per_bedroom' | 'per_guest' | 'by_unit_type'
export type Condition = 'dishwasher' | 'washer' | 'drip_coffee' | 'nespresso'
export const BASES: Basis[] = ['per_unit', 'per_bath', 'per_bedroom', 'per_guest', 'by_unit_type']

// BY UNIT TYPE (Jon, 2026-12-21: "we'll decide by unit type how much consumables we use ... a two bedroom might use more
// than a studio or one bedroom. Once we built those calculations, every turnover ... deduct those consumables from our
// inventory"). A by_unit_type rule carries one quantity per type; the unit's bedrooms pick the column. 3BR+ covers 3 and up.
export type UnitType = 'studio' | '1br' | '2br' | '3br'
export const UNIT_TYPES: UnitType[] = ['studio', '1br', '2br', '3br']
export const UNIT_TYPE_LABEL: Record<UnitType, string> = { studio: 'Studio', '1br': '1BR', '2br': '2BR', '3br': '3BR+' }
export function unitTypeOf(bedrooms: unknown): UnitType {
  const b = Math.floor(Number(bedrooms) || 0)
  return b <= 0 ? 'studio' : b === 1 ? '1br' : b === 2 ? '2br' : '3br'
}
export const CONDITIONS: Condition[] = ['dishwasher', 'washer', 'drip_coffee', 'nespresso']
export const CATEGORIES = ['consumable', 'bath', 'cleaning', 'laundry', 'tool', 'parts'] as const
export const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,40}$/
export const SUPPLY_SCOPE_RE = /^supplies:([a-z0-9][a-z0-9_-]{1,40})$/

export type KitRule = {
  id?: string; item_id: string; profile_id: string | null; basis: Basis; qty: number; condition: Condition | null; active: boolean
  /** A property's own list (Jon 12-21: "what a Rustic one bedroom uses versus a Rustic two bedroom"). Set = this building only. */
  building?: string | null
  qty_studio?: number | null; qty_1br?: number | null; qty_2br?: number | null; qty_3br?: number | null
}
/** The quantity a by_unit_type rule gives one unit type (blank = 0). */
export function typeQty(rule: Pick<KitRule, 'qty_studio' | 'qty_1br' | 'qty_2br' | 'qty_3br'>, t: UnitType): number {
  return n0(t === 'studio' ? rule.qty_studio : t === '1br' ? rule.qty_1br : t === '2br' ? rule.qty_2br : rule.qty_3br)
}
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

/**
 * A property's own list wins: when the team has entered any active rule for the unit's building, only those rules count
 * (plus per-unit overrides). Until then the unit uses the placeholder (every-building and supply-type rules).
 */
export function hasBuildingList(building: string | null | undefined, rules: KitRule[]): boolean {
  const b = norm(building)
  return !!b && rules.some(r => r.active && r.building && norm(r.building) === b)
}

/** One departure clean's kit for this unit. Items with no rule and no override are simply not in it. */
export function kitFor(unit: UnitFacts, profileId: string, rules: KitRule[], overrides: UnitOverride[] = [], words: Record<Condition, string[]> = DEFAULT_CONDITION_WORDS): KitLine[] {
  const qtyBy: Record<string, number> = {}
  const own = hasBuildingList(unit.building, rules)
  const b = norm(unit.building)
  for (const r of rules) {
    if (!r.active) continue
    if (own ? !(r.building && norm(r.building) === b) : !!r.building) continue
    if (r.profile_id && r.profile_id !== profileId) continue
    if (r.condition && !hasCondition(unit.amenities, r.condition, words)) continue
    if (r.basis === 'by_unit_type') { qtyBy[r.item_id] = (qtyBy[r.item_id] || 0) + typeQty(r, unitTypeOf(unit.bedrooms)); continue }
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
export function cleanRule(x: any): { ok: true; row: Omit<KitRule, 'id'> & Record<'qty_studio' | 'qty_1br' | 'qty_2br' | 'qty_3br', number | null> & { building: string | null } } | { ok: false; error: string } {
  const item_id = String(x?.item_id || '')
  if (!/^[0-9a-f-]{36}$/i.test(item_id)) return { ok: false, error: 'Pick an item.' }
  const basis = String(x?.basis || '') as Basis
  if (!BASES.includes(basis)) return { ok: false, error: 'Pick per unit, per bath, per bedroom, per guest or by unit type.' }
  const byType: Record<'qty_studio' | 'qty_1br' | 'qty_2br' | 'qty_3br', number | null> = { qty_studio: null, qty_1br: null, qty_2br: null, qty_3br: null }
  if (basis === 'by_unit_type') {
    for (const k of Object.keys(byType) as (keyof typeof byType)[]) {
      const raw = x?.[k]
      if (raw === '' || raw === null || raw === undefined) { byType[k] = 0; continue }
      const v = Number(raw)
      if (!Number.isFinite(v) || v < 0 || v > 1000) return { ok: false, error: 'Each unit type quantity must be 0 to 1000.' }
      byType[k] = Math.round(v * 1000) / 1000
    }
  }
  const qty = basis === 'by_unit_type' ? Number(byType.qty_1br) : Number(x?.qty)
  if (!Number.isFinite(qty) || qty < 0 || qty > 1000) return { ok: false, error: 'Quantity must be 0 to 1000.' }
  const condition = x?.condition ? String(x.condition) as Condition : null
  if (condition && !CONDITIONS.includes(condition)) return { ok: false, error: 'Unknown condition.' }
  const building = x?.building ? String(x.building).trim().slice(0, 80) : null
  const profile_id = building ? null : (x?.profile_id ? String(x.profile_id) : null)
  if (profile_id && !SLUG_RE.test(profile_id)) return { ok: false, error: 'Unknown supply type.' }
  return { ok: true, row: { item_id, profile_id, basis, qty: Math.round(qty * 1000) / 1000, condition, active: x?.active !== false, ...byType, building } }
}

// ── COST (Jon, 2026-12-21: "how much inventory we're using and how much cost it actually cost") ────────────────────────

/** One single's cost: the pack price over the singles in a pack. No price = null (unknown, never $0). */
export function costEach(item: { last_price_usd: number | null; units_per_pack: number }): number | null {
  const p = item.last_price_usd
  if (p === null || p === undefined || !Number.isFinite(Number(p))) return null
  return Number(p) / Math.max(1, Math.floor(Number(item.units_per_pack) || 1))
}

/** What a kit costs: priced lines summed, plus the items that have no price yet (named, so a total is never silently low). */
export function kitCost(lines: KitLine[], items: { id: string; last_price_usd: number | null; units_per_pack: number }[]): { cost: number; unpriced: string[] } {
  let cost = 0
  const unpriced: string[] = []
  for (const l of lines) {
    const it = items.find(i => i.id === l.itemId)
    const each = it ? costEach(it) : null
    if (each === null) { unpriced.push(l.itemId); continue }
    cost += each * l.qty
  }
  return { cost: Math.round(cost * 100) / 100, unpriced }
}

/**
 * The kit for a unit type, as the Kits page shows it. Per-bath / per-bedroom / per-guest rules are read for a typical
 * unit of that type (baths 1, 1, 2, 3; guests 2, 2, 4, 6). `has` = which conditions the unit has (default: all of them,
 * so the page shows the most a clean can draw).
 */
export const TYPICAL: Record<UnitType, { bedrooms: number; bathrooms: number; guests: number }> = {
  studio: { bedrooms: 0, bathrooms: 1, guests: 2 }, '1br': { bedrooms: 1, bathrooms: 1, guests: 2 },
  '2br': { bedrooms: 2, bathrooms: 2, guests: 4 }, '3br': { bedrooms: 3, bathrooms: 3, guests: 6 },
}
export function kitForType(t: UnitType, profileId: string, rules: KitRule[], has: Condition[] = CONDITIONS, building: string | null = null): KitLine[] {
  const words = {} as Record<Condition, string[]>
  for (const c of CONDITIONS) words[c] = ['has:' + c]
  return kitFor({ listingId: '', building, ...TYPICAL[t], amenities: has.map(c => 'has:' + c) }, profileId, rules, [], words)
}

// ── LOSS BUFFER, KEPT SEPARATE (Jon, 2026-12-21: "maybe 10 to 12% buffer to account for loss but that should be built
// separately"). The kit cost is only what the unit's checkout uses; the buffer is its own line on top, never folded in.
export const LOSS_BUFFER_DEFAULT = 10
export function cleanBufferPct(v: unknown): number | null {
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0 || n > 50) return null
  return Math.round(n * 10) / 10
}
/** Kit cost, the buffer on it, and the two together. Rounded to cents. */
export function withBuffer(kitCost: number, pct: number): { kit: number; buffer: number; total: number } {
  const kit = Math.round((Number(kitCost) || 0) * 100) / 100
  const buffer = Math.round(kit * (Number(pct) || 0)) / 100
  return { kit, buffer, total: Math.round((kit + buffer) * 100) / 100 }
}
