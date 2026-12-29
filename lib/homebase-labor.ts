// lib/homebase-labor.ts
// Timecards + labor KPIs on top of lib/homebase.ts.
// Reads HOMEBASE_API_KEY / HOMEBASE_LOCATION_UUID from env (set in Vercel).
//
// Everything is written defensively against field-name drift — run the
// /api/homebase/probe route once and we tighten the pickers to your account's
// actual schema.

import { getLocationUuids, nameMatches, type Shift } from '@/lib/homebase'
import { hbSlot } from './homebase-gate'
import { fetchWithTimeout } from '@/lib/fetch-timeout'
import { unstable_cache } from 'next/cache'
import { calendarWeeks, rowDay, missingSpans } from '@/lib/homebase-weeks'

const BASE = process.env.HOMEBASE_BASE_URL || 'https://app.joinhomebase.com/api/public'
const OT_WEEKLY_HOURS = 40 // FL: overtime is federal FLSA — over 40h/workweek

type Json = any
const pick = (o: Json, ...ks: string[]) => {
  for (const k of ks) if (o?.[k] != null && o[k] !== '') return o[k]
  return null
}

async function hb(path: string): Promise<Json> {
  const key = process.env.HOMEBASE_API_KEY || process.env['Homebase_Secret_id']
  if (!key) throw new Error('Homebase API key not configured (HOMEBASE_API_KEY)')
  // 20s; a timed-out read is retried once, then thrown — a failed week, never a hang.
  // Same two-at-a-time gate as every other Homebase read (lib/homebase-gate). Retries stay with the week loop below.
  const r = await hbSlot(() => fetchWithTimeout(`${BASE}${path}`, {
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/vnd.homebase-v1+json',
    },
    cache: 'no-store',
  }, { label: `Homebase ${path.split('?')[0]}` }))
  if (!r.ok) throw new Error(`Homebase ${r.status} on ${path}`)
  return r.json()
}

// AN UNRECOGNIZED ENVELOPE IS A FAILURE, NOT AN EMPTY WEEK. arr() returning [] used to count as
// a successful fetch: an HTTP 200 whose body we simply did not understand became "zero punches
// this week", got cached for 15 minutes, and printed as complete truth. A bare [] is a real
// empty week; an OBJECT with keys but no array we recognize is the API changing shape under us,
// and the only honest reading is "this week failed".
const arrStrict = (d: Json): Json[] => {
  if (Array.isArray(d)) return d
  for (const k of ['data', 'timecards', 'results', 'shifts']) if (Array.isArray(d?.[k])) return d[k]
  if (d && typeof d === 'object' && Object.keys(d).length) {
    throw new Error('Homebase returned an unrecognized envelope: ' + Object.keys(d).slice(0, 5).join(','))
  }
  return []
}

// WALK EVERY PAGE (Jon, 2026-09-01: "make sure the punches are being collected properly").
// The public API caps one response at ~100 rows and says nothing when it truncates. A busy week
// across the whole roster is well past that, so the un-paginated call was silently dropping
// whatever fell off the first page — the exact failure the week-chunking comment thought it had
// fixed. Chunking narrowed the loss; it could not close it. Stop on a short page.
const PER_PAGE = 100
async function hbAllPages(path: string, cap = 12): Promise<Json[]> {
  const out: Json[] = []
  for (let page = 1; page <= cap; page++) {
    const sep = path.includes('?') ? '&' : '?'
    const batch = arrStrict(await hb(`${path}${sep}page=${page}&per_page=${PER_PAGE}`))
    out.push(...batch)
    if (batch.length < PER_PAGE) return out
    await sleep(120)
  }
  // cap hit with every page full — more data likely exists; better to fail the week loudly than
  // to return a smooth-looking truncation.
  throw new Error(`Homebase pagination cap hit on ${path} (${cap} pages)`)
}

export type Timecard = {
  name: string
  role: string | null
  date: string | null        // YYYY-MM-DD
  clockIn: string | null
  clockOut: string | null
  hours: number | null       // actual worked hours (net of breaks when the API nets them)
  regularHours: number | null
  overtimeHours: number | null
  wageRate: number | null    // $/hr if exposed
  laborCost: number | null   // regular + OT cost if exposed, else rate*hours, else null
  open: boolean              // clocked in, not yet out
  /** `hours` is time elapsed since clock-in on a card that is still running, not a settled figure. */
  hoursSoFar?: boolean
  /** Every Homebase id the card names its person by (user_id, employee_id, employee id/uuid): matched to person_xref.homebase_id. */
  userIds?: string[]
}

// HOMEBASE CAPS ONE TIMECARD RESPONSE, SILENTLY.
//
// A single call for a 30-day range came back with a fraction of the punches: the 30-day board
// reported FEWER hours than the 7-day one, only 7 of 30 people had any payroll at all, and the
// 30-day true-up priced a clean at $25 against a real $70-plus. Nothing errored — the array was
// just short, and every downstream number inherited the hole.
//
// So the range is fetched a week at a time and merged. One punch can only appear once (same
// person, same day, same clock-in), so overlapping edges are harmless.
const WEEK_MS = 7 * 864e5

// A FAILED WEEK MUST BE LOUD, NOT EMPTY.
//
// The old code fetched all weeks in parallel and swallowed every failure into an empty array.
// Under Homebase rate-limiting (429s are routine here) that meant two-thirds of payroll could
// silently vanish and cost per clean printed $24 against a true $75 — a number that was 3x wrong
// and LOOKED completely normal. Jon, 2026-08-17: "I just want this to be so accurate."
//
// So now: weeks fetch SEQUENTIALLY (parallel bursts are what tripped the limiter), each week
// retries 3x with backoff, and a week that still fails is RECORDED in failedWeeks. Callers get
// the audit alongside the cards and must refuse to print payroll-derived numbers when any week
// is missing. A visible gap beats a quiet lie.
export type TimecardAudit = { cards: Timecard[]; weeks: number; failedWeeks: string[]; complete: boolean; missing?: string[]; at?: string }

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

// WEEK-LEVEL MEMO (2026-08-20). The Daily Labor email runs three engine windows (yesterday /
// 30d / 45d) and the morning brief adds more — all over OVERLAPPING Homebase weeks, so the same
// week was being fetched up to six times per morning. That both risked 429s and blew the cron's
// time budget (the true-up silently stopped storing on Aug 18 because the run timed out).
// A week that already ended gets a 15-minute cache; the current week (still accruing punches)
// only 4 minutes, so the Right-now strip never reads stale by more than that.
const weekCache: Map<string, { at: number; page: Json[] }> = new Map()
const weekTtl = (weekEnd: string) => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  return weekEnd < today ? 15 * 60 * 1000 : 4 * 60 * 1000
}

// 429 COOL-DOWN (2026-12-21: Jon's desk Dashboard sat on "Loading…" at 7 AM while the ops-brief cron and the page both
// hit Homebase's rate limit; every week retried 3x with backoff, so one page load waited ~30 s). After a 429 anyone
// asking with { fast: true } (pages a person is waiting on) skips Homebase for 30 s and gets the honest "incomplete"
// answer at once; crons keep the patient retries.
let hbCoolUntil = 0
const is429 = (msg: string) => /\b429\b/.test(msg)

export async function getTimecardsAudited(startDate: string, endDate: string, opts: { fast?: boolean; shared?: boolean; deadlineMs?: number } = {}): Promise<TimecardAudit> {
  if (opts.shared) return sharedAudited(startDate, endDate, opts.deadlineMs ?? 0)
  // EVERY LOCATION. The roster got this fix in August (Jon: "Aljenador is someone I don't see")
  // and the punches never did — on a multi-location account every timecard at locations 2..n was
  // invisible, with `complete: true`. Same rule here now: one paged pull per location, merged.
  const locs = await getLocationUuids()
  const spans: Array<[string, string]> = []
  const s0 = new Date(startDate + 'T12:00:00Z').getTime()
  const e0 = new Date(endDate + 'T12:00:00Z').getTime()
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  for (let a = s0; a <= e0; a += WEEK_MS) {
    const b = Math.min(a + WEEK_MS - 864e5, e0)
    spans.push([iso(a), iso(b)])
  }
  if (!spans.length) spans.push([startDate, endDate])
  const pages: Json[][] = []
  const failedWeeks: string[] = []
  for (const [a, b] of spans) {
    const ck = a + '..' + b
    const hit = weekCache.get(ck)
    if (hit && Date.now() - hit.at < weekTtl(b)) { pages.push(hit.page); continue }
    let got: Json[] | null = null
    let lastErr = ''
    if (opts.fast && Date.now() < hbCoolUntil) { failedWeeks.push(`${a}..${b}`); pages.push([]); continue }
    for (let attempt = 0; attempt < (opts.fast ? 1 : 3) && got == null; attempt++) {
      try {
        const merged: Json[] = []
        for (const loc of locs) merged.push(...await hbAllPages(`/locations/${loc}/timecards?start_date=${a}&end_date=${b}`))
        got = merged
      } catch (e: any) {
        lastErr = String(e?.message || e)
        if (is429(lastErr)) hbCoolUntil = Date.now() + 30_000
        // A config error will not heal itself — do not burn 11s of backoff proving it.
        if (/key not configured/.test(lastErr)) break
        // Back off harder each attempt — 429 means "slow down", so we do. Never after the last try.
        if (attempt < 2) await sleep(800 * (attempt + 1) * (attempt + 1))
      }
    }
    if (got == null && lastErr) console.error('[homebase] week ' + a + '..' + b + ' failed: ' + lastErr)
    if (got == null) { failedWeeks.push(`${a}..${b}`); pages.push([]) }
    else { pages.push(got); weekCache.set(ck, { at: Date.now(), page: got }) }
    await sleep(opts.fast ? 50 : 150)   // breathe between weeks; sequential + spaced is what keeps 429s away
  }
  const cards = mergeTimecards(pages)
  return { cards, weeks: spans.length, failedWeeks, complete: failedWeeks.length === 0 }
}

// SHARED WEEK CACHE (hotfix 2026-12-21, Jon: "I picked seven days and nothing is populating"). The old shared cache was per
// DATE RANGE and only stored a COMPLETE pull. Under Homebase 429s (the 7 AM ops-brief cron, plus the dash and maintenance
// columns asking at once) one failed week blanked the whole range, so "Last 7 days" never filled and every load started
// over. Now the unit of caching is one CALENDAR WEEK (Mon..Sun), shared across instances:
//   - a closed week is kept 60 min, the current week 4 min (edited punches still show within minutes);
//   - one fetch per week per instance at a time (single flight), weeks read one after another, never in a burst;
//   - any range is assembled from its weeks and trimmed to its dates, so 7 days, 30 days and "today" reuse the same pulls;
//   - a week that fails is reported as missing dates, and the weeks that did come back are still shown ("partly read").
// A failed week is never cached, so the next load retries only what is missing. Payroll reports and crons do NOT use this
// path: they keep the patient, uncached-by-range reads above.
// Kept per row: only the fields the card mapper reads (names, dates, punches, paid hours, wage + cost for labor economics).
// The Next data cache is server-only; nothing here goes to a browser.
const slimRow = (t: Json): Json => {
  const nested = (t && (t.employee || t.user)) || null
  const lab = t && t.labor && typeof t.labor === 'object' ? t.labor : null
  const keep = (o: Json, ks: string[]) => { const r: Json = {}; for (const k of ks) if (o?.[k] != null && o[k] !== '') r[k] = o[k]; return r }
  const out = keep(t, ['id', 'user_id', 'employee_id', 'first_name', 'last_name', 'date', 'shift_date', 'clock_in', 'clock_in_at', 'start_at', 'clockIn', 'clock_out', 'clock_out_at', 'end_at', 'clockOut',
    'hours', 'total_hours', 'worked_hours', 'duration_hours', 'regular_hours', 'regularHours', 'overtime_hours', 'overtimeHours', 'wage_rate', 'wage', 'hourly_wage', 'rate',
    'labor_cost', 'estimated_wages', 'total_wages', 'cost', 'role', 'position', 'department'])
  if (nested) out.employee = keep(nested, ['id', 'uuid', 'name', 'full_name', 'first_name', 'last_name'])
  if (lab) out.labor = keep(lab, ['paid_hours', 'regular_hours', 'weekly_overtime', 'daily_overtime', 'double_overtime', 'wage_rate', 'costs'])
  return out
}
const etDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
type WeekRows = { at: string; rows: Json[] }
async function fetchWeekShared(a: string, b: string): Promise<WeekRows> {
  // Cooling after a 429: do not touch Homebase; throwing keeps the miss uncached.
  if (Date.now() < hbCoolUntil) throw new Error('Homebase cooling down after 429')
  const locs = await getLocationUuids()
  let lastErr = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const merged: Json[] = []
      for (const loc of locs) merged.push(...await hbAllPages(`/locations/${loc}/timecards?start_date=${a}&end_date=${b}`))
      return { at: new Date().toISOString(), rows: merged.map(slimRow) }
    } catch (e: any) {
      lastErr = String(e?.message || e)
      if (is429(lastErr)) { hbCoolUntil = Date.now() + 30_000; break }
      if (/key not configured/.test(lastErr)) break
      if (attempt === 0) await sleep(600)
    }
  }
  throw new Error(lastErr || 'Homebase week failed')
}
const weekClosed = unstable_cache(fetchWeekShared, ['hb-week-v2-closed'], { revalidate: 3600, tags: ['homebase-week'] })
const weekOpen = unstable_cache(fetchWeekShared, ['hb-week-v2-open'], { revalidate: 240, tags: ['homebase-week'] })
const weekFlight: Map<string, Promise<WeekRows>> = new Map()
function readWeek(a: string, b: string): Promise<WeekRows> {
  const k = a + '..' + b
  const f = weekFlight.get(k)
  if (f) return f
  const p = (b < etDay(new Date()) ? weekClosed(a, b) : weekOpen(a, b)).finally(() => weekFlight.delete(k))
  weekFlight.set(k, p)
  return p
}
async function sharedAudited(from: string, to: string, deadlineMs: number): Promise<TimecardAudit> {
  const weeks = calendarWeeks(from, to)
  const until = deadlineMs ? Date.now() + deadlineMs : 0
  const pages: Json[][] = []
  const failed: Array<[string, string]> = []
  let oldest = ''
  for (const [a, b] of weeks) {
    const left = until ? until - Date.now() : 0
    // Past the deadline: stop waiting, but the fetch (if started) carries on and fills the cache for the next load.
    if (until && left <= 0) { failed.push([a, b]); readWeek(a, b).catch(() => {}); continue }
    try {
      const w = await (until ? Promise.race([readWeek(a, b), sleep(left).then(() => { throw new Error('deadline') })]) : readWeek(a, b))
      pages.push(w.rows.filter(t => { const d = rowDay(t); return !d || (d >= from && d <= to) }))
      if (!oldest || w.at < oldest) oldest = w.at
    } catch (e: any) {
      const m = String(e?.message || e)
      if (m !== 'deadline' && !/cooling down/.test(m)) console.error('[homebase] shared week ' + a + '..' + b + ' failed: ' + m)
      failed.push([a, b])
    }
  }
  const cards = mergeTimecards(pages)
  const missing = missingSpans(failed, from, to)
  return { cards, weeks: weeks.length, failedWeeks: failed.map(([a, b]) => a + '..' + b), complete: missing.length === 0, missing, at: oldest || undefined }
}

// CLOCKED HOURS FOR A RANGE (desk Dashboard). Built from the shared week cache above. Partial is returned, never blanked:
// `missing` lists the dates Homebase has not given us yet, and the page says so. Only name + hours leave this function.
export type ClockedHours = { at: string; complete: boolean; missing: string[]; cards: { name: string; hours: number | null; userIds: string[] }[] }
export async function getTimecardsCached(from: string, to: string, deadlineMs = 7_000): Promise<ClockedHours> {
  const a = await sharedAudited(from, to, deadlineMs)
  return { at: a.at || new Date().toISOString(), complete: a.complete, missing: a.missing || [], cards: a.cards.map(c => ({ name: c.name, hours: c.hours, userIds: c.userIds || [] })) }
}

// Back-compat: everything that only wants the cards. New code should use getTimecardsAudited and
// honour `complete`.
export async function getTimecards(startDate: string, endDate: string): Promise<Timecard[]> {
  return (await getTimecardsAudited(startDate, endDate)).cards
}

function mergeTimecards(pages: Json[][]): Timecard[] {
  const seen: Record<string, boolean> = {}
  const raw: Json[] = []
  for (const page of pages) {
    for (const t of page) {
      const nested = (t && (t.employee || t.user)) || {}
      // THE ID IS THE IDENTITY. The composite fallback exists only for a payload with no id at
      // all; it must recognize every clock-in spelling the mapper below does, or two punches in
      // one day collapse into one and the second silently vanishes.
      const key = t?.id != null ? 'id:' + String(t.id) : [
        [t?.first_name, t?.last_name].filter(Boolean).join(' ') || nested?.name || nested?.full_name || '',
        t?.date || t?.shift_date || '',
        t?.clock_in || t?.clock_in_at || t?.start_at || t?.clockIn || '',
      ].join('|')
      if (seen[key]) continue
      seen[key] = true
      raw.push(t)
    }
  }
  return raw.map((t: Json): Timecard => {
    const nested = pick(t, 'employee', 'user') || {}
    const name =
      [pick(t, 'first_name'), pick(t, 'last_name')].filter(Boolean).join(' ') ||
      pick(nested, 'name', 'full_name') ||
      [pick(nested, 'first_name'), pick(nested, 'last_name')].filter(Boolean).join(' ') || 'Unknown'
    const clockIn = pick(t, 'clock_in', 'clock_in_at', 'start_at', 'clockIn')
    const clockOut = pick(t, 'clock_out', 'clock_out_at', 'end_at', 'clockOut')
    // Homebase nests the money under labor: costs, wage_rate, paid_hours, OT splits
    const lab: Json = (t.labor && typeof t.labor === 'object') ? t.labor : {}
    let hours = num(pick(lab, 'paid_hours')) ?? num(pick(t, 'hours', 'total_hours', 'worked_hours', 'duration_hours'))
    if (hours == null && clockIn && clockOut)
      hours = round2((new Date(clockOut).getTime() - new Date(clockIn).getTime()) / 36e5)
    // SOMEBODY STILL ON THE CLOCK HAS WORKED HOURS, NOT ZERO.
    //
    // An open punch has no clock_out, so the derivation above cannot fire, and when Homebase sends
    // no paid_hours on an open card `hours` stayed null. Every reducer downstream reads
    // `(t.hours ?? 0)` — so a person who had been on the clock for nine hours contributed nothing
    // to hours-so-far, nothing to payroll-so-far, and, worst of all, could never trip the overtime
    // alert, which filters `hours >= threshold` on exactly these cards. The alarm for "someone is
    // running long" was mathematically incapable of firing.
    //
    // Counting from clock-in to now is the honest reading of an open card: it is what the person
    // has actually worked so far. It can only ever be an underestimate of the finished shift, and
    // it is capped at 16h so a card somebody forgot to close cannot invent a fortune in wages —
    // that case is already surfaced separately as a missed clock-out.
    let openHours = false
    if (hours == null && clockIn && !clockOut) {
      const ms = Date.now() - new Date(clockIn).getTime()
      // ONLY WHILE THE SHIFT COULD STILL BE RUNNING. The old rule ran now−clockIn on every open
      // card regardless of age, so a card someone forgot to close three weeks ago pegged at the
      // 16h cap, was priced at wage × 16, and rode into cost per clean and real invoices as
      // fabricated payroll. Inside 20h it is the honest "worked so far"; past that it is a missed
      // clock-out, which is a flag for a person to fix, never a number.
      if (ms > 0 && ms <= 20 * 36e5) { hours = round2(Math.min(ms / 36e5, 16)); openHours = true }
    }
    const regularHours = num(pick(lab, 'regular_hours')) ?? num(pick(t, 'regular_hours', 'regularHours'))
    const otSum = (num(pick(lab, 'weekly_overtime')) ?? 0) + (num(pick(lab, 'daily_overtime')) ?? 0) + (num(pick(lab, 'double_overtime')) ?? 0)
    const overtimeHours = otSum > 0 ? round2(otSum) : num(pick(t, 'overtime_hours', 'overtimeHours'))
    const wageRate = num(pick(lab, 'wage_rate')) ?? num(pick(t, 'wage_rate', 'wage', 'hourly_wage', 'rate'))
    let laborCost = num(pick(lab, 'costs')) ?? num(pick(t, 'labor_cost', 'estimated_wages', 'total_wages', 'cost'))
    if (laborCost == null && wageRate != null && hours != null) {
      // Price the split when Homebase gave us one — flat wage × total hours paid overtime at
      // straight time, understating every OT card by half the premium.
      const dot = num(pick(lab, 'double_overtime')) ?? 0
      const ot = (num(pick(lab, 'weekly_overtime')) ?? 0) + (num(pick(lab, 'daily_overtime')) ?? 0)
      const reg = Math.max(0, hours - ot - dot)
      laborCost = round2(wageRate * (ot > 0 || dot > 0 ? reg + ot * 1.5 + dot * 2 : hours))
    }
    const userIds = Array.from(new Set([t.user_id, t.employee_id, nested?.id, nested?.uuid].filter(v => v != null && v !== '').map(v => String(v))))
    return {
      name, userIds,
      role: pick(t, 'role', 'position', 'department'),
      date: (pick(t, 'date', 'shift_date') || clockIn || '').slice(0, 10) || null,
      clockIn, clockOut, hours, regularHours, overtimeHours, wageRate, laborCost,
      // True when `hours` is time-so-far on an open card rather than a figure Homebase settled.
      // Anything presenting this as final payroll should say it is still running.
      hoursSoFar: openHours,
      open: !!clockIn && !clockOut,
    }
  })
}

const num = (v: Json): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const round2 = (n: number) => Math.round(n * 100) / 100
const round1 = (n: number) => Math.round(n * 10) / 10

// ---------------------------------------------------------------------------
// KPI computation
// ---------------------------------------------------------------------------

export type PersonLabor = {
  name: string
  scheduledHours: number
  actualHours: number
  varianceHours: number       // actual - scheduled; + = worked past schedule
  overtimeHours: number
  wageRate: number | null      // $/hr from Homebase (highest seen on their cards)
  laborCost: number | null
  weekToDateHours: number
  remainingScheduledThisWeek: number
  projectedWeekHours: number
  overtimeRisk: boolean       // projected ≥ 40h this workweek
  // ON SHIFT RIGHT NOW vs A CARD NOBODY CLOSED — two different problems, and conflating them made
  // the board useless (Jon, 2026-08-10: "can you make sure if clocked out?"). This used to be
  // `myTc.some(t => t.open)` across the WHOLE selected range, so one un-closed card from three
  // weeks ago painted a permanent green "clocked in" badge on someone who was at home. Twelve
  // people read as on shift at once.
  openTimecard: boolean       // an open card that started TODAY — genuinely on the clock now
  missedClockOuts: string[]   // dates of open cards from earlier days — a payroll data problem
  noShow: boolean             // had a shift, no timecard that day
}

export type LaborKpis = {
  range: { start: string; end: string }
  totalScheduledHours: number
  totalActualHours: number
  totalOvertimeHours: number
  totalLaborCost: number | null      // null when no wage data on any card
  costDataCoverage: number           // 0..1 share of timecards carrying cost
  cleansCompleted: number | null
  hoursPerClean: number | null       // housekeeping hours ÷ completed cleans
  laborCostPerOccupiedNight: number | null
  people: PersonLabor[]
  flags: {
    overtimeRisk: string[]
    noShows: { name: string; date: string }[]
    stillClockedIn: string[]         // on the clock RIGHT NOW (open card dated today)
    missedClockOuts: string[]        // open card from an earlier day = missed punch, hours too low
  }
}

const shiftHours = (s: Shift): number =>
  s.startAt && s.endAt
    ? Math.max(0, (new Date(s.endAt).getTime() - new Date(s.startAt).getTime()) / 36e5)
    : 0

/**
 * Aggregate shifts + timecards into per-person and portfolio KPIs.
 * `cleans` and `occupiedNights` come from your existing Supabase data
 * (breezeway_tasks_sync / guesty_reservations) — pass null to skip those KPIs.
 */
export function computeLaborKpis(opts: {
  start: string; end: string
  shifts: (Shift & { date?: string })[]
  timecards: Timecard[]
  weekShifts: (Shift & { date?: string })[]   // rest of the current workweek, for OT projection
  otWeeklyHours?: number
  weekStartDate?: string   // YYYY-MM-DD start of current workweek; wtd/OT projection align to it
  cleansCompleted: number | null
  occupiedNights: number | null
  todayISO: string
}): LaborKpis {
  const { start, end, shifts, timecards, weekShifts, cleansCompleted, occupiedNights, todayISO } = opts
  const OT = opts.otWeeklyHours ?? OT_WEEKLY_HOURS

  const names = new Set<string>()
  shifts.forEach(s => !s.open && names.add(s.name))
  timecards.forEach(t => names.add(t.name))

  const people: PersonLabor[] = Array.from(names).map(name => {
    const mySh = shifts.filter(s => !s.open && nameMatches(s.name, name))
    const myTc = timecards.filter(t => nameMatches(t.name, name))
    const scheduled = round1(mySh.reduce((a, s) => a + shiftHours(s), 0))
    const actual = round1(myTc.reduce((a, t) => a + (t.hours ?? 0), 0))
    const ot = round1(myTc.reduce((a, t) => a + (t.overtimeHours ?? 0), 0))
    const costs = myTc.map(t => t.laborCost).filter((c): c is number => c != null)
    const wtd = opts.weekStartDate
      ? round1(myTc.filter(t => t.date && t.date >= (opts.weekStartDate as string)).reduce((a, t) => a + (t.hours ?? 0), 0))
      : actual
    // COMPARE INSTANTS, NOT STRINGS. Homebase returns a local-offset stamp ("2026-08-26T08:00:00
    // -04:00") and todayISO is UTC ("2026-08-26T14:30:00.000Z"). Comparing those as text is a
    // four-hour wall-clock skew, which quietly mis-sized remaining hours, projected week hours and
    // the overtime risk flag every day around the boundary.
    const nowMs = new Date(todayISO).getTime()
    const remaining = round1(
      weekShifts
        .filter(s => !s.open && nameMatches(s.name, name) && new Date(String(s.startAt)).getTime() > nowMs)
        .reduce((a, s) => a + shiftHours(s), 0)
    )
    const shiftDates = new Set(mySh.map(s => (s.date || String(s.startAt)).slice(0, 10)))
    const tcDates = new Set(myTc.map(t => t.date))
    const missed = Array.from(shiftDates).filter(d => d < todayISO.slice(0, 10) && !tcDates.has(d))
    return {
      name,
      scheduledHours: scheduled,
      actualHours: actual,
      varianceHours: round1(actual - scheduled),
      overtimeHours: ot,
      wageRate: myTc.reduce((a: number | null, t) => (t.wageRate != null && (a == null || t.wageRate > a) ? t.wageRate : a), null as number | null),
      laborCost: costs.length ? round2(costs.reduce((a, c) => a + c, 0)) : null,
      weekToDateHours: wtd,
      remainingScheduledThisWeek: remaining,
      projectedWeekHours: round1(wtd + remaining),
      overtimeRisk: wtd + remaining >= OT,
      openTimecard: myTc.some(t => t.open && t.date === todayISO.slice(0, 10)),
      missedClockOuts: myTc.filter(t => t.open && t.date && t.date < todayISO.slice(0, 10)).map(t => t.date as string).sort(),
      noShow: missed.length > 0,
    }
  }).sort((a, b) => b.actualHours - a.actualHours)

  const withCost = timecards.filter(t => t.laborCost != null)
  const totalCost = withCost.length
    ? round2(withCost.reduce((a, t) => a + (t.laborCost as number), 0))
    : null
  const totalActual = round1(timecards.reduce((a, t) => a + (t.hours ?? 0), 0))

  const cleaningHours = round1(
    timecards
      // A BLANK ROLE IS NOT A CLEANING SHIFT. `!t.role ||` counted every untagged timecard in the
    // company as housekeeping hours — and the Homebase role field is blank for several of the
    // crew — so hours per clean carried supervisors, techs and the office (2026-09-09).
    .filter(t => !!t.role && /clean|housekeep|turn/i.test(t.role))
      .reduce((a, t) => a + (t.hours ?? 0), 0)
  )

  const noShows = people.filter(p => p.noShow).flatMap(p => {
    const myShiftDates = shifts
      .filter(s => !s.open && nameMatches(s.name, p.name))
      .map(s => (s.date || String(s.startAt)).slice(0, 10))
    const myTcDates = new Set(timecards.filter(t => nameMatches(t.name, p.name)).map(t => t.date))
    return myShiftDates
      .filter(d => d < todayISO.slice(0, 10) && !myTcDates.has(d))
      .map(date => ({ name: p.name, date }))
  })

  return {
    range: { start, end },
    totalScheduledHours: round1(shifts.filter(s => !s.open).reduce((a, s) => a + shiftHours(s), 0)),
    totalActualHours: totalActual,
    totalOvertimeHours: round1(timecards.reduce((a, t) => a + (t.overtimeHours ?? 0), 0)),
    totalLaborCost: totalCost,
    costDataCoverage: timecards.length ? round2(withCost.length / timecards.length) : 0,
    cleansCompleted,
    // Guard the NUMERATOR too. If Homebase sends no role on any card, cleaningHours is 0 and this
    // returned a confident "0h a clean" instead of admitting it does not know.
    hoursPerClean: (cleansCompleted || 0) > 0 && cleaningHours > 0 ? round2(cleaningHours / (cleansCompleted as number)) : null,
    laborCostPerOccupiedNight:
      totalCost != null && occupiedNights ? round2(totalCost / occupiedNights) : null,
    people,
    flags: {
      overtimeRisk: people.filter(p => p.overtimeRisk).map(p => p.name),
      noShows,
      // On the clock right now.
      stillClockedIn: people
        .filter(p => p.openTimecard)
        .map(p => p.name),
      // Clocked in on an earlier day and never clocked out. Their hours and cost are understated
      // until someone closes the card, so every figure that includes them is too low.
      missedClockOuts: people
        .filter(p => p.missedClockOuts.length)
        .map(p => p.name + ' (' + p.missedClockOuts.join(', ') + ')'),
    },
  }
}
