// THE DAILY TIME CARD REVIEW (lib/timecard-review), 7:15 AM ET: snapshot yesterday from Homebase, refresh open days,
// email each market's manager. Runs at 11:15 and 12:15 UTC and is gated inside to the ET slot (daylight saving).
// Sends nothing while app_settings timecard_review is off (the default). BARE PATH: a cron path with a query never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { morningPass } from '@/lib/timecard-review'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  return NextResponse.json(await morningPass())
}
const receipted = withRouteReceipt('timecard-review', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
