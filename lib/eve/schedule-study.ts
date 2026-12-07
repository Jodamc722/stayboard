import 'server-only'
// THE SCHEDULE STUDY, READ FROM THE WORK (Jon, 2026-11-30: "a deep study of the schedule, from the days
// each team member is working, what they do, what properties they work, when they complete them, in
// what order"). The rules are lib/schedule-study-rules; this reads twelve weeks of FINISHED Breezeway
// tasks — every department, by who finished each one — with the listing catalogue and the arrivals
// (a clean with a guest arriving that day is a same-day turn), and keeps the picture for a day in
// app_settings `eve_schedule_study`. The nightly learning run refreshes it, so it is never the two
// months stale that schedule-knowledge was found on 2026-11-30. Reads only; nothing is written to
// Breezeway or Homebase.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pageRows } from '@/lib/db-page'
import { isDepartureCleanName } from '@/lib/breezeway'
import { buildingOf, marketOf } from '@/lib/segments'
import { getOpsPresets, getSetting, setSetting } from '@/lib/app-settings'
import { vendorCompanyOf, vendorAccountOf } from '@/lib/ops-presets'
import { studySchedule, shiftYmd, type ScheduleStudy, type StudyTask, type TaskKind } from '@/lib/schedule-study-rules'

export const STUDY_KEY = 'eve_schedule_study'
const FRESH_MS = 20 * 3600_000
const WEEKS = 12
const ET = 'America/New_York'
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const partsET = new Intl.DateTimeFormat('en-CA', { timeZone: ET, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** An instant → its ET day and minutes past midnight. */
function et(iso: any): { ymd: string; min: number } | null {
  const t = Date.parse(str(iso))
  if (!Number.isFinite(t)) return null
  const p: Record<string, string> = {}
  for (const x of partsET.formatToParts(new Date(t))) p[x.type] = x.value
  return { ymd: `${p.year}-${p.month}-${p.day}`, min: (Number(p.hour) % 24) * 60 + Number(p.minute) }
}
export const todayET = () => (et(new Date().toISOString()) as { ymd: string }).ymd

/** The cached study when it is fresh, else rebuilt. */
export async function scheduleStudy(opts: { force?: boolean } = {}): Promise<ScheduleStudy> {
  if (!opts.force) {
    const cached = await getSetting<ScheduleStudy | null>(STUDY_KEY, null)
    if (cached && cached.asOf && Array.isArray(cached.people) && Date.now() - Date.parse(cached.asOf) < FRESH_MS) return cached
  }
  const s = await learnStudy()
  if (s.people.length) { const r = await setSetting(STUDY_KEY, s, 'eve'); if (!r.ok) console.error('[schedule-study] could not save the study:', r.error) }
  return s
}

export async function learnStudy(weeks = WEEKS): Promise<ScheduleStudy> {
  const db = supabaseAdmin()
  // Whole days only: the window ends yesterday, so a half-worked today never reads as a light day.
  const to = shiftYmd(todayET(), -1), from = shiftYmd(to, -(weeks * 7 - 1))
  const fromISO = new Date(Date.parse(from + 'T00:00:00Z') - 6 * 3600_000).toISOString()
  const [tasksRead, listingsRes, resvRead, presets] = await Promise.all([
    pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,type_department,finished_by_name,started_at,finished_at,reference_property_id')
      .eq('status', 'finished').gte('finished_at', fromISO).not('finished_by_name', 'is', null).order('finished_at').order('id').range(a, b), 14),
    db.from('guesty_listings').select('id,nickname,title,building,address_city,bedrooms').limit(1000), // deliberate cap: one row per listing, ~320 in the portfolio
    pageRows<any>((a, b) => db.from('guesty_reservations').select('id,listing_id,check_in').eq('status', 'confirmed').gte('check_in', from).lte('check_in', to).order('check_in').order('id').range(a, b), 8),
    getOpsPresets().catch(() => null),
  ])
  if (tasksRead.truncated) console.error('[schedule-study] the task read stopped early — the study covers part of the window')
  const vendors = presets?.vendorBuildings || []
  const meta: Record<string, { unit: string; building: string; market: string; bedrooms: number | null; vendor: string | null }> = {}
  for (const l of ((listingsRes.data || []) as any[])) {
    const unit = str(l.nickname || l.title)
    const building = buildingOf(l.building, unit) || str(l.building) || unit
    meta[str(l.id)] = { unit, building, market: String(marketOf(l.building, l.address_city, unit)), bedrooms: l.bedrooms == null ? null : Number(l.bedrooms), vendor: vendorCompanyOf(vendors, building) || vendorCompanyOf(vendors, unit) }
  }
  const arrivals = new Set<string>()
  for (const r of resvRead.rows) arrivals.add(str(r.listing_id) + '|' + str(r.check_in).slice(0, 10))

  const tasks: StudyTask[] = []
  for (const t of tasksRead.rows) {
    const fin = et(t.finished_at)
    if (!fin || fin.ymd < from || fin.ymd > to) continue
    const st = et(t.started_at)
    const dept = str(t.type_department).toLowerCase()
    const name = str(t.name)
    const kind: TaskKind = dept === 'housekeeping' && isDepartureCleanName(name) ? 'clean' : dept === 'inspection' ? 'inspection' : dept === 'maintenance' ? 'maintenance' : 'other'
    const m = meta[str(t.reference_property_id)]
    tasks.push({
      who: str(t.finished_by_name), date: fin.ymd, kind, name,
      // A task started on an earlier day was left open, not worked overnight: no start for the day's shape.
      startMin: st && st.ymd === fin.ymd ? st.min : null, endMin: fin.min,
      building: m?.building || '', market: m?.market || '', unit: m?.unit || '', bedrooms: m?.bedrooms ?? null,
      turn: kind === 'clean' && !!m && arrivals.has(str(t.reference_property_id) + '|' + fin.ymd),
      // A vendor's own account is the vendor wherever it worked: Opal's months at Capri and Lucerne
      // are not one of our cleaners' habits now that those two are in house (2026-12-07).
      vendor: m?.vendor || vendorAccountOf(vendors, t.finished_by_name),
    })
  }
  return studySchedule(tasks, { from, to, asOf: new Date().toISOString() })
}
