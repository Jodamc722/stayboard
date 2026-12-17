// Add a task to a unit from Today in Ops. EXPLICIT button click only — never automatic.
// Deliberately does NOT write to qc_tasks: that table drives the 'needs attention' panel, so
// filing routine work there would turn every added task into a false QC alert.
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { createBreezewayTask, updateBreezewayTask, retrieveBreezewayTask } from '@/lib/breezeway'
import { buildIntel, intelKindFor, INTEL_STRIP_RE } from '@/lib/listingIntel'
import { requireLevel } from '@/lib/access'
import { bustBoards } from '@/lib/bust'
import { neverAssignRefusal } from '@/lib/never-assign'
import { loadMultiCal } from '@/lib/multical-data'
import { guardInspectionDate, isInspectionTask } from '@/lib/occupancy-rules'
import { guardTypeOf, judgeTask, guardLabel } from '@/lib/task-guard-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const DEPTS = ['housekeeping', 'inspection', 'maintenance', 'safety']
const PRIOS = ['urgent', 'high', 'normal', 'low']
function todayET(): string { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()) }

// THE AUTOMATION ALREADY HAS THIS ONE (Jon, 2026-09-30: quality inspections are auto-generated).
// The manual buttons (reviews dashboard, a review row, the review action board, Today with the
// automation off) stay as optional tools — but a unit whose automatic inspection is still open does
// not get a second one: the answer says which task already covers it. `force: true` overrides.
const INSPECTION_TITLE = /quality inspection|pre-arrival inspection/i
async function openAutoInspection(db: any, listingId: string): Promise<{ taskId: string; date: string; reason: string } | null> {
  const { data: rows } = await db.from('auto_inspections').select('task_id, reason, check_in')
    .eq('listing_id', listingId).not('task_id', 'is', null).order('check_in', { ascending: false }).limit(20)
  const ids = ((rows || []) as any[]).map(r => String(r.task_id))
  if (!ids.length) return null
  const { data: ts } = await db.from('breezeway_tasks_sync').select('id, status, finished_at, scheduled_date').in('id', ids)
  for (const t of ((ts || []) as any[])) {
    if (t.finished_at || /complet|finish|close|approv|cancel|delet|void/i.test(String(t.status || ''))) continue
    const row = ((rows || []) as any[]).find(r => String(r.task_id) === String(t.id)) || {}
    return { taskId: String(t.id), date: String(t.scheduled_date || row.check_in || '').slice(0, 10), reason: String(row.reason || 'automatic') }
  }
  return null
}

// THE ANNUAL AUDIT CARRIES ITS LINK — and only that one.
//
// The Annual Quality Audit is the audit that has a form in the web app, so its Breezeway task used
// to be a paragraph of instructions with nowhere to put the findings: the inspector walked the unit
// and then went hunting for the audit link. It now gets (or reuses) that unit's open audit and puts
// the mobile capture link straight in the Breezeway description, so the walk and the logging are
// one job.
//
// Every OTHER kind of inspection — unit checks, guest-feedback inspections, PM passes — is ordinary
// field work with no audit form behind it, so it must NOT get a link. Attaching one there would
// open an audit nobody is going to fill in and pollute the audit history the annual cadence is
// measured against. Hence the narrow match, not a loose /audit/.
//
// Reuses the open audit when there is one, so re-filing never orphans work already captured.
// Best-effort: if this fails the task is still created, just without a link.
async function auditLinkFor(db: any, listingId: string, origin: string, createdBy: string | null): Promise<string> {
  if (!listingId || listingId.indexOf(':') >= 0) return ''
  let audit: any = null
  const { data: open } = await db.from('property_audits').select('*').eq('listing_id', listingId).eq('status', 'open').limit(1)
  audit = open && open[0]
  if (!audit) {
    const uuid = (globalThis as any).crypto && (globalThis as any).crypto.randomUUID ? (globalThis as any).crypto.randomUUID() : String(Math.random()).slice(2) + String(Math.random()).slice(2)
    const shareCode = String(uuid).replace(/-/g, '').slice(0, 14)
    const ins = await db.from('property_audits').insert({ listing_id: listingId, share_code: shareCode, status: 'open', audit_type: 'quality', created_by: createdBy }).select('*').limit(1)
    if (ins.error) return ''
    audit = ins.data && ins.data[0]
  }
  if (!audit || !audit.share_code) return ''
  return origin + '/audit/' + audit.share_code
}

async function handlePost(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'plan' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('plan', 'edit')
  if (!__gate.ok) return __gate.res
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  try {
    const body = await req.json().catch(() => ({}))
    // A Breezeway-only unit (no Guesty listing — exteriors, common areas, offline units) comes in as
    // "bz:<home_id>" from the picker (/api/breezeway/units, 2026-11-05).
    const rawId = String(body?.listingId || '').trim()
    const bzOnly = /^bz:\d+$/.test(rawId)
    const listingId = bzOnly ? '' : rawId
    // GUEST IN UNIT, CONFIRMED (Jon, 2026-12-17: "It's not that you can't create it, but you need to flag it as guest in
    // unit. Are you sure? … it should flag it in the Breezeway tasks and notify the team to please confirm PTE with
    // customer service"). The person said yes on the page; the task carries the flag in its name and description.
    const pte = body?.pte === true
    const title = (String(body?.title || '').trim() + (pte ? ' · GUEST IN UNIT – confirm PTE' : '')).slice(0, 120)
    if (!rawId || !title) return NextResponse.json({ ok: false, error: 'listingId and title are required' }, { status: 400 })
    const department = DEPTS.indexOf(String(body?.department)) >= 0 ? String(body.department) : 'maintenance'
    const priority = PRIOS.indexOf(String(body?.priority)) >= 0 ? String(body.priority) : 'normal'
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.date || '')) ? String(body.date) : todayET()
    const db = supabaseAdmin()
    // NEVER-ASSIGN (lib/never-assign): refused before anything is created, so a refusal leaves no
    // half-made task behind.
    const wantIds = (Array.isArray(body?.assigneeIds) ? body.assigneeIds : []).map((x: any) => Number(x)).filter((n: number) => Number.isFinite(n))
    const refusal = await neverAssignRefusal({ ids: wantIds })
    if (refusal) return NextResponse.json({ ok: false, error: refusal }, { status: 400 })
    // NO INSPECTION WITH A GUEST IN THE UNIT (Jon, 2026-12-16: "If there is a guest it should flag and not allow you
    // to assign an inspection"). Re-checked here against the calendar's own data (lib/multical-data), whatever the
    // page sent: a stayover, an owner stay or an owner block on the date refuses the inspection. Unreadable → refused.
    if (listingId && !pte && isInspectionTask(title, department)) {
      let calendar: any = null
      try { const mc = await loadMultiCal({ start: date, days: 1, listingIds: [listingId] }); calendar = { unit: mc.units[0]?.unit || null, stays: mc.stays, blocks: mc.blocks } } catch { calendar = 'error' }
      const why = guardInspectionDate({ title, department, date, listingId, calendar })
      if (why) return NextResponse.json({ ok: false, occupied: true, error: why }, { status: 409 })
    }
    // THE TASK GUARD (Jon, 2026-12-17: "make it smart"): strips, deep cleans, audits and vacant-unit work never
    // land on a unit with a guest in house; a stayover clean needs a guest; a departure clean needs a checkout;
    // onboarding work never lands on a live booking. Same calendar read as above; unreadable → refused.
    {
      const gt = guardTypeOf(title)
      if (listingId && !pte && gt !== 'other' && gt !== 'inspection') {
        let stays: { checkIn: string; checkOut: string }[] | null = null
        try { const mc = await loadMultiCal({ start: date, days: 1, listingIds: [listingId] }); stays = mc.stays.map((x: any) => ({ checkIn: String(x.ci).slice(0, 10), checkOut: String(x.co).slice(0, 10) })) } catch { stays = null }
        if (!stays) return NextResponse.json({ ok: false, guarded: true, error: 'Could not read the bookings for that day, so this was not created.' }, { status: 409 })
        const v = judgeTask(gt, date, stays)
        if (v.level === 'block') return NextResponse.json({ ok: false, guarded: true, error: guardLabel(gt) + ' not created: ' + v.reason + '.' }, { status: 409 })
      }
    }
    if (listingId && department === 'inspection' && INSPECTION_TITLE.test(title) && body?.force !== true) {
      let open: Awaited<ReturnType<typeof openAutoInspection>> = null
      try { open = await openAutoInspection(db, listingId) } catch { open = null }   // unreadable: the button works as before
      if (open) return NextResponse.json({
        ok: false, duplicateOf: open.taskId,
        error: 'Already covered — the automatic inspection #' + open.taskId + ' (' + open.reason + ') is open on this unit for ' + open.date + '. No second one was created.',
      }, { status: 409 })
    }
    // ONLY the annual quality audit. Callers can force it with auditLink:true; otherwise the title
    // has to actually name the annual audit — "Unit Check" and "Guest-feedback inspection" must not
    // mint an audit link.
    const wantsLink = body?.auditLink === true || (body?.auditLink !== false && /\bannual\b/i.test(title) && /\baudit\b/i.test(title))
    let link = ''
    if (wantsLink && listingId) { try { link = await auditLinkFor(db, listingId, req.nextUrl.origin, user.email || null) } catch { link = '' } }
    // WHOEVER OPENS THIS TASK GETS THE BRIEF FOR THEIR JOB. An inspector needs the review that
    // triggered the visit and the unit's weak category; a maintenance tech needs whether this fault
    // has happened here before, whether anyone is inside right now, and whether the part is already
    // on order. Best-effort: a failure here must never stop the task being created.
    let intel: string | null = null
    if (listingId) try { intel = await buildIntel(listingId, { kind: intelKindFor(title, department), date, taskName: title }) } catch (e) { console.error('add-task: intel failed', e) }
    // A CALLER MUST NOT SHIP ITS OWN INTEL BLOCK. The sheet used to compose guest feedback and a
    // quoted review in the browser, and this route then appended the real thing underneath — so the
    // crew opened a task carrying the same complaint twice, in two formats. The sheet sends the
    // standing instruction now; this strips any block from an older client to be certain.
    // ASK THE SCHEDULER (Jon, 2026-12-16: "… then asks: 'Would you like to assign 17 West 403, 407, 408, 409 to
    // Guillermo?' and you say yes"). The proposal's Yes creates each task HERE, through this same gate and the
    // same never-assign check; the task says who approved it and the approval is logged (user_activity).
    const fromPrompt = body?.origin === 'scheduler-prompt'
    const description = ((pte ? 'GUEST IN UNIT — confirm PTE (permission to enter) with customer service before going in.' + (body?.pteNote ? ' ' + String(body.pteNote).slice(0, 120) : '') + '\n\n' : '') + String(body?.description || '').replace(INTEL_STRIP_RE, '').trim()).slice(0, 1000)
      + (link ? '\n\nAUDIT LINK (open on your phone): ' + link + '\nLog every finding in that link as you walk — fixes and cleans become team tasks, and anything below par becomes an order automatically. Photograph anything below standard.' : '')
      + (intel ? '\n\n' + intel : '')
      + (user.email ? (fromPrompt ? '\n\nScheduled from Ask the scheduler — approved by ' + user.email : '\n\nAdded from Today in Ops by ' + user.email) : '')
    const { data: props } = bzOnly ? { data: [{ home_id: Number(rawId.slice(3)) }] } : await db.from('breezeway_properties').select('home_id').eq('reference_property_id', listingId).limit(1)
    const homeId = Number(((props || [])[0] || {}).home_id)
    const payload: Record<string, any> = { name: title, type_department: department, type_priority: priority, scheduled_date: date, description }
    // TEMPLATE — when the sheet picked one of OUR Breezeway templates, the created task carries
    // that template's checklist into the field app (Jon, 2026-08-25). Breezeway owns what the
    // checklist contains; we only pass the id, so editing a template there changes what the crew
    // sees here with no deploy.
    const templateId = Number(body?.templateId)
    if (Number.isFinite(templateId) && templateId > 0) payload.template_id = templateId
    // ONE PROPERTY ID, ALWAYS (2026-11-09 audit): the `else` below used to hang off the troubleshoot
    // `if`, so a mapped unit was sent BOTH ids (an empty listing id for a "bz:" unit) and a maintenance
    // task with a draft on an unmapped unit was sent NEITHER.
    if (Number.isFinite(homeId)) payload.home_id = homeId
    else if (listingId) payload.reference_property_id = listingId
    else return NextResponse.json({ ok: false, error: 'That unit is not in Breezeway, so a task cannot be created for it.' }, { status: 400 })
    // THE DRAFTED TROUBLESHOOT BLOCK (maintenance): exactly what the coordinator approved in the sheet;
    // '' = they turned it off. Absent (older client) = createBreezewayTask drafts it itself.
    if (department === 'maintenance' && typeof body?.troubleshoot === 'string') payload.troubleshoot = String(body.troubleshoot).slice(0, 2500)
    const r = await createBreezewayTask(payload)
    if (!r.ok || !r.data || !r.data.id) return NextResponse.json({ ok: false, error: 'Breezeway ' + r.status + ': ' + String(r.text || '').slice(0, 160) }, { status: 502 })
    // Optional: assign it in the same click (the board sends the person picked in the panel).
    let assigned: boolean | undefined = undefined
    // The names Breezeway confirms, in the shape the board reads ({id,name}) — see the write-through
    // below and /api/breezeway/assign, which has done it this way since it was written.
    let people: { id: any; name: string | null }[] = []
    const ids = wantIds
    if (ids.length) {
      assigned = false
      try {
        const a = await updateBreezewayTask(String(r.data.id), { assignments: ids })
        assigned = !!a.ok
        if (a.ok) {
          const back = await retrieveBreezewayTask(String(r.data.id))
          const t: any = back.ok && back.data ? (back.data.task || back.data) : null
          const asg = Array.isArray(t?.assignments) ? t.assignments : []
          people = asg.map((x: any) => ({ id: x?.assignee_id ?? x?.id ?? null, name: x?.name ?? null })).filter((x: any) => x.id || x.name)
        }
      } catch { assigned = false }
    }
    // WRITE THROUGH to the mirror: the board reads breezeway_tasks_sync, which refreshes every
    // 30 minutes — without this a task you just created was invisible until the next sync.
    try {
      await db.from('breezeway_tasks_sync').upsert({
        id: String(r.data.id), reference_property_id: listingId || null, home_id: Number.isFinite(homeId) ? homeId : null, name: title,
        status: 'created', scheduled_date: date, type_department: department,
        // NOT `[]` (2026-09-09 audit). Writing an empty array after a successful assign put a rose
        // "nobody has this" dot on the task the coordinator had just given to someone, for fifteen
        // minutes — indistinguishable from the assign having failed.
        assignees: people, report_url: r.data.report_url || null,
        raw: r.data && typeof r.data === 'object' ? r.data : {}, synced_at: new Date().toISOString(),
      }, { onConflict: 'id' })
    } catch { /* the sync catches up */ }
    if (fromPrompt && user.email) {
      // Awaited (like lib/activity logAdmin): a fire-and-forget insert can be cut off when the function freezes.
      try {
        await db.from('user_activity').insert({ email: String(user.email).toLowerCase(), kind: 'api', path: '/schedule', feature: 'schedule-prompt:approve', need: 'edit', allowed: true,
          meta: { approvedBy: user.email, taskId: String(r.data.id), listingId: listingId || rawId, title, department, date, assigneeIds: wantIds, assigned: assigned ?? null } })
      } catch { /* logging never blocks the task */ }
    }
    return NextResponse.json({ ok: true, taskId: String(r.data.id), reportUrl: r.data.report_url || null, department, priority, date, assigned })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}

// Every write from the board invalidates the shared 45-second day picture (lib/ops-day) AND the
// Scheduler's snapshot — the new task is on both boards. A refused or failed request wrote nothing,
// so it busts nothing (2026-09-29, 02-B3).
export async function POST(req: NextRequest) {
  const res = await handlePost(req)
  if (res.ok) bustBoards()
  return res
}
