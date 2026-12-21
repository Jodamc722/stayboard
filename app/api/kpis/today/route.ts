// GET /api/kpis/today — "How we're doing today" at the top of Today (Jon 2026-12-17, board 8).
// Read-only. Each number is gated on its own desk at view level: Messages for reply times and missed calls,
// Glitches for glitches closed. A number the person's role can't see comes back null (the strip hides it);
// a number with no data source shows "Not tracked yet" on the page. No guest names, numbers or text leave here,
// only counts. Rules: lib/today-cs-kpis.ts. Pillar: Absolute clarity.
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireUser } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { etStartMs } from '@/lib/bulletin-today'
import { rangeFor, glitchKpis } from '@/lib/board-kpis-rules'
import { waitsToday, missedToday, medianOf, type CsKpis, type CsMsg } from '@/lib/today-cs-kpis'
import { inboxWaiting } from '@/lib/inbox-data'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export async function GET() {
  const g = await requireUser()
  if (!g.ok) return g.res
  const lv = g.access.levels || {}
  const canMsg = atLeast(lv['messages'], 'view')
  const canGl = atLeast(lv['glitches'], 'view')
  const today = todayET()
  const t0 = etStartMs(today)
  const iso = (n: number) => new Date(n).toISOString()
  const db = supabaseAdmin()
  const out: CsKpis = { firstReplyMin: null, answered: null, missedReturned: null, glitchesClosed: null }
  try {
    const [msgs, texts, waiting, calls, gls] = await Promise.all([
      // 12 hours before midnight too, so a wait opened late last night isn't read as opened today
      canMsg ? db.from('guesty_messages').select('conversation_id,sender,is_automated,sent_at,module,sent_by:raw->>sentBy').gte('sent_at', iso(t0 - 12 * 3600_000)).in('sender', ['guest', 'host']).order('sent_at').limit(8000) : Promise.resolve({ data: null }),
      // Texts from booked guests count too: their numbers are the conversations matched to a booking.
      canMsg ? guestTexts(db, iso(t0 - 12 * 3600_000)) : Promise.resolve(null),
      // STILL WAITING = the Messages waiting tile's own list (today audit, Jon 2026-12-19: "it needs to be exact").
      canMsg ? inboxWaiting() : Promise.resolve(null),
      canMsg ? db.from('talkroute_calls').select('direction,result,call_at,external_number').gte('call_at', iso(t0)).limit(3000) : Promise.resolve({ data: null }),
      canGl ? db.from('glitches').select('created_at,closed_at,closed_at_estimated,status,history').or(`closed_at.gte.${iso(t0)},created_at.gte.${iso(t0)}`).limit(2000) : Promise.resolve({ data: null }),
    ])
    if (canMsg && msgs.data && waiting) {
      const w = waitsToday((msgs.data as CsMsg[]).concat(texts || []), t0)
      const med = medianOf(w.gapsMs)
      out.firstReplyMin = med == null ? null : Math.round(med / 60000)
      const stillWaiting = waiting.filter(r => Date.parse(r.awaitingSince) >= t0).length
      out.answered = { done: w.answered, total: w.answered + stillWaiting }
    }
    if (canMsg && calls.data) { const m = missedToday(calls.data as any[], t0); out.missedReturned = { done: m.returned, total: m.missed } }
    if (canGl && gls.data) {
      const k = Object.fromEntries(glitchKpis(gls.data as any[], rangeFor('today', today)).map(x => [x.key, x]))
      out.glitchesClosed = { n: Number(k.closed?.value || 0), avgHours: k.closeHrs?.value ?? null }
    }
    return NextResponse.json({ ok: true, today, kpis: out })
  } catch (e: any) {
    console.error('kpis/today', e)
    return NextResponse.json({ ok: false, error: 'Could not read the numbers.' }, { status: 500 })
  }
}

/** Texts with booked guests since `fromIso`, in the shape the reply rules read: incoming = the guest, outgoing = us. */
async function guestTexts(db: any, fromIso: string): Promise<CsMsg[]> {
  const { data: cs } = await db.from('talkroute_conversations').select('id').not('reservation_id', 'is', null).gte('last_message_at', fromIso).limit(1000)
  const ids = ((cs as any[]) || []).map(c => String(c.id))
  if (!ids.length) return []
  const { data: ts, error } = await db.from('talkroute_texts').select('conversation_id,direction,sent_at').in('conversation_id', ids).gte('sent_at', fromIso).order('sent_at').limit(3000)
  if (error) throw new Error(error.message)
  return ((ts as any[]) || []).filter(m => m.direction === 'incoming' || m.direction === 'outgoing')
    .map(m => ({ conversation_id: 'p:' + m.conversation_id, sender: m.direction === 'incoming' ? 'guest' : 'host', is_automated: false, sent_at: String(m.sent_at) }))
}
