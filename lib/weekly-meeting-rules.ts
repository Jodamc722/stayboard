// THE WEEKLY MEETING — the rules (Jon, 2026-12-21: "We need to build a team report I can create every Monday for
// our weekly meeting… review last week's KPIs, bills, pending items… add Uniforms to the topics… flag team members
// that may be working a lot of hours with very few tasks").
//
// The page (components/WeeklyMeeting.tsx) reads last week's numbers from the boards that own them (/api/kpi,
// /api/reviews/kpi, /api/labor/report) and keeps only what no board holds: the bills to go over, the standing
// topics, and the action items. This file is the part that can be tested: which week "last week" is, what a saved
// meeting may hold, how a pasted list of bills is read, and who is flagged on hours against tasks.
//
// No imports and no JSX: the browser, the server and plain-node tests (lib/__tests__/weekly-meeting.test.mjs) all
// read it.

export type Bill = {
  id: string; vendor: string; invoice: string
  /** Dollars; null when the amount is not known yet. */
  amount: number | null
  /** YYYY-MM-DD, or '' with no due date. */
  due: string
  note: string
  /** When it was marked paid (ISO); null while it is open. */
  paidAt: string | null
  addedAt: string
}
export type Topic = { id: string; title: string; note: string }
export type Action = { id: string; text: string; owner: string; due: string; doneAt: string | null; addedAt: string }
export type MeetingDoc = {
  /** Goes up by one on every save; a save built on an older number is refused (two people editing). */
  rev: number
  topics: Topic[]; bills: Bill[]; actions: Action[]
  updatedAt: string | null; updatedBy: string | null
}

/** A paid bill or a finished action stays on the page this long, so last week's closes are still there to read out. */
export const KEEP_DONE_DAYS = 14
export const MAX_TOPICS = 30, MAX_BILLS = 200, MAX_ACTIONS = 200

/** The topics every meeting starts with (Jon, 2026-12-21). Edited on the page from then on. */
export const DEFAULT_TOPICS: string[] = ['Onboarding and go-lives', 'Linen and inventory', 'Team and hiring', 'Hours and tasks', 'Uniforms']

const DAY = 86_400_000
export const isYmd = (s: any): boolean => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && Number.isFinite(Date.parse(String(s) + 'T12:00:00Z'))
export function addDays(ymd: string, n: number): string { return new Date(Date.parse(ymd + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10) }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const dayWords = (ymd: string): string => (isYmd(ymd) ? `${MON[+ymd.slice(5, 7) - 1]} ${+ymd.slice(8, 10)}` : '')

export type MeetingWeek = { from: string; to: string; prevFrom: string; prevTo: string; label: string }

/**
 * The week the meeting reviews: the last full Monday to Sunday before `today` (an Eastern date). On Monday Dec 21
 * that is Dec 14 to Dec 20. `back` steps further into the past, one week at a time.
 */
export function meetingWeek(today: string, back = 0): MeetingWeek {
  const t = isYmd(today) ? today : new Date().toISOString().slice(0, 10)
  const dow = (new Date(t + 'T12:00:00Z').getUTCDay() + 6) % 7 // Monday = 0
  const from = addDays(t, -dow - 7 - 7 * Math.max(0, Math.round(back) || 0))
  const to = addDays(from, 6)
  return { from, to, prevFrom: addDays(from, -7), prevTo: addDays(from, -1), label: `${dayWords(from)} to ${dayWords(to)}` }
}

const text = (v: any, max: number): string => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max)
const line = (v: any, max: number): string => text(v, max).replace(/\s+/g, ' ')
const iso = (v: any): string | null => { const t = Date.parse(String(v || '')); return Number.isFinite(t) ? new Date(t).toISOString() : null }
const idOf = (v: any, i: number, p: string): string => { const s = String(v || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24); return s || p + i }

/** A random id for a new row (the browser makes these). */
export function mkId(p = 'r'): string { return p + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4) }

/** "$1,259.93", "1259.93", "1,259" → dollars to the cent; anything else is no amount. */
export function parseAmount(v: any): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v < 1e8 ? Math.round(v * 100) / 100 : null
  const s = String(v == null ? '' : v).replace(/[$,\s]/g, '')
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) && n < 1e8 ? Math.round(n * 100) / 100 : null
}

/**
 * A due date as people type it: 2026-12-19, 12/19, 12/19/26 or 12/19/2026. With no year it is the one that puts
 * the date nearest to today, so "1/17" typed in December is next January. Anything else is no date.
 */
export function parseDue(v: any, today: string): string {
  const s = String(v == null ? '' : v).trim()
  if (isYmd(s)) return s
  const m = s.match(/^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{2}|\d{4}))?$/)
  if (!m) return ''
  const mo = +m[1], d = +m[2]
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  const mk = (y: number) => { const out = `${y}-${pad(mo)}-${pad(d)}`; return isYmd(out) && +out.slice(8, 10) === d && new Date(out + 'T12:00:00Z').getUTCMonth() + 1 === mo ? out : '' }
  if (m[3]) return mk(m[3].length === 2 ? 2000 + +m[3] : +m[3])
  const y = +(isYmd(today) ? today : new Date().toISOString()).slice(0, 4)
  const base = Date.parse((isYmd(today) ? today : new Date().toISOString().slice(0, 10)) + 'T12:00:00Z')
  const picks = [y - 1, y, y + 1].map(mk).filter(Boolean)
  picks.sort((a, b) => Math.abs(Date.parse(a + 'T12:00:00Z') - base) - Math.abs(Date.parse(b + 'T12:00:00Z') - base))
  return picks[0] || ''
}

/**
 * What a saved meeting may hold. Anything not on the page's own shape is dropped; text is trimmed and capped;
 * paid bills and finished actions older than KEEP_DONE_DAYS fall off. A missing or broken save is a fresh page
 * with the standing topics.
 */
export function cleanDoc(raw: any, nowIso: string): MeetingDoc {
  const now = Date.parse(nowIso) || Date.now()
  const stale = (at: string | null) => !!at && now - Date.parse(at) > KEEP_DONE_DAYS * DAY
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.topics)) {
    return { rev: 0, topics: DEFAULT_TOPICS.map((title, i) => ({ id: 't' + i, title, note: '' })), bills: [], actions: [], updatedAt: null, updatedBy: null }
  }
  const seen = new Set<string>()
  const uniq = (id: string, p: string, i: number) => { let x = id; while (seen.has(x)) x = p + i + 'x' + seen.size; seen.add(x); return x }
  const topics: Topic[] = (raw.topics as any[]).slice(0, MAX_TOPICS).map((t, i) => ({ id: uniq(idOf(t?.id, i, 't'), 't', i), title: line(t?.title, 120), note: text(t?.note, 2000) })).filter(t => t.title)
  const bills: Bill[] = (Array.isArray(raw.bills) ? raw.bills as any[] : []).slice(0, MAX_BILLS).map((b, i) => ({
    id: uniq(idOf(b?.id, i, 'b'), 'b', i), vendor: line(b?.vendor, 120), invoice: line(b?.invoice, 80), amount: parseAmount(b?.amount),
    due: isYmd(b?.due) ? String(b.due) : '', note: line(b?.note, 300), paidAt: iso(b?.paidAt), addedAt: iso(b?.addedAt) || new Date(now).toISOString(),
  })).filter(b => b.vendor && !stale(b.paidAt))
  const actions: Action[] = (Array.isArray(raw.actions) ? raw.actions as any[] : []).slice(0, MAX_ACTIONS).map((a, i) => ({
    id: uniq(idOf(a?.id, i, 'a'), 'a', i), text: line(a?.text, 300), owner: line(a?.owner, 80), due: isYmd(a?.due) ? String(a.due) : '',
    doneAt: iso(a?.doneAt), addedAt: iso(a?.addedAt) || new Date(now).toISOString(),
  })).filter(a => a.text && !stale(a.doneAt))
  const rev = Number.isInteger(raw.rev) && raw.rev >= 0 ? raw.rev : 0
  return { rev, topics, bills, actions, updatedAt: iso(raw.updatedAt), updatedBy: line(raw.updatedBy, 120) || null }
}

/**
 * Bills pasted as lines, one bill a line: Vendor | Invoice | Amount | Due | Note (bars or tabs between the parts;
 * only the vendor is required). Lines that read as a header or carry no vendor are skipped and counted.
 */
export function parseBillLines(pasted: string, today: string, nowIso: string): { bills: Bill[]; skipped: number } {
  const bills: Bill[] = []
  let skipped = 0
  for (const rawLine of String(pasted || '').split(/\r?\n/)) {
    const l = rawLine.trim()
    if (!l) continue
    const parts = (l.indexOf('|') >= 0 ? l.split('|') : l.split('\t')).map(p => p.trim())
    const vendor = line(parts[0], 120)
    if (!vendor || /^vendor$/i.test(vendor) || /^[-: ]+$/.test(vendor)) { skipped++; continue }
    bills.push({ id: mkId('b'), vendor, invoice: line(parts[1], 80), amount: parseAmount(parts[2]), due: parseDue(parts[3], today), note: line(parts.slice(4).join(' | '), 300), paidAt: null, addedAt: nowIso })
  }
  return { bills: bills.slice(0, MAX_BILLS), skipped }
}

export type BillView = {
  /** Open bills: past due first (oldest due date first), then the dated ones, then the ones with no date. */
  open: (Bill & { overdue: boolean; daysLate: number | null })[]
  paid: Bill[]
  openCount: number; openTotal: number; overdueCount: number; overdueTotal: number
  /** Open bills with no amount, so a total is never read as complete when it is not. */
  noAmount: number
}

export function billView(bills: Bill[], today: string): BillView {
  const t = Date.parse(today + 'T12:00:00Z')
  const open = bills.filter(b => !b.paidAt).map(b => {
    const late = b.due ? Math.round((t - Date.parse(b.due + 'T12:00:00Z')) / DAY) : null
    return { ...b, overdue: late != null && late > 0, daysLate: late != null && late > 0 ? late : null }
  })
  const rank = (b: { overdue: boolean; due: string }) => (b.overdue ? 0 : b.due ? 1 : 2)
  open.sort((a, b) => rank(a) - rank(b) || (a.due || '9').localeCompare(b.due || '9') || (b.amount || 0) - (a.amount || 0))
  const sum = (xs: { amount: number | null }[]) => Math.round(xs.reduce((a, b) => a + (b.amount || 0), 0) * 100) / 100
  const od = open.filter(b => b.overdue)
  return {
    open, paid: bills.filter(b => !!b.paidAt).sort((a, b) => String(b.paidAt).localeCompare(String(a.paidAt))),
    openCount: open.length, openTotal: sum(open), overdueCount: od.length, overdueTotal: sum(od), noAmount: open.filter(b => b.amount == null).length,
  }
}

// ---- Hours against tasks ---------------------------------------------------------------------------------------

/** A person's week as the Labor report has it (lib/labor-report PersonRow): Homebase hours, Breezeway tasks. */
export type HoursPerson = { name: string; dept?: string | null; hours: number; tasks: number; taskHours: number; cleans?: number }
export type HoursFlag = {
  name: string; dept: string; hours: number; tasks: number; taskHours: number
  /** Hours on the clock with no task time against them. */
  untracked: number
  /** Share of the clock that sits on a task, 0 to 100. */
  coveragePct: number
  /** Which rule put them here, for the page to word in its own language (lib/weekly-meeting-words). */
  reasons: ('fewTasks' | 'lowCoverage')[]
  /** The same reasons in English. */
  why: string[]
}

/** Only people with at least this many hours in the week are looked at: a short week proves nothing. */
export const FLAG_MIN_HOURS = 16
/** Fewer closed tasks than this for every 8 hours on the clock reads as "very few tasks". */
export const FLAG_TASKS_PER_SHIFT = 1.5
/** Task time under this share of the clock reads as "hours with no task". */
export const FLAG_COVERAGE_PCT = 40

/**
 * Who to look at: a lot of hours with very few tasks. A flag is a question for the meeting, never a verdict: a
 * timer that was not started, or work done outside Breezeway, looks the same from here. Most hours unaccounted first.
 */
export function hoursFlags(people: HoursPerson[], o?: { minHours?: number; tasksPerShift?: number; coveragePct?: number }): HoursFlag[] {
  const minHours = o?.minHours ?? FLAG_MIN_HOURS, perShift = o?.tasksPerShift ?? FLAG_TASKS_PER_SHIFT, cov = o?.coveragePct ?? FLAG_COVERAGE_PCT
  const r1 = (n: number) => Math.round(n * 10) / 10
  const out: HoursFlag[] = []
  for (const p of Array.isArray(people) ? people : []) {
    const hours = Number(p?.hours) || 0, tasks = Math.max(0, Math.round(Number(p?.tasks) || 0)), taskHours = Math.max(0, Number(p?.taskHours) || 0)
    if (!p?.name || hours < minHours) continue
    const coverage = Math.max(0, Math.min(100, Math.round((taskHours / hours) * 100)))
    const rate = tasks / (hours / 8)
    const why: string[] = [], reasons: HoursFlag['reasons'] = []
    if (rate < perShift) { reasons.push('fewTasks'); why.push(tasks === 0 ? `No tasks closed in ${r1(hours)} hours` : `${tasks} task${tasks === 1 ? '' : 's'} closed in ${r1(hours)} hours`) }
    if (coverage < cov) { reasons.push('lowCoverage'); why.push(`Task time covers ${coverage}% of the clock`) }
    if (!why.length) continue
    out.push({ reasons, name: String(p.name), dept: String(p.dept || 'other'), hours: r1(hours), tasks, taskHours: r1(taskHours), untracked: r1(Math.max(0, hours - taskHours)), coveragePct: coverage, why })
  }
  return out.sort((a, b) => b.untracked - a.untracked || b.hours - a.hours)
}
