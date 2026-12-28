// WHOSE HOURS GO TO WHICH MARKET, DAY BY DAY (Jon, 2026-12-28: "I need labor per clean to be accurate
// based on actual time worked"). Pure, so the plain-node tests can run it.
//
// A housekeeper who works two markets used to have the whole window's hours split by the share of
// cleans in each market over the whole window. A long day in Boynton was then partly charged to
// Capri because of a short day there later in the week. Now each day's clocked hours and wages go to
// the market cleaned THAT day. A day with hours and no clean (common areas, training, a cancelled
// unit) follows the person's cleans over the window, and somebody with no cleans at all stays in
// their own Staffing market. Nothing is lost: the shares of one person always add up to 1.

export type DayLabor = { day: string; hours: number; wages: number }
export type MarketShares = Record<string, { hours: number; wages: number }>

const sum = (o: Record<string, number> | undefined): number => Object.values(o || {}).reduce((a, n) => a + (n > 0 ? n : 0), 0)

/**
 * One person's hours and wages as shares (0..1) per market.
 * `days` = what they clocked each day; `cleansByDay` = their cleans per market on each day.
 * Hours and wages carry their own shares, because an overtime day costs more per hour.
 */
export function marketLaborShares(days: DayLabor[], cleansByDay: Record<string, Record<string, number>>, home: string): MarketShares {
  const window: Record<string, number> = {}
  for (const d of Object.keys(cleansByDay)) for (const m of Object.keys(cleansByDay[d])) window[m] = (window[m] || 0) + cleansByDay[d][m]
  const fallback: Record<string, number> = sum(window) > 0 ? window : { [home || 'unassigned']: 1 }
  const totalHours = days.reduce((a, d) => a + Math.max(0, d.hours), 0)
  const totalWages = days.reduce((a, d) => a + Math.max(0, d.wages), 0)
  const out: MarketShares = {}
  const add = (weights: Record<string, number>, hours: number, wages: number) => {
    const t = sum(weights)
    for (const m of Object.keys(weights)) {
      if (!(weights[m] > 0)) continue
      const e = out[m] = out[m] || { hours: 0, wages: 0 }
      e.hours += hours * weights[m] / t
      e.wages += wages * weights[m] / t
    }
  }
  for (const d of days) {
    const mine = cleansByDay[d.day]
    add(sum(mine) > 0 ? mine : fallback, totalHours > 0 ? Math.max(0, d.hours) / totalHours : 0, totalWages > 0 ? Math.max(0, d.wages) / totalWages : 0)
  }
  // Hours or pay with no day behind them (an undated card, a salary) follow the window.
  if (!(totalHours > 0)) add(fallback, 1, 0)
  if (!(totalWages > 0)) add(fallback, 0, 1)
  return out
}
