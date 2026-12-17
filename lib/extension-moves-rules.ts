// A CLEAN MOVED BY AN EXTENSION LOSES ITS CLEANER (Jon, 2026-12-17: "If we have a extension and the clean is moved to
// the next day; the cleaner assigned should be removed in breezeway. Build this into the model and flag it as a moved
// clean due to extension"). Pure, so plain node can test it (lib/__tests__/extension-moves.test.mjs).
//
// HOW A MOVE IS SEEN. The mirror only keeps a task's date now, so the watch remembers the date it last saw for every
// open departure clean (app_settings `extension_moves`). A clean counts as moved BY AN EXTENSION when, between two
// looks: its date went LATER, and the new date is the check-out of the reservation it is linked to. A clean someone
// moved by hand (to a date that is not the check-out) is left alone. It is acted on only when it is still to do
// (not started, not finished) and has somebody on it: the cleaner is removed, the move is kept as a flag.
export const EXT_KEY = 'extension_moves'
export const KEEP_FLAGS_DAYS = 21
export type ExtTask = { id: string; date: string; status: string; dept: string; assignees: { id: number | null; name: string | null }[]; reservationId: string | null; homeId: number | null; name: string }
export type ExtFlag = { taskId: string; name: string; from: string; to: string; cleaners: string[]; at: string; removed: boolean; error?: string; reservationId: string | null }
export type ExtState = { seen: Record<string, string>; flags: ExtFlag[]; lastRun: string | null }

const YMD = /^\d{4}-\d{2}-\d{2}$/
const DONE = /start|progress|finish|complete|cancel|closed|done/i
export const isOpenClean = (t: Pick<ExtTask, 'dept' | 'status'>) => /housekeep|clean/i.test(t.dept || '') && !DONE.test(t.status || '')

export function cleanExtState(v: unknown): ExtState {
  const x = (v && typeof v === 'object' ? v : {}) as any
  const seen: Record<string, string> = {}
  if (x.seen && typeof x.seen === 'object') for (const [k, d] of Object.entries(x.seen)) if (YMD.test(String(d))) seen[String(k)] = String(d)
  const flags: ExtFlag[] = Array.isArray(x.flags) ? x.flags.filter((f: any) => f && f.taskId && YMD.test(String(f.from)) && YMD.test(String(f.to))) : []
  return { seen, flags, lastRun: typeof x.lastRun === 'string' ? x.lastRun : null }
}

/**
 * The cleans an extension just moved. `checkOut`: reservation id → its check-out date now. A task with no
 * remembered date is only remembered this time (the first run acts on nothing).
 */
export function findExtensionMoves(tasks: ExtTask[], seen: Record<string, string>, checkOut: Record<string, string>): { task: ExtTask; from: string }[] {
  const out: { task: ExtTask; from: string }[] = []
  for (const t of tasks) {
    const from = seen[t.id]
    if (!from || !YMD.test(t.date) || !(t.date > from)) continue
    if (!isOpenClean(t) || !t.reservationId) continue
    if (checkOut[t.reservationId] !== t.date) continue
    if (!t.assignees.length) continue
    out.push({ task: t, from })
  }
  return out
}

/** What to remember next: every open clean's date today; flags younger than KEEP_FLAGS_DAYS. */
export function nextExtState(tasks: ExtTask[], prev: ExtState, newFlags: ExtFlag[], nowIso: string): ExtState {
  const seen: Record<string, string> = {}
  for (const t of tasks) if (isOpenClean(t) && YMD.test(t.date)) seen[t.id] = t.date
  const cut = new Date(Date.parse(nowIso) - KEEP_FLAGS_DAYS * 86400000).toISOString()
  const flags = newFlags.concat(prev.flags.filter(f => f.at >= cut && !newFlags.some(n => n.taskId === f.taskId))).slice(0, 300)
  return { seen, flags, lastRun: nowIso }
}

const shortDay = (ymd: string) => { const d = new Date(ymd + 'T12:00:00Z'); return d.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }) }
/** The Slack line for the market's housekeeping room. */
export function extensionMessage(f: ExtFlag, unit: string): string {
  const who = f.cleaners.join(', ') || 'the cleaner'
  return ':arrow_right: *Moved clean · extension* — *' + unit + '* moved from ' + shortDay(f.from) + ' to ' + shortDay(f.to) + ' (guest extended). '
    + (f.removed ? who + ' was taken off it in Breezeway; assign it again for ' + shortDay(f.to) + '.' : 'Could not take ' + who + ' off it in Breezeway — please unassign by hand.')
}
