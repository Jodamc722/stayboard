// GM BOARD — Jon's one control center, step 1 (Jon 2026-12-26 11:12 AM ET: "very simple board where I can execute
// tasks ... due date ... assign ... top priorities, urgent attention, done today, things that could be done later";
// spec /mnt/project-files/gm-desk/control-center/spec.md).
//
// A READ MODEL over three existing sources, no new table:
//   - desk:  gm_desk_items (the email desk; only what needs Jon or waits on others)
//   - card:  Jon's own board_cards (his personal board)
//   - task:  agent_desk_tasks (what agents ask of Jon, or are doing)
//   - loop:  eve_slack_items (an open issue somebody raised in Slack; Jon 12-31: "see all of the different things we're doing")
// One thing = one item. Sources are joined on EXACT keys only: a card that follows an agent task (thread_id
// 'agent:<id>' or agent_task), the same Gmail thread link, or a pair Jon joined himself with "Same as" (stored in
// app_settings gm_board_merge). Fuzzy titles never merge on their own: that would hide a real ask.
//
// Every button carries a `will` line saying exactly what the code does today. A button that only saves says so.
// Pure, so the page, the server and plain node (lib/__tests__/gm-board-rules.test.mjs) read one copy.
import { deskTab, deskTitle, deskSentence, deskView, isArchivedRow, isLegalRow, isAccessAlert, mainLabel, mustSee, groupKey, groupTitle, personKey, type Item as DeskItem } from './gm-desk-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))

export type Source = 'desk' | 'card' | 'task' | 'loop'
export type Section = 'urgent' | 'today' | 'week' | 'later' | 'waiting' | 'old'
export const SECTIONS: { id: Section; name: string }[] = [
  { id: 'urgent', name: 'Urgent' },
  { id: 'today', name: 'Today' },
  { id: 'week', name: 'This week' },
  { id: 'later', name: 'Later' },
  { id: 'waiting', name: 'Waiting on others' },
  { id: 'old', name: 'Old items to clear' },
]
export const AREAS = ['Money', 'Revenue', 'Guests', 'Owners', 'Onboarding', 'Listings', 'Ops', 'Hotel', 'Marketing', 'Team', 'App', 'Email', 'Other'] as const
export type Area = typeof AREAS[number]

/** One button: its label, what it does (said to Jon before he presses), and the action the page runs. */
export type Act = { id: ActId; label: string; will: string }
export type ActId = 'use_fresh' | 'copy_open' | 'fill_blanks' | 'open_gmail' | 'group_done' | 'desk_done' | 'desk_ready' | 'desk_later' | 'card_done' | 'task_done' | 'task_reply' | 'loop_done' | 'open_slack'

export type Member = { source: Source; id: string; title: string; link: string | null; updated_at: string }
export type BoardItem = {
  key: string                // primary member, 'desk:<id>' | 'card:<id>' | 'task:<id>' | 'loop:<id>'
  source: Source
  id: string
  title: string
  why: string
  area: Area
  owner: string              // 'jon' or an agent key
  ownerName: string
  due: string | null         // YYYY-MM-DD, as stored (null = none)
  section: Section
  overdue: boolean
  waitingOn: string          // who has it, when section is 'waiting'
  waitKind: 'agents' | 'people' | ''   // Waiting is split: an agent has it, or a person outside does
  main: Act | null
  more: Act[]
  draft: { to: string[]; subject: string; body: string; before?: string; fresh?: { to: string[]; subject: string; body: string } } | null
  link: string | null
  also: Member[]             // the same thing on the other sources
  updated_at: string
  since?: string             // a Slack issue: when it was raised
  hot?: boolean              // a waiting row past its date or with news: shows above the Waiting fold
  kids?: BoardItem[]         // a group row (same person, or time cards, alerts...): the rows inside it
}

// ── Raw rows (only the columns the board reads) ──────────────────────────────────────────────────────────────────
export type CardRow = { id: string; title: string; summary: string | null; notes?: string | null; due_on: string | null; done: boolean; priority: string | null; area: string | null; assignees: string[] | null; links: any; thread_id: string | null; agent_task: string | null; src: string | null; updated_at: string; created_at: string }
export type TaskRow = { id: string; title: string; detail: string | null; agent: string | null; state: string; area: string | null; priority: string | null; due: string | null; link: string | null; source: string | null; updated_at: string; created_at: string }

/** An open Slack issue (eve_slack_items, kept by the hourly Slack watch). */
export type LoopRow = { id: string; kind: string; summary: string; channel: string; channel_name: string | null; msg_ts: string; thread_ts: string | null; owner_name: string | null; unit: string | null; urgent: boolean; due_at: string | null; tracked_in: string | null; first_seen: string; last_seen: string; taskId: string; matchedBy: string }

// ── Dates ────────────────────────────────────────────────────────────────────────────────────────────────────────
export const etDay = (d: Date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
export function plusDays(day: string, n: number): string {
  const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10)
}
/** Items due more than this many days ago and untouched as long go into one "Old items to clear" fold. */
export const OLD_DAYS = 6
/** An open item with no date counts as old after this many days untouched (GM thread 12-26). */
export const OLD_NODUE_DAYS = 10
/** A sign-in or access alert with no date leaves Urgent after this many hours and goes to Worth a look. */
export const ALERT_HOURS = 48

// ── Keys that join sources ───────────────────────────────────────────────────────────────────────────────────────
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** The agent task a card follows (exact link, as lib/boards-rules linkedTaskId). */
export function cardTaskId(c: Pick<CardRow, 'agent_task' | 'thread_id'>): string {
  if (UUID.test(str(c.agent_task))) return str(c.agent_task)
  const t = str(c.thread_id).startsWith('agent:') ? str(c.thread_id).slice(6) : ''
  return UUID.test(t) ? t : ''
}
/** A Gmail thread id inside a link (https://mail.google.com/mail/u/0/#all/<id>, #inbox/<id>, ...). '' = none. */
export function gmailThreadOf(link: unknown): string {
  const m = str(link).match(/^https:\/\/mail\.google\.com\/mail\/[^#]*#[a-z]+\/([0-9a-f]{12,20})\b/i)
  return m ? m[1].toLowerCase() : ''
}
function cardLinks(links: unknown): string[] {
  return Array.isArray(links) ? links.map((l: any) => str(l?.url)).filter(Boolean) : []
}
/** Jon's own "Same as" pairs, cleaned: ['desk:<uuid>', 'card:<uuid>'] … at most 500. */
export function cleanMerges(v: unknown): [string, string][] {
  const ok = (k: unknown) => typeof k === 'string' && /^(desk|card|task|loop):[0-9a-f-]{36}$/i.test(k)
  return (Array.isArray(v) ? v : []).filter((p: any) => Array.isArray(p) && p.length === 2 && ok(p[0]) && ok(p[1]) && p[0] !== p[1]).slice(-500) as [string, string][]
}

// ── Area ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const TASK_AREA: Record<string, Area> = { revenue: 'Revenue', guests: 'Guests', ops: 'Ops', app: 'App', lighthouse: 'App', onboarding: 'Onboarding', statements: 'Money', billables: 'Money', marketing: 'Marketing', garden: 'Hotel', team: 'Team', owners: 'Owners', listings: 'Listings', other: 'Other' }
/** The area from a stored area word, else from the words (an email has no area column yet; step 1 derives it). */
export function areaOf(stored: unknown, text: unknown, kind = '', body: unknown = ''): Area {
  const s = str(stored).trim().toLowerCase()
  if (TASK_AREA[s]) return TASK_AREA[s]
  const hit = (AREAS as readonly string[]).find(a => a.toLowerCase() === s)
  if (hit) return hit as Area
  if (kind === 'bill') return 'Money'
  // The title says what it is about; the body only breaks a tie (a go-live reply mentions money, an intro mentions guests).
  const fromTitle = areaWords(text)
  if (fromTitle) return fromTitle
  return areaWords(body) || (kind === 'email' ? 'Email' : 'Other')
}
function areaWords(text: unknown): Area | null {
  const t = str(text).toLowerCase()
  if (!t.trim()) return null
  if (/\b(invoice|bill|payment|payout|refund|ramp|statement|billable|reimburse|credit|\$\d)/.test(t)) return 'Money'
  if (/\b(guest|glitch|damage claim|check-?in|checkout|review|complaint)\b/.test(t)) return 'Guests'
  if (/\b(listing|photos?|airbnb|vrbo|guesty|pricelabs)\b/.test(t)) return 'Listings'
  if (/\b(onboard\w*|go-?live|new unit|intake|walkthrough|intro|introduction|introducing)\b/.test(t)) return 'Onboarding'
  if (/\b(owner)\b/.test(t)) return 'Owners'
  if (/\b(rates?|revenue|pacer|pickup|occupancy|adr)\b/.test(t)) return 'Revenue'
  if (/\b(garden|botanica|hotel)\b/.test(t)) return 'Hotel'
  if (/\b(clean|housekeep|maintenance|repair|leak|a\/c|ac |vendor|linen|inspection)\b/.test(t)) return 'Ops'
  if (/\b(hire|staff|payroll|training|team|time[- ]off|pto)\b/.test(t)) return 'Team'
  return null
}

// ── Section ──────────────────────────────────────────────────────────────────────────────────────────────────────
const SAFETY = /\b(safety|injur|hurt|needle|fire|smoke|flood|leak|police|lock(?:ed)? out|lockout|no (?:hot )?water|no power|gas smell|mold|carbon monoxide)\b/i
/** Urgent: safety or a guest inside right now, or money/access that must be seen, due today or sooner. */
export function isUrgent(text: string, due: string | null, today: string, priority = ''): boolean {
  const now = !due || due <= today
  if (!now) return false
  if (SAFETY.test(text)) return true
  const must = mustSee(text)
  if (must === 'Payment problem' || must === 'Access or security') return true
  return priority === 'urgent'
}
export function isOld(x: { due: string | null; touched: string; created?: string }, today: string): boolean {
  const touched = str(x.touched).slice(0, 10)
  if (x.due) return x.due < plusDays(today, -OLD_DAYS) && touched < plusDays(today, -OLD_DAYS)
  const opened = str(x.created || x.touched).slice(0, 10)
  return opened < plusDays(today, -OLD_NODUE_DAYS) && touched < plusDays(today, -OLD_NODUE_DAYS)
}
export function sectionOf(x: { text: string; due: string | null; priority?: string; waiting: boolean; touched: string; created?: string }, today: string): Section {
  const due = x.due
  // Old, untouched asks fold into one row, checked BEFORE waiting: they must not flood any section (GM thread 12-26).
  if (isOld(x, today)) return 'old'
  if (x.waiting) return 'waiting'
  if (isUrgent(x.text, due, today, x.priority || '')) return 'urgent'
  if (!due) return 'week'
  if (due <= today) return 'today'
  if (due <= plusDays(today, 7)) return 'week'
  return 'later'
}

// ── Buttons and what they do (only what the code does TODAY) ──────────────────────────────────────────────────────
export const NOT_SENT = 'Nothing is sent from here.'
/** The blanks a draft still holds, like "[Jon: amount]" (the desk's Yes check uses the same pattern). */
export function draftBlanks(body: unknown): string[] {
  return Array.from(new Set(str(body).match(/\[[^\]\n]{1,80}\]/g) || []))
}
/** The draft with each blank replaced by Jon's answer; null while any blank is still empty. */
export function fillBlanks(body: unknown, answers: Record<string, string>): string | null {
  const blanks = draftBlanks(body)
  if (blanks.some(b => !str(answers[b]).trim())) return null
  return blanks.reduce((t, b) => t.split(b).join(str(answers[b]).trim()), str(body))
}
/** Board title: the desk title, without saying the amount twice ("Approve $250: Photo Co invoice ($250)"). */
export function boardDeskTitle(t: string): string {
  return t.replace(/^(Approve (\$[\d,.]+)): (.*?)\s*\(\2(?:\.00)?\)$/, '$1: $3')
}
export function deskActs(it: Pick<DeskItem, 'kind' | 'draft' | 'sender' | 'title' | 'owner' | 'amount' | 'private' | 'link'>, alsoCount: number): { main: Act | null; more: Act[] } {
  const closesToo = alsoCount ? ` It also closes the ${alsoCount === 1 ? 'linked card or ask' : alsoCount + ' linked cards and asks'} here.` : ''
  const done: Act = { id: 'desk_done', label: 'Mark done', will: 'Closes this on your desk. Gmail is not touched and nothing is sent.' + closesToo }
  const later: Act = { id: 'desk_later', label: 'Tomorrow', will: 'Moves it to tomorrow. Nothing is sent.' }
  if (isLegalRow(it)) return { main: it.link ? { id: 'open_gmail', label: 'Open in Gmail', will: 'Opens the email in Gmail. Nothing here has read it, and nothing is sent.' } : done, more: it.link ? [done] : [] }
  if (it.private) return { main: done, more: [later] }
  // A drafted reply: the button that does the work is copying it into Gmail (sending from here is off).
  if (it.kind === 'email' && it.draft && it.link) {
    // A draft with a blank can't be copied yet: fill each blank first (GM thread 12-26; same rule as the desk's Yes).
    // Jon's draft written before their newest message, with a new one ready: swapping is the main step.
    if (it.draft.fresh) return { main: { id: 'use_fresh', label: 'Use the new draft', will: 'Puts the new draft, written for their last reply, in place of yours. Yours is saved and Undo brings it back. ' + NOT_SENT }, more: [{ id: 'copy_open', label: 'Copy my draft and open Gmail', will: 'Copies your earlier draft and opens the thread in Gmail. ' + NOT_SENT }, done, later] }
    const n = draftBlanks(it.draft.body + ' ' + it.draft.subject).length
    if (n) return { main: { id: 'fill_blanks', label: `Fill in ${n} blank${n === 1 ? '' : 's'}`, will: 'Fill in each blank above. Copy turns on when none are left. ' + NOT_SENT }, more: [done, later] }
    return { main: { id: 'copy_open', label: 'Copy reply and open Gmail', will: 'Copies the reply and opens the thread in Gmail, where you paste and send it. ' + NOT_SENT }, more: [done, later] }
  }
  // A bill: approving only marks it on the desk. It is never the main button, because it does not pay anything.
  if (it.kind === 'bill') {
    // One line for both taps (Mia 12-26), worded to what the code does: Approve only sets the desk row to ready.
    const both = 'Approve only saves your yes on this desk; nobody is told and nothing is paid from here. Mark done only closes it on your desk.'
    return { main: { ...done, will: both + closesToo }, more: [{ id: 'desk_ready', label: (mainLabel(it) || 'Approve') + ' (saves only)', will: both }, later] }
  }
  // No draft but a thread to answer: opening Gmail is the work; Mark done comes second.
  if (it.kind === 'email' && it.link) return { main: { id: 'open_gmail', label: 'Open in Gmail', will: 'Opens the thread in Gmail so you can answer there. ' + NOT_SENT }, more: [done, later] }
  return { main: done, more: [later] }
}
export function cardActs(hasTask: boolean, taskState: string, alsoDesk: boolean): { main: Act; more: Act[] } {
  const extra = (hasTask ? ' The agent\'s ask closes with it.' : '') + (alsoDesk ? ' The email closes on your desk too. Gmail is not touched.' : '')
  const reply: Act = { id: 'task_reply', label: 'Reply to the agent', will: 'Adds your reply to the agent\'s ask and puts it back with them. Nothing else is sent.' }
  const done: Act = { id: 'card_done', label: 'Mark done', will: 'Closes this card on your board.' + extra + ' Nothing is sent.' }
  // The agent is waiting on Jon's answer: answering is the main button.
  if (hasTask && taskState === 'needs') return { main: reply, more: [done] }
  return { main: done, more: hasTask && taskState !== 'done' ? [reply] : [] }
}
export function taskActs(state: string, alsoDesk: boolean): { main: Act; more: Act[] } {
  const reply: Act = { id: 'task_reply', label: 'Reply to the agent', will: 'Adds your reply to the agent\'s ask and puts it back with them. Nothing else is sent.' }
  const done: Act = { id: 'task_done', label: 'Mark done', will: 'Closes the agent\'s ask.' + (alsoDesk ? ' The email closes on your desk too. Gmail is not touched.' : '') + ' Nothing is sent.' }
  return state === 'needs' ? { main: reply, more: [done] } : { main: done, more: [] }
}

export const LOOP_DONE: Act = { id: 'loop_done', label: 'Mark done', will: 'Closes this issue here and stops Eve following it up. Nothing is posted in Slack and Breezeway is not touched.' }
const OPEN_SLACK: Act = { id: 'open_slack', label: 'Open in Slack', will: 'Opens the message in Slack. ' + NOT_SENT }
/** Where the message is in Slack. */
export function loopLink(l: Pick<LoopRow, 'channel' | 'msg_ts' | 'thread_ts'>): string | null {
  if (!/^[CG][A-Z0-9]{6,20}$/.test(l.channel) || !/^\d+\.\d+$/.test(l.msg_ts)) return null
  const t = str(l.thread_ts)
  return `https://slack.com/archives/${l.channel}/p${l.msg_ts.replace('.', '')}${t && t !== l.msg_ts ? `?thread_ts=${t}&cid=${l.channel}` : ''}`
}
/** The Breezeway task an issue is certainly about: linked in the message or worked out by Eve, never a guess from the words. */
export function loopTask(l: Pick<LoopRow, 'taskId' | 'matchedBy'>): string {
  return /^\d{6,12}$/.test(l.taskId) && /^(linked|eve investigated)/i.test(l.matchedBy) ? l.taskId : ''
}
/** Who has a Slack issue: Jon, a named person, or the team when nobody is named. */
export function loopOwner(name: unknown): { key: string; name: string } {
  const n = str(name).replace(/[.\s]+$/, '').replace(/\s+/g, ' ').trim()
  if (/^jon( mcgill)?$/i.test(n)) return { key: 'jon', name: 'Jon' }
  if (!n) return { key: 'team', name: 'The team' }
  return { key: 'p:' + n.toLowerCase(), name: n }
}

// ── The merge ────────────────────────────────────────────────────────────────────────────────────────────────────
export type Inputs = {
  desk: DeskItem[]
  cards: CardRow[]
  tasks: TaskRow[]
  loops?: LoopRow[]
  merges: [string, string][]
  mailbox: string
  agentName: (key: string) => string
  now?: Date
}
/** Union-find over 'source:id' keys. */
function groups(keys: string[], pairs: [string, string][]): Map<string, string> {
  const parent = new Map<string, string>(keys.map(k => [k, k]))
  const find = (k: string): string => { let r = k; while (parent.get(r) !== r) r = parent.get(r)!; let c = k; while (parent.get(c) !== r) { const n = parent.get(c)!; parent.set(c, r); c = n } return r }
  for (const [a, b] of pairs) if (parent.has(a) && parent.has(b)) { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra) }
  const out = new Map<string, string>(); for (const k of keys) out.set(k, find(k)); return out
}
const PRIMARY: Record<Source, number> = { desk: 0, card: 1, task: 2, loop: 3 }

/** A desk row whose reply is written and has no blanks left: it always shows, archived or not (GM thread 12-26). */
export function finishedDraft(it: Pick<DeskItem, 'draft' | 'private'>): boolean {
  return !it.private && !!it.draft && !!str(it.draft.body).trim() && !draftBlanks(str(it.draft.body) + ' ' + str(it.draft.subject)).length
}
/** "Nothing to do, wait for a reply": the to-do only says to wait. Such a row is Waiting, never needs-you or worth a look. */
export const WAIT_TODO = /^\s*(?:nothing (?:to do|for you)(?: (?:yet|now))?[,.;:—-]*\s*)?(?:just\s+)?(?:wait(?:ing)?\b(?: (?:for|on))?|no action (?:needed|required))/i
export function waitOnly(it: Pick<DeskItem, 'todo' | 'draft' | 'kind'>): boolean {
  if (it.draft || it.kind === 'bill') return false
  const t = str(it.todo).trim()
  return WAIT_TODO.test(t) || /^nothing to do\.?$/i.test(t)
}
export const NEWS_HOURS = 24
/** Open items for the board, one per thing. Desk items that are filed, private-only, worth a look or archived in Gmail
 *  stay off the board (the email strip counts them); open cards and open agent asks always show. */
export function buildBoard(x: Inputs): { items: BoardItem[]; strip: { forYou: number; archived: number; worth: number } } {
  const now = x.now || new Date(), today = etDay(now)
  const strip = { forYou: 0, archived: 0, worth: 0 }
  const desk = new Map<string, DeskItem>(), cards = new Map<string, CardRow>(), tasks = new Map<string, TaskRow>(), loops = new Map<string, LoopRow>()
  const deskTabOf = new Map<string, string>()
  for (const it of x.desk) {
    if (it.status !== 'open' && it.status !== 'failed') continue
    let tab = deskTab(it, now, x.mailbox)
    // A row that only says to wait is Waiting, wherever the sorter filed it.
    if ((tab === 'you' || tab === 'worth') && waitOnly(it)) tab = 'agents'
    // A finished reply always shows: never folded into worth-a-look or the archived count.
    const done = finishedDraft(it)
    if (!done && (tab === 'worth' || staleAlert(it, now))) { strip.worth++; continue }
    if (done && tab === 'worth') tab = 'you'
    if (tab !== 'you' && tab !== 'agents') continue
    if (tab === 'you' && !done && !isLegalRow(it) && isArchivedRow(it)) { strip.archived++; continue }
    if (tab === 'you') strip.forYou++
    desk.set(it.id, it); deskTabOf.set(it.id, tab)
  }
  for (const c of x.cards) if (!c.done) cards.set(c.id, c)
  for (const t of x.tasks) if (t.state !== 'done' && t.state !== 'dropped') tasks.set(t.id, t)
  for (const l of x.loops || []) if (l.kind !== 'decision') loops.set(l.id, l)

  // Exact joins.
  const pairs: [string, string][] = [...x.merges]
  const byThread = new Map<string, string>()
  desk.forEach((it, id) => { const g = gmailThreadOf(it.link) || (str(it.source_key).startsWith('gmail:') ? str(it.source_key).slice(6).toLowerCase() : ''); if (g) byThread.set(g, 'desk:' + id) })
  cards.forEach((c, id) => {
    const tid = cardTaskId(c); if (tid && tasks.has(tid)) pairs.push(['card:' + id, 'task:' + tid])
    for (const u of cardLinks(c.links)) { const d = byThread.get(gmailThreadOf(u)); if (d) pairs.push([d, 'card:' + id]) }
  })
  tasks.forEach((t, id) => { const d = byThread.get(gmailThreadOf(t.link)); if (d) pairs.push([d, 'task:' + id]) })
  // Slack issues about the same Breezeway task (by its id) are one thing; newest message leads.
  const byTask = new Map<string, string>()
  loops.forEach((l, id) => { const t = loopTask(l); if (!t) return; const had = byTask.get(t); if (had) pairs.push(['loop:' + had, 'loop:' + id]); else byTask.set(t, id) })
  const keys = [...Array.from(desk.keys()).map(k => 'desk:' + k), ...Array.from(cards.keys()).map(k => 'card:' + k), ...Array.from(tasks.keys()).map(k => 'task:' + k), ...Array.from(loops.keys()).map(k => 'loop:' + k)]
  const root = groups(keys, pairs)
  const members = new Map<string, string[]>()
  for (const k of keys) { const r = root.get(k)!; const l = members.get(r) || []; l.push(k); members.set(r, l) }

  const items: BoardItem[] = []
  members.forEach(list => {
    list.sort((a, b) => PRIMARY[a.split(':')[0] as Source] - PRIMARY[b.split(':')[0] as Source])
    const [ps, pid] = list[0].split(':') as [Source, string]
    const memberOf = (k: string): Member => {
      const [s, id] = k.split(':') as [Source, string]
      if (s === 'desk') { const d = desk.get(id)!; return { source: s, id, title: deskTitle(d), link: d.link, updated_at: d.updated_at } }
      if (s === 'card') { const c = cards.get(id)!; return { source: s, id, title: c.title, link: null, updated_at: c.updated_at } }
      if (s === 'loop') { const l = loops.get(id)!; return { source: s, id, title: l.summary, link: loopLink(l), updated_at: l.last_seen || l.first_seen } }
      const t = tasks.get(id)!; return { source: s, id, title: t.title, link: t.link, updated_at: t.updated_at }
    }
    const also = list.slice(1).map(memberOf)
    const task = list.map(k => k.startsWith('task:') ? tasks.get(k.slice(5)) : null).find(Boolean) || null
    const card = list.map(k => k.startsWith('card:') ? cards.get(k.slice(5)) : null).find(Boolean) || null
    const d = list.map(k => k.startsWith('desk:') ? desk.get(k.slice(5)) : null).find(Boolean) || null
    const touched = list.map(k => memberOf(k).updated_at).sort().slice(-1)[0] || ''
    // Who has it: an agent working on it, a queued agent job, or the desk saying it waits on others.
    const taskWaiting = !!task && task.state !== 'needs' && !(task.agent === 'jon')
    const deskWaiting = !!d && deskTabOf.get(d.id) === 'agents'
    let item: BoardItem
    if (ps === 'desk' && d) {
      const v = deskView(d, now, x.mailbox)
      const acts = deskActs(d, also.length)
      const ownerKey = task?.agent && task.agent !== 'jon' ? task.agent : 'jon'
      const due = d.due || card?.due_on?.slice(0, 10) || task?.due || null
      const text = d.title + ' ' + d.what + ' ' + d.todo
      const waiting = deskWaiting || (!!task && taskWaiting && !!d && deskTabOf.get(d.id) !== 'you')
      item = {
        key: list[0], source: 'desk', id: d.id, title: boardDeskTitle(deskTitle(d)), why: deskSentence(v.why, d.what) || d.todo, area: areaOf(task?.area || card?.area, d.title, d.kind, d.what + ' ' + d.todo),
        owner: ownerKey, ownerName: ownerKey === 'jon' ? 'Jon' : x.agentName(ownerKey) || ownerKey, due, section: 'week', overdue: false,
        waitingOn: waiting ? (task && taskWaiting ? x.agentName(str(task.agent)) || str(task.agent) : v.why === 'You wrote last.' ? 'them (you wrote last)' : 'others') : '', waitKind: '',
        main: acts.main, more: acts.more, draft: d.draft ? { to: d.draft.to, subject: d.draft.subject, body: d.draft.body, ...(d.draft.before ? { before: d.draft.before } : {}), ...(d.draft.fresh ? { fresh: { to: d.draft.fresh.to, subject: d.draft.fresh.subject, body: d.draft.fresh.body } } : {}) } : null, link: d.link, also, updated_at: touched,
      }
      item.waitKind = waiting ? (task && taskWaiting ? 'agents' : 'people') : ''
      // Legal mail never goes quiet: Urgent until Jon closes it (the Legal area comes later).
      item.section = isLegalRow(d) ? 'urgent' : sectionOf({ text, due, waiting, touched, created: d.created_at }, today)
      // News on a waiting row: a reply from them in the last day (not Jon writing last).
      const lastAt = Date.parse(str(d.last_msg_at))
      if (waiting && v.why !== 'You wrote last.' && Number.isFinite(lastAt) && now.getTime() - lastAt < NEWS_HOURS * 3600_000) item.hot = true
    } else if (ps === 'card' && card) {
      const acts = cardActs(!!task, str(task?.state), list.some(k => k.startsWith('desk:')))
      const ownerKey = task?.agent && task.agent !== 'jon' ? task.agent : 'jon'
      const due = card.due_on ? card.due_on.slice(0, 10) : task?.due || null
      const text = card.title + ' ' + str(card.summary)
      const waiting = !!task && taskWaiting
      item = {
        key: list[0], source: 'card', id: card.id, title: card.title, why: oneLine(card.summary || task?.detail || ''), area: areaOf(card.area || task?.area, card.title, '', str(card.summary)),
        owner: ownerKey, ownerName: ownerKey === 'jon' ? 'Jon' : x.agentName(ownerKey) || ownerKey, due, section: 'week', overdue: false,
        waitingOn: waiting ? x.agentName(str(task!.agent)) || str(task!.agent) : '', waitKind: '', main: acts.main, more: acts.more, draft: null, link: null, also, updated_at: touched,
      }
      item.waitKind = waiting ? 'agents' : ''
      item.section = sectionOf({ text, due, waiting, touched, created: card.created_at }, today)
    } else if (ps === 'loop') {
      const l = loops.get(pid)!
      const own = loopOwner(l.owner_name), mine = own.key === 'jon'
      const due = l.due_at ? etDay(new Date(l.due_at)) : null
      const link = loopLink(l), found = areaOf('', l.summary)
      const where = [l.channel_name ? 'Slack, ' + l.channel_name : 'Slack', loopTask(l) ? 'Breezeway task ' + loopTask(l) : ''].filter(Boolean).join(' · ')
      item = {
        key: list[0], source: 'loop', id: l.id, title: oneLine(l.summary), why: l.summary.length > 180 ? l.summary + ' (' + where + ')' : where, area: found === 'Other' ? 'Ops' : found,
        owner: own.key, ownerName: own.name, due, section: 'waiting', overdue: false, waitingOn: mine ? '' : own.name, waitKind: mine ? '' : 'people',
        main: LOOP_DONE, more: link ? [OPEN_SLACK] : [], draft: null, link, also, updated_at: touched, since: l.first_seen,
      }
      // Jon's own go in his list; everyone else's stay with them. Never folded as old: the Slack watch lets them go itself.
      if (mine) item.section = sectionOf({ text: l.summary, due, waiting: false, touched: now.toISOString(), priority: l.urgent ? 'urgent' : '' }, today)
      else if (l.urgent) item.hot = true
    } else {
      const t = tasks.get(pid)!
      const acts = taskActs(t.state, list.some(k => k.startsWith('desk:')))
      const ownerKey = t.agent && t.agent !== 'jon' ? t.agent : 'jon'
      const text = t.title + ' ' + str(t.detail)
      const waiting = taskWaiting
      item = {
        key: list[0], source: 'task', id: t.id, title: t.title, why: oneLine(t.detail || ''), area: areaOf(t.area, t.title, '', str(t.detail)),
        owner: ownerKey, ownerName: ownerKey === 'jon' ? 'Jon' : x.agentName(ownerKey) || ownerKey, due: t.due, section: 'week', overdue: false,
        waitingOn: waiting ? x.agentName(ownerKey) || ownerKey : '', waitKind: '', main: acts.main, more: acts.more, draft: null, link: t.link, also, updated_at: touched,
      }
      item.waitKind = waiting ? 'agents' : ''
      item.section = sectionOf({ text, due: t.due, waiting, touched, created: t.created_at }, today)
    }
    item.overdue = !!item.due && item.due < today && item.section !== 'waiting'
    if (item.section === 'waiting' && !!item.due && item.due < today) item.hot = true
    items.push(item)
  })
  return { items: sortBoard(groupRows(items, desk, x.mailbox)), strip }
}

/** A sign-in or access alert with no date, older than ALERT_HOURS: it no longer needs Jon today. */
export function staleAlert(it: Pick<DeskItem, 'title' | 'sender' | 'what' | 'due' | 'last_msg_at' | 'created_at'>, now: Date): boolean {
  if (it.due) return false
  if (!isAccessAlert(it.title, it.sender) && mustSee(it.title + ' ' + it.what) !== 'Access or security') return false
  const at = Date.parse(str(it.last_msg_at || it.created_at))
  return Number.isFinite(at) && now.getTime() - at > ALERT_HOURS * 3600_000
}

/** A person's name from a From line or an address: the display name, else the address's local part as words. */
export function nameOf(from: unknown): string {
  const raw = str(from)
  const disp = raw.replace(/<[^>]*>/, '').replace(/"/g, '').trim()
  if (disp && !disp.includes('@')) return disp
  const a = (raw.match(/[^\s<>"]+@[^\s<>"]+/) || [''])[0]
  const local = a.split('@')[0].replace(/[\d_]+/g, ' ').replace(/[.+-]+/g, ' ').trim()
  return local ? local.split(/\s+/).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : a || 'Someone'
}
const SECTION_ORDER = new Map(SECTIONS.map((s, i) => [s.id, i]))
const sameTitle = (t: string) => str(t).toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()
/** Rows about one thing show as one (the desk's 634 grouping): time cards, alerts, bills from one sender, or one person's
 *  threads; plus repeated agent rows with the same title while waiting. Waiting and Old rows group only among themselves. */
export function groupRows(items: BoardItem[], desk: Map<string, DeskItem>, mailbox: string): BoardItem[] {
  const buckets = new Map<string, BoardItem[]>()
  const out: BoardItem[] = []
  for (const it of items) {
    let key = '', title = (n: number) => ''
    if (it.source === 'desk' && !it.also.length && desk.has(it.id)) {
      const d = desk.get(it.id)!
      const gk = groupKey(d)
      // Reminders Jon sent: one row per person they went to (contacts first; the sender is Jon himself).
      const reminderTo = /reminder sent/i.test(d.title) ? str(d.contacts?.[0] || d.draft?.to?.[0] || '') : ''
      const rk = reminderTo ? personKey(reminderTo, mailbox) : ''
      const pk = gk || rk ? '' : personKey(d.sender, mailbox)
      if (gk) { key = 'g:' + gk; title = n => groupTitle(gk, n, d.sender) }
      else if (rk) { const who = d.title.match(/sent to\s+([^:;(\n]+?)\s*(?:[-–:;(]|$)/i)?.[1] || nameOf(reminderTo); key = 'r:' + rk; title = n => `Reminders to ${who}: ${n}`.slice(0, 60) }
      else if (pk) { key = pk; title = n => `${nameOf(d.sender)}: ${n} emails`.slice(0, 60) }
    } else if (it.section === 'waiting' && it.source !== 'desk' && it.source !== 'loop') {
      key = 'same:' + sameTitle(it.title); const t0 = it.title; title = n => `${t0} (${n})`.slice(0, 70)
    }
    if (!key) { out.push(it); continue }
    const lane = it.section === 'waiting' ? 'w|' : it.section === 'old' ? 'o|' : 'a|'
    const b = buckets.get(lane + key) || []; b.push(it); buckets.set(lane + key, b)
    ;(it as any)._title = title
  }
  buckets.forEach((kids, bk) => {
    if (kids.length < 2) { out.push(...kids); return }
    const first = kids[0]
    const section = kids.map(k => k.section).sort((a, b) => SECTION_ORDER.get(a)! - SECTION_ORDER.get(b)!)[0]
    const due = kids.map(k => k.due).filter(Boolean).sort()[0] || null
    const title = ((first as any)._title as (n: number) => string)(kids.length) || first.title
    // Routine folds (time cards, time off, alerts, training) may close in one tap; a person's emails open first.
    const routine = /^.\|g:(Time cards|Time-off requests|Security alerts|Training reminders|Escalation alerts)$/.test(bk)
    const closeAll: Act = { id: 'group_done', label: `Mark all ${kids.length} done`, will: `Closes all ${kids.length} here. Gmail is not touched and nothing is sent.` }
    // A person's group with a written reply: that reply leads as its own row with its own button; the rest stay
    // grouped (GM thread 12-26: a group must never hide the one row that matters).
    const leads = routine ? [] : kids.filter(k => k.draft && (k.main?.id === 'copy_open' || k.main?.id === 'fill_blanks'))
    if (leads.length) {
      const rest = kids.filter(k => !leads.includes(k))
      for (const l of leads) out.push(rest.length ? { ...l, why: l.why + ` · ${rest.length} more from them on the board` } : l)
      if (rest.length === 1) out.push(rest[0])
      else if (rest.length > 1) {
        const t2 = ((first as any)._title as (n: number) => string)(rest.length) || rest[0].title
        const close2: Act = { ...closeAll, label: `Mark all ${rest.length} done`, will: `Closes all ${rest.length} here. Gmail is not touched and nothing is sent.` }
        out.push({ ...rest[0], key: 'group:' + bk, title: t2, why: rest.map(k => k.title).slice(0, 3).join(' · ') + (rest.length > 3 ? ` · and ${rest.length - 3} more` : ''),
          section: rest.map(k => k.section).sort((a, b) => SECTION_ORDER.get(a)! - SECTION_ORDER.get(b)!)[0], due: rest.map(k => k.due).filter(Boolean).sort()[0] || null,
          overdue: rest.some(k => k.overdue), hot: rest.some(k => k.hot), also: [], draft: null, link: null, main: null, more: [close2],
          updated_at: rest.map(k => k.updated_at).sort().slice(-1)[0] || rest[0].updated_at, kids: rest })
      }
      return
    }
    out.push({
      ...first, key: 'group:' + bk, title, why: kids.map(k => k.title).slice(0, 3).join(' · ') + (kids.length > 3 ? ` · and ${kids.length - 3} more` : ''),
      section, due, overdue: kids.some(k => k.overdue), hot: kids.some(k => k.hot), also: [], draft: null, link: null,
      main: routine ? closeAll : null, more: routine ? [] : [closeAll],
      updated_at: kids.map(k => k.updated_at).sort().slice(-1)[0] || first.updated_at, kids,
    })
  })
  for (const it of items) delete (it as any)._title
  return out
}
const oneLine = (s: string) => { const t = str(s).replace(/\s+/g, ' ').trim(); return t.length <= 180 ? t : t.slice(0, 177).replace(/\s+\S*$/, '') + '…' }

/** Inside a section: overdue and earliest date first, then newest touched. */
export function sortBoard(items: BoardItem[]): BoardItem[] {
  const order = new Map(SECTIONS.map((s, i) => [s.id, i]))
  return [...items].sort((a, b) => (order.get(a.section)! - order.get(b.section)!) || (a.due || '9999').localeCompare(b.due || '9999') || b.updated_at.localeCompare(a.updated_at))
}
export function filterBoard(items: BoardItem[], f: { owner?: string; area?: string }): BoardItem[] {
  return items.filter(it => (!f.owner || it.owner === f.owner) && (!f.area || it.area === f.area))
}

/** The due-date picker's choices (spec: now = today, week = Friday, later = +30 days). */
export function dueChoices(today: string): { label: string; day: string }[] {
  const dow = new Date(today + 'T12:00:00Z').getUTCDay()
  const friday = plusDays(today, ((5 - dow + 7) % 7) || 7)
  return [{ label: 'Today', day: today }, { label: 'Tomorrow', day: plusDays(today, 1) }, { label: 'Friday', day: friday }, { label: 'In 30 days', day: plusDays(today, 30) }]
}
