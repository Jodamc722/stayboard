// NEW OWNERS, ONCE A DAY (Jon, 2026-12-18: "it should just send one email daily to our team about all the new owners that
// have been added"). One email at 5 PM Eastern, every day, listing every owner added since the last one; nothing when no
// one was added. Scheduled at two UTC hours (EDT and EST); the Eastern-hour check lets exactly one of them send.
//   GET             (scheduler: sends at 5 PM ET)
//   GET ?preview=1  (an admin: who would be in it and who it goes to, nothing sent)
//   GET ?force=1    (an admin: send now, whatever the hour)
// Rules and recipients: lib/owner-onboard-mail sendNewOwnerDigest.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { siteOrigin } from '@/lib/site-origin'
import { sendNewOwnerDigest } from '@/lib/owner-onboard-mail'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const preview = sp.get('preview') === '1', force = sp.get('force') === '1' && !gate.viaSecret
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()))
  if (!preview && !force && hour !== 17) return NextResponse.json({ ok: true, skipped: 'The new-owner email goes out at 5 PM Eastern.' })
  try {
    return NextResponse.json(await sendNewOwnerDigest(siteOrigin(req.nextUrl.origin), { preview }))
  } catch (e: any) {
    console.error('new-owner digest', e)
    return NextResponse.json({ ok: false, error: 'Could not build the new-owner email.' }, { status: 500 })
  }
}
