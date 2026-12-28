// LABOR REPORT — one computation, two consumers (Jon, 2026-08-10).
//
//   "Send daily labor report to me every morning from the day before. It should be stand alone,
//    flag anything that's off, should be detailed, easy to read and have a live labor dashboard I
//    can click into at anytime... sort by date, week, month etc. Auto updates. For billables look
//    back 45 days and refreshes because updates can be made."
//
// The morning email and the /labor/dashboard page both call this, so an email can never disagree
// with the screen it links to. Everything here is computed for an arbitrary window; "yesterday" is
// just a one-day window.
//
// THE RULES THIS OBEYS, all learned the hard way on the other boards:
//   1. CLEANS ARE COUNTED FROM CHECKOUTS, not from closed Breezeway tasks. Newer staff do not
//      always close a task; a guest leaving is proof the unit needed cleaning. The closed-task
//      count is carried alongside so the compliance gap is visible rather than hidden.
//   2. COST PER CLEAN USES DEPARTURE CLEANS ONLY and HOUSEKEEPING WAGES ONLY. Common-area sweeps,
//      pool, trash and linen runs are housekeeping work but they are not turns, and maintenance
//      techs are not cleaners — mixing either in halves or doubles the number.
//   3. BILLABLE IS THE COST ENTERED ON THE BREEZEWAY TASK. Nothing derived (Jon, 2026-08-10:
//      "this needs to be actual cost in the Breezeway task"). An earlier version priced it as
//      logged-hours x the $40 owner rate, which read $4,312 for August against $2,345 actually
//      entered — the estimate was nearly double, because only 51 of 315 maintenance tasks carry a
//      billing entry and the time logged on them is often a single minute. The entered amount is
//      what the owner is actually charged, so it is the only number worth reporting.
//   4. BILLABLES ARE RE-READ OVER A ROLLING 45 DAYS. Billing detail gets edited after the fact, so
//      a number frozen on the day it was earned goes stale. BILLABLE_LOOKBACK_DAYS is that window.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getTimecardsAudited, type Timecard } from './homebase-labor'
import { getShifts, nameMatches, type Shift } from './homebase'
import { getLaborSettings, type LaborSettings } from './labor-settings'
import { computeYesterdayLabor, type YesterdayLabor } from './labor-daily'
import { billingRange } from './billing'
import { isDepartureCleanName } from './breezeway'
import { pageRows } from './db-page'
import { isLiveStay } from './stay-status'
import { marketOf } from './segments'
import { getOpsPresets } from './app-settings'
import { vendorRegex, inHouseSince } from './ops-presets'
import { laborEconomics } from './labor-econ'
import { getCrew } from './crew'

export const BILLABLE_LOOKBACK_DAYS = 45

const TZ = 'America/New_York'
const str = (v: any) => (v == null ? '' : String(v))
const r1 = (n: number) => Math.round(n * 10) / 10
const r2 = (n: number) => Math.round(n * 100) / 100
export const ymdET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)
export const shiftDay = (s: string, n: number) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ymdET(d) }
const daysBetween = (a: string, b: string) => Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / 86400000)

export type Dept = 'housekeeping' | 'supervision' | 'maintenance' | 'inspection' | 'other'
const DEPTS: Dept[] = ['housekeeping', 'supervision', 'maintenance', 'inspection', 'other']

/** Department from the Homebase role text alone — the LAST resort. The roster decides first (see
 *  deptOfPerson below). Kept exported because older callers still import it. */
export function deptOfRole(role: any): Dept {
  const s = String(role || '').toLowerCase()
  if (/maint|tech|repair|handy/.test(s)) return 'maintenance'
  if (/supervis|lead|manager/.test(s)) return 'supervision'
  if (/inspect|audit|quality/.test(s)) return 'inspection'
  if (/clean|housekeep|turn/.test(s)) return 'housekeeping'
  return 'other'
}
/** THE ROSTER DECIDES (labor audit 2026-09-21): this report classified payroll by Homebase role
 *  text and had no supervisor bucket, so "Housekeeping Supervisor" landed in housekeeping and the
 *  HK payroll tile disagreed with the margin printed beside it. Same lib/crew chain as the engine:
 *  staff record → Crew & roles override → declared → role text. */
function deptOfPerson(crew: Awaited<ReturnType<typeof getCrew>> | null, name: string, role: any): Dept {
  if (crew) {
    const d = crew.deptOf(name, role == null ? null : String(role))
    if (d === 'housekeeping' || d === 'supervision' || d === 'maintenance' || d === 'inspection') return d
    if (d === 'ccs') return 'other'
    return 'other'
  }
  return deptOfRole(role)
}
/** Task kind, used for the work mix and for pricing billable labor. */
export function kindOfTask(t: any): 'departure' | 'otherClean' | 'inspection' | 'maintenance' | 'other' {
  const dep = String(t.department || '').toLowerCase()
  const nm = String(t.name || '')
  const both = dep + ' ' + nm.toLowerCase()
  if (/inspect|audit|quality/.test(both)) return 'inspection'
  if (/maint|repair|handy/.test(dep)) return 'maintenance'
  if (isDepartureCleanName(nm)) return 'departure'
  if (/clean|housekeep|turn/.test(both)) return 'otherClean'
  return 'other'
}

/** Homebase rejects wide date ranges, so anything long is pulled in ≤28-day chunks and stitched. */
export async function timecardsRange(from: string, to: string): Promise<Timecard[]> {
  return (await timecardsRangeAudited(from, to)).cards
}
/**
 * Chunked pull WITH the audit carried through. The old version swallowed a failed chunk in a bare
 * catch — up to 28 days of payroll silently missing, and the report printed totals and margins as
 * fact. Now every missing span is named, and builders can refuse to print money over a hole.
 */
export async function timecardsRangeAudited(from: string, to: string): Promise<{ cards: Timecard[]; failedSpans: string[]; complete: boolean }> {
  const cards: Timecard[] = []
  const failedSpans: string[] = []
  let cur = from
  while (cur <= to) {
    const end = daysBetween(cur, to) > 27 ? shiftDay(cur, 27) : to
    try {
      const a = await getTimecardsAudited(cur, end)
      cards.push(...a.cards)
      failedSpans.push(...a.failedWeeks)
    } catch { failedSpans.push(cur + '..' + end) }
    cur = shiftDay(end, 1)
  }
  return { cards, failedSpans, complete: failedSpans.length === 0 }
}

export type PersonRow = {
  name: string; role: string | null; dept: Dept
  hours: number; overtime: number; payroll: number; days: number
  cleans: number                  // departure cleans they closed in Breezeway
  tasks: number                   // every task they closed
  taskHours: number               // time logged on those tasks
  coveragePct: number | null      // task time as a share of clocked time
  costPerClean: number | null
}

export type Flag = {
  level: 'red' | 'amber'
  kind: string
  title: string
  detail: string
  people?: string[]
}

export type LaborReport = {
  from: string; to: string; days: number
  label: string
  generatedAt: string

  // payroll, split by the department the wage is charged to
  totals: { hours: number; overtime: number; payroll: number; people: number }
  /** false when any Homebase span failed — every payroll figure is then a floor, not a total. */
  payrollComplete: boolean
  payrollFailedSpans: string[]
  byDept: Record<Dept, { hours: number; payroll: number; people: number }>

  // the work that got done
  checkouts: number              // in-house checkouts = cleans owed
  vendorCheckouts: number
  departureClosed: number        // departure cleans closed in Breezeway
  mix: Record<string, { tasks: number; hours: number; materials: number }>

  // the money
  cleaningRevenue: number
  // True when the headline economics above came from lib/labor-econ (net fees, credited
  // departure cleans). False = the engine call failed and the old checkout arithmetic filled in.
  engineBasis?: boolean
  /** The HK payroll the margin and cost per clean above were computed from (engine when
   *  engineBasis, salary-aware) — the tile must print THIS, not the role-text bucket. */
  hkPayroll: number
  hkHours: number
  /** Departure cleans the engine counted — the real denominator when engineBasis is true. */
  engineCleans: number | null
  /** Turns a supervisor or technician covered, and what those turns billed. */
  coveredByOtherCrews: { cleans: number; fees: number } | null
  costPerClean: number | null
  hoursPerClean: number | null
  feePerClean: number | null
  cleaningMargin: number | null
  cleaningMarginPct: number | null
  laborPctOfRevenue: number | null
  band: 'on_target' | 'watch' | 'over' | 'no_data'

  // billables, re-read over a rolling window because they get edited after the fact
  billable: {
    from: string; to: string; days: number
    billed: number            // MEASURED: what was entered against the tasks in Breezeway
    tasks: number             // billable-department tasks in the window
    tasksWithBilling: number  // how many of them actually carry an amount
    tasksMissingDetail: number
    hours: number             // time logged on them, for context only — never priced
    maintenancePayroll: number
    margin: number
  }

  people: PersonRow[]
  yesterday: YesterdayLabor | null   // schedule-based flags, only for short windows
  flags: Flag[]
  settings: LaborSettings
}

export async function buildLaborReport(from: string, to: string): Promise<LaborReport> {
  const db = supabaseAdmin()
  const days = daysBetween(from, to) + 1
  const settings = await getLaborSettings('default')

  // ---- payroll ----------------------------------------------------------------
  const tcA = await timecardsRangeAudited(from, to)
  const timecards = tcA.cards

  // ---- the work, from the billing pull so line items come with it -------------
  const tasks = (await billingRange(from, to)).tasks.filter((t: any) => {
    const d = str(t.finishedAt || t.scheduledDate).slice(0, 10)
    return !!d && d >= from && d <= to
  })

  // ---- checkouts = cleans owed ------------------------------------------------
  const presets = await getOpsPresets()
  const VEN = vendorRegex(presets.vendorBuildings)   // each checkout below is read by its own day (inHouseSince)
  // .limit(2000) never returned more than PostgREST's 1000 (see lib/db-page): every listing past
  // the cap silently lost its market and its vendor flag, which moved checkouts between markets.
  const { rows: lRows } = await pageRows<any>((a, b) => db
    .from('guesty_listings').select('id,nickname,title,building,address_city').order('id').range(a, b), 6)
  const lmap: Record<string, { name: string; vendor: boolean; vendorUntil: string | null; market: string }> = {}
  for (const l of ((lRows || []) as any[])) {
    const nm = l.nickname || l.title || String(l.id)
    lmap[String(l.id)] = {
      name: nm,
      vendor: VEN.test(str(l.building)) || VEN.test(nm),
      vendorUntil: inHouseSince(presets.vendorBuildings, str(l.building) + ' ' + nm),
      market: String(marketOf(l.building, l.address_city, nm) || 'Miami'),
    }
  }
  const { rows: rRows } = await pageRows<any>((a, b) => db.from('guesty_reservations')
    .select('id,listing_id,check_out,status,cleaning:raw->money->>fareCleaning')
    .gte('check_out', from).lte('check_out', to).order('id').range(a, b), 12)
  let checkouts = 0, vendorCheckouts = 0, cleaningRevenue = 0
  for (const r of ((rRows || []) as any[])) {
    if (!isLiveStay(r.status)) continue
    const li = lmap[String(r.listing_id)]
    if (li && (li.vendor || (li.vendorUntil && str(r.check_out).slice(0, 10) < li.vendorUntil))) { vendorCheckouts++; continue }
    checkouts++
    const fee = Number(r.cleaning)
    if (Number.isFinite(fee)) cleaningRevenue += fee
  }

  // ---- work mix ---------------------------------------------------------------
  const ownerItems = (t: any) => ((t.items || []) as any[])
    .reduce((a, i) => a + (String(i.bill_to || 'owner') === 'guest' ? 0 : (Number(i.amount) || 0)), 0)
  const mix: LaborReport['mix'] = {}
  for (const k of ['departure', 'otherClean', 'inspection', 'maintenance', 'other']) mix[k] = { tasks: 0, hours: 0, materials: 0 }
  for (const t of tasks as any[]) {
    const e = mix[kindOfTask(t)]
    e.tasks += 1
    e.hours += (Number(t.actualMinutes) || 0) / 60
    e.materials += ownerItems(t)
  }
  for (const k of Object.keys(mix)) { mix[k].hours = r1(mix[k].hours); mix[k].materials = r2(mix[k].materials) }
  const departureClosed = mix.departure.tasks

  // ---- payroll by department --------------------------------------------------
  const byDept = {} as LaborReport['byDept']
  for (const d of DEPTS) byDept[d] = { hours: 0, payroll: 0, people: 0 }
  const seenByDept: Record<Dept, Set<string>> = {
    housekeeping: new Set(), supervision: new Set(), maintenance: new Set(), inspection: new Set(), other: new Set(),
  }
  const crewMap = await getCrew().catch(() => null)
  for (const t of timecards) {
    const d = deptOfPerson(crewMap, t.name, t.role)
    byDept[d].hours += t.hours ?? 0
    byDept[d].payroll += t.laborCost ?? 0
    if (t.name) seenByDept[d].add(t.name)
  }
  for (const d of DEPTS) { byDept[d].hours = r1(byDept[d].hours); byDept[d].payroll = r2(byDept[d].payroll); byDept[d].people = seenByDept[d].size }

  const totals = {
    hours: r1(timecards.reduce((a, t) => a + (t.hours ?? 0), 0)),
    overtime: r1(timecards.reduce((a, t) => a + (t.overtimeHours ?? 0), 0)),
    payroll: r2(timecards.reduce((a, t) => a + (t.laborCost ?? 0), 0)),
    people: new Set(timecards.map(t => t.name).filter(Boolean)).size,
  }

  // ---- per person -------------------------------------------------------------
  const nameOfAny = (v: any): string => {
    if (!v) return ''
    if (typeof v === 'string') return v
    if (typeof v === 'object') return str(v.name || v.full_name || [v.first_name, v.last_name].filter(Boolean).join(' '))
    return ''
  }
  const doersOf = (t: any): string[] => Array.from(new Set(
    ([] as any[]).concat(Array.isArray(t.assignees) ? t.assignees : []).concat([t.finishedBy])
      .map(nameOfAny).filter(Boolean)))
  // WHO GETS THE CLEAN — exactly one person, the way lib/labor-econ decides it. Crediting every
  // name on the task counted a two-person turn twice, and counted it a third time when somebody
  // else closed it, so a per-person cost per clean came out at half the real figure. Task HOURS
  // still go to everyone who touched it: they all really were there.
  // The list, in order, of everyone who could own this clean. The caller walks it and credits the
  // FIRST one who is on payroll — taking a[0] blindly handed the turn to whoever happened to be
  // listed first, and dropped it entirely when that was an outside cleaner with no timecard, which
  // is worse than the double-count it was meant to fix.
  const cleanDoerCandidates = (t: any): string[] => ([] as any[])
    .concat(Array.isArray(t.assignees) ? t.assignees : [])
    .concat([t.assignee_name, t.finishedBy])
    .map(nameOfAny).filter(Boolean)

  const byName: Record<string, PersonRow> = {}
  for (const t of timecards) {
    const n = str(t.name); if (!n) continue
    const row = byName[n] = byName[n] || {
      name: n, role: (t.role as any) ?? null, dept: deptOfRole(t.role),
      hours: 0, overtime: 0, payroll: 0, days: 0,
      cleans: 0, tasks: 0, taskHours: 0, coveragePct: null, costPerClean: null,
    }
    row.hours += t.hours ?? 0
    row.overtime += t.overtimeHours ?? 0
    row.payroll += t.laborCost ?? 0
    row.days += 1
    if (!row.role && t.role) { row.role = t.role as any; row.dept = deptOfRole(t.role) }
  }
  // TASKS and HOURS credit everyone who touched the job — Jon, 2026-08-08: "sometimes HK is not
  // assigned to a clean in Breezeway but it's closed by another team member" — they really were all
  // there. CLEANS credit exactly one person, or a two-name turn counted twice and every per-person
  // cost per clean came out at half the real figure.
  for (const t of tasks as any[]) {
    const kind = kindOfTask(t)
    const mins = Number(t.actualMinutes) || 0
    for (const d of doersOf(t)) {
      const hit = Object.keys(byName).find(n => nameMatches(d, n))
      if (!hit) continue
      byName[hit].tasks += 1
      byName[hit].taskHours += mins / 60
    }
    if (kind === 'departure') {
      let credited = false
      for (const who of cleanDoerCandidates(t)) {
        const hit = Object.keys(byName).find(n => nameMatches(who, n))
        if (!hit) continue
        byName[hit].cleans += 1
        credited = true
        break                       // ONE credit per turn, whoever it lands on
      }
      void credited
    }
  }
  const people = Object.values(byName).map(p => ({
    ...p,
    hours: r1(p.hours), overtime: r1(p.overtime), payroll: r2(p.payroll), taskHours: r1(p.taskHours),
    coveragePct: p.hours > 0 ? Math.round((p.taskHours / p.hours) * 100) : null,
    costPerClean: p.cleans > 0 && p.payroll > 0 ? r2(p.payroll / p.cleans) : null,
  })).sort((a, b) => b.payroll - a.payroll)

  // ---- the cleaning money — THE ENGINE'S NUMBERS (Jon, 2026-08-21: "make sure that on all
  // interfaces everything is pulling the same level of data"). This page used to divide
  // housekeeping payroll by CHECKOUTS and total GROSS fees — a third definition of cost per
  // clean that quietly disagreed with the Labor board and every brief. The headline economics
  // now come from lib/labor-econ (net fees, credited departure cleans, housekeepers only); the
  // per-person day detail below stays local because it is punches and tasks, not economics.
  // If the engine call fails the old arithmetic fills in, flagged by engineBasis=false.
  let hkPayroll = byDept.housekeeping.payroll
  let hkHours = byDept.housekeeping.hours
  let costPerClean = checkouts > 0 && hkPayroll > 0 ? r2(hkPayroll / checkouts) : null
  let hoursPerClean = checkouts > 0 && hkHours > 0 ? r1(hkHours / checkouts) : null
  let feePerClean = checkouts > 0 && cleaningRevenue > 0 ? r2(cleaningRevenue / checkouts) : null
  let engineBasis = false
  // The engine counts CLEANS; the fallback counts CHECKOUTS. They are different numbers and the
  // screen used to label whichever one it got as "÷ checkouts", so the caption described the
  // arithmetic the page was not doing. Both travel now, and so does which one is in force.
  let engineCleans: number | null = null
  let coveredByOtherCrews: { cleans: number; fees: number } | null = null
  try {
    const eco = await laborEconomics({ from, to, market: 'all' })
    const H = eco.kpi.housekeeping
    cleaningRevenue = r2(H.revenue)
    hkPayroll = r2(H.payroll)
    hkHours = r1(Number(H.hours) || hkHours)
    costPerClean = H.costPerClean
    hoursPerClean = H.hoursPerClean
    feePerClean = H.revPerClean
    engineCleans = H.cleans
    coveredByOtherCrews = H.coveredByOtherCrews || null
    engineBasis = true
  } catch { /* fall back to the local arithmetic rather than sink the page */ }
  const cleaningMargin = hkPayroll > 0 ? r2(cleaningRevenue - hkPayroll) : null
  const cleaningMarginPct = (cleaningMargin != null && cleaningRevenue > 0)
    ? Math.round((cleaningMargin / cleaningRevenue) * 1000) / 10 : null
  const laborPctOfRevenue = (cleaningRevenue > 0 && hkPayroll > 0)
    ? Math.round((hkPayroll / cleaningRevenue) * 1000) / 10 : null
  const band: LaborReport['band'] = laborPctOfRevenue == null ? 'no_data'
    : laborPctOfRevenue <= Number(settings.pct_good) ? 'on_target'
    : laborPctOfRevenue <= Number(settings.pct_bad) ? 'watch' : 'over'

  // ---- billables over the rolling lookback ------------------------------------
  // Deliberately NOT the report window. Owner billing detail is edited days after the work, so a
  // one-day slice of it is always wrong and always low. Re-read every time, so a correction made
  // this morning to a task from five weeks ago shows up this morning.
  const bFrom = shiftDay(to, -(BILLABLE_LOOKBACK_DAYS - 1))
  let billable = {
    from: bFrom, to, days: BILLABLE_LOOKBACK_DAYS,
    billed: 0, tasks: 0, tasksWithBilling: 0, tasksMissingDetail: 0,
    hours: 0, maintenancePayroll: 0, margin: 0,
  }
  try {
    const look = await billingRange(bFrom, to)
    const lookTasks = look.tasks.filter((t: any) => {
      const d = str(t.finishedAt || t.scheduledDate).slice(0, 10)
      return !!d && d >= bFrom && d <= to
    })
    const billableTasks = lookTasks.filter((t: any) => {
      const k = kindOfTask(t); return k === 'maintenance' || k === 'inspection'
    })
    const bCards = await timecardsRange(bFrom, to)
    // billedAmount is what the owner is actually invoiced (rate + owner line items, overrides and
    // exclusions applied — lib/billing.ts). Summing line items alone missed every rate-priced job.
    const billedOf = (t: any) => (Number(t.billedAmount) || 0)
    const billed = billableTasks.reduce((a: number, t: any) => a + billedOf(t), 0)
    billable = {
      from: bFrom, to, days: BILLABLE_LOOKBACK_DAYS,
      billed: r2(billed),
      tasks: billableTasks.length,
      tasksWithBilling: billableTasks.filter((t: any) => billedOf(t) > 0).length,
      tasksMissingDetail: lookTasks.filter((t: any) => !t.hasDetail).length,
      hours: r1(billableTasks.reduce((a: number, t: any) => a + (Number(t.actualMinutes) || 0), 0) / 60),
      maintenancePayroll: r2(bCards.filter(t => deptOfPerson(crewMap, t.name, t.role) === 'maintenance').reduce((a, t) => a + (t.laborCost ?? 0), 0)),
      margin: 0,
    }
    billable.margin = r2(billable.billed - billable.maintenancePayroll)
  } catch { /* billables absent rather than the whole report failing */ }

  // ---- schedule-based flags (short windows only — getShifts is one call per day) ----
  let yesterday: YesterdayLabor | null = null
  if (days <= 7) {
    try {
      const shifts: Shift[] = []
      for (let i = 0; i < days; i++) {
        try { shifts.push(...await getShifts(shiftDay(from, i), TZ)) } catch { /* skip that day */ }
      }
      yesterday = computeYesterdayLabor(to, shifts, timecards, settings, TZ)
    } catch { /* flags degrade, numbers stand */ }
  }

  // ---- WHAT LOOKS OFF ---------------------------------------------------------
  // Ordered by how much money or trust is at stake, not by how easy it is to compute. Every flag
  // names the people involved, because "3 people did X" is a statistic and a list is a task.
  const flags: Flag[] = []
  if (!tcA.complete) flags.push({
    level: 'red', kind: 'payroll_incomplete',
    title: 'Homebase did not return every week — payroll here is a floor, not a total',
    detail: 'Missing: ' + tcA.failedSpans.join(', '),
  } as any)
  if (yesterday) {
    if (yesterday.noShows.length) flags.push({
      level: 'red', kind: 'no_show',
      title: yesterday.noShows.length + ' scheduled ' + (yesterday.noShows.length === 1 ? 'shift' : 'shifts') + ' with no clock-in',
      detail: 'Scheduled in Homebase but never clocked in. Either the work did not happen or it happened off the clock.',
      people: yesterday.noShows.map(n => n.name + ' (' + n.shiftStart + ')'),
    })
    if (yesterday.missedClockOuts.length) flags.push({
      level: 'red', kind: 'open_shift',
      title: yesterday.missedClockOuts.length + ' never clocked out',
      detail: 'Clocked in and no clock-out on the card. For a day that has already ended this is always a missed punch, not someone still working — and until it is corrected their hours and cost are understated, so every figure on this report is low.',
      people: yesterday.missedClockOuts,
    })
    if (yesterday.overSchedule.length) flags.push({
      level: 'amber', kind: 'over_schedule',
      title: yesterday.overSchedule.length + ' went over scheduled hours',
      detail: 'Worked materially longer than the shift they were given.',
      people: yesterday.overSchedule.map(o => o.name + ' +' + o.overByHours + 'h (' + o.scheduledHours + 'h scheduled, ' + o.actualHours + 'h worked)'),
    })
    if (yesterday.lateClockIns.length) flags.push({
      level: 'amber', kind: 'late',
      title: yesterday.lateClockIns.length + ' clocked in late',
      detail: 'Past the ' + settings.grace_min + '-minute grace window.',
      people: yesterday.lateClockIns.map(l => l.name + ' ' + l.minutesLate + ' min (shift ' + l.shiftStart + ', in ' + l.clockIn + ')'),
    })
  }
  if (totals.overtime > 0) flags.push({
    level: totals.overtime >= 8 ? 'red' : 'amber', kind: 'overtime',
    title: r1(totals.overtime) + ' hours of overtime',
    detail: 'Overtime is the most expensive hour we buy. Worth checking whether the schedule or a no-show caused it.',
    people: people.filter(p => p.overtime > 0).map(p => p.name + ' +' + p.overtime + 'h'),
  })
  // Cleaners with no timecard: either a vendor (fine) or a name mismatch between the two systems
  // (not fine — their hours are missing and every cost-per-clean here is too low).
  const clockedNames = new Set(timecards.map(t => str(t.name)).filter(Boolean))
  const noCard: string[] = []
  for (const t of tasks as any[]) {
    if (kindOfTask(t) !== 'departure') continue
    for (const d of doersOf(t)) {
      if (Array.from(clockedNames).some(n => nameMatches(d, n))) continue
      if (!noCard.includes(d)) noCard.push(d)
    }
  }
  if (noCard.length) flags.push({
    level: 'amber', kind: 'no_timecard',
    title: noCard.length + ' cleaned with no Homebase timecard',
    detail: 'Either an outside contractor (correct, no payroll of ours) or a name that does not match between Homebase and Breezeway — in which case their hours are missing and the cost per clean below is too low.',
    people: noCard.slice(0, 12),
  })
  if (checkouts > 0 && departureClosed < checkouts) flags.push({
    level: (checkouts - departureClosed) / checkouts > 0.25 ? 'red' : 'amber', kind: 'unclosed',
    title: (checkouts - departureClosed) + ' turns never closed in Breezeway',
    detail: departureClosed + ' departure cleans were closed against ' + checkouts + ' in-house checkouts. The cleans happened — a guest left — but the paperwork did not, so task-based reporting understates the work.',
  })
  if (band === 'over') flags.push({
    level: 'red', kind: 'labor_pct',
    title: 'Labor at ' + laborPctOfRevenue + '% of cleaning revenue',
    detail: 'Over the ' + settings.pct_bad + '% ceiling (goal is ' + settings.pct_good + '% or less). Housekeeping wages only, against guest cleaning fees.',
  })
  else if (band === 'watch') flags.push({
    level: 'amber', kind: 'labor_pct',
    title: 'Labor at ' + laborPctOfRevenue + '% of cleaning revenue',
    detail: 'Above the ' + settings.pct_good + '% goal but under the ' + settings.pct_bad + '% ceiling.',
  })
  // Someone clocked a full day and closed nothing at all.
  const idle = people.filter(p => p.hours >= 4 && p.tasks === 0 && p.dept !== 'other')
  if (idle.length) flags.push({
    level: 'amber', kind: 'no_tasks',
    title: idle.length + ' clocked 4h+ with no task closed',
    detail: 'They may have been on work that lives outside Breezeway, or their tasks are being closed under someone else’s name.',
    people: idle.map(p => p.name + ' ' + p.hours + 'h'),
  })
  const unbilled = billable.tasks - billable.tasksWithBilling
  if (unbilled > 0) flags.push({
    level: unbilled > billable.tasksWithBilling ? 'red' : 'amber', kind: 'unbilled',
    title: unbilled + ' billable tasks carry no cost',
    detail: 'Of ' + billable.tasks + ' maintenance and inspection tasks in the last ' + BILLABLE_LOOKBACK_DAYS
      + ' days, only ' + billable.tasksWithBilling + ' have an amount entered in Breezeway. The rest bill the owner nothing, '
      + 'which is the single biggest reason the maintenance margin reads negative.'
      + (billable.tasksMissingDetail ? ' ' + billable.tasksMissingDetail + ' of them have not had their billing detail pulled from Breezeway yet.' : ''),
  })
  flags.sort((a, b) => (a.level === b.level ? 0 : a.level === 'red' ? -1 : 1))

  const label = days === 1
    ? new Date(from + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: TZ })
    : new Date(from + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: TZ })
      + ' – ' + new Date(to + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: TZ })

  return {
    from, to, days, label, generatedAt: new Date().toISOString(),
    totals, byDept,
    checkouts, vendorCheckouts, departureClosed, mix, engineCleans, coveredByOtherCrews,
    cleaningRevenue: r2(cleaningRevenue),
    engineBasis, hkPayroll: r2(hkPayroll), hkHours: r1(hkHours),
    costPerClean, hoursPerClean, feePerClean, cleaningMargin, cleaningMarginPct,
    laborPctOfRevenue, band,
    billable, people, yesterday, flags, settings,
    payrollComplete: tcA.complete, payrollFailedSpans: tcA.failedSpans,
  }
}
