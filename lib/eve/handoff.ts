// EVE AS CHIEF OF STAFF: hand the work to the right agent, track it, come back when it is done (Jon,
// 2026-12-09). The Slack audit of 65 chats found her stopping at "I can't" ("an admin will have to", "I can't
// close the tracker item", "I can't file that from here") with nobody holding the work. desk_handoff writes
// the work onto the Agent desk (agent_desk_tasks, state 'next', source 'eve_slack') with a feed row
// (agent_desk_events), and remembers the Slack thread it came from (app_settings eve_handoff_threads). The
// hourly slack-watch run calls announceDoneHandoffs, which posts "Done: …" back in that thread once the desk
// shows it done, so the person hears back without asking.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSetting, setSetting } from '@/lib/app-settings'
import { postThreadReply } from '@/lib/slack'
import { scrubStoredText } from './redact'
import { HANDOFF_SOURCE, shapeHandoff, handoffLine, doneLine, laneOf, type HandoffInput } from './handoff-rules'

export const HANDOFF_THREADS_KEY = 'eve_handoff_threads'
type Origin = { channel: string; thread: string; title: string; agent: string; at: string }
const DAY_CAP = 25
const KEEP_DAYS = 21

/** Desk text never carries a door code (lib/eve/redact): the desk is not on the code-sharing list. */
const clean = (s: string | null) => (s == null ? null : scrubStoredText(s))

export async function deskHandoff(input: HandoffInput, who: { email?: string | null; name?: string | null; slack?: { channel: string; thread?: string | null } | null }) {
  // Only someone the app knows can put work on Jon's desk: an unmatched Slack person is told who can.
  if (who.slack && !who.email) return { ok: false, error: 'I could not match this person to a Lighthouse login, so I cannot hand this over for them. Say who on the team should pick it up (their manager or #vr-eve).' }
  const shaped = shapeHandoff(input, { askedBy: who.name || who.email || null, where: who.slack ? `Slack <#${who.slack.channel}>` : 'the Lighthouse chat' })
  if (!shaped.ok) return shaped
  const row = { ...shaped.row, title: clean(shaped.row.title) || shaped.row.title, detail: clean(shaped.row.detail) }
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
  // The same handoff twice (a retried turn, a second ask in the thread) is one desk row.
  const { data: same } = await db.from('agent_desk_tasks').select('id,state').eq('source', HANDOFF_SOURCE).eq('agent', row.agent).eq('title', row.title).gte('created_at', since).limit(1)
  if (same && same.length) return { ok: true, already: true, task_id: (same[0] as any).id, say: handoffLine(row.agent, row.title) }
  const { count } = await db.from('agent_desk_tasks').select('id', { count: 'exact', head: true }).eq('source', HANDOFF_SOURCE).gte('created_at', since)
  if ((count || 0) >= DAY_CAP) return { ok: false, error: `I have already handed over ${DAY_CAP} things today; this one waits for a person. Post it in #vr-eve for Jon.` }
  const { data, error } = await db.from('agent_desk_tasks').insert(row).select('id').single()
  if (error || !data) return { ok: false, error: `The desk did not take it: ${String(error?.message || 'no row').slice(0, 160)}` }
  const id = String((data as any).id)
  await db.from('agent_desk_events').insert({ agent: 'eve', kind: 'update', area: row.area, title: `Eve → ${laneOf(row.agent)?.name || row.agent}: ${row.title}`.slice(0, 200), detail: row.detail, link: row.link, task_id: id }).then(() => null, () => null)
  if (who.slack && who.slack.thread) {
    const map: Record<string, Origin> = (await getSetting<Record<string, Origin>>(HANDOFF_THREADS_KEY, {}).catch(() => ({} as Record<string, Origin>))) || {}
    map[id] = { channel: who.slack.channel, thread: String(who.slack.thread), title: row.title, agent: row.agent, at: new Date().toISOString() }
    await setSetting(HANDOFF_THREADS_KEY, map, 'eve').catch(() => null)
  }
  return { ok: true, task_id: id, agent: row.agent, priority: row.priority, say: handoffLine(row.agent, row.title) }
}

/** Her handoffs and where each stands, newest first. For "what did you hand over", and before a nudge. */
export async function myHandoffs(opts: { days?: number; open?: boolean } = {}) {
  const since = new Date(Date.now() - Math.min(Math.max(Number(opts.days) || 14, 1), 60) * 86400000).toISOString()
  let q: any = supabaseAdmin().from('agent_desk_tasks').select('id,title,agent,state,priority,review_state,review_note,due,link,created_at,done_at').eq('source', HANDOFF_SOURCE).gte('created_at', since).order('created_at', { ascending: false }).limit(40)
  if (opts.open) q = q.neq('state', 'done')
  const { data, error } = await q
  if (error) return { ok: false, error: String(error.message).slice(0, 160) }
  return { ok: true, handoffs: ((data || []) as any[]).map(r => ({ ...r, agent_name: laneOf(r.agent)?.name || r.agent })), where: 'Lighthouse → Agents' }
}

/** Post "Done: …" in the thread each finished handoff came from, once; forget threads older than three weeks. */
export async function announceDoneHandoffs(): Promise<{ announced: number; open: number; dropped: number }> {
  const map: Record<string, Origin> = (await getSetting<Record<string, Origin>>(HANDOFF_THREADS_KEY, {}).catch(() => ({} as Record<string, Origin>))) || {}
  const ids = Object.keys(map)
  if (!ids.length) return { announced: 0, open: 0, dropped: 0 }
  const { data } = await supabaseAdmin().from('agent_desk_tasks').select('id,state,review_note').in('id', ids)
  const byId = new Map(((data || []) as any[]).map(r => [String(r.id), r]))
  let announced = 0, dropped = 0
  const cutoff = Date.now() - KEEP_DAYS * 86400000
  for (const id of ids) {
    const o = map[id], r = byId.get(id)
    if (!r || Date.parse(o.at) < cutoff) { delete map[id]; dropped++; continue }
    if (r.state !== 'done') continue
    const res = await postThreadReply(o.channel, o.thread, doneLine(o.agent, o.title, r.review_note ? scrubStoredText(String(r.review_note)) : null)).catch(() => ({ ok: false }))
    if ((res as any).ok) { delete map[id]; announced++ }
  }
  if (announced || dropped) await setSetting(HANDOFF_THREADS_KEY, map, 'eve').catch(() => null)
  return { announced, open: Object.keys(map).length, dropped }
}
