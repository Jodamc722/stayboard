// BOARD CARDS (lib/boards). Only cards of a board the caller sees, never across boards.
//   GET ?board=<id>                                        → { board, cards, canManage }
//   POST { action: 'add', board, title, notes?, bucket?, area?, due?, assignees?, links?, subs? }
//   POST { action: 'set', board, id, ...patch, done?, moveTo? }   → any field; done true/false; moveTo another board you see
//   POST { action: 'delete', board, id }                    → an email card is closed instead, so its star never makes it again
//   POST { action: 'handoff', board, id, agent, text? }     → the agent desk's owner gives the card to an agent (lib/boards-agents);
//                                                             agent 'auto' = routed like the Ask box (work type, else Eve)
//   POST { action: 'reply', board, id, text }               → the owner answers the agent a card is with
//   POST { action: 'prompt', board, id, text, agent? }      → ask or delegate (lib/board-prompt): a question gets Eve's answer,
//                                                             a job goes to the agent for its work type (agent = override)
//   POST { action: 'reroute', board, id, agent }            → Change: the card's job moves to another agent
//   POST { action: 'chat', board, id }                      → the card's chat lines (desk owner only)
// GET adds, per card: agent { task, key, name, state } when the card is linked to an Agent desk task (the desk's owner
// only), approvals: true on the cards whose drawer lists approvals; and agentDesk: true when this is the desk owner's board.
import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/access'
import { canManage, isApprovalsCard } from '@/lib/boards-rules'
import { moneyAllowedFor } from '@/lib/boards-sources'
import { boardFor, listCards, addCard, setCard, deleteCard, BoardsNotReady, MIGRATION_HINT } from '@/lib/boards'
import { agentLinks, deskOwner, handOff, replyToAgent } from '@/lib/boards-agents'
import { cardChat, promptCard, rerouteCard } from '@/lib/board-prompt'

export const dynamic = 'force-dynamic'
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const NO_STORE = { 'Cache-Control': 'private, no-store' }
// A database error stays in the server log: its text names tables and columns, and says nothing a person can act on.
const fail = (e: any) => {
  if (e instanceof BoardsNotReady) return NextResponse.json({ ok: false, needsMigration: true, error: MIGRATION_HINT }, { status: 503, headers: NO_STORE })
  console.error('%s failed', 'boards/cards', str(e?.message || e).slice(0, 500))
  return NextResponse.json({ ok: false, error: 'Something went wrong on our side. Try again in a moment.' }, { status: 500, headers: NO_STORE })
}
const notFound = () => NextResponse.json({ ok: false, error: 'No such board.' }, { status: 404, headers: NO_STORE })

export async function GET(req: NextRequest) {
  const g = await requireUser(); if (!g.ok) return g.res
  const me = str(g.access.email).toLowerCase()
  try {
    const b = await boardFor(str(req.nextUrl.searchParams.get('board')), me)
    if (!b) return notFound()
    const cards = await listCards(b.id, { hideMoney: b.kind === 'shared' || !(await moneyAllowedFor(me)) })
    const desk = deskOwner(b, me)
    const links = desk ? await agentLinks(b, me, cards) : {}
    return NextResponse.json({
      ok: true, board: b, canManage: canManage(b, me), agentDesk: desk,
      cards: cards.map(c => ({ ...c, agent: links[c.id] || null, approvals: isApprovalsCard(c.thread_id) })),
    }, { headers: NO_STORE })
  } catch (e) { return fail(e) }
}

export async function POST(req: NextRequest) {
  const g = await requireUser(); if (!g.ok) return g.res
  const me = str(g.access.email).toLowerCase()
  const body = await req.json().catch(() => ({} as any))
  const bad = (error: string) => NextResponse.json({ ok: false, error }, { status: 400, headers: NO_STORE })
  try {
    const b = await boardFor(str(body.board), me)
    if (!b) return notFound()
    const action = str(body.action)
    if (action === 'add') { const r = await addCard(me, b, { ...body, src: body.src || me }); return 'error' in r ? bad(r.error) : NextResponse.json({ ok: true, id: r.id }, { headers: NO_STORE }) }
    if (action === 'set') { const r = await setCard(me, b, str(body.id), body); return 'error' in r ? bad(r.error) : NextResponse.json({ ok: true }, { headers: NO_STORE }) }
    if (action === 'delete') { const r = await deleteCard(me, b, str(body.id)); return 'error' in r ? bad(r.error) : NextResponse.json({ ok: true }, { headers: NO_STORE }) }
    if (action === 'handoff' || action === 'reply') {
      const r = action === 'handoff' ? await handOff(me, b, str(body.id), str(body.agent), body.text) : await replyToAgent(me, b, str(body.id), body.text)
      return 'error' in r ? NextResponse.json({ ok: false, error: r.error }, { status: r.status || 400, headers: NO_STORE }) : NextResponse.json({ ok: true, task: r.task, agent: (r as any).agent, why: (r as any).why }, { headers: NO_STORE })
    }
    if (action === 'prompt' || action === 'reroute' || action === 'chat') {
      const id = str(body.id)
      const r: any = action === 'prompt' ? await promptCard(me, b, id, body.text, body.agent)
        : action === 'reroute' ? await rerouteCard(me, b, id, body.agent) : await cardChat(me, b, id)
      return 'error' in r ? NextResponse.json({ ok: false, error: r.error }, { status: r.status || 400, headers: NO_STORE }) : NextResponse.json(r, { headers: NO_STORE })
    }
    return bad('Bad action.')
  } catch (e) { return fail(e) }
}
