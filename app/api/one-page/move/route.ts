// ONE-PAGE DESK, PIECE 3: move one Breezeway task to another person and/or day (drag on the Board or Schedule tab).
// RETHINK PIECE 2 (Jon 12-18 20:42Z, one save model): the move is STAGED (app_settings desk_staged), not written to
// Breezeway. /api/one-page/push sends staged moves. POST { taskId, assigneeIds?, date?, time? (HH:MM), confirm? }
// → { ok, staged, taskId, date, assigneeIds, pending, undo }
//   409 { guard: 'block' | 'check', reason, needsConfirm } when the task guard says the day doesn't fit.
// Rules (pure, tested): lib/one-page-move-rules. The guard (lib/task-guard) judges the day the task lands on; a
// departure clean never changes day. Same write gate as the scheduler's own assign (schedule:edit).
import { NextResponse } from 'next/server'
import { noCodes } from '@/lib/briefs/field-recap'
import { cleanText } from '@/lib/api-v1-text'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { neverAssignRefusal } from '@/lib/never-assign'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { liveListings } from '@/lib/multical-data'
import { listBreezewayPeople } from '@/lib/breezeway'
import { bustDay } from '@/lib/bust'
import { DESK_STAGED_KEY, readStaged, currentOf, stageChange } from '@/lib/desk-stage-rules'
import { checkTasks } from '@/lib/task-guard'
import { resolveGuardType } from '@/lib/task-guard-rules'
import { taskTabOf, isDoneStatus } from '@/lib/task-tabs-rules'
import { planDeskMove, guardOutcome, needsGuard, hhmm } from '@/lib/one-page-move-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function POST(req: Request) {
  const gate = await requireLevel('schedule', 'edit')
  if (!gate.ok) return gate.res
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
  // The desk shows staged changes on top of Breezeway, so a second drag starts from the staged state.
  const store = readStaged(await getSettingFresh<unknown>(DESK_STAGED_KEY, null).catch(() => null))
  const mirror = { date: str(row.scheduled_date).slice(0, 10), ids: prevIds, time: hhmm((row as any).sched) }
  const kind = taskTabOf(str(row.name), row.type_department)
  let cur = currentOf(mirror, store[taskId])
  if (kind === 'departures' && lid) {
    const { data: sr } = await db.from('schedule_staged').select('cleaner_id').eq('listing_id', lid).eq('date', mirror.date).maybeSingle()
    if (sr && sr.cleaner_id != null) cur = { ...cur, ids: [Number(sr.cleaner_id)] }
  }
  const task = { id: taskId, name: str(row.name), kind, date: cur.date, time: cur.time || null, done,
    started: !done && (!!row.started_at || /progress|start/i.test(str(row.status))), listingId: lid || null, assigneeIds: cur.ids }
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
  let market = ''
  if (lid) { try { market = (await liveListings()).find(u => u.listingId === lid)?.market || '' } catch { /* push groups it under All */ } }
  const after = { date: plan.patch.scheduled_date || cur.date, ids: plan.patch.assignments ?? cur.ids, time: plan.patch.scheduled_time ? hhmm(plan.patch.scheduled_time) : cur.time }
  // RETHINK PIECE 3 (one engine): a departure clean handed to ONE person is staged where the Scheduler stages it
  // (schedule_staged, listing + checkout day), so the real Scheduler shows it as Staged and the push carries the
  // Scheduler's own note (door code, re-book, guest out) and intel block. Anything else stays in desk_staged.
  if (kind === 'departures' && lid && !plan.dateChanged && !plan.timeChanged && after.ids.length <= 1 && !(after.ids.length === 0 && mirror.ids.length > 0)) {
    const backToMirror = after.ids.length === mirror.ids.length && after.ids.every(x => mirror.ids.includes(x))
    let res: { error: any }
    if (backToMirror || !after.ids.length) res = await db.from('schedule_staged').delete().eq('listing_id', lid).eq('date', mirror.date) as any
    else {
      let name: string | null = null
      try { name = (await listBreezewayPeople()).find(p => Number(p.id) === after.ids[0])?.name || null } catch { /* name is display only */ }
      res = await db.from('schedule_staged').upsert({ listing_id: lid, date: mirror.date, cleaner_id: after.ids[0], cleaner_name: name, updated_at: new Date().toISOString(), updated_by: str(gate.access.email) || null }, { onConflict: 'listing_id,date' }) as any
    }
    if (res.error) return NextResponse.json({ ok: false, error: 'Could not save the change. Try again.' }, { status: 500 })
    if (store[taskId]) { const rest = { ...store }; delete rest[taskId]; await setSetting(DESK_STAGED_KEY, rest, str(gate.access.email) || null) }
    bustDay()
    return NextResponse.json({ ok: true, staged: !backToMirror, taskId, date: mirror.date, assigneeIds: after.ids, undo: plan.undo })
  }
  const next = stageChange(store, { taskId, listingId: lid || null, name: (noCodes(cleanText(str(row.name)) || '') || '').slice(0, 120), kind, market, mirror, after, names: [], by: str(gate.access.email), at: new Date().toISOString() })
  const w = await setSetting(DESK_STAGED_KEY, next.store, str(gate.access.email) || null)
  if (!w.ok) return NextResponse.json({ ok: false, error: 'Could not save the change. Try again.' }, { status: 500 })
  return NextResponse.json({ ok: true, staged: next.staged, taskId, date: after.date, assigneeIds: after.ids, pending: Object.keys(next.store).length, undo: plan.undo })
}
