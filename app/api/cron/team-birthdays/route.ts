// BIRTHDAYS IN SLACK, every morning (lib/team-birthdays). ?dry=1 lists who would be celebrated without posting.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { runBirthdays } from '@/lib/team-birthdays'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const r = await runBirthdays({ dryRun: new URL(req.url).searchParams.get('dry') === '1' })
  return NextResponse.json({ ...r, count: r.posted.length }, { status: r.ok ? 200 : 500 })
}
const receipted = withRouteReceipt('team-birthdays', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
