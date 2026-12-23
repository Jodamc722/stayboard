// DOOR CODES STAY OUT OF THE FIELD-TEAM ROOMS (Jon 2026-12-23, card "Yes, both nudges"; Vic's spec). People, not bots,
// were asking "code please" in the ops channels and CCS answered in the thread with the code. Eve now nudges, twice:
//   1. a door-code REQUEST she is translating gets one more line in its thread: "CCS will send the code by DM."
//   2. a message that LOOKS LIKE A CODE REPLY earns its poster a private DM reminder, at most once per person per day.
// No deletions, no tag for Jon. #vr-door-code-changes and DMs are never in scope (only the rooms below are).
// Pure, no imports: lib/eve/__tests__/code-nudge-rules.test.mjs loads it with plain node.

/** The ops rooms by default (ids as in lib/slack-rules.ts CH). app_settings code_nudge_channels (array of ids) replaces it. */
export const DEFAULT_NUDGE_ROOMS: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'C09PGAX5ARL', name: '#vr-miami-houskeeping-17west' },
  { id: 'C09T9T65VGU', name: '#vr-maintenance-17west' },
  { id: 'C04BE7CL90W', name: '#vr-broward-housekeeping' },
  { id: 'C02S24UE1EZ', name: '#vr-broward-maintenance' },
  { id: 'C094TA92QGM', name: '#vr-miami-hk-maintenance-arya-elser-district225' },
]
/** Never, whatever the setting says: #vr-customercareteam (codes are asked there) and any DM / group DM id. */
const NEVER = new Set(['G01TT278P2L'])
export function inNudgeRoom(channel: string, rooms: string[] = DEFAULT_NUDGE_ROOMS.map(r => r.id)): boolean {
  const c = String(channel || '')
  if (!/^C[A-Z0-9]+$/.test(c) || NEVER.has(c)) return false // D = DM, G = private/mpim (legacy): out
  return rooms.includes(c)
}

export const THREAD_LINE = "Jon's AI assistant (Eve, door codes): CCS will send the code by DM. / CCS enviará el código por mensaje directo."
export const DM_LINE = "Jon's AI assistant (Eve, door codes): Reminder: please send door codes by DM only, never in a channel. / Recordatorio: envía los códigos solo por mensaje directo, nunca en un canal."

const WORD = /\b(?:codes?|c[oó]digos?|lock ?box|keypad|access|acceso)\b/i
const ASK = /\b(?:please|pls|plz|can|could|need|give|send|por favor|me pod[eé]s|me podr[ií]an|necesito)\b/i
const CCS_TAG = /<!subteam\^S02UY6H1Y9G(?:\|[^>]*)?>/
/** A request for a door code (Vic's spec 12-23): a code word AND an ask word, or a @CCS group tag. */
export function isCodeRequest(text: string): boolean {
  const t = String(text || '')
  return CCS_TAG.test(t) || (WORD.test(t) && ASK.test(t))
}

/** Looks like someone posted a code (Vic's spec 12-23). Never returns or keeps the digits. */
export function looksLikeCodeReply(text: string, parentIsRequest: boolean): boolean {
  // The person ASKING for a code is never the poster of one ("code for 2806 please"): Vic 12-23.
  if (isCodeRequest(text)) return false
  let t = String(text || '').replace(/<[@#!][^>]*>/g, ' ')
  // Non-codes out first: times, money, dates, phone shapes (10+ digits), unit or room refs with no code word.
  t = t.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b\d{1,2}:\d{2}\b/g, ' ').replace(/\$\s?[\d,]+(?:\.\d+)?/g, ' ').replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
  t = t.replace(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g, ' ').replace(/\d{10,}/g, ' ')
  t = t.replace(/\b(?:room|unit|apt|apartment|habitaci[oó]n|unidad|for|para|del?|la|el|at|en)\s*#?\s*\d+/gi, ' ')
  const runRe = /(?<!\d)(?:\d[\s-]?){3,7}\d(?!\d)\s*#?/g
  let m: RegExpExecArray | null
  while ((m = runRe.exec(t))) {
    const near = t.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40)
    if (/\b(?:codes?|c[oó]digos?|lock ?box|lockbox|access|acceso|programming)\b|#/i.test(near)) return true
    if (parentIsRequest) return true
  }
  return false
}
/** At most one DM per person per ET day. The store is { day, users }. */
export function dmAllowed(store: { day?: string; users?: string[] } | null, user: string, today: string): { ok: boolean; next: { day: string; users: string[] } } {
  const users = store && store.day === today && Array.isArray(store.users) ? store.users.slice() : []
  if (users.includes(user)) return { ok: false, next: { day: today, users } }
  users.push(user)
  return { ok: true, next: { day: today, users: users.slice(-500) } }
}
