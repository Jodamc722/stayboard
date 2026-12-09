// WHEN CLOUDBEDS SAYS "SLOW DOWN" (Adam, 2026-12-09). The totals feed (getReservationsWithRateDetails) hit
// Cloudbeds' rate limit at 15:52 UTC and, because a refused page threw away the whole pull and the next sync asked
// again from page 1, it never got past it: 88 active stays had no room revenue. Pure, so it can be tested.

/** Is this Cloudbeds' rate limit (HTTP 429 or its own words)? */
export const isRateLimit = (e: unknown): boolean => /\b429\b|rate limit|too many requests|throttl/i.test(String((e as any)?.message ?? e ?? ''))

/** Minutes to leave Cloudbeds alone after the Nth refusal in a row: 5, 10, 20, 40, then an hour. */
export const backoffMinutes = (tries: number): number => Math.min(60, 5 * 2 ** Math.max(0, Math.floor(tries) - 1))

export type Cursor = { from: string; to: string; page: number; at: string }
/**
 * Where a pull starts: the saved page if it was left for the same window less than six hours ago, else page 1.
 * A window that moved (a new day) starts over, because the pages no longer line up.
 */
export function resumePage(c: Cursor | null | undefined, from: string, to: string, now = Date.now()): number {
  if (!c || c.from !== from || c.to !== to || !(c.page > 1)) return 1
  return now - Date.parse(c.at) < 6 * 3600e3 ? Math.floor(c.page) : 1
}
