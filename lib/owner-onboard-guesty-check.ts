// WHAT THE SYNCED GUESTY DATA SAYS ABOUT THE INTERNAL CHECKLIST (Jon, 2026-12-16; rules: lib/owner-onboard-internal).
// Read-only. guesty_owners (synced from Guesty's owners: email, active, hasLoggedInAtLeastOnce, listings) and
// guesty_listings.raw (businessModel, owners). Server-only.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import type { OORecord } from './owner-onboard'
import { guestyShows, recordListingIds, recordOwnerEmails, type GOwner, type GListingFin, type GuestyShows } from './owner-onboard-internal'

const asOwner = (x: any): GOwner => ({ id: String(x.id), name: String(x.full_name || ''), email: String(x.email || '').toLowerCase(), listingIds: Array.isArray(x.listing_ids) ? x.listing_ids.map(String) : [], active: x.active === true, loggedIn: x.logged_in === true })
const asListing = (x: any): GListingFin => ({ id: String(x.id), name: String(x.nickname || [x.building, x.unit].filter(Boolean).join(' ') || x.id), businessModel: String(x.bm?.name || ''), ownerIds: Array.isArray(x.owners) ? x.owners.map((o: any) => String(typeof o === 'string' ? o : o?._id || o?.id || '')).filter(Boolean) : [] })

/** The Guesty owners (all of them; a few dozen) and the given listings' business model and owners. */
export async function guestyFinancials(listingIds: string[]): Promise<{ owners: GOwner[]; listings: GListingFin[] }> {
  const db = supabaseAdmin()
  const o = await db.from('guesty_owners').select('id,full_name,email,listing_ids,active:raw->active,logged_in:raw->hasLoggedInAtLeastOnce,created:raw->>createdAt').limit(2000)
  const ids = Array.from(new Set(listingIds.filter(Boolean))).slice(0, 500)
  const l = ids.length ? await db.from('guesty_listings').select('id,nickname,building,unit,bm:raw->businessModel,owners:raw->owners').in('id', ids) : { data: [] as any[] }
  return { owners: ((o.data || []) as any[]).map(asOwner), listings: ((l.data || []) as any[]).map(asListing) }
}

/** The hints for one record. */
export async function guestyShowsFor(r: OORecord): Promise<GuestyShows | null> {
  if (!recordListingIds(r).length && !recordOwnerEmails(r).length) return null
  const g = await guestyFinancials(recordListingIds(r))
  return guestyShows(r, g.owners, g.listings)
}
