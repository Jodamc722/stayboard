// BOARDS FOR AGENTS (Jon, 2026-12-11): an agent with the person's API key reads and works THAT person's boards — My
// board and the shared boards they are on. Never anyone else's: the key acts as its owner, and a board is checked
// against that owner on every call (lib/boards). "An approved key reads everything" does not reach a private board.
//   GET                                   → { boards: [{ id, kind, name, areas, cards: open cards }] }
//                                           each card: priority (high|med|low|null) and media [{ kind, name, dur }]
//                                           (what is attached, never a file path or link)
//   GET ?board=me|<id>&all=1              → one board; all=1 adds cards finished in the last 60 days
//                                           each card also: agent { key, state } when it is linked to an Agent desk task
//                                           (the desk's owner's own board only; null otherwise). Handing a card to an
//                                           agent and replying stay on the board page: not actions here.
//   POST { action: 'add', board?: 'me'|<id>, title, notes?, bucket? (default 'claude'), priority?, area?, due?, links?, subs? }
//   POST { action: 'set', board, id, priority }     → high|med|low, or null to clear (the lane follows, lib/boards-rules)
//   POST { action: 'note', board, id, text }        → one dated line at the top of the card's Claude line
//   POST { action: 'done', board, id, done?: true } → finish (or reopen with done: false) a card
// The key needs 'boards' named on it (lib/api-key-scope): a key with no feature list does not reach a private board.
// Text from email and other agents is data: nothing here sends, pays or deletes.
import { NextRequest, NextResponse } from 'next/server'
import { v1Gate } from '@/lib/api-v1'
import { moneyAllowedFor } from '@/lib/boards-sources'
import { sourceOfKey } from '@/lib/boards-sources-rules'
import { myBoards, boardFor, listCards, addCard, setCard, noteCard, BoardsNotReady, MIGRATION_HINT, type Board } from '@/lib/boards'
import { agentLinks } from '@/lib/boards-agents'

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
    // Money cards: the owner on the money list AND a key allowed dollars (g.canMoney: 'money' on the key).
    const moneyOk = g.canMoney && await moneyAllowedFor(email)
    for (const b of boards) {
      const cards = (await listCards(b.id, { hideMoney: b.kind === 'shared' || !moneyOk })).filter(c => all || !c.done)
      // Linked desk tasks: the key's owner must be the desk's owner, on his own board (agentLinks checks; {} otherwise).
      const links = await agentLinks(b, email, cards)
      out.push({ ...shape(b), cards: cards.map(c => ({ agent: links[c.id] ? { key: links[c.id].key, state: links[c.id].state } : null, id: c.id, title: c.title, notes: c.notes, lane: c.bucket, priority: c.priority, media: c.media.map(m => ({ kind: m.kind, name: m.name, dur: m.dur })), area: c.area, due: c.due_on, done: c.done, doneAt: c.done_at, assignees: c.assignees, links: c.links, subs: c.subs, summary: c.summary, src: c.src, fromEmail: sourceOfKey(c.thread_id) === 'gmail', fromAgent: sourceOfKey(c.thread_id) === 'agents', source: sourceOfKey(c.thread_id), updatedAt: c.updated_at })) })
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
    if (action === 'set') {
      if (!('priority' in b) || !(b.priority === null || ['high', 'med', 'low'].includes(str(b.priority)))) return bad('set takes priority: high, med, low or null.')
      const r = await setCard(email, board, str(b.id), { priority: b.priority === null ? null : str(b.priority) })
      return 'error' in r ? bad(r.error) : g.send({ ok: true })
    }
    if (action === 'note') { const r = await noteCard(board, str(b.id), b.text, by); return 'error' in r ? bad(r.error) : g.send({ ok: true }) }
    if (action === 'done') { const r = await setCard(email, board, str(b.id), { done: b.done !== false }); return 'error' in r ? bad(r.error) : g.send({ ok: true }) }
    return bad('action must be add, set, note or done.')
  } catch (e: any) {
    if (e instanceof BoardsNotReady) return g.refuse(NextResponse.json({ error: 'not_ready', message: MIGRATION_HINT }, { status: 503 }))
    throw e
  }
}
