// GM BOARD (server) — loads the three sources and applies Jon's board actions. Rules live in lib/gm-board-rules.ts.
// JON ONLY: called from /api/gm/board, which is requireAdmin('owner'). Nothing here sends mail, Slack or texts.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSettingFresh, setSetting } from './app-settings'
import { listDesk, deskState, patchItem, useFreshDraft } from './gm-desk'
import { myBoards, setCard } from './boards'
import { replyToAgent } from './boards-agents'
import { HANDOFF_AGENTS, handoffAgentName } from './boards-rules'
import { buildBoard, cleanMerges, type BoardItem, type CardRow, type LoopRow, type TaskRow } from './gm-board-rules'
import { maskSecrets } from './gm-desk-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
/** One thing can be on several sources at once (a Slack issue raised five times is five members). */
const MAX_MEMBERS = 12
const nowIso = () => new Date().toISOString()
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MERGE_KEY = 'gm_board_merge'
const CARD_COLS = 'id,title,summary,notes,due_on,done,priority,area,assignees,links,thread_id,agent_task,src,updated_at,created_at'
const TASK_COLS = 'id,title,detail,agent,state,area,priority,due,link,source,updated_at,created_at'
const LOOP_COLS = 'id,kind,summary,channel,channel_name,msg_ts,thread_ts,owner_name,unit,urgent,due_at,tracked_in,first_seen,last_seen,taskId:evidence->>taskId,matchedBy:evidence->>matchedBy'
const loopRow = (r: any): LoopRow => ({ ...r, id: str(r.id), kind: str(r.kind), summary: maskSecrets(str(r.summary)), channel: str(r.channel), msg_ts: str(r.msg_ts), taskId: str(r.taskId), matchedBy: str(r.matchedBy), urgent: !!r.urgent })

export const agentName = (k: string) => (k === 'jon' ? 'Jon' : handoffAgentName(k) || k)
export const AGENT_CHOICES = HANDOFF_AGENTS.map(a => ({ key: a.key, name: a.name, role: a.role }))

export async function readBoard(email: string): Promise<{ items: BoardItem[]; strip: { forYou: number; archived: number; worth: number }; state: Awaited<ReturnType<typeof deskState>>; agents: typeof AGENT_CHOICES }> {
  const db = supabaseAdmin()
  const [desk, state, mine, tasksR, merges, loopsR] = await Promise.all([
    listDesk(),
    deskState(),
    myBoards(email),
    db.from('agent_desk_tasks').select(TASK_COLS).not('state', 'in', '(done,dropped)').order('created_at', { ascending: false }).limit(400),
    getSettingFresh<any>(MERGE_KEY, []),
    // Open Slack issues, newest first. The watch closes and expires them, so the open list stays short.
    db.from('eve_slack_items').select(LOOP_COLS).eq('status', 'open').order('last_seen', { ascending: false }).limit(150),
  ])
  if (tasksR.error) throw new Error('The agent asks could not be read.')
  if (loopsR.error) throw new Error('The open Slack issues could not be read.')
  const loops = ((loopsR.data || []) as any[]).map(loopRow)
  let cards: CardRow[] = []
  if (mine.personal) {
    const r = await db.from('board_cards').select(CARD_COLS).eq('board_id', mine.personal.id).eq('done', false).order('created_at', { ascending: false }).limit(600)
    if (r.error) throw new Error('Your board could not be read.')
    cards = (r.data || []) as any
  }
  const { items, strip } = buildBoard({ desk, cards, tasks: (tasksR.data || []) as TaskRow[], loops, merges: cleanMerges(merges), mailbox: state.mailbox || '', agentName })
  return { items, strip, state, agents: AGENT_CHOICES }
}

type Res = { ok: true } | { ok: false; error: string; status?: number }
async function personal(email: string) {
  const mine = await myBoards(email)
  return mine.personal
}

/** Done on one item: every member closes (desk on the desk only, card on the board, task on the agent desk). */
/** `by` names who closed it when it was not Jon (the hourly check), so the logs and the sorter's lessons never read it as him. */
export async function doneItem(email: string, members: { source: string; id: string }[], by = email, reason = 'Jon marked it done'): Promise<Res> {
  if (!members.length || members.length > MAX_MEMBERS || members.some(m => !UUID.test(str(m.id)))) return { ok: false, error: 'Bad item.', status: 400 }
  const b = await personal(email)
  const db = supabaseAdmin()
  for (const m of members) {
    if (m.source === 'desk') { const r = await patchItem(m.id, { status: 'done' }, 'jon', by); if (!r.ok) return { ok: false, error: r.why } }
    else if (m.source === 'card') { if (!b) return { ok: false, error: 'Your board is not set up.' }; const r = await setCard(by, b, m.id, { done: true }); if ('error' in r) return { ok: false, error: r.error } }
    else if (m.source === 'task') {
      const now = nowIso()
      const r = await db.from('agent_desk_tasks').update({ state: 'done', done_at: now, updated_at: now }).eq('id', m.id).neq('state', 'done')
      if (r.error) return { ok: false, error: 'The agent ask did not close. Try again.' }
    } else if (m.source === 'loop') {
      const r = await db.from('eve_slack_items').update({ status: 'closed', closed_reason: reason.slice(0, 300), closed_at: nowIso() }).eq('id', m.id).eq('status', 'open')
      if (r.error) return { ok: false, error: 'The Slack issue did not close. Try again.' }
    } else return { ok: false, error: 'Bad item.', status: 400 }
  }
  return { ok: true }
}

/** Undo of Done (the round check's Undo): every member opens again. An agent ask goes back to waiting on Jon. */
export async function reopenItem(email: string, members: { source: string; id: string }[], by = email): Promise<Res> {
  if (!members.length || members.length > MAX_MEMBERS || members.some(m => !UUID.test(str(m.id)))) return { ok: false, error: 'Bad item.', status: 400 }
  const b = await personal(email)
  const db = supabaseAdmin()
  for (const m of members) {
    if (m.source === 'desk') { const r = await patchItem(m.id, { status: 'open' }, 'jon', by); if (!r.ok && r.why !== 'Nothing changed.') return { ok: false, error: r.why } }
    else if (m.source === 'card') { if (!b) return { ok: false, error: 'Your board is not set up.' }; const r = await setCard(email, b, m.id, { done: false }); if ('error' in r) return { ok: false, error: r.error } }
    else if (m.source === 'task') {
      const r = await db.from('agent_desk_tasks').update({ state: 'needs', done_at: null, updated_at: nowIso() }).eq('id', m.id).eq('state', 'done')
      if (r.error) return { ok: false, error: 'The agent ask did not open again. Try again.' }
    } else if (m.source === 'loop') {
      // keptOpen: the reason it was closed for. The Slack watch does not close it for that same reason again.
      const { data: l, error: le } = await db.from('eve_slack_items').select('evidence,closed_reason,status').eq('id', m.id).maybeSingle()
      if (le || !l) return { ok: false, error: 'The Slack issue did not open again. Try again.' }
      if ((l as any).status === 'open') continue
      const r = await db.from('eve_slack_items').update({ status: 'open', closed_reason: null, closed_at: null, last_seen: nowIso(), evidence: { ...((l as any).evidence || {}), keptOpen: str((l as any).closed_reason).replace(/^Hourly check: /, '') } }).eq('id', m.id)
      if (r.error) return { ok: false, error: 'The Slack issue did not open again. Try again.' }
    } else return { ok: false, error: 'Bad item.', status: 400 }
  }
  return { ok: true }
}

/** "Use the new draft" on one desk item. Nothing is sent. */
export async function freshItem(email: string, members: { source: string; id: string }[]): Promise<Res> {
  const m = members[0]
  if (members.length !== 1 || m.source !== 'desk' || !UUID.test(str(m.id))) return { ok: false, error: 'Bad item.', status: 400 }
  const r = await useFreshDraft(m.id, email)
  return r.ok ? { ok: true } : { ok: false, error: r.why }
}

/** A new due date on every member that has a date (desk due, card due_on, task due). */
export async function dueItem(email: string, members: { source: string; id: string }[], day: unknown): Promise<Res> {
  const d = str(day)
  if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) return { ok: false, error: 'Pick a date.', status: 400 }
  if (!members.length || members.length > MAX_MEMBERS || members.some(m => !UUID.test(str(m.id)))) return { ok: false, error: 'Bad item.', status: 400 }
  const b = await personal(email)
  const db = supabaseAdmin()
  for (const m of members) {
    if (m.source === 'desk') { const r = await patchItem(m.id, { due: d || null }, 'jon', email); if (!r.ok) return { ok: false, error: r.why } }
    else if (m.source === 'card' && b) { const r = await setCard(email, b, m.id, { due: d || null }); if ('error' in r) return { ok: false, error: r.error } }
    else if (m.source === 'task') { const r = await db.from('agent_desk_tasks').update({ due: d || null, updated_at: nowIso() }).eq('id', m.id); if (r.error) return { ok: false, error: 'The date did not save.' } }
  }
  return { ok: true }
}

/** Owner: Jon or an agent (step 1). On an agent ask the agent changes; on a desk item the owner line changes.
 *  A card with no agent ask keeps Jon (handing a card to an agent is the board's own "Ask or delegate"). */
export async function ownerItem(email: string, members: { source: string; id: string }[], owner: unknown): Promise<Res> {
  const o = str(owner)
  if (o !== 'jon' && !AGENT_CHOICES.some(a => a.key === o)) return { ok: false, error: 'Pick Jon or an agent.', status: 400 }
  if (!members.length || members.length > MAX_MEMBERS || members.some(m => !UUID.test(str(m.id)))) return { ok: false, error: 'Bad item.', status: 400 }
  const db = supabaseAdmin()
  let changed = 0
  for (const m of members) {
    if (m.source === 'task') { const r = await db.from('agent_desk_tasks').update({ agent: o, updated_at: nowIso() }).eq('id', m.id); if (r.error) return { ok: false, error: 'The owner did not save.' }; changed++ }
    else if (m.source === 'desk') { const r = await patchItem(m.id, { owner: o === 'jon' ? null : agentName(o) }, 'jon', email); if (!r.ok) return { ok: false, error: r.why }; changed++ }
  }
  return changed ? { ok: true } : { ok: false, error: 'To give a board card to an agent, use Ask or delegate on My board.' }
}

/** Jon's reply to an agent: through the card when there is one (the board's own path), else straight onto the ask. */
export async function replyItem(email: string, members: { source: string; id: string }[], text: unknown): Promise<Res> {
  // agent_desk_events is readable beyond Jon (read_all), so a pasted code or sign-in link is masked first (Vic 12-26).
  const body = maskSecrets(str(text).trim().slice(0, 2000))
  if (!body) return { ok: false, error: 'Write a reply first.' }
  // Never put a reply on an item that touches a private desk email, even if the board rules change later.
  const deskIds = members.filter(m => m.source === 'desk' && UUID.test(m.id)).map(m => m.id)
  if (deskIds.length) {
    const { data: priv, error: pe } = await supabaseAdmin().from('gm_desk_items').select('id').in('id', deskIds).eq('private', true)
    if (pe) return { ok: false, error: 'Could not check the email. Try again.' }
    if ((priv || []).length) return { ok: false, error: 'This is a private email. Replies to agents are off for it.', status: 403 }
  }
  const card = members.find(m => m.source === 'card'), task = members.find(m => m.source === 'task')
  if (card && UUID.test(card.id)) {
    const b = await personal(email)
    if (!b) return { ok: false, error: 'Your board is not set up.' }
    const r = await replyToAgent(email, b, card.id, body)
    return 'error' in r ? { ok: false, error: r.error, status: r.status } : { ok: true }
  }
  if (!task || !UUID.test(task.id)) return { ok: false, error: 'This is not with an agent.' }
  const db = supabaseAdmin()
  const { data: t, error } = await db.from('agent_desk_tasks').select('id,agent,area,state').eq('id', task.id).maybeSingle()
  if (error || !t) return { ok: false, error: 'That ask is no longer on the agent desk.' }
  if ((t as any).state === 'done') return { ok: false, error: 'The agent finished this already.' }
  const line = body.replace(/\s+/g, ' ')
  const ev = await db.from('agent_desk_events').insert({ agent: (t as any).agent || null, kind: 'decision', area: (t as any).area || null, task_id: task.id, link: null, title: ('Jon replied: ' + line).slice(0, 300), detail: body })
  if (ev.error) return { ok: false, error: 'The reply did not reach the agent desk. Try again.' }
  if ((t as any).state === 'needs') await db.from('agent_desk_tasks').update({ state: 'doing', updated_at: nowIso() }).eq('id', task.id).eq('state', 'needs')
  return { ok: true }
}

/** "Same as": Jon joins two items he knows are one thing. Stored as a pair; "Split" takes it off. */
export async function mergeItems(a: unknown, b: unknown, split = false): Promise<Res> {
  const ka = str(a), kb = str(b)
  const ok = (k: string) => /^(desk|card|task):[0-9a-f-]{36}$/i.test(k)
  if (!ok(ka) || !ok(kb) || ka === kb) return { ok: false, error: 'Pick two different items.', status: 400 }
  const cur = cleanMerges(await getSettingFresh<any>(MERGE_KEY, []))
  const rest = cur.filter(([x, y]) => !((x === ka && y === kb) || (x === kb && y === ka)))
  const w = await setSetting(MERGE_KEY, split ? rest : [...rest, [ka, kb]])
  return w.ok ? { ok: true } : { ok: false, error: 'That did not save. Try again.' }
}
