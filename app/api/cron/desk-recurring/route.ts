// RECURRING TO-DOS ON JON'S BOARD, ONCE EACH MORNING (lib/desk-recurring; restart plan, Jon 2026-12-17: the 6:41 AM
// Claude task becomes a plain insert). Runs twice in the early morning (vercel.json, 10:41 and 11:41 UTC, so ~6:41 ET
// in both seasons); a title that already exists is skipped, so the second pass is a no-op.
// Ships OFF: app_settings desk_recurring.on. DRY RUN: ?dry=1 (admin or cron bearer), ?day=YYYY-MM-DD.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { deskRecurringPass } from '@/lib/desk-recurring'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  try { return NextResponse.json(await deskRecurringPass({ dry: !!sp.get('dry'), day: sp.get('dry') ? (sp.get('day') || undefined) : undefined })) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
const receipted = withRouteReceipt('desk-recurring', run, { skipWhen: req => !!req.nextUrl.searchParams.get('dry') })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
