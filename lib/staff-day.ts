// DAILY STAFF REPORT — loader and send (rules: lib/staff-day-rules.ts). One email to Jon at 6:55 PM ET from the
// mailbox in app_settings staff_day_email (Jon's own Gmail, like the onboarding emails), and the overtime rows the
// intraday Slack check (lib/hk-kpi) uses.
//
// SAFE BY DEFAULT: app_settings staff_day_email is null → off → nothing is sent. Recipients and the sending mailbox
// live in that setting only, never in code. An HR or payroll-provider address is refused outright (Jon's rule).
// The dry run (admin, /api/staff-day-email) renders the same email and never sends.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting, setSetting } from './app-settings'
import { getShifts, nameMatches } from './homebase'
import { getTimecardsAudited, computeLaborKpis } from './homebase-labor'
import { getLaborSettings } from './labor-settings'
import { endOfDay, noCleans, otherStaff, displayNames, type PersonDay, type StaffDay } from './hk-kpi-people'
import { hygiene, overtimeWatch, staffEmail, inEmailSlot, type HygTask, type OtRow } from './staff-day-rules'
import { etMinutes } from './hk-kpi-rules'
import { kindOfTask } from './labor-econ'
import { etStartMs } from './bulletin-today'

export const STAFF_DAY_KEY = 'staff_day_email'
const SENT_KEY = 'staff_day_email_sent'
const TZ = 'America/New_York'
const str = (x: any) => (x == null ? '' : String(x))
const ymd = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(ms))
const addDays = (day: string, n: number) => ymd(Date.parse(day + 'T12:00:00Z') + n * 86400000)
// Never HR or the payroll provider (Jon 12-10: the work-activity reports never go to HR).
const NEVER_TO = /monarch|(^|[._-])hr@|^hr[._-]|human.?resources|benefits|payroll/i

export type StaffDaySettings = { enabled: boolean; from: string | null; to: string[] }
export async function staffDaySettings(): Promise<StaffDaySettings> {
  const s = await getSetting<any>(STAFF_DAY_KEY, null).catch(() => null)
  const email = (x: any) => typeof x === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim()) && !NEVER_TO.test(x.trim()) ? x.trim() : null
  const to = (Array.isArray(s?.to) ? s.to : []).map(email).filter(Boolean).slice(0, 5) as string[]
  return { enabled: s?.enabled === true && to.length > 0 && !!email(s?.from), from: email(s?.from), to }
}

/** The workweek as /api/labor/kpi counts it (labor_settings.week_start, Sunday by default). */
function workweek(day: string, weekStart: 'sunday' | 'monday') {
  const dow = new Date(day + 'T12:00:00Z').getUTCDay()
  const off = weekStart === 'sunday' ? dow : (dow + 6) % 7
  return { start: addDays(day, -off), end: addDays(day, 6 - off) }
}

/** Homebase week to date and projected week hours per person (the same computeLaborKpis the labor page runs). */
export async function overtimeRows(nowMs = Date.now()): Promise<{ rows: OtRow[]; limit: number }> {
  const day = ymd(nowMs)
  const settings: any = await getLaborSettings('default')
  const limit = Number(settings.ot_weekly_hours) || 40
  const week = workweek(day, settings.week_start === 'monday' ? 'monday' : 'sunday')
  const dates: string[] = []
  for (let d = week.start; d <= week.end; d = addDays(d, 1)) dates.push(d)
  const shifts = (await Promise.all(dates.map(async d => (await getShifts(d, TZ).catch(() => [])).map(x => ({ ...x, date: d }))))).flat()
  const tc = await getTimecardsAudited(week.start, day)
  const k: any = computeLaborKpis({ start: day, end: day, shifts: shifts.filter(s => s.date === day), timecards: tc.cards, weekShifts: shifts, otWeeklyHours: limit, weekStartDate: week.start, cleansCompleted: null, occupiedNights: null, todayISO: new Date(nowMs).toISOString() } as any)
  const { hiddenPeople } = await import('./hk-kpi')
  const { visibleNames } = await import('./briefs/field-run-rules')
  const hidden = await hiddenPeople()
  const rows: OtRow[] = ((k?.people || []) as any[]).filter(p => !hidden.length || visibleNames([str(p.name)], hidden).length).map(p => ({ name: str(p.name), weekToDateHours: Number(p.weekToDateHours) || 0, projectedWeekHours: Number(p.projectedWeekHours) || 0, overtimeRisk: !!p.overtimeRisk }))
  return { rows, limit }
}

/** Today's Breezeway tasks for the checks: closed today, plus still-open ones scheduled in the last 14 days. */
async function hygieneTasks(day: string): Promise<HygTask[]> {
  const db = supabaseAdmin()
  const cols = 'id,name,type_department,status,scheduled_date,started_at,finished_at,total_minutes,assignee_name,assignees,finished_by_name,reference_property_id,creator:raw->created_by->>name'
  const [a, b, l] = await Promise.all([
    Promise.resolve(db.from('breezeway_tasks_sync').select(cols).gte('finished_at', addDays(day, -1)).lte('finished_at', addDays(day, 1) + 'T23:59:59').order('id', { ascending: true }).limit(3000)).then(r => (r.data || []) as any[], () => [] as any[]),
    Promise.resolve(db.from('breezeway_tasks_sync').select(cols).is('finished_at', null).gte('scheduled_date', addDays(day, -14)).lte('scheduled_date', day).order('id', { ascending: true }).limit(3000)).then(r => (r.data || []) as any[], () => [] as any[]),
    Promise.resolve(db.from('guesty_listings').select('id,nickname,title').limit(1000)).then(r => (r.data || []) as any[], () => [] as any[]),
  ])
  const unit: Record<string, string> = {}
  for (const x of l) unit[str(x.id)] = str(x.nickname || x.title)
  const seen = new Set<string>()
  return [...a, ...b].filter(t => !seen.has(str(t.id)) && (seen.add(str(t.id)), !/^(deleted|cancel)/i.test(str(t.status)))).map(t => {
    const listed = (Array.isArray(t.assignees) ? t.assignees : []).map((x: any) => str(x && typeof x === 'object' ? x.name : x).trim()).filter(Boolean)
    const ms = (v: any) => (v ? Date.parse(v) : NaN)
    return { id: str(t.id), unit: unit[str(t.reference_property_id)] || 'a unit', title: str(t.name), dept: str(t.type_department), status: str(t.status), scheduledDate: str(t.scheduled_date).slice(0, 10),
      startedAt: Number.isFinite(ms(t.started_at)) ? ms(t.started_at) : null, finishedAt: Number.isFinite(ms(t.finished_at)) ? ms(t.finished_at) : null,
      minutes: t.total_minutes == null ? null : Number(t.total_minutes), assignee: listed[0] || str(t.assignee_name), finishedBy: str(t.finished_by_name), createdBy: str(t.creator), kind: kindOfTask(t) }
  })
}

/** Everything the email says, from live data. */
export async function staffDayReport(nowMs = Date.now()) {
  const { peopleByMarket, personThresholds, hkSettings } = await import('./hk-kpi')
  const day = ymd(nowMs)
  const [pp, s, ot, tasks, cards] = await Promise.all([peopleByMarket(nowMs), hkSettings(), overtimeRows(nowMs).catch(() => ({ rows: [] as OtRow[], limit: 40 })), hygieneTasks(day),
    // first clock-in of the day, for the early clock-in check (names and times only; wages never leave homebase-labor)
    import('./homebase-labor').then(m => m.getTimecards(day, day)).then(cs => cs.map(c => ({ name: c.name, clockIn: c.clockIn })), () => [] as { name: string; clockIn: string | null }[])])
  const dayStart = etStartMs(day)
  const clockInOf = (n: string) => { const t = cards.filter(c => c.clockIn && nameMatches(c.name, n)).map(c => Date.parse(String(c.clockIn))).filter(Number.isFinite).sort((a, b) => a - b); return t.length ? t[0] : null }
  const pt = personThresholds(s)
  const everyone: { name: string; market: string; dept: string; p: PersonDay | StaffDay; maint: boolean }[] = []
  for (const m of ['Miami', 'Broward'] as const) {
    for (const p of pp.cleaners[m]) everyone.push({ name: p.name, market: m, dept: 'housekeeping', p, maint: false })
    for (const p of pp.staff[m]) everyone.push({ name: p.name, market: m, dept: p.dept.split(' ')[0] || 'other', p, maint: /maint/i.test(p.dept) })
  }
  for (const u of pp.unplaced) everyone.push({ name: u.name, market: 'market not set', dept: u.dept.split(' ')[0] || 'other', p: u, maint: /maint/i.test(u.dept) })
  const first = displayNames(everyone.map(e => e.name))
  const firstOf = (n: string) => { const hit = everyone.find(e => nameMatches(e.name, n)); return hit ? first[hit.name] : (str(n).trim().split(/\s+/)[0] || 'Someone') }
  // CLOCKED WITH NO TASKS = people with hours and ZERO Breezeway tasks today (Hazel 12-13). Partial untracked time is
  // already in each person's own line, and for cleaners it is mostly unstarted timers.
  const noTask = everyone.filter(e => !e.maint && !(e.p as StaffDay).outside && e.p.tasks.length === 0 && e.p.clockedH > 0)
    .map(e => ({ first: first[e.name], market: e.market, dept: e.dept, minutes: e.p.clockedH * 60, clockedH: e.p.clockedH }))
  const overtime = overtimeWatch(ot.rows, ot.limit).map(r => ({ ...r, first: firstOf(r.name) }))
  const checks = everyone.map(e => ({ first: first[e.name], flags: hygiene(e.name, tasks, day, nowMs, nameMatches, { clockInMs: clockInOf(e.name), dayStartMs: dayStart }) }))
  const markets = (['Miami', 'Broward'] as const).map(m => ({ market: m === 'Broward' ? 'Broward (with North)' : m, cleaners: [...endOfDay(day, pp.cleaners[m], pt), ...noCleans(day, pp.cleaners[m].filter(p => p.tasks.length > 0))].map(i => i.en), staff: otherStaff(day, pp.staff[m]).map(i => i.en) }))
  // Someone already in "Clocked with no tasks" (which says "market not set") is not listed twice (Hazel 12-13).
  const unplaced = pp.unplaced.filter(u => u.tasks.length > 0).map(u => ({ first: first[u.name], dept: u.dept.split(' ')[0] || 'other', clockedH: u.clockedH, tasks: u.tasks.length }))
  const mail = staffEmail({ day, markets, noTask, overtime, checks, unplaced, notes: ['Work logged only in Slack is not checked yet.'] })
  return { day, ...mail, counts: { people: everyone.length, overtime: overtime.length, flagged: checks.filter(c => c.flags.length).length } }
}

/** Dry run: the email as it would go now, and to whom (masked). Never sends. */
export async function staffDayDryRun(nowMs = Date.now()) {
  const s = await staffDaySettings()
  const r = await staffDayReport(nowMs)
  return { ok: true, dryRun: true, enabled: s.enabled, to: s.to.map(x => x.replace(/^(.).*(@.*)$/, '$1…$2')), subject: r.subject, text: r.text, html: r.html, counts: r.counts }
}

/** The cron pass: inside the 6:55 PM ET slot, on, not yet sent today → send once. */
export async function staffDayPass(nowMs = Date.now()) {
  if (!inEmailSlot(etMinutes(nowMs))) return { ok: true, skipped: 'not 6:55 PM ET' }
  const s = await staffDaySettings()
  if (!s.enabled || !s.from) return { ok: true, skipped: 'off' }
  const day = ymd(nowMs)
  // CLAIM FIRST (Vic 12-13, as PR 309): today's claim is written before anything is sent, so an overlapping or retried
  // run finds it and stops. A failed send leaves the claim ('sending' + the error) and is never retried: a person checks.
  const sent = await getSetting<any>(SENT_KEY, null).catch(() => null)
  if (sent?.day === day) return { ok: true, skipped: sent.state === 'sent' ? 'already sent today' : 'claimed today (sending or failed); not retried' }
  const claim = await setSetting(SENT_KEY, { day, state: 'sending', at: new Date(nowMs).toISOString() }, 'staff-day-report')
  if (!claim.ok) return { ok: false, reason: 'could not claim today; not sent' }
  const again = await getSetting<any>(SENT_KEY, null).catch(() => null)
  if (again?.day !== day || again?.at !== new Date(nowMs).toISOString()) return { ok: true, skipped: 'another run claimed today' }
  const r = await staffDayReport(nowMs)
  const { sendGmail } = await import('./gmail-send')
  const g = await sendGmail({ fromEmail: s.from, to: s.to, subject: r.subject, html: r.html, text: r.text, source: 'staff-day-report' })
  await setSetting(SENT_KEY, g.ok ? { day, state: 'sent', at: new Date().toISOString() } : { day, state: 'sending', failed: true, error: String(g.error || '').slice(0, 160), at: new Date(nowMs).toISOString() }, 'staff-day-report')
  return { ok: g.ok, sent: g.ok, ...(g.ok ? {} : { error: g.error }), reason: g.ok ? `sent to ${s.to.length}` : `send failed: ${str(g.error).slice(0, 120)}` }
}
