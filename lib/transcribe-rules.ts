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

/**
 * A recording the transcriber heard nothing on (2026-12-28: 11 calls sat in the queue for a week,
 * re-transcribed every half hour and never read, because an empty transcript looked like "not
 * transcribed yet"). An empty string, not null: null means it was never sent.
 */
export function noSpeech(call: any): boolean {
  return typeof call?.transcript === 'string' && !call.transcript.trim()
}

/**
 * A call that is finished: read, and its line is on the booking. The Talkroute sync can reset such
 * a row's status to pending (it reads the status before this worker writes 'done' and upserts
 * after), and a finished row left in the queue takes one of its 40 places on every run, so older
 * calls that still need a read never come up.
 */
export function callFinished(call: any): boolean {
  return !!(call?.transcript && call?.intel && typeof call.intel === 'object' && call?.note_pushed_at)
}
