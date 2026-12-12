// YOUR AGENTS ON YOUR BOARD (Jon, 2026-12-11). Two-way link between the Agent desk (agent_desk_tasks, written by the
// agent team and the Chief of Staff) and the owner's My board:
//   desk → board  every task waiting on Jon ('needs') becomes a From Claude card, once (thread_id 'agent:<id>');
//                 a task the desk closes or moves on closes its card.
//   board → desk  finishing the card finishes the task and writes a feed row the Chief of Staff reads.
// Only the agent desk's owner gets this (the desk is owner-only), so nobody else's board ever sees agent work.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { isSuperadmin } from './access'
import { DESK_AGENTS } from './agent-desk'
import { AGENT_PREFIX, AGENTS_PATH, agentTaskId, cardFromAgentTask, isAgentCard, withAgentLines, type AgentTask } from './boards-rules'

const nameOf = (key: string) => DESK_AGENTS.find(a => a.key === key)?.name || ''

/** Bring the desk's open asks onto this board and close cards whose task is no longer waiting. */
export async function syncAgentDesk(b: { id: string; kind: string; owner_email: string }): Promise<{ made: number; closed: number }> {
  const out = { made: 0, closed: 0 }
  if (b.kind !== 'personal' || !isSuperadmin(b.owner_email)) return out
  const db = supabaseAdmin()
  const now = () => new Date().toISOString()
  // Newest first: past the cap it is the oldest asks that wait a run, never today's.
  const { data: tasks, error } = await db.from('agent_desk_tasks').select('id,title,detail,agent,due,link,state,priority,updated_at').eq('state', 'needs').order('created_at', { ascending: false }).limit(200)
  if (error) return out
  const { data: cards, error: ce } = await db.from('board_cards').select('id,thread_id,done,done_by,title,summary,due_on,bucket,priority,updated_at').eq('board_id', b.id).like('thread_id', AGENT_PREFIX + '%').order('created_at', { ascending: false }).limit(900) // deliberate cap: one owner's agent cards, newest first
  if (ce) return out
  const have = new Map(((cards || []) as any[]).map(c => [String(c.thread_id), c]))
  const open = new Set(((tasks || []) as any[]).map(t => AGENT_PREFIX + t.id))
  for (const t of (tasks || []) as AgentTask[]) {
    const card = have.get(AGENT_PREFIX + t.id)
    if (card) {
      const f = cardFromAgentTask(t, nameOf)
      const patch: Record<string, any> = {}
      // Back in 'needs' after the desk moved it on: the card the desk closed comes back. One Jon finished stays his.
      if (card.done && card.done_by === 'agent desk') Object.assign(patch, { done: false, done_at: null, done_by: null })
      const live = !card.done || patch.done === false
      // Eve or an agent updated the ask SINCE the card last changed: title and due date follow. Otherwise Jon's own
      // edit (or roll-over) stands; the desk does not undo it every hour.
      const deskMoved = !!t.updated_at && Date.parse(t.updated_at) > Date.parse(String(card.updated_at || 0))
      if (live && deskMoved && f.title !== card.title) patch.title = f.title
      if (live && deskMoved && f.due_on && f.due_on !== String(card.due_on || '').slice(0, 10)) patch.due_on = f.due_on
      // The detail, under the dated lines agents wrote (noteCard): those are never wiped.
      const summary = withAgentLines(card.summary, f.summary)
      if (live && f.summary && summary !== (card.summary || null)) patch.summary = summary
      // The desk's priority, until Jon triages the card off From Claude: then his choice wins.
      if (live && card.bucket === 'claude' && f.priority !== (card.priority || null)) patch.priority = f.priority
      if (Object.keys(patch).length) { patch.updated_at = now(); await db.from('board_cards').update(patch).eq('id', card.id) }
      continue
    }
    const row = { board_id: b.id, ...cardFromAgentTask(t, nameOf), created_by: 'agent desk', sort: 0 }
    const r = await db.from('board_cards').insert(row)
    if (!r.error) out.made++
  }
  // The desk moved on (done, back to the agent, or gone): close the card so the board matches. Only for a task read
  // just now as not waiting; one that merely fell past the 200 above is left alone.
  const gone = ((cards || []) as any[]).filter(c => !c.done && !open.has(String(c.thread_id)))
  const ids = gone.map(c => agentTaskId(c.thread_id)).filter(id => /^[0-9a-f-]{36}$/i.test(id))
  const state = new Map<string, string>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error: se } = await db.from('agent_desk_tasks').select('id,state').in('id', ids.slice(i, i + 100))
    if (se) return out
    for (const t of (data || []) as any[]) state.set(String(t.id), String(t.state))
  }
  for (const c of gone) {
    const s = state.get(agentTaskId(c.thread_id))
    if (s === 'needs') continue
    const r = await db.from('board_cards').update({ done: true, done_at: now(), done_by: 'agent desk', updated_at: now() }).eq('id', c.id).eq('done', false)
    if (!r.error) out.closed++
  }
  return out
}

/** A card from the desk was finished (or reopened) on the board: say so on the desk. Never throws. */
export async function agentCardChanged(card: { thread_id: string | null; title: string }, done: boolean, by: string): Promise<void> {
  try {
    if (!isAgentCard(card.thread_id)) return
    const id = agentTaskId(card.thread_id)
    if (!/^[0-9a-f-]{36}$/i.test(id)) return
    const db = supabaseAdmin()
    const now = new Date().toISOString()
    const { data: t } = await db.from('agent_desk_tasks').select('id,agent,area,state').eq('id', id).maybeSingle()
    if (!t) return
    if (done && (t as any).state !== 'done') await db.from('agent_desk_tasks').update({ state: 'done', done_at: now, updated_at: now }).eq('id', id)
    else if (!done && (t as any).state === 'done') await db.from('agent_desk_tasks').update({ state: 'needs', done_at: null, updated_at: now }).eq('id', id)
    else return
    await db.from('agent_desk_events').insert({
      agent: (t as any).agent || null, kind: 'update', area: (t as any).area || null, task_id: id, link: AGENTS_PATH,
      title: `${done ? 'Finished' : 'Reopened'} on ${by.split('@')[0]}'s board: ${card.title}`.slice(0, 300), detail: null,
    })
  } catch { /* the board never fails on the desk */ }
}
