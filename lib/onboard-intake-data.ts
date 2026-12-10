// What the intake review (lib/onboard-intake-review.ts) checks a new owner against: every Guesty listing (building,
// address, unit numbers) and every Guesty owner (to spot one who is already there). Read-only. Server-only.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import type { ReviewListing, ReviewOwner } from './onboard-intake-review'

export async function reviewData(): Promise<{ listings: ReviewListing[]; guestyOwners: ReviewOwner[] }> {
  const db = supabaseAdmin()
  const [{ data: ls }, { data: os }] = await Promise.all([
    db.from('guesty_listings').select('nickname, building, address:raw->address->>full').limit(2000), // one row per listing, ~300
    db.from('guesty_owners').select('full_name, email, listing_ids').limit(2000), // one row per owner
  ])
  return {
    listings: (ls || []).map((l: any) => ({ nickname: String(l.nickname || ''), building: l.building || null, address: l.address || null })),
    guestyOwners: (os || []).map((o: any) => ({ name: String(o.full_name || ''), email: String(o.email || ''), listings: Array.isArray(o.listing_ids) ? o.listing_ids.length : 0 })),
  }
}
