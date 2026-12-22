// THE BULLETIN'S DAY (revamp, Jon approved 2026-12-09). One read for the Today band, the pop-up board and
// /bulletin/tv: the band's three numbers and rotating lines, today by building, the week's wins, who guests
// named, guest love, at most three team-level "needs a hand" items, and people (new hires, opt-in birthdays,
// tip of the day). Leader posts still come from /api/command/bulletin. Rules: lib/bulletin-today.ts.
//
// Data rules (Data agent, 2026-12-10): no $ anywhere; no 7-day average rating (reviews lag up to 14 days),
// 5★ counts and a 30-day average instead; deleted Breezeway tasks never count; maintenance closed in under
// 2 minutes is not a win. Freshness comes from the sync logs (automation_runs, guesty_sync_status), never
// from row synced_at.
import { GLITCH_DONE_IN } from '@/lib/glitch-count'
import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { requireVrUser } from '@/lib/vr-gate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { etDay } from '@/lib/bulletin'
import { kindOfTask } from '@/lib/labor-econ'
import { pageRows } from '@/lib/db-page'
import { ratingToStars } from '@/lib/optimize-score'
import { DOC_BUCKET } from '@/lib/team-portal'
import { cleanText } from '@/lib/api-v1-text'
import { noCodes } from '@/lib/briefs/field-recap'
import { reviewBoard, buildingWord, type ReviewIn } from '@/lib/bulletin-saver'
import { photoOff } from '@/lib/team-portal'
import {
  type TaskRow, type UnitDay, cleansToday, byBuilding, winsOf, firstNameIndex, namedIn, topCleaners, cleanQuote, guestFirst,
  needsAHand, newHires, birthdaysSoon, birthdaysMonth, tipFor, freshness, isDone, isDeleted, reviewsLive, answeredToday, etStartMs,
} from '@/lib/bulletin-today'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const DAY = 86400000
const iso = (ms: number) => new Date(ms).toISOString()
const task = (t: any): TaskRow => ({
  id: String(t.id), kind: kindOfTask(t) as TaskRow['kind'], status: t.status, listing: t.reference_property_id ? String(t.reference_property_id) : null,
  started_at: t.started_at, finished_at: t.finished_at, total_minutes: t.total_minutes,
  assignees: Array.isArray(t.assignees) ? t.assignees : [],
})
// maintenance by department too: kindOfTask reads the name first, and a "Repair …" in maintenance is a repair
const kindFix = (t: any, r: TaskRow): TaskRow => (r.kind === 'other' && /maint/i.test(String(t.type_department || ''))) ? { ...r, kind: 'maintenance' } : r

async function build(today: string) {
  const sb: any = supabaseAdmin()
  const now = Date.now()
  const d7 = iso(now - 7 * DAY), d14 = iso(now - 14 * DAY), d21 = iso(now - 21 * DAY), d30 = iso(now - 30 * DAY)
  const safe = <T,>(p: PromiseLike<T>, fb: T) => Promise.resolve(p).then(r => r, () => fb)
  const t0 = etStartMs(today)
  const [unitsR, todayR, weekR, openR, fixedR, revR, staffR, peopleR, runsR, gssR, convR, newestR, revGR] = await Promise.all([
    safe(sb.from('fact_unit_day').select('listing_id,building_id,is_arrival,is_departure').eq('day', today).limit(2000), { data: [] }),
    safe(sb.from('breezeway_tasks_sync').select('id,reference_property_id,name,type_department,status,started_at,finished_at,total_minutes,assignees').eq('scheduled_date', today).limit(1000), { data: [] }),
    safe(pageRows<any>((a, b) => sb.from('breezeway_tasks_sync').select('id,name,type_department,status,started_at,finished_at,total_minutes,assignees').gte('finished_at', d14).order('id').range(a, b), 8), { rows: [] } as any),
    safe(sb.from('glitches').select('id,unit,created_at').not('status', 'in', GLITCH_DONE_IN).limit(500), { data: [] }),   // same open count as Today and the board (lib/glitch-count)
    safe(sb.from('glitches').select('closed_at,closed_at_estimated').gte('closed_at', d14).limit(2000), { data: [] }),
    safe(sb.from('guesty_reviews').select('id,listing_id,rating,content,channel,guest_name,created_at').eq('excluded_from_score', false).is('removed_at', null).gte('created_at', d30).order('created_at', { ascending: false }).limit(3000), { data: [] }),
    safe(sb.from('staff').select('name,agency,active'), { data: [] }),
    safe(sb.from('training_people').select('name,hired_on,birthday,active,photo_path,about'), { data: [] }),
    safe(sb.from('automation_runs').select('name,ran_at').in('name', ['breezeway-tasks', 'sync-reviews']).eq('ok', true).gte('ran_at', iso(now - 2 * DAY)).order('ran_at', { ascending: false }).limit(40), { data: [] }),
    safe(sb.from('guesty_sync_status').select('entity,last_sync_at').in('entity', ['reservations', 'reviews']), { data: [] }),
    safe(sb.from('conversation_response').select('last_guest_at,last_host_at,last_responder,awaiting').gte('last_guest_at', iso(t0)).limit(3000), { data: [] }),
    safe(sb.from('guesty_reviews').select('created_at').order('created_at', { ascending: false }).limit(1), { data: [] }),
    // v2 reviews scene: bucketed by the date Guesty says the review was written (raw.createdAtGuesty), not created_at
    safe(pageRows<any>((a, b) => sb.from('guesty_reviews').select('id,listing_id,rating,content,guest_name,cg:raw->>createdAtGuesty').eq('excluded_from_score', false).is('removed_at', null).gte('raw->>createdAtGuesty', d30).order('id').range(a, b), 4), { rows: [] } as any),
  ])

  const units: UnitDay[] = ((unitsR.data || []) as any[]).map(u => ({ listing: String(u.listing_id), building: String(u.building_id || 'unassigned'), arrival: !!u.is_arrival, departure: !!u.is_departure }))
  const todayTasks = ((todayR.data || []) as any[]).map(t => kindFix(t, task(t)))
  const weekRows = ((weekR?.rows || []) as any[]).map(t => kindFix(t, task(t)))
  const inWeek = (t: TaskRow) => !!t.finished_at && Date.parse(t.finished_at) >= now - 7 * DAY
  const thisWeek = weekRows.filter(inWeek), lastWeek = weekRows.filter(t => !inWeek(t))

  // reviews: 5★ counts this week vs last, 30-day average, quotes
  const reviews = ((revR.data || []) as any[]).map(r => ({ ...r, stars: ratingToStars(Number(r.rating)) })).filter(r => r.stars != null)
  const five = reviews.filter(r => r.stars >= 4.8)
  const at = (r: any) => Date.parse(r.created_at)
  const fiveNow = five.filter(r => at(r) >= now - 7 * DAY).length
  const fivePrev = five.filter(r => at(r) < now - 7 * DAY && at(r) >= now - 14 * DAY).length
  // REVIEWS ARE GATED (Data, 2026-12-10): Guesty stopped delivering them mid-Nov. No review number shows
  // unless the newest review is under 3 days old; the chip says "Reviews paused since …" instead.
  const newestReview: string | null = ((newestR.data || []) as any[])[0]?.created_at || null
  const live = reviewsLive(newestReview, now)
  const avg30 = live && reviews.length >= 5 ? Math.round(100 * reviews.reduce((a, r) => a + r.stars, 0) / reviews.length) / 100 : null

  // unit names for quotes, arrivals, issues
  const lids = Array.from(new Set([...five.filter(r => at(r) >= Date.parse(d21)).map(r => String(r.listing_id)), ...units.filter(u => u.arrival).map(u => u.listing)])).slice(0, 400)
  const unitName: Record<string, string> = {}
  if (lids.length) {
    const { data } = await safe(sb.from('guesty_listings').select('id,nickname,title').in('id', lids), { data: [] } as any)
    for (const l of (data || []) as any[]) unitName[String(l.id)] = String(l.nickname || l.title || '').slice(0, 40)
  }

  const staff = ((staffR.data || []) as any[]).filter(s => s.active !== false)
  const idx = firstNameIndex(staff)
  const fresh21 = five.filter(r => at(r) >= Date.parse(d21) && String(r.content || '').trim().length >= 30)
  const named: { who: string; unit: string; quote: string; guest: string }[] = []
  const love: { id: string; quote: string; guest: string; unit: string; channel: string; date: string }[] = []
  for (const r of fresh21) {
    // Security (12-10): the house scrubber too, which catches "door 4821"-style codes cleanQuote misses.
    const wall = (txt: string, max?: number) => String(cleanText(cleanQuote(txt, max)) || '')
    const q = wall(r.content)
    if (!q) continue
    const unit = unitName[String(r.listing_id)] || 'a Stay home'
    if (love.length < 12) love.push({ id: String(r.id), quote: q, guest: guestFirst(r.guest_name), unit, channel: String(r.channel || '').replace(/\b\w/g, c => c.toUpperCase()), date: String(r.created_at).slice(0, 10) })
    for (const c of namedIn(String(r.content || ''), idx)) if (named.length < 8 && !named.some(n => n.who === c.who && n.unit === unit)) named.push({ who: c.who, unit, quote: wall(r.content, 140), guest: guestFirst(r.guest_name) })
  }

  // v2 reviews scene (spec PR A item 4): 30-day average by Guesty's own date, buildings with 8+ reviews, one fresh 5★ quote.
  // Gated like every review number: nothing shows unless the newest review (by Guesty's date) is under 3 days old.
  const revG = ((revGR?.rows || []) as any[]).map(r => ({ ...r, stars: ratingToStars(Number(r.rating)), atMs: Date.parse(String(r.cg || '')) })).filter(r => r.stars != null && Number.isFinite(r.atMs))
  const newestG = revG.reduce((m, r) => Math.max(m, r.atMs), 0)
  let reviewScene: null | { avg: number; n: number; buildings: { name: string; avg: number; n: number }[]; quote: { text: string; guest: string; building: string } | null } = null
  if (newestG && reviewsLive(new Date(newestG).toISOString(), now)) {
    const ids = Array.from(new Set(revG.map(r => String(r.listing_id)))).slice(0, 600)
    const bld: Record<string, string> = {}
    for (let k = 0; k < ids.length; k += 200) {
      const { data } = await safe(sb.from('guesty_listings').select('id,building').in('id', ids.slice(k, k + 200)), { data: [] } as any)
      for (const l of (data || []) as any[]) bld[String(l.id)] = buildingWord(l.building)
    }
    const board = reviewBoard(revG.map((r): ReviewIn => ({ stars: r.stars, at: r.atMs, building: bld[String(r.listing_id)] || '' })), now)
    if (board) {
      const fresh = revG.filter(r => r.stars >= 4.8 && r.atMs >= now - 14 * DAY && String(r.content || '').trim().length >= 30).sort((a, b) => b.atMs - a.atMs)
      let quote: { text: string; guest: string; building: string } | null = null
      for (const r of fresh) {
        // Vic 12-11: the TV is the widest audience, so the door-code mask too (same as crewClean).
        const text = noCodes(String(cleanText(cleanQuote(r.content, 220)) || ''))
        if (text) { quote = { text, guest: guestFirst(r.guest_name), building: bld[String(r.listing_id)] || '' }; break }
      }
      reviewScene = { ...board, quote }
    }
  }

  // glitches
  const open = (openR.data || []) as any[]
  const fixed = ((fixedR.data || []) as any[]).filter(g => g.closed_at && !g.closed_at_estimated)
  const fixedNow = fixed.filter(g => Date.parse(g.closed_at) >= now - 7 * DAY).length
  const fixedPrev = fixed.length - fixedNow

  // needs a hand: arrivals today whose clean today isn't finished, inspections left, oldest open issue
  const arriving = new Set(units.filter(u => u.arrival).map(u => u.listing))
  const notClean: { unit: string }[] = []
  for (const t of todayTasks) if (t.kind === 'clean' && t.listing && arriving.has(t.listing) && !isDeleted(t) && !isDone(t) && !notClean.some(n => n.unit === (unitName[t.listing!] || t.listing))) notClean.push({ unit: unitName[t.listing] || 'A unit' })
  const inspectionsLeft = todayTasks.filter(t => t.kind === 'inspection' && !isDeleted(t) && !isDone(t)).length
  const oldIssues = open.filter(g => g.created_at).map(g => ({ unit: String(g.unit || 'A unit').slice(0, 40), days: Math.floor((now - Date.parse(g.created_at)) / DAY) }))

  // people: new hires, opt-in birthdays, photos
  const people = ((peopleR.data || []) as any[]).filter(p => p.name)
  const hires = newHires(people, today, 14)
  const bdays = birthdaysSoon(people, today, 6)
  const bdaysMonth = birthdaysMonth(people, today)
  const photoPaths: Record<string, string> = {}
  for (const p of people) if (p.photo_path && p.active !== false && !photoOff(p.about)) photoPaths[String(p.name).trim().toLowerCase()] = String(p.photo_path)

  // freshness from the sync logs
  const runs = (runsR.data || []) as any[]
  const lastRun = (n: string) => runs.find(r => r.name === n)?.ran_at || null
  const gss = (gssR.data || []) as any[]
  const lastSync = (e: string) => gss.find(r => r.entity === e)?.last_sync_at || null
  const sources = [{ source: 'Breezeway', at: lastRun('breezeway-tasks') }, { source: 'Reservations', at: lastSync('reservations') }, { source: 'Reviews', at: lastRun('sync-reviews') || lastSync('reviews') }]

  const cleans = cleansToday(todayTasks)
  return {
    today, asOf: new Date().toISOString(),
    band: { cleans, issuesOpen: open.length, answered: answeredToday((convR.data || []) as any[], t0), five: live ? { now: fiveNow, prev: fivePrev } : null },
    fresh: { ...freshness(sources.slice(0, 2)), sources, reviewsPausedSince: live ? null : (newestReview ? String(newestReview).slice(0, 10) : 'unknown') },
    buildings: byBuilding(units, todayTasks),
    wins: winsOf({ fiveNow: live ? fiveNow : null, fivePrev: live ? fivePrev : null, cleansNow: thisWeek, cleansPrev: lastWeek, fixedNow, fixedPrev, maintNow: thisWeek, maintPrev: lastWeek }),
    avg30, reviews30: live ? reviews.length : 0, reviewsLive: live,
    named, top: topCleaners(thisWeek, staff, 3),
    love,
    needs: needsAHand({ arrivalsNotClean: notClean, inspectionsLeft, oldIssues }),
    hires, birthdays: bdays, birthdaysMonth: bdaysMonth, reviewScene, tip: tipFor(today), photoPaths,
  }
}

const STALE_MS = 15 * 60_000
const cached = unstable_cache(async (day: string) => build(day), ['bulletin-today-v2'], { revalidate: 300 })

// photos are signed per request (6h links), outside the shared cache
async function sign(paths: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  if (!paths.length) return out
  try {
    const { data } = await (supabaseAdmin() as any).storage.from(DOC_BUCKET).createSignedUrls(paths, 6 * 3600)
    for (const s of (data || []) as any[]) if (s?.path && s?.signedUrl) out[s.path] = s.signedUrl
  } catch { /* initials show */ }
  return out
}

export async function GET() {
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  try {
    const c = await cached(etDay())
    const { photoPaths, ...rest } = c as any
    const signed = await sign(Object.values(photoPaths as Record<string, string>).slice(0, 80))
    const photos: Record<string, string> = {}
    for (const [name, p] of Object.entries(photoPaths as Record<string, string>)) if (signed[p]) photos[name] = signed[p]
    const stale = Date.now() - Date.parse(c.asOf) > STALE_MS
    return NextResponse.json({ ok: true, ...rest, photos, ...(stale ? { stale: true } : {}) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 200) }, { status: 500 })
  }
}
