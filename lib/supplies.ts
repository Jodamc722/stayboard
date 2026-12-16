// SUPPLIES, THE SERVER PART: reading the config, turning finished departure cleans into draws, the shelf per hub, the
// supplies count, and the logged edits. The math lives in lib/supplies-rules.ts (tested). Spec: Ivy v2, 2026-12-15.
//
// Nothing here orders, emails or posts. A blank on the count is not a zero. Every edit is one supply_change_log row.
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { buildingOf, isVendorManaged } from './segments'
import { isDepartureCleanName } from './breezeway'
import {
  kitFor, settingFor, expectedOnHand, cleanRule, DEFAULT_CONDITION_WORDS, CONDITIONS, SLUG_RE,
  type KitRule, type UnitOverride, type PropertySetting, type UnitFacts, type Condition,
} from './supplies-rules'

export type SupplyItem = { id: string; name: string; category: string; pack_label: string | null; units_per_pack: number; vendor: string | null; vendor_sku: string | null; last_price_usd: number | null; fast_mover: boolean; active: boolean; sort: number }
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
    rules: (rules.data || []).map((r: any) => ({ ...r, qty: Number(r.qty) || 0 })),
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
