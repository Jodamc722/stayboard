// MAINTENANCE COMMAND (Jon, 2026-08-20: "we need to make decisions, organize operation,
// specifically maintenance is a big one as we don't always have a good grip on this").
//
// WHY THE GRIP KEPT SLIPPING: maintenance lived in THREE systems that never met on one screen —
// Work Orders (field_requests, the internal asks), Breezeway tasks (what the crew actually
// executes and bills), and Glitches (what guests feel). Knowing the state of one unit meant three
// tabs, so nobody looked, so nothing aged visibly, so old work quietly piled up. This page is the
// meeting point: one triage queue across all three, aged and ranked; one per-building heat grid;
// and the unbilled-work list, because a closed task with no dollars on it is revenue leaking.
//
// DECISION-FIRST, NOT DATA-FIRST. Every row answers "what do I do about this": assign it, chase
// it, bill it, or close it. Counts are links; nothing here is a dead end.
import { redirect } from 'next/navigation'
import { getAccess } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { Shell } from '@/components/Shell'
import { pageRows } from '@/lib/db-page'
import { unstable_cache } from 'next/cache'
import { MaintenanceView, type TriageRow } from './MaintenanceView'
import { rollup } from './rollup'
import { typeOf, stampedType, TYPE_RANK } from '@/lib/task-types'
import { maintenanceLists } from '@/lib/maintenance-lists'
import { ProcessLists } from './ProcessLists'

export const dynamic = 'force-dynamic'

const TZ = 'America/New_York'
const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)
const shift = (s: string, n: number) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymd(d) }
const str = (v: any) => (v == null ? '' : String(v))

function ageDays(iso?: string | null): number {
  if (!iso) return 0
  const ms = Date.now() - new Date(iso).getTime()
  return Math.max(0, Math.floor(ms / 86400000))
}

// EVERY ROW, IN ORDER (2026-09-29). Each read below was an unordered first 1,000 rows (the finished-
// work read asked for 2,000 — PostgREST still stops at 1,000), so the queue and the heat grid could
// quietly drop open work once a table outgrew one page. Paged by id now; a short read is logged.
async function whole(label: string, q: (from: number, to: number) => PromiseLike<any>) {
  const r = await pageRows<any>(q)
  if (r.truncated) console.error('[maintenance] ' + label + ' read stopped early — the page may be missing rows')
  return { data: r.rows }
}

// OPEN WORK ORDERS, ONLY THE COLUMNS THE QUEUE READS (2026-11-09). This was select('*') — every
// description, photo list and history blob on every open work order — to read nine short fields.
// If the narrow read comes back empty-and-stopped (a column this database names differently), the
// whole-row read runs exactly as before, so the queue can never go quiet over a column name.
const WO_COLS = 'id,status,priority,title,building,unit,assignee_email,due_at,created_at'
async function openWorkOrders(db: ReturnType<typeof supabaseAdmin>) {
  const read = (cols: string) => pageRows<any>((a, b) => db.from('field_requests').select(cols).not('status', 'in', '(' + WO_CLOSED.join(',') + ')').order('id').range(a, b))
  let r = await read(WO_COLS)
  if (r.truncated && !r.rows.length) r = await read('*')
  if (r.truncated) console.error('[maintenance] work orders read stopped early — the page may be missing rows')
  return { data: r.rows }
}

const chunks = (ids: string[]) => { const out: string[][] = []; for (let i = 0; i < ids.length; i += 400) out.push(ids.slice(i, i + 400)); return out }

// KEPT FOR TWO MINUTES (2026-11-09). Two parts of this page change slowly and cost the most to
// work out on every open: which units are blocked on the calendar right now, and which finished
// maintenance tasks of the last 30 days carry no billing. Both are computed exactly as before and
// simply reused for 120 seconds. A read that stopped early is shown but never kept.
type UnbilledTask = { id: any; reference_property_id: any; home_id?: any; name: any; status: any; assignee_name: any; finished_at: any; total_minutes: any }
async function readUnbilled(): Promise<{ rows: UnbilledTask[]; whole: boolean }> {
  const db = supabaseAdmin()
  const d30 = shift(ymd(new Date()), -30)
  const done = await pageRows<any>((a, b) => db.from('breezeway_tasks_sync')
    .select('id, reference_property_id, home_id, name, status, assignee_name, finished_at, total_minutes')
    .eq('type_department', 'maintenance')
    .gte('finished_at', d30 + 'T00:00:00').order('id').range(a, b))
  if (done.truncated) console.error('[maintenance] finished tasks read stopped early — the page may be missing rows')
  const doneTasks = done.rows
  // Billing details for closed work — a finished task with no dollars entered is the leak.
  const billed: Record<string, boolean> = {}
  let whole = !done.truncated
  const pages = await Promise.all(chunks(doneTasks.map(t => str(t.id))).map(c => db.from('breezeway_billing_details').select('task_id, costs, supplies, rate_type').in('task_id', c)))
  for (const { data, error } of pages) {
    if (error) whole = false
    for (const d of ((data || []) as any[])) {
      const dollars = (Array.isArray(d.costs) ? d.costs : []).reduce((a: number, x: any) => a + (Number(x?.cost) || 0), 0)
        + (Array.isArray(d.supplies) ? d.supplies : []).reduce((a: number, x: any) => a + (Number(x?.total_price ?? x?.unit_cost) || 0), 0)
      billed[str(d.task_id)] = dollars > 0 || str(d.rate_type).length > 0
    }
  }
  // Same rule on the money side: a deleted task with a finish time on it is not revenue we failed
  // to bill, and chasing one wastes the exact attention this section exists to direct.
  const rows = doneTasks
    .filter(t => !/delet/i.test(str(t.status)))
    .filter(t => !billed[str(t.id)])
    .sort((a, b) => str(a.finished_at).localeCompare(str(b.finished_at))) as UnbilledTask[]
  return { rows, whole }
}
const keptUnbilled = unstable_cache(async (): Promise<UnbilledTask[]> => {
  const r = await readUnbilled()
  if (!r.whole) throw new Error('unbilled: incomplete read')
  return r.rows
}, ['maintenance-unbilled-v1'], { revalidate: 120 })
async function unbilledWork(): Promise<UnbilledTask[]> {
  try { return await keptUnbilled() } catch { return (await readUnbilled()).rows }
}
// SPEED (Jon, 2026-11-20): the "offline" count used to be worked out HERE, which made the whole page
// wait on a walk of Guesty's live calendar (about seven seconds on a cold open, and this page is
// opened a few times a month, so every open was cold). MaintenanceView now reads the copy the Today
// tile already keeps (/api/blocked-units?cached=1) after the page has painted. Same count, same rule.

const GLITCH_OPEN = ['pool', 'ops', 'guest_followup', 'refund', 'manager_review', 'incident']
const WO_CLOSED = ['done', 'cancelled']
// ── A DELETED TASK IS NOT OPEN WORK (2026-09-14, the tab-by-tab walk) ──────────────────────────
// This regex decided what counts as "still open", and it never included `delet`. Breezeway's
// status vocabulary does: of the 420 unfinished maintenance tasks in the last 60 days, 314 were
// DELETED — 306 of them past their scheduled date, the oldest from July 16. Because the triage
// score weights age, those 314 sorted straight to the top, so the first thing anyone saw on the
// page built to give us "a grip on maintenance" was three hundred deleted rows wearing overdue
// badges. The real queue is 106 items. Five people opened this page in thirty days; I would not
// have opened it twice either.
//
// lib/command-day's OPEN() helper has excluded '%delete%' since it was written, which is why the
// Command Center's maintenance counts never looked like this. One vocabulary, two spellings of
// it, and only one of them complete — so this list is now spelled out rather than improvised.
const TASK_DONE = /finish|clos|complete|done|cancel|delet/i

export default async function MaintenancePage() {
  const access = await getAccess()
  if (!access.user) redirect('/login')
  const db = supabaseAdmin()
  const today = ymd(new Date())
  const d30 = shift(today, -30)

  const [woRes, taskRes, unbilled, glitchRes] = await Promise.all([
    openWorkOrders(db),
    // Open maintenance execution: unfinished Breezeway maintenance tasks scheduled in the last
    // 60 days or undated. Older than that is archaeology, not operations.
    whole('open tasks', (a, b) => db.from('breezeway_tasks_sync')
      .select('id, reference_property_id, home_id, type_department, name, status, assignee_name, finished_at, scheduled_date, report_url, created:raw->>created_at, pri:raw->>type_priority, descr:raw->>description')
      .eq('type_department', 'maintenance').is('finished_at', null)
      .gte('scheduled_date', shift(today, -60)).order('id').range(a, b)),
    // Closed maintenance work in the last 30 days that never got billed (kept 2 minutes).
    unbilledWork(),
    // Only the statuses the queue counts as open (the same GLITCH_OPEN filter below), so this read
    // does not page through every closed glitch ever logged.
    whole('glitches', (a, b) => db.from('glitches').select('id,status,unit,market,glitch_type,category,overview,assignee,due_date,created_at,breezeway_task_id').in('status', GLITCH_OPEN).order('id').range(a, b)),
  ])

  // Listing names for Breezeway tasks, which only know their listing id.
  const listingIds = Array.from(new Set(
    [...((taskRes.data || []) as any[]), ...unbilled]
      .map(t => str(t.reference_property_id)).filter(Boolean)
  ))
  const lname: Record<string, string> = {}
  // CLEAN-UP (Jon, 2026-11-20): no more "Unknown unit". A task filed on a building or a common area
  // (Eden Building, an exterior: the pool tests, the drains) has no Guesty listing, only a Breezeway
  // property; its name is read from the Breezeway property list in the same round trip.
  const homeIds = Array.from(new Set(
    [...((taskRes.data || []) as any[]), ...unbilled]
      .filter(t => !str(t.reference_property_id) && t.home_id != null).map(t => Number(t.home_id)).filter(n => Number.isFinite(n))
  ))
  const hname: Record<string, string> = {}
  const [listingPages, homeRes] = await Promise.all([
    Promise.all(chunks(listingIds).map(c => db.from('guesty_listings').select('id,nickname,title,building').in('id', c))),
    homeIds.length ? db.from('breezeway_properties').select('home_id,name').in('home_id', homeIds.slice(0, 400)) : Promise.resolve({ data: [] as any[] }),
  ])
  for (const { data } of listingPages) {
    for (const l of ((data || []) as any[])) lname[str(l.id)] = str(l.nickname || l.title || l.building || l.id)
  }
  for (const h of ((homeRes.data || []) as any[])) if (str(h.name)) hname[str(h.home_id)] = str(h.name)
  /** Where a Breezeway task is: the listing, else the Breezeway property (a building), else empty. */
  const placeOf = (t: any): string => lname[str(t.reference_property_id)] || hname[str(t.home_id)] || ''

  // ---- the triage queue: every open item across all three systems, ranked ----
  const wos = ((woRes.data || []) as any[]).filter(r => !WO_CLOSED.includes(str(r.status)))
  const tasks = ((taskRes.data || []) as any[]).filter(t => !TASK_DONE.test(str(t.status)))
  const glitches = ((glitchRes.data || []) as any[]).filter(g => GLITCH_OPEN.includes(str(g.status)))

  const triage: TriageRow[] = []
  for (const r of wos) {
    const age = ageDays(r.created_at)
    const flags: string[] = []
    if (!str(r.assignee_email)) flags.push('unassigned')
    if (r.due_at && str(r.due_at).slice(0, 10) < today) flags.push('overdue')
    if (age >= 7) flags.push('stale')
    if (r.priority === 'urgent' || r.priority === 'high') flags.push('urgent')
    if (r.status === 'blocked') flags.push('blocked')
    if (!flags.length) continue
    triage.push({
      kind: 'wo', href: `/requests/${r.id}`, title: str(r.title) || 'Work order',
      where: [rollup(r.building), str(r.unit)].filter(Boolean).join(' · '),
      who: str(r.assignee_email).split('@')[0] || null, age, flags,
      score: 1000 + (flags.includes('urgent') ? 40 : 0) + (flags.includes('overdue') ? 30 : 0)
        + (flags.includes('unassigned') ? 20 : 0) + (flags.includes('blocked') ? 15 : 0) + Math.min(age, 30),
    })
  }
  for (const t of tasks) {
    const age = ageDays(t.created || (t.scheduled_date ? t.scheduled_date + 'T12:00:00' : null))
    const flags: string[] = []
    if (!str(t.assignee_name)) flags.push('unassigned')
    if (t.scheduled_date && str(t.scheduled_date) < today) flags.push('overdue')
    if (age >= 7) flags.push('stale')
    // CLEAN-UP (Jon, 2026-11-20): signal. Breezeway's own priority was not read, so an urgent task
    // ranked like any other and one that was assigned and on time never reached this list at all.
    const pri = str(t.pri).toLowerCase()
    if (pri === 'urgent' || pri === 'high') flags.push('urgent')
    if (!flags.length) continue
    // Work filed ahead for a later day (the pre-filed pool tests, next week's visit) is real, but it
    // is not today's decision: it stays on the list, under everything that is due or overdue.
    const ahead = !!t.scheduled_date && str(t.scheduled_date) > shift(today, 1)
    // BY TYPE, THEN OVERDUE (Jon 2026-12-11, Gus's audit; lib/task-types): safety, guest, repair, cosmetic.
    const ttype = stampedType(t.descr) || typeOf({ name: t.name, description: t.descr, type_department: t.type_department })
    triage.push({
      // The task itself, not the read-only field report (2026-10-01: the row said "Open in Breezeway" and opened the report).
      kind: 'task', href: 'https://app.breezeway.io/task/' + encodeURIComponent(str(t.id)), title: str(t.name) || 'Breezeway task',
      taskId: str(t.id), reportUrl: str(t.report_url) || null, dept: 'maintenance', running: /progress|started/i.test(str(t.status)),
      where: placeOf(t) || 'No unit on the task',
      who: str(t.assignee_name) || null, age, flags, priority: pri === 'urgent' ? 'urgent' : pri === 'high' ? 'high' : null, type: ttype,
      score: (ttype ? (3 - TYPE_RANK[ttype]) * 1000 : 1000) + (flags.includes('urgent') ? 40 : 0) + (flags.includes('overdue') ? 30 : 0) + (flags.includes('unassigned') ? 20 : 0) + Math.min(age, 30) - (ahead ? 100 : 0),
    })
  }
  for (const g of glitches) {
    const age = ageDays(g.created_at)
    const flags: string[] = []
    if (!str(g.assignee)) flags.push('unassigned')
    if (g.due_date && str(g.due_date) < today) flags.push('overdue')
    if (age >= 7) flags.push('stale')
    if (!flags.length) continue
    triage.push({
      kind: 'glitch', href: '/glitches', title: str(g.overview || g.glitch_type || g.category) || 'Glitch',
      where: [str(g.market), str(g.unit)].filter(Boolean).join(' · '),
      who: str(g.assignee) || null, age, flags,
      score: 1010 + (flags.includes('overdue') ? 30 : 0) + (flags.includes('unassigned') ? 20 : 0) + Math.min(age, 30),
    })
  }
  triage.sort((a, b) => b.score - a.score)

  // ---- per-building heat grid ----
  const grid: Record<string, { wo: number; task: number; glitch: number; blocked: number; unbilled: number }> = {}
  const cell = (b: string) => (grid[b] = grid[b] || { wo: 0, task: 0, glitch: 0, blocked: 0, unbilled: 0 })
  for (const r of wos) cell(rollup(r.building)).wo++
  for (const t of tasks) cell(rollup(placeOf(t))).task++
  for (const g of glitches) cell(rollup(str(g.unit) ? str(g.unit) : str(g.market))).glitch++
  for (const t of unbilled) cell(rollup(placeOf(t))).unbilled++
  // Offline units are added to this grid by MaintenanceView once the blocked report has been read.
  const gridRows = Object.entries(grid)
    .map(([b, v]) => ({ b, ...v, total: v.wo + v.task + v.glitch + v.blocked + v.unbilled }))
    .filter(r => r.total > 0)
    .sort((a, b) => b.total - a.total)

  const unassignedCount = triage.filter(t => t.flags.includes('unassigned')).length
  const staleCount = triage.filter(t => t.flags.includes('stale')).length
  const overdueCount = triage.filter(t => t.flags.includes('overdue')).length

  const verdict = triage.length === 0
    ? 'Nothing is stuck. Every open item is assigned, current, and inside its dates.'
    : `${triage.length} item${triage.length === 1 ? ' needs' : 's need'} a decision — ${unassignedCount} unassigned, ${overdueCount} overdue, ${staleCount} sitting a week or more.`

  // Gus's process lists (lib/maintenance-lists): decide, close-out, deleted, stale. A failed read hides the section.
  const lists = await maintenanceLists({ today }).catch(e => { console.error('[maintenance] process lists', String(e?.message || e).slice(0, 200)); return null })

  // Presentation lives in MaintenanceView (client, for the tabs). Only plain rows cross over.
  return (
    <Shell>
      <MaintenanceView
        verdict={verdict}
        counts={{ wo: wos.length, unassigned: unassignedCount, overdue: overdueCount, stale: staleCount, unbilled: unbilled.length }}
        triage={triage}
        grid={gridRows}
        unbilled={unbilled.map((t: any) => ({
          id: str(t.id), name: str(t.name) || 'Maintenance task',
          unit: placeOf(t) || 'No unit on the task',
          who: str(t.assignee_name) || null,
          hours: t.total_minutes ? Math.round(t.total_minutes / 6) / 10 : null,
          age: ageDays(t.finished_at),
        }))}
      />
      <ProcessLists lists={lists} />
    </Shell>
  )
}
