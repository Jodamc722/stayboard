// GUEST REVIEWS THAT NAME A TEAM MEMBER: the pure matcher (Jon 12-11 via Reviews). Whole first names only, compared
// without accents or case. Prefix matching gave false hits ("justice", "alejado", "helemaal"), so a name must be a
// whole word. Every hit lands as status 'new'; the Reviews agent reads each one before it counts.
// Test: lib/__tests__/staff-mentions.test.mjs (fake names only; the repo is public).

export type Person = { name: string; table: 'staff' | 'garden_staff' | 'guest_msgs'; slack?: string | null }
export type Mention = { first: string; written: string; people: Person[]; quote: string; inPrivate: boolean }

/** Words that look like first names in the roster or the message senders but are not people, plus Jon (excluded by ask). */
export const NOT_NAMES = new Set([
  'jon', 'jonathan', 'pro', 'auto', 'automated', 'check', 'checkin', 'guest', 'guests', 'hook', 'host', 'team', 'stay', 'front', 'desk',
  'support', 'admin', 'system', 'office', 'manager', 'owner', 'the', 'and', 'will', 'may', 'grace', 'joy', 'hope',
  'faith', 'june', 'april', 'mark', 'art', 'bill', 'rose', 'dawn', 'sky', 'summer', 'angel', 'sunny', 'star', 'king',
  'love', 'max', 'pat', 'ray', 'rich', 'sam', 'don', 'gus', 'eve', 'ada', 'iris', 'lily', 'ivy', 'unknown', 'test',
])

export const fold = (s: string) => String(s || '').normalize('NFD').replace(new RegExp('\\p{M}', 'gu'), '').toLowerCase()

/** The first name of a roster or sender name: its first word, letters only. '' when there is nothing usable. */
export function firstName(name: string): string {
  const w = String(name || '').trim().split(/[\s,/()]+/)[0] || ''
  return new RegExp("^[\\p{L}'’-]+$", 'u').test(w) ? w : ''
}

/** First name (folded) → everyone with that first name. Skips short names and NOT_NAMES. */
export function buildIndex(people: Person[]): Map<string, Person[]> {
  const idx = new Map<string, Person[]>()
  const seen = new Set<string>()
  for (const p of people) {
    const full = String(p.name || '').trim().replace(/\s+/g, ' ')
    const f = fold(firstName(full))
    if (f.length < 3 || NOT_NAMES.has(f.replace(/[-'’]/g, ''))) continue
    const k = f + '|' + fold(full)
    if (seen.has(k)) continue
    seen.add(k)
    if (!idx.has(f)) idx.set(f, [])
    idx.get(f)!.push({ ...p, name: full })
  }
  // A sender name that is only a first name ("Alpha") adds nothing when the roster has a full name for it.
  for (const [f, list] of Array.from(idx)) {
    const fulls = list.filter(p => p.name.includes(' '))
    if (fulls.length) idx.set(f, fulls.concat(list.filter(p => !p.name.includes(' ') && !fulls.some(q => fold(firstName(q.name)) === fold(p.name)))))
  }
  return idx
}

/** The sentence that holds the name, trimmed to 240 characters. */
export function quoteAround(text: string, at: number): string {
  const t = String(text || '')
  let a = at, b = at
  while (a > 0 && !/[.!?\n]/.test(t[a - 1])) a--
  while (b < t.length && !/[.!?\n]/.test(t[b])) b++
  const s = t.slice(a, Math.min(t.length, b + 1)).trim()
  return s.length > 240 ? s.slice(0, 237).trimEnd() + '…' : s
}

/** Every roster first name that appears as a whole word in the review, once per first name. The guest's own first
 *  name is skipped (a guest signing "Alpha" is not team member Alpha). */
export function findMentions(publicText: string | null | undefined, privateText: string | null | undefined, idx: Map<string, Person[]>, guestName?: string | null): Mention[] {
  const guestFirst = fold(firstName(String(guestName || '')))
  const out = new Map<string, Mention>()
  const scan = (text: string, inPrivate: boolean) => {
    const re = new RegExp("[\\p{L}'’]+", 'gu')
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const f = fold(m[0].replace(/['’]s$/i, ''))
      if (f === guestFirst || out.has(f)) continue
      const people = idx.get(f)
      if (!people || !people.length) continue
      out.set(f, { first: f, written: m[0].replace(/['’]s$/i, ''), people, quote: quoteAround(text, m.index || 0), inPrivate })
    }
  }
  scan(String(publicText || ''), false)
  scan(String(privateText || ''), true)
  return Array.from(out.values())
}

export function sentimentFor(stars: number | null | undefined): 'positive' | 'negative' | 'mixed' {
  const n = stars == null ? NaN : Number(stars)
  if (!Number.isFinite(n)) return 'mixed'
  return n >= 4 ? 'positive' : n <= 2 ? 'negative' : 'mixed'
}

/** The row for one mention (without the review's unit/building/channel, which the loader adds). */
/** `scrub` cleans the stored quote (Vic 12-11: guests write codes and phone numbers into reviews); the loader passes
 *  noCodes(cleanText(q)). */
export function mentionRow(reviewId: string, stars: number | null | undefined, m: Mention, scrub: (q: string) => string = q => q) {
  const one = m.people.length === 1 ? m.people[0] : null
  return {
    review_id: reviewId,
    source: 'guesty',
    staff_name: one ? one.name : m.written,
    staff_table: one ? one.table : 'ambiguous',
    candidates: one ? [] : m.people.map(p => p.name),
    slack_user_id: one?.slack || null,
    name_as_written: m.written,
    in_private: m.inPrivate,
    stars: stars == null ? null : Number(stars),
    sentiment: sentimentFor(stars),
    quote: scrub(m.quote),
  }
}
