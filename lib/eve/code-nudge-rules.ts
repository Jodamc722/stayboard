// DOOR CODES STAY OUT OF THE FIELD-TEAM ROOMS (Jon 2026-12-23, card "Yes, both nudges"; Vic's spec). People, not bots,
// were asking "code please" in the ops channels and CCS answered in the thread with the code. Eve now nudges, twice:
//   1. a door-code REQUEST she is translating gets one more line in its thread: "CCS will send the code by DM."
//   2. a message that LOOKS LIKE A CODE REPLY earns its poster a private DM reminder, at most once per person per day.
// No deletions, no tag for Jon. #vr-door-code-changes and DMs are never in scope (only the rooms below are).
// Pure, no imports: lib/eve/__tests__/code-nudge-rules.test.mjs loads it with plain node.

/** The ops rooms (ids as in lib/slack-rules.ts CH). */
export const NUDGE_ROOMS: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'C09PGAX5ARL', name: '#vr-miami-houskeeping-17west' },
  { id: 'C04BE7CL90W', name: '#vr-broward-housekeeping' },
  { id: 'C02S24UE1EZ', name: '#vr-broward-maintenance' },
  { id: 'C094TA92QGM', name: '#vr-miami-hk-maintenance-arya-elser-district225' },
]
export const inNudgeRoom = (channel: string) => NUDGE_ROOMS.some(r => r.id === String(channel || ''))

export const THREAD_LINE = 'CCS will send the code by DM. / CCS enviará el código por mensaje directo.'
export const DM_LINE = "Jon's AI assistant (Eve): Please send door codes by DM only, not in the channel. / Por favor envíe los códigos de puerta solo por mensaje directo, no en el canal."

const WORD = /\b(?:door\s*code|codes?|c[oó]digos?|lock\s*box|lockbox|keypad|teclado)\b/i
/** A request for a door code: "code please", "código por favor", "lockbox?", "what's the code for 401". */
export function isCodeRequest(text: string): boolean {
  const t = String(text || '')
  if (!WORD.test(t)) return false
  if (/\b(?:please|pls|plz|por\s*favor|need|necesito|send|env[ií]a|what'?s|cu[aá]l|give|dame|have)\b|\?/i.test(t)) return true
  return /^\W*(?:the\s+|el\s+)?(?:door\s*code|code|c[oó]digo|lockbox)\W*$/i.test(t.trim())
}

/** A run of 4-8 digits standing alone (not part of a phone, a date or a longer number). */
const DIGITS = /(?:^|[^\d/:.-])(\d{4,8})(?![\d/:.-])/
/** Looks like someone posted a code: 4-8 digits next to a code word or '#', or 4-8 digits replying to a code request. */
export function looksLikeCodeReply(text: string, parentIsRequest: boolean): boolean {
  const t = String(text || '')
  if (!DIGITS.test(t)) return false
  if (/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/.test(t)) return false // a phone number
  if (WORD.test(t) || /#\s*\d{4,8}\b|\b\d{4,8}\s*#/.test(t)) return true
  return parentIsRequest && t.replace(/<@[A-Z0-9]+>/g, '').trim().length <= 60
}

/** At most one DM per person per ET day. The store is { day, users }. */
export function dmAllowed(store: { day?: string; users?: string[] } | null, user: string, today: string): { ok: boolean; next: { day: string; users: string[] } } {
  const users = store && store.day === today && Array.isArray(store.users) ? store.users.slice() : []
  if (users.includes(user)) return { ok: false, next: { day: today, users } }
  users.push(user)
  return { ok: true, next: { day: today, users: users.slice(-500) } }
}
