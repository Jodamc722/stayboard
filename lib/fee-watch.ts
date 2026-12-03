// THE CLEANING FEE WATCH (Jon, 2026-12-02): every booking that came in with a cleaning fee well under
// the fee on its listing, flagged on the Listing desk and said in the leadership room. The rules, the
// math and the words are lib/fee-watch-rules.ts.
//
// Runs every two hours (app/api/cron/fee-watch) off the reservation mirror, which is five minutes
// behind Guesty, so a wrong fee on a channel is seen the same day and not nine days later. Posts
// through the Slack outbox as the event `low_cleaning_fee`, with its own switch in Users → Slack
// alerts. Jon asked for it by name, so it speaks through the master mute like the listing watch.
// No model is called and Guesty is not called: this costs nothing to run.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { rollupBuilding } from './optimize-score'
import { pageRows } from './db-page'
import { getSettingFresh, setSetting } from './app-settings'
import { getSlackRules } from './slack-rules'
import { draft, ccLine } from './slack-queue'
import { recordRun } from './automation-runs'
import { FEE_EXEMPT_KEY } from './admin-desk'
import { cleaningFeeOf } from './admin-desk-shared'
import { FEE_WATCH_KEY, cleanState, serviceOf, study, decide, nextState, watchMessage, windowStart, addDays, type FBooking, type FStudy } from './fee-watch-rules'

const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://lighthouse-stay.vercel.app').replace(/\/+$/, '')
const etDay = (d: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const str = (v: any) => (v == null ? '' : String(v)).trim()
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

async function bookings(today: string): Promise<FBooking[]> {
  const sb = supabaseAdmin()
  // A day early, so a booking made late on the first evening (Eastern) is not lost to the UTC date.
  const fromIso = new Date(addDays(windowStart(today), -1) + 'T00:00:00Z').toISOString()
  const [res, lst, exempt] = await Promise.all([
    // Confirmed only: a canceled booking charged nobody, and Guesty's "closed" Airbnb rows are $0 shells.
    pageRows<any>((a, b) => sb.from('guesty_reservations').select('id, listing_id, source, nights, created_at, check_in, confirmation_code, fee:raw->money->fareCleaning, items:raw->money->invoiceItems')
      .gte('created_at', fromIso).eq('status', 'confirmed').order('id').range(a, b)),
    pageRows<any>((a, b) => sb.from('guesty_listings').select('id, title, nickname, building, rawPrices:raw->prices, rawFinFee:raw->financials->cleaningFee').order('id').range(a, b)),
    getSettingFresh<Record<string, any>>(FEE_EXEMPT_KEY, {}).catch(() => ({} as Record<string, any>)),
  ])
  const L = new Map<string, { name: string; building: string; fee: number | null }>()
  for (const l of lst.rows) { const name = str(l.nickname) || str(l.title); L.set(str(l.id), { name, building: rollupBuilding(l.building, name), fee: cleaningFeeOf(l.rawPrices, l.rawFinFee) }) }
  const out: FBooking[] = []
  for (const r of res.rows) {
    const l = L.get(str(r.listing_id))
    if (!l || !r.created_at) continue
    out.push({ id: str(r.id), code: str(r.confirmation_code), name: l.name, building: l.building || 'Unassigned', source: str(r.source), day: etDay(new Date(r.created_at)), checkIn: str(r.check_in).slice(0, 10), nights: num(r.nights), charged: num(r.fee), service: serviceOf(r.items), listingFee: l.fee, ...((exempt || {})[str(r.listing_id)] ? { exempt: true } : {}) })
  }
  return out
}

export type FeeRun = { ok: boolean; posted: boolean; why: string; study?: FStudy; preview?: string; error?: string }

/** One pass. `dry` posts nothing and changes nothing: it returns the picture and the message as they would read now. */
export async function runFeeWatch(opts: { dry?: boolean; by?: string } = {}): Promise<FeeRun> {
  const started = Date.now(), by = opts.by || 'fee-watch'
  try {
    const today = etDay(), nowIso = new Date().toISOString()
    const [all, rules, raw] = await Promise.all([bookings(today), getSlackRules(), getSettingFresh<unknown>(FEE_WATCH_KEY, null)])
    const state = cleanState(raw)
    const s = study(all, today)
    const d = decide(s, state, today)
    const channelId = rules.leadershipChannel || rules.opsChannel || rules.defaultChannel || rules.firehose
    const audience = rules.leadership.length ? rules.leadership : rules.core
    const { body, summary } = watchMessage(s, d.fresh, APP_URL, ccLine(audience))
    if (opts.dry) return { ok: true, posted: false, why: d.post ? 'would post: ' + d.why : d.why, study: s, preview: s.flags.length ? body : '' }
    let posted = false, why = d.why
    if (d.post) {
      if (!channelId) why = 'no leadership channel set'
      else {
        const res = await draft({
          eventKey: 'low_cleaning_fee',
          // New bookings get their own message; the Monday recap is one per day.
          groupKey: 'fee:' + today + ':' + (d.fresh.length ? 'new:' + d.fresh.slice().sort().join(',').slice(0, 120) : 'weekly'),
          channelId, body, summary, audience, itemCount: s.flags.length,
        }, rules)
        posted = !!(res as any).ok
        if (!posted) why = String((res as any).reason || 'not sent')
      }
    }
    await setSetting(FEE_WATCH_KEY, nextState(s, state, today, nowIso, posted), by)
    recordRun({ name: 'fee-watch', ok: true, itemCount: s.flags.length, detail: { looked: s.looked, flags: s.flags.length, short: s.short, fresh: d.fresh.length, groups: s.groups.slice(0, 8).map(g => g.building + ' ' + g.channel + ' ' + g.n), bundled: s.bundled, posted, why }, error: null, ms: Date.now() - started })
    return { ok: true, posted, why, study: s }
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 300)
    if (!opts.dry) recordRun({ name: 'fee-watch', ok: false, itemCount: 0, detail: null, error, ms: Date.now() - started })
    return { ok: false, posted: false, why: '', error }
  }
}

/** What the Listing desk shows: the last picture the watch drew, and when. */
export async function feeDeskView(): Promise<{ study: FStudy; at: string | null } | null> {
  try {
    const st = cleanState(await getSettingFresh<unknown>(FEE_WATCH_KEY, null))
    return st.last ? { study: st.last, at: st.lastRun } : null
  } catch { return null }
}
