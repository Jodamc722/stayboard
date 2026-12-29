// THE ONBOARDING TASKS FOR EVERY NEW LISTING, the runner (rules: lib/onboarding-auto-rules; Jon, 2026-12-21 and 12-29).
// Runs with the property programs (app/api/cron/site-programs), four times a day; ?dry=1 shows what it would do.
//
//   1. FILE    unassigned in Breezeway, as soon as the listing has a home there: the onboarding clean, the walkthrough,
//              and one check per open problem on the unit's onboarding record.
//   2. CHARGE  OFF (task_creators.onboardingCharge) until Jon turns it on. On = the listing's cleaning fee goes on the
//              finished clean. No fee in Guesty yet = the charge waits.
//   3. LINES   a cost line typed in Breezeway on an onboarding clean after the nightly detail pull is read again: that
//              pull reads each task once, so a later line never reached the billing desk.
//
// Moving unfinished ones to the next day is lib/onboarding-cleans, in the same run.
// FAILS CLOSED: a read that fails files and charges nothing this run. Switches: Upkeep → Automations.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting, getSettingFresh, setSetting } from './app-settings'
import { breezewayConfigured, bzApi, createBreezewayTask, retrieveBreezewayTask } from './breezeway'
import { refreshFromBreezeway } from './breezeway-refresh'
import { listRecords, readRecord } from './owner-onboard-server'
import { unitsOf } from './owner-onboard'
import { getTaskCreators, taskCreatorOn } from './task-creators'
import { noCodes } from './briefs/field-recap'
import { CLOUDBEDS_BUILDINGS_KEY, CLOUDBEDS_BUILDINGS_DEFAULT, isOutsideGuesty } from './task-guard-rules'
import {
  ONB_AUTO_KEY, ONB_AUTO_START, adjSettled, cleanState, hasLines, homeKey, isBillableOnboarding, isNewListing, onboardingPrice, planOnboarding, taskText, taskToCharge, unitOfTodo,
  type AutoListing, type FilePlan, type OnbTask, type OnbTodo, type Stay, type WaitRow,
} from './onboarding-auto-rules'

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const HOLDS = ['confirmed', 'checked_in', 'checked_out']
const MAX_A_RUN = 20

export type OnbAutoResult = {
  ok: boolean; skipped?: string; error?: string
  filed: { listingId: string; name: string; task: string; date: string; taskId?: string }[]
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

type Records = { live: Record<string, string>; known: Record<string, boolean>; unitsOfCode: Record<string, string[]> }
/** The owner onboarding records: live date per listing, which listings are on one, and each record's listings. */
async function records(): Promise<Records> {
  const out: Records = { live: {}, known: {}, unitsOfCode: {} }
  for (const row of (await listRecords()).filter(r => !r.archived)) {
    const rec = await readRecord(row.code)
    if (!rec) continue
    const ids = Array.from(new Set([rec.attach?.listingId, ...unitsOf(rec as any).map(u => u.listingId)].filter(Boolean).map(String)))
    out.unitsOfCode[row.code] = ids
    const live = String(rec.deal?.liveDate || '').slice(0, 10)
    for (const id of ids) { out.known[id] = true; if (/^\d{4}-\d{2}-\d{2}$/.test(live) && !out.live[id]) out.live[id] = live }
  }
  return out
}

/** Open to-dos written on the records of these listings. A door code in one never reaches a task: such a title is left
 *  out, such a detail is dropped. */
async function openTodos(db: any, rec: Records, fresh: AutoListing[]): Promise<OnbTodo[]> {
  const names = new Map(fresh.map(l => [l.id, l.name]))
  const codes = Object.keys(rec.unitsOfCode).filter(c => rec.unitsOfCode[c].some(id => names.has(id)))
  if (!codes.length) return []
  const rows = must(await db.from('owner_todos').select('id,oo_code,property,title,detail,priority,created_at').in('oo_code', codes).eq('status', 'open').is('deleted_at', null).order('created_at').limit(500), 'to-dos') as any[]
  return rows.map((t): OnbTodo => {
    const title = String(t.title || '').trim(), detail = String(t.detail || '').trim()
    // Every unit of the record is offered, so a to-do for an older unit is not put on the new one.
    const listingId = noCodes(title) === title ? unitOfTodo(String(t.property || ''), rec.unitsOfCode[String(t.oo_code)].map(id => ({ listingId: id, name: names.get(id) || '' }))) : ''
    return { id: String(t.id), listingId, title, detail: noCodes(detail) === detail ? detail : '', priority: String(t.priority || ''), createdAt: String(t.created_at || '') }
  }).filter(t => names.has(t.listingId))
}

/** Breezeway homes of listings our copy of its property list does not know yet: asked of Breezeway itself, and written
 *  to the copy the way lib/agent-ops does. No answer = they wait for the next run. */
async function newHomes(db: any, ids: string[], dry: boolean): Promise<Record<string, number>> {
  const out: Record<string, number> = {}, want = new Set(ids)
  for (let page = 1; page <= 10 && want.size; page++) {
    const r = await bzApi(`/property?limit=100&page=${page}`)
    if (!r.ok) break
    const arr: any[] = Array.isArray(r.data) ? r.data : Array.isArray(r.data?.results) ? r.data.results : Array.isArray(r.data?.data) ? r.data.data : []
    for (const p of arr) {
      const id = String(p?.reference_property_id || '')
      if (!want.has(id) || !(Number(p.id) > 0)) continue
      out[id] = Number(p.id); want.delete(id)
      if (!dry) await db.from('breezeway_properties').upsert({ home_id: Number(p.id), reference_property_id: id, name: p.name || null, status: p.status || null, updated_at: new Date().toISOString() }, { onConflict: 'home_id' }).then(() => {}, () => {})
    }
    if (arr.length < 100) break
  }
  return out
}

export async function runOnboardingAuto(opts: { dryRun?: boolean } = {}): Promise<OnbAutoResult> {
  const out: OnbAutoResult = { ok: true, filed: [], charged: [], waiting: [], failed: [] }
  if (!breezewayConfigured()) return { ...out, skipped: 'Breezeway not configured' }
  if (!(await taskCreatorOn('onboardingCleans'))) return { ...out, skipped: 'off' }
  const db = supabaseAdmin(), today = todayET()
  try {
    const [listings, rec, cloud, stateRaw] = await Promise.all([
      allListings(), records(), getSetting<unknown>(CLOUDBEDS_BUILDINGS_KEY, CLOUDBEDS_BUILDINGS_DEFAULT), getSettingFresh<any>(ONB_AUTO_KEY, null),
    ])
    const state = cleanState(stateRaw), live = rec.live
    const outsideList = Array.isArray(cloud) ? cloud.map(String).filter(Boolean) : CLOUDBEDS_BUILDINGS_DEFAULT
    const fresh = listings.filter(l => l.active && isNewListing(l, live[l.id] || ''))
    if (!fresh.length) return out
    const ids = fresh.map(l => l.id)

    const props = must(await db.from('breezeway_properties').select('home_id,reference_property_id').in('reference_property_id', ids), 'homes') as any[]
    const homes: Record<string, number> = {}, listingOfHome: Record<string, string> = {}
    for (const p of props) if (Number(p.home_id) > 0) { homes[String(p.reference_property_id)] = Number(p.home_id); listingOfHome[String(p.home_id)] = String(p.reference_property_id) }
    const homeless = ids.filter(id => !homes[id])
    if (homeless.length) for (const [id, home] of Object.entries(await newHomes(db, homeless, !!opts.dryRun))) { homes[id] = home; listingOfHome[String(home)] = id }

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

    // The held stays of each new listing, and whether the same home hosted guests under an older listing.
    const stays: Record<string, Stay[]> = {}, stayedBefore: Record<string, boolean> = {}
    for (const l of fresh) {
      stays[l.id] = (must(await db.from('guesty_reservations').select('check_in,check_out').eq('listing_id', l.id).in('status', HOLDS).order('check_in').limit(200), 'stays') as any[])
        .map(r => ({ checkIn: String(r.check_in || '').slice(0, 10), checkOut: String(r.check_out || '').slice(0, 10) })).filter(r => r.checkIn)
      const key = homeKey(l.name)
      const older = listings.filter(o => o.id !== l.id && homeKey(o.name) === key && o.createdAt < l.createdAt).map(o => o.id)
      if (older.length) stayedBefore[l.id] = (must(await db.from('guesty_reservations').select('id').in('listing_id', older).in('status', HOLDS).lte('check_in', today).limit(1), 'older stays') as any[]).length > 0
      if (!stayedBefore[l.id] && l.name) stayedBefore[l.id] = (must(await db.from('guesty_reservations').select('id').eq('listing_name', l.name).neq('listing_id', l.id).in('status', HOLDS).lte('check_in', today).limit(1), 'older stays') as any[]).length > 0
    }

    const todos = await openTodos(db, rec, fresh)
    const charges = (await getTaskCreators()).onboardingCharge === true
    const plan = planOnboarding({ today, listings, live, known: rec.known, homes, stays, stayedBefore, tasks, todos, state, outside: (b, n) => isOutsideGuesty(b, n, outsideList) })
    out.waiting = plan.wait
    // Written down after every one: a run cut short must not forget a task it filed.
    const save = async () => { const s = await setSetting(ONB_AUTO_KEY, state, 'onboarding-cleans'); if (!s.ok) throw new Error('could not record it: ' + s.error) }

    // 1. FILE
    const remember = (p: FilePlan, taskId: string) => { (p.kind === 'clean' ? state.made : p.kind === 'walk' ? state.walk : state.checks)[p.todoId || p.listingId] = { taskId, date: p.date } }
    for (const p of plan.file.slice(0, MAX_A_RUN)) {
      const row = { listingId: p.listingId, name: p.name, task: p.task, date: p.date }
      if (opts.dryRun) { out.filed.push(row); continue }
      const r = await createBreezewayTask({
        home_id: p.homeId, name: p.task, type_department: p.kind === 'clean' ? 'housekeeping' : 'inspection', type_priority: p.kind === 'clean' ? 'normal' : 'high', scheduled_date: p.date,
        description: taskText(p, charges), template_id: null, source: 'onboarding-cleans', by: 'Lighthouse',
      })
      if (!r.ok || !r.data?.id) { out.failed.push({ name: p.name, error: p.task + ': Breezeway ' + r.status + ' ' + String(r.text || '').slice(0, 120) }); continue }
      remember(p, String(r.data.id))
      out.filed.push({ ...row, taskId: String(r.data.id) })
      await save()
    }

    // 2. CHARGE
    const billable = charges ? tasks.filter(isBillableOnboarding) : []
    const adjs: Record<string, any> = {}
    if (billable.length) for (const a of must(await db.from('billing_adjustments').select('*').in('task_id', billable.map(t => t.id)), 'billing') as any[]) adjs[String(a.task_id)] = a
    if (charges) for (const l of fresh) {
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
