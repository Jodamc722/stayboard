// CLEANS LEFT BEHIND BY A BOOKING THAT CHANGED, after each Breezeway sync (rules and words: lib/clean-fix-rules.ts;
// Jon, 2026-12-23). A clean on a day nobody leaves moves to the next checkout, or goes when that checkout already has one;
// a second empty clean for the same checkout goes. Every change is kept in app_settings `clean_fix`, in the creation log
// and as a receipt, and the market's housekeeping room is told. Switch: Upkeep → Automations → "Cleans on changed bookings".
//
// SLOW ON PURPOSE. A wrong clean must be seen on two runs (25+ minutes apart). Then the bookings behind it are read again
// from Guesty, the plan is made again, and the task is read again from Breezeway: anything started, noted, renamed or moved
// in between stops that one change. A read that fails or stops short changes nothing.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { pageRows } from './db-page'
import { getSetting, setSetting } from './app-settings'
import { TASK_CREATORS_KEY, mergeTaskCreators } from './task-creators'
import { breezewayConfigured, updateBreezewayTask, deleteBreezewayTask, retrieveBreezewayTask, listBreezewayComments, recordTaskCreation } from './breezeway'
import { pullReservationsByIds, guestyGet } from './guesty'
import { touched } from './own-tasks'
import { isDepartureCleanName } from './task-names'
import { isLiveStay } from './stay-status'
import { sameGuest } from './same-guest'
import { INTEL_STRIP_RE } from './listingIntel'
import { isOutsideGuesty, CLOUDBEDS_BUILDINGS_KEY, CLOUDBEDS_BUILDINGS_DEFAULT } from './task-guard-rules'
import { getSlackRules, groupForBuilding, channelFor } from './slack-rules'
import { draft } from './slack-queue'
import { rollupBuilding } from './optimize-score'
import { recordRun } from './automation-runs'
import { bustBoards } from './bust'
import { CLEAN_FIX_KEY, SANITY_MAX, MAX_PER_RUN, planCleanFixes, ripe, cleanFixState, nextFixState, isStandardCleanName, withoutTurnMark, fixMessage, flagMessage, guestStaysPast, type FixAction, type FixClean, type FixFlag, type FixLog, type FixStay } from './clean-fix-rules'

const str = (v: any) => (v == null ? '' : String(v)).trim()
const dayET = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10)
const GONE = /delete|cancel/i
/** A setting this job must not guess at: the shared reader answers a failed read with the fallback, which here would mean "on" and "nothing done yet". */
async function strictSetting(key: string): Promise<unknown> {
  const { data, error } = await supabaseAdmin().from('app_settings').select('value').eq('key', key).limit(1)
  if (error) throw new Error('the settings could not be read')
  const v = (data || [])[0]?.value
  if (typeof v !== 'string') return v ?? null
  if (!v.trim()) return null
  return JSON.parse(v)
}
const STAY_BLOCK = /\[STAY SCHEDULE\][\s\S]*?\[\/STAY SCHEDULE\]/g
/** How far back a finished clean or an ended booking still says something about the unit. */
const LOOK_BACK = 60
/** A question is only worth asking the room when its day is near; it is asked once. */
const SAY_WITHIN = 7
/** Changes are made only while the room can hear about them (the clean_fix sending window, 7am to 9pm ET). */
const AWAKE = () => { const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' }).format(new Date())); return h >= 7 && h < 21 }

type Picture = { cleans: FixClean[]; stays: FixStay[]; unit: Record<string, { name: string; building: string }> }

async function load(today: string): Promise<Picture> {
  const db = supabaseAdmin()
  const cols = 'id,name,status,scheduled_date,reference_property_id,home_id,linked_reservation_id,started_at,finished_at,assignees'
  const base = (sel: string) => db.from('breezeway_tasks_sync').select(sel).eq('type_department', 'housekeeping')
  const [ahead, before, listings, outside] = await Promise.all([
    pageRows<any>((a, b) => base(cols + ',created_by:raw->created_by,description:raw->>description').gte('scheduled_date', today).lte('scheduled_date', addDays(today, 120)).order('id').range(a, b)),
    pageRows<any>((a, b) => base(cols).gte('scheduled_date', addDays(today, -LOOK_BACK)).lt('scheduled_date', today).order('id').range(a, b)),
    pageRows<any>((a, b) => db.from('guesty_listings').select('id,nickname,title,building').order('id').range(a, b)),
    getSetting<unknown>(CLOUDBEDS_BUILDINGS_KEY, CLOUDBEDS_BUILDINGS_DEFAULT).catch(() => CLOUDBEDS_BUILDINGS_DEFAULT),
  ])
  if (ahead.truncated || before.truncated || listings.truncated) throw new Error('the cleans or units could not be read in full')
  const cloud = Array.isArray(outside) ? outside.map(String).filter(Boolean) : CLOUDBEDS_BUILDINGS_DEFAULT
  const unit: Picture['unit'] = {}
  // Units whose bookings live in Cloudbeds are left out whole: Lighthouse cannot see who is in them.
  for (const l of listings.rows) if (!isOutsideGuesty(l.building, l.nickname, cloud)) unit[str(l.id)] = { name: str(l.nickname) || str(l.title), building: str(l.building) }
  const cleans: FixClean[] = []
  for (const r of ahead.rows.concat(before.rows)) {
    const listingId = str(r.reference_property_id)
    if (!unit[listingId] || GONE.test(str(r.status)) || !isDepartureCleanName(r.name)) continue
    const finished = !!r.finished_at || /finish|complete|closed|done|approved/i.test(str(r.status))
    cleans.push({
      id: str(r.id), listingId, homeId: r.home_id ?? null, date: str(r.scheduled_date).slice(0, 10), name: str(r.name), status: str(r.status),
      reservationId: str(r.linked_reservation_id) || null,
      auto: isStandardCleanName(r.name) && r.created_by == null && !!r.linked_reservation_id,
      cleaners: (Array.isArray(r.assignees) ? r.assignees : []).map((a: any) => str(a?.name) || 'someone'),
      started: !!r.started_at || (!finished && !/^(created|scheduled|new|not[_ ]?started|open|assigned)?$/i.test(str(r.status))), finished,
      hasNote: /^\s*NOTE \(/m.test(str(r.description)),
    })
  }
  const ids = Array.from(new Set(cleans.filter(c => c.date >= today).map(c => c.listingId)))
  const stays: FixStay[] = []
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80)
    const res = await pageRows<any>((a, b) => db.from('guesty_reservations').select('id,listing_id,check_in,check_out,status,guest_id,guest_phone,guest_name,touched:raw->>lastUpdatedAt')
      .in('listing_id', part).gte('check_out', addDays(today, -LOOK_BACK)).not('status', 'ilike', '%inquiry%').order('id').range(a, b))
    if (res.truncated) throw new Error('the bookings could not be read in full')
    for (const r of res.rows) {
      const checkIn = str(r.check_in).slice(0, 10), last = r.touched ? dayET(new Date(r.touched)) : ''
      stays.push({ id: str(r.id), listingId: str(r.listing_id), checkIn, checkOut: str(r.check_out).slice(0, 10), live: isLiveStay(r.status), guestId: str(r.guest_id) || null, phone: str(r.guest_phone) || null, name: str(r.guest_name) || null,
        // Not touched since before check-in = canceled before check-in. Otherwise Guesty is asked (cancelDays).
        canceledDay: last && last < checkIn ? last : null })
    }
  }
  return { cleans, stays, unit }
}

/** The day a dead booking was canceled, asked of Guesty only where the plan turns on it. Unknown stays unknown. */
async function cancelDays(p: Picture, today: string, known: Record<string, string>): Promise<void> {
  const byId = new Map(p.stays.map(s => [s.id, s]))
  let asked = 0
  for (const c of p.cleans) {
    if (!c.auto || c.started || c.finished || c.date < today || !c.reservationId) continue
    const s = byId.get(c.reservationId)
    if (!s || s.live || s.canceledDay || s.checkIn > today || p.stays.some(x => x.live && x.listingId === s.listingId && x.checkOut === c.date)) continue
    if (!known[s.id] && asked < 10) {
      asked++
      const r: any = await guestyGet('/reservations/' + encodeURIComponent(s.id) + '?fields=status%20canceledAt').catch(() => null)
      if (r?.canceledAt && Number.isFinite(Date.parse(r.canceledAt))) known[s.id] = dayET(new Date(r.canceledAt))
    }
    if (known[s.id]) s.canceledDay = known[s.id]
  }
}

const dayOf = (t: any) => str(t?.scheduled_date).slice(0, 10)
const taskOf = (r: any) => { const t = r?.ok && r.data ? (r.data.task || r.data) : null; return t && t.id != null ? t : null }
const codeOf = (t: any) => str(t?.type_task_status?.code || t?.type_task_status?.name || t?.status)

/** A person has something on this clean: not an error, a question for the room. */
const LEFT = 'left: '
/** One change, after reading the task again. The reason it did not happen, or null when it did. */
async function apply(a: FixAction): Promise<string | null> {
  const db = supabaseAdmin()
  const t = taskOf(await retrieveBreezewayTask(a.taskId))
  if (!t || GONE.test(codeOf(t))) return 'Breezeway did not return the clean'
  if (dayOf(t) !== a.from) return 'it is on another day now'
  if (t.created_by != null || !isStandardCleanName(t.name)) return LEFT + 'somebody made or renamed it'
  const busy = touched(t)
  if (busy) return LEFT + busy
  const people = Array.isArray(t.assignments) ? t.assignments.length : 0
  if (a.why === 'duplicate' && people) return LEFT + 'somebody is on it now'
  const cm = await listBreezewayComments(a.taskId)
  if (!cm.ok) return 'its comments could not be read'
  if (cm.comments.length) return LEFT + 'it has comments'
  if (a.kind === 'remove') {
    const k = a.keepTaskId ? taskOf(await retrieveBreezewayTask(a.keepTaskId)) : null
    if (!k || GONE.test(codeOf(k)) || dayOf(k) !== a.to) return 'the clean to keep is not on that day'
    const d = await deleteBreezewayTask(a.taskId)
    if (!d.ok) return 'Breezeway ' + d.status + ': ' + str(d.text).slice(0, 120)
    const back = taskOf(await retrieveBreezewayTask(a.taskId))
    if (back && !GONE.test(codeOf(back))) return 'Breezeway still shows it'
    await db.from('breezeway_tasks_sync').update({ status: 'deleted', synced_at: new Date().toISOString() }).eq('id', a.taskId)
    return null
  }
  // Off its day the cleaner, the same-day mark and the schedule note (guest, door code) no longer hold: the next push writes them again.
  const desc = str(t.description), clean = desc.replace(STAY_BLOCK, '').replace(INTEL_STRIP_RE, '').trim()
  const patch: Record<string, any> = { scheduled_date: a.to }
  if (people) patch.assignments = []
  if (withoutTurnMark(str(t.name)) !== str(t.name)) patch.name = withoutTurnMark(str(t.name))
  if (clean !== desc) patch.description = clean
  const u = await updateBreezewayTask(a.taskId, patch)
  if (!u.ok) return 'Breezeway ' + u.status + ': ' + str(u.text).slice(0, 120)
  const back = taskOf(await retrieveBreezewayTask(a.taskId))
  if (!back || dayOf(back) !== a.to) return 'Breezeway did not keep the new day'
  const left = Array.isArray(back.assignments) ? back.assignments.length : 0
  await db.from('breezeway_tasks_sync').update({ scheduled_date: a.to, name: str(back.name), ...(left ? {} : { assignees: [], assignee_id: null, assignee_name: null, assignee_count: 0 }), synced_at: new Date().toISOString() }).eq('id', a.taskId)
  return left ? 'moved, but the cleaner could not be taken off' : null
}

export type CleanFixRun = { ok: boolean; off?: boolean; dry?: boolean; waiting: number; changed: FixLog[]; planned?: (FixAction & { unit: string })[]; flags: (FixFlag & { unit: string })[]; error?: string }

export async function runCleanFix(opts: { dry?: boolean; deadline?: number } = {}): Promise<CleanFixRun> {
  const started = Date.now(), left = () => (opts.deadline ?? started + 60_000) - Date.now()
  const none: CleanFixRun = { ok: true, waiting: 0, changed: [], flags: [] }
  try {
    // Unlike the other switches this one fails CLOSED: it removes cleans, so an unreadable switch stops the run.
    if (!opts.dry && !mergeTaskCreators(await strictSetting(TASK_CREATORS_KEY)).cleanFix) return { ...none, off: true }
    if (!breezewayConfigured()) return none
    const today = dayET(new Date()), state = cleanFixState(await strictSetting(CLEAN_FIX_KEY)), known: Record<string, string> = {}
    const picture = async () => { const p = await load(today); await cancelDays(p, today, known); return p }
    let p = await picture()
    let plan = planCleanFixes(p.cleans, p.stays, today, state.log, sameGuest)
    const unitOf = (id: string) => p.unit[id]?.name || 'A unit'
    const named = <T extends { listingId: string }>(x: T) => ({ ...x, unit: unitOf(x.listingId) })
    if (opts.dry) return { ...none, dry: true, planned: plan.actions.map(named), flags: plan.flags.map(named) }
    if (plan.actions.length > SANITY_MAX) throw new Error(plan.actions.length + ' cleans look wrong at once: nothing was changed. Check the booking sync.')
    const nowIso = new Date().toISOString()
    const r0 = ripe(plan.actions, state.pending, nowIso), pending = r0.pending, ready = AWAKE() ? r0.ready : []
    const done: FixLog[] = []
    if (ready.length) {
      // The bookings again, straight from Guesty, then the whole plan again. Only what still stands goes on.
      const ids = Array.from(new Set(ready.flatMap(a => a.reservationIds)))
      if (await pullReservationsByIds(ids) < ids.length) throw new Error('Guesty did not return every booking behind these cleans: nothing was changed')
      p = await picture(); plan = planCleanFixes(p.cleans, p.stays, today, state.log, sameGuest)
      const still = new Set(plan.actions.map(a => a.key))
      const failed = new Set<string>()
      for (const a of ready.filter(x => still.has(x.key)).slice(0, MAX_PER_RUN)) {
        if (left() < 12_000) break
        if (a.keepTaskId && failed.has(a.keepTaskId)) continue             // it rested on a move that did not land
        const error = await apply(a).catch((e: any) => String(e?.message || e).slice(0, 160))
        if (error?.startsWith(LEFT)) {
          failed.add(a.taskId); const why = a.why === 'duplicate' ? 'duplicate_check' as const : 'has_note' as const
          plan.flags.push({ key: why + ':' + a.taskId + ':' + a.from, taskId: a.taskId, listingId: a.listingId, date: a.from, why, until: a.to, cleaners: a.cleaners })
          continue
        }
        const moved = !error || error.startsWith('moved')
        if (moved) delete pending[a.key]; else failed.add(a.taskId)
        done.push({ taskId: a.taskId, kind: a.kind, listingId: a.listingId, unit: unitOf(a.listingId), from: a.from, to: a.to, why: a.why, keepTaskId: a.keepTaskId, cleaners: a.cleaners, at: nowIso, ok: moved, ...(error ? { error } : {}) })
        if (moved) await recordTaskCreation({ source: 'clean-fix', action: a.kind === 'move' ? 'moved' : 'cancelled', taskId: a.taskId, homeId: a.homeId, listingId: a.listingId, name: 'Departure clean ' + a.from + (a.kind === 'move' ? ' → ' + a.to : ' removed (' + a.why + ')'), by: 'clean-fix' })
      }
      if (done.some(d => d.ok)) bustBoards()
    }
    // The room hears of each change once and of each question once, near its day. Said only when it went out.
    const said: string[] = [], rules = await getSlackRules()
    const tell = async (listingId: string, key: string, body: string, summary: string) => {
      const building = rollupBuilding(p.unit[listingId]?.building || '', unitOf(listingId)), ch = channelFor(rules, groupForBuilding(rules, building), 'housekeeping')
      if (!ch) return false
      const r: any = await draft({ eventKey: 'clean_fix', groupKey: 'clean-fix:' + key, building, channelId: ch, body, summary, itemCount: 1 }, rules).catch(() => null)
      return !!r?.ok
    }
    for (const d of done) if (d.ok) await tell(d.listingId, d.taskId + ':' + d.at, fixMessage(d) + (d.error ? ' Please take the cleaner off by hand.' : ''), (d.kind === 'move' ? 'Clean moved: ' : 'Clean removed: ') + d.unit + ' ' + d.from)
    for (const f of plan.flags) if (!state.said[f.key] && f.date <= addDays(today, SAY_WITHIN) && left() > 5_000 && await tell(f.listingId, f.key, flagMessage(f, unitOf(f.listingId)), 'Check a clean: ' + unitOf(f.listingId) + ' ' + f.date)) said.push(f.key)
    // Tries that were stopped are kept in the receipt, not in the log: the log is what was changed.
    await setSetting(CLEAN_FIX_KEY, nextFixState(state, pending, said, done.filter(d => d.ok), nowIso), 'clean-fix')
    const bad = done.filter(d => !d.ok)
    if (done.length || said.length) await recordRun({ name: 'clean-fix', ok: !bad.length, itemCount: done.length - bad.length, detail: { changed: done, asked: said }, error: bad[0]?.error || null, ms: Date.now() - started })
    return { ok: true, waiting: Object.keys(pending).length, changed: done, flags: plan.flags.map(named) }
  } catch (e: any) {
    const error = String(e?.message || e).slice(0, 200)
    if (!opts.dry) await recordRun({ name: 'clean-fix', ok: false, error, ms: Date.now() - started })
    return { ...none, ok: false, error }
  }
}

/** For the schedule's own writes: the units with a guest staying past that date, `listingId|date` → their checkout. Never throws. */
export async function guestsStaying(items: { listingId: string; date: string }[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  try {
    const ids = Array.from(new Set(items.map(x => str(x.listingId)).filter(Boolean))), days = items.map(x => str(x.date).slice(0, 10)).filter(Boolean).sort()
    if (!ids.length || !days.length) return out
    const { data, error } = await supabaseAdmin().from('guesty_reservations').select('listing_id,check_in,check_out,status').in('listing_id', ids).lte('check_in', days[days.length - 1]).gte('check_out', days[0]).limit(1000)
    if (error) return out
    for (const x of items) {
      const until = guestStaysPast(str(x.date).slice(0, 10), (data || []).filter((r: any) => str(r.listing_id) === str(x.listingId) && isLiveStay(r.status)).map((r: any) => ({ checkIn: str(r.check_in).slice(0, 10), checkOut: str(r.check_out).slice(0, 10) })))
      if (until) out[str(x.listingId) + '|' + str(x.date).slice(0, 10)] = until
    }
  } catch { /* a warning is never worth a failed push */ }
  return out
}
