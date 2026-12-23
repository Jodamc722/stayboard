// PROPERTY FAQ, MISSING FACTS (lib/fact-asks runFactFlow; Jon, 2026-12-09). Hourly. Reads Slack replies to the
// question batches; at Jon's send hour (10 AM ET by default) sends the day's batch, at most 5 questions a
// person; then moves "don't know" and twice-unanswered units to a Breezeway "Unit facts check" (10 a week).
// Every step does nothing while Jon's switch (/faq → Asking) is off.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { runFactFlow } from '@/lib/fact-asks'
import { withRouteReceipt } from '@/lib/automation-runs'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  return NextResponse.json({ ok: true, ...(await runFactFlow('faq-ask')) })
}
// Run receipt (automation audit, 2026-12-18): this hourly job wrote none, so nothing showed whether it worked.
const receipted = withRouteReceipt<NextRequest>('faq-ask', run, { count: (b) => (typeof b?.replies?.answered === 'number' ? b.replies.answered : undefined) })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
