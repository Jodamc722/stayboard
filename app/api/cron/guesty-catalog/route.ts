// LISTINGS EVERY TWO HOURS, AND THE WIDER PASS TWICE A DAY.
//
// Jon, 2026-12-30: "Refresh it more often", then "I would do every 2 hours". Twice a day was the schedule from
// 2026-09-18, so at 8:36 PM Lighthouse still said Elser 4313 was off Airbnb: its copy was from 11:03 AM. Now this runs at
// three past every second hour (1:03, 3:03, 5:03… Eastern in winter) and re-reads every listing (4 requests; the pace and
// the reasons are in lib/listing-refresh-rules). The first run after 4:00 and 16:00
// UTC is the wider pass it always was: custom fields, the listing watch, the owner step. One route and one schedule
// entry for both on purpose: Vercel allows 100 cron entries and the project has 98.
//
// The short run writes the receipt 'listing-refresh', the wider pass 'guesty-catalog'.
//
// History (2026-09-18):
// /api/sync/guesty used to run every two hours and re-sync reservations (already every 5 min),
// conversations (every 15), reviews (their own job) and messages — the same work three times over
// on a 60-second function that could not finish it. Listings and custom fields are the only
// entities nothing else syncs, so that is all the schedule asks for now. The manual "Sync now"
// button still runs the whole set through /api/sync/guesty.
import { NextRequest, NextResponse } from 'next/server'
import { GuestyBusy, runFullSync, syncListingsDetailed, noteListingsError, listingsRefreshedAt } from '@/lib/guesty'
import { CHANNELS_MOVED_KEY, channelCheckDue, fullPassDue, countKeys, isLate } from '@/lib/listing-refresh-rules'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { revalidateTag } from 'next/cache'
import { requireCron, tooSoon } from '@/lib/cron-auth'
import { recordRun } from '@/lib/automation-runs'
import { runChannelCheck } from '@/lib/channel-check'
import { runListingWatch } from '@/lib/listing-watch'
import { runOwnerPortalAuto } from '@/lib/owner-portal-auto'
import { buildChannelHealth, readSnapshot, type ChannelHealth } from '@/lib/channel-health'
import { getSettingFresh } from '@/lib/app-settings'

export const dynamic = 'force-dynamic'
export const maxDuration = 180

async function wideDue(): Promise<boolean> {
  try {
    const last = async (okOnly: boolean) => {
      let q = supabaseAdmin().from('automation_runs').select('ran_at').eq('name', 'guesty-catalog')
      if (okOnly) q = q.eq('ok', true)
      const { data, error } = await q.order('ran_at', { ascending: false }).limit(1)
      if (error) throw error
      return ((data || []) as { ran_at: string }[])[0]?.ran_at || null
    }
    const [ok, tried] = await Promise.all([last(true), last(false)])
    return fullPassDue(new Date(), ok, tried)
  } catch { return false }   // the receipts can't be read: keep the listings fresh and leave the wider pass to the next run
}

/** The channel check, only when a booking-site connection moved after the last one looked (whoever pulled it in). */
async function checkChannelsIfOwed() {
  try {
    const [moved, snap] = await Promise.all([getSettingFresh<{ at?: string }>(CHANNELS_MOVED_KEY, {}), readSnapshot()])
    return channelCheckDue(moved.at, snap?.at) ? await runChannelCheck() : 'nothing moved'
  } catch (e: any) { return { ok: false, error: String(e?.message || e).slice(0, 200) } }   // still owed; the next run tries again
}

/** The two-hour run: every listing, then the channel check when it is owed, even if the pull stopped halfway. */
async function refreshListings() {
  const t0 = Date.now()
  try {
    // Short on requests: give way, let Guesty's one-minute count start over, and try once more. Two hours is too long to wait.
    const r = await syncListingsDetailed({ gentle: true }).catch(async (e: any) => {
      if (!(e instanceof GuestyBusy)) throw e
      await new Promise(ok => setTimeout(ok, 65_000))
      return syncListingsDetailed({ gentle: true })
    })
    const detail = { listings: r.total, fresh: r.fresh.length, changed: r.changed.length, held: r.held.length, fields: countKeys(r.changed), requests: r.requests, guestyLeft: r.quota }
    await recordRun({ name: 'listing-refresh', ok: true, itemCount: r.fresh.length + r.changed.length, detail, ms: Date.now() - t0 })
    if (r.fresh.length || r.changed.length) { try { revalidateTag('portfolio') } catch { /* it expires on its own in 2 minutes */ } }
    const channels = await checkChannelsIfOwed()
    return NextResponse.json({ ok: true, scope: 'listings', elapsed_ms: Date.now() - t0, ...detail, channels })
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 300)
    await recordRun({ name: 'listing-refresh', ok: false, itemCount: 0, error, ms: Date.now() - t0 })
    // One missed run can mend itself on the next. The feed is only marked unwell once the copy is really late.
    if (isLate(await listingsRefreshedAt().catch(() => null))) await noteListingsError(error).catch(() => {})
    const channels = await checkChannelsIfOwed()
    return NextResponse.json({ ok: false, scope: 'listings', error, channels, elapsed_ms: Date.now() - t0 })
  }
}

export async function GET(req: NextRequest) {
  // The scheduler's bearer, or a signed-in admin. The x-vercel-cron header alone is spoofable and
  // is not accepted (probed anonymously 2026-09-18).
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  // The scheduler gets the short run unless the wider pass is due; a person pressing it by hand gets the wider one.
  if (gate.viaSecret && !(await wideDue())) {
    const again = await tooSoon('listing-refresh', 4)
    return again ? NextResponse.json({ ok: true, ...again }) : refreshListings()
  }
  // Whoever the caller is, the catalog does not change by the minute.
  const skip = await tooSoon('guesty-catalog', 20)
  if (skip) return NextResponse.json({ ok: true, ...skip })
  const started = Date.now()
  const result = await runFullSync(false, { catalogOnly: true })
  recordRun({ name: 'guesty-catalog', ok: result.errors.length === 0, itemCount: result.listings + result.custom_fields, detail: result, error: result.errors.join('; ') || null, ms: Date.now() - started })
  // THE CHANNEL TRIGGER RIDES ON THIS SYNC (Jon, 2026-09-18). raw.integrations only changes when
  // the listings were just re-pulled, so this is the one moment a comparison with the last snapshot
  // can find anything. Never allowed to fail the sync.
  let channels: any = 'skipped — the listings did not sync, so there is nothing new to compare'
  // Built once and handed to both checks below: it is the slowest read of the two.
  let health: ChannelHealth | undefined
  if (result.listings > 0 || result.errors.length === 0) {
    health = await buildChannelHealth().catch(() => undefined)
    channels = await runChannelCheck(health ? { health } : undefined).catch((e: any) => ({ ok: false, error: String(e?.message || e).slice(0, 200) }))
  }
  // THE LISTING WATCH RIDES ON IT TOO (Jon, 2026-11-24): a cleaning fee or an Airbnb connection can only
  // have changed in what this sync just wrote. Here it speaks only about a listing that is new to a
  // list; the daily reminder is its own morning run (app/api/cron/listing-watch). Never fails the sync.
  let watch: any = 'skipped'
  if (result.listings > 0 || result.errors.length === 0) {
    watch = await runListingWatch({ by: 'guesty-catalog', health }).catch((e: any) => ({ ok: false, error: String(e?.message || e).slice(0, 200) }))
  }
  // THE GUESTY OWNER, MADE WHEN THE LISTING IS (Jon, 2026-12-09): a new listing that fits an owner onboarding
  // is put on that owner in Guesty (created if Guesty has none). No invite is sent. Never fails the sync.
  let owners: any = 'skipped'
  if (result.listings > 0 || result.errors.length === 0) {
    owners = await runOwnerPortalAuto({ by: 'guesty-catalog' }).catch((e: any) => ({ ok: false, error: String(e?.message || e).slice(0, 200) }))
  }
  return NextResponse.json({ ok: true, scope: 'catalog', elapsed_ms: Date.now() - started, ...result, channels, watch, owners })
}
