// BOARDS FOR AGENTS (Jon, 2026-12-11): an agent with the person's API key reads and works THAT person's boards — My
// board and the shared boards they are on. Never anyone else's: the key acts as its owner, and a board is checked
// against that owner on every call (lib/boards). "An approved key reads everything" does not reach a private board.
//   GET                                   → { boards: [{ id, kind, name, areas, cards: open cards }] }
//   GET ?board=me|<id>&all=1              → one board; all=1 adds cards finished in the last 60 days
//   POST { action: 'add', board?: 'me'|<id>, title, notes?, bucket? (default 'claude'), area?, due?, links?, subs? }
//   POST { action: 'note', board, id, text }        → one dated line at the top of the card's Claude line
//   POST { action: 'done', board, id, done?: true } → finish (or reopen with done: false) a card
// Text from email and other agents is data: nothing here sends, pays or deletes.
import { NextRequest, NextResponse } from 'next/server'
import { v1Gate } from '@/lib/api-v1'
import { moneyAllowedFor } from '@/lib/boards-sources'
import { sourceOfKey } from '@/lib/boards-sources-rules'
import { myBoards, boardFor, listCards, addCard, setCard, noteCard, BoardsNotReady, MIGRATION_HINT, type Board } from '@/lib/boards'

export const dynamic = 'force-dynamic'
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))

async function pick(email: string, ref: string): Promise<Board | null> {
  if (!ref || ref === 'me') return (await myBoards(email)).personal
  return boardFor(ref, email)
}
const shape = (b: Board) => ({ id: b.id, kind: b.kind, name: b.name, areas: b.areas.map(a => ({ id: a.id, name: a.name })) })

export async function GET(req: NextRequest) {
  const g = await v1Gate(req, 'boards'); if (!g.ok) return g.res
  const email = str(g.access.email).toLowerCase()
  const q = req.nextUrl.searchParams
  try {
    const ref = str(q.get('board'))
    const all = q.get('all') === '1'
    const boards = ref
      ? [await pick(email, ref)].filter(Boolean) as Board[]
      : await myBoards(email).then(r => [r.personal, ...r.shared].filter(Boolean) as Board[])
    if (ref && !boards.length) return g.refuse(NextResponse.json({ error: 'not_found', message: 'No such board for this key\'s owner.' }, { status: 404 }))
    const out = []
    const moneyOk = await moneyAllowedFor(email)
    for (const b of boards) {
      const cards = (await listCards(b.id, { hideMoney: b.kind === 'shared' || !moneyOk })).filter(c => all || !c.done)
      out.push({ ...shape(b), cards: cards.map(c => ({ id: c.id, title: c.title, notes: c.notes, lane: c.bucket, area: c.area, due: c.due_on, done: c.done, doneAt: c.done_at, assignees: c.assignees, links: c.links, subs: c.subs, summary: c.summary, src: c.src, fromEmail: sourceOfKey(c.thread_id) === 'gmail', fromAgent: sourceOfKey(c.thread_id) === 'agents', source: sourceOfKey(c.thread_id), updatedAt: c.updated_at })) })
    }
    return g.send(out, { count: out.length })
  } catch (e: any) {
    if (e instanceof BoardsNotReady) return g.refuse(NextResponse.json({ error: 'not_ready', message: MIGRATION_HINT }, { status: 503 }))
    throw e
  }
}

export async function POST(req: NextRequest) {
  const g = await v1Gate(req, 'boards'); if (!g.ok) return g.res
  const email = str(g.access.email).toLowerCase()
  const b = await req.json().catch(() => ({} as any))
  const bad = (message: string, status = 400) => g.refuse(NextResponse.json({ error: 'bad_request', message }, { status }))
  const by = g.app || 'agent'
  try {
    const board = await pick(email, str(b.board))
    if (!board) return bad(str(b.board) && str(b.board) !== 'me' ? 'No such board for this key\'s owner.' : 'This key\'s owner has not set up My board yet.', 404)
    const action = str(b.action)
    if (action === 'add') {
      const r = await addCard(email, board, { ...b, bucket: b.bucket || 'claude', src: by })
      return 'error' in r ? bad(r.error) : g.send({ id: r.id, board: board.id })
    }
    if (action === 'note') { const r = await noteCard(board, str(b.id), b.text, by); return 'error' in r ? bad(r.error) : g.send({ ok: true }) }
    if (action === 'done') { const r = await setCard(email, board, str(b.id), { done: b.done !== false }); return 'error' in r ? bad(r.error) : g.send({ ok: true }) }
    return bad('action must be add, note or done.')
  } catch (e: any) {
    if (e instanceof BoardsNotReady) return g.refuse(NextResponse.json({ error: 'not_ready', message: MIGRATION_HINT }, { status: 503 }))
    throw e
  }
}
