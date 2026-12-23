// OPS BOARD /ops piece 1 (Jon 2026-12-22 18:43Z, scheduling by team member): who each Day lane is. Owner-only preview.
// POST { date: YYYY-MM-DD, people: [{ name, id? }] (≤120) }
// → { ok, date, homebase: { read, complete, missing[] }, people: { [name]: { id, dept, area, kpi, clockedMin } } }
//   dept: the crew's team (lib/crew); area: Miami | Broward | North (staff.area) or null; kpi: on the housekeeping KPI
//   (lib/staffing, Jon 12-21; unknown people stay on); clockedMin: Homebase hours that day, matched by Breezeway id ->
//   person_xref -> the Homebase ids on each timecard, the name only as the fallback for people not linked yet (Dana 12-21).
// Read-only. POST only because the people list is long. Nothing here leaves the owner's screen: no hours of other days,
// no pay, no punches.
import { NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getCrew } from '@/lib/crew'
import { getStaffing } from '@/lib/staffing-derived'
import { getTimecardsCached } from '@/lib/homebase-labor'
import { nameMatches, nameMatchesRoster } from '@/lib/person-name'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const AREA: Record<string, string> = { miami: 'Miami', broward: 'Broward', north: 'North', 'palm beach': 'North' }
const within = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<null>(r => setTimeout(() => r(null), ms))]).catch(() => null)

export async function POST(req: Request) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  if (!isSuperadmin(str(g.access.email))) return NextResponse.json({ ok: false, error: 'Preview is owner-only.' }, { status: 403 })
  const b = await req.json().catch(() => ({} as any))
  const date = /^\d{4}-\d{2}-\d{2}$/.test(str(b?.date)) ? str(b.date) : ''
  if (!date) return NextResponse.json({ ok: false, error: 'date required' }, { status: 400 })
  const seen = new Set<string>()
  const people: { name: string; id: number | null }[] = []
  for (const p of (Array.isArray(b?.people) ? b.people : []).slice(0, 120)) {
    const name = str(p?.name).trim().slice(0, 80), id = Number(p?.id) > 0 ? Math.floor(Number(p.id)) : null
    if (!name || seen.has(name)) continue
    seen.add(name); people.push({ name, id })
  }
  try {
    const ids = Array.from(new Set(people.map(p => p.id).filter((x): x is number => x != null))).map(String)
    const [crew, staffing, tc, xr] = await Promise.all([
      getCrew(),
      within(getStaffing(), 5_000),
      within(getTimecardsCached(date, date, 7_000), 8_500),
      ids.length ? supabaseAdmin().from('person_xref').select('breezeway_id,homebase_id').in('breezeway_id', ids).not('homebase_id', 'is', null) : Promise.resolve({ data: [] as any[] }),
    ])
    const hbOf = new Map<string, string>()
    for (const x of ((xr as any)?.data || []) as any[]) hbOf.set(str(x.breezeway_id), str(x.homebase_id))
    const cards = tc && (tc.complete || tc.cards.length) ? tc.cards : null
    const cardNames = cards ? Array.from(new Set(cards.map(c => c.name))) : []
    const staff = Object.values(crew.staff)
    const out: Record<string, { id: number | null; dept: string | null; area: string | null; kpi: boolean; clockedMin: number | null }> = {}
    for (const p of people) {
      const s = staff.find(x => x.active !== false && nameMatches(x.name, p.name))
      const st = staffing ? staffing.rows.find(x => x.name === p.name || nameMatches(x.name, p.name)) : null
      let clockedMin: number | null = null
      if (cards) {
        const hb = p.id != null ? hbOf.get(String(p.id)) : undefined
        let mine = hb ? cards.filter(c => (c.userIds || []).includes(hb)) : []
        if (!mine.length) { const m = nameMatchesRoster(p.name, cardNames); if (m) mine = cards.filter(c => c.name === m) }
        clockedMin = mine.length ? Math.round(60 * mine.reduce((a, c) => a + (c.hours || 0), 0)) : null
      }
      out[p.name] = { id: p.id, dept: crew.deptOf(p.name) || null, area: s ? AREA[str((s as any).area).toLowerCase()] || null : null, kpi: st ? st.kpiApplies : true, clockedMin }
    }
    return NextResponse.json({ ok: true, date, homebase: { read: !!cards, complete: !!tc?.complete, missing: tc?.missing || [] }, people: out })
  } catch (e) {
    console.error('ops-v3 lanes', e)
    return NextResponse.json({ ok: false, error: 'Could not read the lanes.' }, { status: 500 })
  }
}
