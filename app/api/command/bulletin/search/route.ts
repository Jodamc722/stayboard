// BOARD SEARCH (screensaver v2 PR B, Jon 12-11; spec /mnt/project-files/screensaver/screensaver-v2-spec.md).
// Jon and admins only (the same leader check as /api/command/bulletin/live), never the office TV. Every search
// is logged in user_activity. Two calls:
//   ?q=alp                     → up to 8 hits: people (staff, Garden staff, Breezeway assignees), units, buildings
//   ?kind=person&key=<name>    → today's tasks, Homebase clock-in/out today, last 7 days (tasks done, review mentions)
//   ?kind=unit&key=<listing>   → today's tasks, arrival/departure, open maintenance, last review
//   ?kind=building&key=<word>  → the same, added up over the building's homes
// NOTHING about pay, HR or departures is read or sent (no wage, cost, salary or notes fields). Everyone shows the
// same way. Guests by first name only; review text goes through the house scrubbers. Rules: lib/saver-search.ts.
import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { requireVrUser } from '@/lib/vr-gate'
import { isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { logActivity } from '@/lib/activity'
import { etDay } from '@/lib/bulletin'
import { guestFirst, cleanQuote } from '@/lib/bulletin-today'
import { ratingToStars } from '@/lib/optimize-score'
import { cleanText } from '@/lib/api-v1-text'
import { noCodes } from '@/lib/briefs/field-recap'
import { safeReportUrl } from '@/lib/bulletin-saver'
import { normQ, rankHits, buildingOf, samePerson, taskState, personStatus, type Hit } from '@/lib/saver-search'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const isLeader = (a: any) => isSuperadmin(a.email) || a.role === 'admin'
const DAY = 86400000
const safe = <T,>(p: PromiseLike<T>, fb: T) => Promise.resolve(p).then(r => r, () => fb)
const short = (s: any, n: number) => String(cleanText(String(s || '').slice(0, n)) || '')
/** Task names: staff type real door codes into Breezeway task names (Vic 12-12), so the code mask too. */
const taskName = (s: any, n: number) => noCodes(short(s, n))
const hm = (iso?: string | null) => { if (!iso) return null; try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(new Date(iso)) } catch { return null } }
const MAINT_OPEN = ['created', 'in_progress', 'started', 'new', 'open']

// The things you can search, rebuilt every 10 minutes: names and units only.
const directory = unstable_cache(async () => {
  const sb: any = supabaseAdmin()
  const since = new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10)
  const [st, gs, ls, bz] = await Promise.all([
    safe(sb.from('staff').select('name,active,title,role,dept').limit(2000), { data: [] } as any),
    safe(sb.from('garden_staff').select('name,active,role').limit(500), { data: [] } as any),
    safe(sb.from('guesty_listings').select('id,nickname,title,building,status').eq('status', 'active').limit(2000), { data: [] } as any),
    safe(sb.from('breezeway_tasks_sync').select('assignees').gte('scheduled_date', since).neq('status', 'deleted').limit(5000), { data: [] } as any),
  ])
  const hits: Hit[] = []
  for (const r of (st.data || []) as any[]) if (r?.name && r.active !== false) hits.push({ kind: 'person', key: String(r.name), label: short(r.name, 60), sub: short(r.title || r.role || r.dept, 40) || undefined })
  for (const r of (gs.data || []) as any[]) if (r?.name && r.active !== false) hits.push({ kind: 'person', key: String(r.name), label: short(r.name, 60), sub: ('Garden Hotel' + (r.role ? ' · ' + short(r.role, 30) : '')) })
  for (const t of (bz.data || []) as any[]) for (const p of (Array.isArray(t.assignees) ? t.assignees : [])) if (p?.name) hits.push({ kind: 'person', key: String(p.name), label: short(p.name, 60), sub: 'Breezeway' })
  const blds = new Set<string>()
  for (const l of (ls.data || []) as any[]) {
    const label = short(l.nickname || l.title, 60)
    if (!label || label.startsWith('!')) continue
    const b = buildingOf(l.building)
    hits.push({ kind: 'unit', key: String(l.id), label, sub: b || undefined })
    if (b && !/^botanica$/i.test(b)) blds.add(b)
  }
  for (const b of Array.from(blds)) hits.push({ kind: 'building', key: b, label: b })
  // people from several lists collapse to one (staff first, so their title line wins)
  const people: Hit[] = []
  for (const h of hits.filter(x => x.kind === 'person')) if (!people.some(p => samePerson(p.label, h.label))) people.push(h)
  return [...people, ...hits.filter(x => x.kind !== 'person')]
}, ['saver-search-dir-v1'], { revalidate: 600 })

async function todayTasks(today: string, filter: (q: any) => any) {
  const sb: any = supabaseAdmin()
  const { data } = await safe(filter(sb.from('breezeway_tasks_sync').select('id,name,status,reference_property_id,started_at,finished_at,assignees,type_department,report_url,sched:raw->>scheduled_time').eq('scheduled_date', today).neq('status', 'deleted')).limit(1500), { data: [] } as any)
  return (data || []) as any[]
}
async function unitNames(ids: string[]) {
  const out: Record<string, string> = {}
  if (!ids.length) return out
  const { data } = await safe((supabaseAdmin() as any).from('guesty_listings').select('id,nickname,title').in('id', ids.slice(0, 300)), { data: [] } as any)
  for (const l of (data || []) as any[]) out[String(l.id)] = short(l.nickname || l.title, 40)
  return out
}
const taskOut = (t: any, unit: Record<string, string>) => ({
  name: taskName(t.name || 'Task', 60), unit: unit[String(t.reference_property_id)] || 'a unit', state: taskState(t),
  at: t.sched || null, started: hm(t.started_at), finished: hm(t.finished_at), url: safeReportUrl(t.report_url),
})

async function person(name: string, today: string) {
  const sb: any = supabaseAdmin()
  const now = Date.now()
  const mine = (t: any) => (Array.isArray(t.assignees) ? t.assignees : []).some((p: any) => p?.name && samePerson(String(p.name), name))
  const [tasks, weekR, mentionsR, punch] = await Promise.all([
    todayTasks(today, q => q),
    safe(sb.from('breezeway_tasks_sync').select('assignees,status').gte('finished_at', new Date(now - 7 * DAY).toISOString()).neq('status', 'deleted').limit(5000), { data: [] } as any),
    safe(sb.from('staff_review_mentions').select('staff_name,sentiment,status,review_date').gte('review_date', new Date(now - 7 * DAY).toISOString().slice(0, 10)).neq('status', 'rejected').limit(500), { data: [] } as any),
    (async () => {
      try {
        const { getTimecards } = await import('@/lib/homebase-labor')
        const cards = (await getTimecards(today, today)).filter(c => samePerson(c.name, name))
        if (!cards.length) return null
        cards.sort((a, b) => String(a.clockIn || '').localeCompare(String(b.clockIn || '')))
        const last = cards[cards.length - 1]
        // ONLY times: Timecard also carries wage and cost, which never leave this function.
        return { clockIn: hm(cards[0].clockIn), clockOut: last.open ? null : hm(last.clockOut), open: !!last.open, punches: cards.length }
      } catch { return undefined }
    })(),
  ])
  const own = tasks.filter(mine)
  const unit = await unitNames(Array.from(new Set(own.map(t => String(t.reference_property_id)).filter(Boolean))))
  const list = own.map(t => taskOut(t, unit)).sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
  const mentions = ((mentionsR.data || []) as any[]).filter(m => m.staff_name && samePerson(String(m.staff_name), name))
  return {
    kind: 'person', name: short(name, 60),
    status: personStatus(list, punch || null),
    homebase: punch === undefined ? { ok: false } : { ok: true, ...(punch || { clockIn: null, clockOut: null, open: false, punches: 0 }) },
    today: { done: list.filter(t => t.state === 'done').length, total: list.length, tasks: list.slice(0, 12) },
    week: { tasksDone: ((weekR.data || []) as any[]).filter(mine).length, reviewMentions: mentions.length, positive: mentions.filter(m => m.sentiment === 'positive').length },
  }
}

async function homes(ids: string[], label: string, kind: 'unit' | 'building', today: string) {
  const sb: any = supabaseAdmin()
  const [tasks, dayR, maintR, revR] = await Promise.all([
    todayTasks(today, q => q.in('reference_property_id', ids)),
    safe(sb.from('fact_unit_day').select('listing_id,is_arrival,is_departure').eq('day', today).in('listing_id', ids), { data: [] } as any),
    safe(sb.from('breezeway_tasks_sync').select('name,status,reference_property_id,scheduled_date').in('reference_property_id', ids).ilike('type_department', '%maint%').in('status', MAINT_OPEN).order('scheduled_date', { ascending: true }).limit(200), { data: [] } as any),
    safe(sb.from('guesty_reviews').select('rating,content,guest_name,listing_id,cg:raw->>createdAtGuesty').in('listing_id', ids).eq('excluded_from_score', false).is('removed_at', null).order('raw->>createdAtGuesty', { ascending: false }).limit(1), { data: [] } as any),
  ])
  const unit = await unitNames(ids)
  const days = (dayR.data || []) as any[]
  const maint = (maintR.data || []) as any[]
  const rv = ((revR.data || []) as any[])[0]
  const stars = rv ? ratingToStars(Number(rv.rating)) : null
  const list = tasks.map(t => taskOut(t, unit))
  return {
    kind, name: label, homes: ids.length,
    today: {
      arrivals: days.filter(d => d.is_arrival).length, departures: days.filter(d => d.is_departure).length,
      cleans: { done: list.filter(t => t.state === 'done' && /clean/i.test(t.name)).length, total: list.filter(t => /clean/i.test(t.name)).length },
      tasks: list.slice(0, 12),
    },
    maintenance: { open: maint.length, list: maint.slice(0, 5).map(m => ({ name: taskName(m.name, 60), unit: unit[String(m.reference_property_id)] || 'a unit', since: m.scheduled_date || null })) },
    lastReview: rv && stars != null ? { stars, date: String(rv.cg || '').slice(0, 10), guest: guestFirst(rv.guest_name), unit: unit[String(rv.listing_id)] || '', text: noCodes(String(cleanText(cleanQuote(String(rv.content || ''), 180)) || '')) } : null,
  }
}

export async function GET(req: Request) {
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  if (!isLeader(gate.access)) return NextResponse.json({ ok: false, error: 'Search is for Jon and admins.' }, { status: 403 })
  const u = new URL(req.url)
  const kind = u.searchParams.get('kind')
  const today = etDay()
  try {
    if (!kind) {
      const q = normQ(u.searchParams.get('q'))
      logActivity({ email: gate.access.email || '', kind: 'api', path: '/api/command/bulletin/search', feature: 'saver:search', meta: { q: q || '' } })
      if (!q) return NextResponse.json({ ok: true, hits: [] })
      return NextResponse.json({ ok: true, hits: rankHits(q, await directory()) })
    }
    const key = String(u.searchParams.get('key') || '').slice(0, 80)
    if (!key) return NextResponse.json({ ok: false, error: 'key' }, { status: 400 })
    logActivity({ email: gate.access.email || '', kind: 'api', path: '/api/command/bulletin/search', feature: 'saver:search:' + kind, meta: { key } })
    const dir = await directory()
    if (kind === 'person') {
      const hit = dir.find(h => h.kind === 'person' && h.key === key)
      if (!hit) return NextResponse.json({ ok: false, error: 'Not found' }, { status: 404 })
      return NextResponse.json({ ok: true, result: await person(hit.key, today) })
    }
    if (kind === 'unit') {
      const hit = dir.find(h => h.kind === 'unit' && h.key === key)
      if (!hit) return NextResponse.json({ ok: false, error: 'Not found' }, { status: 404 })
      return NextResponse.json({ ok: true, result: await homes([hit.key], hit.label, 'unit', today) })
    }
    if (kind === 'building') {
      const ids = dir.filter(h => h.kind === 'unit' && h.sub === key).map(h => h.key)
      if (!ids.length) return NextResponse.json({ ok: false, error: 'Not found' }, { status: 404 })
      return NextResponse.json({ ok: true, result: await homes(ids.slice(0, 200), key, 'building', today) })
    }
    return NextResponse.json({ ok: false, error: 'kind' }, { status: 400 })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
