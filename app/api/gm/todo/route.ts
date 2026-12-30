// /api/gm/todo — the GM desk To-do tab (lib/gm-todo.ts): the board's rows with their To-do fields.
// JON ONLY: requireAdmin('owner'), the owner's own login. Nothing here sends mail, Slack or texts.
//   GET                                          the rows (board items + section, area, repeat, subtasks, comments, rank)
//   GET ?key=<row key>                           one row's change history
//   POST {action:'set',  key, patch}             Jon's change: section, area, repeat, subtasks, or {comment}
//   POST {action:'add',  title, section}         a new task inside a section
//   POST {action:'done', key, members, title, due}  Done (the board's), and a repeating task comes back on its next date
//   POST {action:'undo', version}                put a change back
//   POST {action:'rank'}                         Eve orders the list now (rank and reason only; same AI lane and budget as the desk run)
//   POST {action:'undo_repeat', nextKey, members}  Undo of Done on a repeating row: the untouched next copy goes, the row opens
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { logAdmin } from '@/lib/activity'
import { readTodo, setTodo, addTask, doneTodo, undoTodo, todoVersions, eveRun, undoRepeat, TodoNotReady } from '@/lib/gm-todo'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const g = await requireAdmin('owner')
  if (!g.ok) return g.res
  try {
    const key = req.nextUrl.searchParams.get('key')
    if (key) return NextResponse.json({ ok: true, versions: await todoVersions(key) })
    return NextResponse.json({ ok: true, ...(await readTodo(g.access.email || '')) })
  } catch (e: any) {
    if (e instanceof TodoNotReady) return NextResponse.json({ ok: false, notReady: true, error: e.message }, { status: 503 })
    return NextResponse.json({ ok: false, error: 'The to-do list could not be read just now.' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const g = await requireAdmin('owner')
  if (!g.ok) return g.res
  const b = await req.json().catch(() => ({} as any))
  const email = g.access.email || ''
  const act = String(b?.action || '')
  try {
    let r: any
    if (act === 'set') r = await setTodo(b.key, b.patch, 'Jon')
    else if (act === 'add') r = await addTask(b.title, b.section, 'Jon')
    else if (act === 'undo') r = await undoTodo(b.version, 'Jon')
    else if (act === 'rank') r = await eveRun({ by: 'Jon', force: true })
    else if (act === 'undo_repeat') {
      const members = Array.isArray(b?.members) ? b.members.map((m: any) => ({ source: String(m?.source || ''), id: String(m?.id || '') })) : []
      r = await undoRepeat(email, b.nextKey, members)
    }
    else if (act === 'done') {
      const members = Array.isArray(b?.members) ? b.members.map((m: any) => ({ source: String(m?.source || ''), id: String(m?.id || '') })) : []
      r = await doneTodo(email, b.key, members, { title: String(b?.title || ''), due: typeof b?.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.due) ? b.due : null })
    } else return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status || 409 })
    await Promise.resolve(logAdmin({ email, area: 'gm-todo', action: act, target: String(b?.key || r.key || '').slice(0, 80) })).catch(() => {})
    return NextResponse.json(r)
  } catch (e: any) {
    if (e instanceof TodoNotReady) return NextResponse.json({ ok: false, notReady: true, error: e.message }, { status: 503 })
    return NextResponse.json({ ok: false, error: 'That did not save. Try again.' }, { status: 500 })
  }
}
