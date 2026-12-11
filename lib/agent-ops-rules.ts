// AGENT OPS QUEUE: the rules only (no imports, so the tests run them directly). lib/agent-ops.ts reads the rows,
// runs these checks, and calls the same server functions the Lighthouse buttons call.
// Jon 2026-12-11: "Why can't you just do it? Stop making me do stuff." Approved one-off actions go in a queue
// instead of a list of clicks for Jon. Table: agent_ops (migration 208), written by Eve with the service role.

export const OPS = ['review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join'] as const
export type AgentOp = typeof OPS[number]
export const MAX_PER_RUN = 10          // rows taken per cron run
export const MAX_LIVE_PER_RUN = 10     // live (non-dry) rows per run
export const MAX_REPLY_CHARS = 2000

export type OpRow = { id: number; op: string; args: any; dry: boolean; approved_by?: string | null; status?: string }
export type CleanArgs =
  | { op: 'review_reply'; reviewId: string; text: string }
  | { op: 'agreement_import'; code: string; fileId: string; replace: boolean }
  | { op: 'garden_port'; guestyId: string; baseFallback: boolean; fromToday: boolean; paymentType?: string }
  | { op: 'garden_reconcile'; room: string; from: string; to: string }
  | { op: 'slack_join'; channel: string }

const ID = /^[A-Za-z0-9_-]{6,64}$/
const YMD = /^\d{4}-\d{2}-\d{2}$/
const s = (x: any) => (typeof x === 'string' ? x.trim() : '')

/** The arguments a row may carry, checked and trimmed. Anything else is refused, never guessed. */
export function cleanArgs(op: string, a: any): { ok: true; args: CleanArgs } | { ok: false; error: string } {
  const o = a && typeof a === 'object' && !Array.isArray(a) ? a : {}
  switch (op) {
    case 'review_reply': {
      const reviewId = s(o.reviewId), text = s(o.text)
      if (!ID.test(reviewId)) return { ok: false, error: 'reviewId is missing or malformed' }
      if (!text) return { ok: false, error: 'text is empty' }
      if (text.length > MAX_REPLY_CHARS) return { ok: false, error: `text is over ${MAX_REPLY_CHARS} characters` }
      return { ok: true, args: { op, reviewId, text } }
    }
    case 'agreement_import': {
      const code = s(o.code), fileId = s(o.fileId)
      if (!/^[a-z0-9]{8,40}$/i.test(code)) return { ok: false, error: 'code is missing or malformed' }
      if (!/^[A-Za-z0-9_-]{10,100}$/.test(fileId)) return { ok: false, error: 'fileId (a Drive file id) is missing or malformed' }
      return { ok: true, args: { op, code, fileId, replace: o.replace === true } }
    }
    case 'garden_port': {
      const guestyId = s(o.guestyId)
      if (!/^[a-f0-9]{24}$/i.test(guestyId)) return { ok: false, error: 'guestyId must be a 24-character Guesty id' }
      const paymentType = s(o.paymentType) || undefined
      return { ok: true, args: { op, guestyId, baseFallback: o.baseFallback === true, fromToday: o.fromToday === true, paymentType } }
    }
    case 'garden_reconcile': {
      const room = s(o.room), from = s(o.from), to = s(o.to)
      if (!room || room.length > 40) return { ok: false, error: 'room is missing' }
      if (!YMD.test(from) || !YMD.test(to) || from > to) return { ok: false, error: 'from/to must be YYYY-MM-DD with from <= to' }
      if ((Date.parse(to) - Date.parse(from)) / 86400000 > 60) return { ok: false, error: 'window is over 60 days' }
      return { ok: true, args: { op, room, from, to } }
    }
    case 'slack_join': {
      // The bot adds itself to a PUBLIC channel (scope channels:join). Private channels need a person's /invite.
      const channel = s(o.channel)
      if (!/^C[A-Z0-9]{8,12}$/.test(channel)) return { ok: false, error: 'channel must be a public channel id (C…)' }
      return { ok: true, args: { op, channel } }
    }
  }
  return { ok: false, error: `unknown op "${op}"` }
}

/** May this row run now? Dry rows always may. Live rows need a named approver and room in this run's live budget. */
export function mayRun(row: OpRow, liveSoFar: number): { run: true } | { run: false; refuse: boolean; reason: string } {
  if (row.status && row.status !== 'queued') return { run: false, refuse: false, reason: `status is ${row.status}` }
  if (!(OPS as readonly string[]).includes(row.op)) return { run: false, refuse: true, reason: `unknown op "${row.op}"` }
  if (row.dry) return { run: true }
  const who = s(row.approved_by)
  if (!who) return { run: false, refuse: true, reason: 'live row with no approved_by' }
  if (liveSoFar >= MAX_LIVE_PER_RUN) return { run: false, refuse: false, reason: 'live budget for this run is used; next run' }
  return { run: true }
}

/** The actor written on every audit trail. */
export const actorOf = (row: OpRow) => `agent-ops#${row.id}` + (row.approved_by ? ` (approved ${s(row.approved_by)})` : ' (dry)')
