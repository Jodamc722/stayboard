// PROPERTY PROGRAMS (lib/site-programs) — the Upkeep page's scheduled templates. Each run: per place,
// the open task is kept (moved to today if it is from an earlier day), cleaners there today are added,
// and a task is created only on the place's days when none is open. ?dry=1 shows what it would do.
// BARE PATH ON PURPOSE for the scheduler — the dry run is for people.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { runPrograms } from '@/lib/site-programs'
import { rollOnboardingCleans } from '@/lib/onboarding-cleans'
import { runOnboardingAuto, type OnbAutoResult } from '@/lib/onboarding-auto'
import { runDbpr } from '@/lib/dbpr'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const dryRun = req.nextUrl.searchParams.get('dry') === '1'
  const r = await runPrograms({ dryRun })
  // Unfinished onboarding tasks from an earlier day move to today (Jon, 2026-11-19 and 12-29).
  let onboarding: Awaited<ReturnType<typeof rollOnboardingCleans>> | { ok: false; error: string }
  try { onboarding = await rollOnboardingCleans({ dryRun }) } catch (e: any) { onboarding = { ok: false, error: String(e?.message || e).slice(0, 160) } }
  const rolled = 'moved' in onboarding ? onboarding.moved.length : 0
  // Every new listing gets its onboarding clean, walkthrough and problem checks (Jon, 2026-12-21 and 12-29).
  let newCleans: OnbAutoResult | { ok: false; error: string }
  try { newCleans = await runOnboardingAuto({ dryRun }) } catch (e: any) { newCleans = { ok: false, error: String(e?.message || e).slice(0, 160) } }
  const newN = 'filed' in newCleans ? newCleans.filed.length + newCleans.charged.length : 0
  // The DBPR inspection checklist (Jon, 2026-12-02): open a round that is due, keep its one task on
  // today with what is left in the title, close a round whose every line is checked.
  let dbpr: Awaited<ReturnType<typeof runDbpr>> | { ok: false; error: string }
  try { dbpr = await runDbpr({ dryRun, by: 'site-programs' }) } catch (e: any) { dbpr = { ok: false, error: String(e?.message || e).slice(0, 160) } }
  const dbprN = 'created' in dbpr ? dbpr.created + dbpr.moved + dbpr.updated + dbpr.closed : 0
  return NextResponse.json({ ...r, plans: undefined, onboarding, newCleans, dbpr, count: r.created + r.moved + r.updated + r.cancelled + (dryRun ? 0 : rolled + newN + dbprN) })
}
const receipted = withRouteReceipt<NextRequest>('site-programs', run, { skipWhen: (req) => req.nextUrl.searchParams.get('dry') === '1' })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
