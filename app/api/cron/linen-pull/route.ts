// LINEN PULL LIST, ONCE EACH MORNING (lib/linen-pull; restart plan, Jon 2026-12-17: Ivy's 5:52 AM linen check and the
// 6:43 AM pull-list run move into Lighthouse with no AI). Runs every 15 minutes through the early morning (vercel.json,
// UTC 10–13 so the ET time survives daylight saving). Ships OFF: app_settings linen_pull.on.
// DRY RUN: ?dry=1 (a signed-in admin, or the cron bearer) returns the hub texts and the counts, saves and posts nothing.
// ?day=YYYY-MM-DD with dry previews another day. ?format=list with dry returns the whole per-cleaner list.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { linenPullPass, loadPullList } from '@/lib/linen-pull'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  try {
    if (sp.get('dry')) {
      const day = sp.get('day') || undefined
      if (sp.get('format') === 'list') return NextResponse.json({ ok: true, dry: true, list: await loadPullList(day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())) })
      return NextResponse.json(await linenPullPass({ dry: true, day }))
    }
    return NextResponse.json(await linenPullPass())
  }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
const receipted = withRouteReceipt('linen-pull', run, { skipWhen: req => !!req.nextUrl.searchParams.get('dry') })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
