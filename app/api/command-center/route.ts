// THE OPS COMMAND CENTER — one day of the field (rules: lib/command-center-rules.ts; page: /command).
//   GET ?date=YYYY-MM-DD[&lite=1] → { ok, date, today, tasks[], onShift{}, slack[], people[] }
//   lite=1 (the /ops board): same shape, but slack is [] and the Slack listing / translation lookups are skipped.
// Read-only. Every Breezeway task scheduled that day (the breezeway_tasks_sync mirror), placed by the live listings
// (lib/multical-data), marked AI when an automation or agent made it (task_creations), same-day when a guest arrives
// that day, and off-shift when its person has no Homebase shift. Filtering by market / person / type is the page's.
import { extensionFlags } from '@/lib/extension-moves'
import { noCodes } from '@/lib/briefs/field-recap'
import { noteOf } from '@/lib/one-page-today-rules'
import { MULTI, multiName } from '@/lib/ops-today-rules'
import { cleanText } from '@/lib/api-v1-text'
import { NextRequest, NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { requireLevel, isSuperadmin, doorCodePolicy } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { liveListings } from '@/lib/multical-data'
import { pageRows } from '@/lib/db-page'
import { getShifts, nameMatches } from '@/lib/homebase'
import { taskTabOf, isDoneStatus } from '@/lib/task-tabs-rules'
import { isAiSource, AI_SOURCE_LABEL, CC_CHANNEL_MARKET as CHANNEL_MARKET, type CcTask } from '@/lib/command-center-rules'
import { marketOf, buildingHome } from '@/lib/segments'
import { getSetting } from '@/lib/app-settings'
import { CLEAN_RATES_KEY, resolveCleanRates, priceClean } from '@/lib/clean-rates'
import { getDrrKpi } from '@/lib/drr-kpi'
import { kpiMinutesFor, srcSummary, type KpiSrc } from '@/lib/drr-kpi-rules'
import { DASH_V2_KEY, mergeDashV2, kpiVisible } from '@/lib/dispatch-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
// The day's Homebase shifts, shared 120 s across instances (several boards ask for the same day). Only the three fields
// this route reads are kept, so no wage data sits in the shared cache. An empty day is not cached (a Homebase miss
// looks the same), so the next request tries again.
type CcShift = { name: string; label: string; open: boolean }
const cachedShifts = unstable_cache(async (date: string): Promise<CcShift[]> => {
  const s = (await getShifts(date)).map(x => ({ name: str(x.name), label: str(x.label), open: !!x.open }))
  if (!s.length) throw new Error('no shifts — not cached')
  return s
}, ['cc-shifts-v1'], { revalidate: 120, tags: ['homebase-shifts'] })

export async function GET(req: NextRequest) {
  const g = await requireLevel('schedule', 'view'); if (!g.ok) return g.res
  // Vic 12-18: Breezeway report pages are public and old HK/inspection checklists ask "Door Code:". The raw report link
  // goes only to people allowed codes (doorCodePolicy 'direct'); everyone else gets it on maintenance tasks only and the
  // page falls back to the Scheduler / Breezeway link.
  const codesOk = doorCodePolicy(g.access) === 'direct'
  const reportOk = (kind: string) => codesOk || kind === 'maintenance'
  const today = todayET()
  const qd = str(req.nextUrl.searchParams.get('date'))
  const date = /^\d{4}-\d{2}-\d{2}$/.test(qd) ? qd : today
  const lite = req.nextUrl.searchParams.get('lite') === '1'
  try {
    const db = supabaseAdmin()
    // Every read that depends only on the date starts at once (getDrrKpi and the extension flags used to wait behind it).
    const [units, r, props, shifts, arrivals, slackRows, rateCfg, dashCfg, drr, ext] = await Promise.all([
      liveListings(),
      pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,reference_property_id,home_id,assignees,assignee_name,report_url,finished_at,started_at,cby:raw->created_by->>name,dsc:raw->>description')
        .eq('scheduled_date', date).neq('status', 'deleted').order('id').range(a, b), 10),
      db.from('breezeway_properties').select('home_id,reference_property_id,name').limit(3000),
      cachedShifts(date).catch(() => [] as CcShift[]),
      db.from('guesty_reservations').select('listing_id').gte('check_in', date).lte('check_in', date + 'T23:59:59').in('status', ['confirmed', 'checked_in']).limit(1000),
      lite ? Promise.resolve({ data: [] as any[] })
        : db.from('eve_slack_items').select('id,kind,summary,urgent,owner_name,channel,channel_name,listing_id,first_seen').eq('status', 'open').order('first_seen', { ascending: true }).limit(200),
      getSetting<any>(CLEAN_RATES_KEY, null).catch(() => null),
      getSetting<any>(DASH_V2_KEY, null).catch(() => null),
      getDrrKpi(),
      extensionFlags().catch(() => ({} as Record<string, { from: string }>)),
    ])
    // KPI MINUTES PER DEPARTURE CLEAN for the dispatch board's load bars (Hazel's KPI: the clean's P&L labor $ / $20 an
    // hour, the same priceClean the live KPI uses). 0 when the clean is outsourced, owner-cleaned or has no rate.
    // Per-cleaner KPI actuals (started/finished) go only to owner/admin until Jon turns on kpiToTeam (Vic 12-17, rule 12-13).
    const em = String(g.access.email || '')
    const kpiOk = kpiVisible(isSuperadmin(em) || g.access.role === 'admin', mergeDashV2(dashCfg))
    const rates = resolveCleanRates(rateCfg)
    const unitById = new Map(units.map(u => [u.listingId, u]))
    const kpiOf = (lid: string): number | null => {
      const u = unitById.get(lid)
      if (!u) return null
      const pc = priceClean(rates, { building: u.building, name: u.unit, bedrooms: u.beds, market: u.market })
      // Jon 12-18 22:37Z: the clean's KPI minutes come from Eric's DRR scorecard (unit budget); priceClean is the labelled fallback.
      const k = kpiMinutesFor(u.unit, drr.unitMin, { minutes: pc.source === 'none' ? null : Math.round(pc.hours * 60), skip: !!(pc.outsourced || pc.ownerCleans) })
      kpiSrcs.push(k.src)
      return k.min
    }
    const kpiSrcs: KpiSrc[] = []
    const byL: Record<string, { unit: string; building: string; market: string }> = {}
    for (const u of units) byL[u.listingId] = { unit: u.unit, building: u.building, market: u.market }
    const byHome: Record<string, { lid: string; name: string }> = {}
    for (const p of ((props.data || []) as any[])) byHome[String(p.home_id)] = { lid: str(p.reference_property_id), name: str(p.name) }
    const arriving = new Set(((arrivals.data || []) as any[]).map(a => str(a.listing_id)))
    const ids = (r.rows as any[]).map(t => str(t.id))
    const made: Record<string, string> = {}
    // The task_creations chunks run in parallel (they were one after another).
    const chunks: string[][] = []
    for (let i = 0; i < ids.length; i += 300) chunks.push(ids.slice(i, i + 300))
    const madeRows = await Promise.all(chunks.map(c => db.from('task_creations').select('task_id,source').in('task_id', c)))
    for (const { data } of madeRows) for (const c of (data || []) as any[]) if (isAiSource(c.source)) made[str(c.task_id)] = str(c.source)
    const shiftNames = shifts.filter(s => !s.open).map(s => ({ name: str(s.name), label: str(s.label) }))
    const onShiftOf = (person: string) => shiftNames.find(s => nameMatches(s.name, person)) || null
    const onShift: Record<string, { label: string; market: string }> = {}
    const tasks: CcTask[] = []
    for (const t of (r.rows as any[])) {
      const lid = str(t.reference_property_id) || byHome[String(t.home_id)]?.lid || ''
      // A building's own home (common areas, pool, trash, weekly walk) has no Guesty listing: it goes on its building's row, in
      // that building's market (Dana 12-21). Unknown homes stay 'Other' with no market.
      const hName = byHome[String(t.home_id)]?.name || ''
      const bh = byL[lid] ? null : buildingHome(hName)
      const place = byL[lid] || (bh ? { unit: 'Building · ' + (hName || bh.building), building: bh.building, market: bh.market } : { unit: hName || 'Breezeway home ' + str(t.home_id), building: 'Other', market: '' })
      const asg: string[] = Array.isArray(t.assignees) ? t.assignees.map((a: any) => str(a?.name)).filter(Boolean) : []
      if (!asg.length && str(t.assignee_name)) asg.push(str(t.assignee_name))
      const asgIds: number[] = Array.isArray(t.assignees) ? t.assignees.map((a: any) => Number(a?.id ?? a?.assignee_id)).filter((n: number) => Number.isFinite(n) && n > 0) : []
      const off: string[] = []
      for (const p of asg) { const s = onShiftOf(p); if (s) onShift[p] = { label: s.label, market: '' }; else off.push(p) }
      const kind = taskTabOf(str(t.name), t.type_department)
      const done = isDoneStatus(t.status, t.finished_at)
      // Vic rule: task names leaving the server go through noCodes(cleanText()) (titles like "change door code to ####").
      // guestReported: Customer Care made the task (Mia 12-18: guest issues belong in Needs you).
      tasks.push({ id: str(t.id), name: noCodes(cleanText(str(t.name)) || '') || 'Task', guestReported: /customer care/i.test(str(t.cby)), note: noCodes(cleanText(noteOf(t.dsc)) || '') || undefined, ...(MULTI.test(str(t.name)) ? { shortName: noCodes(cleanText(multiName(str(t.name), str(t.dsc))) || '') || undefined } : {}), kind, unit: place.unit, building: place.building, market: place.market, listingId: lid || null,
        assignees: asg, status: str(t.status), done, started: !done && (!!t.started_at || /progress|start/i.test(str(t.status))),
        sameDay: kind === 'departures' && !!lid && arriving.has(lid), movedFrom: ext[str(t.id)]?.from || null, ai: !!made[str(t.id)], aiSource: made[str(t.id)] ? (AI_SOURCE_LABEL[made[str(t.id)]] || made[str(t.id)]) : null,
        offShift: shiftNames.length ? off : [], reportUrl: reportOk(kind) ? t.report_url || null : null,
        assigneeIds: asgIds.length === asg.length ? asgIds : [], kpiMin: kind === 'departures' && lid ? kpiOf(lid) : null,
        startedAt: kpiOk ? t.started_at || null : null, finishedAt: kpiOk ? t.finished_at || null : null } as CcTask)
    }
    // People on shift who hold nothing yet still get a lane on the page (who is free).
    const people = Array.from(new Set([...tasks.flatMap(t => t.assignees), ...shiftNames.map(s => s.name)])).sort()
    for (const s of shiftNames) if (!Object.keys(onShift).some(k => nameMatches(k, s.name))) onShift[s.name] = { label: s.label, market: '' }
    const lmk: Record<string, string> = {}
    const lids = Array.from(new Set(((slackRows.data || []) as any[]).map(s => str(s.listing_id)).filter(Boolean)))
    if (lids.length && !lite) { const { data } = await db.from('guesty_listings').select('id,building,nickname').in('id', lids); for (const l of (data || []) as any[]) lmk[str(l.id)] = marketOf(l.building, null, l.nickname) }
    const slack = ((slackRows.data || []) as any[]).map(s => ({ id: str(s.id), summary: str(s.summary), urgent: !!s.urgent, owner: str(s.owner_name), channel: str(s.channel_name), since: str(s.first_seen),
      market: lmk[str(s.listing_id)] || CHANNEL_MARKET[str(s.channel)] || '' })).sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.since.localeCompare(b.since))
    // SPANISH (Jon, 2026-12-17): the Slack summaries are English; with ?lang=es the first eight are translated
    // (the same helper as Eve's Slack translations), each capped at 5 seconds. A miss keeps the English.
    if (!lite && req.nextUrl.searchParams.get('lang') === 'es' && slack.length) {
      const { translate } = await import('@/lib/eve/slack-triage')
      await Promise.all(slack.slice(0, 8).map(async (x: any) => {
        const es = await Promise.race([translate(x.summary, 'en', 'es').catch(() => null), new Promise<null>(r => setTimeout(() => r(null), 5000))])
        if (es) x.summary = es
      }))
    }
    return NextResponse.json({ ok: true, date, today, tasks, onShift, people, slack, truncated: !!r.truncated, shiftsKnown: shiftNames.length > 0, dashV2: mergeDashV2(dashCfg).on, kpiView: kpiOk, shiftMin: Math.round((Number(rates.shiftHours) || 8) * 60), kpiSource: srcSummary(kpiSrcs), kpiSyncedAt: drr.syncedAt })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
