// BOARDS — the rules (Jon, 2026-12-11: "take this and build into Lighthouse and allow users to set up and use the
// board… everyone should have their own board, but a shared one too that we can share in a shared section").
// Pure, importing only other client-safe rules, so the page, the server and plain node
// (lib/__tests__/boards-rules.test.mjs) all read one copy.
//
// Where it comes from: the chief-of-staff kit board (lanes by priority, areas a person names, subtasks, links, the
// email behind a card, a short Claude line on where it stands, unfinished cards roll to today). What changed for
// Lighthouse:
//   - EVERY LOGIN GETS "MY BOARD", private to them. A short setup names it, picks areas, and turns email and roll-over on.
//   - SHARED BOARDS sit in their own section: the owner names the people who see and edit them. Tasks & Projects is
//     the first shared board, read from its own table (board_items) so the briefs and the offline-listing sync never
//     see a private card.
//   - THE HOURLY RUN (7 AM–7 PM New York) is Lighthouse's, not a chat's: starred email becomes cards, the thread behind
//     each open email card gets a fresh Claude line when something new arrives, late cards roll to today.
import { cleanLink, linkLabel } from './board-rules'
import { cleanEmoji } from './boards-sources-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))

export const BOARDS_PATH = '/boards'
/** The agent desk lives on My Boards now (Jon, 2026-12-11: "the agent desk and my board should combine"). /agents redirects here. */
export const AGENTS_PATH = '/boards?b=agents'
export const DEFAULT_NAME = 'To Do'

// ── Lanes ───────────────────────────────────────────────────────────────────────────────────────
export const BUCKETS = [
  { id: 'inbox', name: 'Unassigned', hint: 'New, not sorted yet. Email cards land here.' },
  { id: 'high', name: 'High priority', hint: '' },
  { id: 'med', name: 'Medium priority', hint: '' },
  { id: 'low', name: 'Low priority', hint: '' },
  { id: 'air', name: 'Up in the air', hint: 'No action needed soon.' },
  { id: 'claude', name: 'From Claude', hint: 'Asks from agents. Give one a priority to move it onto your list.' },
] as const
export type Bucket = typeof BUCKETS[number]['id']
export const BUCKET_IDS = BUCKETS.map(b => b.id) as Bucket[]
export const bucketOf = (v: unknown): Bucket => ((BUCKET_IDS as string[]).includes(str(v)) ? str(v) as Bucket : 'inbox')

// ── Priority (Jon, 2026-12-12: "there's no priority") ──────────────────────────────────────────────
/** Every card can carry one, whatever lane it is in. Null is "not set". */
export const PRIORITIES = [
  { id: 'high', name: 'High', tone: 'roseSolid' },
  { id: 'med', name: 'Medium', tone: 'amber' },
  { id: 'low', name: 'Low', tone: 'sky' },
] as const
export type Priority = typeof PRIORITIES[number]['id']
export const priorityOf = (v: unknown): Priority | null => (['high', 'med', 'low'].includes(str(v)) ? str(v) as Priority : null)
const PRIORITY_RANK: Record<string, number> = { high: 0, med: 1, low: 2 }
export const priorityRank = (p: unknown) => PRIORITY_RANK[str(p)] ?? 3
/**
 * Lane and priority kept in step. Moving to a priority lane sets the priority; setting a priority on an Unassigned or
 * From Claude card moves it to that lane (the From Claude hint promises this); Up in the air keeps its lane.
 * Returns the fields to write, or {} when nothing follows.
 */
export function priorityLanePatch(cur: { bucket: string; priority: string | null }, p: { bucket?: unknown; priority?: unknown }): { bucket?: Bucket; priority?: Priority | null } {
  const out: { bucket?: Bucket; priority?: Priority | null } = {}
  if (p.bucket !== undefined) {
    const b = bucketOf(p.bucket)
    out.bucket = b
    if (b === 'high' || b === 'med' || b === 'low') out.priority = b
    else if (p.priority !== undefined) out.priority = priorityOf(p.priority)
    return out
  }
  if (p.priority !== undefined) {
    const pr = priorityOf(p.priority)
    out.priority = pr
    if (pr && cur.bucket !== 'air') out.bucket = pr
    else if (!pr && (cur.bucket === 'high' || cur.bucket === 'med' || cur.bucket === 'low')) out.bucket = 'inbox'
  }
  return out
}
/** The Agent desk's priorities as card priorities. */
export const priorityFromDesk = (v: unknown): Priority | null => (v === 'now' ? 'high' : v === 'week' ? 'med' : v === 'later' ? 'low' : null)
export const deskFromPriority = (p: unknown): 'now' | 'week' | 'later' | null => (p === 'high' ? 'now' : p === 'med' ? 'week' : p === 'low' ? 'later' : null)

// ── Photos and videos ───────────────────────────────────────────────────────────────────────────
export const MEDIA_MAX = 20
export const IMAGE_MAX_BYTES = 15 * 1024 * 1024
export const VIDEO_MAX_BYTES = 150 * 1024 * 1024
export const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'gif']
export const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm']
export type Media = { id: string; kind: 'image' | 'video'; path: string; thumb: string | null; name: string; mime: string; size: number; w: number | null; h: number | null; dur: number | null; by: string; at: string }
const MEDIA_PATH = /^cards\/[0-9a-f-]{36}\/[a-z0-9]{6,40}\.(jpg|jpeg|png|webp|heic|heif|gif|mp4|mov|m4v|webm)$/
export const mediaPathOk = (path: unknown, cardId?: string) => MEDIA_PATH.test(str(path)) && (!cardId || str(path).startsWith('cards/' + cardId + '/'))
const num = (v: unknown, max: number) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n * 10) / 10, max) : null }
/** Media as stored: known kinds, our own paths only, at most 20. */
export function cleanMedia(input: unknown, cardId?: string): Media[] {
  const out: Media[] = []
  const seen = new Set<string>()
  for (const x of Array.isArray(input) ? input : []) {
    const m = x as any
    const kind = m?.kind === 'video' ? 'video' : m?.kind === 'image' ? 'image' : null
    if (!kind || !mediaPathOk(m.path, cardId) || seen.has(str(m.path))) continue
    seen.add(str(m.path))
    out.push({
      id: str(m.id).replace(/[^a-z0-9]/gi, '').slice(0, 20) || rid(), kind, path: str(m.path),
      thumb: mediaPathOk(m.thumb, cardId) ? str(m.thumb) : null,
      name: str(m.name).replace(/[\u0000-\u001f]/g, '').slice(0, 120) || (kind === 'video' ? 'Video' : 'Photo'),
      mime: str(m.mime).slice(0, 60), size: num(m.size, 1e10) || 0, w: num(m.w, 20000), h: num(m.h, 20000), dur: num(m.dur, 36000),
      by: str(m.by).slice(0, 120), at: str(m.at).slice(0, 40),
    })
    if (out.length >= MEDIA_MAX) break
  }
  return out
}

/** Tasks & Projects keeps its four priorities; in the board view they are its lanes. */
export const TEAM_LANES = [
  { id: 'urgent', name: 'Urgent' }, { id: 'high', name: 'High' }, { id: 'normal', name: 'Normal' }, { id: 'low', name: 'Low' },
] as const

// ── Areas ───────────────────────────────────────────────────────────────────────────────────────
export const AREA_COLORS = ['sky', 'violet', 'emerald', 'amber', 'rose', 'slate'] as const
export type AreaColor = typeof AREA_COLORS[number]
export type Area = { id: string; name: string; color: AreaColor }
const slug = (s: string) => str(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24)

/** Areas as a person typed them: named, one id each, at most 12. Ids already on cards are kept. */
export function cleanAreas(input: unknown): Area[] {
  const out: Area[] = []
  const seen = new Set<string>()
  for (const x of Array.isArray(input) ? input : []) {
    const name = str(typeof x === 'string' ? x : (x as any)?.name).trim().slice(0, 40)
    if (!name) continue
    let id = slug(str((x as any)?.id)) || slug(name) || 'area'
    let n = 2
    while (seen.has(id)) id = (slug(name) || 'area') + '-' + n++
    seen.add(id)
    const c = str((x as any)?.color)
    out.push({ id, name, color: ((AREA_COLORS as readonly string[]).includes(c) ? c : AREA_COLORS[out.length % AREA_COLORS.length]) as AreaColor })
    if (out.length >= 12) break
  }
  return out
}

// ── Settings ────────────────────────────────────────────────────────────────────────────────────
export type BoardSettings = {
  setupDone: boolean
  rollover: boolean           // unfinished cards move to today
  gmail: boolean              // starred email becomes cards (personal boards)
  summaries: boolean          // a Claude line on each email card (and each Slack card)
  // SOURCES (Jon, 2026-12-11, lib/boards-sources-rules): each a plain on/off, personal boards only, read only.
  slack: boolean              // Slack messages that mention the person or that they react to with slackEmoji
  slackEmoji: string          // the reaction that turns a message into a card (no colons)
  work: boolean               // their Breezeway tasks, glitches and approvals
  money: boolean              // Revenue App pace and net cards (only when the money switch lets them)
  gmailStatus?: string        // what the last run found: 'ok' or why it could not read the mailbox
  sourceStatus?: Record<string, string>  // the same, per source ('slack', 'work', 'money'): 'ok' or why not
  lastSweepAt?: string
}
export const DEFAULT_SETTINGS: BoardSettings = { setupDone: false, rollover: true, gmail: false, summaries: true, slack: false, slackEmoji: 'pushpin', work: false, money: false }
export function cleanSettings(input: unknown, prev: Partial<BoardSettings> = {}): BoardSettings {
  const i = (input && typeof input === 'object' ? input : {}) as any
  const pick = (k: keyof BoardSettings, d: boolean) => (typeof i[k] === 'boolean' ? i[k] : typeof (prev as any)[k] === 'boolean' ? (prev as any)[k] : d)
  const out: BoardSettings = {
    setupDone: pick('setupDone', false), rollover: pick('rollover', true), gmail: pick('gmail', false), summaries: pick('summaries', true),
    slack: pick('slack', false), slackEmoji: cleanEmoji(typeof i.slackEmoji === 'string' ? i.slackEmoji : prev.slackEmoji), work: pick('work', false), money: pick('money', false),
  }
  // Written by the hourly run only; carried over, never taken from a request.
  if (prev.gmailStatus) out.gmailStatus = str(prev.gmailStatus).slice(0, 200)
  if (prev.lastSweepAt) out.lastSweepAt = str(prev.lastSweepAt)
  if (prev.sourceStatus && typeof prev.sourceStatus === 'object') {
    const ss: Record<string, string> = {}
    for (const k of ['slack', 'work', 'money']) if (typeof (prev.sourceStatus as any)[k] === 'string') ss[k] = str((prev.sourceStatus as any)[k]).slice(0, 200)
    if (Object.keys(ss).length) out.sourceStatus = ss
  }
  return out
}

// ── Who sees what ───────────────────────────────────────────────────────────────────────────────
export type BoardLite = { kind: 'personal' | 'shared'; owner_email: string; members: string[] }
const low = (s: unknown) => str(s).trim().toLowerCase()
/** A personal board is its owner's alone. A shared board is its owner's and its members'. */
export function canSee(b: BoardLite, email: string): boolean {
  const e = low(email)
  if (!e) return false
  if (low(b.owner_email) === e) return true
  return b.kind === 'shared' && (b.members || []).map(low).includes(e)
}
/** Renaming, areas, settings, who it is shared with, deleting: the owner. Cards: anyone who sees it. */
export const canManage = (b: BoardLite, email: string) => !!low(email) && low(b.owner_email) === low(email)

/** The people a shared board is shared with: Lighthouse-looking emails, not the owner, at most 50. */
export function cleanMembers(input: unknown, owner: string): string[] {
  const o = low(owner)
  const raw = Array.isArray(input) ? input : str(input).split(/[\s,;]+/)
  return Array.from(new Set(raw.map(low).filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) && e !== o))).slice(0, 50)
}

// ── A card's parts ──────────────────────────────────────────────────────────────────────────────
export type Sub = { id: string; title: string; done: boolean; due: string | null }
export type CardLink = { id: string; label: string; url: string }
/** A real calendar day (YYYY-MM-DD), or null. The shape alone lets 2026-02-30 through to Postgres, which refuses it. */
export function validDate(v: unknown): string | null {
  const s = str(v)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = new Date(s + 'T12:00:00Z')
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null
}
const dateOf = validDate
const rid = () => Math.random().toString(36).slice(2, 10)

export function cleanSubs(input: unknown): Sub[] {
  const out: Sub[] = []
  for (const x of Array.isArray(input) ? input : []) {
    const title = str((x as any)?.title).trim().slice(0, 300)
    if (!title) continue
    out.push({ id: str((x as any)?.id).slice(0, 20) || rid(), title, done: (x as any)?.done === true, due: dateOf((x as any)?.due) })
    if (out.length >= 50) break
  }
  return out
}

/** Links a person or an agent attached. Each must be a page in Lighthouse or a plain web address. */
export function cleanCardLinks(input: unknown, extraHosts: string[] = []): CardLink[] {
  const out: CardLink[] = []
  for (const x of Array.isArray(input) ? input : []) {
    const l = cleanLink((x as any)?.url, extraHosts)
    if (!l) continue
    out.push({ id: str((x as any)?.id).slice(0, 20) || rid(), url: l.url, label: str((x as any)?.label).trim().slice(0, 120) || linkLabel(l.url) })
    if (out.length >= 30) break
  }
  return out
}

// ── Roll-over ───────────────────────────────────────────────────────────────────────────────────
export type RollCard = { done: boolean; due_on: string | null; due0: string | null; subs: Sub[] }
/**
 * What roll-over changes on one card, or null when nothing: a card not done and due before today moves to today,
 * keeping its first due date in due0; its open subtasks the same way. Done cards and cards with no date stay put.
 */
export function rolloverPatch(c: RollCard, today: string): { due_on?: string; due0?: string; subs?: Sub[] } | null {
  if (c.done) return null
  const out: { due_on?: string; due0?: string; subs?: Sub[] } = {}
  if (c.due_on && c.due_on < today) { out.due_on = today; if (!c.due0) out.due0 = c.due_on }
  let moved = false
  const subs = (c.subs || []).map(s => (!s.done && s.due && s.due < today ? (moved = true, { ...s, due: today }) : s))
  if (moved) out.subs = subs
  return Object.keys(out).length ? out : null
}

// ── Email ───────────────────────────────────────────────────────────────────────────────────────
/** Starred mail from the last 30 days, or anything labelled TODO. Older stars stay out: years of stars would bury a new board. */
// Promotions and social are left out: a starred coupon is not a to-do.
export const GMAIL_QUERY = '(label:todo OR (is:starred newer_than:30d)) -category:promotions -category:social'
export const threadLink = (threadId: string) => 'https://mail.google.com/mail/u/0/#all/' + encodeURIComponent(threadId)
export const cleanSubject = (s: unknown) => str(s).replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim().slice(0, 300) || '(no subject)'
/** The sender's name, or the address when there is no name. */
export function senderName(from: unknown): string {
  const s = str(from).trim()
  const m = s.match(/^\s*"?([^"<]+?)"?\s*<([^>]+)>/)
  return (m ? m[1].trim() : s).slice(0, 80)
}
export type NewThread = { id: string; subject: string; from: string; labelIds?: string[] }
/** High when Gmail marked the first message Important or the subject says it is urgent; otherwise not set. */
export const emailPriority = (subject: unknown, labelIds?: unknown): Priority | null =>
  (Array.isArray(labelIds) && labelIds.includes('IMPORTANT')) || /\b(urgent|asap|action required)\b/i.test(str(subject)) ? 'high' : null
/** The cards to make from the threads a search found: one per thread not already on the board, finished or not. */
export function cardsFromThreads(threads: NewThread[], have: Set<string>, area: string | null): {
  title: string; notes: string; bucket: Bucket; priority: Priority | null; area: string | null; thread_id: string; links: CardLink[]; src: string
}[] {
  const out: ReturnType<typeof cardsFromThreads> = []
  const seen = new Set(have)
  for (const t of threads) {
    if (!t.id || seen.has(t.id)) continue
    seen.add(t.id)
    const title = cleanSubject(t.subject)
    // An urgent one goes straight to High priority (lane and priority in step); the rest wait in Unassigned.
    const priority = emailPriority(t.subject, t.labelIds)
    out.push({ title, notes: t.from ? 'Email from ' + senderName(t.from) : '', bucket: priority || 'inbox', priority, area, thread_id: t.id, links: [{ id: rid(), label: title.slice(0, 120), url: threadLink(t.id) }], src: 'gmail' })
  }
  return out
}

/** The hourly run works 7 AM to 7 PM New York time. */
export function inSweepHours(d: Date): boolean {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(d))
  return h >= 7 && h <= 19
}

// ── The Claude line ─────────────────────────────────────────────────────────────────────────────
export const SUMMARY_PROMPT = [
  'You write the status line on a to-do card. You get the card title and the email thread behind it, newest message last.',
  'Write 2 to 4 plain sentences: who said what last, what is still open, and whose move it is now. Say the date of the last message.',
  'If the thread shows the task is plainly finished, start with "Looks finished:" and say why.',
  'Never include door codes, lock codes, passwords, guest names or card numbers. Write only the sentences, no heading.',
].join(' ')
/** An agent's dated status line (noteCard): "Dec 12 (Eve): …". */
const AGENT_LINE = /^[A-Z][a-z]{2} \d{1,2} \([^)\n]{1,30}\): /
/**
 * A new Claude line (or desk detail) under the agents' dated lines: a fresh summary never wipes what an agent said.
 * The three newest agent lines are kept; the rest of the old summary is replaced.
 */
export function withAgentLines(prev: unknown, fresh: unknown): string | null {
  const lines = str(prev).split('\n').filter(l => AGENT_LINE.test(l)).slice(0, 3)
  const body = str(fresh).trim()
  const out = [...lines, ...(body ? [body] : [])].join('\n').slice(0, 1400)
  return out || null
}
/** The model's answer, tidied: plain text, at most 700 characters. */
export function cleanSummary(s: unknown): string {
  return str(s).replace(/^\s*(summary|status)\s*:\s*/i, '').replace(/\s+\n/g, '\n').trim().slice(0, 700)
}

// ── Order ───────────────────────────────────────────────────────────────────────────────────────
export type SortCard = { done: boolean; due_on: string | null; sort: number; created_at: string; priority?: string | null }
/** Open first; then priority (high, medium, low, none); then by due date (none last); then the order a person set; then newest first. */
export function sortCards<T extends SortCard>(cards: T[]): T[] {
  return cards.slice().sort((a, b) => (Number(a.done) - Number(b.done))
    || (priorityRank(a.priority) - priorityRank(b.priority))
    || ((a.due_on || '9999') < (b.due_on || '9999') ? -1 : (a.due_on || '9999') > (b.due_on || '9999') ? 1 : 0)
    || (a.sort - b.sort) || (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
}

// ── YOUR AGENTS ON YOUR BOARD (Jon, 2026-12-11: "make sure my agents are connected to the board. Have Eve, but allow
// Eve to be able communicate"). What the agent team needs from Jon (Agent desk tasks in 'needs') shows on his
// My board in the From Claude lane, one card per task, keyed 'agent:<task id>' so a run never makes it twice.
// Finishing the card finishes the task on the Agent desk, and the Chief of Staff sees it in the feed.
export const AGENT_PREFIX = 'agent:'
export const isAgentCard = (threadId: string | null | undefined) => typeof threadId === 'string' && threadId.startsWith(AGENT_PREFIX)
export const agentTaskId = (threadId: string | null | undefined) => (isAgentCard(threadId) ? String(threadId).slice(AGENT_PREFIX.length) : '')
export type AgentTask = { id: string; title: string; detail: string | null; agent: string | null; due: string | null; link: string | null; priority?: string | null; updated_at?: string | null }
export function cardFromAgentTask(t: AgentTask, agentName: (key: string) => string): {
  title: string; bucket: 'claude'; priority: Priority | null; due_on: string | null; due0: string | null; links: { id: string; label: string; url: string }[]
  summary: string | null; src: string; thread_id: string
} {
  const links = [{ id: 'desk', label: 'Agents', url: AGENTS_PATH }]
  const l = typeof t.link === 'string' ? t.link.trim() : ''
  // Through cleanLink: a plain web address or a Lighthouse path, never '//host' or '/\\host'.
  const ok = l ? cleanLink(l) : null
  if (ok) links.push({ id: 'task', label: 'Open', url: ok.url.slice(0, 500) })
  const due = validDate(String(t.due || '').slice(0, 10))
  const detail = typeof t.detail === 'string' ? t.detail.replace(/\s+/g, ' ').trim() : ''
  return {
    title: String(t.title || 'Agent task').trim().slice(0, 300),
    bucket: 'claude', priority: priorityFromDesk(t.priority), due_on: due, due0: null, links,
    summary: detail ? cleanSummary(detail) : null,
    src: agentName(String(t.agent || '')) || 'Agent', thread_id: AGENT_PREFIX + t.id,
  }
}
