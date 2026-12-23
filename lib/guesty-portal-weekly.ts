// OWNERS TO ADD TO THE GUESTY PORTAL, EVERY FRIDAY: the reads, the email and the send (rules: lib/guesty-portal-weekly-rules).
// To Bethany and Bernadette, from Jon's mailbox like every onboarding email. It is Bethany's ONE weekly email about new
// owners (Jon, 2026-12-23: "send 1 weekly email with all new owners"), so it also names the week's new owners who need
// nothing, and the Monday "New owners this week" email it replaces is gone. Names and units only: no owner email, phone,
// W-9 or bank detail. app_settings 'oo_guesty_portal': { to?: string[], off?: boolean, skip?: code[], lastFriday, lastAt }.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { listRecords, readRecord } from './owner-onboard-server'
import { onboardingFacts } from './owner-contacts-data'
import { homeWhere } from './owner-onboard-where'
import { sendOnboardingMail } from './owner-onboard-mail'
import { syncOwners } from './guesty-owner-sync'
import { portalList, hasNews, fridayOf, type GPList, type GPRecord } from './guesty-portal-weekly-rules'
import { portalEmail } from './guesty-portal-weekly-email'

export const OO_PORTAL = 'oo_guesty_portal'
const DEFAULT_TO = ['bethany@stay-hospitality.com', 'bernadette@stay-hospitality.com']
const STALE_MS = 48 * 3600_000
const str = (v: any) => String(v ?? '').trim()
export const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function loadPortalList(skip: string[] = []): Promise<{ list: GPList; checkedAt: string }> {
  const sb = supabaseAdmin()
  const [owners, listings, index] = await Promise.all([
    sb.from('guesty_owners').select('id, full_name, email, listing_ids, synced_at, active:raw->>active').limit(2000),
    sb.from('guesty_listings').select('id, nickname, title, active:raw->>active').limit(2000),
    listRecords(),
  ])
  if (owners.error) throw new Error('owners: ' + owners.error.message)
  if (listings.error) throw new Error('listings: ' + listings.error.message)
  // A record that can't be read is an error, not an owner quietly left off the list.
  const recs = await Promise.all((index || []).filter((x: any) => !x.archived).map(async x => {
    const r = await readRecord(x.code)
    if (!r) throw new Error('onboarding record ' + x.code + ' could not be read')
    return r
  }))
  const records: GPRecord[] = recs.filter(r => !r.archived).map(r => {
    const f = onboardingFacts(r)
    return { code: r.code, name: str(r.custom?.ownerName) || f.names[0] || 'New owner', home: homeWhere(r).where || str(r.home?.address) || 'home not entered', emails: f.emails, listingIds: f.listingIds, createdAt: r.createdAt, liveDate: f.liveDate }
  })
  const rows = ((owners.data || []) as any[]).map(o => ({ id: str(o.id), name: str(o.full_name), email: str(o.email), active: str(o.active) === 'true', listingIds: (o.listing_ids || []).map(str), syncedAt: str(o.synced_at) }))
  if (!rows.length) throw new Error('no Guesty owners in the mirror')
  const ls = ((listings.data || []) as any[]).map(l => ({ id: str(l.id), name: str(l.nickname) || str(l.title), active: str(l.active) === 'true' }))
  return { list: portalList(records, rows, ls, Date.now(), skip), checkedAt: rows.map(o => o.syncedAt).sort().pop() || '' }
}

export type PortalWeeklyRun = { ok: boolean; error?: string; skipped?: string; to: string[]; owners?: number; subject?: string; html?: string }

/** preview reads the last pull and sends nothing. A real send pulls Guesty's owners first, so access turned on that
 *  morning already counts; if Guesty can't be reached, a pull from the last two days will do, and the email says its time. */
export async function runPortalWeekly(origin: string, opts: { preview?: boolean; force?: boolean } = {}): Promise<PortalWeeklyRun> {
  const s: any = (await getSettingFresh<any>(OO_PORTAL, null)) || {}
  const set = (Array.isArray(s.to) ? s.to : []).map((x: any) => str(x).toLowerCase()).filter((x: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x))
  const to: string[] = set.length ? set.slice(0, 10) : DEFAULT_TO
  const friday = fridayOf(todayET())
  if (!opts.preview && !opts.force) {
    if (s.off === true) return { ok: true, skipped: 'Switched off', to }
    if (s.lastFriday === friday) return { ok: true, skipped: 'Already sent this week', to }
  }
  if (!opts.preview) await syncOwners().catch(e => console.error('portal weekly: owners pull', String(e?.message || e).slice(0, 200)))
  const { list, checkedAt } = await loadPortalList(Array.isArray(s.skip) ? s.skip.map(str) : [])
  if (!opts.preview && !(Date.now() - Date.parse(checkedAt) < STALE_MS)) return { ok: false, error: 'Guesty owners were last read ' + (checkedAt || 'never') + '; not sending from an old list.', to }
  const mail = portalEmail(list, { origin, today: todayET(), checkedAt })
  if (opts.preview) return { ok: true, to, owners: list.todo.length, ...mail }
  // The week is taken before the send, so a second run can't repeat it, and given back if the send fails.
  await setSetting(OO_PORTAL, { ...s, lastFriday: friday, lastAt: new Date().toISOString() }, null)
  if (!hasNews(list)) return { ok: true, skipped: 'Nobody to add', to, owners: 0 }
  const r = await sendOnboardingMail({ to, subject: mail.subject, html: mail.html })
  if (!r.ok) await setSetting(OO_PORTAL, s, null)
  return { ok: r.ok, error: r.error, to, owners: list.todo.length, subject: mail.subject }
}
