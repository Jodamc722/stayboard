// BILLABLE REVIEW — the two-stage approval desk (Jon, 2026-09-10).
//
// "The goal is to review and approve billables… once it's approved by Ronnie or our ops team, it
//  should go into GM review, where I can then review the final review… make it fast, make it
//  clean, and make it easy."
//
// GET is deliberately LEAN. The old board endpoint (/api/billing) also pulled every Breezeway unit,
// the month's Homebase timecards (a sequential week-by-week walk that alone took seconds) and a
// market split — none of which a person approving line items needs. This returns the tasks, the
// owner summaries computed over the WHOLE window, and who you are. That is the whole page.
//
// POST walks a task's review state and returns exactly the rows that changed, so the client can
// merge them in place. It never triggers a reload of the month; a review must not rebuild the page.
//
// WHO MAY DO WHAT: anyone with billing:edit can ops-approve or send back. gm_approved is the GM's
// signature — admin role only — because it is what lands on an owner's statement.
import { NextRequest, NextResponse } from 'next/server'
import { pendingRoutine } from '@/lib/billing-ai'
import { loadModel, modelStale } from '@/lib/billable-model'
import { requireLevel } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { billingRange, billingMonth, ownerGroupsOf, monthRange, type BillingTask, type ReviewState } from '@/lib/billing'
import { readMarketParam } from '@/lib/billing-carry'
import { supabaseAdmin } from '@/lib/supabase-admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const isYmd = (v: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))
const todayMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()).slice(0, 7)

/** The fields the review desk actually renders — roughly a third of the full task record. */
function slim(t: BillingTask) {
  return {
    id: t.id, unit: t.unit, building: t.building, ownerId: t.ownerId, ownerName: t.ownerName,
    department: t.department, name: t.name, description: t.description, status: t.status,
    doer: (t.assignees[0] && t.assignees[0].name) || t.finishedBy || null,
    scheduledDate: t.scheduledDate, finishedAt: t.finishedAt, actualMinutes: t.actualMinutes,
    ratePaid: t.ratePaid, rateType: t.rateType, crew: t.crew,
    items: t.items, hasDetail: t.hasDetail,
    excluded: t.excluded, note: t.note, overrideAmount: t.overrideAmount, billedHours: t.billedHours,
    laborAmount: t.laborAmount, billedAmount: t.billedAmount, reportUrl: t.reportUrl,
    reviewState: t.reviewState, opsBy: t.opsBy, opsAt: t.opsAt, gmBy: t.gmBy, gmAt: t.gmAt,
    flags: t.flags,
    routine: t.routine, aiVerdict: t.aiVerdict, aiReason: t.aiReason, aiAmount: t.aiAmount,
    billable: t.billable,
    suggested: t.suggested, evidence: t.evidence, flagWhy: t.flagWhy, kind: t.kind, usual: t.usual,
    title: t.title, rule: t.rule, market: t.market, carriedFrom: t.carriedFrom,
  }
}

export async function GET(req: NextRequest) {
  const gate = await requireLevel('billing', 'view')
  if (!gate.ok) return gate.res
  const sp = req.nextUrl.searchParams
  const month = String(sp.get('month') || '').slice(0, 7)
  const qFrom = String(sp.get('from') || ''), qTo = String(sp.get('to') || '')
  const custom = isYmd(qFrom) && isYmd(qTo) && qFrom <= qTo
  const monthKey = /^\d{4}-\d{2}$/.test(month) ? month : todayMonth()
  const win = custom ? { from: qFrom, to: qTo } : monthRange(monthKey)
  try {
    // A month carries in the jobs that missed an earlier sent month (lib/billing billingMonth); a custom range does not.
    const all = custom ? await billingRange(win.from, win.to) : await billingMonth(monthKey)
    // ?market=Broward|Miami (Jon 2027-01-01: each team reviews its own market). A job whose market is unknown shows in both.
    const market = readMarketParam(sp.get('market'))
    const data = market ? (() => { const tasks = all.tasks.filter(t => !t.market || t.market === market); return { ...all, tasks, owners: ownerGroupsOf(tasks) } })() : all
    // Owners in a FIXED order — by name — so reviewing never moves a group under the cursor.
    const owners = data.owners.slice().sort((a, b) => {
      if (!a.ownerId && b.ownerId) return 1
      if (a.ownerId && !b.ownerId) return -1
      return a.ownerName.localeCompare(b.ownerName)
    })
    return NextResponse.json({
      ok: true, month: monthKey, from: win.from, to: win.to, market,
      // canEdit so the desk does not offer buttons the API will refuse: the GET is 'view', but
      // approving, pushing a title to Breezeway and the ES->EN pass all need 'edit'.
      me: { email: gate.access.email || '', isGm: gate.access.role === 'admin', canEdit: atLeast(gate.access.levels['billing'], 'edit') },
      tasks: data.tasks.map(slim),
      owners,
      // Photos, owner-link tokens and the "not in Breezeway yet" reason for the tasks in this window
      // (lib/task-extras — Jon, 2026-10-07).
      extras: await (async () => {
        try {
          const { readExtras, readLocalTasks } = await import('@/lib/task-extras')
          const [ex, local] = await Promise.all([readExtras(), readLocalTasks()])
          const ids = new Set(data.tasks.map(t => t.id))
          const out: Record<string, { photos: string[]; token: string | null; ownerNote: string | null; local: boolean; pushError: string | null }> = {}
          for (const id of Object.keys(ex)) if (ids.has(id)) out[id] = { photos: ex[id].photos || [], token: ex[id].token || null, ownerNote: ex[id].ownerNote ?? null, local: id.startsWith('lh-'), pushError: null }
          for (const t of local) if (ids.has(t.id)) out[t.id] = { ...(out[t.id] || { photos: [], token: null, ownerNote: null }), local: true, pushError: t.pushError }
          return out
        } catch { return {} }
      })(),
      missingDetail: data.missingDetail,
      // Routine tasks (unit check / strip) with a real description the model has not judged yet.
      // The desk kicks off POST /api/billing/ai-check when this is > 0.
      aiPending: pendingRoutine(data.tasks).length,
      // The billable model (lib/billable-model): stale → the desk asks it to retrain; MAYBEs with a
      // real description the model has not read → the desk asks it to judge them.
      pricebook: await (async () => { try { const { readPricebook, pricebookStale } = await import('@/lib/billing-pricebook'); const b = await readPricebook(); return { stale: pricebookStale(b), builtAt: b?.builtAt || null, kinds: b ? Object.keys(b.kinds).length : 0 } } catch { return null } })(),
      billableModel: await (async () => { const m = await loadModel(); return { stale: modelStale(m), trainedAt: m.at || null, maybes: data.tasks.filter(t => t.billable.verdict === 'maybe' && !t.billable.ai && String(t.description || '').trim().length > 15 && t.reviewState !== 'gm_approved').length } })(),
    })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const gate = await requireLevel('billing', 'edit')
  if (!gate.ok) return gate.res
  const body = await req.json().catch(() => ({} as any))
  const to = String(body?.to || '') as ReviewState
  if (to !== 'open' && to !== 'ops_approved' && to !== 'gm_approved') {
    return NextResponse.json({ ok: false, error: 'to must be open, ops_approved or gm_approved' }, { status: 400 })
  }
  const isGm = gate.access.role === 'admin'
  if (to === 'gm_approved' && !isGm) return NextResponse.json({ ok: false, error: 'GM approval is for the GM.' }, { status: 403 })
  const ids: string[] = (Array.isArray(body?.taskIds) ? body.taskIds : [body?.taskId])
    .map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, 500)
  if (!ids.length) return NextResponse.json({ ok: false, error: 'taskId or taskIds required' }, { status: 400 })

  // PROOF BEFORE BILLING (Jon, 2026-12-15): under the simple rules only a Ready line with its hours
  // settled can be approved. Checked here, on the server, from the same assembly the board shows.
  if (to !== 'open') {
    const blocked = await rulesBlocked(ids).catch((e: any) => ({ error: String(e?.message || e).slice(0, 200) }))
    if ('error' in blocked) return NextResponse.json({ ok: false, error: 'Could not check the billing rules: ' + blocked.error }, { status: 503 })
    if (blocked.ids.length) return NextResponse.json({ ok: false, error: blocked.ids.length + ' line(s) are not ready to approve (missing proof, time not logged, hours to set, or not billed).', blocked: blocked.ids }, { status: 409 })
  }

  const who = gate.access.email || 'unknown'
  const now = new Date().toISOString()
  // ONLY the state columns travel. The old adjust path read the whole row and wrote the whole row
  // back, so two people editing one task lost one edit silently; an approval must never be able
  // to do that to somebody's price or note.
  const patch: Record<string, any> = { review_state: to, updated_by: who, updated_at: now }
  if (to === 'ops_approved') { patch.ops_by = who; patch.ops_at = now; patch.gm_by = null; patch.gm_at = null }
  if (to === 'gm_approved') { patch.gm_by = who; patch.gm_at = now }
  if (to === 'open') { patch.ops_by = null; patch.ops_at = null; patch.gm_by = null; patch.gm_at = null }
  // Keep the legacy mark in step so anything still reading reviewed_by agrees with the new state.
  patch.reviewed_by = to === 'open' ? null : who
  patch.reviewed_at = to === 'open' ? null : now

  const db = supabaseAdmin()
  // THE APPROVED AMOUNT (migration 193; Security, 2026-12-09). Final approval records the amount the GM saw,
  // so lib/billing keeps the row's flags quiet only while its amount still matches. Leaving final clears it.
  const amounts = body?.amounts && typeof body.amounts === 'object' ? body.amounts : {}
  const amountOf = (id: string) => { const n = Number(amounts[id]); return amounts[id] != null && Number.isFinite(n) ? Math.round(n * 100) / 100 : null }
  const withAmt = ids.map(task_id => ({ task_id, ...patch, gm_amount: to === 'gm_approved' ? amountOf(task_id) : null }))
  let { error } = await db.from('billing_adjustments').upsert(withAmt, { onConflict: 'task_id' })
  if (error && /gm_amount/.test(error.message)) ({ error } = await db.from('billing_adjustments').upsert(ids.map(task_id => ({ task_id, ...patch })), { onConflict: 'task_id' }))   // before migration 193
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  // Only the keys this transition touched come back, so the client merge leaves the rest alone
  // (a GM approval must not blank the ops signature that put the task in the GM's queue).
  const delta: Record<string, any> = { reviewState: to }
  if ('ops_by' in patch) { delta.opsBy = patch.ops_by; delta.opsAt = patch.ops_at }
  if ('gm_by' in patch) { delta.gmBy = patch.gm_by; delta.gmAt = patch.gm_at }
  return NextResponse.json({ ok: true, to, by: who, at: now, changed: ids.map(id => ({ id, ...delta })) })
}

/** Task ids (of those asked) the simple rules say cannot be approved. Nothing when the rules are off. */
async function rulesBlocked(ids: string[]): Promise<{ ids: string[] }> {
  const { readRulesSetting, RULES_KEY, canApprove } = await import('@/lib/billing-rules')
  const { getSetting } = await import('@/lib/app-settings')
  const rules = readRulesSetting(await getSetting<any>(RULES_KEY, null))
  if (!rules.enabled) return { ids: [] }
  const { data } = await supabaseAdmin().from('breezeway_tasks_sync').select('id, scheduled_date').in('id', ids)
  const dates = ((data || []) as any[]).map(r => String(r.scheduled_date || '').slice(0, 10)).filter(d => d >= rules.from).sort()
  if (!dates.length) return { ids: [] }
  const view = await billingRange(dates[0], dates[dates.length - 1])
  const want = new Set(ids)
  return { ids: view.tasks.filter(t => want.has(t.id) && t.rule && !canApprove(t.rule)).map(t => t.id) }
}
