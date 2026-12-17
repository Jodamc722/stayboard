// ONE-PAGE DESK: the Today list for one market (Jon, 2026-12-17: market heads see their own market).
// Pure: takes the day read (/api/command/day, lib/command-day) and keeps only the rows whose listing
// sits in the market, recomputing the counts that come straight from those rows. Rows with no market
// (Eve, approvals, team, the day's pulse and verdict) stay company-wide: they are not anyone's market.
// Tested in lib/__tests__/day-market.test.mjs.
import type { CommandDay } from './command-day'

export type DayMarket = 'Miami' | 'Broward' | 'North'

const inM = (m: DayMarket) => (x: { market?: string | null }) => x.market === m

export function filterDayByMarket(d: CommandDay, m: DayMarket | 'All' | null | undefined): CommandDay {
  if (!m || m === 'All' || !d || !d.ok) return d
  const keep = inM(m)
  const t = d.tiles
  const cleans = t.cleans.rows.filter(keep)
  const tasks = t.tasks.rows.filter(keep)
  const arrivals = t.arrivals.rows.filter(keep)
  const glitches = t.glitches.rows.filter(keep)
  const claims = t.claims.rows.filter(keep)
  const desk = t.guestDesk.rows.filter(keep)
  const glIds = new Set(glitches.map(g => 'od:gl:' + g.id))
  const byLane: Record<string, number> = {}
  for (const g of glitches) byLane[g.status] = (byLane[g.status] || 0) + 1
  const byDept: Record<string, number> = {}
  for (const r of tasks) byDept[r.dept] = (byDept[r.dept] || 0) + 1
  const count = <T,>(rows: T[], f: (r: T) => boolean) => rows.reduce((n, r) => n + (f(r) ? 1 : 0), 0)
  const kind = (k: string) => count(desk, r => r.kind === k)
  return {
    ...d,
    next: d.next.filter(keep),
    tiles: {
      ...t,
      cleans: {
        ...t.cleans, rows: cleans, total: cleans.length,
        done: count(cleans, r => r.status === 'done'), running: count(cleans, r => r.status === 'running'),
        late: count(cleans, r => r.status === 'late' || r.behind === 'late'), atRisk: count(cleans, r => r.status === 'atRisk' || r.behind === 'atRisk'),
        vendor: count(cleans, r => r.status === 'vendor'), extended: count(cleans, r => r.status === 'extended'),
      },
      tasks: {
        ...t.tasks, rows: tasks, total: tasks.length, byDept,
        open: count(tasks, r => r.state === 'open'), running: count(tasks, r => r.state === 'running'), done: count(tasks, r => r.state === 'done'),
        unassigned: count(tasks, r => r.state !== 'done' && !r.who.trim()), late: count(tasks, r => r.late),
        urgent: count(tasks, r => r.state !== 'done' && /urgent|high/i.test(r.prio)),
      },
      arrivals: {
        ...t.arrivals, rows: arrivals,
        today: count(arrivals, a => a.today), big: count(arrivals, a => a.big), bigToday: count(arrivals, a => a.big && a.today),
        missingInspection: count(arrivals, a => a.big && a.inspection === 'none'),
      },
      glitches: {
        ...t.glitches, rows: glitches, open: glitches.length, byLane,
        overdue: count(glitches, g => g.overdue), noTask: count(glitches, g => !g.hasTask && (g.status === 'ops' || g.status === 'pool')),
      },
      claims: {
        ...t.claims, rows: claims, open: claims.length,
        review: count(claims, c => c.stage === 'review'),
        // Same rule as lib/command-day: a claim not yet filed with 5 days or fewer to its deadline.
        dueSoon: count(claims, c => !['submitted', 'decided', 'settle'].includes(c.stage) && c.daysLeft != null && c.daysLeft <= 5),
      },
      guestDesk: {
        ...t.guestDesk, rows: desk, shown: desk.length, total: desk.length,
        reviews: kind('review'), messages: kind('message'), welcome: kind('welcome'), approvals: 0,
      },
      overdue: { ...t.overdue, rows: t.overdue.rows.filter(r => r.kind !== 'glitch' || glIds.has(r.key)) },
    },
  }
}
