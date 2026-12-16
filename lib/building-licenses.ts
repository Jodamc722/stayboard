// BUILDING LICENSES (migrations 203 and 243; rules in lib/building-licenses-rules.ts). The Licenses page (/licenses, also a
// tab beside the DBPR checklist), the Licenses tab on the Property FAQ, and the renewal reminders (60 days before, then
// weekly while expired), run from the ops-board cron.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { reminderStep, reminderText, status, remindOn, licenseBadge, sortLicenses, coveredListings, unitCheck, nextDue, dbprLink, type License, type ListingLite } from './building-licenses-rules'
import { buildingOf, marketOf } from './segments'
import { pageRows } from './db-page'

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

/**
 * RENEWAL REMINDERS (Jon, 2026-12-16: the Licenses page). Every active row: 60 days before expiry (remind_days), once
 * per expiration date, and once a week while it stays expired. Jon gets an agent-desk row (Properties lane); the
 * responsible person gets a Slack DM drafted into the approvals outbox (event license_renewal, which ships OFF and with
 * approval on, lib/slack-rules). A row with reminders_on false sends nothing: the rows seeded from the DBPR review are
 * off until Jon turns them on, and the page shows what each would send. Fail-quiet before migrations 203 and 243.
 */
export async function licenseRenewalPass(origin: string): Promise<{ reminded: number; nagged: number; dms: number; error?: string }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('building_licenses').select('*').eq('active', true)
  if (error) return { reminded: 0, nagged: 0, dms: 0, error: notReady(error) ? undefined : error.message }
  const today = todayNY(), now = Date.now()
  const link = origin.replace(/\/$/, '') + '/licenses'
  let reminded = 0, nagged = 0, dms = 0
  let users: { id: string; email: string | null; deleted: boolean }[] | null = null
  for (const l of (data || []) as any[]) {
    const step = reminderStep(l, today, now)
    if (!step) continue
    // Before migration 243 there is no nagged_at to stamp, so a weekly nag would repeat every pass: skip it until 243 runs.
    if (step === 'expired' && !('nagged_at' in l)) continue
    const m = reminderText(l, step, today, link)
    const row = { title: m.title, detail: `${l.issuer || 'License'}${l.units_covered != null ? ', ' + l.units_covered + ' units' : ''}. Expires ${l.expires_on}. Responsible: ${l.responsible_name || l.responsible_email || 'not set'}. Renew, then update the row on Licenses.`,
      agent: 'properties', state: 'needs', area: 'properties', priority: step === 'expired' ? 'now' : 'week', due: l.expires_on, link }
    const ins = await db.from('agent_desk_tasks').insert(row).select('id').single()
    if (ins.error) return { reminded, nagged, dms, error: ins.error.message }
    const stamp = step === 'expired' ? { nagged_at: new Date().toISOString() } : { reminded_at: new Date().toISOString(), reminded_for: l.expires_on }
    const up = await db.from('building_licenses').update(stamp).eq('id', l.id)
    if (up.error) return { reminded, nagged, dms, error: up.error.message }   // never repeat a reminder that could not be stamped
    if (step === 'expired') nagged++; else reminded++
    if (l.responsible_email) {
      try {
        if (!users) { const { getDirectory } = await import('./slack'); users = (await getDirectory()).users as any }
        const sid = (users || []).find(u => !u.deleted && String(u.email || '').toLowerCase() === String(l.responsible_email).toLowerCase())?.id
        if (sid) {
          const { draft } = await import('./slack-queue')
          const r = await draft({ eventKey: 'license_renewal', groupKey: 'license:' + l.id + ':' + step + ':' + (step === 'expired' ? today : l.expires_on), body: m.text, summary: m.title.slice(0, 160), dmUserIds: [sid] })
          if (r.ok) dms++
        }
      } catch { /* the desk row is the record; a Slack miss never stops the pass */ }
    }
  }
  return { reminded, nagged, dms }
}

// ── THE LICENSES PAGE (Jon, 2026-12-16: "Attach licensing somehow in a tab and organize it somewhere in Lighthouse that's
// easily accessible."). Every active license with its badge, the units we operate (active Guesty listings) against the
// units licensed, what is due next, and the reminder it would send. Sorted expired first.
export type BoardRow = License & { id: string; badge: ReturnType<typeof licenseBadge>['badge']; days: number | null; market: string; units: ReturnType<typeof unitCheck>
  onGuesty: number; due: ReturnType<typeof nextDue>; dbpr: string; remind_on: string | null; wouldSend: ReturnType<typeof reminderText> | null; buildingSlug: string }
export async function licensesBoard(): Promise<{ ok: boolean; ready: boolean; today: string; rows: BoardRow[]; buildings: string[]; error?: string }> {
  const db = supabaseAdmin()
  const today = todayNY()
  const { data, error } = await db.from('building_licenses').select('*').eq('active', true).limit(1000)
  if (error) return { ok: !notReady(error), ready: !notReady(error), today, rows: [], buildings: [], error: notReady(error) ? LICENSES_MIGRATION : error.message }
  const page = await pageRows<any>((a, b) => db.from('guesty_listings').select('id,building,unit,nickname,address_full,address_city,status,pln:raw->>propertyLicenseNumber').order('id').range(a, b))
  const listings: (ListingLite & { city: string | null })[] = page.rows.map((x: any) => ({
    building: buildingOf(x.building, x.nickname) || x.building || null, unit: x.unit ?? null, nickname: x.nickname ?? null,
    address: x.address_full ?? null, license_number: x.pln ?? null, status: x.status ?? null, city: x.address_city ?? null,
  }))
  const buildings = Array.from(new Set(listings.filter(x => String(x.status).toLowerCase() === 'active').map(x => String(x.building || '')).filter(Boolean))).sort()
  const now = Date.now(), link = '/licenses'
  const rows = sortLicenses((data || []) as any[], today).map((l: any) => {
    const covered = coveredListings(l, listings)
    const b = licenseBadge(l, today)
    const step = reminderStep({ ...l, reminders_on: true }, today, now)
    const city = covered[0] ? (covered[0] as any).city : null
    return { ...l, ...b, market: l.market || marketOf(l.building, city, l.building), units: unitCheck(l, covered),
      onGuesty: l.license_number ? listings.filter(x => String(x.status).toLowerCase() === 'active' && String(x.license_number || '').toUpperCase() === String(l.license_number).toUpperCase()).length : 0,
      due: nextDue(l, today), dbpr: dbprLink(l), remind_on: remindOn(l),
      // What this row would send today if its reminders were on (shown when they are off, so Jon can judge before switching).
      wouldSend: l.reminders_on === false && step ? reminderText(l, step, today, link) : null,
      buildingSlug: encodeURIComponent(String(l.building).trim().toLowerCase().replace(/\s+/g, '-')) } as BoardRow
  })
  return { ok: true, ready: true, today, rows, buildings }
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
