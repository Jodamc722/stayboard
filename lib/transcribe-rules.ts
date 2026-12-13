// Pure parts of lib/transcribe.ts (no imports), so lib/__tests__/call-queue.test.mjs can run them.
/** How many days back a held call is still worth reading (the AI cap, a Deepgram outage, a slow night). */
export const CATCH_UP_DAYS = 2
/**
 * THE QUEUE'S FIRST DAY (2026-12-13). The boundary (fromDate, else the day the key was connected) and never more
 * than CATCH_UP_DAYS back. Before this, a settings row with no fromDate meant "today", so at midnight every call
 * the AI cap had held the evening before dropped out of the queue for good (Dec 12: 27 calls never summarised).
 * Pure: `today` is an Eastern YYYY-MM-DD.
 */
export function queueFrom(s: { fromDate?: string | null; connectedAt?: string | null }, today: string): string {
  const ymd = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '')
  const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - CATCH_UP_DAYS)
  const floor = d.toISOString().slice(0, 10)
  const boundary = ymd(s.fromDate) || ymd(s.connectedAt) || floor
  return boundary > floor ? boundary : floor
}
