// THE TASK GUARD, server side: reads each unit's stays around the task date and judges with the pure rules
// (lib/task-guard-rules). Use before filing any task on a unit (bulk bar, Ask AI drafts, drag/assign, Eve).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { judgeTask, guardTypeOf, isOutsideGuesty, judgeOutsideGuesty, CLOUDBEDS_BUILDINGS_KEY, CLOUDBEDS_BUILDINGS_DEFAULT, type GuardType, type GuardVerdict, type GuardStay } from './task-guard-rules'
import { getSetting } from './app-settings'

export type GuardAsk = { listingId: string; date: string; type?: GuardType; name?: string }
/** Stays that hold the unit: confirmed and checked in/out bookings (not inquiries, not cancelled). */
const HOLDS = ['confirmed', 'checked_in', 'checked_out']

export async function checkTasks(asks: GuardAsk[]): Promise<GuardVerdict[]> {
  const ids = Array.from(new Set(asks.map(a => String(a.listingId || '')).filter(Boolean)))
  if (!asks.length) return []
  const dates = asks.map(a => a.date).filter(Boolean).sort()
  const byId: Record<string, GuardStay[]> = {}
  if (ids.length && dates.length) {
    const { data, error } = await supabaseAdmin().from('guesty_reservations')
      .select('listing_id,check_in,check_out,status')
      .in('listing_id', ids).in('status', HOLDS)
      .lte('check_in', dates[dates.length - 1]).gte('check_out', dates[0]).limit(5000)
    // FAIL CLOSED: if the stays can't be read, nothing that needs a vacant unit goes through.
    if (error) return asks.map(a => { const t = a.type || guardTypeOf(a.name || ''); return t === 'other' ? { level: 'ok', reason: '' } : { level: 'block', reason: 'could not read the bookings' } })
    for (const r of (data || []) as any[]) (byId[String(r.listing_id)] = byId[String(r.listing_id)] || []).push({ checkIn: String(r.check_in).slice(0, 10), checkOut: String(r.check_out).slice(0, 10) })
  }
  // Units whose bookings aren't in Guesty (Cloudbeds) can't be judged from guesty_reservations (Vic 2026-12-17).
  const outside: Record<string, boolean> = {}
  if (ids.length) {
    const list = await getSetting<unknown>(CLOUDBEDS_BUILDINGS_KEY, CLOUDBEDS_BUILDINGS_DEFAULT).catch(() => CLOUDBEDS_BUILDINGS_DEFAULT)
    const names = Array.isArray(list) ? list.map(String).filter(Boolean) : CLOUDBEDS_BUILDINGS_DEFAULT
    const { data, error } = await supabaseAdmin().from('guesty_listings').select('id,building,nickname').in('id', ids)
    if (error) return asks.map(a => { const t = a.type || guardTypeOf(a.name || ''); return t === 'other' ? { level: 'ok', reason: '' } : { level: 'block', reason: 'could not read the unit' } })
    for (const l of (data || []) as any[]) if (isOutsideGuesty(l.building, l.nickname, names)) outside[String(l.id)] = true
  }
  return asks.map(a => {
    const t = a.type || guardTypeOf(a.name || '')
    return outside[String(a.listingId)] ? judgeOutsideGuesty(t) : judgeTask(t, a.date, byId[String(a.listingId)] || [])
  })
}

export async function checkTask(listingId: string, type: GuardType, date: string): Promise<GuardVerdict> {
  return (await checkTasks([{ listingId, type, date }]))[0]
}
