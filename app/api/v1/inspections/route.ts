// INSPECTIONS, scored (lib/inspection-results): every finished inspection task with its pass rate and
// the housekeeper or technician it audited. ?date= or ?from=&to= (at most 31 days).
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { v1Gate, todayET } from '@/lib/api-v1'
import { dayRange } from '@/lib/api-v1-range'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'schedule'); if (!g.ok) return g.res
  const q = req.nextUrl.searchParams
  const r = dayRange({ date: q.get('date'), from: q.get('from'), to: q.get('to') }, todayET())
  if ('error' in r) return g.refuse(NextResponse.json({ error: "bad_range", message: r.error }, { status: 400 }))
  const { data } = await supabaseAdmin().from('inspection_results')
    .select('task_id,kind,listing_id,unit,scheduled_date,finished_at,inspector,subject_name,yes_count,no_count,pass_rate,score,clean_finished,answered,total')
    .gte('scheduled_date', r.from).lte('scheduled_date', r.to).order('scheduled_date').limit(3000)
  const out = ((data as any[]) || []).map(x => ({
    taskId: x.task_id, kind: x.kind, listingId: x.listing_id, unit: x.unit, date: x.scheduled_date, finishedAt: x.finished_at,
    inspector: x.inspector, subject: x.subject_name, yes: x.yes_count, no: x.no_count, passRate: x.pass_rate, score: x.score,
    // passed = every Yes/No item answered Yes; null when none was answered
    passed: x.yes_count + x.no_count > 0 ? x.no_count === 0 : null, cleanFinished: x.clean_finished, answered: x.answered, total: x.total,
  }))
  return g.send(out, { from: r.from, to: r.to, count: out.length })
}
