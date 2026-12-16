// The weekly owner note to accounting (rules and email: lib/owner-weekly-accounting; Jon, 2026-12-16). Server-only.
// Reads the onboarding records and the synced Guesty owners and listings; sends through the onboarding mail path
// (Jon's connected Gmail first, then the app's sender: lib/owner-onboard-mail sendOnboardingMail).
// ONCE A WEEK: the week's key (its Monday) is claimed in the settings before the send, so the two scheduled UTC hours,
// a retry or a second click can never send it twice. A failed send releases the claim and records the error.
import 'server-only'
import { getSettingFresh, setSetting } from './app-settings'
import { supabaseAdmin } from './supabase-admin'
import { listRecords, readRecord } from './owner-onboard-server'
import { sendOnboardingMail } from './owner-onboard-mail'
import { recordRun } from './automation-runs'
import { recordListingIds } from './owner-onboard-internal'
import { WEEKLY_KEY, cleanWeekly, buildWeekly, weeklyEmail, weekKey, type WeeklySettings, type WRec, type WGOwner, type WListing } from './owner-weekly-accounting'

export async function readWeekly(): Promise<WeeklySettings> { return cleanWeekly(await getSettingFresh<any>(WEEKLY_KEY, null)) }
/** The desk's save: on/off and the two lists. The send stamps are kept. */
export async function saveWeekly(v: any, by: string | null): Promise<WeeklySettings> {
  const prev = await readWeekly()
  const next = cleanWeekly({ ...prev, on: v?.on === true, to: v?.to ?? prev.to, cc: v?.cc ?? prev.cc })
  await setSetting(WEEKLY_KEY, next, by)
  return next
}

/** The week's email, built from today's data. Read-only. */
export async function weeklyNow(o: { origin: string; now?: Date; mask?: boolean }) {
  const now = o.now || new Date()
  const to = now.toISOString(), from = new Date(now.getTime() - 7 * 86_400_000).toISOString()
  const rows = (await listRecords()).filter(x => !x.archived).slice(0, 600)
  const records = (await Promise.all(rows.map(x => readRecord(x.code).catch(() => null)))).filter(Boolean) as unknown as WRec[]
  const db = supabaseAdmin()
  const g = await db.from('guesty_owners').select('id,full_name,email,listing_ids,created:raw->>createdAt').limit(2000)
  const guestyOwners: WGOwner[] = ((g.data || []) as any[]).map(x => ({ id: String(x.id), name: String(x.full_name || ''), email: String(x.email || '').toLowerCase(), listingIds: Array.isArray(x.listing_ids) ? x.listing_ids.map(String) : [], createdAt: String(x.created || '') }))
  const ids = Array.from(new Set([...records.flatMap(r => recordListingIds(r)), ...guestyOwners.filter(x => x.createdAt >= from).flatMap(x => x.listingIds)])).slice(0, 800)
  const l = ids.length ? await db.from('guesty_listings').select('id,nickname,bm:raw->businessModel').in('id', ids) : { data: [] as any[] }
  const listings: WListing[] = ((l.data || []) as any[]).map(x => ({ id: String(x.id), name: String(x.nickname || x.id), businessModel: String(x.bm?.name || '') }))
  const week = buildWeekly({ records, guestyOwners, listings, from, to, mask: o.mask })
  return { week, email: weeklyEmail(week, o.origin), key: weekKey(now) }
}

/** The scheduled send. Off, already sent this week or no one to send to: nothing goes. */
export async function runWeekly(o: { origin: string; now?: Date; force?: boolean }): Promise<{ ok: boolean; sent?: boolean; skipped?: string; error?: string; to?: string[]; cc?: string[]; subject?: string; week?: string }> {
  const started = Date.now(), now = o.now || new Date()
  const s = await readWeekly()
  if (!s.on && !o.force) return { ok: true, skipped: 'Switched off (Owner onboarding → Weekly owner update to accounting).' }
  const key = weekKey(now)
  if (s.sentWeek === key) return { ok: true, skipped: 'Already sent for the week of ' + key + '.', week: key }
  if (!s.to.length) return { ok: false, error: 'No recipient set.' }
  // claim the week first: a second run that reads this sees it taken
  await setSetting(WEEKLY_KEY, { ...s, sentWeek: key, sentAt: now.toISOString(), lastError: '' }, 'weekly-accounting')
  try {
    const { email, week } = await weeklyNow({ origin: o.origin, now })
    const res = await sendOnboardingMail({ to: s.to, cc: s.cc.filter(e => !s.to.includes(e)), subject: email.subject, html: email.html })
    if (!res.ok) throw new Error(res.error || 'not sent')
    await setSetting(WEEKLY_KEY, { ...s, sentWeek: key, sentAt: new Date().toISOString(), lastTo: [...s.to, ...s.cc], lastError: '' }, 'weekly-accounting')
    recordRun({ name: 'owner-weekly-accounting', ok: true, itemCount: week.total, detail: { week: key, to: s.to, cc: s.cc, subject: email.subject }, error: null, ms: Date.now() - started })
    return { ok: true, sent: true, to: s.to, cc: s.cc, subject: email.subject, week: key }
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 300)
    // release the claim so the next scheduled hour (or a person) can try again
    await setSetting(WEEKLY_KEY, { ...s, lastError: error }, 'weekly-accounting').catch(() => null)
    recordRun({ name: 'owner-weekly-accounting', ok: false, itemCount: 0, detail: { week: key }, error, ms: Date.now() - started })
    return { ok: false, error, week: key }
  }
}
