// ONE-PAGE DESK, PIECE 3: the Schedule tab's week. GET ?market=All|Miami|Broward|North&from=YYYY-MM-DD
// → { ok, from, today, days[], cards[] }: every Breezeway task in the 7 days from `from` (the mirror), placed by the
// live listings, kept to the market. Read-only, schedule:view. Names go through noCodes (no door codes on the page).
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { liveListings } from '@/lib/multical-data'
import { pageRows } from '@/lib/db-page'
import { taskTabOf, isDoneStatus } from '@/lib/task-tabs-rules'
import { noCodes } from '@/lib/briefs/field-recap'
import { cleanText } from '@/lib/api-v1-text'
import { unitLabel } from '@/lib/segments'
import { weekDays, type WeekCard } from '@/lib/one-page-move-rules'
import { getSettingFresh, getSetting } from '@/lib/app-settings'
import { CLEAN_RATES_KEY, resolveCleanRates, priceClean } from '@/lib/clean-rates'
import { getDrrKpi } from '@/lib/drr-kpi'
import { kpiMinutesFor, srcSummary, type KpiSrc } from '@/lib/drr-kpi-rules'
import { listBreezewayPeople } from '@/lib/breezeway'
import { DESK_STAGED_KEY, DESK_PUSH_LOG_KEY, readStaged, pushBatch, lastPushLine, type PushLogEntry } from '@/lib/desk-stage-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
/** Mia 12-18: a cut title ends in "…" so it never reads as a typo. */
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)
const MARKETS = ['All', 'Miami', 'Broward', 'North']

export async function GET(req: NextRequest) {
  const g = await requireLevel('schedule', 'view'); if (!g.ok) return g.res
  const today = todayET()
  const qf = str(req.nextUrl.searchParams.get('from'))
  const from = /^\d{4}-\d{2}-\d{2}$/.test(qf) ? qf : today
  const market = MARKETS.includes(str(req.nextUrl.searchParams.get('market'))) ? str(req.nextUrl.searchParams.get('market')) : 'All'
  const days = weekDays(from)
  try {
    const db = supabaseAdmin()
    const [units, r, props, rateCfg] = await Promise.all([
      liveListings(),
      pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,reference_property_id,home_id,assignees,assignee_name,finished_at,started_at,sched:raw->>scheduled_time')
        .gte('scheduled_date', days[0]).lte('scheduled_date', days[6]).neq('status', 'deleted').order('id').range(a, b), 20),
      db.from('breezeway_properties').select('home_id,reference_property_id,name').limit(3000),
      getSetting<any>(CLEAN_RATES_KEY, null).catch(() => null),
    ])
    // RETHINK PIECE 2: staged desk changes show on top of Breezeway (a task staged INTO this week is read too).
    const [stagedRaw, logRaw] = await Promise.all([getSettingFresh<unknown>(DESK_STAGED_KEY, null).catch(() => null), getSettingFresh<unknown>(DESK_PUSH_LOG_KEY, null).catch(() => null)])
    const staged = readStaged(stagedRaw)
    // RETHINK PIECE 3: departure picks staged in the Scheduler (schedule_staged) are the same pending work.
    const { data: sched } = await db.from('schedule_staged').select('listing_id,date,cleaner_id,cleaner_name,helper_ids,helper_names').gte('date', today).not('cleaner_id', 'is', null).limit(500)
    const schedBy = new Map<string, any>()
    for (const x of (sched || []) as any[]) schedBy.set(str(x.listing_id) + '|' + str(x.date).slice(0, 10), x)
    const have = new Set((r.rows as any[]).map(t => str(t.id)))
    const pull = Object.values(staged).filter(e => !have.has(e.taskId) && e.after.date >= days[0] && e.after.date <= days[6]).map(e => e.taskId).slice(0, 200)
    if (pull.length) {
      const { data } = await db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,reference_property_id,home_id,assignees,assignee_name,finished_at,started_at,sched:raw->>scheduled_time').in('id', pull).neq('status', 'deleted')
      for (const t of (data || []) as any[]) (r.rows as any[]).push(t)
    }
    const roster: Record<number, string> = {}
    if (Object.keys(staged).length) { try { for (const p of await listBreezewayPeople()) roster[Number((p as any).id)] = str((p as any).name) } catch { /* names fall back */ } }
    // KPI DAY (Jon 12-18 22:27Z): each departure carries its KPI minutes (same priceClean as the Scheduler and /api/hk-kpi;
    // 0 when outsourced, owner-cleaned or unpriced) so a cleaner's row can show their KPI day. Targets, not actuals.
    const rates = resolveCleanRates(rateCfg)
    const kpiBy: Record<string, number> = {}
    // Jon 12-18 22:37Z: unit budget minutes from Eric's DRR scorecard first; priceClean only as the labelled fallback.
    const drr = await getDrrKpi()
    const srcBy: Record<string, KpiSrc> = {}
    for (const u of units) { const pc = priceClean(rates, { building: u.building, name: u.unit, bedrooms: u.beds, market: u.market }); const k = kpiMinutesFor(u.unit, drr.unitMin, { minutes: pc.source === 'none' ? null : Math.round(pc.hours * 60), skip: !!(pc.outsourced || pc.ownerCleans) }); kpiBy[u.listingId] = k.min; srcBy[u.listingId] = k.src }
    const byL: Record<string, { unit: string; market: string }> = {}
    for (const u of units) byL[u.listingId] = { unit: unitLabel(u.unit, u.building), market: u.market }
    const byHome: Record<string, { lid: string; name: string }> = {}
    for (const p of ((props.data || []) as any[])) byHome[String(p.home_id)] = { lid: str(p.reference_property_id), name: str(p.name) }
    const cards: (WeekCard & { market: string })[] = []
    for (const t of (r.rows as any[])) {
      const lid = str(t.reference_property_id) || byHome[String(t.home_id)]?.lid || ''
      const place = byL[lid] || { unit: byHome[String(t.home_id)]?.name || 'Breezeway home ' + str(t.home_id), market: '' }
      if (market !== 'All' && place.market !== market) continue
      const asg = Array.isArray(t.assignees) ? t.assignees : []
      const names: string[] = asg.map((a: any) => str(a?.name)).filter(Boolean)
      const ids: number[] = asg.map((a: any) => Number(a?.id ?? a?.assignee_id)).filter((n: number) => Number.isFinite(n) && n > 0)
      const done = isDoneStatus(t.status, t.finished_at)
      const kind = taskTabOf(str(t.name), t.type_department)
      cards.push({ id: str(t.id), kpiMin: kind === 'departures' && lid ? (kpiBy[lid] ?? null) : null, unit: noCodes(place.unit), name: clip(noCodes(cleanText(str(t.name)) || '') || 'Task', 80), kind, date: str(t.scheduled_date).slice(0, 10), time: str(t.sched) || null, listingId: lid || null,
        done, started: !done && (!!t.started_at || /progress|start/i.test(str(t.status))),
        // A row whose ids don't line up with its names can't be dragged safely (we'd drop someone): no ids, read-only.
        assigneeIds: ids.length === names.length ? ids : [], assignees: names.length ? names : (str(t.assignee_name) ? [str(t.assignee_name)] : []), market: place.market })
      const e = staged[str(t.id)], c = cards[cards.length - 1]
      // A staged CANCEL (owner's /ops preview) is not a move: the card stays as Breezeway has it.
      if (e && !done && e.op !== 'cancel') { c.date = e.after.date; c.time = e.after.time || c.time; c.assigneeIds = e.after.ids; c.assignees = e.after.ids.map(id => roster[id] || 'Someone'); c.staged = true }
      const sx = !done && c.kind === 'departures' && lid ? schedBy.get(lid + '|' + c.date) : null
      if (sx) {
        const hIds = Array.isArray(sx.helper_ids) ? sx.helper_ids.map(Number).filter((n: number) => Number.isFinite(n) && n > 0) : []
        const hNames = Array.isArray(sx.helper_names) ? sx.helper_names.map(String) : []
        c.assigneeIds = [Number(sx.cleaner_id), ...hIds]; c.assignees = [str(sx.cleaner_name) || 'Someone', ...hIds.map((_: number, i: number) => hNames[i] || 'Someone')]; c.staged = true
      }
    }
    const inWeek = cards.filter(c => c.date >= days[0] && c.date <= days[6])
    const log = (Array.isArray(logRaw) ? logRaw : []) as PushLogEntry[]
    return NextResponse.json({ ok: true, from, today, days, market, cards: inWeek, pending: pushBatch(staged, market).length + Array.from(schedBy.keys()).filter(k => market === 'All' || byL[k.split('|')[0]]?.market === market).length, lastPush: lastPushLine(log, market, today), truncated: !!r.truncated, kpiSource: srcSummary(inWeek.filter((c: any) => c.kpiMin != null && c.listingId).map((c: any) => srcBy[c.listingId] || 'none')), kpiSyncedAt: drr.syncedAt })
  } catch (e: any) {
    console.error('one-page week', e)
    return NextResponse.json({ ok: false, error: 'Could not load the week.' }, { status: 500 })
  }
}
