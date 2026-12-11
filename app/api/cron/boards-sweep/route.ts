// BOARDS, EVERY HOUR 7 AM–7 PM NEW YORK (lib/boards sweepAll): roll-over, starred email into cards, and a fresh
// Claude line on email cards whose thread moved. The schedule in vercel.json is in UTC and wide enough for both
// daylight-saving offsets; sweepBoard itself skips any hour outside 7–7 New York.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { sweepAll } from '@/lib/boards'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const r = await sweepAll()
  return NextResponse.json({ ok: true, ...r })
}
const receipted = withRouteReceipt('boards-sweep', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
