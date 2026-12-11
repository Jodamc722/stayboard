// THE LEARNING PAGE'S DATA (Learning PR 2, Jon approved the plan 2026-12-10). /learning has three tabs:
//   Proposed    rules the trainer (nightly) or an agent thread proposed, waiting for a person, with the edits behind them
//   Live rules  confirmed rules, with who approved, when, how often an answer drew on them (hit_count), and Retire
//   Scoreboard  per agent and week: how much people edit (mean diff_ratio) and how often they approve as is
// Every decision goes through lib/eve/memory-confirm (approvePending / rejectPending / undoCheck), whose
// proposalBlocked applies lib/learning/rules approverFor. A reject with a reason is written back to the ledger
// (learning_events, agent 'trainer', action 'rejected') and the trainer never re-proposes that rule (it dedupes
// against rejected rows).
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { isSuperadmin, canReadAll, type Access } from '@/lib/access'
import { learnerOf, type LearnerMe } from '@/lib/eve/learning-tab'
import { approvePending, rejectPending, undoCheck } from '@/lib/eve/memory-confirm'
import { confirmedBy } from '@/lib/eve/house-rules'
import { SPECIALIST_BY_KEY } from '@/lib/eve/specialists'
import { logLearning } from './log'
import { verdictFor } from './trainer'
import { canDecide, isProposalFrom, isSnoozed, meanOf, SNOOZE_DAYS, type ApproverVerdict } from './rules'

const str = (v: any): string => (v == null ? '' : String(v))
const evOf = (r: any): Record<string, any> => (r?.evidence && typeof r.evidence === 'object' && !Array.isArray(r.evidence) ? r.evidence : {})
const RULE_KINDS = ['rule', 'correction', 'preference', 'decision']

export type Viewer = LearnerMe & { tier: string | null }
/** Who may open /learning: Jon and the named teachers. Others on a team see nothing here (they teach on Today). */
export async function viewerOf(access: Access): Promise<Viewer | null> {
  if (isSuperadmin(access.email)) {
    const me = await learnerOf(access).catch(() => null)
    return { ...(me || { email: str(access.email).toLowerCase(), name: 'Jon', team: 'admin', admin: true, teacher: { teacher: true, tier: 'jon', maxWeight: 10, label: 'Jon' } }), tier: 'jon' } as Viewer
  }
  const me = await learnerOf(access).catch(() => null)
  if (!me || !(me.teacher.tier === 'jon' || me.teacher.tier === 'named')) {
    // READ EVERYTHING (read_all): sees the board, decides nothing (canDecide is false for 'reader'; learningGate refuses its writes)
    if (canReadAll(access)) return { ...(me || { email: str(access.email).toLowerCase(), name: str(access.email), team: 'admin', admin: access.role === 'admin', teacher: { teacher: false, tier: null, maxWeight: 0, label: '' } }), tier: 'reader' } as Viewer
    return null
  }
  return { ...me, tier: me.teacher.tier }
}

export type Evidence = { id: string; at: string; action: string; proposed: string | null; final: string | null; by: string | null; diff: number | null }
export type Proposal = {
  id: string; text: string; why: string | null; scope: string; agent: string; feature: string; specialist: string | null; specialistLabel: string | null
  from: 'trainer' | 'agent-thread'; at: string; verdict: ApproverVerdict; canDecide: boolean; snoozedUntil: string | null; evidence: Evidence[]; people: string[]
}

const who = (e: string | null) => { const s = str(e); return s.includes('@') ? s.split('@')[0] : s || 'system' }

export async function listProposals(viewer: Viewer, opts: { snoozed?: boolean } = {}): Promise<{ proposals: Proposal[]; snoozed: number }> {
  const db = supabaseAdmin()
  const today = new Date().toISOString().slice(0, 10)
  const { data } = await db.from('eve_memory').select('id,text,why,scope,source,evidence,created_at,expires_on,superseded_by')
    .is('superseded_by', null).in('evidence->>from', ['trainer', 'agent-thread']).eq('evidence->>status', 'pending')
    .order('created_at', { ascending: false }).limit(300)
  const rows = ((data || []) as any[]).filter(r => !(r.expires_on && str(r.expires_on) < today))
  const now = Date.now()
  const shown = rows.filter(r => !!opts.snoozed === isSnoozed(evOf(r), now))
  const eventIds = Array.from(new Set(shown.flatMap(r => (Array.isArray(evOf(r).events) ? evOf(r).events : []).map(str)))).slice(0, 1000)
  const evMap = new Map<string, Evidence>()
  for (let i = 0; i < eventIds.length; i += 200) {
    const { data: evs } = await db.from('learning_events').select('id,at,action,proposed,final,by,diff_ratio').in('id', eventIds.slice(i, i + 200))
    for (const e of (evs || []) as any[]) evMap.set(str(e.id), { id: str(e.id), at: str(e.at), action: str(e.action), proposed: e.proposed ? str(e.proposed).slice(0, 600) : null, final: e.final ? str(e.final).slice(0, 600) : null, by: who(e.by), diff: e.diff_ratio == null ? null : Number(e.diff_ratio) })
  }
  const proposals = shown.map(r => {
    const ev = evOf(r)
    const specialist = str(ev.specialist) || null
    const verdict = verdictFor(str(r.text), specialist)
    if (str(ev.approver) === 'jon' && verdict.who !== 'jon') { verdict.risk = 'jon'; verdict.who = 'jon' }
    return {
      id: str(r.id), text: str(r.text), why: r.why ? str(r.why) : null, scope: str(r.scope) || 'portfolio', agent: str(ev.agent) || 'eve', feature: str(ev.feature) || '',
      specialist, specialistLabel: specialist && (SPECIALIST_BY_KEY as any)[specialist] ? str((SPECIALIST_BY_KEY as any)[specialist].label || specialist) : null,
      from: (str(ev.from) === 'agent-thread' ? 'agent-thread' : 'trainer') as Proposal['from'], at: str(r.created_at), verdict,
      canDecide: canDecide(verdict, { tier: viewer.tier, team: viewer.team }), snoozedUntil: ev.snoozed_until ? str(ev.snoozed_until) : null,
      evidence: (Array.isArray(ev.events) ? ev.events : []).map((id: any) => evMap.get(str(id))).filter(Boolean).slice(0, 12) as Evidence[],
      people: (Array.isArray(ev.people) ? ev.people : []).map(who),
    }
  })
  return { proposals, snoozed: rows.length - shown.length }
}

export type LiveRule = { id: string; text: string; scope: string; agent: string; specialist: string | null; source: string; approver: string | null; approvedAt: string | null; hits: number; uses: number; fromProposal: boolean; canRetire: boolean; retiredToday?: boolean }

/** Live rules: confirmed rows of a rule kind, newest first (3,000 at most). */
export async function listLiveRules(viewer: Viewer): Promise<LiveRule[]> {
  const db = supabaseAdmin()
  const today = new Date().toISOString().slice(0, 10)
  const out: LiveRule[] = []
  for (let from = 0; from < 3000; from += 1000) {
    const { data, error } = await db.from('eve_memory').select('id,text,scope,kind,source,evidence,status,created_by,updated_at,hit_count,use_count,expires_on')
      .is('superseded_by', null).in('kind', RULE_KINDS).order('updated_at', { ascending: false }).range(from, from + 999)
    if (error) break
    for (const r of (data || []) as any[]) {
      if (r.expires_on && str(r.expires_on) < today) continue
      if (/^(rejected|expired)$/i.test(str(r.status))) continue
      if (!confirmedBy(r)) continue
      const ev = evOf(r)
      const specialist = str(ev.specialist) || null
      const fromProposal = isProposalFrom(ev.from)
      const v = fromProposal ? verdictFor(str(r.text), specialist) : null
      out.push({
        id: str(r.id), text: str(r.text).slice(0, 600), scope: str(r.scope) || 'portfolio', agent: str(ev.agent) || (fromProposal ? 'agent' : 'house'), specialist,
        source: str(r.source), approver: ev.verified_by ? who(ev.verified_by) : (r.created_by ? who(r.created_by) : null), approvedAt: ev.verified_at ? str(ev.verified_at) : str(r.updated_at),
        hits: Number(r.hit_count) || 0, uses: Number(r.use_count) || 0, fromProposal,
        canRetire: viewer.tier === 'jon' || (!!v && canDecide(v, { tier: viewer.tier, team: viewer.team })) || (!fromProposal && viewer.tier === 'named' && str(r.source) !== 'jon'),
      })
    }
    if (!data || data.length < 1000) break
  }
  return out
}

/** Retire a live rule: out of every prompt from today. Undo the same day by the same person. Nothing is deleted. */
export async function retireRule(id: string, viewer: Viewer, undo = false): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin()
  const { data } = await db.from('eve_memory').select('id,text,source,evidence,expires_on,superseded_by').eq('id', id).maybeSingle()
  const r: any = data
  if (!r || r.superseded_by) return { ok: false, error: 'That rule is gone.' }
  const ev = evOf(r)
  const now = new Date().toISOString()
  if (undo) {
    if (!ev.retired_by || str(ev.retired_by).toLowerCase() !== viewer.email || Date.now() - Date.parse(str(ev.retired_at)) > 864e5) return { ok: false, error: 'Only the person who retired it can undo it, on the same day.' }
    const e: Record<string, any> = { ...ev }; delete e.retired_by; delete e.retired_at; delete e.retired_expires_on
    const { error } = await db.from('eve_memory').update({ expires_on: ev.retired_expires_on || null, evidence: e, updated_at: now }).eq('id', id)
    return error ? { ok: false, error: error.message.slice(0, 200) } : { ok: true }
  }
  const fromProposal = isProposalFrom(ev.from)
  const v = fromProposal ? verdictFor(str(r.text), str(ev.specialist) || null) : null
  const allowed = viewer.tier === 'jon' || (v ? canDecide(v, { tier: viewer.tier, team: viewer.team }) : (viewer.tier === 'named' && str(r.source) !== 'jon'))
  if (!allowed) return { ok: false, error: v?.who === 'jon' || str(r.source) === 'jon' ? 'Only Jon can retire this rule.' : 'Only Jon or a named teacher on this team can retire this rule.' }
  const gone = new Date(Date.now() - 864e5).toISOString().slice(0, 10)
  const { error } = await db.from('eve_memory').update({ expires_on: gone, evidence: { ...ev, retired_by: viewer.email, retired_at: now, retired_expires_on: r.expires_on || null }, updated_at: now }).eq('id', id)
  if (error) return { ok: false, error: error.message.slice(0, 200) }
  logLearning({ agent: 'trainer', feature: 'retire', ref: id, proposed: str(r.text), action: 'overridden', by: viewer.email, meta: { agent: str(ev.agent) || null } })
  return { ok: true }
}

export type Decision = { op: 'approve' | 'edit' | 'reject' | 'snooze' | 'unsnooze' | 'undo'; id: string; text?: string; reason?: string }

export async function decide(d: Decision, viewer: Viewer): Promise<{ ok: boolean; error?: string }> {
  const id = str(d.id)
  if (!id) return { ok: false, error: 'id required' }
  const approver = { email: viewer.email, teacher: viewer.teacher }
  const db = supabaseAdmin()
  const { data } = await db.from('eve_memory').select('id,text,evidence').eq('id', id).maybeSingle()
  const row: any = data
  if (!row) return { ok: false, error: 'not found' }
  const ev = evOf(row)
  const base = { agent: 'trainer', feature: 'proposal', ref: id, proposed: str(row.text), by: viewer.email, meta: { agent: str(ev.agent) || null, specialist: str(ev.specialist) || null } }
  if (d.op === 'undo') return undoCheck(id, viewer.email)
  if (!isProposalFrom(ev.from)) return { ok: false, error: 'Not a proposed rule. Decide it on Settings → Eve → Memory.' }
  if (d.op === 'approve' || d.op === 'edit') {
    const text = d.op === 'edit' ? str(d.text).trim() : undefined
    const res = await approvePending([id], approver, { team: viewer.team, ...(text != null ? { text } : {}) })
    if (!res.ok) return { ok: false, error: res.error }
    if (!res.approved) return { ok: false, error: 'You cannot approve this one (see who approves), or it was already decided.' }
    logLearning({ ...base, action: d.op === 'edit' && text !== str(row.text) ? 'edited' : 'approved', final: text ?? str(row.text) })
    return { ok: true }
  }
  if (d.op === 'reject') {
    const reason = str(d.reason).trim().slice(0, 400)
    if (reason.length < 3) return { ok: false, error: 'Say in a few words why, so the same rule is not proposed again.' }
    const res = await rejectPending([id], approver, { team: viewer.team, reason })
    if (!res.ok) return { ok: false, error: res.error }
    if (!res.rejected) return { ok: false, error: 'You cannot reject this one (see who approves), or it was already decided.' }
    logLearning({ ...base, action: 'rejected', final: null, outcome: reason })
    return { ok: true }
  }
  if (d.op === 'snooze' || d.op === 'unsnooze') {
    const v = verdictFor(str(row.text), str(ev.specialist) || null)
    if (!canDecide(v, { tier: viewer.tier, team: viewer.team })) return { ok: false, error: 'Only its approver can snooze it.' }
    const until = d.op === 'snooze' ? new Date(Date.now() + SNOOZE_DAYS * 864e5).toISOString() : null
    const e = { ...ev, snoozed_until: until, snoozed_by: d.op === 'snooze' ? viewer.email : null }
    const { error } = await db.from('eve_memory').update({ evidence: e }).eq('id', id).eq('evidence->>status', 'pending')
    return error ? { ok: false, error: error.message.slice(0, 200) } : { ok: true }
  }
  return { ok: false, error: 'unknown op' }
}

export type ScoreRow = { agent: string; weeks: { week: string; n: number; approved: number; edited: number; rejected: number; meanDiff: number | null; approvalPct: number | null }[] }

/** Per agent, the last 8 weeks (Monday UTC): approval rate (approved as is / decided) and mean diff_ratio of edits. */
export async function scoreboard(): Promise<{ rows: ScoreRow[]; since: string }> {
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 56 * 864e5)
  since.setUTCHours(0, 0, 0, 0)
  const evs: any[] = []
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await db.from('learning_events').select('agent,action,diff_ratio,at').gte('at', since.toISOString())
      .in('action', ['approved', 'edited', 'rejected', 'overridden']).neq('agent', 'trainer').order('at').range(from, from + 999)
    if (error) break
    evs.push(...((data || []) as any[]))
    if (!data || data.length < 1000) break
  }
  const weekOf = (iso: string) => { const d = new Date(iso); const day = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - day); return d.toISOString().slice(0, 10) }
  const by = new Map<string, Map<string, any[]>>()
  for (const e of evs) {
    const a = str(e.agent) || 'unknown', w = weekOf(str(e.at))
    const m = by.get(a) || new Map<string, any[]>(); by.set(a, m)
    const l = m.get(w) || []; l.push(e); m.set(w, l)
  }
  const rows: ScoreRow[] = Array.from(by.entries()).map(([agent, m]) => ({
    agent,
    weeks: Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([week, l]) => {
      const approved = l.filter(e => e.action === 'approved').length, edited = l.filter(e => e.action === 'edited').length
      const rejected = l.filter(e => e.action === 'rejected' || e.action === 'overridden').length
      return { week, n: l.length, approved, edited, rejected, meanDiff: meanOf(l.filter(e => e.action === 'edited').map(e => e.diff_ratio)), approvalPct: l.length ? Math.round(approved / l.length * 100) : null }
    }),
  })).sort((a, b) => b.weeks.reduce((s, w) => s + w.n, 0) - a.weeks.reduce((s, w) => s + w.n, 0))
  return { rows, since: since.toISOString() }
}
