// OPS domain — Breezeway work, glitches, claims, inspections, the schedule.
//
// This is the domain Eve was most blind to: 65 code paths in this app read breezeway_tasks_sync and
// Eve read none of them. Note the two DIFFERENT things called "glitch": the `glitches` TABLE (the
// 7-lane board) and Breezeway tasks NAMED /glitch|guest reported/. They are joined by
// glitches.breezeway_task_id but they are not the same records, so they get separate tools.
import 'server-only'
import { loadBehind } from '@/lib/ops-behind'
import { isDepartureCleanName } from '@/lib/breezeway'
import { cleanDay, promisedDay, isMovedClean, pairMoves, describeMove, dayDiff } from '@/lib/clean-day'
import { STAGES, effectiveDue, urgencyOf, gatesFor, daysUntil, itemsTotal } from '@/lib/claims'
import { nextCheckInMap } from '@/lib/claim-turnover'
import type { EveTool, EveDomain } from './types'
import { winsFor } from './wins'
import { obj, S } from './types'
import { clampLimit, clampDays, shiftDay, lc, has, safe, cap, chunk, resolveListing, pageRows, scopeIds, toolMeta } from './ctx'
import { nameMatches, personKey, bestSpelling } from '@/lib/person-name'
import { assigneeNames as assigneeNamesOf } from './dossiers'
import { TASK_DONE_RE } from '@/lib/task-categories'
import { INSPECTION_RESULTS } from './reach'

// Status predicates. There is no enum on the mirror — every board in the app regex-matches, and
// finished_at OVERRIDES the status label because the field app sets it even when the string is odd.
// Done is the app's one rule (lib/task-categories), not a private copy of it.
const IS_DONE = TASK_DONE_RE
const IS_RUNNING = /progress|started/
const IS_GONE = /delete|cancel/

function taskState(t: any): 'done' | 'running' | 'gone' | 'open' {
  const s = lc(t.status)
  if (IS_GONE.test(s)) return 'gone'
  if (t.finished_at || IS_DONE.test(s)) return 'done'
  if (IS_RUNNING.test(s) || t.started_at) return 'running'
  return 'open'
}
function assigneeNames(t: any): string[] {
  const a = t.assignees
  if (Array.isArray(a)) return a.map((x: any) => String(x?.name || '')).filter(Boolean)
  return t.assignee_name ? [String(t.assignee_name)] : []
}
// SAFE column list. Rule 1: never `raw` over thousands of rows — description comes via JSON path.
/** Text made safe to sit inside a PostgREST ilike / or(…) filter. */
const likeSafe = (v: any): string => String(v || '').replace(/[%_,()*"\\]/g, ' ').replace(/\s+/g, ' ').trim()

const TASK_COLS = 'id,reference_property_id,name,status,scheduled_date,assignees,assignee_name,started_at,finished_at,total_minutes,type_department,report_url,linked_reservation_id'

export const OPS_TOOLS: EveTool[] = [
  {
    name: 'search_tasks',
    description: 'Search Breezeway work (cleans, inspections, maintenance, safety) over a date range. Filter by from/to (scheduled_date), unit name or listing id, dept (housekeeping|inspection|maintenance|safety), state (open|running|done|all), and a name query. Filter by assignee to get one person\'s work (fuzzy-matched, so a first name alone will find them). Set departure_cleans_only to see ONLY real turnover cleans (a deep clean or oven clean is NOT a departure clean). This is the raw work log — for "what is happening today" use ops_today instead.',
    input_schema: obj({ from: S.str, to: S.str, name: S.str, id: S.str, dept: S.str, state: S.str, query: S.str, assignee: S.str, departure_cleans_only: S.bool, limit: S.num }),
    run: async (input, ctx) => {
      const lim = clampLimit(input?.limit, 40, 150)
      const from = String(input?.from || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(input.from) : shiftDay(ctx.today, -7)
      const to = String(input?.to || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(input.to) : ctx.today
      // A VENDOR ROOM SEES ITS OWN UNITS' WORK (2026-09-29 review, N14); an empty scope sees none.
      const scope = scopeIds(ctx)
      if (scope && !scope.length) return { window: { from, to }, count: 0, truncated: false, tasks: [], note: 'This room is scoped to buildings that match no units, so there is no work to show from here.' }
      let q = ctx.db.from('breezeway_tasks_sync').select(TASK_COLS, { count: 'exact' })
        .gte('scheduled_date', from).lte('scheduled_date', to)
      if (input?.dept) q = q.eq('type_department', lc(input.dept))
      const unit = resolveListing(ctx, input)
      if (unit) q = q.eq('reference_property_id', unit.id)
      else if (scope) q = q.in('reference_property_id', scope)
      // FILTER IN THE QUERY, NOT AFTER THE CAP (2026-10-02). The name query and the assignee used to
      // be applied in JavaScript to whatever 150 rows the cap let through, so "Elena's cleans in
      // August" was the last 150 tasks of August, then Elena's share of THOSE — a partial list that
      // read as a complete one. A coarse ilike on the row narrows the pull before the cap; the exact
      // fuzzy match below still decides.
      if (String(input?.query || '').trim()) q = q.ilike('name', '%' + String(input.query).trim().replace(/[%_]/g, '') + '%')
      if (String(input?.assignee || '').trim()) {
        const first = String(input.assignee).trim().split(/\s+/)[0].replace(/[%_]/g, '')
        if (first.length >= 2) q = q.ilike('assignee_name', '%' + first + '%')
      }
      const st0 = lc(input?.state)
      if (st0 === 'done') q = q.or('status.ilike.%complet%,status.ilike.%done%,status.ilike.%finish%')
      else if (st0 === 'open') q = q.not('status', 'ilike', '%complet%').not('status', 'ilike', '%done%').not('status', 'ilike', '%finish%')
      // Rule 2: order before limit, always.
      const { data, count } = await q.order('scheduled_date', { ascending: false }).order('id').limit(lim)
      // How many rows the QUERY matched in all (2026-11-10) — the honest size of what the cap cut.
      const totalRows: number | null = typeof count === 'number' ? count : null
      const cut = totalRows != null ? totalRows > (data || []).length : cap(data || [], lim).truncated
      let rows = (data || []).map((t: any) => ({
        id: t.id, unit: ctx.nameOf(t.reference_property_id), building: ctx.buildingOf(t.reference_property_id),
        name: t.name, dept: t.type_department, date: t.scheduled_date,
        landed_on: cleanDay(t),
        moved: isMovedClean(t) && isDepartureCleanName(t.name),
        state: taskState(t), assignees: assigneeNames(t), minutes: t.total_minutes,
        started_at: t.started_at, finished_at: t.finished_at,
        is_departure_clean: isDepartureCleanName(t.name),
      }))
      // A MOVED CLEAN IS NOT A DELETED CLEAN (Jon, 2026-08-26). Breezeway records a move by deleting
      // the row and making a new one, so filtering "gone" — which is what this line used to do —
      // threw away the only evidence that a clean ever moved. Ghosts stay, marked, and everything
      // carries the day the work actually landed alongside the day it was promised.
        .filter((t: any) => t.state !== 'gone' || t.moved)
      const st = lc(input?.state)
      if (st && st !== 'all') rows = rows.filter((t: any) => t.state === st)
      if (input?.query) rows = rows.filter((t: any) => has(t.name, input.query))
      // ASSIGNEE FILTER (2026-09-24). Fuzzy, because Breezeway and Homebase spell the same person
      // differently and a manager asking for "Elena" will not type her surname.
      if (String(input?.assignee || '').trim()) {
        const who = String(input.assignee).trim()
        rows = rows.filter((t: any) => (t.assignees || []).some((a: string) => nameMatches(a, who)))
      }
      if (input?.departure_cleans_only) rows = rows.filter((t: any) => t.is_departure_clean)
      const movedRows = rows.filter((t: any) => t.moved)
      return {
        window: { from, to }, count: rows.length, total_rows: totalRows, truncated: cut,
        scopedToUnit: unit ? unit.meta.name : null, tasks: rows,
        moved_cleans: movedRows.length ? `${movedRows.length} clean(s) in this window were MOVED off the day they were scheduled — call moved_cleans for where each one went.` : undefined,
        day_rule: 'date = the day it is scheduled for; landed_on = the day the work actually happened. Counts that must line up with payroll use landed_on.',
        note: cut ? `HIT THE ROW CAP — these are the newest ${(data || []).length} of ${totalRows ?? 'more'} tasks in the window. This is a partial list: for counts or totals use task_stats (it reads every row); narrow the window or the unit to see the rest.` : undefined,
        _meta: toolMeta({ source: 'breezeway_tasks_sync', window: `${from} → ${to} (scheduled date)`, n: rows.length, truncated: cut }),
      }
    },
  },

  {
    // THE WHOLE WINDOW, COUNTED (2026-10-02). Jon asked Eve to "audit all cleaning activities done
    // by housekeeping in August"; search_tasks hit its row cap and she sampled. This tool pages
    // through EVERY task in the window server-side and returns counts, minutes and late shares by
    // person, building, department, week and day — no row cap, no sampling, so month-wide answers
    // are arithmetic on the full set. Use it for any "how many / who did most / how long on
    // average / which week was worst" question; use search_tasks only when you need the rows.
    name: 'task_stats',
    description: 'COUNT THE WHOLE WINDOW — no row cap. Aggregates every Breezeway task between from/to (scheduled_date): totals by state, by person (cleans, minutes, average minutes, late share), by building, by department, by week and by day; plus the longest and shortest cleans. Filters: dept (housekeeping|inspection|maintenance|safety), unit name/listing id, assignee (fuzzy), departure_cleans_only. ALWAYS use this instead of search_tasks for any question over more than a few days or about "all" of something — search_tasks is capped at 150 rows and samples, this one is complete. Returns `complete:false` only if the database stopped answering mid-way.',
    input_schema: obj({ from: S.str, to: S.str, dept: S.str, name: S.str, id: S.str, assignee: S.str, departure_cleans_only: S.bool, by: S.str }),
    run: async (input, ctx) => {
      const from = String(input?.from || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(input.from) : shiftDay(ctx.today, -30)
      const to = String(input?.to || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(input.to) : ctx.today
      const scope = scopeIds(ctx)
      if (scope && !scope.length) return { window: { from, to }, total: 0, note: 'This room is scoped to buildings that match no units.' }
      const unit = resolveListing(ctx, input)
      const dept = input?.dept ? lc(input.dept) : ''
      const { rows, truncated } = await pageRows<any>((a, b) => {
        let q = ctx.db.from('breezeway_tasks_sync').select(TASK_COLS).gte('scheduled_date', from).lte('scheduled_date', to)
        if (dept) q = q.eq('type_department', dept)
        if (unit) q = q.eq('reference_property_id', unit.id)
        else if (scope) q = q.in('reference_property_id', scope)
        return q.order('scheduled_date', { ascending: true }).order('id').range(a, b)
      }, 10)
      const who = String(input?.assignee || '').trim()
      let tasks = rows.map((t: any) => ({
        t, state: taskState(t), names: assigneeNames(t), dep: isDepartureCleanName(t.name), moved: isMovedClean(t) && isDepartureCleanName(t.name),
        minutes: Number(t.total_minutes) || 0, day: cleanDay(t) || t.scheduled_date, building: ctx.buildingOf(t.reference_property_id) || '—',
      })).filter(x => x.state !== 'gone' || x.moved)
      if (input?.departure_cleans_only) tasks = tasks.filter(x => x.dep)
      if (who) tasks = tasks.filter(x => x.names.some((a: string) => nameMatches(a, who)))
      const mk = () => ({ tasks: 0, done: 0, open: 0, running: 0, minutes: 0, timed: 0, late: 0, departure_cleans: 0, moved: 0 })
      type Agg = ReturnType<typeof mk>
      const add = (m: Record<string, Agg>, k: string, x: any) => {
        const a = (m[k] ||= mk()); a.tasks++
        if (x.state === 'done') a.done++; else if (x.state === 'running') a.running++; else a.open++
        if (x.minutes > 0) { a.minutes += x.minutes; a.timed++ }
        if (x.dep) a.departure_cleans++
        if (x.moved) a.moved++
        // Late = finished after the day it was scheduled for (a next-morning clean), or still open past its day.
        const fin = x.t.finished_at ? String(x.t.finished_at).slice(0, 10) : ''
        if ((fin && fin > String(x.t.scheduled_date)) || (x.state !== 'done' && String(x.t.scheduled_date) < ctx.today)) a.late++
      }
      const byPerson: Record<string, Agg> = {}, byBuilding: Record<string, Agg> = {}, byDept: Record<string, Agg> = {}, byWeek: Record<string, Agg> = {}, byDay: Record<string, Agg> = {}
      const total = mk()
      for (const x of tasks) {
        add({ t: total } as any, 't', x)
        for (const n of (x.names.length ? x.names : ['(nobody assigned)'])) add(byPerson, n, x)
        add(byBuilding, x.building, x)
        add(byDept, String(x.t.type_department || '—'), x)
        add(byDay, String(x.day), x)
        const d = new Date(String(x.day) + 'T12:00:00Z'); const wk = new Date(d); wk.setUTCDate(d.getUTCDate() - d.getUTCDay())
        add(byWeek, wk.toISOString().slice(0, 10), x)
      }
      const finish = (m: Record<string, Agg>) => Object.entries(m).map(([k, a]) => ({ key: k, ...a, avg_minutes: a.timed ? Math.round(a.minutes / a.timed) : null, late_pct: a.tasks ? Math.round(100 * a.late / a.tasks) : 0 })).sort((p, q) => q.tasks - p.tasks)
      const timed = tasks.filter(x => x.minutes > 0).sort((p, q) => q.minutes - p.minutes)
      const brief = (x: any) => ({ id: x.t.id, unit: ctx.nameOf(x.t.reference_property_id), name: x.t.name, date: x.t.scheduled_date, minutes: x.minutes, who: x.names })
      return {
        window: { from, to }, complete: !truncated, scopedToUnit: unit ? unit.meta.name : null, dept: dept || 'all', assignee: who || null,
        total: finish({ t: total })[0], by_person: finish(byPerson).slice(0, 40), by_building: finish(byBuilding), by_department: finish(byDept),
        by_week: finish(byWeek).sort((p, q) => p.key.localeCompare(q.key)), by_day: finish(byDay).sort((p, q) => p.key.localeCompare(q.key)),
        longest: timed.slice(0, 5).map(brief), shortest: timed.slice(-5).reverse().map(brief),
        rules: 'late = finished after the scheduled day, or still open past it. avg_minutes uses only tasks with a recorded time. moved = a departure clean Breezeway re-dated. Days use the day the work landed (cleanDay).',
        note: truncated ? 'The database stopped answering before the window was fully read — these numbers are a floor, say so.' : undefined,
      }
    },
  },

  {
    // ONE PERSON'S ASSIGNED WORK (Jon, 2026-09-24: his boss asked Eve for the full task list
    // assigned to a cleaner at Arya, and Eve could not answer — search_tasks filtered by unit,
    // date and department, but there was no way to ask "what is assigned to HER").
    //
    // Deliberately NOT crew_person. That tool answers "how is she doing" from completed cleans; it
    // is a performance record. This one answers "what is on her list", which includes work that is
    // not done yet and is the only version of the question a manager ever actually asks.
    //
    // Fuzzy on the name because Breezeway and Homebase disagree about spellings and nobody types a
    // surname. When the name is ambiguous the tool says so and lists the candidates rather than
    // picking one — showing the wrong cleaner's task list to a boss is worse than asking again.
    name: 'person_tasks',
    description: 'THE FULL TASK LIST ASSIGNED TO ONE PERSON — every Breezeway job with their name on it over a window, open and done, across housekeeping, inspection and maintenance. This is the tool for "what is assigned to <name>", "show me <name>\'s tasks", or a manager asking for somebody\'s work list. Use crew_person instead only when the question is about PERFORMANCE (how well did she do), not about what she has been given. Params: person (required), from, to, days (default 14), building or unit to scope it, state (open|running|done|all), limit.',
    input_schema: obj({ person: S.str, from: S.str, to: S.str, days: S.num, building: S.str, name: S.str, id: S.str, state: S.str, limit: S.num }),
    run: async (input, ctx) => {
      const who = String(input?.person || '').trim()
      if (!who) return { error: 'Name the person.' }
      const lim = clampLimit(input?.limit, 120, 400)
      const days = clampDays(input?.days, 14, 120)
      const from = String(input?.from || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(input.from) : shiftDay(ctx.today, -days)
      const to = String(input?.to || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(input.to) : shiftDay(ctx.today, days)

      const unit = resolveListing(ctx, input)
      // PAGED (2026-09-29). The default four-week window holds ~2,500 tasks, and one capped read
      // stopped at the first 1,000 in date order — everything after roughly the first eleven days
      // was missing from her list and her counts. Past 12 pages she is told the list is partial.
      const { rows: data, truncated } = await pageRows<any>((a, b) => {
        let q = ctx.db.from('breezeway_tasks_sync').select(TASK_COLS).gte('scheduled_date', from).lte('scheduled_date', to)
        if (unit) q = q.eq('reference_property_id', unit.id)
        return q.order('scheduled_date', { ascending: true }).order('id').range(a, b)
      })

      const all = (data || []).map((t: any) => ({
        id: t.id, unit: ctx.nameOf(t.reference_property_id), building: ctx.buildingOf(t.reference_property_id),
        task: t.name, dept: t.type_department, date: t.scheduled_date, landed_on: cleanDay(t),
        state: taskState(t), assignees: assigneeNamesOf(t), minutes: t.total_minutes,
        started_at: t.started_at, finished_at: t.finished_at,
        is_departure_clean: isDepartureCleanName(t.name),
      })).filter((t: any) => t.state !== 'gone')

      // Who on the roster actually matches? Gather every distinct assignee spelling in the window
      // so an ambiguous name can be reported rather than silently resolved to the first hit.
      const spellings: Record<string, string> = {}
      for (const t of all) for (const a of t.assignees) {
        if (!nameMatches(a, who)) continue
        const k = personKey(a)
        spellings[k] = spellings[k] ? bestSpelling(spellings[k], a) : a
      }
      const matched = Object.values(spellings)
      if (!matched.length) {
        const everyone = Array.from(new Set(all.flatMap((t: any) => t.assignees))).sort()
        return { person: who, found: false, window: { from, to }, truncated: truncated || undefined,
          note: `Nobody matching "${who}" has work assigned in that window` + (unit ? ` at ${unit.meta.name}` : '') + '.',
          assignees_in_window: everyone.slice(0, 60) }
      }
      if (matched.length > 1) {
        return { person: who, ambiguous: true, candidates: matched,
          note: `"${who}" matches ${matched.length} people in this window. Ask which one before showing a task list — the wrong person's list is worse than no list.` }
      }

      let rows = all.filter((t: any) => t.assignees.some((a: string) => nameMatches(a, who)))
      const bld = String(input?.building || '').trim()
      if (bld) rows = rows.filter((t: any) => lc(t.building) === lc(bld))
      const st = lc(input?.state)
      if (st && st !== 'all') rows = rows.filter((t: any) => t.state === st)
      const shown = rows.slice(0, lim)

      const byState: Record<string, number> = {}
      for (const t of rows) byState[t.state] = (byState[t.state] || 0) + 1
      const byBuilding: Record<string, number> = {}
      for (const t of rows) byBuilding[t.building || 'Other'] = (byBuilding[t.building || 'Other'] || 0) + 1

      return {
        person: matched[0], window: { from, to }, today: ctx.today,
        scopedTo: unit ? unit.meta.name : (bld || null),
        count: rows.length, shown: shown.length, truncated: truncated || undefined,
        by_state: byState, by_building: byBuilding,
        departure_cleans: rows.filter((t: any) => t.is_departure_clean).length,
        upcoming: rows.filter((t: any) => t.date >= ctx.today && t.state !== 'done').length,
        tasks: shown,
        day_rule: 'date = the day it is scheduled for; landed_on = the day the work actually happened.',
        note: rows.length > shown.length ? `Showing ${shown.length} of ${rows.length} — narrow the window or the building for the rest.` : undefined,
      }
    },
  },

  {
    name: 'behind_now',
    description: 'Which departure cleans are RUNNING BEHIND right now. A clean only counts as behind once the guest has actually left (checkout time + 30 min grace) and it still has not started — so this never cries wolf about a clean that simply is not due yet. Returns the units, who is assigned, when the next guest arrives, and an urgency level (warn = behind, urgent = someone arrives today).',
    input_schema: obj({}),
    run: async () => {
      const b: any = await safe(loadBehind(), null as any)
      if (!b) return { error: 'Could not compute the behind list right now.' }
      return {
        date: b.date, level: b.level || 'clear',
        not_started: b.notStarted, same_day_arrivals: b.sameDay, earliest_arrival: b.earliestIn,
        unassigned: b.unassigned,
        waiting_on_guest: b.waiting,
        units: (b.units || []).map((u: any) => ({ unit: u.unit, market: u.market, checkout: u.checkOutTime, next_arrival: u.arrivingAt, assignee: u.assignee })),
        note: 'waiting_on_guest are NOT a problem — the guest has not checked out yet.',
      }
    },
  },

  {
    name: 'unit_work_history',
    description: 'Everything that has happened to ONE unit: open work, recent completed work, and when it last had an audit / PM / battery change / AC filter. Use this when asked why a unit keeps having problems, or before recommending any work on it.',
    input_schema: obj({ name: S.str, id: S.str, days: S.num }),
    run: async (input, ctx) => {
      const unit = resolveListing(ctx, input)
      if (!unit) return { error: 'Unit not found — give me the exact unit name or a listing id.' }
      const days = clampDays(input?.days, 180, 420)
      const from = shiftDay(ctx.today, -days)
      const HISTORY_CAP = 400
      const { data, count } = await ctx.db.from('breezeway_tasks_sync').select(TASK_COLS, { count: 'exact' })
        .eq('reference_property_id', unit.id).gte('scheduled_date', from)
        .order('scheduled_date', { ascending: false }).order('id').limit(HISTORY_CAP)
      const totalRows: number | null = typeof count === 'number' ? count : null
      const cut = totalRows != null ? totalRows > (data || []).length : (data || []).length >= HISTORY_CAP
      const all = (data || []).map((t: any) => ({ ...t, state: taskState(t) })).filter((t: any) => t.state !== 'gone')
      const open = all.filter((t: any) => t.state !== 'done')
      const lastOf = (re: RegExp) => {
        const hit = all.find((t: any) => t.state === 'done' && re.test(lc(t.name)))
        return hit ? String(hit.finished_at || hit.scheduled_date).slice(0, 10) : null
      }
      const [glitchRes, auditRes] = await Promise.all([
        safe(ctx.db.from('glitches').select('id,overview,status,due_date,created_at').eq('listing_id', unit.id).order('created_at', { ascending: false }).limit(25), { data: [] } as any),
        safe(ctx.db.from('audit_items').select('id,room,kind,title,severity,status,created_at').eq('listing_id', unit.id).in('status', ['open', 'task_created']).order('created_at', { ascending: false }).limit(40), { data: [] } as any),
      ])
      return {
        unit: unit.meta.name, building: unit.meta.rollup, listing_id: unit.id, window_days: days,
        total_rows: totalRows, truncated: cut,
        note: cut ? `Only the newest ${(data || []).length} of ${totalRows ?? 'more'} tasks in the window were read — the older end of the window is missing, so say the history is partial.` : undefined,
        open_work: open.map((t: any) => ({ name: t.name, dept: t.type_department, date: t.scheduled_date, state: t.state, assignees: assigneeNames(t) })),
        completed_recently: all.filter((t: any) => t.state === 'done').slice(0, 25).map((t: any) => ({ name: t.name, date: String(t.finished_at || t.scheduled_date).slice(0, 10), minutes: t.total_minutes })),
        last: { audit: lastOf(/audit/), pm: lastOf(/\bpm\b|preventive|preventative/), battery: lastOf(/batter/), ac_filter: lastOf(/filter/), deep_clean: lastOf(/deep clean/) },
        last_note: `"last" is read off task NAMES among the tasks above (${days} days${cut ? ', and the read was cut short' : ''}). A null means "not found in what was read", NOT "never done" — for what is due and what is late use upkeep_due or unit_360, which read the upkeep ledger.`,
        _meta: toolMeta({ source: 'breezeway_tasks_sync + glitches + audit_items', window: `last ${days} days`, n: all.length, truncated: cut }),
        open_glitches: (glitchRes.data || []).filter((g: any) => !['done', 'resolved', 'closed'].includes(lc(g.status))).map((g: any) => ({ issue: g.overview, status: g.status, due: g.due_date })),
        open_audit_findings: (auditRes.data || []).map((a: any) => ({ room: a.room, kind: a.kind, title: a.title, severity: a.severity })),
      }
    },
  },

  {
    name: 'glitch_board',
    description: 'The guest-issue board (the `glitches` table). 7 lanes: pool, ops, guest_followup, refund, manager_review, incident, closed. Filter by status, building, days (how far back), or open_only. Returns the issue, lane, due date, whether it is overdue, assignee and progress. NOTE this is the in-app board — Breezeway tasks named "Guest Reported / Glitch" are a related but separate record, joined by breezeway_task_id.',
    input_schema: obj({ status: S.str, building: S.str, days: S.num, open_only: S.bool, limit: S.num }),
    money: true,
    run: async (input, ctx) => {
      const lim = clampLimit(input?.limit, 40, 100)
      const days = clampDays(input?.days, 60, 400)
      const scope = scopeIds(ctx)   // a vendor room: its own units' issues only (N14)
      if (scope && !scope.length) return { count: 0, truncated: false, by_lane: {}, overdue: 0, glitches: [], note: 'This room is scoped to buildings that match no units, so there are no issues to show from here.' }
      // Slim select — the full row carries photos[], history jsonb and AI text (multi-MB over a board).
      let q = ctx.db.from('glitches').select('id,status,glitch_type,category,listing_id,unit,market,guest_name,channel,incident_date,overview,due_date,assignee,progress,refund_approved,created_at', { count: 'exact' })
        .gte('created_at', new Date(Date.now() - days * 86400000).toISOString())
      if (scope) q = q.in('listing_id', scope)
      // THE BUILDING GOES INTO THE QUERY (2026-11-10): it used to be applied to the newest `lim`
      // issues of every building, so one building's board was whatever of it made the first 40.
      // A glitch belongs to the building by its listing, or — when it has none — by its unit text.
      const bq = likeSafe(input?.building)
      if (bq) {
        const bIds = ctx.idsForBuilding(bq).filter(id => /^[A-Za-z0-9_-]+$/.test(id)).slice(0, 150)
        const parts = [`unit.ilike.%${bq}%`]
        if (bIds.length) parts.unshift(`listing_id.in.(${bIds.join(',')})`)
        q = q.or(parts.join(','))
      }
      if (input?.status) q = q.eq('status', lc(input.status))
      else if (input?.open_only !== false) q = q.not('status', 'in', '("done","resolved","closed")')
      const { data, error, count } = await q.order('created_at', { ascending: false }).limit(lim)
      if (error) return { error: 'Glitch board unavailable: ' + error.message.slice(0, 120) }
      const totalRows: number | null = typeof count === 'number' ? count : null
      const rows = (data || []).map((g: any) => ({
        id: g.id, issue: g.overview, lane: g.status, type: g.glitch_type, category: g.category,
        unit: g.unit || ctx.nameOf(g.listing_id), building: ctx.buildingOf(g.listing_id) || g.market,
        guest: g.guest_name, channel: g.channel, opened: String(g.created_at).slice(0, 10),
        due: g.due_date, overdue: !!g.due_date && String(g.due_date) < ctx.today && lc(g.status) !== 'closed',
        assignee: g.assignee, progress: g.progress,
        refund_approved: g.refund_approved,
      }))
      const byLane: Record<string, number> = {}
      for (const r of rows) byLane[r.lane] = (byLane[r.lane] || 0) + 1
      const cut = totalRows != null ? totalRows > rows.length : cap(data || [], lim).truncated
      return {
        count: rows.length, total_rows: totalRows, truncated: cut, by_lane: byLane, overdue: rows.filter((r: any) => r.overdue).length, glitches: rows,
        note: cut ? `Showing the newest ${rows.length} of ${totalRows ?? 'more'} matching issues — by_lane and overdue count ONLY these rows. Say the list is partial; narrow by building, status or days.` : undefined,
        _meta: toolMeta({ source: 'glitches', window: `opened in the last ${days} days`, n: rows.length, truncated: cut }),
      }
    },
  },

  {
    name: 'team_wins',
    description: 'WHAT WENT WELL on one day (default yesterday, ET): departure cleans finished before check-in, glitches closed inside a day and who had them, five-star reviews and the sentences in them that praise the place or the team. Use it when someone asks how a day went, when you want to give specific credit, or before a roll-up. It returns wins only, never misses. Never turn it into a ranking or a comparison between people. Params: day (YYYY-MM-DD, optional).',
    input_schema: obj({ day: S.str }),
    run: async (input) => {
      const w = await winsFor(input?.day ? String(input.day) : undefined)
      return { day: w.day, wins: w.lines, facts: w.facts, note: w.lines.length ? 'Specific and true. Use one or two where they fit; do not read the list out.' : 'Nothing stood out as a win that day. Do not invent one.' }
    },
  },

  {
    name: 'claims_desk',
    description: 'Damage claims. 7 stages draft -> review -> ready -> submitted -> decided -> settle -> closed. Returns each claim with the amount sought/paid, the channel, the EFFECTIVE DUE DATE (which pulls forward when the next guest arrives, because once the unit is turned the damage cannot be photographed), days left, urgency (expired|critical|soon|ok), and which evidence gates are still BLOCKING a filing. Filter by stage or urgency, or open_only.',
    input_schema: obj({ stage: S.str, urgency: S.str, open_only: S.bool, limit: S.num }),
    money: true,
    run: async (input, ctx) => {
      const lim = clampLimit(input?.limit, 50, 100)
      const scope = scopeIds(ctx)   // a vendor room: its own units' claims only (N14)
      if (scope && !scope.length) return { count: 0, by_stage: {}, claims: [], note: 'This room is scoped to buildings that match no units, so there are no claims to show from here.' }
      // FILTER, THEN LIMIT (2026-11-10). The stage / open filter used to run on the newest `lim`
      // claims of every stage, so once enough claims had closed, an old claim still open — the one
      // with a deadline — fell off the list without a word. The stage goes into the query now.
      // Urgency is worked out from the next arrival, so it cannot be a query filter: when it is
      // asked for, every matching claim (up to 500) is read and the urgency filter runs on all of them.
      const stageQ = lc(input?.stage).replace(/[^a-z_]/g, '')
      let cq = ctx.db.from('claims').select('*', { count: 'exact' }).is('deleted_at', null)
      if (scope) cq = cq.in('listing_id', scope)
      if (stageQ) cq = cq.ilike('stage', stageQ)
      else if (input?.open_only !== false) cq = cq.or('stage.is.null,stage.not.ilike.closed')
      const readCap = input?.urgency ? 500 : lim
      const { data, error, count } = await cq.order('created_at', { ascending: false }).limit(readCap)
      if (error) return { error: 'Claims unavailable: ' + error.message.slice(0, 120) }
      const claims: any[] = data || []
      const totalRows: number | null = typeof count === 'number' ? count : null
      const ids = claims.map(c => c.id)
      const itemsByClaim: Record<string, any[]> = {}
      if (ids.length) {
        const parts = chunk(ids, 100)
        for (const part of parts) {
          const { data: it } = await ctx.db.from('claim_items').select('claim_id,description,cost,photo_urls,receipt_url,police_report').in('claim_id', part).order('position')
          for (const row of (it || [])) { const k = String((row as any).claim_id); (itemsByClaim[k] = itemsByClaim[k] || []).push(row) }
        }
      }
      const nextIn: Record<string, string> = await safe(nextCheckInMap(ctx.db, claims) as any, {} as any)
      let rows = claims.map((c: any) => {
        const items = itemsByClaim[String(c.id)] || []
        const withTurn = { ...c, next_check_in: (nextIn as any)[String(c.id)] || null }
        const due = effectiveDue(withTurn)
        const gates = gatesFor(withTurn, items as any)
        return {
          id: c.id, stage: c.stage, property: c.property || ctx.nameOf(c.listing_id), unit: c.unit_no,
          guest: c.guest_name, channel: c.channel, check_out: c.check_out,
          amount_sought: c.amount_sought, amount_paid: c.amount_paid, items_total: itemsTotal(items as any),
          due_on: due.due, due_reason: due.reason, days_left: daysUntil(due.due || undefined),
          urgency: urgencyOf(withTurn), outcome: c.outcome, waiting_on: c.waiting_on,
          blocking_gates: gates.filter((g: any) => !g.ok).map((g: any) => g.label),
          next_check_in: withTurn.next_check_in,
        }
      })
      if (input?.stage) rows = rows.filter((r: any) => lc(r.stage) === lc(input.stage))
      else if (input?.open_only !== false) rows = rows.filter((r: any) => !['closed'].includes(lc(r.stage)))
      if (input?.urgency) rows = rows.filter((r: any) => lc(r.urgency) === lc(input.urgency))
      const readShort = totalRows != null ? totalRows > claims.length : claims.length >= readCap
      const cut = readShort || rows.length > lim
      rows = rows.slice(0, lim)
      const byStage: Record<string, number> = {}
      for (const r of rows) byStage[r.stage] = (byStage[r.stage] || 0) + 1
      return {
        count: rows.length, total_rows: input?.urgency ? null : totalRows, truncated: cut,
        note: cut ? `Showing ${rows.length} of ${input?.urgency ? 'more' : (totalRows ?? 'more')} matching claims, newest first — by_stage and the expiring counts cover ONLY these. Say the list is partial; filter by stage or urgency.` : undefined,
        _meta: toolMeta({ source: 'claims + claim_items', window: input?.stage ? `stage ${input.stage}` : input?.open_only === false ? 'every stage' : 'open (not closed)', n: rows.length, truncated: cut }),
        by_stage: byStage,
        stages: STAGES.map((s: any) => s.key),
        expiring_soon: rows.filter((r: any) => ['critical', 'soon'].includes(r.urgency)).length,
        expired: rows.filter((r: any) => r.urgency === 'expired').length,
        claims: rows,
      }
    },
  },

  {
    name: 'inspections',
    description: 'The coordinator inspection log (manual walk-throughs, NOT Breezeway tasks): who inspected, which cleaner, a 1-5 rating, notes and whether a follow-up was flagged. Also returns per-cleaner averages. Optional days, cleaner, unit. For "what failed on an inspection" or anything about a building\'s Breezeway inspections, use inspection_results instead (it takes a building). If this log cannot be read it answers from inspection_results.',
    input_schema: obj({ days: S.num, cleaner: S.str, unit: S.str, follow_up_only: S.bool, limit: S.num }),
    run: async (input, ctx) => {
      const days = clampDays(input?.days, 30, 365)
      const lim = clampLimit(input?.limit, 60, 200)
      const from = shiftDay(ctx.today, -days)
      // FILTER, THEN LIMIT (2026-11-10): cleaner, unit and follow-up used to be applied to the
      // newest `lim` inspections of everyone, so one cleaner's average was her share of the last 60
      // inspections in the company. They go into the query, and total_rows is the real size.
      let iq = ctx.db.from('unit_inspections').select('id,unit,listing_id,inspected_on,inspector,cleaner,rating,notes,follow_up', { count: 'exact' })
        .gte('inspected_on', from)
      const cleanerQ = likeSafe(input?.cleaner)
      const unitQ = likeSafe(input?.unit)
      if (cleanerQ) iq = iq.ilike('cleaner', `%${cleanerQ}%`)
      if (unitQ) iq = iq.ilike('unit', `%${unitQ}%`)
      if (input?.follow_up_only) iq = iq.eq('follow_up', true)
      const { data, error, count } = await iq.order('inspected_on', { ascending: false }).order('id').limit(lim)
      if (error) {
        // NO DEAD END (eval 2026-11-11: "what failed on the last inspections at Botanica" hit this
        // error and stopped). unit_inspections has no migration in this repo; the Breezeway inspection
        // checklists live in inspection_results (migration 174). Answer from there instead, and say so.
        const unitText = String(input?.unit || '').trim()
        const asBuilding = unitText ? ctx.idsForBuilding(unitText) : []
        const fwd: any = { days: input?.days, person: input?.cleaner, limit: input?.limit }
        if (asBuilding.length) fwd.building = unitText
        else if (unitText) fwd.unit = unitText
        let fallback: any = null
        try { fallback = await INSPECTION_RESULTS.run(fwd, ctx) } catch (e: any) { fallback = { error: String(e?.message || e).slice(0, 160) } }
        return {
          manual_log_unavailable: 'The coordinator\'s manual inspection log (table unit_inspections) could not be read: ' + String(error.message || '').slice(0, 100),
          answered_from: 'inspection_results — the Breezeway inspection checklists (post-clean audits, PM and arrival inspections, with what failed on each)',
          ...(fallback && typeof fallback === 'object' ? fallback : {}),
        }
      }
      const totalRows: number | null = typeof count === 'number' ? count : null
      const cut = totalRows != null ? totalRows > (data || []).length : cap(data || [], lim).truncated
      let rows = (data || []).map((r: any) => ({ unit: r.unit, inspected_on: r.inspected_on, inspector: r.inspector, cleaner: r.cleaner, rating: r.rating, follow_up: !!r.follow_up, notes: String(r.notes || '').slice(0, 200) }))
      if (input?.cleaner) rows = rows.filter((r: any) => has(r.cleaner, input.cleaner))
      if (input?.unit) rows = rows.filter((r: any) => has(r.unit, input.unit))
      if (input?.follow_up_only) rows = rows.filter((r: any) => r.follow_up)
      const byCleaner: Record<string, { n: number; sum: number; rated: number; followUps: number }> = {}
      for (const r of rows) {
        const k = String(r.cleaner || 'unknown')
        if (!byCleaner[k]) byCleaner[k] = { n: 0, sum: 0, rated: 0, followUps: 0 }
        byCleaner[k].n++
        if (Number.isFinite(Number(r.rating))) { byCleaner[k].rated++; byCleaner[k].sum += Number(r.rating) }
        if (r.follow_up) byCleaner[k].followUps++
      }
      const cleaners = Object.keys(byCleaner).map(k => ({ cleaner: k, inspections: byCleaner[k].n, avg_rating: byCleaner[k].rated ? Math.round((byCleaner[k].sum / byCleaner[k].rated) * 100) / 100 : null, follow_ups: byCleaner[k].followUps })).sort((a, b) => (a.avg_rating ?? 9) - (b.avg_rating ?? 9))
      return {
        window_days: days, count: rows.length, total_rows: totalRows, truncated: cut, cleaners, inspections: rows.slice(0, 80),
        note: (cut ? `Only the newest ${rows.length} of ${totalRows ?? 'more'} matching inspections were read, so the per-cleaner averages are partial — say so. ` : '') + 'This is the coordinator\'s manual walk-through log. The Breezeway inspection checklists (post-clean audits, PM and arrival inspections, with what failed on each) are in inspection_results.',
        _meta: toolMeta({ source: 'unit_inspections (manual log)', window: `last ${days} days`, n: rows.length, truncated: cut }),
      }
    },
  },

  {
    name: 'moved_cleans',
    description: 'CLEANING, TRACKED CLOSELY: for a day or a range — the departure cleans that actually landed each day, which ones MOVED IN from another day, which MOVED OFF the day, who did them, and whether they are done. Use this for any question about cleans, cleaning counts, coverage, or what a day cost in cleaning: the counts here are the ones that line up with that day\'s payroll, because a clean belongs to the day the work happened. Filter by building or unit.',
    input_schema: obj({ from: S.str, to: S.str, building: S.str, name: S.str, id: S.str, moved_only: S.bool }),
    run: async (input, ctx) => {
      const from = String(input?.from || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(input.from) : ctx.today
      const to = String(input?.to || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(input.to) : from
      if (dayDiff(from, to) < 0) return { error: 'from must be on or before to.' }
      if (dayDiff(from, to) > 62) return { error: 'That range is too wide — ask for 62 days or fewer.' }

      // PAD THE QUERY. A clean taken off Monday can land the following week, and a clean that
      // landed on Monday may still be scheduled under an older date. Ask wide, then bucket.
      const pad = 12
      // PAGED, not `.limit(4000)`. PostgREST hands back at most 1,000 rows whatever the limit says,
      // and this padded window is comfortably more than that — see pageRows() in ctx.ts for the four
      // days of confident zeroes that taught us so.
      const { rows: taskRows, truncated: tasksTruncated } = await pageRows((a, b) =>
        ctx.db.from('breezeway_tasks_sync').select(TASK_COLS)
          .eq('type_department', 'housekeeping')
          .gte('scheduled_date', shiftDay(from, -pad)).lte('scheduled_date', shiftDay(to, pad))
          .order('scheduled_date', { ascending: true }).order('id').range(a, b))
      let all = taskRows.filter(t => isDepartureCleanName(t.name))
      const unit = resolveListing(ctx, input)
      if (unit) all = all.filter(t => String(t.reference_property_id) === unit.id)
      else if (input?.building) all = all.filter(t => has(ctx.buildingOf(t.reference_property_id), input.building))

      const ghosts = all.filter(isMovedClean)
      const live = all.filter(t => !isMovedClean(t) && taskState(t) !== 'gone')
      const moves = pairMoves(ghosts, live, (id) => ctx.nameOf(id))

      const inRange = (d: string) => !!d && d >= from && d <= to
      const days: Record<string, any> = {}
      const ensure = (d: string) => (days[d] = days[d] || {
        date: d, landed: 0, done: 0, not_done: 0, moved_in: 0, moved_out: 0,
        crew: {} as Record<string, number>, arrivals_from: [] as string[], left_for: [] as string[],
      })
      // A DAY WITH NO CLEANS AND A DAY WE HAVE NO DATA FOR MUST NOT LOOK THE SAME. Build every day
      // in the range up front, so a zero reads as a zero instead of the row quietly going missing.
      for (let d = from; dayDiff(d, to) >= 0; d = shiftDay(d, 1)) ensure(d)

      // THE ARRIVAL SIDE OF A MOVE. Breezeway does not move a task, it deletes one and creates
      // another — so the replacement's scheduled_date IS its new day and `promised !== landed` is
      // false for it. Reading only that field, every move showed up as a departure from the old day
      // and never as an arrival on the new one: 36 moved out, 2 moved in, which is not a thing that
      // can happen. The matched pair is the only place the arrival exists, so credit it from there.
      const arrivedFrom: Record<string, string> = {}
      for (const m of moves) if (m.toId && m.to) arrivedFrom[m.toId] = m.from

      for (const t of live) {
        const landed = cleanDay(t)
        if (!inRange(landed)) continue
        const d = ensure(landed)
        d.landed++
        const st = taskState(t)
        if (st === 'done') d.done++; else d.not_done++
        for (const who of assigneeNames(t)) d.crew[who] = (d.crew[who] || 0) + 1
        // Two different ways a clean can end up on a day it was not promised, and a task can be
        // both — count it once. `arrivedFrom` is the replacement half of a delete/create move;
        // `promised !== landed` is the same task finishing on a different day than it was booked.
        const cameFrom = arrivedFrom[String(t.id)] || null
        const promised = promisedDay(t)
        const drifted = promised && promised !== landed ? promised : null
        const origin = cameFrom || drifted
        if (origin) {
          d.moved_in++
          d.arrivals_from.push(`${ctx.nameOf(t.reference_property_id)} from ${origin}`)
        }
      }
      for (const g of ghosts) {
        const p = promisedDay(g)
        if (!inRange(p)) continue
        const d = ensure(p)
        d.moved_out++
        const m = moves.find(x => x.listingId === String(g.reference_property_id) && x.from === p)
        d.left_for.push(m?.to ? `${ctx.nameOf(g.reference_property_id)} → ${m.to}` : `${ctx.nameOf(g.reference_property_id)} → not found`)
      }

      const list = Object.keys(days).sort().map(k => {
        const d = days[k]
        const crew = Object.keys(d.crew).sort((a, b) => d.crew[b] - d.crew[a]).map(n => `${n} (${d.crew[n]})`)
        return {
          date: d.date,
          cleans_that_landed: d.landed, done: d.done, not_done: d.not_done,
          moved_in: d.moved_in, moved_out: d.moved_out,
          net_vs_promised: d.moved_in - d.moved_out,
          crew: crew.length ? crew : undefined,
          arrivals_from: d.arrivals_from.length ? d.arrivals_from : undefined,
          left_for: d.left_for.length ? d.left_for : undefined,
        }
      })

      const movesInRange = moves.filter(m => inRange(m.from) || (m.to ? inRange(m.to) : false))
      const unresolved = movesInRange.filter(m => !m.to)
      const totals = list.reduce((acc, d) => ({
        landed: acc.landed + d.cleans_that_landed, done: acc.done + d.done,
        moved_in: acc.moved_in + d.moved_in, moved_out: acc.moved_out + d.moved_out,
      }), { landed: 0, done: 0, moved_in: 0, moved_out: 0 })

      if (input?.moved_only) {
        return {
          window: { from, to }, moves: movesInRange.map(describeMove),
          moved_in: totals.moved_in, moved_out: totals.moved_out,
          could_not_trace: unresolved.length || undefined,
          truncated: tasksTruncated || undefined,
        }
      }

      return {
        window: { from, to },
        scope: unit ? unit.meta.name : (input?.building || 'whole portfolio'),
        truncated: tasksTruncated || undefined,
        truncation_warning: tasksTruncated
          ? 'I hit the row ceiling reading this window, so the later days may be short. Say so and ask for a narrower range rather than reporting these counts as complete.'
          : undefined,
        totals,
        days: list,
        moves: movesInRange.length ? movesInRange.map(describeMove) : 'nothing moved in this window',
        could_not_trace: unresolved.length
          ? `${unresolved.length} clean(s) came off a day and I cannot find where they went. Say so — it usually means the replacement is outside this window, or the clean was cancelled outright rather than moved.`
          : undefined,
        how_to_read_this: 'A clean counts on the day the work LANDED, which is the day whose clocked hours paid for it — so these numbers reconcile with labor for the same day. "moved_in" arrived from another day; "moved_out" left this day for another. Breezeway records a move by deleting the original row and creating a new one, so a move is a matched PAIR, not a flag: where the pair cannot be matched I say so rather than guessing.',
      }
    },
  },

  {
    name: 'schedule_week',
    description: 'The turnover schedule for a date range: which units need a departure clean each day, who is assigned in Breezeway, and any staged (not yet pushed) assignments. Use for "what does next week look like" or "who is covering Saturday".',
    input_schema: obj({ from: S.str, to: S.str, market: S.str }),
    run: async (input, ctx) => {
      const from = String(input?.from || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(input.from) : ctx.today
      const to = String(input?.to || '').match(/^\d{4}-\d{2}-\d{2}$/) ? String(input.to) : shiftDay(from, 7)
      // PAD THE TASK QUERY. A clean promised inside this range can land outside it and vice versa,
      // and the replacement half of a move is a different row on a different day — ask wide, then
      // bucket into the range. Same padding moved_cleans uses, for the same reason.
      const pad = 12
      const [tasksPage, stagedRes, resvRes] = await Promise.all([
        pageRows((a, b) => ctx.db.from('breezeway_tasks_sync').select(TASK_COLS).eq('type_department', 'housekeeping').gte('scheduled_date', shiftDay(from, -pad)).lte('scheduled_date', shiftDay(to, pad)).order('scheduled_date').order('id').range(a, b)),
        safe(ctx.db.from('schedule_staged').select('listing_id,date,cleaner_name').gte('date', from).lte('date', to).order('date'), { data: [] } as any),
        // Paged (2026-09-29): a month-long range passes 1,000 check-outs, and the day counts stopped there.
        pageRows((a, b) => ctx.db.from('guesty_reservations').select('id,listing_id,check_out,status').gte('check_out', from).lte('check_out', to).order('check_out').order('id').range(a, b)),
      ])
      let allHk = tasksPage.rows.filter((t: any) => isDepartureCleanName(t.name))
      // SCOPE BEFORE COUNTING. The market filter used to be applied to the unit list only, after
      // the totals were already added up — so asking about one building returned that building's
      // units next to the whole portfolio's counts. Filter first, and every number on the row is
      // about the thing that was asked for.
      if (input?.market) allHk = allHk.filter((t: any) => has(ctx.buildingOf(t.reference_property_id), input.market))
      const cleans = allHk.filter((t: any) => !isMovedClean(t) && taskState(t) !== 'gone')
      const ghosts = allHk.filter((t: any) => isMovedClean(t))
      const moves = pairMoves(ghosts, cleans, (id) => ctx.nameOf(id))
      const arrivedFrom: Record<string, string> = {}
      for (const m of moves) if (m.toId && m.to) arrivedFrom[m.toId] = m.from

      const inRange = (d: string) => !!d && d >= from && d <= to
      const byDay: Record<string, any> = {}
      const ensure = (d: string) => (byDay[d] = byDay[d] || { date: d, checkouts: 0, cleans: 0, assigned: 0, done: 0, staged: 0, units: [] })
      for (let d = from; dayDiff(d, to) >= 0; d = shiftDay(d, 1)) ensure(d)
      for (const r of resvRes.rows) {
        if (/cancel|declin|inquir|expire/i.test(lc((r as any).status))) continue
        const d = String((r as any).check_out).slice(0, 10)
        if (inRange(d)) ensure(d).checkouts++
      }
      for (const t of cleans) {
        // The day the work landed, not the day it was promised — same rule as payroll.
        const landed = cleanDay(t)
        if (!inRange(landed)) continue
        const d = ensure(landed)
        d.cleans++
        // Arrived from somewhere else, either as the new half of a Breezeway move or by finishing
        // on a different day than it was booked. Both are one arrival, never two.
        const promised = promisedDay(t)
        const origin = arrivedFrom[String(t.id)] || (promised && landed && promised !== landed ? promised : null)
        if (origin) {
          d.moved_in = (d.moved_in || 0) + 1
          d.moves = (d.moves || []).concat([`${ctx.nameOf(t.reference_property_id)} arrived from ${origin}`])
        }
        const who = assigneeNames(t)
        if (who.length) d.assigned++
        if (taskState(t) === 'done') d.done++
        d.units.push({ unit: ctx.nameOf(t.reference_property_id), building: ctx.buildingOf(t.reference_property_id), assignees: who, state: taskState(t) })
      }
      for (const s of (stagedRes.data || [])) {
        const d = String((s as any).date).slice(0, 10)
        if (inRange(d)) ensure(d).staged++
      }
      // Ghosts: a clean that was taken OFF this day. Never silently absent — a day that lost two
      // cleans and a day that never had them look identical unless somebody says so.
      for (const g of ghosts) {
        const p = promisedDay(g)
        if (!inRange(p)) continue
        const d = ensure(p)
        d.moved_out = (d.moved_out || 0) + 1
        const m = moves.find(x => x.listingId === String(g.reference_property_id) && x.from === p)
        d.moves = (d.moves || []).concat([m?.to ? `${ctx.nameOf(g.reference_property_id)} moved off this day → ${m.to}` : `${ctx.nameOf(g.reference_property_id)} moved off this day, destination not found`])
      }
      const days = Object.keys(byDay).sort().map(k => {
        const d = byDay[k]
        return { ...d, units: d.units.slice(0, 40), unassigned: d.cleans - d.assigned }
      })
      return { from, to, scope: input?.market || 'whole portfolio', truncated: (tasksPage.truncated || resvRes.truncated) || undefined, days, note: 'A departure clean is only counted when the task NAME says departure/turnover — a deep clean or oven clean is not a turnover. A clean counts on the day the work LANDED, and a move shows on both days: the old one says it left, the new one says where it came from.' }
    },
  },
  {
    name: 'schedule_knowledge',
    description: 'What you have LEARNED about how we schedule, from 90 days of finished departure cleans and the Homebase roster (lib/eve/schedule-knowledge): per person — buildings they usually clean, cleans a day (median and max), minutes a clean, usual start, done-by-4pm rate, weekdays worked; per building — who usually cleans it (and by weekday), how long a clean there actually takes; per unit — actual minutes vs the standard; the week — departure cleans a day by weekday per market against people rostered. Use it for "who usually cleans X", "how long does Y take", "how many can Z do", "what does a Friday look like in Broward", and before suggesting who should take a clean. Param about: a person, building, unit or market name, "week", or "practice" (the how-we-schedule profile: people per weekday vs cleans per market, cleans a person a day, start times, same-day turns, vendor buildings, what gets moved, how far ahead the week is assigned); empty = the profile and the headline facts. For "are we staffed next week?" use schedule_plan instead.',
    input_schema: obj({ about: S.str }),
    run: async (input) => {
      const { scheduleKnowledge, personIn, scheduleProfile } = await import('./schedule-knowledge')
      const k = await scheduleKnowledge()
      const q = String(input?.about || '').trim()
      const head = { learnedFrom: `${k.cleansRead} finished departure cleans, ${k.timedCleans} with real minutes, ${k.from} → ${k.to}`, asOf: k.asOf }
      // The plain how-we-schedule profile first (2026-11-10); "practice" returns the numbers behind it.
      if (!q) return { ...head, profile: scheduleProfile(k), facts: k.facts.slice(0, 20) }
      if (/^(practice|profile|how)/i.test(q)) return { ...head, profile: scheduleProfile(k), practice: k.practice || null }
      // IN-HOUSE DEMAND BY THE CANONICAL MARKET MAP (2026-11-30). `week.demand` still sorts buildings with
      // the old city regex (Hallandale and Pompano "Beach" land in Miami) and counts vendor buildings, so
      // it read Miami Sunday 27.9 cleans and Broward 5.8 against the real 15.8 and 15.5. demandInHouse is
      // the right table; the old one is no longer shown to her.
      const demandFix = k.week.demandInHouse && Object.keys(k.week.demandInHouse).length ? k.week.demandInHouse : k.week.demand
      if (/^week/i.test(q)) return { ...head, week: { demand: demandFix, supply: k.week.supply }, note: 'demand = average in-house departure cleans on that weekday over the window (vendor buildings out); supply = people rostered Working on that weekday over the next two weeks. For who actually works each weekday use schedule_study.' }
      const p = personIn(k, q); if (p) return { ...head, person: p }
      const b = Object.values(k.buildings).find(x => x.building.toLowerCase() === q.toLowerCase()) || Object.values(k.buildings).find(x => x.building.toLowerCase().includes(q.toLowerCase()))
      if (b) return { ...head, building: b, units: Object.values(k.units).filter(u => u.building === b.building).map(u => ({ unit: u.unit, n: u.n, medianMin: u.medianMin, p75Min: u.p75Min, standardMin: u.standardMin, usual: u.usual })).slice(0, 60) }
      const u = Object.values(k.units).find(x => x.unit.toLowerCase() === q.toLowerCase()) || Object.values(k.units).find(x => x.unit.toLowerCase().includes(q.toLowerCase()))
      if (u) return { ...head, unit: u }
      const mk = Object.keys(demandFix).find(m => m.toLowerCase() === q.toLowerCase())
      if (mk) return { ...head, market: mk, demand: demandFix[mk], supply: k.week.supply[mk] || null, people: Object.values(k.people).filter(x => x.market === mk).map(x => ({ name: x.name, perDayMedian: x.perDayMedian, perDayMax: x.perDayMax, minPerClean: x.minPerClean, buildings: Object.keys(x.buildings).slice(0, 3) })) }
      return { ...head, error: `Nothing learned about "${q}" — try a person, building, unit or market name, or "week".` }
    },
  },
]

export const OPS_DOMAIN: EveDomain = {
  key: 'ops',
  label: 'Operations',
  blurb: 'Breezeway work, cleans running behind, per-unit work history, the glitch board, the claims desk, inspections, the turnover schedule, what you have learned about how we schedule (schedule_knowledge), and what went well (team_wins).',
  tools: OPS_TOOLS,
}
