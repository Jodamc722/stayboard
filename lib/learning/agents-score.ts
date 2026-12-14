// THE AGENT SCOREBOARD (Jon 2026-12-14: "point scale for the work they are doing and completing... Think Scoreboard
// and work tracker"; v2 "track all work completed"). Pure, so it is tested (lib/__tests__/agents-score.test.mjs).
// Points per finished item come from agent_work_log.points (set by the server from the kind). Each kind is capped at
// 30 points a week so a flood of small items can't top the board. A weekly test answer graded pass adds 1 (kind
// "test"); a miss Jon logged (agent_misses source 'jon') costs 3.
export const WEEK_CAP = 30
export const JON_MISS = -3

export type WorkRow = { agent: string; kind: string; points: number; at: string; link?: string | null }
export type TestRow = { agent: string; week: string; grade: string }
export type MissRow = { agent: string; at: string; source: string }
export type AgentWeek = { agent: string; items: number; points: number; raw: number; capped: string[]; byKind: Record<string, { n: number; pts: number }>; noLink: number; tests: { pass: number; total: number }; jonMisses: number; catches: number }

/** Monday (YYYY-MM-DD) of the week holding `ymd`. */
export function mondayOf(ymd: string): string {
  const d = new Date(ymd + 'T12:00:00Z')
  const back = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - back)
  return d.toISOString().slice(0, 10)
}
export const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

export function scoreWeek(week: string, work: WorkRow[], tests: TestRow[] = [], misses: MissRow[] = []): AgentWeek[] {
  const end = addDays(week, 7)
  const inWeek = (d: string) => d >= week && d < end
  const m = new Map<string, AgentWeek & { kindRaw: Record<string, number> }>()
  const get = (agent: string) => {
    let a = m.get(agent)
    if (!a) { a = { agent, items: 0, points: 0, raw: 0, capped: [], byKind: {}, noLink: 0, tests: { pass: 0, total: 0 }, jonMisses: 0, catches: 0, kindRaw: {} }; m.set(agent, a) }
    return a
  }
  for (const w of work) {
    if (!inWeek(String(w.at).slice(0, 10))) continue
    const a = get(w.agent)
    a.items++
    if (!w.link) a.noLink++
    if (w.kind === 'catch') a.catches++
    const k = a.byKind[w.kind] || (a.byKind[w.kind] = { n: 0, pts: 0 })
    k.n++
    a.kindRaw[w.kind] = (a.kindRaw[w.kind] || 0) + Math.max(0, Number(w.points) || 0)
  }
  for (const t of tests) {
    if (t.week !== week) continue
    const a = get(t.agent)
    a.tests.total++
    if (t.grade === 'pass') { a.tests.pass++; a.kindRaw.test = (a.kindRaw.test || 0) + 1; const k = a.byKind.test || (a.byKind.test = { n: 0, pts: 0 }); k.n++ }
  }
  for (const x of misses) if (x.source === 'jon' && inWeek(String(x.at).slice(0, 10))) get(x.agent).jonMisses++
  const out: AgentWeek[] = []
  for (const a of Array.from(m.values())) {
    let pts = 0, raw = 0
    for (const [k, v] of Object.entries(a.kindRaw)) {
      raw += v
      const c = Math.min(v, WEEK_CAP)
      if (v > WEEK_CAP) a.capped.push(k)
      a.byKind[k].pts = c
      pts += c
    }
    const { kindRaw, ...rest } = a
    out.push({ ...rest, raw, points: pts + a.jonMisses * JON_MISS })
  }
  return out.sort((x, y) => y.points - x.points || y.items - x.items || x.agent.localeCompare(y.agent))
}
