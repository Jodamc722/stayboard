// THE SCREENSAVER'S A2 SCENES (spec /mnt/project-files/screensaver/screensaver-v2-spec.md, PR A items 2b, 3, 6).
// Everyone who can open the Bulletin gets these, the office TV included, so NOTHING here is a dollar or a person:
//  - big dates: % of homes booked for the next 6 big dates (seed list in lib/bulletin-saver, Ray keeps
//    app_settings big_dates). Rates and revenue per date are Jon only and come from /api/command/bulletin/forecast.
//  - KPIs: team totals, this week vs last. A tile whose source is stale or thin is left out, never shown as 0.
//    HK hours vs KPI hours is NOT here (Jon only while it is tuned).
//  - #everybody: the newest 3 posts from that one channel id, posts with codes, phones or emails skipped whole,
//    bots skipped, text scrubbed and trimmed. Photos only when the Our Story scan already copied that post.
// Rules are pure and tested in lib/bulletin-saver.ts. Cached 10 minutes.
import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { requireVrUser } from '@/lib/vr-gate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { etDay } from '@/lib/bulletin'
import { etStartMs, isDeleted, isDone, isQuickClose, type TaskRow } from '@/lib/bulletin-today'
import { kindOfTask } from '@/lib/labor-econ'
import { pageRows } from '@/lib/db-page'
import { getSetting } from '@/lib/app-settings'
import { bigDatesBooked } from '@/lib/big-dates'
import { slackGet, getDirectory } from '@/lib/slack'
import { cleanText } from '@/lib/api-v1-text'
import { noCodes } from '@/lib/briefs/field-recap'
import {
  kpiTiles, everybodyPosts, EVERYBODY_CHANNEL,
  type KpiIn,
} from '@/lib/bulletin-saver'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const DAY = 86400000
const HOUR = 3600000
const iso = (ms: number) => new Date(ms).toISOString()
const safe = <T,>(p: PromiseLike<T>, fb: T) => Promise.resolve(p).then(r => r, () => fb)
const CHECK_IN_HOUR_ET = 16

async function kpis(today: string): Promise<KpiIn> {
  const sb: any = supabaseAdmin()
  const now = Date.now()
  const w1 = now - 7 * DAY, w2 = now - 14 * DAY
  const d14 = new Date(w2).toISOString().slice(0, 10)
  const [runsR, tasksR, arrR, inspR, convR, callsR, maintR] = await Promise.all([
    safe(sb.from('automation_runs').select('name,ran_at').in('name', ['breezeway-tasks']).eq('ok', true).gte('ran_at', iso(now - 3 * HOUR)).limit(1), { data: [] }),
    safe(pageRows<any>((a, b) => sb.from('breezeway_tasks_sync').select('id,reference_property_id,name,type_department,status,scheduled_date,finished_at').gte('scheduled_date', d14).lt('scheduled_date', today).order('id').range(a, b), 8), { rows: [] } as any),
    safe(pageRows<any>((a, b) => sb.from('fact_unit_day').select('listing_id,day').eq('is_arrival', true).gte('day', d14).lt('day', today).order('listing_id').range(a, b), 6), { rows: [] } as any),
    safe(sb.from('inspection_results').select('finished_at,no_count,synced_at').gte('finished_at', iso(w2)).limit(3000), { data: [] }),
    safe(sb.from('conversation_response').select('last_guest_at,first_ms,computed_at').gte('last_guest_at', iso(w2)).not('first_ms', 'is', null).limit(5000), { data: [] }),
    safe(sb.from('talkroute_calls').select('call_at,result,synced_at').eq('direction', 'inbound').gte('call_at', iso(w2)).limit(5000), { data: [] }),
    safe(pageRows<any>((a, b) => sb.from('breezeway_tasks_sync').select('id,name,type_department,status,started_at,finished_at,total_minutes').gte('finished_at', iso(w2)).ilike('type_department', '%maint%').order('id').range(a, b), 6), { rows: [] } as any),
  ])
  const bzFresh = ((runsR.data || []) as any[]).length > 0
  const wk = (ms: number) => ms >= w1 ? 'now' : ms >= w2 ? 'prev' : null
  const pair = () => ({ now: [0, 0] as [number, number], prev: [0, 0] as [number, number] })
  const out: KpiIn = {}

  // cleans finished before 4 PM ET on a day a guest arrives at that home
  if (bzFresh) {
    const arriving = new Set(((arrR?.rows || []) as any[]).map(r => r.listing_id + '|' + r.day))
    const c = pair()
    for (const t of (tasksR?.rows || []) as any[]) {
      if (kindOfTask(t) !== 'clean' || isDeleted(t) || !t.reference_property_id) continue
      if (!arriving.has(String(t.reference_property_id) + '|' + t.scheduled_date)) continue
      const b = wk(etStartMs(t.scheduled_date) + 12 * HOUR); if (!b) continue
      const ok = isDone(t) && !!t.finished_at && Date.parse(t.finished_at) < etStartMs(t.scheduled_date) + CHECK_IN_HOUR_ET * HOUR
      c[b][1]++; if (ok) c[b][0]++
    }
    out.cleansBeforeCheckIn = c
    // maintenance closed (quick closes under 2 minutes are not a win, same rule as the Wins scene)
    const m = { now: 0, prev: 0 }
    for (const t of (maintR?.rows || []) as any[]) {
      const r: TaskRow = { id: String(t.id), kind: 'maintenance', status: t.status, listing: null, started_at: t.started_at, finished_at: t.finished_at, total_minutes: t.total_minutes, assignees: [] }
      if (isDeleted(r) || !isDone(r) || isQuickClose(r)) continue
      const b = wk(Date.parse(t.finished_at)); if (b) m[b]++
    }
    out.maintenanceClosed = m
  }
  const fresh = (rows: any[], col: string, maxAgeMs: number) => rows.some(r => r[col] && now - Date.parse(r[col]) < maxAgeMs)
  const insp = (inspR.data || []) as any[]
  if (fresh(insp, 'synced_at', 3 * DAY)) {
    const c = pair()
    for (const r of insp) { const b = wk(Date.parse(r.finished_at)); if (!b) continue; c[b][1]++; if (Number(r.no_count) === 0) c[b][0]++ }
    out.inspectionsPassed = c
  }
  const conv = (convR.data || []) as any[]
  if (fresh(conv, 'computed_at', 3 * HOUR)) {
    const c = pair(); const ms: { now: number[]; prev: number[] } = { now: [], prev: [] }
    for (const r of conv) { const b = wk(Date.parse(r.last_guest_at)); if (!b) continue; const f = Number(r.first_ms); if (!Number.isFinite(f) || f < 0) continue; c[b][1]++; if (f <= HOUR) c[b][0]++; ms[b].push(f / 60000) }
    const med = (l: number[]) => { if (l.length < 5) return null; const s = [...l].sort((a, b) => a - b); const k = Math.floor(s.length / 2); return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2 }
    out.repliedWithinHour = c
    out.medianReplyMin = { now: med(ms.now), prev: med(ms.prev) }
  }
  const calls = (callsR.data || []) as any[]
  if (fresh(calls, 'synced_at', 3 * HOUR)) {
    const c = pair()
    for (const r of calls) { const b = wk(Date.parse(r.call_at)); if (!b) continue; const res = String(r.result || ''); if (res !== 'answered' && res !== 'missed') continue; c[b][1]++; if (res === 'answered') c[b][0]++ }
    out.callsAnswered = c
  }
  return out
}

async function everybody() {
  const j = await safe(slackGet('conversations.history', { channel: EVERYBODY_CHANNEL, limit: '30' }), { ok: false } as any)
  if (!j?.ok || !Array.isArray(j.messages)) return []
  const dir = await safe(getDirectory(), { users: [], channels: [], fetchedAt: '' } as any)
  const names: Record<string, string> = {}
  for (const u of (dir.users || []) as any[]) names[u.id] = String(u.name || '')
  const clean = (t: string) => noCodes(String(cleanText(
    t.replace(/<@([A-Z0-9]+)>/g, (_, id) => '@' + (String(names[id] || '').split(/\s+/)[0] || 'someone'))
      .replace(/<#[A-Z0-9]+\|([^>]*)>/g, '#$1').replace(/<(https?:[^>|]+)(\|[^>]*)?>/g, '').replace(/<!(here|channel|everyone)>/g, '@$1')
      .replace(/:[a-z0-9_+-]+:/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')) || ''))
  const posts = everybodyPosts(j.messages, u => names[u] || '', clean)
  // photo: only when the Our Story Slack scan already copied it into the private story bucket
  const story = await safe(getSetting<any>('history_slack', {}), {})
  const cards: any[] = Array.isArray(story?.cards) ? story.cards : []
  const paths: Record<string, string> = {}
  for (const p of posts) { const c = cards.find(x => x?.id === EVERYBODY_CHANNEL + ':' + p.ts); if (c?.paths?.[0]) paths[p.ts] = String(c.paths[0]) }
  let signed: Record<string, string> = {}
  if (Object.keys(paths).length) {
    const { data } = await safe((supabaseAdmin() as any).storage.from('story').createSignedUrls(Object.values(paths), 6 * 3600), { data: [] } as any)
    for (const s of (data || []) as any[]) if (s?.path && s?.signedUrl) signed[s.path] = s.signedUrl
  }
  return posts.map(p => ({ who: p.who, text: p.text, reactions: p.reactions, date: new Date(Number(p.ts) * 1000).toISOString().slice(0, 10), photo: paths[p.ts] ? signed[paths[p.ts]] || null : null }))
}

async function build(today: string) {
  const [bd, k, ev] = await Promise.all([
    safe(bigDatesBooked(today), { base: 0, dates: [], resv: [], covers: {} } as any),
    safe(kpis(today), {} as KpiIn),
    safe(everybody(), [] as any[]),
  ])
  return {
    asOf: new Date().toISOString(),
    bigDates: { base: bd.base, dates: (bd.dates as any[]).filter(d => d.pct != null).map(({ nights, ...d }) => ({ ...d, nights: nights.length })) },
    kpis: kpiTiles(k),
    everybody: ev,
  }
}
// The cache holds only the team-safe result (no dollars, no people); photo links are 6h and the cache is 10 min.
const cached = unstable_cache(async (day: string) => build(day), ['bulletin-extras-v1'], { revalidate: 600 })

export async function GET() {
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  try {
    return NextResponse.json({ ok: true, ...(await cached(etDay())) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
