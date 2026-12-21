// BOARD SOURCES — the server side (Jon, 2026-12-11). The rules and the reasons are in lib/boards-sources-rules.ts.
//
// Each source READS ONLY and runs inside the hourly board sweep (lib/boards sweepBoard), personal boards only:
//   slack  the Lighthouse bot's own history reads (conversations.history) of the channels it is in, ONE scan per sweep
//          shared by every board. No user token, no new Slack OAuth, no DMs (the bot has no im:history), nothing posted.
//          A private channel's messages reach only its members' boards (conversations.members, read once per sweep).
//   work   breezeway_tasks_sync, glitches and the approval queues, matched to the person through person_xref. With a role
//          and market preset (lib/boards-presets-rules), also that role's market roll-ups: listings, Breezeway homes and
//          tasks, reviews, the inbox's waiting threads and reservation emails, each read once per sweep (WorkShared).
//   money  the Revenue App mirror (rev_unit_month, rev_budget_month, rev_pnl_line), only for the money list (MONEY_PEOPLE_KEY).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { accessForEmail, isSuperadmin } from './access'
import { atLeast } from './features'
import { getSetting, setSetting } from './app-settings'
import { getDirectory, slackGet } from './slack'
import { anthropicMessages, textOf } from './anthropic-call'
import { modelPairFor } from './ai-models'
import { budgetBlock } from './ai-budget'
import { maskCodeNearDigits } from './eve/redact'
import { cleanSummary } from './boards-rules'
import {
  DEFAULT_MONEY_PEOPLE, MONEY_PEOPLE_KEY, MONEY_PREFIX, SLACK_PREFIX, SOURCE_SUMMARY_PROMPT, SUGGEST_PROMPT, WORK_PREFIX,
  SOURCE_CLOSER, bwCards, bwIsMine, cleanMoneyPeople, sourcePriority, cleanSuggestion, eveApprovalsCard, fallbackAreas, glitchCard, glitchIsMine, mayGetMoney, paceCards,
  profitCard, reconcile, refundCard, slackCards, slackIdFor, withMoneyRule,
  type BuildingPace, type HaveCard, type SlackHistMsg, type SourceCard, type SourceKey,
} from './boards-sources-rules'
import { cleanPreset, feedsOf, presetCards, unitIndex, type Preset, type PresetInput, type UnitIndex } from './boards-presets-rules'
import { awaitingSet } from './response-times'
import { RESERVATION_EMAILS_KEY, mergeProperties, portalIds } from './reservation-emails'
import { pageRows } from './db-page'

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const low = (v: any) => str(v).trim().toLowerCase()
const nowIso = () => new Date().toISOString()
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

type BoardRef = { id: string; kind: string; owner_email: string; settings: { slackEmoji?: string; summaries?: boolean; preset?: Preset } }

// ── The money list ──────────────────────────────────────────────────────────────────────────────
/** Who gets money data on boards: the owner's allow-list (Eric, Bethany and Jon by default). */
export async function getMoneyPeople(): Promise<string[]> {
  return cleanMoneyPeople(await getSetting<any>(MONEY_PEOPLE_KEY, DEFAULT_MONEY_PEOPLE))
}
export async function setMoneyPeople(v: unknown, by: string): Promise<{ ok: boolean; error?: string }> {
  if (!Array.isArray(v)) return { ok: false, error: 'Send a list of emails.' }
  return setSetting(MONEY_PEOPLE_KEY, cleanMoneyPeople(v), by)
}
/** Is this person on the money list. The owner always is. */
export async function moneyAllowedFor(email: string, people?: string[]): Promise<boolean> {
  return mayGetMoney(people || await getMoneyPeople(), email, isSuperadmin(email))
}

// ── Writing cards for a source ──────────────────────────────────────────────────────────────────
/** Existing cards for these keys (finished ones too) plus the open cards under the prefix. Null when the board could not be read. */
async function haveFor(boardId: string, prefix: string, keys: string[]): Promise<HaveCard[] | null> {
  const db = supabaseAdmin()
  const cols = 'id,thread_id,done,done_by,title,notes,due_on'
  const out = new Map<string, HaveCard>()
  for (let i = 0; i < keys.length; i += 100) {
    const { data, error } = await db.from('board_cards').select(cols).eq('board_id', boardId).in('thread_id', keys.slice(i, i + 100))
    if (error) return null
    for (const r of (data || []) as any[]) out.set(r.id, r)
  }
  const { data: open, error } = await db.from('board_cards').select(cols).eq('board_id', boardId).eq('done', false).like('thread_id', prefix + '%').limit(500) // deliberate cap: one person's open source cards
  if (error) return null
  for (const r of (open || []) as any[]) out.set(r.id, r)
  return Array.from(out.values())
}
/**
 * Write one source's plan. `keepOpen`: never close (Slack). `stillOpen`: given the keys about to close, the ones whose
 * item is in fact still open and only fell outside what this run read (a Breezeway task past the week window).
 */
async function apply(boardId: string, prefix: string, want: SourceCard[], keepOpen: boolean, stillOpen?: (keys: string[]) => Promise<Set<string> | null>): Promise<{ made: number; closed: number; madeIds: { id: string; card: SourceCard }[] }> {
  const db = supabaseAdmin()
  const res = { made: 0, closed: 0, madeIds: [] as { id: string; card: SourceCard }[] }
  const have = await haveFor(boardId, prefix, want.map(w => w.key))
  if (!have) return res
  const plan = reconcile(prefix, want, have)
  for (const c of plan.add) {
    const row = { board_id: boardId, title: c.title.slice(0, 300), notes: c.notes, bucket: c.bucket, priority: sourcePriority(c.bucket), due_on: c.due_on, links: c.links, summary: c.summary, briefed_at: c.summary ? nowIso() : null, src: c.src.slice(0, 60), thread_id: c.key, created_by: 'source', sort: 0 }
    // One at a time: the unique (board, thread) index turns a race with a second run into a skipped row.
    const { data, error } = await db.from('board_cards').insert(row).select('id').single()
    if (!error && data) { res.made++; res.madeIds.push({ id: str((data as any).id), card: c }) }
  }
  for (const u of plan.update) await db.from('board_cards').update({ title: u.title.slice(0, 300), notes: u.notes, due_on: u.due_on, updated_at: nowIso() }).eq('id', u.id).eq('done', false)
  // The item is back (Eve has proposals again, a building slipped again): the card the source closed comes back.
  for (const u of plan.reopen) await db.from('board_cards').update({ done: false, done_at: null, done_by: null, title: u.title.slice(0, 300), notes: u.notes, due_on: u.due_on, updated_at: nowIso() }).eq('id', u.id).eq('done', true).eq('done_by', SOURCE_CLOSER)
  if (!keepOpen && plan.close.length) {
    let close = plan.close
    if (stillOpen) {
      const byId = new Map(have.map(c => [c.id, str(c.thread_id)]))
      const keep = await stillOpen(close.map(id => byId.get(id) || ''))
      if (!keep) return res // could not check: close nothing this run
      close = close.filter(id => !keep.has(byId.get(id) || ''))
    }
    for (const id of close) {
      const r = await db.from('board_cards').update({ done: true, done_at: nowIso(), done_by: SOURCE_CLOSER, updated_at: nowIso() }).eq('id', id).eq('done', false)
      if (!r.error) res.closed++
    }
  }
  return res
}

// ── Slack ───────────────────────────────────────────────────────────────────────────────────────
export type SlackScan = { ok: true; msgs: SlackHistMsg[]; names: Record<string, string>; users: { id: string; email: string | null; deleted?: boolean; bot?: boolean; guest?: boolean }[]; channels: number; privateMembers: Record<string, string[]> } | { ok: false; why: string }
const SCAN_HOURS = 6       // each hourly run looks back six hours, so a missed hour or a late reaction is still caught
const MAX_CHANNELS = 60

/** One read of recent history in every channel the bot is in. Shared by every board in a sweep. */
export async function scanSlack(): Promise<SlackScan> {
  let dir: any
  try { dir = await getDirectory() } catch { return { ok: false, why: 'Slack is not connected to Lighthouse.' } }
  const users = ((dir?.users || []) as any[]).map(u => ({ id: str(u.id), email: u.email || null, deleted: !!u.deleted, bot: !!u.bot, guest: !!u.guest }))
  const names: Record<string, string> = {}
  for (const u of (dir?.users || []) as any[]) if (u?.id) names[u.id] = str(u.name).split(' ')[0] || 'someone'
  const chans = ((dir?.channels || []) as any[]).filter(c => c?.id && c.isMember).slice(0, MAX_CHANNELS)
  if (!chans.length) return { ok: false, why: 'The Lighthouse bot is not in any Slack channel yet.' }
  const oldest = String(Math.floor((Date.now() - SCAN_HOURS * 3600_000) / 1000))
  const msgs: SlackHistMsg[] = []
  const privateMembers: Record<string, string[]> = {}
  let read = 0
  for (const c of chans) {
    const j = await slackGet('conversations.history', { channel: str(c.id), oldest, limit: '200' })
    if (!j?.ok) { if (j?.error === 'missing_scope') return { ok: false, why: 'The Slack app needs its read scopes again: reconnect Slack from /command.' }; continue }
    read++
    const priv = !!c.isPrivate
    let any = false
    for (const m of (j.messages || []) as any[]) {
      any = true
      msgs.push({ channelId: str(c.id), channelName: str(c.name), ts: str(m.ts), threadTs: m.thread_ts ? str(m.thread_ts) : undefined, private: priv, user: m.user, text: str(m.text), subtype: m.subtype, reactions: Array.isArray(m.reactions) ? m.reactions.map((r: any) => ({ name: str(r.name), users: Array.isArray(r.users) ? r.users.map(str) : [] })) : [] })
    }
    // Who is in a private channel, read once per sweep and only when it said something. Unread means nobody: no card.
    if (priv && any) {
      const mj = await slackGet('conversations.members', { channel: str(c.id), limit: '1000' })
      privateMembers[str(c.id)] = mj?.ok && Array.isArray(mj.members) ? mj.members.map(str) : []
    }
  }
  if (!read) return { ok: false, why: 'Slack did not answer for any channel.' }
  return { ok: true, msgs, names, users, channels: read, privateMembers }
}

/** The Claude line on new Slack cards: one sentence on what is asked and whose move it is. At most 5 a run. */
async function slackLines(made: { id: string; card: SourceCard }[], moneyOk: boolean): Promise<void> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key || !made.length) return
  const db = supabaseAdmin()
  for (const m of made.slice(0, 5)) {
    if (await budgetBlock('boards-summary')) return
    const content = maskCodeNearDigits('Card: ' + m.card.title + '\n\nMessage:\n' + (m.card.notes || m.card.title) + '\n\nFrom: ' + m.card.src)
    const { model, fallback } = await modelPairFor('boards-summary')
    const r = await anthropicMessages(key, { model, max_tokens: 120, system: withMoneyRule(SOURCE_SUMMARY_PROMPT, moneyOk), messages: [{ role: 'user', content }] }, fallback, 'boards-summary')
    if (!r.ok) continue
    const line = cleanSummary(maskCodeNearDigits(textOf(r.data)))
    if (line) await db.from('board_cards').update({ summary: line, briefed_at: nowIso(), updated_at: nowIso() }).eq('id', m.id)
  }
}

export async function syncSlack(b: BoardRef, scan: SlackScan, people?: string[]): Promise<{ made: number; status: string }> {
  if (!scan.ok) return { made: 0, status: scan.why }
  const sid = slackIdFor(b.owner_email, scan.users)
  if (!sid) return { made: 0, status: 'No Slack account with your Lighthouse email was found. Ask Jon to check your Slack profile email.' }
  const want = slackCards(scan.msgs, sid, str(b.settings.slackEmoji), scan.names, new Set(), scan.privateMembers)
  const r = await apply(b.id, SLACK_PREFIX, want, true)
  if (b.settings.summaries !== false) await slackLines(r.madeIds, await moneyAllowedFor(b.owner_email, people)).catch(() => {})
  return { made: r.made, status: 'ok' }
}

// ── Lighthouse work ─────────────────────────────────────────────────────────────────────────────
async function personOf(email: string): Promise<{ bwId: string | null; name: string | null } | null> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('person_xref').select('breezeway_id,name').eq('email', low(email)).limit(2)
  if (error) return null
  const rows = (data || []) as any[]
  const bw = rows.find(r => r.breezeway_id)
  let name = str(rows[0]?.name) || null
  if (!name) {
    const { data: u } = await db.from('app_users').select('profile').eq('email', low(email)).maybeSingle()
    name = str((u as any)?.profile?.name || (u as any)?.profile?.full_name) || null
  }
  return { bwId: bw ? str(bw.breezeway_id) : null, name }
}

type Read<T> = { ok: true; data: T } | { ok: false }
const readOf = <T>(r: { data: any; error: any }, d: T): Read<T> => (r.error ? { ok: false } : { ok: true, data: (r.data ?? d) as T })
/** A query as a Read: an error, or a throw, is { ok: false }. */
const read = <T>(q: PromiseLike<{ data: any; error: any }>, d: T): Promise<Read<T>> => Promise.resolve(q).then(r => readOf(r, d), () => ({ ok: false as const }))
/** What every board's work source reads the same way: one read per sweep, like the Slack scan (lib/boards SweepCtx). */
export type WorkShared = {
  glitches?: Promise<Read<any[]>>; refunds?: Promise<Read<any[]>>; eve?: Promise<Read<number>>
  // What role and market presets read (lib/boards-presets-rules), each once per sweep and only when a board needs it.
  units?: Promise<Read<UnitIndex>>; mktTasks?: Promise<Read<any[]>>; reviews?: Promise<Read<any[]>>; waiting?: Promise<Read<any[]>>; notices?: Promise<Read<any[]>>
}
const COULD_NOT_READ = 'Lighthouse work could not be read this hour; your cards were left as they were.'

export async function syncWork(b: BoardRef, shared: WorkShared = {}): Promise<{ made: number; closed: number; status: string }> {
  const db = supabaseAdmin()
  const email = low(b.owner_email)
  const acc = isSuperadmin(email) ? null : await accessForEmail(email)
  const admin = isSuperadmin(email) || acc?.role === 'admin'
  const eveLevel = isSuperadmin(email) ? 'full' : str((acc?.levels as any)?.eve)
  const me = await personOf(email)
  // EVERY READ MUST ANSWER (audit, 2026-12-12): an error reads as "nothing open", and the plan would close every card.
  const failed = { made: 0, closed: 0, status: COULD_NOT_READ }
  if (!me) return failed
  const want: SourceCard[] = []
  const notes: string[] = []
  const today = todayET()
  let rolled = new Set<string>()

  // Breezeway tasks assigned to them, a week back to a week ahead. Routine cleans share one card a day.
  if (me.bwId) {
    const base = () => db.from('breezeway_tasks_sync').select('id,name,status,scheduled_date,type_department,home_id,assignee_id,assignees,report_url')
      .gte('scheduled_date', addDays(today, -7)).lte('scheduled_date', addDays(today, 7)).not('status', 'in', '(finished,closed,deleted)')
    const [a, c] = await Promise.all([
      base().eq('assignee_id', Number(me.bwId)).limit(300),
      base().filter('assignees', 'cs', JSON.stringify([{ id: Number(me.bwId) }])).limit(300),
    ])
    if (a.error || c.error) return failed
    const seen = new Set<string>()
    const tasks = ([...((a.data || []) as any[]), ...((c.data || []) as any[])]).filter(t => !seen.has(str(t.id)) && seen.add(str(t.id)) && bwIsMine(t, me.bwId!))
      .sort((x, y) => str(x.scheduled_date).localeCompare(str(y.scheduled_date)))
    const homes = Array.from(new Set(tasks.map(t => t.home_id).filter(Boolean)))
    const hn: Record<string, string> = {}
    if (homes.length) { const { data } = await db.from('breezeway_properties').select('home_id,name').in('home_id', homes); for (const h of (data || []) as any[]) hn[str(h.home_id)] = str(h.name) }
    const bw = bwCards(tasks, hn, today)
    want.push(...bw.cards)
    rolled = bw.rolled
  } else notes.push('no Breezeway match')

  // Glitches assigned to them (by Breezeway id or by name).
  const glP = shared.glitches = shared.glitches || read(db.from('glitches').select('id,status,category,glitch_type,unit,listing_id,due_date,priority,assignee,assignee_person_id').neq('status', 'closed').limit(500), [] as any[]) // deliberate cap: open glitches are a few dozen
  const gl = await glP
  if (!gl.ok) return failed
  for (const g of gl.data) if (glitchIsMine(g, me.bwId, me.name)) want.push(glitchCard(g))

  // Approvals waiting on them: refunds for admins; Eve's proposals for whoever runs Eve.
  if (admin) {
    const rfP = shared.refunds = shared.refunds || read(db.from('glitches').select('id,unit,category').eq('status', 'refund').eq('refund_needs_approval', true).is('refund_approved_at', null).limit(50), [] as any[])
    const rf = await rfP
    if (!rf.ok) return failed
    for (const g of rf.data) want.push(refundCard(g))
  }
  if (atLeast(eveLevel, 'edit')) {
    const eaP = shared.eve = shared.eve || read(db.from('eve_actions').select('kind,payload,expires_at').eq('status', 'proposed').in('kind', ['ask', 'draft']).limit(300), [] as any[]).then((r): Read<number> => {
      if (!r.ok) return r
      const now = Date.now()
      return { ok: true, data: r.data.filter(x => !(x.expires_at && Date.parse(x.expires_at) < now) && x?.payload?.type !== 'deferred' && !(x.kind === 'ask' && x?.payload?.type !== 'action')).length }
    })
    const ea = await eaP
    if (!ea.ok) return failed
    const c = eveApprovalsCard(ea.data)
    if (c) want.push(c)
  }
  // THE PRESET (lib/boards-presets-rules): what the person's role reads across their markets, rolled up one card per
  // market per day. Every read is shared by the sweep and must answer, like the rest of this source.
  const preset = cleanPreset(b.settings.preset)
  if (preset) {
    const x = await presetReads(preset, shared, gl.data, today, me)
    if (!x) return failed
    want.push(...presetCards(preset, x))
  }
  // A Breezeway card about to close: only when its task is really finished (or no longer theirs, or rolled into a
  // day card). A task outside the week this run read is looked up by id, not taken for done.
  const stillOpen = async (keys: string[]): Promise<Set<string> | null> => {
    const ids = keys.filter(k => k.startsWith(WORK_PREFIX + 'bw:')).map(k => k.slice((WORK_PREFIX + 'bw:').length)).filter(id => !rolled.has(id))
    const keep = new Set<string>()
    if (!ids.length || !me.bwId) return keep
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await db.from('breezeway_tasks_sync').select('id,status,assignee_id,assignees').in('id', ids.slice(i, i + 100))
      if (error) return null
      for (const t of (data || []) as any[]) if (bwIsMine(t, me.bwId)) keep.add(WORK_PREFIX + 'bw:' + str(t.id))
    }
    return keep
  }
  const r = await apply(b.id, WORK_PREFIX, want, false, stillOpen)
  return { made: r.made, closed: r.closed, status: notes.length && !want.length ? 'ok (' + notes.join(', ') + ')' : 'ok' }
}

/** Every listing's market and every Breezeway home's listing: one read of each per sweep (a few hundred rows). */
async function readUnits(): Promise<Read<UnitIndex>> {
  const db = supabaseAdmin()
  const [l, h] = await Promise.all([
    read(db.from('guesty_listings').select('id,nickname,title,building,address_city').order('id').limit(1000), [] as any[]), // deliberate cap: one row per listing (~300)
    read(db.from('breezeway_properties').select('home_id,reference_property_id,name').order('home_id').limit(1000), [] as any[]), // deliberate cap: one row per Breezeway home (~300)
  ])
  if (!l.ok || !h.ok) return { ok: false }
  return { ok: true, data: unitIndex(l.data, h.data) }
}
/** A paged read as a Read: a page that failed, or a range past the cap, is { ok: false }, never a short "complete" list. */
const paged = (q: (a: number, b: number) => PromiseLike<any>, pages: number): Promise<Read<any[]>> =>
  pageRows<any>(q, pages).then(r => (r.truncated ? { ok: false as const } : { ok: true as const, data: r.rows }), () => ({ ok: false as const }))

/** The rows a preset's feeds need, read once per sweep for every board with a preset. Null when any read failed. */
async function presetReads(p: Preset, shared: WorkShared, glitches: any[], today: string, me: { bwId: string | null; name: string | null }): Promise<PresetInput | null> {
  const db = supabaseAdmin()
  const feeds = feedsOf(p)
  const ux = await (shared.units = shared.units || readUnits())
  if (!ux.ok) return null
  const out: PresetInput = { today, ix: ux.data, me, glitches }
  if (feeds.has('late') || feeds.has('unassigned')) {
    // Open tasks from a week back (late) to tomorrow (nobody on it), every market: one paged read for the whole sweep.
    const r = await (shared.mktTasks = shared.mktTasks || paged((a, b) => db.from('breezeway_tasks_sync').select('id,name,status,scheduled_date,type_department,home_id,reference_property_id,assignee_id,assignees')
      .gte('scheduled_date', addDays(today, -7)).lte('scheduled_date', addDays(today, 1)).not('status', 'in', '(finished,closed,deleted)').order('id').range(a, b), 5))
    if (!r.ok) return null
    out.tasks = r.data
  }
  if (feeds.has('reviews')) {
    const since = new Date(Date.now() - 30 * 86400_000).toISOString()
    const r = await (shared.reviews = shared.reviews || read(db.from('guesty_reviews').select('id,listing_id,rating,has_reply,dismissed,removed_at,created_at')
      .gte('created_at', since).lte('rating', 3).order('created_at', { ascending: false }).limit(500), [] as any[])) // deliberate cap: a month of low reviews is a few dozen
    if (!r.ok) return null
    out.reviews = r.data
  }
  if (feeds.has('waiting')) {
    // The inbox's own rule (lib/response-times): last message is the guest's, threads the desk parked left out.
    const r = await (shared.waiting = shared.waiting || awaitingSet({ db }).then((w): Read<any[]> => (w.error ? { ok: false } : { ok: true, data: w.rows }), () => ({ ok: false as const })))
    if (!r.ok) return null
    out.waiting = r.data
  }
  if (feeds.has('notices')) {
    const r = await (shared.notices = shared.notices || read(db.from('reservation_notices').select('id,property_id,listing_id,unit_no,arrival_date,sent_at,deleted_at')
      .is('sent_at', null).is('deleted_at', null).gte('arrival_date', addDays(today, -3)).lte('arrival_date', addDays(today, 1)).limit(500), [] as any[])) // deliberate cap: a few days of unsent notices
    if (!r.ok) return null
    // Portal buildings are registered on their site, not emailed: the card says which is which.
    const portals = portalIds(mergeProperties(await getSetting<any>(RESERVATION_EMAILS_KEY, null).catch(() => null)))
    out.notices = r.data.map((n: any) => (portals.has(String(n.property_id)) ? { ...n, portal: true } : n))
  }
  return out
}

/** Someone off the money list keeps no money card at all, open or finished: the figures leave their board. */
export async function purgeMoney(boardId: string): Promise<number> {
  const db = supabaseAdmin()
  // A cheap count first: almost every board has none, and this runs for each of them every hour.
  const { count, error } = await db.from('board_cards').select('id', { count: 'exact', head: true }).eq('board_id', boardId).like('thread_id', MONEY_PREFIX + '%')
  if (!error && !count) return 0
  const { data } = await db.from('board_cards').delete().eq('board_id', boardId).like('thread_id', MONEY_PREFIX + '%').select('id')
  return ((data || []) as any[]).length
}

// ── Money (the Revenue App mirror) ──────────────────────────────────────────────────────────────
const monthName = (ym: string) => new Date(ym + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })

export async function syncMoney(b: BoardRef, people?: string[]): Promise<{ made: number; closed: number; status: string }> {
  const allowed = await moneyAllowedFor(b.owner_email, people)
  // Not on the money list (or taken off it): no new money cards, and the open ones close.
  if (!allowed) { await purgeMoney(b.id); return { made: 0, closed: 0, status: 'Money data is not turned on for you. Jon decides who gets it.' } }
  const db = supabaseAdmin()
  const month = todayET().slice(0, 7)
  const want: SourceCard[] = []
  const failed = { made: 0, closed: 0, status: 'The Revenue App mirror could not be read this hour; your cards were left as they were.' }
  const [um, bm] = await Promise.all([
    db.from('rev_unit_month').select('building,net_accom').eq('month', month).eq('kind', 'live').limit(1000), // deliberate cap: one row per unit (~290)
    db.from('rev_budget_month').select('scope,net_accom').eq('month', month).like('scope', 'building:%').limit(200),
  ])
  if (um.error || bm.error) return failed
  const booked: Record<string, number> = {}
  for (const r of (um.data || []) as any[]) if (r.building) booked[str(r.building)] = (booked[str(r.building)] || 0) + (Number(r.net_accom) || 0)
  const rows: BuildingPace[] = ((bm.data || []) as any[]).map(r => ({ building: str(r.scope).replace(/^building:/, ''), budget: Number(r.net_accom) || 0, booked: booked[str(r.scope).replace(/^building:/, '')] || 0 }))
  want.push(...paceCards(rows, month, monthName(month)))
  // The last closed month's net against its budget.
  const { data: last, error: le } = await db.from('rev_pnl_line').select('month').eq('kind', 'actual').order('month', { ascending: false }).limit(1)
  if (le) return failed
  const lm = str((last as any)?.[0]?.month)
  if (lm) {
    const [act, bud] = await Promise.all([
      db.from('rev_pnl_line').select('account,unit,amount,kind').eq('month', lm).eq('kind', 'actual').limit(2000),
      db.from('rev_pnl_line').select('account,unit,amount,kind').eq('month', lm).eq('kind', 'budget').limit(2000),
    ])
    if (act.error || bud.error) return failed
    const c = profitCard(lm, monthName(lm), (act.data || []) as any[], (bud.data || []) as any[])
    if (c) want.push(c)
  }
  const r = await apply(b.id, MONEY_PREFIX, want, false)
  return { made: r.made, closed: r.closed, status: 'ok' }
}

// ── Claude suggests areas and sources from the person's role ────────────────────────────────────
export async function suggestSetup(email: string): Promise<{ areas: string[]; sources: SourceKey[]; why: string; by: 'claude' | 'role' }> {
  const e = low(email)
  const acc = isSuperadmin(e) ? null : await accessForEmail(e)
  const role = isSuperadmin(e) ? 'owner / GM' : str(acc?.accessRole || acc?.role || 'member')
  const { data: x } = await supabaseAdmin().from('person_xref').select('dept').eq('email', e).limit(1)
  const dept = str((x as any)?.[0]?.dept) || null
  const tabs = isSuperadmin(e) ? ['everything'] : Object.entries((acc?.levels || {}) as Record<string, string>).filter(([, v]) => v && v !== 'off').map(([k]) => k).slice(0, 60)
  const allowed: SourceKey[] = ['gmail', 'slack', 'work']
  if (await moneyAllowedFor(e)) allowed.push('money')
  const fallback = { areas: fallbackAreas(role, dept), sources: allowed, why: 'Picked from your role.', by: 'role' as const }
  const key = process.env.ANTHROPIC_API_KEY
  if (!key || await budgetBlock('boards-summary')) return fallback
  const { model, fallback: fb } = await modelPairFor('boards-summary')
  const content = 'Role: ' + role + '\nDepartment: ' + (dept || 'not set') + '\nTabs they can open: ' + tabs.join(', ') + '\nSources they may use: ' + allowed.join(', ')
  const r = await anthropicMessages(key, { model, max_tokens: 300, system: SUGGEST_PROMPT, messages: [{ role: 'user', content }] }, fb, 'boards-summary')
  if (!r.ok) return fallback
  const s = cleanSuggestion(textOf(r.data), allowed)
  return s ? { ...s, by: 'claude' } : fallback
}
