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
import { cleanPreset, type Preset } from './boards-presets-rules'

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
  // ROLE AND MARKET PRESET (Jon, 2026-12-12; lib/boards-presets-rules): set by an admin, never by the person.
  preset?: Preset
}
export const DEFAULT_SETTINGS: BoardSettings = { setupDone: false, rollover: true, gmail: false, summaries: true, slack: false, slackEmoji: 'pushpin', work: false, money: false }
/**
 * Settings as stored. `opts.preset` is ONLY for the admin path (lib/boards-presets applyPreset): there the preset comes
 * from the input (null or an unusable one clears it). Everywhere else, the person's own setup and settings included,
 * the stored preset is carried over and whatever preset a request sent is ignored: a person cannot change their own
 * role or markets. They still change their areas and sources.
 */
export function cleanSettings(input: unknown, prev: Partial<BoardSettings> = {}, opts: { preset?: boolean } = {}): BoardSettings {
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
  const preset = cleanPreset(opts.preset ? i.preset : prev.preset)
  if (preset) out.preset = preset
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
export const GMAIL_QUERY = '(label:todo OR (is:starred newer_than:30d)) -category:promotions -category:social -in:drafts'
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
  'Write ONE plain sentence: who wants what, and the next step (whose move it is). Name people by first name.',
  'No times, no time zones, no "last message" preamble, no commentary on whether it is finished unless it plainly is.',
  'If the thread shows the task is plainly finished, start with "Looks finished:" and say why in the same sentence.',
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
/** A stored summary tidied again by today's rules: agents' dated lines kept as written, the rest through cleanSummary. */
export function tidyStoredSummary(prev: unknown): string | null {
  const lines = str(prev).split('\n')
  const agent = lines.filter(l => AGENT_LINE.test(l))
  const rest = cleanSummary(lines.filter(l => !AGENT_LINE.test(l)).join('\n'))
  const out = [...agent, ...(rest ? [rest] : [])].join('\n').slice(0, 1400)
  return out || null
}
/** The model's answer, tidied: plain text, at most 700 characters. */
// Jon 12-12 ("review and fix my board"): no file paths, PR or migration numbers, click paths, setting keys or model
// meta text ("Looks finished: no", "Last message: … UTC") on a card. Nothing readable left = no summary.
const JUNK: RegExp[] = [
  /\s*\([^()]*?(?:\/mnt|\/home|\/tmp|\/var|\/Users)\/[^()]*\)/g,                 // (see /mnt/…)
  /\s*(?:\/mnt|\/home|\/tmp|\/var|\/Users)\/[^\s)]*/g,                              // file paths
  /\s*\(?\b(?:PRs?|pull request)\s*#?\d+(?:\s*(?:,|and|\/|&)\s*#?\d+)*\)?/gi,   // PR 123, PRs 12 and 14
  /\s*\(?\bmigrations?\s*#?\d+(?:\s*(?:,|and|\/|&)\s*#?\d+)*\)?/gi,           // migration 216
  /\s*\(?\b[A-Za-z][\w&-]*(?:\s*>\s*[A-Za-z][\w&-]*(?: [A-Za-z][\w&-]*)?){2,}\)?/g,  // GitHub > repo > Settings > …
  /\s*\(?\bapp_settings\s+[\w.]+\)?/gi, /\s*\(?\b[a-z]+(?:_[a-z0-9]+)+\.[a-z_][\w.]*\)?/g, // app_settings x.y, some_key.field
  /\s*\b(?:at\s+)?\d{1,2}:\d{2}\s*UTC\b/gi, /\s*\bUTC\b/g,                       // UTC times
]
export function cleanSummary(s: unknown): string {
  let t = str(s).replace(/^\s*(summary|status)\s*:\s*/i, '')
  // Model meta: "Looks finished: no, not finished, but …" → the rest; "Looks finished: yes …" stays (it is the news).
  t = t.replace(/^\s*looks finished:\s*(?:no|not (?:yet|finished))[,.;:]?\s*(?:(?:it is )?not (?:yet )?finished[,.;:]?\s*)?(?:but\s+)?/i, '')
  t = t.replace(/^\s*last message:\s*/i, '')
  for (const re of JUNK) t = t.replace(re, '')
  t = t.replace(/\(\s*\)/g, '').replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.;:])/g, '$1').replace(/([,;:])(?=[,.;:])/g, '').replace(/\s+\n/g, '\n').trim()
  t = t.replace(/^[,.;:\s-]+/, '')
  if (t) t = t[0].toUpperCase() + t.slice(1)
  return /[A-Za-z]{3}/.test(t) ? t.slice(0, 700) : ''
}
/** A due day from the desk's priority, counted from today (YYYY-MM-DD in Miami): now = today, week = the coming Friday
 *  (today when it is Friday), later = 30 days out. Null for no priority. */
export function dueFromDeskPriority(p: unknown, today: string): string | null {
  if (!validDate(today)) return null
  const d = new Date(today + 'T12:00:00Z')
  if (p === 'now') return today
  if (p === 'week') { d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7)); return d.toISOString().slice(0, 10) }
  if (p === 'later') { d.setUTCDate(d.getUTCDate() + 30); return d.toISOString().slice(0, 10) }
  return null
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
export type AgentTask = { id: string; title: string; detail: string | null; agent: string | null; due: string | null; link: string | null; priority?: string | null; updated_at?: string | null; source?: string | null }
export function cardFromAgentTask(t: AgentTask, agentName: (key: string) => string = k => deskCardFrom(k), today?: string): {
  title: string; bucket: 'claude'; priority: Priority | null; due_on: string | null; due0: string | null; links: { id: string; label: string; url: string }[]
  summary: string | null; src: string; thread_id: string
} {
  const links = [{ id: 'desk', label: 'Agents', url: AGENTS_PATH }]
  const l = typeof t.link === 'string' ? t.link.trim() : ''
  // Through cleanLink: a plain web address or a Lighthouse path, never '//host' or '/\\host'.
  const ok = l ? cleanLink(l) : null
  if (ok) links.push({ id: 'task', label: 'Open', url: ok.url.slice(0, 500) })
  // No date on the desk: one from its priority (now = today, week = this Friday, later = +30 days; Jon 12-12).
  const due = validDate(String(t.due || '').slice(0, 10)) || (today ? dueFromDeskPriority(t.priority, today) : null)
  const detail = typeof t.detail === 'string' ? t.detail.replace(/\s+/g, ' ').trim() : ''
  return {
    title: String(t.title || 'Agent task').trim().slice(0, 300),
    bucket: 'claude', priority: priorityFromDesk(t.priority), due_on: due, due0: null, links,
    summary: (detail && cleanSummary(detail)) || null,
    src: deskCardFrom(t.agent, t.source) || agentName(String(t.agent || '')), thread_id: AGENT_PREFIX + t.id,
  }
}

// ── HANDING A CARD TO AN AGENT, AND BACK (Jon, 2026-12-12; lib/boards-agents, migration 220) ─────────────────────────
// The other direction: Jon gives any card on his board to one of his agents. That makes a desk task (state 'doing',
// source 'board') linked to the card: a plain card gets thread_id 'agent:<task id>'; a card from email or Slack keeps
// its own thread_id and is linked by board_cards.agent_task. While the task is doing / next the card stays open with
// "With <agent>"; the agent's desk updates land on the card as dated lines; 'needs' shows "<agent> needs you"; 'done'
// closes the card (done_by 'agent desk'). Jon answers from the card ("Reply to <agent>"): a 'decision' event on the desk.
// The imports sit here, with the part that uses them: both are plain data and rules with no imports of their own.
import { DESK_AGENTS as AGENTS_ON_DESK, DESK_AREAS as AREAS_ON_DESK } from './agent-desk'
import { APPROVAL_REF } from './agent-ops-rules'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** The rolling card for agent_ops rows waiting on Jon's yes (made by syncAgentDesk, never a desk task). */
export const AGENT_OPS_KEY = AGENT_PREFIX + 'ops'
/** Eve's rolling approvals card (lib/boards-sources-rules eveApprovalsCard, work source). */
export const EVE_APPROVALS_KEY = 'lh:eve-approvals'
/** Cards whose drawer lists the approvals behind them. */
export const isApprovalsCard = (threadId: unknown) => threadId === AGENT_OPS_KEY || threadId === EVE_APPROVALS_KEY
/** The agents a card can go to, the Chief of Staff (Eve) first. Jon is not an agent. */
// Desk names read "Max · Builder"; in a sentence ("With Max", "Max needs you") only the first name is used.
export const HANDOFF_AGENTS = AGENTS_ON_DESK.map(a => ({ key: a.key, name: a.name.split(' · ')[0], full: a.name, role: a.role }))
export const handoffAgentName = (key: unknown) => HANDOFF_AGENTS.find(a => a.key === key)?.name || ''
/** The "From" on a desk card: the agent's name and role ("Max · Builder"). A task aimed at Jon ('jon') shows the agent
 *  that asked (its source), else Eve, who keeps the ledger of his asks. Never the bare word "Agent" (Jon 12-12). */
export function deskCardFrom(agent: unknown, source?: unknown): string {
  const full = (k: unknown) => HANDOFF_AGENTS.find(a => a.key === k)?.full || ''
  if (agent === 'jon' || !full(agent)) return full(source) || full('eve')
  return full(agent)
}
/** The desk task a card follows: its own column first (a card handed over again), else its 'agent:<id>' key. '' for none. */
export function linkedTaskId(c: { thread_id?: string | null; agent_task?: string | null }): string {
  const own = str(c.agent_task)
  if (UUID.test(own)) return own
  const t = agentTaskId(c.thread_id)
  return UUID.test(t) ? t : ''
}
/** Where the card is, for the agent: a path on Lighthouse (and the full address when the site's https origin is known). */
export const cardPath = (cardId: string) => '/boards?b=me&card=' + encodeURIComponent(cardId)

/** The desk area for a card: by its area's name (or id) when it names one of the desk's, else by where it came from. */
export function deskAreaFor(area: { id?: string | null; name?: string | null } | null, source: unknown): string {
  const words = [str(area?.name), str(area?.id)].map(s => s.toLowerCase().trim()).filter(Boolean)
  for (const w of words) {
    const hit = AREAS_ON_DESK.find(d => d.key === w || d.label.toLowerCase() === w || d.label.toLowerCase().split(/\s*&\s*|\s+and\s+/).includes(w))
    if (hit) return hit.key
  }
  const SYN: [RegExp, string][] = [[/statement/, 'statements'], [/billable/, 'billables'], [/onboard/, 'onboarding'], [/guest|review/, 'guests'], [/revenue|pricing|money|finance/, 'revenue'], [/marketing|sales|ads?\b/, 'marketing'], [/staff|team|hiring|hr\b/, 'team'], [/ops|propert|maint|clean/, 'ops'], [/mail/, 'email'], [/slack/, 'slack']]
  for (const w of words) for (const [re, key] of SYN) if (re.test(w)) return key
  if (source === 'gmail') return 'email'
  if (source === 'slack') return 'slack'
  if (source === 'money') return 'revenue'
  if (source === 'work') return 'ops'
  return 'other'
}

export type HandoffCard = { id: string; title: string; notes: string | null; priority: string | null; area: { id?: string | null; name?: string | null } | null; source: unknown }
/** The desk task a handed-over card becomes. `origin` is the site's https origin, when known: the link goes there. */
export function taskFromCard(c: HandoffCard, agent: string, instruction: unknown, origin: string): {
  title: string; detail: string; agent: string; state: 'doing'; area: string; priority: 'now' | 'week' | 'later'; source: 'board'; link: string | null
} {
  const path = cardPath(c.id)
  const full = /^https:\/\/[^/\s]+$/.test(origin) ? origin + path : ''
  const ask = str(instruction).trim().slice(0, 1000)
  const notes = str(c.notes).trim()
  const tail = ['Card on Jon\'s board: ' + (full || path)]
  const head = [ask ? 'Jon: ' + ask : '', notes ? 'Card notes: ' + notes : ''].filter(Boolean).join('\n\n')
  // The link back to the card always survives the 2,000-character cut.
  const detail = (head ? head.slice(0, 1990 - tail[0].length) + '\n\n' : '') + tail[0]
  return {
    title: str(c.title).trim().slice(0, 300) || 'Card from the board', detail, agent, state: 'doing',
    area: deskAreaFor(c.area, c.source), priority: deskFromPriority(c.priority) || 'week', source: 'board', link: full || null,
  }
}

/** "Dec 12" in New York: the stamp on every dated line. */
export const dayStamp = (at: unknown) => { const d = new Date(str(at) || Date.now()); return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }).format(Number.isFinite(d.getTime()) ? d : new Date()) }
/** One dated line: "Dec 12 (Builder): …", on one line, in the shape withAgentLines keeps. */
export function agentLine(at: unknown, who: unknown, text: unknown): string {
  const name = str(who).replace(/[()\n]/g, '').trim().slice(0, 30) || 'Agent'
  return dayStamp(at) + ' (' + name + '): ' + str(text).replace(/\s+/g, ' ').trim().slice(0, 300)
}
/** New dated lines on top of a card's summary. Older agent lines under them (three kept in all, newest first); the rest of the summary stays below. */
export function withLinesOnTop(prev: unknown, lines: string[]): string | null {
  const p = str(prev)
  const body = p.split('\n').filter(l => !AGENT_LINE.test(l)).join('\n').trim()
  return withAgentLines([...lines.filter(l => AGENT_LINE.test(l)), p].join('\n'), body)
}

/** Lines Lighthouse itself writes to the desk feed: never copied back onto the card as if an agent said them. */
const OURS = /^(Jon (handed|replied|gave)\b|Finished on |Reopened on )/
export type DeskEvent = { at: string; agent: string | null; kind: string; title: string; task_id: string | null }
/**
 * The agent's own status lines for one card: desk events of kind update or result, newer than what the card has
 * seen, not written by Lighthouse. Newest first (that is how they sit on the card), at most three, and the newest `at`.
 */
export function deskLines(events: DeskEvent[], seen: string | null, taskAgent: string | null): { lines: string[]; seen: string | null } {
  const since = seen ? Date.parse(seen) : 0
  const fresh = events.filter(e => (e.kind === 'update' || e.kind === 'result') && Date.parse(e.at) > since && !OURS.test(str(e.title).trim()) && str(e.title).trim())
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  if (!fresh.length) return { lines: [], seen }
  const name = (k: string | null) => handoffAgentName(k || taskAgent) || 'Agent'
  return { lines: fresh.slice(0, 3).map(e => agentLine(e.at, name(e.agent), (e.kind === 'result' ? 'Done: ' : '') + e.title)), seen: fresh[0].at }
}

/**
 * What the hourly run does to a linked card, from its task's state:
 *   needs        the card is open (one the desk closed comes back; one Jon finished stays his);
 *   doing, next  a card that FOLLOWS the task (handed over from the board, or answered from it) stays open, coming back
 *                if the desk closed it; a desk card nobody answered closes as before (the desk moved it on);
 *   done, gone   the card closes (done_by 'agent desk'). Jon reopening it puts the task back in 'needs' (agentCardChanged).
 */
export function deskCardFate(state: string | null | undefined, follows: boolean, card: { done: boolean; done_by: string | null }): 'reopen' | 'close' | null {
  const closedByDesk = card.done && card.done_by === 'agent desk'
  if (state === 'needs') return closedByDesk ? 'reopen' : null
  if ((state === 'doing' || state === 'next') && follows) return closedByDesk ? 'reopen' : null
  return card.done ? null : 'close'
}

/** What the page shows for a card linked to a desk task. */
export type AgentLink = { task: string; key: string; name: string; state: 'needs' | 'doing' | 'next' | 'done' }
export function agentBadge(a: AgentLink | null | undefined): { label: string; tone: 'violet' | 'amber' | 'slate' } | null {
  if (!a) return null
  if (a.state === 'needs') return { label: (a.name || 'Agent') + ' needs you', tone: 'amber' }
  if (a.state === 'doing' || a.state === 'next') return { label: 'With ' + (a.name || 'agent'), tone: 'violet' }
  return null
}

// ── Approvals on the board ──────────────────────────────────────────────────────────────────────
/** Eve's proposals the approvals card counts (the same filter as syncWork): drafts and action asks, not expired, not deferred. */
export function eveWaiting<T extends { kind: string; payload: any; expires_at?: string | null }>(rows: T[], now = Date.now()): T[] {
  return rows.filter(x => !(x.expires_at && Date.parse(x.expires_at) < now) && x?.payload?.type !== 'deferred' && !(x.kind === 'ask' && x?.payload?.type !== 'action'))
}
/**
 * agent_ops rows waiting on Jon's yes: live rows queued without a valid approval_ref, and live rows the queue blocked
 * for want of one in the last 7 days. Dry rows never wait. A yes is only ever the cmsg_ id of Jon's chat message, so the
 * board never approves these: it sends Jon to the chat, and can only decline.
 */
export function opsWaiting<T extends { dry: boolean; status: string; approval_ref?: string | null; created_at?: string | null; ran_at?: string | null; result?: any }>(rows: T[], now = Date.now()): T[] {
  const week = now - 7 * 86400_000
  return rows.filter(r => {
    if (r.dry) return false
    if (r.status === 'queued') return !APPROVAL_REF.test(str(r.approval_ref))
    if (r.status !== 'blocked') return false
    const at = Date.parse(str(r.ran_at || r.created_at))
    return Number.isFinite(at) && at >= week && /approv/i.test(str(r.result?.error))
  })
}
/** The Chief of Staff's chat: where an agent_ops yes is given. */
export const EVE_CHAT = AGENTS_ON_DESK.find(a => a.key === 'eve')?.chat || ''
/** The rolling card for agent_ops rows waiting on a yes. */
export function opsCard(n: number): { title: string; bucket: 'claude'; priority: 'high'; links: CardLink[]; src: string; thread_id: string; notes: string } | null {
  if (!(n > 0)) return null
  return {
    title: n === 1 ? '1 agent action waits for your yes' : n + ' agent actions wait for your yes', bucket: 'claude', priority: 'high',
    links: [{ id: 'eve-chat', label: 'Approve in Eve\'s chat', url: EVE_CHAT }], src: 'Agent ops', thread_id: AGENT_OPS_KEY,
    notes: 'Live actions an agent queued (agent_ops). They run only with your yes in Eve\'s chat; you can decline them here.',
  }
}
