// EVE LEARNS FROM THE REPLY THE TEAM ACTUALLY SENT (Jon, 2026-12-02: "I want her learning more than
// anything else"). The rules and the reasons are lib/eve/draft-grade-rules.ts.
//
// Rides the hourly outcome check (app/api/cron/slack-watch, right after checkOutcomes): every reply
// she drafted in the last 14 days that is not yet settled is graded against what a person on the
// team then sent in that thread, and the grade is written to her decision log (eve_agent_log
// outcome / outcome_note), the same place a task's outcome goes. Then, for at most LESSONS_PER_RUN
// replies that differed from her draft, the model is asked once for the durable rule behind the
// difference, and a rule is saved unconfirmed for a person to approve. The model call is the only
// cost; it is skipped when her memory rung is 0 (she is told to stop learning on her own).
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { brainCall } from './brain'
import { saveMemory, canonBuilding, buildingsNamedIn } from './memory'
import { agentAllowed } from './agent-mode'
import { gradeDraft, teaches, score, byWeek, cleanLesson, lessonUser, sameAs, addSeen, shouldPromote, LESSON_SYSTEM, SETTLED, type Msg, type Grade, type Score, type Seen } from './draft-grade-rules'

const LESSONS_PER_RUN = 4
export const DRAFT_LESSONS_KEY = 'eve_draft_lessons'
const str = (v: any) => (v == null ? '' : String(v))
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type DraftGradeRun = { checked: number; updated: number; byOutcome: Record<string, number>; lessons: { asked: number; saved: number; again: number; promoted: number; none: number; skipped?: string }; error?: string }

/** One more thread in which the team showed her this lesson. Confirms it when it has been shown often enough by enough people. */
/** Where a lesson learned by watching the team's replies comes from: a graded draft, or her nightly practice (lib/eve/practice.ts). */
export const WATCHED_FROM = ['draft-grade', 'practice']
export async function observed(id: string, s: Seen, at: string): Promise<'promoted' | 'noted' | 'no'> {
  const db = supabaseAdmin()
  try {
    const { data } = await db.from('eve_memory').select('id,evidence,weight').eq('id', id).maybeSingle()
    const ev = (data as any)?.evidence && typeof (data as any).evidence === 'object' ? { ...(data as any).evidence } : null
    // Only her own reading of replies is counted and promoted here. A row a person wrote or confirmed is left as it is.
    if (!ev || WATCHED_FROM.indexOf(String(ev.from)) < 0) return 'no'
    const seen = addSeen(ev.seen, s)
    const promote = ev.status === 'pending' && shouldPromote(seen)
    const next = { ...ev, seen, ...(promote ? { status: 'confirmed', verified_by: 'observed', verified_at: at, verified_note: 'The team showed this in ' + seen.length + ' threads.' } : {}) }
    const { error } = await db.from('eve_memory').update({ evidence: next, ...(promote ? { weight: Math.max(Number((data as any).weight) || 5, 6) } : {}), updated_at: at }).eq('id', id)
    return error ? 'no' : promote ? 'promoted' : 'noted'
  } catch { return 'no' }
}

/** The lessons she already holds from watching replies (drafts and practice), newest first, so the same rule seen again is counted, not rewritten. */
export async function heldLessons(limit = 40): Promise<{ id: string; text: string }[]> {
  try {
    const db = supabaseAdmin()
    const got = await Promise.all(WATCHED_FROM.map(from => db.from('eve_memory').select('id,text,updated_at').is('superseded_by', null).eq('source', 'eve').contains('evidence', { from }).order('updated_at', { ascending: false }).limit(limit)))
    const rows = got.reduce((a, r) => a.concat(((r.data as any[]) || [])), [] as any[])
    return rows.sort((a, b) => str(b.updated_at).localeCompare(str(a.updated_at))).slice(0, limit).map(m => ({ id: str(m.id), text: str(m.text) }))
  } catch { return [] }   // she learns without the list
}

export async function gradeDrafts(days = 14): Promise<DraftGradeRun> {
  const db = supabaseAdmin()
  const out: DraftGradeRun = { checked: 0, updated: 0, byOutcome: {}, lessons: { asked: 0, saved: 0, again: 0, promoted: 0, none: 0 } }
  try {
    const since = new Date(Date.now() - days * 86400_000).toISOString()
    const { data: logs, error } = await db.from('eve_agent_log').select('id,at,ref,outcome').gte('at', since).eq('action', 'guest_reply_draft').eq('allowed', true).eq('mode', 'act').order('at', { ascending: false }).limit(600)
    if (error) throw error
    const open = ((logs as any[]) || []).filter(r => UUID.test(str(r.ref)) && !SETTLED.has(str(r.outcome)))
    out.checked = open.length
    if (!open.length) return out
    const { data: acts } = await db.from('eve_actions').select('id,payload,created_at').in('id', open.map(r => str(r.ref)))
    const act = new Map<string, any>(((acts as any[]) || []).map(a => [str(a.id), a]))
    const convs = Array.from(new Set(((acts as any[]) || []).map(a => str(a.payload?.conversationId)).filter(Boolean)))
    // Every message in those threads since the window opened: the replies after each draft, and the
    // guest's message before it (for the lesson).
    const msgs = new Map<string, (Msg & { id: string })[]>()
    for (let i = 0; i < convs.length; i += 40) {
      const { data } = await db.from('guesty_messages').select('id,conversation_id,sender,sender_name,module,is_automated,body,sent_at').in('conversation_id', convs.slice(i, i + 40)).gte('sent_at', new Date(Date.now() - (days + 3) * 86400_000).toISOString()).order('sent_at', { ascending: true }).limit(4000)
      for (const m of ((data as any[]) || [])) { const a = msgs.get(str(m.conversation_id)) || []; a.push(m); msgs.set(str(m.conversation_id), a) }
    }
    const nowMs = Date.now(), at = new Date().toISOString()
    const toTeach: { logId: number; a: any; g: Grade; guestMsg: string }[] = []
    for (const r of open) {
      const a = act.get(str(r.ref))
      const draft = str(a?.payload?.draft), conv = str(a?.payload?.conversationId)
      if (!a || !draft || !conv) continue
      const thread = msgs.get(conv) || []
      const g = gradeDraft(draft, str(a.created_at), thread.filter(m => Date.parse(m.sent_at) > Date.parse(a.created_at)), nowMs)
      out.byOutcome[g.outcome] = (out.byOutcome[g.outcome] || 0) + 1
      if (g.outcome === str(r.outcome)) continue
      const { error: e2 } = await db.from('eve_agent_log').update({ outcome: g.outcome, outcome_at: at, outcome_note: g.note.slice(0, 300) }).eq('id', r.id)
      if (e2) continue
      out.updated++
      if (teaches(g)) {
        const before = thread.filter(m => str(m.sender).toLowerCase() === 'guest' && Date.parse(m.sent_at) <= Date.parse(a.created_at))
        toTeach.push({ logId: r.id, a, g, guestMsg: str(before[before.length - 1]?.body) })
      }
    }
    // THE LESSON, once per draft. What was already asked about is remembered, so a rerun never pays twice.
    if (toTeach.length) {
      const gate = await agentAllowed('memory_rule')
      if (gate.mode === 'observe') out.lessons.skipped = 'memory rung is 0: she is not learning on her own'
      else {
        const asked = (await getSettingFresh<Record<string, string>>(DRAFT_LESSONS_KEY, {})) || {}
        const cutoff = new Date(Date.now() - 45 * 86400_000).toISOString()
        const keep: Record<string, string> = {}
        for (const k of Object.keys(asked)) if (asked[k] > cutoff) keep[k] = asked[k]
        // What she already holds from watching replies, so the same rule seen again is counted, not rewritten.
        const known = await heldLessons()
        // One reply teaches once: three drafts in a thread answered by the same message are one lesson.
        const replyKey = (x: { a: any; g: Grade }) => 'reply:' + str(x.a.payload?.conversationId) + ':' + x.g.replyAt
        for (const t of toTeach.filter(x => !keep[str(x.a.id)])) {
          if (out.lessons.asked >= LESSONS_PER_RUN) break
          if (keep[replyKey(t)]) { keep[str(t.a.id)] = at; continue }
          const p = t.a.payload || {}
          const res = await brainCall(LESSON_SYSTEM, lessonUser(t.guestMsg, str(p.draft), t.g.reply, str(p.unit), str(p.channel), known.map(k => k.text)), 900, 'eve-brain').catch(() => null)
          out.lessons.asked++
          keep[str(t.a.id)] = at; keep[replyKey(t)] = at
          const seenNow: Seen = { conv: str(p.conversationId), by: t.g.by, at }
          const k = sameAs(res, known.length)
          if (k >= 0) {
            const o = await observed(known[k].id, seenNow, at)
            if (o === 'promoted') out.lessons.promoted++
            if (o !== 'no') { out.lessons.again++; continue }
          }
          const l = cleanLesson(res)
          if (!l) { out.lessons.none++; continue }
          const named = buildingsNamedIn(l.lesson)
          const scope = named.length === 1 && canonBuilding(named[0]) ? 'building:' + canonBuilding(named[0]) : 'portfolio'
          const m = await saveMemory({
            kind: 'rule', text: l.lesson, why: l.why || 'The team sent a different reply than her draft.', scope, weight: 5, source: 'eve', created_by: 'draft-grade',
            // UNCONFIRMED UNTIL A PERSON SAYS SO (lib/eve/memory-confirm.ts): it is her reading of one reply.
            evidence: { status: 'pending', from: 'draft-grade', action_id: str(t.a.id), conversation_id: str(p.conversationId), unit: str(p.unit), channel: str(p.channel), replied_by: t.g.by, sim: t.g.sim, seen: [seenNow],
              // Shown beside the lesson when a person checks it: who answered, when, and their words (long digit runs masked).
              speaker: t.g.by || null, said_at: at, quote: t.g.reply.replace(/\d{4,}/g, '\u2022\u2022\u2022\u2022').slice(0, 300), permalink: '/inbox/' + str(p.conversationId) },
          }).catch(() => ({ ok: false }))
          if (!m.ok) { out.lessons.none++; continue }
          // saveMemory folds a rule she already holds into the old row: that is the team showing it again.
          if ((m as any).deduped && (m as any).id) { const o = await observed(str((m as any).id), seenNow, at); if (o === 'promoted') out.lessons.promoted++; out.lessons.again++ }
          else { out.lessons.saved++; if ((m as any).id) known.unshift({ id: str((m as any).id), text: l.lesson }) }
        }
        await setSetting(DRAFT_LESSONS_KEY, keep, 'draft-grade')
      }
    }
    return out
  } catch (e: any) {
    return { ...out, error: str(e?.message || e).slice(0, 200) }
  }
}

/** How her drafts are landing: the last `days`, and week by week. For the Learning tab and for Eve herself. */
export async function draftScore(days = 56): Promise<{ since: string; all: Score; weeks: { week: string; score: Score }[]; error?: string }> {
  const since = new Date(Date.now() - days * 86400_000).toISOString()
  try {
    const { data, error } = await supabaseAdmin().from('eve_agent_log').select('at,outcome').gte('at', since).eq('action', 'guest_reply_draft').eq('allowed', true).eq('mode', 'act').order('at', { ascending: true }).limit(3000)
    if (error) throw error
    const rows = ((data as any[]) || []).map(r => ({ at: str(r.at), outcome: r.outcome as string | null }))
    return { since: since.slice(0, 10), all: score(rows), weeks: byWeek(rows) }
  } catch (e: any) {
    return { since: since.slice(0, 10), all: score([]), weeks: [], error: str(e?.message || e).slice(0, 160) }
  }
}

export type SelfLearning = {
  /** Lessons she drew from replies the team sent, in the window. */
  learned: number
  /** Of everything she holds from replies: confirmed in the window because the team showed it three times. */
  observed: number
  /** Everything she has learned on her own (replies, Slack, documents, her nightly pass) still waiting for a person to check. */
  waiting: number
  /** Her drafts graded in the window, and the same for the window before it. */
  drafts: Score; draftsBefore: Score
}
/**
 * WHAT SHE LEARNED WITHOUT BEING TAUGHT, for the Teaching Eve scorecard (Jon, 2026-12-02: "This will be
 * a KPI we measure, need to track how much we are training Eve"). The team's own teaching is counted by
 * lib/eve/learning-rules; this is the other half: what she picked up by watching, and whether her
 * drafts are landing better for it.
 */
export async function selfLearning(fromIso: string, toIso: string, prevIso: string): Promise<SelfLearning & { error?: string }> {
  const db = supabaseAdmin()
  const none: SelfLearning = { learned: 0, observed: 0, waiting: 0, drafts: score([]), draftsBefore: score([]) }
  try {
    const [l, o, w, d] = await Promise.all([
      db.from('eve_memory').select('id', { count: 'exact', head: true }).contains('evidence', { from: 'draft-grade' }).gte('created_at', fromIso).lt('created_at', toIso),
      db.from('eve_memory').select('id', { count: 'exact', head: true }).contains('evidence', { from: 'draft-grade', verified_by: 'observed' }).gte('updated_at', fromIso).lt('updated_at', toIso),
      db.from('eve_memory').select('id', { count: 'exact', head: true }).contains('evidence', { status: 'pending' }).is('superseded_by', null),
      db.from('eve_agent_log').select('at,outcome').gte('at', prevIso).lt('at', toIso).eq('action', 'guest_reply_draft').eq('allowed', true).eq('mode', 'act').limit(3000),
    ])
    const err = l.error || o.error || w.error || d.error
    if (err) throw err
    const rows = ((d.data as any[]) || []).map(r => ({ at: str(r.at), outcome: r.outcome as string | null }))
    return { learned: Number(l.count) || 0, observed: Number(o.count) || 0, waiting: Number(w.count) || 0, drafts: score(rows.filter(r => r.at >= fromIso)), draftsBefore: score(rows.filter(r => r.at < fromIso)) }
  } catch (e: any) {
    return { ...none, error: str(e?.message || e).slice(0, 160) }
  }
}
