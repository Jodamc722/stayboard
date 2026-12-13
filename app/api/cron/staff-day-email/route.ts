// THE DAILY STAFF REPORT EMAIL (lib/staff-day), 6:55 PM ET. Runs at 22:55 and 23:55 UTC and is gated inside to the
// ET slot, so it survives daylight saving. Sends nothing while app_settings staff_day_email is off (the default).
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { staffDayPass } from '@/lib/staff-day'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  return NextResponse.json(await staffDayPass())
}
const receipted = withRouteReceipt('staff-day-email', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
