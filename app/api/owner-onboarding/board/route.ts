// THE ONBOARDING PAGE'S HOMES (lib/onboard-board). `row` is an opaque handle; the onboarding code never leaves the server.
//   GET                                                  → { rows, tasks, syncedAt }; tasks is null without Owner notes access
//   POST  { row, step, state, note? }                    → mark one step; state null clears the mark. { closed } = to-dos that only repeated it
//   POST  { row, way: { text, who, follow } }              → what's in the way of a home; empty text clears it
//   POST  { row, task: { title, assignee, due_date } }   → add a task to a home
//   PATCH { task: id, done?, assignee?, due_date? }       → tick a task off, reopen it, or change who has it and when
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel } from '@/lib/access'
import { atLeast } from '@/lib/features'
import { readBoard, setMark, addTask, changeTask, setWay } from '@/lib/onboard-board'
import { cleanDay, isMark, isStep } from '@/lib/onboard-board-rules'

export const dynamic = 'force-dynamic'
const send = (r: { ok: boolean; error?: string }) => NextResponse.json(r, { status: r.ok ? 200 : 400 })
const broke = (e: any) => { console.error('[onboard-board]', e?.message || e); return NextResponse.json({ ok: false, error: 'The board could not be read or saved. Try again.' }, { status: 500 }) }

export async function GET() {
  const g = await requireLevel('owner-onboarding', 'view'); if (!g.ok) return g.res
  try { return NextResponse.json({ ok: true, ...(await readBoard(atLeast(g.access.levels['owner-notes'], 'view'))) }) } catch (e) { return broke(e) }
}

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}))
  const g = await requireLevel(b?.task ? 'owner-notes' : 'owner-onboarding', 'edit'); if (!g.ok) return g.res
  if (b?.task) { const v = await requireLevel('owner-onboarding', 'view'); if (!v.ok) return v.res }   // only on homes they can see
  const row = String(b?.row || ''), by = g.access.email || null
  try {
    if (b?.task) {
      const title = String(b.task.title || '').trim().slice(0, 300), due = cleanDay(b.task.due_date) || null
      if (!title) return send({ ok: false, error: 'Say what needs doing.' })
      return send(await addTask({ row, title, assignee: String(b.task.assignee || '').trim().slice(0, 120), due, by }))
    }
    if (b?.way) return send(await setWay(row, { text: String(b.way.text || ''), who: String(b.way.who || ''), follow: String(b.way.follow || '') }, by || 'the team'))
    if (!isStep(b?.step) || !(b.state === null || isMark(b.state))) return send({ ok: false, error: 'Unknown step or state.' })
    return send(await setMark({ row, step: b.step, state: b.state, note: String(b.note || '').trim().slice(0, 300), by: by || 'the team', tasks: atLeast(g.access.levels['owner-notes'], 'edit') }))
  } catch (e) { return broke(e) }
}

export async function PATCH(req: NextRequest) {
  const g = await requireLevel('owner-notes', 'edit'); if (!g.ok) return g.res
  const b: any = await req.json().catch(() => ({}))
  const id = String(b?.task || '')
  const p = { ...(typeof b.done === 'boolean' ? { done: b.done } : {}), ...('assignee' in b ? { assignee: String(b.assignee || '').trim().slice(0, 120) } : {}), ...('due_date' in b ? { due: cleanDay(b.due_date) || null } : {}) }
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Object.keys(p).length) return send({ ok: false, error: 'Unknown task.' })
  try { return send(await changeTask(id, p, g.access.email || null)) } catch (e) { return broke(e) }
}
