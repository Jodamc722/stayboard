import 'server-only'
// THE LEARNING TAB ON TODAY (Jon, 2026-11-30: "add Eve learning tab on Today page. This will be a KPI
// where the team will be required to teach Eve" · "CCS, Ops, Admin can teach Eve" · "she needs to learn,
// they can teach her, she asks questions").
//
// One place, three teams. What a person sees there:
//   SHE ASKS      the questions she has raised that their team can answer
//   SHE HEARD     things she overheard in Slack and nobody has checked — "is this right?"
//   TEACH         one sentence she should know
//   THE WEEK      how many each person has taught her against the weekly target, by team
//
// THE COUNT IS READ, NOT KEPT. No new table and no ledger to drift: an answer is an eve_questions row
// with who answered it, a lesson is an eve_memory row a person created, a check is the verified_by /
// rejected_by stamp on an overheard row. So teaching her in the Eve chat counts the same as teaching
// her here. The rules (teams, the week, the routing, the tally) are lib/eve/learning-rules.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { isSuperadmin, type Access } from '@/lib/access'
import { getSetting, getSettingFresh, setSetting } from '@/lib/app-settings'
import { saveMemory, STAFF_MAX_WEIGHT } from './memory'
import { listQuestions, answerQuestion, dismissQuestion, questionTopic } from './questions'
import { listPending, approvePending, rejectPending } from './memory-confirm'
import { teacherFor, identityOfAccess, teacherSource, type Teacher } from './teachers'
import {
  normLearning, teamOfRole, weekStartET, teamsOfTopic, teamOfRoom, pickFor, tally, shortName, TEAM_LABEL, TEAMS,
  type LearnEvent, type LearnTeam, type Learner, type LearningCfg, type TeamRow,
} from './learning-rules'

export const LEARNING_KEY = 'eve_learning'
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const lc = (v: any) => str(v).toLowerCase().trim()
const obj = (v: any): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})

export async function learningCfg(): Promise<LearningCfg> {
  return normLearning(await getSetting<any>(LEARNING_KEY, null).catch(() => null))
}

type Who = Pick<Access, 'email' | 'role' | 'accessRole' | 'allowed' | 'profile'>
export type LearnerMe = { email: string; name: string; team: LearnTeam | null; teacher: Teacher; admin: boolean }

/** Who this person is to the Learning tab: their team, and how much their word weighs. */
export async function learnerOf(access: Who, cfg?: LearningCfg): Promise<LearnerMe | null> {
  const email = lc(access.email)
  if (!access.allowed || !email) return null
  const c = cfg || await learningCfg()
  const admin = isSuperadmin(email) || access.role === 'admin'
  const team = admin ? 'admin' : teamOfRole(c, access.accessRole, access.role)
  const name = shortName(str(access.profile?.name), email)
  let teacher = await teacherFor(identityOfAccess(access)).catch(() => ({ teacher: false, tier: null, maxWeight: 0, label: '' } as Teacher))
  // On a team but not a named teacher: their word carries what a Customer Care agent's does (6).
  if (!teacher.teacher && team) teacher = { teacher: true, tier: 'ccs', maxWeight: STAFF_MAX_WEIGHT, label: name }
  if (!team && !teacher.teacher) return null
  return { email, name, team, teacher, admin }
}

/** Everyone the weekly target applies to: active Lighthouse logins whose role sits in one of the three teams. */
export async function roster(cfg: LearningCfg): Promise<Learner[]> {
  const { data } = await supabaseAdmin().from('app_users').select('email,role,status,access_role,profile').limit(500) // deliberate cap: one row per login, ~20 today
  const out: Learner[] = []
  for (const u of ((data || []) as any[])) {
    const email = lc(u.email)
    if (!email || lc(u.status) !== 'active' || isSuperadmin(email)) continue
    const team = lc(u.role) === 'admin' ? 'admin' : teamOfRole(cfg, u.access_role, u.role)
    if (team) out.push({ email, name: shortName(str(obj(u.profile).name), email), team })
  }
  return out
}

/** Every act of teaching since the week began, read from the rows it left. */
export async function eventsSince(iso: string): Promise<LearnEvent[]> {
  const db = supabaseAdmin()
  const [qa, made, conf, rej] = await Promise.all([
    db.from('eve_questions').select('answered_by,answered_at').eq('status', 'answered').gte('answered_at', iso).limit(2000),
    db.from('eve_memory').select('created_by,created_at,evidence').in('source', ['jon', 'staff']).gte('created_at', iso).limit(2000),
    db.from('eve_memory').select('evidence').gte('evidence->>verified_at', iso).limit(2000),
    db.from('eve_memory').select('evidence').gte('evidence->>rejected_at', iso).limit(2000),
  ])
  const out: LearnEvent[] = []
  for (const r of ((qa.data || []) as any[])) if (str(r.answered_by).includes('@')) out.push({ by: lc(r.answered_by), kind: 'answer', at: str(r.answered_at) })
  for (const r of ((made.data || []) as any[])) {
    const ev = obj(r.evidence)
    // An answer's memory is the answer, and a confirmed row is the check: neither is counted twice.
    if (!str(r.created_by).includes('@') || ev.question_id || ev.status === 'confirmed') continue
    out.push({ by: lc(r.created_by), kind: 'lesson', at: str(r.created_at) })
  }
  for (const r of ((conf.data || []) as any[])) { const ev = obj(r.evidence); if (str(ev.verified_by).includes('@')) out.push({ by: lc(ev.verified_by), kind: 'confirm', at: str(ev.verified_at) }) }
  for (const r of ((rej.data || []) as any[])) { const ev = obj(r.evidence); if (str(ev.rejected_by).includes('@')) out.push({ by: lc(ev.rejected_by), kind: 'reject', at: str(ev.rejected_at) }) }
  return out
}

/** The Slack rooms the app knows by purpose: a housekeeping or maintenance room is Ops's, the customer care rooms are Customer Care's. */
async function knownRooms(): Promise<Record<string, { label: string; team: LearnTeam | null }>> {
  const out: Record<string, { label: string; team: LearnTeam | null }> = {}
  try {
    const { getSlackRules, EVE_CHANNELS } = await import('@/lib/slack-rules')
    const rules = await getSlackRules()
    for (const g of (rules.groups || [])) {
      if (g.housekeeping) out[g.housekeeping] = { label: `${g.label} housekeeping`, team: 'ops' }
      if (g.maintenance) out[g.maintenance] = { label: `${g.label} maintenance`, team: 'ops' }
    }
    if (rules.opsChannel) out[rules.opsChannel] = { label: 'the ops room', team: 'ops' }
    if (EVE_CHANNELS.ccsJon) out[EVE_CHANNELS.ccsJon] = { label: '#vr-customercareteam', team: 'ccs' }
    if (EVE_CHANNELS.ccsBoard) out[EVE_CHANNELS.ccsBoard] = { label: '#vr-ccs-messageboard', team: 'ccs' }
    if (EVE_CHANNELS.leadership) out[EVE_CHANNELS.leadership] = { label: '#leadership', team: 'admin' }
  } catch { /* the words of the fact decide instead */ }
  return out
}

export type LearnQuestion = { id: string; question: string; why: string | null; teams: LearnTeam[]; at: string }
export type LearnFact = { id: string; text: string; where: string; speaker: string | null; said: string | null; quote: string | null; teams: LearnTeam[]; at: string }
export type LearningTab = {
  ok: boolean; can: boolean; canDismiss?: boolean; week?: string; target?: number
  me?: { name: string; team: LearnTeam | null; teamLabel: string; total: number; answers: number; lessons: number; checks: number; met: boolean }
  teams?: TeamRow[]
  board?: { name: string; team: LearnTeam; total: number; met: boolean; me: boolean }[]
  questions?: LearnQuestion[]; facts?: LearnFact[]
  waiting?: { questions: number; facts: number }
}

/** The tab for one person. `light` = the count only (the number on the tab), no lists. */
export async function learningTab(access: Who, opts: { light?: boolean } = {}): Promise<LearningTab> {
  const cfg = await learningCfg()
  const me = await learnerOf(access, cfg)
  if (!me) return { ok: true, can: false }
  const wk = weekStartET()
  const [people, events] = await Promise.all([roster(cfg).catch(() => [] as Learner[]), eventsSince(wk.iso).catch(() => [] as LearnEvent[])])
  // Someone with no app_users row (the owner) still sees their own count; they are not on the team board.
  const onRoster = people.some(p => p.email === me.email)
  const t = tally(events, onRoster || !me.team ? people : people.concat([{ email: me.email, name: me.name, team: me.team }]), cfg.target)
  const mine = t.people.find(p => p.email === me.email)
  const base: LearningTab = {
    ok: true, can: true, canDismiss: me.admin, week: wk.ymd, target: cfg.target,
    me: { name: me.name, team: me.team, teamLabel: me.team ? TEAM_LABEL[me.team] : 'Teacher', total: mine?.total || 0, answers: mine?.answers || 0, lessons: mine?.lessons || 0, checks: mine?.checks || 0, met: !!mine?.met },
  }
  if (opts.light) return base
  const board = tally(events, people, cfg.target)
  const [qs, pend, rooms] = await Promise.all([
    listQuestions('open', 40, { slim: true }).catch(() => []),
    listPending(600).catch(() => ({ total: 0, shown: 0, groups: [] as any[] })),
    knownRooms(),
  ])
  const questions: LearnQuestion[] = (qs as any[]).map(q => ({
    id: str(q.id), question: str(q.question), why: q.why ? str(q.why) : null,
    teams: teamsOfTopic(questionTopic({ question: str(q.question), why: q.why, kind: q.kind, evidence: q.evidence })), at: str(q.created_at),
  }))
  const facts: LearnFact[] = []
  for (const g of (pend.groups || [])) for (const f of (g.items || [])) {
    // What she concluded on her own overnight is not something a person heard said; only the rooms are asked about here.
    if (f.origin !== 'slack') continue
    const room = f.quote?.channelId ? rooms[str(f.quote.channelId)] : null
    // A ROOM THE APP DOES NOT KNOW IS ADMIN'S TO CHECK. What was said in a private room (leadership, a
    // one-off channel) is not put in front of every team; a person is shown what was said in the rooms
    // their own team works in. Rows with no room at all are routed by their words.
    const team = room ? room.team : f.quote?.channelId ? 'admin' : teamOfRoom(f.quote?.where, f.text)
    facts.push({ id: f.id, text: f.text, where: room ? room.label : (str(f.quote?.where) || 'Slack'), speaker: f.quote?.speaker || null, said: f.quote?.at || f.created_at || null, quote: f.quote?.text || null, teams: team ? [team] : [], at: f.created_at })
  }
  return {
    ...base,
    teams: board.teams,
    board: board.people.map(p => ({ name: p.name, team: p.team, total: p.total, met: p.met, me: p.email === me.email })),
    questions: pickFor(me.team, questions, 12),
    facts: pickFor(me.team, facts, 30),
    waiting: { questions: questions.length, facts: facts.length },
  }
}

// ---- What a person can do there -----------------------------------------------------------------------

type Done = { ok: boolean; error?: string }
const NOT: Done = { ok: false, error: 'Teaching Eve is open to Customer Care, Ops and Admin.' }

export async function learnAnswer(access: Who, id: string, answer: string): Promise<Done> {
  const me = await learnerOf(access)
  if (!me) return NOT
  if (str(answer).trim().length < 2) return { ok: false, error: 'Write the answer.' }
  const r = await answerQuestion(id, answer, me.email)
  return { ok: r.ok, error: r.error }
}

export async function learnDismiss(access: Who, id: string): Promise<Done> {
  const me = await learnerOf(access)
  if (!me) return NOT
  if (!me.admin) return { ok: false, error: 'Only an admin can remove a question for everyone.' }
  return dismissQuestion(id, me.email)
}

export async function learnTeach(access: Who, text: string): Promise<Done> {
  const me = await learnerOf(access)
  if (!me) return NOT
  const t = str(text).trim()
  if (t.length < 8) return { ok: false, error: 'Write a full sentence she can use.' }
  const who = teacherSource(me.teacher, 8, STAFF_MAX_WEIGHT)
  const r = await saveMemory({
    kind: 'rule', text: t.slice(0, 900),
    why: `Taught by ${me.name} (${me.team ? TEAM_LABEL[me.team] : 'teacher'}) on ${new Date().toISOString().slice(0, 10)} from the Learning tab on Today.`,
    scope: 'portfolio', weight: who.weight, maxWeight: who.maxWeight, source: who.source, confidence: 1, created_by: me.email,
    evidence: { train: 'teach', learn: 'tab', team: me.team, ...(who.source === 'staff' ? { teacher: me.teacher.label || me.name } : {}) },
  })
  // What she is taught she is later asked: the nightly check picks this up on its 1, 7, 30 and 90 day schedule.
  if (r.ok && r.id && !r.deduped) { try { const { probeForMemory } = await import('./learning-audit'); await probeForMemory(r.id, 'answered') } catch { /* saved either way */ } }
  return { ok: r.ok, error: r.error }
}

/** "That's right" on something she overheard, optionally with the wording fixed first. */
export async function learnConfirm(access: Who, id: string, text?: string): Promise<Done> {
  const me = await learnerOf(access)
  if (!me) return NOT
  const r = await approvePending([id], { email: me.email, teacher: me.teacher }, { ...(text != null && str(text).trim() ? { text: str(text) } : {}), anyTeacher: true })
  if (!r.ok) return { ok: false, error: r.error }
  return r.approved ? { ok: true } : { ok: false, error: 'Somebody already checked that one.' }
}

export async function learnReject(access: Who, id: string): Promise<Done> {
  const me = await learnerOf(access)
  if (!me) return NOT
  const r = await rejectPending([id], { email: me.email, teacher: me.teacher }, { anyTeacher: true })
  if (!r.ok) return { ok: false, error: r.error }
  return r.rejected ? { ok: true } : { ok: false, error: 'Somebody already checked that one.' }
}

// ---- The setting: the weekly target and which roles sit in which team (Settings, Eve, Voice) ----------

export type LearningSettings = {
  ok: boolean; value: LearningCfg; canEdit: boolean
  /** Every Lighthouse role, how many active people hold it, and the team it teaches for today (null = not counted). */
  roles: { key: string; label: string; people: number; team: LearnTeam | null; missing?: boolean }[]
  /** How many people the target applies to, a team. People with the old admin flag always count as Admin. */
  people: Record<LearnTeam, number>
}

export async function learningSettings(access: Who): Promise<LearningSettings> {
  const db = supabaseAdmin()
  const cfg = normLearning(await getSettingFresh<any>(LEARNING_KEY, null).catch(() => null))
  const [rolesQ, usersQ] = await Promise.all([
    db.from('app_roles').select('key,label,sort').order('sort', { ascending: true }),
    db.from('app_users').select('email,role,status,access_role').limit(500), // deliberate cap: one row per login
  ])
  const users = ((usersQ.data || []) as any[]).filter(u => lc(u.status) === 'active' && !isSuperadmin(lc(u.email)))
  const held: Record<string, number> = {}
  const people: Record<LearnTeam, number> = { ccs: 0, ops: 0, admin: 0 }
  for (const u of users) {
    const k = lc(u.access_role); if (k) held[k] = (held[k] || 0) + 1
    const team = lc(u.role) === 'admin' ? 'admin' : teamOfRole(cfg, u.access_role, u.role)
    if (team) people[team]++
  }
  const seen = new Set<string>()
  const roles: LearningSettings['roles'] = []
  for (const r of ((rolesQ.data || []) as any[])) {
    const key = lc(r.key); if (!key || seen.has(key)) continue
    seen.add(key); roles.push({ key, label: str(r.label) || key, people: held[key] || 0, team: teamOfRole(cfg, key) })
  }
  // A role named in the setting that no longer exists in Roles is still shown, so it can be taken out.
  for (const t of TEAMS) for (const key of cfg.roles[t]) if (!seen.has(key)) { seen.add(key); roles.push({ key, label: key, people: held[key] || 0, team: t, missing: true }) }
  return { ok: true, value: cfg, canEdit: isSuperadmin(lc(access.email)) || access.role === 'admin', roles, people }
}

/** Save the target and the teams. A role sits in one team at most; the first team that names it keeps it. */
export async function saveLearning(access: Who, value: any): Promise<{ ok: boolean; value?: LearningCfg; error?: string }> {
  if (!(isSuperadmin(lc(access.email)) || access.role === 'admin')) return { ok: false, error: 'Only an admin can change the teaching target and teams.' }
  const t = Math.round(Number(value?.target))
  if (!Number.isFinite(t) || t < 1 || t > 50) return { ok: false, error: 'The target is a number from 1 to 50 a week.' }
  const cfg = normLearning({ target: t, roles: { ccs: value?.roles?.ccs || [], ops: value?.roles?.ops || [], admin: value?.roles?.admin || [] } })
  const taken = new Set<string>()
  for (const team of TEAMS) cfg.roles[team] = cfg.roles[team].filter(k => (taken.has(k) ? false : (taken.add(k), true)))
  const r = await setSetting(LEARNING_KEY, cfg, lc(access.email))
  return r.ok ? { ok: true, value: cfg } : { ok: false, error: r.error || 'could not save' }
}
