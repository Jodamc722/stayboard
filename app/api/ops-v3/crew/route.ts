// OPS BOARD v3.3 · the maintenance crew and supervisors (owner-only preview, Board tab). GET ?market=All|Miami|Broward|North|PalmBeach&date=YYYY-MM-DD
// → { ok, crew: [{ name, dept, area }], overdue: [{ id, name, unit, building, date, assignees }] }.
// Jon 2026-12-19 23:22 ET: "be able to assign our maintenance team supervisors tasks". Who: active staff whose crew is
// Maintenance or Supervision (lib/crew, staff.dept first), named as Breezeway knows them so the one-tap assign finds their id.
// Overdue: open maintenance tasks scheduled in the 30 days before the day, still not done. Read-only; assigning goes
// through the desk's guarded move like every other change on the board (staged, then Push).
import { NextRequest, NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getCrew } from '@/lib/crew'
import { listBreezewayPeople } from '@/lib/breezeway'
import { nameMatchesRoster } from '@/lib/person-name'
import { liveListings } from '@/lib/multical-data'
import { pageRows } from '@/lib/db-page'
import { taskTabOf, isDoneStatus } from '@/lib/task-tabs-rules'
import { deskUnit, deskBuilding } from '@/lib/segments'
import { noCodes } from '@/lib/briefs/field-recap'
import { cleanText } from '@/lib/api-v1-text'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const add = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const SCOPE: Record<string, string[] | null> = { All: null, Miami: ['Miami'], Broward: ['Broward'], North: ['Broward', 'North'], PalmBeach: ['North'] }
// staff.area is lower case ("miami", "broward"); Palm Beach people sit under North.
const AREA: Record<string, string> = { miami: 'Miami', broward: 'Broward', north: 'North', 'palm beach': 'North' }
// The same roster read as /api/breezeway/people (shared cache key), never cached when empty.
const bzPeople = unstable_cache(async () => {
  const people = await listBreezewayPeople()
  if (!people.length) throw new Error('empty roster — not cached')
  return people
}, ['bz-people-v1'], { revalidate: 600, tags: ['bz-people'] })

export async function GET(req: NextRequest) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  if (!isSuperadmin(str(g.access.email))) return NextResponse.json({ ok: false, error: 'Preview is owner-only.' }, { status: 403 })
  const sp = req.nextUrl.searchParams
  const market = str(sp.get('market')) || 'All'
  if (!(market in SCOPE)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  const scope = SCOPE[market]
  const day = /^\d{4}-\d{2}-\d{2}$/.test(str(sp.get('date'))) ? str(sp.get('date')) : todayET()
  try {
    const db = supabaseAdmin()
    const [crewMap, roster, units, open, props] = await Promise.all([
      getCrew(),
      bzPeople().catch(() => [] as Awaited<ReturnType<typeof listBreezewayPeople>>),
      liveListings(),
      pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,reference_property_id,home_id,assignees,assignee_name,finished_at')
        // Open maintenance only, in SQL (it read every type for 30 days and dropped most in JS). type_department is stored
        // lower case by mapBreezewayTask; ilike without wildcards is a case-insensitive equals, the same test taskTabOf
        // makes. finished_at is a timestamptz, so "is null" is isDoneStatus's finishedAt half. Both checks still run below.
        .gte('scheduled_date', add(day, -30)).lt('scheduled_date', day).neq('status', 'deleted')
        .ilike('type_department', 'maintenance').is('finished_at', null).order('scheduled_date').range(a, b), 10),
      db.from('breezeway_properties').select('home_id,reference_property_id').limit(3000),
    ])
    const names = roster.map(p => p.name)
    const crew: { name: string; dept: 'maintenance' | 'supervision'; area: string | null }[] = []
    const seen = new Set<string>()
    for (const s of Object.values(crewMap.staff)) {
      if (!s.active) continue
      const dept = crewMap.deptOf(s.name)
      if (dept !== 'maintenance' && dept !== 'supervision') continue
      const area = AREA[str(s.area).toLowerCase()] || null
      // A person with no area works anywhere; otherwise only in the markets on screen.
      if (scope && area && !scope.includes(area)) continue
      const bz = nameMatchesRoster(s.name, names)
      const name = bz || s.name
      if (seen.has(name)) continue
      seen.add(name)
      crew.push({ name, dept, area })
    }
    crew.sort((a, b) => (a.dept === b.dept ? 0 : a.dept === 'maintenance' ? -1 : 1) || a.name.localeCompare(b.name))
    // Vic rule: task names leaving the server go through noCodes(cleanText()) (titles like "change door code to ####").
    const byL = new Map(units.filter(u => !scope || scope.includes(u.market)).map(u => [u.listingId, u]))
    const byHome: Record<string, string> = {}
    for (const p of ((props.data || []) as any[])) byHome[String(p.home_id)] = str(p.reference_property_id)
    const overdue: { id: string; name: string; unit: string; building: string; date: string; assignees: string[] }[] = []
    for (const t of (open.rows as any[])) {
      if (isDoneStatus(t.status, t.finished_at)) continue
      if (taskTabOf(str(t.name), t.type_department) !== 'maintenance') continue
      const lid = str(t.reference_property_id) || byHome[String(t.home_id)] || ''
      const u = byL.get(lid); if (!u) continue
      const asg = Array.isArray(t.assignees) ? t.assignees.map((a: any) => str(a?.name)).filter(Boolean) : []
      overdue.push({ id: str(t.id), name: (noCodes(cleanText(str(t.name)) || '') || 'Task').slice(0, 120), unit: deskUnit(u.unit, u.building), building: deskBuilding(u.building, u.unit), date: str(t.scheduled_date).slice(0, 10),
        assignees: asg.length ? asg : (str(t.assignee_name) ? [str(t.assignee_name)] : []) })
    }
    return NextResponse.json({ ok: true, market, day, crew, overdue, rosterRead: names.length > 0 })
  } catch (e) {
    console.error('ops-v3 crew', e)
    return NextResponse.json({ ok: false, error: 'Could not read the crew.' }, { status: 500 })
  }
}
