// THE CUSTOMER SERVICE COORDINATOR AND MANAGER, EVERY 15 MINUTES (lib/cs-desk). Practice only: writes down what each
// would do. It never posts in Slack, assigns a task or closes a glitch.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { runDesk } from '@/lib/cs-desk'

export const dynamic = 'force-dynamic'
export const maxDuration = 150

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const out = await runDesk({ budgetMs: 120_000 })
  return NextResponse.json({ ...out, reason: out.skipped || undefined }, { status: out.ok ? 200 : 500 })
}
const receipted = withRouteReceipt('cs-desk', run, { count: (b: any) => (typeof b.decided === 'number' ? b.decided : undefined) })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
