// SHE STUDIES THE HISTORY — the rules, with nothing else in the file, so plain node can test them
// (lib/eve/__tests__/practice.test.mjs). The reading, the model calls and the writing are
// lib/eve/deep-study.ts.
//
// Jon, 2026-12-03: "Look at historicals, learn everything, learn every claim, learn every glitch,
// learn by reading Slack. Need to be in it all and understand it all."
//
// WHAT A STUDY IS. One slice of the records read whole: every reply the team sent about parking at
// one building in six months; every guest issue at one building and how it ended; every claim; what
// was said in one Slack room; a building's reviews. She is asked what the slice shows, as short lines
// a new teammate could use.
//
// THE RULE THAT MAKES IT LEARNING AND NOT SUMMARISING. Every line must name the records it came
// from, by number. A line is kept only when its records exist, are at least CITE_MIN of them, and
// (where a person wrote each one) come from at least CITE_PEOPLE different people. A line with no
// records behind it is a guess, and a guess that lands in her memory gets quoted back as fact for
// months. For what the team TELLS GUESTS, a second, separate reading then marks every reply as
// following the line, doing the opposite, or unrelated: the line stands only if nobody did the
// opposite. Where the team did it both ways, that is kept as a finding for a person, not as a rule.
//
// WHAT BECOMES OF A LINE.
//   guest replies → a rule for that building, standing as "observed" (or waiting, when shown twice)
//   guest issues, claims, Slack, reviews → an insight with its count: true, never an instruction
export const CITE_MIN = 3
export const CITE_PEOPLE = 2
export const LINES_MAX = 8
export const ITEMS_MAX = 28

export type StudySubject = 'guest' | 'glitch' | 'claims' | 'slack' | 'reviews'
export type StudyItem = { id: string; by: string; at: string; text: string; conv?: string }
export type StudyLine = { text: string; cites: number[] }

const str = (v: unknown) => (v == null ? '' : String(v))

/** An even sample of at most `max` items across the whole list (kept in order), so six months are read, not the last week. */
export function spread<T>(items: T[], max = ITEMS_MAX): T[] {
  if (items.length <= max) return items.slice()
  const out: T[] = []
  for (let i = 0; i < max; i++) out.push(items[Math.floor((i * items.length) / max)])
  return out
}

const COMMON = `Rules for every line:
- One plain sentence a new teammate could act on or needs to know. Name the building, the unit or the channel when the line only holds there.
- Say only what the records show. No advice of your own, no "should", no guesses about why.
- Leave out anything true by definition or of any company ("claims not yet decided have not been paid", "a partial settlement paid less than was asked"). A line must tell a teammate something they could not have guessed.
- After the line, list the numbers of EVERY record that shows it ("cites"). A line needs at least ${CITE_MIN} records. If fewer show it, leave the line out.
- No guest names, no phone numbers, no email addresses, no links, no door or access codes, no passwords.
- At most ${LINES_MAX} lines, the ones that come up most first. Fewer is fine. If the records show nothing that repeats, return no lines.

Return JSON: {"lines":[{"text":"...","cites":[1,4,9]}]}`

const SUBJECT_SYSTEM: Record<StudySubject, string> = {
  guest: `You are reading real replies a short-term rental company's team sent to guests, all about one subject at one building. Each record is the guest's message and the reply a named teammate sent. Work out how THIS TEAM answers: what they say yes to, what they decline, the prices and times they quote, the steps they ask the guest to take, what they ask before answering.\n\n${COMMON}`,
  glitch: `You are reading the guest issues logged at one building of a short-term rental company: what was reported, how urgent it was marked, and how many hours it took to close. Work out what keeps happening here: the problems that repeat, the units they repeat in, what is slow to close, and any fix the records name.\n\n${COMMON}`,
  claims: `You are reading every damage claim a short-term rental company filed against guests: the channel, what was found, how many days after checkout it was filed, how much was sought and paid, and how it ended. Work out what the records show about claims here: what gets paid and what does not, by channel, and what the ones that failed have in common.\n\n${COMMON}`,
  slack: `You are reading what was said in one Slack room of a short-term rental company's team, as short notes: problems reported, promises made, questions asked, and whether each was closed. Work out how the work runs in this room: who handles what, what is asked for again and again, what tends to be left open.\n\n${COMMON}\nNames of teammates are fine here; guests' names are not.`,
  reviews: `You are reading guest reviews of one building of a short-term rental company, each with its rating. Work out what guests keep saying about this building: what they praise, what they complain about, and which complaints come with low ratings.\n\n${COMMON}`,
}
export function studySystem(subject: StudySubject): string { return SUBJECT_SYSTEM[subject] }
export function studyUser(header: string, items: StudyItem[]): string {
  return `${header}\n\nTHE RECORDS:\n${items.map((x, i) => `${i + 1}. ${x.text.replace(/\s+/g, ' ').slice(0, 700)}`).join('\n')}`
}

const UNSAFE = /https?:\/\/|www\.|[\w.+-]+@[\w-]+\.[a-z]{2,}|\b\d{3}[-. ]\d{3}[-. ]\d{4}\b|pass(?:word|code)|contrase[nñ]a/i
/** The lines the model returned, made safe: real sentences, real record numbers, nothing that looks like a contact or a secret. */
export function parseLines(res: any, n: number): StudyLine[] {
  const out: StudyLine[] = []
  const seen = new Set<string>()
  for (const x of (Array.isArray(res?.lines) ? res.lines : [])) {
    const text = str(x?.text).replace(/\s+/g, ' ').trim().slice(0, 380)
    if (text.length < 25 || UNSAFE.test(text)) continue
    const key = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    if (seen.has(key)) continue
    const cites = Array.from(new Set((Array.isArray(x?.cites) ? x.cites : []).map((c: any) => Number(c)).filter((c: number) => Number.isInteger(c) && c >= 1 && c <= n))) as number[]
    if (!cites.length) continue
    seen.add(key); out.push({ text, cites })
    if (out.length >= LINES_MAX) break
  }
  return out
}

export type Backing = { records: number; threads: number; people: number }
/** What stands behind a line: how many records, how many different threads, how many different people. */
export function backing(cites: number[], items: StudyItem[]): Backing {
  const got = cites.map(c => items[c - 1]).filter(Boolean)
  return {
    records: got.length,
    threads: new Set(got.map(x => x.conv || x.id)).size,
    people: new Set(got.map(x => x.by.trim().toLowerCase()).filter(Boolean)).size,
  }
}
/** An insight is kept when enough different records show it. People are only counted where a person wrote each record. */
export function keepInsight(cites: number[], items: StudyItem[], needPeople: boolean): boolean {
  const b = backing(cites, items)
  return b.threads >= CITE_MIN && (!needPeople || b.people >= CITE_PEOPLE)
}

// ── The second reading, for what the team tells guests ───────────────────────────────────────────
export const CHECK_LINES_SYSTEM = `You check statements about how a short-term rental company's team answers guests against the team's real replies. For each numbered STATEMENT, go through the numbered RECORDS (each is a guest's message and the reply a teammate sent) and list:
- "supports": the records where the statement's situation comes up and the teammate did what the statement says.
- "contradicts": the records where the statement's situation comes up and the teammate did the opposite, or gave a different price, time or fact.
A record about something else belongs in neither list. Be strict: sharing a topic is not supporting.

Return JSON: {"lines":[{"n":1,"supports":[2,5],"contradicts":[]}]}`
export function checkLinesUser(lines: StudyLine[], items: StudyItem[]): string {
  return `STATEMENTS:\n${lines.map((l, i) => `${i + 1}. ${l.text}`).join('\n')}\n\nRECORDS:\n${items.map((x, i) => `${i + 1}. ${x.text.replace(/\s+/g, ' ').slice(0, 700)}`).join('\n')}`
}
export type LineMarks = { supports: number[]; contradicts: number[] }
export function marksForLines(res: any, lines: number, n: number): LineMarks[] {
  const out: LineMarks[] = Array.from({ length: lines }, () => ({ supports: [], contradicts: [] }))
  const nums = (v: any) => Array.from(new Set((Array.isArray(v) ? v : []).map((c: any) => Number(c)).filter((c: number) => Number.isInteger(c) && c >= 1 && c <= n))) as number[]
  for (const x of (Array.isArray(res?.lines) ? res.lines : [])) {
    const i = Number(x?.n) - 1
    if (!Number.isInteger(i) || i < 0 || i >= lines) continue
    const sup = nums(x.supports), con = nums(x.contradicts).filter(c => sup.indexOf(c) < 0)
    out[i] = { supports: sup, contradicts: con }
  }
  return out
}
export type GuestVerdict = 'confirmed' | 'waiting' | 'two_ways' | 'drop'
/**
 * confirmed: followed in CITE_MIN threads by CITE_PEOPLE people, and never the opposite.
 * two_ways:  the opposite was done at least twice (a finding for a person).
 * waiting:   followed twice, or by one person only: kept unconfirmed for a person or more evidence.
 * drop:      the second reading did not find it.
 */
export function guestVerdict(m: LineMarks, items: StudyItem[]): { verdict: GuestVerdict; sup: Backing; con: Backing } {
  const sup = backing(m.supports, items), con = backing(m.contradicts, items)
  let verdict: GuestVerdict = 'drop'
  if (con.threads >= 2) verdict = 'two_ways'
  else if (con.threads === 0 && sup.threads >= CITE_MIN && sup.people >= CITE_PEOPLE) verdict = 'confirmed'
  else if (sup.threads >= 2) verdict = 'waiting'
  return { verdict, sup, con }
}
