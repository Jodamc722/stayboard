// SCREENSAVER v3: THE BIG-NUMBER WALL AND OPS WATCH (Jon 2026-12-14 6:11 PM ET "Do it"; spec
// /mnt/project-files/screensaver/screensaver-v3-spec.md). Everyone who can open the Bulletin gets this, the office TV
// included, so NOTHING here is a dollar, a guest, a person or a code: counts, percentages and building names only.
// The tiles are built here (rules: lib/saver-wall.ts, tested) so no raw row ever reaches the browser.
// A source that is stale is passed as null and its tiles drop out; the wall never shows a dash.
// Cached 2 minutes.
import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { requireVrUser } from '@/lib/vr-gate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { etDay } from '@/lib/bulletin'
import { etStartMs, buildingLabel, reviewsLive } from '@/lib/bulletin-today'
import { kindOfTask } from '@/lib/labor-econ'
import { pageRows } from '@/lib/db-page'
import { ratingToStars } from '@/lib/optimize-score'
import { awaitingSet } from '@/lib/response-times'
import { notCalledBack, type CallRow } from '@/lib/bulletin-live'
import { isOpenGlitch } from '@/lib/glitch-count'
import { getSetting } from '@/lib/app-settings'
import { homeMap, eligibleListing, baseExcludeFrom } from '@/lib/bulletin-saver'
import { wallTiles, opsTiles, wallMarkets, type WallIn, type UnitIn, type TaskIn, type CleanWeekIn, type WallMarket, type Tile } from '@/lib/saver-wall'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const DAY = 86400000
const HOUR = 3600000
const iso = (ms: number) => new Date(ms).toISOString()
const safe = <T,>(p: PromiseLike<T>, fb: T) => Promise.resolve(p).then(r => r, () => fb)
const addDays = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10)
const CHECK_IN_HOUR_ET = 16
const isDel = (s: unknown) => /^deleted$/i.test(String(s || '').trim())
const done = (t: any) => !!t.finished_at || /finish|complete|approved|closed/i.test(String(t.status || ''))
const kind = (t: any): TaskIn['kind'] => { const k = kindOfTask(t) as TaskIn['kind']; return k === 'other' && /maint/i.test(String(t.type_department || '')) ? 'maintenance' : k }
const hourET = (ms: number) => { try { return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).format(new Date(ms))) } catch { return 12 } }

async function build(today: string) {
  const sb: any = supabaseAdmin()
  const now = Date.now()
  const t0 = etStartMs(today)
  const d14 = addDays(today, -14), d60 = addDays(today, -60)
  const unitCols = 'listing_id,market,building_id,state,is_arrival,is_departure'
  const [lsR, bdSet, uR, lwR, tmR, runsR, tasksR, maintR, wkR, arrR, revR, glR, convR, callsR, todayCallsR, waiting] = await Promise.all([
    safe(sb.from('guesty_listings').select('id,nickname,building,status').eq('status', 'active').limit(2000), { data: [] }),
    safe(getSetting<unknown>('big_dates', null), null),
    safe(sb.from('fact_unit_day').select(unitCols).eq('day', today).limit(3000), { data: [] }),
    safe(sb.from('fact_unit_day').select(unitCols).eq('day', addDays(today, -7)).limit(3000), { data: [] }),
    safe(sb.from('fact_unit_day').select(unitCols).eq('day', addDays(today, 1)).limit(3000), { data: [] }),
    safe(sb.from('automation_runs').select('name,ran_at').in('name', ['breezeway-tasks']).eq('ok', true).gte('ran_at', iso(now - 3 * HOUR)).limit(1), { data: [] }),
    safe(sb.from('breezeway_tasks_sync').select('id,reference_property_id,name,type_department,status,finished_at,assignees').eq('scheduled_date', today).limit(2000), { data: [] }),
    safe(pageRows<any>((a, b) => sb.from('breezeway_tasks_sync').select('id,reference_property_id,name,type_department,status,finished_at,pri:raw->>type_priority').ilike('type_department', '%maint%').is('finished_at', null).gte('scheduled_date', d60).lte('scheduled_date', today).order('id').range(a, b), 4), { rows: [] } as any),
    safe(pageRows<any>((a, b) => sb.from('breezeway_tasks_sync').select('id,reference_property_id,name,type_department,status,scheduled_date,finished_at').gte('scheduled_date', d14).lt('scheduled_date', today).order('id').range(a, b), 8), { rows: [] } as any),
    safe(pageRows<any>((a, b) => sb.from('fact_unit_day').select('listing_id,day').eq('is_arrival', true).gte('day', d14).lt('day', today).order('listing_id').range(a, b), 6), { rows: [] } as any),
    safe(pageRows<any>((a, b) => sb.from('guesty_reviews').select('id,listing_id,rating,cg:raw->>createdAtGuesty').eq('excluded_from_score', false).is('removed_at', null).gte('raw->>createdAtGuesty', iso(now - 30 * DAY)).order('id').range(a, b), 4), { rows: [] } as any),
    safe(sb.from('glitches').select('market,status,created_at,closed_at').or(`status.not.in.(done,resolved,closed),created_at.gte."${iso(t0)}",closed_at.gte."${iso(t0)}"`).limit(2000), { data: null }),
    safe(sb.from('conversation_response').select('last_guest_at,first_ms,computed_at').gte('last_guest_at', iso(now - 14 * DAY)).not('first_ms', 'is', null).limit(5000), { data: [] }),
    safe(sb.from('talkroute_calls').select('call_at,result,synced_at').eq('direction', 'inbound').gte('call_at', iso(now - 14 * DAY)).limit(5000), { data: [] }),
    safe(sb.from('talkroute_calls').select('id,direction,result,call_at,external_number,reservation_id,events,synced_at').gte('call_at', iso(t0)).limit(2000), { data: null }),
    safe(awaitingSet({ db: sb, now }), null as any),
  ])

  // THE HOME COUNT IS RAY'S (PI review 12-14): the same eligible listings and home map as Big dates, so "homes occupied"
  // and "% booked" use one base. Botanica (Cloudbeds), "!" units, 30-day units and homes in launch are not on the wall.
  const hm = homeMap(((lsR.data || []) as any[]).filter(l => eligibleListing(l, baseExcludeFrom(bdSet))).map(l => ({ id: String(l.id), nickname: l.nickname })))
  const inBase = (u: any) => (hm.covers[String(u.listing_id)] || []).length > 0
  const unit = (u: any): UnitIn => { const b = String(u.building_id || 'unassigned'); return { listing: String(u.listing_id), market: u.market || null, building: buildingLabel(b), state: String(u.state || ''), arrival: !!u.is_arrival, departure: !!u.is_departure } }
  const units = ((uR.data || []) as any[]).filter(inBase).map(unit)
  const bzFresh = ((runsR.data || []) as any[]).length > 0
  const x: WallIn = {
    nowMs: now, hourET: hourET(now),
    units: units.length ? units : null,
    unitsLastWeek: ((lwR.data || []) as any[]).length ? (lwR.data as any[]).filter(inBase).map(unit) : null,
    tomorrow: ((tmR.data || []) as any[]).length ? (tmR.data as any[]).filter(inBase).map(unit) : null,
    covers: hm.covers,
    tasks: bzFresh ? ((tasksR.data || []) as any[]).filter(t => !isDel(t.status)).map(t => ({ listing: t.reference_property_id ? String(t.reference_property_id) : null, kind: kind(t), status: t.status, finished_at: t.finished_at, assignees: Array.isArray(t.assignees) ? t.assignees.length : 0 })) : null,
    maint: bzFresh ? ((maintR?.rows || []) as any[]).filter(t => !isDel(t.status) && !done(t)).map(t => ({ listing: t.reference_property_id ? String(t.reference_property_id) : null, urgent: String(t.pri || '').toLowerCase() === 'urgent' })) : null,
  }

  // cleans finished before 4 PM ET on a day a guest arrives at that home (same rule as the v2 KPI scene)
  if (bzFresh) {
    const arriving = new Set(((arrR?.rows || []) as any[]).map(r => r.listing_id + '|' + r.day))
    const cw: CleanWeekIn[] = []
    for (const t of (wkR?.rows || []) as any[]) {
      if (kind(t) !== 'clean' || isDel(t.status) || !t.reference_property_id) continue
      if (!arriving.has(String(t.reference_property_id) + '|' + t.scheduled_date)) continue
      const at = etStartMs(t.scheduled_date) + 12 * HOUR
      const week = at >= now - 7 * DAY ? 'now' : at >= now - 14 * DAY ? 'prev' : null
      if (!week) continue
      cw.push({ listing: String(t.reference_property_id), week, ok: done(t) && !!t.finished_at && Date.parse(t.finished_at) < etStartMs(t.scheduled_date) + CHECK_IN_HOUR_ET * HOUR })
    }
    x.cleanWeek = cw
  }
  // reviews: gated like every review number (newest by Guesty's own date under 3 days old)
  const revs = ((revR?.rows || []) as any[]).map(r => ({ listing: String(r.listing_id), stars: ratingToStars(Number(r.rating)), at: Date.parse(String(r.cg || '')) })).filter(r => r.stars != null && Number.isFinite(r.at))
  const newest = revs.reduce((mx, r) => Math.max(mx, r.at), 0)
  x.reviews = newest && reviewsLive(new Date(newest).toISOString(), now) ? revs.map(r => ({ listing: r.listing, stars: r.stars as number })) : null
  if (Array.isArray(glR.data)) x.glitches = (glR.data as any[]).map(g => ({ market: g.market || null, open: isOpenGlitch(g.status), openedToday: !!g.created_at && Date.parse(g.created_at) >= t0, closedToday: !!g.closed_at && Date.parse(g.closed_at) >= t0 }))

  const fresh = (rows: any[], col: string, maxAgeMs: number) => rows.some(r => r[col] && now - Date.parse(r[col]) < maxAgeMs)
  const conv = (convR.data || []) as any[]
  if (fresh(conv, 'computed_at', 3 * HOUR)) {
    const ms: { now: number[]; prev: number[] } = { now: [], prev: [] }
    for (const r of conv) { const at = Date.parse(r.last_guest_at), f = Number(r.first_ms); if (!Number.isFinite(f) || f < 0) continue; (at >= now - 7 * DAY ? ms.now : ms.prev).push(f / 60000) }
    const med = (l: number[]) => { if (l.length < 5) return null; const s = [...l].sort((a, b) => a - b); const k = Math.floor(s.length / 2); return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2 }
    x.replyMin = { now: med(ms.now), prev: med(ms.prev) }
  }
  const calls = (callsR.data || []) as any[]
  if (fresh(calls, 'synced_at', 3 * HOUR)) {
    const c = { now: [0, 0] as [number, number], prev: [0, 0] as [number, number] }
    for (const r of calls) { const res = String(r.result || ''); if (res !== 'answered' && res !== 'missed') continue; const b = Date.parse(r.call_at) >= now - 7 * DAY ? c.now : c.prev; b[1]++; if (res === 'answered') b[0]++ }
    x.calls = c
  }
  if (Array.isArray(todayCallsR.data) && fresh(calls, 'synced_at', 3 * HOUR)) {
    const rows = (todayCallsR.data as any[]).map(c => ({ ...c, events: Array.isArray(c.events) ? c.events : [] })) as CallRow[]
    const missed = notCalledBack(rows, {}, now)
    x.missedCalls = { count: missed.length, oldestMin: missed.length ? Math.max(...missed.map(m => m.ageMin)) : null }
  }
  if (waiting && Array.isArray(waiting.rows)) {
    const waits = (waiting.rows as any[]).map(r => Math.max(0, Math.round((now - Date.parse(String(r.awaiting_since || r.last_guest_at))) / 60000))).filter(Number.isFinite)
    x.waiting = { count: waits.length, longestMin: waits.length ? Math.max(...waits) : null }
  }

  const markets = wallMarkets(x.units)
  const wall: Partial<Record<WallMarket, Tile[]>> = {}, ops: Partial<Record<WallMarket, Tile[]>> = {}
  for (const m of markets) { wall[m] = wallTiles(x, m); ops[m] = opsTiles(x, m) }
  return { asOf: iso(now), markets, wall, ops }
}
const cached = unstable_cache(async (day: string) => build(day), ['bulletin-wall-v1'], { revalidate: 120 })

export async function GET() {
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  try {
    return NextResponse.json({ ok: true, ...(await cached(etDay())) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
