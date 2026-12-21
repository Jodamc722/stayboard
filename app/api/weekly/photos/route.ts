// /api/weekly/photos — property photos for the weekly meeting deck's cover and market openers (Jon, 2026-12-21:
// "more Stay looks"). For each market, the cover picture of its biggest buildings' listings (Guesty), so the deck
// opens on our own homes. Weekly meeting view only. Photo URLs and building names only, nothing else.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { marketOf } from '@/lib/segments'
import { deckPhotos } from '@/lib/weekly-meeting-rules'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function GET() {
  const g = await requireLevel('weekly', 'view'); if (!g.ok) return g.res
  try {
    const { data, error } = await supabaseAdmin().from('guesty_listings').select('building, address_city, nickname, pic:raw->picture').eq('status', 'active').limit(1000)
    if (error) throw error
    const rows = (data || []).map((r: any) => ({
      building: String(r.building || ''), market: marketOf(r.building, r.address_city, r.nickname),
      url: String(r.pic?.large || r.pic?.regular || r.pic?.original || ''),
    }))
    return NextResponse.json({ ok: true, byMarket: deckPhotos(rows) }, { headers: NO_STORE })
  } catch (e: any) {
    console.error('weekly photos', e)
    return NextResponse.json({ ok: false, error: 'Could not read photos.' }, { status: 500, headers: NO_STORE })
  }
}
