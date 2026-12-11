// OWNER CONTACTS (Jon, 2026-12-10: "have a owner contact page with all owner details, please pull from
// guesty, like vendor"). One card per owner from our mirror of Guesty's /owners, with the units and
// buildings each owner has.
//
//   GET  /api/owners   → every owner's contact card (view on 'owners')
//   POST /api/owners   → read the owners from Guesty again now (edit on 'owners'; one pull a minute)
//
// Owner phone numbers, emails and addresses are personal details, so this is NOT an everyone page the
// way Vendors is: the 'owners' level follows Billing until a role sets it (lib/features LEVEL_FALLBACK).
// Guesty's free-text owner notes go only to edit and full. It reads Guesty and writes only our mirror.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pageRows } from '@/lib/db-page'
import { syncOwners } from '@/lib/guesty-owner-sync'
import { ownerContact, sortOwners, type ListingLite, type OwnerRow } from '@/lib/owner-contacts'

const COOLDOWN_MS = 60_000   // one pull a minute, whoever presses it (same rule as /api/billing/owners)

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET() {
  const g = await requireLevel('owners', 'view')
  if (!g.ok) return g.res
  const lv = String(g.access.levels?.owners || '')
  const canEdit = lv === 'edit' || lv === 'full'
  const sb = supabaseAdmin()
  const [own, lst] = await Promise.all([
    pageRows<OwnerRow>((a, b) => sb.from('guesty_owners').select('id,full_name,email,phone,listing_ids,synced_at,raw').order('id').range(a, b), 3),
    pageRows<ListingLite>((a, b) => sb.from('guesty_listings').select('id,nickname,title,building,address_city').order('id').range(a, b), 6),
  ])
  if (own.truncated || lst.truncated) console.error('owners: a read stopped early; some owners or units may be missing')
  const byId: Record<string, ListingLite> = {}
  for (const l of lst.rows) byId[String(l.id)] = l
  const owners = sortOwners(own.rows.map(r => ownerContact(r, byId, canEdit)))
  const synced = own.rows.map(r => String(r.synced_at || '')).sort().pop() || null
  return NextResponse.json({ ok: true, owners, synced, canEdit })
}

export async function POST() {
  const g = await requireLevel('owners', 'edit')
  if (!g.ok) return g.res
  const { data } = await supabaseAdmin().from('guesty_owners').select('synced_at').order('synced_at', { ascending: false }).limit(1)
  const last = Date.parse(String((data || [])[0]?.synced_at || ''))
  if (Number.isFinite(last) && Date.now() - last < COOLDOWN_MS) {
    return NextResponse.json({ ok: true, owners: 0, cooldown: true, wait: Math.ceil((COOLDOWN_MS - (Date.now() - last)) / 1000) })
  }
  try { return NextResponse.json({ ok: true, owners: await syncOwners() }) }
  catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 502 }) }
}
