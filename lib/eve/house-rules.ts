// THE HOUSE RULES — what she has been told or shown often enough to rely on, read by the work.
//
// The 2026-11-30 audit: "Guest reply drafts, watches and briefs never read memory." Her guest drafts
// were written from the thread and the booking's dates alone, so the right answer to "can we check in
// early?" or "how much is parking?" was something she could only defer ("a teammate will confirm"),
// however many times the team had shown her the answer. This is the one reader those surfaces share.
//
// WHAT COUNTS AS CONFIRMED. A line a person taught her (Jon, a teammate, a studied document) that is
// not waiting to be checked; a line a person confirmed; a line the team showed her often enough that
// it stands as "observed" (lib/eve/draft-grade-rules shouldPromote, lib/eve/corroborate.ts); and the
// "what we tell guests" lines of a records study (lib/eve/study.ts studyRecords). Never a line that
// is only overheard, only her own conclusion, or still waiting on Teach Eve.
//
// WHAT IS LEFT OUT, ALWAYS. Anything about one person; anything that reads as a code or a password
// (the scrubber changes it, so it is dropped rather than shown masked); anything expired, replaced or
// rejected. In a guest-facing draft, also anything about another channel than the guest's.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { isPendingMemory, words } from './memory'
import { isHuman } from './beliefs'
import { scrubStoredText } from './redact'
import { specialistOfLine, fitForGuestDraft, type SpecialistKey } from './specialists'
import { topicOf } from './practice-rules'

export type HouseRule = { id: string; text: string; kind: string; scope: string; weight: number; by: 'person' | 'observed' | 'records'; specialist: SpecialistKey | null; updatedAt: string
  /** The agent a proposed-then-approved rule was learned for (evidence.agent, Learning PR 2). null for everything else. */
  agent?: string | null }

const str = (v: any) => (v == null ? '' : String(v))
const RULE_KINDS = new Set(['rule', 'correction', 'preference', 'decision'])
const SECRET = /pass(?:word|code)|contrase[nñ]a|\bpin\b|login|credential/i

/** How a live row became something she relies on, or null when it has not. */
export function confirmedBy(r: { source?: any; evidence?: any; kind?: any }): HouseRule['by'] | null {
  const ev = r.evidence && typeof r.evidence === 'object' && !Array.isArray(r.evidence) ? r.evidence : {}
  if (isPendingMemory(r)) return null
  if (str(ev.verified_by) === 'observed') return 'observed'
  if (str(ev.from) === 'records') return str(r.kind) === 'rule' ? 'records' : null
  if (str(ev.status) === 'confirmed') return 'person'
  return isHuman(r.source) ? 'person' : null
}

let cache: { at: number; rows: HouseRule[] } | null = null
const TTL = 5 * 60_000

/** Every confirmed line, newest first. Cached for five minutes; `fresh` skips the cache. */
export async function allHouseRules(fresh = false): Promise<HouseRule[]> {
  if (!fresh && cache && Date.now() - cache.at < TTL) return cache.rows
  const today = new Date().toISOString().slice(0, 10)
  const out: HouseRule[] = []
  try {
    for (let from = 0; from < 3000; from += 1000) {
      const { data, error } = await supabaseAdmin().from('eve_memory')
        .select('id,kind,text,scope,weight,source,evidence,expires_on,status,updated_at')
        .is('superseded_by', null).in('kind', Array.from(RULE_KINDS))
        .order('updated_at', { ascending: false }).range(from, from + 999)
      if (error) throw error
      const rows = (data as any[]) || []
      for (const r of rows) {
        if (r.expires_on && str(r.expires_on) < today) continue
        if (/^(rejected|expired)$/i.test(str(r.status))) continue
        const by = confirmedBy(r)
        if (!by) continue
        const text = str(r.text).replace(/\s+/g, ' ').trim()
        const scope = str(r.scope) || 'portfolio'
        if (text.length < 12 || scope.startsWith('person:') || SECRET.test(text) || scrubStoredText(text) !== text) continue
        const ev = r.evidence && typeof r.evidence === 'object' && !Array.isArray(r.evidence) ? r.evidence : {}
        const learnedFor = ev.agent ? str(ev.agent) : null
        const sp = ev.specialist && /^[a-z_]+$/.test(str(ev.specialist)) ? str(ev.specialist) as SpecialistKey : null
        out.push({ id: str(r.id), text, kind: str(r.kind), scope, weight: Number(r.weight) || 0, by, specialist: sp || specialistOfLine(text), updatedAt: str(r.updated_at), agent: learnedFor })
      }
      if (rows.length < 1000) break
    }
  } catch { return cache ? cache.rows : [] }
  cache = { at: Date.now(), rows: out }
  return out
}

export type RuleAsk = {
  /** What is being answered: the guest's message, the question, the thread's last lines. */
  text: string
  specialist?: SpecialistKey | null
  /** Scopes in play (building:<Name>, unit:<id>, channel:<Name>). portfolio is always in. */
  scopes?: string[]
  cap?: number
  /** The lines will ride into a draft written for a guest: only what is fit for that (lib/eve/specialists fitForGuestDraft). */
  guestFacing?: boolean
  /** Ids already in front of her (her recalled memory), so nothing is said twice. */
  skip?: string[]
  /** Agents whose approved rules always apply here, whatever the words (Learning PR 2): a rule learned from edits to
   *  review drafts ("open with the guest's first name") shares no word with the next review, and still applies. */
  agents?: string[]
}

/** In scope: house-wide, or a building / unit / channel that is in play. */
function inScope(scope: string, scopes: Set<string>): boolean {
  if (!scope || scope === 'portfolio') return true
  return scopes.has(scope.toLowerCase())
}

/**
 * The confirmed lines that bear on this text, best first. A line must share a distinctive word with
 * the text (two ordinary ones, or one of six letters or more), or be scoped to the very building,
 * unit or channel in play AND share one. Rarity across the rule set decides the order, then weight.
 */
export function pickRules(rules: HouseRule[], ask: RuleAsk): HouseRule[] {
  const q = new Set(words(ask.text))
  if (!q.size && !(ask.agents || []).length) return []
  const scopes = new Set((ask.scopes || []).map(s => s.toLowerCase()))
  const skip = new Set(ask.skip || [])
  const pool = rules.filter(r => !skip.has(r.id) && inScope(r.scope, scopes) && (!ask.guestFacing || fitForGuestDraft(r.text, r.by)))
  const df = new Map<string, number>()
  const wordsOf = new Map<string, string[]>()
  for (const r of pool) { const w = Array.from(new Set(words(r.text))); wordsOf.set(r.id, w); for (const x of w) df.set(x, (df.get(x) || 0) + 1) }
  const N = pool.length || 1
  // THE SAME SUBJECT IN OTHER WORDS (2026-12-03). A guest who writes "could you do $1,400 for the
  // week?" shares no word with "the team does not discount on request", and she passed the request
  // to a teammate with the answer in her memory. A line about the subject the guest is asking about
  // (lib/eve/practice-rules topicOf) is in the running even when no word matches.
  const askTopic = ask.guestFacing ? topicOf(ask.text) : 'other'
  const scored: { r: HouseRule; s: number }[] = []
  // Rules learned for this agent apply whatever the words, but take at most half the cap (Trainer review,
  // 2026-12-10), heaviest then newest first, so they never push every relevant house rule out.
  const mine = new Set((ask.agents || []).map(a => a.toLowerCase()))
  const cap = Math.max(1, ask.cap || 8)
  const pinned = pool.filter(r => r.agent && mine.has(r.agent.toLowerCase()))
    .sort((a, b) => b.weight - a.weight || b.updatedAt.localeCompare(a.updatedAt)).slice(0, Math.max(1, Math.floor(cap / 2)))
  const pinnedIds = new Set(pinned.map(r => r.id))
  for (const r of pool) {
    if (pinnedIds.has(r.id)) continue
    const shared = (wordsOf.get(r.id) || []).filter(w => q.has(w))
    const sameTopic = askTopic !== 'other' && topicOf(r.text) === askTopic
    if (!shared.length && !sameTopic) continue
    const strong = shared.some(w => w.length >= 6)
    const scoped = r.scope !== 'portfolio'
    if (shared.length < 2 && !strong && !scoped && !sameTopic) continue
    let s = sameTopic ? 2.5 : 0
    for (const w of shared) s += Math.log((N + 1) / ((df.get(w) || 0) + 1)) + 1
    if (scoped) s *= 1.6
    if (ask.specialist && r.specialist === ask.specialist) s *= 1.25
    s *= 0.6 + Math.min(10, r.weight) / 20
    scored.push({ r, s })
  }
  return pinned.concat(scored.sort((a, b) => b.s - a.s || b.r.weight - a.r.weight).slice(0, cap - pinned.length).map(x => x.r))
}

export async function houseRulesFor(ask: RuleAsk): Promise<HouseRule[]> {
  return pickRules(await allHouseRules(), ask)
}

/** The block a guest draft is given. Empty when nothing confirmed bears on the thread. */
export function houseAnswersBlock(rules: HouseRule[]): string {
  if (!rules.length) return ''
  // WHAT IS KNOWN ABOUT THIS BUILDING GOES FIRST AND SAYS SO (2026-12-03). She held "extra towels are
  // $10 a pair at Botanica" and a general "the team delivers towels", and offered a Botanica guest free
  // towels: nothing in the list told her which line was about this guest's building.
  const here = rules.filter(r => r.scope !== 'portfolio'), general = rules.filter(r => r.scope === 'portfolio')
  const line = (r: HouseRule, tag: string) => '- ' + tag + r.text.slice(0, 320)
  return 'HOUSE ANSWERS (how this team answers; confirmed by a person or shown by the team repeatedly). These count as FACTS. Where one answers the guest, use it instead of saying we will check. A line marked [THIS BUILDING] is about the guest\'s own building or channel and wins over a general line:\n'
    + here.map(r => line(r, '[THIS BUILDING] ')).concat(general.map(r => line(r, ''))).join('\n')
}

/** The block an AI feature (review replies, listing copy, billing) is given (Learning PR 2). Empty when nothing applies. */
export function teamRulesBlock(rules: HouseRule[]): string {
  if (!rules.length) return ''
  return 'TEAM RULES (approved by a person on the team; follow each one where it applies, they override your defaults and any style habit):\n'
    + rules.map(r => '- ' + (r.scope !== 'portfolio' ? '[' + r.scope.replace(/^building:/, '') + '] ' : '') + r.text.slice(0, 320)).join('\n')
}

/** Touch use_count for what was put in front of her, so the learning audit can see it was loaded. Best effort. */
export async function noteRulesLoaded(ids: string[]): Promise<void> {
  if (!ids.length) return
  try { const { touchMemories } = await import('./memory'); await touchMemories(ids) } catch { /* telemetry only */ }
}

/** Counts for the team page: confirmed lines per specialist, by how they were confirmed. */
export function countBySpecialist(rules: HouseRule[]): Record<string, { person: number; observed: number; records: number; total: number }> {
  const out: Record<string, { person: number; observed: number; records: number; total: number }> = {}
  for (const r of rules) {
    const k = r.specialist || 'house'
    const c = out[k] || (out[k] = { person: 0, observed: 0, records: 0, total: 0 })
    c[r.by]++; c.total++
  }
  return out
}
