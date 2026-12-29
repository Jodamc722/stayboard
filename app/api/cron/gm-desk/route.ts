// GM DESK, THE SCHEDULED MAIL RUN (lib/gm-desk sortMail): Jon's received mail, read-only, threads changed since the last
// run, then the daily recheck of open drafts against today's date. Every 15 minutes in vercel.json (Jon 12-23: "constantly
// refreshing"), but it does NOTHING unless app_settings gm_desk.on is true. That switch is Jon's.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { chaseDue, deskState, sortMail } from '@/lib/gm-desk'
import { lookUrgent } from '@/lib/gm-desk-lookup'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const st = await deskState()
  if (!st.on) return NextResponse.json({ ok: true, skipped: 'off' })
  // A failed mail run is reported, but it never stops the tracker follow-ups below.
  const r: any = await sortMail({ by: 'cron' }).catch((e: any) => ({ ok: false, why: 'The mail run failed: ' + String(e?.message || e).slice(0, 200) }))
  // Trackers whose follow-up day has come get their drafts (drafts only; sending stays off). Runs even if the mail run stopped.
  const chased = await chaseDue().catch(() => ({ trackers: 0, drafts: 0, failed: true }))
  // Urgent items get their look-up without Jon asking (Jon 12-29). Read-only, no model call.
  const looked = await lookUrgent().catch(() => ({ looked: 0, failed: true }))
  return NextResponse.json({ ...r, chased, looked })
}
const receipted = withRouteReceipt('gm-desk', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
