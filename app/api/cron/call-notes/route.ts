// CALL NOTES — the transcription + note worker (2026-09-21).
//
// Its own cron rather than a slice of the Talkroute sync, because the two have different shapes:
// the sync is a quick mirror, this walks a queue of audio and can take as long as it is given.
// Every 30 minutes (9 and 39 past; was every 15 until 2026-09-28). Time-boxed and resumable; a
// backlog drains over several passes, newest calls first.
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireCron } from '@/lib/cron-auth'
import { talkrouteConfigured } from '@/lib/talkroute'
import { processCallIntel } from '@/lib/call-notes'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const allowed = await requireCron(req)
  if (!allowed.ok) return allowed.res
  if (!(await talkrouteConfigured())) return NextResponse.json({ ok: true, skipped: 'talkroute not connected' })
  const t0 = Date.now()
  try {
    const r = await processCallIntel(supabaseAdmin(), { deadline: t0 + 100_000, limit: 40 })
    // EVERY GUEST ISSUE BECOMES A GLITCH (Jon, 2026-10-07). The intel this pass just wrote is where
    // a guest's trouble is first written down in plain English — so the watch runs right behind it,
    // while the call is minutes old, rather than waiting for its own half-hour tick. Best effort:
    // a watch failure never costs us the notes this pass already pushed.
    let heard: any = null
    try {
      const { runGuestIssueWatch } = await import('@/lib/guest-issue')
      const { getSetting } = await import('@/lib/app-settings')
      const cfg = await getSetting<any>('guest_issue_watch', null)
      if (!cfg || cfg.on !== false) heard = await runGuestIssueWatch({ hours: 12, by: 'cron:call-notes' })
    } catch (e: any) { heard = { ok: false, error: String(e?.message || e).slice(0, 200) } }

    // WHO IS ARRIVING (Jon, 2026-10-14). Rides this cron rather than taking one of its own: the
    // understanding a call just produced is the main reason a brief changes, so pushing right
    // behind the read means the cleaner's task carries it within the half hour. It scans the next
    // seven days of arrivals either way, so a hand-typed profile and a quiet phone day are covered
    // too, and an unchanged brief is never re-sent — on a quiet day this touches Breezeway zero
    // times. Best effort: a Breezeway wobble must not cost us the notes this pass already pushed.
    let briefs: any = null
    try {
      const { pushGuestBriefs } = await import('@/lib/guest-brief-push')
      briefs = await pushGuestBriefs({ days: 7, deadline: t0 + 110_000 })
    } catch (e: any) { briefs = { ok: false, error: String(e?.message || e).slice(0, 200) } }

    try {
      // WAITS ARE NOT FAILURES (audit 12-29): of 55 failed runs in a week, 53 were the day's AI cap pausing the job and 2 a
      // Guesty 429. Those calls stay unprocessed and the next run picks them up, so they are counted as deferred.
      const waits = r.errors.filter((e: string) => /AI jobs hit today's .* cap|paused until midnight|\b429\b|rate.?limit|too many requests/i.test(String(e)))
      const real = r.errors.filter((e: string) => !waits.includes(e))
      await supabaseAdmin().from('automation_runs').insert({ name: 'call-notes', ok: real.length === 0, item_count: r.transcribed + r.notesPushed, detail: { ...r, deferred: waits.length }, ms: Date.now() - t0,
        // The error column was left empty, so 23 failed runs in a week (automation audit, 2026-12-18) said nothing about why.
        error: real.length ? real.slice(0, 3).join(' · ').slice(0, 500) : null })
    } catch { /* ledger best-effort */ }
    return NextResponse.json({ ok: true, ...r, guestIssues: heard, guestBriefs: briefs, ms: Date.now() - t0 })
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 300)
    try { await supabaseAdmin().from('automation_runs').insert({ name: 'call-notes', ok: false, error, ms: Date.now() - t0 }) } catch { /* ledger best-effort */ }
    return NextResponse.json({ ok: false, error }, { status: 500 })
  }
}
