// LEARNING FROM WORKED EXAMPLES — the pure half (no database, tested in practice.test.mjs).
//
// 2026-12-03, from 194 graded practice cases: when her draft said "we'll check and get back to you"
// she matched the team 26 times in 146 (18%); when she simply answered, 22 in 48 (46%). Three drafts
// in four deferred. The team, on the same questions, answered. Rules distilled from the history help,
// but the strongest thing a new teammate is given is not a rulebook: it is "here is how we answered
// this same question last week". These are those examples, picked for one guest message.
import { topicOf, worthLearningFrom, type PracticeCase } from './practice-rules'
import { tokens as words } from './draft-grade-rules'

export type Example = { question: string; reply: string; at: string; conv: string; score: number }

/** Greetings and sign-offs carry another guest's name and nothing to learn from. */
export function trimReply(reply: string): string {
  return String(reply || '').replace(/\s+/g, ' ')
    .replace(/^(?:hi|hello|hey|dear|good (?:morning|afternoon|evening)|hola|bonjour)\b[^,.!:]{0,40}[,.!:]\s*/i, '')
    .replace(/\s*(?:best|kind|warm) regards[\s\S]*$/i, '').trim()
}

/**
 * The past answers closest to this guest message, best first, one per conversation. `before` keeps
 * practice honest: only replies the team had already sent at that moment. A case must be about the
 * same subject (lib/eve/practice-rules topicOf) or share two distinctive words.
 */
export function rankSimilar(cases: PracticeCase[], guestMsg: string, opts: { n?: number; before?: string; excludeConv?: string } = {}): Example[] {
  const q = new Set(words(guestMsg))
  if (!q.size) return []
  const topic = topicOf(guestMsg)
  const cut = opts.before ? Date.parse(opts.before) : Infinity
  const pool = cases.filter(c => c.conversationId !== opts.excludeConv && Date.parse(c.replyAt) < cut && worthLearningFrom(c.reply))
  const df = new Map<string, number>()
  const wordsOf = new Map<string, string[]>()
  for (const c of pool) { const w = Array.from(new Set(words(c.guestMsg))); wordsOf.set(c.ref, w); for (const x of w) df.set(x, (df.get(x) || 0) + 1) }
  const N = pool.length || 1
  const scored: Example[] = []
  for (const c of pool) {
    const shared = (wordsOf.get(c.ref) || []).filter(w => q.has(w))
    const same = topic !== 'other' && c.topic === topic
    if (!same && shared.length < 2) continue
    if (same && !shared.length) continue
    let s = same ? 3 : 0
    for (const w of shared) s += Math.log((N + 1) / ((df.get(w) || 0) + 1)) + 0.5
    if (s < 3.5) continue
    scored.push({ question: c.guestMsg, reply: c.reply, at: c.replyAt, conv: c.conversationId, score: s })
  }
  const seen = new Set<string>(), out: Example[] = []
  for (const e of scored.sort((a, b) => b.score - a.score || Date.parse(b.at) - Date.parse(a.at))) {
    if (seen.has(e.conv)) continue
    seen.add(e.conv); out.push(e)
    if (out.length >= Math.max(1, opts.n || 3)) break
  }
  return out
}

/** The block a guest draft is given. Empty when the team has not answered anything like it at this building. */
export function examplesBlock(ex: Example[], building: string): string {
  if (!ex.length) return ''
  return `HOW THE TEAM ANSWERED SIMILAR QUESTIONS${building ? ' AT ' + building.toUpperCase() : ''} (real replies to other guests, newest habits). Learn two things from them: the decision, and how directly it is given. Where the team simply answered, answer the same way instead of saying we will check. They are a guide, not proof the team was right: where FACTS or a HOUSE ANSWER say otherwise, those win. Do not copy anything particular to that guest: a name, a date, an amount refunded, a code, a unit. A price or a time in them counts as a fact only if FACTS or HOUSE ANSWERS say it too, or two of these examples agree on it.\n`
    + ex.map((e, i) => `${i + 1}. GUEST: ${e.question.slice(0, 260)}\n   US: ${trimReply(e.reply).slice(0, 420)}`).join('\n')
}
