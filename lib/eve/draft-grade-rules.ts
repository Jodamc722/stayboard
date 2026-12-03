// EVE LEARNS FROM THE REPLY THE TEAM ACTUALLY SENT — the rules, with nothing else in the file, so
// plain node can test them (lib/eve/__tests__/draft-grade.test.mjs). The reading and the writing are
// lib/eve/draft-grade.ts.
//
// Jon, 2026-12-02: "We need Eve and her agent to learn, improve and speed up." · "I want her
// learning more than anything else."
//
// WHAT WAS MISSING. She drafts a reply for every guest past the reply-by time: 421 drafts between
// Oct 10 and Dec 2, 2026. Not one was graded. The outcome checker (lib/eve/outcomes.ts) knew what
// became of a task and of a message she SENT, and filed everything else as "unverified". So whether
// the team used her words, rewrote them or ignored them was never written down, and nothing came
// back to her from the 400 times a person showed her the right answer by sending it.
//
// THE GRADE. For each draft, the first reply a PERSON on the team sent in that thread afterwards:
//   used        their reply is her draft, or nearly (USED of the words in common)
//   edited      they kept the substance and changed the words (EDITED)
//   different   they answered, and said something else
//   unanswered  nobody on the team replied within WAIT_HOURS
//   superseded  the guest wrote again before anyone replied, so the team's reply answers a later
//               message and says nothing about this draft. Not graded and not learned from.
//   pending     nobody has yet, and it is too early to say
// An automated message (the arrival hook, a system line, an internal note, the commitment tracker)
// is not a reply from the team and does not count.
//
// THE LESSON. A reply that differs from her draft is the team showing her what was right. Each one
// is put to the model once, with the guest's message, her draft and what was sent, and asked for the
// durable rule behind the difference, if there is one. A rule is saved UNCONFIRMED (the same queue as
// what she overhears in Slack: Settings → Eve → Memory → "Confirm what she learned", and the Learning
// tab), so a person says yes before it becomes something she relies on.
//
// SHE LEARNS BY WATCHING, WITHOUT BEING TOLD (Jon, 2026-12-02: "why can't she self learn through
// observations … she can see everything, see responses, see how we handle"). One reply is one
// person on one day, so a lesson from it waits for a yes. But when the same lesson shows up in
// PROMOTE_AT different threads, answered by at least PROMOTE_PEOPLE different teammates, the team
// has shown her the rule that many times and nobody needs to type it: it is confirmed on the spot,
// marked "observed", and she relies on it from then on. To know that two replies teach the same
// thing, the model is shown the lessons she is already holding and asked to point at one when it
// fits, instead of writing the same rule again in other words.
//
// THE SCORE. used ÷ graded, by week: the number that says whether she is getting better at this.
export const USED = 0.8
export const EDITED = 0.45
export const WAIT_HOURS = 24
/** A reply this much later is somebody answering a later question, not this one. */
export const MAX_REPLY_HOURS = 72

export type DraftOutcome = 'used' | 'edited' | 'different' | 'unanswered' | 'superseded' | 'pending'
export type Msg = { sender?: string | null; sender_name?: string | null; module?: string | null; is_automated?: boolean | null; body?: string | null; sent_at: string }
export type Grade = { outcome: DraftOutcome; sim: number | null; minutes: number | null; by: string; reply: string; replyAt: string; note: string }

const STOP = new Set('a an and are as at be but by for from has have hi hello hey i if in is it its me my of on or our so that the their them there they this to us was we were will with you your please thank thanks'.split(' '))
export function tokens(s: unknown): string[] {
  return String(s || '').toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z0-9$'\s]/g, ' ').split(/\s+/).map(w => w.replace(/^'+|'+$/g, '')).filter(w => w.length > 1 && !STOP.has(w))
}
/** How much of the two texts is the same words: shared ÷ the smaller set, so a reply that keeps her draft and adds a line still counts as hers. 0 to 1. */
export function similarity(a: unknown, b: unknown): number {
  const A = new Set(tokens(a)), B = new Set(tokens(b))
  if (!A.size || !B.size) return 0
  let both = 0
  A.forEach(w => { if (B.has(w)) both++ })
  // The smaller side must be a real message, or two words in common would read as a match.
  const small = Math.min(A.size, B.size)
  if (small < 4) return both / Math.max(A.size, B.size)
  return both / small
}
const BOT = /^(system|hook|webhook|api|integration|zapier|guest commitment tracker|commitment keeper|automation|automated|auto[- ]?reply|eve|guesty|bot)\b/i
/** A person on the team wrote this to the guest: not the guest, not a log line or an internal note, not an automation. */
export function isTeamReply(m: Msg): boolean {
  if (String(m.sender || '').toLowerCase() !== 'host') return false
  if (m.is_automated) return false
  if (/^(log|note)$/i.test(String(m.module || ''))) return false
  if (BOT.test(String(m.sender_name || '').trim())) return false
  return String(m.body || '').trim().length > 0
}
/** The grade for one draft, from the messages in its thread sent after it (any order). */
export function gradeDraft(draft: string, draftAt: string, after: Msg[], nowMs: number): Grade {
  const t0 = Date.parse(draftAt)
  const reply = after.filter(m => isTeamReply(m) && Date.parse(m.sent_at) > t0 && Date.parse(m.sent_at) - t0 <= MAX_REPLY_HOURS * 3600_000).sort((a, b) => Date.parse(a.sent_at) - Date.parse(b.sent_at))[0]
  const none = { sim: null, minutes: null, by: '', reply: '', replyAt: '' }
  // The guest wrote again (real words, a minute or more after the draft) before the team's reply, or
  // before anyone replied at all: whatever comes next answers that message, not the one she drafted for.
  const tEnd = reply ? Date.parse(reply.sent_at) : Infinity
  const again = after.some(m => String(m.sender || '').toLowerCase() === 'guest' && !/^(log|note)$/i.test(String(m.module || '')) && String(m.body || '').trim().length > 0 && Date.parse(m.sent_at) > t0 + 60_000 && Date.parse(m.sent_at) < tEnd)
  if (again) return { outcome: 'superseded', ...none, note: 'the guest wrote again before anyone replied' }
  if (!reply) {
    return nowMs - t0 > WAIT_HOURS * 3600_000
      ? { outcome: 'unanswered', ...none, note: 'no reply from the team within ' + WAIT_HOURS + 'h' }
      : { outcome: 'pending', ...none, note: 'no reply from the team yet' }
  }
  const sim = Math.round(similarity(draft, reply.body) * 100) / 100
  const minutes = Math.max(0, Math.round((Date.parse(reply.sent_at) - t0) / 60000))
  const by = String(reply.sender_name || '').trim()
  const outcome: DraftOutcome = sim >= USED ? 'used' : sim >= EDITED ? 'edited' : 'different'
  const took = minutes < 90 ? minutes + ' min' : Math.round(minutes / 60) + 'h'
  return { outcome, sim, minutes, by, reply: String(reply.body || ''), replyAt: reply.sent_at, note: (outcome === 'used' ? 'the team sent her draft' : outcome === 'edited' ? 'the team sent an edited version' : 'the team sent a different reply') + ' (' + Math.round(sim * 100) + '% the same words)' + (by ? ' · ' + by : '') + ' · ' + took + ' after the draft' }
}
export const SETTLED = new Set<string>(['used', 'edited', 'different', 'unanswered', 'superseded'])
/** Worth asking what the team knew that she did not: they answered, and not with her words. */
export const teaches = (g: Grade) => g.outcome === 'different' || (g.outcome === 'edited' && (g.sim || 0) < 0.65)

export type ScoreRow = { at: string; outcome: string | null }
export type Score = { graded: number; used: number; edited: number; different: number; unanswered: number; usedRate: number | null; keptRate: number | null }
/** used ÷ graded, and (used + edited) ÷ graded. A draft nobody answered is graded: it was not used. */
export function score(rows: ScoreRow[]): Score {
  const c = { used: 0, edited: 0, different: 0, unanswered: 0 }
  for (const r of rows) if (r.outcome && r.outcome in c) (c as any)[r.outcome]++
  const graded = c.used + c.edited + c.different + c.unanswered
  return { graded, ...c, usedRate: graded ? Math.round((100 * c.used) / graded) : null, keptRate: graded ? Math.round((100 * (c.used + c.edited)) / graded) : null }
}
/** The Monday on or before a day (UTC date math on a YYYY-MM-DD). */
export function weekOf(ymd: string): string { const d = new Date(ymd.slice(0, 10) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10) }
export function byWeek(rows: ScoreRow[]): { week: string; score: Score }[] {
  const m = new Map<string, ScoreRow[]>()
  for (const r of rows) { const w = weekOf(r.at); const a = m.get(w) || []; a.push(r); m.set(w, a) }
  return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([week, rs]) => ({ week, score: score(rs) }))
}

export const LESSON_SYSTEM = `You are helping an operations assistant at a short-term rental company learn from her team. She drafted a reply to a guest. A person on the team then sent their own reply instead. Compare the two and decide whether the difference shows a DURABLE rule about how this company answers guests: a policy, a fact about a building or a channel, a step the team always takes, a tone they require, something she should have checked first. It is durable only if it would apply to other guests on other days. A difference that comes from facts only the team had in that moment (a phone call, something that happened after the draft) is not a rule, though "check X before answering" can be. Return JSON: {"durable": boolean, "same_as": number | null, "lesson": string, "why": string}. You may be given LESSONS SHE ALREADY HOLDS, numbered. If the rule this reply shows is the same rule as one of them (same instruction, even in other words), set "same_as" to its number and leave "lesson" empty; otherwise "same_as" is null. "lesson" is one sentence, written as a rule she can follow next time, with no guest names, no amounts of money, no codes and no dates. "why" is one short sentence naming what in the team's reply shows it. If there is no durable rule, durable is false and lesson is "".`
export function lessonUser(guestMsg: string, draft: string, sent: string, unit: string, channel: string, known: string[] = []): string {
  const held = known.length ? `\n\nLESSONS SHE ALREADY HOLDS:\n${known.map((t, i) => `${i + 1}. ${String(t).replace(/\s+/g, ' ').slice(0, 220)}`).join('\n')}` : ''
  return `UNIT: ${unit || 'unknown'}\nCHANNEL: ${channel || 'unknown'}\n\nTHE GUEST'S MESSAGE:\n${String(guestMsg || '(not available)').slice(0, 1500)}\n\nHER DRAFT:\n${String(draft).slice(0, 2000)}\n\nWHAT THE TEAM SENT:\n${String(sent).slice(0, 2000)}${held}`
}
/** Which lesson she already holds this reply teaches again (0-based), or -1. */
export function sameAs(res: any, known: number): number {
  if (!res || res.durable !== true) return -1
  const n = Number(res.same_as)
  return Number.isInteger(n) && n >= 1 && n <= known ? n - 1 : -1
}

export const PROMOTE_AT = 3
export const PROMOTE_PEOPLE = 2
export type Seen = { conv: string; by: string; at: string }
/** One more time the team showed her this, kept once per thread and at most twelve deep. */
export function addSeen(list: unknown, s: Seen): Seen[] {
  const cur = (Array.isArray(list) ? list : []).filter((x: any) => x && typeof x.conv === 'string').map((x: any) => ({ conv: String(x.conv), by: String(x.by || ''), at: String(x.at || '') }))
  if (!s.conv || cur.some(x => x.conv === s.conv)) return cur
  return cur.concat([s]).slice(-12)
}
/** Shown often enough, by enough different people, to stand without a person saying yes. A reply with no name on it counts as a time, not as a person. */
export function shouldPromote(seen: Seen[]): boolean {
  return seen.length >= PROMOTE_AT && new Set(seen.map(s => s.by.trim().toLowerCase()).filter(Boolean)).size >= PROMOTE_PEOPLE
}
/** A lesson fit to keep: a real sentence, with nothing money- or code-shaped in it. */
export function cleanLesson(res: any): { lesson: string; why: string } | null {
  if (!res || res.durable !== true) return null
  const lesson = String(res.lesson || '').replace(/\s+/g, ' ').trim().slice(0, 400)
  if (lesson.length < 20 || /\$\s?\d|\b\d{4,6}\b/.test(lesson)) return null
  return { lesson, why: String(res.why || '').replace(/\s+/g, ' ').trim().slice(0, 300) }
}
