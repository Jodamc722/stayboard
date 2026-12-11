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
import { cleanText } from '@/lib/api-v1-text'
import { safeReportUrl } from '@/lib/bulletin-saver'
import { callStats, notCalledBack, answeredBy, messageStats, peopleNow, liveTone, replyGapsToday, type CallRow, type DayTask } from '@/lib/bulletin-live'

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

  const [callsR, waiting, convR, inN, outN, tasksR, runsR, hb, staffR, msgsR] = await Promise.all([
    safe(sb.from('talkroute_calls').select('id,direction,result,call_at,external_number,caller_name,reservation_id,events').gte('call_at', iso(t0)).order('call_at', { ascending: false }).limit(2000), { data: [] }),
    safe(awaitingSet({ db: sb, now }), null as any),
    safe(sb.from('conversation_response').select('last_guest_at,last_host_at,human_first_ms,sla_due_at,awaiting').gte('last_guest_at', iso(t0)).limit(3000), { data: [] }),
    count(sb.from('guesty_messages').select('id', { count: 'exact', head: true }).eq('sender', 'guest').gte('sent_at', iso(t0))),
    count(sb.from('guesty_messages').select('id', { count: 'exact', head: true }).eq('sender', 'host').eq('is_automated', false).gte('sent_at', iso(t0))),
    // ALL of today's tasks, not only the open one, and never a deleted one (Bulletin audit, 2026-12-10).
    safe(sb.from('breezeway_tasks_sync').select('reference_property_id,name,status,started_at,finished_at,assignees,type_department,report_url,sched:raw->>scheduled_time').eq('scheduled_date', today).neq('status', 'deleted').limit(1500), { data: [] }),
    safe(sb.from('automation_runs').select('name,ran_at').in('name', ['talkroute-sync', 'guest-comms', 'breezeway-tasks']).eq('ok', true).gte('ran_at', iso(now - 2 * 86400000)).order('ran_at', { ascending: false }).limit(60), { data: [] }),
    homebaseNow(today).catch(() => null),
    safe(sb.from('staff').select('name,agency,active,title,role,dept'), { data: [] }),
    // Today's guest and host messages, for today's reply times (human_first_ms is a thread's first-ever reply).
    safe(sb.from('guesty_messages').select('conversation_id,sender,is_automated,sent_at').gte('sent_at', iso(t0 - 12 * 3600_000)).in('sender', ['guest', 'host']).order('sent_at').limit(8000), { data: [] }),
  ])

  const calls = ((callsR.data || []) as any[]).map(c => ({ ...c, events: Array.isArray(c.events) ? c.events : [] })) as CallRow[]
  const wrows = (waiting?.rows || []) as any[]

  // guest first names (missed calls, waiting threads) and unit names
  const resIds = Array.from(new Set([...calls.map(c => c.reservation_id), ...wrows.map(r => r.reservation_id)].filter(Boolean) as string[])).slice(0, 300)
  const openTasks = ((tasksR.data || []) as any[]).filter(t => !/^deleted$/i.test(String(t.status || '').trim()))
  const lids = Array.from(new Set([...wrows.map(r => r.listing_id), ...openTasks.map(t => t.reference_property_id)].filter(Boolean).map(String))).slice(0, 300)
  const [resR, lsR] = await Promise.all([
    resIds.length ? safe(sb.from('guesty_reservations').select('id,guest_name').in('id', resIds), { data: [] }) : { data: [] },
    lids.length ? safe(sb.from('guesty_listings').select('id,nickname,title').in('id', lids), { data: [] }) : { data: [] },
  ])
  const first: Record<string, string> = {}
  for (const r of ((resR as any).data || []) as any[]) first[String(r.id)] = guestFirst(String(r.guest_name || ''))
  const unit: Record<string, string> = {}
  for (const l of ((lsR as any).data || []) as any[]) unit[String(l.id)] = String(l.nickname || l.title || '').slice(0, 40)

  const waits = wrows.map(r => ({ conversationId: String(r.conversation_id || ''), unit: unit[String(r.listing_id)] || 'A unit', guest: (r.reservation_id && first[r.reservation_id]) || 'Guest', waitMin: Math.max(0, Math.round((now - Date.parse(String(r.awaiting_since || r.last_guest_at))) / 60000)), overdue: !!r.overdue }))
    .sort((a, b) => b.waitMin - a.waitMin)

  // One person per Breezeway assignee id; Homebase joins by name until training_people.breezeway_id exists.
  const tasks: DayTask[] = []
  for (const t of openTasks) for (const p of (Array.isArray(t.assignees) ? t.assignees : [])) if (p?.name) tasks.push({ assigneeId: p.id != null ? String(p.id) : null, assignee: String(p.name), name: String(cleanText(String(t.name || 'Task').slice(0, 60)) || 'Task'), unit: unit[String(t.reference_property_id)] || 'a unit', status: t.status, started_at: t.started_at || null, finished_at: t.finished_at || null, at: t.sched || null, dept: t.type_department || null, url: safeReportUrl(t.report_url) })
  let same: ((a: string, b: string) => boolean) | undefined
  try { same = (await import('@/lib/homebase')).nameMatches } catch { /* the simple matcher */ }
  // Agency crews share Breezeway accounts: one "<Agency> team" card each.
  const agencies = ((staffR as any).data || []).filter((r: any) => r?.agency && r.active !== false).map((r: any) => ({ name: String(r.name || ''), agency: String(r.agency) }))
  const { agencyLabel } = await import('@/lib/bulletin-today')
  const agencyOf = (n: string) => { const hit = agencies.find((a: any) => a.name && (same || ((x: string, y: string) => x.toLowerCase() === y.toLowerCase()))(a.name, n)); return hit ? agencyLabel(hit.agency) : null }

  // The role line on a person card: staff.title, then role, then dept. No pay or HR fields are read.
  const staffRows = (((staffR as any).data || []) as any[]).filter(r => r?.name && r.active !== false)
  const roleOf = (n: string) => { const m = same || ((x: string, y: string) => x.toLowerCase() === y.toLowerCase()); const hit = staffRows.find(r => m(String(r.name), n)); return hit ? String(cleanText(String(hit.title || hit.role || hit.dept || '').slice(0, 40)) || '') || null : null }
  const runs = (runsR.data || []) as any[]
  const lastRun = (n: string) => runs.find(r => r.name === n)?.ran_at || null
  const sources = [{ source: 'Calls', at: lastRun('talkroute-sync') }, { source: 'Messages', at: lastRun('guest-comms') }]

  return NextResponse.json({
    ok: true, today, asOf: new Date(now).toISOString(),
    live: liveTone(sources, now), sources: [...sources, { source: 'Breezeway (30 min sync)', at: lastRun('breezeway-tasks') }, { source: 'Homebase', at: hb?.at || null }],
    phones: { ...callStats(calls, now), notCalledBack: notCalledBack(calls, first, now).slice(0, 8), answeredBy: answeredBy(calls).slice(0, 8) },
    messages: {
      waiting: waits.length, oldestWaitMin: waits[0]?.waitMin ?? null, list: waits.slice(0, 8), truncated: !!waiting?.truncated,
      ...messageStats((convR.data || []) as any[], t0, now, replyGapsToday(((msgsR as any).data || []) as any[], t0)), inToday: inN, outToday: outN,
    },
    people: { rows: peopleNow({ tasks, punches: hb?.punches || [], shifts: hb?.shifts || [], agencyOf, roleOf }, now, same), homebaseOk: hb?.ok !== false },
  })
}
