// THE LEARNING LEDGER (Learning system PR 1, Jon approved 2026-12-10; table learning_events, migration 200).
// Every time a person approves, edits, rejects or overrides what an agent proposed, or an outcome comes in,
// one row. Fails open: it never throws and never makes the caller wait (waitUntil on Vercel).
import 'server-only'
import { waitUntil } from '@vercel/functions'
import { supabaseAdmin } from '../supabase-admin'
import { clip, diffRatio, isLearningAction, type LearningAction } from './rules'
import { scrubStoredText } from '../eve/redact'

export type LearningEvent = {
  agent: string
  feature: string
  ref?: string | null
  proposed?: string | null
  action: LearningAction
  final?: string | null
  score?: number | null
  outcome?: string | null
  by?: string | null
  scope?: string | null
  meta?: Record<string, any> | null
}

export function logLearning(e: LearningEvent): void {
  try {
    if (!e || !isLearningAction(e.action)) return
    // No door code ever lands in the ledger (Security, 2026-12-10): every free-text field is scrubbed first.
    const scrub = (v: unknown) => (v == null ? null : scrubStoredText(String(v)))
    const proposed = clip(scrub(e.proposed)), final = clip(scrub(e.final))
    const meta = e.meta && typeof e.meta === 'object' ? { ...e.meta, ...(e.meta.title != null ? { title: scrub(e.meta.title) } : {}) } : null
    const row = {
      agent: String(e.agent || 'unknown').slice(0, 40), feature: String(e.feature || 'unknown').slice(0, 40),
      ref: e.ref ? String(e.ref).slice(0, 120) : null, proposed, action: e.action, final,
      diff_ratio: proposed != null && final != null ? diffRatio(proposed, final) : null,
      score: Number.isFinite(Number(e.score)) && e.score != null ? Number(e.score) : null,
      outcome: e.outcome ? String(scrub(e.outcome)).slice(0, 200) : null, outcome_at: e.outcome ? new Date().toISOString() : null,
      by: e.by ? String(e.by).slice(0, 200) : 'system', scope: e.scope ? String(e.scope).slice(0, 120) : null,
      meta,
    }
    const p = Promise.resolve(supabaseAdmin().from('learning_events').insert(row)).then(({ error }: any) => {
      if (error && !/learning_events|does not exist|schema cache/i.test(String(error.message))) console.warn('[learning]', error.message)
    }, () => {})
    try { waitUntil(p) } catch { /* outside a request the promise runs on its own */ }
  } catch { /* never fails the caller */ }
}
