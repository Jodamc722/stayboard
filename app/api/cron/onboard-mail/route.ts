// ONBOARDING BY EMAIL, EVERY 10 MINUTES (lib/onboard-mail). Reads mail sent, copied or bcc'd to
// jon+onboarding@stay-hospitality.com, adds the owner to Owner onboarding with the signed agreement, and answers the
// salesperson with what is still missing. ON from the start (Jon, 2026-12-08); the switch is GET/POST /api/onboard-mail.
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { scanOnboardMail } from '@/lib/onboard-mail'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const r = await scanOnboardMail({ by: 'onboard-mail', origin: req.nextUrl.origin })
  return NextResponse.json({ ok: r.ok, ran: r.ran, count: r.handled.length, waiting: r.waiting, ...(r.note ? { note: r.note } : {}), ...(r.error ? { error: r.error } : {}) })
}
const receipted = withRouteReceipt('onboard-mail', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
