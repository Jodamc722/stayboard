// Server side of lib/staffing-rules: gathers Breezeway assignments (30 days), Homebase timecards (45 days), employees,
// shifts (next 7 days), the staff table and the salaried list, then derives one row per person. Cached 30 minutes across
// instances (unstable_cache, tag 'staffing') and per instance (Homebase is rate-limited). Never returns wages, phones or emails.
import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { liveListings } from '@/lib/multical-data'
import { pageRows } from '@/lib/db-page'
import { taskTabOf } from '@/lib/task-tabs-rules'
import { getTimecardsAudited } from '@/lib/homebase-labor'
import { getEmployees, getShifts } from '@/lib/homebase'
import { nameMatches } from '@/lib/person-name'
import { getSalaried } from '@/lib/salary'
import { getSetting } from '@/lib/app-settings'
import { deriveStaffing, type StaffingRow, type StShift } from '@/lib/staffing-rules'

const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const add = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }

export type Staffing = { builtAt: string; from: string; to: string; complete: boolean; rows: StaffingRow[] }
let cache: { at: number; v: Staffing } | null = null

export async function getStaffing(): Promise<Staffing> {
  if (cache && Date.now() - cache.at < 30 * 60_000) return cache.v
  let v: Staffing
  // A cold lambda used to rebuild from scratch (45 days of timecards, 7 days of shifts); the shared cache lets every
  // instance reuse one build. Keyed by the ET day so a new day never reads yesterday's rows.
  try { v = await cachedStaffing(todayET()) }
  catch (e: any) { if (e && e.uncached) v = e.uncached as Staffing; else throw e }
  cache = { at: Date.now(), v }
  return v
}

// Only a complete build is shared: an incomplete one (Homebase or a shifts day missing) stays on this instance for
// 30 minutes, as before, and another instance may still get a complete one.
const cachedStaffing = unstable_cache(async (today: string): Promise<Staffing> => {
  const v = await buildStaffing(today)
  if (!v.complete) { const e: any = new Error('staffing not cached: incomplete'); e.uncached = v; throw e }
  return v
}, ['staffing-v1'], { revalidate: 30 * 60, tags: ['staffing'] })

async function buildStaffing(today: string): Promise<Staffing> {
  const from = add(today, -30)
  const db = supabaseAdmin()
  const [units, props, tasks, staff, salaried, employees, tc, incl, excl, heads] = await Promise.all([
    liveListings(),
    db.from('breezeway_properties').select('home_id,reference_property_id').limit(3000),
    pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,type_department,scheduled_date,reference_property_id,home_id,assignees,assignee_name')
      .gte('scheduled_date', from).lte('scheduled_date', today).neq('status', 'deleted').order('id').range(a, b), 40),
    db.from('staff').select('name,role,agency,active').limit(1000),
    getSalaried().catch(() => []),
    getEmployees().catch(() => []),
    getTimecardsAudited(add(today, -45), today).catch(() => ({ cards: [], complete: false } as any)),
    // One-off fixes without code (Jon 12-19): {"names":[...],"ids":[breezeway person ids]}. getSetting reads JSON objects only.
    getSetting<any>('kpi_staff_include', null).catch(() => null),
    getSetting<any>('kpi_staff_exclude', null).catch(() => null),
    getSetting<any>('market_heads', null).catch(() => null),
  ])
  const listOf = (v: any): (string | number)[] => [...(Array.isArray(v?.names) ? v.names.map(str) : []), ...(Array.isArray(v?.ids) ? v.ids.map(Number).filter(Number.isFinite) : [])]
  // Market heads are keyed by email; their full names come from the Homebase employee with that email (never first names).
  const headEmails = new Set(heads && typeof heads === 'object' ? Object.keys(heads).map(e => e.trim().toLowerCase()) : [])
  const managers = (employees as any[]).filter(e => e.email && headEmails.has(str(e.email).trim().toLowerCase())).map(e => str(e.name)).filter(n => /\s/.test(n))
  const marketOf = new Map(units.map(u => [u.listingId, u.market]))
  const byHome: Record<string, string> = {}
  for (const p of ((props.data || []) as any[])) byHome[String(p.home_id)] = str(p.reference_property_id)
  const assignments = []
  for (const t of tasks.rows as any[]) {
    const lid = str(t.reference_property_id) || byHome[String(t.home_id)] || ''
    const kind = taskTabOf(str(t.name), t.type_department)
    const people: { name: string; id: number | null }[] = Array.isArray(t.assignees) && t.assignees.length ? t.assignees.map((a: any) => ({ name: str(a?.name), id: Number.isFinite(Number(a?.id)) ? Number(a.id) : null })) : [{ name: str(t.assignee_name), id: null }]
    for (const p of people.filter(x => x.name)) assignments.push({ name: p.name, id: p.id, market: marketOf.get(lid) || '', kind, date: str(t.scheduled_date).slice(0, 10) })
  }
  const shifts: StShift[] = []
  let shiftsOk = true
  // The 7 days in parallel (they were sequential); getShifts keeps its own 4-minute per-day cache.
  const days = await Promise.all(Array.from({ length: 7 }, (_, i) => getShifts(add(today, i)).catch(() => null)))
  for (const d of days) { if (d) shifts.push(...d); else shiftsOk = false }
  const rows = deriveStaffing({
    today, assignments, shifts, same: nameMatches, include: listOf(incl), exclude: listOf(excl), managers,
    cards: (tc.cards || []).map((c: any) => ({ name: c.name, date: c.date, hours: c.hours, role: c.role })),
    staff: ((staff.data || []) as any[]).map(s => ({ name: str(s.name), role: s.role, agency: s.agency, active: s.active })),
    employees: (employees as any[]).map(e => ({ name: e.name, role: e.role, hiredOn: e.hiredOn, active: e.active })),
    salaried: (salaried as any[]).filter(s => s.active !== false).map(s => str(s.name)),
  })
  return { builtAt: new Date().toISOString(), from, to: today, complete: !!tc.complete && shiftsOk && !tasks.truncated, rows }
}
