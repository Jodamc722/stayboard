// The guest-facing fields and guidebook link of some listings, for lib/onboarding-launch to judge. Server only, reads only.
// Yes/no answers and a guidebook's name leave here through detectLaunch, never the instructions themselves.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import type { LaunchListing } from './onboarding-launch'
import { checkInNotes, CF } from './unit-facts-rules'

export async function launchListings(ids: string[]): Promise<Map<string, LaunchListing>> {
  const db = supabaseAdmin()
  const byId = new Map<string, LaunchListing>()
  if (ids.length) {
    const { data, error } = await db.from('guesty_listings').select('id,cii:raw->checkInInstructions,parking:raw->>parkingInstructions,trash:raw->>trashCollectedOn,cf:raw->customFields').in('id', ids)
    if (error) throw new Error(error.message)
    // which guidebook each listing links to (/g/<id> in a custom field), and which listings have a live book of their own
    const links = new Map<string, string>()
    for (const l of (data || []) as any[]) {
      for (const c of Array.isArray(l.cf) ? l.cf : []) { const m = /\/g\/([0-9a-f-]{36})/i.exec(String(c?.value || '')); if (m) { links.set(String(l.id), m[1].toLowerCase()); break } }
    }
    const gIds = Array.from(new Set(links.values()))
    const books = new Map<string, any>()
    if (gIds.length) { const { data: gb } = await db.from('guidebooks').select('id,listing_id,listing_name,status').in('id', gIds); for (const b of (gb || []) as any[]) books.set(String(b.id).toLowerCase(), b) }
    const { data: own } = await db.from('guidebooks').select('listing_id').in('listing_id', ids).eq('status', 'live')
    const ownLive = new Set(((own || []) as any[]).map(b => String(b.listing_id)))
    for (const l of (data || []) as any[]) {
      const id = String(l.id)
      const cf = Array.isArray(l.cf) ? l.cf : []
      const gid = links.get(id), b = gid ? books.get(gid) : null
      byId.set(id, {
        id, checkInNotes: checkInNotes(l.cii), entry: String(cf.find((c: any) => c?.fieldId === CF.entry)?.value || ''),
        parking: l.parking, trash: l.trash,
        portal: !gid ? null : !b ? { state: 'missing' } : String(b.listing_id) !== id ? { state: 'other', name: String(b.listing_name || '').slice(0, 60) } : b.status === 'live' ? { state: 'live' } : { state: 'draft' },
        portalUnlinked: !gid && ownLive.has(id),
      })
    }
  }
  return byId
}
