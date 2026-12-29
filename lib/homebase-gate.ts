// HOMEBASE CALL GATE (ops desk health pass 12-29: 6 Homebase 429s on /api/one-page/dash in 7 days, 23 app-wide).
// Every Homebase request in this server instance goes through one queue, at most HB_PARALLEL at a time. Pages like the
// desk fan out (one getShifts per day of the week, timecards per location and week, staffing), and Homebase's public API
// answers a burst with 429. Shifts and employees reads also back off and retry a 429 (Retry-After when sent, else
// 1.5 s then 3 s); timecards keep their own retry and 30 s cool-down in lib/homebase-labor. Pure apart from timers.

export const HB_PARALLEL = 2
let active = 0
const waiting: (() => void)[] = []

/** Run `fn` when a slot is free; at most `limit` run together. */
export async function hbSlot<T>(fn: () => Promise<T>, limit = HB_PARALLEL): Promise<T> {
  if (active >= limit) await new Promise<void>(r => waiting.push(r))
  active++
  try { return await fn() } finally {
    active--
    const next = waiting.shift(); if (next) next()
  }
}

/** Milliseconds to wait before retry `attempt` (0-based) of a 429: Retry-After seconds when given (capped at 10 s). */
export function backoffMs(attempt: number, retryAfter?: string | null): number {
  const s = Number(retryAfter)
  if (retryAfter && Number.isFinite(s) && s >= 0) return Math.min(10_000, Math.round(s * 1000))
  return 1500 * Math.pow(2, attempt)
}

/** Live count, for tests. */
export const hbActive = () => active
