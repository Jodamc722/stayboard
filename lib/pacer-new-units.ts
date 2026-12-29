// NEW UNITS TO PACER, end of day: the runner (rules and the email: lib/pacer-new-units-rules).
// Setting app_settings 'pacer_new_units':
//   { on, to[], cc[], hour, since, sent: { [listingId]: 'YYYY-MM-DD' }, lastRun, test[] }
// Sent from Jon's connected Gmail, like the daily Botanica email. (Until 2026-12-26 it used Resend, which production has
// no key for, so every send failed.) `test` = listing ids whose email the next hourly run sends to Jon alone, once.
// OFF until Jon turns it on (Jon's rule: no email goes out without his yes). `since` is set when it is turned on, so
// switching it on never mails the listings created before that. After 6pm ET, each property with newly FINISHED listings
// gets one email. A listing is written down as sent BEFORE its email goes, so a crash can never send it twice.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { sendGmail, foundInSent } from '@/lib/gmail-send'
import { listRecords, readRecord } from '@/lib/owner-onboard-server'
import { unitsOf } from '@/lib/owner-onboard'
import { priceLabsMarks } from '@/lib/pricelabs-setup'
import { siteOrigin } from '@/lib/site-origin'
import { pacerUnit, pickNew, planPacer, propertyKey, pacerHtml, pacerSubject, type PacerUnit, type PacerOnboard } from '@/lib/pacer-new-units-rules'

export const PACER_KEY = 'pacer_new_units'
const FROM = 'jon@stay-hospitality.com'
const TZ = 'America/New_York'
export const ymdET = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)
const hourET = (d = new Date()) => Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(d))

export type PacerCfg = { on: boolean; to: string[]; cc: string[]; hour: number; since: string; sent: Record<string, string>; lastRun?: string; test?: string[] }
// Pacer Revenue (from Kyle's 12-14 Monday meeting email); Jon and Eric copied.
export const PACER_DEFAULT: PacerCfg = { on: false, to: ['kyle@pacerrev.com', 'justin@pacerrev.com'], cc: ['jon@stay-hospitality.com', 'eric@stay-hospitality.com'], hour: 18, since: '', sent: {} }

export async function getPacerCfg(): Promise<PacerCfg> {
  const v = await getSettingFresh<any>(PACER_KEY, null)
  const o = v && typeof v === 'object' ? v : {}
  const list = (x: any, d: string[]) => (Array.isArray(x) ? x.map((s: any) => String(s || '').trim().toLowerCase()).filter((s: string) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(s)) : d)
  return {
    on: o.on === true, to: list(o.to, PACER_DEFAULT.to), cc: list(o.cc, PACER_DEFAULT.cc),
    hour: Number.isInteger(o.hour) && o.hour >= 12 && o.hour <= 23 ? o.hour : PACER_DEFAULT.hour,
    since: typeof o.since === 'string' ? o.since : '', sent: o.sent && typeof o.sent === 'object' ? o.sent : {}, lastRun: o.lastRun,
    ...(Array.isArray(o.test) && o.test.length ? { test: o.test.map(String).slice(0, 20) } : {}),
  }
}

/** The onboarding record behind each listing: live date, a key for the owner, and the owner's own facts once the form is in. */
async function onboardFor(ids: string[]): Promise<Map<string, PacerOnboard>> {
  const want = new Set(ids), out = new Map<string, PacerOnboard>()
  const idx = (await listRecords().catch(() => [])).filter(r => !r.archived)
  const recs = await Promise.all(idx.slice(0, 150).map(r => readRecord(r.code).catch(() => null)))
  for (const rec of recs) {
    if (!rec) continue
    const filled = rec.steps?.find(s => s.key === 'details')?.status === 'done'
    const homes = unitsOf(rec as any)
    const add = (id: string | undefined, i: number) => {
      if (!id || !want.has(id) || out.has(id)) return
      const h = homes[i]
      out.set(id, {
        ownerKey: String(rec.custom?.ownerName || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() || rec.code, liveDate: String(rec.deal?.liveDate || '').slice(0, 10),
        home: filled && h ? { sqft: Number(h.sqft) || 0, bedrooms: Number(h.bedrooms) || 0, bathrooms: Number(h.bathrooms) || 0, guests: Number(h.guests) || 0, beds: h.beds || {} } : null,
      })
    }
    homes.forEach((h, i) => add(h.listingId, i))
    add(rec.attach?.listingId, 0)
  }
  return out
}

/** Our other listed units at the same addresses (not the ones being priced). */
async function neighbours(rows: { id: string; raw: any }[]) {
  const zips = Array.from(new Set(rows.map(r => String(r.raw?.address?.zipcode || '')).filter(Boolean)))
  if (!zips.length) return []
  const mine = new Set(rows.map(r => r.id))
  const { data } = await supabaseAdmin().from('guesty_listings')
    .select('id,nickname,bedrooms,address:raw->address,minNights:raw->terms->minNights,active:raw->active,listed:raw->isListed')
    .in('raw->address->>zipcode', zips).limit(1000)
  return ((data || []) as any[]).filter(l => l.active !== false && l.listed === true && !mine.has(String(l.id)))
    .map(l => ({ key: propertyKey(l.address, String(l.id)), nickname: String(l.nickname || ''), bedrooms: l.bedrooms === null ? null : Number(l.bedrooms), minNights: Number(l.minNights) || null }))
    .sort((a, b) => a.nickname.localeCompare(b.nickname, undefined, { numeric: true }))
}

export async function buildPacerUnits(ids: string[]): Promise<PacerUnit[]> {
  if (!ids.length) return []
  const { data } = await supabaseAdmin().from('guesty_listings').select('id,nickname,raw').in('id', ids)
  const rows = ((data || []) as any[]).map(r => ({ id: String(r.id), nickname: r.nickname, raw: r.raw }))
  const [onboard, near] = await Promise.all([onboardFor(rows.map(r => r.id)), neighbours(rows)])
  return rows.map(r => { const key = propertyKey(r.raw?.address, r.id); return pacerUnit(r, { onboard: onboard.get(r.id) || null, comps: near.filter(n => n.key === key) }) })
}

/** New listings not sent yet, sorted into tonight's emails and what the others are waiting for. */
export async function planTonight(cfg: PacerCfg): Promise<ReturnType<typeof planPacer>> {
  if (!cfg.since) return { emails: [], waiting: [] }
  const { data } = await supabaseAdmin().from('guesty_listings').select('id,active:raw->active,createdAt:raw->>createdAt').gte('raw->>createdAt', cfg.since).limit(300)
  const marks = await priceLabsMarks().catch(() => ({} as Record<string, any>))   // marked = Pacer has priced it already
  const ids = pickNew(((data || []) as any[]).map(r => ({ id: String(r.id), raw: { active: r.active, createdAt: r.createdAt } })), cfg.since, cfg.sent).filter(id => !marks[id])
  return planPacer(await buildPacerUnits(ids), ymdET())
}

export const pacerEmail = (units: PacerUnit[], today = ymdET()) => ({ subject: pacerSubject(units, today), html: pacerHtml(units, today, siteOrigin()) })

/** One property's email. Claims its units first; a failed send gives them back so the next run tries again. */
async function sendProperty(units: PacerUnit[], today: string): Promise<{ sent: string[]; error?: string }> {
  const cfg = await getPacerCfg()
  const go = units.filter(u => !cfg.sent[u.id])
  if (!go.length) return { sent: [] }
  if (!cfg.to.length) return { sent: [], error: 'no recipients' }
  const claim = await setSetting(PACER_KEY, { ...cfg, sent: { ...cfg.sent, ...Object.fromEntries(go.map(u => [u.id, today])) } }, 'pacer-new-units')
  if (!claim.ok) return { sent: [], error: 'not sent, could not write it down first: ' + claim.error }
  const mail = pacerEmail(go, today), started = Math.floor(Date.now() / 1000) - 5
  // inboxCopy: Jon is copied, and Gmail files a message you send yourself only under Sent.
  const r = await sendGmail({ fromEmail: FROM, to: cfg.to, cc: cfg.cc, ...mail, source: 'pacer-new-units', inboxCopy: true })
  if (r.ok && !r.error) return { sent: go.map(u => u.name) }
  // Gmail can take a message and still answer with an error (a dropped connection). If it is in Sent, it went.
  if (!r.ok && (await foundInSent(FROM, mail.subject, started)) === true) return { sent: go.map(u => u.name) }
  const now = await getPacerCfg()
  const back = { ...now.sent }
  for (const u of go) delete back[u.id]
  await setSetting(PACER_KEY, { ...now, sent: back }, 'pacer-new-units')
  return { sent: [], error: r.error || 'not sent' }
}

async function sendAll(emails: PacerUnit[][], today: string) {
  const units: string[] = [], errors: string[] = []
  for (const e of emails) { const r = await sendProperty(e, today); units.push(...r.sent); if (r.error) errors.push(r.error) }
  return { sent: units.length, units, ...(errors.length ? { error: errors.join('; ') } : {}) }
}

/** Send chosen listings now (Jon's "send it"), one email per property, finished or not. Ones already sent are skipped. */
export async function sendPacerNow(ids: string[]): Promise<{ sent: number; error?: string; units?: string[] }> {
  const units = await buildPacerUnits(ids.slice(0, 20))
  if (!units.length) return { sent: 0, error: 'listings not found' }
  const today = ymdET()
  return sendAll(planPacer(units.map(u => ({ ...u, holds: [] })), today).emails, today)
}

/** The email for these listings, to Jon alone, marked [TEST]. Nothing is written down as sent. */
export async function sendPacerTest(ids: string[]): Promise<{ sent: number; error?: string }> {
  const today = ymdET(), units = await buildPacerUnits(ids.slice(0, 20))
  let sent = 0; const errors: string[] = []
  for (const e of planPacer(units.map(u => ({ ...u, holds: [] })), today).emails) {
    const mail = pacerEmail(e, today)
    const r = await sendGmail({ fromEmail: FROM, to: [FROM], subject: '[TEST] ' + mail.subject, html: mail.html, source: 'pacer-new-units-test', inboxCopy: true })
    if (r.ok) sent++; else errors.push(r.error || 'not sent')
  }
  return { sent, ...(errors.length ? { error: errors.join('; ') } : units.length ? {} : { error: 'listings not found' }) }
}

export async function runPacerNewUnits(opts: { force?: boolean } = {}): Promise<{ sent: number; skipped?: string; error?: string; units?: string[]; waiting?: string[]; test?: number }> {
  const cfg = await getPacerCfg()
  if (cfg.test?.length) {
    // Taken off the setting before it goes, so a test is never repeated.
    const { test, ...rest } = cfg
    const w = await setSetting(PACER_KEY, rest, 'pacer-new-units')
    const t = w.ok ? await sendPacerTest(test) : { sent: 0, error: w.error }
    return { sent: 0, test: t.sent, skipped: 'test to Jon only', ...(t.error ? { error: t.error } : {}) }
  }
  if (!cfg.on) return { sent: 0, skipped: 'off' }
  const today = ymdET()
  if (!opts.force && hourET() < cfg.hour) return { sent: 0, skipped: 'before end of day' }
  if (!opts.force && cfg.lastRun === today) return { sent: 0, skipped: 'already ran today' }
  const plan = await planTonight(cfg)
  const waiting = plan.waiting.map(w => `${w.name}: ${w.needs.join(', ')}`)
  const r = await sendAll(plan.emails, today)
  // A failed property is tried again on the next hourly run; the ones that went are already written down.
  if (!r.error) await setSetting(PACER_KEY, { ...(await getPacerCfg()), lastRun: today }, 'pacer-new-units')
  return { ...r, waiting, ...(r.sent || r.error ? {} : { skipped: waiting.length ? 'no finished listings' : 'no new listings' }) }
}
