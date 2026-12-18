// ONE-PAGE DESK, PIECE 3: move one Breezeway task to another person and/or day (drag on the Board or Schedule tab).
// POST { taskId, assigneeIds?, date?, time? (HH:MM), confirm? } → { ok, taskId, date, assigneeIds, assignees, undo }
//   409 { guard: 'block' | 'check', reason, needsConfirm } when the task guard says the day doesn't fit.
// Rules (pure, tested): lib/one-page-move-rules. The guard (lib/task-guard) judges the day the task lands on; a
// departure clean never changes day. Same write gate as the scheduler's own assign (schedule:edit).
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { breezewayConfigured, updateBreezewayTask, retrieveBreezewayTask } from '@/lib/breezeway'
import { neverAssignRefusal } from '@/lib/never-assign'
import { bustBoards } from '@/lib/bust'
import { checkTasks } from '@/lib/task-guard'
import { resolveGuardType } from '@/lib/task-guard-rules'
import { taskTabOf, isDoneStatus } from '@/lib/task-tabs-rules'
import { planDeskMove, guardOutcome, needsGuard } from '@/lib/one-page-move-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function POST(req: Request) {
  const gate = await requireLevel('schedule', 'edit')
  if (!gate.ok) return gate.res
  if (!breezewayConfigured()) return NextResponse.json({ ok: false, error: 'Breezeway not configured.' }, { status: 503 })
  const body = await req.json().catch(() => ({} as any))
  const taskId = str(body?.taskId).trim()
  if (!/^\d{1,15}$/.test(taskId)) return NextResponse.json({ ok: false, error: 'taskId required' }, { status: 400 })
  const db = supabaseAdmin()
  const { data: row, error } = await db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,reference_property_id,home_id,assignees,finished_at,started_at,sched:raw->>scheduled_time').eq('id', taskId).maybeSingle()
  if (error) return NextResponse.json({ ok: false, error: 'Could not read the task.' }, { status: 500 })
  if (!row) return NextResponse.json({ ok: false, error: 'Task not found. It may have been deleted in Breezeway.' }, { status: 404 })
  let lid = str(row.reference_property_id)
  if (!lid && row.home_id != null) {
    const { data: p } = await db.from('breezeway_properties').select('reference_property_id').eq('home_id', row.home_id).maybeSingle()
    lid = str(p?.reference_property_id)
  }
  const done = isDoneStatus(row.status, row.finished_at)
  const prevIds: number[] = Array.isArray(row.assignees) ? row.assignees.map((a: any) => Number(a?.id ?? a?.assignee_id)).filter((n: number) => Number.isFinite(n) && n > 0) : []
  const task = { id: taskId, name: str(row.name), kind: taskTabOf(str(row.name), row.type_department), date: str(row.scheduled_date).slice(0, 10), time: str((row as any).sched) || null, done,
    started: !done && (!!row.started_at || /progress|start/i.test(str(row.status))), listingId: lid || null, assigneeIds: prevIds }
  const plan = planDeskMove(task, { date: body?.date ?? null, assigneeIds: Array.isArray(body?.assigneeIds) ? body.assigneeIds : null, time: body?.time ?? null }, todayET())
  if (!plan.ok) return NextResponse.json({ ok: false, error: plan.reason, es: plan.es }, { status: 400 })
  const target = plan.patch.scheduled_date || task.date
  // THE GUARD has the final say on the day the task lands on. No unit (a building common area) = nothing to judge.
  if (lid && needsGuard(plan)) {
    const [v] = await checkTasks([{ listingId: lid, date: target, name: task.name, type: resolveGuardType(task.name, null) }])
    const g = guardOutcome(v, plan.dateChanged, body?.confirm === true)
    if (!g.go) return NextResponse.json({ ok: false, guard: v.level === 'block' ? 'block' : 'check', needsConfirm: g.needsConfirm, reason: g.reason }, { status: g.status })
  }
  if (plan.patch.assignments?.length) {
    const refusal = await neverAssignRefusal({ ids: plan.patch.assignments })
    if (refusal) return NextResponse.json({ ok: false, error: refusal }, { status: 400 })
  }
  const w = await updateBreezewayTask(taskId, plan.patch)
  if (!w.ok) {
    console.error('one-page move: Breezeway', w.status, w.text.slice(0, 500))
    return NextResponse.json({ ok: false, error: `Breezeway didn't take the change (status ${w.status}).` }, { status: 502 })
  }
  // VERIFY + WRITE THROUGH (same as /api/breezeway/assign): read the task back and stamp the mirror, so the board's
  // reload shows the move instead of the pre-move row until the 30-minute sync.
  let assignees: string[] = [], date = target
  try {
    const back = await retrieveBreezewayTask(taskId)
    const t: any = back.ok && back.data ? (back.data.task || back.data) : null
    const asg = Array.isArray(t?.assignments) ? t.assignments : []
    const people = asg.map((a: any) => ({ id: a?.assignee_id ?? a?.id ?? null, name: a?.name ?? null })).filter((a: any) => a.id || a.name)
    assignees = people.map((p: any) => str(p.name)).filter(Boolean)
    if (t?.scheduled_date) date = str(t.scheduled_date).slice(0, 10)
    await db.from('breezeway_tasks_sync').update({ assignees: people, scheduled_date: date }).eq('id', taskId)
  } catch { /* the sync catches up; the write itself succeeded */ }
  bustBoards()
  return NextResponse.json({ ok: true, taskId, date, assigneeIds: plan.patch.assignments ?? prevIds, assignees, undo: plan.undo })
}
