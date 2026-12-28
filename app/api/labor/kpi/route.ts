// app/api/labor/kpi/route.ts  (v5)
//
//   GET /api/labor/kpi?days=7&market=all|miami|broward|north
//   GET /api/labor/kpi?from=2026-08-01&to=2026-08-07&market=miami
//   (from=to=YYYY-MM-DD gives a single-day view)
//
// v5 adds:
//   - custom from/to range (overrides days)
//   - parallel Homebase day fetches (was serial — ~28s, now a few seconds)
//   - payroll block: actual payroll (timecards labor.costs) + scheduled payroll
//     (shifts labor.scheduled_costs) vs revenue, with labor % banding
//   - today block for in-day decisions: clocked-in-now, payroll accrued today,
//     scheduled payroll today, cleaning revenue today
//   - personTasks: every person's Breezeway tasks in the window (unit, task,
//     dept, date, minutes, pay) for the drill-down

import { NextResponse } from 'next/server'
import { canSeeMoney } from '@/lib/access'
import { requireVrUser } from '@/lib/vr-gate'
import { redactMoney, pctOf } from '@/lib/money'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getShifts, nameMatches, nameMatchesRoster, type Shift } from '@/lib/homebase'
import { getTimecardsAudited, computeLaborKpis } from '@/lib/homebase-labor'
import { getLaborSettings } from '@/lib/labor-settings'
import { marketOf } from '@/lib/segments'
import { getOpsPresets, getSetting } from '@/lib/app-settings'
import { MULTI_ASSIGN_KEY, readMultiAssign } from '@/lib/crew-share'
import { vendorRegex, inHouseSince } from '@/lib/ops-presets'
import { staffByName, resolveStaff } from '@/lib/staffing'
import { laborEconomics, kindOfTask } from '@/lib/labor-econ'
import { etDay } from '@/lib/clean-day'
import { unstable_cache } from 'next/cache'

const cachedStripReadsRaw = unstable_cache(
  async (start: string, end: string, wStart: string, wEnd: string) => Promise.all([
    shiftsForRange(start, end),
    getTimecardsAudited(start, end),
    shiftsForRange(wStart, wEnd),
  ]),
  ['labor-strip-v1'], { revalidate: 120 },
)
// An incomplete Homebase read (429, a failed week) must not be served to every viewer for two
// minutes: on `complete:false` the cached copy is skipped and the reads are made live.
async function cachedStripReads(start: string, end: string, wStart: string, wEnd: string) {
  const hit = await cachedStripReadsRaw(start, end, wStart, wEnd)
  if (hit && hit[1] && hit[1].complete === false) {
    return Promise.all([shiftsForRange(start, end), getTimecardsAudited(start, end), shiftsForRange(wStart, wEnd)])
  }
  return hit
}

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const TZ = 'America/New_York'
const dISO = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: TZ })
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 864e5)
const round2 = (n: number) => Math.round(n * 100) / 100
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : null }
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function currentWorkweek(now: Date, weekStart: 'sunday' | 'monday') {
  const localDow = new Date(now.toLocaleString('en-US', { timeZone: TZ })).getDay()
  const offset = weekStart === 'sunday' ? localDow : (localDow + 6) % 7
  return { start: dISO(addDays(now, -offset)), end: dISO(addDays(now, 6 - offset)) }
}

// PAGED, ORDERED, AND LOUD (2026-09-29 fix pass). Every caller orders by id: unordered paging on
// PostgREST repeats and skips rows, so a month-wide read (the Billing board asks for ~2,000 finished
// tasks) could count some tasks twice and miss others. A query ERROR throws — the route answers
// { ok:false, error }, exactly as it already does when the engine's own reads fail — instead of
// reading as "that was all the data". Running out of pages is not an error: `truncated` says so and
// the response carries partial:true. 12 pages covers the route's own 90-day cap.
async function pageAll(q: (a: number, b: number) => any, pages = 12): Promise<{ rows: any[]; truncated: boolean }> {
  const rows: any[] = []
  const seen: Record<string, boolean> = {}
  for (let p = 0; p < pages; p++) {
    const { data, error } = await q(p * 1000, p * 1000 + 999)
    if (error) throw new Error('labor read failed — ' + String(error.message || error))
    if (!data?.length) return { rows, truncated: false }
    for (const r of data) {
      const k = r && r.id != null ? String(r.id) : null
      if (k) { if (seen[k]) continue; seen[k] = true }
      rows.push(r)
    }
    if (data.length < 1000) return { rows, truncated: false }
  }
  return { rows, truncated: true }
}

async function shiftsForRange(start: string, end: string): Promise<(Shift & { date: string })[]> {
  const dates: string[] = []
  for (let d = new Date(start + 'T12:00:00Z'); dISO(d) <= end; d = addDays(d, 1)) dates.push(dISO(d))
  const perDay = await Promise.all(dates.map(async date => {
    try { return (await getShifts(date, TZ)).map(x => ({ ...x, date })) } catch { return [] }
  }))
  const all: (Shift & { date: string })[] = []
  for (const day of perDay) all.push(...day)
  return all
}

export async function GET(req: Request) {
  // Signed in AND an active Lighthouse member (a session alone let any login in, 2026-09-29).
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  const access = gate.access
  // Amounts are the owner's, plus anyone he has switched on at /users → Dollar amounts; everyone
  // else gets the same board in percentages. Decided here, on the server, so the dollars are never
  // in the payload at all (see lib/money.ts).
  const showMoney = canSeeMoney(access)

  const url = new URL(req.url)
  const now = new Date()
  const today = dISO(now)
  const marketParam = String(url.searchParams.get('market') || 'all').toLowerCase()
  const fromQ = url.searchParams.get('from') || ''
  const toQ = url.searchParams.get('to') || ''
  let start: string, end: string
  if (DATE_RE.test(fromQ) && DATE_RE.test(toQ) && fromQ <= toQ) {
    start = fromQ; end = toQ > today ? today : toQ
    if (start > end) start = end
  } else {
    const days = Math.min(90, Math.max(1, Number(url.searchParams.get('days')) || 7))
    start = dISO(addDays(now, -(days - 1))); end = today
  }

  try {
    const settings = await getLaborSettings(marketParam === 'all' ? 'default' : marketParam)
    const weekStart = ((settings as any).week_start === 'monday' ? 'monday' : 'sunday') as 'sunday' | 'monday'
    const week = currentWorkweek(now, weekStart)

    // ── TEAM-TODAY SUMMARY (?summary=1) — added 2026-09-14, the tab-by-tab walk ─────────────────
    // The collapsed "Team today" strip (components/LaborStrip, mounted on Today in Ops and the
    // Scheduler) reads exactly four numbers plus the per-person table: who is clocked in, who is
    // scheduled, hours worked, payroll so far, and OT/no-show flags. Every one of those comes from
    // HOMEBASE ALONE — shifts, timecards, and computeLaborKpis over them.
    //
    // It was getting them from the full response. That means every load of /plan — the busiest
    // page in the app, eight people on it all day — paged every Breezeway task and every Guesty
    // reservation in the window, walked the listings table, and ran the whole labor-economics
    // engine, to fill a bar that starts COLLAPSED. Worse, the strip re-ran it on a five-minute
    // timer with no visibility check, so a phone in a pocket kept paying for it.
    //
    // This branch answers the strip from the three Homebase reads it actually consumes and returns
    // before any of that starts. It is deliberately a separate early return rather than a flag
    // threaded through the body below: the full response keeps exactly the shape it had, so the
    // labor board, the briefs and the reports cannot be affected by a change made for a strip.
    if (url.searchParams.get('summary') === '1') {
      // The strip sits on /plan and /schedule for every viewer on a five-minute timer; three
      // Homebase reads per viewer per tick is the same answer fetched N times. Shared for 2 minutes.
      const [dayShifts, tcAudit, weekShifts] = await cachedStripReads(start, end, week.start, week.end)
      const timecards = tcAudit.cards
      const kpis = computeLaborKpis({
        start, end, shifts: dayShifts, timecards, weekShifts,
        cleansCompleted: null, occupiedNights: null,
        todayISO: now.toISOString(),
        otWeeklyHours: Number(settings.ot_weekly_hours) || 40,
        weekStartDate: week.start,
      } as any)
      const tcToday = timecards.filter(t => t.date === today)
      const shToday = (dayShifts as any[]).filter(s => s.date === today)
      const sumBody = {
        ok: true, summary: true, market: marketParam, week: { ...week, weekStart }, settings,
        payrollComplete: tcAudit.complete,
        payrollFailedWeeks: tcAudit.failedWeeks || [],
        people: kpis.people, flags: kpis.flags,
        today: (start <= today && today <= end) ? {
          date: today,
          clockedInNow: Array.from(new Set(tcToday.filter(t => t.open).map(t => t.name))),
          hoursSoFar: round2(tcToday.reduce((a, t) => a + (t.hours ?? 0), 0)),
          payrollSoFar: round2(tcToday.reduce((a, t) => a + (t.laborCost ?? 0), 0)),
          scheduledPayroll: round2(shToday.filter((s: any) => !s.open).reduce((a: number, s: any) => a + (s.scheduledCost ?? 0), 0)),
        } : null,
      }
      // Same money gate as the full response — the amounts leave the payload on the server.
      return NextResponse.json(showMoney ? { ...sumBody, moneyHidden: false } : { ...redactMoney(sumBody), moneyHidden: true })
    }

    const sb = supabaseAdmin()
    // Same rule as the ops board: vendor-cleaned buildings (operator-editable in /users -> Ops presets)
    // live in the vendor bucket, not inside their geographic market's numbers.
    const presets = await getOpsPresets()
    const VENDOR_RE = vendorRegex(presets.vendorBuildings)   // each clean and checkout is read by its own day (inHouseSince)

    // ONE audited pull. This route used to fetch timecards twice — unaudited here, audited
    // inside the engine — and the two could disagree: a Homebase week failing for one call and
    // not the other put a green "payroll is complete" banner over short numbers. The audit now
    // rides with the cards and is surfaced at the top level of the response.
    const [dayShiftsAll, tcAudit, weekShiftsAll, listingPage] = await Promise.all([
      shiftsForRange(start, end),
      getTimecardsAudited(start, end),
      shiftsForRange(week.start, week.end),
      pageAll((a, b) => sb.from('guesty_listings')
        .select('id,nickname,title,building,address_city').order('id').range(a, b)),
    ])
    const listingRows = listingPage.rows
    const timecardsAll = tcAudit.cards

    const lmap: Record<string, { market: string; name: string; vendor: boolean; vendorUntil: string | null }> = {}
    for (const l of listingRows) {
      const name = l.nickname || l.title || 'Unit'
      const vendor = VENDOR_RE.test(String(l.building || '')) || VENDOR_RE.test(String(name))
      lmap[String(l.id)] = { market: vendor ? 'vendor' : marketOf(l.building, l.address_city, name).toLowerCase(), name, vendor, vendorUntil: inHouseSince(presets.vendorBuildings, String(l.building || '') + ' ' + name) }
    }
    const vendorOnDay = (listingId: any, day: string) => { const li = lmap[String(listingId)]; return !!li && (li.vendor || (!!li.vendorUntil && day < li.vendorUntil)) }
    const marketFilter = (listingId: any, day: string) =>
      marketParam === 'all' || ((vendorOnDay(listingId, day) ? 'vendor' : lmap[String(listingId)]?.market) === marketParam)

    // ---- Tasks in window ---------------------------------------------------
    // Widened a day each side then filtered by ET day (labor audit 2026-09-21): finished_at is a
    // timestamptz and the raw bounds are UTC, so anything closed after 8pm on `end` was dropped
    // and the previous evening's work rode in. Same fix the engine had since 2026-09-01.
    const qStart = dISO(new Date(new Date(start + 'T12:00:00Z').getTime() - 864e5))
    const qEnd = dISO(new Date(new Date(end + 'T12:00:00Z').getTime() + 864e5))
    const taskPage = await pageAll((a, b) => sb.from('breezeway_tasks_sync')
      .select('id,name,type_department,assignee_name,assignees,finished_by_name,reference_property_id,finished_at,rate_paid,total_minutes')
      .gte('finished_at', qStart).lte('finished_at', qEnd + 'T23:59:59')
      .order('id').range(a, b))
    const taskRowsAll = taskPage.rows
      .filter(t => { const d = etDay(t.finished_at); return !!d && d >= start && d <= end })
    const taskRows = taskRowsAll.filter(t => marketFilter(t.reference_property_id, etDay(t.finished_at)))

    // ONE CLASSIFIER (labor audit 2026-09-21): this route had its own regex, so its task counts
    // disagreed with the engine's on strips, hyphenated names and "limpieza de salida". `kindOfTask`
    // is the engine's rule; 'clean' here means a departure clean and nothing else.
    const classify = (t: any): 'clean' | 'inspection' | 'maintenance' | 'other' => {
      const k = kindOfTask(t)
      return k === 'clean' || k === 'inspection' || k === 'maintenance' ? k : 'other'
    }
    // Canonicalize Breezeway doer names to the Homebase roster. Fuzzy full-name
    // match first; then the unique-first-name fallback (last-name drift between
    // systems). Everything downstream keys on the Homebase spelling.
    const rosterNames: string[] = []
    for (const t of timecardsAll) if (t.name && rosterNames.indexOf(t.name) < 0) rosterNames.push(t.name)
    for (const s of weekShiftsAll as any[]) if (s.name && rosterNames.indexOf(s.name) < 0) rosterNames.push(s.name)
    const aliasCache: Record<string, string | null> = {}
    const doer = (t: any): string | null => {
      const raw = t.assignee_name || t.finished_by_name || null
      if (!raw) return null
      if (!(raw in aliasCache)) aliasCache[raw] = nameMatchesRoster(String(raw), rosterNames)
      return aliasCache[raw] || String(raw)
    }
    // EVERYONE ON THE TASK (lib/crew-share, Jon 12-15): with shareCredit on, a task with several assignees is in each
    // one's task list and market count. Off = the single doer above. Money attribution stays on the single doer.
    const shareCredit = readMultiAssign(await getSetting<any>(MULTI_ASSIGN_KEY, null).catch(() => null)).shareCredit
    const doers = (t: any): string[] => {
      const one = doer(t)
      if (!shareCredit) return one ? [one] : []
      const listed = (Array.isArray(t.assignees) ? t.assignees : []).map((a: any) => String((a && typeof a === 'object' ? a.name : a) || '').trim()).filter(Boolean)
      const out: string[] = []
      for (const raw of listed) { if (!(raw in aliasCache)) aliasCache[raw] = nameMatchesRoster(raw, rosterNames); const n = aliasCache[raw] || raw; if (out.indexOf(n) < 0) out.push(n) }
      return out.length ? out : (one ? [one] : [])
    }

    // ---- Market scoping for PEOPLE (Jon 2026-08-07) ------------------------
    // Homebase is one location with no market concept. A person belongs to the
    // market where their Breezeway work actually happened this window (majority
    // of their tasks, ALL markets considered). Payroll, hours, OT and rosters
    // then parse out by market tab instead of showing the whole company everywhere.
    const personMarketCount: Record<string, Record<string, number>> = {}
    for (const t of taskRowsAll) for (const d0 of doers(t)) {
      const li0 = lmap[String(t.reference_property_id)]
      if (!li0) continue
      personMarketCount[d0] = personMarketCount[d0] || {}
      personMarketCount[d0][li0.market] = (personMarketCount[d0][li0.market] || 0) + 1
    }
    // The STAFF RECORD WINS (Jon 2026-08-08: "the user setting should apply that for labor").
    // /users -> Staffing is where a human decides someone's area; majority-of-tasks is only the
    // fallback for people nobody has classified yet. Without this the settings page would look
    // authoritative while the board quietly ignored it.
    const staffIdx = await staffByName().catch(() => ({} as Record<string, any>))
    // BREEZEWAY NEVER DECIDES A PERSON'S MARKET (feedback-labor-truth-source; labor audit
    // 2026-09-21). The majority-of-tasks fallback below was the last place it still did, so a
    // person with no Staffing area moved between tabs with their week's assignments. Now: the
    // Staffing area or nothing — the engine names the unplaced in `unassignedMarket`.
    const marketOfPerson = (name: string): string | null => {
      const rec = resolveStaff(name, staffIdx)
      if (rec?.area) return String(rec.area).toLowerCase()
      return null
    }
    void personMarketCount
    const inMarket = (name: string) => marketParam === 'all' || marketOfPerson(name) === marketParam
    const timecards = marketParam === 'all' ? timecardsAll : timecardsAll.filter(t => inMarket(t.name))
    const dayShifts = marketParam === 'all' ? dayShiftsAll : dayShiftsAll.filter((s: any) => s.name && inMarket(s.name))
    const weekShifts = marketParam === 'all' ? weekShiftsAll : weekShiftsAll.filter((s: any) => s.name && inMarket(s.name))

    // COST PER CLEAN IS DEPARTURE CLEANS ONLY (Jon, 2026-08-08).
    // classify() calls anything in the housekeeping DEPARTMENT a "clean", which swept in common-area
    // and building work — checked against the live month: 22 "clean common areas", 22 "17WEST pool
    // and fitness center", 22 "trash pickup / takeout", 19 "Eden office cleaning", plus exterior and
    // linen-refresh jobs. Counting those as cleans inflated the denominator and made every clean
    // look cheaper than it is. A departure clean is the turnover the guest fee pays for, and it is
    // named for itself in Breezeway ("Departure Clean Checklist", incl. same-day-turn and long-stay
    // variants), so it is matched by name rather than by department.
    const isDepartureClean = (t: any) => kindOfTask(t) === 'clean'
    const tasks = { clean: 0, inspection: 0, maintenance: 0, other: 0, total: 0 }
    const cleanTasks: any[] = []
    let hkNonDeparture = 0
    for (const t of taskRows) {
      const c = classify(t)
      ;(tasks as any)[c]++; tasks.total++
      if (c === 'clean') {
        if (isDepartureClean(t)) cleanTasks.push(t)
        else hkNonDeparture++
      }
    }
    // tasks.clean now means DEPARTURE cleans; the rest of the housekeeping work is kept separately
    // so nothing is lost — it is real work, just not a turnover.
    tasks.clean = cleanTasks.length

    // ---- Checkouts + cleaning fees ----------------------------------------
    const resPage = await pageAll((a, b) => sb.from('guesty_reservations')
      .select('id,listing_id,check_out,status,cleaning:raw->money->>fareCleaning,grossFare:raw->money->>fareAccommodationAdjusted,channelFee:raw->money->>hostServiceFee')
      .gte('check_out', start).lte('check_out', end)
      .not('status', 'in', '("canceled","cancelled","declined")')
      .order('id').range(a, b))
    const resRows = resPage.rows
      .filter(r => marketFilter(r.listing_id, String(r.check_out).slice(0, 10)))
    // A read that ran out of pages is reported, never passed off as the whole window.
    const shortReads = [listingPage.truncated && 'listings', taskPage.truncated && 'tasks', resPage.truncated && 'reservations'].filter(Boolean) as string[]
    if (shortReads.length) console.error('[labor/kpi] paged read hit its page limit:', shortReads.join(', '), start, end)

    // NET of the channel's cut — the exact formula lib/labor-econ.ts uses, so every fee this
    // route reports (today strip, per-person revenue, attribution) sits on the same base as the
    // engine's margins instead of quietly running on gross.
    const netFee = (r: any): number | null => {
      const feeGross = num(r.cleaning)
      if (feeGross == null) return null
      if (feeGross <= 0) return feeGross
      const chFee = Math.max(0, num(r.channelFee) ?? 0)
      const payoutBase = (num(r.grossFare) ?? 0) + feeGross
      return payoutBase > 0 && chFee > 0
        ? round2(Math.max(0, feeGross - chFee * (feeGross / payoutBase)))
        : feeGross
    }

    // ---- Attribution join --------------------------------------------------
    const usedTask = new Set<string>()
    type Attr = { fee: number | null; assignee: string | null; checkOut: string; vendor: boolean }
    const attributions: Attr[] = []
    for (const r of resRows) {
      const co = String(r.check_out).slice(0, 10)
      const coNext = dISO(addDays(new Date(co + 'T12:00:00Z'), 1))
      const match = cleanTasks.find(t =>
        !usedTask.has(String(t.id)) &&
        String(t.reference_property_id) === String(r.listing_id) &&
        [co, coNext].includes(String(t.finished_at).slice(0, 10))
      )
      if (match) usedTask.add(String(match.id))
      attributions.push({ fee: netFee(r), assignee: match ? doer(match) : null, checkOut: co, vendor: vendorOnDay(r.listing_id, co) })
    }

    const totalFees = round2(attributions.reduce((a, x) => a + (x.fee ?? 0), 0))
    // In-house vs vendor cleaning revenue — in-house margins are what we manage.
    const inhouseFees = round2(attributions.filter(x => !x.vendor).reduce((a, x) => a + (x.fee ?? 0), 0))
    const vendorFees = round2(totalFees - inhouseFees)
    // ---- Per-cleaner + person task detail ---------------------------------
    const personNames = new Set<string>()
    taskRows.forEach(t => { for (const d of doers(t)) personNames.add(d) })
    timecards.forEach(t => personNames.add(t.name))

    const personTasks: Record<string, any[]> = {}
    for (const name of Array.from(personNames)) {
      const mine = taskRows.filter(t => doers(t).some(d => nameMatches(d, name)))
      if (mine.length) personTasks[name] = mine
        .sort((a, b) => String(a.finished_at).localeCompare(String(b.finished_at)))
        .map(t => ({
          date: String(t.finished_at).slice(0, 10),
          unit: lmap[String(t.reference_property_id)]?.name || String(t.reference_property_id || 'Unknown'),
          task: t.name || t.type_department || 'Task',
          kind: kindOfTask(t),   // the shared classifier: 'clean' means a departure clean, nothing else
          minutes: num(t.total_minutes),
          pay: num(t.rate_paid),
        }))
    }

    // (The old per-cleaner ranking and reconciliation objects lived here. They were a second
    // attribution engine with its own matching window and their own cost basis — the People tab
    // now reads the shared engine only, so a page can no longer show two answers.)

    // ---- Reconciliation ----------------------------------------------------
    // ---- Homebase hours/OT (workweek-aligned) ------------------------------
    const kpis = computeLaborKpis({
      start, end, shifts: dayShifts, timecards, weekShifts,
      cleansCompleted: tasks.clean || null, occupiedNights: null,
      todayISO: now.toISOString(),
      otWeeklyHours: Number(settings.ot_weekly_hours) || 40,
      weekStartDate: week.start,
    } as any)

    // ---- Payroll vs revenue ------------------------------------------------
    // The revenue side comes from the SHARED ENGINE — net of channel cut, Expedia back-fill
    // included — so this headline strip, the crew table and the Department P&L all sit on one
    // base. The legacy attribution above still feeds the today strip and per-person tiles
    // (now netted too), but the money the strip leads with is the engine's.
    const econ = await laborEconomics({ from: start, to: end, market: marketParam })
    // FILLED SHIFTS ONLY. An unfilled open shift is priced by Homebase but nobody works it —
    // counting it inflated the scheduled denominator, so actual always read under budget.
    // computeLaborKpis has always filtered these; this line did not, and the market tabs
    // (which drop nameless shifts) disagreed with the all tab as a result.
    const scheduledCost = round2(dayShifts.filter((s: any) => !s.open).reduce((a, s: any) => a + (s.scheduledCost ?? 0), 0))
    const payrollTotal = kpis.totalLaborCost ?? 0
    const engineInhouse = econ.cleaningRevenue ?? inhouseFees
    const engineVendor = econ.cleaningRevenueVendor ?? vendorFees
    const laborPct = engineInhouse > 0 && payrollTotal > 0 ? round2((payrollTotal / engineInhouse) * 100) : null
    const band = laborPct == null ? 'no_data'
      : laborPct <= Number(settings.pct_good) ? 'on_target'
      : laborPct <= Number(settings.pct_bad) ? 'watch' : 'over'
    const payroll = {
      actual: payrollTotal,
      scheduled: scheduledCost,
      revenue: round2(engineInhouse + engineVendor),
      revenueInhouse: engineInhouse,
      revenueVendor: engineVendor,
      laborPct, band,
      // Percentage reads of the same three comparisons, for the money-hidden view.
      scheduledVsActualPct: pctOf(payrollTotal, scheduledCost),   // 100% = spent exactly what was scheduled
      vendorMixPct: pctOf(engineVendor, engineInhouse + engineVendor), // share of cleaning revenue on vendor-cleaned units
      goalPct: Number(settings.pct_good),
      note: 'payroll = Homebase timecard costs; labor % measured against in-house cleaning revenue, net of the channel cut (vendor-cleaned units excluded)',
    }

    // ---- Today (in-day decisions) -----------------------------------------
    const tcToday = timecards.filter(t => t.date === today)
    const shToday = dayShifts.filter((s: any) => s.date === today)
    const todayBlock = (start <= today && today <= end) ? {
      date: today,
      clockedInNow: Array.from(new Set(tcToday.filter(t => t.open).map(t => t.name))),
      hoursSoFar: round2(tcToday.reduce((a, t) => a + (t.hours ?? 0), 0)),
      payrollSoFar: round2(tcToday.reduce((a, t) => a + (t.laborCost ?? 0), 0)),
      scheduledPayroll: round2(shToday.filter((s: any) => !s.open).reduce((a: number, s: any) => a + (s.scheduledCost ?? 0), 0)),
      cleaningRevenueToday: round2(attributions.filter(x => x.checkOut === today).reduce((a, x) => a + (x.fee ?? 0), 0)),
      tasksDoneToday: taskRows.filter(t => String(t.finished_at).slice(0, 10) === today).length,
      laborPct: pctOf(
        round2(tcToday.reduce((a, t) => a + (t.laborCost ?? 0), 0)),
        round2(attributions.filter(x => x.checkOut === today).reduce((a, x) => a + (x.fee ?? 0), 0))),
      vsScheduledPct: pctOf(
        round2(tcToday.reduce((a, t) => a + (t.laborCost ?? 0), 0)),
        round2(shToday.filter((s: any) => !s.open).reduce((a: number, s: any) => a + (s.scheduledCost ?? 0), 0))),
    } : null

    // ---- Department economics — ONE engine, shared with the briefs ---------
    //
    // Jon, 2026-08-12: "Housekeeping is just housekeepers. Yoslenis is a supervisor and shouldn't
    // be counted in the margin targets — that should be its own separate category."
    //
    // Crews now come from the declared roster (lib/crew), not from majority-of-tasks: Ethan Tucker
    // logged 27 housekeeping tasks in August and is still a maintenance tech; Yoslenis logged 42
    // and supervises. Under the old vote their wages sat inside the cost per clean and inside the
    // housekeeping margin. Billable is the charge entered on the Breezeway task — the cost field —
    // never rate x hours. All of it lives in lib/labor-econ.ts so this board, the morning brief and
    // the Monday email cannot drift apart.
    const dep = (k: string) => econ.departments.filter(d => d.key === k)[0]
    const hkD = dep('housekeeping'), supD = dep('supervision')
    const mtD = dep('maintenance'), inspD = dep('inspection'), othD = dep('other')
    const deptPayrollTotal = econ.payroll
    // Maintenance time ON TASK from Breezeway (what was worked) stays separate from clocked
    // Homebase hours (what it cost) — the gap between them is the utilisation number.
    const mtNames = mtD.names
    const mtTaskMinutes = taskRows
      .filter(t => /maint|repair|fix|hvac|plumb|electric|pest/.test(`${t.type_department || ''} ${t.name || ''}`.toLowerCase()))
      .filter(t => doers(t).some(d0 => mtNames.some(p => nameMatches(d0, p))))
      .reduce((a, t) => a + Math.min(num(t.total_minutes) ?? 0, 480), 0) // cap runaway timers at 8h
    const departments = {
      housekeeping: {
        people: hkD.people, hours: hkD.hours, payroll: hkD.payroll,
        cleanerPayroll: hkD.payroll,          // housekeepers only, by construction now
        supervisorPayroll: supD.payroll,      // reported here for context, NOT inside the margin
        supervisors: supD.names,
        revenue: hkD.cleaningRevenue,
        vendorRevenue: econ.cleaningRevenueVendor,
        margin: hkD.margin,
        departureCleans: hkD.cleans,
        costPerClean: econ.costPerClean,          // housekeeper wages ÷ housekeeper cleans
        hoursPerClean: econ.hoursPerClean,        // the same denominator, in time
        costPerCleanByMarket: econ.costPerCleanByMarket,
        hoursPerCleanByMarket: econ.hoursPerCleanByMarket,
        buckets: econ.buckets,                    // Miami / Broward / Vendor-cleaned
        feePerClean: hkD.cleans ? round2(hkD.cleaningRevenue / hkD.cleans) : null,
        otherHkTasks: hkNonDeparture,
        laborPct: hkD.cleaningRevenue > 0 && hkD.payroll > 0 ? round2((hkD.payroll / hkD.cleaningRevenue) * 100) : null,
        marginPct: hkD.marginPct,
        payrollSharePct: pctOf(hkD.payroll, deptPayrollTotal),
        basis: hkD.basis,
      },
      // OVERHEAD, MEASURED HONESTLY. Supervisors don't turn units and don't bill work out, so
      // there is no margin to compute against cleaning. What pays for them is the management fee
      // on the stays they keep standards on, so that is what sits beside their payroll.
      supervision: {
        people: supD.people, names: supD.names,
        hours: supD.hours, payroll: supD.payroll,
        cleaningRevenue: supD.cleaningRevenue,   // a supervisor who really did a departure clean
        billableRevenue: supD.billableRevenue,
        managementFee: econ.managementFee,
        coveragePct: pctOf(supD.payroll, econ.managementFee),
        payrollSharePct: pctOf(supD.payroll, deptPayrollTotal),
        basis: supD.basis,
      },
      inspection: {
        people: inspD.people, hours: inspD.hours, payroll: inspD.payroll,
        inspections: tasks.inspection,
        costPerInspection: tasks.inspection && inspD.payroll ? round2(inspD.payroll / tasks.inspection) : null,
        payrollSharePct: pctOf(inspD.payroll, deptPayrollTotal),
        basis: inspD.basis,
      },
      //   hours   = time ON MAINTENANCE TASKS, from Breezeway. What was worked.
      //   payroll = what Homebase actually paid those people. What it cost.
      //   billable = the charge entered on the task. What the work earned.
      maintenance: {
        people: mtD.people, names: mtNames,
        hours: round2(mtTaskMinutes / 60),
        payroll: mtD.payroll,
        clockedHours: mtD.hours,
        source: { hours: 'breezeway', payroll: 'homebase', billable: 'breezeway cost field' },
        tasksCompleted: tasks.maintenance,
        teamNames: mtNames,
        taskHours: round2(mtTaskMinutes / 60),
        utilizationPct: mtD.hours > 0 ? round2((mtTaskMinutes / 60 / mtD.hours) * 100) : null,
        // No cost-per-clean here by design (Jon, 2026-08-12). Maintenance is judged on what it
        // billed plus any real departure clean it turned, against its wages.
        revenue: round2(mtD.cleaningRevenue + mtD.billableRevenue),
        billableRevenue: mtD.billableRevenue,
        billableTasks: mtD.billableTasks,
        tasksNoCharge: mtD.tasksNoCharge,
        materials: mtD.materials,
        cleaningRevenue: mtD.cleaningRevenue,
        margin: mtD.margin,
        billableMargin: mtD.margin,
        billableCoveragePct: pctOf(mtD.billableRevenue, mtD.payroll),
        payrollSharePct: pctOf(mtD.payroll, deptPayrollTotal),
        basis: mtD.basis,
      },
      other: {
        people: othD.people, names: othD.names, hours: othD.hours, payroll: othD.payroll,
        cleaningRevenue: othD.cleaningRevenue, billableRevenue: othD.billableRevenue,
        margin: othD.margin, payrollSharePct: pctOf(othD.payroll, deptPayrollTotal),
        basis: othD.basis,
      },
    }

    // Team week from Homebase — names and shift times only (no dollars), for the planner.
    const wsByDay: Record<string, { name: string; role: string | null; start: string | null; end: string | null }[]> = {}
    for (const s of weekShifts as any[]) {
      if (s.open || !s.name) continue
      wsByDay[s.date] = wsByDay[s.date] || []
      wsByDay[s.date].push({ name: s.name, role: (s as any).role ?? null, start: s.startAt ?? null, end: s.endAt ?? null })
    }
    const weekSchedule = Object.keys(wsByDay).sort().map(date => ({
      date,
      people: wsByDay[date].sort((a, b) => String(a.start).localeCompare(String(b.start))),
    }))

    const body = {
      ok: true, market: marketParam, week: { ...week, weekStart }, departments, weekSchedule,
      ...(shortReads.length ? { partial: true } : {}),
      // PAYROLL COMPLETENESS, from the same pull the numbers came from. When any Homebase week
      // failed, every dollar on the page is a floor, not a total — the UI must say so.
      payrollComplete: tcAudit.complete && (econ as any)?.payrollAudit?.complete !== false,
      payrollFailedWeeks: Array.from(new Set([...(tcAudit.failedWeeks || []), ...(((econ as any)?.payrollAudit?.failedWeeks) || [])])),
      ...kpis, tasks, payroll, today: todayBlock,
      // ONE hours-per-turn (labor audit 2026-09-21): computeLaborKpis divides EVERY crew's hours by
      // the clean count (3.05h) while the HK card says 2.4h. The engine's HK-wage figure is the KPI.
      hoursPerClean: econ.hoursPerClean,
      hoursPerCleanHkOnly: econ.kpi?.housekeeping?.hoursPerCleanHkOnly ?? null,
      hoursPerCleanEveryCrewsHours: kpis.hoursPerClean,
      cleansCompleted: econ.kpi?.housekeeping?.cleans ?? kpis.cleansCompleted,
      // The three housekeeping categories and the layer stack, straight off the shared engine.
      buckets: econ.buckets,
      // Our crew's work inside vendor-managed buildings + the per-building invoice check.
      vendorWork: econ.vendorWork,
      feeAudit: econ.feeAudit,
      personTasks, settings,
      // The same P&L the briefs print, per person and per crew, so nothing has to be re-derived
      // on the client and no two screens can disagree.
      econ,
    }
    // The percentages above were computed for everyone; only the amounts are gated. `moneyHidden`
    // tells the panel to render the percentage layout — it is a rendering hint, not the control:
    // the dollars are already gone from `body` by the time it is set.
    return NextResponse.json(showMoney ? { ...body, moneyHidden: false } : { ...redactMoney(body), moneyHidden: true })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: e?.message || String(e) })
  }
}
