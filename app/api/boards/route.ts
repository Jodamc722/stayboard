// BOARDS API (Jon, 2026-12-11; lib/boards). Every login has My board; shared boards are their owner's and members'.
//   GET                                         → { me, personal, shared, team, people, gmailConnected }
//   POST { action: 'setup', name, areas, settings }        → make or update My board
//   POST { action: 'create', name, areas?, members? }      → a new shared board, owned by the caller
//   POST { action: 'update', id, name?, areas?, settings?, members? }  → owner only
//   POST { action: 'remove', id }                          → the owner deletes a shared board; a member leaves it
//   POST { action: 'sweep' }                               → run My board's hourly job now (roll-over, sources, Claude lines)
//   POST { action: 'suggest' }                             → Claude's areas and sources for the caller, from their role
//   POST { action: 'money-people', people: [emails] }      → THE MONEY LIST, owner only: who gets Revenue App data on boards
//   POST { action: 'presets' }                             → TEAM PRESETS, admins only: active team members, their board and preset
//   POST { action: 'preset', email, role, markets }        → set one person's role and markets (role '' clears it); admins only
// GET also says whether the caller sees the agent desk (owner, or read-everything) and the money switch.
// No one, the owner included, reads another person's My board: there is no admin path to it.
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, canReadAll, isSuperadmin } from '@/lib/access'
import { rosterForPicker } from '@/lib/mentions'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { getMoneyPeople, moneyAllowedFor, setMoneyPeople, suggestSetup } from '@/lib/boards-sources'
import { applyPreset, listPresets, maySetPresets } from '@/lib/boards-presets'
import { myBoards, setupPersonal, createShared, updateBoard, removeShared, sweepBoard, BoardsNotReady, MIGRATION_HINT } from '@/lib/boards'

export const dynamic = 'force-dynamic'
export const maxDuration = 120
const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const NO_STORE = { 'Cache-Control': 'private, no-store' }
// A database error stays in the server log: its text names tables and columns, and says nothing a person can act on.
const fail = (e: any) => {
  if (e instanceof BoardsNotReady) return NextResponse.json({ ok: false, needsMigration: true, error: MIGRATION_HINT }, { status: 503, headers: NO_STORE })
  console.error('%s failed', 'boards', str(e?.message || e).slice(0, 500))
  return NextResponse.json({ ok: false, error: 'Something went wrong on our side. Try again in a moment.' }, { status: 500, headers: NO_STORE })
}

export async function GET() {
  const g = await requireUser(); if (!g.ok) return g.res
  const me = str(g.access.email).toLowerCase()
  try {
    const [b, people, tok, moneyPeople] = await Promise.all([
      myBoards(me),
      rosterForPicker().catch(() => []),
      supabaseAdmin().from('google_tokens').select('user_email').eq('user_email', me).maybeSingle(),
      getMoneyPeople().catch(() => [] as string[]),
    ])
    const moneyOk = await moneyAllowedFor(me, moneyPeople).catch(() => false)
    const presetsOk = isSuperadmin(me) || g.access.role === 'admin'
    const lv = str(g.access.levels?.leadership || (g.access.role === 'admin' ? 'full' : 'off'))
    return NextResponse.json({
      ok: true, me, personal: b.personal, shared: b.shared,
      // Tasks & Projects shows as the first shared board for whoever can see it today.
      team: lv !== 'off' ? { canEdit: g.access.role === 'admin' || lv === 'edit' || lv === 'full' } : null,
      people: people.map(p => ({ email: p.email, name: p.name })),
      googleConnected: !!(tok as any)?.data,
      // The agent desk lives here now (/agents redirects): the owner works it, read-everything sees it.
      agents: canReadAll(g.access) ? { canEdit: isSuperadmin(me) } : null,
      // The money list: who may turn the Revenue App source on. Only the owner sees and edits it (gear on My board).
      money: { allowed: moneyOk, canSet: isSuperadmin(me), people: isSuperadmin(me) ? moneyPeople : [] },
      // Team presets (role and markets per person): admins set them from My board's gear.
      presets: { canSet: presetsOk },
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
    if (action === 'setup') {
      // The Revenue App source only for whoever the money switch lets through.
      if (b.settings && b.settings.money === true && !(await moneyAllowedFor(me))) b.settings.money = false
      return NextResponse.json({ ok: true, board: await setupPersonal(me, b) }, { headers: NO_STORE })
    }
    if (action === 'suggest') return NextResponse.json({ ok: true, ...(await suggestSetup(me)) }, { headers: NO_STORE })
    if (action === 'money-people') {
      if (!isSuperadmin(me)) return bad('Only Jon decides who gets money data.', 403)
      const r = await setMoneyPeople(b.people, me)
      return r.ok ? NextResponse.json({ ok: true, people: await getMoneyPeople() }, { headers: NO_STORE }) : bad(r.error || 'Could not save.', 400)
    }
    if (action === 'presets') {
      if (!(await maySetPresets(me))) return bad('Only an admin can see team presets.', 403)
      const r = await listPresets(me)
      return r.ok ? NextResponse.json({ ok: true, people: r.people }, { headers: NO_STORE }) : bad(r.error, 500)
    }
    if (action === 'preset') {
      if (!(await maySetPresets(me))) return bad('Only an admin can set team presets.', 403)
      const r = await applyPreset(me, str(b.email), { role: b.role, markets: b.markets })
      return r.ok ? NextResponse.json(r, { headers: NO_STORE }) : bad(r.error)
    }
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
