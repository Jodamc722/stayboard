import { NextRequest, NextResponse } from 'next/server'
import { syncReservations } from '@/lib/guesty'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { bustOpsDay } from '@/lib/ops-day'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'

export const dynamic = 'force-dynamic'
// 300, not 60 (2026-09-28 audit #13): a recovery pass pages up to 80 times; a function killed at
// 60s writes nothing, so a feed stuck in recovery would never have cleared its own error.
export const maxDuration = 300

// KEEP THE BOOKING FEED FRESH.
//
// Why this route exists at all: the same job was first wired as a cron on
// "/api/sync/guesty?only=reservations&fast=1". That cron never fired — the working crons in this
// repo all point at a bare path, and the booking feed sat 65 minutes stale while the Breezeway one
// (a bare path, same schedule style) stayed at 5 minutes. A stale booking feed is how a walk-in
// reaches the property before the sheet does, so this gets its own plain path.
//
// Auth: the scheduler's bearer, or a signed-in admin (lib/cron-auth requireCron).
async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const started = Date.now()
  const full = new URL(req.url).searchParams.get('full') === '1'
  let since: string | null = null
  let mode: 'incremental' | 'recovery' | 'bootstrap' | 'full-window' = 'full-window'
  if (!full) {
    const sb = supabaseAdmin()
    const { data: st, error: stErr } = await sb.from('guesty_sync_status')
      .select('last_sync_at,last_error').eq('entity', 'reservations').maybeSingle()
    if (st && st.last_sync_at) {
      // 30-minute overlap so a booking that lands mid-run is never skipped. A recorded error means
      // the watermark cannot be trusted to the minute — but it is still a floor, so the overlap
      // widens to 6 hours instead of falling back to the whole 80-page window on every 5-minute run
      // (which is how one bad error could wedge the feed: every run too long, the error never
      // cleared).
      mode = st.last_error ? 'recovery' : 'incremental'
      const backMin = st.last_error ? 6 * 60 : 30
      since = new Date(new Date(st.last_sync_at).getTime() - backMin * 60_000).toISOString()
    } else if (!stErr) {
      // No watermark at all yet: one full-window run that is allowed to set it.
      mode = 'bootstrap'
    }
  }
  try {
    const n = await syncReservations(mode === 'incremental' ? 20 : 80, since, { stamp: mode !== 'full-window', shadow: true })
    // SALATO BOOKING WATCH (Jon, 2026-09-24): every new Salato booking into #vr-customercareteam with
    // @channel, and a one-night booking flagged as not permitted and chased until it is canceled.
    // Right after the sync, so the post is minutes behind Guesty. See lib/salato-watch.ts.
    let salato: any = null
    try { const { runSalatoWatch } = await import('@/lib/salato-watch'); const w = await runSalatoWatch({ fromCron: true }); salato = { announced: w.announced, oneNight: w.oneNight, nudged: w.nudged, resolved: w.resolved, error: w.error, skipped: w.skipped } } catch (e: any) { salato = { error: String(e?.message || e).slice(0, 120) } }
    // NEW SALATO BOOKINGS BY EMAIL (Jon, 2026-10-28): every new booking to the front desk list, with
    // the board link. Own try: an email hiccup never fails the booking feed. lib/salato-new-bookings.ts.
    // CANCELLATIONS (Jon, 2026-12-23): each new one, once, to the market housekeeping room. lib/cancel-watch.ts.
    let cancels: any = null
    try { const { runCancelWatch } = await import('@/lib/cancel-watch'); cancels = await runCancelWatch() } catch (e: any) { cancels = { error: String(e?.message || e).slice(0, 120) } }
    let salatoEmail: any = null
    try { const { runSalatoNewBookingEmail } = await import('@/lib/salato-new-bookings'); const m = await runSalatoNewBookingEmail(); salatoEmail = { fresh: m.fresh, sent: m.sent, seeded: m.seeded, skipped: m.skipped, error: m.error } } catch (e: any) { salatoEmail = { error: String(e?.message || e).slice(0, 120) } }
    // OPEN FOLIOS, HOURLY (Jon, 2026-10-21: "if we fix the folio it should update the report"). The
    // Expedia fee breakouts the Statements desk is waiting on are re-pulled from Guesty once an hour,
    // because a folio edit does not reliably move a reservation's lastUpdatedAt and this feed would
    // otherwise never see it. Own try: a Guesty hiccup here never fails the booking feed.
    let folios: any = null
    try { const { refreshOpenFolios } = await import('@/lib/folio-refresh'); folios = await refreshOpenFolios({ minMinutes: 55, source: 'cron' }) } catch (e: any) { folios = { error: String(e?.message || e).slice(0, 120) } }
    // BANNED GUESTS (Jon, 2026-10-21): a booking by anyone marked Banned on the Guests tab rings the
    // ops team's bell within minutes. Own try, like the two above. See lib/banned-guests.ts.
    let banned: any = null
    try { const { runBannedWatch } = await import('@/lib/banned-guests'); const b = await runBannedWatch(); banned = { hits: b.hits, notified: b.notified, skipped: b.skipped } } catch (e: any) { banned = { error: String(e?.message || e).slice(0, 120) } }
    // MID-STAY CANCELLATIONS (Jon, 2026-11-05): a guest who cancels during the stay → one post in the
    // customer care room asking CCS to block the unit for the day ("Canceled") and tell the team.
    // Own try, like the rest. See lib/midstay-cancel.ts.
    let midstay: any = null
    try { const { runMidstayCancelWatch } = await import('@/lib/midstay-cancel'); const m = await runMidstayCancelWatch(); midstay = { found: m.found, posted: m.posted, held: m.held, error: m.error } } catch (e: any) { midstay = { error: String(e?.message || e).slice(0, 120) } }
    // THE CALENDAR LINK'S RETRY (Jon, 2026-11-25: "prevent failures … double bookings can disrupt everything"): a room
    // whose Guesty ⇄ Cloudbeds write failed is tried again here every five minutes. Nothing pending → one settings read.
    let calendarLink: any = null
    try { const { retryPending } = await import('@/lib/garden/calendar-link'); calendarLink = await retryPending() } catch (e: any) { calendarLink = { error: String(e?.message || e).slice(0, 120) } }
    // …and its safety net: a whole pass and the audit, each at most every 25 minutes (see safetyNet).
    try { const { safetyNet } = await import('@/lib/garden/calendar-link'); calendarLink = { ...(calendarLink || {}), net: await safetyNet() } } catch (e: any) { calendarLink = { ...(calendarLink || {}), netError: String(e?.message || e).slice(0, 120) } }
    return NextResponse.json({ ranAt: new Date().toISOString(), mode, reservations: n, salato, salatoEmail, cancels, folios, banned, midstay, calendarLink, elapsed_ms: Date.now() - started })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

// RECEIPT (2026-09-28): every run, so "did the booking feed run" has an answer that is not an
// inference from guesty_sync_status.
const receipted = withRouteReceipt<NextRequest>('reservations', run, { count: (b) => (typeof b.reservations === 'number' ? b.reservations : undefined) })
// Bust the day only when a run actually brought bookings in (2026-09-29): this used to purge it on
// every call — an anonymous 401 and a quiet 0-booking run included — and each purge is a full
// Command Center / Today in Ops rebuild for the next viewer.
async function runAndBust(req: NextRequest) {
  const res = await receipted(req)
  if (res.ok) {
    const b = await res.clone().json().catch(() => null)
    if (!b || b.reservations !== 0) bustOpsDay()
  }
  return res
}
export async function GET(req: NextRequest) { return runAndBust(req) }
export async function POST(req: NextRequest) { return runAndBust(req) }
