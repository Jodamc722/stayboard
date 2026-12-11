// REVIEW AUTO-POST, HOURLY (Jon 12-11 via Remi: "4 and 5 stars auto post those please"). The review sync also runs
// lib/review-autopost after drafting, but only every 6 hours and only with what the sync and drafting leave of its
// budget, so a passing 5-star could wait up to 12 hours, and one Guesty 429 stopped the rest. This gives the posting
// step its own run at :46 each hour. Same rules and switch (app_settings review_autopost): off or paused posts nothing.
// BARE PATH ON PURPOSE: a Vercel cron pointed at a path with a query string never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { siteOrigin } from '@/lib/site-origin'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const { autopostReviews } = await import('@/lib/review-autopost')
  const out = await autopostReviews({ origin: siteOrigin(req.nextUrl.origin), budgetMs: 90_000 })
  // reason is a scalar so the receipt (automation_runs.detail) shows why a run stopped early.
  return NextResponse.json({ ...out, reason: out.stoppedBy || undefined }, { status: out.ok ? 200 : 500 })
}
const receipted = withRouteReceipt('review-autopost', run, { count: (b: any) => (typeof b.posted === 'number' ? b.posted : undefined) })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
