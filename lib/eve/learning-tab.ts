import 'server-only'
// THE LEARNING TAB ON TODAY (Jon, 2026-11-30: "add Eve learning tab on Today page. This will be a KPI
// where the team will be required to teach Eve" · "CCS, Ops, Admin can teach Eve" · "she needs to learn,
// they can teach her, she asks questions").
//
// One place, three teams, ONE CARD AT A TIME (rebuilt 2026-11-30 after the audit: Jon, "the learning process
// is weird and doesn't feel intuitive enough"). A person is dealt cards, in this order:
//   HANDED TO THEM  a colleague tapped "Don't know" and picked their name
//   SHE ASKS        a question she raised that their team can answer
//   THE SOPs        a line read in a written company SOP: is that still how we work?
//   SHE HEARD       a rule or a decision overheard in one of their team's Slack rooms (never "X posts Y here")
// and under the cards one box to teach her a sentence. True / Not true / Don't know; the result is said
// back, a check can be undone the same day, and the last thing they taught shows what she did with it.
//
// THE COUNT IS READ, NOT KEPT. No new table and no ledger to drift: an answer is an eve_questions row
// with who answered it, a lesson is an eve_memory row a person created, a check is the verified_by /
// rejected_by stamp on an overheard row. So teaching her in the Eve chat counts the same as teaching
// her here. The rules (teams, the week, the routing, the tally) are lib/eve/learning-rules.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { isSuperadmin, type Access } from '@/lib/access'
import { getSetting, getSettingFresh, setSetting } from '@/lib/app-settings'
import { saveMemory, STAFF_MAX_WEIGHT } from './memory'
import { listQuestions, answerQuestion, dismissQuestion, questionTopic, passQuestion } from './questions'
import { listPending, approvePending, rejectPending, undoCheck, passPending, REPLY_WHERE, type PendingFact } from './memory-confirm'
import { teacherFor, identityOfAccess, teacherSource, type Teacher } from './teachers'
import {
  normLearning, teamOfRole, weekStartET, teamsOfTopic, teamOfRoom, dealFor, factWorth, isYesNo, tally, shortName, TEAM_LABEL, TEAMS,
  type LearnEvent, type LearnTeam, type Learner, type LearningCfg, type TeamRow, type DealCard,
} from './learning-rules'
import { isDocHousekeeping, tapsFirst } from './learning-rules'
import { recordsNote } from './sop-text'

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

/** One thing put in front of one person. Nothing here names who said it in a room: the room and the day are enough to check it. */
export type LearnCard = {
  key: string; id: string
  /** 'q' she asked a question · 'sop' a line read in a written SOP · 'heard' overheard in a Slack room. */
  type: 'q' | 'sop' | 'heard'
  text: string
  /** One line under it: why she asks, or where it came from. */
  note: string | null
  /** The words it was taken from, when they were kept. */
  quote: string | null
  /** What she has been working on instead, when the card disagrees with it. */
  other: string | null
  /** A question that takes Yes or No. */
  yesNo?: boolean
  /** The colleague who handed it over. */
  from: string | null
}
export type LearningTab = {
  ok: boolean; can: boolean; admin?: boolean; week?: string; target?: number
  me?: { name: string; team: LearnTeam | null; teamLabel: string; total: number; answers: number; lessons: number; checks: number; met: boolean }
  /** This person's own team, one line. Names are on Scorecards, not here. */
  team?: TeamRow | null
  cards?: LearnCard[]
  /** How many more are waiting for this person beyond the cards sent. */
  more?: number
  /** Colleagues a card can be handed to. */
  mates?: { email: string; name: string; team: LearnTeam }[]
  /** The last thing this person taught her, and what she has done with it since. */
  last?: { text: string; used: number; tested: 'pass' | 'fail' | null } | null
  /** Admins: page work that is not a card. */
  desk?: { playbook: boolean; overheard: number; sops: number } | null
}

const dayLabel = (iso: string | null | undefined): string => {
  const d = new Date(str(iso)); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : ''
}

/** The tab for one person. `light` = the count only (the number on the tab), no cards. */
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
    ok: true, can: true, admin: me.admin, week: wk.ymd, target: cfg.target,
    me: { name: me.name, team: me.team, teamLabel: me.team ? TEAM_LABEL[me.team] : 'Teacher', total: mine?.total || 0, answers: mine?.answers || 0, lessons: mine?.lessons || 0, checks: mine?.checks || 0, met: !!mine?.met },
  }
  if (opts.light) return base
  const board = tally(events, people, cfg.target)
  const [qs, pend, rooms, last] = await Promise.all([
    // Whole rows, not the slim ones: who a question belongs to is read from its evidence, and the slim
    // rows carry none, so every question used to land on "anyone".
    listQuestions('open', 40).catch(() => []),
    listPending(600).catch(() => ({ total: 0, shown: 0, groups: [] as any[], byOrigin: {} as Record<string, number> })),
    knownRooms(),
    lastTaught(me.email).catch(() => null),
  ])
  const nameOf = (email: string | null | undefined): string | null => {
    const e = lc(email); if (!e) return null
    return people.find(p => p.email === e)?.name || shortName('', e)
  }
  // A card handed to one person is theirs for a week; after that it is anyone's on the team again.
  const held = (to: any, at: any): string | null => (to && Date.now() - Date.parse(str(at)) < 7 * 864e5 ? str(to) : null)
  type Dealt = DealCard & { card: LearnCard }
  const pile: Dealt[] = []
  let playbook = false
  for (const q of (qs as any[])) {
    const ev = obj(q.evidence)
    const topic = questionTopic({ question: str(q.question), why: q.why, kind: q.kind, evidence: q.evidence })
    // The channel playbook's blanks are filled on the playbook page, cell by cell. Not a card.
    if (topic === 'ota') { playbook = true; continue }
    if (topic === 'tracked') continue
    // A QUESTION ABOUT THE DOCUMENT IS NOT A QUESTION ABOUT THE WORK (2026-12-07). The first card Jon was
    // dealt read "Where is the referenced 'SOP: HERE' document, which the text says should be moved into
    // this file?". Nobody on a shift can answer where a file is, and it teaches her nothing about how we
    // work. Those stay on the admin's memory page.
    if (isDocHousekeeping(str(q.question))) continue
    const id = str(q.id), passedTo = held(ev.handoff?.to, ev.handoff?.at)
    pile.push({
      id: 'q:' + id, type: 'q', teams: teamsOfTopic(topic), at: str(q.created_at), adminOnly: topic === 'contradiction',
      passedTo, skips: Array.isArray(ev.skips) ? ev.skips.map(str) : [],
      // A question raised while reading a document says which one: "the SOP" alone is not enough to answer it.
      card: { key: 'q:' + id, id, type: 'q', text: str(q.question), note: [ev.doc_title ? 'From reading ' + str(ev.doc_title).slice(0, 120) : '', q.why ? str(q.why) : ''].filter(Boolean).join(' · ') || null, quote: null, other: null, yesNo: isYesNo(str(q.question)), from: passedTo && lc(passedTo) === me.email ? nameOf(ev.handoff?.from) : null },
    })
  }
  let overheard = 0, sops = 0
  for (const g of (pend.groups || [])) for (const f of (g.items as PendingFact[] || [])) {
    // What she concluded on her own overnight is not something a person can check against what was said.
    // What she read in the team's own replies (the history study, her practice lessons) IS something a
    // person can check: it is how the team answers, and only the team can say whether it is the rule.
    // Until 2026-12-07 these were skipped with her overnight conclusions, so several hundred lines a week
    // were learned and nobody was ever asked about one.
    const fromTeamReply = f.origin === 'eve' && f.quote?.where === REPLY_WHERE
    if (f.origin !== 'slack' && f.origin !== 'doc' && !fromTeamReply) continue
    const passedTo = held(f.pass?.to, f.pass?.at)
    const from = passedTo && lc(passedTo) === me.email ? nameOf(f.pass?.from) : null
    if (f.origin === 'doc') {
      sops++
      const teams = (f.doc?.teams || []).filter((x: any) => TEAMS.includes(x)) as LearnTeam[]
      pile.push({
        id: 'f:' + f.id, type: 'sop', teams, at: f.created_at, passedTo, skips: f.pass?.skips || [],
        // When the line leans on a tool the records show is no longer where the work runs, say so beside it.
        card: { key: 'f:' + f.id, id: f.id, type: 'sop', text: f.text, note: [f.doc?.title || 'A written SOP', f.doc?.section].filter(Boolean).join(' · '), quote: null, other: f.disputes?.text ? str(f.disputes.text).replace(/^-?\s*\[[a-z]+\]\s*/i, '') : (f.records || recordsNote(f.text)), from },
      })
      continue
    }
    if (fromTeamReply) {
      const study = /study of the records/i.test(str(f.why))
      pile.push({
        id: 'f:' + f.id, type: 'heard', teams: ['ccs'], at: f.created_at, passedTo, skips: f.pass?.skips || [],
        // A line the records show the team answers two ways is the one most worth a person's minute.
        worth: f.records && /both ways|opposite|contradict/i.test(f.records) ? 4 : 3, fromReplies: true,
        card: { key: 'f:' + f.id, id: f.id, type: 'heard', text: f.text, note: [study ? 'She read this in the replies your team sent to guests' : 'She learned this when a reply the team sent differed from her practice answer', f.records || ''].filter(Boolean).join(' · '), quote: null, other: null, from },
      })
      continue
    }
    overheard++
    const room = f.quote?.channelId ? rooms[str(f.quote.channelId)] : null
    // A ROOM THE APP DOES NOT KNOW IS ADMIN'S TO CHECK. What was said in a private room (leadership, a
    // one-off channel) is not put in front of every team; a person is shown what was said in the rooms
    // their own team works in. Rows with no room at all are routed by their words.
    // What she learned from a reply the team sent to a guest is customer care's to check.
    const fromReply = f.quote?.where === REPLY_WHERE
    const team = fromReply ? 'ccs' : room ? room.team : f.quote?.channelId ? 'admin' : teamOfRoom(f.quote?.where, f.text)
    const said = f.quote?.at || f.created_at
    pile.push({
      id: 'f:' + f.id, type: 'heard', teams: team ? [team] : [], at: f.created_at, passedTo, skips: f.pass?.skips || [],
      worth: factWorth({ kind: f.kind, text: f.text, at: said }),
      card: { key: 'f:' + f.id, id: f.id, type: 'heard', text: f.text, note: [fromReply ? 'Learned from ' + REPLY_WHERE + (f.quote?.speaker ? ' (' + f.quote.speaker + ')' : '') + ', which differed from her draft' : 'Heard in ' + (room ? room.label : (str(f.quote?.where) || 'Slack')), dayLabel(said)].filter(Boolean).join(' · '), quote: f.quote?.text ? str(f.quote.text).slice(0, 220) : null, other: f.disputes?.text ? str(f.disputes.text).replace(/^-?\s*\[[a-z]+\]\s*/i, '') : (f.records || null), from },
    })
  }
  // A SITTING STARTS WITH TAPS. A question that needs a typed answer is one in five, never the opener.
  const all = tapsFirst(dealFor({ email: me.email, team: me.team, admin: me.admin }, pile, 500), c => c.card.type !== 'q' || !!c.card.yesNo || (!!c.passedTo && lc(c.passedTo) === me.email))
  return {
    ...base,
    team: me.team ? (board.teams.find(x => x.team === me.team) || null) : null,
    cards: all.slice(0, 15).map(x => x.card),
    more: Math.max(0, all.length - 15),
    mates: people.filter(p => p.email !== me.email).map(p => ({ email: p.email, name: p.name, team: p.team })).sort((a, b) => (a.team === me.team ? 0 : 1) - (b.team === me.team ? 0 : 1) || a.name.localeCompare(b.name)),
    last,
    desk: me.admin ? { playbook, overheard: Number(pend.byOrigin?.slack ?? overheard), sops: Number(pend.byOrigin?.doc ?? sops) } : null,
  }
}

/** The last thing this person taught her this month, how often she has used it, and whether she passed her check on it. */
async function lastTaught(email: string): Promise<LearningTab['last']> {
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 30 * 864e5).toISOString()
  const [made, checked] = await Promise.all([
    db.from('eve_memory').select('id,text,use_count,updated_at').eq('created_by', email).in('source', ['jon', 'staff']).is('superseded_by', null).gte('updated_at', since).order('updated_at', { ascending: false }).limit(1),
    db.from('eve_memory').select('id,text,use_count,updated_at').eq('evidence->>verified_by', email).is('superseded_by', null).gte('updated_at', since).order('updated_at', { ascending: false }).limit(1),
  ])
  const rows = ([] as any[]).concat((made.data || []) as any[], (checked.data || []) as any[]).sort((a, b) => str(b.updated_at).localeCompare(str(a.updated_at)))
  const m = rows[0]
  if (!m) return null
  let tested: 'pass' | 'fail' | null = null
  try {
    const { data } = await db.from('eve_probes').select('last_pass').eq('source_memory_id', m.id).not('last_pass', 'is', null).limit(1)
    const p = ((data || []) as any[])[0]
    if (p) tested = p.last_pass ? 'pass' : 'fail'
  } catch { /* shown without the check */ }
  return { text: str(m.text).slice(0, 220), used: Number(m.use_count) || 0, tested }
}

// ---- What a person can do there -----------------------------------------------------------------------

type Done = { ok: boolean; error?: string; note?: string }
const NOT: Done = { ok: false, error: 'Teaching Eve is open to Customer Care, Ops and Admin.' }

export async function learnAnswer(access: Who, id: string, answer: string): Promise<Done> {
  const me = await learnerOf(access)
  if (!me) return NOT
  const text = str(answer).trim()
  const yn = /^(yes|no)$/i.test(text)
  if (!yn && text.length < 3) return { ok: false, error: 'Write the answer.' }
  const r = await answerQuestion(id, yn ? text[0].toUpperCase() + text.slice(1).toLowerCase() : text, me.email, { yesNo: yn })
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
  if (t.length < 12 || t.split(/\s+/).length < 3) return { ok: false, error: 'Write a full sentence she can use.' }
  const who = teacherSource(me.teacher, 8, STAFF_MAX_WEIGHT)
  const r = await saveMemory({
    kind: 'rule', text: t.slice(0, 900),
    why: `Taught by ${me.name} (${me.team ? TEAM_LABEL[me.team] : 'teacher'}) on ${new Date().toISOString().slice(0, 10)} from the Learning tab on Today.`,
    scope: 'portfolio', weight: who.weight, maxWeight: who.maxWeight, source: who.source, confidence: 1, created_by: me.email,
    evidence: { train: 'teach', learn: 'tab', team: me.team, ...(who.source === 'staff' ? { teacher: me.teacher.label || me.name } : {}) },
  })
  if (!r.ok) return { ok: false, error: r.error }
  // She already holds it from a person: nothing new was taught, and the week's count does not move.
  if (r.deduped) return { ok: true, note: 'known' }
  // What she is taught she is later asked: the nightly check picks this up on its 1, 7, 30 and 90 day schedule.
  if (r.id) { try { const { probeForMemory } = await import('./learning-audit'); await probeForMemory(r.id, 'answered') } catch { /* saved either way */ } }
  return { ok: true }
}

/** "True" on a line from an SOP or something she overheard, optionally with the wording fixed first. */
export async function learnConfirm(access: Who, id: string, text?: string): Promise<Done> {
  const me = await learnerOf(access)
  if (!me) return NOT
  const r = await approvePending([id], { email: me.email, teacher: me.teacher }, { ...(text != null && str(text).trim() ? { text: str(text) } : {}), anyTeacher: true })
  if (!r.ok) return { ok: false, error: r.error }
  return r.approved ? { ok: true } : { ok: false, error: 'Somebody already checked that one.' }
}

/** "Not true". With `right`, what is true instead is taught in the same step (one count, not two). */
export async function learnReject(access: Who, id: string, right?: string): Promise<Done> {
  const me = await learnerOf(access)
  if (!me) return NOT
  const fix = str(right).trim()
  // The correction replaces the wrong line: it is the same row with the right words, confirmed.
  if (fix.length >= 12) return learnConfirm(access, id, fix)
  const r = await rejectPending([id], { email: me.email, teacher: me.teacher }, { anyTeacher: true })
  if (!r.ok) return { ok: false, error: r.error }
  return r.rejected ? { ok: true } : { ok: false, error: 'Somebody already checked that one.' }
}

/** Take back a True or a Not true, the same day, by the person who tapped it. */
export async function learnUndo(access: Who, id: string): Promise<Done> {
  const me = await learnerOf(access)
  if (!me) return NOT
  return undoCheck(id, me.email)
}

/** "Don't know": hand the card to a colleague on a teaching team, or step aside from it. Not counted. */
export async function learnPass(access: Who, kind: string, id: string, to?: string): Promise<Done> {
  const me = await learnerOf(access)
  if (!me) return NOT
  let target: string | null = null
  if (str(to).trim()) {
    const people = await roster(await learningCfg()).catch(() => [] as Learner[])
    target = people.find(p => p.email === lc(to) && p.email !== me.email)?.email || null
    if (!target) return { ok: false, error: 'That person is not on a teaching team.' }
  }
  return kind === 'q' ? passQuestion(id, me.email, target) : passPending(id, me.email, target)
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
