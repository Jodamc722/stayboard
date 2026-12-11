// BUILDING LICENSES (migration 203; rules in lib/building-licenses-rules.ts). Read on the Property FAQ
// (Licenses tab), edited by admins, and a once-per-expiry renewal reminder on the agent desk (Properties lane),
// run from the ops-board cron.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { needsReminder, reminderTitle, status, remindOn, type License } from './building-licenses-rules'

const notReady = (e: any) => /building_licenses|does not exist|schema cache/i.test(String(e?.message || e || ''))
export const LICENSES_MIGRATION = 'Run migration 203_building_licenses.sql'
export const todayNY = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function licensesFor(building?: string): Promise<{ ok: boolean; ready: boolean; rows: (License & { id: string; status: string; days: number | null; remind_on: string | null })[]; error?: string }> {
  let q = supabaseAdmin().from('building_licenses').select('*').eq('active', true).order('building').order('expires_on', { ascending: true })
  if (building) q = q.eq('building', building)
  const { data, error } = await q
  if (error) return { ok: !notReady(error), ready: !notReady(error), rows: [], error: notReady(error) ? LICENSES_MIGRATION : error.message }
  const today = todayNY()
  return { ok: true, ready: true, rows: ((data || []) as any[]).map(r => ({ ...r, ...status(r, today), remind_on: remindOn(r) })) }
}

export async function saveLicense(id: string | null, row: License, by: string): Promise<{ ok: boolean; id?: string; error?: string }> {
  const db = supabaseAdmin()
  const body = { ...row, updated_by: by, updated_at: new Date().toISOString() }
  const r = id ? await db.from('building_licenses').update(body).eq('id', id).select('id').single()
    : await db.from('building_licenses').insert(body).select('id').single()
  if (r.error) return { ok: false, error: notReady(r.error) ? LICENSES_MIGRATION : r.error.message }
  return { ok: true, id: String((r.data as any).id) }
}

export async function retireLicense(id: string, by: string) {
  const { error } = await supabaseAdmin().from('building_licenses').update({ active: false, updated_by: by, updated_at: new Date().toISOString() }).eq('id', id)
  return { ok: !error, error: error?.message }
}

/** Renewal reminders: one agent-desk row (Properties) per license per expiry date. Fail-quiet before migration 203. */
export async function licenseRenewalPass(origin: string): Promise<{ reminded: number; error?: string }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('building_licenses').select('*').eq('active', true)
  if (error) return { reminded: 0, error: notReady(error) ? undefined : error.message }
  const today = todayNY()
  let reminded = 0
  for (const l of (data || []) as any[]) {
    if (!needsReminder(l, today)) continue
    const row = { title: reminderTitle(l).slice(0, 200), detail: `${l.issuer || 'License'}${l.units_covered != null ? ', ' + l.units_covered + ' units' : ''}. Expires ${l.expires_on}. Renew, then update the date on the Property FAQ (Licenses).`,
      agent: 'properties', state: 'needs', area: 'properties', priority: 'week', due: l.expires_on, link: origin.replace(/\/$/, '') + '/faq' }
    const ins = await db.from('agent_desk_tasks').insert(row).select('id').single()
    if (ins.error) return { reminded, error: ins.error.message }
    await db.from('building_licenses').update({ reminded_at: new Date().toISOString(), reminded_for: l.expires_on }).eq('id', l.id)
    reminded++
  }
  return { reminded }
}
