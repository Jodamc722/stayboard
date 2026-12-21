// OPS DESK DASHBOARD (Jon 2026-12-18). GET ?market=Miami|Broward|North|NorthAll|All&preset=today|yesterday|week|last7|last30|custom&from&to
// → { ok, from, to, kpiView, tiles[], team[] }. Read-only, plan:view (the desk). The market's Breezeway tasks over the
// window (the mirror) + same-day arrivals (Guesty). Team rows are FIRST NAMES only. Actual minutes come only where
// kpiVisible (owner/admin, or kpiToTeam on) or a market head for that market (RETHINK) — same rule as /api/command-center. Rules: lib/one-page-dash-rules.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { deskKpiOk } from '@/lib/one-page-dash-access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { liveListings } from '@/lib/multical-data'
import { pageRows } from '@/lib/db-page'
import { taskTabOf, isDoneStatus } from '@/lib/task-tabs-rules'
import { getSetting } from '@/lib/app-settings'
import { CLEAN_RATES_KEY, resolveCleanRates, priceClean } from '@/lib/clean-rates'
import { minsOf } from '@/lib/one-page-today-rules'
import { dashRange, DASH_PRESET_KEYS, dashRoll, type DashPreset, type DashTask } from '@/lib/one-page-dash-rules'
import { getTimecardsCached } from '@/lib/homebase-labor'
import { nameMatchesRoster } from '@/lib/person-name'
import { kpiDays, fullNamesByFirst, gapWord, hrs } from '@/lib/one-page-kpi-rules'
import { getDrrKpi } from '@/lib/drr-kpi'
import { getStaffing } from '@/lib/staffing-derived'
import { nameMatches } from '@/lib/person-name'
import { kpiMinutesFor, drrTeam, srcSummary, type KpiSrc } from '@/lib/drr-kpi-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const SCOPE: Record<string, string[] | null> = { All: null, Miami: ['Miami'], Broward: ['Broward'], North: ['North'], NorthAll: ['Broward', 'North'] }

export async function GET(req: NextRequest) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  const sp = req.nextUrl.searchParams
  const market = str(sp.get('market')) || 'All'
  if (!(market in SCOPE)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  const preset = (DASH_PRESET_KEYS.includes(str(sp.get('preset'))) ? str(sp.get('preset')) : 'today') as DashPreset
  const today = todayET()
  const { from, to } = dashRange(preset, today, str(sp.get('from')), str(sp.get('to')))
  // noDrr=1: the caller does not show Eric's scorecard, so skip getStaffing and the scorecard build (the slowest cold
  // reads here). getDrrKpi still runs: its unit budgets set kpiMin on every departure clean.
  const noDrr = sp.get('noDrr') === '1'
  try {
    const db = supabaseAdmin()
    const scope = SCOPE[market]
    const [units, rateCfg, kpiOk] = await Promise.all([
      liveListings(),
      getSetting<any>(CLEAN_RATES_KEY, null).catch(() => null),
      // RETHINK (Jon 12-18 20:42Z): a market head sees the KPI hours of the markets they run (All stays owner/admin). lib/one-page-dash-access.
      deskKpiOk(g.access as any, scope),
    ])
    const mine = new Map(units.filter(u => !scope || scope.includes(u.market)).map(u => [u.listingId, u]))
    const rates = resolveCleanRates(rateCfg)
    const drr = await getDrrKpi()
    const kpiOf = (lid: string): number | null => {
      const u = mine.get(lid); if (!u) return null
      const pc = priceClean(rates, { building: u.building, name: u.unit, bedrooms: u.beds, market: u.market })
      // Jon 12-18 22:37Z: unit budget minutes from Eric's DRR scorecard first; priceClean only as the labelled fallback.
      const k = kpiMinutesFor(u.unit, drr.unitMin, { minutes: pc.source === 'none' ? null : Math.round(pc.hours * 60), skip: !!(pc.outsourced || pc.ownerCleans) })
      kpiSrcs.push(k.src)
      return k.min
    }
    const kpiSrcs: KpiSrc[] = []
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
    // KPI DAY (Jon 12-18 22:27Z): track each cleaner's TOTAL Homebase clocked hours (other tasks included) against the
    // KPI hours they earned (done departure cleans, split when shared). Only where actuals are visible (kpiOk); names stay
    // first names. Homebase failing or an incomplete range leaves the columns blank rather than wrong.
    // Jon 12-18 22:34Z ("punches can be updated"): nothing is stored. Clocked hours are read from Homebase and shared for
    // 90 s per date range (getTimecardsCached), so the today/week columns reuse one pull and edited punches show within
    // a minute and a half. clockedAt stamps it.
    let clockedAt: string | null = null
    // Staffing starts now, alongside the punches, and waits at most 5 s (it was 15 s, after the punches): a person is
    // looking at this page. Without it every DRR person counts and the card says so.
    const staffingP: Promise<Awaited<ReturnType<typeof getStaffing>> | null> = kpiOk && drr.housekeepers && !noDrr
      ? Promise.race([getStaffing(), new Promise<null>(r => setTimeout(() => r(null), 5_000))]).catch(() => null) : Promise.resolve(null)
    if (kpiOk && out.team.length) {
      let cards: { name: string; hours: number | null }[] | null = null
      // fast: one try per week, and skip Homebase for 30 s after a 429 (columns blank, not a 30 s wait). Capped at 8 s.
      try {
        const tc = await Promise.race([getTimecardsCached(from, to), new Promise<null>(r => setTimeout(() => r(null), 8_000))])
        cards = tc && tc.complete ? tc.cards : null; if (cards) clockedAt = tc!.at   // when Homebase was read, not when served
      } catch { cards = null }
      const earned = new Map<string, number>()
      for (const d of kpiDays(tasks.filter(t => t.done))) { const f = d.person.split(/\s+/)[0]; earned.set(f, (earned.get(f) || 0) + d.kpiMin) }
      const fulls = fullNamesByFirst(tasks.flatMap(t => t.assignees))
      const roster = cards ? Array.from(new Set(cards.map(c => c.name))) : []
      let cSum = 0, eSum = 0, any = false, cleaners = 0
      for (const row of out.team) {
        const e = earned.get(row.name) ?? 0
        let clocked: number | null = null
        if (cards) {
          const hit = new Set<string>()
          for (const full of fulls[row.name] || []) { const m = nameMatchesRoster(full, roster); if (m) hit.add(m) }
          if (hit.size) clocked = Math.round(60 * cards.filter(c => hit.has(c.name)).reduce((a, c) => a + (c.hours || 0), 0))
        }
        row.earnedH = Math.round(e / 6) / 10
        row.clockedH = clocked == null ? null : Math.round(clocked / 6) / 10
        row.gap = gapWord(clocked, e)
        if (clocked != null) { any = true; if (row.cleans > 0) { cSum += clocked; eSum += e; cleaners++ } }
      }
      // CLEANERS ONLY (today audit, Jon 2026-12-19: "22 h / 4.1 h — how does this make any sense"). The tile summed the whole
      // shift of everyone on the team table, inspectors and supervisors included, against KPI hours that only departure cleans
      // earn. It now adds up the people who finished a departure clean in the window; their rows below still show everyone.
      // On a range that includes today the day is not over: cleans still in progress earn nothing yet, and the line says so.
      if (any && cleaners) {
        const g = gapWord(cSum, eSum)
        const sub = [g?.text || '', `${cleaners} ${cleaners === 1 ? 'cleaner' : 'cleaners'}`, to >= today ? 'today so far' : ''].filter(Boolean).join(' · ')
        out.tiles.splice(2, 0, { key: 'clocked', label: 'Clocked vs KPI hours', tab: 'team', value: `${hrs(cSum)} / ${hrs(eSum)}`, sub })
      }
    }
    // ERIC'S SCORECARD (Jon 12-18 22:37Z: "pull the data directly from Erick's app"; KPI per person AND per team). The DRR's own
    // window (about a month), not the date picker: clocked hours, cleans, minutes per clean, speed vs budget, score. Same
    // gate as the actuals above (kpiOk). Names are first name + last initial (scorecard rule).
    // Who counts (Jon 22:54Z): our staffing (lib/staffing, from Homebase shifts + Breezeway assignments). Waits at most 15 s
    // on a cold cache; without it every DRR person counts and the card says so.
    const staffing = await staffingP
    const counts = staffing ? (name: string, shared: boolean) => { if (shared) return false; const s = staffing.rows.find(x => x.name === name || nameMatches(x.name, name)); return s ? s.kpiApplies : true } : undefined
    const drrOut = kpiOk && drr.housekeepers && !noDrr ? (() => { const t = drrTeam(drr.housekeepers, scope, counts); return t.people.length ? { from: drr.from, to: drr.to, syncedAt: drr.syncedAt, staffing: !!staffing, ...t } : null })() : null
    return NextResponse.json({ ok: true, market, from, to, today, kpiView: kpiOk, clockedAt, ...out, kpiSource: srcSummary(kpiSrcs), drr: drrOut, truncated: !!(r.truncated || res.truncated) })
  } catch (e: any) {
    console.error('one-page dash', e)
    return NextResponse.json({ ok: false, error: 'Could not load the dashboard.' }, { status: 500 })
  }
}
