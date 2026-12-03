// WHAT SHE HOLDS, CHECKED AGAINST WHAT THE TEAM DOES — the rules, with nothing else in the file, so
// plain node can test them (lib/eve/__tests__/practice.test.mjs). The reading, the model call and the
// writing are lib/eve/corroborate.ts.
//
// Jon, 2026-12-01: "Even non SOP she needs to understand based on actual data. SOP can be a bit
// outdated." · 2026-12-03: "self learn through observations."
//
// THE PROBLEM. On 2026-12-03 she held 1,143 lines waiting for a person to say true or not true: what
// she read in the June SOPs and what she overheard in Slack. In the week since the Teach Eve rebuild,
// nobody on the team had checked one. A learning system whose only door is a person's tap learns at
// the speed of the least interested person.
//
// THE OTHER DOOR. The team answers guests about three hundred times a day, and each reply either
// does what a held line says, does the opposite, or is about something else. So each night a batch
// of the waiting lines is put next to the real replies on the same subject:
//   CONFIRMED (observed)  the team did what the line says in CONFIRM_THREADS different threads,
//                         written by CONFIRM_PEOPLE different people, and never the opposite. It
//                         stands from then on, marked "observed", below anything a person taught.
//   CONTRADICTED          the team did the opposite at least CONTRADICT_AT times, and at least as
//                         often as not. It stays waiting, and its card on Teach Eve now says what the
//                         team actually does. This is the finding worth a person's minute: either the
//                         line is out of date or the team is doing it two ways.
//   UNCLEAR / NO EVIDENCE left exactly as it was, stamped so it is not checked again for a while.
// A line is never rejected by the records alone. Being wrong on paper is a person's call.
//
// WHAT THE RECORDS CAN SPEAK TO. Guest replies show how guests are answered. They say nothing about
// how a clean is scheduled or a statement audited, so only lines about answering guests are checked
// this way (checkable()).
import { tokens } from './draft-grade-rules'
import { topicOf } from './practice-rules'
import { specialistOfLine } from './specialists'

export const CONFIRM_THREADS = 3
export const CONFIRM_PEOPLE = 2
export const CONTRADICT_AT = 2
/** A line is looked at again after this many days: the team's habits move, and so does the evidence. */
export const RECHECK_DAYS = 21
/** Replies shown to the judge for one line. */
export const EVIDENCE_MAX = 12
export const EVIDENCE_MIN = 3

export type Reply = { id: string; conv: string; by: string; at: string; text: string; toks?: string[]; building?: string }
export type Mark = 'supports' | 'contradicts' | 'unrelated'
export type CheckVerdict = 'confirmed' | 'contradicted' | 'unclear' | 'no_evidence'
export type Check = { verdict: CheckVerdict; supports: number; contradicts: number; people: number; note: string }

// THE FIRST LIVE PASS (2026-12-03): 32 lines checked, 29 of them unclear, and 20 of those were the
// team's own routine ("By 2:00 PM confirm…", "post in the Slack channel every hour", "add the claim
// to Asana", "notify HK"). A reply to a guest cannot show whether anyone posted in Slack. Those lines
// are a person's to confirm; only what a guest is told or offered is checked against the replies.
const ROUTINE = /\b(slack|asana|hostaway|guesty|breezeway|lighthouse|reports?|notify|hk|housekeeping|welcome calls?|manager|gm|ccs|om|cameras?|audit(?:s|or|ed)?|authorize\.net|matrix|dashboard|channel|tag(?:s|ging)?|shift|field (?:team|operations)|escalate|reservation notes|asana task|saved reply|phone script|team members?|templates?|resolution center request|need-to-know|vr-[a-z-]+)\b|^(?:by|at|before|after) \d|^update\b|\bupdate [A-Z]|#[a-z]/i
/** Guest replies can speak to this line: it is about what a guest is told or offered, not the team's own routine. */
export function checkable(text: string): boolean {
  const t = String(text || '')
  if (ROUTINE.test(t)) return false
  return specialistOfLine(t) === 'guest_care' || topicOf(t) !== 'other'
}

/** Not checked yet, or long enough ago to look again. */
export function dueForCheck(evidence: any, now = Date.now()): boolean {
  const at = Date.parse(String(evidence?.records_check?.at || ''))
  return !Number.isFinite(at) || now - at > RECHECK_DAYS * 86400_000
}

export type ReplyIndex = { replies: Reply[]; df: Map<string, number>; by: Map<string, number[]> }
export function indexReplies(replies: Reply[]): ReplyIndex {
  const df = new Map<string, number>(), by = new Map<string, number[]>()
  replies.forEach((r, i) => {
    const t = Array.from(new Set(r.toks || tokens(r.text)))
    r.toks = t
    for (const w of t) { df.set(w, (df.get(w) || 0) + 1); const a = by.get(w) || []; a.push(i); by.set(w, a) }
  })
  return { replies, df, by }
}

/**
 * The real replies most about the same thing as a line: they share its distinctive words (a word in
 * more than a seventh of all replies distinguishes nothing). At most one reply per thread and three
 * per person, so eight replies are eight looks at the habit, not one busy thread.
 */
export function evidenceFor(line: string, idx: ReplyIndex, max = EVIDENCE_MAX): Reply[] {
  const N = idx.replies.length
  if (!N) return []
  const want = Array.from(new Set(tokens(line))).filter(w => { const d = idx.df.get(w) || 0; return d > 0 && d <= Math.max(3, N / 7) })
  if (want.length < 2) return []
  const score = new Map<number, { s: number; n: number }>()
  for (const w of want) {
    const idf = Math.log((N + 1) / ((idx.df.get(w) || 0) + 1)) + 1
    for (const i of (idx.by.get(w) || [])) { const c = score.get(i) || { s: 0, n: 0 }; c.s += idf; c.n++; score.set(i, c) }
  }
  const need = want.length >= 4 ? 2 : Math.min(2, want.length)
  const ranked = Array.from(score.entries()).filter(([, c]) => c.n >= need).sort((a, b) => b[1].s - a[1].s)
  const out: Reply[] = [], convs = new Set<string>(), per = new Map<string, number>()
  for (const [i] of ranked) {
    const r = idx.replies[i]
    const who = r.by.trim().toLowerCase()
    if (convs.has(r.conv) || (per.get(who) || 0) >= 3) continue
    convs.add(r.conv); per.set(who, (per.get(who) || 0) + 1)
    out.push(r)
    if (out.length >= max) break
  }
  return out
}

export const CHECK_SYSTEM = `You check a rule an assistant at a short-term rental company is holding, unconfirmed, against real replies her teammates sent to guests. For each numbered reply, decide:
- "supports": the reply is a case the rule covers, and the teammate did what the rule says.
- "contradicts": the reply is a case the rule covers, and the teammate did the opposite or stated a different fact or figure than the rule.
- "unrelated": the reply is about something else, or it is not clear the rule applies. When in doubt, unrelated.
Be strict. Sharing a topic is not supporting: the reply must show the rule being followed.

Return JSON: {"replies":[{"n":1,"v":"supports|contradicts|unrelated"}],"note":"one plain sentence: what the team actually does on this, from these replies"}`

export function checkUser(line: string, ev: Reply[]): string {
  return `THE RULE SHE IS HOLDING:\n${String(line).replace(/\s+/g, ' ').slice(0, 500)}\n\nREAL REPLIES THE TEAM SENT:\n${ev.map((r, i) => `${i + 1}. ${r.text.replace(/\s+/g, ' ').slice(0, 420)}`).join('\n')}`
}

/** The judge's marks, one per reply shown, in order. Anything unreadable is unrelated. */
export function marksOf(res: any, n: number): Mark[] {
  const out: Mark[] = Array.from({ length: n }, () => 'unrelated' as Mark)
  for (const x of (Array.isArray(res?.replies) ? res.replies : [])) {
    const i = Number(x?.n) - 1, v = String(x?.v || '').toLowerCase().trim()
    if (Number.isInteger(i) && i >= 0 && i < n && (v === 'supports' || v === 'contradicts')) out[i] = v
  }
  return out
}

/** What the marks add up to. A reply with no name on it counts as a time, not as a person. */
export function decide(ev: Reply[], marks: Mark[], note = ''): Check {
  if (ev.length < EVIDENCE_MIN) return { verdict: 'no_evidence', supports: 0, contradicts: 0, people: 0, note: '' }
  const sup = ev.filter((_, i) => marks[i] === 'supports'), con = ev.filter((_, i) => marks[i] === 'contradicts')
  const people = new Set(sup.map(r => r.by.trim().toLowerCase()).filter(Boolean)).size
  const clean = String(note || '').replace(/\s+/g, ' ').trim().slice(0, 280)
  let verdict: CheckVerdict = 'unclear'
  if (con.length === 0 && sup.length >= CONFIRM_THREADS && people >= CONFIRM_PEOPLE) verdict = 'confirmed'
  else if (con.length >= CONTRADICT_AT && con.length >= sup.length) verdict = 'contradicted'
  return { verdict, supports: sup.length, contradicts: con.length, people, note: clean }
}

/** The one line a person reads beside a contradicted card. */
export function recordsLine(c: { verdict?: string; supports?: number; contradicts?: number; note?: string } | null | undefined): string | null {
  if (!c || c.verdict !== 'contradicted') return null
  const n = Number(c.contradicts) || 0
  return `The team's replies say otherwise (${n} recent ${n === 1 ? 'reply' : 'replies'})${c.note ? ': ' + c.note : '.'}`
}

/**
 * WHERE A CONFIRMED LINE HOLDS (2026-12-03). The first lines the replies confirmed were true and too
 * wide: "all guests go to the front desk first and sign the building agreement" was shown by ten
 * replies from five people, every one of them at a front-desk building, and it was about to stand for
 * the whole portfolio, courtyard houses included. A line is only as wide as the replies behind it: when
 * they come from fewer than WIDE_BUILDINGS buildings it holds at the building most of them came from.
 */
export const WIDE_BUILDINGS = 3
export function narrowScope(scope: string, buildings: string[]): { scope: string; at: string[] } {
  const named = buildings.filter(Boolean)
  const count = new Map<string, number>()
  for (const b of named) count.set(b, (count.get(b) || 0) + 1)
  const ranked = Array.from(count.entries()).sort((a, b) => b[1] - a[1])
  const at = ranked.map(r => r[0])
  if (scope !== 'portfolio' || !ranked.length || ranked.length >= WIDE_BUILDINGS) return { scope, at }
  return { scope: 'building:' + ranked[0][0], at }
}

/**
 * THE BUILDING A LINE IS ABOUT, when its document or its own words name exactly one. "SOP: District 225
 * – Guest Registration & Check-In" was read on 2026-11-30 into lines filed for the whole portfolio, and
 * the first records check confirmed "issue 2 fobs at the front desk" from replies at other buildings.
 * A line with a home is checked only against replies at that building, and stands only there.
 * `names` are the buildings the replies come from; the longest name found wins ("Park Towers" over "Park").
 */
export function homeBuilding(texts: (string | null | undefined)[], names: string[]): string | null {
  const hay = ' ' + texts.map(t => String(t || '')).join(' ').toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' '
  const hits = names.filter(n => n && n.length >= 3 && hay.includes(' ' + n.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ')).sort((a, b) => b.length - a.length)
  if (!hits.length) return null
  // Two different buildings named (not one inside the other) is not a home.
  const rest = hits.filter(h => !hits[0].toLowerCase().includes(h.toLowerCase()))
  return rest.length ? null : hits[0]
}
