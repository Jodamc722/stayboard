// WHAT THE BEST OPERATORS DO — the runner. One subject at a time she searches the web, writes what
// she found with the page it came from, and compares each line with what she holds about how Stay
// does it (lib/eve/outside-study-rules.ts says why and what keeps it honest).
//
// WHAT IT WRITES. Insights in her memory marked "Outside practice (<who>)", each with its page, the
// comparison and an idea to try. Never a house rule, never in a guest draft, nothing sent or changed.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { anthropicMessages, textOf } from '@/lib/anthropic-call'
import { modelPairFor } from '@/lib/ai-models'
import { saveMemory } from './memory'
import { agentAllowed } from './agent-mode'
import { hourRoom } from './practice'
import { houseRulesFor } from './house-rules'
import { CURRICULUM, AREAS, nextSubjects, OUTSIDE_SYSTEM, outsideUser, cleanFindings, outsideLine, normOutside, type Subject } from './outside-study-rules'

export const OUTSIDE_KEY = 'eve_outside_study'
const TASK = 'outside-study'
const str = (v: any) => (v == null ? '' : String(v))

export type OutsideRun = { ok: boolean; error?: string; skipped?: string; read: { subject: string; found: number; kept: number; different: number }[]; kept: number; left: number; spentToday: number | null; ms: number }

async function spentToday(): Promise<number | null> {
  try {
    const et = new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10)
    const { data, error } = await supabaseAdmin().from('ai_usage').select('cost_usd').eq('task', TASK).gte('at', new Date(et + 'T05:00:00Z').toISOString()).limit(2000)
    if (error) return null
    return Math.round(((data as any[]) || []).reduce((a, r) => a + (Number(r.cost_usd) || 0), 0) * 1000) / 1000
  } catch { return null }
}

/** What her own records say Stay does on a subject: confirmed house lines first, then what the history study found. */
async function oursOn(s: Subject): Promise<string[]> {
  const out: string[] = []
  try { for (const r of await houseRulesFor({ text: s.q, cap: 8 })) out.push(r.text) } catch { /* none */ }
  try {
    const terms = s.q.toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 6).slice(0, 6)
    if (terms.length) {
      const { data } = await supabaseAdmin().from('eve_memory').select('text').is('superseded_by', null).eq('created_by', 'deep-study').eq('kind', 'insight').or(terms.map(t => `text.ilike.%${t}%`).join(',')).order('created_at', { ascending: false }).limit(6)
      for (const r of ((data as any[]) || [])) out.push(str(r.text))
    }
  } catch { /* none */ }
  return Array.from(new Set(out)).slice(0, 12)
}

export async function runOutsideStudy(opts: { limit?: number; deadline?: number; only?: string; force?: boolean } = {}): Promise<OutsideRun> {
  const t0 = Date.now()
  const out: OutsideRun = { ok: true, read: [], kept: 0, left: 0, spentToday: null, ms: 0 }
  const done = () => { out.ms = Date.now() - t0; return out }
  try {
    const key = process.env.ANTHROPIC_API_KEY
    if (!key) { out.skipped = 'AI is not configured'; return done() }
    const state = normOutside(await getSettingFresh<any>(OUTSIDE_KEY, null))
    if (!state.on && !opts.force) { out.skipped = 'outside reading is switched off'; return done() }
    const gate = await agentAllowed('memory_rule').catch(() => ({ mode: 'observe' } as any))
    if (gate.mode === 'observe') { out.skipped = 'memory rung is 0: she is not learning on her own'; return done() }
    out.spentToday = await spentToday()
    if (out.spentToday != null && out.spentToday >= state.dayUsd) { out.skipped = `today's outside reading allowance ($${state.dayUsd.toFixed(2)}) is used`; return done() }
    const room = await hourRoom([TASK])
    let n = Math.max(1, Math.min(8, opts.limit ?? state.perRun))
    if (room != null) { if (room < 1) { out.skipped = 'the hourly AI limit is used; try within the hour'; return done() } n = Math.min(n, room) }
    const subjects = nextSubjects(state.done, n, Date.now(), opts.only)
    const deadline = opts.deadline || (t0 + 220_000)
    const { model, fallback } = await modelPairFor(TASK)
    const until = new Date(Date.now() + 240 * 86400_000).toISOString().slice(0, 10)
    for (const s of subjects) {
      if (Date.now() > deadline - 70_000) break
      const ours = await oursOn(s)
      const r = await anthropicMessages(key, { model, max_tokens: 2200, system: OUTSIDE_SYSTEM, tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 3, user_location: { type: 'approximate', city: 'Miami', region: 'Florida', country: 'US', timezone: 'America/New_York' } }], messages: [{ role: 'user', content: outsideUser(s, ours) }] }, fallback, TASK)
      if (!r.ok) { out.read.push({ subject: s.key, found: 0, kept: 0, different: 0 }); if (r.status === 429) { out.skipped = 'AI is paused by the budget'; break } continue }
      const returned: string[] = []
      for (const b of (r.data?.content || []) as any[]) if (b?.type === 'web_search_tool_result' && Array.isArray(b.content)) for (const h of b.content) if (h?.url) returned.push(str(h.url))
      let parsed: any = null
      try { const m = str(textOf(r.data)).match(/\{[\s\S]*\}/); parsed = m ? JSON.parse(m[0]) : null } catch { parsed = null }
      const findings = cleanFindings(parsed, returned)
      let kept = 0
      for (const f of findings) {
        const m: any = await saveMemory({
          kind: 'insight', text: outsideLine(f), why: `From her outside reading on ${AREAS[s.area] || s.area} (${new Date().toISOString().slice(0, 10)}). Reading, not a house rule.`,
          scope: 'portfolio', weight: 3, source: 'system', confidence: 0.5, created_by: TASK, expires_on: until,
          evidence: { from: 'outside', subject: s.key, area: s.area, url: f.url, source: f.source, compare: f.compare, ours: f.ours || undefined, idea: f.idea || undefined },
        }).catch(() => ({ ok: false }))
        if (m?.ok) kept++
      }
      state.done[s.key] = { at: new Date().toISOString(), kept }
      out.kept += kept
      out.read.push({ subject: s.key, found: findings.length, kept, different: findings.filter(f => f.compare === 'different').length })
    }
    if (out.read.length) await setSetting(OUTSIDE_KEY, state, TASK)
    out.left = nextSubjects(state.done, CURRICULUM.length).length
    out.spentToday = await spentToday()
    return done()
  } catch (e: any) { out.ok = false; out.error = str(e?.message || e).slice(0, 200); return done() }
}

export type OutsideReport = { on: boolean; dayUsd: number; subjects: number; read: number; lastAt: string | null; counts: { same: number; different: number; unknown: number }; byArea: Record<string, number>; recent: { text: string; area: string; url: string; source: string; compare: string; ours: string; idea: string }[]; spentToday: number | null }

/** What she has read outside, with the lines where Stay does it differently first. */
export async function outsideReport(): Promise<OutsideReport> {
  const state = normOutside(await getSettingFresh<any>(OUTSIDE_KEY, null))
  const keys = Object.keys(state.done)
  const base: OutsideReport = { on: state.on, dayUsd: state.dayUsd, subjects: CURRICULUM.length, read: keys.length, lastAt: keys.map(k => state.done[k].at).sort().pop() || null, counts: { same: 0, different: 0, unknown: 0 }, byArea: {}, recent: [], spentToday: await spentToday() }
  try {
    const { data } = await supabaseAdmin().from('eve_memory').select('text,evidence,created_at').is('superseded_by', null).eq('created_by', TASK).order('created_at', { ascending: false }).limit(600)
    const rows = ((data as any[]) || []).map(r => { const ev = r.evidence || {}; return { text: str(r.text), area: AREAS[str(ev.area)] || str(ev.area), url: str(ev.url), source: str(ev.source), compare: str(ev.compare) || 'unknown', ours: str(ev.ours), idea: str(ev.idea) } })
    for (const r of rows) { (base.counts as any)[r.compare] = ((base.counts as any)[r.compare] || 0) + 1; base.byArea[r.area] = (base.byArea[r.area] || 0) + 1 }
    const rank = (c: string) => (c === 'different' ? 0 : c === 'unknown' ? 1 : 2)
    base.recent = rows.slice(0, 80).sort((a, b) => rank(a.compare) - rank(b.compare)).slice(0, 18)
  } catch { /* counts stay at zero */ }
  return base
}
