// BOARD INACTIVITY FLAGS, EVERY 15 MINUTES (lib/saver-inactivity). Gated inside to 9 AM–6 PM ET so the UTC schedule
// survives daylight saving. Live on merge (Jon 12-11); app_settings saver_inactivity.mode 'off' stops it.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { inactivityPass } from '@/lib/saver-inactivity'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  return NextResponse.json(await inactivityPass())
}
const receipted = withRouteReceipt('saver-inactivity', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
