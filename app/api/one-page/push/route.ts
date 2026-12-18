// OPS DESK RETHINK, PIECE 2 (Jon 12-18 20:42Z: one save model). POST { market, taskIds? } sends the desk's STAGED
// changes (app_settings desk_staged, written by /api/one-page/move) to Breezeway, oldest first, at most DESK_PUSH_MAX
// per press. Each one: the task guard again on the day it lands on (things may have changed since it was staged; a
// guard "check" was already confirmed when staged, only a "block" stops it now), the never-assign list, the write, a
// read-back into the mirror. Sent ones leave the staged list; failed ones stay with their reason. One line goes to
// app_settings desk_push_log so the desk can say "Last push 3:12 PM by Ana · 14 of 15 in Breezeway".
// Same write gate as the move itself (schedule:edit).
import { NextResponse } from 'next/server'
import { noCodes } from '@/lib/briefs/field-recap'
import { cleanText } from '@/lib/api-v1-text'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { breezewayConfigured, updateBreezewayTask, retrieveBreezewayTask } from '@/lib/breezeway'
import { neverAssignRefusal } from '@/lib/never-assign'
import { bustBoards } from '@/lib/bust'
import { checkTasks } from '@/lib/task-guard'
import { resolveGuardType } from '@/lib/task-guard-rules'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { DESK_STAGED_KEY, DESK_PUSH_LOG_KEY, readStaged, pushBatch, patchOf, logPush, lastPushLine } from '@/lib/desk-stage-rules'

// Names leave the server masked (door codes, guest surnames), also for rows staged before the mask (Vic 510).
const safeName = (n: string) => (noCodes(cleanText(n) || '') || '').slice(0, 120)
export const dynamic = 'force-dynamic'
export const maxDuration = 60
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const MARKETS = ['All', 'Miami', 'Broward', 'North', 'NorthAll']
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function POST(req: Request) {
  const gate = await requireLevel('schedule', 'edit')
  if (!gate.ok) return gate.res
  if (!breezewayConfigured()) return NextResponse.json({ ok: false, error: 'Breezeway not configured.' }, { status: 503 })
  const body = await req.json().catch(() => ({} as any))
  const market = MARKETS.includes(str(body?.market)) ? str(body.market) : 'All'
  const ids = Array.isArray(body?.taskIds) ? body.taskIds.map(str).filter((x: string) => /^\d{1,15}$/.test(x)).slice(0, 200) : null
  const by = str(gate.access.email)
  const batch = pushBatch(readStaged(await getSettingFresh<unknown>(DESK_STAGED_KEY, null).catch(() => null)), market, ids)
  if (!batch.length) return NextResponse.json({ ok: true, tried: 0, pushed: 0, failed: [] })
  const db = supabaseAdmin()
  const sent: string[] = [], failed: { taskId: string; name: string; reason: string }[] = []
  for (const e of batch) {
    const patch = patchOf(e)
    if (!Object.keys(patch).length) { sent.push(e.taskId); continue }
    try {
      const { data: row } = await db.from('breezeway_tasks_sync').select('status,finished_at').eq('id', e.taskId).maybeSingle()
      if (!row || /deleted/i.test(str(row.status))) { failed.push({ taskId: e.taskId, name: safeName(e.name), reason: 'It is gone from Breezeway.' }); continue }
      if (row.finished_at || /finish|complete|done|closed/i.test(str(row.status))) { failed.push({ taskId: e.taskId, name: safeName(e.name), reason: 'It is already done.' }); continue }
      if (e.listingId && (patch.scheduled_date || (patch.assignments && patch.assignments.length))) {
        const [v] = await checkTasks([{ listingId: e.listingId, date: e.after.date, name: e.name, type: resolveGuardType(e.name, null) }])
        if (v && v.level === 'block') { failed.push({ taskId: e.taskId, name: safeName(e.name), reason: v.reason }); continue }
      }
      if (patch.assignments?.length) {
        const refusal = await neverAssignRefusal({ ids: patch.assignments })
        if (refusal) { failed.push({ taskId: e.taskId, name: safeName(e.name), reason: refusal }); continue }
      }
      const w = await updateBreezewayTask(e.taskId, patch)
      if (!w.ok) { console.error('desk push: Breezeway', e.taskId, w.status, w.text.slice(0, 300)); failed.push({ taskId: e.taskId, name: safeName(e.name), reason: `Breezeway said no (status ${w.status}).` }); continue }
      sent.push(e.taskId)
      // Read back and stamp the mirror, so the desk shows Breezeway's word without waiting for the 30-minute sync.
      try {
        const back = await retrieveBreezewayTask(e.taskId)
        const t: any = back.ok && back.data ? (back.data.task || back.data) : null
        const asg = Array.isArray(t?.assignments) ? t.assignments : []
        const people = asg.map((a: any) => ({ id: a?.assignee_id ?? a?.id ?? null, name: a?.name ?? null })).filter((a: any) => a.id || a.name)
        await db.from('breezeway_tasks_sync').update({ assignees: people, scheduled_date: t?.scheduled_date ? str(t.scheduled_date).slice(0, 10) : e.after.date }).eq('id', e.taskId)
      } catch { /* the sync catches up */ }
    } catch (err: any) {
      failed.push({ taskId: e.taskId, name: safeName(e.name), reason: 'Could not send it. Try again.' })
    }
  }
  // Re-read before removing: someone may have staged more while this ran. Only what was sent leaves the list.
  const now = readStaged(await getSettingFresh<unknown>(DESK_STAGED_KEY, null).catch(() => null))
  for (const id of sent) { const cur = now[id], was = batch.find(x => x.taskId === id); if (cur && was && cur.at === was.at) delete now[id] }
  const s1 = await setSetting(DESK_STAGED_KEY, now, by || null)
  const entry = { at: new Date().toISOString(), by, market, tried: batch.length, pushed: sent.length, failed: failed.length }
  const log = logPush(await getSettingFresh<unknown>(DESK_PUSH_LOG_KEY, null).catch(() => null), entry)
  await setSetting(DESK_PUSH_LOG_KEY, log, by || null)
  if (sent.length) bustBoards()
  return NextResponse.json({ ok: s1.ok, tried: batch.length, pushed: sent.length, failed, lastPush: lastPushLine(log, market, todayET()), ...(s1.ok ? {} : { error: 'Sent, but the staged list could not be cleared. Refresh before pushing again.' }) })
}
