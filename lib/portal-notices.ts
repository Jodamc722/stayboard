// PORTAL REGISTRATIONS KEEP UP WITH THE BOOKING (Jon, 2026-12-21).
//
// Runs at the top of every notice pull, before anything new is filed, so a cancelled or moved
// booking frees its dates in the same run that files whoever took them. The rule for each row is
// decidePortal() in lib/portal-rules; this only reads, asks and writes. Nothing here contacts a
// building: the portal is worked by a person.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { matchesProperty, portalIds, type PropertyEmail } from './reservation-emails'
import { dupeKeyFor } from './reservation-draft'
import { decidePortal, type PortalBooking } from './portal-rules'

const TABLE = 'reservation_notices'

export type PortalSync = { checked: number; corrected: number; reopened: number; retired: number; errors: string[] }

export async function syncPortalNotices(
  props: PropertyEmail[], listings: { id: any; building?: any; nickname?: any; title?: any; unit?: any }[], today: string,
): Promise<PortalSync> {
  const out: PortalSync = { checked: 0, corrected: 0, reopened: 0, retired: 0, errors: [] }
  const on = props.filter(p => p.enabled)
  const ids = Array.from(portalIds(on))
  // An empty listing read would look like every guest had left the building.
  if (!ids.length || !listings.length) return out
  const db = supabaseAdmin()
  const { data: rows, error } = await db.from(TABLE).select('*')
    .in('property_id', ids).is('deleted_at', null).not('reservation_id', 'is', null)
    .or('departure_date.is.null,departure_date.gte.' + today)
    .order('arrival_date', { ascending: true }).limit(500) // deliberate cap: stays not over yet at a handful of portal units
  if (error) { out.errors.push('read: ' + String(error.message).slice(0, 120)); return out }
  const notices = (rows || []) as any[]
  if (!notices.length) return out

  // Which building each listing is in today: first match wins, the same as the pull.
  const home = new Map<string, { propertyId: string | null; unit: string }>()
  for (const l of listings) {
    const p = on.find(x => matchesProperty(x, l))
    home.set(String(l.id), { propertyId: p ? p.id : null, unit: String(l.unit || l.nickname || l.title || l.id).slice(0, 40) })
  }
  const bookings = new Map<string, any>()
  const rids = Array.from(new Set(notices.map(n => String(n.reservation_id))))
  for (let i = 0; i < rids.length; i += 200) {
    const { data, error: e } = await db.from('guesty_reservations')
      .select('id,listing_id,status,check_in,check_out,guest_phone').in('id', rids.slice(i, i + 200))
    if (e) { out.errors.push('bookings: ' + String(e.message).slice(0, 120)); return out }
    for (const r of (data || []) as any[]) bookings.set(String(r.id), r)
  }

  for (const n of notices) {
    out.checked++
    try {
      const r = bookings.get(String(n.reservation_id))
      const at = r ? home.get(String(r.listing_id)) : null
      const b: PortalBooking | null = r && at ? {
        status: String(r.status || ''), listing_id: String(r.listing_id), unit: at.unit, inBuilding: at.propertyId === n.property_id,
        arrival: String(r.check_in || '').slice(0, 10), departure: r.check_out ? String(r.check_out).slice(0, 10) : null, phone: r.guest_phone,
      } : null
      const now = new Date().toISOString()
      const d = decidePortal(n, b, now)
      if (d.action === 'none') continue
      if (d.action === 'retire') {
        const { error: e } = await db.from(TABLE).update({ deleted_at: now }).eq('id', n.id)
        if (e) out.errors.push(String(e.message).slice(0, 120)); else out.retired++
        continue
      }
      const patch: Record<string, any> = { ...d.patch, updated_at: now }
      if (d.rekey) patch.dupe_key = dupeKeyFor({ ...n, ...d.patch })
      let { error: e } = await db.from(TABLE).update(patch).eq('id', n.id)
      // Two rows for the same unit and dates: keep the correction, give up the shortcut key.
      if (e && /duplicate key|unique/i.test(e.message)) e = (await db.from(TABLE).update({ ...patch, dupe_key: null }).eq('id', n.id)).error
      if (e) { out.errors.push(String(e.message).slice(0, 120)); continue }
      if (d.reopened) out.reopened++; else out.corrected++
    } catch (e: any) { out.errors.push(String(e?.message || e).slice(0, 120)) }
  }
  return out
}

/** Stays that are over with nobody marking them registered: closed as 'PAST', which never reads as done. */
export async function closePastPortal(ids: string[], today: string): Promise<number> {
  if (!ids.length) return 0
  const now = new Date().toISOString()
  const { data } = await supabaseAdmin().from(TABLE).update({ sent_at: now, sent_by: 'PAST', updated_at: now })
    .in('property_id', ids).is('sent_at', null).is('deleted_at', null).lt('arrival_date', today).lt('departure_date', today).select('id')
  return (data || []).length
}
