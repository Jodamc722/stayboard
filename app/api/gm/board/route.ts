// /api/gm/board — Jon's one board (lib/gm-board.ts): his email desk, his own board cards and the agents' asks as one list.
// JON ONLY: requireAdmin('owner'), the owner's own login. Nothing here sends mail, Slack or texts.
//   GET                                         the merged items, the email strip counts, the desk state, the agent list
//   POST {action:'done',  members}              closes every member (desk on the desk only, card, agent ask)
//   POST {action:'reopen', members}             Undo of Done: every member opens again
//   POST {action:'due',   members, day}         a new due date on every member ('' clears it)
//   POST {action:'owner', members, owner}       Jon or an agent (agent asks and desk items)
//   POST {action:'reply', members, text}        Jon's reply to the agent (through the card when there is one)
//   POST {action:'merge'|'split', a, b}         "Same as" two items, or take that off
//   POST {action:'use_fresh', members}          the new draft (for their newest reply) replaces Jon's earlier one
import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/access'
import { logAdmin } from '@/lib/activity'
import { readBoard, reopenItem, doneItem, dueItem, ownerItem, replyItem, mergeItems, freshItem } from '@/lib/gm-board'
import { lockTodo } from '@/lib/gm-todo'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET() {
  const g = await requireAdmin('owner')
  if (!g.ok) return g.res
  try {
    return NextResponse.json({ ok: true, ...(await readBoard(g.access.email || '')) })
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || 'The board could not be read.').slice(0, 200) }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const g = await requireAdmin('owner')
  if (!g.ok) return g.res
  const body = await req.json().catch(() => ({} as any))
  const members = Array.isArray(body?.members) ? body.members.map((m: any) => ({ source: String(m?.source || ''), id: String(m?.id || '') })) : []
  const email = g.access.email || ''
  let r: { ok: true } | { ok: false; error: string; status?: number }
  switch (body?.action) {
    case 'done': r = await doneItem(email, members); break
    case 'reopen': r = await reopenItem(email, members); break
    case 'due': r = await dueItem(email, members, body.day); break
    case 'owner': r = await ownerItem(email, members, body.owner); break
    case 'reply': r = await replyItem(email, members, body.text); break
    case 'merge': r = await mergeItems(body.a, body.b); break
    case 'split': r = await mergeItems(body.a, body.b, true); break
    case 'use_fresh': r = await freshItem(email, members); break
    default: return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 })
  }
  if (!r.ok) return NextResponse.json(r, { status: r.status || 409 })
  // Jon set the date or the owner himself: Eve leaves that field alone on this row from now on (To-do, "Jon wins").
  if ((body.action === 'due' || body.action === 'owner') && typeof body?.key === 'string') await lockTodo(body.key, [body.action], email).catch(() => {})
  await Promise.resolve(logAdmin({ email, area: 'gm-board', action: String(body.action), target: members.map((m: any) => m.source + ':' + m.id).join(',').slice(0, 300) || String(body.a || '').slice(0, 80) })).catch(() => {})
  return NextResponse.json({ ok: true })
}
