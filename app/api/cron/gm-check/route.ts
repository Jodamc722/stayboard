// THE HOURLY CHECK (Jon 2026-12-31: "scan at least every hour during the workday to close things out that may have been
// completed"). lib/gm-check.ts reads Breezeway, Slack and Gmail for every open row on Jon's board: a certain finish closes
// the row with its proof and Undo, anything less shows "Is this done?". No AI; nothing is sent.
// Runs at :57, after the Slack watch (:48) and the Breezeway copy (:34). Vercel cron is UTC, so the New York workday is
// checked here. BARE PATH ON PURPOSE: a Vercel cron pointed at a path with a query string never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { runCheck } from '@/lib/gm-check'
import { inWorkday } from '@/lib/gm-check-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  if (!inWorkday()) return NextResponse.json({ ok: true, skipped: 'outside the workday' })
  const r = await runCheck({ by: 'cron' })
  return NextResponse.json(r, { status: r.ok ? 200 : 500 })
}
const receipted = withRouteReceipt('gm-check', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
