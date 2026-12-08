// TEAM SCORECARDS, EVERY NIGHT (lib/team-scorecard). Rebuilds this month and the two before it from
// source: reviews arrive up to two weeks after a stay and supervisors finish inspections late, so a
// month keeps moving for a while after it ends. Older months stay as they were stored. A signed-in admin
// may pass ?from=YYYY-MM to rebuild every month from there (the backfill). BARE PATH for the scheduler.
import { NextRequest, NextResponse } from 'next/server'
import { requireCron } from '@/lib/cron-auth'
import { withRouteReceipt } from '@/lib/automation-runs'
import { saveMonth, monthOf, prevMonth, todayET, FIRST_MONTH } from '@/lib/team-scorecard'
import { supabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function run(req: NextRequest) {
  const gate = await requireCron(req)
  if (!gate.ok) return gate.res
  const cur = monthOf(todayET())
  const asked = String(new URL(req.url).searchParams.get('from') || '')
  const start = gate.access && /^\d{4}-\d{2}$/.test(asked) ? (asked < FIRST_MONTH ? FIRST_MONTH : asked) : prevMonth(prevMonth(cur))
  const months: string[] = []
  for (let m = cur; m >= start; m = prevMonth(m)) months.push(m)
  // CATCHING UP OLDER MONTHS (2026-12-08): a month stored before the review reader and the unit normals
  // (no reviewsExcluded in its check) is rebuilt too, three a night, until every month is on today's rules.
  if (!(gate.access && asked)) {
    const { data } = await supabaseAdmin().from('team_scorecard_months').select('month,check_data').lt('month', start).order('month', { ascending: false })
    const stale = ((data || []) as any[]).filter(r => r.check_data?.reviewsExcluded == null).map(r => String(r.month)).slice(0, 3)
    for (const m of stale) months.push(m)
  }
  const done: { month: string; people: number; cleans: number; unmatched: number }[] = []
  const failed: { month: string; error: string }[] = []
  const deadline = Date.now() + 270_000
  for (const m of months) {
    if (Date.now() > deadline) { failed.push({ month: m, error: 'out of time — run again' }); continue }
    try {
      const r = await saveMonth(m)
      done.push({ month: m, people: r.people, cleans: r.check.cleansFound, unmatched: r.check.unmatched.length })
    } catch (e: any) { failed.push({ month: m, error: String(e?.message || e).slice(0, 200) }) }
  }
  return NextResponse.json({ ok: !failed.length, count: done.length, done, failed }, { status: failed.length && !done.length ? 500 : 200 })
}
const receipted = withRouteReceipt('team-scorecards', run)
export async function GET(req: NextRequest) { return receipted(req) }
export async function POST(req: NextRequest) { return receipted(req) }
