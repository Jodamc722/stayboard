// NEW UNITS TO PACER, end of day (lib/pacer-new-units). Hourly; the lib decides whether it is due (after 6pm ET, once a day,
// one email per property with newly finished listings, and only while app_settings 'pacer_new_units'.on is true).
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { runPacerNewUnits } from '@/lib/pacer-new-units'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const r = await runPacerNewUnits()
  return NextResponse.json({ ok: !r.error, ...r, count: r.sent })
}
const receipted = withRouteReceipt<NextRequest>('pacer-new-units', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
