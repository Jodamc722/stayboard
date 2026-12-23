// THE GUEST MESSAGE AGENT, EVERY TEN MINUTES (lib/guest-agent). Reads new guest asks in the pilot buildings, writes what
// it would have answered, and compares earlier drafts with what the team sent. It never messages a guest.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { runGuestAgent } from '@/lib/guest-agent'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const out = await runGuestAgent({ budgetMs: 90_000 })
  // `reason` is a scalar, so the receipt shows why a run stopped early.
  return NextResponse.json({ ...out, reason: out.skipped || undefined }, { status: out.ok ? 200 : 500 })
}
const receipted = withRouteReceipt('guest-agent', run, { count: (b: any) => (typeof b.read === 'number' ? b.read : undefined) })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
