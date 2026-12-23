// THE CANCELLATION WATCH — rules only, no imports, so the test runs them directly (Jon, 2026-12-23: "add a cancelation
// notification in slack anytime there is a cancelation", then "also add to today page as a tab").
//
// Guesty gives no cancelled-at time on our rows, so the watch keeps its own ledger: the first time a reservation is
// seen as canceled it is stamped `at`. The very first run only stamps (seeded), so the switch-on does not post the
// 280 upcoming cancellations already on the books. A cancellation is said in Slack once; one that lands in the quiet
// hours waits and goes out when the window opens.
export const CANCEL_KEY = 'cancel_watch'
export type CancelSeen = { at: string; posted: boolean }
export type CancelState = { seeded: boolean; seen: Record<string, CancelSeen> }
export type CancelRes = { id: string; status: string; checkIn: string; checkOut: string }

export function cleanCancelState(v: unknown): CancelState {
  const o = (v && typeof v === 'object' ? v : {}) as any
  const seen: Record<string, CancelSeen> = {}
  for (const [k, x] of Object.entries((o.seen && typeof o.seen === 'object') ? o.seen : {})) {
    const at = typeof (x as any)?.at === 'string' ? (x as any).at : ''
    if (k && at) seen[k] = { at, posted: !!(x as any).posted }
  }
  return { seeded: !!o.seeded, seen }
}

export const isCanceled = (s: string) => /cancel/i.test(String(s || ''))

/** Which cancellations are new this run (stamped now), and the state with them added. Past stays (checked out before
 *  `today`) are ignored; entries older than `keepDays` are dropped so the ledger stays small. */
export function stampCancellations(rows: CancelRes[], state: CancelState, nowIso: string, today: string, keepDays = 30): { fresh: string[]; state: CancelState } {
  const seen: Record<string, CancelSeen> = {}
  const cutoff = new Date(Date.parse(nowIso) - keepDays * 86400000).toISOString()
  for (const [k, v] of Object.entries(state.seen)) if (v.at >= cutoff) seen[k] = v
  const fresh: string[] = []
  for (const r of rows) {
    if (!isCanceled(r.status) || !r.id || seen[r.id]) continue
    if (r.checkOut && r.checkOut < today) continue
    seen[r.id] = { at: nowIso, posted: !state.seeded }   // the seeding run marks everything as already said
    if (state.seeded) fresh.push(r.id)
  }
  return { fresh, state: { seeded: true, seen } }
}

/** The ones still to be said in Slack. */
export const unposted = (s: CancelState) => Object.keys(s.seen).filter(k => !s.seen[k].posted)

const fmt = (d: string) => { const t = new Date(String(d).slice(0, 10) + 'T12:00:00Z'); return isNaN(+t) ? String(d) : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) }

/** The Slack line for one cancellation. Same opener as every agent post. */
export function cancelMessage(r: { unit: string; guest: string; checkIn: string; checkOut: string; nights: number | null; source: string; code: string; total: number | null; cleanTaskDate?: string | null }): string {
  const days = Math.round((Date.parse(String(r.checkIn).slice(0, 10)) - Date.parse(new Date().toISOString().slice(0, 10))) / 86400000)
  const soon = days <= 0 ? 'in house / arriving today' : days === 1 ? 'arriving tomorrow' : days <= 7 ? 'arriving in ' + days + ' days' : ''
  const lines = [
    "Jon's AI assistant (Reese, reservations): :x: *Cancellation* — *" + r.unit + '*',
    (r.guest || 'Guest') + ' · ' + fmt(r.checkIn) + ' → ' + fmt(r.checkOut) + (r.nights ? ' · ' + r.nights + ' nt' : '') + (r.source ? ' · ' + r.source : '') + (r.code ? ' · ' + r.code : '') + (r.total != null ? ' · $' + Math.round(r.total).toLocaleString('en-US') : ''),
  ]
  if (soon) lines.push(':warning: ' + soon[0].toUpperCase() + soon.slice(1) + ' — check the departure clean and any arrival tasks.')
  if (r.cleanTaskDate) lines.push('Departure clean still in Breezeway on ' + fmt(r.cleanTaskDate) + ' — remove or reassign it if the unit stays empty.')
  lines.push('ES: Cancelación — ' + r.unit + ', ' + fmt(r.checkIn) + ' → ' + fmt(r.checkOut) + '.' + (r.cleanTaskDate ? ' La limpieza de salida del ' + fmt(r.cleanTaskDate) + ' sigue en Breezeway.' : ''))
  return lines.join('\n')
}
