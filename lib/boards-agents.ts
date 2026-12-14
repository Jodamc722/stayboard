// YOUR AGENTS ON YOUR BOARD (Jon, 2026-12-11; both ways 2026-12-12). The link between the Agent desk (agent_desk_tasks
// and agent_desk_events, written by the agent team and the Chief of Staff) and the owner's My board:
//   desk → board  every task waiting on Jon ('needs') becomes a From Claude card, once (thread_id 'agent:<id>').
//   board → desk  "Give to an agent" on any card makes a desk task (state 'doing', source 'board') linked to the card
//                 (handOff): a plain card gets thread_id 'agent:<id>', a card from email or Slack keeps its thread and
//                 is linked by board_cards.agent_task (migration 220). The card shows "With <agent>".
//   the hourly run (syncAgentDesk) keeps a linked card in step with its task (lib/boards-rules deskCardFate):
//                 doing / next keeps a card that follows the task open; the agent's own desk updates (kind update or
//                 result) land on the card as dated lines, once each (board_cards.agent_seen_at is the mark); 'needs'
//                 shows "<agent> needs you"; 'done' closes the card (done_by 'agent desk').
//   replies       "Reply to <agent>" on a linked card (replyToAgent) writes a 'decision' event the agent reads, puts a
//                 task waiting on Jon back to 'doing', and puts a dated "(Jon)" line on the card.
//   finishing     the card finishes the task and writes a feed row the Chief of Staff reads (agentCardChanged).
//   approvals     Eve's proposals and agent_ops rows waiting on a yes, listed in the drawer of their card
//                 (listApprovals / decideApproval). Eve's go through executeProposal / rejectProposal, the same code
//                 path as her page, so mayApprove, the caps and NEEDS_HUMAN all still apply. agent_ops rows are approved
//                 only in Eve's chat (approval_ref is the cmsg_ id of that yes): the board can decline, never approve.
// Only the agent desk's owner gets the desk part (the desk is owner-only), so nobody else's board ever sees agent work.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { isSuperadmin } from './access'
import { siteOrigin } from './site-origin'
import { sourceOfKey } from './boards-sources-rules'
import { pickRoute } from './board-prompt-rules'
import {
  AGENT_PREFIX, AGENTS_PATH, AGENT_OPS_KEY, HANDOFF_AGENTS, EVE_CHAT, agentLine, cardFromAgentTask, cardPath, cleanCardLinks, deskCardFate, deskLines, eveWaiting,
  handoffAgentName, isApprovalsCard, linkedTaskId, opsCard, opsWaiting, taskFromCard, withAgentLines, withLinesOnTop,
  type AgentLink, type AgentTask, type CardLink, type DeskEvent,
} from './boards-rules'
import type { Board } from './boards'

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const low = (v: any) => str(v).trim().toLowerCase()
const nowIso = () => new Date().toISOString()
const UUID = /^[0-9a-f-]{36}$/i
const nameOf = (key: string) => handoffAgentName(key) || key || ''
export const MIGRATION_220 = 'The board is not linked to the agent desk yet: run supabase/migrations/220_board_cards_agent.sql in the Supabase SQL editor, then try again.'
const no220 = (e: any) => /agent_task|agent_seen_at/i.test(str(e?.message || e)) && /column|exist|schema/i.test(str(e?.message || e))
/** The site's https origin, for links the desk keeps (its link column takes https only). '' when unknown. */
const origin = () => { const o = siteOrigin(null).replace(/\/+$/, ''); return /^https:\/\/[^/\s]+$/.test(o) ? o : '' }
const deskUrl = () => (origin() ? origin() + AGENTS_PATH : null)

/** The agent desk's owner, on his own personal board. Nobody else ever hands work to the agents from a board. */
export const deskOwner = (b: { kind: string; owner_email: string }, email: string) => b.kind === 'personal' && isSuperadmin(b.owner_email) && low(email) === low(b.owner_email)

type CardRow = {
  id: string; thread_id: string | null; done: boolean; done_by: string | null; title: string; summary: string | null; due_on: string | null; bucket: string; priority: string | null
  updated_at: string; created_at: string; done_at: string | null; links: any; agent_task?: string | null; agent_seen_at?: string | null; src?: string | null
}
const CARD_COLS = 'id,thread_id,done,done_by,title,summary,due_on,bucket,priority,updated_at,created_at,done_at,links,src'
const TASK_COLS = 'id,title,detail,agent,due,link,state,priority,area,source,updated_at,done_at'

/** The desk link on a card ("With Builder" → the Agents tab). First among its links, one only. */
function withDeskLink(links: unknown, agentName: string): CardLink[] {
  const rest = cleanCardLinks(links).filter(l => l.id !== 'desk')
  return [{ id: 'desk', label: 'With ' + (agentName || 'an agent'), url: AGENTS_PATH }, ...rest].slice(0, 30)
}

/** Bring the desk's open asks onto this board, keep linked cards in step with their tasks, roll up agent_ops waiting on a yes. */
export async function syncAgentDesk(b: { id: string; kind: string; owner_email: string }): Promise<{ made: number; closed: number }> {
  const out = { made: 0, closed: 0 }
  if (b.kind !== 'personal' || !isSuperadmin(b.owner_email)) return out
  const db = supabaseAdmin()
  // Newest first: past the cap it is the oldest asks that wait a run, never today's.
  const { data: tasks, error } = await db.from('agent_desk_tasks').select(TASK_COLS).eq('state', 'needs').order('created_at', { ascending: false }).limit(200)
  if (error) return out
  const { data: keyed, error: ce } = await db.from('board_cards').select(CARD_COLS).eq('board_id', b.id).like('thread_id', AGENT_PREFIX + '%').order('created_at', { ascending: false }).limit(900) // deliberate cap: one owner's agent cards, newest first
  if (ce) return out
  // Cards linked by column (migration 220): handed over from the board, or answered from it. Before 220: none.
  const { data: linked, error: le } = await db.from('board_cards').select(CARD_COLS + ',agent_task,agent_seen_at').eq('board_id', b.id).not('agent_task', 'is', null).order('created_at', { ascending: false }).limit(900) // deliberate cap, as above
  const ready = !le
  const cards = new Map<string, CardRow>()
  for (const c of (keyed || []) as any[]) cards.set(str(c.id), { ...c, agent_task: null, agent_seen_at: null })
  for (const c of (ready ? linked || [] : []) as any[]) cards.set(str(c.id), c)
  // The task each card follows; an open card wins over a finished one for the same task.
  const byTask = new Map<string, CardRow>()
  for (const c of Array.from(cards.values())) {
    const tid = linkedTaskId(c)
    if (!tid) continue
    const had = byTask.get(tid)
    if (!had || (had.done && !c.done)) byTask.set(tid, c)
  }
  const patches = new Map<string, Record<string, any>>()
  const patchOf = (id: string) => { let p = patches.get(id); if (!p) { p = {}; patches.set(id, p) } return p }
  const taskOf = new Map<string, any>()
  for (const t of (tasks || []) as any[]) taskOf.set(str(t.id), t)

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  // 1. What waits on Jon: one card each. A desk card follows its task's title, date, detail and priority.
  for (const t of (tasks || []) as (AgentTask & { source?: string })[]) {
    const card = byTask.get(t.id)
    if (card) {
      const patch = patchOf(card.id)
      if (deskCardFate('needs', true, card) === 'reopen') Object.assign(patch, { done: false, done_at: null, done_by: null })
      const live = !card.done || patch.done === false
      // A card that came from the board keeps its own title, date and Claude line: the desk only links it.
      if (card.thread_id !== AGENT_PREFIX + t.id || t.source === 'board') continue
      const f = cardFromAgentTask(t, nameOf, today)
      // Eve or an agent updated the ask SINCE the card last changed: title and due date follow. Otherwise Jon's own
      // edit (or roll-over) stands; the desk does not undo it every hour.
      const deskMoved = !!t.updated_at && Date.parse(t.updated_at) > Date.parse(str(card.updated_at || 0))
      if (live && deskMoved && f.title !== card.title) patch.title = f.title
      if (live && deskMoved && f.due_on && f.due_on !== str(card.due_on).slice(0, 10)) patch.due_on = f.due_on
      // A card with no date at all gets one from the desk priority, once (Jon 12-12); after that it is a normal date.
      else if (live && !card.due_on && f.due_on) patch.due_on = f.due_on
      // Who it is from: named agent and role (older cards said "Agent" or a bare role).
      if (f.src && f.src !== card.src) patch.src = f.src
      // The detail, under the dated lines agents wrote (noteCard): those are never wiped.
      const summary = withAgentLines(card.summary, f.summary)
      if (live && f.summary && summary !== (card.summary || null)) { patch.summary = summary; card.summary = summary }
      // The desk's priority, until Jon triages the card off From Claude: then his choice wins.
      if (live && card.bucket === 'claude' && f.priority !== (card.priority || null)) patch.priority = f.priority
      continue
    }
    if (t.source === 'board') continue // its card is on the board already (or was deleted there): never a second one
    const row = { board_id: b.id, ...cardFromAgentTask(t, nameOf, today), created_by: 'agent desk', sort: 0 }
    const r = await db.from('board_cards').insert(row)
    if (!r.error) out.made++
  }

  // 2. Every other linked card: its task read now (doing, next, done or gone). A task that could not be read changes nothing.
  const others = Array.from(byTask.keys()).filter(id => !taskOf.has(id) && UUID.test(id))
  for (let i = 0; i < others.length; i += 100) {
    const { data, error: se } = await db.from('agent_desk_tasks').select(TASK_COLS).in('id', others.slice(i, i + 100))
    if (se) return out
    for (const t of (data || []) as any[]) taskOf.set(str(t.id), t)
  }
  const follows = (c: CardRow, t: any) => !!t && (t.source === 'board' || !!c.agent_task)
  for (const c of Array.from(cards.values())) {
    const tid = linkedTaskId(c)
    if (!tid || byTask.get(tid)?.id !== c.id) continue
    const t = taskOf.get(tid)
    if (t?.state === 'needs') continue // done above
    const fate = deskCardFate(t?.state, follows(c, t), c)
    if (fate === 'close') Object.assign(patchOf(c.id), { done: true, done_at: nowIso(), done_by: 'agent desk' })
    if (fate === 'reopen') Object.assign(patchOf(c.id), { done: false, done_at: null, done_by: null })
  }

  // 3. What the agent said on the desk, as dated lines on each card that follows its task (the last result lands with
  //    the close). Needs migration 220: agent_seen_at is the mark that each line lands once.
  const want = ready ? Array.from(cards.values()).filter(c => c.agent_task && byTask.get(linkedTaskId(c))?.id === c.id && taskOf.has(linkedTaskId(c))) : []
  if (want.length) {
    const ids = want.map(linkedTaskId)
    const since = want.map(c => str(c.agent_seen_at || c.created_at)).sort()[0]
    const ev: DeskEvent[] = []
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error: ee } = await db.from('agent_desk_events').select('at,agent,kind,title,task_id').in('task_id', ids.slice(i, i + 100)).in('kind', ['update', 'result']).gt('at', since).order('at', { ascending: false }).limit(500)
      if (!ee) ev.push(...((data || []) as DeskEvent[]))
    }
    for (const c of want) {
      const t = taskOf.get(linkedTaskId(c))
      const d = deskLines(ev.filter(e => e.task_id === t.id), c.agent_seen_at || c.created_at, t.agent)
      if (d.lines.length) Object.assign(patchOf(c.id), { summary: withLinesOnTop(c.summary, d.lines), agent_seen_at: d.seen })
      // The desk link says who has it now (the desk can pass a task to another agent).
      const links = cleanCardLinks(c.links)
      const desk = links.find(l => l.id === 'desk')
      if (desk && t.state !== 'done' && desk.label !== 'With ' + (nameOf(str(t.agent)) || 'an agent')) patchOf(c.id).links = withDeskLink(links, nameOf(str(t.agent)))
    }
  }

  for (const [id, patch] of Array.from(patches.entries())) {
    if (!Object.keys(patch).length) continue
    let q = db.from('board_cards').update({ ...patch, updated_at: nowIso() }).eq('id', id).eq('board_id', b.id)
    // Close only a card still open: a tap a second ago is not overwritten.
    if (patch.done === true) q = q.eq('done', false)
    const r = await q
    if (!r.error && patch.done === true) out.closed++
  }

  // 4. agent_ops rows waiting on a yes: one rolling card in From Claude.
  try { out.made += await syncOpsCard(db, b.id, ((keyed || []) as any[]).find(c => c.thread_id === AGENT_OPS_KEY)) } catch { /* the queue never stops the run */ }
  return out
}

async function syncOpsCard(db: ReturnType<typeof supabaseAdmin>, boardId: string, card: CardRow | undefined): Promise<number> {
  const { data, error } = await db.from('agent_ops').select('id,dry,status,approval_ref,created_at,ran_at,result').eq('dry', false).in('status', ['queued', 'blocked']).order('id', { ascending: false }).limit(200)
  if (error) return 0
  const waiting = opsWaiting((data || []) as any[])
  const c = opsCard(waiting.length)
  const now = nowIso()
  if (!c) {
    if (card && !card.done) await db.from('board_cards').update({ done: true, done_at: now, done_by: 'agent desk', updated_at: now }).eq('id', card.id).eq('done', false)
    return 0
  }
  if (!card) { const r = await db.from('board_cards').insert({ board_id: boardId, ...c, created_by: 'agent desk', sort: 0 }); return r.error ? 0 : 1 }
  const patch: Record<string, any> = {}
  if (card.title !== c.title) patch.title = c.title
  // Closed by the run: back. Closed by Jon: back only for a row queued after he closed it.
  const newest = waiting.map(r => str((r as any).created_at)).sort().pop() || ''
  if (card.done && (card.done_by === 'agent desk' || (newest && Date.parse(newest) > Date.parse(str(card.done_at || 0))))) Object.assign(patch, { done: false, done_at: null, done_by: null })
  if (Object.keys(patch).length) await db.from('board_cards').update({ ...patch, updated_at: now }).eq('id', card.id)
  return 0
}

/** A card linked to the desk was finished (or reopened) on the board: say so on the desk. Never throws. */
export async function agentCardChanged(card: { id?: string; thread_id: string | null; title: string }, done: boolean, by: string): Promise<void> {
  try {
    const db = supabaseAdmin()
    let own: string | null = null
    if (card.id) { const { data } = await db.from('board_cards').select('agent_task').eq('id', card.id).maybeSingle(); own = (data as any)?.agent_task || null } // before 220: an error, so null
    const id = linkedTaskId({ thread_id: card.thread_id, agent_task: own })
    if (!id) return
    const now = nowIso()
    const { data: t } = await db.from('agent_desk_tasks').select('id,agent,area,state').eq('id', id).maybeSingle()
    if (!t) return
    if (done && (t as any).state !== 'done') await db.from('agent_desk_tasks').update({ state: 'done', done_at: now, updated_at: now }).eq('id', id)
    else if (!done && (t as any).state === 'done') await db.from('agent_desk_tasks').update({ state: 'needs', done_at: null, updated_at: now }).eq('id', id)
    else return
    // The feed's link column takes https only: the full address of the Agents tab, or none.
    await db.from('agent_desk_events').insert({
      agent: (t as any).agent || null, kind: 'update', area: (t as any).area || null, task_id: id, link: deskUrl(),
      title: `${done ? 'Finished' : 'Reopened'} on ${by.split('@')[0]}'s board: ${card.title}`.slice(0, 300), detail: null,
    })
  } catch { /* the board never fails on the desk */ }
}

/** Which cards on this board are linked to a desk task, and where each task stands. Empty for anyone but the desk's owner. */
export async function agentLinks(b: { id: string; kind: string; owner_email: string }, email: string, cards: { id: string; thread_id: string | null }[]): Promise<Record<string, AgentLink>> {
  const out: Record<string, AgentLink> = {}
  if (!deskOwner(b, email) || !cards.length) return out
  try {
    const db = supabaseAdmin()
    const own = new Map<string, string>()
    const { data: rows, error } = await db.from('board_cards').select('id,agent_task').eq('board_id', b.id).not('agent_task', 'is', null).limit(900)
    if (!error) for (const r of (rows || []) as any[]) own.set(str(r.id), str(r.agent_task))
    const tidOf = new Map<string, string>()
    for (const c of cards) { const t = linkedTaskId({ thread_id: c.thread_id, agent_task: own.get(c.id) || null }); if (t) tidOf.set(c.id, t) }
    const ids = Array.from(new Set(Array.from(tidOf.values())))
    const tasks = new Map<string, any>()
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error: te } = await db.from('agent_desk_tasks').select('id,agent,state').in('id', ids.slice(i, i + 100))
      if (te) return out
      for (const t of (data || []) as any[]) tasks.set(str(t.id), t)
    }
    for (const [cid, tid] of Array.from(tidOf.entries())) {
      const t = tasks.get(tid)
      if (t) out[cid] = { task: tid, key: str(t.agent), name: nameOf(str(t.agent)) || str(t.agent), state: t.state }
    }
  } catch { /* the board shows without the links */ }
  return out
}

type Result = { ok: true; task?: string; agent?: string; why?: string } | { error: string; status?: number }
export async function readCard(b: Board, id: string): Promise<{ card: any | null; ready: boolean } | { error: string; status?: number }> {
  if (!UUID.test(str(id))) return { card: null, ready: true }
  const db = supabaseAdmin()
  const cols = 'id,title,notes,priority,area,thread_id,links,summary,done'
  const r = await db.from('board_cards').select(cols + ',agent_task').eq('id', id).eq('board_id', b.id).maybeSingle()
  if (!r.error) return { card: r.data, ready: true }
  if (!no220(r.error)) return { error: 'The card could not be read. Try again in a moment.', status: 500 }
  const r2 = await db.from('board_cards').select(cols).eq('id', id).eq('board_id', b.id).maybeSingle()
  return r2.error ? { error: 'The card could not be read. Try again in a moment.', status: 500 } : { card: r2.data ? { ...(r2.data as any), agent_task: null } : null, ready: false }
}

/** "Give to an agent": the card becomes a desk task (doing, source 'board'), linked to the card both ways. */
export async function handOff(email: string, b: Board, cardId: string, agent: string, instruction: unknown): Promise<Result> {
  if (!deskOwner(b, email)) return { error: 'Only the agent desk\'s owner can give cards to agents, from his own board.', status: 403 }
  // 'auto' (Jon 12-14: "you shouldn't have to select it"): the same routing as the Ask box, from the card's own words
  // and the instruction: an @name, the work-type table, else Eve, who hands it on. No model call; Change still moves it.
  const auto = agent === 'auto' || agent === ''
  if (!auto && !HANDOFF_AGENTS.some(a => a.key === agent)) return { error: 'Pick an agent.' }
  const read = await readCard(b, cardId)
  if ('error' in read) return read
  const card = read.card
  if (!card) return { error: 'No such card.', status: 404 }
  let why = ''
  if (auto) { const r = pickRoute({ prompt: instruction, context: [card.title, card.notes].filter(Boolean).join('\n') }); agent = HANDOFF_AGENTS.some(x => x.key === r.agent) ? r.agent : 'eve'; why = r.why }  // never an unknown desk key (Vic)
  // A card from email or Slack is linked by the agent_task column, and every card's agent lines need agent_seen_at:
  // the whole hand-over waits for migration 220.
  if (!read.ready) return { error: MIGRATION_220, status: 503 }
  if (card.done) return { error: 'This card is finished. Reopen it first.' }
  if (isApprovalsCard(card.thread_id)) return { error: 'This card lists approvals: approve or decline them on the card.' }
  const db = supabaseAdmin()
  const was = linkedTaskId(card)
  if (was) {
    const { data: t } = await db.from('agent_desk_tasks').select('state,agent').eq('id', was).maybeSingle()
    if (t && (t as any).state !== 'done') return { error: 'This card is already with ' + (nameOf(str((t as any).agent)) || 'an agent') + '. Reply to them on the card instead.' }
  }
  const name = nameOf(agent)
  const area = b.areas.find(a => a.id === card.area) || null
  const t = taskFromCard({ id: card.id, title: card.title, notes: card.notes, priority: card.priority, area, source: sourceOfKey(card.thread_id) }, agent, instruction, origin())
  const now = nowIso()
  const ins = await db.from('agent_desk_tasks').insert({ ...t, sort: 0, created_at: now, updated_at: now }).select('id').single()
  if (ins.error || !(ins.data as any)?.id) return { error: /agent_desk_tasks|does not exist|schema cache/i.test(str(ins.error?.message)) ? 'The agent desk is not set up yet (migration 190).' : 'The agent desk could not take it. Try again in a moment.', status: 500 }
  const id = str((ins.data as any).id)
  const ask = str(instruction).replace(/\s+/g, ' ').trim()
  const patch: Record<string, any> = {
    agent_task: id, agent_seen_at: now, links: withDeskLink(card.links, name), updated_at: now,
    summary: withLinesOnTop(card.summary, [agentLine(now, 'Jon', 'Gave this to ' + name + (ask ? ': ' + ask : '.'))]),
  }
  if (!card.thread_id) patch.thread_id = AGENT_PREFIX + id
  const up = await db.from('board_cards').update(patch).eq('id', card.id).eq('board_id', b.id)
  if (up.error) { await db.from('agent_desk_tasks').delete().eq('id', id); return { error: 'The card could not be linked. Nothing was sent.', status: 500 } }
  await db.from('agent_desk_events').insert({
    agent, kind: 'update', area: t.area, task_id: id, link: t.link,
    title: `Jon handed "${t.title.slice(0, 200)}" to ${name}`.slice(0, 300), detail: ask ? ask.slice(0, 2000) : null,
  })
  return { ok: true, task: id, agent, ...(why ? { why } : {}) }
}

/** "Reply to <agent>": a 'decision' event the agent reads; a task waiting on Jon goes back to 'doing'. */
export async function replyToAgent(email: string, b: Board, cardId: string, text: unknown): Promise<Result> {
  if (!deskOwner(b, email)) return { error: 'Only the agent desk\'s owner can answer the agents.', status: 403 }
  const body = str(text).trim().slice(0, 2000)
  if (!body) return { error: 'Write a reply first.' }
  const read = await readCard(b, cardId)
  if ('error' in read) return read
  const card = read.card
  if (!card) return { error: 'No such card.', status: 404 }
  const tid = linkedTaskId(card)
  if (!tid) return { error: 'This card is not with an agent. Give it to one first.' }
  const db = supabaseAdmin()
  const { data: t, error } = await db.from('agent_desk_tasks').select('id,agent,area,state').eq('id', tid).maybeSingle()
  if (error) return { error: 'The agent desk could not be read. Try again in a moment.', status: 500 }
  if (!t) return { error: 'That task is no longer on the agent desk.' }
  if ((t as any).state === 'done') return { error: 'The agent finished this. Give the card to an agent again to start a new task.' }
  const now = nowIso()
  const name = nameOf(str((t as any).agent)) || 'the agent'
  const line = body.replace(/\s+/g, ' ')
  const ev = await db.from('agent_desk_events').insert({
    agent: (t as any).agent || null, kind: 'decision', area: (t as any).area || null, task_id: tid,
    link: origin() ? origin() + cardPath(card.id) : null, title: ('Jon replied: ' + line).slice(0, 300), detail: body,
  })
  if (ev.error) return { error: 'The reply did not reach the desk. Try again in a moment.', status: 500 }
  if ((t as any).state === 'needs') await db.from('agent_desk_tasks').update({ state: 'doing', updated_at: now }).eq('id', tid).eq('state', 'needs')
  const patch: Record<string, any> = { summary: withLinesOnTop(card.summary, [agentLine(now, 'Jon', line)]), links: withDeskLink(card.links, name), updated_at: now }
  // Answered from the board: the card now follows the task through 'doing' (it stays open with "With <agent>").
  if (read.ready && !card.agent_task) Object.assign(patch, { agent_task: tid, agent_seen_at: now })
  if (card.done) Object.assign(patch, { done: false, done_at: null, done_by: null })
  await db.from('board_cards').update(patch).eq('id', card.id).eq('board_id', b.id)
  return { ok: true, task: tid }
}

// ── Approvals ───────────────────────────────────────────────────────────────────────────────────

export type EveItem = { id: string; kind: string; action: string; summary: string; why: string; at: string }
export type OpsItem = { id: string; op: string; status: string; why: string; at: string; by: string }
/** What waits on a yes: Eve's proposals (any admin); agent_ops rows (the owner only). */
export async function listApprovals(email: string): Promise<{ eve: EveItem[]; ops: OpsItem[] | null; chat: string; ready: boolean }> {
  const db = supabaseAdmin()
  const out = { eve: [] as EveItem[], ops: null as OpsItem[] | null, chat: EVE_CHAT, ready: true }
  const { data, error } = await db.from('eve_actions').select('id,kind,payload,why,expires_at,created_at').eq('status', 'proposed').in('kind', ['ask', 'draft']).order('created_at', { ascending: false }).limit(300)
  if (error) out.ready = false
  out.eve = eveWaiting((data || []) as any[]).slice(0, 50).map(r => ({
    id: str(r.id), kind: str(r.kind), action: str(r.payload?.action).slice(0, 60),
    summary: str(r.payload?.summary || r.payload?.subject || r.payload?.title || (r.kind === 'draft' ? 'A draft' : 'A proposal')).replace(/\s+/g, ' ').slice(0, 300),
    why: str(r.why || r.payload?.why).replace(/\s+/g, ' ').slice(0, 300), at: str(r.created_at),
  }))
  if (isSuperadmin(email)) {
    const { data: ops, error: oe } = await db.from('agent_ops').select('id,op,dry,status,approval_ref,requested_by,created_at,ran_at,result').eq('dry', false).in('status', ['queued', 'blocked']).order('id', { ascending: false }).limit(200)
    // Never the args: they carry review text, emails, listing bodies. What it is, who asked, why it waits.
    if (!oe) out.ops = opsWaiting((ops || []) as any[]).slice(0, 50).map(r => ({
      id: str(r.id), op: str(r.op), status: str(r.status), why: str(r.result?.error || 'waiting for your yes').slice(0, 200), at: str(r.created_at), by: str(r.requested_by).slice(0, 80),
    }))
  }
  return out
}

/** Approve or decline one. Eve's through her own code path; agent_ops can only be declined here. `email` is the signed-in person. */
export async function decideApproval(email: string, kind: unknown, id: unknown, op: unknown, note?: unknown): Promise<{ ok: boolean; done?: string; error?: string; status?: number }> {
  const rid = str(id).trim().slice(0, 64)
  if (!rid) return { ok: false, error: 'Which one?', status: 400 }
  if (op !== 'approve' && op !== 'decline') return { ok: false, error: 'op must be approve or decline.', status: 400 }
  const by = low(email)
  if (kind === 'eve') {
    const { executeProposal, rejectProposal } = await import('./eve/agent-mode')
    if (op === 'approve') { const r = await executeProposal(rid, by); return r.ok ? { ok: true, done: r.done } : { ok: false, error: r.error || 'It could not be carried out.', status: 400 } }
    const r = await rejectProposal(rid, by, str(note).trim() ? str(note).slice(0, 300) : 'declined on My board')
    return r.ok ? { ok: true } : { ok: false, error: 'It could not be declined. Try again in a moment.', status: 500 }
  }
  if (kind === 'ops') {
    if (!isSuperadmin(by)) return { ok: false, error: 'Only the owner decides agent actions.', status: 403 }
    // The queue runs a live row only with approval_ref = the cmsg_ id of Jon's yes in the chat: a board tap is not one.
    if (op === 'approve') return { ok: false, error: 'Agent actions are approved in Eve\'s chat (the yes there is the approval on record). Open the chat and say yes there.', status: 400 }
    if (!/^\d{1,18}$/.test(rid)) return { ok: false, error: 'Which one?', status: 400 }
    const { data, error } = await supabaseAdmin().from('agent_ops').update({ status: 'refused', result: { error: 'declined by ' + by + ' on My board' }, ran_at: nowIso() })
      .eq('id', rid).eq('dry', false).in('status', ['queued', 'blocked']).select('id')
    if (error) return { ok: false, error: 'It could not be declined. Try again in a moment.', status: 500 }
    return (data || []).length ? { ok: true } : { ok: false, error: 'It is no longer waiting.', status: 409 }
  }
  return { ok: false, error: 'kind must be eve or ops.', status: 400 }
}
