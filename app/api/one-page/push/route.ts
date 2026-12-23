// OPS DESK RETHINK, PIECE 2 (Jon 12-18 20:42Z: one save model). POST { market, taskIds? } sends the desk's STAGED
// changes (app_settings desk_staged, written by /api/one-page/move) to Breezeway, oldest first, at most DESK_PUSH_MAX
// per press. Each one: the task guard again on the day it lands on (things may have changed since it was staged; a
// guard "check" was already confirmed when staged, only a "block" stops it now), the never-assign list, the write, a
// read-back into the mirror. Sent ones leave the staged list; failed ones stay with their reason. One line goes to
// app_settings desk_push_log so the desk can say "Last push 3:12 PM by Ana · 14 of 15 in Breezeway".
// Same write gate as the move itself (schedule:edit).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, doorCodePolicy, isSuperadmin } from '@/lib/access'
import { buildSchedule } from '@/lib/schedule-build'
import { descFor } from '@/lib/schedule-desc'
import { liveListings } from '@/lib/multical-data'
import { POST as schedulerAssign } from '@/app/api/schedule/assign/route'
import { noCodes } from '@/lib/briefs/field-recap'
import { cleanText } from '@/lib/api-v1-text'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { breezewayConfigured, updateBreezewayTask, retrieveBreezewayTask, createBreezewayTask, cancelBreezewayTask } from '@/lib/breezeway'
import { neverAssignRefusal } from '@/lib/never-assign'
import { bustBoards } from '@/lib/bust'
import { checkTasks } from '@/lib/task-guard'
import { resolveGuardType, GUARD_TYPES, type GuardType } from '@/lib/task-guard-rules'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { DESK_STAGED_KEY, DESK_PUSH_LOG_KEY, readStaged, pushBatch, patchOf, logPush, lastPushLine, CANCEL_REFUSED_KINDS, DESK_CANCELLED_KEY, recordCancelled } from '@/lib/desk-stage-rules'
import { taskTabOf } from '@/lib/task-tabs-rules'
import { DESK_CREATES_KEY, readCreates, createsFor } from '@/lib/ops-v3-add-rules'

// Names leave the server masked (door codes, guest surnames), also for rows staged before the mask (Vic 510).
const safeName = (n: string) => (noCodes(cleanText(n) || '') || '').slice(0, 120)
export const dynamic = 'force-dynamic'
export const maxDuration = 60
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const MARKETS = ['All', 'Miami', 'Broward', 'North', 'NorthAll']
const inMarket = (m: string, want: string) => want === 'All' || m === want || (want === 'NorthAll' && (m === 'Broward' || m === 'North'))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function POST(req: Request) {
  const gate = await requireLevel('schedule', 'edit')
  if (!gate.ok) return gate.res
  if (!breezewayConfigured()) return NextResponse.json({ ok: false, error: 'Breezeway not configured.' }, { status: 503 })
  const body = await req.json().catch(() => ({} as any))
  const market = MARKETS.includes(str(body?.market)) ? str(body.market) : 'All'
  const ids = Array.isArray(body?.taskIds) ? body.taskIds.map(str).filter((x: string) => /^\d{1,15}$/.test(x)).slice(0, 200) : null
  const by = str(gate.access.email)
  // Staged cancels go out only on the owner's Push (the /ops preview), like staged creates.
  const batch = pushBatch(readStaged(await getSettingFresh<unknown>(DESK_STAGED_KEY, null).catch(() => null)), market, ids, isSuperadmin(by))
  const db = supabaseAdmin()
  // RETHINK PIECE 3: departure picks staged on the desk or in the Scheduler (schedule_staged) go out through the
  // SCHEDULER'S OWN push (/api/schedule/assign): same note (descFor), same intel block, same staged-row cleanup.
  const today = todayET()
  const { data: schedRows } = ids ? { data: [] as any[] } : await db.from('schedule_staged').select('listing_id,date,cleaner_id,helper_ids').gte('date', today).not('cleaner_id', 'is', null).order('date').limit(200)
  let deps: any[] = []
  if ((schedRows || []).length) {
    const units = await liveListings().catch(() => [])
    const mk = new Map(units.map(u => [u.listingId, u.market]))
    deps = ((schedRows || []) as any[]).filter(r => inMarket(mk.get(str(r.listing_id)) || '', market)).slice(0, 80)
  }
  // OPS v3 + Add tasks: new tasks staged on the ops board (app_settings desk_staged_creates), at most 40 a press.
  // Preview: only the owner's Push sends them (the team's desk Push leaves them alone).
  const creates = ids || !isSuperadmin(by) ? [] : createsFor(readCreates(await getSettingFresh<unknown>(DESK_CREATES_KEY, null).catch(() => null)), market).slice(0, 40)
  if (!batch.length && !deps.length && !creates.length) return NextResponse.json({ ok: true, tried: 0, pushed: 0, failed: [] })
  const sent: string[] = [], failed: { taskId: string; name: string; reason: string }[] = []
  const cancelled: { taskId: string; name: string }[] = []
  for (const e of batch) {
    // STAGED CANCEL (ops piece 1, 12-22): retire the task without claiming it was done. cancelBreezewayTask reads the task
    // back and fails if Breezeway left it open. A departure clean is refused here too (unassign only), whatever was stored.
    if (e.op === 'cancel') {
      try {
        const { data: row } = await db.from('breezeway_tasks_sync').select('name,type_department,status,finished_at,started_at').eq('id', e.taskId).maybeSingle()
        if (!row || /deleted|cancel/i.test(str(row.status))) { sent.push(e.taskId); continue }
        if (CANCEL_REFUSED_KINDS.includes(taskTabOf(str(row.name), row.type_department))) { failed.push({ taskId: e.taskId, name: safeName(e.name), reason: 'A departure clean can only be unassigned, not cancelled.' }); continue }
        if (row.finished_at || /finish|complete|done|closed/i.test(str(row.status))) { failed.push({ taskId: e.taskId, name: safeName(e.name), reason: 'It is already done.' }); continue }
        if (row.started_at || /progress|start/i.test(str(row.status))) { failed.push({ taskId: e.taskId, name: safeName(e.name), reason: 'Someone has started it. Ask them before cancelling.' }); continue }
        const c = await cancelBreezewayTask(e.taskId)
        if (!c.ok) { console.error('desk push: cancel', e.taskId, c.status, str(c.text).slice(0, 200)); failed.push({ taskId: e.taskId, name: safeName(e.name), reason: c.status === 409 ? 'Breezeway kept it open. Try again or cancel it in Breezeway.' : `Breezeway said no (status ${c.status}).` }); continue }
        await db.from('breezeway_tasks_sync').update({ status: 'cancelled' }).eq('id', e.taskId)
        sent.push(e.taskId); cancelled.push({ taskId: e.taskId, name: safeName(e.name) })
      } catch { failed.push({ taskId: e.taskId, name: safeName(e.name), reason: 'Could not send it. Try again.' }) }
      continue
    }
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
  const madeKeys: string[] = []
  if (creates.length) {
    const { data: homes } = await db.from('breezeway_properties').select('home_id,reference_property_id').in('reference_property_id', Array.from(new Set(creates.map(c => c.listingId))))
    const homeOf: Record<string, number> = {}
    for (const h of (homes || []) as any[]) homeOf[str(h.reference_property_id)] = Number(h.home_id)
    for (const c of creates) {
      const tag = 'new:' + c.key, label = safeName(c.name) + ' · ' + c.unit
      try {
        // A row written outside the route: refuse anything that looks like a code.
        if (noCodes(c.name) !== c.name || noCodes(c.note) !== c.note) { failed.push({ taskId: tag, name: label, reason: 'The name or note looks like it holds a code. Remove it and stage again.' }); continue }
        // Things may have changed since it was staged: the guard again, with the type chosen at staging. A block stops it;
        // a "check" goes out only if it is the same one that was confirmed at staging (a new one needs a fresh look).
        const gt = (GUARD_TYPES as readonly string[]).includes(c.guardType || '') ? c.guardType as GuardType : resolveGuardType(c.name, null)
        const [v] = await checkTasks([{ listingId: c.listingId, date: c.date, name: c.name, type: gt }])
        if (v && v.level === 'block') { failed.push({ taskId: tag, name: label, reason: v.reason }); continue }
        if (v && v.level === 'warn' && v.reason !== c.warn) { failed.push({ taskId: tag, name: label, reason: v.reason + ' (this changed since it was staged; check it and stage it again)' }); continue }
        if (c.assigneeId) { const refusal = await neverAssignRefusal({ ids: [c.assigneeId] }); if (refusal) { failed.push({ taskId: tag, name: label, reason: refusal }); continue } }
        if (!homeOf[c.listingId]) { failed.push({ taskId: tag, name: label, reason: 'This unit is not in Breezeway.' }); continue }
        const body: Record<string, any> = { home_id: homeOf[c.listingId], name: c.name, type_department: c.department, type_priority: c.priority, scheduled_date: c.date,
          description: (c.note ? c.note + '\n' : '') + 'Added on the ops board.' + (c.warn ? ' Note: ' + c.warn + '.' : ''), source: 'ops-v3-add', by: c.by || by }
        if (c.time) body.scheduled_time = c.time + ':00'
        if (c.assigneeId) body.assignments = [c.assigneeId]
        const r = await createBreezewayTask(body)
        if (!r.ok || !r.data?.id) { console.error('desk push: create', c.listingId, r.status, str(r.text).slice(0, 300)); failed.push({ taskId: tag, name: label, reason: `Breezeway said no (status ${r.status}).` }); continue }
        sent.push(tag); madeKeys.push(c.key)
      } catch { failed.push({ taskId: tag, name: label, reason: 'Could not send it. Try again.' }) }
    }
    if (madeKeys.length) {
      const cur = readCreates(await getSettingFresh<unknown>(DESK_CREATES_KEY, null).catch(() => null))
      for (const k of madeKeys) delete cur[k]
      const w = await setSetting(DESK_CREATES_KEY, cur, by || null)
      if (!w.ok) console.error('desk push: creates list', w.error)
    }
  }
  if (deps.length) {
    const direct = doorCodePolicy(gate.access) === 'direct'
    const byDay = new Map<string, any[]>()
    for (const d of Array.from(new Set(deps.map(r => str(r.date).slice(0, 10))))) {
      try {
        const p = await buildSchedule('day', d)
        const day = (p?.days || []).find((x: any) => x.date === d) || (p?.days || [])[0]
        byDay.set(d, Object.values(day?.markets || {}).flat() as any[])
      } catch { byDay.set(d, []) }
    }
    const items: any[] = []
    for (const r of deps) {
      const d = str(r.date).slice(0, 10), lid = str(r.listing_id)
      const c = (byDay.get(d) || []).find((x: any) => str(x.listingId) === lid)
      const hIds = Array.isArray(r.helper_ids) ? r.helper_ids.map(Number).filter((n: number) => Number.isFinite(n) && n > 0) : []
      if (!c) { failed.push({ taskId: lid + '|' + d, name: 'Departure clean ' + d, reason: 'Not on the Scheduler for that day any more.' }); continue }
      items.push({ listingId: lid, date: d, assigneeIds: [Number(r.cleaner_id), ...hIds], description: descFor({ unit: str(c.unit), vendor: c.vendor, rebook: !!c.rebook, doorCode: direct ? c.doorCode : null, guestOut: c.guestOut }), taskId: c.breezewayTaskId || null, sameDayTurn: !!c.sameDayTurn, _unit: str(c.unit) })
    }
    if (items.length) {
      try {
        const res = await schedulerAssign(new NextRequest(new URL('/api/schedule/assign', req.url), { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: req.headers.get('cookie') || '' }, body: JSON.stringify({ items: items.map(({ _unit, ...x }) => x) }) }))
        const j: any = await res.json().catch(() => null)
        const results: any[] = Array.isArray(j?.results) ? j.results : []
        for (const it of items) {
          const rr = results.find(x => str(x.listingId) === it.listingId && str(x.date) === it.date)
          if (rr && rr.ok) sent.push(it.listingId + '|' + it.date)
          else failed.push({ taskId: it.listingId + '|' + it.date, name: it._unit, reason: str(rr?.error || j?.error || 'The Scheduler push did not answer.').slice(0, 160) })
        }
      } catch { for (const it of items) failed.push({ taskId: it.listingId + '|' + it.date, name: it._unit, reason: 'Could not send it. Try again.' }) }
    }
  }
  // Re-read before removing: someone may have staged more while this ran. Only what was sent leaves the list.
  const now = readStaged(await getSettingFresh<unknown>(DESK_STAGED_KEY, null).catch(() => null))
  for (const id of sent) { const cur = now[id], was = batch.find(x => x.taskId === id); if (cur && was && cur.at === was.at) delete now[id] }
  const s1 = await setSetting(DESK_STAGED_KEY, now, by || null)
  // Only what the board itself cancelled can be reopened from the board (Vic 589).
  if (cancelled.length) {
    const w = await setSetting(DESK_CANCELLED_KEY, recordCancelled(await getSettingFresh<unknown>(DESK_CANCELLED_KEY, null).catch(() => null), cancelled.map(c => c.taskId), by, new Date().toISOString()), by || null)
    if (!w.ok) console.error('desk push: cancelled list', w.error)
  }
  const tried = batch.length + deps.length + creates.length
  // Names were masked when the failure was recorded (safeName); the log keeps the reason per task (ops desk audit 12-22).
  const entry = { at: new Date().toISOString(), by, market, tried, pushed: sent.length, failed: failed.length, fails: failed }
  const log = logPush(await getSettingFresh<unknown>(DESK_PUSH_LOG_KEY, null).catch(() => null), entry)
  await setSetting(DESK_PUSH_LOG_KEY, log, by || null)
  if (sent.length) bustBoards()
  // `cancelled`: what the owner can reopen (Undo after Push = /api/one-page/cancel { taskId, reopen: true }).
  return NextResponse.json({ ok: s1.ok, tried, pushed: sent.length, failed, cancelled, lastPush: lastPushLine(log, market, today), ...(s1.ok ? {} : { error: 'Sent, but the staged list could not be cleared. Refresh before pushing again.' }) })
}

// GET ?market= → { ok, pending, lastPush }: the push bar's own read (views that don't load the week).
export async function GET(req: NextRequest) {
  const gate = await requireLevel('schedule', 'view')
  if (!gate.ok) return gate.res
  const m = str(req.nextUrl.searchParams.get('market'))
  const market = MARKETS.includes(m) ? m : 'All'
  const today = todayET()
  try {
    const [stagedRaw, logRaw, sched, units, createsRaw] = await Promise.all([
      getSettingFresh<unknown>(DESK_STAGED_KEY, null).catch(() => null),
      getSettingFresh<unknown>(DESK_PUSH_LOG_KEY, null).catch(() => null),
      supabaseAdmin().from('schedule_staged').select('listing_id').gte('date', today).not('cleaner_id', 'is', null).limit(500),
      liveListings().catch(() => []),
      getSettingFresh<unknown>(DESK_CREATES_KEY, null).catch(() => null),
    ])
    const mk = new Map(units.map(u => [u.listingId, u.market]))
    const deps = ((sched.data || []) as any[]).filter(r => inMarket(mk.get(str(r.listing_id)) || '', market)).length
    return NextResponse.json({ ok: true, pending: pushBatch(readStaged(stagedRaw), market, null, isSuperadmin(str(gate.access.email))).length + deps + (isSuperadmin(str(gate.access.email)) ? createsFor(readCreates(createsRaw), market).length : 0), lastPush: lastPushLine((Array.isArray(logRaw) ? logRaw : []) as any[], market, today) })
  } catch { return NextResponse.json({ ok: false, pending: 0 }) }
}
