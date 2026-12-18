// OPS DESK DASHBOARD (Jon 2026-12-18). GET ?market=Miami|Broward|North|NorthAll|All&preset=today|yesterday|week|last7|last30|custom&from&to
// → { ok, from, to, kpiView, tiles[], team[] }. Read-only, plan:view (the desk). The market's Breezeway tasks over the
// window (the mirror) + same-day arrivals (Guesty). Team rows are FIRST NAMES only. Actual minutes come only where
// kpiVisible (owner/admin, or kpiToTeam on) or a market head for that market (RETHINK) — same rule as /api/command-center. Rules: lib/one-page-dash-rules.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { liveListings } from '@/lib/multical-data'
import { pageRows } from '@/lib/db-page'
import { taskTabOf, isDoneStatus } from '@/lib/task-tabs-rules'
import { getSetting } from '@/lib/app-settings'
import { CLEAN_RATES_KEY, resolveCleanRates, priceClean } from '@/lib/clean-rates'
import { DASH_V2_KEY, mergeDashV2, kpiVisible } from '@/lib/dispatch-rules'
import { minsOf } from '@/lib/one-page-today-rules'
import { dashRange, dashRoll, type DashPreset, type DashTask } from '@/lib/one-page-dash-rules'
import { MARKET_HEADS_KEY, cleanHeads, headSeesKpi } from '@/lib/market-heads-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const SCOPE: Record<string, string[] | null> = { All: null, Miami: ['Miami'], Broward: ['Broward'], North: ['North'], NorthAll: ['Broward', 'North'] }
const PRESETS = ['today', 'yesterday', 'week', 'last7', 'last30', 'custom']

export async function GET(req: NextRequest) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  const sp = req.nextUrl.searchParams
  const market = str(sp.get('market')) || 'All'
  if (!(market in SCOPE)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  const preset = (PRESETS.includes(str(sp.get('preset'))) ? str(sp.get('preset')) : 'today') as DashPreset
  const today = todayET()
  const { from, to } = dashRange(preset, today, str(sp.get('from')), str(sp.get('to')))
  try {
    const db = supabaseAdmin()
    const [units, rateCfg, dashCfg, headsRaw, headsKpi] = await Promise.all([
      liveListings(),
      getSetting<any>(CLEAN_RATES_KEY, null).catch(() => null),
      getSetting<any>(DASH_V2_KEY, null).catch(() => null),
      getSetting<any>(MARKET_HEADS_KEY, null).catch(() => null),
      // Heads see per-cleaner ACTUALS only when this row is {"on":true,"heads":[emails]} and the caller is listed (emails live in the DB only) (getSetting reads JSON objects only). Jon said yes 12-18 22:08Z (Vic 509: the 12-13 rule keeps them Jon/admin-only).
      getSetting<any>('desk_heads_kpi', null).catch(() => null),
    ])
    const scope = SCOPE[market]
    // RETHINK (Jon 12-18 20:42Z): a market head sees the KPI hours of the markets they run (All stays owner/admin).
    const kpiOk = kpiVisible(isSuperadmin(str(g.access.email)) || g.access.role === 'admin', mergeDashV2(dashCfg)) || (headsKpi?.on === true && Array.isArray(headsKpi?.heads) && headsKpi.heads.map((h: unknown) => str(h).trim().toLowerCase()).includes(str(g.access.email).trim().toLowerCase()) && headSeesKpi(str(g.access.email), cleanHeads(headsRaw), scope))
    const mine = new Map(units.filter(u => !scope || scope.includes(u.market)).map(u => [u.listingId, u]))
    const rates = resolveCleanRates(rateCfg)
    const kpiOf = (lid: string): number | null => {
      const u = mine.get(lid); if (!u) return null
      const pc = priceClean(rates, { building: u.building, name: u.unit, bedrooms: u.beds, market: u.market })
      return pc.source === 'none' || pc.outsourced || pc.ownerCleans ? 0 : Math.round(pc.hours * 60)
    }
    const [r, props, res] = await Promise.all([
      pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,reference_property_id,home_id,assignees,assignee_name,finished_at,started_at')
        .gte('scheduled_date', from).lte('scheduled_date', to).neq('status', 'deleted').order('id').range(a, b), 30),
      db.from('breezeway_properties').select('home_id,reference_property_id').limit(3000),
      pageRows<any>((a, b) => db.from('guesty_reservations').select('listing_id,check_in').gte('check_in', from).lte('check_in', to + 'T23:59:59')
        .in('status', ['confirmed', 'checked_in', 'checked_out']).order('check_in').range(a, b), 10),
    ])
    const byHome: Record<string, string> = {}
    for (const p of ((props.data || []) as any[])) byHome[String(p.home_id)] = str(p.reference_property_id)
    const tasks: DashTask[] = []
    for (const t of (r.rows as any[])) {
      const lid = str(t.reference_property_id) || byHome[String(t.home_id)] || ''
      if (!mine.has(lid)) continue
      const kind = taskTabOf(str(t.name), t.type_department)
      const asg = Array.isArray(t.assignees) ? t.assignees.map((a: any) => str(a?.name)).filter(Boolean) : []
      tasks.push({ kind, name: str(t.name).slice(0, 120), date: str(t.scheduled_date).slice(0, 10), listingId: lid, done: isDoneStatus(t.status, t.finished_at),
        startedAt: kpiOk ? t.started_at || null : null, finishedAt: t.finished_at || null, kpiMin: kind === 'departures' ? kpiOf(lid) : null,
        assignees: asg.length ? asg : (str(t.assignee_name) ? [str(t.assignee_name)] : []) })
    }
    // Same-day arrivals: unit + day → the listing's default check-in (4 PM when unset).
    const arrRows = ((res.rows || []) as any[]).filter(x => mine.has(str(x.listing_id)))
    const ids = Array.from(new Set(arrRows.map(x => str(x.listing_id))))
    const ci: Record<string, string> = {}
    if (ids.length) {
      const { data } = await db.from('guesty_listings').select('id,ci:raw->>defaultCheckInTime').in('id', ids)
      for (const l of ((data || []) as any[])) ci[str(l.id)] = str(l.ci)
    }
    const arrivals: Record<string, number> = {}
    for (const x of arrRows) arrivals[str(x.listing_id) + '|' + str(x.check_in).slice(0, 10)] = minsOf(ci[str(x.listing_id)] || '16:00')
    const out = dashRoll(tasks, arrivals, kpiOk)
    return NextResponse.json({ ok: true, market, from, to, today, kpiView: kpiOk, ...out, truncated: !!(r.truncated || res.truncated) })
  } catch (e: any) {
    console.error('one-page dash', e)
    return NextResponse.json({ ok: false, error: 'Could not load the dashboard.' }, { status: 500 })
  }
}
