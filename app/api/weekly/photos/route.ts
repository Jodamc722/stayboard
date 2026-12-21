// /api/weekly/photos — property photos for the weekly meeting deck's cover and market openers (Jon, 2026-12-21:
// "more Stay looks"). For each market, an outside, view or pool photo of its biggest buildings (Guesty), so the deck
// opens on our own homes. Weekly meeting view only. Photo URLs and building names only, nothing else.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { marketOf } from '@/lib/segments'
import { deckPhotos, photoScore } from '@/lib/weekly-meeting-rules'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function GET() {
  const g = await requireLevel('weekly', 'view'); if (!g.ok) return g.res
  try {
    const { data, error } = await supabaseAdmin().from('guesty_listings').select('building, address_city, nickname, pics:raw->pictures').eq('status', 'active').limit(1000)
    if (error) throw error
    // One photo a listing: its best outside, view or pool shot by caption (lib/weekly-meeting-rules photoScore);
    // a listing with none gives none, and the slide falls back to plain navy (Mia 12-21).
    const rows = (data || []).map((r: any) => {
      const pics: any[] = Array.isArray(r.pics) ? r.pics.slice(0, 40) : []
      let best = { url: '', score: 0 }
      for (const p of pics) { const sc = photoScore(p?.caption); if (sc > best.score) best = { url: String(p?.original || p?.large || p?.regular || ''), score: sc } }
      return { building: String(r.building || ''), market: marketOf(r.building, r.address_city, r.nickname), url: best.url, score: best.score }
    })
    return NextResponse.json({ ok: true, byMarket: deckPhotos(rows) }, { headers: NO_STORE })
  } catch (e: any) {
    console.error('weekly photos', e)
    return NextResponse.json({ ok: false, error: 'Could not read photos.' }, { status: 500, headers: NO_STORE })
  }
}
