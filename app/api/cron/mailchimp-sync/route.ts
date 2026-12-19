// MAILCHIMP DAILY OTA PUSH (Eric, 2026-12-18: "Make sure Lighthouse adds guests to the OTA Guests
// audience"). Once a day, OTA guests who checked in during the last 60 days go into the connected
// audience, so the OTA guest emails in Mailchimp keep getting new people without anyone pressing Push.
// Who is picked: lib/mailchimp-guard.ts pickAutoSync. Every other gate (relays, channel rules, unhappy
// guests, opt-outs, owners' audiences) is inside syncContacts, exactly as for a manual push.
// Does nothing unless Mailchimp is connected and the Daily push box on Contacts → Mailchimp is ticked.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { getMailchimp, setMailchimp, syncContacts } from '@/lib/mailchimp'
import { AUTO_SYNC_WINDOW_DAYS, pickAutoSync, ymdMinus } from '@/lib/mailchimp-guard'
import { loadContacts } from '@/lib/contacts-load'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const conn = await getMailchimp()
  if (!conn) return NextResponse.json({ ok: true, ran: false, count: 0, note: 'Mailchimp is not connected.' })
  if (!conn.autoSync) return NextResponse.json({ ok: true, ran: false, count: 0, note: 'Daily push is off.' })

  const { contacts, today } = await loadContacts()
  const since = ymdMinus(today, AUTO_SYNC_WINDOW_DAYS)
  const picked = pickAutoSync(contacts, since)
  const result = await syncContacts(conn, picked)
  const count = result.created + result.updated
  // Re-read before writing so a disconnect or switch-off during the run is not undone by this save.
  const now = await getMailchimp()
  if (now && now.apiKey === conn.apiKey && now.audienceId === conn.audienceId) {
    await setMailchimp({ ...now, lastAutoAt: new Date().toISOString(), lastAutoCount: count }, 'mailchimp-sync')
  }
  const blocked = result.errors.find(e => e.email === 'audience')
  return NextResponse.json({
    ok: !blocked && !(result.failed && !count), ran: true, count,
    since, picked: picked.length, newStatus: result.newStatus,
    optOutCheck: { audiences: result.optOutAudiences, done: result.optOutCheckDone, subscribedHereOptedOutElsewhere: result.subscribedHereOptedOutElsewhere },
    created: result.created, updated: result.updated, failed: result.failed,
    skipped: { restricted: result.skippedRestricted, notMailable: result.skippedNotMailable, unhappy: result.skippedUnhappy,
      unsubscribed: result.skippedUnsubscribed, cleaned: result.skippedCleaned, archived: result.skippedArchived,
      optedOutElsewhere: result.skippedOptedOutElsewhere },
    ...(result.errors.length ? { error: result.errors.slice(0, 5).map(e => e.email + ': ' + e.reason).join(' | ') } : {}),
  })
}
const receipted = withRouteReceipt('mailchimp-sync', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
