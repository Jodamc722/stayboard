// OWNERS TO ADD TO THE GUESTY PORTAL (lib/guesty-portal-weekly): Fridays at 9 AM Eastern, or the last working day before
// when that Friday is a holiday. Scheduled on weekdays at two UTC hours (EDT and EST), twice in the hour so a failed first
// try gets a second; the day and hour check here lets it through once.
//   GET             (scheduler)
//   GET ?preview=1  (an admin: the email as HTML, nothing sent, nothing pulled)
//   GET ?force=1    (an admin: send it now)
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { siteOrigin } from '@/lib/site-origin'
import { recordRun } from '@/lib/automation-runs'
import { runPortalWeekly, todayET } from '@/lib/guesty-portal-weekly'
import { isSendDay } from '@/lib/guesty-portal-weekly-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const preview = sp.get('preview') === '1', force = sp.get('force') === '1' && !gate.viaSecret
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()))
  if (!preview && !force && !(hour === 9 && isSendDay(todayET()))) return NextResponse.json({ ok: true, skipped: 'Goes out Fridays at 9 AM Eastern, or the working day before a holiday Friday.' })
  const started = Date.now()
  try {
    const r = await runPortalWeekly(siteOrigin(req.nextUrl.origin), { preview, force })
    if (preview) return new NextResponse(r.html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    if (r.skipped !== 'Already sent this week') recordRun({ name: 'guesty-portal-weekly', ok: r.ok, itemCount: r.owners || 0, detail: { to: r.to, skipped: r.skipped || null }, error: r.error || null, ms: Date.now() - started })
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 300)
    if (!preview) recordRun({ name: 'guesty-portal-weekly', ok: false, itemCount: 0, detail: null, error, ms: Date.now() - started })
    return NextResponse.json({ ok: false, error }, { status: 500 })
  }
}
