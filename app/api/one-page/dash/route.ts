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
import { kpiDays, fullNamesByFirst, budgetWord, hrs, missingWord, otherTaskMin } from '@/lib/one-page-kpi-rules'
import { getDrrKpi } from '@/lib/drr-kpi'
import { getStaffing } from '@/lib/staffing-derived'
import { buildingHome } from '@/lib/segments'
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
      db.from('breezeway_properties').select('home_id,reference_property_id,name').limit(3000),
      pageRows<any>((a, b) => db.from('guesty_reservations').select('listing_id,check_in').gte('check_in', from).lte('check_in', to + 'T23:59:59')
        .in('status', ['confirmed', 'checked_in', 'checked_out']).order('check_in').range(a, b), 10),
    ])
    const byHome: Record<string, string> = {}
    const homeName: Record<string, string> = {}
    for (const p of ((props.data || []) as any[])) { byHome[String(p.home_id)] = str(p.reference_property_id); homeName[String(p.home_id)] = str(p.name) }
    const tasks: DashTask[] = []
    const bzIdsByFirst: Record<string, Set<string>> = {}
    for (const t of (r.rows as any[])) {
      const lid = str(t.reference_property_id) || byHome[String(t.home_id)] || ''
      // Building homes (17 West / Eden common areas, pool, trash, weekly walk: no Guesty listing) count in their building's
      // market (Dana 12-21), never as a departure clean and never in the KPI budget.
      const bh = mine.has(lid) ? null : buildingHome(homeName[String(t.home_id)])
      if (!mine.has(lid) && !(bh && (!scope || scope.includes(bh.market)))) continue
      const kind0 = taskTabOf(str(t.name), t.type_department)
      const kind = bh && kind0 === 'departures' ? 'other' : kind0
      const asg = Array.isArray(t.assignees) ? t.assignees.map((a: any) => str(a?.name)).filter(Boolean) : []
      if (Array.isArray(t.assignees)) for (const a of t.assignees) { const id = str(a?.id ?? a?.assignee_id), f = str(a?.name).trim().split(/\s+/)[0]; if (id && f) { (bzIdsByFirst[f] ||= new Set()).add(id) } }
      const done = isDoneStatus(t.status, t.finished_at)
      tasks.push({ kind, name: str(t.name).slice(0, 120), date: str(t.scheduled_date).slice(0, 10), listingId: bh ? null : lid, done,
        started: !done && (str(t.status).toLowerCase() === 'in_progress' || !!t.started_at),
        startedAt: kpiOk ? t.started_at || null : null, finishedAt: t.finished_at || null, kpiMin: kind === 'departures' && !bh ? kpiOf(lid) : null,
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
    const nowP = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date())
    const nowMin = Number(nowP.find(x => x.type === 'hour')?.value || 0) * 60 + Number(nowP.find(x => x.type === 'minute')?.value || 0)
    const out = dashRoll(tasks, arrivals, kpiOk, to >= today ? { today, nowMin } : undefined)
    // KPI DAY (Jon 12-18 22:27Z): track each cleaner's TOTAL Homebase clocked hours (other tasks included) against the
    // KPI hours they earned (done departure cleans, split when shared). Only where actuals are visible (kpiOk); names stay
    // first names. Homebase failing or an incomplete range leaves the columns blank rather than wrong.
    // Jon 12-18 22:34Z ("punches can be updated"): nothing is stored. Clocked hours are read from Homebase and shared for
    // 90 s per date range (getTimecardsCached), so the today/week columns reuse one pull and edited punches show within
    // a minute and a half. clockedAt stamps it.
    let clockedAt: string | null = null
    let clockedMissing: string[] = []
    let unmatchedNamesOut: string[] = []
    let notKpi = 0
    // Staffing starts now, alongside the punches, and waits at most 5 s (it was 15 s, after the punches): a person is
    // looking at this page. Without it every DRR person counts and the card says so.
    // Also who is on the housekeeping KPI (Jon 12-21 "KPI's are specific to housekeepers"), so it runs whenever actuals show.
    const staffingP: Promise<Awaited<ReturnType<typeof getStaffing>> | null> = kpiOk
      ? Promise.race([getStaffing(), new Promise<null>(r => setTimeout(() => r(null), 5_000))]).catch(() => null) : Promise.resolve(null)
    if (kpiOk) {
      let cards: { name: string; hours: number | null; userIds?: string[] }[] | null = null
      // fast: one try per week, and skip Homebase for 30 s after a 429 (columns blank, not a 30 s wait). Capped at 8 s.
      // Hotfix 12-21 (Jon: "I picked seven days and nothing is populating"): weeks come from the shared week cache and a
      // range Homebase only partly returned is SHOWN with its missing dates named, never blanked. Waits at most 7 s; weeks
      // still loading keep loading in the background for the next view.
      if (out.team.length) try {
        const tc = await Promise.race([getTimecardsCached(from, to, 7_000), new Promise<null>(r => setTimeout(() => r(null), 8_500))])
        if (tc && (tc.complete || tc.cards.length)) { cards = tc.cards; clockedAt = tc.at; clockedMissing = tc.missing }
        else clockedMissing = tc ? tc.missing : [from === to ? from : from + '..' + to]
      } catch { cards = null }
      // KPI BUDGET (Jon 2026-12-21 12:25 PM ET: "if we have 10 cleans in Broward at two hours per clean ... we have 20 hours of
      // cleaning hours allocated for that day"). The day's KPI is fixed up front: the KPI hours of every departure clean
      // scheduled in range (Eric's per-unit hours), not what has been finished. Each cleaner's budget = their assigned cleans
      // (split when shared). Clocked hours (Homebase, whole shift) count against it: hours left, or over budget.
      const dep = tasks.filter(t => t.kind === 'departures')
      const budgetAll = dep.reduce((a, t) => a + (t.kpiMin || 0), 0)
      const budget = new Map<string, number>()
      for (const d of kpiDays(dep)) { const f = d.person.split(/\s+/)[0]; budget.set(f, (budget.get(f) || 0) + d.kpiMin) }
      const fulls = fullNamesByFirst(tasks.flatMap(t => t.assignees))
      // HOUSEKEEPERS ONLY (Jon 12-21 12:26 PM ET "KPI's are specific to housekeepers"): the team KPI table and the clocked sum
      // keep only people lib/staffing puts on the housekeeping KPI (housekeepers, agency cleaners, HK supervisors who clean,
      // per Jon 12-19). Ops managers, maintenance, office and inspectors leave the table. Their departure cleans STAY in the
      // budget (the clean still has to be done in KPI time); their hours never join the housekeepers' clocked total.
      // Someone staffing doesn't know yet (new hire) stays in, so a cleaner is never dropped.
      const st = await staffingP
      const onKpi = (first: string) => {
        if (!st) return true
        let known = false
        for (const full of fulls[first] || []) { const r = st.rows.find(x => x.name === full || nameMatches(x.name, full)); if (r) { known = true; if (r.kpiApplies) return true } }
        return !known
      }
      const before = out.team.length
      out.team = out.team.filter(r => onKpi(r.name))
      notKpi = before - out.team.length
      const roster = cards ? Array.from(new Set(cards.map(c => c.name))) : []
      // MATCH BY ID FIRST (Dana 12-21: Mirian, Paola, Leana, Maria S. had no hours). Breezeway person id -> person_xref ->
      // Homebase id, compared with the ids on each timecard. The name match stays as the fallback for people not linked yet.
      const hbIdsByFirst: Record<string, Set<string>> = {}
      if (cards) {
        const bzAll = Array.from(new Set(out.team.flatMap(r => Array.from(bzIdsByFirst[r.name] || []))))
        if (bzAll.length) {
          const { data: xr } = await db.from('person_xref').select('breezeway_id,homebase_id').in('breezeway_id', bzAll).not('homebase_id', 'is', null)
          const hbOf = new Map<string, string>(); for (const x of (xr || []) as any[]) hbOf.set(str(x.breezeway_id), str(x.homebase_id))
          for (const row of out.team) for (const b of Array.from(bzIdsByFirst[row.name] || [])) { const h = hbOf.get(b); if (h) (hbIdsByFirst[row.name] ||= new Set()).add(h) }
        }
      }
      let cSum = 0, cleaners = 0, unmatched = 0, idMatched = 0, nameMatched = 0
      const unmatchedNames: string[] = []
      // ID MATCHES CLAIM THEIR CARDS FIRST (Dana 12-29: a "Jessica" row showed Yessica's 207 h through the loose name match).
      // A Homebase card that belongs to someone by id is never handed to another row by name, and a row that matched by id
      // takes no name matches on top.
      const byIdOf = new Map<string, typeof cards>()
      const claimed = new Set<string>()
      if (cards) for (const row of out.team) {
        const ids = hbIdsByFirst[row.name]
        const byId = ids && ids.size ? cards.filter(c => (c.userIds || []).some((u: string) => ids.has(u))) : []
        byIdOf.set(row.name, byId); for (const c of byId) claimed.add(c.name)
      }
      const freeRoster = roster.filter(n => !claimed.has(n))
      for (const row of out.team) {
        const bm = budget.get(row.name) ?? 0
        let clocked: number | null = null
        if (cards) {
          const byId = byIdOf.get(row.name) || []
          const hit = new Set<string>(byId.map(c => c.name))
          if (!byId.length) for (const full of fulls[row.name] || []) { const m = nameMatchesRoster(full, freeRoster); if (m) hit.add(m) }
          clocked = hit.size ? Math.round(60 * cards.filter(c => hit.has(c.name)).reduce((a, c) => a + (c.hours || 0), 0)) : null
          if (byId.length) idMatched++; else if (hit.size) nameMatched++
          if (bm && clocked == null) unmatchedNames.push((fulls[row.name] || [row.name])[0].split(/\s+/).map((w, i) => i ? w.charAt(0) + '.' : w).join(' '))
        }
        row.budgetH = bm ? Math.round(bm / 6) / 10 : null
        row.clockedH = clocked == null ? null : Math.round(clocked / 6) / 10
        row.gap = bm ? budgetWord(clocked, bm) : null
        if (bm) { if (clocked != null) { cSum += clocked; cleaners++ } else if (cards) unmatched++ }
      }
      unmatchedNamesOut = unmatchedNames
      // PROOF LINE (12-21): one log per load, counts only (no names, no hours), so a head's normal load shows in prod logs
      // whether Homebase was read in full and how people matched.
      console.log('[desk-hours] ' + JSON.stringify({ market, from, to, cards: cards ? cards.length : null, missing: clockedMissing.length, team: out.team.length, idMatched, nameMatched, unmatched: unmatchedNames.length }))
      // Cleaners only: people with departure cleans assigned. Inspectors and maintenance are on their own rows, not in the sum.
      const live = to >= today ? ' so far' : ''
      // A PARTLY READ RANGE IS NOT A NUMBER (Dana 12-29: Miami Nov 15-Dec 28 read "632 / 1,119 h, 486 h left" with four weeks
      // of punches missing). Any missing date blanks the headline; the partial total moves to the sub line, labelled.
      const partial = !!cards && clockedMissing.length > 0
      const w = cards && !partial ? budgetWord(cSum, budgetAll) : null
      // Context only (Jon 12-29 17:04Z): the housekeepers' timed inspections and other tasks, never in the budget.
      const otherMin = otherTaskMin(tasks, new Set(out.team.map(r => r.name)))
      const sub = !budgetAll ? 'No departure cleans scheduled'
        : !cards ? `${hrs(budgetAll)} budget · Homebase still loading, refresh in a minute`
        : partial ? [`Hours still loading: Homebase missing ${missingWord(clockedMissing)}, retrying`, `${hrs(cSum)} read so far of ${hrs(budgetAll)} budget`].join(' · ')
        : [`${hrs(cSum)} clocked${live} of ${hrs(budgetAll)} budget`, w?.text || '', unmatched ? `${unmatched} not found in Homebase` : ''].filter(Boolean).join(' · ')
      const subAll = otherMin ? `${sub} · Other tasks: ${hrs(otherMin)} (not in the KPI)` : sub
      out.tiles.splice(2, 0, { key: 'clocked', label: 'Cleaning hours: clocked vs KPI budget', tab: 'team', value: `${cards && !partial ? hrs(cSum) : '—'} / ${hrs(budgetAll)}`, sub: subAll, strong: !!w?.over,
        what: `KPI hours of every departure clean scheduled · ${cleaners} ${cleaners === 1 ? 'cleaner' : 'cleaners'} clocked` })
    }
    // ERIC'S SCORECARD (Jon 12-18 22:37Z: "pull the data directly from Erick's app"; KPI per person AND per team). The DRR's own
    // window (about a month), not the date picker: clocked hours, cleans, minutes per clean, speed vs budget, score. Same
    // gate as the actuals above (kpiOk). Names are first name + last initial (scorecard rule).
    // Who counts (Jon 22:54Z): our staffing (lib/staffing, from Homebase shifts + Breezeway assignments). Waits at most 15 s
    // on a cold cache; without it every DRR person counts and the card says so.
    const staffing = await staffingP
    const counts = staffing ? (name: string, shared: boolean) => { if (shared) return false; const s = staffing.rows.find(x => x.name === name || nameMatches(x.name, name)); return s ? s.kpiApplies : true } : undefined
    const drrOut = kpiOk && drr.housekeepers && !noDrr ? (() => { const t = drrTeam(drr.housekeepers, scope, counts); return t.people.length ? { from: drr.from, to: drr.to, syncedAt: drr.syncedAt, staffing: !!staffing, ...t } : null })() : null
    return NextResponse.json({ ok: true, market, from, to, today, kpiView: kpiOk, clockedAt, clockedMissing, unmatched: kpiOk ? unmatchedNamesOut : [], notKpi, staffingKnown: kpiOk ? !!(await staffingP) : null, ...out, kpiSource: srcSummary(kpiSrcs), drr: drrOut, truncated: !!(r.truncated || res.truncated) })
  } catch (e: any) {
    console.error('one-page dash', e)
    return NextResponse.json({ ok: false, error: 'Could not load the dashboard.' }, { status: 500 })
  }
}
