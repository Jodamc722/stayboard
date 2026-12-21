// "HOW WE'RE DOING TODAY" — the guest team's numbers at the top of Today (Jon 2026-12-17, board 8).
// Pure rules, so the route and the test read the same math. Stored data only: a number the data can't
// support comes back null and the strip says "Not tracked yet". Pillar: Absolute clarity.
//
//   First reply time      median minutes from the guest message that opens a wait today to the next
//                         reply a person sent (Guesty templates don't count as an answer). Guesty and guest texts.
//   Messages answered     waits opened today that a person has answered / (those + waits opened today that are
//                         still waiting). "Still waiting" is not worked out here: it is the Messages waiting
//                         tile's own list (lib/inbox-data inboxWaiting), the ones whose wait began today, so the
//                         top of Today and the board can never disagree (today audit, Jon 2026-12-19).
//   A channel's own notice ("your reservation has been updated", an Airbnb email filed as the guest's) is
//   neither a question nor an answer, and neither is a log or note row — the same rules as lib/response-times.
//   Missed calls returned inbound missed / hung-up callers today that we called back (or who got through
//                         on a later call) / missed callers today.

export type CsMsg = { conversation_id: string; sender: string; is_automated?: boolean | null; sent_at: string; sent_by?: string | null; module?: string | null }

/** Guesty's own rows that are not a message (lib/response-times NOT_A_MESSAGE). */
const NOT_A_MESSAGE = new Set(['log', 'note', 'notes', 'internal', 'internal_note', 'activity', 'system'])
/** A post the channel or Guesty made, filed under the guest. */
export const isChannelNotice = (m: CsMsg): boolean => { const by = String(m.sent_by || '').toLowerCase(); return by === 'channel' || by === 'guesty' }
export type CsCall = { direction: string; result: string | null; call_at: string; external_number: string }

const ms = (v: any) => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? n : NaN }

export function medianOf(xs: number[]): number | null {
  const a = xs.filter(x => Number.isFinite(x)).sort((x, y) => x - y)
  if (!a.length) return null
  const m = Math.floor(a.length / 2)
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}

/** Waits that opened today: answered ones carry their gap in ms. A wait opened before today and answered today is not today's. */
export function waitsToday(msgs: CsMsg[], dayStartMs: number): { opened: number; answered: number; gapsMs: number[] } {
  const by: Record<string, CsMsg[]> = {}
  for (const m of msgs) { const k = String(m.conversation_id || ''); if (k) (by[k] = by[k] || []).push(m) }
  let opened = 0, answered = 0
  const gapsMs: number[] = []
  for (const k of Object.keys(by)) {
    const list = by[k].slice().sort((a, b) => ms(a.sent_at) - ms(b.sent_at))
    let from: number | null = null
    for (const m of list) {
      const t = ms(m.sent_at)
      if (!Number.isFinite(t)) continue
      if (m.module && NOT_A_MESSAGE.has(String(m.module).toLowerCase())) continue
      let who = String(m.sender || '').toLowerCase()
      // Typed in the channel's own app by us: Guesty files it under the guest with sentBy 'host'.
      if (who === 'guest' && String(m.sent_by || '').toLowerCase() === 'host') who = 'host'
      if (who === 'guest' && isChannelNotice(m)) continue
      if (who === 'guest') { if (from == null) { from = t; if (t >= dayStartMs) opened++ } }
      else if (who === 'host' && m.is_automated !== true && from != null) {
        if (from >= dayStartMs) { answered++; gapsMs.push(t - from) }
        from = null
      }
    }
  }
  return { opened, answered, gapsMs }
}

const num = (s: any) => String(s || '').replace(/\D/g, '').slice(-10)

/** Missed callers today (one per number) and how many of them we got back to. */
export function missedToday(calls: CsCall[], dayStartMs: number): { missed: number; returned: number } {
  const byNum: Record<string, CsCall[]> = {}
  for (const c of calls) { const k = num(c.external_number); if (k.length >= 7) (byNum[k] = byNum[k] || []).push(c) }
  let missed = 0, returned = 0
  for (const k of Object.keys(byNum)) {
    const list = byNum[k]
    const miss = list.filter(c => String(c.direction).toLowerCase() === 'inbound' && /^(missed|hangup)$/i.test(String(c.result || '')) && ms(c.call_at) >= dayStartMs)
    if (!miss.length) continue
    missed++
    const last = Math.max(...miss.map(c => ms(c.call_at)))
    const back = list.some(c => ms(c.call_at) > last && (String(c.direction).toLowerCase() === 'outbound' || (String(c.direction).toLowerCase() === 'inbound' && String(c.result || '').toLowerCase() === 'answered')))
    if (back) returned++
  }
  return { missed, returned }
}

export type CsKpis = {
  firstReplyMin: number | null
  answered: { done: number; total: number } | null
  missedReturned: { done: number; total: number } | null
  glitchesClosed: { n: number; avgHours: number | null } | null
}
