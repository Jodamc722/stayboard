// /learning > Agents (Learning PR B, Tess 2026-12-14; Jon: "Is this live? We should be able to see it all. Full
// report of all work completed."). Read-only: the scoreboard, the work tracker and each agent's training record,
// from the tables training_sync fills (migrations 225 and 231). Reached only through learningGate.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { scoreWeek, mondayOf, addDays, type AgentWeek } from './agents-score'

export type AgentsBoard = {
  today: string; week: string; lastWeek: string
  board: AgentWeek[]; lastBoard: AgentWeek[]
  work: { agent: string; kind: string; what: string; link: string | null; at: string; points: number }[]
  agents: { agent: string; name: string; job: string; weekPoints: number; weekItems: number; lastDay: string | null; tests: { week: string | null; pass: number; partial: number; miss: number }; openMisses: number }[]
  misses: { agent: string; at: string; what: string; instead: string; source: string }[]
  rules: { key: string; at: string; rule: string }[]
  log: { day: string; line: string }[]
  report: { week: string; summary: string } | null
  empty: boolean
}

export async function agentsBoard(): Promise<AgentsBoard> {
  const db = supabaseAdmin()
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const week = mondayOf(today), lastWeek = addDays(week, -7), from = addDays(week, -21)
  const must = <T,>(r: { data: T[] | null; error: any }, what: string): T[] => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return (r.data || []) as T[] }
  const [work, tests, misses, rules, log, books, rep] = await Promise.all([
    db.from('agent_work_log').select('agent,kind,what,link,at,points').gte('at', from).order('at', { ascending: false }).order('created_at', { ascending: false }).limit(2000),
    db.from('agent_test_results').select('agent,week,grade').gte('week', from).limit(2000),
    db.from('agent_misses').select('agent,at,what,instead,source,resolved_at').order('at', { ascending: false }).limit(300),
    db.from('agent_rules').select('key,at,rule').eq('active', true).order('at', { ascending: false }).limit(40),
    db.from('trainer_log').select('day,line').order('day', { ascending: false }).limit(14),
    db.from('agent_playbooks').select('agent,name,job'),
    db.from('trainer_reports').select('week,summary').order('week', { ascending: false }).limit(1),
  ])
  const W = must<any>(work as any, 'agent_work_log'), T = must<any>(tests as any, 'agent_test_results'), M = must<any>(misses as any, 'agent_misses')
  const RU = must<any>(rules as any, 'agent_rules'), L = must<any>(log as any, 'trainer_log'), B = must<any>(books as any, 'agent_playbooks'), RP = must<any>(rep as any, 'trainer_reports')
  const workRows = W.map(w => ({ agent: String(w.agent), kind: String(w.kind), what: String(w.what), link: w.link ? String(w.link) : null, at: String(w.at).slice(0, 10), points: Number(w.points) || 0 }))
  const testRows = T.map(t => ({ agent: String(t.agent), week: String(t.week).slice(0, 10), grade: String(t.grade) }))
  const missRows = M.map(x => ({ agent: String(x.agent), at: String(x.at).slice(0, 10), source: String(x.source), what: String(x.what), instead: String(x.instead || ''), open: !x.resolved_at }))
  const board = scoreWeek(week, workRows, testRows, missRows), lastBoard = scoreWeek(lastWeek, workRows, testRows, missRows)
  const names = new Map<string, { name: string; job: string }>(B.map(b => [String(b.agent), { name: String(b.name), job: String(b.job || '') }]))
  const keys = new Set<string>([...Array.from(names.keys()), ...workRows.map(w => w.agent), ...testRows.map(t => t.agent)])
  const agents = Array.from(keys).map(agent => {
    const bw = board.find(b => b.agent === agent)
    const lastDay = workRows.find(w => w.agent === agent)?.at || null
    const mine = testRows.filter(t => t.agent === agent)
    const tw = mine.reduce((a, t) => (t.week > a ? t.week : a), '')
    const latest = mine.filter(t => t.week === tw)
    const nm = names.get(agent)
    return {
      agent, name: nm?.name || agent.charAt(0).toUpperCase() + agent.slice(1), job: nm?.job || '',
      weekPoints: bw?.points || 0, weekItems: bw?.items || 0, lastDay,
      tests: { week: tw || null, pass: latest.filter(t => t.grade === 'pass').length, partial: latest.filter(t => t.grade === 'partial').length, miss: latest.filter(t => t.grade === 'miss').length },
      openMisses: missRows.filter(x => x.agent === agent && x.open).length,
    }
  }).sort((a, b) => b.weekPoints - a.weekPoints || a.name.localeCompare(b.name))
  return {
    today, week, lastWeek, board, lastBoard,
    work: workRows.slice(0, 400),
    agents,
    misses: missRows.filter(x => x.open).slice(0, 60).map(({ open, ...x }) => x),
    rules: RU.map(r => ({ key: String(r.key), at: String(r.at).slice(0, 10), rule: String(r.rule) })),
    log: L.map(l => ({ day: String(l.day).slice(0, 10), line: String(l.line) })),
    report: RP[0] ? { week: String(RP[0].week).slice(0, 10), summary: String(RP[0].summary) } : null,
    empty: !workRows.length && !testRows.length && !B.length,
  }
}
