// THE ONBOARDING CLEAN FOR EVERY NEW LISTING, the runner (rules: lib/onboarding-auto-rules; Jon, 2026-12-21).
// Runs with the property programs (app/api/cron/site-programs), four times a day; ?dry=1 shows what it would do.
//
//   1. FILE    one unassigned "Onboarding clean" per new listing, dated two days before it goes live.
//   2. CHARGE  the listing's cleaning fee, once that clean is finished. No fee in Guesty yet = the clean is still made
//              and the charge waits (the billing desk already flags an unpriced onboarding clean).
//   3. LINES   a cost line typed in Breezeway on an onboarding clean after the nightly detail pull is read again: that
//              pull reads each task once, so a later line never reached the billing desk.
//
// FAILS CLOSED: a read that fails files and charges nothing this run. Switch: Upkeep → Automations.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting, getSettingFresh, setSetting } from './app-settings'
import { breezewayConfigured, createBreezewayTask, retrieveBreezewayTask } from './breezeway'
import { refreshFromBreezeway } from './breezeway-refresh'
import { listRecords, readRecord } from './owner-onboard-server'
import { unitsOf } from './owner-onboard'
import { taskCreatorOn } from './task-creators'
import { CLOUDBEDS_BUILDINGS_KEY, CLOUDBEDS_BUILDINGS_DEFAULT, isOutsideGuesty } from './task-guard-rules'
import {
  ONB_AUTO_KEY, ONB_AUTO_START, ONB_TASK_NAME, adjSettled, cleanState, hasLines, homeKey, isBillableOnboarding, isNewListing, onboardingPrice, planOnboardingCleans, taskToCharge,
  type AutoListing, type OnbTask, type WaitRow,
} from './onboarding-auto-rules'

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const HOLDS = ['confirmed', 'checked_in', 'checked_out']
const MAX_A_RUN = 15

export type OnbAutoResult = {
  ok: boolean; skipped?: string; error?: string
  filed: { listingId: string; name: string; date: string; taskId?: string }[]
  charged: { taskId: string; name: string; amount: number }[]
  waiting: WaitRow[]; failed: { name: string; error: string }[]
}

const must = <T,>(r: { data: T | null; error: any }, what: string): T => { if (r.error) throw new Error(what + ': ' + String(r.error.message || r.error).slice(0, 160)); return (r.data || []) as T }

async function allListings(): Promise<AutoListing[]> {
  const db = supabaseAdmin(), out: AutoListing[] = []
  for (let from = 0; ; from += 1000) {
    const rows = must(await db.from('guesty_listings').select('id,nickname,building,active:raw->active,listed:raw->isListed,created:raw->>createdAt,fee:raw->prices->cleaningFee').order('id').range(from, from + 999), 'listings') as any[]
    for (const r of rows) out.push({ id: String(r.id), name: String(r.nickname || ''), building: String(r.building || ''), active: r.active === true, listed: r.listed === true, createdAt: String(r.created || ''), fee: Number(r.fee) > 0 ? Number(r.fee) : null })
    if (rows.length < 1000) return out
  }
}

/** Listing id → live date, from the owner onboarding records. */
async function liveDates(): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const row of (await listRecords()).filter(r => !r.archived)) {
    const rec = await readRecord(row.code)
    const live = String(rec?.deal?.liveDate || '').slice(0, 10)
    if (!rec || !/^\d{4}-\d{2}-\d{2}$/.test(live)) continue
    for (const id of [rec.attach?.listingId, ...unitsOf(rec as any).map(u => u.listingId)]) if (id && !out[String(id)]) out[String(id)] = live
  }
  return out
}

export async function runOnboardingAuto(opts: { dryRun?: boolean } = {}): Promise<OnbAutoResult> {
  const out: OnbAutoResult = { ok: true, filed: [], charged: [], waiting: [], failed: [] }
  if (!breezewayConfigured()) return { ...out, skipped: 'Breezeway not configured' }
  if (!(await taskCreatorOn('onboardingCleans'))) return { ...out, skipped: 'off' }
  const db = supabaseAdmin(), today = todayET()
  try {
    const [listings, live, cloud, stateRaw] = await Promise.all([
      allListings(), liveDates(), getSetting<unknown>(CLOUDBEDS_BUILDINGS_KEY, CLOUDBEDS_BUILDINGS_DEFAULT), getSettingFresh<any>(ONB_AUTO_KEY, null),
    ])
    const state = cleanState(stateRaw)
    const outsideList = Array.isArray(cloud) ? cloud.map(String).filter(Boolean) : CLOUDBEDS_BUILDINGS_DEFAULT
    const fresh = listings.filter(l => l.active && isNewListing(l, live[l.id] || ''))
    if (!fresh.length) return out
    const ids = fresh.map(l => l.id)

    const props = must(await db.from('breezeway_properties').select('home_id,reference_property_id').in('reference_property_id', ids), 'homes') as any[]
    const homes: Record<string, number> = {}, listingOfHome: Record<string, string> = {}
    for (const p of props) if (Number(p.home_id) > 0) { homes[String(p.reference_property_id)] = Number(p.home_id); listingOfHome[String(p.home_id)] = String(p.reference_property_id) }

    // By listing or by home: a task made by hand in Breezeway can carry either one alone.
    const homeIds = Object.keys(listingOfHome)
    const cols = 'id,home_id,reference_property_id,name,type_department,status,scheduled_date,finished_at,rate_paid,costs:raw->costs,supplies:raw->supplies'
    const read = async (col: string, vals: any[]): Promise<any[]> => {
      if (!vals.length) return []
      const rows = must(await db.from('breezeway_tasks_sync').select(cols).in(col, vals).ilike('name', '%onboarding%').order('id').limit(900), 'tasks') as any[]
      if (rows.length >= 900) throw new Error('tasks: too many to read in one go')   // a cut list could hide the clean that is already there
      return rows
    }
    const rawTasks: Record<string, any> = {}
    for (const t of [...await read('reference_property_id', ids), ...await read('home_id', homeIds.map(Number))]) rawTasks[String(t.id)] = t
    const tasks: OnbTask[] = Object.values(rawTasks).map((t: any) => ({
      id: String(t.id), listingId: homes[String(t.reference_property_id)] || ids.includes(String(t.reference_property_id)) ? String(t.reference_property_id) : listingOfHome[String(t.home_id)] || '',
      name: String(t.name || ''), department: String(t.type_department || ''), status: String(t.status || ''), date: String(t.scheduled_date || '').slice(0, 10), finishedAt: t.finished_at ? String(t.finished_at) : null,
    }))

    // First stay per new listing, and whether the same home hosted guests under an older listing.
    const firstStay: Record<string, string> = {}, stayedBefore: Record<string, boolean> = {}
    for (const l of fresh) {
      if (state.made[l.id]) continue
      const f = must(await db.from('guesty_reservations').select('check_in').eq('listing_id', l.id).in('status', HOLDS).order('check_in').limit(1), 'stays') as any[]
      if (f[0]?.check_in) firstStay[l.id] = String(f[0].check_in).slice(0, 10)
      const key = homeKey(l.name)
      const older = listings.filter(o => o.id !== l.id && homeKey(o.name) === key && o.createdAt < l.createdAt).map(o => o.id)
      if (older.length) stayedBefore[l.id] = (must(await db.from('guesty_reservations').select('id').in('listing_id', older).in('status', HOLDS).lte('check_in', today).limit(1), 'older stays') as any[]).length > 0
      if (!stayedBefore[l.id] && l.name) stayedBefore[l.id] = (must(await db.from('guesty_reservations').select('id').eq('listing_name', l.name).neq('listing_id', l.id).in('status', HOLDS).lte('check_in', today).limit(1), 'older stays') as any[]).length > 0
    }

    const plan = planOnboardingCleans({ today, listings, live, homes, firstStay, stayedBefore, tasks, made: state.made, outside: (b, n) => isOutsideGuesty(b, n, outsideList) })
    out.waiting = plan.wait
    // Written down after every one: a run cut short must not forget a clean it filed.
    const save = async () => { const s = await setSetting(ONB_AUTO_KEY, state, 'onboarding-cleans'); if (!s.ok) throw new Error('could not record it: ' + s.error) }

    // 1. FILE
    for (const p of plan.file.slice(0, MAX_A_RUN)) {
      if (opts.dryRun) { out.filed.push({ listingId: p.listingId, name: p.name, date: p.date }); continue }
      const r = await createBreezewayTask({
        home_id: p.homeId, name: ONB_TASK_NAME, type_department: 'housekeeping', type_priority: 'normal', scheduled_date: p.date,
        description: 'Full clean of the whole home before its first guest. Please use this task for the clean, not a departure clean.\n\nOffice: Lighthouse adds the owner charge when this is finished, so no cost line is needed here.',
        source: 'onboarding-cleans', by: 'Lighthouse',
      })
      if (!r.ok || !r.data?.id) { out.failed.push({ name: p.name, error: 'Breezeway ' + r.status + ' ' + String(r.text || '').slice(0, 120) }); continue }
      state.made[p.listingId] = { taskId: String(r.data.id), date: p.date }
      out.filed.push({ listingId: p.listingId, name: p.name, date: p.date, taskId: String(r.data.id) })
      await save()
    }

    // 2. CHARGE
    const billable = tasks.filter(isBillableOnboarding)
    const adjs: Record<string, any> = {}
    if (billable.length) for (const a of must(await db.from('billing_adjustments').select('*').in('task_id', billable.map(t => t.id)), 'billing') as any[]) adjs[String(a.task_id)] = a
    for (const l of fresh) {
      const mine = tasks.filter(t => t.listingId === l.id)
      const t = taskToCharge(mine, x => state.billed[x.id] != null || adjSettled(adjs[x.id]) || hasLines(rawTasks[x.id]))
      if (!t) continue
      const price = onboardingPrice(l)
      if (price.amount == null) { out.waiting.push({ listingId: l.id, name: l.name, why: 'clean finished, not charged: ' + price.why }); continue }
      if (opts.dryRun) { out.charged.push({ taskId: t.id, name: l.name, amount: price.amount }); continue }
      // Asked of Breezeway itself, in case a line was typed in the last few minutes.
      const now = await retrieveBreezewayTask(t.id)
      if (!now.ok || !now.data) { out.failed.push({ name: l.name, error: 'could not re-read the clean before charging it' }); continue }
      if (hasLines(now.data)) continue
      const w = await db.from('billing_adjustments').upsert({ task_id: t.id, override_amount: price.amount, note: 'Onboarding clean at the ' + price.why, updated_by: 'onboarding-cleans', updated_at: new Date().toISOString() }, { onConflict: 'task_id' })
      if (w.error) { out.failed.push({ name: l.name, error: 'billing: ' + w.error.message }); continue }
      state.billed[t.id] = price.amount
      out.charged.push({ taskId: t.id, name: l.name, amount: price.amount })
      await save()
    }

    // 3. LINES
    if (!opts.dryRun) await rereadLateLines(db)
  } catch (e: any) { return { ...out, ok: false, error: String(e?.message || e).slice(0, 200) } }
  return { ...out, ok: !out.failed.length }
}

/** Onboarding cleans whose Breezeway cost lines are newer than the billing desk's copy. */
async function rereadLateLines(db: any) {
  const rows = must(await db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,finished_at,costs:raw->costs').ilike('name', '%onboarding%').gte('scheduled_date', ONB_AUTO_START).limit(500), 'late lines') as any[]
  const withLines = rows.filter(t => Array.isArray(t.costs) && t.costs.length)
  if (!withLines.length) return
  const have: Record<string, string> = {}
  for (const d of must(await db.from('breezeway_billing_details').select('task_id,costs').in('task_id', withLines.map(t => String(t.id))), 'billing detail') as any[]) have[String(d.task_id)] = sum(d.costs)
  // No row yet = the nightly pull will read it whole.
  for (const t of withLines) if (have[String(t.id)] != null && have[String(t.id)] !== sum(t.costs)) await refreshFromBreezeway(db, String(t.id))
}
const sum = (costs: any): string => (Array.isArray(costs) ? costs : []).reduce((s: number, c: any) => s + (Number(c?.cost) || 0), 0).toFixed(2) + '|' + (Array.isArray(costs) ? costs.length : 0)
