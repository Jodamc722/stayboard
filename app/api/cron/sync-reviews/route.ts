// REVIEWS GET THEIR OWN JOB.
//
// They used to run 5th of 6 inside /api/sync/guesty, a function with maxDuration = 60, behind
// custom fields, listings, reservations and conversations. Paging the whole review feed can take
// longer than whatever those four leave behind — and when the function is killed mid-loop,
// `recordSync('reviews')` never runs, so the status row shows stale-but-error-free. The job looks
// like it has not run rather than like it failed, which is the hardest kind of problem to notice.
//
// Here it has the whole budget to itself, and it reports honestly: a failure returns ok:false with
// the message, instead of the 200 {ok:true} the combined sync returns even when the reviews step
// threw (app/api/sync/guesty/route.ts, where errors are collected into an array and spread into a
// success response).
import { NextRequest, NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { syncReviewsDetailed } from '@/lib/guesty'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { pageRows } from '@/lib/db-page'
import { siteOrigin } from '@/lib/site-origin'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// RECEIPT (2026-09-28): one row per run with the reviews written.
const receipted = withRouteReceipt<NextRequest>('sync-reviews', run, { count: (b) => (typeof b.kept === 'number' ? b.kept : undefined) })
export async function GET(req: NextRequest) { return receipted(req) }

async function run(req: NextRequest) {
  // The scheduler's bearer, or a signed-in admin (lib/cron-auth requireCron). The old
  // `x-vercel-cron` header leniency is gone — it was spoofable by anyone.
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res

  const startedAt = Date.now()
  try {
    // Incremental by default (stops once a page is older than what we hold); the first run on a
    // Sunday walks the whole feed so an edited or late-arriving old review is never missed for long.
    const now = new Date()
    const fullPass = req.nextUrl.searchParams.get('full') === '1' || (now.getUTCDay() === 0 && now.getUTCHours() < 6)
    const st = await syncReviewsDetailed({ incremental: !fullPass })

    // What actually landed, per channel — the number that matters when somebody says "we got
    // reviews and they are not in the app". A total across all channels is exactly the figure that
    // stayed healthy through the August outage, because one busy channel covers for a silent one.
    let byChannel: Record<string, { n: number; newest: string | null }> = {}
    try {
      const db = supabaseAdmin()
      const since = new Date(Date.now() - 90 * 86400000).toISOString()
      // Paged in id order: 90 days of reviews passes 1,000, and these are counts.
      const got = await pageRows((a, b) => db.from('guesty_reviews').select('channel,created_at').gte('created_at', since).order('id').range(a, b), 5)
      if (got.truncated) console.error('[sync-reviews] 90-day review read incomplete — byChannel counts are short')
      for (const r of got.rows) {
        const ch = String(r.channel || 'Other')
        const at = String(r.created_at || '')
        if (!byChannel[ch]) byChannel[ch] = { n: 0, newest: null }
        byChannel[ch].n++
        if (at && (!byChannel[ch].newest || at > byChannel[ch].newest!)) byChannel[ch].newest = at
      }
    } catch { /* the count is a nicety; the sync above is the job */ }

    // ── EXPECTED vs ACTUAL, COUNTED PROPERLY ──────────────────────────────────────────────────
    //
    // The first version of this pulled rows and summed them, and PostgREST silently capped the
    // result at 1,000 no matter what `.limit()` asked for. It reported a 193% review rate and a
    // "last review" six weeks older than the truth — numbers that looked like findings and were
    // artefacts of a truncated page. Nothing said the data was short; it just was.
    //
    // So this counts with `head: true`, which returns a COUNT and no rows and therefore has no
    // ceiling to hit. Slower by a few queries, honest at any size.
    //
    // The question it exists to answer: is a silent channel a broken pipe or just a quiet week?
    // Reviews alone cannot say. Checkouts can — a channel with stays still ending and no reviews
    // arriving is broken; a channel with no stays has nothing to be silent about.
    let expectedVsActual: any[] = []
    try {
      const db = supabaseAdmin()
      const dayISO = (n: number) => new Date(Date.now() - n * 86400000).toISOString()
      const d120 = dayISO(120)
      const CH: { name: string; srcLike: string }[] = [
        { name: 'Airbnb', srcLike: '%airbnb%' },
        { name: 'Booking.com', srcLike: '%booking%' },
        { name: 'Vrbo', srcLike: '%vrbo%' },
      ]
      const countOf = async (q: any) => { const { count } = await q; return count ?? 0 }

      expectedVsActual = await Promise.all(CH.map(async ch => {
        // Newest review on this channel — one row, so no ceiling in play.
        const { data: nd } = await db.from('guesty_reviews').select('created_at')
          .eq('channel', ch.name).order('created_at', { ascending: false }).limit(1)
        const newest: string | null = nd && nd[0] ? String((nd[0] as any).created_at) : null

        const [reviews120, checkouts120] = await Promise.all([
          countOf(db.from('guesty_reviews').select('*', { count: 'exact', head: true })
            .eq('channel', ch.name).gte('created_at', d120)),
          countOf(db.from('guesty_reservations').select('*', { count: 'exact', head: true })
            .ilike('source', ch.srcLike).gte('check_out', d120).lte('check_out', new Date().toISOString())),
        ])

        // Stays that ended AFTER the last review landed. This is the number that decides it.
        const checkoutsSince = newest
          ? await countOf(db.from('guesty_reservations').select('*', { count: 'exact', head: true })
            .ilike('source', ch.srcLike).gt('check_out', newest).lte('check_out', new Date().toISOString()))
          : 0

        const daysSilent = newest ? Math.floor((Date.now() - new Date(newest).getTime()) / 86400000) : null
        const perDay = reviews120 / 120
        return {
          channel: ch.name,
          reviews120d: reviews120,
          checkouts120d: checkouts120,
          reviewsPerDay: Math.round(perDay * 10) / 10,
          newestReview: newest ? newest.slice(0, 10) : null,
          daysSilent,
          checkoutsSinceLastReview: checkoutsSince,
          verdict:
            !newest ? 'no reviews on record'
              : checkoutsSince === 0 ? 'no stays have ended since the last review — nothing is due'
                : daysSilent != null && perDay > 0 && daysSilent >= 3 && checkoutsSince >= 3
                  ? 'BROKEN — ' + checkoutsSince + ' stays ended since the last review and none produced one, against ' +
                    (Math.round(perDay * 10) / 10) + '/day normally'
                  : 'arriving',
        }
      }))
    } catch (e: any) {
      expectedVsActual = [{ error: String(e?.message || e).slice(0, 200) }]
    }

    // A new review can move a unit into or out of recovery on the Calls desk, which caches that
    // read for five minutes (app/welcome-calls). Drop it here so a review that lands overnight is
    // reflected the moment the team opens the desk, not five minutes after they do.
    try { revalidateTag('reviews') } catch { /* cache tag is best-effort */ }

    // GUEST REVIEWS THAT NAME A TEAM MEMBER (Jon 12-11 via Reviews): data for a later scoring/incentive program.
    // Rows land as 'new' for the Reviews agent to read; nothing is posted or scored here. Skips until migration 213.
    let staffMentions: any = null
    try {
      const left = 200_000 - (Date.now() - startedAt)
      if (left > 30_000) { const { recordStaffMentions } = await import('@/lib/staff-mentions-data'); staffMentions = await recordStaffMentions({ budgetMs: Math.min(30_000, left - 20_000) }) }
    } catch (e: any) { staffMentions = { ok: false, error: String(e?.message || e).slice(0, 160) } }

    // WHERE THE DRAFT CALLS GO (2026-12-10): the scheduler reaches this route on a per-deployment
    // stayboard-<hash>.vercel.app host, and those hosts sit behind Vercel's own sign-in. Calling
    // /api/reviews/draft on that host got Vercel's 401 page, so autodraft stopped at the first
    // review, every run, and auto-post had nothing to post. siteOrigin() turns a *.vercel.app
    // deployment host into the production address (lib/site-origin.ts, same fix as owner emails).
    const selfOrigin = siteOrigin(req.nextUrl.origin)

    // A DRAFT FOR EVERY REVIEW STILL WAITING (2026-11-18): written here, right after the sync, so a
    // new review is never opened blank. Bounded by what is left of this run; nothing is posted.
    // ACTIONS FROM FEEDBACK, ONCE A DAY (Remi 2026-12-14). The board was only rebuilt when someone pressed Rebuild
    // (last on Aug 4), so new complaints never became work. The 9:26 UTC run (4:26 AM ET) rebuilds it right after
    // the sync, 21 days by arrival; ?actions=1 forces it. DB only, nothing is posted; a failure is noted, not thrown.
    let actions: any = null
    if (now.getUTCHours() === 9 || req.nextUrl.searchParams.get('actions') === '1') {
      try { const { generateReviewActions } = await import('@/lib/review-actions'); actions = await generateReviewActions() }
      catch (e: any) { actions = { ok: false, error: String(e?.message || e).slice(0, 160) } }
    }

    let drafts: any = null
    try {
      const left = 270_000 - (Date.now() - startedAt)
      if (left > 40_000) { const { autoDraftReviews } = await import('@/lib/review-autodraft'); drafts = await autoDraftReviews({ origin: selfOrigin, max: 12, budgetMs: left - 20_000 }) }
    } catch (e: any) { drafts = { ok: false, error: String(e?.message || e).slice(0, 160) } }

    // AUTO-POST no longer runs here (Jon 2026-12-12: "Reviews only to be managed once a day"): posting is the daily
    // 10:46 AM ET /api/cron/review-autopost run only. The sync keeps drafting, which posts nothing.
    const autopost: any = null

    return NextResponse.json({
      ok: true,
      ms: Date.now() - startedAt,
      // The receipt (automation_runs.detail) keeps only scalar keys, so a stalled draft or post
      // step shows up there instead of only in a response body nobody reads.
      reason: [actions && !actions.ok ? 'actions: ' + actions.error : '', drafts?.stoppedBy ? 'drafts: ' + drafts.stoppedBy : '', autopost?.stoppedBy ? 'autopost: ' + autopost.stoppedBy : '', drafts?.error ? 'drafts: ' + drafts.error : '', autopost?.error ? 'autopost: ' + autopost.error : ''].filter(Boolean).join(' | ').slice(0, 300) || undefined,
      drafted: typeof drafts?.drafted === 'number' ? drafts.drafted : undefined,
      drafts,
      actions,
      actionsCreated: actions?.ok ? actions.created : undefined,
      autopost,
      staffMentions,
      expectedVsActual,
      ...st,
      // false here means we ran out of time before the feed ran out of reviews — the one condition
      // under which new reviews could still be sitting on a page nobody has read.
      completeSweep: st.exhausted,
      byChannel,
    })
  } catch (e: any) {
    return NextResponse.json({ ok: false, ms: Date.now() - startedAt, error: String(e?.message || e).slice(0, 400) }, { status: 500 })
  }
}
