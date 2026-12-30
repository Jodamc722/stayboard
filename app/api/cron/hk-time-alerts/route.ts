// HOUSEKEEPING TIME ALERTS, EVERY 15 MINUTES (lib/hk-time-alerts). Gated inside to 9 AM–4 PM ET so the UTC schedule
// survives daylight saving. Sends nothing while app_settings hk_time_alerts.mode is 'off' (the default).
// BARE PATH ON PURPOSE: a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { htaPass } from '@/lib/hk-time-alerts'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  return NextResponse.json(await htaPass())
}
const receipted = withRouteReceipt('hk-time-alerts', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
