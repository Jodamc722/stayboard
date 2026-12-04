// A QUIZ FOR EVERY AGENT — the feeder (lib/eve/quiz-rules.ts says why). Each night the newest lines
// she learned on her own become quiz questions (one small call each, lib/eve/learning-audit
// probeForMemory); the nightly learning audit asks them from the next day on, spaced.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh } from '@/lib/app-settings'
import { probeForMemory } from './learning-audit'
import { specialistOfLine } from './specialists'
import { pickForQuiz, type QuizCand } from './quiz-rules'

export const QUIZ_KEY = 'eve_quiz_feed'
const str = (v: any) => (v == null ? '' : String(v))
export type QuizFeedRun = { ok: boolean; error?: string; skipped?: string; written: number; byAgent: Record<string, number>; waiting: number }

export async function runQuizFeed(opts: { limit?: number; force?: boolean } = {}): Promise<QuizFeedRun> {
  const out: QuizFeedRun = { ok: true, written: 0, byAgent: {}, waiting: 0 }
  try {
    const cfg = await getSettingFresh<any>(QUIZ_KEY, null)
    if (cfg?.on === false && !opts.force) { out.skipped = 'the quiz feed is switched off'; return out }
    const n = Math.max(1, Math.min(20, opts.limit ?? (Number(cfg?.perNight) || 10)))
    const db = supabaseAdmin()
    const since = new Date(Date.now() - 45 * 86400_000).toISOString()
    // What she learned on her own and may rely on, or was told to read: confirmed study rules, lines
    // the team's replies confirmed, her outside reading and the buildings' own sites.
    const { data, error } = await db.from('eve_memory').select('id,text,kind,evidence,created_by,created_at').is('superseded_by', null)
      .in('created_by', ['deep-study', 'outside-study', 'building-study', 'practice', 'corroborate']).gte('created_at', since).order('created_at', { ascending: false }).limit(1500)
    if (error) throw error
    const rows = ((data as any[]) || []).filter(r => {
      const ev = r.evidence || {}
      if (r.created_by === 'outside-study' || r.created_by === 'building-study') return true
      // What she counted herself (bookings) or read with three records behind each line.
      if (r.created_by === 'deep-study' && ['bookings', 'tasks', 'inspections', 'calls'].indexOf(str(ev.subject)) >= 0) return true
      return str(ev.status) === 'confirmed' || str(ev.verified_by) === 'observed'
    })
    // One question per line, ever.
    const quizzed = new Set<string>()
    const have: Record<string, number> = {}
    for (let from = 0; from < 5000; from += 1000) {
      const { data: ps } = await db.from('eve_probes').select('source_memory_id,question,active').eq('with_tools', false).range(from, from + 999)
      for (const p of ((ps as any[]) || [])) { if (p.source_memory_id) quizzed.add(str(p.source_memory_id)); if (p.active) { const k = specialistOfLine(str(p.question)) || 'house'; have[k] = (have[k] || 0) + 1 } }
      if (((ps as any[]) || []).length < 1000) break
    }
    const cands: QuizCand[] = rows.filter(r => !quizzed.has(str(r.id))).map(r => ({ id: str(r.id), text: str(r.text), createdBy: str(r.created_by), area: str(r.evidence?.area), category: str(r.evidence?.category), subject: str(r.evidence?.subject) }))
    out.waiting = cands.length
    for (const pick of pickForQuiz(cands, have, n)) {
      const r = await probeForMemory(pick.id, 'rule').catch(() => ({ ok: false } as any))
      if (r?.ok && !r.rearmed) { out.written++; out.byAgent[pick.agent] = (out.byAgent[pick.agent] || 0) + 1 }
    }
    out.waiting = Math.max(0, out.waiting - out.written)
    return out
  } catch (e: any) { out.ok = false; out.error = str(e?.message || e).slice(0, 200); return out }
}
