// OPS BOARD v3.3 · the units' day (owner-only preview). GET ?market=All|Miami|Broward|North&date=YYYY-MM-DD
// → { stays: listingId → { out, checkedOut, in, nextIn, occupied } }. Times are the listing's default check-in/out
// (Guesty keeps dates only); checkedOut = Guesty already marked the leaving stay checked out. No guest data.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { liveListings } from '@/lib/multical-data'
import type { V3Stay } from '@/lib/ops-v3-rules'

export const dynamic = 'force-dynamic'
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const add = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const SCOPE: Record<string, string[] | null> = { All: null, Miami: ['Miami'], Broward: ['Broward'], North: ['Broward', 'North'], PalmBeach: ['North'] }
const t5 = (v: string, d: string) => (/^\d{1,2}:\d{2}/.test(v) ? v.slice(0, 5).padStart(5, '0') : d)

export async function GET(req: NextRequest) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  if (!isSuperadmin(str(g.access.email))) return NextResponse.json({ ok: false, error: 'Preview is owner-only.' }, { status: 403 })
  const sp = req.nextUrl.searchParams
  const market = str(sp.get('market')) || 'All'
  if (!(market in SCOPE)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  const day = /^\d{4}-\d{2}-\d{2}$/.test(str(sp.get('date'))) ? str(sp.get('date')) : todayET()
  try {
    const db = supabaseAdmin()
    const units = (await liveListings()).filter(u => !SCOPE[market] || SCOPE[market]!.includes(u.market))
    const ids = units.map(u => u.listingId)
    if (!ids.length) return NextResponse.json({ ok: true, day, stays: {} })
    const live = ['confirmed', 'checked_in', 'checked_out']
    // Both chunked reads run at once, every chunk in parallel (they were two sequential loops).
    const chunks: string[][] = []
    for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200))
    const [resParts, timeParts] = await Promise.all([
      Promise.all(chunks.map(c => db.from('guesty_reservations').select('listing_id,check_in,check_out,status').in('listing_id', c)
        .in('status', live).lte('check_in', add(day, 30)).gte('check_out', day).limit(5000))),
      Promise.all(chunks.map(c => db.from('guesty_listings').select('id,ci:raw->>defaultCheckInTime,co:raw->>defaultCheckOutTime').in('id', c))),
    ])
    const rows: any[] = []
    for (const { data } of resParts) rows.push(...((data || []) as any[]))
    const times: Record<string, { ci: string; co: string }> = {}
    for (const { data } of timeParts) for (const l of (data || []) as any[]) times[str(l.id)] = { ci: t5(str(l.ci), '16:00'), co: t5(str(l.co), '11:00') }
    const stays: Record<string, V3Stay> = {}
    for (const id of ids) stays[id] = { out: null, checkedOut: false, in: null, nextIn: null, occupied: false }
    for (const r of rows) {
      const s = stays[str(r.listing_id)]; if (!s) continue
      const ci = str(r.check_in).slice(0, 10), co = str(r.check_out).slice(0, 10), t = times[str(r.listing_id)] || { ci: '16:00', co: '11:00' }
      if (co === day) { s.out = t.co; s.checkedOut = s.checkedOut || r.status === 'checked_out' }
      if (ci === day) s.in = t.ci
      else if (ci > day && (!s.nextIn || ci < s.nextIn)) s.nextIn = ci
      if (ci < day && co > day) s.occupied = true
    }
    return NextResponse.json({ ok: true, day, stays })
  } catch (e) {
    console.error('ops-v3 stays', e)
    return NextResponse.json({ ok: false, error: 'Could not read the stays.' }, { status: 500 })
  }
}
