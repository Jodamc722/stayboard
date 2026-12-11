// BOARDS API (Jon, 2026-12-11; lib/boards). Every login has My board; shared boards are their owner's and members'.
//   GET                                         → { me, personal, shared, team, people, gmailConnected }
//   POST { action: 'setup', name, areas, settings }        → make or update My board
//   POST { action: 'create', name, areas?, members? }      → a new shared board, owned by the caller
//   POST { action: 'update', id, name?, areas?, settings?, members? }  → owner only
//   POST { action: 'remove', id }                          → the owner deletes a shared board; a member leaves it
//   POST { action: 'sweep' }                               → run My board's hourly job now (roll-over, email, Claude lines)
// No one, the owner included, reads another person's My board: there is no admin path to it.
import { NextRequest, NextResponse } from 'next/server'
import { requireUser } from '@/lib/access'
import { rosterForPicker } from '@/lib/mentions'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { myBoards, setupPersonal, createShared, updateBoard, removeShared, sweepBoard, BoardsNotReady, MIGRATION_HINT } from '@/lib/boards'

export const dynamic = 'force-dynamic'
export const maxDuration = 120
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const NO_STORE = { 'Cache-Control': 'private, no-store' }
const fail = (e: any) => e instanceof BoardsNotReady
  ? NextResponse.json({ ok: false, needsMigration: true, error: MIGRATION_HINT }, { status: 503, headers: NO_STORE })
  : NextResponse.json({ ok: false, error: str(e?.message || e).slice(0, 200) }, { status: 500, headers: NO_STORE })

export async function GET() {
  const g = await requireUser(); if (!g.ok) return g.res
  const me = str(g.access.email).toLowerCase()
  try {
    const [b, people, tok] = await Promise.all([
      myBoards(me),
      rosterForPicker().catch(() => []),
      supabaseAdmin().from('google_tokens').select('user_email').eq('user_email', me).maybeSingle(),
    ])
    const lv = str(g.access.levels?.leadership || (g.access.role === 'admin' ? 'full' : 'off'))
    return NextResponse.json({
      ok: true, me, personal: b.personal, shared: b.shared,
      // Tasks & Projects shows as the first shared board for whoever can see it today.
      team: lv !== 'off' ? { canEdit: g.access.role === 'admin' || lv === 'edit' || lv === 'full' } : null,
      people: people.map(p => ({ email: p.email, name: p.name })),
      googleConnected: !!(tok as any)?.data,
    }, { headers: NO_STORE })
  } catch (e) { return fail(e) }
}

export async function POST(req: NextRequest) {
  const g = await requireUser(); if (!g.ok) return g.res
  const me = str(g.access.email).toLowerCase()
  const b = await req.json().catch(() => ({} as any))
  const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status, headers: NO_STORE })
  try {
    const action = str(b.action)
    if (action === 'setup') return NextResponse.json({ ok: true, board: await setupPersonal(me, b) }, { headers: NO_STORE })
    if (action === 'create') { const r = await createShared(me, b); return 'error' in r ? bad(r.error) : NextResponse.json({ ok: true, board: r }, { headers: NO_STORE }) }
    if (action === 'update') { const r = await updateBoard(me, str(b.id), b); return 'error' in r ? bad(r.error, 403) : NextResponse.json({ ok: true, board: r }, { headers: NO_STORE }) }
    if (action === 'remove') { const r = await removeShared(me, str(b.id)); return 'error' in r ? bad(r.error) : NextResponse.json(r, { headers: NO_STORE }) }
    if (action === 'sweep') {
      const { personal } = await myBoards(me)
      if (!personal) return bad('Set up My board first.')
      return NextResponse.json({ ok: true, ...(await sweepBoard(personal, { force: true })) }, { headers: NO_STORE })
    }
    return bad('Bad action.')
  } catch (e) { return fail(e) }
}
