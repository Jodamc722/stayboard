// STAFF QUESTIONS ON TASKS (lib/task-questions). The page /task-questions reads and acts through here.
//   GET                                          → open and drafted questions, recent answers, pending completions
//   POST { op: 'draft', id, answer }             → save a draft answer (nothing posted)
//   POST { op: 'approve', id, answer? }          → post the answer to the Breezeway task as the approver, mark answered
//   POST { op: 'dismiss', id }                   → not a question for us
//   POST { op: 'prepare', taskId, note? }        → a draft completion (nothing completed)
//   POST { op: 'confirm', id } · { op: 'reject', id } → a person decides a draft completion
// Reading needs the Scheduler at view; anything that posts or completes in Breezeway needs it at edit.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getSetting } from '@/lib/app-settings'
import { matchBreezewayPerson } from '@/lib/breezeway'
import { approveAnswer, confirmCompletion, answerHasCode, CODE_REFUSAL } from '@/lib/task-questions'

export const dynamic = 'force-dynamic'

/** The approver's Breezeway person (Breezeway needs one on a comment): the saved map, their name, or the pinned person. */
async function personFor(email: string): Promise<{ id: number | null; own: boolean }> {
  const saved = await getSetting<Record<string, any>>('breezeway_person_by_email', {}).catch(() => ({} as Record<string, any>))
  const fromMap = Number((saved || {})[email])
  if (Number.isFinite(fromMap) && fromMap > 0) return { id: fromMap, own: true }
  const hit = await matchBreezewayPerson(email).catch(() => null)
  if (hit) return { id: hit, own: true }
  const pinned = Number(String(await getSetting<any>('breezeway_comment_person_id', '').catch(() => '')).replace(/"/g, ''))
  return { id: Number.isFinite(pinned) && pinned > 0 ? pinned : null, own: false }
}

export async function GET() {
  const g = await requireLevel('task-questions', 'view'); if (!g.ok) return g.res
  const db = supabaseAdmin()
  const [open, done, comp] = await Promise.all([
    db.from('task_questions').select('*').in('status', ['open', 'drafted']).order('asked_at', { ascending: false }).limit(200),
    db.from('task_questions').select('*').in('status', ['answered', 'dismissed']).order('created_at', { ascending: false }).limit(30),
    db.from('task_completion_drafts').select('*').eq('state', 'pending').order('prepared_at', { ascending: false }).limit(100),
  ])
  if (open.error) return NextResponse.json({ ok: false, error: /does not exist/i.test(open.error.message) ? 'The task_questions table is not set up yet (migration 196).' : open.error.message })
  return NextResponse.json({ ok: true, open: open.data || [], recent: done.data || [], completions: comp.data || [] })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({} as any))
  const op = String(b?.op || '')
  // every change needs the Scheduler at edit; approve and confirm also write to Breezeway
  const g = await requireLevel('task-questions', 'edit'); if (!g.ok) return g.res
  const by = String(g.access.email || '').toLowerCase()
  const db = supabaseAdmin()
  const id = Number(b?.id)
  const now = new Date().toISOString()
  try {
    if (op === 'draft') {
      const answer = String(b?.answer || '').trim().slice(0, 2000)
      if (!answer) return NextResponse.json({ ok: false, error: 'Write the answer first.' })
      if (answerHasCode(answer)) return NextResponse.json({ ok: false, error: CODE_REFUSAL })
      const { error } = await db.from('task_questions').update({ draft_answer: answer, status: 'drafted', drafted_by: by, drafted_at: now }).eq('id', id).neq('status', 'answered')
      return NextResponse.json(error ? { ok: false, error: error.message } : { ok: true })
    }
    if (op === 'approve') { const p = await personFor(by); return NextResponse.json(await approveAnswer(id, String(b?.answer || ''), by, p.id, p.own)) }
    if (op === 'dismiss') { const { error } = await db.from('task_questions').update({ status: 'dismissed', approved_by: by, approved_at: now }).eq('id', id).neq('status', 'answered'); return NextResponse.json(error ? { ok: false, error: error.message } : { ok: true }) }
    if (op === 'prepare') {
      const taskId = String(b?.taskId || '').trim()
      if (!/^\d+$/.test(taskId)) return NextResponse.json({ ok: false, error: 'A Breezeway task id is needed.' })
      const { data: t } = await db.from('breezeway_tasks_sync').select('name,reference_property_id').eq('id', taskId).maybeSingle()
      const { error } = await db.from('task_completion_drafts').insert({ task_id: taskId, task_name: (t as any)?.name || null, note: String(b?.note || '').slice(0, 1000) || null, prepared_by: by })
      return NextResponse.json(error ? { ok: false, error: /duplicate|unique/i.test(error.message) ? 'A completion is already waiting for this task.' : error.message } : { ok: true })
    }
    if (op === 'confirm') return NextResponse.json(await confirmCompletion(id, by))
    if (op === 'reject') { const { error } = await db.from('task_completion_drafts').update({ state: 'rejected', decided_by: by, decided_at: now }).eq('id', id).eq('state', 'pending'); return NextResponse.json(error ? { ok: false, error: error.message } : { ok: true }) }
    return NextResponse.json({ ok: false, error: 'Unknown op.' }, { status: 400 })
  } catch (e: any) { return NextResponse.json({ ok: false, error: String(e?.message || e).slice(0, 300) }, { status: 500 }) }
}
