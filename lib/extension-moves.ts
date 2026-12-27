// EXTENSION MOVES, EACH BREEZEWAY SYNC (rules and words: lib/extension-moves-rules.ts; Jon, 2026-12-17).
// After the task mirror is refreshed: every open departure clean whose date an extension pushed later has its cleaner
// taken off in Breezeway, the move is kept as a flag (the boards read it), and the market's housekeeping room is told.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { getSettingFresh, setSetting } from './app-settings'
import { updateBreezewayTask } from './breezeway'
import { getSlackRules, groupForBuilding, channelFor } from './slack-rules'
import { draft } from './slack-queue'
import { rollupBuilding } from './optimize-score'
import { recordRun } from './automation-runs'
import { extensionText } from './eve/teammate-voice'
import { EXT_KEY, cleanExtState, findExtensionMoves, nextExtState, shortDay, type ExtTask, type ExtFlag } from './extension-moves-rules'

const str = (v: any) => (v == null ? '' : String(v)).trim()
const ymd = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)

export async function runExtensionMoves(opts: { dry?: boolean } = {}): Promise<{ ok: boolean; moved: number; removed: number; error?: string; flags?: ExtFlag[] }> {
  const started = Date.now()
  try {
    const db = supabaseAdmin()
    const rows = await pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,status,type_department,scheduled_date,assignees,linked_reservation_id,home_id')
      .eq('type_department', 'housekeeping').gte('scheduled_date', ymd(-2)).lte('scheduled_date', ymd(90)).order('id').range(a, b))
    const tasks: ExtTask[] = rows.rows.map((r: any) => ({
      id: str(r.id), date: str(r.scheduled_date).slice(0, 10), status: str(r.status), dept: str(r.type_department), name: str(r.name),
      assignees: Array.isArray(r.assignees) ? r.assignees : [], reservationId: r.linked_reservation_id ? str(r.linked_reservation_id) : null, homeId: r.home_id ?? null,
    }))
    const state = cleanExtState(await getSettingFresh<unknown>(EXT_KEY, null))
    // Only reservations of cleans whose date went later need their check-out read.
    const later = tasks.filter(t => state.seen[t.id] && t.date > state.seen[t.id] && t.reservationId)
    const resIds = Array.from(new Set(later.map(t => t.reservationId as string)))
    const checkOut: Record<string, string> = {}, listingOf: Record<string, string> = {}
    if (resIds.length) {
      const { data } = await db.from('guesty_reservations').select('id, listing_id, check_out').in('id', resIds)
      for (const r of data || []) { checkOut[str(r.id)] = str(r.check_out).slice(0, 10); listingOf[str(r.id)] = str(r.listing_id) }
    }
    const moves = findExtensionMoves(tasks, state.seen, checkOut)
    const nowIso = new Date().toISOString()
    const flags: ExtFlag[] = []
    if (moves.length) {
      const lids = Array.from(new Set(moves.map(m => listingOf[m.task.reservationId as string]).filter(Boolean)))
      const { data: ls } = lids.length ? await db.from('guesty_listings').select('id, nickname, title, building').in('id', lids) : { data: [] as any[] }
      const lmap = new Map<string, any>((ls || []).map((l: any) => [str(l.id), l]))
      const rules = await getSlackRules()
      for (const m of moves) {
        const t = m.task
        const cleaners = t.assignees.map(a => str(a.name)).filter(Boolean)
        let removed = false, error: string | undefined
        if (!opts.dry) {
          // An empty list replaces the assignees: nobody is on the clean until it is planned again.
          const r = await updateBreezewayTask(t.id, { assignments: [] })
          removed = r.status >= 200 && r.status < 300
          if (!removed) error = ('Breezeway ' + r.status + ': ' + str(r.text)).slice(0, 160)
          else await db.from('breezeway_tasks_sync').update({ assignees: [], assignee_id: null, assignee_name: null, assignee_count: 0 }).eq('id', t.id)
        }
        const f: ExtFlag = { taskId: t.id, name: t.name, from: m.from, to: t.date, cleaners, at: nowIso, removed, error, reservationId: t.reservationId }
        flags.push(f)
        if (opts.dry) continue
        const l = lmap.get(listingOf[t.reservationId as string] || '')
        const unit = l ? (str(l.nickname) || str(l.title)) : t.name
        const building = l ? rollupBuilding(l.building, unit) : null
        const ch = channelFor(rules, groupForBuilding(rules, building), 'housekeeping')
        if (ch) await draft({ eventKey: 'extension_move', groupKey: 'ext-move:' + t.id + ':' + t.date, building, channelId: ch, body: extensionText({ unit, from: shortDay(f.from), to: shortDay(f.to), cleaners: f.cleaners, removed: f.removed }), summary: 'Moved clean (extension): ' + unit + ' ' + m.from + ' → ' + t.date, itemCount: 1 }, rules).catch(() => null)
      }
    }
    if (!opts.dry) await setSetting(EXT_KEY, nextExtState(tasks, state, flags, nowIso), 'extension-moves')
    const removedN = flags.filter(f => f.removed).length
    if (!opts.dry && moves.length) recordRun({ name: 'extension-moves', ok: removedN === flags.length, itemCount: flags.length, detail: { flags: flags.map(f => ({ id: f.taskId, from: f.from, to: f.to, removed: f.removed })) }, error: flags.find(f => f.error)?.error || null, ms: Date.now() - started })
    return { ok: true, moved: flags.length, removed: removedN, flags }
  } catch (e: any) {
    return { ok: false, moved: 0, removed: 0, error: String(e?.message || e).slice(0, 200) }
  }
}

/** The flags the boards read: task id → the move. */
export async function extensionFlags(): Promise<Record<string, { from: string; to: string; cleaners: string[] }>> {
  const s = cleanExtState(await getSettingFresh<unknown>(EXT_KEY, null).catch(() => null))
  const out: Record<string, { from: string; to: string; cleaners: string[] }> = {}
  for (const f of s.flags) out[f.taskId] = { from: f.from, to: f.to, cleaners: f.cleaners }
  return out
}
