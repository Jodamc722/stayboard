// BULLETIN LIVE MODE (Jon, 2026-12-09 9:09 / 9:12 / 9:16 PM ET): the ops version of the board for a second
// screen, LEADERS ONLY. Phones (talkroute_calls), messages (conversation_response + guesty_messages) and
// people (Breezeway tasks started, Homebase punches and shifts). The day's turns, arrivals and issues come
// from /api/command/bulletin/today, which the page reads too. Rules: lib/bulletin-live.ts.
// No $ amounts, no door codes, guest first names only, callers by the last 4 digits of their number.
import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { requireVrUser } from '@/lib/vr-gate'
import { isSuperadmin } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { etDay } from '@/lib/bulletin'
import { etStartMs, guestFirst } from '@/lib/bulletin-today'
import { awaitingSet } from '@/lib/response-times'
import { callStats, notCalledBack, answeredBy, messageStats, peopleNow, liveTone, type CallRow, type OpenTask } from '@/lib/bulletin-live'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const isLeader = (a: any) => isSuperadmin(a.email) || a.role === 'admin'
const iso = (ms: number) => new Date(ms).toISOString()

// Homebase rate-limits hard: punches and shifts are read at most every 3 minutes.
const homebaseNow = unstable_cache(async (day: string) => {
  const out: { punches: { name: string; open: boolean }[]; shifts: { name: string; startAt: string | null; endAt: string | null }[]; at: string; ok: boolean } = { punches: [], shifts: [], at: new Date().toISOString(), ok: true }
  try {
    const { getTimecards } = await import('@/lib/homebase-labor')
    out.punches = (await getTimecards(day, day)).map(c => ({ name: c.name, open: !!c.open }))
  } catch { out.ok = false }
  try {
    const { getShifts } = await import('@/lib/homebase')
    out.shifts = (await getShifts(day)).filter(s => !s.open && s.name).map(s => ({ name: s.name, startAt: s.startAt, endAt: s.endAt }))
  } catch { out.ok = false }
  return out
}, ['bulletin-live-homebase-v1'], { revalidate: 180 })

export async function GET() {
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  if (!isLeader(gate.access)) return NextResponse.json({ ok: false, error: 'Live mode is for leaders.' }, { status: 403 })
  const sb: any = supabaseAdmin()
  const now = Date.now()
  const today = etDay()
  const t0 = etStartMs(today)
  const safe = <T,>(p: PromiseLike<T>, fb: T) => Promise.resolve(p).then(r => r, () => fb)
  const count = (q: any) => safe(q, { count: null } as any).then((r: any) => (typeof r?.count === 'number' ? r.count : null))

  const [callsR, waiting, convR, inN, outN, tasksR, runsR, hb] = await Promise.all([
    safe(sb.from('talkroute_calls').select('id,direction,result,call_at,external_number,caller_name,reservation_id,events').gte('call_at', iso(t0)).order('call_at', { ascending: false }).limit(2000), { data: [] }),
    safe(awaitingSet({ db: sb, now }), null as any),
    safe(sb.from('conversation_response').select('last_guest_at,last_host_at,human_first_ms,sla_due_at,awaiting').gte('last_guest_at', iso(t0)).limit(3000), { data: [] }),
    count(sb.from('guesty_messages').select('id', { count: 'exact', head: true }).eq('sender', 'guest').gte('sent_at', iso(t0))),
    count(sb.from('guesty_messages').select('id', { count: 'exact', head: true }).eq('sender', 'host').eq('is_automated', false).gte('sent_at', iso(t0))),
    safe(sb.from('breezeway_tasks_sync').select('reference_property_id,name,status,started_at,finished_at,assignees').eq('scheduled_date', today).not('started_at', 'is', null).is('finished_at', null).limit(500), { data: [] }),
    safe(sb.from('automation_runs').select('name,ran_at').in('name', ['talkroute-sync', 'guest-comms', 'breezeway-tasks']).eq('ok', true).gte('ran_at', iso(now - 2 * 86400000)).order('ran_at', { ascending: false }).limit(60), { data: [] }),
    homebaseNow(today).catch(() => null),
  ])

  const calls = ((callsR.data || []) as any[]).map(c => ({ ...c, events: Array.isArray(c.events) ? c.events : [] })) as CallRow[]
  const wrows = (waiting?.rows || []) as any[]

  // guest first names (missed calls, waiting threads) and unit names
  const resIds = Array.from(new Set([...calls.map(c => c.reservation_id), ...wrows.map(r => r.reservation_id)].filter(Boolean) as string[])).slice(0, 300)
  const openTasks = ((tasksR.data || []) as any[]).filter(t => !/^deleted$/i.test(String(t.status || '')))
  const lids = Array.from(new Set([...wrows.map(r => r.listing_id), ...openTasks.map(t => t.reference_property_id)].filter(Boolean).map(String))).slice(0, 300)
  const [resR, lsR] = await Promise.all([
    resIds.length ? safe(sb.from('guesty_reservations').select('id,guest_name').in('id', resIds), { data: [] }) : { data: [] },
    lids.length ? safe(sb.from('guesty_listings').select('id,nickname,title').in('id', lids), { data: [] }) : { data: [] },
  ])
  const first: Record<string, string> = {}
  for (const r of ((resR as any).data || []) as any[]) first[String(r.id)] = guestFirst(String(r.guest_name || ''))
  const unit: Record<string, string> = {}
  for (const l of ((lsR as any).data || []) as any[]) unit[String(l.id)] = String(l.nickname || l.title || '').slice(0, 40)

  const waits = wrows.map(r => ({ unit: unit[String(r.listing_id)] || 'A unit', guest: (r.reservation_id && first[r.reservation_id]) || 'Guest', waitMin: Math.max(0, Math.round((now - Date.parse(String(r.awaiting_since || r.last_guest_at))) / 60000)), overdue: !!r.overdue }))
    .sort((a, b) => b.waitMin - a.waitMin)

  const tasks: OpenTask[] = []
  for (const t of openTasks) for (const p of (Array.isArray(t.assignees) ? t.assignees : [])) if (p?.name) tasks.push({ assignee: String(p.name), name: String(t.name || 'Task').slice(0, 60), unit: unit[String(t.reference_property_id)] || 'a unit', started_at: String(t.started_at) })
  let same: ((a: string, b: string) => boolean) | undefined
  try { same = (await import('@/lib/homebase')).nameMatches } catch { /* the simple matcher */ }

  const runs = (runsR.data || []) as any[]
  const lastRun = (n: string) => runs.find(r => r.name === n)?.ran_at || null
  const sources = [{ source: 'Calls', at: lastRun('talkroute-sync') }, { source: 'Messages', at: lastRun('guest-comms') }]

  return NextResponse.json({
    ok: true, today, asOf: new Date(now).toISOString(),
    live: liveTone(sources, now), sources: [...sources, { source: 'Breezeway (30 min sync)', at: lastRun('breezeway-tasks') }, { source: 'Homebase', at: hb?.at || null }],
    phones: { ...callStats(calls, now), notCalledBack: notCalledBack(calls, first, now).slice(0, 8), answeredBy: answeredBy(calls).slice(0, 8) },
    messages: {
      waiting: waits.length, oldestWaitMin: waits[0]?.waitMin ?? null, list: waits.slice(0, 8), truncated: !!waiting?.truncated,
      ...messageStats((convR.data || []) as any[], t0, now), inToday: inN, outToday: outN,
    },
    people: { rows: peopleNow({ tasks, punches: hb?.punches || [], shifts: hb?.shifts || [] }, now, same), homebaseOk: hb?.ok !== false },
  })
}
