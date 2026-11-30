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

/** The Monday the teaching week starts on, in Eastern time: its date, and that midnight as an instant. */
export function weekStartET(now: Date = new Date()): { ymd: string; iso: string } {
  const parts: Record<string, string> = {}
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(now)) parts[p.type] = p.value
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday)
  const noon = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), 12)
  const mon = new Date(noon - ((dow + 6) % 7) * 86400000)
  const ymd = mon.toISOString().slice(0, 10)
  // Midnight Eastern is 04:00 or 05:00 UTC; ask the zone which, on that very day.
  const off = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' }).formatToParts(new Date(ymd + 'T12:00:00Z')).find(p => p.type === 'timeZoneName')?.value || 'GMT-5'
  const h = Math.abs(Number((/GMT([+-]\d+)/.exec(off) || ['', '-5'])[1])) || 5
  return { ymd, iso: `${ymd}T${String(h).padStart(2, '0')}:00:00.000Z` }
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

/** "Maria G." from a profile name, or the mailbox name when there is none. */
export function shortName(name: string | null | undefined, email: string): string {
  const n = String(name || '').trim()
  if (n) { const p = n.split(/\s+/); return p[0] + (p[1] ? ' ' + p[1][0].toUpperCase() + '.' : '') }
  // A mailbox name, tidied: no digits, and not the company's own name (guillermo.stayhospitality → Guillermo).
  const local = String(email || '').split('@')[0].replace(/[._+-]+/g, ' ').replace(/\d+/g, ' ').replace(/\b(stay\s*hospitality|stayhospitality)\b/gi, ' ').replace(/\s+/g, ' ').trim()
  return local ? local.replace(/\b\w/g, c => c.toUpperCase()) : 'Someone'
}
