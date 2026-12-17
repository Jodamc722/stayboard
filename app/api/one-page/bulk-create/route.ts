// ONE-PAGE DESK BULK BAR: create one task on many units, and Undo it.
// POST { name, department, priority, date, listingIds, assigneeId? } → the task guard runs again here, whatever the
//   page sent (lib/task-guard); only units it passes get a task. Created ids are logged under the person who asked.
// DELETE { runId } → Undo: deletes only the tasks THIS person's run created (from the server's own log), within
//   15 minutes, and never one Breezeway reused or that someone has started. plan:edit.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { createBreezewayTask, bzApi, retrieveBreezewayTask } from '@/lib/breezeway'
import { neverAssignRefusal } from '@/lib/never-assign'
import { checkTasks } from '@/lib/task-guard'
import { setSetting } from '@/lib/app-settings'
import { bustBoards } from '@/lib/bust'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const LOG_KEY = 'op_bulk_log'
const UNDO_MS = 15 * 60_000
const DEPTS = ['housekeeping', 'inspection', 'maintenance']
const PRIOS = ['urgent', 'high', 'normal', 'low']
type Run = { runId: string; by: string; at: string; name: string; date: string; ids: string[]; undone?: string }

async function readLog(): Promise<Run[] | null> {
  const { data, error } = await supabaseAdmin().from('app_settings').select('value').eq('key', LOG_KEY).maybeSingle()
  if (error) return null
  try { const v = (data as any)?.value; const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a : [] } catch { return [] }
}

export async function POST(req: Request) {
  const gate = await requireLevel('plan', 'edit')
  if (!gate.ok) return gate.res
  const by = String(gate.access.email || '').toLowerCase()
  const b = await req.json().catch(() => ({} as any))
  const name = String(b?.name || '').trim().slice(0, 120)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b?.date || '')) ? String(b.date) : ''
  const department = DEPTS.includes(b?.department) ? b.department : 'maintenance'
  const priority = PRIOS.includes(b?.priority) ? b.priority : 'normal'
  const ids: string[] = Array.from(new Set<string>((Array.isArray(b?.listingIds) ? b.listingIds : []).map((x: any) => String(x)).filter((x: string) => /^[A-Za-z0-9]{6,40}$/.test(x)))).slice(0, 100)
  const assignee = Number(b?.assigneeId)
  if (!by || !name || !date || !ids.length) return NextResponse.json({ ok: false, error: 'name, date and units are needed' }, { status: 400 })
  if (Number.isFinite(assignee) && assignee > 0) { const no = await neverAssignRefusal({ ids: [assignee] }); if (no) return NextResponse.json({ ok: false, error: no }, { status: 400 }) }
  const log = await readLog()
  if (!log) return NextResponse.json({ ok: false, error: 'Could not start. Try again.' }, { status: 500 })
  const verdicts = await checkTasks(ids.map(listingId => ({ listingId, name, date })))
  const { data: homes } = await supabaseAdmin().from('breezeway_properties').select('home_id,reference_property_id').in('reference_property_id', ids)
  const homeOf: Record<string, number> = {}
  for (const h of (homes || []) as any[]) homeOf[String(h.reference_property_id)] = Number(h.home_id)
  const results: { id: string; ok: boolean; taskId?: string; reused?: boolean; skipped?: string; error?: string }[] = []
  const created: string[] = []
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i], v = verdicts[i]
    if (v.level === 'block') { results.push({ id, ok: false, skipped: v.reason }); continue }
    if (!homeOf[id]) { results.push({ id, ok: false, error: 'not in Breezeway' }); continue }
    const body: Record<string, any> = { home_id: homeOf[id], name, type_department: department, type_priority: priority, scheduled_date: date, description: 'Created from the one-page ops desk (bulk).' + (v.level === 'warn' ? ' Note: ' + v.reason + '.' : ''), source: 'one-page-bulk', by }
    if (Number.isFinite(assignee) && assignee > 0) body.assignments = [assignee]
    const r = await createBreezewayTask(body)
    if (!r.ok || !r.data?.id) { results.push({ id, ok: false, error: 'Breezeway ' + r.status }); continue }
    const taskId = String(r.data.id)
    if (!r.reused) created.push(taskId)
    results.push({ id, ok: true, taskId, reused: !!r.reused })
  }
  const runId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  const keepFrom = Date.now() - 2 * 86400000
  const next: Run[] = log.filter(x => Date.parse(x.at) > keepFrom).concat([{ runId, by, at: new Date().toISOString(), name, date, ids: created }])
  const w = await setSetting(LOG_KEY, next.slice(-200), by)
  if (!w.ok) console.error('one-page bulk log', w.error)
  bustBoards()
  return NextResponse.json({ ok: true, runId: w.ok && created.length ? runId : null, results })
}

export async function DELETE(req: Request) {
  const gate = await requireLevel('plan', 'edit')
  if (!gate.ok) return gate.res
  const by = String(gate.access.email || '').toLowerCase()
  const b = await req.json().catch(() => ({} as any))
  const runId = String(b?.runId || '')
  const log = await readLog()
  if (!log) return NextResponse.json({ ok: false, error: 'Could not undo. Try again.' }, { status: 500 })
  const run = log.find(x => x.runId === runId && x.by === by)
  if (!run || run.undone) return NextResponse.json({ ok: false, error: 'Nothing to undo.' }, { status: 404 })
  if (Date.now() - Date.parse(run.at) > UNDO_MS) return NextResponse.json({ ok: false, error: 'Undo is only open for 15 minutes.' }, { status: 409 })
  let removed = 0, kept = 0
  for (const taskId of run.ids) {
    const cur = await retrieveBreezewayTask(taskId).catch(() => null as any)
    const t: any = cur && cur.ok && cur.data ? (cur.data.task || cur.data) : null
    const started = !t || /start|progress|finish|complet|close/i.test(String(t.status?.name || t.status || '')) || t.started_at || t.finished_at
    if (started) { kept++; continue }
    const r = await bzApi('/task/' + encodeURIComponent(taskId), { method: 'DELETE' })
    if (r.ok) { removed++; await supabaseAdmin().from('breezeway_tasks_sync').delete().eq('id', taskId).then(() => {}, () => {}) } else kept++
  }
  run.undone = new Date().toISOString()
  await setSetting(LOG_KEY, log, by)
  bustBoards()
  return NextResponse.json({ ok: true, removed, kept })
}
