// WAS A LOW CLEANLINESS RATING ABOUT THE CLEAN? (Jon, 2026-12-08: "it should be smart enough to remove reviews
// that were clearly out of her control").
//
// Each Airbnb cleanliness rating of 4 or under that the team scorecard credits to a housekeeper is read once —
// its tags, the cleanliness comment, the public review and the private feedback, in whatever language the guest
// wrote — and filed in review_clean_verdicts:
//   her_clean       about the departure clean (dust, hair, floors, bathroom, kitchen, linens, trash, leftovers)
//   not_her_clean   about something she could not control: repairs and broken things, mold in walls or ceilings,
//                   pests, the building and its common areas, noise, smoke or sewer smells from outside the unit,
//                   cleaning expected during the stay, worn furniture, check-in, a dispute with the company
//   mixed           both — it counts
// Only `not_her_clean` takes the rating off her card. A manager can overrule any verdict (manager_call), and the
// manager's call always wins. A verdict is never re-read on its own, so a month does not move by itself.
// Without an API key the tags decide (cleaning tags count; a maintenance-only tag does not).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { anthropicMessages } from './anthropic-call'
import { modelPairFor } from './ai-models'

const str = (v: any) => (v == null ? '' : String(v)).trim()
export type Verdict = 'her_clean' | 'not_her_clean' | 'mixed'
export type Fault = { verdict: Verdict; reason: string; by: 'ai' | 'rule' | 'manager'; managerCall: 'count' | 'exclude' | null }
export type LowReview = { id: string; rating: number; raw: any; content: string }

/** Does it count against the cleaner? The manager's call wins; otherwise everything but not_her_clean counts. */
export const counts = (f: Fault | undefined | null) => !f ? true : f.managerCall ? f.managerCall === 'count' : f.verdict !== 'not_her_clean'

const CLEAN_TAGS = /DIRTY|DUSTY|HAIR|STAIN|TRASH|LINEN|CLUTTER|CRUMB|SPOT|UNCLEAN/i
const NOT_HER_TAGS = /NEEDS_MAINTENANCE|PESTS|BUGS|NOISY|UNEXPECTED_NOISE|BROKEN/i
function facts(r: LowReview) {
  const rr = (r.raw && (r.raw.rawReview || r.raw.raw)) || {}
  const cats: any[] = Array.isArray(rr.category_ratings) ? rr.category_ratings : []
  const clean = cats.find(c => str(c?.category).toLowerCase() === 'cleanliness') || {}
  const tags: string[] = (Array.isArray(clean.review_category_tags) ? clean.review_category_tags : []).map(str)
  const others = cats.filter(c => str(c?.category).toLowerCase() !== 'cleanliness').map(c => `${str(c.category)} ${str(c.rating)}${(c.review_category_tags || []).length ? ' [' + c.review_category_tags.map(str).join(', ') + ']' : ''}${c.comment ? ' "' + str(c.comment).slice(0, 160) + '"' : ''}`)
  return {
    tags, comment: str(clean.comment || rr.category_ratings_cleanliness_comment).slice(0, 400),
    publicText: str(rr.public_review || r.content).slice(0, 900), privateText: str(rr.private_feedback).slice(0, 700), others,
  }
}
function byRule(r: LowReview): { verdict: Verdict; reason: string } {
  const f = facts(r)
  const cl = f.tags.some(t => CLEAN_TAGS.test(t)), nh = f.tags.some(t => NOT_HER_TAGS.test(t))
  if (nh && !cl) return { verdict: 'not_her_clean', reason: 'Tagged as maintenance or the building, not cleaning' }
  return { verdict: cl ? 'her_clean' : 'mixed', reason: cl ? 'Tagged as a cleaning problem' : 'No clear reason given' }
}

const SYSTEM = `You review guest cleanliness ratings for a vacation-rental company. Housekeepers do one departure clean before each guest arrives; there is no cleaning during the stay.
For each rating, decide whether the low cleanliness score was about THAT CLEAN:
- her_clean: dust, hair, dirty floors/bathroom/kitchen/fridge, dirty or stained linens/towels, trash or the last guest's things left behind, smells from an unclean unit.
- not_her_clean: repairs or broken things (toilet, AC, dishwasher, shower), mold in walls/ceilings or needing repair, pests/roaches, the building/lobby/hallway/pool/garage, noise, smoke or sewer smell from outside, cleaning expected during the stay, worn/old furniture or stains needing replacement, check-in or lock problems, a complaint about the company, deposits or prices, or a guest who rated everything lowest over a dispute.
- mixed: both clearly present.
Reasons are plain English, at most 14 words, and quote nothing. Translate in your head; answer in English.`

/** Verdicts for these low ratings: stored ones as they are, the rest read now (up to `max`) and stored. */
export async function faultsFor(reviews: LowReview[], opts: { max?: number } = {}): Promise<Record<string, Fault>> {
  const db = supabaseAdmin()
  const out: Record<string, Fault> = {}
  const ids = reviews.map(r => r.id)
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from('review_clean_verdicts').select('review_id,verdict,reason,decided_by,manager_call').in('review_id', ids.slice(i, i + 200))
    for (const v of (data || []) as any[]) out[str(v.review_id)] = { verdict: v.verdict, reason: str(v.reason), by: v.manager_call ? 'manager' : v.decided_by, managerCall: v.manager_call || null }
  }
  const todo = reviews.filter(r => !out[r.id]).slice(0, opts.max ?? 120)
  if (!todo.length) return out
  const key = process.env.ANTHROPIC_API_KEY
  const rows: any[] = []
  const decided: Record<string, { verdict: Verdict; reason: string; by: 'ai' | 'rule'; model: string | null }> = {}
  if (key) {
    const { model, fallback } = await modelPairFor('review-clean-fault')
    for (let i = 0; i < todo.length; i += 15) {
      const batch = todo.slice(i, i + 15)
      const text = batch.map((r, j) => {
        const f = facts(r)
        return `#${j + 1} id=${r.id}\nCleanliness: ${r.rating}/5${f.tags.length ? ' · tags: ' + f.tags.join(', ') : ''}${f.comment ? '\nCleanliness comment: ' + f.comment : ''}${f.publicText ? '\nPublic review: ' + f.publicText : ''}${f.privateText ? '\nPrivate feedback: ' + f.privateText : ''}${f.others.length ? '\nOther categories: ' + f.others.join(' | ') : ''}`
      }).join('\n\n')
      try {
        const r = await anthropicMessages(key, {
          model, max_tokens: 2000, system: SYSTEM,
          tools: [{ name: 'verdicts', description: 'One verdict per rating.', input_schema: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, verdict: { type: 'string', enum: ['her_clean', 'not_her_clean', 'mixed'] }, reason: { type: 'string' } }, required: ['id', 'verdict', 'reason'] } } }, required: ['items'] } }],
          tool_choice: { type: 'tool', name: 'verdicts' },
          messages: [{ role: 'user', content: text }],
        }, fallback, 'review-clean-fault')
        const use = (r.data?.content || []).find((c: any) => c.type === 'tool_use')
        for (const it of (use?.input?.items || []) as any[]) {
          const id = str(it.id)
          if (!batch.some(b => b.id === id)) continue
          const v: Verdict = it.verdict === 'not_her_clean' || it.verdict === 'mixed' ? it.verdict : 'her_clean'
          decided[id] = { verdict: v, reason: str(it.reason).slice(0, 140) || '—', by: 'ai', model: r.model }
        }
      } catch { /* this batch falls to the tags below */ }
    }
  }
  for (const r of todo) {
    const d = decided[r.id] || { ...byRule(r), by: 'rule' as const, model: null }
    out[r.id] = { verdict: d.verdict, reason: d.reason, by: d.by, managerCall: null }
    rows.push({ review_id: r.id, rating: r.rating, verdict: d.verdict, reason: d.reason, decided_by: d.by, model: d.model, decided_at: new Date().toISOString() })
  }
  if (rows.length) await db.from('review_clean_verdicts').upsert(rows, { onConflict: 'review_id', ignoreDuplicates: true })
  return out
}

/** A manager's call on one rating: 'count' puts it on her card, 'exclude' takes it off, '' goes back to the verdict. */
export async function setManagerCall(reviewId: string, call: 'count' | 'exclude' | '', by: string): Promise<{ ok: boolean; error?: string }> {
  const { error, data } = await supabaseAdmin().from('review_clean_verdicts')
    .update({ manager_call: call || null, manager_by: call ? by : null, manager_at: call ? new Date().toISOString() : null })
    .eq('review_id', reviewId).select('review_id')
  if (error) return { ok: false, error: error.message }
  if (!data || !data.length) return { ok: false, error: 'That rating has not been read yet. Recompute the month first.' }
  return { ok: true }
}
