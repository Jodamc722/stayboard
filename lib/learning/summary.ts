// THE LEARNING SUMMARY (Learning system PR 1). Read-only numbers for the card on Settings → Eve → Memory:
// the last 7 days against the 7 before. No model calls; counts only (head: true, so no row ceiling).
import 'server-only'
import { supabaseAdmin } from '../supabase-admin'
import { getSettingFresh } from '../app-settings'
import { pageRows } from '../db-page'

export type Pair = { now: number | null; before: number | null }
export type LearningSummary = {
  newMemories: Pair
  pending: number | null
  usedPct: number | null           // live memories an answer has ever drawn on (hit_count > 0)
  practiceMatchPct: Pair           // eve_practice (match + close + grounded) / non-skip
  chatsRated: Pair
  outcomesKnown: Pair              // agent desk tasks finished
  events: { agent: string; action: string; n: number }[]
  capDrops: Record<string, number> // last 7 days, per origin
  lastFade: { at: string; count: number; undone: boolean } | null
}

const DAY = 864e5
const iso = (ms: number) => new Date(ms).toISOString()

async function count(table: string, f: (q: any) => any): Promise<number | null> {
  try { const { count, error } = await f(supabaseAdmin().from(table).select('*', { count: 'exact', head: true })); return error ? null : (count || 0) } catch { return null }
}
async function pair(table: string, col: string, extra: (q: any) => any = q => q): Promise<Pair> {
  const now = Date.now()
  const [a, b] = await Promise.all([
    count(table, q => extra(q.gte(col, iso(now - 7 * DAY)))),
    count(table, q => extra(q.gte(col, iso(now - 14 * DAY)).lt(col, iso(now - 7 * DAY)))),
  ])
  return { now: a, before: b }
}
async function practicePct(from: number, to: number): Promise<number | null> {
  try {
    const { data, error } = await supabaseAdmin().from('eve_practice').select('outcome').gte('at', iso(from)).lt('at', iso(to)).limit(5000)
    if (error) return null
    const rows = (data || []) as any[]
    const scored = rows.filter(r => String(r.outcome) !== 'skip' && r.outcome)
    if (!scored.length) return null
    return Math.round(scored.filter(r => ['match', 'close', 'grounded'].includes(String(r.outcome))).length / scored.length * 100)
  } catch { return null }
}

export async function learningSummary(): Promise<LearningSummary> {
  const now = Date.now()
  const today = iso(now).slice(0, 10)
  const live = (q: any) => q.is('superseded_by', null).or(`expires_on.is.null,expires_on.gte.${today}`)
  const [newMemories, liveN, usedN, pm1, pm0, chatsRated, outcomesKnown] = await Promise.all([
    pair('eve_memory', 'created_at'),
    count('eve_memory', live),
    count('eve_memory', q => live(q).gt('hit_count', 0)),
    practicePct(now - 7 * DAY, now), practicePct(now - 14 * DAY, now - 7 * DAY),
    pair('eve_chats', 'created_at', q => q.not('rating', 'is', null)),
    pair('agent_desk_tasks', 'done_at'),
  ])
  let pending: number | null = null
  try { const { countPending } = await import('../eve/memory-confirm'); pending = await countPending() } catch { pending = null }

  const events: LearningSummary['events'] = []
  try {
    const { rows } = await pageRows<any>((a, b) => supabaseAdmin().from('learning_events').select('agent,action').gte('at', iso(now - 7 * DAY)).order('at').range(a, b), 5)
    const m = new Map<string, number>()
    for (const r of rows) { const k = `${r.agent}\u0000${r.action}`; m.set(k, (m.get(k) || 0) + 1) }
    m.forEach((n, k) => { const [agent, action] = k.split('\u0000'); events.push({ agent, action, n }) })
    events.sort((x, y) => y.n - x.n)
  } catch { /* the table may not exist yet */ }

  const capDrops: Record<string, number> = {}
  try {
    const d = await getSettingFresh<Record<string, Record<string, number>>>('learning_cap_drops', {})
    const since = iso(now - 7 * DAY).slice(0, 10)
    for (const [day, per] of Object.entries(d || {})) if (day >= since) for (const [o, n] of Object.entries(per || {})) capDrops[o] = (capDrops[o] || 0) + Number(n || 0)
  } catch { /* none */ }

  let lastFade: LearningSummary['lastFade'] = null
  try {
    const log = await getSettingFresh<any[]>('eve_memory_cleanup_log', [])
    const f = (Array.isArray(log) ? log : []).find(e => e?.op === 'fade')
    if (f) lastFade = { at: String(f.at), count: Number(f.count || 0), undone: !!f.undone }
  } catch { /* none */ }

  return {
    newMemories, pending,
    usedPct: liveN && usedN != null ? Math.round(usedN / liveN * 1000) / 10 : null,
    practiceMatchPct: { now: pm1, before: pm0 },
    chatsRated, outcomesKnown, events, capDrops, lastFade,
  }
}
