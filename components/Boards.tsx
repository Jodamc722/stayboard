'use client'
// BOARDS (Jon, 2026-12-11: "take this and build into Lighthouse and allow users to set up and use the board…
// everyone should have their own board, but a shared one too that we can share in a shared section… revamp the
// project board to this one"). The rules are in lib/boards-rules; the data in lib/boards (My board and shared boards)
// and lib/board (Tasks & Projects, read through /api/leadership so the briefs and the offline sync are unchanged).
//
//   · THE RAIL: one strip across the top (no second sidebar; Jon 12-13): My board, Agents, then Tasks & Projects and the
//     boards shared with you. The page is at most 1240px wide, centred. My board opens as the list (components/boards/ListView).
//   · A BOARD IS LANES. My board and shared boards: Unassigned, High, Medium, Low, Up in the air, From Claude.
//     Tasks & Projects: Urgent, High, Normal, Low (its priorities), with its kinds as the area chips.
//   · ADDING IS ONE LINE: type, Enter, optionally a priority beside the box. The card lands in Unassigned (Normal on Tasks
//     & Projects) or that priority's lane; the box keeps focus and a strip says where, with Open.
//   · A CARD OPENS ON THE RIGHT: lane, priority and area as buttons (no drop-downs, his standing rule), due date, notes,
//     photos and videos, subtasks, links, the Claude line from its email, people on a shared board.
//   · PRIORITY AND PHOTOS (Jon, 2026-12-12: "there's no priority or photos or videos… make it good… for all boards"):
//     every card can carry a priority in any lane, and up to 20 photos and videos (lib/boards-media). The parts live in
//     components/boards/: BoardView (one board), Row, Drawer, Media (+ upload, the browser half), Settings, shared.
//   · SETUP IS SHORT: name the board, name your areas, turn on starred email and roll-over. All of it changes later
//     in the gear.
//   · SOURCES (Jon, 2026-12-11: "when people set up their boards, it should be AI integrated and connected to their stuff,
//     their Slack, their email"): Email, Slack, Lighthouse work and the Revenue App, each a plain on/off, read only. Claude
//     suggests the areas (and which sources fit) from the person's role. The rules are in lib/boards-sources-rules.
//   · AGENTS (Jon, 2026-12-11: "the agent desk and my board should combine"): for the owner (read-everything sees it, view
//     only) the rail has Agents, the whole agent desk (tasks, statuses, feed, the agent list), and My board shows the latest
//     feed under the lanes. /agents redirects here.
//   · THE MONEY LIST (Jon, 2026-12-11: "nobody gets it except Eric, Bethany and Jon"): in the owner's My board gear,
//     "Money data on boards", the people whose boards may show Revenue App figures. Everyone else's never do.
//   · TEAM PRESETS (Jon, 2026-12-12): admins give each person a role and markets from the same gear (components/boards/
//     Presets); the person sees theirs, read only, in their settings. The rules are in lib/boards-presets-rules.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus, Loader2, Users, Lock, Bot, X } from 'lucide-react'
import { AgentDeskView } from '@/components/AgentDeskView'
import { type Board, type Home, TEAM_AREAS, CHIP, STRIP, chip, send } from '@/components/boards/shared'
import { BoardView, FeedPanel } from '@/components/boards/BoardView'
import { SetupModal, SharedModal } from '@/components/boards/Settings'

type Sel = { kind: 'me' } | { kind: 'team' } | { kind: 'agents' } | { kind: 'shared'; id: string }

// ── The page ────────────────────────────────────────────────────────────────────────────────────
export function Boards({ initial, initialCard }: { initial: string | null; initialCard: string | null }) {
  const [home, setHome] = useState<Home | null>(null)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState<Sel>(initial === 'team' ? { kind: 'team' } : initial === 'agents' ? { kind: 'agents' } : initial && initial !== 'me' ? { kind: 'shared', id: initial } : { kind: 'me' })
  const [modal, setModal] = useState<null | 'setup' | 'settings' | 'new'>(null)
  // The ?card= deep link opens once, on the board it came with: not again on every board switch.
  const [deep, setDeep] = useState<string | null>(initialCard)
  const firstSel = useRef(true)
  useEffect(() => { if (firstSel.current) { firstSel.current = false; return } setDeep(null) }, [sel])

  const loadHome = useCallback(async () => {
    let r: any = null
    try { r = await fetch('/api/boards', { cache: 'no-store' }).then(x => x.json()) } catch (e: any) { r = { ok: false, error: /fetch|network|load failed/i.test(String(e?.message || e)) ? 'No connection. Check the signal and reload.' : '' } }
    if (!r || r.ok === false) { setErr(String(r?.error || 'Could not load your boards.')); return }
    setErr(''); setHome(r)
  }, [])
  useEffect(() => { loadHome() }, [loadHome])
  useEffect(() => { if (home && sel.kind === 'me' && !home.personal?.settings?.setupDone) setModal('setup') }, [home, sel.kind])

  // Keep the address in step, so a board can be bookmarked or sent.
  useEffect(() => {
    const b = sel.kind === 'shared' ? sel.id : sel.kind
    const u = new URL(window.location.href)
    if (u.searchParams.get('b') !== b) { u.searchParams.set('b', b); u.searchParams.delete('card'); if (b !== 'agents') u.searchParams.delete('view'); window.history.replaceState(null, '', u.toString()) }
  }, [sel])

  if (err && !home) return (
    <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-800 flex items-center gap-3 flex-wrap">
      <span className="flex-1 min-w-0">{err}</span>
      <button type="button" className="underline font-semibold" onClick={() => { setErr(''); loadHome() }}>Try again</button>
    </div>
  )
  if (!home) return <div className="flex items-center gap-2 text-muted text-[13px]"><Loader2 className="w-4 h-4 animate-spin" /> Loading your boards…</div>

  const board: Board | null = sel.kind === 'me' ? home.personal : sel.kind === 'shared' ? home.shared.find(b => b.id === sel.id) || null : null
  const isTeam = sel.kind === 'team'
  const empty = 'rounded-2xl border border-dashed border-line bg-white px-5 py-8 text-center text-[13px] text-muted'

  return (
    <div className="mx-auto max-w-[1240px]">
      {err ? (
        <div role="alert" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800 flex items-center gap-2">
          <span className="flex-1 min-w-0 break-words">{err}</span>
          <button type="button" onClick={() => setErr('')} aria-label="Dismiss" className="w-8 h-8 shrink-0 inline-flex items-center justify-center"><X className="w-3.5 h-3.5" /></button>
        </div>
      ) : null}
      <div className="flex flex-col gap-3">
        <Rail home={home} sel={sel} onPick={setSel} onNew={() => setModal('new')} />
        <div className="min-w-0 flex-1">
          {sel.kind === 'agents' ? (home.agents ? <AgentDeskView key="agents" embedded canEdit={home.agents.canEdit} /> : <div className={empty}>The agent desk is the owner’s.</div>)
            : isTeam && home.team ? <BoardView key="team" team canEdit={home.team.canEdit} me={home.me} people={home.people} boards={[]} title="Tasks & Projects" areas={TEAM_AREAS} initialCard={deep} />
            : board ? <BoardView key={board.id} board={board} canEdit me={home.me} people={home.people} title={board.name} areas={board.areas}
                boards={[home.personal, ...home.shared].filter(Boolean) as Board[]} initialCard={deep}
                onSettings={board.owner_email === home.me ? () => setModal(board.kind === 'personal' ? 'setup' : 'settings') : undefined}
                onLeave={board.kind === 'shared' && board.owner_email !== home.me ? async () => { const r = await send('/api/boards', { action: 'remove', id: board.id }); if (!r.ok) { setErr(r.error || 'Could not leave.'); return } setSel({ kind: 'me' }); loadHome() } : undefined}
                onAgents={board.kind === 'personal' && home.agents ? () => { setSel({ kind: 'agents' }); try { const u = new URL(window.location.href); u.searchParams.set('view', 'feed'); window.history.replaceState(null, '', u.toString()) } catch { /* fine */ } } : undefined}
                feed={board.kind === 'personal' && home.agents ? <FeedPanel onOpen={() => { setSel({ kind: 'agents' }); try { const u = new URL(window.location.href); u.searchParams.set('view', 'feed'); window.history.replaceState(null, '', u.toString()) } catch { /* fine */ } }} /> : null} />
              : sel.kind === 'me' ? <div className={empty}>Set up My board to start. <button type="button" className="underline text-ink font-semibold" onClick={() => setModal('setup')}>Set it up</button></div>
                : <div className={empty}>That board is not shared with you.</div>}
        </div>
      </div>
      {modal === 'setup' ? <SetupModal board={home.personal} googleConnected={home.googleConnected} money={home.money} people={home.people} canPresets={!!home.presets?.canSet} onClose={() => setModal(null)} onSaved={() => { setModal(null); loadHome() }} /> : null}
      {modal === 'settings' && board ? <SharedModal board={board} people={home.people} me={home.me} onClose={() => setModal(null)} onSaved={(gone) => { setModal(null); if (gone) setSel({ kind: 'me' }); loadHome() }} /> : null}
      {modal === 'new' ? <SharedModal board={null} people={home.people} me={home.me} onClose={() => setModal(null)} onSaved={(_, id) => { setModal(null); loadHome().then(() => { if (id) setSel({ kind: 'shared', id }) }) }} /> : null}
    </div>
  )
}

function Rail({ home, sel, onPick, onNew }: { home: Home; sel: Sel; onPick: (s: Sel) => void; onNew: () => void }) {
  const on = (s: Sel) => s.kind === sel.kind && (s.kind !== 'shared' || (sel.kind === 'shared' && sel.id === s.id))
  const row = (s: Sel, label: string, icon: any, key: string) => (
    <button type="button" key={key} onClick={() => onPick(s)} aria-current={on(s) ? 'page' : undefined} className={`text-left ${chip(on(s))}`}>{icon}<span className="truncate max-w-[180px]">{label}</span></button>
  )
  return (
    <nav className="shrink-0" aria-label="Boards">
      <div className={STRIP}>
        {row({ kind: 'me' }, home.personal?.name ? 'My board · ' + home.personal.name : 'My board', <Lock className="w-3.5 h-3.5" />, 'me')}
        {home.agents ? row({ kind: 'agents' }, 'Agents', <Bot className="w-3.5 h-3.5" />, 'agents') : null}
        <span className="w-px h-5 bg-line shrink-0 mx-0.5" aria-hidden="true" />
        {home.team ? row({ kind: 'team' }, 'Tasks & Projects', <Users className="w-3.5 h-3.5" />, 'team') : null}
        {home.shared.map(b => row({ kind: 'shared', id: b.id }, b.name, <Users className="w-3.5 h-3.5" />, b.id))}
        <button type="button" onClick={onNew} className={`${CHIP} text-muted`}><Plus className="w-3.5 h-3.5" />New shared board</button>
      </div>
    </nav>
  )
}
