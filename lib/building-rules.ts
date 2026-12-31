// BUILDING RULES (migration 266; checks in lib/building-rules-shape.ts). Read on the Property FAQ (Building rules tab), under each
// home on the Onboarding page, and by Eve (building_rules).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh } from './app-settings'
import { buildingOf, marketOf } from './segments'
import { aliasBuilding, byOrder, type Rule, type RuleRow } from './building-rules-shape'
import { buildSteps, cityKey, firstMail, type Mail, type Profile, type Step } from './building-steps'

export const RULES_MIGRATION = 'Run migrations 266_building_rules.sql and 267_building_steps.sql'
const notReady = (e: any) => /building_rules|building_profiles|does not exist|schema cache/i.test(String(e?.message || e || ''))
const COLS = 'id,building,category,rule,applies_to,onboarding,todo,sort,status,source,source_link,learned_on,send_to,attach,lead_days,updated_by,updated_at'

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

const PCOLS = 'building,city,own_licenses,email_to,email_cc,greeting,subject'
export async function profiles(): Promise<Profile[]> {
  const { data, error } = await supabaseAdmin().from('building_profiles').select(PCOLS).order('building').limit(500) // deliberate cap: about 25 buildings
  if (error) throw new Error(notReady(error) ? RULES_MIGRATION : error.message)
  return (data || []) as unknown as Profile[]
}
export async function saveProfile(row: Profile, by: string): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabaseAdmin().from('building_profiles').upsert({ ...row, updated_by: by, updated_at: new Date().toISOString() })
  return error ? { ok: false, error: notReady(error) ? RULES_MIGRATION : error.message } : { ok: true }
}

/** Who is copied on every email to a building (Jon, 2026-12-31), always and per market. Addresses live in the setting, not in this public repository. */
async function alwaysCc(building: string, city: string | null): Promise<string[]> {
  const v = await getSettingFresh<any>('building_email_cc', null)
  return [...(Array.isArray(v?.always) ? v.always : []), ...(Array.isArray(v?.[marketOf(building, city, building)]) ? v[marketOf(building, city, building)] : [])].map(String)
}
export type HomeSteps = { building: string | null; city: string | null; rules: number; steps: Step[]; ask: string[]; mail: Mail }
/** The building's own steps for any new home, without who to email (Eve's team answers). */
export async function planFor(building: string, rows: RuleRow[]): Promise<{ steps: Step[]; ask: string[] }> {
  const profile = (await profiles()).find(p => p.building === building) || null, ck = cityKey(profile)
  const city = ck ? await rulesFor(ck) : null
  return buildSteps(rows, city?.rows || [], profile)
}
/** The steps for one home at its building, and the first email to that building, ready to read. */
export async function stepsForHome(home: string): Promise<HomeSteps> {
  const building = rulesBuilding(home)
  const profile = building ? (await profiles()).find(p => p.building === building) || null : null, ck = cityKey(profile)
  const [own, city] = await Promise.all([building ? rulesFor(building) : null, ck ? rulesFor(ck) : null])
  for (const r of [own, city]) if (r && !r.ok) throw new Error(r.error)
  const { steps, ask } = buildSteps(own?.rows || [], city?.rows || [], profile)
  return { building, city: profile?.city || null, rules: own?.rows.length || 0, steps, ask, mail: firstMail(home, profile, steps, ask, await alwaysCc(building || home, profile?.city || null)) }
}
