// OPS BOARD /ops piece 1: what Push would send, for the Day view's overlay (dotted outline on the lanes), so the screen
// shows what Push sends. Owner-only while /ops is a preview. GET ?market=All|Miami|Broward|North|NorthAll&date=YYYY-MM-DD
// → { ok, moves: [{ taskId, ids, date, time, cancel }], deps: [{ listingId, date, ids }], creates: [{ key, listingId, unit,
//     name, department, date, assigneeId }] }. Names masked (noCodes(cleanText())); no guest data, no notes.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSettingFresh } from '@/lib/app-settings'
import { liveListings } from '@/lib/multical-data'
import { noCodes } from '@/lib/briefs/field-recap'
import { cleanText } from '@/lib/api-v1-text'
import { DESK_STAGED_KEY, readStaged } from '@/lib/desk-stage-rules'
import { DESK_CREATES_KEY, readCreates, createsFor } from '@/lib/ops-v3-add-rules'

export const dynamic = 'force-dynamic'
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const MARKETS = ['All', 'Miami', 'Broward', 'North', 'NorthAll']
const inMarket = (m: string, want: string) => want === 'All' || m === want || (want === 'NorthAll' && (m === 'Broward' || m === 'North'))
const safe = (n: string) => (noCodes(cleanText(n) || '') || '').slice(0, 120)

export async function GET(req: NextRequest) {
  const g = await requireLevel('schedule', 'view'); if (!g.ok) return g.res
  if (!isSuperadmin(str(g.access.email))) return NextResponse.json({ ok: false, error: 'Preview is owner-only.' }, { status: 403 })
  const sp = req.nextUrl.searchParams
  const market = MARKETS.includes(str(sp.get('market'))) ? str(sp.get('market')) : 'All'
  const date = /^\d{4}-\d{2}-\d{2}$/.test(str(sp.get('date'))) ? str(sp.get('date')) : ''
  if (!date) return NextResponse.json({ ok: false, error: 'date required' }, { status: 400 })
  try {
    const [stagedRaw, createsRaw, sched, units] = await Promise.all([
      getSettingFresh<unknown>(DESK_STAGED_KEY, null).catch(() => null),
      getSettingFresh<unknown>(DESK_CREATES_KEY, null).catch(() => null),
      supabaseAdmin().from('schedule_staged').select('listing_id,date,cleaner_id,helper_ids').eq('date', date).not('cleaner_id', 'is', null).limit(500),
      liveListings().catch(() => []),
    ])
    const mk = new Map(units.map(u => [u.listingId, u.market]))
    // Every staged entry of the market (not only one push's worth), the owner's cancels included.
    const moves = Object.values(readStaged(stagedRaw)).filter(e => inMarket(e.market, market) || !e.market).map(e => ({ taskId: e.taskId, ids: e.after.ids, date: e.after.date, time: e.after.time, cancel: e.op === 'cancel', replaced: !!e.replacedCancel }))
    const deps = ((sched.data || []) as any[]).filter(r => inMarket(mk.get(str(r.listing_id)) || '', market)).map(r => ({
      listingId: str(r.listing_id), date: str(r.date).slice(0, 10),
      ids: [Number(r.cleaner_id), ...(Array.isArray(r.helper_ids) ? r.helper_ids.map(Number).filter((n: number) => Number.isFinite(n) && n > 0) : [])] }))
    const creates = createsFor(readCreates(createsRaw), market).filter(c => c.date === date).map(c => ({ key: c.key, listingId: c.listingId, unit: c.unit, name: safe(c.name), department: c.department, date: c.date, assigneeId: c.assigneeId || null }))
    return NextResponse.json({ ok: true, moves, deps, creates })
  } catch (e) {
    console.error('desk staged', e)
    return NextResponse.json({ ok: false, error: 'Could not read what is staged.' }, { status: 500 })
  }
}
