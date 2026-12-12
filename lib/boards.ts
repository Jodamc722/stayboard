// BOARDS — the server side (Jon, 2026-12-11). The rules and the reasons are in lib/boards-rules.ts.
//
// Every read and write checks the board against the signed-in person (or the API key's owner): a personal board is
// its owner's alone; a shared board is its owner's and its members'. Tasks & Projects is not here: it stays in
// board_items (lib/board), and the page reads it through /api/leadership as before.
//
// THE HOURLY RUN (sweepAll, from /api/cron/boards-sweep, 7 AM–7 PM New York):
//   1. roll-over: an unfinished card due before today moves to today (its first date kept in due0);
//   2. email (personal boards that turned it on): starred mail from the last 30 days, or labelled TODO, becomes a
//      card in Unassigned. One card per thread, ever: a finished card is never made again;
//   3. the Claude line: an open email card whose thread has a message newer than its last line gets a new one.
// The mailbox is read with the person's own Google connection (google_tokens) and the gmail.readonly permission
// they gave on their board. Nothing is starred, labelled, archived or sent.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { accessTokenFor, forgetToken } from './gmail-send'
import { anthropicMessages, textOf } from './anthropic-call'
import { modelPairFor } from './ai-models'
import { budgetBlock } from './ai-budget'
import { maskCodeNearDigits } from './eve/redact'
import { syncAgentDesk, agentCardChanged } from './boards-agents'
import { getMoneyPeople, moneyAllowedFor, purgeMoney, scanSlack, syncMoney, syncSlack, syncWork, type SlackScan } from './boards-sources'
import { sourceOfKey, withMoneyRule, MONEY_PREFIX } from './boards-sources-rules'
import {
  DEFAULT_NAME, DEFAULT_SETTINGS, GMAIL_QUERY, SUMMARY_PROMPT, bucketOf, canManage, canSee, cardsFromThreads, cleanAreas, cleanCardLinks,
  cleanMembers, cleanSettings, cleanSubs, cleanSummary, inSweepHours, rolloverPatch, sortCards, priorityOf, priorityLanePatch, cleanMedia,
  type Area, type Priority, type Media, type BoardSettings, type Bucket, type CardLink, type Sub,
} from './boards-rules'

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const low = (v: any) => str(v).trim().toLowerCase()
const dateOf = (v: any): string | null => (/^\d{4}-\d{2}-\d{2}$/.test(str(v)) ? str(v) : null)
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const nowIso = () => new Date().toISOString()

export class BoardsNotReady extends Error { needsMigration = true }
const notReady = (e: any) => /boards|board_cards|priority|media|does not exist|schema cache/i.test(str(e?.message || e)) && /relation|exist|schema|column/i.test(str(e?.message || e))
export const MIGRATION_HINT = 'Boards are not set up in the database yet: run supabase/migrations/212_boards.sql and 219_board_cards_priority_media.sql in the Supabase SQL editor, then reload.'

export type Board = {
  id: string; kind: 'personal' | 'shared'; name: string; owner_email: string; members: string[]
  areas: Area[]; settings: BoardSettings; created_at: string; updated_at: string
}
export type Card = {
  id: string; board_id: string; title: string; notes: string | null; bucket: Bucket; priority: Priority | null; area: string | null
  due_on: string | null; due0: string | null; done: boolean; done_at: string | null; done_by: string | null
  assignees: string[]; links: CardLink[]; subs: Sub[]; summary: string | null; briefed_at: string | null
  src: string | null; thread_id: string | null; sort: number; created_by: string | null; created_at: string; updated_at: string; media: Media[]
}
const BOARD_COLS = 'id,kind,name,owner_email,members,areas,settings,created_at,updated_at'
const CARD_COLS = 'id,board_id,title,notes,bucket,priority,media,area,due_on,due0,done,done_at,done_by,assignees,links,subs,summary,briefed_at,src,thread_id,sort,created_by,created_at,updated_at'

const rowToBoard = (r: any): Board => ({
  id: str(r.id), kind: r.kind === 'shared' ? 'shared' : 'personal', name: str(r.name) || DEFAULT_NAME, owner_email: low(r.owner_email),
  members: (Array.isArray(r.members) ? r.members : []).map(low).filter(Boolean), areas: cleanAreas(r.areas),
  settings: cleanSettings(r.settings, r.settings || {}), created_at: str(r.created_at), updated_at: str(r.updated_at),
})
const rowToCard = (r: any): Card => ({
  id: str(r.id), board_id: str(r.board_id), title: str(r.title), notes: r.notes || null, bucket: bucketOf(r.bucket), priority: priorityOf(r.priority), area: r.area || null,
  due_on: dateOf(str(r.due_on).slice(0, 10)), due0: dateOf(str(r.due0).slice(0, 10)), done: r.done === true, done_at: r.done_at || null, done_by: r.done_by || null,
  assignees: (Array.isArray(r.assignees) ? r.assignees : []).map(low), links: cleanCardLinks(r.links), subs: cleanSubs(r.subs),
  summary: r.summary || null, briefed_at: r.briefed_at || null, src: r.src || null, thread_id: r.thread_id || null, sort: Number(r.sort) || 0,
  created_by: r.created_by || null, created_at: str(r.created_at), updated_at: str(r.updated_at), media: cleanMedia(r.media),
})
function check<T>(res: { data: T; error: any }): T {
  if (res.error) { if (notReady(res.error)) throw new BoardsNotReady(res.error.message); throw new Error(str(res.error.message)) }
  return res.data
}

// ── Boards ──────────────────────────────────────────────────────────────────────────────────────

/** The person's own board (null until they set it up) and every shared board they own or were added to. */
export async function myBoards(email: string): Promise<{ personal: Board | null; shared: Board[] }> {
  const e = low(email)
  const sb = supabaseAdmin()
  const [p, s] = await Promise.all([
    sb.from('boards').select(BOARD_COLS).eq('kind', 'personal').eq('owner_email', e).maybeSingle(),
    sb.from('boards').select(BOARD_COLS).eq('kind', 'shared').or(`owner_email.eq.${e},members.cs.{${e}}`).order('name').limit(200),
  ])
  const personal = check(p as any) as any
  const shared = ((check(s as any) as any[]) || []).map(rowToBoard).filter(b => canSee(b, e))
  return { personal: personal ? rowToBoard(personal) : null, shared }
}

/** One board, only when this person may see it. */
export async function boardFor(id: string, email: string): Promise<Board | null> {
  if (!/^[0-9a-f-]{36}$/i.test(str(id))) return null
  const r = await supabaseAdmin().from('boards').select(BOARD_COLS).eq('id', id).maybeSingle()
  const row = check(r as any) as any
  if (!row) return null
  const b = rowToBoard(row)
  return canSee(b, email) ? b : null
}

/** The setup: the person's own board, made the first time and updated after. */
export async function setupPersonal(email: string, inp: { name?: any; areas?: any; settings?: any }): Promise<Board> {
  const e = low(email)
  const sb = supabaseAdmin()
  const have = check(await sb.from('boards').select(BOARD_COLS).eq('kind', 'personal').eq('owner_email', e).maybeSingle() as any) as any
  const prev = have ? rowToBoard(have) : null
  const row = {
    kind: 'personal', owner_email: e,
    name: str(inp.name).trim().slice(0, 60) || prev?.name || DEFAULT_NAME,
    areas: inp.areas !== undefined ? cleanAreas(inp.areas) : prev?.areas || [],
    settings: { ...cleanSettings({ ...(inp.settings || {}), setupDone: true }, prev?.settings || DEFAULT_SETTINGS) },
    updated_at: nowIso(),
  }
  const r = prev
    ? await sb.from('boards').update(row).eq('id', prev.id).select(BOARD_COLS).single()
    : await sb.from('boards').insert(row).select(BOARD_COLS).single()
  return rowToBoard(check(r as any))
}

export async function createShared(email: string, inp: { name?: any; areas?: any; members?: any }): Promise<Board | { error: string }> {
  const name = str(inp.name).trim().slice(0, 60)
  if (!name) return { error: 'Name the board.' }
  const e = low(email)
  const r = await supabaseAdmin().from('boards').insert({
    kind: 'shared', owner_email: e, name, areas: cleanAreas(inp.areas), members: cleanMembers(inp.members, e),
    settings: cleanSettings({ setupDone: true, gmail: false }, DEFAULT_SETTINGS),
  }).select(BOARD_COLS).single()
  return rowToBoard(check(r as any))
}

/** Rename, areas, settings, members: the owner only. */
export async function updateBoard(email: string, id: string, patch: { name?: any; areas?: any; settings?: any; members?: any }): Promise<Board | { error: string }> {
  const b = await boardFor(id, email)
  if (!b) return { error: 'No such board.' }
  if (!canManage(b, email)) return { error: 'Only the person who made this board can change its settings.' }
  const upd: any = { updated_at: nowIso() }
  if (patch.name !== undefined) upd.name = str(patch.name).trim().slice(0, 60) || b.name
  if (patch.areas !== undefined) upd.areas = cleanAreas(patch.areas)
  if (patch.settings !== undefined) upd.settings = cleanSettings(patch.settings, b.settings)
  if (patch.members !== undefined && b.kind === 'shared') upd.members = cleanMembers(patch.members, b.owner_email)
  const r = await supabaseAdmin().from('boards').update(upd).eq('id', b.id).select(BOARD_COLS).single()
  return rowToBoard(check(r as any))
}

/** The owner deletes a shared board (its cards go with it). A member leaves it instead. */
export async function removeShared(email: string, id: string): Promise<{ ok: true; left?: boolean } | { error: string }> {
  const b = await boardFor(id, email)
  if (!b || b.kind !== 'shared') return { error: 'No such shared board.' }
  const sb = supabaseAdmin()
  if (canManage(b, email)) {
    // The cards go with the board (cascade); their photos and videos first, best effort.
    try { const { data } = await sb.from('board_cards').select('media').eq('board_id', b.id).neq('media', '[]').limit(1000); const { dropCardMedia } = await import('./boards-media'); await dropCardMedia(((data || []) as any[]).map(r => ({ media: cleanMedia(r.media) }))) } catch { /* best effort */ }
    check(await sb.from('boards').delete().eq('id', b.id) as any); return { ok: true }
  }
  check(await sb.from('boards').update({ members: b.members.filter(m => m !== low(email)), updated_at: nowIso() }).eq('id', b.id) as any)
  return { ok: true, left: true }
}

// ── Cards ───────────────────────────────────────────────────────────────────────────────────────

/** Open cards, and what was finished in the last 60 days. */
export async function listCards(boardId: string, opts: { hideMoney?: boolean } = {}): Promise<Card[]> {
  const since = new Date(Date.now() - 60 * 86400_000).toISOString()
  const r = await supabaseAdmin().from('board_cards').select(CARD_COLS).eq('board_id', boardId).or(`done.eq.false,done_at.gte.${since}`).limit(1000) // deliberate cap: one person's board; 1,000 open and recent cards is far past usable
  const cards = ((check(r as any) as any[]) || []).map(rowToCard)
  // Revenue App cards only for a reader on the money list, and never on a shared board (lib/boards-sources-rules).
  return sortCards(opts.hideMoney ? cards.filter(c => !str(c.thread_id).startsWith(MONEY_PREFIX)) : cards)
}

export type CardInput = { title?: any; notes?: any; bucket?: any; priority?: any; area?: any; due?: any; assignees?: any; links?: any; subs?: any; summary?: any; src?: any; sort?: any }
/** A new card's lane and priority, in step: a priority with no lane puts it in that priority's lane. */
const addLane = (inp: CardInput): { bucket: Bucket; priority: Priority | null } => {
  const p = priorityLanePatch({ bucket: 'inbox', priority: null }, { bucket: inp.bucket, priority: inp.priority })
  return { bucket: p.bucket || 'inbox', priority: p.priority ?? null }
}
const areaFor = (b: Board, v: any): string | null => { const a = str(v); return a && b.areas.some(x => x.id === a) ? a : null }

export async function addCard(email: string, b: Board, inp: CardInput): Promise<{ id: string } | { error: string }> {
  const title = str(inp.title).trim().slice(0, 300)
  if (!title) return { error: 'A title is needed.' }
  const row: any = {
    board_id: b.id, title, notes: str(inp.notes).trim().slice(0, 4000) || null, ...addLane(inp), area: areaFor(b, inp.area),
    due_on: dateOf(inp.due), links: cleanCardLinks(inp.links), subs: cleanSubs(inp.subs),
    assignees: b.kind === 'shared' ? cleanMembers(inp.assignees, '') : [],
    summary: str(inp.summary).trim().slice(0, 700) || null, briefed_at: str(inp.summary).trim() ? nowIso() : null,
    src: str(inp.src).trim().slice(0, 60) || null, sort: Number.isFinite(Number(inp.sort)) ? Math.round(Number(inp.sort)) : 0, created_by: low(email),
  }
  const r = await supabaseAdmin().from('board_cards').insert(row).select('id').single()
  return { id: str((check(r as any) as any).id) }
}

/** One card of a board this person sees. Never across boards. */
export async function cardOn(b: Board, id: string): Promise<Card | null> {
  if (!/^[0-9a-f-]{36}$/i.test(str(id))) return null
  const r = await supabaseAdmin().from('board_cards').select(CARD_COLS).eq('id', id).eq('board_id', b.id).maybeSingle()
  const row = check(r as any) as any
  return row ? rowToCard(row) : null
}

export async function setCard(email: string, b: Board, id: string, p: CardInput & { done?: any; moveTo?: any }): Promise<{ ok: true } | { error: string }> {
  const cur = await cardOn(b, id)
  if (!cur) return { error: 'No such card.' }
  const upd: any = { updated_at: nowIso() }
  if (p.title !== undefined) { const t = str(p.title).trim().slice(0, 300); if (!t) return { error: 'A title is needed.' }; upd.title = t }
  if (p.notes !== undefined) upd.notes = str(p.notes).trim().slice(0, 4000) || null
  Object.assign(upd, priorityLanePatch(cur, { bucket: p.bucket, priority: p.priority }))
  if (p.area !== undefined) upd.area = areaFor(b, p.area)
  if (p.due !== undefined) { upd.due_on = dateOf(p.due); if (!upd.due_on) upd.due0 = null }
  if (p.links !== undefined) upd.links = cleanCardLinks(p.links)
  if (p.subs !== undefined) upd.subs = cleanSubs(p.subs)
  if (p.assignees !== undefined && b.kind === 'shared') upd.assignees = cleanMembers(p.assignees, '')
  if (p.sort !== undefined && Number.isFinite(Number(p.sort))) upd.sort = Math.round(Number(p.sort))
  if (p.done === true && !cur.done) { upd.done = true; upd.done_at = nowIso(); upd.done_by = low(email) }
  if (p.done === false && cur.done) { upd.done = false; upd.done_at = null; upd.done_by = null }
  // Move a card to another board this person sees (My board ↔ a shared board).
  if (p.moveTo !== undefined && str(p.moveTo) !== b.id) {
    const to = await boardFor(str(p.moveTo), email)
    if (!to) return { error: 'You cannot move a card to that board.' }
    // Revenue App figures stay on the board of the person on the money list: never onto a shared board.
    if (to.kind === 'shared' && sourceOfKey(cur.thread_id) === 'money') return { error: 'Revenue App cards stay on My board: they carry money figures.' }
    upd.board_id = to.id
    if (!to.areas.some(a => a.id === (upd.area ?? cur.area))) upd.area = null
    if (to.kind !== 'shared') upd.assignees = []
  }
  check(await supabaseAdmin().from('board_cards').update(upd).eq('id', cur.id).eq('board_id', b.id) as any)
  if (upd.done !== undefined) await agentCardChanged(cur, upd.done === true, email)
  return { ok: true }
}

export async function deleteCard(b: Board, id: string): Promise<{ ok: true } | { error: string }> {
  const cur = await cardOn(b, id)
  if (!cur) return { error: 'No such card.' }
  // A card from email is closed, not deleted: deleting it would let the next run make it again from the star.
  if (cur.thread_id) {
    check(await supabaseAdmin().from('board_cards').update({ done: true, done_at: nowIso(), updated_at: nowIso() }).eq('id', cur.id) as any)
    if (!cur.done) await agentCardChanged(cur, true, b.owner_email)
    return { ok: true }
  }
  check(await supabaseAdmin().from('board_cards').delete().eq('id', cur.id).eq('board_id', b.id) as any)
  if (cur.media.length) { const { dropCardMedia } = await import('./boards-media'); await dropCardMedia([cur]) }
  return { ok: true }
}

/** An agent's status line: one dated line at the top of the card's Claude line. */
export async function noteCard(b: Board, id: string, line: any, by: string): Promise<{ ok: true } | { error: string }> {
  const cur = await cardOn(b, id)
  if (!cur) return { error: 'No such card.' }
  const text = str(line).replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!text) return { error: 'Say what changed.' }
  const stamp = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }).format(new Date())
  const summary = (stamp + ' (' + (str(by).slice(0, 30) || 'agent') + '): ' + text + (cur.summary ? '\n' + cur.summary : '')).slice(0, 1400)
  check(await supabaseAdmin().from('board_cards').update({ summary, briefed_at: nowIso(), updated_at: nowIso() }).eq('id', cur.id) as any)
  return { ok: true }
}

// ── The hourly run ──────────────────────────────────────────────────────────────────────────────

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me'
type MailRead = { ok: true; token: string } | { ok: false; why: string }
async function mailFor(email: string): Promise<MailRead> {
  const t = await accessTokenFor(email)
  if (!t.token) return { ok: false, why: 'Google is not connected: tap "Connect Gmail" in board settings.' }
  return { ok: true, token: t.token }
}
async function gmailGet(token: string, path: string): Promise<{ ok: true; data: any } | { ok: false; status: number }> {
  const r = await fetch(GMAIL + path, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' })
  if (!r.ok) return { ok: false, status: r.status }
  return { ok: true, data: await r.json() }
}
const hdr = (m: any, name: string) => str((m?.payload?.headers || []).find((h: any) => low(h.name) === low(name))?.value)
const b64 = (s: string) => Buffer.from(str(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
const unhtml = (h: string) => h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
function bodyOf(payload: any): string {
  let plain = '', html = ''
  const walk = (p: any) => {
    if (!p) return
    if (p.mimeType === 'text/plain' && p.body?.data && !plain) plain = b64(p.body.data)
    else if (p.mimeType === 'text/html' && p.body?.data && !html) html = b64(p.body.data)
    for (const c of p.parts || []) walk(c)
  }
  walk(payload)
  const t = plain || unhtml(html)
  // Drop the quoted history: each message is read on its own, newest last.
  const cut = t.search(/\n(On .{5,120} wrote:|-{2,}\s*Original Message|From: .+\nSent: )/i)
  return (cut > 0 ? t.slice(0, cut) : t).replace(/\n{3,}/g, '\n\n').trim().slice(0, 2500)
}

/** Starred / TODO mail into cards on this board. Returns how many it made, or why it could not read. */
async function importMail(b: Board, token: string): Promise<{ made: number } | { why: string; status?: number }> {
  const sb = supabaseAdmin()
  const s = await gmailGet(token, '/threads?maxResults=30&q=' + encodeURIComponent(GMAIL_QUERY))
  if (!s.ok) return { why: s.status === 403 ? 'Gmail read permission is missing: tap "Connect Gmail" in board settings.' : 'Gmail answered ' + s.status + '.', status: s.status }
  const ids: string[] = ((s.data?.threads || []) as any[]).map(t => str(t.id)).filter(Boolean)
  if (!ids.length) return { made: 0 }
  const { data: have } = await sb.from('board_cards').select('thread_id').eq('board_id', b.id).in('thread_id', ids)
  const known = new Set(((have || []) as any[]).map(r => str(r.thread_id)))
  const fresh = ids.filter(id => !known.has(id)).slice(0, 15)
  const threads: { id: string; subject: string; from: string }[] = []
  for (const id of fresh) {
    const t = await gmailGet(token, '/threads/' + encodeURIComponent(id) + '?format=metadata&metadataHeaders=Subject&metadataHeaders=From')
    if (!t.ok) continue
    const first = (t.data?.messages || [])[0]
    threads.push({ id, subject: hdr(first, 'Subject'), from: hdr(first, 'From') })
  }
  const rows = cardsFromThreads(threads, known, null).map(c => ({ ...c, board_id: b.id, created_by: 'gmail' }))
  if (!rows.length) return { made: 0 }
  // One at a time: the unique (board, thread) index turns a race with a second run into a skipped row, not a failed batch.
  let made = 0
  for (const row of rows) { const { error } = await sb.from('board_cards').insert(row); if (!error) made++ }
  return { made }
}

/** A fresh Claude line for each open email card whose thread moved since its last line. */
async function summarize(b: Board, token: string, cards: Card[], moneyOk: boolean): Promise<number> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return 0
  const sb = supabaseAdmin()
  let done = 0
  for (const c of cards.filter(x => !x.done && x.thread_id && sourceOfKey(x.thread_id) === 'gmail')) {
    if (done >= 8) break
    const t = await gmailGet(token, '/threads/' + encodeURIComponent(str(c.thread_id)) + '?format=full')
    if (!t.ok) continue
    const msgs = (t.data?.messages || []) as any[]
    const last = Math.max(0, ...msgs.map(m => Number(m.internalDate) || 0))
    if (c.briefed_at && last <= Date.parse(c.briefed_at)) continue
    if (await budgetBlock('boards-summary')) break
    const thread = msgs.slice(-8).map(m => {
      const when = new Date(Number(m.internalDate) || 0).toISOString().slice(0, 16).replace('T', ' ')
      return '--- ' + when + ' UTC · from ' + hdr(m, 'From') + '\n' + bodyOf(m.payload)
    }).join('\n\n')
    const content = maskCodeNearDigits('Card: ' + c.title + '\n\nThread (newest last):\n' + thread)
    const { model, fallback } = await modelPairFor('boards-summary')
    const r = await anthropicMessages(key, { model, max_tokens: 300, system: withMoneyRule(SUMMARY_PROMPT, moneyOk), messages: [{ role: 'user', content }] }, fallback, 'boards-summary')
    if (!r.ok) continue
    const line = cleanSummary(maskCodeNearDigits(textOf(r.data)))
    if (!line) continue
    await sb.from('board_cards').update({ summary: line, briefed_at: nowIso(), updated_at: nowIso() }).eq('id', c.id)
    done++
  }
  return done
}

export type SweepResult = { board: string; rolled: number; made: number; briefed: number; mail?: string; sources?: Record<string, string> }
/** What one sweep shares across boards: one Slack scan, one read of the money switch. */
export type SweepCtx = { slack?: Promise<SlackScan>; people?: Promise<string[]> }

/** One board's run. `force` runs outside the 7–7 window (the "Check now" button). */
export async function sweepBoard(b: Board, opts: { force?: boolean; ctx?: SweepCtx } = {}): Promise<SweepResult> {
  const out: SweepResult = { board: b.id, rolled: 0, made: 0, briefed: 0 }
  if (!opts.force && !inSweepHours(new Date())) return out
  const sb = supabaseAdmin()
  const today = todayET()
  const ctx = opts.ctx || {}
  let cards = await listCards(b.id)
  if (b.settings.rollover) {
    for (const c of cards) {
      const p = rolloverPatch(c, today)
      if (!p) continue
      await sb.from('board_cards').update({ ...p, updated_at: nowIso() }).eq('id', c.id)
      out.rolled++
    }
  }
  // Your agents: what the Agent desk needs from you, as From Claude cards (owner of the desk only).
  try { const a = await syncAgentDesk(b); out.made += a.made } catch { /* the desk never stops the sweep */ }
  if (b.kind !== 'personal') return out
  const patch: Partial<BoardSettings> = {}
  let touched = false
  // The sources (lib/boards-sources): each reads only, each fails on its own without stopping the others.
  const status: Record<string, string> = {}
  ctx.people = ctx.people || getMoneyPeople()
  const people = await ctx.people
  // Off the money list: no money card stays on this board, whether the source is on or not.
  if (!b.settings.money && !(await moneyAllowedFor(b.owner_email, people))) { try { await purgeMoney(b.id) } catch { /* next run */ } }
  if (b.settings.slack) {
    try { ctx.slack = ctx.slack || scanSlack(); const r = await syncSlack(b, await ctx.slack, people); out.made += r.made; status.slack = r.status } catch (e: any) { status.slack = 'Slack could not be read: ' + str(e?.message || e).slice(0, 120) }
  }
  if (b.settings.work) {
    try { const r = await syncWork(b); out.made += r.made; status.work = r.status } catch (e: any) { status.work = 'Lighthouse work could not be read: ' + str(e?.message || e).slice(0, 120) }
  }
  if (b.settings.money) {
    try { const r = await syncMoney(b, people); out.made += r.made; status.money = r.status } catch (e: any) { status.money = 'The Revenue App could not be read: ' + str(e?.message || e).slice(0, 120) }
  }
  if (Object.keys(status).length) { patch.sourceStatus = status; out.sources = status; touched = true }
  if (b.settings.gmail) {
    const m = await mailFor(b.owner_email)
    let st = 'ok'
    if (!m.ok) st = m.why
    else {
      const r = await importMail(b, m.token)
      if ('why' in r) { st = r.why; if (r.status === 403) forgetToken(b.owner_email) }
      else {
        out.made += r.made
        if (b.settings.summaries) { cards = await listCards(b.id); out.briefed = await summarize(b, m.token, cards, await moneyAllowedFor(b.owner_email, people)).catch(() => 0) }
      }
    }
    out.mail = st
    patch.gmailStatus = st
    touched = true
  }
  if (touched) await sb.from('boards').update({ settings: { ...b.settings, ...patch, lastSweepAt: nowIso() } }).eq('id', b.id)
  return out
}

/** Every board that is set up. Personal boards first, at most 200 a run. */
export async function sweepAll(): Promise<{ boards: number; rolled: number; made: number; briefed: number }> {
  const { data, error } = await supabaseAdmin().from('boards').select(BOARD_COLS).order('kind').limit(200)
  if (error) { if (notReady(error)) return { boards: 0, rolled: 0, made: 0, briefed: 0 }; throw new Error(error.message) }
  const t = { boards: 0, rolled: 0, made: 0, briefed: 0 }
  const ctx: SweepCtx = {}  // one Slack scan and one read of the money switch for every board in this run
  for (const row of (data || []) as any[]) {
    const b = rowToBoard(row)
    if (!b.settings.setupDone) continue
    try {
      const r = await sweepBoard(b, { ctx })
      t.boards++; t.rolled += r.rolled; t.made += r.made; t.briefed += r.briefed
    } catch (e) { console.error('boards sweep: board ' + b.id + ' failed', str((e as any)?.message || e).slice(0, 200)) }
  }
  return t
}
