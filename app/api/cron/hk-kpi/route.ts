// THE LIVE HOUSEKEEPING KPI, EVERY 30 MINUTES (lib/hk-kpi). Gated inside to 9:00 AM–5:00 PM ET so the UTC schedule
// survives daylight saving. Sends nothing while app_settings hk_kpi_alerts.mode is 'off' (the default).
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { hkPass } from '@/lib/hk-kpi'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  return NextResponse.json(await hkPass())
}
const receipted = withRouteReceipt('hk-kpi', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
