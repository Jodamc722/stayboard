// JON'S DIGESTS (Jon 2026-12-14, noise audit: "Approve all 6 changes"), at :20 and :50 every hour. Sends what is due:
// the 1 PM and 5 PM Slack digest (KPI + inactivity lines) and the one morning (7:20 AM) and one evening (8:20 PM)
// email. Times are ET and checked inside (lib/jon-digest), so the UTC schedule survives daylight saving.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { flushDue } from '@/lib/jon-digest'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  return NextResponse.json(await flushDue())
}
const receipted = withRouteReceipt('jon-digest', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
