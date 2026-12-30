// THE "EXPECTED TIME" BLOCK IN BREEZEWAY (Jon 12-30: "It should also show the expected hours to clean that unit in the
// actual Breezeway task." Shape agreed with Hazel/Bree; rules in lib/expected-hours-rules). Two writers, both behind
// app_settings expected_hours.taskLine (default off):
//   1. the Scheduler push (app/api/schedule/assign) puts the block in with the assignment it already writes;
//   2. the evening pass (app/api/cron/expected-task-line) refreshes tomorrow's open departure cleans, so a clean
//      assigned in Breezeway directly, or re-shared, still reads right.
// Description only: no assignee, date or status is ever changed here, so the task guard (which judges where and when
// a task lands) has nothing to judge. Our text goes through noCodes(cleanText()); text outside the envelope is kept.
import 'server-only'
import { getSettingFresh, getSetting } from './app-settings'
import { getDrrKpi } from './drr-kpi'
import { unitKey } from './drr-kpi-rules'
import { liveListings } from './multical-data'
import { getTaskAutomation } from './auto-inspections'
import { nameMatches } from './person-name'
import { listBreezewayPeople, retrieveBreezewayTask, updateBreezewayTask } from './breezeway'
import { cleanText } from './api-v1-text'
import { noCodes } from './briefs/field-recap'
import { expectedHours } from './expected-hours'
import { EXPECTED_HOURS_KEY, readExpectedCfg, allowOf, notFieldOf, expectedTaskBlock, withExpectedBlock, taskPlan } from './expected-hours-rules'

const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
export const safeBlock = (b: string) => noCodes(cleanText(b) || '')

/** For the Scheduler push: null when the switch is off or Eric's feed is not current. */
export async function taskLineCtx(force = false) {
  const cfg = readExpectedCfg(await getSettingFresh<any>(EXPECTED_HOURS_KEY, null).catch(() => null))
  if (!cfg.taskLine && !force) return null
  const drr = await getDrrKpi()
  if (!drr.ok) return null
  const allow = allowOf(cfg, drr.meta && typeof drr.meta === 'object' ? (drr.meta as any) : null)
  const units = await liveListings()
  const minBy: Record<string, number> = {}
  for (const u of units) { const m = drr.unitMin.get(unitKey(u.unit)); if (m != null) minBy[u.listingId] = m }
  const [auto, kpiCfg] = await Promise.all([getTaskAutomation().catch(() => null), getSetting<any>('hk_kpi_alerts', null).catch(() => null)])
  const list = (x: any): string[] => (Array.isArray(x) ? x.map(str).filter(Boolean).slice(0, 50) : [])
  const notField = notFieldOf({ sup: Object.values(auto?.supervisors || {}).map(str).filter(Boolean), list: [...list(kpiCfg?.outsideBreezeway), ...list(kpiCfg?.excludeStaff)] }, nameMatches)
  let roster: Record<number, string> | null = null
  const nameOf = async (id: number) => {
    if (!roster) { roster = {}; try { for (const p of await listBreezewayPeople()) roster[Number((p as any).id)] = str((p as any).name) } catch { /* unknown names count as field */ } }
    return roster[id] || ''
  }
  /** The block for a listing pushed to these Breezeway person ids, or null (no DRR time). */
  async function blockFor(listingId: string, ids: number[]): Promise<string | null> {
    const m = minBy[listingId]
    if (m == null) return null
    let n = 0
    for (const id of ids) { const nm = await nameOf(id); if (!nm || !notField(nm)) n++ }
    return safeBlock(expectedTaskBlock(m, allow, Math.max(1, n)))
  }
  return { allow, blockFor }
}

/** The evening pass for one day. dry = the plan only (task id, changed, our block; never the task's own text), nothing written. */
export async function stampDay(date: string, opts: { dry: boolean; max?: number }) {
  const day = await expectedHours(date, 'All')
  if (!day.drrOk) return { ok: false, error: "Eric's DRR feed is not current; nothing written" }
  const plan = taskPlan(day)
  const ids = Object.keys(plan).slice(0, opts.max ?? 150)
  const out: { id: string; changed: boolean; block?: string; error?: string }[] = []
  for (const id of ids) {
    const p = plan[id]
    const block = safeBlock(expectedTaskBlock(p.min, day.allow, p.people))
    try {
      const cur = await retrieveBreezewayTask(id)
      const t: any = cur && (cur as any).data
      if (!cur.ok || !t?.id) { out.push({ id, changed: false, error: 'could not read the task' }); continue }
      const before = str(t.description)
      const next = withExpectedBlock(before, block)
      // Vic 12-30: never cut the team's own text to fit; a description that would run long is left alone.
      if (next.length > 3500) { out.push({ id, changed: false, error: 'description too long; skipped' }); continue }
      if (next === before.trim()) { out.push({ id, changed: false }); continue }
      if (opts.dry) { out.push({ id, changed: true, block }); continue }
      // Vic 12-30: re-read right before the write; if anyone changed the text outside our envelope since, skip it.
      const again = await retrieveBreezewayTask(id)
      const t2: any = again && (again as any).data
      if (!again.ok || !t2?.id || withExpectedBlock(str(t2.description), null) !== withExpectedBlock(before, null)) { out.push({ id, changed: false, error: 'edited meanwhile; skipped' }); continue }
      const r = await updateBreezewayTask(id, { description: next })
      out.push(r.ok ? { id, changed: true } : { id, changed: false, error: 'Breezeway ' + r.status })
    } catch (e: any) { out.push({ id, changed: false, error: String(e?.message || e).slice(0, 120) }) }
  }
  return { ok: true, date, dry: opts.dry, planned: ids.length, changed: out.filter(x => x.changed).length, failed: out.filter(x => x.error).length, tasks: out }
}
