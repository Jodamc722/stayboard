// OPS DESK ROUND 2 · Field brief "Owner arrivals this week" (owner-only preview /ops). GET ?market=All|Miami|Broward|North|PalmBeach&date=
// → { ok, owners: [{ listingId, unit, checkIn, nights }] }: confirmed OWNER stays (Guesty source 'owner') that begin in the 7 days
// from the day, in the market's live listings, soonest first. No names, contacts or notes: the unit and the dates only.
// Read-only; the rail's "Add both" stages the prep tasks through /api/ops-v3/add (task guard, Push sends).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { liveListings } from '@/lib/multical-data'
import { deskUnit } from '@/lib/segments'

export const dynamic = 'force-dynamic'
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const add = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const SCOPE: Record<string, string[] | null> = { All: null, Miami: ['Miami'], Broward: ['Broward'], North: ['Broward', 'North'], PalmBeach: ['North'] }

export async function GET(req: NextRequest) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  if (!isSuperadmin(str(g.access.email))) return NextResponse.json({ ok: false, error: 'Preview is owner-only.' }, { status: 403 })
  const sp = req.nextUrl.searchParams
  const market = str(sp.get('market')) || 'All'
  if (!(market in SCOPE)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  const day = /^\d{4}-\d{2}-\d{2}$/.test(str(sp.get('date'))) ? str(sp.get('date')) : todayET()
  try {
    const units = new Map((await liveListings()).filter(u => !SCOPE[market] || SCOPE[market]!.includes(u.market)).map(u => [u.listingId, u]))
    const { data, error } = await supabaseAdmin().from('guesty_reservations').select('listing_id,check_in,nights')
      .eq('source', 'owner').eq('status', 'confirmed').gte('check_in', day).lte('check_in', add(day, 7) + 'T23:59:59').order('check_in').limit(200)
    if (error) throw error
    const owners = ((data || []) as any[]).filter(r => units.has(str(r.listing_id))).map(r => {
      const u = units.get(str(r.listing_id))!
      return { listingId: str(r.listing_id), unit: deskUnit(u.unit, u.building), checkIn: str(r.check_in).slice(0, 10), nights: Number(r.nights) || null }
    })
    return NextResponse.json({ ok: true, day, owners })
  } catch (e) {
    console.error('ops-v3 owners', e)
    return NextResponse.json({ ok: false, error: 'Could not read owner stays.' }, { status: 500 })
  }
}
