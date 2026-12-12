// BOARD SOURCES — the rules (Jon, 2026-12-11: "when people set up their boards, it should be AI integrated and connected
// to their stuff, their Slack, their email" and "their team shouldn't be restricted from getting data from Eric's app,
// revenue, data, profits"). Pure, importing only other client-safe rules, so the page, the server and plain node
// (lib/__tests__/boards-sources.test.mjs) all read one copy.
//
// A board's SOURCES are what turns into cards by itself, each a plain on/off in My board settings:
//   gmail   starred or TODO email (lib/boards, since #287)
//   slack   Slack messages that mention the person, or that they react to with the emoji they chose
//   work    their Lighthouse work: Breezeway tasks assigned to them, glitches assigned to them, approvals waiting on them
//   money   the Revenue App: buildings pacing under budget this month, and the last closed month's net against budget.
//           Only for the people on the money list (MONEY_PEOPLE_KEY), Eric, Bethany and Jon by default.
// Every source only READS. Nothing is ever sent, posted, starred, reacted to or changed on the person's behalf.
//
// One card per source item, ever: each card carries a key in board_cards.thread_id ('slack:…', 'lh:…', 'money:…'), so a
// run never makes a card twice, and a card whose item is no longer open (task finished, glitch closed, pace back on
// budget) is closed by the next run, and reopened if the item comes back. A card the person finished stays finished.
// A run that could not read its source changes nothing: an empty answer from a failed read is not "all done".
// Finishing a source card never writes back to the source.
//
// PRIVACY. A card's title and its Claude line never carry a guest name or a door code: glitch cards are built from the
// category and the unit only (never guest_name, never the overview), Slack text is masked for codes, and the Claude
// prompt says so again.
import { maskCodeNearDigits } from './eve/redact'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const low = (v: unknown) => str(v).trim().toLowerCase()
const oneLine = (v: unknown, n: number) => str(v).replace(/\s+/g, ' ').trim().slice(0, n)

// ── The sources ─────────────────────────────────────────────────────────────────────────────────
export type SourceKey = 'gmail' | 'slack' | 'work' | 'money'
export const SOURCES: { key: SourceKey; label: string; hint: string }[] = [
  { key: 'gmail', label: 'Email', hint: 'Mail you star (last 30 days) or label TODO becomes a card. Read only.' },
  { key: 'slack', label: 'Slack', hint: 'Messages that mention you, or that you react to with your emoji, become cards. Read by the Lighthouse bot in the channels it is in. Nothing is posted.' },
  { key: 'work', label: 'Lighthouse work', hint: 'Your Breezeway tasks, glitches assigned to you and approvals waiting on you. Closed for you when they are done.' },
  { key: 'money', label: 'Revenue App', hint: 'Buildings pacing under budget this month, and last month’s net against budget, from the Revenue App. Only for the people Jon names.' },
]

/** Emoji a person can pick for "make this a card" (no colons). Any other plain emoji name is taken too. */
export const SLACK_EMOJI_CHOICES = ['pushpin', 'eyes', 'memo', 'bookmark', 'star'] as const
export const DEFAULT_SLACK_EMOJI = 'pushpin'
export function cleanEmoji(v: unknown): string {
  const e = low(v).replace(/^:+|:+$/g, '')
  return /^[a-z0-9_+\-']{1,40}$/.test(e) ? e : DEFAULT_SLACK_EMOJI
}

// ── Card keys ───────────────────────────────────────────────────────────────────────────────────
export const SLACK_PREFIX = 'slack:'
export const WORK_PREFIX = 'lh:'
export const MONEY_PREFIX = 'money:'
export const sourceOfKey = (k: string | null | undefined): SourceKey | 'agents' | null => {
  const s = str(k)
  if (!s) return null
  if (s.startsWith('agent:')) return 'agents'
  if (s.startsWith(SLACK_PREFIX)) return 'slack'
  if (s.startsWith(WORK_PREFIX)) return 'work'
  if (s.startsWith(MONEY_PREFIX)) return 'money'
  return 'gmail'
}
/** Cards a source keeps in step (closes when the item is no longer open). Slack and email cards stay until you close them. */
export const isSyncedKey = (k: string | null | undefined) => { const s = sourceOfKey(k); return s === 'work' || s === 'money' }

export type SourceCard = {
  key: string; title: string; notes: string | null; due_on: string | null; summary: string | null
  links: { id: string; label: string; url: string }[]; src: string; bucket: 'inbox' | 'high' | 'med'
}
/** A source card's priority follows its lane (lib/boards-rules priorityLanePatch): High and Medium lanes carry it, Unassigned none. */
export const sourcePriority = (bucket: unknown): 'high' | 'med' | 'low' | null => (bucket === 'high' || bucket === 'med' || bucket === 'low' ? bucket : null)

// ── Slack ───────────────────────────────────────────────────────────────────────────────────────
export type SlackDirUser = { id: string; email: string | null; deleted?: boolean; bot?: boolean; guest?: boolean }
const OUR = ['stay-hospitality.com', 'staysoflo.com']
/**
 * The person's Slack id: their Slack profile email is their Lighthouse email, or the same name on our other domain
 * (jon@staysoflo.com is jon@stay-hospitality.com). Exactly one live, non-guest match, or none.
 */
export function slackIdFor(email: string, users: SlackDirUser[]): string | null {
  const e = low(email)
  const [local, dom] = e.split('@')
  if (!local || !dom) return null
  const live = users.filter(u => u && u.id && !u.deleted && !u.bot && !u.guest && u.email)
  const exact = live.filter(u => low(u.email) === e)
  if (exact.length === 1) return exact[0].id
  if (exact.length > 1 || !OUR.includes(dom)) return null
  const bridged = live.filter(u => { const [l, d] = low(u.email).split('@'); return l === local && OUR.includes(d) })
  return bridged.length === 1 ? bridged[0].id : null
}

export type SlackHistMsg = { channelId: string; channelName: string; ts: string; threadTs?: string; private?: boolean; user?: string; text: string; reactions?: { name: string; users?: string[] }[]; subtype?: string }
export const slackKey = (channelId: string, ts: string) => SLACK_PREFIX + channelId + ':' + ts
export const slackLink = (channelId: string, ts: string) => 'https://slack.com/archives/' + encodeURIComponent(channelId) + '/p' + str(ts).replace('.', '')
/** Slack markup into words a person reads: <@U1> → @Name, <#C1|ops> → #ops, links → their label. */
export function slackPlain(text: string, names: Record<string, string>): string {
  return str(text)
    .replace(/<@([A-Z0-9]+)(\|[^>]*)?>/g, (_m, id) => '@' + (names[id] || 'someone'))
    .replace(/<#[A-Z0-9]+\|([^>]*)>/g, (_m, n) => '#' + n)
    .replace(/<(https?:\/\/[^|>]+)\|([^>]*)>/g, (_m, _u, l) => l)
    .replace(/<(https?:\/\/[^|>]+)>/g, (_m, u) => u)
    .replace(/<!(here|channel|everyone)>/g, '@$1')
}
/**
 * The Slack messages that become cards for one person: a message that mentions them (not their own), or one they
 * reacted to with their emoji (their own included: that is how a person pins their own note). Bot posts and
 * system messages are skipped, and so is a key already on the board.
 * ONE CARD PER THREAD: the key is the thread's first message, so a thread that pings someone five times is one card.
 * A PRIVATE CHANNEL only for its members: the bot reads it, but a card must never show someone a room they are not in.
 */
export function slackCards(msgs: SlackHistMsg[], slackId: string, emoji: string, names: Record<string, string>, have: Set<string>, privateMembers: Record<string, string[]> = {}): SourceCard[] {
  const out: SourceCard[] = []
  if (!slackId) return out
  const seen = new Set(have)
  const em = cleanEmoji(emoji)
  for (const m of msgs) {
    if (!m || !m.ts || !m.channelId || (m.subtype && m.subtype !== 'thread_broadcast')) continue
    if (m.private && !(privateMembers[m.channelId] || []).includes(slackId)) continue
    const key = slackKey(m.channelId, m.threadTs || m.ts)
    if (seen.has(key)) continue
    const mentioned = m.user !== slackId && new RegExp('<@' + slackId + '(\\|[^>]*)?>').test(str(m.text))
    const reacted = (m.reactions || []).some(r => r && cleanEmoji(r.name) === em && (r.users || []).includes(slackId))
    if (!mentioned && !reacted) continue
    const text = maskCodeNearDigits(slackPlain(m.text, names))
    const title = oneLine(text, 140)
    if (!title) continue
    seen.add(key)
    const who = names[str(m.user)] || 'someone'
    out.push({
      key, title, notes: oneLine(text, 1500) !== title ? oneLine(text, 1500) : null, due_on: null, summary: null,
      links: [{ id: 'slack', label: '#' + oneLine(m.channelName, 60) + ' in Slack', url: slackLink(m.channelId, m.ts) }],
      src: 'Slack · ' + who + (reacted && !mentioned ? ' · :' + em + ':' : ' · mentioned you'), bucket: 'inbox',
    })
  }
  return out
}

// ── Lighthouse work ─────────────────────────────────────────────────────────────────────────────
export type BwTask = { id: string; name: string | null; status: string | null; scheduled_date: string | null; type_department: string | null; home_id: number | string | null; assignee_id?: number | string | null; assignees?: any; report_url?: string | null }
const BW_CLOSED = new Set(['finished', 'closed', 'deleted', 'cancelled', 'canceled'])
/** Is this Breezeway task this person's and still open. */
export function bwIsMine(t: BwTask, bwId: string): boolean {
  if (!bwId || BW_CLOSED.has(low(t.status))) return false
  if (str(t.assignee_id) === bwId) return true
  return (Array.isArray(t.assignees) ? t.assignees : []).some((a: any) => str(a?.id) === bwId)
}
export function bwCard(t: BwTask, home: string | null): SourceCard {
  const what = oneLine(t.name, 120) || 'Breezeway task'
  return {
    key: WORK_PREFIX + 'bw:' + str(t.id), title: what + (home ? ' · ' + oneLine(home, 60) : ''), notes: null,
    due_on: /^\d{4}-\d{2}-\d{2}$/.test(str(t.scheduled_date).slice(0, 10)) ? str(t.scheduled_date).slice(0, 10) : null, summary: null,
    links: [/^https:\/\//i.test(str(t.report_url)) ? { id: 'bw', label: 'Breezeway report', url: str(t.report_url).slice(0, 500) } : { id: 'bw', label: 'Cleaning schedule', url: '/schedule' }],
    src: 'Breezeway' + (t.type_department ? ' · ' + t.type_department : ''), bucket: low(t.status) === 'in_progress' ? 'high' : 'inbox',
  }
}

/** A routine clean: a housekeeping task that is not under way. Many a day per person, so they share one card a day. */
export const isRoutineClean = (t: BwTask, today: string) =>
  /clean|housekeep/i.test(str(t.type_department)) && low(t.status) !== 'in_progress' && str(t.scheduled_date).slice(0, 10) >= today
const dayLabel = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
/** How many days ahead routine cleans get their day card: today and the next two. Later days show up as they come. */
export const CLEAN_DAYS_AHEAD = 2
/**
 * BREEZEWAY CARDS WITHOUT THE FLOOD (Jon, 2026-12-12: "make it good"). A housekeeper has a dozen cleans a day: one
 * card per clean buried everything else. Routine cleans roll up into one card per day ('lh:bw-cleans:<day>'); a task
 * under way, late, or not a clean (an inspection, a repair) keeps a card of its own. `rolled` is the task ids that
 * live inside a day card, so their old single cards close.
 */
export function bwCards(tasks: BwTask[], homes: Record<string, string>, today: string, max = 40): { cards: SourceCard[]; rolled: Set<string> } {
  const cards: SourceCard[] = []
  const rolled = new Set<string>()
  const days = new Map<string, BwTask[]>()
  const last = (() => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + CLEAN_DAYS_AHEAD); return d.toISOString().slice(0, 10) })()
  for (const t of tasks) {
    if (isRoutineClean(t, today)) {
      const day = str(t.scheduled_date).slice(0, 10)
      rolled.add(str(t.id))
      if (day <= last) days.set(day, [...(days.get(day) || []), t])
      continue
    }
    if (cards.length < max) cards.push(bwCard(t, homes[str(t.home_id)] || null))
  }
  for (const [day, ts] of Array.from(days.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    const where = Array.from(new Set(ts.map(t => oneLine(homes[str(t.home_id)] || '', 60)).filter(Boolean)))
    const n = ts.length
    cards.push({
      key: WORK_PREFIX + 'bw-cleans:' + day, title: `${n} clean${n === 1 ? '' : 's'} ${day === today ? 'today' : 'on ' + dayLabel(day)}`,
      notes: where.length ? where.slice(0, 15).join(', ') + (where.length > 15 ? ` and ${where.length - 15} more` : '') : null,
      due_on: day, summary: null, links: [{ id: 'bw', label: 'Cleaning schedule', url: '/schedule' }], src: 'Breezeway · cleans', bucket: 'inbox',
    })
  }
  return { cards, rolled }
}

export type Glitch = { id: string; status: string | null; category: string | null; glitch_type: string | null; unit: string | null; due_date: string | null; priority: string | null; assignee: string | null; assignee_person_id: number | string | null }
/** Assigned to this person: by their Breezeway id, or by their name as written on the glitch. */
export function glitchIsMine(g: Glitch, bwId: string | null, name: string | null): boolean {
  if (low(g.status) === 'closed') return false
  if (bwId && str(g.assignee_person_id) === bwId) return true
  const n = low(name)
  return !!n && n.length > 2 && low(g.assignee) === n
}
/** Built from the category and the unit only: never the guest's name, never the overview. */
export function glitchCard(g: Glitch): SourceCard {
  const what = oneLine(g.category || g.glitch_type || 'Guest issue', 60)
  const urgent = /urgent|high|p1/i.test(str(g.priority))
  return {
    key: WORK_PREFIX + 'glitch:' + str(g.id), title: 'Glitch: ' + what + (g.unit ? ' · ' + oneLine(g.unit, 40) : ''), notes: 'Stage: ' + oneLine(g.status, 30).replace(/_/g, ' '),
    due_on: /^\d{4}-\d{2}-\d{2}$/.test(str(g.due_date).slice(0, 10)) ? str(g.due_date).slice(0, 10) : null, summary: null,
    links: [{ id: 'glitch', label: 'Open the glitch', url: '/glitches?id=' + encodeURIComponent(str(g.id)) }],
    src: 'Glitches', bucket: urgent ? 'high' : 'inbox',
  }
}
export function refundCard(g: Pick<Glitch, 'id' | 'unit' | 'category'>): SourceCard {
  return {
    key: WORK_PREFIX + 'refund:' + str(g.id), title: 'Approve a refund' + (g.unit ? ' · ' + oneLine(g.unit, 40) : ''), notes: g.category ? 'Glitch: ' + oneLine(g.category, 60) : null,
    due_on: null, summary: null, links: [{ id: 'glitch', label: 'Open the glitch', url: '/glitches?id=' + encodeURIComponent(str(g.id)) }],
    src: 'Approvals', bucket: 'high',
  }
}
/** One rolling card for Eve's proposals, never one per proposal: the detail lives on her page. */
export function eveApprovalsCard(n: number): SourceCard | null {
  if (!(n > 0)) return null
  return {
    key: WORK_PREFIX + 'eve-approvals', title: n === 1 ? 'Eve has 1 proposal waiting for approval' : `Eve has ${n} proposals waiting for approval`, notes: null,
    due_on: null, summary: null, links: [{ id: 'eve', label: 'Open Eve', url: '/eve' }], src: 'Approvals', bucket: 'high',
  }
}

// ── Money (the Revenue App) ─────────────────────────────────────────────────────────────────────
/**
 * WHO GETS MONEY DATA ON BOARDS (Jon, 2026-12-11: "by default nobody gets it except Eric, Bethany and Jon"). An allow-list of
 * emails, not a role: app_settings key 'boards_money_people', edited by the owner in My board's gear ("Money data on
 * boards"). Nobody else's board ever shows revenue, budget or profit figures, and their Claude lines are told to leave
 * money out too (moneyRule below). The owner is always on it, so the list can never lock him out.
 */
export const MONEY_PEOPLE_KEY = 'boards_money_people'
export const DEFAULT_MONEY_PEOPLE = ['eric@stay-hospitality.com', 'bethany@stay-hospitality.com', 'jon@stay-hospitality.com', 'jodamc722@gmail.com']
/** The stored list, tidied: emails only, lower case, at most 50. Anything that is not a list is the default. */
export function cleanMoneyPeople(v: unknown): string[] {
  if (!Array.isArray(v)) return DEFAULT_MONEY_PEOPLE.slice()
  return Array.from(new Set(v.map(low).filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))).slice(0, 50)
}
export function mayGetMoney(people: string[], email: string, owner = false): boolean {
  if (owner) return true
  const e = low(email)
  return !!e && cleanMoneyPeople(people).includes(e)
}
/** Added to every Claude prompt that writes a line for someone not on the money list. */
export const NO_MONEY_RULE = 'Never include revenue, budget, profit, payout or other dollar figures; if the thread is about money, say only that it is a money question.'
export const withMoneyRule = (prompt: string, moneyOk: boolean) => (moneyOk ? prompt : prompt + ' ' + NO_MONEY_RULE)

const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
const pct = (n: number) => Math.round(n * 100) + '%'
export type BuildingPace = { building: string; booked: number; budget: number }
/** A building under budget: booked net accommodation for the month below this share of its budget. */
export const PACE_FLOOR = 0.85
/** Building pace cards for one month. Budgets under $1,000 are left out: a tiny base makes a loud percentage. */
export function paceCards(rows: BuildingPace[], month: string, monthLabel: string): SourceCard[] {
  const out: SourceCard[] = []
  for (const r of rows) {
    if (!r.building || !(r.budget >= 1000) || !Number.isFinite(r.booked)) continue
    const share = r.booked / r.budget
    if (share >= PACE_FLOOR) continue
    out.push({
      key: MONEY_PREFIX + 'pace:' + month + ':' + low(r.building).replace(/[^a-z0-9]+/g, '-'),
      title: `${r.building} is pacing ${pct(share)} of its ${monthLabel} budget`,
      notes: `Booked ${usd(r.booked)} net accommodation against a ${usd(r.budget)} budget (gap ${usd(r.budget - r.booked)}).`,
      due_on: null, summary: null, links: [{ id: 'rev', label: 'Revenue Center', url: '/revenue' }], src: 'Revenue App', bucket: share < 0.6 ? 'high' : 'med',
    })
  }
  return out.sort((a, b) => a.title.localeCompare(b.title))
}
export type PnlLine = { account: string; unit?: string | null; amount: number | null; kind: string }
/** Income (4xxx) less expenses (5xxx–9xxx), leaving out roll-up totals and owner pass-through, as lib/money-source does. */
export function netOf(lines: PnlLine[]): { income: number; expense: number; net: number } | null {
  let income = 0, expense = 0, any = false
  for (const l of lines) {
    const a = str(l.account)
    const amt = Number(l.amount)
    if (!Number.isFinite(amt) || /^total:/i.test(a)) continue
    if (/^5150/.test(a) || /owner/i.test(str(l.unit))) continue
    if (/^4/.test(a)) { income += amt; any = true } else if (/^[5-9]/.test(a)) { expense += amt; any = true }
  }
  return any ? { income, expense, net: income - expense } : null
}
/** A card when the last closed month's net came in more than 10% under its budgeted net. */
export function profitCard(month: string, monthLabel: string, actual: PnlLine[], budget: PnlLine[]): SourceCard | null {
  const a = netOf(actual), b = netOf(budget)
  if (!a || !b || !(b.net > 0)) return null
  const share = a.net / b.net
  if (share >= 0.9) return null
  return {
    key: MONEY_PREFIX + 'net:' + month, title: `${monthLabel} net came in at ${pct(share)} of budget`,
    notes: `Income ${usd(a.income)}, expenses ${usd(a.expense)}: net ${usd(a.net)} against a budgeted ${usd(b.net)}. From the Revenue App P&L.`,
    due_on: null, summary: null, links: [{ id: 'rev', label: 'Revenue App', url: '/revenue-app' }], src: 'Revenue App', bucket: 'med',
  }
}

// ── Keeping cards in step ───────────────────────────────────────────────────────────────────────
export type HaveCard = { id: string; thread_id: string | null; done: boolean; done_by?: string | null; title: string; notes: string | null; due_on: string | null }
/** Who closes a source card when its item is gone. A card with this mark comes back when its item does. */
export const SOURCE_CLOSER = 'source'
/**
 * What to do with one source's cards: make the new ones, refresh the open ones whose words moved, and close the open
 * ones whose item is gone. Only for keys under `prefix`. A card the PERSON finished is never made again; one the
 * source closed reopens when its item is back (Eve's approvals card, a building that slips under pace again).
 */
export function reconcile(prefix: string, want: SourceCard[], have: HaveCard[]): {
  add: SourceCard[]; update: { id: string; title: string; notes: string | null; due_on: string | null }[]; close: string[]; reopen: { id: string; title: string; notes: string | null; due_on: string | null }[]
} {
  const mine = have.filter(c => str(c.thread_id).startsWith(prefix))
  const byKey = new Map(mine.map(c => [str(c.thread_id), c]))
  const wanted = new Set(want.map(w => w.key))
  const add: SourceCard[] = [], update: { id: string; title: string; notes: string | null; due_on: string | null }[] = []
  const reopen: typeof update = []
  for (const w of want) {
    const c = byKey.get(w.key)
    if (!c) { add.push(w); continue }
    if (c.done) { if (c.done_by === SOURCE_CLOSER) reopen.push({ id: c.id, title: w.title, notes: w.notes, due_on: w.due_on }); continue }
    if (c.title !== w.title || (c.notes || null) !== (w.notes || null) || (str(c.due_on).slice(0, 10) || null) !== (w.due_on || null)) update.push({ id: c.id, title: w.title, notes: w.notes, due_on: w.due_on })
  }
  const close = mine.filter(c => !c.done && !wanted.has(str(c.thread_id))).map(c => c.id)
  return { add, update, close, reopen }
}

// ── Claude suggests the areas ───────────────────────────────────────────────────────────────────
/** When Claude is not reachable: areas by the kind of work a role does. */
export function fallbackAreas(role: string, dept?: string | null): string[] {
  const r = low(role) + ' ' + low(dept)
  if (/house|clean|hk|turnover/.test(r)) return ['Cleans', 'Inspections', 'Supplies', 'Team']
  if (/maint|engineer|handy/.test(r)) return ['Repairs', 'Preventive', 'Vendors', 'Parts']
  if (/guest|ccs|support|care|front/.test(r)) return ['Guests', 'Reviews', 'Glitches', 'Follow-ups']
  if (/sale|onboard|owner/.test(r)) return ['Owners', 'Onboarding', 'Proposals', 'Follow-ups']
  if (/revenue|pric|finance|account|money/.test(r)) return ['Revenue', 'Owner statements', 'Billing', 'Reports']
  if (/market|ad/.test(r)) return ['Campaigns', 'Listings', 'Content', 'Owners']
  if (/admin|gm|manager|owner|lead|ops/.test(r)) return ['Ops', 'Team', 'Owners', 'Revenue', 'Guests']
  return ['Work', 'Follow-ups', 'Personal']
}
export const SUGGEST_PROMPT = [
  'You set up a to-do board for one person at Stay Hospitality, a short-term rental manager in South Florida.',
  'From their role and the Lighthouse tabs they can open, name 3 to 6 short areas (1 to 3 words each) that their cards would fall into, and say which card sources suit them.',
  'Sources: gmail (starred email), slack (mentions and reactions), work (their Breezeway tasks, glitches and approvals), money (revenue and budget pace).',
  'Answer with JSON only: {"areas":["…"],"sources":["…"],"why":"one short sentence"}.',
].join(' ')
/** The model's answer, tidied; null when it is not usable. */
export function cleanSuggestion(raw: unknown, allowed: SourceKey[]): { areas: string[]; sources: SourceKey[]; why: string } | null {
  const s = str(raw)
  const m = s.match(/\{[\s\S]*\}/)
  if (!m) return null
  let j: any
  try { j = JSON.parse(m[0]) } catch { return null }
  const areas: string[] = []
  for (const a of Array.isArray(j?.areas) ? j.areas : []) {
    const n = oneLine(a, 30)
    if (n && !areas.some(x => low(x) === low(n))) areas.push(n)
    if (areas.length >= 6) break
  }
  if (!areas.length) return null
  const sources = (Array.isArray(j?.sources) ? j.sources : []).map(low).filter((k: string) => (allowed as string[]).includes(k)) as SourceKey[]
  return { areas, sources: Array.from(new Set(sources)), why: oneLine(j?.why, 200) }
}

// ── The Claude line on a source card ────────────────────────────────────────────────────────────
export const SOURCE_SUMMARY_PROMPT = [
  'You write the one-line status on a to-do card made from a Slack message. You get the card and the thread, newest last.',
  'Write one plain sentence (at most 30 words): what is being asked and whose move it is now.',
  'Never include door codes, lock codes, passwords, guest names or card numbers; say "the guest" instead of a name. Write only the sentence.',
].join(' ')
