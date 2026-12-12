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
import { AGENT_PREFIX, AGENTS_PATH, agentTaskId, cardFromAgentTask, isAgentCard, type AgentTask } from './boards-rules'

const nameOf = (key: string) => DESK_AGENTS.find(a => a.key === key)?.name || ''

/** Bring the desk's open asks onto this board and close cards whose task is no longer waiting. */
export async function syncAgentDesk(b: { id: string; kind: string; owner_email: string }): Promise<{ made: number; closed: number }> {
  const out = { made: 0, closed: 0 }
  if (b.kind !== 'personal' || !isSuperadmin(b.owner_email)) return out
  const db = supabaseAdmin()
  const { data: tasks, error } = await db.from('agent_desk_tasks').select('id,title,detail,agent,due,link,state,priority').eq('state', 'needs').order('created_at').limit(200)
  if (error) return out
  const { data: cards } = await db.from('board_cards').select('id,thread_id,done,title,summary,due_on,bucket,priority').eq('board_id', b.id).like('thread_id', AGENT_PREFIX + '%').order('created_at', { ascending: false }).limit(900) // deliberate cap: one owner's agent cards, newest first
  const have = new Map(((cards || []) as any[]).map(c => [String(c.thread_id), c]))
  const open = new Set(((tasks || []) as any[]).map(t => AGENT_PREFIX + t.id))
  for (const t of (tasks || []) as AgentTask[]) {
    const card = have.get(AGENT_PREFIX + t.id)
    if (card) {
      // Eve or an agent updated the ask: the open card follows (title, the Claude line, due date).
      const f = cardFromAgentTask(t, nameOf)
      const patch: Record<string, any> = {}
      if (!card.done && f.title !== card.title) patch.title = f.title
      if (!card.done && f.summary && f.summary !== card.summary) patch.summary = f.summary
      if (!card.done && f.due_on && f.due_on !== String(card.due_on || '').slice(0, 10)) patch.due_on = f.due_on
      // The desk's priority, until Jon triages the card off From Claude: then his choice wins.
      if (!card.done && card.bucket === 'claude' && f.priority !== (card.priority || null)) patch.priority = f.priority
      if (Object.keys(patch).length) { patch.updated_at = new Date().toISOString(); await db.from('board_cards').update(patch).eq('id', card.id) }
      continue
    }
    const row = { board_id: b.id, ...cardFromAgentTask(t, nameOf), created_by: 'agent desk', sort: 0 }
    const r = await db.from('board_cards').insert(row)
    if (!r.error) out.made++
  }
  // The desk moved on (done, or back to the agent): close the card so the board matches.
  for (const c of (cards || []) as any[]) {
    if (c.done || open.has(String(c.thread_id))) continue
    const r = await db.from('board_cards').update({ done: true, done_at: new Date().toISOString(), done_by: 'agent desk', updated_at: new Date().toISOString() }).eq('id', c.id).eq('done', false)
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
