// REVIEW AUTO-POST, ONCE A DAY at 10:46 AM ET (Jon 2026-12-12: "Reviews only to be managed once a day"; was hourly).
// This is now the ONLY place replies auto-post: the 6-hourly review sync still drafts (read-only prep) but no longer
// posts. Two UTC schedules (14:46 and 15:46) cover EDT and EST; the one that isn't 10 AM in New York skips. A Guesty
// 429 left over simply waits for the next day's run. Same rules and switch (app_settings review_autopost).
// BARE PATH ON PURPOSE: a Vercel cron pointed at a path with a query string never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { siteOrigin } from '@/lib/site-origin'
import { atEasternHour } from '@/lib/et-clock'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  if (gate.viaSecret && !atEasternHour(10)) return NextResponse.json({ ok: true, skipped: 'daylight-saving twin — replies auto-post once a day at 10:46 AM Eastern' })
  const { autopostReviews } = await import('@/lib/review-autopost')
  const out = await autopostReviews({ origin: siteOrigin(req.nextUrl.origin), budgetMs: 90_000 })
  // reason is a scalar so the receipt (automation_runs.detail) shows why a run stopped early.
  return NextResponse.json({ ...out, reason: out.stoppedBy || undefined }, { status: out.ok ? 200 : 500 })
}
const receipted = withRouteReceipt('review-autopost', run, { count: (b: any) => (typeof b.posted === 'number' ? b.posted : undefined) })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
