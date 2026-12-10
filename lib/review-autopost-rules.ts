// WHICH REVIEW REPLIES MAY GO OUT ON THEIR OWN (Jon via Hospitality, 2026-12-10: answer and post 3 to 5 star
// reviews automatically; 2 stars and below are drafted for Jon to review). The rules only, with no imports, so the
// tests run them directly. lib/review-autopost.ts reads the rows, runs these, and posts.
//
// A draft is posted ONLY when every one of these holds:
//   · the switch is on and not paused, and today's cap is not reached
//   · the stored rating (every channel stored out of 5; Booking's /10 is halved at sync) is at least minStars
//   · the reply has no blocking lint flag and no style flag (lib/review-playbook lintReply / styleFlags)
//   · the REVIEW names no sensitive topic (below)
//   · the reply is under 130 words
//   · the draft has sat for holdMinutes, so Jon can stop it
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
  ['pests', /\b(bed ?bugs?|bedbugs?|roach\w*|cockroach\w*|rats?|mice|mouse|rodents?|pests?|infest\w*|termites?|fleas?|lice|ants)\b/i],
  ['mold', /\b(mou?ld\w*|mildew\w*)\b/i],
  ['injury or safety', /\b(injur\w*|hurt|bleed\w*|hospital(?!it)\w*|ambulance|emergency room|ER visit|slipped|tripped and|burn(?:ed|t) (?:my|his|her|our)|electrocut\w*|unsafe|dangerous|hazard\w*|carbon monoxide|gas leak|caught fire|on fire|smoke alarm|broken glass)\b/i],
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
  const blocks = (x.lint || []).filter(f => f.block)
  if (blocks.length) return { act: 'hold', reason: 'reply ' + blocks.map(f => f.label).join('; ') }
  if ((x.style || []).length) return { act: 'hold', reason: 'reply wording: ' + x.style.map(f => f.label).join('; ') }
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
