// BULLETIN v3 (Jon 2026-12-21, approved mockup): GET ?range=7d|30d → the four "Needs someone now" counts, the six
// "This week vs last week" tiles, five-star count and the watch line. Counts only (no names, phones, codes or $), read by
// everyone who can open Today (same gate as /api/command/bulletin/today). Rules: lib/bulletin-v3-rules.ts.
// Reuses lib/board-kpis-rules (ranges, glitches, calls), lib/response-times awaitingSet, lib/bulletin-live notCalledBack.
// Reviews are bucketed by raw->>'createdAtGuesty' (when the guest wrote it), not our created_at.
import { NextRequest, NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { requireVrUser } from '@/lib/vr-gate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pageRows } from '@/lib/db-page'
import { GLITCH_DONE_IN } from '@/lib/glitch-count'
import { ratingToStars } from '@/lib/optimize-score'
import { awaitingSet } from '@/lib/response-times'
import { notCalledBack, type CallRow } from '@/lib/bulletin-live'
import { rangeFor, priorRange, glitchKpis, callKpis, reviewSkip } from '@/lib/board-kpis-rules'
import { alertsOf, waitingOverHour, claimsDue, glitchesOld, ratingOf, repliedPct, occupancyPct, kpisOf, watchOf } from '@/lib/bulletin-v3-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const DAY = 864e5
const etYmd = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(ms))

async function build(today: string, preset: '7d' | '30d') {
  const db: any = supabaseAdmin()
  const now = Date.now()
  const range = rangeFor(preset, today), prior = priorRange(range)
  const safe = <T,>(p: PromiseLike<T>, fb: T) => Promise.resolve(p).then(r => r, () => fb)
  // occupancy: unit-days in [from, to), Eastern days, never past today
  const dFrom = (r: { from: string; to: string }) => etYmd(Date.parse(r.from) + 6 * 3600e3)
  const dTo = (r: { from: string; to: string }) => etYmd(Math.min(Date.parse(r.to), now + DAY) - 6 * 3600e3)
  const occCount = (r: { from: string; to: string }, state: string) => safe(db.from('fact_unit_day').select('day', { count: 'exact', head: true }).eq('state', state).gte('day', dFrom(r)).lte('day', dTo(r)), { count: null } as any)
  const since = new Date(Date.parse(prior.from) - 400 * DAY).toISOString()

  const [waitR, callsR, claimsR, openR, glR, callR, revR, convR, oN, vN, poN, pvN] = await Promise.all([
    safe(awaitingSet({ db, now }), null as any),
    safe(db.from('talkroute_calls').select('id,direction,result,call_at,external_number').gte('call_at', new Date(now - DAY).toISOString()).order('call_at').limit(2000), { data: null } as any),
    safe(db.from('claims').select('due_on,deadline_on,submitted_on,decided_on,stage').is('deleted_at', null).is('submitted_on', null).is('decided_on', null).limit(2000), { data: null } as any),
    safe(db.from('glitches').select('created_at').not('status', 'in', GLITCH_DONE_IN).limit(2000), { data: null } as any),
    safe(pageRows<any>((a, b) => db.from('glitches').select('created_at,closed_at,closed_at_estimated,status').gte('created_at', since).order('created_at').range(a, b), 12), null as any),
    safe(pageRows<any>((a, b) => db.from('talkroute_calls').select('direction,result,call_at,external_number').gte('call_at', prior.from).lt('call_at', range.to).order('call_at').range(a, b), 12), null as any),
    safe(pageRows<any>((a, b) => db.from('guesty_reviews').select('rating,removed_at,exclude_reason,at:raw->>createdAtGuesty').gte('raw->>createdAtGuesty', prior.from).order('id').range(a, b), 12), null as any),
    safe(pageRows<any>((a, b) => db.from('conversation_response').select('last_guest_at,human_first_ms,awaiting,awaiting_since').gte('last_guest_at', prior.from).lt('last_guest_at', range.to).order('conversation_id').range(a, b), 12), null as any),
    occCount(range, 'occupied'), occCount(range, 'vacant'), occCount(prior, 'occupied'), occCount(prior, 'vacant'),
  ])

  // a failed read is "—", never 0 (an alert that can't be read must not look like "nothing waiting")
  const alerts = {
    waiting: waitR && !waitR.error ? waitingOverHour(waitR.rows, now) : null,
    missed: callsR?.data ? notCalledBack(callsR.data as CallRow[], {}, now).length : null,
    claims: claimsR?.data ? claimsDue(claimsR.data, today) : null,
    glitches: openR?.data ? glitchesOld(openR.data, now) : null,
  }
  const unread = Object.entries(alerts).filter(([, v]) => v == null).map(([k]) => k)

  const rv = ((revR?.rows || []) as any[]).filter(r => !reviewSkip(r)).map(r => ({ stars: ratingToStars(r.rating == null ? null : Number(r.rating)), at: r.at ? String(r.at) : null }))
  const rNow = ratingOf(rv, range), rPrior = ratingOf(rv, prior)
  const gk = glR ? glitchKpis(glR.rows, range) : null
  const gv = (k: string, p = false) => { const x = gk?.find(y => y.key === k); return x ? (p ? x.prior : x.value) ?? null : null }
  const ck = callR ? callKpis((callR.rows as any[]).map(c => ({ direction: c.direction, result: c.result, call_at: c.call_at, external_number: String(c.external_number || '') })), range, null, null) : null
  const ans = ck?.find(k => k.key === 'answered')
  // the counts under the % ("284 of 372 calls"): inbound calls in the range, and how many were answered
  const inb = callR ? (callR.rows as any[]).filter(c => String(c.direction).toLowerCase() === 'inbound' && Date.parse(c.call_at) >= Date.parse(range.from) && Date.parse(c.call_at) < Date.parse(range.to)) : []
  const inbAns = inb.filter(c => String(c.result || '').toLowerCase() === 'answered').length
  const conv = (convR?.rows || null) as any[] | null
  const days = (h: number | null) => (h == null ? null : Math.round((h / 24) * 10) / 10)
  const occ = (o: any, v: any) => (o?.count == null || v?.count == null ? null : occupancyPct({ occupied: o.count, vacant: v.count }))

  const kpis = kpisOf({
    rating: { now: revR ? rNow.avg : null, prior: revR ? rPrior.avg : null, n: rNow.n },
    replied: { now: conv ? repliedPct(conv, range, now) : null, prior: conv ? repliedPct(conv, prior, now) : null },
    answered: { now: ans?.value ?? null, prior: ans?.prior ?? null, n: inbAns, of: inb.length },
    glitch: gk ? { closed: gv('closed') ?? 0, opened: gv('opened') ?? 0, pClosed: gv('closed', true) ?? 0, pOpened: gv('opened', true) ?? 0 } : null,
    close: { now: days(gv('closeHrs')), prior: days(gv('closeHrs', true)) },
    occ: { now: occ(oN, vN), prior: occ(poN, pvN) },
  })
  const rangeWord = preset === '30d' ? 'in the last 30 days' : 'this week'
  return {
    asOf: new Date(now).toISOString(), range, prior, preset,
    alerts: alertsOf({ waiting: alerts.waiting ?? 0, missed: alerts.missed ?? 0, claims: alerts.claims ?? 0, glitches: alerts.glitches ?? 0 }),
    unread, kpis, five: revR ? rNow.five : null,
    watch: revR ? watchOf({ lowReviews: rNow.low }, rangeWord) : [],
  }
}

const cached = unstable_cache(async (day: string, preset: '7d' | '30d') => build(day, preset), ['bulletin-v3'], { revalidate: 120 })

export async function GET(req: NextRequest) {
  const gate = await requireVrUser()
  if (!gate.ok) return gate.res
  const preset = req.nextUrl.searchParams.get('range') === '30d' ? '30d' : '7d'
  try {
    return NextResponse.json({ ok: true, ...(await cached(etYmd(Date.now()), preset)) })
  } catch (e: any) {
    console.error('bulletin v3', e)
    return NextResponse.json({ ok: false, error: 'Could not read the bulletin numbers.' }, { status: 500 })
  }
}
