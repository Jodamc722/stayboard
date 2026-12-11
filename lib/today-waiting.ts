// GUESTS WAITING ON US (Today v2, Jon 2026-12-10: "add unanswered message threads or missed call / Talkroute texts").
// Pure rules, no server imports, so lib/__tests__/today-waiting.test.mjs loads them with plain node.
//   - Messages waiting: Guesty and Talkroute text threads whose last word is the guest's (the inbox's own set), with how
//     many have waited past an hour.
//   - Missed calls: distinct numbers with an inbound call in the last 24 hours that was missed or hung up, and no later
//     answered inbound call or outbound call to that number.

export const WAIT_LATE_MS = 60 * 60 * 1000
export const MISSED_WINDOW_MS = 24 * 60 * 60 * 1000

export type CallRow = { id: string; direction: string; result: string | null; call_at: string; external_number: string; external_name?: string | null; reservation_id?: string | null; voicemail?: boolean | null }
export type MissedCall = { number: string; at: string; name: string; reservationId: string; tries: number; voicemail: boolean }

/** Digits only, last 10 (US numbers arrive with and without the 1). */
export const numKey = (n: string): string => String(n || '').replace(/\D/g, '').slice(-10)

export function missedCalls(rows: CallRow[], now: number): MissedCall[] {
  const since = now - MISSED_WINDOW_MS
  const byNum = new Map<string, CallRow[]>()
  for (const r of rows) {
    const k = numKey(r.external_number)
    if (k.length < 7) continue
    const list = byNum.get(k) || []; list.push(r); byNum.set(k, list)
  }
  const out: MissedCall[] = []
  for (const [k, list] of Array.from(byNum.entries())) {
    const missed = list.filter(r => r.direction === 'inbound' && (r.result === 'missed' || r.result === 'hangup') && Date.parse(r.call_at) >= since)
    if (!missed.length) continue
    const last = missed.reduce((a, b) => Date.parse(b.call_at) > Date.parse(a.call_at) ? b : a)
    const lastAt = Date.parse(last.call_at)
    const handled = list.some(r => Date.parse(r.call_at) > lastAt && (r.direction === 'outbound' || (r.direction === 'inbound' && r.result === 'answered')))
    if (handled) continue
    const named = list.find(r => r.external_name && String(r.external_name).trim())
    const res = list.find(r => r.reservation_id)
    out.push({ number: k, at: last.call_at, name: String(named?.external_name || '').trim(), reservationId: String(res?.reservation_id || ''), tries: missed.length, voicemail: missed.some(r => !!r.voicemail) })
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

/** (305) 555-1234 */
export const showNumber = (k: string): string => k.length === 10 ? `(${k.slice(0, 3)}) ${k.slice(3, 6)}-${k.slice(6)}` : k

export function lateCount(sinceList: string[], now: number): number {
  return sinceList.filter(s => { const t = Date.parse(s); return Number.isFinite(t) && now - t > WAIT_LATE_MS }).length
}

/** "12 min", "3 h", "2 d" */
export function waited(since: string, now: number): string {
  const m = Math.max(0, Math.round((now - Date.parse(since)) / 60000))
  if (!Number.isFinite(m)) return ''
  return m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`
}
