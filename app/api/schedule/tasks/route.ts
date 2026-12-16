// THE SCHEDULER'S TASK TABS — every non-departure task for a day or a range (Jon, 2026-12-16: "in the daily
// scheduler have the ability to click a tab to move to Inspections: see all assigned inspections … Same with
// stripping units, or any task we want").
//
//   GET /api/schedule/tasks?tab=inspections|strips|maintenance|other&from=YYYY-MM-DD&to=YYYY-MM-DD
//     → { ok, tab, from, to, groups: [{ building, tasks[] }], counts, today }
//
// Read-only, from the Breezeway mirror (breezeway_tasks_sync), named and placed by the calendar's live listings
// (lib/multical-data). Which tab a task is on is lib/task-tabs-rules' taskTabOf — departure cleans are decided by
// the same isDepartureCleanName the departure board and its KPIs use, so they never appear here, and nothing here
// feeds the board (it reads /api/schedule, untouched).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pageRows } from '@/lib/db-page'
import { liveListings, ymdET, isYmd, plusDays } from '@/lib/multical-data'
import { PLAN_TABS, tabList, isDoneStatus, type PlanTab, type TabTask } from '@/lib/task-tabs-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const str = (v: any) => String(v ?? '').trim()

export async function GET(req: NextRequest) {
  const gate = await requireLevel('schedule', 'view')
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const tab = (PLAN_TABS.indexOf(sp.get('tab') as any) >= 0 ? sp.get('tab') : 'inspections') as PlanTab
  const today = ymdET(new Date())
  const from = isYmd(str(sp.get('from'))) ? str(sp.get('from')) : today
  let to = isYmd(str(sp.get('to'))) ? str(sp.get('to')) : from
  if (to < from) to = from
  if (plusDays(from, 31) < to) to = plusDays(from, 31)
  try {
    const db = supabaseAdmin()
    const [units, r, props] = await Promise.all([
      liveListings(),
      pageRows<any>((a, b) => db.from('breezeway_tasks_sync')
        .select('id,name,type_department,status,scheduled_date,reference_property_id,home_id,assignees,assignee_name,report_url,finished_at')
        .gte('scheduled_date', from).lte('scheduled_date', to).neq('status', 'deleted').order('id').range(a, b), 20),
      db.from('breezeway_properties').select('home_id,reference_property_id,name').limit(2000),
    ])
    const byL: Record<string, { unit: string; building: string; market: string }> = {}
    for (const u of units) byL[u.listingId] = { unit: u.unit, building: u.building, market: u.market }
    const byHome: Record<string, { lid: string; name: string }> = {}
    for (const p of ((props.data || []) as any[])) byHome[String(p.home_id)] = { lid: str(p.reference_property_id), name: str(p.name) }
    const market = str(sp.get('market'))
    const tasks: TabTask[] = []
    for (const t of (r.rows as any[])) {
      const lid = str(t.reference_property_id) || byHome[String(t.home_id)]?.lid || ''
      const place = byL[lid] || { unit: byHome[String(t.home_id)]?.name || (lid ? lid : 'Breezeway home ' + str(t.home_id)), building: 'Other', market: '' }
      if (market && market !== 'All' && place.market !== market) continue
      const asg = Array.isArray(t.assignees) ? t.assignees.map((a: any) => str(a?.name)).filter(Boolean) : []
      if (!asg.length && str(t.assignee_name)) asg.push(str(t.assignee_name))
      tasks.push({ id: str(t.id), name: str(t.name), department: t.type_department || null, status: t.status || null, date: t.scheduled_date ? str(t.scheduled_date).slice(0, 10) : null,
        listingId: lid || null, unit: place.unit, building: place.building, market: place.market, assignees: asg, reportUrl: t.report_url || null, done: isDoneStatus(t.status, t.finished_at) })
    }
    const list = tabList(tasks, tab)
    return NextResponse.json({ ok: true, tab, from, to, today, truncated: !!r.truncated, ...list })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
