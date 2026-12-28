// NEW BOOKINGS ON A PROMOTION — the reading and the saving (Jon, 2026-12-22 and 2026-12-28). The rules
// are lib/promo-desk-rules.ts; the Listing desk draws it (components/PromoDesk.tsx).
//
// Rebuilt at the end of every hourly Expedia watch run and by Sync on the desk, and kept in the
// `promo_desk` setting, so opening the desk only reads it. What people answered is its own setting
// (`promo_answers`), so a rebuild can never write over an answer. Reads the reservation mirror only:
// no call to Guesty, no model, nothing sent to anyone. No guest name is read.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { rollupBuilding } from './optimize-score'
import { getSettingFresh, setSetting } from './app-settings'
import { EXPEDIA_KEY, channelLabel, isExpedia, otaPromoLines, cleanState } from './expedia-watch-rules'
import { PROMO_DAYS, addDays, answer, cleanAnswers, cleanSaved, firstSeen, optOutDone, pctOff, promoView, type Answer, type PromoAnswers, type PromoRow, type PromoSaved, type PromoView } from './promo-desk-rules'

export const PROMO_DESK_KEY = 'promo_desk'
export const PROMO_ANSWERS_KEY = 'promo_answers'
/** The first build reads back this far, so a promotion that has run for months is not called new. */
const HISTORY_DAYS = 120

const etDay = (d: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const str = (v: any) => (v == null ? '' : String(v)).trim()
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const isoDaysAgo = (today: string, n: number) => new Date(addDays(today, -n) + 'T00:00:00Z').toISOString()

/** Rebuild the saved picture. Never throws: a failed read keeps the last picture and says so. */
export async function buildPromoDesk(by = 'promo-desk'): Promise<{ ok: boolean; rows: number; error?: string }> {
  const today = etDay()
  let saved: PromoSaved | null = null
  try {
    const sb = supabaseAdmin()
    saved = cleanSaved(await getSettingFresh<unknown>(PROMO_DESK_KEY, null))
    const expedia = cleanState(await getSettingFresh<unknown>(EXPEDIA_KEY, null))
    const cols = 'id, listing_id, source, nights, check_in, created_at, items:raw->money->invoiceItems, adj:raw->money->>fareAccommodationAdjusted'
    const [res, lst] = await Promise.all([
      pageRows<any>((a, b) => sb.from('guesty_reservations').select(cols).eq('status', 'confirmed').gte('check_in', today).gte('created_at', isoDaysAgo(today, PROMO_DAYS + 1)).order('id').range(a, b)),
      pageRows<any>((a, b) => sb.from('guesty_listings').select('id, title, nickname, building').order('id').range(a, b)),
    ])
    const unit = new Map<string, { unit: string; building: string }>()
    for (const l of lst.rows) { const name = str(l.nickname) || str(l.title) || str(l.id); unit.set(str(l.id), { unit: name, building: rollupBuilding(l.building, name) }) }

    /** The promotion on one booking: Expedia's from the notes the watch already read, the rest from its lines. */
    const read = (r: any): { promo: string; off: number | null } => {
      if (isExpedia(r.source)) return { promo: str(expedia.cache[str(r.id)]), off: null }
      const lines = otaPromoLines(r.source, r.items)
      return { promo: lines.map(l => l.name).join(', '), off: lines.length ? Math.round(lines.reduce((n, l) => n + l.off, 0) * 100) / 100 : null }
    }
    const rows: PromoRow[] = []
    for (const r of res.rows) {
      const p = read(r); if (!p.promo || !r.created_at) continue
      const at = unit.get(str(r.listing_id))
      rows.push({
        id: str(r.id), listingId: str(r.listing_id), unit: at?.unit || 'Unknown listing', building: at?.building || '',
        channel: channelLabel(r.source), promo: p.promo, off: p.off, pct: pctOff(p.off, num(r.adj)),
        nights: num(r.nights), booked: etDay(new Date(r.created_at)), checkIn: str(r.check_in).slice(0, 10),
      })
    }

    // When each promotion was first seen. The first build looks back over the season; after that the
    // saved days carry it.
    let first = saved.first
    if (!Object.keys(first).length) {
      const { rows: old } = await pageRows<any>((a, b) => sb.from('guesty_reservations').select('id, source, created_at, items:raw->money->invoiceItems').gte('created_at', isoDaysAgo(today, HISTORY_DAYS)).order('id').range(a, b))
      first = firstSeen({}, old.filter(r => r.created_at).map(r => ({ channel: channelLabel(r.source), promo: read(r).promo, booked: etDay(new Date(r.created_at)) })))
    }
    first = firstSeen(first, rows)
    const r = await setSetting(PROMO_DESK_KEY, { at: new Date().toISOString(), rows, first, error: null } satisfies PromoSaved, by)
    return r.ok ? { ok: true, rows: rows.length } : { ok: false, rows: 0, error: r.error }
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 200)
    if (saved && saved.at) await setSetting(PROMO_DESK_KEY, { ...saved, error }, by)
    return { ok: false, rows: 0, error }
  }
}

/** The answers, or a throw. getSetting answers a failed read with its fallback, and writing back on top of that would wipe every answer. */
async function readAnswers(): Promise<PromoAnswers> {
  const { data, error } = await supabaseAdmin().from('app_settings').select('value').eq('key', PROMO_ANSWERS_KEY).limit(1)
  if (error) throw new Error('Could not read the saved answers: ' + error.message)
  const raw = data && data[0] ? (data[0] as any).value : null
  return cleanAnswers(typeof raw === 'string' && raw ? JSON.parse(raw) : raw)
}

/** What the Listing desk shows. Null before the first build, and on any error, so the rest of the desk still opens. */
export async function promoDeskView(): Promise<PromoView | null> {
  try {
    const [saved, answers] = await Promise.all([getSettingFresh<unknown>(PROMO_DESK_KEY, null).then(cleanSaved), readAnswers()])
    return saved.at ? promoView(saved, answers, etDay()) : null
  } catch { return null }
}

/** "We want it", "Opt out", take it back (v null), or an opt-out done on the booking site. A note to the team; nothing changes in Guesty or on the site. */
export async function answerPromos(x: { ids: string[]; v?: Answer | null; done?: boolean }, by: string): Promise<{ ok: boolean; changed?: number; error?: string }> {
  const answers = await readAnswers(), now = new Date().toISOString()
  const r = x.done ? optOutDone(answers, x.ids, by, now)
    : answer(answers, cleanSaved(await getSettingFresh<unknown>(PROMO_DESK_KEY, null)).rows, x.ids, x.v ?? null, by, now)
  if (!r.changed) return { ok: false, error: 'Those bookings are no longer on the list. Press Sync and try again.' }
  const s = await setSetting(PROMO_ANSWERS_KEY, r.next, by)
  return s.ok ? { ok: true, changed: r.changed } : { ok: false, error: s.error || 'That did not save.' }
}
