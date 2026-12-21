// GET /api/kpis/board?board=glitches|claims|reviews|calls&range=today|7d|30d|custom&from=YYYY-MM-DD&to=YYYY-MM-DD
// The KPI strip at the top of Glitches, Claims and Reviews (Jon 2026-12-17). Read-only; gated on the board's own
// feature at view level. Numbers come from lib/board-kpis-rules (stored data only; null = "Not tracked yet").
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireLevel } from '@/lib/access'
import { pageRows } from '@/lib/db-page'
import { rangeFor, priorRange, glitchKpis, claimKpis, reviewKpis, reviewSkip, callKpis, lostFoundKpis, type ReviewRow } from '@/lib/board-kpis-rules'
import { answerSeconds } from '@/lib/bulletin-live'
import { callLogRows, isCompleted } from '@/lib/call-desk'

export const dynamic = 'force-dynamic'
export const maxDuration = 30
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const BOARDS = ['glitches', 'claims', 'reviews', 'calls', 'lost_found'] as const
// The desk each board's numbers belong to (the gate). The Calls desk is the 'welcome-calls' feature.
const FEATURE: Record<string, string> = { calls: 'welcome-calls', lost_found: 'lost-found' }
const etYmd = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso))

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams
  const board = str(q.get('board')) as (typeof BOARDS)[number]
  if (BOARDS.indexOf(board) < 0) return NextResponse.json({ ok: false, error: 'unknown board' }, { status: 400 })
  const gate = await requireLevel(FEATURE[board] || board, 'view'); if (!gate.ok) return gate.res
  const preset = ['today', '7d', '30d', 'custom'].indexOf(str(q.get('range'))) >= 0 ? str(q.get('range')) : '7d'
  const range = rangeFor(preset, todayET(), { from: str(q.get('from')), to: str(q.get('to')) })
  const prior = priorRange(range)
  // Rows that can touch either period: anything created in the last 400 days or before (closed late) is read by its
  // own dates; a glitch or claim open for more than 400 days is ignored by the strip.
  const since = new Date(Math.min(Date.parse(prior.from), Date.now()) - 400 * 864e5).toISOString()
  try {
    const db = supabaseAdmin()
    if (board === 'glitches') {
      const { rows } = await pageRows<any>((a, b) => db.from('glitches').select('created_at,closed_at,closed_at_estimated,status,refund_approved,refund_approved_at,history').gte('created_at', since).order('created_at').range(a, b), 12)
      return NextResponse.json({ ok: true, board, range, prior, kpis: glitchKpis(rows, range) })
    }
    if (board === 'claims') {
      const { rows } = await pageRows<any>((a, b) => db.from('claims').select('id,stage,outcome,submitted_on,decided_on,paid_on,amount_paid,amount_sought').is('deleted_at', null).gte('created_at', since).order('created_at').range(a, b), 6)
      const ids = rows.map(r => r.id)
      const receipts: Record<string, number> = {}
      for (let i = 0; i < ids.length; i += 300) {
        const { data } = await db.from('claim_items').select('claim_id').in('claim_id', ids.slice(i, i + 300)).not('receipt_url', 'is', null)
        for (const it of (data || []) as any[]) receipts[it.claim_id] = (receipts[it.claim_id] || 0) + 1
      }
      return NextResponse.json({ ok: true, board, range, prior, kpis: claimKpis(rows.map(r => ({ ...r, receipts: receipts[r.id] || 0 })), range) })
    }
    if (board === 'calls') {
      const { rows } = await pageRows<any>((a, b) => db.from('talkroute_calls').select('id,direction,result,call_at,external_number,events').gte('call_at', prior.from).lt('call_at', new Date(Date.parse(range.to) + 3600e3).toISOString()).order('call_at').range(a, b), 12)
      const calls = rows.map(c => ({ direction: c.direction, result: c.result, call_at: c.call_at, external_number: str(c.external_number), answerSec: answerSeconds(Array.isArray(c.events) ? c.events : []) }))
      // welcome / after-stay calls due in the range (Eastern days, inclusive), from the durable log
      const from = etYmd(range.from), to = etYmd(new Date(Math.min(Date.parse(range.to), Date.now()) - 1).toISOString())
      const tally = async (kind: 'welcome' | 'post_checkout') => {
        const r = await callLogRows(db, from, to, kind)
        if (r.truncated) return null
        return { done: r.rows.filter((x: any) => isCompleted(x.outcome)).length, due: r.rows.length }
      }
      const [w, p] = await Promise.all([tally('welcome').catch(() => null), tally('post_checkout').catch(() => null)])
      return NextResponse.json({ ok: true, board, range, prior, kpis: callKpis(calls, range, w, p) })
    }
    if (board === 'lost_found') {
      // Every item (the table is small): "held over 30 days" needs the old open ones too. Counts and the shipping total only.
      const { rows } = await pageRows<any>((a, b) => db.from('lost_found_items').select('created_at,found_date,contacted_at,sent_at,status,resolved_at,paid_at,shipping_paid,shipping_cost').order('created_at').range(a, b), 12)
      return NextResponse.json({ ok: true, board, range, prior, kpis: lostFoundKpis(rows, range, new Date().toISOString()) })
    }
    const sinceRv = new Date(Math.min(Date.parse(prior.from), Date.now() - 31 * 864e5)).toISOString()
    const { rows } = await pageRows<any>((a, b) => db.from('guesty_reviews').select('channel,rating,has_reply,removed_at,exclude_reason,at:raw->>createdAtGuesty,replies:raw->reviewReplies')
      .gte('raw->>createdAtGuesty', sinceRv).order('id').range(a, b), 12)
    const rv: ReviewRow[] = rows.map(r => {
      const reps = Array.isArray(r.replies) ? r.replies : []
      const firstAt = reps.map((x: any) => str(x?.replyAt)).filter(Boolean).sort()[0] || null
      return { channel: str(r.channel) || null, rating: typeof r.rating === 'number' ? r.rating : r.rating == null ? null : Number(r.rating), at: str(r.at) || null, replyAt: firstAt, hasReply: !!r.has_reply || reps.length > 0, skip: reviewSkip(r) }
    })
    return NextResponse.json({ ok: true, board, range, prior, kpis: reviewKpis(rv, range, new Date().toISOString()) })
  } catch (e: any) {
    console.error('kpis/board', e)
    return NextResponse.json({ ok: false, error: 'Could not read the numbers.' }, { status: 500 })
  }
}
