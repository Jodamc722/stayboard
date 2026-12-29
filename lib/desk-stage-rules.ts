// OPS DESK RETHINK, PIECE 2 (Jon 12-18 20:42Z: "I don't know if any of the pushes actually took place"): ONE save model.
// Every desk change (drag to a person, a day or a time; bulk assign) is STAGED first, the same way the Scheduler
// stages a cleaner pick, and only reaches Breezeway when someone presses Push. The desk shows "N changes not pushed"
// and "Last push <time> by <name>". Pure, so tests run it (lib/__tests__/desk-stage.test.mjs).
//
// Stored in app_settings `desk_staged` = { [taskId]: StagedEntry } (capped) and `desk_push_log` = PushLogEntry[]
// (newest first, capped). `before` is what Breezeway said when the task was first staged; `patch` is only what
// differs from it, so dragging a task back to where it was un-stages it.

export const DESK_STAGED_KEY = 'desk_staged'
export const DESK_PUSH_LOG_KEY = 'desk_push_log'
export const DESK_STAGED_CAP = 400
export const DESK_PUSH_LOG_CAP = 100
export const DESK_PUSH_MAX = 60

export type StagePatch = { scheduled_date?: string; assignments?: number[]; scheduled_time?: string }
export type StageState = { date: string; ids: number[]; time: string }
/** `op: 'cancel'` (ops piece 1, 12-22): Push CANCELS the task in Breezeway (cancelBreezewayTask, read back) instead of
 *  patching it. Never for a departure clean (those can only be unassigned). Its before/after are the same state. */
export type StagedEntry = {
  taskId: string; listingId: string | null; name: string; kind: string; market: string
  before: StageState; after: StageState; names: string[]; by: string; at: string; op?: 'cancel'
  /** A team move that took the place of the owner's staged cancel (Vic 589): the owner's board says so. */
  replacedCancel?: boolean
}
/** `fails`: the reason for each task that did not go (ops desk audit 12-22: the counts alone lost why), at most PUSH_FAIL_CAP. */
export type PushFail = { taskId: string; name: string; reason: string }
export const PUSH_FAIL_CAP = 20
export type PushLogEntry = { at: string; by: string; market: string; tried: number; pushed: number; failed: number; fails?: PushFail[] }

const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every(x => b.includes(x))
const YMD = /^\d{4}-\d{2}-\d{2}$/

/** Read the stored map back, dropping anything malformed. */
export function readStaged(v: unknown): Record<string, StagedEntry> {
  const out: Record<string, StagedEntry> = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [k, e] of Object.entries(v as Record<string, any>)) {
    if (!/^\d{1,15}$/.test(k) || !e || typeof e !== 'object') continue
    const st = (s: any): StageState | null => s && YMD.test(String(s.date)) ? { date: String(s.date), ids: Array.isArray(s.ids) ? s.ids.map(Number).filter((n: number) => Number.isFinite(n) && n > 0) : [], time: String(s.time || '') } : null
    const before = st(e.before), after = st(e.after)
    if (!before || !after) continue
    out[k] = { taskId: k, listingId: e.listingId ? String(e.listingId) : null, name: String(e.name || ''), kind: String(e.kind || ''), market: String(e.market || ''),
      before, after, names: Array.isArray(e.names) ? e.names.map(String).slice(0, 3) : [], by: String(e.by || ''), at: String(e.at || ''), ...(e.op === 'cancel' ? { op: 'cancel' as const } : {}), ...(e.replacedCancel === true && e.op !== 'cancel' ? { replacedCancel: true } : {}) }
  }
  return out
}

/** The task as the desk should show it: Breezeway's state with any staged change on top. */
export function currentOf(mirror: StageState, staged: StagedEntry | undefined): StageState {
  return staged ? { ...staged.after } : { ...mirror }
}

/** The Breezeway patch a staged entry stands for (only what differs from `before`). */
export function patchOf(e: Pick<StagedEntry, 'before' | 'after'>): StagePatch {
  const p: StagePatch = {}
  if (e.after.date !== e.before.date) p.scheduled_date = e.after.date
  if (!sameSet(e.after.ids, e.before.ids)) p.assignments = e.after.ids
  if (e.after.time !== e.before.time && e.after.time) p.scheduled_time = e.after.time + ':00'
  return p
}

/** Stage a change. `mirror` = what Breezeway says now (only used the first time a task is staged). A change that puts
 *  the task back where Breezeway has it removes the entry. The map is capped (oldest dropped). */
export function stageChange(store: Record<string, StagedEntry>, x: { taskId: string; listingId: string | null; name: string; kind: string; market: string; mirror: StageState; after: StageState; names: string[]; by: string; at: string }, cap = DESK_STAGED_CAP): { store: Record<string, StagedEntry>; staged: boolean } {
  const out = { ...store }
  const prev = out[x.taskId]
  const before = prev ? prev.before : x.mirror
  delete out[x.taskId]
  const entry: StagedEntry = { taskId: x.taskId, listingId: x.listingId, name: x.name, kind: x.kind, market: x.market, before, after: x.after, names: x.names.slice(0, 3), by: x.by, at: x.at }
  // A move over a staged cancel replaces it (the move is what goes); the owner sees a hint, and it stays on later moves.
  if (prev && (prev.op === 'cancel' || prev.replacedCancel)) entry.replacedCancel = true
  if (!Object.keys(patchOf(entry)).length) return { store: out, staged: false }
  const keys = Object.keys(out).sort((a, b) => out[a].at.localeCompare(out[b].at))
  for (const k of keys.slice(0, Math.max(0, keys.length - cap + 1))) delete out[k]
  out[x.taskId] = entry
  return { store: out, staged: true }
}

/** A task the cancel may never touch: a departure clean (unassign only; deleting stays admin-only in Classic). */
export const CANCEL_REFUSED_KINDS = ['departures', 'strips']
/** Stage a CANCEL: replaces any staged move of the task (the task is going away, so a move would be moot). */
export function stageCancel(store: Record<string, StagedEntry>, x: { taskId: string; listingId: string | null; name: string; kind: string; market: string; mirror: StageState; by: string; at: string }, cap = DESK_STAGED_CAP): Record<string, StagedEntry> {
  const out = { ...store }
  delete out[x.taskId]
  const keys = Object.keys(out).sort((a, b) => out[a].at.localeCompare(out[b].at))
  for (const k of keys.slice(0, Math.max(0, keys.length - cap + 1))) delete out[k]
  out[x.taskId] = { taskId: x.taskId, listingId: x.listingId, name: x.name, kind: x.kind, market: x.market, before: x.mirror, after: x.mirror, names: [], by: x.by, at: x.at, op: 'cancel' }
  return out
}
/** Take back a staged cancel (Undo before Push). A staged move is left alone. */
export function unstageCancel(store: Record<string, StagedEntry>, taskId: string): { store: Record<string, StagedEntry>; removed: boolean } {
  if (store[taskId]?.op !== 'cancel') return { store, removed: false }
  const out = { ...store }; delete out[taskId]
  return { store: out, removed: true }
}

/** Tasks the BOARD cancelled on Push (app_settings desk_cancelled, Vic 589): only these can be reopened from the board,
 *  never a task staff or Upkeep cancelled in Breezeway. Kept 14 days. */
export const DESK_CANCELLED_KEY = 'desk_cancelled'
export const CANCELLED_KEEP_DAYS = 14
export type CancelledMap = Record<string, { by: string; at: string }>
export function readCancelled(v: unknown, now = Date.now()): CancelledMap {
  const out: CancelledMap = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [k, e] of Object.entries(v as Record<string, any>)) {
    const t = Date.parse(String(e?.at || ''))
    if (/^\d{1,15}$/.test(k) && Number.isFinite(t) && now - t < CANCELLED_KEEP_DAYS * 86400000) out[k] = { by: String(e?.by || ''), at: String(e.at) }
  }
  return out
}
export function recordCancelled(v: unknown, ids: string[], by: string, at: string, now = Date.now()): CancelledMap {
  const out = readCancelled(v, now)
  for (const id of ids) out[id] = { by, at }
  return out
}

/** The entries a Push takes: one market (or All), optionally only some tasks, oldest first, at most DESK_PUSH_MAX. */
export function pushBatch(store: Record<string, StagedEntry>, market: string, taskIds?: string[] | null, withCancels = false): StagedEntry[] {
  const want = taskIds && taskIds.length ? new Set(taskIds) : null
  // Staged cancels are the owner's preview (/ops) only: the team's desk Push leaves them alone (Vic rule for creates, 12-19).
  return Object.values(store)
    .filter(e => withCancels || e.op !== 'cancel')
    .filter(e => (market === 'All' || e.market === market || (market === 'NorthAll' && (e.market === 'Broward' || e.market === 'North'))) && (!want || want.has(e.taskId)))
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(0, DESK_PUSH_MAX)
}

/** Add one push to the log (newest first, capped). */
export function logPush(log: unknown, e: PushLogEntry, cap = DESK_PUSH_LOG_CAP): PushLogEntry[] {
  const cur = Array.isArray(log) ? log.filter(x => x && typeof x === 'object' && typeof x.at === 'string') as PushLogEntry[] : []
  const fails = (e.fails || []).slice(0, PUSH_FAIL_CAP).map(f => ({ taskId: String(f.taskId).slice(0, 80), name: String(f.name).slice(0, 120), reason: String(f.reason).slice(0, 200) }))
  return [{ ...e, ...(fails.length ? { fails } : { fails: undefined }) }, ...cur].slice(0, cap)
}

/** The stamp under the Push button: "Last push 3:12 PM by Ana · 14 of 15 in Breezeway". */
export function lastPushLine(log: PushLogEntry[], market: string, nowYmd: string): string {
  const e = log.find(x => market === 'All' || x.market === market || x.market === 'All')
  if (!e) return 'No desk push yet'
  const d = new Date(e.at)
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })
  const when = day === nowYmd ? time : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) + ' ' + time
  const who = e.by.split('@')[0].split(/[._\s]/)[0] || 'someone'
  return `Last push ${when} by ${who[0].toUpperCase() + who.slice(1)} · ${e.pushed} of ${e.tried} in Breezeway`
}
