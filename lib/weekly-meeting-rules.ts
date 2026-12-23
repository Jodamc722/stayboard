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
  /** Things to bring to a future meeting (Jon, 2026-12-21: "future and upcoming things to discuss"). */
  upcoming: Upcoming[]
  updatedAt: string | null; updatedBy: string | null
}
export type Upcoming = { id: string; text: string; by: string; addedAt: string }

/** A paid bill or a finished action stays on the page this long, so last week's closes are still there to read out. */
export const KEEP_DONE_DAYS = 14
export const MAX_TOPICS = 30, MAX_BILLS = 200, MAX_ACTIONS = 200, MAX_UPCOMING = 100

/** The topics every meeting starts with (Jon, 2026-12-21). Edited on the page from then on. */
export const DEFAULT_TOPICS: string[] = ['Onboarding and go-lives', 'Linen and inventory', 'Team and hiring', 'Hours and tasks', 'Uniforms']

const DAY = 86_400_000
export const isYmd = (s: any): boolean => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && Number.isFinite(Date.parse(String(s) + 'T12:00:00Z'))
export function addDays(ymd: string, n: number): string { return new Date(Date.parse(ymd + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10) }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const dayWords = (ymd: string): string => (isYmd(ymd) ? `${MON[+ymd.slice(5, 7) - 1]} ${+ymd.slice(8, 10)}` : '')

export type MeetingWeek = { from: string; to: string; prevFrom: string; prevTo: string; label: string }

/**
 * The week the meeting reviews: the last full KPI week before `today` (an Eastern date). The KPI week runs Sunday to
 * Saturday, the same week the Ops desk and the Labor board count (labor_settings week_start), so on Monday Dec 21
 * that is Sunday Dec 13 to Saturday Dec 19. `back` steps further into the past, one week at a time.
 */
export function meetingWeek(today: string, back = 0): MeetingWeek {
  const t = isYmd(today) ? today : new Date().toISOString().slice(0, 10)
  const dow = new Date(t + 'T12:00:00Z').getUTCDay() // Sunday = 0
  const from = addDays(t, -dow - 7 - 7 * Math.max(0, Math.round(back) || 0))
  return weekFrom(from)
}
/** The Sunday-to-Saturday week that starts on `from`. */
export function weekFrom(from: string): MeetingWeek {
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
    return { rev: 0, topics: DEFAULT_TOPICS.map((title, i) => ({ id: 't' + i, title, note: '' })), bills: [], actions: [], upcoming: [], updatedAt: null, updatedBy: null }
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
  const upcoming: Upcoming[] = (Array.isArray(raw.upcoming) ? raw.upcoming as any[] : []).slice(0, MAX_UPCOMING).map((u, i) => ({
    id: uniq(idOf(u?.id, i, 'u'), 'u', i), text: line(u?.text, 300), by: line(u?.by, 80), addedAt: iso(u?.addedAt) || new Date(now).toISOString(),
  })).filter(u => u.text)
  const rev = Number.isInteger(raw.rev) && raw.rev >= 0 ? raw.rev : 0
  return { rev, topics, bills, actions, upcoming, updatedAt: iso(raw.updatedAt), updatedBy: line(raw.updatedBy, 120) || null }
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

/**
 * A save of the running lists from someone who is not an admin: they may add to and tick off the action items and
 * the list of things coming up, because that is taking part in the meeting. Bills and the standing topics stay as
 * they are; those are the general manager's.
 */
export function mergeDocEdit(cur: MeetingDoc, next: MeetingDoc, admin: boolean): MeetingDoc {
  return admin ? next : { ...cur, actions: next.actions, upcoming: next.upcoming }
}

// ---- A meeting ---------------------------------------------------------------------------------------------------
// (Jon, 2026-12-21: "the weekly meeting should operate a lot like the owner reports, where you generate a new meeting
// and then from there you're able to update and edit the slides or add slides. We should have an overview GM update
// and [one] from Yoslenis and Guillermo, so market updates where they get to fill in the data, but it should start with
// their last week's KPIs… and then below is where they can add stuff and build their own custom slides… AI generated
// slides… track completion [by] team members, and then future and upcoming things to discuss. Definitely have
// onboarding as a big topic.")
//
// A meeting is a week and an ordered list of sections. Each section draws its own slides from live data (a section's
// `kind` says which) and then the slides people added to it. Only the added slides, and who may add them, are saved.

export type SlideLayout = 'feature' | 'gallery' | 'stats' | 'list' | 'quote' | 'text'
export const SLIDE_LAYOUTS: SlideLayout[] = ['feature', 'gallery', 'stats', 'list', 'quote', 'text']
/** A slide somebody added: the shape components/report/ComposedSlide draws (the owner reports' "Build a slide"). */
export type CustomSlide = {
  id: string; kind: 'composed'; layout: SlideLayout
  eyebrow: string; title: string; body: string; bullets: string[]; stats: { value: string; label: string }[]
  quote: string; by: string; photos: string[]; caps: string[]
  /** What the AI was asked, kept so Rebuild can start from it. Empty on a slide written by hand. */
  prompt: string; details: string
  addedBy: string; addedAt: string
}
export type SectionKind = 'gm' | 'market' | 'onboarding' | 'team' | 'bills' | 'pending' | 'topics' | 'upcoming' | 'actions' | 'staffing' | 'uniforms' | 'lighthouse'
export const SECTION_KINDS: SectionKind[] = ['gm', 'market', 'onboarding', 'team', 'bills', 'pending', 'topics', 'upcoming', 'actions', 'staffing', 'uniforms', 'lighthouse']
export type Section = {
  id: string; kind: SectionKind; title: string
  /** Who presents it, as the team says the name. */
  lead: string
  /** Logins that may add and change this section's slides, besides the admins. Lower case. */
  editors: string[]
  /** The markets a market update covers (lib/segments MARKETS: Miami, Broward, North). Empty = the whole portfolio. */
  markets: string[]
  slides: CustomSlide[]
}
export type Meeting = {
  id: string; from: string; to: string; rev: number
  createdAt: string; createdBy: string; updatedAt: string | null; updatedBy: string | null
  sections: Section[]
}
export type MeetingIndexRow = { id: string; from: string; to: string; createdAt: string; createdBy: string; updatedAt: string | null; added: number }

export const MARKET_KEYS = ['Miami', 'Broward', 'North']
/** What a market is called in front of the team: "North" is Palm Beach (lib/segments). */
export const marketWords = (m: string): string => (m === 'North' ? 'Palm Beach' : m)
export const MAX_SECTIONS = 24, MAX_SLIDES_PER_SECTION = 20

export type SectionSeed = { kind: SectionKind; title: string; lead?: string; editors?: string[]; markets?: string[] }
/** The sections a first meeting starts with. Later meetings copy the one before (titles, leads, who may edit). */
export const DEFAULT_SECTIONS: SectionSeed[] = [
  { kind: 'gm', title: 'GM update', lead: 'Jon' },
  { kind: 'market', title: 'Miami', lead: 'Yoslenis', markets: ['Miami'] },
  { kind: 'market', title: 'Broward and Palm Beach', lead: 'Guillermo', markets: ['Broward', 'North'] },
  { kind: 'staffing', title: 'Staffing needs' },
  { kind: 'uniforms', title: 'Uniforms' },
  { kind: 'lighthouse', title: 'Lighthouse' },
  { kind: 'onboarding', title: 'Onboarding' },
  { kind: 'team', title: 'Team: hours and completion' },
  { kind: 'bills', title: 'Bills' },
  { kind: 'pending', title: 'Pending items' },
  { kind: 'topics', title: 'Topics' },
  { kind: 'upcoming', title: 'Coming up' },
  { kind: 'actions', title: 'Action items' },
]

/** A figure may appear on an AI slide only if its digits are in what the person typed or in the meeting's numbers
 *  (app/api/weekly/ask). "$4,860" is known when "4860" is in `given` (commas already taken out of `given`). */
export function figureKnown(value: string, given: string): boolean {
  const n = String(value || '').replace(/,/g, '').replace(/[^\d.]/g, '').replace(/^\.+|\.+$/g, '')
  return !n || given.replace(/,/g, '').indexOf(n) >= 0
}

/** The pre-built team-wide sections (Jon, 2026-12-21: "staffing needs this first meeting… a uniform slide… we're
 *  gonna talk about Lighthouse"). A meeting made before they existed does not have them; the page offers to add the
 *  ones it is missing, in one click, right after the market updates. */
export const STANDARD_ADDONS: SectionSeed[] = DEFAULT_SECTIONS.filter(s => s.kind === 'staffing' || s.kind === 'uniforms' || s.kind === 'lighthouse')
export const missingAddons = (m: Meeting): SectionSeed[] => STANDARD_ADDONS.filter(a => !m.sections.some(s => s.kind === a.kind))
/** `m` with the missing pre-built sections put in after its last market update (or at the end). */
export function withAddons(m: Meeting, mkSectionId: (k: number) => string): Meeting {
  const add = missingAddons(m)
  if (!add.length) return m
  let at = -1
  m.sections.forEach((s, k) => { if (s.kind === 'market' || s.kind === 'gm') at = k })
  const secs = m.sections.slice()
  secs.splice(at + 1, 0, ...add.map((a, k) => ({ id: mkSectionId(k), kind: a.kind, title: a.title, lead: a.lead || '', editors: [], markets: [], slides: [] } as Section)))
  return { ...m, sections: secs }
}

/** The desk's market key for a section's markets (app/api/one-page: Miami | Broward | North | NorthAll | All). */
export function deskScope(markets: string[]): string {
  const m = Array.from(new Set(markets)).sort().join('+')
  if (!m) return 'All'
  if (m === 'Broward+North') return 'NorthAll'
  if (MARKET_KEYS.indexOf(m) >= 0) return m
  return 'All'
}

// ---- The pre-built market slides: small pure pickers over what the desk APIs answer ------------------------------

/** The housekeeping KPI tiles a market update shows, in this order, from /api/one-page/dash (tiles[].key). The
 *  "to assign" and "ready by check-in" tiles are about a day in progress, not a week that has ended. */
export const HK_TILE_KEYS = ['clocked', 'cleans', 'hours', 'within', 'insp']
export function hkTiles(tiles: any[] | null | undefined): any[] {
  const list = Array.isArray(tiles) ? tiles : []
  return HK_TILE_KEYS.map(k => list.find(t => t && t.key === k)).filter(Boolean)
}

/** The upkeep programs that are PMs and deep cleans (lib/cadences keys and groups), summed across markets. */
export type UpkeepLine = { key: string; label: string; late: number; late90plus: number; soon: number; ok: number; booked: number; none: number; units: number; healthPct: number | null }
export function upkeepLines(answers: any[]): UpkeepLine[] {
  const by = new Map<string, UpkeepLine>()
  for (const a of answers) for (const p of (a && Array.isArray(a.programs) ? a.programs : [])) {
    if (!p || p.inert) continue
    const k = String(p.key || ''), grp = String(p.group || ''), lbl = String(p.label || k)
    if (!(k === 'deep_clean' || grp === 'maintenance' || /deep clean|\bpm\b|preventive/i.test(lbl))) continue
    const cur = by.get(k) || { key: k, label: lbl, late: 0, late90plus: 0, soon: 0, ok: 0, booked: 0, none: 0, units: 0, healthPct: null }
    for (const f of ['late', 'late90plus', 'soon', 'ok', 'booked', 'none', 'units'] as const) cur[f] += Number(p[f]) || 0
    by.set(k, cur)
  }
  const out = Array.from(by.values()).filter(l => l.units > 0)
  for (const l of out) { const known = l.late + l.soon + l.ok + l.booked; l.healthPct = known ? Math.round((100 * (l.ok + l.booked + l.soon)) / known) : null }
  // Deep cleans first, then the most late.
  return out.sort((a, b) => (a.key === 'deep_clean' ? -1 : b.key === 'deep_clean' ? 1 : 0) || b.late - a.late || a.label.localeCompare(b.label))
}

/** Staffing for the meeting: head counts by role and the week ahead's planned hours, from lib/staffing-rules rows. */
export type StaffingRowIn = { name: string; homeMarket: string; role: string; agency: string | null; kpiApplies: boolean; departureCleans: number; active: boolean; plannedHours: Record<string, number> }
export type StaffGroup = { key: string; label: string; people: string[] }
export type StaffingView = { market: string; groups: StaffGroup[]; active: number; plannedHours: number; departureCleans30: number; cleansPerHk: number | null }
const firstAndInitial = (n: string): string => { const w = String(n || '').trim().split(/\s+/).filter(Boolean); return w.length ? w[0] + (w.length > 1 ? ' ' + w[w.length - 1][0] + '.' : '') : '' }
export function staffGroupOf(r: StaffingRowIn): string {
  const role = String(r.role || '').toLowerCase()
  // Titles of the market leads stay out of the deck (Vic 12-21, as PR 530): managers and coordinators are one neutral group.
  if (/manager|coordinat/.test(role)) return 'leads'
  if (/supervis|inspect/.test(role)) return 'supervisors'
  if (/mainten|handy|tech|engineer/.test(role)) return 'maintenance'
  if (r.agency) return 'agency'
  if (r.kpiApplies || /house|clean|hk/.test(role)) return 'housekeepers'
  return 'other'
}
const GROUP_LABEL: Record<string, string> = { housekeepers: 'Housekeepers', agency: 'Agency cleaners', supervisors: 'Supervisors and inspectors', maintenance: 'Maintenance', leads: 'Leads (not on housekeeping KPI)', other: 'Other' }
export function staffingView(rows: StaffingRowIn[], markets: string[]): StaffingView {
  const want = markets.map(m => m.toLowerCase())
  const mine = rows.filter(r => r && r.active && (!want.length || want.indexOf(String(r.homeMarket || '').toLowerCase()) >= 0))
  const groups: StaffGroup[] = ['housekeepers', 'agency', 'supervisors', 'maintenance', 'leads', 'other'].map(k => ({
    key: k, label: GROUP_LABEL[k],
    people: mine.filter(r => staffGroupOf(r) === k).map(r => firstAndInitial(r.name)).filter(Boolean).sort(),
  })).filter(g => g.people.length)
  const plannedHours = Math.round(mine.reduce((a, r) => a + Object.values(r.plannedHours || {}).reduce((x, h) => x + (Number(h) || 0), 0), 0))
  const dc = mine.reduce((a, r) => a + (Number(r.departureCleans) || 0), 0)
  const hk = mine.filter(r => { const g = staffGroupOf(r); return g === 'housekeepers' || g === 'agency' }).length
  return { market: markets.join('+') || 'All', groups, active: mine.length, plannedHours, departureCleans30: dc, cleansPerHk: hk ? Math.round((dc / hk) * 10) / 10 : null }
}

const email = (v: any): string => { const s = String(v == null ? '' : v).trim().toLowerCase(); return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? s.slice(0, 120) : '' }
const httpUrl = (v: any): string => { const s = String(v == null ? '' : v).trim(); return /^https:\/\/[^\s"'<>]+$/.test(s) ? s.slice(0, 600) : '' }

/** A slide as it may be saved: known layout, bounded text, https photos only. */
export function cleanSlide(raw: any, i: number, nowIso: string): CustomSlide | null {
  if (!raw || typeof raw !== 'object') return null
  const photos = (Array.isArray(raw.photos) ? raw.photos : []).map(httpUrl).slice(0, 8)
  const caps = (Array.isArray(raw.caps) ? raw.caps : []).map((c: any) => line(c, 120)).slice(0, 8)
  const keep = photos.map((u: string, k: number) => ({ u, c: caps[k] || '' })).filter((x: { u: string }) => x.u)
  const s: CustomSlide = {
    id: idOf(raw.id, i, 's'), kind: 'composed',
    layout: (SLIDE_LAYOUTS as string[]).indexOf(String(raw.layout)) >= 0 ? raw.layout : 'text',
    eyebrow: line(raw.eyebrow, 40), title: line(raw.title, 120), body: text(raw.body, 1200),
    bullets: (Array.isArray(raw.bullets) ? raw.bullets : []).map((b: any) => line(b, 160)).filter(Boolean).slice(0, 8),
    stats: (Array.isArray(raw.stats) ? raw.stats : []).map((x: any) => ({ value: line(x?.value, 24), label: line(x?.label, 60) })).filter((x: { value: string; label: string }) => x.value || x.label).slice(0, 4),
    quote: text(raw.quote, 400), by: line(raw.by, 80),
    photos: keep.map((x: { u: string }) => x.u), caps: keep.map((x: { c: string }) => x.c),
    prompt: text(raw.prompt, 2000), details: text(raw.details, 6000),
    addedBy: line(raw.addedBy, 120), addedAt: iso(raw.addedAt) || nowIso,
  }
  return s
}

function cleanSection(raw: any, i: number, nowIso: string, seen: Set<string>): Section | null {
  if (!raw || typeof raw !== 'object' || (SECTION_KINDS as string[]).indexOf(String(raw.kind)) < 0) return null
  let id = idOf(raw.id, i, 'sec'); while (seen.has(id)) id = 'sec' + i + 'x' + seen.size; seen.add(id)
  const ids = new Set<string>()
  const slides = (Array.isArray(raw.slides) ? raw.slides : []).slice(0, MAX_SLIDES_PER_SECTION).map((x: any, k: number) => cleanSlide(x, k, nowIso)).filter(Boolean) as CustomSlide[]
  for (const sl of slides) { while (ids.has(sl.id)) sl.id = sl.id + 'x'; ids.add(sl.id) }
  return {
    id, kind: raw.kind, title: line(raw.title, 80) || 'Section', lead: line(raw.lead, 60),
    editors: Array.from(new Set((Array.isArray(raw.editors) ? raw.editors : []).map(email).filter(Boolean))).slice(0, 8) as string[],
    markets: raw.kind === 'market' ? (Array.from(new Set((Array.isArray(raw.markets) ? raw.markets : []).map((m: any) => String(m)).filter((m: string) => MARKET_KEYS.indexOf(m) >= 0))) as string[]) : [],
    slides,
  }
}

/** A meeting as it may be saved; null when it is not one (no id, or no real week). */
export function cleanMeeting(raw: any, nowIso: string): Meeting | null {
  if (!raw || typeof raw !== 'object' || !isYmd(raw.from)) return null
  const id = String(raw.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)
  if (!id) return null
  const seen = new Set<string>()
  const sections = (Array.isArray(raw.sections) ? raw.sections : []).slice(0, MAX_SECTIONS).map((x: any, i: number) => cleanSection(x, i, nowIso, seen)).filter(Boolean) as Section[]
  return {
    id, from: String(raw.from), to: addDays(String(raw.from), 6), rev: Number.isInteger(raw.rev) && raw.rev >= 0 ? raw.rev : 0,
    createdAt: iso(raw.createdAt) || nowIso, createdBy: line(raw.createdBy, 120), updatedAt: iso(raw.updatedAt), updatedBy: line(raw.updatedBy, 120) || null, sections,
  }
}

/** A new meeting for the week that starts on `from`. It takes its sections from the meeting before, without that
 *  meeting's added slides; with no meeting before, the standing sections with `leads` filled in by title. */
export function newMeeting(o: { id: string; from: string; by: string; nowIso: string; previous?: Meeting | null; editorsByTitle?: Record<string, string[]> }): Meeting {
  const seeds: SectionSeed[] = o.previous && o.previous.sections.length
    ? o.previous.sections.map(s => ({ kind: s.kind, title: s.title, lead: s.lead, editors: s.editors, markets: s.markets }))
    : DEFAULT_SECTIONS.map(s => ({ ...s, editors: (o.editorsByTitle || {})[s.title] || [] }))
  const m = cleanMeeting({ id: o.id, from: o.from, rev: 0, createdAt: o.nowIso, createdBy: o.by, sections: seeds.map((s, i) => ({ id: 'sec' + i, ...s, slides: [] })) }, o.nowIso)
  return m as Meeting
}

export const mayEditSection = (s: Section, who: { email: string; admin: boolean }): boolean => who.admin || s.editors.indexOf(String(who.email || '').trim().toLowerCase()) >= 0

/**
 * A save from `who`. An admin's save is taken whole. Anyone else changes only the added slides of the sections they
 * are named on; every other section, and the meeting's own shape (which sections, their titles, who may edit),
 * stays as it is saved.
 */
export function mergeMeetingEdit(cur: Meeting, next: Meeting, who: { email: string; admin: boolean }): Meeting {
  if (who.admin) return { ...next, id: cur.id, from: cur.from, to: cur.to, createdAt: cur.createdAt, createdBy: cur.createdBy }
  const byId = new Map(next.sections.map(s => [s.id, s]))
  return { ...cur, sections: cur.sections.map(s => { const n = byId.get(s.id); return n && mayEditSection(s, who) ? { ...s, slides: n.slides } : s }) }
}

export const indexRow = (m: Meeting): MeetingIndexRow => ({ id: m.id, from: m.from, to: m.to, createdAt: m.createdAt, createdBy: m.createdBy, updatedAt: m.updatedAt, added: m.sections.reduce((a, s) => a + s.slides.length, 0) })

// ---- Completion by team member -------------------------------------------------------------------------------------

/** One Breezeway task scheduled in the week (deleted ones are left out before this). */
export type WeekTask = { assignees: string[]; status: string; market: string; dept: string; minutes: number | null }
export type CompletionRow = {
  name: string; market: string; dept: string
  assigned: number; finished: number
  /** Not finished and not closed: still open after the week ended. */
  open: number
  /** Closed without being finished. */
  closed: number
  /** Finished over assigned, 0 to 100; null with nothing assigned. */
  pct: number | null
  /** Hours logged on the tasks they finished. */
  taskHours: number
  /** Homebase hours for the week; null when the person has no timecard (a vendor, or a name that did not match). */
  hours: number | null
  /** Hours on the clock with no task time against them; null without hours. */
  noTask: number | null
  /** The hours-against-tasks rule (hoursFlags) put them on the list. */
  flagged: boolean
  reasons: HoursFlag['reasons']
}

const nameKey = (s: any): string => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
/** The same person under two spellings: the same name, or the same first name and the same first letter of the last. */
export function samePerson(a: string, b: string): boolean {
  const x = nameKey(a), y = nameKey(b)
  if (!x || !y) return false
  if (x === y) return true
  const xs = x.split(' '), ys = y.split(' ')
  if (xs[0] !== ys[0]) return false
  if (xs.length === 1 || ys.length === 1) return false
  return xs[xs.length - 1][0] === ys[ys.length - 1][0] || xs[1][0] === ys[1][0]
}

/**
 * Each person's week: what they were assigned, what they finished, and (when `people` is given) their hours on the
 * clock against it. A task held by two people counts for both. A person's market and team are where most of their
 * tasks were. Sorted by market, then the lowest completion first, so the rows to talk about are at the top.
 */
export function completionRows(tasks: WeekTask[], people?: HoursPerson[] | null): CompletionRow[] {
  type Acc = { name: string; assigned: number; finished: number; open: number; closed: number; min: number; mk: Record<string, number>; dp: Record<string, number> }
  const by = new Map<string, Acc>()
  for (const t of Array.isArray(tasks) ? tasks : []) {
    const st = String(t?.status || '').toLowerCase()
    if (st === 'deleted') continue
    for (const raw of Array.from(new Set((t.assignees || []).map(a => String(a || '').trim()).filter(Boolean)))) {
      const k = nameKey(raw); if (!k) continue
      const r = by.get(k) || { name: raw, assigned: 0, finished: 0, open: 0, closed: 0, min: 0, mk: {}, dp: {} }
      r.assigned++
      if (st === 'finished') { r.finished++; r.min += Math.max(0, Number(t.minutes) || 0) } else if (st === 'closed') r.closed++; else r.open++
      r.mk[t.market || ''] = (r.mk[t.market || ''] || 0) + 1
      r.dp[t.dept || 'other'] = (r.dp[t.dept || 'other'] || 0) + 1
      by.set(k, r)
    }
  }
  const top = (o: Record<string, number>) => Object.keys(o).sort((a, b) => o[b] - o[a] || a.localeCompare(b))[0] || ''
  const r1 = (n: number) => Math.round(n * 10) / 10
  const ppl = Array.isArray(people) ? people : []
  const used = new Set<number>()
  const out: CompletionRow[] = []
  for (const r of Array.from(by.values())) {
    const i = ppl.findIndex((p, k) => !used.has(k) && samePerson(p.name, r.name))
    const p = i >= 0 ? ppl[i] : null
    if (i >= 0) used.add(i)
    const taskHours = r1(r.min / 60)
    const hours = p ? r1(Number(p.hours) || 0) : null
    const f = hours != null ? hoursFlags([{ name: r.name, hours, tasks: r.finished, taskHours }])[0] : undefined
    out.push({
      name: r.name, market: top(r.mk), dept: (p && p.dept) || top(r.dp) || 'other', assigned: r.assigned, finished: r.finished, open: r.open, closed: r.closed,
      pct: r.assigned ? Math.round((r.finished / r.assigned) * 100) : null, taskHours, hours, noTask: hours != null ? r1(Math.max(0, hours - taskHours)) : null,
      flagged: !!f, reasons: f ? f.reasons : [],
    })
  }
  const mi = (m: string) => { const k = MARKET_KEYS.indexOf(m); return k < 0 ? 9 : k }
  return out.sort((a, b) => mi(a.market) - mi(b.market) || (a.pct ?? 101) - (b.pct ?? 101) || b.assigned - a.assigned || a.name.localeCompare(b.name))
}

/** Property photos for the deck's cover and market openers (Jon, 2026-12-21: "more Stay looks"): one hero photo for
 *  each of a market's biggest buildings, our own homes, from the Guesty listing's cover picture. */
export type DeckPhoto = { url: string; building: string }
export type PhotoRowIn = { building: string; market: string; url: string; score?: number }
/** Which of a listing's photos may open a slide (Mia 12-21): the outside, the view, the pool, the beach. Never a
 *  door, a keypad or lock, a parking lot, a car or people, and never a room shot. 0 = do not use. Read off the
 *  Guesty caption, which every listing photo carries. */
const PHOTO_GOOD: [RegExp, number][] = [[/\b(ocean|beach|bay|waterfront|intracoastal|skyline|sunset)\b/i, 4], [/\b(pool|rooftop|terrace)\b/i, 3], [/\b(view|views|balcony|exterior|building|facade|aerial)\b/i, 2]]
const PHOTO_BAD = /\b(door|doors|keypad|lock|lockbox|key|code|parking|garage|car|cars|plate|people|person|guest|guests|bed|bedroom|bath|bathroom|shower|vanity|kitchen|kitchenette|toilet|closet|sign|map|floor ?plan|laundry|washer|tv)\b/i
export function photoScore(caption: string): number {
  const c = String(caption || '')
  if (!c.trim() || PHOTO_BAD.test(c)) return 0
  return PHOTO_GOOD.reduce((a, [re, n]) => a + (re.test(c) ? n : 0), 0)
}
export function deckPhotos(rows: PhotoRowIn[], perMarket = 4): Record<string, DeckPhoto[]> {
  const ok = (u: string) => /^https:\/\/[^\s"'<>\\()]+$/.test(u)   // nothing that could leave a CSS url("…") (Vic 12-21)
  const byMarket: Record<string, Map<string, { n: number; url: string; score: number }>> = {}
  for (const r of rows) {
    const b = String(r?.building || '').trim().replace(/\s+\d+[A-Za-z]?$/, ''), m = String(r?.market || '').trim(), u = String(r?.url || '').trim(), sc = Number(r?.score ?? 1) || 0
    if (!b || !m || !ok(u) || sc <= 0 || /^\d+$/.test(b)) continue   // a building known only by its street number is not a name to show
    const mm = (byMarket[m] = byMarket[m] || new Map())
    const e = mm.get(b)
    if (!e) mm.set(b, { n: 1, url: u, score: sc })
    else { e.n++; if (sc > e.score) { e.url = u; e.score = sc } }
  }
  const out: Record<string, DeckPhoto[]> = {}
  for (const m of Object.keys(byMarket)) {
    out[m] = Array.from(byMarket[m].entries()).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0])).slice(0, perMarket).map(([building, e]) => ({ building, url: e.url }))
  }
  out.all = Object.keys(out).flatMap(m => out[m].slice(0, 2))
  return out
}
/** The same week always shows the same photo; the next week shows the next one. */
export function photoOfWeek(list: DeckPhoto[] | null | undefined, from: string, salt = 0): DeckPhoto | null {
  if (!list || !list.length) return null
  const wk = Math.floor(Date.parse(String(from) + 'T12:00:00Z') / (7 * 86_400_000)) || 0
  return list[Math.abs(wk + salt) % list.length]
}
