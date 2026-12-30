// Owner onboarding reminders (lib/owner-onboard-remind): once each weekday morning, Eastern time.
// Scheduled at two UTC hours (EDT and EST); the Eastern-hour check inside lets exactly one of them send.
//   GET             (scheduler: sends what is due, only at 10am ET on a weekday)
//   GET ?preview=1  (an admin: what would be sent today and what is coming up, nothing sent)
//   GET ?force=1    (an admin: send what is due now, whatever the hour)
// LIVE TWO WEEKS = ONBOARDED (Jon, 2026-12-16: "If unit is live meaning booked, mark onboarding complete if it's been live
// for two weeks or more, even if call not booked or marked done"): every scheduled run, every day of the week, first marks
// those records' steps done except the paperwork (lib/owner-onboard-autolive-run). It sends nothing, and it runs before the
// reminders so a record it closes out gets only the W-9 / bank-details reminder, if that is still owed. ?preview=1 shows what it would change and writes nothing.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { runReminders } from '@/lib/owner-onboard-remind-run'
import { siteOrigin } from '@/lib/site-origin'
import { runAutoLive } from '@/lib/owner-onboard-autolive-run'
import { ensureLaunch } from '@/lib/onboarding-launch-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const preview = sp.get('preview') === '1', force = sp.get('force') === '1' && !gate.viaSecret
  const et = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }))
  const rightTime = et.getDay() >= 1 && et.getDay() <= 5 && et.getHours() === 10
  // the scheduler (both UTC hours, every day; idempotent), a preview (dry), or an admin's forced run
  const autoLive = gate.viaSecret || preview || force ? await runAutoLive({ dry: preview }).catch((e: any) => ({ ok: false, error: String(e?.message || e).slice(0, 300) })) : null
  // THE LAUNCH CHECKLIST (2026-12-30): new owners get their seven rows and Guesty ticks what it shows, every scheduled run.
  const launch = gate.viaSecret && !preview ? await ensureLaunch({ force: true }).catch((e: any) => ({ error: String(e?.message || e).slice(0, 200) })) : null
  if (!preview && !force && !rightTime) return NextResponse.json({ ok: true, autoLive, launch, skipped: 'Reminders go out at 10am Eastern on weekdays.' })
  try {
    // New-owner notes are no longer swept here: they go out once a day in the digest (/api/cron/new-owner-digest).
    return NextResponse.json({ ok: true, autoLive, ...(await runReminders({ origin: siteOrigin(req.nextUrl.origin), preview })) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}
