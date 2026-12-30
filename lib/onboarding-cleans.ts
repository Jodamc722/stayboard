// ONBOARDING TASKS ROLL FORWARD (Jon, 2026-11-19: "You can keep moving them if not completed to the next day"; 2026-12-29:
// "just keep moving those tasks until they're completed ... do that for all units that are newly created"). An onboarding
// clean, walkthrough, inspection or check that is still open on a day after its date is moved to today, the same task,
// never a second one. A day somebody is staying through the unit is passed over: it goes to their checkout day instead.
// Runs with the property programs, four times a day. It only ever changes the date: the people on it, the checklist and
// the notes are left as they are. Which names roll and what counts as a free day: lib/onboarding-auto-rules (ROLLS, openDay).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { updateBreezewayTask, breezewayConfigured } from './breezeway'
import { ROLLS, openDay, type Stay } from './onboarding-auto-rules'

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const DONE = /finish|complet|closed|delet|cancel|void|approv/i
const HOLDS = ['confirmed', 'checked_in', 'checked_out']

export async function rollOnboardingCleans(opts: { dryRun?: boolean } = {}): Promise<{ ok: boolean; today: string; moved: { id: string; name: string; from: string; to: string }[]; failed: { id: string; name: string; error: string }[] }> {
  const today = todayET()
  const out = { ok: true, today, moved: [] as { id: string; name: string; from: string; to: string }[], failed: [] as { id: string; name: string; error: string }[] }
  if (!breezewayConfigured()) return out
  const db = supabaseAdmin()
  const since = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10)
  const { data, error } = await db.from('breezeway_tasks_sync').select('id,name,status,scheduled_date,finished_at,home_id,reference_property_id')
    .ilike('name', '%onboarding%').lt('scheduled_date', today).gte('scheduled_date', since).is('finished_at', null).order('scheduled_date').limit(400)
  if (error) return { ...out, ok: false }
  const late = ((data || []) as any[]).filter(t => ROLLS.test(String(t.name || '')) && !DONE.test(String(t.status || ''))).slice(0, 60)
  if (!late.length) return out

  // The unit behind each task (a task may carry its Breezeway home alone), who is staying there, and whether it is still on.
  const homes = Array.from(new Set(late.filter(t => !t.reference_property_id && t.home_id).map(t => Number(t.home_id))))
  const props = homes.length ? await db.from('breezeway_properties').select('home_id,reference_property_id').in('home_id', homes) : { data: [], error: null }
  const byHome: Record<string, string> = {}
  for (const p of (props.data || []) as any[]) if (p.reference_property_id) byHome[String(p.home_id)] = String(p.reference_property_id)
  const unit = (t: any): string => String(t.reference_property_id || byHome[String(t.home_id)] || '')
  const ids = Array.from(new Set(late.map(unit).filter(Boolean)))
  const [resQ, listQ] = ids.length ? await Promise.all([
    db.from('guesty_reservations').select('listing_id,check_in,check_out').in('listing_id', ids).in('status', HOLDS).gt('check_out', today).order('check_in').limit(900),
    db.from('guesty_listings').select('id,active:raw->active').in('id', ids),
  ]) : [{ data: [], error: null }, { data: [], error: null }]
  // No bookings read = nobody knows who is in the unit, so nothing moves this run.
  if (props.error || resQ.error || listQ.error) return { ...out, ok: false }
  const stays: Record<string, Stay[]> = {}
  for (const r of (resQ.data || []) as any[]) (stays[String(r.listing_id)] = stays[String(r.listing_id)] || []).push({ checkIn: String(r.check_in).slice(0, 10), checkOut: String(r.check_out).slice(0, 10) })
  const off = new Set(((listQ.data || []) as any[]).filter(l => l.active === false).map(l => String(l.id)))

  for (const t of late) {
    if (off.has(unit(t))) continue   // the unit is no longer ours to open: leave the task where it is
    const to = openDay(today, stays[unit(t)] || [])
    const row = { id: String(t.id), name: String(t.name), from: String(t.scheduled_date).slice(0, 10), to }
    if (opts.dryRun) { out.moved.push(row); continue }
    try {
      const r = await updateBreezewayTask(t.id, { scheduled_date: to })
      if (!r.ok) { out.failed.push({ id: row.id, name: row.name, error: `Breezeway ${r.status}` }); continue }
      await db.from('breezeway_tasks_sync').update({ scheduled_date: to }).eq('id', row.id)
      out.moved.push(row)
    } catch (e: any) { out.failed.push({ id: row.id, name: row.name, error: String(e?.message || e).slice(0, 120) }) }
  }
  return out
}
