// THE OPS BOARD REMINDERS, EVERY 10 MINUTES (lib/ops-board). Creates today's runs; in dry run (the default) only logs
// what it would send; once Jon turns it on, drafts into the Slack outbox (event ops_duty, approval on by default).
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { remindersPass } from '@/lib/ops-board'
import { siteOrigin } from '@/lib/site-origin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const r = await remindersPass(siteOrigin(req.nextUrl.origin))
  return NextResponse.json(r)
}
const receipted = withRouteReceipt('ops-board', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
