// WHAT A KEY MAY READ, AND HOW FAST (Security, 2026-12-09, for Eric's app). Pure, no imports, so the
// plain-node tests load it.
//   · SCOPE. A key with a feature list reads only those /api/v1 feeds; 'money' adds the dollar fields
//     (still only when the key's owner may see dollars). A key with no list (null) keeps the original
//     rule, every feed (Jon, 2026-09-25), except the NAMED_ONLY ones (My Boards). An APP key must have a list.
//   · RATE. 60 calls a minute per key, per server instance, then 429 with Retry-After. A runaway loop
//     cannot pull the whole guest list.

export const KEY_FEATURES: { key: string; label: string }[] = [
  { key: 'listings', label: 'Listings' },
  { key: 'reservations', label: 'Reservations, arrivals and departures' },
  { key: 'schedule', label: 'Breezeway tasks' },
  { key: 'glitches', label: 'Guest issues' },
  { key: 'welcome-calls', label: 'Calls desk' },
  { key: 'reviews', label: 'Reviews' },
  { key: 'projects', label: 'Projects' },
  // Learning PR 2 (2026-12-10): read live team rules, and (only with this scope named on the key) propose one.
  { key: 'rules', label: 'Team rules (read, and propose for approval)' },
  // Garden Hotel / Botanica (Cloudbeds) feeds, /api/v1/garden/* (Jon 12-11 for Eric's DRR app). Never on a key by default.
  { key: 'garden', label: 'Garden Hotel and Botanica (Cloudbeds)' },
  // My Boards (Jon 12-11: "allow Eve to be able communicate"): read the owner's boards, add cards, notes, finish.
  { key: 'boards', label: 'My Boards (read, add cards and notes, finish)' },
  // Agent desk (Jon 12-17, his second Claude account): read desk tasks + feed, add tasks and notes. Owner's keys only.
  { key: 'desk', label: 'Agent desk (read tasks and feed, add tasks and notes)' },
  { key: 'money', label: 'Dollar amounts' },
  // Not a feed: lets an APP key write Customer Service briefs, suggestions and chat notes (/api/cs-review)
  { key: 'cs-review', label: 'Customer Service reviews (writes briefs and suggestions)' },
]
const KNOWN = new Set(KEY_FEATURES.map(f => f.key))

/** A feature list as stored: known keys only, no repeats. Not an array → null (no list). */
export function cleanFeatures(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null
  return Array.from(new Set(v.map(x => String(x || '').trim()).filter(x => KNOWN.has(x))))
}

/**
 * Feeds a key reaches only when they are NAMED on it: a key with no list ("every feed", 2026-09-25) predates them.
 * My Boards are private boards (Jon 12-11: a key acts as its owner, and writes cards), so no old key gets in by default.
 */
export const NAMED_ONLY = ['boards', 'desk']
/** May this key read this feed? `me` is always answerable. */
export function scopeAllows(features: string[] | null | undefined, feature: string): boolean {
  if (feature === 'me') return true
  if (features == null) return !NAMED_ONLY.includes(feature)
  return features.includes(feature)
}

/** Dollars: the owner's own right, and, for a key with a list, 'money' on it. */
export const scopeMoney = (features: string[] | null | undefined, ownerCanMoney: boolean) => ownerCanMoney && (features == null || features.includes('money'))

export const RATE_PER_MIN = 60
const hits = new Map<string, number[]>()
/** Count one call for this key. Returns 0 when allowed, else the seconds to wait. */
export function rateHit(keyId: string, now = Date.now(), limit = RATE_PER_MIN): number {
  const since = now - 60_000
  const list = (hits.get(keyId) || []).filter(t => t > since)
  if (list.length >= limit) { hits.set(keyId, list); return Math.max(1, Math.ceil((list[0] + 60_000 - now) / 1000)) }
  list.push(now); hits.set(keyId, list)
  if (hits.size > 5000) hits.forEach((v, k) => { if (!v.length || v[v.length - 1] <= since) hits.delete(k) })
  return 0
}
