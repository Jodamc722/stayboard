// GM DESK, THE SCHEDULED MAIL RUN (lib/gm-desk sortMail): Jon's inbox, read-only, threads changed since the last run.
// OFF UNLESS app_settings gm_desk.on is true (Jon's call), and NOT in vercel.json yet: adding the schedule is the
// switch, and it waits for Jon. When it is added, every 30 minutes (Jon's desk proposal, 12-23).
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { deskState, sortMail } from '@/lib/gm-desk'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const st = await deskState()
  if (!st.on) return NextResponse.json({ ok: true, skipped: 'off' })
  const r = await sortMail({ by: 'cron' })
  return NextResponse.json(r)
}
const receipted = withRouteReceipt('gm-desk', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
