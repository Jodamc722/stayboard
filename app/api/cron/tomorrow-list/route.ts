// TOMORROW'S LIST PER MARKET → #vr-ops-team-projects, ONCE EACH AFTERNOON (lib/tomorrow-list; Jon 2026-12-17 restart plan:
// Bree's 4:57 PM check moves into Lighthouse with no AI). Runs every 15 minutes through the afternoon (vercel.json, UTC
// 20–23 so the ET time survives daylight saving); queues on the first pass at or after the set time (default 16:57 ET).
// Sends nothing while app_settings tomorrow_list.on is not true (the default).
// DRY RUN: ?dry=1 (a signed-in admin, or the cron bearer) returns the exact text per market, queues nothing, writes
// nothing. ?date=YYYY-MM-DD with dry previews another day.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { tomorrowListPass, tomorrowSettings } from '@/lib/tomorrow-list'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  try {
    if (sp.get('dry')) {
      const [st, r] = await Promise.all([tomorrowSettings(), tomorrowListPass({ dry: true, date: sp.get('date') || undefined })])
      return NextResponse.json({ ...r, settings: st })
    }
    return NextResponse.json(await tomorrowListPass())
  }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
const receipted = withRouteReceipt('tomorrow-list', run, { skipWhen: req => !!req.nextUrl.searchParams.get('dry') })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
