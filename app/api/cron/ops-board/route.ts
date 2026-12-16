// THE OPS BOARD REMINDERS, EVERY 10 MINUTES (lib/ops-board), plus building license renewals (lib/building-licenses). Creates today's runs; in dry run (the default) only logs
// what it would send; once Jon turns it on, drafts into the Slack outbox (event ops_duty, approval on by default).
// BARE PATH ON PURPOSE — a Vercel cron pointed at a path WITH A QUERY STRING never fires.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { remindersPass } from '@/lib/ops-board'
import { licenseRenewalPass } from '@/lib/building-licenses'
import { siteOrigin } from '@/lib/site-origin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const origin = siteOrigin(req.nextUrl.origin)
  const r = await remindersPass(origin)
  // Building license renewals (migrations 203, 243) ride on this cron: 60 days before expiry, then weekly while expired
  // (Jon, 2026-12-16), per row only when its reminders are on.
  const licenses = await licenseRenewalPass(origin).catch((e: any) => ({ reminded: 0, error: String(e?.message || e).slice(0, 200) }))
  return NextResponse.json({ ...r, licenses })
}
const receipted = withRouteReceipt('ops-board', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
