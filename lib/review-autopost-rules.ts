// WHICH REVIEW REPLIES MAY GO OUT ON THEIR OWN (Jon via Hospitality, 2026-12-10: answer and post 3 to 5 star
// reviews automatically; 2 stars and below are drafted for Jon to review). The rules only, with no imports, so the
// tests run them directly. lib/review-autopost.ts reads the rows, runs these, and posts.
//
// A draft is posted ONLY when every one of these holds:
//   · the switch is on and not paused, and today's cap is not reached
//   · the stored rating (every channel stored out of 5; Booking's /10 is halved at sync) is at least minStars
//   · the reply has no lint flag but "long", and no style flag (lib/review-playbook lintReply / styleFlags)
//   · the REVIEW names no sensitive topic (below)
//   · the reply is under 130 words
//   · the draft has sat for holdMinutes, so Jon can stop it (it posts at the next review sync after that)
// Anything else stays a draft, and Jon is told once.

export type AutopostSettings = { on: boolean; minStars: number; holdMinutes: number; dailyCap: number; paused?: boolean; pausedBy?: string | null; pausedAt?: string | null }
export const AUTOPOST_DEFAULTS: AutopostSettings = { on: false, minStars: 3, holdMinutes: 60, dailyCap: 15, paused: false }
export const AUTOPOST_KEY = 'review_autopost'
export const AUTOPOST_LOG_KEY = 'review_autopost_log'
export const MAX_WORDS = 130

/** Sane numbers whatever is stored. The switch is on only when it is exactly true. */
export function cleanSettings(v: any): AutopostSettings {
  const n = (x: any, d: number, lo: number, hi: number) => { const k = Number(x); return Number.isFinite(k) ? Math.min(hi, Math.max(lo, k)) : d }
  const o = v && typeof v === 'object' ? v : {}
  return {
    on: o.on === true,
    minStars: n(o.minStars, AUTOPOST_DEFAULTS.minStars, 3, 5),     // never below 3: 2 and under always go to Jon
    holdMinutes: n(o.holdMinutes, AUTOPOST_DEFAULTS.holdMinutes, 15, 24 * 60),
    dailyCap: Math.floor(n(o.dailyCap, AUTOPOST_DEFAULTS.dailyCap, 0, 50)),
    paused: o.paused === true,
    pausedBy: o.pausedBy ? String(o.pausedBy) : null,
    pausedAt: o.pausedAt ? String(o.pausedAt) : null,
  }
}

// Topics a reply must never answer on its own, read from the GUEST'S review (public text and anything private).
export const SENSITIVE: [string, RegExp][] = [
  ['pests', /\b(bed ?bugs?|bedbugs?|bugs?|insects?|roach\w*|cockroach\w*|rats?|mice|mouse|rodents?|pests?|infest\w*|termites?|fleas?|lice|ants)\b/i],
  ['mold', /\b(mou?ld\w*|mildew\w*)\b/i],
  ['injury or safety', /\b(injur\w*|hurt|bleed\w*|hospital(?!it)\w*|ambulance|emergency room|ER visit|slipped|tripped and|burn(?:ed|t) (?:my|his|her|our)|electrocut\w*|unsafe|dangerous|hazard\w*|carbon monoxide|gas leak|caught fire|on fire|smoke alarm|fire alarm|broken glass|door (?:would ?n[o'’]t|did ?n[o'’]t|won[’']?t) lock|lock(?:ed)? out|flood\w*|sewage|gas smell)\b/i],
  ['discrimination', /\b(discriminat\w*|racis\w*|racial\w*|sexis\w*|homophob\w*|transphob\w*|bigot\w*|prejudic\w*|harass\w*|because (?:i am|i'm|we are|we're) (?:black|gay|muslim|jewish|asian|latin\w*|trans|disabled))\b/i],
  ['police', /\b(police|cops?|sheriff|911|arrest\w*|law enforcement)\b/i],
  ['theft', /\b(stol(?:e|en)|theft|thie(?:f|ves)|robb\w*|burglar\w*|broke in|break-in|missing (?:money|cash|jewel\w*|items?|belongings))\b/i],
  ['damage claim', /\b(damage (?:claim|deposit|charge)|charged (?:us|me) for|security deposit|claim (?:against|on) (?:us|me)|accus\w*)\b/i],
  ['dispute or legal', /\b(sue|suing|lawsuit|lawyer|attorney|legal action|small claims|chargeback|dispute\w*|report(?:ing|ed)? (?:you|this|them) to|better business bureau|BBB|scam\w*|fraud\w*)\b/i],
  ['camera or privacy', /\b(cameras?|hidden cam\w*|recording|recorded|spy\w*|surveillance|privacy|watching us|microphones?|ring doorbell)\b/i],
]

/** Every sensitive topic the guest's words touch. Empty when none. */
export function sensitiveTopics(...texts: (string | null | undefined)[]): string[] {
  const t = texts.map(x => String(x || '')).join('\n')
  if (!t.trim()) return []
  return SENSITIVE.filter(([, re]) => re.test(t)).map(([k]) => k)
}

export const wordCount = (t: string) => { const s = String(t || '').trim(); return s ? s.split(/\s+/).length : 0 }

export type ReplyFlagLite = { key: string; label: string; block: boolean }
export type AutopostInput = {
  rating: number | null | undefined
  channel?: string | null
  content?: string | null          // the review's public text
  privateText?: string | null      // anything private the guest wrote
  draft: string
  draftAt: string                  // when the draft was written
  lint: ReplyFlagLite[]            // lintReply(draft) — it already includes styleFlags
  style: ReplyFlagLite[]           // styleFlags(draft)
  codeHit?: boolean                // lib/eve/redact codeNearDigits(draft) || looksLikeDoorCode(draft)
  guestName?: string | null        // the reviewer's name as the channel gives it
}

/** A standalone run of 4 to 8 digits (a door code, a PIN, a phone fragment). Years like 2026 count too: safer held. */
export const hasDigitRun = (t: string) => /(?<![\d])\d{4,8}(?![\d])/.test(String(t || ''))

/** The guest's last name, when the channel gave one and the reply uses it. Only a word of 3+ letters counts. */
export function usesSurname(draft: string, guestName?: string | null): string | null {
  const parts = String(guestName || '').trim().split(/\s+/).filter(Boolean)
  if (parts.length < 2) return null
  const last = parts[parts.length - 1].replace(/[^A-Za-zÀ-ÿ'’-]/g, '')
  if (last.length < 3) return null
  const re = new RegExp('(^|[^A-Za-zÀ-ÿ])' + last.replace(/[-'’]/g, '.') + '($|[^A-Za-zÀ-ÿ])', 'i')
  return re.test(String(draft || '')) ? last : null
}
/** A distance or walking-time claim (PR 365 bans them unless the guest said it; Joy 12-21: one 5-star reply still
 *  posted "within walking distance"). Returns the phrase the reply uses that the guest's own review did not, or null. */
const DISTANCE: RegExp[] = [/\bwithin (?:a )?(?:short |easy )?walk(?:ing)? distance\b/i, /\bwalk(?:ing)? to\b/i, /\bsteps (?:away )?from\b/i, /\b(?:a )?(?:few |couple of |\d+ )?minutes? (?:away )?from\b/i, /\b(?:a )?(?:short |quick |\d+[- ]minute )walk (?:from|to|away)\b/i,
  /\bright next door\b|\bnext door\b/i, /\bclose by\b/i, /\b(?:a|one|two|\d+) blocks? (?:away )?from\b/i]
export function distanceClaim(draft: string, ...guestTexts: (string | null | undefined)[]): string | null {
  const g = guestTexts.map(t => String(t || '')).join(' \n ')
  for (const re of DISTANCE) {
    const m = String(draft || '').match(re)
    if (m && !re.test(g)) return m[0]
  }
  return null
}
export type AutopostVerdict =
  | { act: 'post' }
  | { act: 'wait'; reason: string }        // still inside the hold, or the switch/cap says not now: nothing to tell Jon
  | { act: 'hold'; reason: string }        // stays a draft for Jon

/** The decision for one draft. `postedToday` counts replies auto-posted since midnight ET. */
export function autopostVerdict(x: AutopostInput, s: AutopostSettings, now: number, postedToday: number): AutopostVerdict {
  const stars = Number(x.rating)
  // Jon's eyes first: these never post, whatever the switch says.
  if (x.rating == null || !Number.isFinite(stars)) return { act: 'hold', reason: 'no star rating' }
  if (stars < s.minStars) return { act: 'hold', reason: `${stars} stars, below ${s.minStars}: for Jon to review` }
  const topics = sensitiveTopics(x.content, x.privateText)
  if (topics.length) return { act: 'hold', reason: 'review mentions ' + topics.join(', ') }
  // Any lint flag holds except "long" (the word limit below covers length). Hospitality, 2026-12-10: naming the unit,
  // arguing and apologising under a top score are exactly what should not post unseen.
  const flags = (x.lint || []).filter(f => f.key !== 'long')
  if (flags.length) return { act: 'hold', reason: 'reply ' + Array.from(new Set(flags.map(f => f.label))).join('; ') }
  if ((x.style || []).length) return { act: 'hold', reason: 'reply wording: ' + x.style.map(f => f.label).join('; ') }
  // Never quote a code back in public (Security, 2026-12-10), and first names only (Hospitality rule).
  if (x.codeHit || hasDigitRun(x.draft)) return { act: 'hold', reason: 'reply contains a code or a run of digits' }
  const dist = distanceClaim(x.draft, x.content, x.privateText)
  if (dist) return { act: 'hold', reason: `reply claims a distance ("${dist}") the guest did not mention` }
  if (usesSurname(x.draft, x.guestName)) return { act: 'hold', reason: 'reply uses the guest\u2019s last name' }
  const w = wordCount(x.draft)
  if (!w) return { act: 'hold', reason: 'empty draft' }
  if (w >= MAX_WORDS) return { act: 'hold', reason: `reply is ${w} words (limit ${MAX_WORDS - 1})` }
  // Passes every check. Now only timing and the switch.
  if (!s.on) return { act: 'wait', reason: 'auto-post is off' }
  if (s.paused) return { act: 'wait', reason: 'auto-post is paused' }
  const at = Date.parse(x.draftAt)
  if (!Number.isFinite(at) || now - at < s.holdMinutes * 60_000) return { act: 'wait', reason: `holding ${s.holdMinutes} minutes` }
  if (postedToday >= s.dailyCap) return { act: 'wait', reason: `daily cap of ${s.dailyCap} reached` }
  return { act: 'post' }
}

/** A low rating (below minStars, or none): Jon hears about these even while auto-post is off, since nothing posts. */
export function isForJon(rating: any, s: AutopostSettings): boolean {
  const n = Number(rating)
  return rating == null || !Number.isFinite(n) || n < s.minStars
}

/** Midnight America/New_York today, as an ISO instant. */
export function startOfDayET(now: number): string {
  const d = new Date(now)
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
  // The ET offset at that moment (EST -5 / EDT -4)
  const tz = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' }).formatToParts(d).find(p => p.type === 'timeZoneName')?.value || 'GMT-5'
  const off = Number((tz.match(/GMT([+-]\d+)/) || [])[1] || -5)
  const sign = off < 0 ? '-' : '+'
  return new Date(`${ymd}T00:00:00${sign}${String(Math.abs(off)).padStart(2, '0')}:00`).toISOString()
}

export type AutopostLogEntry = { at: string; reviewId: string; action: 'posted' | 'held' | 'failed'; reason?: string; stars?: number | null; channel?: string | null }
/** Newest first, the last 50. */
export function pushLog(log: AutopostLogEntry[] | null | undefined, add: AutopostLogEntry[]): AutopostLogEntry[] {
  return [...add.slice().reverse(), ...(Array.isArray(log) ? log : [])].slice(0, 50)
}

/** A failed post the next run should simply try again: only refusals Guesty gives BEFORE it does anything, a rate
 *  limit (429) or our token refresh (503 before the call). A timeout or a Guesty 5xx is an UNKNOWN outcome (the reply
 *  may be live), so it is never retried on its own: it is held for a person to check the channel (Vic 12-11). */
export function retryable(out: { status: number; error?: string | null }): boolean {
  const e = String(out.error || '')
  const g = /^Guesty (\d{3})\b/.exec(e)
  if (g) return Number(g[1]) === 429
  return out.status === 503 && /token is refreshing/i.test(e)
}

/** A failure whose outcome we cannot know: Guesty timed out or answered 5xx after we sent the reply. */
export function unknownOutcome(out: { status: number; error?: string | null }): boolean {
  const g = /^Guesty (\d{3})\b/.exec(String(out.error || ''))
  if (g) return Number(g[1]) >= 500
  return out.status === 504
}

/** Prefixes autopost writes into review_drafts.held_reason when a post did not go through. */
export const POST_FAILED = 'post failed: '
export const POST_UNKNOWN = 'post unknown: '
/** A legal hold (Legal, 12-31): the review never gets an automatic reply. A person posts by hand if ever. */
export const LEGAL_HOLD = 'legal hold: '

// LEGAL HOLDS BY RESERVATION (Legal 12-31: a reply posted on its own while a hold was being asked for). The list is
// app_settings review_legal_holds = { codes: ["<confirmation code>", ...] }. Any review whose stay has one of these
// codes is held with LEGAL_HOLD and is never auto-posted. If the list or the stay lookup can't be read, autopost
// posts nothing that run (fails closed).
export const LEGAL_HOLDS_KEY = 'review_legal_holds'
export const MAX_LEGAL_HOLDS = 200
export function cleanLegalHolds(v: any): string[] {
  const raw = Array.isArray(v?.codes) ? v.codes : []
  const out: string[] = []
  for (const c of raw) {
    const t = String(c ?? '').trim()
    if (/^[A-Za-z0-9-]{6,24}$/.test(t) && !out.includes(t)) out.push(t)
    if (out.length >= MAX_LEGAL_HOLDS) break
  }
  return out
}
/** Is this stay's confirmation code on the legal-hold list? Exact match (codes are case-sensitive). */
export const onLegalHold = (code: string | null | undefined, codes: string[]) => !!code && codes.includes(String(code).trim())
/** The legal-hold verdict for one review (Vic 12-31: fail closed per review). With holds set, a review whose stay can't
 *  be matched to a code is 'unknown' and is skipped this run (no held_reason written). No holds set = always clear. */
export function legalVerdict(code: string | null | undefined, codes: string[]): 'held' | 'unknown' | 'clear' {
  if (!codes.length) return 'clear'
  const c = String(code ?? '').trim()
  if (!c) return 'unknown'
  return codes.includes(c) ? 'held' : 'clear'
}

/** Should autopost skip this draft because an earlier post attempt failed or may have gone through? A person clears
 *  held_reason (or posts it) to release it. Older rows held for a plain rate limit are released, since a 429 means
 *  Guesty did nothing. */
export function blockedByEarlierPost(heldReason: string | null | undefined): boolean {
  const h = String(heldReason || '')
  if (h.startsWith(LEGAL_HOLD)) return true
  if (h.startsWith(POST_UNKNOWN)) return true
  if (h.startsWith(POST_FAILED)) return !retryable({ status: 502, error: h.slice(POST_FAILED.length) })
  return false
}

/**
 * THE CHANNEL CLOSED THE REPLY WINDOW (2026-12-28). Vrbo re-sent two February reviews in December with
 * rawReview.isEligibleForResponse = false: no reply can be posted, so none is drafted or queued. Only an explicit
 * false closes it; a missing flag (Airbnb, Booking, older rows) means the channel did not say, and the post decides.
 * Pass the value of raw->rawReview->isEligibleForResponse.
 */
export function replyWindowClosed(eligible: unknown): boolean {
  return eligible === false || String(eligible).trim().toLowerCase() === 'false'
}
