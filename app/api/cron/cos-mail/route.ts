// THE CHIEF OF STAFF EMAIL, EVERY 30 MINUTES (lib/cos-mail; was every 10 until the 2026-12-18 automation audit: 1,008 runs a week, nothing read). Reads team mail sent to eve@stay-hospitality.com,
// puts each on the right agent's lane of the Agent desk, and passes owner handoffs to the onboarding intake.
// OFF until Jon turns it on; the switch is GET/POST /api/cos-mail.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { scanCosMail } from '@/lib/cos-mail'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const r = await scanCosMail({ by: 'cos-mail' })
  return NextResponse.json({ ok: r.ok, ran: r.ran, count: r.handled.length, waiting: r.waiting, ...(r.note ? { note: r.note } : {}), ...(r.error ? { error: r.error } : {}) })
}
const receipted = withRouteReceipt('cos-mail', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
