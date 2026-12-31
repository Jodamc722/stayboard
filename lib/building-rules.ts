// BUILDING RULES (migration 266; checks in lib/building-rules-shape.ts). Read on the Property FAQ (Building rules tab), under each
// home on the Onboarding page, and by Eve (building_rules).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { buildingOf } from './segments'
import { aliasBuilding, byOrder, type Rule, type RuleRow } from './building-rules-shape'

export const RULES_MIGRATION = 'Run migration 266_building_rules.sql'
const notReady = (e: any) => /building_rules|does not exist|schema cache/i.test(String(e?.message || e || ''))
const COLS = 'id,building,category,rule,applies_to,onboarding,todo,sort,status,source,source_link,learned_on,updated_by,updated_at'

/** "Gale 2008" → "Gale", "W 1406" → "W Residences", "Icon 2510" → "Icon". */
export const rulesBuilding = (name?: string | null) => aliasBuilding(name) || buildingOf(null, name)

export async function rulesFor(building?: string | null): Promise<{ ok: boolean; ready: boolean; rows: RuleRow[]; error?: string }> {
  let q = supabaseAdmin().from('building_rules').select(COLS).eq('active', true)
  if (building) q = q.eq('building', building)
  const { data, error } = await q.order('building').order('id').limit(1000)
  if (error) return { ok: false, ready: !notReady(error), rows: [], error: notReady(error) ? RULES_MIGRATION : error.message }
  const rows = (data || []) as unknown as RuleRow[]
  return { ok: true, ready: true, rows: rows.sort((a, b) => a.building.localeCompare(b.building) || byOrder(a, b)) }
}

export async function saveRule(id: string | null, row: Rule, by: string): Promise<{ ok: boolean; id?: string; error?: string }> {
  const t = supabaseAdmin().from('building_rules'), body = { ...row, updated_by: by, updated_at: new Date().toISOString() }
  const r = id ? await t.update(body).eq('id', id).select('id').single() : await t.insert(body).select('id').single()
  return r.error ? { ok: false, error: notReady(r.error) ? RULES_MIGRATION : r.error.message } : { ok: true, id: String((r.data as any).id) }
}

export async function retireRule(id: string, by: string) {
  const { error } = await supabaseAdmin().from('building_rules').update({ active: false, updated_by: by, updated_at: new Date().toISOString() }).eq('id', id)
  return { ok: !error, error: error?.message }
}
