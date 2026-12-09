// THE BILLING ENGINEER, EACH EVENING (lib/billing-engineer; Jon, 2026-12-09). Scores billable capture,
// drafts the missing-cost nudges, reads the upkeep ledger. In propose mode (the default) it only
// drafts; in send mode it DMs each person once a day. BARE PATH ON PURPOSE — a Vercel cron pointed at
// a path WITH A QUERY STRING never fires.
//
// By hand, as a signed-in admin: ?dry=1 builds the picture and never sends, whatever the mode.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { runEngineer } from '@/lib/billing-engineer'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const dry = req.nextUrl.searchParams.get('dry') === '1'
  const s = await runEngineer({ by: 'billing-engineer', send: !dry })
  return NextResponse.json({ ok: !s.error, mode: s.mode, drafts: s.drafts.length, sent: s.drafts.filter(d => d.status === 'sent').length, score: s.weeks[0] || null, error: s.error })
}
export async function GET(req: NextRequest) { return run(req) }
export async function POST(req: NextRequest) { return run(req) }
