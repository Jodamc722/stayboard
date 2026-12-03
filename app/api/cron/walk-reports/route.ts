// WALK REPORTS (lib/walk-reports) — the webhook's safety net and the Monday roll-up.
//   every pass   finished program tasks from the last 3 days with no report yet get one (filed,
//                fix tasks raised, owners emailed as the program says);
//   every pass   a weekly walk nobody finished, two days after its day: the letter is drafted from it
//                as it stands when enough is answered, else the reviewers get one note for the week;
//   Monday       the week's roll-up for every program with a weekly report, once per program.
// Manual: ?dry=1 shows the week's roll-up and what the weekly check would do, without sending;
// ?weekly=1 sends the roll-up on any day; ?sweep=0 skips the sweep.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { sweepFinishedWalks, sendWeeklyDigests, settleDrafts, weeklyWalkCheck } from '@/lib/walk-reports'
import { ymdET } from '@/lib/site-programs'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const dry = sp.get('dry') === '1'
  const today = ymdET(new Date())
  const monday = new Date(today + 'T12:00:00Z').getUTCDay() === 1
  const sweep = sp.get('sweep') === '0' || dry ? null : await sweepFinishedWalks(3)
  // After the sweep, so a walk finished this morning is filed as finished, not as it stands.
  const check = await weeklyWalkCheck({ today, dryRun: dry }).catch((e: any) => ({ checked: 0, filed: [] as string[], noted: [] as string[], lines: ['weekly check failed: ' + String(e?.message || e).slice(0, 160)] }))
  const weekly = monday || sp.get('weekly') === '1' || dry ? await sendWeeklyDigests({ dryRun: dry, force: sp.get('weekly') === '1' || dry, today }) : null
  // Drafts the reviewer has since sent are marked sent (a Gmail draft disappears when it is sent).
  const drafts = dry ? null : await settleDrafts().catch(() => null)
  const count = (sweep ? sweep.filed.length : 0) + (weekly ? weekly.sent.length : 0) + check.filed.length
  return NextResponse.json({ ok: (!sweep || !sweep.errors.length) && (!weekly || weekly.ok), today, sweep, check, weekly, drafts, count })
}
const receipted = withRouteReceipt<NextRequest>('walk-reports', run, { skipWhen: (req) => req.nextUrl.searchParams.get('dry') === '1' })
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
