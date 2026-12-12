// MAINTENANCE TASK TYPES — THE SERVER HALF (lib/task-types is the pure rules). Reads whether a guest is in the unit or
// arrives within 48 h, and gives the description line and priority a new reactive maintenance task gets. Used once per
// task: on create (createBreezewayTask) and from the webhook for tasks made straight in Breezeway. Idempotent: a
// description that already carries the "Type: …" line is never stamped again.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { typeOf, dueFor, withTypeLine, hasTypeLine, priorityFor, scheduleFix, guestUntilLine, guestUntil, type GuestCtx, type TaskType } from './task-types'

const ymdET = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

async function listingOf(t: { home_id?: unknown; reference_property_id?: unknown }): Promise<string | null> {
  if (t.reference_property_id != null && String(t.reference_property_id).trim()) return String(t.reference_property_id).trim()
  const home = Number(t.home_id); if (!Number.isFinite(home)) return null
  try {
    const { data } = await supabaseAdmin().from('breezeway_properties').select('reference_property_id').eq('home_id', home).limit(1)
    const v = ((data || []) as any[])[0]?.reference_property_id
    return v ? String(v) : null
  } catch { return null }
}

/** Is a guest in the unit now, or arriving within 48 h? Unknown = neither (the task is still typed by its words). */
export async function guestCtx(t: { home_id?: unknown; reference_property_id?: unknown }): Promise<GuestCtx> {
  const lid = await listingOf(t); if (!lid) return {}
  const today = ymdET(Date.now()), in2 = ymdET(Date.now() + 2 * 86400_000)
  try {
    const { data } = await supabaseAdmin().from('guesty_reservations').select('check_in,check_out,status').eq('listing_id', lid)
      .lte('check_in', in2 + 'T23:59:59').gte('check_out', today).in('status', ['confirmed', 'checked_in', 'checkedIn', 'reserved']).limit(10)
    const rows = (data || []) as any[]
    const d = (v: any) => String(v || '').slice(0, 10)
    const inHouse = rows.filter(r => d(r.check_in) <= today && d(r.check_out) > today).map(r => d(r.check_out)).sort()
    return {
      guestInHouse: inHouse.length > 0,
      ...(inHouse.length ? { checkOut: inHouse[0] } : {}),
      checkInWithin48h: rows.some(r => d(r.check_in) >= today && d(r.check_in) <= in2),
    }
  } catch { return {} }
}

/**
 * The description and priority for a new reactive maintenance task, or null when there is nothing to add (planned work,
 * another department, already stamped). `type_priority` is only set over Breezeway's default.
 */
export async function typeStamp(t: { name?: unknown; description?: unknown; type_department?: unknown; template_id?: unknown; home_id?: unknown; reference_property_id?: unknown; type_priority?: unknown; created_at?: unknown; scheduled_date?: unknown }): Promise<{ type: TaskType; description: string; type_priority?: string; scheduled_date?: string } | null> {
  if (hasTypeLine(t.description)) return null
  const ctx = await guestCtx(t)
  const type = typeOf(t, ctx); if (!type) return null
  const made = t.created_at ? String(t.created_at) : new Date().toISOString()
  const due = dueFor(type, made, ctx)
  let description = withTypeLine(t.description, type, due)
  // GUEST IN HOUSE (Gus + Hazel 12-12): note the checkout so the lists escalate a task still open then, and pull a
  // task scheduled after the checkout back to its deadline, saying why.
  if (type === 'guest' && ctx.guestInHouse && ctx.checkOut && !guestUntil(description)) description += '\n' + guestUntilLine(ctx.checkOut)
  const move = scheduleFix(t.scheduled_date, due, ctx)
  if (move) description += `\n— Lighthouse: moved from ${String(t.scheduled_date).slice(0, 10)} to ${move}, because the guest checks out ${ctx.checkOut}.`
  const p = priorityFor(type, t.type_priority)
  return { type, description, ...(p ? { type_priority: p } : {}), ...(move ? { scheduled_date: move } : {}) }
}
