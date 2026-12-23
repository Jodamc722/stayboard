// SUPPLIES, THE SERVER PART: reading the config, turning finished departure cleans into draws, the shelf per hub, the
// supplies count, and the logged edits. The math lives in lib/supplies-rules.ts (tested). Spec: Ivy v2, 2026-12-15.
//
// Nothing here orders, emails or posts. A blank on the count is not a zero. Every edit is one supply_change_log row.
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { buildingOf, isVendorManaged } from './segments'
import { isDepartureCleanName } from './breezeway'
import {
  kitFor, settingFor, expectedOnHand, cleanRule, costEach, kitCost, unitTypeOf, hasBuildingList, cleanBufferPct, LOSS_BUFFER_DEFAULT, DEFAULT_CONDITION_WORDS, CONDITIONS, SLUG_RE, UNIT_TYPES,
  type KitRule, type UnitType, type UnitOverride, type PropertySetting, type UnitFacts, type Condition,
} from './supplies-rules'

export type SupplyItem = { id: string; name: string; category: string; pack_label: string | null; units_per_pack: number; vendor: string | null; vendor_sku: string | null; last_price_usd: number | null; pack_confirmed?: boolean; fast_mover: boolean; active: boolean; sort: number }
export type SupplyHub = { id: string; name: string; market: string; active: boolean; sort: number }
export type SupplyProfile = { id: string; name: string; note: string | null; active: boolean; sort: number }
export type StockRow = { hub_id: string; item_id: string; on_hand_counted: number | null; counted_at: string | null; counted_by: string | null; par: number | null; low_at: number | null }
export type SupplyConfig = {
  items: SupplyItem[]; hubs: SupplyHub[]; profiles: SupplyProfile[]; rules: (KitRule & { id: string; note: string | null; updated_at: string; updated_by: string | null })[]
  overrides: UnitOverride[]; settings: (PropertySetting & { id: string })[]; stock: StockRow[]; words: Record<Condition, string[]>
}
export type Draw = { taskId: string; listingId: string; hubId: string; date: string; itemId: string; qty: number }

const num = (v: any) => (v === null || v === undefined || v === '' ? null : Number(v))

export async function loadSupplyConfig(): Promise<SupplyConfig> {
  const db = supabaseAdmin()
  const [items, hubs, profiles, rules, overrides, settings, stock, words] = await Promise.all([
    db.from('supply_items').select('*').order('sort').order('name').limit(2000),
    db.from('supply_hubs').select('*').order('sort').order('name').limit(200),
    db.from('supply_profiles').select('*').order('sort').order('name').limit(200),
    db.from('supply_kit_rules').select('*').limit(5000),
    db.from('supply_unit_override').select('*').limit(5000),
    db.from('supply_property_settings').select('*').limit(2000),
    db.from('supply_stock').select('*').limit(10000),
    db.from('app_settings').select('value').eq('key', 'supply_conditions').limit(1),
  ])
  for (const r of [items, hubs, profiles, rules, overrides, settings, stock]) if (r.error) throw new Error('supplies read failed: ' + r.error.message)
  let w: Record<Condition, string[]> = { ...DEFAULT_CONDITION_WORDS }
  try {
    const raw = (words.data || [])[0]?.value
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw
    for (const c of CONDITIONS) if (Array.isArray(v?.[c])) w[c] = v[c].map((s: any) => String(s)).filter(Boolean).slice(0, 20)
  } catch { /* defaults */ }
  return {
    items: (items.data || []).map((r: any) => ({ ...r, units_per_pack: Number(r.units_per_pack) || 1, last_price_usd: num(r.last_price_usd), sort: Number(r.sort) || 0 })),
    hubs: (hubs.data || []) as SupplyHub[],
    profiles: (profiles.data || []) as SupplyProfile[],
    rules: (rules.data || []).map((r: any) => ({ ...r, qty: Number(r.qty) || 0, qty_studio: num(r.qty_studio), qty_1br: num(r.qty_1br), qty_2br: num(r.qty_2br), qty_3br: num(r.qty_3br) })),
    overrides: (overrides.data || []).map((r: any) => ({ listing_id: String(r.listing_id), item_id: r.item_id, qty: Number(r.qty) || 0 })),
    settings: (settings.data || []) as any,
    stock: (stock.data || []).map((r: any) => ({ ...r, on_hand_counted: num(r.on_hand_counted), par: num(r.par), low_at: num(r.low_at) })),
    words: w,
  }
}

/** Every Guesty unit with the facts a kit needs. Building = Lighthouse's canonical building name. */
export { isVendorManaged }
export async function loadUnits(): Promise<UnitFacts[]> {
  const { rows } = await pageRows<any>((a, b) => supabaseAdmin().from('guesty_listings')
    .select('id,nickname,title,building,bedrooms,bathrooms,max_occupancy,amenities').order('id').range(a, b), 5)
  return rows.map(r => ({
    listingId: String(r.id), building: buildingOf(r.building, r.nickname || r.title),
    bedrooms: Number(r.bedrooms) || 0, bathrooms: Number(r.bathrooms) || 0, guests: Number(r.max_occupancy) || 0,
    amenities: Array.isArray(r.amenities) ? r.amenities.map((a: any) => String(a)) : [],
    label: String(r.nickname || r.title || r.id),
  }))
}

/**
 * Draws: one line per item per departure clean finished in [fromIso, toIso). A clean at a unit with no property setting
 * draws nothing and is reported in `unmapped` (listing ids), never guessed into a hub.
 */
export async function drawsBetween(fromIso: string, toIso: string, cfg?: SupplyConfig, units?: UnitFacts[]): Promise<{ draws: Draw[]; unmapped: string[]; cleans: number; truncated: boolean }> {
  const c = cfg || await loadSupplyConfig()
  const us = units || await loadUnits()
  const byId: Record<string, UnitFacts> = {}
  for (const u of us) byId[u.listingId] = u
  const { rows, truncated } = await pageRows<any>((a, b) => supabaseAdmin().from('breezeway_tasks_sync')
    .select('id,name,status,reference_property_id,finished_at').in('status', ['finished', 'closed'])
    .gte('finished_at', fromIso).lt('finished_at', toIso).order('id').range(a, b), 20)
  const draws: Draw[] = []
  const unmapped = new Set<string>()
  let cleans = 0
  for (const t of rows) {
    if (!isDepartureCleanName(t.name)) continue
    const lid = String(t.reference_property_id || '')
    const u = byId[lid]
    // Vendor-cleaned buildings (Ivy 12-15: Botanica, Amrit) use the vendor's supplies: skipped, not flagged.
    if (u && isVendorManaged(u.building, u.label)) continue
    cleans++
    const s = u ? settingFor(u, c.settings) : null
    if (!u || !s) { if (lid) unmapped.add(lid); continue }
    for (const l of kitFor(u, s.profile_id, c.rules, c.overrides, c.words)) {
      draws.push({ taskId: String(t.id), listingId: lid, hubId: s.hub_id, date: String(t.finished_at), itemId: l.itemId, qty: l.qty })
    }
  }
  return { draws, unmapped: Array.from(unmapped), cleans, truncated }
}

export type ShelfLine = { item: SupplyItem; counted: number | null; countedAt: string | null; countedBy: string | null; par: number | null; lowAt: number | null; drawnSince: number; expected: number | null }

/** One hub's shelf: last count, what cleans drew since, expected now. */
export async function hubShelf(hubId: string, cfg?: SupplyConfig): Promise<{ hub: SupplyHub | null; lines: ShelfLine[]; unmapped: string[]; truncated: boolean }> {
  const c = cfg || await loadSupplyConfig()
  const hub = c.hubs.find(h => h.id === hubId) || null
  if (!hub) return { hub: null, lines: [], unmapped: [], truncated: false }
  const stock = c.stock.filter(s => s.hub_id === hubId)
  const counts = stock.map(s => s.counted_at).filter(Boolean) as string[]
  // One read of draws from the oldest count at this hub; each item then sums only what came after its own count.
  const oldest = counts.length ? counts.sort()[0] : null
  const { draws, unmapped, truncated } = oldest ? await drawsBetween(oldest, new Date().toISOString(), c) : { draws: [], unmapped: [], truncated: false }
  const lines = c.items.filter(i => i.active).map(item => {
    const s = stock.find(x => x.item_id === item.id)
    const since = s?.counted_at || null
    const drawn = since ? draws.filter(d => d.hubId === hubId && d.itemId === item.id && d.date > since).reduce((a, d) => a + d.qty, 0) : 0
    return { item, counted: s?.on_hand_counted ?? null, countedAt: since, countedBy: s?.counted_by || null, par: s?.par ?? null, lowAt: s?.low_at ?? null, drawnSince: Math.round(drawn * 100) / 100, expected: expectedOnHand(s?.on_hand_counted, drawn) }
  })
  return { hub, lines, unmapped, truncated }
}

// ── The count (the linen count's twin, on the same /count link) ──────────────────────────────────────────────────────

export async function supplyShelves(): Promise<{ scope: string; label: string; items: number }[]> {
  const c = await loadSupplyConfig()
  const n = c.items.filter(i => i.active).length
  return c.hubs.filter(h => h.active).map(h => ({ scope: 'supplies:' + h.id, label: 'Supplies · ' + h.name, items: n }))
}

/** The sheet: fast movers first, then the rest by category. "we had" = expected now (blank if never counted). */
export async function supplySheet(hubId: string) {
  const { hub, lines } = await hubShelf(hubId)
  if (!hub) return { label: hubId, items: [] as any[] }
  const items = lines.map(l => ({
    id: l.item.id, name: l.item.name,
    category: l.item.fast_mover ? 'Fast movers' : (l.item.category.charAt(0).toUpperCase() + l.item.category.slice(1)),
    size: null, unit: l.item.pack_label ? 'singles, not ' + l.item.pack_label : null, image: null,
    onHand: l.expected === null ? 0 : Math.max(0, Math.round(l.expected)), lowAt: Number(l.lowAt) || 0,
    countedAt: l.countedAt, countedBy: l.countedBy, par: l.par, expected: l.expected, fast: l.item.fast_mover, sort: l.item.sort,
  }))
  items.sort((a, b) => Number(b.fast) - Number(a.fast) || a.category.localeCompare(b.category) || a.sort - b.sort || a.name.localeCompare(b.name))
  return { label: 'Supplies · ' + hub.name, items }
}

export async function submitSupplyCount(opts: { hubId: string; counter: string; note?: string; linkCode?: string | null; counts: { itemId: string; count: number }[] }) {
  const counter = String(opts.counter || '').trim().slice(0, 60)
  if (!counter) return { ok: false as const, error: 'Please put your name on the count.' }
  const sheet = await supplySheet(opts.hubId)
  if (!sheet.items.length) return { ok: false as const, error: 'That shelf is not one we know.' }
  const now = new Date().toISOString()
  const lines: { itemId: string; name: string; before: number; after: number; delta: number }[] = []
  for (const c of (opts.counts || []).slice(0, 400)) {
    const it = sheet.items.find(i => i.id === String(c?.itemId || ''))
    const n = Number(c?.count)
    if (!it || !Number.isFinite(n) || n < 0) continue // a blank never reaches here; a bad one is dropped
    const after = Math.min(99999, Math.floor(n))
    // before = what we expected; delta = the count-vs-expected gap (the waste signal)
    lines.push({ itemId: it.id, name: it.name, before: it.expected === null ? 0 : Math.round(it.expected), after, delta: after - (it.expected === null ? 0 : Math.round(it.expected)) })
  }
  if (!lines.length) return { ok: false as const, error: 'Nothing was counted yet.' }
  const db = supabaseAdmin()
  const { error: upErr } = await db.from('supply_stock').upsert(
    lines.map(l => ({ hub_id: opts.hubId, item_id: l.itemId, on_hand_counted: l.after, counted_at: now, counted_by: counter })),
    { onConflict: 'hub_id,item_id' })
  if (upErr) return { ok: false as const, error: 'Could not save the count. Please try again.' }
  const row = { link_code: opts.linkCode || null, scope: 'supplies:' + opts.hubId, scope_label: sheet.label, counted_by: counter, note: String(opts.note || '').trim().slice(0, 600) || null, lines, items: lines.length, changed: lines.filter(l => l.delta !== 0).length }
  const { data, error } = await db.from('inventory_counts').insert(row).select('*').limit(1)
  if (error) return { ok: false as const, error: error.message }
  return { ok: true as const, count: (data || [])[0] }
}

// ── Edits (admin), each one logged ───────────────────────────────────────────────────────────────────────────────────

async function log(actor: string, kind: string, ref: string | null, before: any, after: any) {
  await supabaseAdmin().from('supply_change_log').insert({ actor, kind, ref, before: before ?? null, after: after ?? null })
}

export async function saveRule(actor: string, x: any): Promise<{ ok: boolean; error?: string; id?: string }> {
  const c = cleanRule(x)
  if (!c.ok) return { ok: false, error: c.error }
  const db = supabaseAdmin()
  const id = x?.id ? String(x.id) : null
  const row = { ...c.row, note: x?.note ? String(x.note).slice(0, 200) : null, updated_at: new Date().toISOString(), updated_by: actor }
  if (id) {
    const { data: before } = await db.from('supply_kit_rules').select('*').eq('id', id).limit(1)
    if (!before?.length) return { ok: false, error: 'That rule is gone.' }
    const { error } = await db.from('supply_kit_rules').update(row).eq('id', id)
    if (error) return { ok: false, error: error.message }
    await log(actor, 'rule', id, before[0], row)
    return { ok: true, id }
  }
  const { data, error } = await db.from('supply_kit_rules').insert(row).select('id').limit(1)
  if (error) return { ok: false, error: error.message }
  const nid = String((data || [])[0]?.id || '')
  await log(actor, 'rule', nid, null, row)
  return { ok: true, id: nid }
}

export async function deleteRule(actor: string, id: string): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin()
  const { data: before } = await db.from('supply_kit_rules').select('*').eq('id', id).limit(1)
  if (!before?.length) return { ok: false, error: 'That rule is gone.' }
  const { error } = await db.from('supply_kit_rules').delete().eq('id', id)
  if (error) return { ok: false, error: error.message }
  await log(actor, 'rule', id, before[0], null)
  return { ok: true }
}

/** A property row: building OR listing → hub + supply type. Upsert on the key; `clear` removes it. */
export async function saveProperty(actor: string, x: any): Promise<{ ok: boolean; error?: string }> {
  const building = x?.building ? String(x.building).trim().slice(0, 80) : null
  const listing_id = x?.listing_id ? String(x.listing_id).trim().slice(0, 40) : null
  if (!!building === !!listing_id) return { ok: false, error: 'Pick a building or one unit.' }
  if (listing_id && !/^[A-Za-z0-9]{6,40}$/.test(listing_id)) return { ok: false, error: 'That unit id is not valid.' }
  const db = supabaseAdmin()
  const q = db.from('supply_property_settings').select('*')
  const { data: found } = await (building ? q.ilike('building', building.replace(/[%_\\]/g, '\\$&')) : q.eq('listing_id', listing_id!)).limit(1)
  const before = (found || [])[0] || null
  if (x?.clear === true) {
    if (!before) return { ok: true }
    const { error } = await db.from('supply_property_settings').delete().eq('id', before.id)
    if (error) return { ok: false, error: error.message }
    await log(actor, 'property', building || listing_id, before, null)
    return { ok: true }
  }
  const hub_id = String(x?.hub_id || ''), profile_id = String(x?.profile_id || '')
  if (!SLUG_RE.test(hub_id) || !SLUG_RE.test(profile_id)) return { ok: false, error: 'Pick a hub and a supply type.' }
  const row = { building, listing_id, hub_id, profile_id, updated_at: new Date().toISOString(), updated_by: actor }
  const { error } = before
    ? await db.from('supply_property_settings').update(row).eq('id', before.id)
    : await db.from('supply_property_settings').insert(row)
  if (error) return { ok: false, error: /foreign key/i.test(error.message) ? 'Unknown hub or supply type.' : error.message }
  await log(actor, 'property', building || listing_id, before, row)
  return { ok: true }
}

/** Par and low mark for one item at one hub. Never touches the counted number. */
export async function savePar(actor: string, x: any): Promise<{ ok: boolean; error?: string }> {
  const hub_id = String(x?.hub_id || ''), item_id = String(x?.item_id || '')
  if (!SLUG_RE.test(hub_id) || !/^[0-9a-f-]{36}$/i.test(item_id)) return { ok: false, error: 'Pick a hub and an item.' }
  const clean = (v: any) => (v === '' || v === null || v === undefined ? null : Number(v))
  const par = clean(x?.par), low_at = clean(x?.low_at)
  for (const v of [par, low_at]) if (v !== null && (!Number.isFinite(v) || v < 0 || v > 100000)) return { ok: false, error: 'Par must be 0 to 100000.' }
  const db = supabaseAdmin()
  const { data: found } = await db.from('supply_stock').select('*').eq('hub_id', hub_id).eq('item_id', item_id).limit(1)
  const before = (found || [])[0] || null
  const { error } = before
    ? await db.from('supply_stock').update({ par, low_at }).eq('hub_id', hub_id).eq('item_id', item_id)
    : await db.from('supply_stock').insert({ hub_id, item_id, par, low_at })
  if (error) return { ok: false, error: /foreign key/i.test(error.message) ? 'Unknown hub or item.' : error.message }
  await log(actor, 'par', hub_id + '/' + item_id, before && { par: before.par, low_at: before.low_at }, { par, low_at })
  return { ok: true }
}

/** Per-unit override: qty null clears it. */
export async function saveOverride(actor: string, x: any): Promise<{ ok: boolean; error?: string }> {
  const listing_id = String(x?.listing_id || ''), item_id = String(x?.item_id || '')
  if (!/^[A-Za-z0-9]{6,40}$/.test(listing_id) || !/^[0-9a-f-]{36}$/i.test(item_id)) return { ok: false, error: 'Pick a unit and an item.' }
  const db = supabaseAdmin()
  const { data: found } = await db.from('supply_unit_override').select('*').eq('listing_id', listing_id).eq('item_id', item_id).limit(1)
  const before = (found || [])[0] || null
  if (x?.qty === null || x?.qty === '' || x?.qty === undefined) {
    if (before) { const { error } = await db.from('supply_unit_override').delete().eq('listing_id', listing_id).eq('item_id', item_id); if (error) return { ok: false, error: error.message } }
    await log(actor, 'override', listing_id + '/' + item_id, before, null)
    return { ok: true }
  }
  const qty = Number(x.qty)
  if (!Number.isFinite(qty) || qty < 0 || qty > 1000) return { ok: false, error: 'Quantity must be 0 to 1000.' }
  const row = { listing_id, item_id, qty, updated_at: new Date().toISOString(), updated_by: actor }
  const { error } = await db.from('supply_unit_override').upsert(row, { onConflict: 'listing_id,item_id' })
  if (error) return { ok: false, error: error.message }
  await log(actor, 'override', listing_id + '/' + item_id, before, row)
  return { ok: true }
}

/** Pack size and price for one item (the cost per single comes from these). `confirmed` = someone checked the pack size. */
export async function saveItem(actor: string, x: any): Promise<{ ok: boolean; error?: string }> {
  const id = String(x?.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: 'Pick an item.' }
  const patch: Record<string, any> = {}
  if (x?.units_per_pack !== undefined) {
    const u = Math.floor(Number(x.units_per_pack))
    if (!Number.isFinite(u) || u < 1 || u > 100000) return { ok: false, error: 'Units per pack must be 1 to 100000.' }
    patch.units_per_pack = u
  }
  if (x?.last_price_usd !== undefined) {
    const raw = x.last_price_usd
    const p = raw === '' || raw === null ? null : Number(raw)
    if (p !== null && (!Number.isFinite(p) || p < 0 || p > 100000)) return { ok: false, error: 'Price must be 0 to 100000.' }
    patch.last_price_usd = p === null ? null : Math.round(p * 100) / 100
  }
  if (x?.pack_confirmed !== undefined) patch.pack_confirmed = x.pack_confirmed === true
  if (x?.active !== undefined) patch.active = x.active !== false
  if (!Object.keys(patch).length) return { ok: false, error: 'Nothing to change.' }
  const db = supabaseAdmin()
  const { data: found } = await db.from('supply_items').select('*').eq('id', id).limit(1)
  const before = (found || [])[0] || null
  if (!before) return { ok: false, error: 'That item is gone.' }
  const { error } = await db.from('supply_items').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) return { ok: false, error: error.message }
  await log(actor, 'item', id, before, patch)
  return { ok: true }
}

/** A new supply type, so one building can have its own list (Jon, 12-21: "a by building consumable list"). */
export async function saveProfile(actor: string, x: any): Promise<{ ok: boolean; error?: string; id?: string }> {
  const name = String(x?.name || '').trim().slice(0, 60)
  if (!name) return { ok: false, error: 'Name the supply type.' }
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  if (!SLUG_RE.test(id)) return { ok: false, error: 'Use letters or numbers in the name.' }
  const db = supabaseAdmin()
  const { data: found } = await db.from('supply_profiles').select('id').eq('id', id).limit(1)
  if (found?.length) return { ok: false, error: 'There is already a supply type with that name.' }
  const row = { id, name, note: x?.note ? String(x.note).slice(0, 200) : null, active: true, sort: 50 }
  const { error } = await db.from('supply_profiles').insert(row)
  if (error) return { ok: false, error: error.message }
  // Optional: start the new type as a copy of another type's own rules (plus it still gets the every-type rules).
  const from = x?.copy_from ? String(x.copy_from) : ''
  if (from && SLUG_RE.test(from)) {
    const { data: src } = await db.from('supply_kit_rules').select('*').eq('profile_id', from).limit(1000) // deliberate cap: one supply type has a few dozen rules
    const copies = (src || []).filter((r: any) => !r.building).map((r: any) => ({ item_id: r.item_id, profile_id: id, basis: r.basis, qty: r.qty, condition: r.condition, active: r.active, note: r.note, qty_studio: r.qty_studio, qty_1br: r.qty_1br, qty_2br: r.qty_2br, qty_3br: r.qty_3br, updated_at: new Date().toISOString(), updated_by: actor }))
    if (copies.length) { const { error: e2 } = await db.from('supply_kit_rules').insert(copies); if (e2) return { ok: false, error: e2.message } }
  }
  await log(actor, 'profile', id, null, row)
  return { ok: true, id }
}

// ── BY BUILDING: what each building's checkouts used and what it cost (Jon, 2026-12-21) ─────────────────────────────

export type BuildingUse = {
  building: string; hubId: string | null; profileId: string | null
  /** 'team' = the property's own list is in; 'placeholder' = still the order-history placeholder. */
  listSource: 'team' | 'placeholder'
  units: Record<UnitType, number>; checkouts: Record<UnitType, number>; totalCheckouts: number
  cost: number; costPerCheckout: number | null; costByType: Record<UnitType, number | null>
  items: { itemId: string; name: string; used: number; cost: number | null }[]
  unpricedItems: string[]
  /** Each unit on its own: its own kit (its bedrooms, its dishwasher / washer, any override) at today's prices. */
  unitRows: { listingId: string; label: string; type: UnitType; kitCost: number | null; checkouts: number; cost: number; unpriced: number }[]
}

const BUFFER_KEY = 'supply_loss_buffer_pct'
/** The loss buffer %, a separate line on top of the kit cost (Jon 12-21: 10 to 12%). */
export async function loadLossBuffer(): Promise<number> {
  try {
    const { data } = await supabaseAdmin().from('app_settings').select('value').eq('key', BUFFER_KEY).limit(1)
    const raw = (data || [])[0]?.value
    const v = cleanBufferPct(typeof raw === 'string' ? JSON.parse(raw) : raw)
    return v === null ? LOSS_BUFFER_DEFAULT : v
  } catch { return LOSS_BUFFER_DEFAULT }
}
export async function saveLossBuffer(actor: string, x: any): Promise<{ ok: boolean; error?: string }> {
  const v = cleanBufferPct(x?.pct)
  if (v === null) return { ok: false, error: 'The loss buffer must be 0 to 50%.' }
  const before = await loadLossBuffer()
  const { error } = await supabaseAdmin().from('app_settings').upsert({ key: BUFFER_KEY, value: JSON.stringify(v), updated_by: actor, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) return { ok: false, error: error.message }
  await log(actor, 'loss_buffer', BUFFER_KEY, { pct: before }, { pct: v })
  return { ok: true }
}

const zeroTypes = () => ({ studio: 0, '1br': 0, '2br': 0, '3br': 0 } as Record<UnitType, number>)

/** Every building: its units by type, the departure cleans of the last `days` days, what they drew, and the cost. */
export async function buildingReport(days = 28): Promise<{ from: string; to: string; buildings: BuildingUse[]; unmappedUnits: number; truncated: boolean; bufferPct: number }> {
  const d = Math.min(120, Math.max(1, Math.floor(Number(days) || 28)))
  const to = new Date(), from = new Date(to.getTime() - d * 86400000)
  const cfg = await loadSupplyConfig()
  const units = await loadUnits()
  const { draws, unmapped, truncated } = await drawsBetween(from.toISOString(), to.toISOString(), cfg, units)
  const byId: Record<string, typeof units[number]> = {}
  for (const u of units) byId[u.listingId] = u
  const itemsById: Record<string, SupplyItem> = {}
  for (const i of cfg.items) itemsById[i.id] = i
  const out: Record<string, BuildingUse & { _tasks: Record<string, UnitType>; _costByTask: Record<string, number> }> = {}
  const get = (b: string) => {
    if (!out[b]) {
      const s = cfg.settings.find(x => x.building && x.building.toLowerCase() === b.toLowerCase()) || null
      out[b] = { building: b, hubId: s?.hub_id || null, profileId: s?.profile_id || null, listSource: hasBuildingList(b, cfg.rules) ? 'team' : 'placeholder', units: zeroTypes(), checkouts: zeroTypes(), totalCheckouts: 0, cost: 0, costPerCheckout: null, costByType: { studio: null, '1br': null, '2br': null, '3br': null }, items: [], unpricedItems: [], unitRows: [], _tasks: {}, _costByTask: {} }
    }
    return out[b]
  }
  const unitTasks: Record<string, Set<string>> = {}
  for (const dr of draws) (unitTasks[dr.listingId] = unitTasks[dr.listingId] || new Set()).add(dr.taskId)
  for (const u of units) {
    if (!u.building || isVendorManaged(u.building, u.label)) continue
    const b = get(u.building)
    b.units[unitTypeOf(u.bedrooms)]++
    const st = settingFor(u, cfg.settings)
    const kc = st ? kitCost(kitFor(u, st.profile_id, cfg.rules, cfg.overrides, cfg.words), cfg.items) : null
    const n = unitTasks[u.listingId]?.size || 0
    b.unitRows.push({ listingId: u.listingId, label: u.label || u.listingId, type: unitTypeOf(u.bedrooms), kitCost: kc ? kc.cost : null, checkouts: n, cost: kc ? Math.round(kc.cost * n * 100) / 100 : 0, unpriced: kc ? kc.unpriced.length : 0 })
  }
  const used: Record<string, Record<string, number>> = {}
  for (const dr of draws) {
    const u = byId[dr.listingId]
    if (!u?.building) continue
    const b = get(u.building)
    b._tasks[dr.taskId] = unitTypeOf(u.bedrooms)
    used[u.building] = used[u.building] || {}
    used[u.building][dr.itemId] = (used[u.building][dr.itemId] || 0) + dr.qty
    const it = itemsById[dr.itemId]
    const each = it ? costEach(it) : null
    if (each !== null) b._costByTask[dr.taskId] = (b._costByTask[dr.taskId] || 0) + each * dr.qty
  }
  const list: BuildingUse[] = []
  for (const b of Object.values(out)) {
    const tasks = Object.entries(b._tasks)
    for (const [, t] of tasks) b.checkouts[t]++
    b.totalCheckouts = tasks.length
    b.items = Object.entries(used[b.building] || {}).map(([itemId, q]) => {
      const it = itemsById[itemId]; const each = it ? costEach(it) : null
      if (each === null) b.unpricedItems.push(it?.name || itemId)
      return { itemId, name: it?.name || itemId, used: Math.round(q * 100) / 100, cost: each === null ? null : Math.round(each * q * 100) / 100 }
    }).sort((x, y) => (y.cost || 0) - (x.cost || 0) || x.name.localeCompare(y.name))
    b.cost = Math.round(b.items.reduce((a, i) => a + (i.cost || 0), 0) * 100) / 100
    b.costPerCheckout = b.totalCheckouts ? Math.round(b.cost / b.totalCheckouts * 100) / 100 : null
    for (const t of UNIT_TYPES) {
      const ts = tasks.filter(([, x]) => x === t)
      b.costByType[t] = ts.length ? Math.round(ts.reduce((a, [id]) => a + (b._costByTask[id] || 0), 0) / ts.length * 100) / 100 : null
    }
    b.unitRows.sort((x, y) => y.cost - x.cost || x.label.localeCompare(y.label))
    const { _tasks, _costByTask, ...clean } = b
    if (clean.totalCheckouts || Object.values(clean.units).some(n => n > 0)) list.push(clean)
  }
  list.sort((a, b) => b.cost - a.cost || a.building.localeCompare(b.building))
  return { from: from.toISOString(), to: to.toISOString(), buildings: list, unmappedUnits: unmapped.length, truncated, bufferPct: await loadLossBuffer() }
}
