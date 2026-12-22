// OPS BOARD /ops piece 1 (Jon 2026-12-22 18:43Z "add tasks, remove tasks"): CANCEL a task, STAGED like every desk change.
// Owner-only while /ops is a preview (schedule:edit + superadmin).
//   POST { taskId }               → stage the cancel (Push cancels it in Breezeway, read back). { ok, staged, undo }
//   POST { taskId, undo: true }   → take back a staged cancel before Push.
//   POST { taskId, reopen: true } → Undo AFTER Push: reopenBreezewayTask (read back). Only a task the BOARD cancelled
//                                   on Push in the last 14 days (app_settings desk_cancelled, Vic 589), never one
//                                   staff or Upkeep cancelled in Breezeway.
// A departure clean is never cancelled (unassign only; deleting stays admin-only in Classic). A done or started task is
// refused too. Rules: lib/desk-stage-rules (stageCancel, unstageCancel); the pattern is Eve's task_cancel.
import { NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { liveListings } from '@/lib/multical-data'
import { breezewayConfigured, reopenBreezewayTask } from '@/lib/breezeway'
import { noCodes } from '@/lib/briefs/field-recap'
import { cleanText } from '@/lib/api-v1-text'
import { bustBoards } from '@/lib/bust'
import { DESK_STAGED_KEY, readStaged, stageCancel, unstageCancel, CANCEL_REFUSED_KINDS, DESK_CANCELLED_KEY, readCancelled } from '@/lib/desk-stage-rules'
import { taskTabOf, isDoneStatus } from '@/lib/task-tabs-rules'
import { hhmm } from '@/lib/one-page-move-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))

export async function POST(req: Request) {
  const gate = await requireLevel('schedule', 'edit')
  if (!gate.ok) return gate.res
  const by = str(gate.access.email)
  if (!isSuperadmin(by)) return NextResponse.json({ ok: false, error: 'Cancelling from the board is owner-only while it is a preview.' }, { status: 403 })
  const body = await req.json().catch(() => ({} as any))
  const taskId = str(body?.taskId).trim()
  if (!/^\d{1,15}$/.test(taskId)) return NextResponse.json({ ok: false, error: 'taskId required' }, { status: 400 })
  const db = supabaseAdmin()

  if (body?.undo === true) {
    const cur = readStaged(await getSettingFresh<unknown>(DESK_STAGED_KEY, null).catch(() => null))
    const r = unstageCancel(cur, taskId)
    if (!r.removed) return NextResponse.json({ ok: true, removed: false })
    const w = await setSetting(DESK_STAGED_KEY, r.store, by || null)
    if (!w.ok) return NextResponse.json({ ok: false, error: 'Could not take it back. Try again.' }, { status: 500 })
    return NextResponse.json({ ok: true, removed: true })
  }

  const { data: row, error } = await db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,reference_property_id,home_id,assignees,finished_at,started_at,sched:raw->>scheduled_time').eq('id', taskId).maybeSingle()
  if (error) return NextResponse.json({ ok: false, error: 'Could not read the task.' }, { status: 500 })
  if (!row) return NextResponse.json({ ok: false, error: 'Task not found. It may have been deleted in Breezeway.' }, { status: 404 })
  const kind = taskTabOf(str(row.name), row.type_department)

  if (body?.reopen === true) {
    if (!breezewayConfigured()) return NextResponse.json({ ok: false, error: 'Breezeway not configured.' }, { status: 503 })
    const mineList = readCancelled(await getSettingFresh<unknown>(DESK_CANCELLED_KEY, null).catch(() => null))
    if (!mineList[taskId] || !/cancel/i.test(str(row.status))) return NextResponse.json({ ok: false, error: 'Only a task cancelled from the board in the last 14 days can be reopened here.' }, { status: 409 })
    const r = await reopenBreezewayTask(taskId)
    if (!r.ok) { console.error('desk reopen', taskId, r.status, str(r.text).slice(0, 200)); return NextResponse.json({ ok: false, error: 'Breezeway did not reopen it. Reopen it in Breezeway.' }, { status: 502 }) }
    await db.from('breezeway_tasks_sync').update({ status: 'created' }).eq('id', taskId)
    const rest = { ...mineList }; delete rest[taskId]
    await setSetting(DESK_CANCELLED_KEY, rest, by || null)
    bustBoards()
    return NextResponse.json({ ok: true, reopened: true })
  }

  if (CANCEL_REFUSED_KINDS.includes(kind)) return NextResponse.json({ ok: false, error: 'A departure clean can only be unassigned, not cancelled.' }, { status: 400 })
  if (isDoneStatus(row.status, row.finished_at)) return NextResponse.json({ ok: false, error: 'It is already done.' }, { status: 409 })
  if (/deleted|cancel/i.test(str(row.status))) return NextResponse.json({ ok: false, error: 'It is already cancelled.' }, { status: 409 })
  if (row.started_at || /progress|start/i.test(str(row.status))) return NextResponse.json({ ok: false, error: 'Someone has started it. Ask them before cancelling.' }, { status: 409 })
  let lid = str(row.reference_property_id)
  if (!lid && row.home_id != null) {
    const { data: p } = await db.from('breezeway_properties').select('reference_property_id').eq('home_id', row.home_id).maybeSingle()
    lid = str(p?.reference_property_id)
  }
  let market = ''
  if (lid) { try { market = (await liveListings()).find(u => u.listingId === lid)?.market || '' } catch { /* push groups it under All */ } }
  const ids: number[] = Array.isArray(row.assignees) ? row.assignees.map((a: any) => Number(a?.id ?? a?.assignee_id)).filter((n: number) => Number.isFinite(n) && n > 0) : []
  const mirror = { date: str(row.scheduled_date).slice(0, 10), ids, time: hhmm((row as any).sched) }
  const cur = readStaged(await getSettingFresh<unknown>(DESK_STAGED_KEY, null).catch(() => null))
  const next = stageCancel(cur, { taskId, listingId: lid || null, name: (noCodes(cleanText(str(row.name)) || '') || '').slice(0, 120), kind, market, mirror, by, at: new Date().toISOString() })
  const w = await setSetting(DESK_STAGED_KEY, next, by || null)
  if (!w.ok) return NextResponse.json({ ok: false, error: 'Could not stage it. Try again.' }, { status: 500 })
  return NextResponse.json({ ok: true, staged: true, taskId, undo: { taskId, undo: true }, pending: Object.keys(next).length })
}
