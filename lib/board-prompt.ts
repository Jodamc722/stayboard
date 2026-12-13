// ASK OR DELEGATE FROM ANY CARD (Jon, 2026-12-12; rules in lib/board-prompt-rules.ts). The desk owner types on a card:
//   a question  → Eve answers in the app, at once, from the card and its agent activity (both lines kept on the card).
//   a job       → the right agent (by work type) gets it: handOff makes the desk task; a card already with an agent gets
//                 the instruction added (replyToAgent), no error.
// Every line is a row in agent_task_messages (migration 221). Jobs start with routed_at null: Eve's thread picks them up
// from the agent_task_unrouted view every 15 minutes, sends each to the agent's own thread and stamps routed_at.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { anthropicMessages, textOf } from './anthropic-call'
import { modelPairFor } from './ai-models'
import { maskCodeNearDigits } from './eve/redact'
import { deskOwner, handOff, replyToAgent, readCard } from './boards-agents'
import { HANDOFF_AGENTS, handoffAgentName, linkedTaskId, agentLine, withLinesOnTop, AGENTS_PATH, cleanCardLinks } from './boards-rules'
import { ASK_PROMPT, PROMPT_CAP, ROUTE_PROMPT, chatLines, intentOf, isAgentKey, mentioned, parseModelRoute, pickRoute, routeByWords, routeLine, type ChatLine, type Route } from './board-prompt-rules'
import type { Board } from './boards'

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const clean = (s: string) => maskCodeNearDigits(s).replace(/\s+\n/g, '\n').trim()
export const MIGRATION_221 = 'The card chat is not set up yet: run supabase/migrations/221_agent_task_messages.sql, then try again.'
const no221 = (e: any) => /agent_task_messages/i.test(str(e?.message || e))

type Fail = { error: string; status?: number }
export type PromptResult = { ok: true; kind: 'answer' | 'sent' | 'added' | 'queued'; line: string; agent: string; route?: Route; lines: ChatLine[] }

async function budgetOk(task: string): Promise<boolean> {
  try { const { budgetBlock } = await import('./ai-budget'); return !(await budgetBlock(task)) } catch { return true }
}
async function ask(task: string, system: string, content: string, maxTokens: number): Promise<string> {
  const key = process.env.ANTHROPIC_API_KEY
  if (!key || !(await budgetOk(task))) return ''
  const { model, fallback } = await modelPairFor(task)
  const r = await anthropicMessages(key, { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: maskCodeNearDigits(content) }] }, fallback, task)
  return r.ok ? str(textOf(r.data)).trim() : ''
}

/** The card and its agent activity, as plain text for the model. */
async function cardContext(card: any, taskId: string): Promise<{ text: string; events: any[] }> {
  const db = supabaseAdmin()
  let task: any = null, events: any[] = []
  if (taskId) {
    const [t, e] = await Promise.all([
      db.from('agent_desk_tasks').select('agent,state,title,detail').eq('id', taskId).maybeSingle(),
      db.from('agent_desk_events').select('at:created_at,agent,kind,title,detail').eq('task_id', taskId).order('created_at', { ascending: true }).limit(40),
    ])
    task = t.data || null; events = (e.data || []) as any[]
  }
  const parts = [
    'Card: ' + str(card.title), card.notes ? 'Notes: ' + str(card.notes).slice(0, 3000) : '', card.summary ? 'Status lines: ' + str(card.summary).slice(0, 1500) : '',
    task ? `With ${handoffAgentName(task.agent) || task.agent} (state ${task.state}). Task: ${str(task.title)}\n${str(task.detail).slice(0, 2000)}` : 'Not with an agent.',
    events.length ? 'Agent activity (oldest first):\n' + events.slice(-15).map(e => `- ${handoffAgentName(e.agent) || 'Agent'}: ${str(e.title)}${e.detail ? ' — ' + str(e.detail).slice(0, 300) : ''}`).join('\n') : '',
  ]
  return { text: parts.filter(Boolean).join('\n\n'), events }
}

async function capped(boardId: string): Promise<boolean | null> {
  const since = new Date(Date.now() - 10 * 60_000).toISOString()
  const { count, error } = await supabaseAdmin().from('agent_task_messages').select('id', { count: 'exact', head: true }).eq('board_id', boardId).eq('author', 'jon').gte('created_at', since)
  if (error) return no221(error) ? null : false
  return (count || 0) >= PROMPT_CAP
}

/** The chat on one card, oldest first. */
export async function cardChat(email: string, b: Board, cardId: string): Promise<{ ok: true; lines: ChatLine[]; agent: string | null } | Fail> {
  if (!deskOwner(b, email)) return { error: 'Only the agent desk\'s owner can talk to the agents from a card.', status: 403 }
  const read = await readCard(b, cardId)
  if ('error' in read) return read
  if (!read.card) return { error: 'No such card.', status: 404 }
  const db = supabaseAdmin()
  const m = await db.from('agent_task_messages').select('created_at,author,kind,body').eq('card_id', read.card.id).order('created_at', { ascending: true }).limit(100)
  if (m.error) return no221(m.error) ? { ok: true, lines: [], agent: null } : { error: 'The chat could not be read.', status: 500 }
  const tid = linkedTaskId(read.card)
  let events: any[] = [], agent: string | null = null
  if (tid) {
    const [e, t] = await Promise.all([
      db.from('agent_desk_events').select('at:created_at,agent,kind,title,detail').eq('task_id', tid).order('created_at', { ascending: true }).limit(60),
      db.from('agent_desk_tasks').select('agent,state').eq('id', tid).maybeSingle(),
    ])
    events = (e.data || []) as any[]
    if (t.data && (t.data as any).state !== 'done') agent = str((t.data as any).agent)
  }
  return { ok: true, lines: chatLines((m.data || []) as any[], events), agent }
}

/** Jon types on a card: answer it, hand it to the right agent, or add it to the agent the card is with. */
export async function promptCard(email: string, b: Board, cardId: string, text: unknown, override?: unknown): Promise<PromptResult | Fail> {
  if (!deskOwner(b, email)) return { error: 'Only the agent desk\'s owner can ask or delegate from a card.', status: 403 }
  const prompt = str(text).trim().slice(0, 2000)
  if (!prompt) return { error: 'Type a question or what you need done.' }
  const cap = await capped(b.id)
  if (cap === null) return { error: MIGRATION_221, status: 503 }
  if (cap) return { error: 'That is a lot at once. Wait a few minutes, then send the rest.', status: 429 }
  const read = await readCard(b, cardId)
  if ('error' in read) return read
  const card = read.card
  if (!card) return { error: 'No such card.', status: 404 }
  const db = supabaseAdmin()
  const tid = linkedTaskId(card)
  let liveTask: any = null
  if (tid) { const { data } = await db.from('agent_desk_tasks').select('id,agent,state').eq('id', tid).maybeSingle(); if (data && (data as any).state !== 'done') liveTask = data }
  const said = (row: Record<string, any>) => db.from('agent_task_messages').insert({ board_id: b.id, card_id: card.id, ...row })
  const forced = isAgentKey(override) || !!mentioned(prompt)
  const body = mentioned(prompt)?.rest || prompt

  // 1. A question about the card, not aimed at someone: Eve answers here, now.
  if (intentOf(prompt) === 'question' && !forced) {
    const ctx = await cardContext(card, liveTask ? str(liveTask.id) : '')
    const answer = clean(await ask('board-ask', ASK_PROMPT, ctx.text + '\n\nJon asks: ' + body, 400)).slice(0, 1500)
    if (answer) {
      const now = Date.now()
      const q = await said({ author: 'jon', kind: 'question', agent: 'eve', body, task_id: liveTask?.id || null, routed_at: new Date(now).toISOString(), created_at: new Date(now).toISOString() })
      if (q.error) return no221(q.error) ? { error: MIGRATION_221, status: 503 } : { error: 'The question could not be saved.', status: 500 }
      await said({ author: 'eve', kind: 'answer', agent: 'eve', body: answer, task_id: liveTask?.id || null, routed_at: new Date(now + 1).toISOString(), created_at: new Date(now + 1).toISOString() })
      const chat = await cardChat(email, b, card.id)
      return { ok: true, kind: 'answer', line: 'Eve answered below.', agent: 'eve', lines: 'lines' in chat ? chat.lines : [] }
    }
    // No model (no key, budget paused): Eve's thread answers it on its next pickup.
    const q = await said({ author: 'jon', kind: 'question', agent: 'eve', body, task_id: liveTask?.id || null })
    if (q.error) return no221(q.error) ? { error: MIGRATION_221, status: 503 } : { error: 'The question could not be saved.', status: 500 }
    const chat = await cardChat(email, b, card.id)
    return { ok: true, kind: 'queued', line: 'Eve will answer here shortly.', agent: 'eve', lines: 'lines' in chat ? chat.lines : [] }
  }

  // 2. A job, and the card is already with an agent (and Jon did not name someone else): it goes to that agent.
  if (liveTask && (!forced || pickRoute({ override, prompt }).agent === str(liveTask.agent))) {
    const r = await replyToAgent(email, b, card.id, body)
    if ('error' in r) return r
    const route: Route = { agent: str(liveTask.agent), why: 'already on it', by: 'you' }
    await said({ author: 'jon', kind: 'instruction', agent: route.agent, body, task_id: str(liveTask.id), reason: 'already on it' })
    const chat = await cardChat(email, b, card.id)
    return { ok: true, kind: 'added', line: routeLine(route, true), agent: route.agent, route, lines: 'lines' in chat ? chat.lines : [] }
  }
  if (liveTask) return { error: 'This card is with ' + (handoffAgentName(liveTask.agent) || 'an agent') + '. Use Change to move it, then send.' }

  // 3. A new job: who by the work type, the model as the tiebreak.
  const context = [card.title, card.notes].map(str).join('\n')
  let model: { agent: string; why: string } | null = null
  if (!forced && !routeByWords(prompt) && !routeByWords(context)) model = parseModelRoute(await ask('board-route', ROUTE_PROMPT, 'Card: ' + context.slice(0, 2000) + '\n\nJon: ' + body, 80))
  const route = pickRoute({ override, prompt, context, model })
  const h = await handOff(email, b, card.id, route.agent, body)
  if ('error' in h) return h
  await said({ author: 'jon', kind: 'instruction', agent: route.agent, body, task_id: h.task || null, reason: route.why })
  const chat = await cardChat(email, b, card.id)
  return { ok: true, kind: 'sent', line: routeLine(route), agent: route.agent, route, lines: 'lines' in chat ? chat.lines : [] }
}

/** Change: the card's open task goes to another agent (the pickup sends it again, to the new one). */
export async function rerouteCard(email: string, b: Board, cardId: string, agent: unknown): Promise<{ ok: true; line: string } | Fail> {
  if (!deskOwner(b, email)) return { error: 'Only the agent desk\'s owner can move work between agents.', status: 403 }
  if (!isAgentKey(agent)) return { error: 'Pick an agent.' }
  const to = String(agent)
  const read = await readCard(b, cardId)
  if ('error' in read) return read
  const card = read.card
  if (!card) return { error: 'No such card.', status: 404 }
  const tid = linkedTaskId(card)
  if (!tid) return { error: 'This card is not with an agent yet.' }
  const db = supabaseAdmin()
  const { data: t } = await db.from('agent_desk_tasks').select('id,agent,state,area,link').eq('id', tid).maybeSingle()
  if (!t || (t as any).state === 'done') return { error: 'That task is finished. Send a new prompt instead.' }
  const from = str((t as any).agent)
  if (from === to) return { ok: true, line: 'Already with ' + (handoffAgentName(to) || to) + '.' }
  const now = new Date().toISOString()
  const up = await db.from('agent_desk_tasks').update({ agent: to, updated_at: now }).eq('id', tid).neq('state', 'done')
  if (up.error) return { error: 'The agent desk could not be changed. Try again in a moment.', status: 500 }
  const name = handoffAgentName(to) || to
  await db.from('agent_desk_events').insert({ agent: to, kind: 'update', area: (t as any).area || null, task_id: tid, link: (t as any).link || null, title: `Jon moved this from ${handoffAgentName(from) || from} to ${name}`.slice(0, 300) })
  // The latest job line follows it, unsent again, so Eve's pickup tells the new agent.
  const { data: last } = await db.from('agent_task_messages').select('id').eq('card_id', card.id).eq('kind', 'instruction').order('created_at', { ascending: false }).limit(1)
  if (last && last[0]) await db.from('agent_task_messages').update({ agent: to, routed_at: null, reason: 'you moved it' }).eq('id', (last[0] as any).id)
  const links = [{ id: 'desk', label: 'With ' + name, url: AGENTS_PATH }, ...cleanCardLinks(card.links).filter(l => l.id !== 'desk')].slice(0, 30)
  await db.from('board_cards').update({ links, summary: withLinesOnTop(card.summary, [agentLine(now, 'Jon', 'Moved to ' + name + '.')]), updated_at: now }).eq('id', card.id).eq('board_id', b.id)
  return { ok: true, line: 'Moved to ' + (HANDOFF_AGENTS.find(a => a.key === to)?.full || name) + '.' }
}
