// Owner onboarding reminders (lib/owner-onboard-remind). Runs every hour (vercel.json); the Eastern clock inside decides
// what may go:
//   · the call reminders (intro call; onboarding call), every 36 hours per owner (Jon, 2026-12-18), any day from 8am to
//     8pm Eastern, so a 36-hour gap lands in the evening, then the morning, and so on
//   · every other reminder (portal set-up, W-9 and bank details) and the team's "no answer after three" note: 10am
//     Eastern on weekdays, as before
//   · nothing at all on a major US holiday, on a day the host's calendar marks as off, or on OFF_DAYS below
//   GET             (scheduler: sends what is due and allowed this hour)
//   GET ?preview=1  (an admin: what would be sent now and what is coming up, nothing sent)
//   GET ?force=1    (an admin: send what is due now, whatever the hour)
// LIVE TWO WEEKS = ONBOARDED (Jon, 2026-12-16: "If unit is live meaning booked, mark onboarding complete if it's been live
// for two weeks or more, even if call not booked or marked done"): the 10am run, every day of the week, first marks
// those records' steps done except the paperwork (lib/owner-onboard-autolive-run). It sends nothing, and it runs before the
// reminders so a record it closes out gets only the W-9 / bank-details reminder, if that is still owed. ?preview=1 shows what it would change and writes nothing.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { runReminders } from '@/lib/owner-onboard-remind-run'
import { siteOrigin } from '@/lib/site-origin'
import { runAutoLive } from '@/lib/owner-onboard-autolive-run'
import { readBooking, hostOffDays, INTRO_CALL } from '@/lib/booking'
import { usHoliday } from '@/lib/booking-rules'

/** Days with no owner reminders, whatever the calendar says (Jon, 2026-12-18: off Dec 24 to 27, back Monday Dec 28). */
const OFF_DAYS = new Set(['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'])
/** The call reminders' window, Eastern hours (the run at 8:07 is the first, the run at 20:07 the last). */
const CALL_FROM_HOUR = 8, CALL_TO_HOUR = 20

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const preview = sp.get('preview') === '1', force = sp.get('force') === '1' && !gate.viaSecret
  const et = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }))
  const h = et.getHours(), dow = et.getDay()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  // the two-week live rule: once a day, in the 10am run (idempotent), or a preview (dry), or an admin's forced run
  const autoLive = (gate.viaSecret && h === 10) || preview || force ? await runAutoLive({ dry: preview }).catch((e: any) => ({ ok: false, error: String(e?.message || e).slice(0, 300) })) : null
  const callHour = h >= CALL_FROM_HOUR && h <= CALL_TO_HOUR, morning = dow >= 1 && dow <= 5 && h === 10
  if (!preview && !force && !callHour && !morning) return NextResponse.json({ ok: true, autoLive, skipped: 'Call reminders go out from 8am to 8pm Eastern; the others at 10am on weekdays.' })
  // the host's day off (Jon's calendar, the same reading the booking page uses), a holiday, or a set day off: nothing
  let offWhy = usHoliday(today) || (OFF_DAYS.has(today) ? 'Jon is off' : '')
  if (!offWhy) {
    const host = (await readBooking().catch(() => null))?.types.find(t => t.slug === INTRO_CALL)?.host || ''
    if (host) { const from = new Date(Date.now() - 12 * 3_600_000), to = new Date(Date.now() + 12 * 3_600_000); if ((await hostOffDays(host, from, to)).has(today)) offWhy = 'the host is off on the calendar' }
  }
  if (offWhy && !force && !preview) return NextResponse.json({ ok: true, autoLive, skipped: 'No owner reminders today: ' + offWhy + '.' })
  try {
    // New-owner notes are no longer swept here: they go out once a day in the digest (/api/cron/new-owner-digest).
    return NextResponse.json({ ok: true, autoLive, ...(await runReminders({ origin: siteOrigin(req.nextUrl.origin), preview, ...(preview || force ? {} : { calls: callHour, others: morning }) })) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}
