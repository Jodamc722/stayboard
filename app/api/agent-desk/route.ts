// THE AGENT DESK'S READS AND WRITES (owner only). GET lists every task; POST adds, moves, edits or
// deletes one. The agents write the same table directly. Fails open before migration 190:
// { ok: true, ready: false }.
// GET ?view=feed: the latest 300 activity events (migration 191, agent_desk_events), newest first. Fails
// open the same way before 191 ({ ok: true, ready: false, events: [] }). The Chief of Staff writes them.
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, requireOwnerRead } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { logLearning } from '@/lib/learning/log'
import { deskLearning } from '@/lib/learning/rules'
import { DESK_AGENT_KEYS, DESK_AREA_KEYS, isDeskState, isDeskPriority, isDeskReview } from '@/lib/agent-desk'

export const dynamic = 'force-dynamic'

const COLS = 'id,title,detail,agent,state,area,priority,reviewer,review_state,review_note,due,link,source,sort,created_at,updated_at,done_at'
const notReady = (e: any) => /agent_desk_tasks|does not exist|schema cache/i.test(String(e?.message || e || ''))
const clip = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n)
const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
const url = (v: unknown) => (typeof v === 'string' && /^https:\/\//.test(v) ? v.slice(0, 500) : null)

const EVENT_COLS = 'id,at,agent,kind,area,title,detail,link,task_id'
const eventsNotReady = (e: any) => /agent_desk_events|does not exist|schema cache/i.test(String(e?.message || e || ''))

export async function GET(req: NextRequest) {
  const g = await requireOwnerRead(); if (!g.ok) return g.res
  if (new URL(req.url).searchParams.get('view') === 'feed') {
    const { data, error } = await supabaseAdmin().from('agent_desk_events').select(EVENT_COLS).order('at', { ascending: false }).limit(300)
    if (error) return eventsNotReady(error) ? NextResponse.json({ ok: true, ready: false, events: [] }) : NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, ready: true, events: data || [] })
  }
  const { data, error } = await supabaseAdmin().from('agent_desk_tasks').select(COLS)
    .order('sort', { ascending: true }).order('created_at', { ascending: false }).limit(1000)
  if (error) return notReady(error) ? NextResponse.json({ ok: true, ready: false, tasks: [] }) : NextResponse.json({ ok: false, error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, ready: true, tasks: data || [] })
}

export async function POST(req: NextRequest) {
  const g = await requireAdmin('owner'); if (!g.ok) return g.res
  const b = await req.json().catch(() => ({} as any))
  const db = supabaseAdmin().from('agent_desk_tasks')
  const now = new Date().toISOString()
  const bad = (m: string) => NextResponse.json({ ok: false, error: m }, { status: 400 })

  if (b.action === 'add') {
    const title = clip(b.title, 300); if (!title) return bad('A task needs a title.')
    const agent = DESK_AGENT_KEYS.has(b.agent) ? b.agent : 'jon'
    const state = isDeskState(b.state) ? b.state : (agent === 'jon' ? 'needs' : 'next')
    const area = DESK_AREA_KEYS.has(b.area) ? b.area : 'other'
    const priority = isDeskPriority(b.priority) ? b.priority : 'week'
    const reviewer = DESK_AGENT_KEYS.has(b.reviewer) ? b.reviewer : null
    const { data, error } = await db.insert({ title, detail: clip(b.detail, 2000) || null, agent, state, area, priority, reviewer, review_state: reviewer ? 'pending' : null, due: day(b.due), link: url(b.link), source: 'jon', done_at: state === 'done' ? now : null }).select(COLS).single()
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, task: data })
  }

  const id = clip(b.id, 64); if (!id) return bad('Which task?')
  if (b.action === 'delete') {
    const { error } = await db.delete().eq('id', id)
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true })
  }
  if (b.action === 'update') {
    const patch: Record<string, any> = { updated_at: now }
    if (isDeskState(b.state)) { patch.state = b.state; patch.done_at = b.state === 'done' ? now : null }
    if (b.title !== undefined) { const t = clip(b.title, 300); if (!t) return bad('A task needs a title.'); patch.title = t }
    if (b.detail !== undefined) patch.detail = clip(b.detail, 2000) || null
    if (b.agent !== undefined && DESK_AGENT_KEYS.has(b.agent)) patch.agent = b.agent
    if (b.due !== undefined) patch.due = day(b.due)
    if (b.area !== undefined && DESK_AREA_KEYS.has(b.area)) patch.area = b.area
    if (b.priority !== undefined && isDeskPriority(b.priority)) patch.priority = b.priority
    if (b.reviewer !== undefined) { patch.reviewer = DESK_AGENT_KEYS.has(b.reviewer) ? b.reviewer : null; patch.review_state = patch.reviewer ? 'pending' : null; patch.review_note = null }
    if (b.review_state !== undefined && isDeskReview(b.review_state)) patch.review_state = b.review_state
    if (b.review_note !== undefined) patch.review_note = clip(b.review_note, 2000) || null
    // THE LEARNING LEDGER (Learning PR 1): what the task was before, so a review or a finish is logged once.
    const { data: before } = await supabaseAdmin().from('agent_desk_tasks').select('state,review_state,agent,detail,title').eq('id', id).maybeSingle()
    const { data, error } = await db.update(patch).eq('id', id).select(COLS).single()
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 })
    try {
      for (const ev of deskLearning(before as any, data as any)) {
        logLearning({ agent: String((data as any).agent || (before as any)?.agent || 'unknown'), feature: 'agent_desk', ref: id, action: ev.action,
          final: ev.final ?? null, outcome: ev.outcome ?? null, by: g.access.email || null,
          meta: { title: String((data as any).title || '').slice(0, 300), area: (data as any).area || null, reviewer: (data as any).reviewer || null } })
      }
    } catch { /* the ledger never fails the desk */ }
    return NextResponse.json({ ok: true, task: data })
  }
  return bad('Unknown action.')
}
