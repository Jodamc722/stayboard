// A QUIZ FOR EVERY AGENT — the pure half (tested in practice.test.mjs).
//
// Jon, 2026-12-03: "Need each agent to improve and need you to create learning quizzes and study all
// things possible."
//
// The quiz already existed (lib/eve/learning-audit.ts): a fact becomes a question, she is asked it
// tomorrow with every tool taken away, a judge marks it, a pass pushes the next ask out to a week,
// a month, a quarter, and three straight fails mark it forgotten. But only what a PERSON taught her
// was ever turned into a question. On 2026-12-03 that was 54 questions, all passed, none due: the
// quiz had nothing left to ask, while she learned hundreds of lines a day from the history, the web
// and the buildings' own sites that nobody ever checked she could use.
//
// So every night the newest things she learned are turned into questions, shared out so that the
// agent with the fewest questions gets the next one. An agent with no real cases to practise on
// (Ads, Design, Owner Sales, Pricing, The App) still gets a score: of what she studied for that
// work, how much can she actually answer.
import { specialistOfLine, SPECIALIST_KEYS, type SpecialistKey } from './specialists'

/** Her outside reading is filed by subject; this is the agent each subject belongs to. */
export const AREA_AGENT: Record<string, SpecialistKey> = {
  guest: 'guest_care', hk: 'scheduler', mx: 'maintenance', inventory: 'maintenance', onboarding: 'sales', listings: 'listings',
  revenue: 'pricing', owners: 'owners', training: 'product', ops: 'product', marketing: 'ads', admin: 'owners', platform: 'product', reviews: 'quality', risk: 'owners',
}

export type QuizCand = { id: string; text: string; createdBy: string; area?: string; category?: string; subject?: string }
/** What she counted or read in the records goes to the agent whose work it is. */
export const SUBJECT_AGENT: Record<string, SpecialistKey> = { bookings: 'pricing', tasks: 'maintenance', inspections: 'quality', calls: 'guest_care', guest: 'guest_care', glitch: 'maintenance', reviews: 'quality', claims: 'owners' }

export function agentOf(c: QuizCand): SpecialistKey | 'house' {
  if (c.createdBy === 'outside-study' && c.area && AREA_AGENT[c.area]) return AREA_AGENT[c.area]
  // What a building's own site says is what a listing is written from, and what Owner Sales walks in knowing.
  if (c.createdBy === 'building-study') return c.category === 'rules' || c.category === 'about' ? 'sales' : c.category === 'parking' || c.category === 'hours' || c.category === 'access' || c.category === 'pets' ? 'guest_care' : 'listings'
  if (c.subject && SUBJECT_AGENT[c.subject]) return SUBJECT_AGENT[c.subject]
  return specialistOfLine(c.text) || 'house'
}

/**
 * Which lines become questions tonight: one at a time to the agent with the fewest questions so far
 * (`have`), newest line first within an agent. `cands` arrive newest first.
 */
export function pickForQuiz(cands: QuizCand[], have: Record<string, number>, n: number): { id: string; agent: string }[] {
  const by = new Map<string, QuizCand[]>()
  for (const c of cands) { if (c.text.length < 25) continue; const k = agentOf(c); const a = by.get(k) || []; a.push(c); by.set(k, a) }
  const count: Record<string, number> = { ...have }
  const order = (SPECIALIST_KEYS as string[]).concat(['house'])
  const out: { id: string; agent: string }[] = []
  while (out.length < n) {
    const open = order.filter(k => (by.get(k) || []).length)
    if (!open.length) break
    open.sort((a, b) => (count[a] || 0) - (count[b] || 0) || order.indexOf(a) - order.indexOf(b))
    const k = open[0]
    const c = by.get(k)!.shift()!
    out.push({ id: c.id, agent: k }); count[k] = (count[k] || 0) + 1
  }
  return out
}
