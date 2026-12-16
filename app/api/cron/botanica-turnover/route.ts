// BOTANICA CHECKOUTS & STAYOVERS → #vr-botanica, ONCE EACH MORNING (lib/garden/botanica-turnover; Jon, 2026-12-16: "This
// should be built in Lighthouse and triggered from Lighthouse"). Runs every 15 minutes through the morning (vercel.json,
// UTC 11–17 so the ET time survives daylight saving); posts on the first pass at or after the set time (default 7:15 ET).
// Sends nothing while app_settings garden_botanica_slack.on is not true (the default).
// DRY RUN: ?dry=1 (a signed-in admin, or the cron bearer) returns the exact message text and counts, posts nothing, writes
// nothing (no receipt either). ?date=YYYY-MM-DD with dry previews another day (a forecast from the bookings).
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withLabel, EVENT_AGENT } from '@/lib/slack-label'
import { withRouteReceipt } from '@/lib/automation-runs'
import { botanicaTurnoverPass, botanicaSlackSettings, loadTurnover } from '@/lib/garden/botanica-turnover'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  try {
    if (sp.get('dry')) {
      const [st, t] = await Promise.all([botanicaSlackSettings(), loadTurnover(sp.get('date') || undefined)])
      return NextResponse.json({ ok: true, dry: true, settings: st, date: t.model.date, counts: t.model.counts, syncAt: t.syncAt, text: withLabel(t.text, EVENT_AGENT.botanica_turnover) })
    }
    return NextResponse.json(await botanicaTurnoverPass())
  }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
const receipted = withRouteReceipt('botanica-turnover', run, { skipWhen: req => !!req.nextUrl.searchParams.get('dry') })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
