// NEW UNITS TO PACER, end of day: the runner (rules and the email: lib/pacer-new-units-rules).
// Setting app_settings 'pacer_new_units':
//   { on, to[], cc[], hour, since, sent: { [listingId]: 'YYYY-MM-DD' }, lastRun }
// OFF until Jon turns it on (Jon's rule: no email goes out without his yes). `since` is set when it is turned on, so
// switching it on never mails the listings created before that. Each listing is sent once, in the email for the day
// it was created (or the next run after it, if the run that day missed it).
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { sendResendEmail } from '@/lib/resend-send'
import { listRecords, readRecord } from '@/lib/owner-onboard-server'
import { unitsOf } from '@/lib/owner-onboard'
import { priceLabsMarks } from '@/lib/pricelabs-setup'
import { pacerUnit, pickNew, pacerHtml, pacerSubject, type PacerUnit, type PacerOnboard, type PacerComp } from '@/lib/pacer-new-units-rules'

export const PACER_KEY = 'pacer_new_units'
const TZ = 'America/New_York'
const ymdET = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)
const hourET = (d = new Date()) => Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(d))

export type PacerCfg = { on: boolean; to: string[]; cc: string[]; hour: number; since: string; sent: Record<string, string>; lastRun?: string }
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
  }
}

/** The onboarding record behind a listing: owner, live date, fee and what the owner said about the home. */
async function onboardFor(listingId: string): Promise<PacerOnboard | null> {
  const idx = (await listRecords().catch(() => [])).filter(r => !r.archived)
  const order = [...idx.filter(r => r.listingId === listingId), ...idx.filter(r => r.listingId !== listingId)].slice(0, 120)
  for (const row of order) {
    const rec = await readRecord(row.code).catch(() => null)
    if (!rec) continue
    const homes = unitsOf(rec as any)
    let i = homes.findIndex(h => h.listingId === listingId)
    if (i < 0 && rec.attach?.listingId === listingId) i = 0
    if (i < 0) continue
    const h = homes[i] || null
    return {
      ownerName: String(rec.custom?.ownerName || ''), liveDate: String(rec.deal?.liveDate || ''), fee: typeof rec.deal?.fee === 'number' ? rec.deal.fee : null,
      home: h ? { sqft: Number(h.sqft) || 0, bedrooms: Number(h.bedrooms) || 0, bathrooms: Number(h.bathrooms) || 0, guests: Number(h.guests) || 0, beds: h.beds || {}, parking: String(h.parking || '') } : null,
    }
  }
  return null
}

async function compsFor(listingId: string, building: string | null): Promise<PacerComp[]> {
  if (!building) return []
  const { data } = await supabaseAdmin().from('guesty_listings').select('id,nickname,raw').eq('building', building).neq('id', listingId).limit(60)
  return ((data || []) as any[]).filter(l => l.raw?.active !== false)
    .map(l => ({ nickname: String(l.nickname || ''), bedrooms: Number.isFinite(Number(l.raw?.bedrooms)) ? Number(l.raw.bedrooms) : null, basePrice: Number(l.raw?.prices?.basePrice) || null, cleaningFee: Number(l.raw?.prices?.cleaningFee) || null, minNights: Number(l.raw?.terms?.minNights) || null }))
    .sort((a, b) => a.nickname.localeCompare(b.nickname, undefined, { numeric: true }))
}

/** The brief for given listings (the preview uses this too). */
export async function buildPacerUnits(ids: string[]): Promise<PacerUnit[]> {
  if (!ids.length) return []
  const { data } = await supabaseAdmin().from('guesty_listings').select('id,nickname,building,raw').in('id', ids)
  const marks = await priceLabsMarks().catch(() => ({} as Record<string, any>))
  const out: PacerUnit[] = []
  for (const id of ids) {
    const row = ((data || []) as any[]).find(r => String(r.id) === id)
    if (!row) continue
    const [onboard, comps] = await Promise.all([onboardFor(id), compsFor(id, row.building || null)])
    out.push(pacerUnit({ id, nickname: row.nickname, building: row.building, raw: row.raw }, { pricelabs: !!marks[id], onboard, comps }))
  }
  return out
}

/** Listings created on or after `since` (ISO) that this would send now. */
export async function pendingPacerIds(cfg: PacerCfg): Promise<string[]> {
  if (!cfg.since) return []
  const { data } = await supabaseAdmin().from('guesty_listings').select('id,raw:raw').gte('raw->>createdAt', cfg.since).limit(200)
  return pickNew(((data || []) as any[]).map(r => ({ id: String(r.id), raw: r.raw })), cfg.since, cfg.sent).slice(0, 15)
}

/** Send the brief for chosen listings now (Jon's "send it" for a listing created before the email was on). Records them
 *  as sent so the nightly run does not send them again. */
export async function sendPacerNow(ids: string[]): Promise<{ sent: number; error?: string; units?: string[] }> {
  const cfg = await getPacerCfg()
  if (!cfg.to.length) return { sent: 0, error: 'no recipients' }
  const units = await buildPacerUnits(ids.slice(0, 10))
  if (!units.length) return { sent: 0, error: 'listings not found' }
  const today = ymdET()
  const r = await sendResendEmail({ to: cfg.to, cc: cfg.cc, subject: pacerSubject(units, today), html: pacerHtml(units, today), replyTo: ['jon@stay-hospitality.com', 'eric@stay-hospitality.com'] })
  if (!r.ok) return { sent: 0, error: r.error }
  const fresh = await getPacerCfg()
  const saved = await setSetting(PACER_KEY, { ...fresh, sent: { ...fresh.sent, ...Object.fromEntries(units.map(u => [u.id, today])) } }, 'pacer-new-units')
  return { sent: units.length, units: units.map(u => u.nickname), ...(saved.ok ? {} : { error: 'sent, but could not record it: ' + saved.error }) }
}

export async function runPacerNewUnits(opts: { force?: boolean } = {}): Promise<{ sent: number; skipped?: string; error?: string; units?: string[] }> {
  const cfg = await getPacerCfg()
  if (!cfg.on) return { sent: 0, skipped: 'off' }
  if (!cfg.to.length) return { sent: 0, skipped: 'no recipients' }
  const today = ymdET()
  if (!opts.force && hourET() < cfg.hour) return { sent: 0, skipped: 'before end of day' }
  if (!opts.force && cfg.lastRun === today) return { sent: 0, skipped: 'already ran today' }
  const ids = await pendingPacerIds(cfg)
  if (!ids.length) {
    await setSetting(PACER_KEY, { ...cfg, lastRun: today }, 'pacer-new-units')
    return { sent: 0, skipped: 'no new listings' }
  }
  const units = await buildPacerUnits(ids)
  if (!units.length) return { sent: 0, skipped: 'listings not readable' }
  const r = await sendResendEmail({ to: cfg.to, cc: cfg.cc, subject: pacerSubject(units, today), html: pacerHtml(units, today), replyTo: ['jon@stay-hospitality.com', 'eric@stay-hospitality.com'] })
  if (!r.ok) return { sent: 0, error: r.error }
  // Written down right away: a failed save would send the same units again tomorrow, so retry once and say so.
  const next: PacerCfg = { ...cfg, lastRun: today, sent: { ...cfg.sent, ...Object.fromEntries(units.map(u => [u.id, today])) } }
  let saved = await setSetting(PACER_KEY, next, 'pacer-new-units')
  if (!saved.ok) saved = await setSetting(PACER_KEY, next, 'pacer-new-units')
  if (!saved.ok) return { sent: units.length, error: 'sent, but could not record it: ' + saved.error, units: units.map(u => u.nickname) }
  return { sent: units.length, units: units.map(u => u.nickname) }
}
