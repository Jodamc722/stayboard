// START HERE on BFC units (Jon 2026-12-15). Rules in lib/bfc-start-here-rules.ts. Runs in the morning suggestions
// cron (6:36 AM ET), behind its own switch: taskAutomation.bfcStartHere.enabled (off by default). It only adds a note to
// the top of a task's description; it never moves, reassigns, closes or creates a task.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { breezewayConfigured, retrieveBreezewayTask, updateBreezewayTask } from './breezeway'
import { getOpsPresets } from './app-settings'
import { untrackedRegex } from './ops-presets'
import { isLiveStay } from './stay-status'
import { getTaskAutomation } from './auto-inspections'
import { TASK_DONE_RE } from './task-categories'
import { vacantSince, pickStartHere, type Stay, type OpenClean } from './bfc-start-here-rules'

const str = (v: any): string => (v == null ? '' : String(v))
const TASK_CAP = 500, STAY_CAP = 5000, FRESH_MS = 3 * 3600000
const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)

export type StartHereRun = { ok: boolean; enabled: boolean; found: number; noted: { id: string; unit: string; since: string }[]; skipped: { marked: number; vendor: number; overCap: number }; failed: { id: string; error: string }[]; error?: string }

export async function startHereOnBfc(opts: { dryRun?: boolean; nowMs?: number } = {}): Promise<StartHereRun> {
  const cfg = (await getTaskAutomation()).bfcStartHere
  const base: StartHereRun = { ok: true, enabled: cfg.enabled, found: 0, noted: [], skipped: { marked: 0, vendor: 0, overCap: 0 }, failed: [] }
  if (!cfg.enabled && !opts.dryRun) return base
  try {
    const db = supabaseAdmin()
    const today = ymd(new Date(opts.nowMs ?? Date.now()))
    const back = ymd(new Date(Date.parse(today + 'T12:00:00Z') - 30 * 86400000))
    const { data: tasks, error } = await db.from('breezeway_tasks_sync')
      .select('id,reference_property_id,name,status,scheduled_date,finished_at')
      .eq('scheduled_date', today).ilike('name', '%clean%').limit(TASK_CAP)
    if (error) return { ...base, ok: false, error: error.message }
    // FAIL CLOSED (Vic 12-15): a partial read must never make an occupied unit look empty.
    if ((tasks || []).length >= TASK_CAP) return { ...base, ok: false, error: 'Task read hit its cap, so no note was added.' }
    const open = ((tasks || []) as any[]).filter(t => !t.finished_at && !TASK_DONE_RE.test(str(t.status)) && !/delete|cancel/i.test(str(t.status))
      && /departure clean|turnover clean/i.test(str(t.name)) && t.reference_property_id)
    if (!open.length) return base
    const ids = Array.from(new Set(open.map(t => str(t.reference_property_id))))
    const [lRes, rRes, presets] = await Promise.all([
      db.from('guesty_listings').select('id,nickname,title,building').in('id', ids).limit(1000),
      // Stays touching the last 30 days on these units: enough to see the last checkout and last night.
      db.from('guesty_reservations').select('listing_id,check_in,check_out,status').in('listing_id', ids).gte('check_out', back).lte('check_in', today).limit(STAY_CAP),
      getOpsPresets(),
    ])
    if (rRes.error) return { ...base, ok: false, error: 'Could not read stays, so no note was added.' }
    if ((rRes.data || []).length >= STAY_CAP) return { ...base, ok: false, error: 'Stay read hit its cap, so no note was added.' }
    // FRESH STAYS ONLY (Vic 12-15): a late booking not yet mirrored would read as vacant. The Guesty mirror must have
    // written within the last 3 h, or nothing is noted.
    const { data: fr } = await db.from('guesty_reservations').select('synced_at').order('synced_at', { ascending: false, nullsFirst: false }).limit(1)
    const last = Date.parse(str((fr || [])[0]?.synced_at))
    if (!Number.isFinite(last) || (opts.nowMs ?? Date.now()) - last > FRESH_MS) return { ...base, ok: false, error: 'Guesty stays not synced in the last 3 h, so no note was added.' }
    const UNTRACKED = untrackedRegex(presets.vendorBuildings)
    const L: Record<string, { unit: string; building: string }> = {}
    for (const l of ((lRes.data || []) as any[])) L[str(l.id)] = { unit: str(l.nickname || l.title) || 'Unit', building: str(l.building) }
    const stays: Stay[] = ((rRes.data || []) as any[]).filter(r => isLiveStay(r.status))
      .map(r => ({ listingId: str(r.listing_id), checkIn: str(r.check_in).slice(0, 10), checkOut: str(r.check_out).slice(0, 10) }))
    const bfc = open.filter(t => vacantSince(str(t.reference_property_id), today, stays))
    base.found = bfc.length
    if (!bfc.length) return base
    if (!breezewayConfigured()) return { ...base, ok: false, error: 'Breezeway is not configured.' }
    // The description lives in Breezeway, not the mirror: read each candidate (bounded by the cap + a margin).
    const cleans: OpenClean[] = []
    const names: Record<string, string> = {}
    for (const t of bfc.slice(0, cfg.maxPerRun + 20)) {
      const r = await retrieveBreezewayTask(str(t.id)).catch(() => null)
      if (!r?.ok || !r.data) { base.failed.push({ id: str(t.id), error: 'read ' + (r?.status ?? 'failed') }); continue }
      const bt: any = r.data.task || r.data
      names[str(t.id)] = str(bt.name || t.name) || 'Departure clean'
      const lid = str(t.reference_property_id)
      cleans.push({ id: str(t.id), listingId: lid, unit: L[lid]?.unit || 'Unit', description: str(bt.description) })
    }
    const isVendor = (unit: string) => UNTRACKED.test(unit) || Object.values(L).some(x => x.unit === unit && UNTRACKED.test(x.building))
    const pick = pickStartHere({ today, cleans, stays, isVendor, max: cfg.maxPerRun })
    base.skipped = pick.skipped
    if (opts.dryRun) return { ...base, noted: pick.notes.map(n => ({ id: n.id, unit: n.unit, since: n.since })) }
    for (const n of pick.notes) {
      const r = await updateBreezewayTask(n.id, { name: names[n.id], description: n.description }).catch((e: any) => ({ ok: false, status: 0, text: String(e?.message || e) } as any))
      if (r.ok) base.noted.push({ id: n.id, unit: n.unit, since: n.since })
      else base.failed.push({ id: n.id, error: `${r.status} ${str(r.text).slice(0, 80)}` })
    }
    return base
  } catch (e: any) {
    return { ...base, ok: false, error: String(e?.message || e).slice(0, 160) }
  }
}
