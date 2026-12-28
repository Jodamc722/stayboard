// THE EXPEDIA WATCH (Jon, 2026-12-01): reads every Expedia booking, tells the leadership room when
// bookings jump and which promotion is attached, and keeps the same picture on the Listing desk. The
// rules and the words are lib/expedia-watch-rules.ts.
//
// Runs once each morning (app/api/cron/expedia-watch). Bookings come from the reservation mirror; the
// promotion comes from Guesty itself, because the mirror does not keep booking notes: each Expedia
// booking's notes are read once (fifty to a call) and remembered in the `expedia_watch` setting, so a
// morning run reads only the bookings made since the last one. Posts through the Slack outbox as the
// event `expedia_promo`, with its own switch in Users → Slack alerts. Jon asked for it by name, so it
// speaks through the master mute like the listing watch. No model is called: this costs nothing to run.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { rollupBuilding } from './optimize-score'
import { pageRows } from './db-page'
import { guestyGet } from './guesty'
import { getSettingFresh, setSetting } from './app-settings'
import { getSlackRules, BERNADETTE_SLACK_ID, EVE_CHANNELS } from './slack-rules'
import { sendResendEmail } from './resend-send'
import { draft, ccLine } from './slack-queue'
import { recordRun } from './automation-runs'
import { buildPromoDesk } from './promo-desk'

const BOOKING_ALERT_EMAIL = 'bernadette@stay-hospitality.com'
import { channelLabel, otaPromoOf, ALERT_DAYS, EXPEDIA_KEY, cleanState, newPromoBookings, bookingAlert, bookingAlertEmail, type XAlert, isExpedia, isAirbnb, promoOf, study, decide, nextState, watchMessage, windowStart, addDays, PRICE_DAYS, type XBooking, type XPromos, type XStudy } from './expedia-watch-rules'

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
const etDay = (d: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const str = (v: any) => (v == null ? '' : String(v)).trim()
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
/** Bookings that were made: an inquiry or an expired hold is not one; a later cancellation still is. */
const BOOKED = ['confirmed', 'canceled', 'closed']
/** At most this many Guesty calls a run (fifty bookings each): the first run reads nine weeks, a morning run one call. */
const MAX_CALLS = 14
const NOTE_FIELDS = encodeURIComponent('notes source')

async function bookings(today: string): Promise<XBooking[]> {
  const sb = supabaseAdmin()
  const fromIso = new Date(windowStart(today) + 'T00:00:00Z').toISOString()
  const priceIso = new Date(addDays(today, -PRICE_DAYS - 1) + 'T00:00:00Z').toISOString()
  const cols = 'id, listing_id, source, nights, created_at, adj:raw->money->fareAccommodationAdjusted, fare:raw->money->fareAccommodation'
  const [exp, air, lst] = await Promise.all([
    pageRows<any>((a, b) => sb.from('guesty_reservations').select(cols).gte('created_at', fromIso).in('status', BOOKED)
      .or('source.ilike.%expedia%,source.ilike.%hotels%,source.ilike.%orbitz%,source.ilike.%travelocity%,source.ilike.%egencia%').order('id').range(a, b)),
    // Airbnb only for the price comparison, so only the weeks it covers.
    pageRows<any>((a, b) => sb.from('guesty_reservations').select(cols).gte('created_at', priceIso).in('status', BOOKED).ilike('source', 'airbnb%').order('id').range(a, b)),
    pageRows<any>((a, b) => sb.from('guesty_listings').select('id, title, nickname, building').order('id').range(a, b)),
  ])
  const place = new Map<string, string>()
  for (const l of lst.rows) place.set(str(l.id), rollupBuilding(l.building, str(l.nickname) || str(l.title)))
  const out: XBooking[] = []
  const take = (rows: any[], channel: XBooking['channel'], ok: (s: unknown) => boolean) => {
    for (const r of rows) {
      if (!ok(r.source) || !r.created_at) continue
      const listingId = str(r.listing_id)
      out.push({ id: str(r.id), listingId, building: place.get(listingId) || 'Unassigned', day: etDay(new Date(r.created_at)), nights: num(r.nights), fare: num(r.adj) || num(r.fare), channel })
    }
  }
  take(exp.rows, 'expedia', isExpedia)
  take(air.rows, 'airbnb', isAirbnb)
  return out
}

/**
 * The notes of these bookings, read from Guesty fifty at a time. Returns what was learned; a booking
 * Guesty answered about without a promotion is remembered as '' so it is not asked about again.
 */
async function readPromos(ids: string[]): Promise<{ got: XPromos; calls: number; error: string | null }> {
  const got: XPromos = {}
  let calls = 0, whole = false
  try {
    for (let i = 0; i < ids.length && calls < MAX_CALLS; i += 50) {
      const chunk = ids.slice(i, i + 50)
      const filter = '&filters=' + encodeURIComponent(JSON.stringify([{ field: '_id', operator: '$in', value: chunk }]))
      let data = await guestyGet<{ results: any[] }>('/reservations?limit=100&skip=0' + (whole ? '' : '&fields=' + NOTE_FIELDS) + filter)
      calls++
      let rows = Array.isArray(data?.results) ? data.results : []
      // A list call that hands back no notes at all for fifty Expedia bookings is not answering the
      // question: ask once more for the whole records, and keep asking that way.
      if (!whole && rows.length && !rows.some(r => r && r.notes != null) && calls < MAX_CALLS) {
        whole = true
        data = await guestyGet<{ results: any[] }>('/reservations?limit=100&skip=0' + filter)
        calls++
        rows = Array.isArray(data?.results) ? data.results : []
      }
      const seen = new Set<string>()
      for (const r of rows) { const id = str(r?._id || r?.id); if (!id) continue; seen.add(id); got[id] = promoOf(r.notes) }
      // Asked about and not handed back (deleted in Guesty): nothing to learn, so do not ask every morning.
      if (rows.length) for (const id of chunk) if (!seen.has(id)) got[id] = ''
    }
    return { got, calls, error: null }
  } catch (e: any) {
    return { got, calls, error: String(e?.message || e).slice(0, 200) }
  }
}

/** Non-Expedia OTA bookings made in the last ALERT_DAYS with a promotion line, not yet said. */
async function otaPromoBookings(today: string, alerted: Record<string, string>): Promise<{ list: XBooking[]; promos: Record<string, string>; channels: Record<string, string> }> {
  const sb = supabaseAdmin()
  const fromIso = new Date(addDays(today, -ALERT_DAYS - 1) + 'T00:00:00Z').toISOString()
  const { data } = await sb.from('guesty_reservations').select('id, listing_id, source, nights, created_at, items:raw->money->invoiceItems, adj:raw->money->fareAccommodationAdjusted, fare:raw->money->fareAccommodation')
    .gte('created_at', fromIso).in('status', BOOKED).limit(2000)
  const ids = Array.from(new Set((data || []).map((r: any) => str(r.listing_id)).filter(Boolean)))
  const { data: ls } = ids.length ? await sb.from('guesty_listings').select('id, title, nickname, building').in('id', ids) : { data: [] as any[] }
  const place = new Map<string, string>((ls || []).map((l: any) => [str(l.id), rollupBuilding(l.building, str(l.nickname) || str(l.title))]))
  const list: XBooking[] = [], promos: Record<string, string> = {}, channels: Record<string, string> = {}
  const from = addDays(today, -ALERT_DAYS)
  for (const r of data || []) {
    const id = str(r.id), day = r.created_at ? etDay(new Date(r.created_at)) : ''
    if (!id || alerted[id] || day < from) continue
    const promo = otaPromoOf(r.source, r.items)
    if (!promo) continue
    promos[id] = promo; channels[id] = channelLabel(r.source)
    list.push({ id, listingId: str(r.listing_id), building: place.get(str(r.listing_id)) || 'Unassigned', day, nights: num(r.nights), fare: num(r.adj) || num(r.fare), channel: 'airbnb' })
  }
  list.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))
  return { list, promos, channels }
}

export type ExpediaRun = { ok: boolean; posted: boolean; why: string; study?: XStudy; read?: { asked: number; calls: number; left: number; error: string | null }; preview?: string; error?: string }

/**
 * One pass. `reminder` is the morning run (it repeats on Mondays while something is live). `dry` posts
 * nothing and saves nothing but the promotions it read (so the next real run does not read them again).
 */
export async function runExpediaWatch(opts: { reminder?: boolean; dry?: boolean; by?: string } = {}): Promise<ExpediaRun> {
  const started = Date.now(), by = opts.by || 'expedia-watch'
  try {
    const today = etDay(), nowIso = new Date().toISOString()
    const [all, rules, raw] = await Promise.all([bookings(today), getSlackRules(), getSettingFresh<unknown>(EXPEDIA_KEY, null)])
    const state = cleanState(raw)
    const exp = all.filter(b => b.channel === 'expedia')
    // Newest first, so a short budget reads this week before the history.
    const todo = exp.filter(b => !(b.id in state.cache)).sort((a, b) => b.day.localeCompare(a.day) || b.id.localeCompare(a.id)).map(b => b.id)
    const r = todo.length ? await readPromos(todo) : { got: {} as XPromos, calls: 0, error: null as string | null }
    // Keep what is still inside the window; the rest has aged out.
    const inWindow = new Set(exp.map(b => b.id))
    const cache: XPromos = {}
    for (const id of Object.keys(state.cache)) if (inWindow.has(id)) cache[id] = state.cache[id]
    for (const id of Object.keys(r.got)) if (inWindow.has(id)) cache[id] = r.got[id]
    const read = { asked: todo.length, calls: r.calls, left: todo.filter(id => !(id in r.got)).length, error: r.error }

    const s = study(all, cache, today)
    const d = decide(s, state, today, !!opts.reminder)
    const channelId = rules.leadershipChannel || rules.opsChannel || rules.defaultChannel || rules.firehose
    const audience = rules.leadership.length ? rules.leadership : rules.core
    const { body, summary } = watchMessage(s, d, APP_URL, ccLine(audience))

    if (opts.dry) {
      // The reading is the slow part; keep it. Nothing else about the state moves on a dry run.
      if (Object.keys(r.got).length) await setSetting(EXPEDIA_KEY, { ...state, cache }, by)
      return { ok: true, posted: false, why: d.post ? 'would post: ' + d.why : d.why, study: s, read, preview: body }
    }
    let posted = false, why = d.why
    if (d.post) {
      if (!channelId) why = 'no leadership channel set'
      else {
        const res = await draft({
          eventKey: 'expedia_promo',
          // A new promotion or a new jump is its own message; the Monday reminder is one per day.
          groupKey: 'expedia:' + today + ':' + (d.newPromos.length || d.newJumps.length ? 'new:' + d.newPromos.concat(d.newJumps).sort().join(',').slice(0, 120) : 'weekly'),
          channelId, body, summary, audience, itemCount: s.buildings.filter(b => b.jump || b.onPromo > 0).length,
        }, rules)
        posted = !!(res as any).ok
        if (!posted) why = String((res as any).reason || 'not sent')
      }
    }
    // EACH NEW BOOKING ON A PROMOTION (Jon, 2026-12-09), one short line each, said once.
    const fresh = newPromoBookings(all, cache, state.alerted || {}, today)
    // Every other OTA's promotions ride the same alert: read off the booking's own discount lines.
    const ota = await otaPromoBookings(today, state.alerted || {})
    const promoOfId: Record<string, string> = { ...ota.promos }
    for (const b of fresh) promoOfId[b.id] = cache[b.id]
    const chanOf: Record<string, string> = { ...ota.channels }
    fresh.push(...ota.list)
    const alertedNow: Record<string, string> = {}
    // WHERE THEY GO (Jon, 2026-12-09): the customer care room AND #leadership, tagging Bernadette,
    // plus an email to her. Each booking is said once; it counts as said if any of the three landed.
    const rooms = Array.from(new Set([EVE_CHANNELS.ccsJon, rules.leadershipChannel].filter(Boolean) as string[]))
    if (fresh.length && rooms.length) {
      const ids = Array.from(new Set(fresh.map(b => b.listingId))).filter(Boolean)
      const { data: ls } = ids.length ? await supabaseAdmin().from('guesty_listings').select('id, nickname, title').in('id', ids) : { data: [] as any[] }
      const unit = new Map<string, string>((ls || []).map((l: any) => [str(l.id), str(l.nickname) || str(l.title)]))
      const list: XAlert[] = fresh.map(b => ({ id: b.id, unit: unit.get(b.listingId) || '', building: b.building, day: b.day, nights: b.nights, fare: b.fare, promo: promoOfId[b.id], channel: chanOf[b.id] || 'Expedia' }))
      const msg = bookingAlert(list, APP_URL, ccLine([BERNADETTE_SLACK_ID]))
      const key = fresh.map(b => b.id).sort().join(',').slice(0, 150)
      let landed = false
      for (const room of rooms) {
        const res = await draft({ eventKey: 'expedia_promo', groupKey: 'expedia-booking:' + room + ':' + key, channelId: room, body: msg.body, summary: msg.summary, audience: [BERNADETTE_SLACK_ID], itemCount: list.length }, rules)
        if ((res as any).ok) landed = true
      }
      const mail = bookingAlertEmail(list, APP_URL)
      const sent = await sendResendEmail({ to: [BOOKING_ALERT_EMAIL], subject: mail.subject, html: mail.html })
      if (sent.ok) landed = true
      if (landed) for (const b of fresh) alertedNow[b.id] = today
    }
    const next = nextState(s, state, today, nowIso, posted, cache)
    next.alerted = { ...next.alerted, ...alertedNow }
    next.lastError = r.error
    await setSetting(EXPEDIA_KEY, next, by)
    // The Listing desk's "New bookings on a promotion", rebuilt off what this run just read. Sends nothing, never throws.
    await buildPromoDesk(by)
    recordRun({ name: 'expedia-watch', ok: true, itemCount: s.week, detail: { week: s.week, typical: s.typical, promos: s.promos.filter(p => p.week > 0).map(p => p.name + ' ' + p.week), jumps: s.buildings.filter(b => b.jump).map(b => b.building), posted, why, read }, error: r.error, ms: Date.now() - started })
    return { ok: true, posted, why, study: s, read }
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 300)
    if (!opts.dry) recordRun({ name: 'expedia-watch', ok: false, itemCount: 0, detail: null, error, ms: Date.now() - started })
    return { ok: false, posted: false, why: '', error }
  }
}

/** What the Listing desk shows: the last picture the watch drew, and when. */
export async function expediaDeskView(): Promise<{ study: XStudy; at: string | null } | null> {
  try {
    const st = cleanState(await getSettingFresh<unknown>(EXPEDIA_KEY, null))
    return st.last ? { study: st.last, at: st.lastRun } : null
  } catch { return null }
}
