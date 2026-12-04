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

export type StudySubject = 'guest' | 'glitch' | 'claims' | 'slack' | 'reviews' | 'tasks' | 'calls' | 'inspections' | 'bookings'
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
  // THE REST OF THE RECORDS (Jon, 2026-12-03: "study all things possible … need each agent to improve").
  tasks: `You are reading the maintenance tasks finished at one building of a short-term rental company: the date, the unit, what the task was, who did it and how many minutes it took. Work out what the work at this building is: which jobs repeat and in which units, what takes the longest, who does which kind of job, and what comes back within weeks of being done.\n\n${COMMON}\nNames of teammates and vendors are fine here; guests' names are not.`,
  calls: `You are reading short summaries of phone calls between a short-term rental company and guests staying at one building: the date, whether the guest called or the team did, how long it lasted, and what it was about. Work out why people phone about this building: the questions and problems that come up again and again, what could have been answered before they had to call, and how the calls end.\n\n${COMMON}`,
  inspections: `You are reading finished inspections of the units at one building of a short-term rental company: the date, the unit, the kind of inspection, the share of checks passed, the 1 to 5 score, and the checks that were missed. Work out what inspections keep finding here: the misses that repeat, the units they repeat in, and whether they follow a particular person's work.\n\n${COMMON}\nNames of teammates are fine here; guests' names are not.`,
  bookings: `Bookings are counted, not read (bookingLines).\n\n${COMMON}`,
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

// ── BOOKINGS ARE COUNTED, NOT READ ──────────────────────────────────────────────────────────────
// How a building books (how far ahead, for how long, on which channel, how often it cancels) is
// arithmetic. A model reading a hundred rows would guess at a median; this counts it. The lines are
// the Pricing and Pacing agent's ground: nothing about what a rate should be, only what happened.
export type Booking = { status: string; source: string; nights: number; createdAt: string; checkIn: string }
const median = (xs: number[]) => { if (!xs.length) return null; const a = xs.slice().sort((x, y) => x - y); const m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2) }
const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : 0)
const CHANNEL = (s: string) => { const t = String(s || '').toLowerCase(); return /airbnb/.test(t) ? 'Airbnb' : /booking/.test(t) ? 'Booking.com' : /vrbo|homeaway|expedia/.test(t) ? 'Vrbo and Expedia' : /manual|direct|website|owner/.test(t) ? 'direct' : t ? 'other channels' : 'unknown' }
export const BOOKINGS_MIN = 30

/** What a building's bookings show, as plain lines. Empty under BOOKINGS_MIN confirmed bookings: too few to say. */
export function bookingLines(building: string, rows: Booking[], period: string): string[] {
  const real = rows.filter(r => /^(confirmed|closed|checked)/i.test(r.status))
  const cancelled = rows.filter(r => /^cancel/i.test(r.status))
  if (real.length < BOOKINGS_MIN) return []
  const lead = real.map(r => Math.round((Date.parse(String(r.checkIn).slice(0, 10) + 'T12:00:00Z') - Date.parse(String(r.createdAt).slice(0, 10) + 'T12:00:00Z')) / 86400_000)).filter(d => Number.isFinite(d) && d >= 0 && d < 400)
  const nights = real.map(r => Number(r.nights)).filter(n => n > 0 && n < 200)
  const out: string[] = []
  const mLead = median(lead), week = pct(lead.filter(d => d <= 7).length, lead.length), far = pct(lead.filter(d => d > 30).length, lead.length)
  if (mLead != null && lead.length >= BOOKINGS_MIN) out.push(`Bookings at ${building} (${period}, ${real.length} stays): half are made within ${mLead} days of arrival; ${week}% come in the last week and ${far}% more than a month ahead.`)
  const mN = median(nights)
  if (mN != null) out.push(`Stays at ${building} (${period}): the typical stay is ${mN} ${mN === 1 ? 'night' : 'nights'}; ${pct(nights.filter(n => n <= 2).length, nights.length)}% are one or two nights and ${pct(nights.filter(n => n >= 7).length, nights.length)}% are a week or longer.`)
  const ch: Record<string, number> = {}
  for (const r of real) { const k = CHANNEL(r.source); ch[k] = (ch[k] || 0) + 1 }
  const top = Object.entries(ch).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${k} ${pct(n, real.length)}%`)
  if (top.length) out.push(`Where ${building} books (${period}): ${top.join(', ')}.`)
  const all = real.length + cancelled.length
  if (all >= BOOKINGS_MIN) out.push(`Cancellations at ${building} (${period}): ${pct(cancelled.length, all)}% of ${all} bookings were cancelled.`)
  const dow = [0, 0, 0, 0, 0, 0, 0]
  for (const r of real) { const d = new Date(String(r.checkIn).slice(0, 10) + 'T12:00:00Z').getUTCDay(); if (Number.isFinite(d)) dow[d]++ }
  const wk = pct(dow[4] + dow[5] + dow[6], real.length)
  out.push(`Arrivals at ${building} (${period}): ${wk}% of stays start on a Thursday, Friday or Saturday.`)
  return out
}
