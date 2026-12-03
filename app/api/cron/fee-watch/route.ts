// THE CLEANING FEE WATCH, EVERY TWO HOURS (lib/fee-watch; Jon, 2026-12-02). Checks the cleaning fee
// on every booking made in the last 30 days against the fee on its listing, and tells the leadership
// room about each booking that came in low: once when it is first seen, and on Mondays while any remain.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
//
// By hand, as a signed-in admin:  ?dry=1  the list and the message as they would read now. Posts nothing.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { runFeeWatch } from '@/lib/fee-watch'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  return NextResponse.json(await runFeeWatch({ dry: req.nextUrl.searchParams.get('dry') === '1', by: 'fee-watch' }))
}
export async function GET(req: NextRequest) { return run(req) }
export async function POST(req: NextRequest) { return run(req) }
