// THE LEARNING LEDGER'S RULES (Learning system PR 1, Jon approved 2026-12-10). Pure, no imports, so the tests
// run them directly. lib/learning/log.ts writes learning_events; lib/eve/memory*.ts use the memory-queue rules.

export const CLIP = 4000
/** Text for the ledger: trimmed and cut to 4000 characters. null stays null. */
export function clip(v: unknown, n = CLIP): string | null {
  if (v == null) return null
  const s = String(v).trim()
  return s ? s.slice(0, n) : null
}

const tokens = (s: string): string[] => String(s || '').toLowerCase().replace(/[^a-z0-9à-ÿ\s]/g, ' ').split(/\s+/).filter(Boolean)

/**
 * How much a person changed what the AI proposed: 0 = kept as is, 1 = fully rewritten. Word-level Levenshtein
 * distance over the longer text's word count. null when either side is missing (not a text edit).
 * Long texts are compared on their first 600 words, which keeps it cheap.
 */
export function diffRatio(proposed: unknown, final: unknown): number | null {
  if (proposed == null || final == null) return null
  const a = tokens(String(proposed)).slice(0, 600), b = tokens(String(final)).slice(0, 600)
  if (!a.length && !b.length) return 0
  if (!a.length || !b.length) return 1
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return Math.round((prev[b.length] / Math.max(a.length, b.length)) * 1000) / 1000
}

export const LEARNING_ACTIONS = ['approved', 'edited', 'rejected', 'overridden', 'outcome', 'error'] as const
export type LearningAction = typeof LEARNING_ACTIONS[number]
export const isLearningAction = (v: any): v is LearningAction => LEARNING_ACTIONS.includes(v)

/** What the agent desk route logs when a task changes (review approved / changes asked / moved to done). */
export function deskLearning(before: { review_state?: string | null; state?: string | null } | null, after: { review_state?: string | null; state?: string | null; review_note?: string | null }): { action: LearningAction; final?: string | null; outcome?: string } [] {
  const out: { action: LearningAction; final?: string | null; outcome?: string }[] = []
  const was = before || {}
  if (after.review_state === 'approved' && was.review_state !== 'approved') out.push({ action: 'approved' })
  if (after.review_state === 'changes' && was.review_state !== 'changes') out.push({ action: 'edited', final: after.review_note ?? null })
  if (after.state === 'done' && was.state !== 'done') out.push({ action: 'outcome', outcome: 'done' })
  return out
}

// ── Eve's memory queue ─────────────────────────────────────────────────────────────────────────────

export const FADE_DAYS = 30
const PERSON_SOURCES = ['jon', 'staff', 'doc', 'telegram']
/**
 * FADE-OUT: an unconfirmed row nobody's answer ever drew on (hit_count 0), older than 30 days. Never a row a
 * person or a document wrote, never a confirmed or rejected one. `pending` is lib/eve/memory isPendingMemory(row).
 */
export function fadeCandidate(r: { source?: any; hit_count?: any; created_at?: any; superseded_by?: any; expires_on?: any }, pending: boolean, now: number, today: string): boolean {
  if (!pending) return false
  if (PERSON_SOURCES.includes(String(r.source || ''))) return false
  if (r.superseded_by) return false
  if (r.expires_on && String(r.expires_on) < today) return false
  if (Number(r.hit_count || 0) !== 0) return false
  const at = Date.parse(String(r.created_at || ''))
  return Number.isFinite(at) && at < now - FADE_DAYS * 864e5
}

/** The origins with a daily cap on new rows, read from evidence.from. */
export const CAP_ORIGINS = ['study', 'outside', 'building-site', 'sleep', 'practice'] as const
export const CAP_DEFAULT = 25
/** Defaults per origin (Trainer review, 2026-12-10): outside, building-site and sleep rows are mostly generic, so 10. */
export const CAP_DEFAULTS: Record<string, number> = { study: 25, practice: 25, sleep: 10, outside: 10, 'building-site': 10 }
export function capFor(caps: any, origin: string): number {
  const v = caps && typeof caps === 'object' ? Number(caps[origin]) : NaN
  return Number.isFinite(v) && v >= 0 ? Math.floor(v) : (CAP_DEFAULTS[origin] ?? CAP_DEFAULT)
}
/** A number, a proper name (not the first word) or a date. NOT used by the cap any more (Trainer review: it passed
 * 79% of study rows and every outside row, so the cap barely bit); kept for tests and a possible later use. */
export function isSpecific(text: string): boolean {
  const t = String(text || '')
  if (/\d/.test(t)) return true
  if (/\b(january|february|march|april|june|july|august|september|october|november|december|jan|feb|apr|jun|jul|aug|sept?|oct|nov|dec)\b|\bmay \d|\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekends?|weekdays?)\b/i.test(t)) return true
  return /\b[A-Z][a-z]{2,}\b/.test(t.replace(/^\s*[A-Z]/, '').replace(/([.!?]\s+)[A-Z]/g, '$1x'))
}
/** A HARD cap: once an origin has reached today's cap, every further new row from it is dropped (and counted). */
export function capVerdict(origin: string | null | undefined, todayCount: number, caps: any): 'keep' | 'drop' {
  if (!origin || !(CAP_ORIGINS as readonly string[]).includes(origin)) return 'keep'
  return todayCount < capFor(caps, origin) ? 'keep' : 'drop'
}

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'what', 'when', 'where', 'which', 'have', 'has', 'are', 'was', 'were', 'you', 'your', 'her', 'she', 'about', 'should', 'would', 'could', 'from', 'into', 'they', 'them', 'there', 'their', 'been', 'being', 'not', 'can', 'will', 'why', 'how', 'who', 'all', 'any', 'our', 'out', 'get', 'got', 'more', 'less', 'than', 'over', 'under'])
export const memWords = (s: string): string[] => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w))
export function wordOverlap(a: string, b: string): number {
  const A = new Set(memWords(a)), B = new Set(memWords(b))
  if (!A.size || !B.size) return 0
  let inter = 0
  A.forEach(w => { if (B.has(w)) inter++ })
  return inter / (A.size + B.size - inter)
}
const nums = (s: string) => (String(s || '').match(/\d+(?:\.\d+)?/g) || []).sort().join(',')
const neg = (s: string) => /\b(never|not|no|don'?t|do not|avoid|stop|without|cannot|can'?t)\b/i.test(String(s || ''))

export const GROUP_OVERLAP = 0.6
/** Two pending rows that one approve or reject can settle together: same scope, high word overlap, same numbers, same polarity. */
export function sameGroup(a: { scope: string; text: string }, b: { scope: string; text: string }): boolean {
  return String(a.scope) === String(b.scope) && wordOverlap(a.text, b.text) >= GROUP_OVERLAP && nums(a.text) === nums(b.text) && neg(a.text) === neg(b.text)
}
/** Greedy clusters in list order: each row joins the first cluster whose lead it matches. Returns lead index -> member indexes. */
export function clusterRows<T extends { scope: string; text: string }>(rows: T[]): number[][] {
  const out: number[][] = []
  for (let i = 0; i < rows.length; i++) {
    const hit = out.find(g => sameGroup(rows[g[0]], rows[i]))
    if (hit) hit.push(i); else out.push([i])
  }
  return out
}

/** Midnight UTC today, as the "today" for the daily caps. */
export const dayStartUTC = (now: number) => new Date(now).toISOString().slice(0, 10) + 'T00:00:00.000Z'
