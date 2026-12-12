// Breezeway public API client. Auth = client-credentials -> JWT (header is literally
// `Authorization: JWT <token>`, NOT Bearer). Credentials come from Vercel env:
//   BREEZEWAY_CLIENT_ID, BREEZEWAY_CLIENT_SECRET
// Request an account API key from Breezeway (Settings / API access form). The token
// endpoint is rate-limited to ~1 request/min, so the access token is cached in the
// warm lambda. Docs: https://developer.breezeway.io/
import { supabaseAdmin } from '@/lib/supabase-admin'
import { fetchWithTimeout, retryAfterMs, isTimeout } from '@/lib/fetch-timeout'
// lib/bust imports only next/cache, so this is not a cycle (ops-day → breezeway would otherwise be one).
import { bustBoards } from '@/lib/bust'
import { isTaskDone, isTaskGone } from '@/lib/task-categories'
// Pure (no imports) — the matcher and the refusal sentence; the list itself is read lazily below.
import { neverAssignMessage } from '@/lib/never-assign-match'
import { isGuestRequest } from '@/lib/task-types'

const AUTH = process.env.BREEZEWAY_AUTH_URL || 'https://api.breezeway.io/public/auth/v1'
const BASE = process.env.BREEZEWAY_BASE_URL || 'https://api.breezeway.io/public/inventory/v1'

let cached: { token: string; exp: number } | null = null

export function breezewayConfigured(): boolean {
  return !!(process.env.BREEZEWAY_CLIENT_ID && process.env.BREEZEWAY_CLIENT_SECRET)
}

export async function getBreezewayToken(force = false): Promise<string> {
  if (!force && cached && cached.exp > Date.now() + 60_000) return cached.token
// SHARED cross-lambda token cache (Supabase breezeway_token_cache). The token endpoint allows
// ~1 mint/min, so cold lambdas kept 429ing and the schedule lost assignees/sync badges.
if (!force) {
try {
const { data } = await supabaseAdmin().from('breezeway_token_cache').select('token,exp').eq('id', 1).limit(1)
const v: any = (data && data[0]) || null
if (v && v.token && Number(v.exp) > Date.now() + 60_000) { cached = { token: String(v.token), exp: Number(v.exp) }; return cached.token }
} catch { /* cache table optional */ }
}
  const id = process.env.BREEZEWAY_CLIENT_ID
  const secret = process.env.BREEZEWAY_CLIENT_SECRET
  if (!id || !secret) throw new Error('Breezeway not configured — add BREEZEWAY_CLIENT_ID and BREEZEWAY_CLIENT_SECRET in Vercel env.')
  const r = await fetchWithTimeout(`${AUTH}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ client_id: id, client_secret: secret }),
    cache: 'no-store',
  }, { label: 'Breezeway auth' })
  const text = await r.text().catch(() => '')
  if (!r.ok) throw new Error(`Breezeway auth ${r.status}: ${text.slice(0, 200)}`)
  let j: any = {}
  try { j = JSON.parse(text) } catch { throw new Error('Breezeway auth returned non-JSON.') }
  const token = j.access_token || j.token || j.accessToken
  if (!token) throw new Error('No access_token in Breezeway auth response.')
  cached = { token, exp: Date.now() + 23 * 3600 * 1000 } // tokens live ~24h
try { await supabaseAdmin().from('breezeway_token_cache').upsert({ id: 1, token, exp: cached.exp, updated_at: new Date().toISOString() }, { onConflict: 'id' }) } catch { /* cache table optional */ }
  return token
}

// RATE LIMITS AND HUNG CALLS (2026-09-28 cron audit, #4/#5). Every call gives up after 20s (a
// read is retried once first — lib/fetch-timeout). A 429 on a READ is retried up to three times,
// waiting what Breezeway's Retry-After asks or 1s/2s/4s when it does not say — never more than 5s
// a wait. A 429 on a WRITE is returned at once (2026-09-29 review, R1-8): writes come from
// interactive routes (assign, create, cancel) where a person is waiting on the button, and up to
// half a minute of silent retries read as a hung app; the 429 comes straight back instead.
const BZ_429_RETRIES = 3
const BZ_429_MAX_WAIT_MS = 5_000
export async function bzApi(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: any; text: string }> {
  const token = await getBreezewayToken()
  const method = String(init?.method || 'GET').toUpperCase()
  const label = `Breezeway ${method} ${path.split('?')[0]}`
  const send = () => fetchWithTimeout(`${BASE}${path}`, {
    ...init,
    headers: { ...(init?.headers || {}), Authorization: `JWT ${token}`, Accept: 'application/json' },
    cache: 'no-store',
  }, { label })
  let r = await send()
  for (let attempt = 0; method === 'GET' && r.status === 429 && attempt < BZ_429_RETRIES; attempt++) {
    const wait = Math.min(retryAfterMs(r.headers.get('retry-after')) ?? 1000 * Math.pow(2, attempt), BZ_429_MAX_WAIT_MS)
    await r.text().catch(() => '')   // release the connection before waiting
    await new Promise(res => setTimeout(res, wait))
    r = await send()
  }
  // A REPLY THAT DID NOT ARRIVE IS NOT AN EMPTY ONE (2026-09-29 review, R1-5). The body read used to
  // fall back to '' and parse to null, so a 200 whose body timed out mid-read (the 20s signal covers
  // the body too) was a successful EMPTY page — and a sync took "no tasks" for the truth. Now a body
  // that could not be read is ok:false for every method, and a 2xx READ that is not JSON is too.
  // A write may still answer with no body at all (a 204 on DELETE): that stays a success. A write
  // whose status said yes but whose reply was lost keeps that 2xx status (see landed()) and says so.
  let text = ''
  try { text = await r.text() } catch (e: any) {
    const why = (isTimeout(e) ? 'timed out' : 'failed') + ' reading the reply'
    return { ok: false, status: r.status, data: null, text: method === 'GET'
      ? `Breezeway ${r.status}, but ${why} — not treated as an empty page.`
      : `Breezeway answered ${r.status}, but ${why} — check Breezeway before trying again; it may already be done.` }
  }
  let data: any = null
  try { data = JSON.parse(text) } catch {
    if (r.ok && method === 'GET') return { ok: false, status: r.status, data: null, text: `Breezeway ${r.status} with an unreadable reply: ` + text.slice(0, 200) }
  }
  return { ok: r.ok, status: r.status, data, text }
}

/** Did a write land? Its status said 2xx — even when the reply body was then lost (bzApi ok:false). */
const isMaintenanceDept = (d: any) => /maint/i.test(String((d && typeof d === 'object' ? d.name || d.code : d) || ''))
const landed = (r: { status: number }) => r.status >= 200 && r.status < 300

// Normalize a Breezeway task into the columns we store. Defensive — falls back across
// the documented field shapes so it survives minor API variation.
export function mapBreezewayTask(t: any) {
  const assignments = Array.isArray(t?.assignments) ? t.assignments : []
  const first = assignments[0] || {}
  const finishedBy = t?.finished_by || {}
  const dept = t?.type_department || t?.department || {}
  const status = t?.type_task_status || t?.status || {}
  const totalTime = String(t?.total_time || '')
  // total_time is "H:MM:SS"; convert to minutes.
  let totalMinutes: number | null = null
  const parts = totalTime.split(':').map((x: string) => Number(x))
  if (parts.length === 3 && parts.every((n: number) => Number.isFinite(n))) totalMinutes = Math.round(parts[0] * 60 + parts[1] + parts[2] / 60)
  return {
    id: String(t?.id ?? t?._id ?? ''),
    home_id: t?.home_id ?? null,
    reference_property_id: t?.reference_property_id ?? null,
    type_department: String((typeof dept === 'object' ? dept.name || dept.code : dept) || '').toLowerCase() || null,
    name: t?.name || null,
    status: String((typeof status === 'object' ? status.code || status.name : status) || '').toLowerCase() || null,
    assignee_id: first.assignee_id ?? first.id ?? null,
    assignee_name: first.name ?? null,
    assignee_count: assignments.length,
    assignees: assignments.map((a: any) => ({ id: a?.assignee_id ?? a?.id ?? null, name: a?.name ?? null })).filter((a: any) => a.id || a.name),
    finished_by_id: finishedBy?.id ?? null,
    finished_by_name: finishedBy?.name ?? null,
    started_at: t?.started_at ?? null,
    finished_at: t?.finished_at ?? null,
    total_time: totalTime || null,
    total_minutes: totalMinutes,
    rate_paid: t?.rate_paid ?? null,
    scheduled_date: t?.scheduled_date ?? null,
    linked_reservation_id: t?.linked_reservation?.external_reservation_id ? String(t.linked_reservation.external_reservation_id) : null,
    report_url: t?.report_url ?? t?.task_report_url ?? null,
    raw: t,
  }
}

// Create a task in Breezeway (POST /task). `body.name` is required; pass home_id (preferred,
// integer) or reference_property_id. Returns the standard bzApi result; the created task is in
// `.data` with id, type_task_status, report_url, scheduled_date, assignments.
//
// Every task write that lands (create, update, cancel, complete) busts the boards' caches: Today in
// Ops, the Command Center and the Scheduler cache under 'day' / 'schedule', and a write that never
// busts them reads back as "nothing happened" until the cache runs out. Best-effort, never throws.
// ── ONE OPEN TASK PER JOB PER UNIT (Jon, 2026-11-02: "We should not make duplicate tasks, we need to
// move an incomplete task vs recreating a new task … Never create a new one, only if new. Any task in
// Lighthouse should move or reschedule if not complete.") ─────────────────────────────────────────
// Every create in Lighthouse passes through here, so this is where the rule lives. Before POSTing,
// look for an open task with the same name at the same Breezeway home. If there is one:
//   • it is dated before the new date (not done in time) → it MOVES to the new date;
//   • it is dated on or after the new date → it is left where it is.
// Either way that task is returned as if created, and nothing new is made. Departure / turnover
// cleans are per stay and exempt. A caller that truly needs a second copy passes allowDuplicate: true.
const PER_STAY = /\b(departure|turnover|check-?out|mid-?stay)\s+clean/i
const twinKey = (n: any) => String(n ?? '').replace(/^\s*\[Moved to [^\]]+\]\s*/i, '').replace(/\s*·\s*\d+\s+days?\s+late\s*$/i, '').toLowerCase().replace(/\s+/g, ' ').trim()
const ymdShift = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10)
/** Tasks this server created in the last few minutes, by home + name — catches a parallel batch. */
const RECENT = new Map<string, { id: string; date: string; at: number }>()

async function openTwin(body: Record<string, any>): Promise<any | null> {
  const home = Number(body?.home_id)
  const key = twinKey(body?.name)
  if (!Number.isFinite(home) || !key || PER_STAY.test(key)) return null
  // Made by this server a moment ago (a batch creating in parallel): that is the twin.
  const recent = RECENT.get(home + '|' + key)
  if (recent && Date.now() - recent.at < 10 * 60_000) return { id: recent.id, name: body?.name, scheduled_date: recent.date, assignees: [] }
  try {
    const db = supabaseAdmin()
    // MATCH BY THE UNIT TOO (2026-11-03: ten "A/C filter change — 906/6" copies got past this): some
    // writers mirror a new task with its listing id and no home id, so a home-only lookup missed it.
    let ref: string | null = null
    try { const { data: p } = await db.from('breezeway_properties').select('reference_property_id').eq('home_id', home).limit(1); ref = (p || [])[0]?.reference_property_id ? String((p as any[])[0].reference_property_id) : null } catch { ref = null }
    const q = db.from('breezeway_tasks_sync').select('id,name,status,finished_at,scheduled_date,assignees')
      .gte('scheduled_date', ymdShift(-180)).lte('scheduled_date', ymdShift(120)).limit(3000)
    const { data } = await (ref ? q.or('home_id.eq.' + home + ',reference_property_id.eq.' + ref) : q.eq('home_id', home))
    const open = ((data || []) as any[]).filter(t => twinKey(t.name) === key && !isTaskDone(t.status, t.finished_at) && !isTaskGone(t.status))
    if (!open.length) return null
    // The newest open copy is the job; any older copies are already duplicates (the sweeps cancel those).
    open.sort((a, b) => String(b.scheduled_date).localeCompare(String(a.scheduled_date)) || Number(b.id) - Number(a.id))
    return open[0]
  } catch { return null }   // a failed check must never block real work
}

async function reuseTwin(twin: any, body: Record<string, any>) {
  const id = String(twin.id)
  const cur = String(twin.scheduled_date || '').slice(0, 10)
  const want = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.scheduled_date || '')) ? String(body.scheduled_date) : ''
  const patch: Record<string, any> = {}
  if (want && cur && cur < want) patch.scheduled_date = want
  const have = (Array.isArray(twin.assignees) ? twin.assignees : []).map((a: any) => Number(a?.id ?? a)).filter((n: number) => Number.isFinite(n))
  const add = (Array.isArray(body?.assignments) ? body.assignments : []).map(Number).filter((n: number) => Number.isFinite(n) && have.indexOf(n) < 0)
  if (add.length) patch.assignments = have.concat(add)
  let r: { ok: boolean; status: number; data: any; text: string } | null = null
  if (Object.keys(patch).length) {
    r = await updateBreezewayTask(id, { name: twin.name, ...patch }).catch(() => null)
    if (r?.ok && patch.scheduled_date) {
      try { await supabaseAdmin().from('breezeway_tasks_sync').update({ scheduled_date: patch.scheduled_date }).eq('id', id) } catch { /* sync */ }
    }
  }
  if (!r?.ok || !r.data?.id) r = await bzApi(`/task/${encodeURIComponent(id)}`).catch(() => null)
  const data = r?.ok && r.data?.id ? r.data : { id: twin.id, name: twin.name, scheduled_date: patch.scheduled_date || cur }
  console.info('breezeway create-task: reused open task', id, cur, '->', patch.scheduled_date || cur, 'instead of a duplicate')
  return { ok: true, status: 200, data, text: '', reused: { id, from: cur, to: patch.scheduled_date || cur } }
}

// ── WHO MADE WHAT (2026-11-09, Upkeep → Automations) ────────────────────────────────────────────
// One row per create / reuse / removal in `task_creations`, so the Automations tab can count "made
// today" per creator and a duplicate sweep can prove a task is Lighthouse's own. THE TABLE MAY NOT
// EXIST YET: every write is best-effort and silent — a missing table, a bad column or a slow
// database must never cost a task. `day` and `at` default in SQL.
export type TaskCreationAction = 'created' | 'moved' | 'reused' | 'cancelled'
export async function recordTaskCreation(row: { source?: string | null; action: TaskCreationAction; taskId: string | number; homeId?: number | null; listingId?: string | null; name?: string | null; by?: string | null }): Promise<void> {
  try {
    const taskId = String(row.taskId ?? '').trim()
    if (!taskId) return
    const home = Number(row.homeId)
    const { error } = await supabaseAdmin().from('task_creations').insert({
      source: String(row.source || 'unknown').slice(0, 60), action: row.action, task_id: taskId,
      home_id: row.homeId != null && Number.isFinite(home) ? home : null,
      listing_id: row.listingId ? String(row.listingId).slice(0, 80) : null,
      name: row.name ? String(row.name).slice(0, 200) : null,
      by: row.by ? String(row.by).slice(0, 120) : null,
    })
    void error   // table not there yet / write refused: nothing to do, and nothing to say on every create
  } catch { /* fail open */ }
}

/**
 * DELETE /task/{id} — the task is gone from Breezeway, not merely marked cancelled (a cancel is
 * accepted there and can leave the task open; see cancelBreezewayTask). Irreversible, so callers go
 * through lib/own-tasks removeOwnDuplicate, which proves the task is Lighthouse's own and untouched
 * first. This function only makes the call and busts the boards.
 */
export async function deleteBreezewayTask(taskId: string | number): Promise<{ ok: boolean; status: number; data: any; text: string }> {
  const r = await bzApi(`/task/${encodeURIComponent(String(taskId))}`, { method: 'DELETE' })
  if (landed(r)) bustBoards()
  return r
}

export async function createBreezewayTask(body: Record<string, any>): Promise<{ ok: boolean; status: number; data: any; text: string; reused?: { id: string; from: string; to: string } }> {
  const allowDuplicate = body?.allowDuplicate === true
  if (body && 'allowDuplicate' in body) { body = { ...body }; delete body.allowDuplicate }
  // `source` (which creator this is — a lib/task-automations key) and `by` are OURS, never Breezeway's:
  // taken off the body before anything is sent, and written to task_creations after.
  const source = body && typeof body.source === 'string' && body.source.trim() ? body.source.trim() : null
  const madeBy = body && typeof body.by === 'string' && body.by.trim() ? body.by.trim() : null
  if (body && ('source' in body || 'by' in body)) { body = { ...body }; delete body.source; delete body.by }
  const listingRef = body && body.reference_property_id != null && String(body.reference_property_id).trim() ? String(body.reference_property_id).trim() : null
  // A LISTING ID WITH A MAPPED HOME BECOMES THE HOME (2026-11-09 audit): the one-open-task guard
  // below and the mirror write at the end both key on home_id, so a caller that sent only
  // reference_property_id skipped both. No mapping, or the lookup fails: the body goes as it came.
  if (body && (body.home_id == null || !Number.isFinite(Number(body.home_id))) && body.reference_property_id != null && String(body.reference_property_id).trim()) {
    try {
      const { data: p } = await supabaseAdmin().from('breezeway_properties').select('home_id').eq('reference_property_id', String(body.reference_property_id).trim()).limit(1)
      const mapped = ((p || []) as any[])[0]?.home_id
      if (mapped != null && Number.isFinite(Number(mapped))) { body = { ...body, home_id: Number(mapped) }; delete body.reference_property_id }
    } catch { /* unmapped: as before */ }
  }
  if (!allowDuplicate) {
    const twin = await openTwin(body)
    if (twin) {
      const back = await reuseTwin(twin, body)
      await recordTaskCreation({ source, action: back.reused.to && back.reused.from && back.reused.to !== back.reused.from ? 'moved' : 'reused', taskId: back.reused.id, homeId: Number(body?.home_id), listingId: listingRef, name: String(body?.name || ''), by: madeBy })
      return back
    }
  }
  // THE LAST LINE OF THE NEVER-ASSIGN LIST (lib/never-assign): whatever path built this body, a
  // person on the list is taken out of `assignments`. Nobody left = the task is created unassigned.
  if (Array.isArray(body?.assignments) && body.assignments.length) {
    const kept = await withoutNeverAssign(body.assignments)
    if (kept.dropped) { body = { ...body }; if (kept.ids.length) body.assignments = kept.ids; else delete body.assignments }
  }
  // THE CHECKLIST RIDES THE NAME (Jon, 2026-10-16: the 1.0 templates). A caller that names a task
  // the way the automation does — "Quality inspection — …", "Pre-arrival inspection — …", "Deep
  // clean — …" — gets the matching Breezeway template whether or not it thought to pass one, so the
  // crew opens a checklist with photo requirements instead of a bare title. An explicit template_id
  // always wins; `template_id: null` means "none, on purpose".
  if (!('template_id' in body)) {
    const inferred = templateForTask(body?.name, body?.type_department)
    if (inferred) body = { ...body, template_id: inferred }
  } else if (!(Number(body.template_id) > 0)) { body = { ...body }; delete body.template_id }
  // TROUBLESHOOT FIRST (lib/troubleshoot; Jon, 2026-11-05) — reactive MAINTENANCE tasks only: the
  // description gets issue-specific steps and the "not fixed → post in Slack, leave it open" rule.
  // Never blocks the create: capped at ~6 s and any failure leaves the description as it was.
  // `troubleshoot` from the Add-a-task sheet = the coordinator's approved draft (already in the
  // description, or '' = off). Either way nothing is generated here.
  let tsOptOut = false
  if (body && 'troubleshoot' in body) {
    const draft = String(body.troubleshoot ?? '').trim()
    body = { ...body }; delete body.troubleshoot
    if (draft) body.description = (String(body.description || '').trimEnd() + '\n\n' + draft).trim()
    else tsOptOut = isMaintenanceDept(body.type_department)
  } else if (isMaintenanceDept(body?.type_department)) {
    try {
      const { withTroubleshoot } = await import('@/lib/troubleshoot')
      const d = await withTroubleshoot(body)
      if (d) body = { ...body, description: d }
    } catch { /* the task matters more than the checklist */ }
  }
  // TASK TYPE AND DEADLINE (lib/task-types; Jon 2026-12-11, Gus's audit): a reactive maintenance task is Safety, Guest,
  // Repair or Cosmetic; it carries "Type: … · due …" and, over Breezeway's default priority only, the type's priority.
  // Never blocks the create.
  // Guest requests in any department (Gus + Hazel 12-12) are typed too, and never scheduled after the guest's checkout.
  if (isMaintenanceDept(body?.type_department) || isGuestRequest(body || {})) {
    try {
      const { typeStamp } = await import('@/lib/task-type-stamp')
      const st = await typeStamp(body)
      if (st) body = { ...body, description: st.description, ...(st.type_priority ? { type_priority: st.type_priority } : {}), ...(st.scheduled_date ? { scheduled_date: st.scheduled_date } : {}) }
    } catch { /* the task matters more than the stamp */ }
  }
  let r = await bzApi('/task', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  // A template Breezeway will not take on create (deleted there, or an API version that rejects the
  // field) must not cost us the task: retry bare, and say so in the log. The glitch route did this
  // on its own before; now every caller gets it.
  if (!r.ok && body.template_id != null && r.status >= 400 && r.status < 500) {
    console.warn('breezeway create-task: retrying without template_id', body.template_id, r.status, String(r.text || '').slice(0, 160))
    const bare = { ...body }; delete bare.template_id
    r = await bzApi('/task', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bare) })
  }
  if (landed(r)) bustBoards()
  if (tsOptOut && r.ok && r.data?.id != null) { try { const { rememberOptOut } = await import('@/lib/troubleshoot'); await rememberOptOut(String(r.data.id)) } catch { /* best effort */ } }
  // Remember it, and mirror it WITH its home id at once, so the next create of the same job — here
  // or on another server — finds it instead of making a second one.
  try {
    const id = r.ok && r.data?.id != null ? String(r.data.id) : ''
    const home = Number(body?.home_id)
    if (id && Number.isFinite(home)) {
      RECENT.set(home + '|' + twinKey(body?.name), { id, date: String(body?.scheduled_date || ''), at: Date.now() })
      if (RECENT.size > 500) { const old = Array.from(RECENT.entries()).sort((a, b) => a[1].at - b[1].at).slice(0, 200); for (const [k] of old) RECENT.delete(k) }
      await supabaseAdmin().from('breezeway_tasks_sync').upsert({ id, home_id: home, name: String(body?.name || ''), status: 'created', scheduled_date: body?.scheduled_date || null }, { onConflict: 'id', ignoreDuplicates: false })
    }
  } catch { /* the sync catches up */ }
  if (r.ok && r.data?.id != null) await recordTaskCreation({ source, action: 'created', taskId: String(r.data.id), homeId: Number(body?.home_id), listingId: listingRef, name: String(body?.name || ''), by: madeBy })
  return r
}

// ── OUR TEMPLATES (built in Breezeway → Settings → Tasks → Templates on 2026-10-16) ─────────────
// The ids are the account's; a template edited in Breezeway changes what the crew sees with no
// deploy, because only the id is passed. A template DELETED there makes the create fall back to a
// bare task (above), so a stale id is a warning in the log, never a failure on the board.
export const BZ_TEMPLATES = {
  /** Deep Clean 1.0 — Cleaning / Deep Clean Projects, 17 photos + damage yes/no + owner notes. Owner billable. */
  deepClean: 909171,
  /** Bad Review Inspection 1.0 — Inspection, High: the review's complaints, as-found photos, the usual suspects, cause and fix. */
  badReviewInspection: 909474,
  /** Big Arrival Inspection 1.0 — Inspection, High: pre-arrival walk for a big group, VIP or owner stay, built for the headcount. */
  bigArrivalInspection: 909475,
  /** Deep Clean AC 1.0 — Maintenance: coil / mini-split deep clean, before-and-after photos. Owner billable. */
  acDeepClean: 909476,
  /** Deep Clean Inspection 1.0 — Inspection, supervisors only: pass/fail of every deep-clean area before the owner is billed. */
  deepCleanInspection: 909477,
  /**
   * Departure Clean Checklist — Cleaning / HK. The template Breezeway's own "Departure Clean" workflow
   * files on every checkout, rewritten in place on 2026-10-19 (Jon: "so nothing gets missed, not a
   * walkthrough — training covers that"): before photos + a 4-tick works-check + 2 yes/no at the door,
   * then photo proof (AC, TV on WiFi, kitchen open, bed, under bed, closet, bathroom wide, unit from
   * the door) + a 5-tick quick list + lost & found / sofa bed at the end. A 1BR/1BA = 15 lines. The
   * interim "Departure Clean 1.0" copy (910139) was retired the same day — one template, one truth.
   */
  departureClean: 203344,
  /** Property Exterior Clean 1.0 — Maintenance: walk the grounds and trash area, water plants, blow walkways; photos (Upkeep → Property programs, lib/site-programs). */
  exteriorClean: 921654,
  /** HK Post Clean Inspection 1.0 — Inspection, bilingual: scores a housekeeper's clean AS FOUND (23 lines, NO = a miss). Read back by lib/inspection-results. */
  hkPostClean: 927920,
  /** Preventative Maintenance Inspection 1.0 — Maintenance, bilingual: lock, A/C, leaks, safety, appliances, Wi-Fi (27 lines, NO = something wrong). Read back by lib/inspection-results. */
  pmInspection: 927921,
} as const

/**
 * Which of our templates a task should carry, from its name and department — the same naming the
 * automation, Eve, the Upkeep page and the review boards already use. Order matters: the A/C deep
 * clean is tested before the housekeeping deep clean because both say "deep clean", and the deep
 * clean INSPECTION before both because it says "deep clean" too.
 *
 *   "Deep clean inspection — 17WEST 505"            → Deep Clean Inspection 1.0
 *   "Central A/C coil clean — …", "… deep clean (A/C)" → Deep Clean AC 1.0      (maintenance)
 *   "Deep clean — …", "Deep Clean 1.0 …"            → Deep Clean 1.0           (housekeeping)
 *   "Departure Clean", "Departure clean — …"        → Departure Clean 1.0      (housekeeping)
 *   "Quality inspection — …"                        → Bad Review Inspection 1.0 (inspection)
 *   "Pre-arrival inspection — …"                    → Big Arrival Inspection 1.0 (inspection)
 *   "HK post clean inspection", "HK audit — …"      → HK Post Clean Inspection 1.0 (inspection)
 *   "Preventative maintenance inspection — …"       → Preventative Maintenance Inspection 1.0 (maintenance)
 *
 * "Touch-up clean after A/C deep clean" is housekeeping but does not START with "deep clean", so it
 * stays a plain task — the touch-up is not a billable deep clean.
 *
 * The departure rule is for cleans WE create (the board's "add clean", Eve, the scheduler's
 * missing-clean fix): until 2026-10-18 those went out as bare tasks with no checklist at all, while
 * the ones Breezeway's own workflow files carried the old 33-line "Departure Clean Checklist". The
 * same turnover words lib/task-categories and isDepartureCleanName use.
 */
export function templateForTask(name: any, department: any): number | null {
  const n = String(name || '').trim()
  if (!n) return null
  const d = String(department || '').toLowerCase()
  const dept = /housekeep|clean/.test(d) ? 'housekeeping' : /maint/.test(d) ? 'maintenance' : /inspect/.test(d) ? 'inspection' : ''
  if (/^deep[ -]?clean(ing)?\s+inspection\b/i.test(n)) return dept && dept !== 'inspection' ? null : BZ_TEMPLATES.deepCleanInspection
  const isAc = /(a\/?c\b|hvac|air ?con|air ?handler|mini ?split|wall unit|ptac|ductless|coil)/i.test(n)
  if (isAc && /(deep[ -]?clean|coil clean|deep[ -]?sanit)/i.test(n)) return dept === 'housekeeping' ? null : BZ_TEMPLATES.acDeepClean
  if (/^deep[ -]?clean(ing)?\b/i.test(n) && !/touch[ -]?up/i.test(n)) return dept && dept !== 'housekeeping' ? null : BZ_TEMPLATES.deepClean
  // INSPECTION SCORES → TRAINING (Jon, 2026-11-05: "It should read those scores and use it in database
  // for training"). The PM INSPECTION is maintenance's walk; the plain "Preventative Maintenance Task"
  // is not an inspection and keeps no template.
  if (/^preventative maintenance inspection\b/i.test(n)) return dept && dept !== 'maintenance' ? null : BZ_TEMPLATES.pmInspection
  if (/^(departure|turnover|check-?out|move-?out)[ -]?clean(ing)?\b/i.test(n) || /^limpieza de salida\b/i.test(n)) return dept && dept !== 'housekeeping' ? null : BZ_TEMPLATES.departureClean
  if (dept && dept !== 'inspection') return null
  if (/^quality inspection\b/i.test(n) || /^bad[ -]review inspection\b/i.test(n)) return BZ_TEMPLATES.badReviewInspection
  if (/^pre-?arrival inspection\b/i.test(n) || /^big[ -]arrival inspection\b/i.test(n)) return BZ_TEMPLATES.bigArrivalInspection
  if (/^(hk )?post[ -]?clean inspection\b/i.test(n) || /^hk audit\b/i.test(n) || /^housekeeping audit\b/i.test(n)) return BZ_TEMPLATES.hkPostClean
  return null
}

/**
 * `assignments` without anyone on the never-assign list. Ids or {id|assignee_id} objects in, the
 * same shape out. Loaded lazily (lib/never-assign imports this file); fails open to the input,
 * because a settings blip must not stop the day's work being assigned.
 */
async function withoutNeverAssign(assignments: any[]): Promise<{ ids: any[]; dropped: number }> {
  try {
    const { neverAssignGuard } = await import('@/lib/never-assign')
    const g = await neverAssignGuard()
    if (!g.active) return { ids: assignments, dropped: 0 }
    const idOf = (a: any) => Number(a && typeof a === 'object' ? (a.assignee_id ?? a.id) : a)
    const ids = assignments.filter(a => !g.ids.has(idOf(a)))
    return { ids, dropped: assignments.length - ids.length }
  } catch { return { ids: assignments, dropped: 0 } }
}

// TASK TEMPLATES — the formats our team actually works to (preventative maintenance, field
// report, the inspection checklists). Breezeway documents these at
//   https://developer.breezeway.io/reference/list-available-templates
// Templates are what makes a created task carry OUR checklist instead of a bare title, so the
// Add-task sheet in Today in Ops reads this and passes template_id back on create.
//
// WHY THIS PROBES INSTEAD OF CALLING ONE PATH. Breezeway publishes the endpoint but not its
// response schema, and their other list endpoints disagree with each other about shape (/people
// returns a bare array, some return {results}, some {data}). Rather than pick one guess and have
// the picker silently come back empty in production, this walks a short list of candidates and
// keeps the first that yields usable rows — then remembers which one won. The unwrapping is
// equally forgiving for the same reason.
//
// An empty result is NOT an error state: the Add-task sheet falls back to its built-in presets, so
// the worst case is the sheet behaving exactly as it did before templates existed.
//
// Cached in-module for 10 minutes: the list changes when somebody edits a template in Breezeway,
// which is a monthly event, not a per-request one — and the ops board opens this on every mount.
export type BzTemplate = { id: number; name: string; department: string; description: string }
export type BzTemplateProbe = { path: string; status: number; count: number; keys: string[]; sample: string }
const TPL_PATHS = ['/companies/templates', '/companies/templates?limit=200', '/templates', '/template']
let TPL_CACHE: { at: number; list: BzTemplate[]; probes: BzTemplateProbe[] } | null = null

/** Pull the rows out of whichever envelope Breezeway used. */
function tplRows(d: any): any[] {
  if (Array.isArray(d)) return d
  for (const k of ['results', 'data', 'templates', 'items', 'records']) {
    if (Array.isArray(d?.[k])) return d[k]
  }
  return []
}
function tplDept(t: any): string {
  const s = String(t?.type_department?.code ?? t?.type_department?.name ?? t?.type_department ?? t?.department ?? '').toLowerCase()
  if (/housekeep|clean/.test(s)) return 'housekeeping'
  if (/maint/.test(s)) return 'maintenance'
  if (/inspect/.test(s)) return 'inspection'
  if (/safe/.test(s)) return 'safety'
  return ''
}

export async function listBreezewayTemplates(force = false): Promise<BzTemplate[]> {
  return (await probeBreezewayTemplates(force)).list
}

/**
 * The same fetch, with the evidence attached. The API route exposes the probe behind ?debug=1 so
 * that "the picker is empty" is a two-second diagnosis — which path was tried, what came back —
 * instead of a round trip through a deploy.
 */
export async function probeBreezewayTemplates(force = false): Promise<{ list: BzTemplate[]; probes: BzTemplateProbe[]; path: string }> {
  if (!force && TPL_CACHE && Date.now() - TPL_CACHE.at < 10 * 60_000) {
    return { list: TPL_CACHE.list, probes: TPL_CACHE.probes, path: TPL_CACHE.probes.find(p => p.count > 0)?.path || '' }
  }
  const probes: BzTemplateProbe[] = []
  let list: BzTemplate[] = []
  let won = ''
  for (const path of TPL_PATHS) {
    let r: { ok: boolean; status: number; data: any; text: string }
    try { r = await bzApi(path) } catch (e: any) { probes.push({ path, status: 0, count: 0, keys: [], sample: String(e?.message || e).slice(0, 200) }); continue }
    const rows = r.ok ? tplRows(r.data) : []
    const first = rows[0]
    probes.push({
      path, status: r.status, count: rows.length,
      keys: first && typeof first === 'object' ? Object.keys(first).slice(0, 20) : [],
      sample: (r.ok ? JSON.stringify(first ?? r.data) : String(r.text || '')).slice(0, 300),
    })
    if (!rows.length) continue
    const mapped = rows
      .map((t: any) => ({
        id: Number(t?.id ?? t?.template_id ?? t?.templateId),
        name: String(t?.name ?? t?.title ?? t?.template_name ?? t?.templateName ?? '').trim(),
        department: tplDept(t),
        description: String(t?.description ?? t?.details ?? t?.instructions ?? '').trim().slice(0, 600),
      }))
      .filter((t: BzTemplate) => Number.isFinite(t.id) && t.id > 0 && !!t.name)
    if (!mapped.length) continue
    // De-dupe by id: a paged endpoint that ignores `limit` can repeat rows.
    const seen: Record<number, true> = {}
    list = mapped.filter(t => (seen[t.id] ? false : (seen[t.id] = true)))
      .sort((a: BzTemplate, b: BzTemplate) => a.name.localeCompare(b.name))
    won = path
    break
  }
  // A blip must not wipe a good list — serve the last one we had.
  if (!list.length && TPL_CACHE && TPL_CACHE.list.length) return { list: TPL_CACHE.list, probes, path: '' }
  TPL_CACHE = { at: Date.now(), list, probes }
  return { list, probes, path: won }
}

// Retrieve a single task by id (for status tracking / "action taken").
export async function retrieveBreezewayTask(taskId: string | number): Promise<{ ok: boolean; status: number; data: any; text: string }> {
  return bzApi(`/task/${encodeURIComponent(String(taskId))}`)
}

// Normalize a Breezeway task status object to our lifecycle.
export function normalizeTaskStatus(t: any): 'created' | 'in_progress' | 'completed' | 'approved' {
  const st = t?.type_task_status || {}
  const code = String(st.code || st.name || '').toLowerCase()
  const stage = String(st.stage || '').toLowerCase()
  if (code.includes('approv')) return 'approved'
  if (t?.finished_at || code.includes('close') || code.includes('complet') || code.includes('finish') || stage === 'done') return 'completed'
  if (t?.started_at || stage === 'in_progress' || code.includes('progress')) return 'in_progress'
  return 'created'
}

// Active people (assignable team members). Names are first_name + last_name; type_departments
// says which activities they do; groups[] are their regions. Used for task assignment.
export async function listBreezewayPeople(): Promise<{ id: number; name: string; departments: string[]; region: string | null; role: string | null }[]> {
  const r = await bzApi('/people?status=active&limit=300')
  if (!r.ok) return []
  const arr = Array.isArray(r.data) ? r.data : (Array.isArray(r.data?.results) ? r.data.results : (Array.isArray(r.data?.data) ? r.data.data : []))
  return arr.filter((p: any) => p && (p.active !== false)).map((p: any) => ({
    id: Number(p.id),
    name: [p.first_name, p.last_name].filter(Boolean).join(' ').trim() || `Person ${p.id}`,
    departments: Array.isArray(p.type_departments) ? p.type_departments.map((d: any) => String(d).toLowerCase()) : [],
    region: Array.isArray(p.groups) && p.groups[0]?.name ? String(p.groups[0].name) : null,
    role: p.type_role || null,
  })).filter((p: any) => Number.isFinite(p.id))
}

// Update a task (used to reassign people). Body e.g. { assignments: [personId, ...] }.
export async function updateBreezewayTask(taskId: string | number, body: Record<string, any>): Promise<{ ok: boolean; status: number; data: any; text: string }> {
  // PATCH is the documented update method. `assignments` is a full array of person IDs and REPLACES
  // the task's current assignees (override, not append) — so re-pushing a different cleaner swaps them.
  // NEVER-ASSIGN (lib/never-assign): a person on the list is taken out. If that leaves nobody when
  // somebody was asked for, the assignment is refused rather than sent as [] — an empty array would
  // UNASSIGN whoever is on the task now. Any other field in the same call still goes through.
  if (Array.isArray(body?.assignments) && body.assignments.length) {
    const kept = await withoutNeverAssign(body.assignments)
    if (kept.dropped) {
      body = { ...body }
      if (kept.ids.length) body.assignments = kept.ids
      else {
        delete body.assignments
        if (!Object.keys(body).length) return { ok: false, status: 400, data: null, text: neverAssignMessage([]) }
      }
    }
  }
  const r = await bzApi(`/task/${encodeURIComponent(String(taskId))}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (landed(r)) bustBoards()
  return r
}

// Best-effort: mark a Breezeway task complete. The exact completion enum is not documented for our
// instance, so we attempt a status update and tolerate failure - the app record is the master.
/**
 * CANCEL IS NOT COMPLETE, AND THE DIFFERENCE MATTERS.
 *
 * `completeBreezewayTask` writes status 'complete', which asserts the work happened. For a stale
 * departure clean that is roughly true — the unit was cleaned, just under a later task. For an
 * arrival inspection nobody ever walked, it is a lie written into the record, and it is a lie that
 * will later be read as evidence the unit was checked.
 *
 * Cancelling retires the task without claiming it was done. No silent fallback to 'complete' if the
 * code is rejected: a failure is reported and the task is left alone, because a wrong status is
 * worse than an open one.
 */
export async function cancelBreezewayTask(taskId: string | number): Promise<{ ok: boolean; status: number; data: any; text: string }> {
  const path = `/task/${encodeURIComponent(String(taskId))}`
  for (const code of ['cancel', 'canceled', 'cancelled']) {
    const r = await bzApi(path, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type_task_status: { code } }),
    })
    // Landed (even with its reply lost): stop — trying the next code would PATCH a cancelled task again.
    if (landed(r)) {
      bustBoards()
      // CHECK IT TOOK (2026-11-03): Breezeway answers 200 to this PATCH and leaves the task at
      // "Created" — five duplicate 906/6 filter changes were "cancelled" and stayed open. A cancel is
      // only reported once a fresh read says the task is no longer open.
      const after = await retrieveBreezewayTask(taskId).catch(() => null)
      const st = String(after?.data?.type_task_status?.code || after?.data?.task?.type_task_status?.code || '').toLowerCase()
      if (after?.ok && st && !/cancel|delete|void|close|complete|finish/.test(st)) {
        return { ok: false, status: 409, data: after?.data || null, text: 'Breezeway accepted the cancel but the task is still "' + st + '" — it was not cancelled' }
      }
      return r
    }
  }
  return { ok: false, status: 422, data: null, text: 'Breezeway rejected every cancel status code' }
}

/**
 * REOPEN a task that was finished before its work was (lib/dbpr: the DBPR task was completed in
 * Breezeway while lines of the Lighthouse checklist were still open). Sets the status back to
 * "created" and then READS THE TASK BACK: Breezeway has answered 200 to a status it did not apply
 * before (see cancelBreezewayTask), so a reopen is only reported once a fresh read says it is open.
 */
export async function reopenBreezewayTask(taskId: string | number): Promise<{ ok: boolean; status: number; data: any; text: string }> {
  const r = await bzApi(`/task/${encodeURIComponent(String(taskId))}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type_task_status: { code: 'created' } }) })
  if (!landed(r)) return r
  bustBoards()
  const after = await retrieveBreezewayTask(taskId).catch(() => null)
  const t = after?.data?.task || after?.data
  const st = String(t?.type_task_status?.code || '').toLowerCase()
  if (!after?.ok || !st || /cancel|delete|void|close|complete|finish/.test(st)) return { ok: false, status: 409, data: after?.data || null, text: 'Breezeway accepted the reopen but the task is still "' + (st || 'unknown') + '"' }
  return r
}

export async function completeBreezewayTask(taskId: string | number): Promise<{ ok: boolean; status: number; data: any; text: string }> {
  // Breezeway's own statuses read `finished` and `closed` far more often than `complete`
  // (lib/task-done counted them), and it rejects a code it does not know. Walk the codes the way
  // cancel does and stop at the first that lands, rather than betting the whole write on one word.
  const path = `/task/${encodeURIComponent(String(taskId))}`
  let last: { ok: boolean; status: number; data: any; text: string } | null = null
  for (const code of ['complete', 'finished', 'finish', 'closed']) {
    const r = await bzApi(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type_task_status: { code } }) })
    last = r
    if (landed(r)) { bustBoards(); return r }
  }
  return last || { ok: false, status: 422, data: null, text: 'Breezeway rejected every complete status code' }
}

// Housekeeping tasks for ONE property over a scheduled-date window (YYYY-MM-DD). Breezeway requires
// a property scope, so the schedule resolves cleans per-property on demand to find the auto-created
// departure clean for a unit + checkout date (to assign a cleaner + write notes/door code).
// TASK COMMENTS — Breezeway's own comment thread on a task (GET/POST /task/{id}/comments).
// This is what the field crew reads and replies to in their app, so app comments post here
// (not into the description) and their replies come back to us.
// Mentions arrive encoded as {{personId,Person Name}} - strip to a readable @Name.
export function cleanBreezewayComment(s: any): string {
  return String(s == null ? '' : s).replace(/\{\{\s*\d+\s*,\s*([^}]+)\}\}/g, (_m, nm) => '@' + String(nm).trim().replace(/\s+/g, ' ')).trim()
}

export async function listBreezewayComments(taskId: string | number): Promise<{ ok: boolean; comments: { id: string; body: string; at: string; by?: string }[] }> {
  const r = await bzApi('/task/' + encodeURIComponent(String(taskId)) + '/comments')
  if (!r.ok || !Array.isArray(r.data)) return { ok: false, comments: [] }
  const comments = (r.data as any[]).map(x => ({
    id: String(x.id ?? ''),
    body: cleanBreezewayComment(x.comment ?? x.body ?? x.text),
    at: String(x.created_at ?? x.createdAt ?? ''),
    // who wrote it, when Breezeway says (the field name varies by account)
    by: String(x.created_by?.name ?? x.company_people?.name ?? x.person?.name ?? x.author?.name ?? (typeof x.created_by === 'string' ? x.created_by : '') ?? '').trim() || undefined,
  })).filter(x => x.body)
  return { ok: true, comments }
}

// Breezeway REQUIRES company_people_id on a comment (422 without it) - a comment belongs to a
// person, not to an app. We map the StayBoard user to their Breezeway person: their profile name
// or the email prefix, matched against the people list. app_settings can pin a fallback person
// for staff who have no Breezeway account (see resolveCommentPerson in the comments route).
let _peopleCache: { at: number; list: { id: number; name: string }[] } | null = null
export async function breezewayPeopleLite(): Promise<{ id: number; name: string }[]> {
  if (_peopleCache && Date.now() - _peopleCache.at < 10 * 60 * 1000) return _peopleCache.list
  try {
    const list = (await listBreezewayPeople()).map(p => ({ id: p.id, name: p.name }))
    _peopleCache = { at: Date.now(), list }
    return list
  } catch { return _peopleCache ? _peopleCache.list : [] }
}

function normPerson(s: any): string { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim() }

/**
 * Best-effort match of a person NAME (or an email prefix like "jon.doe") to a Breezeway person id.
 *
 * THE BUG THIS FIXES (2026-07-31): Jon's app profile says "Jonathan McGill", Breezeway says
 * "Jon McGill". The old rule required the Breezeway name to START WITH the app first name, so
 * "jon mcgill" failed against "jonathan…" — no person id, the comment POST was rejected, and every
 * comment silently fell back to stamping the task description. People shorten their own first name
 * all the time, so the surname decides and the first name only has to be a shortening either way.
 */
export async function matchBreezewayPerson(nameOrEmail: string): Promise<number | null> {
  const raw = String(nameOrEmail || '')
  const guess = normPerson(raw.includes('@') ? raw.split('@')[0].replace(/[._-]+/g, ' ') : raw)
  if (!guess) return null
  const people = await breezewayPeopleLite()
  if (!people.length) return null
  const exact = people.find(p => normPerson(p.name) === guess)
  if (exact) return exact.id
  const parts = guess.split(' ').filter(Boolean)
  const first = parts[0] || ''
  const last = parts.length > 1 ? parts[parts.length - 1] : ''
  // "jon" vs "jonathan" — either one being a prefix of the other counts as the same first name
  const sameFirst = (a: string, b: string) => !!a && !!b && (a === b || a.startsWith(b) || b.startsWith(a))
  if (last) {
    const nameParts = (p: { name: string }) => normPerson(p.name).split(' ').filter(Boolean)
    const both = people.filter(p => { const n = nameParts(p); return n.length > 1 && n[n.length - 1] === last && sameFirst(n[0], first) })
    if (both.length === 1) return both[0].id
    const byLast = people.filter(p => { const n = nameParts(p); return n.length > 1 && n[n.length - 1] === last })
    if (byLast.length === 1) return byLast[0].id   // one person with that surname — unambiguous
  }
  if (!last && first.length > 2) {
    const hits = people.filter(p => sameFirst(normPerson(p.name).split(' ')[0], first))
    if (hits.length === 1) return hits[0].id   // only when the first name is unambiguous
  }
  return null
}

/** The name of a Breezeway person, for showing the operator who they are posting as. */
export async function breezewayPersonName(id: number | null | undefined): Promise<string | null> {
  if (!Number.isFinite(Number(id))) return null
  const people = await breezewayPeopleLite()
  const hit = people.find(p => p.id === Number(id))
  return hit ? hit.name : null
}

/**
 * Breezeway encodes an @mention inside the comment text as `{{personId,Person Name}}` — that is
 * exactly what their API hands back on read, so we write the same token to tag someone.
 */
export function breezewayMention(id: number | string, name: string): string {
  return '{{' + Number(id) + ',' + String(name || '').trim().replace(/[{}]/g, '') + '}}'
}

export async function createBreezewayComment(taskId: string | number, body: string, companyPeopleId?: number | null): Promise<{ ok: boolean; status: number; text: string; path: string }> {
  const payload: Record<string, any> = { comment: String(body).slice(0, 2000) }
  if (Number.isFinite(Number(companyPeopleId))) payload.company_people_id = Number(companyPeopleId)
  const enc = encodeURIComponent(String(taskId))
  // The documented path is /task/{id}/comments. It has answered 404 on some tasks, so a
  // route-shaped rejection (404/405) falls through to the known variants. A REAL rejection
  // (422 missing field, 400 bad payload) stops immediately — repeating it would only risk
  // posting the same comment twice.
  const paths = ['/task/' + enc + '/comments', '/task/' + enc + '/comments/', '/task/' + enc + '/comment']
  let last = { ok: false, status: 0, text: '', path: '' }
  for (const p of paths) {
    const r = await bzApi(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    last = { ok: r.ok, status: r.status, text: r.text, path: p }
    if (r.ok) return last
    if (r.status !== 404 && r.status !== 405) return last
  }
  return last
}

export async function listPropertyHousekeeping(refId: string, from: string, to: string) {
  // Prefer Breezeway's own home_id (resolved from our property map) — the reference_property_id
  // filter on their /task endpoint misses some properties (e.g. Oasis) that home_id finds fine.
  let q = `reference_property_id=${encodeURIComponent(refId)}`
  try {
    const db = supabaseAdmin()
    const { data } = await db.from('breezeway_properties').select('home_id').eq('reference_property_id', refId).limit(1)
    const n = Number((data || [])[0]?.home_id)
    if (Number.isFinite(n)) q = `home_id=${n}`
  } catch { /* fall back to reference id */ }
  const r = await bzApi(`/task/?${q}&type_department=housekeeping&scheduled_date=${from},${to}&limit=100`)
  if (!r.ok) return [] as ReturnType<typeof mapBreezewayTask>[]
  const arr = Array.isArray(r.data) ? r.data : (Array.isArray(r.data?.results) ? r.data.results : (Array.isArray(r.data?.data) ? r.data.data : []))
  return arr.map(mapBreezewayTask)
}

// Pick the DEPARTURE clean from a housekeeping task list (falls back to any clean on the date).
// WHAT IS A DEPARTURE CLEAN? One answer, used by the scheduler, the day sheet and the live lookup.
//
// The scheduler is the departure-clean board and nothing else — Jon: "it is extremely important that
// departure cleans are managed there, with no other tasks, because it creates confusion." The old
// test was /depart|clean|turn/, which matches ANY housekeeping task with the word clean in it, so
// "Oven deep cleaning" on 17WEST 505 became a departure clean on the board. So did "Refresh clean",
// "Re Cleans || Guest Complaint (Occupied)" and "Exterior Walkthrough / Cleaning common areas".
//
// Checked against live data: every genuine departure clean in the portfolio is named "Departure
// Clean Checklist" (sometimes with notes appended). So the rule is that the name must SAY it is the
// turnover. Anything else a housekeeper does is real work, it just does not belong on this board.
// IT HAS TO SAY IT IS A CLEAN, NOT JUST SAY "DEPARTURE" (2026-09-09). A bare /departur/ also
// matched "Departure inspection", "Post-departure check", "Departure photos" and "Late departure" —
// none of which are the turnover, and one of which then walked into cost per clean as a free clean.
// Requiring the clean word after the turnover word keeps every real name ("Departure Clean
// Checklist", "Departure clean + strip beds", "Limpieza de salida") and drops the rest.
const SAYS_TURNOVER = /(departur\w*|turnover|move-?out|check-?out)[\s\-_/]*(clean|limpieza)|limpieza de salida/i
const NOT_THE_TURNOVER = /strip|walk-?through|inspect|unit check/i

export function isDepartureCleanName(name: any): boolean {
  const n = String(name || '')
  if (!n.trim()) return false
  if (SAYS_TURNOVER.test(n)) return true          // says departure -> it is one, appended notes are fine
  return false                                     // everything else stays off the board
}
/** Kept separate: strip/walkthrough/inspection are never the clean even if adopted as a fallback. */
export function isPrepTaskName(name: any): boolean { return NOT_THE_TURNOVER.test(String(name || '')) }

export function pickDepartureClean(tasks: ReturnType<typeof mapBreezewayTask>[], date: string) {
  const onDate = tasks.filter(t => String(t.scheduled_date || '').slice(0, 10) === date)
  // Never treat strip/walkthrough/inspection tasks as the departure clean. If the real
  // departure clean was moved off this date, return null so the board can flag the move.
  const eligible = onDate.filter(t => !isPrepTaskName(t.name))
  // The old second fallback was /clean|turnover|turn/ — that is how an oven clean got adopted as the
  // departure clean on the day view. There is no loose fallback any more.
  return eligible.find(t => isDepartureCleanName(t.name)) || null
}
