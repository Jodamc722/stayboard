// EVE PRACTISES ON REAL CASES, PRIVATELY, EVERY NIGHT. The method and the reasons are
// lib/eve/practice-rules.ts; this file reads, calls the model and writes.
//
// One run: the guest messages the team answered in the window become cases; tonight's are picked
// (spread across topics, her weak ones first); for each she writes the reply she would have sent from
// the thread as it stood then (the same writer as her real drafts, lib/guest-reply-draft, reading the
// same house answers); a separate small call compares it with what the team sent; the result is
// written to eve_practice; and a difference that shows a durable rule becomes a lesson, held
// unconfirmed until the team has shown it often enough (lib/eve/draft-grade observed()).
//
// NOTHING HERE REACHES A GUEST, A TASK OR A SLACK ROOM. The only writes are eve_practice, her own
// unconfirmed memory, and the run receipt.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh } from '@/lib/app-settings'
import { plainText } from '@/lib/message-text'
import { draftGuestReply } from '@/lib/guest-reply-draft'
import { brainCall } from './brain'
import { saveMemory, canonBuilding, buildingsNamedIn } from './memory'
import { agentAllowed } from './agent-mode'
import { scrubStoredText } from './redact'
import { observed, heldLessons } from './draft-grade'
import { sameAs, cleanLesson, type Seen } from './draft-grade-rules'
import { casesIn, pickCases, JUDGE_SYSTEM, judgeUser, cleanVerdict, practiceScore, scoreByWeek, scoreByTopic, weakTopics, type PMsg, type PracticeCase, type PRow, type PScore, type TopicScore } from './practice-rules'
import type { SpecialistKey } from './specialists'

export const PRACTICE_KEY = 'eve_practice'
export type PracticeCfg = { on: boolean; perNight: number; lessonsPerNight: number }
export const DEFAULT_PRACTICE: PracticeCfg = { on: true, perNight: 36, lessonsPerNight: 10 }
export function normPractice(v: any): PracticeCfg {
  const n = (x: any, d: number, lo: number, hi: number) => { const k = Math.round(Number(x)); return Number.isFinite(k) ? Math.max(lo, Math.min(hi, k)) : d }
  return { on: v?.on !== false, perNight: n(v?.perNight, DEFAULT_PRACTICE.perNight, 0, 60), lessonsPerNight: n(v?.lessonsPerNight, DEFAULT_PRACTICE.lessonsPerNight, 0, 20) }
}

const str = (v: any) => (v == null ? '' : String(v))

/** How many more calls the tightest of these tasks may make this hour, less a small margin. null = could not tell (the run goes ahead and the brake still stands). */
export async function hourRoom(tasks: string[]): Promise<number | null> {
  try {
    const { spendNow } = await import('@/lib/ai-budget')
    const { hourLimit } = await import('@/lib/ai-budget-rules')
    const s = await spendNow(true)
    if (!s.budget.on) return null
    return Math.max(0, Math.min(...tasks.map(t => hourLimit(t, s.budget) - (s.hour[t] || 0))) - 2)
  } catch { return null }
}
const keep = (s: string, n: number) => scrubStoredText(str(s).replace(/\s+/g, ' ').trim()).slice(0, n)

export type PracticeRun = {
  ok: boolean; skipped?: string; error?: string
  found: number; picked: number; graded: number
  byOutcome: Record<string, number>
  lessons: { saved: number; again: number; promoted: number; skipped?: string }
  weakFirst: string[]
  /** Cases picked that produced no row, and why (her draft failed, the judge gave nothing, the write failed, the clock ran out). */
  dropped: Record<string, number>
  ms: number
}

/** Guest messages and the team's replies in the window, by thread. Read in pages: a busy day is over a thousand rows. */
async function threadsSince(sinceIso: string, untilIso: string): Promise<Map<string, PMsg[]>> {
  const db = supabaseAdmin()
  const by = new Map<string, PMsg[]>()
  for (let from = 0; from < 8000; from += 1000) {
    const { data, error } = await db.from('guesty_messages')
      .select('id,conversation_id,sender,sender_name,module,is_automated,body,sent_at')
      .gte('sent_at', sinceIso).lt('sent_at', untilIso)
      .order('sent_at', { ascending: true }).range(from, from + 999)
    if (error) throw error
    const rows = (data as any[]) || []
    for (const m of rows) { const k = str(m.conversation_id); if (!k) continue; const a = by.get(k) || []; a.push(m as PMsg); by.set(k, a) }
    if (rows.length < 1000) break
  }
  return by
}

async function recentRows(specialist: SpecialistKey, days: number): Promise<PRow[]> {
  try {
    const since = new Date(Date.now() - days * 86400_000).toISOString()
    const { data } = await supabaseAdmin().from('eve_practice').select('at,outcome,topic,missing').eq('specialist', specialist).gte('at', since).order('at', { ascending: true }).limit(4000)
    return ((data as any[]) || []).map(r => ({ at: str(r.at), outcome: str(r.outcome), topic: r.topic, missing: r.missing }))
  } catch { return [] }
}

/**
 * One practice session for Guest Care. `hours` is how far back to look for answered guest messages;
 * the last hour is left alone so a thread still in motion is not graded mid-conversation.
 */
export async function runGuestPractice(opts: { limit?: number; hours?: number; deadline?: number; force?: boolean } = {}): Promise<PracticeRun> {
  const t0 = Date.now()
  const out: PracticeRun = { ok: true, found: 0, picked: 0, graded: 0, byOutcome: {}, lessons: { saved: 0, again: 0, promoted: 0 }, weakFirst: [], dropped: {}, ms: 0 }
  const done = () => { out.ms = Date.now() - t0; return out }
  try {
    const cfg = normPractice(await getSettingFresh<any>(PRACTICE_KEY, null))
    if (!cfg.on && !opts.force) { out.skipped = 'practice is switched off'; return done() }
    let limit = Math.max(0, Math.min(60, opts.limit ?? cfg.perNight))
    if (!limit) { out.skipped = 'nothing to practise tonight (limit 0)'; return done() }
    // INSIDE THE HOURLY BRAKE, NEVER INTO IT (2026-12-03). Three practice rounds in one morning made 54
    // draft calls in an hour; the brake (lib/ai-budget-rules, 40 a task an hour) stopped the third
    // round case by case and rang the admins' bell as a runaway. A round now asks how much room the
    // hour has left and takes only that, or says plainly that it is waiting.
    const room = await hourRoom(['practice-draft', 'practice-judge'])
    if (room != null) {
      if (room < 3) { out.skipped = 'the hourly AI limit for practice is nearly used; the next round can run within the hour'; return done() }
      limit = Math.min(limit, room)
    }
    if (!process.env.ANTHROPIC_API_KEY) { out.skipped = 'AI is not configured'; return done() }
    const db = supabaseAdmin()
    const hours = Math.max(6, Math.min(96, opts.hours ?? 30))
    const until = new Date(Date.now() - 3600_000).toISOString()
    const since = new Date(Date.now() - hours * 3600_000).toISOString()

    const threads = await threadsSince(since, until)
    let all: PracticeCase[] = []
    threads.forEach(msgs => { all = all.concat(casesIn(msgs, plainText)) })
    out.found = all.length
    if (!all.length) { out.skipped = 'no answered guest messages in the window'; return done() }

    // Never the same case twice.
    const seen = new Set<string>()
    const refs = all.map(c => c.ref)
    for (let i = 0; i < refs.length; i += 200) {
      const { data, error } = await db.from('eve_practice').select('ref').eq('kind', 'guest_reply').in('ref', refs.slice(i, i + 200))
      if (error) throw new Error('eve_practice is not readable (run migration 184): ' + error.message)
      for (const r of ((data as any[]) || [])) seen.add(str(r.ref))
    }
    const weak = weakTopics(await recentRows('guest_care', 14))
    out.weakFirst = weak
    const picked = pickCases(all, limit, seen, weak)
    out.picked = picked.length
    if (!picked.length) { out.skipped = 'every answered message in the window has been practised already'; return done() }

    // Lessons are her memory: the same rung that governs any memory she writes on her own.
    const gate = await agentAllowed('memory_rule').catch(() => ({ mode: 'observe' } as any))
    const mayLearn = gate.mode !== 'observe'
    if (!mayLearn) out.lessons.skipped = 'memory rung is 0: she practises and is scored, but keeps no lessons on her own'
    const known = mayLearn ? await heldLessons() : []
    let lessonsLeft = cfg.lessonsPerNight
    const deadline = opts.deadline || (t0 + 240_000)

    // Set when the AI budget stops a draft: the rest of the round is not attempted.
    let stopped = ''
    const one = async (c: PracticeCase) => {
      const drop = (why: string) => { out.dropped[why] = (out.dropped[why] || 0) + 1 }
      if (Date.now() > deadline) return drop('out of time')
      // Her attempt, from the thread as it stood the moment before the team replied.
      const d = await draftGuestReply(c.conversationId, { before: c.replyAt, task: 'practice-draft' }).catch(() => ({ ok: false } as any))
      if (!d?.ok || !d.draft) { if (/paused|budget|cap\b/i.test(str(d?.error))) stopped = str(d?.error).slice(0, 160); return drop('no draft: ' + str(d?.error || 'the writer failed').slice(0, 60)) }
      const res = await brainCall(JUDGE_SYSTEM, judgeUser({ guestMsg: c.guestMsg, answer: d.draft, reply: c.reply, unit: str(d.unit), channel: str(d.channel), given: str(d.given) }, known.map(k => k.text)), 900, 'practice-judge').catch(() => null)
      const v = cleanVerdict(res)
      if (!v) return drop('the judge gave no verdict')
      const at = new Date().toISOString()
      const named = buildingsNamedIn(str(d.unit))
      const building = named.length && canonBuilding(named[0]) ? canonBuilding(named[0]) : null
      let lessonId: string | null = null
      if (v.durable && mayLearn && lessonsLeft > 0 && v.outcome !== 'skip') {
        const seenNow: Seen = { conv: c.conversationId, by: c.replyBy, at }
        const shaped = { durable: true, lesson: res.lesson, why: res.lesson_why, same_as: res.same_as }
        const k = sameAs(shaped, known.length)
        if (k >= 0) {
          const o = await observed(known[k].id, seenNow, at)
          if (o !== 'no') { out.lessons.again++; lessonId = known[k].id; if (o === 'promoted') out.lessons.promoted++ }
        } else {
          const l = cleanLesson(shaped)
          if (l) {
            lessonsLeft--
            const inLesson = buildingsNamedIn(l.lesson)
            const scope = inLesson.length === 1 && canonBuilding(inLesson[0]) ? 'building:' + canonBuilding(inLesson[0]) : 'portfolio'
            const m: any = await saveMemory({
              kind: 'rule', text: l.lesson, why: l.why || 'The team answered a guest differently than she would have.', scope, weight: 5, source: 'eve', created_by: 'practice',
              // UNCONFIRMED UNTIL A PERSON SAYS SO OR THE TEAM SHOWS IT AGAIN (lib/eve/draft-grade-rules shouldPromote).
              evidence: { status: 'pending', from: 'practice', conversation_id: c.conversationId, unit: str(d.unit), channel: str(d.channel), topic: c.topic, replied_by: c.replyBy, seen: [seenNow],
                speaker: c.replyBy || null, said_at: c.replyAt, quote: keep(c.reply, 300).replace(/\d{4,}/g, '••••'), permalink: '/inbox/' + c.conversationId },
            }).catch(() => ({ ok: false }))
            if (m?.ok && m.id) {
              lessonId = str(m.id)
              if (m.deduped) { const o = await observed(lessonId, seenNow, at); out.lessons.again++; if (o === 'promoted') out.lessons.promoted++ }
              else { out.lessons.saved++; known.unshift({ id: lessonId, text: l.lesson }) }
            }
          }
        }
      }
      const { error } = await db.from('eve_practice').insert({
        specialist: 'guest_care', kind: 'guest_reply', ref: c.ref, unit: str(d.unit).slice(0, 120) || null, building, channel: str(d.channel).slice(0, 40) || null, topic: c.topic,
        question: keep(c.guestMsg, 1200), answer: keep(d.draft, 1500), expected: keep(c.reply, 1500), expected_by: c.replyBy.slice(0, 80) || null, expected_at: c.replyAt,
        outcome: v.outcome, why: v.why || null, missing: v.missing, lesson_memory_id: lessonId, rules_used: Array.isArray(d.rulesUsed) ? d.rulesUsed.length : 0,
      })
      if (error) return drop('not written: ' + str(error.message).slice(0, 60))
      out.byOutcome[v.outcome] = (out.byOutcome[v.outcome] || 0) + 1
      if (v.outcome !== 'skip' && v.outcome !== 'grounded') out.graded++
    }
    // Three at a time: quick enough for a night's two dozen, gentle on the rate limit. Lessons are
    // written inside a case, so a batch can at worst save one more than the cap.
    for (let i = 0; i < picked.length; i += 3) {
      if (Date.now() > deadline) break
      if (stopped) { out.skipped = 'stopped early: ' + stopped; break }
      await Promise.all(picked.slice(i, i + 3).map(c => one(c).catch(() => undefined)))
    }
    return done()
  } catch (e: any) {
    out.ok = false; out.error = str(e?.message || e).slice(0, 240)
    return done()
  }
}

export type PracticeCaseRow = { id: string; at: string; unit: string | null; channel: string | null; topic: string; question: string; answer: string; expected: string; expectedBy: string | null; outcome: string; why: string | null; missing: string | null; rulesUsed: number; lesson: boolean }
export type PracticeReport = {
  days: number
  all: PScore
  last7: PScore
  prev7: PScore
  weeks: { week: string; score: PScore }[]
  topics: TopicScore[]
  lacked: Record<string, number>
  withRules: PScore
  withoutRules: PScore
  recent: PracticeCaseRow[]
  error?: string
}

/** How a specialist's practice is going. `examples` is how many recent cases to return in full (her misses first). */
export async function practiceReport(specialist: SpecialistKey, opts: { days?: number; examples?: number } = {}): Promise<PracticeReport> {
  const days = opts.days || 56
  const empty = practiceScore([])
  const base: PracticeReport = { days, all: empty, last7: empty, prev7: empty, weeks: [], topics: [], lacked: {}, withRules: empty, withoutRules: empty, recent: [] }
  try {
    const since = new Date(Date.now() - days * 86400_000).toISOString()
    const { data, error } = await supabaseAdmin().from('eve_practice')
      .select('id,at,unit,channel,topic,question,answer,expected,expected_by,outcome,why,missing,rules_used,lesson_memory_id')
      .eq('specialist', specialist).gte('at', since).order('at', { ascending: false }).limit(3000)
    if (error) throw error
    const rows = (data as any[]) || []
    const pr: PRow[] = rows.map(r => ({ at: str(r.at), outcome: str(r.outcome), topic: r.topic, missing: r.missing }))
    const now = Date.now()
    const within = (r: PRow, a: number, b: number) => { const t = now - Date.parse(r.at); return t >= a * 86400_000 && t < b * 86400_000 }
    const lacked: Record<string, number> = {}
    for (const r of pr) if ((r.outcome === 'close' || r.outcome === 'different') && r.missing && r.missing !== 'none') lacked[r.missing] = (lacked[r.missing] || 0) + 1
    const n = Math.max(0, Math.min(40, opts.examples ?? 12))
    const rank = (o: string) => (o === 'grounded' ? 0 : o === 'different' ? 1 : o === 'close' ? 2 : o === 'match' ? 3 : 4)
    const recent = rows.slice(0, 120).sort((a, b) => rank(str(a.outcome)) - rank(str(b.outcome)) || str(b.at).localeCompare(str(a.at))).slice(0, n).map(r => ({
      id: str(r.id), at: str(r.at), unit: r.unit || null, channel: r.channel || null, topic: str(r.topic) || 'other', question: str(r.question), answer: str(r.answer), expected: str(r.expected),
      expectedBy: r.expected_by || null, outcome: str(r.outcome), why: r.why || null, missing: r.missing || null, rulesUsed: Number(r.rules_used) || 0, lesson: !!r.lesson_memory_id,
    }))
    return {
      days, all: practiceScore(pr), last7: practiceScore(pr.filter(r => within(r, 0, 7))), prev7: practiceScore(pr.filter(r => within(r, 7, 14))),
      weeks: scoreByWeek(pr), topics: scoreByTopic(pr.filter(r => within(r, 0, 28))), lacked,
      withRules: practiceScore(rows.filter(r => Number(r.rules_used) > 0).map(r => ({ at: str(r.at), outcome: str(r.outcome), missing: r.missing }))),
      withoutRules: practiceScore(rows.filter(r => !(Number(r.rules_used) > 0)).map(r => ({ at: str(r.at), outcome: str(r.outcome), missing: r.missing }))),
      recent,
    }
  } catch (e: any) {
    return { ...base, error: str(e?.message || e).slice(0, 200) }
  }
}
