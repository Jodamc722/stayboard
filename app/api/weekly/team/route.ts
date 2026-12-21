// /api/weekly/team?from=&to= — each team member's week in Breezeway, for the meeting's completion slides (Jon,
// 2026-12-21: "It should also track completion [by] team members"). Every task SCHEDULED in the week that was not
// deleted, with who held it, whether it was finished, and the market of the home it was at (dim_unit). The page turns
// these into one row a person and sets the Homebase hours from the Labor report beside them
// (lib/weekly-meeting-rules completionRows). Names only as Breezeway has them; no pay.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pageRows } from '@/lib/db-page'
import { isYmd, type WeekTask } from '@/lib/weekly-meeting-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function GET(req: NextRequest) {
  const g = await requireLevel('weekly', 'view'); if (!g.ok) return g.res
  const sp = req.nextUrl.searchParams
  const from = String(sp.get('from') || ''), to = String(sp.get('to') || '')
  if (!isYmd(from) || !isYmd(to) || from > to || Date.parse(to) - Date.parse(from) > 31 * 86400000) return NextResponse.json({ ok: false, error: 'A week is needed: from and to.' }, { status: 400, headers: NO_STORE })
  try {
    const db = supabaseAdmin()
    const [units, tasks] = await Promise.all([
      pageRows<any>((a, b) => db.from('dim_unit').select('bz_home_id,market').not('bz_home_id', 'is', null).order('bz_home_id').range(a, b), 6),
      pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,home_id,type_department,status,assignee_name,assignees,total_minutes')
        .gte('scheduled_date', from).lte('scheduled_date', to).neq('status', 'deleted').order('id').range(a, b), 12),
    ])
    const market: Record<string, string> = {}
    for (const u of units.rows) if (u.bz_home_id != null && u.market) market[String(u.bz_home_id)] = String(u.market)
    const out: WeekTask[] = tasks.rows.map((t: any) => {
      const names: string[] = (Array.isArray(t.assignees) ? t.assignees : []).map((a: any) => String((a && a.name) || '').trim()).filter(Boolean)
      if (!names.length && t.assignee_name) names.push(String(t.assignee_name).trim())
      return { assignees: names, status: String(t.status || ''), market: market[String(t.home_id)] || '', dept: String(t.type_department || 'other'), minutes: typeof t.total_minutes === 'number' ? t.total_minutes : null }
    })
    return NextResponse.json({ ok: true, from, to, tasks: out, truncated: tasks.truncated }, { headers: NO_STORE })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500, headers: NO_STORE })
  }
}
