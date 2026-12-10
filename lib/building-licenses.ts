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

// ── FILL THE LICENSE NUMBER ON GUESTY (Jon via Properties, 2026-12-10: "Yes, fill MOT1620743" for Eden) ─────────
// Owner only, never automatic. Writes ONE field, propertyLicenseNumber (Guesty mirrors it into license.licenseNumber,
// as on the 74 listings that already carry it), only on ACTIVE listings of the license's own building, only the
// ones picked. Each listing is re-read afterwards and the local copy updated, so the count is what Guesty says.
const LICENSE_RE = /^[A-Za-z0-9-]{3,30}$/
export async function guestyLicenseTargets(licenseId: string) {
  const db = supabaseAdmin()
  const { data: lic } = await db.from('building_licenses').select('id,building,license_number,units_covered,active').eq('id', licenseId).maybeSingle()
  if (!lic || !(lic as any).active) return { ok: false as const, error: 'No such license.' }
  const { data } = await db.from('guesty_listings').select('id,nickname,status,pln:raw->>propertyLicenseNumber').eq('building', (lic as any).building).eq('status', 'active').order('nickname')
  return { ok: true as const, license: lic as any, listings: ((data || []) as any[]).map(l => ({ id: String(l.id), nickname: String(l.nickname || ''), current: l.pln || null })) }
}
export async function fillGuestyLicense(licenseId: string, listingIds: string[], by: string): Promise<{ ok: boolean; written: number; showing: number; skipped: number; failed: { id: string; error: string }[]; error?: string }> {
  const t = await guestyLicenseTargets(licenseId)
  if (!t.ok) return { ok: false, written: 0, showing: 0, skipped: 0, failed: [], error: t.error }
  const number = String(t.license.license_number || '').trim()
  if (!LICENSE_RE.test(number)) return { ok: false, written: 0, showing: 0, skipped: 0, failed: [], error: 'The saved license number does not look like a license number.' }
  const allowed = new Map(t.listings.map(l => [l.id, l]))
  const pick = Array.from(new Set(listingIds.map(String))).filter(id => allowed.has(id)).slice(0, 60)
  const { guestyWrite, guestyGet } = await import('./guesty')
  const db = supabaseAdmin()
  let written = 0, showing = 0, skipped = 0
  const failed: { id: string; error: string }[] = []
  for (const id of pick) {
    if (allowed.get(id)!.current === number) { skipped++; showing++; continue }
    try {
      await guestyWrite(`/listings/${encodeURIComponent(id)}`, { propertyLicenseNumber: number }, 'PUT')
      written++
      const fresh: any = await guestyGet(`/listings/${encodeURIComponent(id)}?fields=propertyLicenseNumber%20license`)
      const now = String(fresh?.propertyLicenseNumber || fresh?.license?.licenseNumber || '')
      if (now === number) {
        showing++
        const { data: row } = await db.from('guesty_listings').select('raw').eq('id', id).maybeSingle()
        const raw = { ...((row as any)?.raw || {}), propertyLicenseNumber: fresh?.propertyLicenseNumber ?? number, license: fresh?.license ?? { licenseNumber: number } }
        await db.from('guesty_listings').update({ raw }).eq('id', id)
      } else failed.push({ id, error: 'written, but Guesty reads back "' + now.slice(0, 30) + '"' })
    } catch (e: any) { failed.push({ id, error: String(e?.message || e).slice(0, 160) }) }
  }
  console.log('[licenses] guesty fill', JSON.stringify({ by, licenseId, picked: pick.length, written, showing, skipped, failed: failed.length }))
  return { ok: failed.length === 0, written, showing, skipped, failed }
}
