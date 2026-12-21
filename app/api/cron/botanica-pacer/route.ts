// BOTANICA DAILY PICKUP TO PACER, 7 AM EASTERN (Jon, 2026-12-21; card "Yes, daily at 7 AM from tomorrow").
// Scheduled at two UTC hours (EDT and EST); the Eastern-hour check lets exactly one of them send.
//   GET             (scheduler: sends at 7 AM ET when app_settings botanica_pacer_daily.on is true)
//   GET ?preview=1  (an admin: the numbers, recipients and the email's HTML; nothing sent, no link minted)
//   GET ?force=1    (an admin: send now, past the hour and the once-a-day guard; still needs the switch on)
//   POST ?rotate=1  (an admin: revoke Pacer's link and forget it; the next send mints a new one and emails its passcode)
// Everything else (fresh-sync check, Pacer's own link + passcode email, once a day): lib/botanica-pacer.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { siteOrigin } from '@/lib/site-origin'
import { runBotanicaPacer, rotatePacerLink } from '@/lib/botanica-pacer'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const preview = sp.get('preview') === '1' && !gate.viaSecret, force = sp.get('force') === '1' && !gate.viaSecret
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()))
  if (!preview && !force && hour !== 7) return NextResponse.json({ ok: true, skipped: 'The Pacer email goes out at 7 AM Eastern.' })
  try {
    const r = await runBotanicaPacer(siteOrigin(req.nextUrl.origin), { preview, force })
    if (preview && sp.get('html') === '1' && r.html) return new NextResponse(r.html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
    return NextResponse.json(r, { status: r.ok ? 200 : 500 })
  } catch (e: any) {
    console.error('botanica-pacer', e)
    return NextResponse.json({ ok: false, error: 'Could not build the Pacer email.' }, { status: 500 })
  }
}

/** ROTATE Pacer's link (an admin only, never the scheduler): revoke the old row, forget its code; the next send mints anew. */
export async function POST(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  if (gate.viaSecret || req.nextUrl.searchParams.get('rotate') !== '1') return NextResponse.json({ ok: false, error: 'Rotate is an admin action.' }, { status: 403 })
  const r = await rotatePacerLink()
  return NextResponse.json(r, { status: r.ok ? 200 : 500 })
}
