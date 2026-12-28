// THE WEEKLY ONBOARDING UPDATE (lib/onboarding-weekly): Monday 8am Eastern. Scheduled at two UTC hours (EDT and EST);
// the Eastern-hour check lets one of them send, and the week is remembered so it never goes twice.
//   GET             (scheduler: sends on Monday at 8am ET)
//   GET ?preview=1  (an admin: the email as HTML, nothing sent)
//   GET ?force=1    (an admin: send it now)
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { sendWeekly } from '@/lib/onboarding-weekly'
import { sendWeeklyNewOwners } from '@/lib/owner-onboard-mail'
import { siteOrigin } from '@/lib/site-origin'
import { withRouteReceipt } from '@/lib/automation-runs'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const preview = sp.get('preview') === '1', force = sp.get('force') === '1' && !gate.viaSecret
  const et = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }))
  if (!preview && !force && !(et.getDay() === 1 && et.getHours() === 8)) return NextResponse.json({ ok: true, skipped: 'The weekly update goes on Monday at 8am Eastern.' })
  try {
    const r: any = await sendWeekly(siteOrigin(req.nextUrl.origin), { force, preview })
    if (preview) return new NextResponse(r.html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    // Bethany's weekly new-owners email rides the same Monday run (Jon, 2026-12-23). Its own try: it never fails the update.
    let bethany: any = null
    try { bethany = await sendWeeklyNewOwners(siteOrigin(req.nextUrl.origin)) } catch (e: any) { bethany = { ok: false, error: String(e?.message || e).slice(0, 120) } }
    return NextResponse.json({ ...r, bethany }, { status: r.ok ? 200 : 500 })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
// Run receipt (automation audit, 2026-12-18): this weekly email wrote none. A preview is not a run.
const receipted = withRouteReceipt<NextRequest>('onboarding-weekly', run, { skipWhen: (req) => req.nextUrl.searchParams.get('preview') === '1', count: (b) => (typeof b.owners === 'number' ? b.owners : undefined) })
export async function GET(req: NextRequest) { return receipted(req) }
