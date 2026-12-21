// THE TASK GUARD, server side: reads each unit's stays, owner blocks and Breezeway tasks around the task date and
// judges with the pure whitelist (lib/task-guard-rules). Use before filing any task on a unit (bulk bar, Ask AI
// drafts, drag/assign, Eve, agent ops). The day picture for Ask AI (lib/day-context) reads the same facts.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting } from './app-settings'
import { loadMultiCal, type McBlock } from './multical-data'
import { judgeFacts, factsOf, guardTypeOf, isOutsideGuesty, judgeOutsideGuesty, CLOUDBEDS_BUILDINGS_KEY, CLOUDBEDS_BUILDINGS_DEFAULT, type GuardType, type GuardVerdict, type GuardStay, type GuardTask, type DayFacts } from './task-guard-rules'

export type GuardAsk = { listingId: string; date: string; type?: GuardType; name?: string }
/** Stays that hold the unit: confirmed and checked in/out bookings (not inquiries, not cancelled). */
const HOLDS = ['confirmed', 'checked_in', 'checked_out']
const VACANT_TYPES: GuardType[] = ['strip', 'deep_clean', 'unit_check', 'pm_vacant']
const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

/** Facts for every (unit, date). Null when a read failed: callers fail closed. */
export async function factsFor(ids: string[], dates: string[], opts: { live?: boolean } = {}): Promise<(Record<string, Record<string, DayFacts>> & { __blocksUnread?: boolean }) | null> {
  const out: Record<string, Record<string, DayFacts>> & { __blocksUnread?: boolean } = {}
  if (!ids.length || !dates.length) return out
  const ds = Array.from(new Set(dates)).sort()
  const from = addDays(ds[0], -1), to = addDays(ds[ds.length - 1], 31)
  const db = supabaseAdmin()
  const [resQ, taskQ, blockQ, pastQ] = await Promise.all([
    db.from('guesty_reservations').select('listing_id,check_in,check_out').in('listing_id', ids).in('status', HOLDS).lte('check_in', to).gte('check_out', from).limit(10000),
    db.from('breezeway_tasks_sync').select('reference_property_id,name,scheduled_date,finished_at,type_department').in('reference_property_id', ids).gte('scheduled_date', from).lte('scheduled_date', ds[ds.length - 1]).neq('status', 'deleted').limit(10000),
    // Owner blocks come from Guesty's calendar (the calendar's own loader); best effort, owner stays booked as reservations are already above.
    loadMultiCal({ start: ds[0], days: Math.min(42, Math.round((Date.parse(ds[ds.length - 1]) - Date.parse(ds[0])) / 86400000) + 1), listingIds: ids, maxDays: 42 }).then(m => m.blocks as McBlock[] | null, () => null),
    opts.live ? db.from('guesty_reservations').select('listing_id').in('listing_id', ids).in('status', HOLDS).lt('check_in', ds[0]).limit(10000) : Promise.resolve({ data: null, error: null } as any),
  ])
  if (resQ.error || taskQ.error || (pastQ as any).error) return null
  const stays: Record<string, GuardStay[]> = {}, tasks: Record<string, GuardTask[]> = {}, owner: Record<string, { from: string; to: string }[]> = {}
  for (const r of (resQ.data || []) as any[]) (stays[String(r.listing_id)] = stays[String(r.listing_id)] || []).push({ checkIn: String(r.check_in).slice(0, 10), checkOut: String(r.check_out).slice(0, 10) })
  for (const t of (taskQ.data || []) as any[]) (tasks[String(t.reference_property_id)] = tasks[String(t.reference_property_id)] || []).push({ name: String(t.name || ''), date: String(t.scheduled_date).slice(0, 10), done: !!t.finished_at, department: t.type_department })
  if (!blockQ) out.__blocksUnread = true
  for (const b of blockQ || []) if (b.kind === 'owner') (owner[b.listingId] = owner[b.listingId] || []).push({ from: b.from, to: b.to })
  const past = new Set(((pastQ as any).data || []).map((r: any) => String(r.listing_id)))
  for (const id of ids) {
    out[id] = {}
    for (const d of ds) out[id][d] = factsOf(d, stays[id] || [], { tasks: tasks[id] || [], ownerBlock: (owner[id] || []).some(b => b.from <= d && b.to >= d), live: opts.live ? past.has(id) : null })
  }
  return out
}

export async function checkTasks(asks: GuardAsk[]): Promise<GuardVerdict[]> {
  if (!asks.length) return []
  const ids = Array.from(new Set(asks.map(a => String(a.listingId || '')).filter(Boolean)))
  const types = asks.map(a => a.type || guardTypeOf(a.name || ''))
  const failClosed = (why: string) => types.map(t => t === 'other' || t === 'maintenance' ? { level: 'warn' as const, reason: t === 'maintenance' ? 'could not read the unit: check who is in house first' : 'not a planned type: check the unit' } : { level: 'block' as const, reason: why })
  const facts = await factsFor(ids, asks.map(a => a.date).filter(Boolean), { live: types.includes('onboarding') })
  // FAIL CLOSED: if the stays or tasks can't be read, nothing planned goes through.
  if (!facts) return failClosed('could not read the bookings')
  // Units whose bookings aren't in Guesty (Cloudbeds) can't be judged from guesty_reservations (Vic 2026-12-17).
  const outside: Record<string, boolean> = {}
  if (ids.length) {
    const list = await getSetting<unknown>(CLOUDBEDS_BUILDINGS_KEY, CLOUDBEDS_BUILDINGS_DEFAULT).catch(() => CLOUDBEDS_BUILDINGS_DEFAULT)
    const names = Array.isArray(list) ? list.map(String).filter(Boolean) : CLOUDBEDS_BUILDINGS_DEFAULT
    const { data, error } = await supabaseAdmin().from('guesty_listings').select('id,building,nickname').in('id', ids)
    if (error) return failClosed('could not read the unit')
    for (const l of (data || []) as any[]) if (isOutsideGuesty(l.building, l.nickname, names)) outside[String(l.id)] = true
  }
  return asks.map((a, i) => {
    const id = String(a.listingId), f = facts[id]?.[a.date]
    if (outside[id]) return judgeOutsideGuesty(types[i])
    // Owner blocks unread: work that needs an empty unit fails closed (Vic 2026-12-17).
    if (facts.__blocksUnread && VACANT_TYPES.includes(types[i])) return { level: 'block', reason: 'could not read the owner blocks' }
    return f ? judgeFacts(types[i], f) : { level: 'block', reason: 'no date' }
  })
}

export async function checkTask(listingId: string, type: GuardType, date: string): Promise<GuardVerdict> {
  return (await checkTasks([{ listingId, type, date }]))[0]
}
