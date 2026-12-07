// THE LEARNING TAB'S RULES, WITH NOTHING ELSE IN THE FILE (Jon, 2026-11-30: "add Eve learning tab on
// Today page. This will be a KPI where the team will be required to teach Eve" · "where CCS, Ops, Admin
// can teach Eve" · "she needs to learn, they can teach her, she asks questions").
//
// Three teams, one weekly target a person, and what counts as teaching:
//   answer   a question she raised, answered
//   lesson   a sentence someone taught her (the Teach box, or the Eve chat)
//   confirm  something she overheard in Slack, checked by a person and found right
//   reject   the same, found wrong — telling her she is wrong is teaching too
// This file imports nothing, so lib/__tests__/eve-learning.test.mjs proves the week, the routing and the
// count with plain values. lib/eve/learning-tab.ts reads the tables and calls these.

export type LearnTeam = 'ccs' | 'ops' | 'admin'
export const TEAMS: LearnTeam[] = ['ccs', 'ops', 'admin']
export const TEAM_LABEL: Record<LearnTeam, string> = { ccs: 'Customer Care', ops: 'Ops', admin: 'Admin' }

export type LearningCfg = { target: number; roles: Record<LearnTeam, string[]> }
export const DEFAULT_LEARNING: LearningCfg = {
  target: 5,
  roles: {
    ccs: ['cs', 'cs_manager', 'ccs'],
    ops: ['ops', 'maintenance', 'manager'],
    admin: ['admin', 'data', 'marketing_team', 'sales'],
  },
}
const lc = (v: any): string => String(v == null ? '' : v).toLowerCase().trim()
const roleList = (v: any, d: string[]): string[] => (Array.isArray(v) ? v.map(lc).filter(Boolean) : d.slice())

export function normLearning(v: any): LearningCfg {
  const o = v && typeof v === 'object' ? v : {}
  const r = o.roles && typeof o.roles === 'object' ? o.roles : {}
  const t = Math.round(Number(o.target))
  return {
    target: Number.isFinite(t) && t >= 1 && t <= 50 ? t : DEFAULT_LEARNING.target,
    roles: { ccs: roleList(r.ccs, DEFAULT_LEARNING.roles.ccs), ops: roleList(r.ops, DEFAULT_LEARNING.roles.ops), admin: roleList(r.admin, DEFAULT_LEARNING.roles.admin) },
  }
}

/** Which team a signed-in person teaches for. The legacy admin flag counts as Admin; no role, no team. */
export function teamOfRole(cfg: LearningCfg, accessRole: string | null | undefined, legacyRole?: string | null): LearnTeam | null {
  const r = lc(accessRole)
  if (r) for (const t of TEAMS) if (cfg.roles[t].includes(r)) return t
  return lc(legacyRole) === 'admin' ? 'admin' : null
}

/** Midnight Eastern on a date, as an instant. It is 04:00 or 05:00 UTC; the zone is asked which, on that very day. */
export function etMidnight(ymd: string): string {
  const off = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' }).formatToParts(new Date(ymd + 'T12:00:00Z')).find(p => p.type === 'timeZoneName')?.value || 'GMT-5'
  const h = Math.abs(Number((/GMT([+-]\d+)/.exec(off) || ['', '-5'])[1])) || 5
  return `${ymd}T${String(h).padStart(2, '0')}:00:00.000Z`
}
const dayPlus = (ymd: string, n: number): string => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)

/** The Monday the teaching week starts on, in Eastern time: its date, and that midnight as an instant. */
export function weekStartET(now: Date = new Date()): { ymd: string; iso: string } {
  const parts: Record<string, string> = {}
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)) parts[p.type] = p.value
  const w = weekOf(`${parts.year}-${parts.month}-${parts.day}`)
  return { ymd: w.ymd, iso: w.iso }
}

export type LearnWeek = { ymd: string; iso: string; endYmd: string; endIso: string; prevYmd: string; prevIso: string }
/** The teaching week (Monday to Sunday, Eastern) that holds a date, where it ends, and the week before it. */
export function weekOf(ymd: string): LearnWeek {
  const dow = new Date(ymd + 'T12:00:00Z').getUTCDay()
  const mon = dayPlus(ymd, -((dow + 6) % 7))
  const next = dayPlus(mon, 7), prev = dayPlus(mon, -7)
  return { ymd: mon, iso: etMidnight(mon), endYmd: dayPlus(mon, 6), endIso: etMidnight(next), prevYmd: prev, prevIso: etMidnight(prev) }
}
/** One Eastern day as two instants: its midnight and the next one. */
export function dayOf(ymd: string): { iso: string; endIso: string } {
  return { iso: etMidnight(ymd), endIso: etMidnight(dayPlus(ymd, 1)) }
}
/** The events that fall inside [from, to). */
export function eventsIn(events: LearnEvent[], fromIso: string, toIso: string): LearnEvent[] {
  const a = Date.parse(fromIso), b = Date.parse(toIso)
  return events.filter(e => { const t = Date.parse(e.at); return Number.isFinite(t) && t >= a && t < b })
}

// ---- Who a question or an overheard fact belongs to -------------------------------------------------

/** A question's topic (lib/eve/questions questionTopic) → the teams that can answer it. Empty = anyone. */
export function teamsOfTopic(topic: string): LearnTeam[] {
  if (topic === 'schedule') return ['ops']
  if (topic === 'guest') return ['ccs']
  if (topic === 'ota') return ['ccs', 'admin']
  return []
}

/** The team that would know whether something heard in a Slack room is right. null = anyone. */
export function teamOfRoom(room: string | null | undefined, text?: string | null): LearnTeam | null {
  const r = lc(room)
  if (/customer|care|ccs|guest|review|refund|front-?desk/.test(r)) return 'ccs'
  if (/housekeep|\bhk\b|maint|ops|clean|inspect|laundry|linen|field|vendor|lost/.test(r)) return 'ops'
  if (/admin|listing|owner|sales|marketing|account|billing|claims|onboard/.test(r)) return 'admin'
  const t = lc(text)
  if (/\b(refund|guest|review|airbnb|vrbo|booking\.com|check-?in|check-?out|early|late|deposit)\b/.test(t)) return 'ccs'
  if (/\b(clean|cleaner|housekeep|linen|laundry|maintenance|a\/c|ac unit|plumb|inspect|trash|supply|supplies|lock|battery)\b/.test(t)) return 'ops'
  if (/\b(owner|statement|invoice|listing|channel|price|pricing|contract|w-?9|payroll)\b/.test(t)) return 'admin'
  return null
}

export type Askable = { id: string; teams: LearnTeam[]; at: string }
/** What one person is shown: their team's first, then what anyone can answer, newest first; never another team's alone. Admin sees all. */
export function pickFor<T extends Askable>(team: LearnTeam | null, items: T[], limit: number, hidden: string[] = []): T[] {
  const hide = new Set(hidden)
  const rank = (x: T) => (team && x.teams.includes(team) ? 0 : !x.teams.length ? 1 : 2)
  return items
    .filter(x => !hide.has(x.id) && (team === 'admin' || !team || rank(x) < 2))
    .sort((a, b) => rank(a) - rank(b) || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, Math.max(0, limit))
}

// ---- The cards one person is dealt ----------------------------------------------------------------------

export type DealCard = {
  id: string; teams: LearnTeam[]; at: string
  /** 'q' a question she asked · 'sop' a line read in a written SOP · 'heard' something overheard in a Slack room. */
  type: 'q' | 'sop' | 'heard'
  /** Handed to this person by a colleague ("Don't know" → a name). */
  passedTo?: string | null
  /** People who stepped aside from it. They are not shown it again. */
  skips?: string[]
  /** How much it is worth a tap (factWorth). Overheard cards below 2 are never dealt. */
  worth?: number
  /** Admin only, whatever the team (a contradiction in what she was taught). */
  adminOnly?: boolean
  /** Read in the team's own replies to guests: dealt with the SOP lines, not after them. */
  fromReplies?: boolean
}

/**
 * The order one person is dealt cards in. First what a colleague handed them, then her own questions,
 * then the written SOPs, then what she overheard; inside each, their own team's before what anyone can
 * answer. Never: something they stepped aside from, another team's card nobody handed them, an overheard
 * line that only says who posts where, or (unless they are admin) a contradiction.
 */
export function dealFor<T extends DealCard>(me: { email: string; team: LearnTeam | null; admin?: boolean }, cards: T[], limit: number): T[] {
  const mine = lc(me.email)
  const admin = !!me.admin || me.team === 'admin'
  const handed = (c: T) => !!c.passedTo && lc(c.passedTo) === mine
  const teamRank = (c: T) => (me.team && c.teams.includes(me.team) ? 0 : !c.teams.length ? 1 : 2)
  // What she read in the team's own replies (fromReplies) sits with the written SOPs, not behind
  // all of them: with 300 SOP lines waiting it would never have been dealt (2026-12-07).
  const typeRank = (c: T) => (c.type === 'q' ? 0 : c.type === 'sop' || c.fromReplies ? 1 : 2)
  return cards
    .filter(c => !(c.skips || []).map(lc).includes(mine))
    .filter(c => handed(c) || ((admin || (!c.adminOnly && teamRank(c) < 2)) && !(c.type === 'heard' && (c.worth ?? 0) < 2)))
    // Handed to somebody else: theirs first. It comes back to everyone if they pass it on or step aside.
    .filter(c => handed(c) || !c.passedTo || admin)
    .sort((a, b) => (handed(a) ? 0 : 1) - (handed(b) ? 0 : 1) || typeRank(a) - typeRank(b) || teamRank(a) - teamRank(b) || (b.worth ?? 0) - (a.worth ?? 0) || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, Math.max(0, limit))
}

// ---- The count ----------------------------------------------------------------------------------------

export type LearnKind = 'answer' | 'lesson' | 'confirm' | 'reject'
export type LearnEvent = { by: string; kind: LearnKind; at: string }
export type Learner = { email: string; name: string; team: LearnTeam }
export type LearnerRow = Learner & { answers: number; lessons: number; checks: number; total: number; met: boolean }
export type TeamRow = { team: LearnTeam; label: string; people: number; met: number; taught: number; target: number }
export type Tally = { target: number; people: LearnerRow[]; teams: TeamRow[]; others: number }

/**
 * The week's count. Everyone on the roster has a row (a zero is the point of a KPI); teaching by
 * someone off the roster is counted in `others` so nothing is lost, but it is nobody's target.
 */
export function tally(events: LearnEvent[], roster: Learner[], target: number): Tally {
  const by = new Map<string, LearnerRow>()
  for (const p of roster) {
    const k = lc(p.email)
    if (k && !by.has(k)) by.set(k, { ...p, email: k, answers: 0, lessons: 0, checks: 0, total: 0, met: false })
  }
  let others = 0
  for (const e of events) {
    const row = by.get(lc(e.by))
    if (!row) { others++; continue }
    if (e.kind === 'answer') row.answers++
    else if (e.kind === 'lesson') row.lessons++
    else row.checks++
    row.total++
  }
  const people = Array.from(by.values())
  for (const p of people) p.met = p.total >= target
  people.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
  const teams = TEAMS.map(t => {
    const mine = people.filter(p => p.team === t)
    return { team: t, label: TEAM_LABEL[t], people: mine.length, met: mine.filter(p => p.met).length, taught: mine.reduce((a, p) => a + p.total, 0), target: mine.length * target }
  })
  return { target, people, teams, others }
}

/** "2 answers · 1 lesson · 3 checks": what a person's count is made of, zeros left out. */
export function partsText(r: { answers: number; lessons: number; checks: number }): string {
  const one = (n: number, w: string) => (n > 0 ? `${n} ${w}${n === 1 ? '' : 's'}` : '')
  return [one(r.answers, 'answer'), one(r.lessons, 'lesson'), one(r.checks, 'check')].filter(Boolean).join(' · ')
}

export type BoardLine = { rank: number | null; email: string; name: string; team: LearnTeam; total: number; other: number; parts: string }
/**
 * A leaderboard from a tally: most taught first, equal counts share a rank (1, 1, 3). `other` is the
 * same person's count in another period (the week before, or the week so far). With `zeros`, people
 * who taught nothing are still listed, unranked: on a weekly target a zero is the news. Without it
 * (one day) they are left out.
 */
export function boardLines(t: Tally, other: Record<string, number>, zeros: boolean): { ranked: BoardLine[]; unranked: BoardLine[] } {
  const line = (p: LearnerRow, rank: number | null): BoardLine => ({ rank, email: p.email, name: p.name, team: p.team, total: p.total, other: other[p.email] || 0, parts: partsText(p) })
  const ranked: BoardLine[] = []
  t.people.filter(p => p.total > 0).forEach((p, i) => {
    const prev = ranked[i - 1]
    ranked.push(line(p, prev && prev.total === p.total ? (prev.rank as number) : i + 1))
  })
  const unranked = zeros ? t.people.filter(p => p.total === 0).map(p => line(p, null)) : []
  return { ranked, unranked }
}

// ---- What is worth putting in front of a person ---------------------------------------------------------

const NARRATION = /^(?:the )?(?:[A-Z][\w.'’-]+ ){1,3}(?:posts?|posted|updates?|updated|reports?|reported|shares?|shared|tags?|tagged|sends?|sent|confirms?|confirmed|asks?|asked|announces?|announced|notif(?:ies|ied)|assigns?|assigned|coordinates?|handles?|manages?)\b|\b(?:in|to) (?:this|the) (?:channel|room|chat)\b|\bare (?:posted|reported|shared|announced) (?:in|to)\b/
/** A sentence that only describes who posts what where ("Karla posts the assignments in this channel"). Nobody learns from checking it. */
export function isNarration(text: string): boolean { return NARRATION.test(String(text || '').trim()) }

/**
 * How much a thing she overheard is worth a person's tap, highest first: a rule or a decision before an
 * observation, never a description of who posts where, and not something said months ago.
 */
export function factWorth(f: { kind?: string | null; text: string; at?: string | null }, now: number = Date.now()): number {
  const kind = lc(f.kind)
  let w = kind === 'rule' || kind === 'decision' || kind === 'correction' ? 3 : kind === 'preference' ? 2 : 1
  if (isNarration(f.text)) w -= 3
  const age = f.at ? (now - Date.parse(String(f.at))) / 86400000 : 0
  if (Number.isFinite(age) && age > 60) w -= 1
  return w
}

/** A question that takes Yes or No: it opens with a helping verb and is one sentence. */
export function isYesNo(question: string): boolean {
  const last = String(question || '').trim().split(/(?<=[.!?:”"])\s+/).pop() || ''
  return /^(?:should|shall|is|are|was|were|do|does|did|can|could|may|will|would|have|has)\b[^?]*\?$/i.test(last.trim())
}

/** "Maria G." from a profile name, or the mailbox name when there is none. */
export function shortName(name: string | null | undefined, email: string): string {
  const n = String(name || '').trim()
  if (n) { const p = n.split(/\s+/); return p[0] + (p[1] ? ' ' + p[1][0].toUpperCase() + '.' : '') }
  // A mailbox name, tidied: no digits, and not the company's own name (guillermo.stayhospitality → Guillermo).
  const local = String(email || '').split('@')[0].replace(/[._+-]+/g, ' ').replace(/\d+/g, ' ').replace(/\b(stay\s*hospitality|stayhospitality)\b/gi, ' ').replace(/\s+/g, ' ').trim()
  return local ? local.replace(/\b\w/g, c => c.toUpperCase()) : 'Someone'
}

// ---- What a sitting is made of (2026-12-07) -------------------------------------------------------------

/** A question about a document itself (where a file is, a broken link, a placeholder) and not about the work. */
export function isDocHousekeeping(q: string): boolean {
  const t = String(q || '')
  return /\b(sop|document|doc|file|link|page|section|appendix|template)s?\b[^?]{0,80}\b(here|referenced|linked|moved|missing|located|attached|placeholder)\b/i.test(t)
    || /\b(where is|where can i find|which (document|file|link))\b[^?]{0,60}\b(sop|document|file|link|appendix|template)\b/i.test(t)
    || /['"‘“](sop: here|here|tbd|xx|link)['"’”]/i.test(t) && /\b(document|file|sop|link)\b/i.test(t)
}

/** Keep the order, but put one typed question after every four taps and never first. */
export function tapsFirst<T>(cards: T[], isTap: (c: T) => boolean): T[] {
  const taps = cards.filter(isTap), typed = cards.filter(c => !isTap(c))
  if (!taps.length || !typed.length) return cards
  const out: T[] = []
  let ti = 0
  for (let i = 0; i < taps.length; i++) { out.push(taps[i]); if ((i + 1) % 4 === 0 && ti < typed.length) out.push(typed[ti++]) }
  return out.concat(typed.slice(ti))
}
