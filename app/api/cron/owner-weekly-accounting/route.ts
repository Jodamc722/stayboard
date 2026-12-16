// THE WEEKLY OWNER NOTE TO ACCOUNTING (Jon, 2026-12-16: "send a weekly email to Bethany with any updates: any new ACH and
// W-9 imported, new owners, management fees, etc., in a simple, beautiful format"). Rules: lib/owner-weekly-accounting.
// Scheduled Mondays at two UTC hours (12 and 13: 8am Eastern in summer and in winter); the Eastern-hour check lets
// exactly one of them send, and the week's key in the settings stops any second send.
//   GET             (scheduler: sends this week's note at 8am ET Monday, when switched on; off by default)
//   GET ?preview=1  (an admin: the exact email as HTML, nothing sent)
//   GET ?force=1    (an admin: send now whatever the hour or the switch; still once per week)
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { siteOrigin } from '@/lib/site-origin'
import { runWeekly, weeklyNow } from '@/lib/owner-weekly-accounting-run'
import { sendHour } from '@/lib/owner-weekly-accounting'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams, origin = siteOrigin(req.nextUrl.origin)
  if (sp.get('preview') === '1' && !gate.viaSecret) {
    const { email } = await weeklyNow({ origin })
    return new NextResponse(email.html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
  }
  const force = sp.get('force') === '1' && !gate.viaSecret
  if (!force && !sendHour(new Date())) return NextResponse.json({ ok: true, skipped: 'The weekly owner update goes at 8am Eastern on Mondays.' })
  const r = await runWeekly({ origin, force })
  return NextResponse.json(r, { status: r.ok ? 200 : 500 })
}
