// WHAT KEEPS A PAGE OF REPLIES FROM READING LIKE ONE REPLY (Jon, 2026-12-08: "a retrain / deep study of
// best practices for reviews. Take what I have and improve it. It should feel better and not so cookie
// cutter").
//
// What the last 40 posted replies showed. The rules were all being followed, and the replies still read
// as one template with the nouns swapped:
//   - 31 of 40 had a "We're glad / pleased / happy (that) the …" sentence, usually the first one.
//   - 27 of 40 ended on "We'd love / be glad / be happy to host you again" or "have you back".
//   - Most read the review back as a list ("glad the home was clean and that our communication made
//     things easy and that check-in went smoothly").
//   - "Thank you for staying with us" was a sentence on its own, saying nothing.
//   - Nothing in any of them was something only the host could have written.
// The prompt kept banning the last bad phrase, and the model kept landing on the next safest one, because
// every reply was asked for the same shape: thanks, read back, glad, invite back.
//
// What the reading says (sources in the PR):
//   - Replies that are LESS SIMILAR to each other are rated more helpful by readers (Journal of Travel
//     Research, 946 Texas hotels on TripAdvisor). A template is visible from across the page.
//   - Matching the reviewer's own register (short for short, casual for casual) is the other thing that
//     helped in the same study.
//   - Host guides (TrustYou, Vacasa) agree on the rest: name the specific thing, say what changed when
//     something did, write for the next guest, never defend.
//
// So the shape changes from reply to reply, chosen here and handed to the model; the endings vary; the
// phrases we have been leaning on are counted from our own posted replies and named so they are avoided;
// and a reply may add ONE thing only a host could say, from staff-verified building facts.
//
// No imports: pure, tested in plain node (lib/__tests__/review-voice.test.mjs).

export type Band = 'top' | 'good' | 'mixed' | 'low' | 'unrated'

const low = (s: unknown) => String(s == null ? '' : s).toLowerCase()

/** The guest says they will not come back or would not recommend us. Never invite them back. */
export function saysWontReturn(review: unknown): boolean {
  return /\b(?:won'?t|will not|would not|wouldn'?t|never)\s+(?:be\s+)?(?:stay(?:ing)?|com(?:e|ing)|book(?:ing)?|return(?:ing)?|recommend(?:ing)?)\b|\bnot (?:coming|going) back\b|\b(?:last|only) time (?:we|i) (?:stay|book)/i.test(String(review || ''))
}

/** The guest says they will come back, book again or recommend us: answer THAT, it is the best line on the page. */
export function saysWillReturn(review: unknown): boolean {
  if (saysWontReturn(review)) return false
  return /\b(?:will|would|we'?ll|i'?ll|'d|definitely|absolutely|can'?t wait to)\s+(?:definitely\s+|absolutely\s+|surely\s+)?(?:stay|book|come|be back|return|recommend|choose)\b|\b(?:highly )?recommend(?:ed)?\b|\bbook(?:ed)? (?:it )?again\b|\bnext time\b|\bcome back\b/i.test(String(review || ''))
}

/** A real complaint inside the words, whatever the score. */
export function raisesProblem(review: unknown): boolean {
  return /\b(?:but|however|although|though|unfortunately|only (?:issue|problem|thing)|wish|could (?:use|be)|needs?|lacked|missing|broken|dirty|smell|noise|noisy|loud|small|tiny|hard to|difficult|didn'?t work|not working|no (?:hot water|wifi|towels|parking)|odd that|annoying|disappoint)/i.test(String(review || ''))
}

export type Shape = { key: string; line: string }

/**
 * How THIS reply is built. Picked at random from the moves that fit this review, so two replies in a row
 * are rarely built the same way. `rnd` is injected for tests.
 */
/** A review with nothing to answer: no letters ("👍", "..."), or two words or fewer that are only a greeting or a
 *  bare rating ("hi", "ok", "good"). These get the bare shape, so the reply invents no detail (Hospitality 2026-12-10:
 *  "hi" got "the stay went smoothly from start to finish"). "Great place!" still counts as content. */
const FILLER = new Set(['hi', 'hello', 'hey', 'ok', 'okay', 'k', 'good', 'fine', 'nice', 'great', 'cool', 'thanks', 'thank', 'you', 'thx', 'ty', 'yes', 'no', 'na', 'n/a', 'none', 'nothing', 'all', 'everything', 'very', 'so', 'pretty', 'was', 'it'])
const LETTER = /[a-z\u00c0-\u024f\u0370-\u1fff]/i   // no /u flag: tsconfig targets es5
const NOT_WORD = /[^a-z\u00c0-\u024f\u0370-\u1fff\/]/gi
export function isContentless(text: string): boolean {
  const t = String(text || '').trim()
  if (!LETTER.test(t)) return true
  const words = t.toLowerCase().split(/\s+/).map(w => w.replace(NOT_WORD, '')).filter(Boolean)
  return words.length <= 2 && words.every(w => FILLER.has(w))
}
export function pickShape(input: { band: Band; review: unknown; hasName: boolean; hasFacts: boolean }, rnd: () => number = Math.random): Shape {
  const text = String(input.review || '').trim()
  const words = text ? text.split(/\s+/).length : 0
  const pick = (opts: Shape[]) => opts[Math.min(opts.length - 1, Math.floor(rnd() * opts.length))]
  if (!text || isContentless(text)) return { key: 'bare', line: 'No written review. One short, warm sentence (two if the score is low). Nothing invented.' }

  const complaint = input.band === 'mixed' || input.band === 'low'
  if (complaint) {
    const opts: Shape[] = [
      { key: 'empathy-first', line: 'Open with empathy for what went wrong, in fresh words of your own that fit this guest (not a stock apology line), then the one specific thing we are doing.' },
      { key: 'topic-first', line: 'Open by naming the topic in their own nouns and the one thing we are doing about it, then one sentence of empathy. No thanks in the first sentence.' },
    ]
    if (/\b(?:great|good|nice|love|loved|clean|spacious|beautiful|amazing|perfect|location|view)\b/i.test(text)) {
      opts.push({ key: 'credit-first', line: 'Open with the thing they liked, in one short clause, then the empathy and the one thing we are doing.' })
    }
    return pick(opts)
  }

  if (words <= 6) {
    return pick([
      { key: 'one-line', line: 'One warm, polished sentence that answers what they said. Not a thank-you sentence plus a glad sentence.' },
      { key: 'one-line-name', line: input.hasName ? 'One or two very short sentences. Start with their first name.' : 'One or two very short sentences. Start with a plain thank-you.' },
    ])
  }

  const opts: Shape[] = [
    { key: 'highlight-first', line: 'Open with the one thing that clearly mattered most to them, in fresh words (not their adjectives read back), then a short thanks. Do not start with "We\'re glad".' },
    { key: 'thanks-first', line: input.hasName ? 'Open with their first name and a direct thank-you, then one sentence about the detail that mattered most to them.' : 'Open with a direct thank-you, then one sentence about the detail that mattered most to them.' },
    { key: 'we-statement', line: 'Open with a plain sentence about the home or about us that answers what they loved, the way a host who knows the place would say it, not a sentence about how glad we are. Then thanks.' },
  ]
  if (saysWillReturn(text)) opts.push({ key: 'return-first', line: 'They said they would come back or recommend us. Answer that first, warmly and specifically, then one more sentence at most.' })
  if (input.hasFacts) opts.push({ key: 'host-fact', line: 'Include ONE thing only a host could add, from the "Facts you may use" block, tied to what they enjoyed. One clause, never a list, never hours or prices.' })
  if (/\b(?:kids?|children|family|husband|wife|partner|friends?|birthday|anniversary|honeymoon|work|business|weeks?|month)\b/i.test(text)) {
    opts.push({ key: 'human-touch', line: 'They told us something about their trip (family, an occasion, a long stay, work). Acknowledge it in a few warm words, only what they said, then thanks.' })
  }
  return pick(opts)
}

/**
 * How the reply ends. An invitation back on every reply is the single most visible template on the page,
 * so it is now the exception: a third of good reviews, and never when the guest said they won't return.
 */
export function closingLine(input: { band: Band; review: unknown }, rnd: () => number = Math.random): string {
  const text = String(input.review || '')
  if (saysWontReturn(text)) return 'Do NOT invite them back. End on what we are doing.'
  if (input.band === 'mixed' || input.band === 'low') return 'Do not invite them back. End on the one thing we are doing, or on a broad, warm invitation to reach out to us directly.'
  if (saysWillReturn(text)) return 'They said they would return or recommend us: you may answer that once, in your own words. Not "we\'d love to host you again".'
  return rnd() < 0.33
    ? 'You may end with a short, specific invitation back, worded freshly (not "we\'d love to host you again", "have you back", or "we\'ll be ready / have everything ready whenever you return").'
    // "we'll have everything ready whenever you return" is an invitation back too (Joy's audit, 12-14: 4 of 10 closings)
    : 'No invitation back this time, and no return-visit line of any kind ("we\'ll be ready whenever you return", "next time you\'re in town"). End on the guest\'s own detail, usually the strongest, most specific sentence.'
}

// ── WHAT WE HAVE BEEN LEANING ON ─────────────────────────────────────────────────────────────────────
const FUNCTION_WORDS = new Set(['the', 'a', 'an', 'and', 'or', 'to', 'of', 'for', 'in', 'on', 'at', 'with', 'you', 'your', 'it', 'is', 'was', 'that', 'this', 'so', 'as', 'be', 'we', 'our', 'us', 'i', 'all', 'more'])

function words(s: string): string[] {
  return low(s).replace(/[’]/g, "'").replace(/[—–]\s*stay hospitality.*$/i, '').replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean)
}

/**
 * The 3- and 4-word phrases that turn up in too many of our recent replies — counted from what we posted,
 * so the list moves as the writing moves. A phrase counts once per reply. Phrases made only of small
 * function words ("and that the") are left out: they are grammar, not habit.
 */
export function overusedPhrases(replies: unknown[], opts: { share?: number; min?: number; max?: number } = {}): string[] {
  const list = (replies || []).map(r => String(r || '')).filter(r => r.trim())
  if (list.length < 5) return []
  const share = opts.share ?? 0.15, min = opts.min ?? 4, max = opts.max ?? 14
  const count = new Map<string, number>()
  for (const r of list) {
    const w = words(r), seen = new Set<string>()
    for (const n of [4, 3]) for (let i = 0; i + n <= w.length; i++) {
      const g = w.slice(i, i + n)
      if (g.every(x => FUNCTION_WORDS.has(x))) continue
      const k = g.join(' ')
      if (!seen.has(k)) { seen.add(k); count.set(k, (count.get(k) || 0) + 1) }
    }
  }
  const need = Math.max(min, Math.ceil(list.length * share))
  const hot = Array.from(count.entries()).filter(([, c]) => c >= need).sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
  // Keep the longest form: "love to host you" swallows "love to host" when they come from the same replies.
  const out: string[] = []
  for (const [k] of hot) {
    if (out.some(o => o.includes(k))) continue
    for (let i = out.length - 1; i >= 0; i--) if (k.includes(out[i])) out.splice(i, 1)
    out.push(k)
    if (out.length >= max) break
  }
  return out
}

/** Which overused phrases a draft still contains. */
export function overusedIn(text: unknown, phrases: string[]): string[] {
  const t = ' ' + words(String(text || '')).join(' ') + ' '
  return (phrases || []).filter(p => p && t.includes(' ' + p + ' '))
}

// ── ONE THING ONLY A HOST COULD SAY ──────────────────────────────────────────────────────────────────
export type ReplyFacts = { beach?: string | null; parking?: string | null; amenities?: string[]; venues?: string[]; tip?: string | null; food?: string[] }

/**
 * The staff-verified building facts a PUBLIC reply may draw on, or '' when there are none. The building's
 * own website lines are left out on purpose: they were read from the web, not checked, and a public reply
 * under our name is the wrong place to repeat something nobody has confirmed.
 */
// A host fact is only worth adding when it answers something the guest wrote about (2026-12-08, the first
// live run: "The beach will still be right across the street" under a review that never mentioned it).
const ABOUT: Record<string, RegExp> = {
  beach: /\b(?:beach|sand|ocean|sea|shore|waves?)\b/i,
  parking: /\b(?:park(?:ing|ed)?|car|garage|valet|vehicle|drive)\b/i,
  amenities: /\b(?:pool|spa|gym|rooftop|amenit\w*|shuttle|bikes?|hot tub|jacuzzi|sauna|fitness)\b/i,
  venues: /\b(?:restaurant|bar|cafe|coffee|spa|lobby|front desk)\b/i,
  food: /\b(?:food|eat|ate|dinner|lunch|breakfast|restaurants?|dining)\b/i,
  tip: /\b(?:area|neighbou?rhood|walk(?:ing|able)?|nearby|around|explore|location)\b/i,
}
/** Only the facts that touch something the review is about. With no review text, none. */
export function relevantFacts(f: ReplyFacts | null | undefined, review: unknown): ReplyFacts | null {
  if (!f) return null
  const t = String(review || '')
  if (!t.trim()) return null
  const out: ReplyFacts = {}
  if (f.beach && ABOUT.beach.test(t)) out.beach = f.beach
  if (f.parking && ABOUT.parking.test(t)) out.parking = f.parking
  if (f.amenities && f.amenities.length && ABOUT.amenities.test(t)) out.amenities = f.amenities
  if (f.venues && f.venues.length && ABOUT.venues.test(t)) out.venues = f.venues
  if (f.food && f.food.length && ABOUT.food.test(t)) out.food = f.food
  if (f.tip && ABOUT.tip.test(t)) out.tip = f.tip
  return Object.keys(out).length ? out : null
}

export function replyFactsBlock(f: ReplyFacts | null | undefined): string {
  if (!f) return ''
  const L: string[] = []
  const clip = (s: unknown, n = 160) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n)
  if (f.beach) L.push('- Beach: ' + clip(f.beach))
  if (f.parking) L.push('- Parking: ' + clip(f.parking))
  if (f.amenities && f.amenities.length) L.push('- Building amenities: ' + f.amenities.slice(0, 8).map(x => clip(x, 60)).join(', '))
  if (f.venues && f.venues.length) L.push('- On site: ' + f.venues.slice(0, 6).map(x => clip(x, 60)).join(', '))
  if (f.food && f.food.length) L.push('- Places our guests go to eat: ' + f.food.slice(0, 4).map(x => clip(x, 60)).join(', '))
  if (f.tip) L.push('- A local tip: ' + clip(f.tip))
  if (!L.length) return ''
  return 'Facts you may use (checked by our staff; use AT MOST ONE, only when it connects to what the guest wrote or helps the next guest with the thing they raised; no hours or prices; never name the building):\n' + L.join('\n')
}

// ── THE SIGNATURE (Jon, 2026-12-08: "the format needs to sign Stay for most properties, minus Boynton") ──
export const HOUSE_SIGN_OFF = 'Stay Hospitality'

/**
 * Every reply ends with exactly one signature line: "— Stay Hospitality", or the home's own hosts where it
 * has them (Boynton: "— Vanessa & Taylor", lib/host-voice.ts). Whatever the model wrote at the end — a
 * signature, a "Warm regards," or none — is replaced, so the format is the same on every reply.
 */
export function signReply(text: unknown, signOff: string = HOUSE_SIGN_OFF): string {
  let s = String(text || '').replace(/\s+$/, '')
  const name = String(signOff || HOUSE_SIGN_OFF).trim()
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // A closing pleasantry on its own line ("Warm regards," / "Best,") followed by any signature or none.
  s = s.replace(/\n+\s*(?:warm(?:est)? regards|kind regards|best regards|regards|best|warmly|cheers|sincerely|with thanks|thanks again)[,!.]?\s*(?:\n.*)?$/i, '')
  // Any trailing signature: "— Stay Hospitality", "- The Stay Hospitality Team", "— Vanessa & Taylor".
  s = s.replace(new RegExp('\\s*[—–-]+\\s*(?:the\\s+)?(?:stay\\s+hospitality(?:\\s+team)?|stay|' + esc(name) + ')\\s*\\.?\\s*$', 'i'), '')
  s = s.replace(/\s+$/, '')
  return s ? s + ' — ' + name : ''
}

/** A guest's first name fit for a public reply, or '' (a surname-first Booking.com name, a placeholder). */
export function replyFirstName(name: unknown): string {
  const raw = String(name || '').trim().split(/\s+/)[0] || ''
  if (/^(?:van|von|de|da|del|della|der|di|du|la|le|el|al|bin|ben|mc|st)$/i.test(raw)) return ''
  const w = raw.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ'’-]/g, '')
  if (w.length < 2 || /^(guest|airbnb|booking|vrbo|expedia|user|traveler|traveller|anonymous|unknown|the|mr|mrs|ms|dr)$/i.test(w)) return ''
  // Keep a name's own capitals (LaKrystal, McKenzie); fix only an all-lower or all-caps one.
  const plain = w === w.toLowerCase() || w === w.toUpperCase()
  return plain ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1)
}
