// THE MISSING-PROOF REPORT, EACH MORNING (lib/billing-proof-report; Jon, 2026-12-15).
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
// ?dry=1 (a signed-in admin, by hand): the posts as they would read now, per market. Queues nothing.
// Before the report: the nightly proof check (lib/billing-evidence-pass), off unless its switch is on.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { runProofReport } from '@/lib/billing-proof-report'
import { runEvidencePass } from '@/lib/billing-evidence-pass'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const dry = req.nextUrl.searchParams.get('dry') === '1'
  // THE PROOF CHECK FIRST (lib/billing-evidence-pass, off unless billing_evidence_pass.enabled), so the report
  // below lists what is really missing, not "not checked yet". A failure here never stops the report.
  const evidence = await runEvidencePass({ dry }).catch((e: any) => ({ ok: false, why: String(e?.message || e).slice(0, 120), due: 0, checked: 0, remaining: 0 }))
  return NextResponse.json({ ...(await runProofReport({ dry })), evidence })
}
const receipted = withRouteReceipt<NextRequest>('billing-proof', run, { skipWhen: (req) => req.nextUrl.searchParams.get('dry') === '1' })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
