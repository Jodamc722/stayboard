// OPS BOARD v3.3 · Dashboard (owner-only preview). GET ?market=All|Miami|Broward|North
// → 8 KPI tiles + per-cleaner table from Eric's scorecard (DRR, its own window), who counts from our staffing
// (lib/staffing-derived), inspections passed from Breezeway-scored inspections in the same window.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getDrrKpi } from '@/lib/drr-kpi'
import { getStaffing } from '@/lib/staffing-derived'
import { nameMatches } from '@/lib/person-name'
import { v3People, dashTiles } from '@/lib/ops-v3-rules'

export const dynamic = 'force-dynamic'
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const SCOPE: Record<string, string[] | null> = { All: null, Miami: ['Miami'], Broward: ['Broward'], North: ['Broward', 'North'], PalmBeach: ['North'] }

export async function GET(req: NextRequest) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  if (!isSuperadmin(str(g.access.email))) return NextResponse.json({ ok: false, error: 'Preview is owner-only.' }, { status: 403 })
  const market = str(req.nextUrl.searchParams.get('market')) || 'All'
  if (!(market in SCOPE)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  const scope = SCOPE[market]
  try {
    const drr = await getDrrKpi()
    if (!drr.housekeepers || !Array.isArray(drr.housekeepers) || !drr.housekeepers.length) return NextResponse.json({ ok: true, market, source: null, tiles: [], people: [] })
    const staffing = await Promise.race([getStaffing(), new Promise<null>(r => setTimeout(() => r(null), 15_000))]).catch(() => null)
    const counts = staffing ? (name: string, shared: boolean) => { if (shared) return false; const s = staffing.rows.find(x => x.name === name || nameMatches(x.name, name)); return s ? s.kpiApplies : true } : undefined
    const { people, team } = v3People(drr.housekeepers, scope, true, counts)
    let q = supabaseAdmin().from('inspection_results').select('yes_count,no_count,market').in('kind', ['hk_post_clean', 'arrival']).limit(5000)
    if (drr.from) q = q.gte('scheduled_date', drr.from)
    if (drr.to) q = q.lte('scheduled_date', drr.to)
    const { data: ins } = await q
    let inspPassed = 0, inspTotal = 0
    for (const r of (ins || []) as any[]) {
      if (scope && !scope.includes(str(r.market) === 'Palm Beach' ? 'North' : str(r.market))) continue
      if ((r.yes_count || 0) + (r.no_count || 0) === 0) continue
      inspTotal++; if (!r.no_count) inspPassed++
    }
    const tiles = dashTiles({ people, minPerCleanBudget: null, ...team, inspPassed, inspTotal, reclean: inspTotal - inspPassed, owner: true })
    return NextResponse.json({ ok: true, market, source: { from: drr.from, to: drr.to, syncedAt: drr.syncedAt, staffing: !!staffing }, tiles, people })
  } catch (e) {
    console.error('ops-v3 kpi', e)
    return NextResponse.json({ ok: false, error: 'Could not read the KPI feed.' }, { status: 500 })
  }
}
