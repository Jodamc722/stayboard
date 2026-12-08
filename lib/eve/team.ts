// HER TEAM — one page of where each specialist stands (lib/eve/specialists.ts): its stage, its
// practice score against the team, what it holds and what waits, what it learned lately, where it is
// weakest, and where the team's own replies disagree with what is written down.
//
// Everything here is read from what already exists: eve_practice (lib/eve/practice.ts), her memory
// (lib/eve/house-rules.ts, lib/eve/corroborate.ts), her test questions (eve_probes), the scheduler's
// shadow score (lib/eve/scheduler-shadow.ts) and the chat log. The only thing this file writes is the
// stage and the owner of a specialist, and only when an admin says so.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh, setSetting } from '@/lib/app-settings'
import { isPendingMemory } from './memory'
import { allHouseRules, countBySpecialist } from './house-rules'
import { practiceReport, normPractice, PRACTICE_KEY, type PracticeReport, type PracticeCfg } from './practice'
import { corroborateReport, type CorroborateReport } from './corroborate'
import { deepStudyReport, type StudyReport } from './deep-study'
import { outsideReport, type OutsideReport } from './outside-study'
import { appStudyReport } from './app-study'
import type { AppStudy } from './app-study-rules'
import { practiceScore, TOPIC_LABEL, MIN_TOPIC_N } from './practice-rules'
import { SPECIALISTS, HEADS, SPECIALIST_KEYS, STAGES, STAGE_LABEL, STAGE_MEANS, READY, normSpecialistCfg, readiness, specialistOfLine, isSpecialistKey, type SpecialistKey, type Stage, type SpecialistCfg } from './specialists'
import { TEAM_LABEL } from './learning-rules'

export const SPECIALISTS_KEY = 'eve_specialists'
const str = (v: any) => (v == null ? '' : String(v))

export type TeamMember = {
  key: SpecialistKey; head: string; label: string; owns: string; number: string; never: string[]
  team: string; owner: { email: string; name: string } | null
  stage: Stage; stageLabel: string; stageMeans: string
  ready: { next: string | null; ready: boolean; line: string }
  practiceHow: string | null
  /** Graded practice in the readiness window, and the two weeks side by side. null when this work has no practice yet. */
  practice: { window: ReturnType<typeof practiceScore>; last7: ReturnType<typeof practiceScore>; prev7: ReturnType<typeof practiceScore>; weeks: { week: string; rate: number | null; graded: number }[] } | null
  rules: { person: number; observed: number; records: number; total: number }
  waiting: number
  tests: { asked: number; passed: number; rate: number | null }
  asked7: number
  /** Answers graded well done / bad job, the last seven days (a thumb in the app or an emoji in Slack). */
  grades7: { up: number; down: number }
  /** One line each: what she is working on, weakest first. */
  working: string[]
}
export type TeamSnapshot = {
  ok: boolean; error?: string
  at: string
  members: TeamMember[]
  heads: { key: string; label: string; owns: string }[]
  house: { rules: number; observed: number; waiting: number; waitingAll: number }
  guest: PracticeReport | null
  records: CorroborateReport
  study: StudyReport | null
  outside: OutsideReport | null
  app: AppStudy | null
  cfg: PracticeCfg
  runs: { practice: { at: string; ok: boolean; graded: number; note: string } | null; corroborate: { at: string; ok: boolean; checked: number; note: string } | null }
  cost7: number | null
  ready: typeof READY
}

async function cfgNow(): Promise<SpecialistCfg> { return normSpecialistCfg(await getSettingFresh<any>(SPECIALISTS_KEY, null)) }

async function lastRun(name: string): Promise<any | null> {
  try {
    const { data } = await supabaseAdmin().from('automation_runs').select('ran_at,ok,item_count,detail,error').eq('name', name).order('ran_at', { ascending: false }).limit(1).maybeSingle()
    return data || null
  } catch { return null }
}

export async function teamSnapshot(): Promise<TeamSnapshot> {
  const db = supabaseAdmin()
  const at = new Date().toISOString()
  const today = at.slice(0, 10)
  const safe = async <T,>(p: PromiseLike<T> | Promise<T>, fb: T): Promise<T> => { try { return await p } catch { return fb } }
  try {
    const [cfg, rules, guest, records, study, pcfgRaw, pRun, cRun, outside, app] = await Promise.all([
      cfgNow(), allHouseRules(true), practiceReport('guest_care', { examples: 14 }), corroborateReport(30), safe(deepStudyReport(), null as StudyReport | null),
      safe(getSettingFresh<any>(PRACTICE_KEY, null), null), lastRun('eve-practice'), lastRun('eve-corroborate'), safe(outsideReport(), null as OutsideReport | null), safe(appStudyReport(), null as AppStudy | null),
    ])
    const byRules = countBySpecialist(rules)

    // What waits, filed under a specialist by its words.
    const waiting: Record<string, number> = {}
    let waitingAll = 0
    for (let from = 0; from < 6000; from += 1000) {
      const { data, error } = await db.from('eve_memory').select('text,source,evidence,expires_on,status,kind').is('superseded_by', null).in('kind', ['rule', 'correction', 'preference', 'decision']).range(from, from + 999)
      if (error) break
      const rows = (data as any[]) || []
      for (const r of rows) {
        if ((r.expires_on && str(r.expires_on) < today) || /^(rejected|expired)$/i.test(str(r.status)) || !isPendingMemory(r)) continue
        waitingAll++
        const k = specialistOfLine(str(r.text)) || 'house'
        waiting[k] = (waiting[k] || 0) + 1
      }
      if (rows.length < 1000) break
    }

    // Her test questions (recall checks and answer checks), filed the same way.
    const tests: Record<string, { asked: number; passed: number }> = {}
    const probes = await safe(db.from('eve_probes').select('question,last_pass,active').eq('active', true).limit(1000).then(r => (r.data as any[]) || []), [] as any[])
    for (const p of probes) {
      if (p.last_pass == null) continue
      const k = specialistOfLine(str(p.question)) || 'house'
      const t = tests[k] || (tests[k] = { asked: 0, passed: 0 })
      t.asked++; if (p.last_pass === true) t.passed++
    }

    // Which specialist answered, the last seven days.
    const asked: Record<string, number> = {}
    const chats = await safe(db.from('eve_chats').select('usage,rating').gte('created_at', new Date(Date.now() - 7 * 86400_000).toISOString()).limit(3000).then(r => (r.data as any[]) || []), [] as any[])
    for (const c of chats) { const k = str(c?.usage?.specialist); if (k) asked[k] = (asked[k] || 0) + 1 }
    // WELL DONE / BAD JOB, the last seven days (2026-12-08 — a thumb in the app or an emoji in Slack).
    const { gradesByAgent } = await import('./feedback-rules')
    const grades = gradesByAgent(chats.map(c => ({ specialist: str(c?.usage?.specialist) || null, rating: c?.rating == null ? null : Number(c.rating) })))

    // The scheduler's own practice: her plan for the day against the day the team ran.
    const shadow = await safe(import('./scheduler-shadow').then(m => m.shadowReadiness()), null as any)

    // Names for the owners.
    const ownerEmails = Object.values(cfg.owners).filter(Boolean) as string[]
    const names: Record<string, string> = {}
    if (ownerEmails.length) {
      const users = await safe(db.from('app_users').select('email,name').in('email', ownerEmails).then(r => (r.data as any[]) || []), [] as any[])
      for (const u of users) names[str(u.email).toLowerCase()] = str(u.name) || str(u.email)
    }

    const members: TeamMember[] = SPECIALISTS.map(s => {
      const stage = cfg.stages[s.key]
      let practice: TeamMember['practice'] = null
      let pStats = { graded: 0, matched: 0, close: 0, different: 0, rate: null as number | null }
      const working: string[] = []
      if (s.key === 'guest_care' && guest && !guest.error) {
        const w14 = { graded: guest.last7.graded + guest.prev7.graded, match: guest.last7.match + guest.prev7.match, close: guest.last7.close + guest.prev7.close, different: guest.last7.different + guest.prev7.different }
        const fairGraded = guest.last7.fairGraded + guest.prev7.fairGraded
        const window = { ...w14, rate: w14.graded ? Math.round((100 * (w14.match + w14.close)) / w14.graded) : null, exact: w14.graded ? Math.round((100 * w14.match) / w14.graded) : null, fairGraded, fair: fairGraded ? Math.round((100 * (w14.match + w14.close)) / fairGraded) : null, grounded: guest.last7.grounded + guest.prev7.grounded }
        practice = { window, last7: guest.last7, prev7: guest.prev7, weeks: guest.weeks.slice(-8).map(w => ({ week: w.week, rate: w.score.rate, graded: w.score.graded })) }
        // The bar is judged on what she could have known: a miss only the team could know in the moment is not hers to learn.
        pStats = { graded: window.fairGraded, matched: window.match, close: window.close, different: window.fairGraded - window.match - window.close, rate: window.fair }
        for (const t of guest.topics.filter(t => t.score.graded >= MIN_TOPIC_N && t.score.rate != null && t.score.rate < 70).slice(0, 3)) {
          const top = Object.entries(t.lacked).sort((a, b) => b[1] - a[1])[0]
          const lack = top ? (top[0] === 'rule' ? 'mostly missing a house rule' : top[0] === 'fact' ? 'mostly missing a fact about the unit' : 'mostly things only the team knew in the moment') : ''
          working.push(`${TOPIC_LABEL[t.topic] || t.topic}: ${t.score.match + t.score.close} of ${t.score.graded} matched the team${lack ? ', ' + lack : ''}.`)
        }
      } else if (s.key === 'scheduler' && shadow && typeof shadow.scored === 'number') {
        const rate = shadow.scored ? Math.round((100 * shadow.wins) / shadow.scored) : null
        const sc = { graded: shadow.scored, match: shadow.wins, close: 0, different: shadow.scored - shadow.wins, rate, exact: rate, fairGraded: shadow.scored, fair: rate, grounded: 0 }
        practice = { window: sc, last7: sc, prev7: practiceScore([]), weeks: [] }
        pStats = { graded: shadow.scored, matched: shadow.wins, close: 0, different: shadow.scored - shadow.wins, rate }
        if (shadow.scored) working.push(`Her plan for the day held up on ${shadow.wins} of the last ${shadow.scored} scored days (ready at ${shadow.needed} of ${shadow.window}).`)
      }
      const w = waiting[s.key] || 0
      if (w) working.push(`${w} ${w === 1 ? 'line waits' : 'lines wait'} to be confirmed for this work.`)
      const t = tests[s.key] || { asked: 0, passed: 0 }
      // The scheduler's bar is its own (10 wins in 14 scored days), not the guest practice bar.
      const rd = s.key === 'scheduler' && stage === 'shadow' && shadow
        ? { next: 'propose' as Stage, ready: !!shadow.ready, line: shadow.ready ? `Her plan beat the day the team ran on ${shadow.wins} of the last ${shadow.scored} scored days. The numbers support proposing.` : `${shadow.wins} of ${shadow.scored} scored days won. The bar for proposing is ${shadow.needed} of ${shadow.window}.` }
        : readiness(stage, pStats, !!s.practice)
      const ownerEmail = cfg.owners[s.key] || ''
      return {
        key: s.key, head: s.head, label: s.label, owns: s.owns, number: s.number, never: s.never, team: TEAM_LABEL[s.team],
        owner: ownerEmail ? { email: ownerEmail, name: names[ownerEmail] || ownerEmail } : null,
        stage, stageLabel: STAGE_LABEL[stage], stageMeans: STAGE_MEANS[stage], ready: rd, practiceHow: s.practice, practice,
        rules: byRules[s.key] || { person: 0, observed: 0, records: 0, total: 0 }, waiting: w,
        tests: { asked: t.asked, passed: t.passed, rate: t.asked ? Math.round((100 * t.passed) / t.asked) : null },
        asked7: asked[s.key] || 0, working,
        grades7: grades[s.key] ? { up: grades[s.key].up, down: grades[s.key].down } : { up: 0, down: 0 },
      }
    })

    let cost7: number | null = null
    try {
      const { data } = await db.from('ai_usage').select('cost_usd').in('task', ['practice-draft', 'practice-judge', 'corroborate']).gte('at', new Date(Date.now() - 7 * 86400_000).toISOString()).limit(5000)
      cost7 = Math.round(((data as any[]) || []).reduce((a, r) => a + (Number(r.cost_usd) || 0), 0) * 100) / 100
    } catch { cost7 = null }

    const runOf = (r: any, n: 'graded' | 'checked') => r ? { at: str(r.ran_at), ok: r.ok !== false, [n]: Number(r.item_count) || 0, note: str(r.detail?.skipped || r.detail?.error || r.error || '') } as any : null
    return {
      ok: true, at, members, heads: HEADS, house: { rules: (byRules.house || { total: 0 }).total, observed: (byRules.house || { observed: 0 }).observed, waiting: waiting.house || 0, waitingAll },
      guest: guest && !guest.error ? guest : null, records, study, outside, app, cfg: normPractice(pcfgRaw),
      runs: { practice: runOf(pRun, 'graded'), corroborate: runOf(cRun, 'checked') }, cost7, ready: READY,
    }
  } catch (e: any) {
    return { ok: false, error: str(e?.message || e).slice(0, 200), at, members: [], heads: HEADS, house: { rules: 0, observed: 0, waiting: 0, waitingAll: 0 }, guest: null, records: { checked: 0, confirmed: 0, contradicted: 0, lastAt: null, disputes: [], newlyObserved: [] }, study: null, outside: null, app: null, cfg: normPractice(null), runs: { practice: null, corroborate: null }, cost7: null, ready: READY }
  }
}

/** Move a specialist's stage. One step at a time upward; any step down. A person's decision, recorded with who. */
export async function setStage(key: string, stage: string, by: string): Promise<{ ok: boolean; error?: string }> {
  if (!isSpecialistKey(key)) return { ok: false, error: 'Which specialist?' }
  if (STAGES.indexOf(stage as Stage) < 0) return { ok: false, error: 'Stage must be study, shadow, propose or trusted.' }
  const cfg = await cfgNow()
  const from = STAGES.indexOf(cfg.stages[key]), to = STAGES.indexOf(stage as Stage)
  if (to > from + 1) return { ok: false, error: 'One stage at a time.' }
  cfg.stages[key] = stage as Stage
  return setSetting(SPECIALISTS_KEY, cfg, by)
}

export async function setOwner(key: string, email: string, by: string): Promise<{ ok: boolean; error?: string }> {
  if (!isSpecialistKey(key)) return { ok: false, error: 'Which specialist?' }
  const cfg = await cfgNow()
  const e = str(email).trim().toLowerCase()
  if (e && !/^[^@\s]+@[^@\s]+$/.test(e)) return { ok: false, error: 'That is not an email address.' }
  if (e) cfg.owners[key] = e; else delete cfg.owners[key]
  return setSetting(SPECIALISTS_KEY, cfg, by)
}

export async function setPractice(value: any, by: string): Promise<{ ok: boolean; error?: string }> {
  const cur = normPractice(await getSettingFresh<any>(PRACTICE_KEY, null))
  return setSetting(PRACTICE_KEY, normPractice({ ...cur, ...(value && typeof value === 'object' ? value : {}) }), by)
}

export { SPECIALIST_KEYS }
