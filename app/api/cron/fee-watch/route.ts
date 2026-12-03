// THE BOOKING AUDIT, EVERY TWO HOURS (lib/fee-watch; Jon, 2026-12-02). Checks every booking made in
// the last 30 days for a low cleaning fee, no tax, a low rate, a large promotion and a missing Revenue
// Fee. Tells the leadership room about each new flag (and on Mondays while any remain), and sends the
// morning brief by email on the first run after 8 am Eastern.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
//
// By hand, as a signed-in admin:  ?dry=1  the list, the Slack message and the email as they would read
// now. Posts nothing and sends nothing.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { runFeeWatch } from '@/lib/fee-watch'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  return NextResponse.json(await runFeeWatch({ dry: req.nextUrl.searchParams.get('dry') === '1', by: 'fee-watch' }))
}
export async function GET(req: NextRequest) { return run(req) }
export async function POST(req: NextRequest) { return run(req) }
