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

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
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
    const [units, r, props] = await Promise.all([
      liveListings(),
      pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,reference_property_id,home_id,assignees,assignee_name,finished_at,started_at,sched:raw->>scheduled_time')
        .gte('scheduled_date', days[0]).lte('scheduled_date', days[6]).neq('status', 'deleted').order('id').range(a, b), 20),
      db.from('breezeway_properties').select('home_id,reference_property_id,name').limit(3000),
    ])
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
      cards.push({ id: str(t.id), unit: noCodes(place.unit), name: (noCodes(cleanText(str(t.name)) || '') || 'Task').slice(0, 80), kind: taskTabOf(str(t.name), t.type_department), date: str(t.scheduled_date).slice(0, 10), time: str(t.sched) || null, listingId: lid || null,
        done, started: !done && (!!t.started_at || /progress|start/i.test(str(t.status))),
        // A row whose ids don't line up with its names can't be dragged safely (we'd drop someone): no ids, read-only.
        assigneeIds: ids.length === names.length ? ids : [], assignees: names.length ? names : (str(t.assignee_name) ? [str(t.assignee_name)] : []), market: place.market })
    }
    return NextResponse.json({ ok: true, from, today, days, market, cards, truncated: !!r.truncated })
  } catch (e: any) {
    console.error('one-page week', e)
    return NextResponse.json({ ok: false, error: 'Could not load the week.' }, { status: 500 })
  }
}
