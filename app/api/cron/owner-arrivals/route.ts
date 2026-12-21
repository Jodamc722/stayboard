// Owner arriving today — the morning post and the 3:45pm reminder (lib/owner-arrival-check).
// Scheduled twice in UTC per slot (EDT and EST); the ET window inside the run lets exactly one fire.
//   GET                                    (scheduler — slot from the ET hour)
//   GET ?slot=morning|afternoon            (force a slot)
//   GET ?slot=…&preview=1                  (an admin: what it would say, nothing sent)
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { runOwnerArrivalCheck } from '@/lib/owner-arrival-check'
import { withRouteReceipt } from '@/lib/automation-runs'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  // No slot given (the scheduler): before noon ET is the morning post, after it the 3:45 reminder.
  const etHour = Number(new Date().toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }))
  const slot = sp.get('slot') === 'afternoon' ? 'afternoon' : sp.get('slot') === 'morning' ? 'morning' : (etHour < 12 ? 'morning' : 'afternoon')
  try {
    return NextResponse.json({ ok: true, ...(await runOwnerArrivalCheck(slot, { preview: sp.get('preview') === '1' })) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}
// Run receipt (automation audit, 2026-12-18): this job wrote none. A preview is not a run.
const receipted = withRouteReceipt<NextRequest>('owner-arrivals', run, { skipWhen: (req) => req.nextUrl.searchParams.get('preview') === '1', count: (b) => (typeof b.owners === 'number' ? b.owners : 0) })
export async function GET(req: NextRequest) { return receipted(req) }
