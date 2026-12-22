// /ops PIECE 2 · VIP + big arrivals (ops desk audit 12-22; owner-only preview). GET ?market=All|Miami|Broward|North|PalmBeach&date=
// → { ok, day, rows: [{ resId, listingId, unit, building, checkIn, time, arriveMin, guest, why, insp, clean, inspWho }], claimsOpen }
// Arrivals on the day and the next, in the market's live listings, that are VIP (Guesty VIP field or tag, or a VIP profile on
// the Guests tab: the auto-inspection rule's vipFlag) or a booking of $1,000 or more. Owner stays are left out (they have
// their own list). Each row: the pre-arrival inspection and the clean on or before check-in, from the Breezeway mirror.
// GUEST DATA: first name + last initial only (guestShort). No phone, email, notes, amounts or codes leave this route; the
// money is only compared to the line. claimsOpen = open claims (not closed, not deleted), a count only. Read-only.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { liveListings } from '@/lib/multical-data'
import { deskUnit, deskBuilding } from '@/lib/segments'
import { vipFlag, nameMatches } from '@/lib/auto-inspections'
import { taskTabOf } from '@/lib/task-tabs-rules'
import { guestShort, vipReason, inspStateOf, cleanStateOf, pickFor, type TaskLite } from '@/lib/ops-today-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const add = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const SCOPE: Record<string, string[] | null> = { All: null, Miami: ['Miami'], Broward: ['Broward'], North: ['Broward', 'North'], PalmBeach: ['North'] }
const OWNER = /^owner/i
const LIVE = ['confirmed', 'checked_in']
const hhmm = (v: string) => { const m = /^(\d{1,2}):(\d{2})/.exec(v); return m ? Number(m[1]) * 60 + Number(m[2]) : null }
const clock = (min: number) => { const h = Math.floor(min / 60), m = min % 60, ap = h >= 12 ? 'PM' : 'AM'; return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${ap}` }

export async function GET(req: NextRequest) {
  const g = await requireLevel('plan', 'view'); if (!g.ok) return g.res
  if (!isSuperadmin(str(g.access.email))) return NextResponse.json({ ok: false, error: 'Preview is owner-only.' }, { status: 403 })
  const sp = req.nextUrl.searchParams
  const market = str(sp.get('market')) || 'All'
  if (!(market in SCOPE)) return NextResponse.json({ ok: false, error: 'Unknown market.' }, { status: 400 })
  const day = /^\d{4}-\d{2}-\d{2}$/.test(str(sp.get('date'))) ? str(sp.get('date')) : todayET()
  const next = add(day, 1)
  try {
    const db = supabaseAdmin()
    const units = new Map((await liveListings()).filter(u => !SCOPE[market] || SCOPE[market]!.includes(u.market)).map(u => [u.listingId, u]))
    const [res, profiles, claims] = await Promise.all([
      db.from('guesty_reservations').select('id,listing_id,check_in,guest_name,guest_email,money_total,source,status,custom_fields,tags:raw->tags,gtags:raw->guest->tags,planned_in:raw->>plannedArrival')
        .in('status', LIVE).gte('check_in', day).lte('check_in', next + 'T23:59:59').order('check_in').limit(600),
      // VIP profiles set by hand on the Guests tab (the auto-inspection rule's second source). Missing table = none.
      db.from('guest_profiles').select('email,name').eq('vip', true).limit(1000).then(r => r, () => ({ data: [] as any[] })),
      db.from('claims').select('id', { count: 'exact', head: true }).is('deleted_at', null).neq('stage', 'closed').then(r => r, () => ({ count: null })),
    ])
    if (res.error) throw res.error
    const vipEmails = new Set(((profiles as any).data || []).map((p: any) => str(p.email).toLowerCase()).filter((e: string) => /@/.test(e)))
    const vipNames = ((profiles as any).data || []).map((p: any) => str(p.name)).filter(Boolean)
    const picks = ((res.data || []) as any[]).filter(r => units.has(str(r.listing_id)) && !OWNER.test(str(r.source))).map(r => {
      const isVip = vipFlag({ custom_fields: r.custom_fields, raw: { tags: r.tags, guest: { tags: r.gtags } } })
        || vipEmails.has(str(r.guest_email).toLowerCase()) || vipNames.some((n: string) => nameMatches(str(r.guest_name), n))
      return { r, why: vipReason(isVip, Number(r.money_total) || 0) }
    }).filter(x => x.why)
    const lids = Array.from(new Set(picks.map(x => str(x.r.listing_id))))
    const tasksOf = new Map<string, { id: string; tab: string; date: string; status: string | null; lite: TaskLite; who: string[] }[]>()
    const times: Record<string, string> = {}
    const results: Record<string, { pass: number | null; misses: number }> = {}
    if (lids.length) {
      const [ts, ls] = await Promise.all([
        db.from('breezeway_tasks_sync').select('id,name,type_department,status,scheduled_date,reference_property_id,assignees,assignee_name,started_at,finished_at')
          .in('reference_property_id', lids).gte('scheduled_date', add(day, -3)).lte('scheduled_date', next).limit(1000),
        db.from('guesty_listings').select('id,ci:raw->>defaultCheckInTime').in('id', lids),
      ])
      for (const l of (ls.data || []) as any[]) times[str(l.id)] = str(l.ci)
      for (const t of (ts.data || []) as any[]) {
        const tab = taskTabOf(str(t.name), str(t.type_department))
        if (tab !== 'inspections' && tab !== 'departures') continue
        const who = (Array.isArray(t.assignees) ? t.assignees.map((a: any) => str(a?.name)).filter(Boolean) : []) as string[]
        if (!who.length && t.assignee_name) who.push(str(t.assignee_name))
        const list = tasksOf.get(str(t.reference_property_id)) || []
        list.push({ id: str(t.id), tab, date: str(t.scheduled_date).slice(0, 10), status: t.status ? str(t.status) : null, who, lite: { status: t.status ? str(t.status) : null, assignees: who.length, startedAt: t.started_at || null, finishedAt: t.finished_at || null } })
        tasksOf.set(str(t.reference_property_id), list)
      }
      const inspIds = Array.from(tasksOf.values()).flat().filter(t => t.tab === 'inspections').map(t => t.id)
      if (inspIds.length) {
        const { data } = await db.from('inspection_results').select('task_id,pass_rate,misses').in('task_id', inspIds.slice(0, 500))
        for (const x of (data || []) as any[]) results[str(x.task_id)] = { pass: x.pass_rate != null ? Number(x.pass_rate) : null, misses: Array.isArray(x.misses) ? x.misses.length : 0 }
      }
    }
    const rows = picks.map(({ r, why }) => {
      const lid = str(r.listing_id), u = units.get(lid)!, ci = str(r.check_in).slice(0, 10)
      const list = tasksOf.get(lid) || []
      const insp = pickFor(list.filter(t => t.tab === 'inspections'), ci), clean = pickFor(list.filter(t => t.tab === 'departures'), ci)
      const at = hhmm(str(r.planned_in)) ?? hhmm(times[lid] || '') ?? 16 * 60
      return {
        resId: str(r.id), listingId: lid, unit: deskUnit(u.unit, u.building), building: deskBuilding(u.building, u.unit), checkIn: ci, time: clock(at), arriveMin: at,
        guest: guestShort(r.guest_name), why,
        insp: inspStateOf(insp ? insp.lite : null, insp ? results[insp.id] || null : null), inspTaskId: insp ? insp.id : null, inspWho: insp ? insp.who.map(w => w.split(/\s+/)[0]).slice(0, 2) : [],
        clean: cleanStateOf(clean ? clean.lite : null),
      }
    }).sort((a, b) => a.checkIn.localeCompare(b.checkIn) || a.building.localeCompare(b.building) || a.arriveMin - b.arriveMin || a.unit.localeCompare(b.unit))
    return NextResponse.json({ ok: true, day, rows, claimsOpen: typeof (claims as any).count === 'number' ? (claims as any).count : null })
  } catch (e) {
    console.error('ops-v3 vip', e)
    return NextResponse.json({ ok: false, error: 'Could not read the arrivals.' }, { status: 500 })
  }
}
