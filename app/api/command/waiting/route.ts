// GUESTS WAITING ON US, FOR TODAY (Today v2, Jon 2026-12-10). Two tiles: Messages waiting (Guesty threads and guest
// texts still owed a reply — lib/inbox-data inboxWaiting) and Missed calls (lib/today-waiting rules). Messages access
// only, the same bar as /inbox: guest names and numbers are read with the service role. Read-only.
// `today` on each is how many began since midnight ET — the same waits "How we're doing today" counts as still
// waiting / not called back (today audit, Jon 2026-12-19), so the two sections can be read against each other.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { inboxWaiting } from '@/lib/inbox-data'
import { missedCalls, lateCount, showNumber, MISSED_WINDOW_MS, type CallRow } from '@/lib/today-waiting'
import { etStartMs } from '@/lib/bulletin-today'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

export type WaitingMsg = { key: string; href: string; since: string; awaitingSince: string; name: string; unit: string; channel: string }
export type WaitingCall = { number: string; display: string; at: string; name: string; unit: string; reservationId: string; tries: number; voicemail: boolean; href: string }
export type DayWaiting = { ok: boolean; now: string; todayStart: string; messages: { n: number; late: number; today: number; rows: WaitingMsg[]; error?: string }; missed: { n: number; today: number; rows: WaitingCall[]; error?: string } }

export async function GET() {
  const g = await requireLevel('messages', 'view'); if (!g.ok) return g.res
  const sb = supabaseAdmin(), now = Date.now()
  const [threads, calls] = await Promise.all([
    inboxWaiting().then(rows => ({ rows, error: '' }), (e: any) => ({ rows: [] as Awaited<ReturnType<typeof inboxWaiting>>, error: String(e?.message || e).slice(0, 200) })),
    sb.from('talkroute_calls').select('id,direction,result,call_at,external_number,external_name,reservation_id,voicemail')
      .gte('call_at', new Date(now - MISSED_WINDOW_MS).toISOString()).order('call_at', { ascending: false }).limit(2000)
      .then((r: any) => ({ rows: (r.data || []) as CallRow[], error: r.error ? String(r.error.message).slice(0, 200) : '' })),
  ])
  const missed = missedCalls(calls.rows, now)
  // Names and units: the reservation's guest and listing nickname.
  const resIds = Array.from(new Set([...threads.rows.map(t => t.reservationId), ...missed.map(m => m.reservationId)].filter(Boolean))).slice(0, 300)
  const { data: res } = resIds.length ? await sb.from('guesty_reservations').select('id,guest_name,listing_id').in('id', resIds) : { data: [] as any[] }
  const resOf = new Map<string, any>(((res || []) as any[]).map(r => [String(r.id), r]))
  const lisIds = Array.from(new Set([...threads.rows.map(t => t.listingId), ...((res || []) as any[]).map(r => String(r.listing_id || ''))].filter(Boolean))).slice(0, 300)
  const { data: lis } = lisIds.length ? await sb.from('guesty_listings').select('id,nickname,title').in('id', lisIds) : { data: [] as any[] }
  const unitOf = new Map<string, string>(((lis || []) as any[]).map(l => [String(l.id), String(l.nickname || l.title || '')]))
  const unitFor = (listingId: string, reservationId: string) => unitOf.get(listingId || String(resOf.get(reservationId)?.listing_id || '')) || ''
  const first = (n: string) => String(n || '').trim().split(/\s+/)[0] || ''

  const messages: WaitingMsg[] = threads.rows.map(t => ({ key: t.key, href: t.href, since: t.since, awaitingSince: t.awaitingSince, channel: t.channel, unit: unitFor(t.listingId, t.reservationId),
    name: first(t.name || resOf.get(t.reservationId)?.guest_name || '') || 'Guest' }))
  const missedRows: WaitingCall[] = missed.map(m => ({ number: m.number, display: showNumber(m.number), at: m.at, tries: m.tries, voicemail: m.voicemail, reservationId: m.reservationId,
    unit: unitFor('', m.reservationId), name: first(resOf.get(m.reservationId)?.guest_name || m.name || ''), href: '/inbox/phone/' + m.number }))
  const t0 = etStartMs(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(now)))
  const fromToday = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) && t >= t0 }
  const out: DayWaiting = {
    ok: true, now: new Date(now).toISOString(), todayStart: new Date(t0).toISOString(),
    // "Past 1 hour" runs from when the wait began, not from the guest's latest follow-up.
    messages: { n: messages.length, late: lateCount(messages.map(m => m.awaitingSince), now), today: messages.filter(m => fromToday(m.awaitingSince)).length, rows: messages.slice(0, 60), ...(threads.error ? { error: threads.error } : {}) },
    missed: { n: missedRows.length, today: missedRows.filter(m => fromToday(m.at)).length, rows: missedRows.slice(0, 60), ...(calls.error ? { error: calls.error } : {}) },
  }
  return NextResponse.json(out)
}
