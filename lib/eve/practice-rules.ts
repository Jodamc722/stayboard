// EVE PRACTISES ON REAL CASES — the rules, with nothing else in the file, so plain node can test them
// (lib/eve/__tests__/practice.test.mjs). The reading, the model calls and the writing are
// lib/eve/practice.ts.
//
// Jon, 2026-12-03: "We need Eve and agents to self learn through observations and training." ·
// "Need to be the best way to learn, and take best practices to self learn through observations."
//
// WHY PRACTICE. lib/eve/draft-grade.ts (2026-12-02) learns from the reply the team sent, but only
// for a reply she had drafted first, and her automatic drafts have been off since 2026-11-30. So it
// had nothing to grade: one lesson in its first day. Meanwhile the team answers about three hundred
// guest messages a day, and every one of those is the right answer to a question she could have
// been asked.
//
// THE METHOD, AND WHY EACH PART IS THERE.
//   1. ATTEMPT FIRST, THEN LOOK. She is given the thread exactly as it stood when the guest wrote,
//      with the team's reply held back, and writes what she would have sent. Only then is the reply
//      revealed. Reading answers teaches recognition; having to produce one first is what shows the
//      gap, and it is the only honest score.
//   2. A JUDGE THAT IS NOT HER. A separate small call compares the two on SUBSTANCE (the decision,
//      the facts, the next step), not on wording, and says what she lacked: a rule she was never
//      told, a fact about the unit, or something only the team could know in that moment.
//   3. ONE CASE IS ONE PERSON ON ONE DAY. A difference becomes a lesson held as unconfirmed. It
//      becomes a rule she relies on only when the team has shown it in PROMOTE_AT different threads
//      answered by PROMOTE_PEOPLE different people (lib/eve/draft-grade-rules, the same bar). What
//      one person did once is never a rule.
//   4. WHAT SHE LEARNS IS PUT TO USE. Confirmed rules are read by the next draft and the next
//      practice (lib/eve/house-rules.ts), so the score can move.
//   5. SPREAD, NOT VOLUME. A night's cases are spread across topics and buildings, and the topics
//      she got wrong most lately are practised first.
//   6. NOTHING IS SHOWN, SENT OR CHANGED. Practice writes to eve_practice and, for a lesson, to her
//      unconfirmed memory. Nothing else.
import { isTeamReply, tokens, type Msg } from './draft-grade-rules'

export type PracticeOutcome = 'match' | 'close' | 'different' | 'grounded' | 'skip'
export type Missing = 'rule' | 'fact' | 'moment' | 'none'
export const OUTCOMES: PracticeOutcome[] = ['match', 'close', 'different', 'grounded', 'skip']

export type PMsg = Msg & { id: string; conversation_id: string }
export type PracticeCase = {
  ref: string
  conversationId: string
  guestMsgId: string
  guestMsg: string
  guestAt: string
  reply: string
  replyAt: string
  replyBy: string
  topic: string
}

const INTERNAL = /^(log|note|notes|internal|internal_note|activity|system)$/i
const str = (v: unknown) => (v == null ? '' : String(v))
const isGuest = (m: Msg) => str(m.sender).toLowerCase() === 'guest' && !INTERNAL.test(str(m.module)) && str(m.body).trim().length > 0

/** A page of markup or a channel's own notice is not a guest speaking. */
const NOTICE = /<!doctype|<html|<style|resolution center|reservation (?:confirmed|request)|has (?:been )?(?:confirmed|cancel(?:l)?ed)|payout|this is an automated/i
/** A guest message worth practising on: it asks or tells us something, in words. */
export function worthAnswering(body: string): boolean {
  const t = str(body).replace(/\s+/g, ' ').trim()
  if (t.length < 15 || t.length > 1600 || NOTICE.test(t)) return false
  const n = tokens(t).length
  return /\?|¿/.test(t) ? n >= 2 : n >= 6
}
/** A team reply that actually answers: not a bare acknowledgement, not a template-length wall. */
export function worthLearningFrom(body: string): boolean {
  const t = str(body).replace(/\s+/g, ' ').trim()
  if (t.length < 30 || t.length > 1800 || NOTICE.test(t)) return false
  return tokens(t).length >= 5
}

/** How long after the guest a reply still counts as the answer to that message. */
export const REPLY_WITHIN_HOURS = 12

/**
 * The cases in one thread (messages in any order): a guest message, then the first reply a person on
 * the team sent, with no other guest message in between. When the guest sent several in a row, the
 * last one before the reply is the question and the earlier ones are context.
 */
export function casesIn(thread: PMsg[], plain: (s: string) => string = s => s): PracticeCase[] {
  const msgs = thread.slice().sort((a, b) => Date.parse(a.sent_at) - Date.parse(b.sent_at))
  const out: PracticeCase[] = []
  for (let i = 0; i < msgs.length; i++) {
    const g = msgs[i]
    if (!isGuest(g)) continue
    // The next thing that is either the guest again or the team.
    let j = i + 1
    while (j < msgs.length && !isGuest(msgs[j]) && !isTeamReply(msgs[j])) j++
    if (j >= msgs.length || isGuest(msgs[j])) continue
    const r = msgs[j]
    const gap = Date.parse(r.sent_at) - Date.parse(g.sent_at)
    if (!(gap > 0) || gap > REPLY_WITHIN_HOURS * 3600_000) continue
    const q = plain(str(g.body)), a = plain(str(r.body))
    if (!worthAnswering(q) || !worthLearningFrom(a)) continue
    out.push({
      ref: str(g.conversation_id) + ':' + str(g.id), conversationId: str(g.conversation_id), guestMsgId: str(g.id),
      guestMsg: q.replace(/\s+/g, ' ').trim(), guestAt: g.sent_at,
      reply: a.replace(/\s+/g, ' ').trim(), replyAt: r.sent_at, replyBy: str(r.sender_name).trim(),
      topic: topicOf(q),
    })
  }
  return out
}

// ── Topics: what the guest is asking about. The ones the records show are asked most. ────────────
const TOPICS: { key: string; label: string; re: RegExp }[] = [
  { key: 'access', label: 'Getting in', re: /\b(door|code|c[oó]digo|lock(?:ed)?|key|keys|llave|fob|gate|get in|access|entrance|entrar|lockbox|keypad)\b/i },
  { key: 'parking', label: 'Parking', re: /\b(park(?:ing)?|garage|car|veh[ií]c(?:le|ulo)|estacionamiento|parqueo|valet|tow(?:ed)?|license plate|plate number|placa)\b/i },
  { key: 'early_checkin', label: 'Early check-in', re: /\b(early (?:check|arriv)|arrive early|check ?in (?:early|before|at)|llegar (?:antes|temprano)|drop (?:off )?(?:our |my )?(?:bags|luggage)|luggage|equipaje|maletas)\b/i },
  { key: 'late_checkout', label: 'Late checkout', re: /\b(late (?:check|depart)|check ?out (?:late|later|at)|stay (?:a bit |a little )?later|salir (?:mas|m[aá]s) tarde)\b/i },
  { key: 'extension', label: 'Extending a stay', re: /\b(extend|extension|extra night|another night|one more night|stay longer|una noche m[aá]s|extender|prolong(?:er|ar|ation)|une nuit de plus)\b/i },
  { key: 'discount', label: 'Discounts and a better price', re: /\b(discount\w*|descuento\w*|price reduction|lower (?:the |your )?(?:price|rate)|better (?:price|rate|deal)|best (?:price|rate)|cheaper|negotiat\w*|monthly rate|weekly rate|special rate|promo(?:tion)? code)\b/i },
  { key: 'refund', label: 'Refunds and money back', re: /\b(refund|reembolso|money back|compensat\w*|credit|partial)\b/i },
  { key: 'cancel', label: 'Cancelling or changing dates', re: /\b(cancel\w*|change (?:the |my |our )?dates?|reschedul\w*|modif\w* (?:the |my )?(?:booking|reservation)|cambiar (?:la )?fecha)\b/i },
  { key: 'deposit', label: 'Deposit and ID', re: /\b(deposit|dep[oó]sito|authorization hold|security hold|verif\w+|photo id|government id|identification|passport|driver'?s? licen[sc]e|licencia)\b/i },
  { key: 'wifi', label: 'Wi-Fi and TV', re: /\b(wi-?fi|internet|password|contrase[nñ]a|network|tv|television|remote|streaming|netflix)\b/i },
  { key: 'issue', label: 'Something wrong in the unit', re: /\b(broken|not working|doesn'?t work|no funciona|leak\w*|a\/?c|air condition\w*|aire|hot water|agua caliente|dirty|sucio|smell|bugs?|roach\w*|cucaracha\w*|ants?|noise|ruido|clog\w*|toilet|shower|power|electricity)\b/i },
  { key: 'supplies', label: 'Towels and supplies', re: /\b(towels?|toallas?|sheets?|s[aá]banas?|linen|pillow\w*|almohada\w*|blanket\w*|toilet paper|papel|soap|shampoo|coffee|trash bags?|supplies)\b/i },
  { key: 'pets', label: 'Pets', re: /\b(pets?|dogs?|cats?|perros?|gatos?|mascotas?|service animal|emotional support)\b/i },
  { key: 'amenities', label: 'Pool, gym and amenities', re: /\b(pool|piscina|gym|gimnasio|beach|playa|hot tub|jacuzzi|grill|bbq|laundry|washer|dryer|lavadora|elevator|rooftop)\b/i },
  { key: 'guests', label: 'Extra guests and visitors', re: /\b(extra (?:guest|person|people)|additional (?:guest|person)|visitor\w*|visit(?:a|as)\b|party|event|how many (?:people|guests)|max(?:imum)? (?:occupancy|guests))\b/i },
  { key: 'invoice', label: 'Invoices and receipts', re: /\b(invoice|receipt|recibo|factura)\b/i },
  { key: 'booking', label: 'Booking and price questions', re: /\b(price|rate|precio|tarifa|fee|fees|tax|total|invoice|receipt|recibo|book(?:ing)?|reserv\w+|available|availability|disponib\w+)\b/i },
]
export const TOPIC_LABEL: Record<string, string> = Object.fromEntries(TOPICS.map(t => [t.key, t.label]).concat([['other', 'Everything else']]))
/** The first topic the message names, in the order above (the specific before the general). */
export function topicOf(text: string): string {
  const t = str(text)
  for (const x of TOPICS) if (x.re.test(t)) return x.key
  return 'other'
}

/**
 * Tonight's cases, out of everything the team answered: at most one per thread, the topics she has
 * been getting wrong first (`weak`, most-missed first), then round-robin across the rest so one busy
 * topic never fills the night. Newest first inside a topic. Deterministic for a given input.
 */
export function pickCases(all: PracticeCase[], limit: number, done: Set<string> = new Set(), weak: string[] = []): PracticeCase[] {
  const seenConv = new Set<string>()
  const byTopic = new Map<string, PracticeCase[]>()
  for (const c of all.slice().sort((a, b) => Date.parse(b.replyAt) - Date.parse(a.replyAt))) {
    if (done.has(c.ref) || seenConv.has(c.conversationId)) continue
    seenConv.add(c.conversationId)
    const a = byTopic.get(c.topic) || []; a.push(c); byTopic.set(c.topic, a)
  }
  // 'other' is the least informative bucket: it goes last.
  const order = weak.filter(t => byTopic.has(t))
    .concat(Array.from(byTopic.keys()).filter(t => weak.indexOf(t) < 0 && t !== 'other').sort((a, b) => (byTopic.get(b)!.length - byTopic.get(a)!.length) || a.localeCompare(b)))
    .concat(byTopic.has('other') && weak.indexOf('other') < 0 ? ['other'] : [])
  const out: PracticeCase[] = []
  for (let round = 0; out.length < limit; round++) {
    let took = false
    for (const t of order) {
      const list = byTopic.get(t)!
      // A weak topic gets two seats a round.
      const seats = weak.indexOf(t) >= 0 ? 2 : 1
      for (let s = 0; s < seats && out.length < limit; s++) {
        const c = list[round * seats + s]
        if (c) { out.push(c); took = true }
      }
    }
    if (!took) break
  }
  return out
}

// ── The judge ─────────────────────────────────────────────────────────────────────────────────────
export const JUDGE_SYSTEM = `You grade a trainee at a short-term rental company. A guest wrote to the company. The trainee wrote the reply she WOULD have sent, without seeing what the team sent. A person on the team sent the real reply. Compare them on SUBSTANCE, never on wording, greeting, length or warmth.

Outcome:
- "match": the same answer in substance. The same decision (yes / no / it depends on the same thing), the same facts and figures, the same next step for the guest.
- "close": the same decision, but she left out or added one detail that matters to the guest (a time, a price, a step), or she was vaguer than the team where the team was specific.
- "different": a different decision, a different fact or figure, or she said a teammate would confirm where the team simply answered. Also different if she stated something the team's reply contradicts.
- Something true she added that the team did not say (how the fee is paid, what happens next) is not a difference unless the team's reply contradicts it: grade the answer to what was asked. And when BOTH pass the request to the team to review and neither decides it, that is the same answer: "match".
- "grounded": her answer differs from the team's, but hers rests directly on something in WHAT SHE WAS GIVEN (a calendar line, the unit's own times, a house answer) that the team's reply did not use or was vaguer than. Example: the calendar says the night after the stay is taken and she said so, while the team said "ask us the day before". Use this only when the fact she used is actually written in WHAT SHE WAS GIVEN and decides the question; otherwise it is "different".
- "skip": the team's reply does not answer the guest's message at all (it continues a phone call, answers an earlier message, or is a generic notice), so there is nothing to grade.

What she lacked ("missing"), when the outcome is close or different:
- "rule": a policy or habit of this company that would apply to other guests on other days.
- "fact": something about this unit, building or booking she was not given.
- "moment": something only the team could know then (a call, a visit, something that just happened).
- "none": for a match or a skip.

If, and only if, missing is "rule": write the durable rule as ONE standalone sentence a new teammate could follow ("lesson"), and why in one short sentence ("lesson_why"). Name the building or the channel in the sentence if the rule only holds there. Keep it general: no guest names, no dates, no unit door or access details, no dollar amounts or codes. If the rule is the same as one in LESSONS SHE ALREADY HOLDS, set "same_as" to that lesson's number instead of rewording it.

Return JSON: {"outcome":"match|close|different|skip","why":"one sentence, what differed in substance","missing":"rule|fact|moment|none","durable":true|false,"lesson":"","lesson_why":"","same_as":null}`

export function judgeUser(c: { guestMsg: string; answer: string; reply: string; unit: string; channel: string; given?: string }, known: string[] = []): string {
  const held = known.length ? `\n\nLESSONS SHE ALREADY HOLDS:\n${known.map((t, i) => `${i + 1}. ${str(t).replace(/\s+/g, ' ').slice(0, 220)}`).join('\n')}` : ''
  return `UNIT: ${c.unit || 'unknown'}\nCHANNEL: ${c.channel || 'unknown'}\n\nTHE GUEST'S MESSAGE:\n${str(c.guestMsg).slice(0, 1500)}\n\nWHAT THE TRAINEE WOULD HAVE SENT:\n${str(c.answer).slice(0, 1800)}\n\nWHAT THE TEAM SENT:\n${str(c.reply).slice(0, 1800)}${c.given ? `\n\nWHAT SHE WAS GIVEN (the team may not have looked at this):\n${str(c.given).slice(0, 2600)}` : ''}${held}`
}

export type Verdict = { outcome: PracticeOutcome; why: string; missing: Missing; durable: boolean }
/** The judge's answer, made safe: an unknown outcome is a skip, and a lesson only counts when a rule was what she lacked. */
export function cleanVerdict(res: any): Verdict | null {
  if (!res || typeof res !== 'object') return null
  const o = str(res.outcome).toLowerCase().trim()
  const outcome: PracticeOutcome = OUTCOMES.indexOf(o as PracticeOutcome) >= 0 ? (o as PracticeOutcome) : 'skip'
  const m = str(res.missing).toLowerCase().trim()
  let missing: Missing = (['rule', 'fact', 'moment', 'none'] as Missing[]).indexOf(m as Missing) >= 0 ? (m as Missing) : 'none'
  if (outcome === 'match' || outcome === 'skip' || outcome === 'grounded') missing = 'none'
  return { outcome, why: str(res.why).replace(/\s+/g, ' ').trim().slice(0, 300), missing, durable: missing === 'rule' && res.durable !== false && str(res.lesson).trim().length > 0 }
}

// ── The score ─────────────────────────────────────────────────────────────────────────────────────
export type PRow = { at: string; outcome: string; topic?: string | null; missing?: string | null }
/**
 * `rate` counts every graded case. `fair` leaves out the misses that came down to something only the
 * team could know in that moment (a phone call, a repair that had just finished): nothing she could
 * have learned would have changed those, so they say nothing about whether she is getting better.
 */
export type PScore = { graded: number; match: number; close: number; different: number; rate: number | null; exact: number | null; fairGraded: number; fair: number | null; /** She answered from a fact the team did not use: not a match, not her miss. Left out of both rates and shown to a person. */ grounded: number }
/** match and close both count as "she would have told the guest the right thing"; skip is not graded. */
export function practiceScore(rows: PRow[]): PScore {
  let match = 0, close = 0, different = 0
  for (const r of rows) { if (r.outcome === 'match') match++; else if (r.outcome === 'close') close++; else if (r.outcome === 'different') different++ }
  const grounded = rows.filter(r => r.outcome === 'grounded').length
  const graded = match + close + different
  const moment = rows.filter(r => r.outcome === 'different' && r.missing === 'moment').length
  const fairGraded = graded - moment
  return { graded, match, close, different, rate: graded ? Math.round((100 * (match + close)) / graded) : null, exact: graded ? Math.round((100 * match) / graded) : null, fairGraded, fair: fairGraded ? Math.round((100 * (match + close)) / fairGraded) : null, grounded }
}
/** The Monday on or before a day. */
export function mondayOf(iso: string): string { const d = new Date(str(iso).slice(0, 10) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10) }
export function scoreByWeek(rows: PRow[]): { week: string; score: PScore }[] {
  const m = new Map<string, PRow[]>()
  for (const r of rows) { const w = mondayOf(r.at); const a = m.get(w) || []; a.push(r); m.set(w, a) }
  return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([week, rs]) => ({ week, score: practiceScore(rs) }))
}
export type TopicScore = { topic: string; label: string; score: PScore; lacked: Record<string, number> }
/** Per topic, weakest first among those with enough cases to say anything (MIN_TOPIC_N). */
export const MIN_TOPIC_N = 4
export function scoreByTopic(rows: PRow[]): TopicScore[] {
  const m = new Map<string, PRow[]>()
  for (const r of rows) { const t = str(r.topic) || 'other'; const a = m.get(t) || []; a.push(r); m.set(t, a) }
  return Array.from(m.entries()).map(([topic, rs]) => {
    const lacked: Record<string, number> = {}
    for (const r of rs) if (r.outcome !== 'match' && r.outcome !== 'skip' && r.missing && r.missing !== 'none') lacked[r.missing] = (lacked[r.missing] || 0) + 1
    return { topic, label: TOPIC_LABEL[topic] || topic, score: practiceScore(rs), lacked }
  }).sort((a, b) => (a.score.rate ?? 101) - (b.score.rate ?? 101) || b.score.graded - a.score.graded)
}
/** The topics to practise first: graded at least MIN_TOPIC_N times lately and under the bar. */
export function weakTopics(rows: PRow[], bar = 70, max = 3): string[] {
  return scoreByTopic(rows).filter(t => t.score.graded >= MIN_TOPIC_N && t.score.rate != null && t.score.rate < bar).slice(0, max).map(t => t.topic)
}
