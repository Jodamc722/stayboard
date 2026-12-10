// GUESTS WAITING ON US, FOR TODAY (Today v2, Jon 2026-12-10). Two tiles: Messages waiting (Guesty + Talkroute text
// threads still owed a reply, the inbox's own set) and Missed calls (lib/today-waiting rules). Messages access only,
// the same bar as /inbox: guest names and numbers are read with the service role. Read-only.
import { NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { inboxWaiting } from '@/lib/inbox-data'
import { missedCalls, lateCount, showNumber, MISSED_WINDOW_MS, type CallRow } from '@/lib/today-waiting'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

export type WaitingMsg = { key: string; href: string; since: string; name: string; unit: string; channel: string }
export type WaitingCall = { number: string; display: string; at: string; name: string; unit: string; reservationId: string; tries: number; voicemail: boolean; href: string }
export type DayWaiting = { ok: boolean; now: string; messages: { n: number; late: number; rows: WaitingMsg[]; error?: string }; missed: { n: number; rows: WaitingCall[]; error?: string } }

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

  const messages: WaitingMsg[] = threads.rows.map(t => ({ key: t.key, href: t.href, since: t.since, channel: t.channel, unit: unitFor(t.listingId, t.reservationId),
    name: first(t.name || resOf.get(t.reservationId)?.guest_name || '') || 'Guest' }))
  const missedRows: WaitingCall[] = missed.map(m => ({ number: m.number, display: showNumber(m.number), at: m.at, tries: m.tries, voicemail: m.voicemail, reservationId: m.reservationId,
    unit: unitFor('', m.reservationId), name: first(resOf.get(m.reservationId)?.guest_name || m.name || ''), href: '/inbox/phone/' + m.number }))
  const out: DayWaiting = {
    ok: true, now: new Date(now).toISOString(),
    messages: { n: messages.length, late: lateCount(messages.map(m => m.since), now), rows: messages.slice(0, 60), ...(threads.error ? { error: threads.error } : {}) },
    missed: { n: missedRows.length, rows: missedRows.slice(0, 60), ...(calls.error ? { error: calls.error } : {}) },
  }
  return NextResponse.json(out)
}
