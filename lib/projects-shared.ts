// PROJECTS — THE PARTS BOTH SIDES OF THE WIRE NEED.
//
// Types, constants, the privacy rule and the pure helpers. No imports of anything that touches the
// database or the environment, so the project page (a client component) can use the same
// definitions the API does. lib/projects.ts is server-only and re-exports everything here, so
// nothing that imported from there had to change.
//
// The split exists for the same reason lib/person-name.ts does: a rule that lives only where the
// browser cannot reach it gets re-implemented in the browser, and the two drift.
import { personKey, nameMatches, nameTokens, norm } from './person-name'

export const STAGES = ['idea', 'planned', 'in_progress', 'blocked', 'review', 'done', 'cancelled'] as const
export type Stage = typeof STAGES[number]
export const STAGE_LABEL: Record<Stage, string> = {
  idea: 'Idea', planned: 'Planned', in_progress: 'In progress',
  blocked: 'Blocked', review: 'Review', done: 'Done', cancelled: 'Cancelled',
}
export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
export const APPROVALS = ['not_needed', 'needed', 'requested', 'approved', 'declined'] as const
// 'project' (2026-10-09): a board can carry another board — "add a task / project", where the
// bigger piece of work gets its own board and shows on this one as a line you can open.
export const LINK_KINDS = ['listing', 'reservation', 'task', 'owner', 'building', 'claim', 'glitch', 'project'] as const
export const PHOTO_PHASES = ['before', 'during', 'after'] as const

export type Project = {
  id: string; ref: string | null; title: string; summary: string | null
  category: string; stage: Stage; priority: string
  lead_email: string | null; market: string | null; building: string | null
  starts_on: string | null; due_on: string | null; done_on: string | null
  budget_cents: number | null; spent_cents: number; billable: boolean
  owner_id: string | null; owner_name: string | null
  approval: string; approval_note: string | null; approved_at: string | null; approved_by: string | null
  share_token: string | null; share_expires: string | null; vendor_name: string | null
  // The shared link's own settings (2026-10-09): a passcode it asks for, and whether the holder
  // may add work rather than only tick ours. The passcode never leaves the server for a public
  // reader — it is whitelisted out of the shared view.
  share_passcode?: string | null; share_can_edit?: boolean | null
  archived: boolean; sort: number | null
  created_by: string | null; created_at: string; updated_at: string
}

// Named for what it does (2026-09-29): lib had three exported `money` helpers — two format dollars as
// text, this one turns cents into a dollar NUMBER — and importing the wrong one is silent.
export const centsToDollars = (cents: number | null | undefined) =>
  cents == null ? null : Math.round(Number(cents)) / 100
export const toCents = (dollars: any): number | null => {
  // Strip currency furniture, but a string with NO DIGITS must be null, not 0. Number('') is 0,
  // so the naive version turned an empty box or a typo into a $0.00 budget — which reads on the
  // card as "budgeted at nothing" rather than "no budget set". Those are different facts.
  const cleaned = String(dollars ?? '').replace(/[^0-9.\-]/g, '')
  if (!/\d/.test(cleaned)) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? Math.round(n * 100) : null
}

const TZ = 'America/New_York'
export const todayISO = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })

/** ONE definition of trouble, so the card, the column count and the digest always agree. */
export function healthOf(p: Project, steps: { done: boolean }[] = []): {
  state: 'ok' | 'due' | 'late' | 'blocked' | 'done'
  daysLeft: number | null
  reason: string | null
} {
  if (p.stage === 'done' || p.stage === 'cancelled') return { state: 'done', daysLeft: null, reason: null }
  if (p.stage === 'blocked') return { state: 'blocked', daysLeft: null, reason: 'Blocked' }
  if (!p.due_on) return { state: 'ok', daysLeft: null, reason: null }
  const days = Math.round(
    (new Date(p.due_on + 'T12:00:00').getTime() - new Date(todayISO() + 'T12:00:00').getTime()) / 86400000,
  )
  if (days < 0) return { state: 'late', daysLeft: days, reason: `${Math.abs(days)}d overdue` }
  if (days <= 7) return { state: 'due', daysLeft: days, reason: days === 0 ? 'Due today' : `${days}d left` }
  return { state: 'ok', daysLeft: days, reason: null }
}

/** Progress from linked units first (a rollout is measured in units), else from the checklist. */
export function progressOf(links: { kind: string; done: boolean }[], steps: { done: boolean }[]) {
  const units = links.filter(l => l.kind === 'listing')
  const src = units.length ? units : steps
  const total = src.length
  const done = src.filter((x: any) => x.done).length
  return { done, total, pct: total ? Math.round((done / total) * 100) : null, basis: units.length ? 'units' : 'steps' }
}

// ---------------------------------------------------------------- reads
// FAIL-SOFT: a missing table (migration not run yet) returns empty rather than 500ing the page,
// same contract as the rest of the app's settings-backed features.

export const TASK_STATUSES = ['todo', 'doing', 'blocked', 'done'] as const
export type TaskStatus = typeof TASK_STATUSES[number]
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { todo: 'To do', doing: 'Doing', blocked: 'Blocked', done: 'Done' }
export const MEMBER_ROLES = ['owner', 'editor', 'viewer'] as const

export type Person = { person_key: string; display: string; email: string | null }
export type Member = Person & { id: string; project_id: string; role: string; notify: any; added_by: string | null; created_at: string }
export type Task = {
  id: string; project_id: string; title: string; description: string | null
  status: TaskStatus; done: boolean; section: string | null; parent_id: string | null
  priority: string; due_on: string | null; sort: number | null
  done_at: string | null; done_by: string | null; created_by: string | null
  created_at: string; updated_at: string
  /** Kept in sync with the first assignee for old readers; never the source of truth. */
  assignee: string | null
  assignees: Person[]
  /** On the task, but not who you chase when it is late — reviewers, the person supplying the
   *  quote, the owner who wants to know. Same table as assignees, different role. */
  collaborators: Person[]
  subtasks: Task[]
  /** Set on a task shown here from another project (multi-homed). */
  homed?: boolean; home_project_id?: string; home_project_title?: string
  // ── VENDOR-MANAGED WORK ────────────────────────────────────────────────────────────────────
  // Set when our own crew cannot close this and an outside vendor is required. visit_on is when
  // they ARRIVE; due_on stays what it always was — when the work is expected to be finished.
  vendor_key?: string | null; vendor_name?: string | null
  visit_on?: string | null; visit_window?: string | null; est_minutes?: number | null
  team_notified_at?: string | null; team_notified_for?: string | null
  recurs?: Recurrence | null; recurred_from?: string | null
  // ── THE MAINTENANCE & VENDORS BOARD (Jon, 2026-10-22; migration 159) ─────────────────────────
  // Where it is (the attached unit decides; `location` is the by-hand answer for building-level
  // work), what the next move is, when the vendor was last reached, what they quoted. The
  // follow-up date is due_on — one date drives Late / Today / My tasks everywhere.
  location?: string | null
  next_action?: string | null
  last_contact_on?: string | null
  quote_cents?: number | null
  /** Read-time: location / building / unit resolved from the attached listing (lib/task-place). */
  place?: { location: string | null; building: string | null; unit: string | null } | null
  /** Read-time: the newest comment on this task — "last update" on the card. */
  last_update?: { body: string; at: string; by: string | null } | null
  /** Set when this task was sent to Breezeway; `breezeway` is the field task's live state (read-time). */
  breezeway_task_id?: string | null
  /** Raised from the share link: somebody holding it asked for a technician (migration 151). */
  bz_request?: string | null
  bz_request_by?: string | null
  bz_request_at?: string | null
  bz_request_note?: string | null
  breezeway?: { status: string; tone: 'open' | 'done' | 'bad'; assignee?: string | null; date?: string | null; reportUrl?: string | null } | null
}

// ── COMMENTS, EVENTS AND FILES (Wave 2) ──────────────────────────────────────────────────────────
// One stream holds both what people SAID (kind=comment) and what people DID (kind=event). An event
// carries `meta` so the feed can render it with the task linked instead of parsing prose. Both can
// point at a task; a null task_id is project-level.
export type EventType =
  | 'task_added' | 'task_status' | 'task_assigned' | 'task_due' | 'task_deleted' | 'task_moved'
  | 'member_added' | 'member_removed' | 'member_role' | 'link' | 'unlink' | 'file_added' | 'file_removed'
  | 'spend' | 'stage' | 'photo'
export type Note = {
  id: string; project_id: string; task_id: string | null
  kind: 'comment' | 'event'; body: string; author: string | null
  via_share: boolean; created_at: string; edited_at: string | null
  meta: null | { type: EventType; task_id?: string; task_title?: string; from?: string | null; to?: string | null; who?: string[]; name?: string }
}
export type ProjectFile = {
  id: string; project_id: string; task_id: string | null
  kind: 'photo' | 'file'; url: string; name: string | null; mime: string | null; bytes: number | null
  caption: string | null; phase: string; uploaded_by: string | null; via_share: boolean
  storage_path: string | null; created_at: string
}
export const isImage = (f: { mime?: string | null; kind?: string | null; url?: string }) =>
  f.kind === 'photo' || /^image\//.test(String(f.mime || '')) || /\.(jpe?g|png|gif|webp|heic)(\?|$)/i.test(String(f.url || ''))
export const fmtBytes = (n: number | null | undefined) => {
  if (n == null || !Number.isFinite(Number(n))) return ''
  const b = Number(n)
  if (b < 1024) return b + ' B'
  if (b < 1024 * 1024) return (b / 1024).toFixed(0) + ' KB'
  return (b / 1024 / 1024).toFixed(1) + ' MB'
}
// ── VENDORS AND INVOICES (Wave 5) ────────────────────────────────────────────────────────────────
// The vendor is the app's existing `vendors` row (migration 062) with the contact fields 087 added.
// It is shared with the ops boards on purpose: saving a plumber here is saving them everywhere.
// Named VendorRecord, not Vendor, because lib/staffing already exports a Vendor — the narrower
// classification view of THIS SAME ROW. Two names for one table is worth it to stop a file
// importing both and silently getting the one without a phone number on it.
export type VendorRecord = {
  key: string; label: string
  contact_name: string | null; phone: string | null; email: string | null
  trade: string | null; buildings: string[]
  rate_cents: number | null; rate_unit: string | null; billing: string | null; terms?: string | null
  address: string | null; notes: string | null
  w9_on_file: boolean; coi_expires: string | null
  active: boolean; sort: number
  /** Jon, 2026-09-24: "a recurring vendor we use regularly" — pinned first in every picker. */
  regular: boolean; cadence: Cadence | null
  /** The vendor tags (lib/vendor-tags-rules, Jon 2026-12-02): 'ours' = a vendor we use, 'new' = never
   *  used by us; and the markets they work in. A favorite is `regular`. */
  use?: 'ours' | 'new' | ''; markets?: string[]
  /** Status and market (lib/vendor-status-rules, Jon 2026-12-16): saved in migration 241's columns, or
   *  derived until it is run. `status_saved` says a person (or the backfill) set it. */
  status?: 'approved' | 'contacted' | 'not_contacted'; market?: string | null; status_saved?: boolean
}

export const CADENCES = ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'] as const
export type Cadence = typeof CADENCES[number]
export const CADENCE_LABEL: Record<Cadence, string> = { weekly: 'Weekly', biweekly: 'Every 2 weeks', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' }
export const CADENCE_DAYS: Record<Cadence, number> = { weekly: 7, biweekly: 14, monthly: 31, quarterly: 92, yearly: 366 }

// The trades a vendor can be saved under. The list (and the everyday words for each) lives in
// lib/vendor-find.ts, shared with the Vendors page and Eve.
export { TRADE_LIST as VENDOR_TRADES } from './vendor-find'

export const RATE_UNITS = ['hour', 'job', 'visit', 'month'] as const

export type InvoiceStatus = 'quoted' | 'received' | 'approved' | 'paid' | 'void'
export const INVOICE_STATUSES: InvoiceStatus[] = ['quoted', 'received', 'approved', 'paid', 'void']
export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  quoted: 'Quoted', received: 'Received', approved: 'Approved', paid: 'Paid', void: 'Void',
}
/** Only these two are money actually committed. A quote is a maybe and a void never happened. */
export const INVOICE_COUNTS: InvoiceStatus[] = ['approved', 'paid']

export type Invoice = {
  id: string; project_id: string; task_id: string | null
  vendor_key: string | null; vendor_name: string | null
  number: string | null; amount_cents: number; status: InvoiceStatus
  issued_on: string | null; due_on: string | null; paid_on: string | null
  note: string | null; photo_id: string | null
  needs_approval: boolean; approved_by: string | null; approved_at: string | null
  /** The asking and the words, so an approval is a record and not a boolean. */
  approval_requested_to: string | null; approval_requested_at: string | null; approval_note: string | null
  created_by: string | null; created_at: string; updated_at: string
  /** Stamped at read time from the attached project_photos row, so the UI never re-signs a URL. */
  file?: { id: string; name: string | null; url: string; mime: string | null } | null
}

// ── VENDOR JOBS ──────────────────────────────────────────────────────────────────────
// Jon, 2026-09-15: a vendor job is "work that the vendor is required for, so that our team can
// just know that there's certain work that our team can't complete that we need a vendor to fix".
//
// Three questions, and the board exists to answer them at a glance:
//   • Who is coming?      vendor_name
//   • When?               visit_on, visit_window
//   • Does the team know?  team_notified_for

/** How long they will be on site, written the way a person would say it. */
export const estLabel = (minutes: number | null | undefined): string | null => {
  const m = Number(minutes)
  if (!Number.isFinite(m) || m <= 0) return null
  if (m < 60) return m + ' min'
  const h = m / 60
  return (Number.isInteger(h) ? String(h) : h.toFixed(1)) + (h === 1 ? ' hr' : ' hrs')
}

export type VisitState = { label: string; tone: 'today' | 'soon' | 'later' | 'missed' | 'done'; days: number }

/**
 * What the arrival date means this morning.
 *
 * "Missed" is the one that earns its place. A vendor visit whose date has passed with the job still
 * open is not merely late — it usually means they did not turn up and nobody noticed, which is the
 * exact failure this board exists to catch. It reads differently from an overdue task.
 */
export function visitState(visitOn: string | null | undefined, status: string, today: string): VisitState | null {
  if (!visitOn) return null
  const days = Math.round((Date.parse(String(visitOn).slice(0, 10) + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400000)
  if (status === 'done') return { label: 'Visited ' + shortDate(visitOn), tone: 'done', days }
  if (days < 0) return { label: days === -1 ? 'Was due yesterday' : `${-days} days ago, no result`, tone: 'missed', days }
  if (days === 0) return { label: 'Arriving today', tone: 'today', days }
  if (days === 1) return { label: 'Arriving tomorrow', tone: 'soon', days }
  if (days <= 7) return { label: `Arriving in ${days} days`, tone: 'soon', days }
  return { label: 'Arriving ' + shortDate(visitOn), tone: 'later', days }
}

/** "Sep 22" — the spelling used on cards, where the year is noise. */
export function shortDate(ymd: string | null | undefined): string {
  if (!ymd) return ''
  const d = new Date(String(ymd).slice(0, 10) + 'T12:00:00Z')
  return Number.isNaN(d.getTime()) ? String(ymd) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/**
 * Does the crew still need telling?
 *
 * Yes when there is a visit date and either nobody has been told, or they were told about a
 * DIFFERENT date. That second case is the one worth having: a visit moved from Tuesday to Thursday
 * after the team was told is more dangerous than one nobody has mentioned at all, because everybody
 * believes they already know.
 */
export function needsTelling(t: { visit_on?: string | null; team_notified_for?: string | null; status?: string }): boolean {
  if (!t.visit_on || t.status === 'done') return false
  return String(t.team_notified_for || '').slice(0, 10) !== String(t.visit_on).slice(0, 10)
}

/** Every vendor visit worth looking at, soonest first — what the board's arrivals strip reads. */
export function upcomingVisits<T extends { visit_on?: string | null; status?: string }>(tasks: T[], today: string, withinDays = 14): T[] {
  return tasks
    .filter(t => t.visit_on && t.status !== 'done')
    .filter(t => {
      const days = Math.round((Date.parse(String(t.visit_on).slice(0, 10) + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400000)
      return days >= -30 && days <= withinDays     // a month back, so a missed visit stays visible
    })
    .sort((a, b) => String(a.visit_on).localeCompare(String(b.visit_on)))
}

/**
 * Over this, an invoice waits for the owner or general manager to say yes.
 *
 * Jon, 2026-09-15: "If it's over 300, it must be approved by the owner/general manager, and we can
 * put that in writing." $300 is the house rule, so it is the app default rather than something
 * every board has to be told. A board can still set its own in settings.invoiceApprovalCents — a
 * building onboarding sensibly runs looser than a unit refresh — but nobody has to configure
 * anything for the rule to hold.
 */
export const INVOICE_APPROVAL_CENTS = 30_000
export const approvalCeiling = (settings: any): number => {
  const n = Number(settings?.invoiceApprovalCents)
  return Number.isFinite(n) && n >= 0 ? n : INVOICE_APPROVAL_CENTS
}

/** What the project has actually committed, and what is still waiting on a yes. One pass. */
export function invoiceTotals(invoices: Invoice[]) {
  let committed = 0, quoted = 0, unpaid = 0, awaiting = 0, awaitingCents = 0
  for (const i of invoices || []) {
    const cents = Number(i.amount_cents) || 0
    if (i.status === 'quoted') quoted += cents
    if (INVOICE_COUNTS.includes(i.status)) committed += cents
    if (i.status === 'approved') unpaid += cents
    if (i.needs_approval && !i.approved_at && i.status !== 'void') { awaiting++; awaitingCents += cents }
  }
  return { committed, quoted, unpaid, awaiting, awaitingCents, count: (invoices || []).length }
}

/** "just now", "4m", "3h", "2d", else a short date. Feeds read better in relative time. */
export const ago = (iso: string, now = Date.now()) => {
  const t = new Date(iso).getTime()
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 45) return 'just now'
  if (s < 3600) return Math.round(s / 60) + 'm'
  if (s < 86400) return Math.round(s / 3600) + 'h'
  if (s < 86400 * 7) return Math.round(s / 86400) + 'd'
  try { return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(t)) } catch { return iso.slice(0, 10) }
}

// ── TEMPLATES, RECURRENCE, BOARD SETTINGS (Wave 4) ──────────────────────────────────────────────
export const PROJECT_KINDS = ['project', 'one_on_one', 'personal'] as const
export type ProjectKind = typeof PROJECT_KINDS[number]

export type TemplateTask = { title: string; description?: string; priority?: string; dueOffsetDays?: number; checklist?: string[] }
export type TemplateSection = { name: string; tasks: TemplateTask[] }
export type Template = {
  key: string; label: string; kind: ProjectKind; category: string; summary?: string
  blurb?: string                       // one line for the picker
  icon?: string                        // an emoji — the board's face in the rail, on tiles, in the header
  accent?: Accent
  sections: TemplateSection[]
  settings?: Partial<BoardSettings>
  recurs?: Recurrence | null           // a suggested schedule (the 1:1 defaults to weekly)
  builtIn?: boolean
}

/** How often a project re-creates itself. Lives on the LATEST instance of a series only. */
export type Recurrence = {
  // quarter and year exist for VENDOR work, which runs on longer clocks than a one-on-one does:
  // pool weekly, pest monthly, HVAC quarterly, fire and life-safety once a year.
  every: 'week' | '2weeks' | 'month' | 'quarter' | 'year'
  weekday?: number                     // 0=Sun … 6=Sat, for week / 2weeks
  day?: number                         // 1..28, for month / quarter / year
  month?: number                       // 1..12, for year
  next_on: string                      // YYYY-MM-DD — the morning the next instance is made
  carry?: boolean                      // open tasks roll into the next instance (default true)
}
export const RECUR_LABEL: Record<Recurrence['every'], string> = { week: 'Weekly', '2weeks': 'Every 2 weeks', month: 'Monthly', quarter: 'Quarterly', year: 'Yearly' }
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** The next occurrence strictly after `from` (YYYY-MM-DD), by the rule. Pure; tested. */
export function nextOccurrence(r: { every: Recurrence['every']; weekday?: number; day?: number; month?: number }, from: string): string {
  const d = new Date(from + 'T12:00:00Z')
  const ymd = (x: Date) => x.toISOString().slice(0, 10)
  if (r.every === 'year') {
    // Clamped to 28 like monthly, so a yearly job set for the 31st does not disappear in February
    // if somebody later edits it to run monthly.
    const day = Math.min(28, Math.max(1, Number(r.day || 1)))
    const mon = Math.min(12, Math.max(1, Number(r.month || 1))) - 1
    const cand = new Date(Date.UTC(d.getUTCFullYear(), mon, day, 12))
    if (cand <= d) cand.setUTCFullYear(cand.getUTCFullYear() + 1)
    return ymd(cand)
  }
  if (r.every === 'month' || r.every === 'quarter') {
    const step = r.every === 'quarter' ? 3 : 1
    const day = Math.min(28, Math.max(1, Number(r.day || 1)))
    const cand = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), day, 12))
    // Step until it is strictly after `from`. A quarterly job advanced from its own last date moves
    // three months, not to next month's same day.
    while (cand <= d) cand.setUTCMonth(cand.getUTCMonth() + step)
    return ymd(cand)
  }
  const wd = Math.min(6, Math.max(0, Number(r.weekday ?? 1)))
  let delta = (wd - d.getUTCDay() + 7) % 7
  // `from` is the previous occurrence when advancing a series (so it IS the weekday, delta 0):
  // two weeks on from the last one, not from today — a late run does not shift the cadence.
  // From any other day, the first occurrence is simply the next such weekday.
  if (delta === 0) delta = r.every === '2weeks' ? 14 : 7
  d.setUTCDate(d.getUTCDate() + delta)
  return ymd(d)
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const ordinal = (n: number) => n + (['st', 'nd', 'rd'][(n - 1)] || 'th')
export function describeRecurrence(r: Recurrence | null | undefined): string {
  if (!r) return ''
  if (r.every === 'year') return `Yearly in ${MONTHS[Math.min(12, Math.max(1, r.month || 1)) - 1]}`
  const when = (r.every === 'month' || r.every === 'quarter')
    ? `on the ${ordinal(r.day || 1)}`
    : `on ${WEEKDAYS[r.weekday ?? 1]}`
  return `${RECUR_LABEL[r.every]} ${when}`
}

// ── LOOK: one palette and one icon set, used by the rail, the tiles, the header and the picker ──
// Static class strings so Tailwind ships them. `soft` is the tinted surface (a section bar, an icon
// badge), `solid` the strong fill (a dot, a progress bar), `text` the readable ink on white.
export const ACCENTS = ['indigo', 'emerald', 'amber', 'rose', 'sky', 'violet', 'slate', 'teal', 'orange', 'pink'] as const
export type Accent = typeof ACCENTS[number]
export const ACCENT_CLS: Record<Accent, { soft: string; solid: string; text: string; ring: string; border: string }> = {
  indigo:  { soft: 'bg-indigo-50 border-indigo-100',  solid: 'bg-indigo-500',  text: 'text-indigo-700',  ring: 'ring-indigo-500',  border: 'border-l-indigo-500' },
  emerald: { soft: 'bg-emerald-50 border-emerald-100', solid: 'bg-emerald-500', text: 'text-emerald-700', ring: 'ring-emerald-500', border: 'border-l-emerald-500' },
  amber:   { soft: 'bg-amber-50 border-amber-100',    solid: 'bg-amber-500',   text: 'text-amber-800',   ring: 'ring-amber-500',   border: 'border-l-amber-500' },
  rose:    { soft: 'bg-rose-50 border-rose-100',      solid: 'bg-rose-500',    text: 'text-rose-700',    ring: 'ring-rose-500',    border: 'border-l-rose-500' },
  sky:     { soft: 'bg-sky-50 border-sky-100',        solid: 'bg-sky-500',     text: 'text-sky-700',     ring: 'ring-sky-500',     border: 'border-l-sky-500' },
  violet:  { soft: 'bg-violet-50 border-violet-100',  solid: 'bg-violet-500',  text: 'text-violet-700',  ring: 'ring-violet-500',  border: 'border-l-violet-500' },
  slate:   { soft: 'bg-slate-50 border-slate-200',    solid: 'bg-slate-500',   text: 'text-slate-700',   ring: 'ring-slate-500',   border: 'border-l-slate-400' },
  teal:    { soft: 'bg-teal-50 border-teal-100',      solid: 'bg-teal-500',    text: 'text-teal-700',    ring: 'ring-teal-500',    border: 'border-l-teal-500' },
  orange:  { soft: 'bg-orange-50 border-orange-100',  solid: 'bg-orange-500',  text: 'text-orange-700',  ring: 'ring-orange-500',  border: 'border-l-orange-500' },
  pink:    { soft: 'bg-pink-50 border-pink-100',      solid: 'bg-pink-500',    text: 'text-pink-700',    ring: 'ring-pink-500',    border: 'border-l-pink-500' },
}
/** A short, ops-flavoured icon set for the picker. Any emoji is accepted; these are the offers. */
export const ICONS = ['📋', '🏢', '🔨', '🔑', '📦', '🤝', '🔒', '🧹', '🛠️', '🛏️', '🧾', '💡', '📸', '🚿', '🔌', '🌴', '⭐', '🎯', '🧭', '🗓️', '💬', '🧺', '🪴', '🚪']

/** How a board looks. Every field optional; the page supplies defaults. */
export type BoardSettings = {
  view: 'list' | 'board' | 'calendar' // sections stacked, sections as columns, or tasks on a month
  accent: Accent
  icon: string                        // emoji
  hideDone: boolean
  sectionOrder: string[]              // explicit order; unknown sections follow in first-used order
  /** Finished work moves to its own section. ON by default (Jon, 2026-09-15). */
  moveDone: boolean
  /** What that section is called. Ignored when the board already has one of DONE_NAMES. */
  doneSection: string
  /** The picture at the top of the shared board — one of the attached units' own photos. */
  hero: string
  /**
   * THE SUMMARY CARDS at the top (Jon, 2026-10-22: open · Miami · Broward · overdue · due today ·
   * waiting for vendor · waiting for approval · completed). null = decide from the board: shown
   * once any task carries a location, a vendor or a quote; true / false = the owner's say-so.
   */
  stats: boolean | null
}

// ── MY VIEW OF THIS BOARD ───────────────────────────────────────────────────────────────────────
//
// Two different things were living in one settings row. A board's ICON, ACCENT, SECTION ORDER and
// where finished work goes describe the board itself — change them and you have changed the board,
// correctly, for everyone. But VIEW MODE and HIDE-DONE describe one person reading it, and sharing
// those means Karla switching to Board view switches Jon too.
//
// So the personal half moves to project_view_prefs, keyed by email. BoardSettings keeps the shared
// half. Nothing about who can see or edit the WORK changes — this is only about display.
export type ViewPrefs = {
  /** Sections stacked, sections as columns, or tasks on a month. Mine, not the board's. */
  view: 'list' | 'board' | 'calendar'
  /** Finished work out of my way. Mine — somebody else may want to see it. */
  hideDone: boolean
  /** Rail panels I never want to see on this board, whatever they contain. */
  hidePanels: RailPanel[]
  /** Collapse the activity feed until I ask for it. */
  hideActivity: boolean
  /** Which columns the list view shows, in order. */
  columns: ListColumn[]
  /**
   * Is the right-hand rail open? THREE STATES, and the third is the point: null means "never
   * chosen", which lets the default differ by view — open beside a list, closed beside a board,
   * where 300px costs a whole column. Once the person clicks the toggle it is true or false and
   * their choice holds everywhere.
   */
  railOpen: boolean | null
  /**
   * VISIBILITY (Jon, 2026-09-24: "need visibility options"). Which tasks I am looking at right now.
   * All mine — the board itself does not change, only what I see of it. Empty means everything.
   */
  filters: TaskFilters
  /** Sections I have folded shut. Mine. */
  collapsed: string[]
  /** Named filter sets I keep as tabs. Mine. */
  savedViews: SavedView[]
  /** Which saved view is active, or null for the plain board. */
  activeView: string | null
}

export type TaskFilters = {
  /** Person keys or emails; a task shows if any of its owners match. 'me' is the viewer. */
  people: string[]
  status: ('todo' | 'doing' | 'blocked' | 'done')[]
  priority: ('urgent' | 'high' | 'normal' | 'low')[]
  /** Due (follow-up) window. 'none' = no due date. */
  due: ('late' | 'today' | 'week' | 'later' | 'none')[]
  // THE MAINTENANCE BOARD'S AXES (Jon, 2026-10-22): Miami / Broward, the property, the workflow
  // column, the vendor ('any' = has a vendor, 'none' = has none), and a search box.
  location: string[]
  building: string[]
  section: string[]
  vendor: string[]
  q: string
}
export const EMPTY_FILTERS: TaskFilters = { people: [], status: [], priority: [], due: [], location: [], building: [], section: [], vendor: [], q: '' }
export const filtersActive = (f: TaskFilters | null | undefined) =>
  !!f && (f.people.length + f.status.length + f.priority.length + f.due.length + (f.location || []).length + (f.building || []).length + (f.section || []).length + (f.vendor || []).length) > 0 || !!(f && String(f.q || '').trim())

export type SavedView = { name: string; filters: TaskFilters; hideDone: boolean }

const V = (f: Partial<TaskFilters>): TaskFilters => ({ ...EMPTY_FILTERS, ...f })
/**
 * The views every board starts with. They are not stored — a person can add their own beside them.
 * The maintenance brief (2026-10-22) named its quick views: Overdue, Due today, Urgent, Vendor
 * follow-ups, Completed — and My week is how everyone starts their day.
 */
export const BUILTIN_VIEWS: SavedView[] = [
  { name: 'My week', filters: V({ people: ['me'], due: ['late', 'today', 'week'] }), hideDone: true },
  { name: 'Overdue', filters: V({ due: ['late'] }), hideDone: true },
  { name: 'Due today', filters: V({ due: ['today'] }), hideDone: true },
  { name: 'Urgent', filters: V({ priority: ['urgent', 'high'] }), hideDone: true },
  { name: 'Vendor follow-ups', filters: V({ vendor: ['any'] }), hideDone: true },
  { name: 'Completed', filters: V({ status: ['done'] }), hideDone: false },
]

const pickStr = <T extends string>(v: any, allowed: readonly T[]): T[] =>
  Array.isArray(v) ? (v as any[]).map(String).filter((x): x is T => (allowed as readonly string[]).includes(x)) : []
const strList = (v: any, max = 40) => Array.isArray(v) ? (v as any[]).map(x => String(x).slice(0, 80)).filter(Boolean).slice(0, max) : []
export const filtersOf = (raw: any): TaskFilters => ({
  people: strList(raw?.people),
  status: pickStr(raw?.status, ['todo', 'doing', 'blocked', 'done'] as const),
  priority: pickStr(raw?.priority, ['urgent', 'high', 'normal', 'low'] as const),
  due: pickStr(raw?.due, ['late', 'today', 'week', 'later', 'none'] as const),
  location: strList(raw?.location, 4),
  building: strList(raw?.building),
  section: strList(raw?.section),
  vendor: strList(raw?.vendor),
  q: typeof raw?.q === 'string' ? raw.q.slice(0, 80) : '',
})

/** The cards down the right-hand side. Named so a preference can point at one. */
export const RAIL_PANELS = ['people', 'money', 'about', 'files'] as const
export type RailPanel = typeof RAIL_PANELS[number]
export const RAIL_LABEL: Record<RailPanel, string> = { people: 'People', money: 'Money', about: 'About', files: 'Files' }

/**
 * THE COLUMNS IN LIST VIEW, Asana-style (Jon, 2026-09-16: "the ability to show columns like in
 * asana, task title, Due Date, Owner, etc").
 *
 * The old list was a flex row where every field floated right at its natural width, so the due
 * date on one row sat under the assignee on the next and nothing lined up. Reading down a column —
 * which is the entire reason to want columns — was impossible. These are fixed widths, shared by
 * the header and every row in every section, so a glance down the page actually answers "what is
 * due this week" and "what is on Karla".
 *
 * Title is not in the list because it is not optional: it is the row.
 */
export const LIST_COLUMNS = ['assignee', 'due', 'priority', 'status', 'subtasks', 'activity'] as const
export type ListColumn = typeof LIST_COLUMNS[number]
export const COLUMN_LABEL: Record<ListColumn, string> = {
  assignee: 'Owner', due: 'Due date', priority: 'Priority', status: 'Status', subtasks: 'Subtasks', activity: 'Activity',
}
/** Fixed px, so the header and the rows cannot drift apart. */
export const COLUMN_WIDTH: Record<ListColumn, number> = {
  assignee: 150, due: 116, priority: 92, status: 104, subtasks: 78, activity: 82,
}
/** What a board shows before anyone chooses: who and when, the two questions people actually ask. */
export const DEFAULT_COLUMNS: ListColumn[] = ['assignee', 'due', 'priority']

/** The CSS grid template for a row or the header. Title takes what is left. */
export const columnTemplate = (cols: ListColumn[]) =>
  ['minmax(0,1fr)', ...cols.map(c => COLUMN_WIDTH[c] + 'px')].join(' ')

export const DEFAULT_VIEW_PREFS: ViewPrefs = { view: 'board', hideDone: false, hidePanels: [], hideActivity: false, columns: DEFAULT_COLUMNS.slice(), railOpen: null, filters: EMPTY_FILTERS, collapsed: [], savedViews: [], activeView: null }

export const viewPrefsOf = (raw: any): ViewPrefs => ({
  view: raw?.view === 'list' ? 'list' : raw?.view === 'calendar' ? 'calendar' : 'board',
  hideDone: raw?.hideDone === true,
  hidePanels: Array.isArray(raw?.hidePanels)
    ? (raw.hidePanels as any[]).map(String).filter((k): k is RailPanel => (RAIL_PANELS as readonly string[]).includes(k))
    : [],
  hideActivity: raw?.hideActivity === true,
  columns: Array.isArray(raw?.columns)
    ? (raw.columns as any[]).map(String).filter((c): c is ListColumn => (LIST_COLUMNS as readonly string[]).includes(c))
    : DEFAULT_COLUMNS.slice(),
  railOpen: raw?.railOpen === true ? true : raw?.railOpen === false ? false : null,
  filters: filtersOf(raw?.filters),
  collapsed: Array.isArray(raw?.collapsed) ? (raw.collapsed as any[]).map(String).filter(Boolean).slice(0, 100) : [],
  savedViews: Array.isArray(raw?.savedViews)
    ? (raw.savedViews as any[]).filter(v => v && typeof v.name === 'string' && v.name.trim()).slice(0, 20)
      .map(v => ({ name: String(v.name).trim().slice(0, 40), filters: filtersOf(v.filters), hideDone: v.hideDone === true }))
    : [],
  activeView: typeof raw?.activeView === 'string' && raw.activeView.trim() ? String(raw.activeView).trim().slice(0, 40) : null,
})

/**
 * Falling back to the board's own settings matters for the first read: everyone who used this board
 * before today has a view saved on the project, and losing it on deploy would look like a bug even
 * though nothing broke. So an absent personal preference inherits the shared one, once, and the
 * moment the person changes anything it becomes theirs.
 */
export const viewPrefsFor = (raw: any, boardSettings: BoardSettings): ViewPrefs => {
  const has = raw && typeof raw === 'object' && Object.keys(raw).length > 0
  if (has) return viewPrefsOf(raw)
  return { ...DEFAULT_VIEW_PREFS, view: boardSettings.view, hideDone: boardSettings.hideDone }
}

// Sections that already mean "finished". A board that has one of these uses it rather than growing
// a second, near-identical column beside it — "Done" and "Completed" side by side is the kind of
// small mess that makes people stop trusting a board.
export const DONE_NAMES = ['completed', 'complete', 'done', 'finished', 'closed']

/**
 * Which section finished work belongs in, for THIS board.
 *
 * Prefers a section the board already has, matched case-insensitively, so an existing "Done"
 * column keeps being the done column. Falls back to the configured name.
 */
export function doneSectionName(sections: string[], settings: BoardSettings): string {
  const existing = (sections || []).find(x => DONE_NAMES.includes(String(x || '').trim().toLowerCase()))
  return existing || settings.doneSection || 'Completed'
}
/** True when this section is the board's finished pile — used to leave it out of "where next". */
export const isDoneSection = (name: string | null | undefined) =>
  DONE_NAMES.includes(String(name || '').trim().toLowerCase())
export const settingsOf = (raw: any): BoardSettings => ({
  view: raw?.view === 'board' ? 'board' : raw?.view === 'calendar' ? 'calendar' : 'list',
  accent: (ACCENTS as readonly string[]).includes(raw?.accent) ? raw.accent : 'indigo',
  icon: typeof raw?.icon === 'string' && raw.icon.trim() ? String(raw.icon).trim().slice(0, 4) : '📋',
  hideDone: raw?.hideDone === true,
  // Default ON: a board where finished work stays in the middle of the list is a board you have to
  // read past to find what is left. Opting out is a choice, not the starting point.
  moveDone: raw?.moveDone !== false,
  doneSection: typeof raw?.doneSection === 'string' && raw.doneSection.trim() ? String(raw.doneSection).trim().slice(0, 60) : 'Completed',
  sectionOrder: Array.isArray(raw?.sectionOrder) ? raw.sectionOrder.map(String).slice(0, 50) : [],
  // THE FACE OF A SHARED BOARD (Jon, 2026-10-09: "I should be able to select the photo"). A URL
  // picked from the attached units' own Guesty pictures; empty means the first one with a photo.
  hero: typeof raw?.hero === 'string' && /^https:\/\//.test(raw.hero) ? String(raw.hero).slice(0, 600) : '',
  stats: raw?.stats === true ? true : raw?.stats === false ? false : null,
})
/** The face of a project: its icon, falling back by kind so an old row still has one. */
export const iconOf = (p: { settings?: any; kind?: string | null }) => {
  const s = p.settings?.icon
  if (typeof s === 'string' && s.trim()) return s.trim()
  return p.kind === 'personal' ? '🔒' : p.kind === 'one_on_one' ? '🤝' : '📋'
}
export const accentOf = (p: { settings?: any }): Accent => (ACCENTS as readonly string[]).includes(p.settings?.accent) ? p.settings.accent : 'indigo'

// ── NOTIFICATIONS (Wave 3) ──────────────────────────────────────────────────────────────────────
export type NotifyType = 'assigned' | 'mentioned' | 'comment' | 'added' | 'due_soon' | 'overdue'
export type Notification = {
  id: string; project_id: string; task_id: string | null; note_id: string | null
  email: string; type: NotifyType; title: string; body: string | null; url: string; actor: string | null
  created_at: string; read_at: string | null; emailed_at: string | null; digested_at: string | null
}
/** What a member gets EMAILED about. The bell in the app shows everything regardless. */
export type NotifyPrefs = { assigned: boolean; mentions: boolean; comments: boolean; digest: boolean }
export const prefsOf = (raw: any): NotifyPrefs => ({
  assigned: raw?.assigned !== false, mentions: raw?.mentions !== false, comments: raw?.comments !== false, digest: raw?.digest !== false,
})

// ── @MENTIONS ───────────────────────────────────────────────────────────────────────────────────
// "@Roberto can you look at 407" — the name after the @ is matched against the project's members
// with the shared name matcher, so @roberto, @Roberto Diaz and @Diaz all reach the same person and
// a typo does not silently reach nobody. Longest candidate first: "@Luis Mendez" must not stop at
// "@Luis" when there are two Luises.
export function parseMentions<M extends { display: string; email?: string | null; person_key?: string }>(body: string, members: M[]): M[] {
  const out: M[] = []
  const seen = new Set<string>()
  const re = /(^|[^\w@])@([A-Za-zÀ-ɏ][\wÀ-ɏ.'-]*(?:\s+[A-Za-zÀ-ɏ][\wÀ-ɏ.'-]*){0,2})/g
  let m: RegExpExecArray | null
  while ((m = re.exec(String(body || '')))) {
    const words = m[2].split(/\s+/)
    for (let n = Math.min(3, words.length); n >= 1; n--) {
      const cand = words.slice(0, n).join(' ')
      // Exact-ish first (nameMatches forgives a typo and accepts first-name-only), but a lone
      // first name that fits two members is ambiguous and reaches neither — better silent than wrong.
      const hits = members.filter(x => nameMatches(cand, x.display)
        || (x.email && cand.toLowerCase() === x.email.split('@')[0].toLowerCase())
        // "@Diaz" — a lone surname is how half the crew refers to the other half.
        || (n === 1 && nameTokens(x.display).length > 1 && nameTokens(x.display).slice(-1)[0] === norm(cand)))
      if (hits.length === 1) {
        const h = hits[0]
        const k = h.person_key || h.email || h.display
        if (!seen.has(k)) { seen.add(k); out.push(h) }
        break
      }
      if (hits.length > 1 && n === 1) break
    }
  }
  return out
}

export type ProjectFull = Project & {
  private: boolean; kind: string; template_key: string | null; recurs: Recurrence | null; settings: any; series_key: string | null
  links: any[]; steps: any[]; photos: ProjectFile[]; notes: Note[]
  members: Member[]
  tasks: Task[]
  invoices: Invoice[]
  progress: ReturnType<typeof progressOf>; health: ReturnType<typeof healthOf>
}

// ── WHO CAN SEE A PROJECT ───────────────────────────────────────────────────────────────────────
// Jon chose "members only, plus owner" (2026-09-08). A project is visible to the people on its
// members list and to the superadmin, and to nobody else. Not the lead, not "admins", not
// "everyone with board access" — those were the two looser options and he turned them down,
// because a one-on-one about Roberto can hold notes about Roberto.
//
// So this is the ONLY rule, and every read path goes through it. There is no second code path that
// lists projects without asking.
export type Viewer = { email: string | null; superadmin: boolean }

// A PERSONAL BOARD IS THE ONE EXCEPTION TO "PLUS THE SUPERADMIN" (Jon, 2026-09-08: "their own
// project boards that are private to them, just like Asana"). It is somebody's own list; nobody
// else is on it and nobody else reads it — not even the owner of the company. Pass the project's
// kind to get that rule; omit it and the ops rule applies.
export function canSee(members: { email?: string | null; person_key?: string | null }[], viewer: Viewer, kind?: string | null): boolean {
  const e = String(viewer.email || '').trim().toLowerCase()
  const member = !!e && members.some(m => String(m.email || '').trim().toLowerCase() === e)
  if (kind === 'personal') return member
  if (viewer.superadmin) return true
  return member
}

export function canEdit(members: { email?: string | null; role?: string | null }[], viewer: Viewer, kind?: string | null): boolean {
  if (kind === 'personal') return canSee(members, viewer, kind)
  if (viewer.superadmin) return true
  const e = String(viewer.email || '').trim().toLowerCase()
  if (!e) return false
  const m = members.find(x => String(x.email || '').trim().toLowerCase() === e)
  return !!m && (m.role === 'owner' || m.role === 'editor')
}

/** Resolve a typed name or email into the shape the members and assignees tables want. */
export function toPerson(raw: string): Person {
  const display = String(raw || '').replace(/\s+/g, ' ').trim()
  const isEmail = /@/.test(display)
  return {
    person_key: isEmail ? display.toLowerCase() : personKey(display),
    display,
    email: isEmail ? display.toLowerCase() : null,
  }
}

/** Nest flat task rows: top-level tasks carry their subtasks. Order within a level is sort, then created. */
export function nestTasks(rows: any[], assigneesByTask: Record<string, Person[]>, collaboratorsByTask: Record<string, Person[]> = {}): Task[] {
  const byId: Record<string, Task> = {}
  const order = (a: any, b: any) => (a.sort ?? 1e9) - (b.sort ?? 1e9) || String(a.created_at).localeCompare(String(b.created_at))
  for (const r of rows) {
    byId[r.id] = { ...r, status: TASK_STATUSES.includes(r.status) ? r.status : (r.done ? 'done' : 'todo'), assignees: assigneesByTask[r.id] || [], collaborators: collaboratorsByTask[r.id] || [], subtasks: [] }
  }
  const top: Task[] = []
  for (const r of rows.slice().sort(order)) {
    const t = byId[r.id]
    if (r.parent_id && byId[r.parent_id]) byId[r.parent_id].subtasks.push(t)
    else top.push(t)
  }
  return top
}
