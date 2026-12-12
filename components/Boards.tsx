'use client'
// BOARDS (Jon, 2026-12-11: "take this and build into Lighthouse and allow users to set up and use the board…
// everyone should have their own board, but a shared one too that we can share in a shared section… revamp the
// project board to this one"). The rules are in lib/boards-rules; the data in lib/boards (My board and shared boards)
// and lib/board (Tasks & Projects, read through /api/leadership so the briefs and the offline sync are unchanged).
//
//   · THE RAIL: My board, then Shared — Tasks & Projects for whoever has it, then the boards shared with you.
//   · A BOARD IS LANES. My board and shared boards: Unassigned, High, Medium, Low, Up in the air, From Claude.
//     Tasks & Projects: Urgent, High, Normal, Low (its priorities), with its kinds as the area chips.
//   · ADDING IS ONE LINE: type, Enter. The card lands in Unassigned (Normal on Tasks & Projects) and opens for the rest.
//   · A CARD OPENS ON THE RIGHT: lane and area as buttons (no drop-downs, his standing rule), due date, notes,
//     subtasks, links, the Claude line from its email, people on a shared board.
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
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Plus, Check, X, Settings, Mail, Search, Trash2, Link2, ExternalLink, Loader2, Users, Lock, RefreshCw, Sparkles, ListChecks, ArrowRightLeft, Bot, MessageSquare, Wrench, DollarSign, ArrowUpRight } from 'lucide-react'
import { LeanHead, Pill, Tag, type Tone } from '@/components/lean'
import { BUCKETS, TEAM_LANES, AREA_COLORS, type Area, type BoardSettings } from '@/lib/boards-rules'
import { SOURCES, SLACK_EMOJI_CHOICES, sourceOfKey, type SourceKey } from '@/lib/boards-sources-rules'
import { DESK_AGENTS, type FeedEvent } from '@/lib/agent-desk'
import { AgentDeskView } from '@/components/AgentDeskView'
import { LANES as TEAM_KINDS, ADD_LANES as TEAM_ADD_KINDS, cleanLink, linkLabel } from '@/lib/board-rules'

type Sub = { id: string; title: string; done: boolean; due: string | null }
type CLink = { id: string; label: string; url: string }
type Board = { id: string; kind: 'personal' | 'shared'; name: string; owner_email: string; members: string[]; areas: Area[]; settings: BoardSettings }
type Person = { email: string; name: string }
type Home = {
  me: string; personal: Board | null; shared: Board[]; team: { canEdit: boolean } | null; people: Person[]; googleConnected: boolean
  agents: { canEdit: boolean } | null; money: { allowed: boolean; canSet: boolean; people: string[] }
}
/** One card, whichever board it is on. Tasks & Projects rows are mapped into this shape (fromTeam). */
type Card = {
  id: string; title: string; notes: string; lane: string; area: string | null; due: string | null; due0: string | null; done: boolean; doneAt: string | null
  assignees: string[]; links: CLink[]; subs: Sub[]; summary: string | null; src: string | null; fromEmail: boolean
  source?: SourceKey | 'agents' | null
  property?: string | null; comments?: number; photos?: number; auto?: boolean
}
type Sel = { kind: 'me' } | { kind: 'team' } | { kind: 'agents' } | { kind: 'shared'; id: string }

const TEAM_AREAS: Area[] = TEAM_KINDS.map((k, i) => ({ id: k, name: k, color: (['sky', 'violet', 'amber', 'slate', 'rose'] as const)[i] || 'slate' }))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const niceDate = (iso: string) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
const first = (s: string) => String(s || '').split('@')[0].split(/[.\s]/)[0]
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const rid = () => Math.random().toString(36).slice(2, 10)
const BTN = 'inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg border border-line bg-white text-[12.5px] font-semibold text-ink hover:bg-app disabled:opacity-40 whitespace-nowrap'
const BTN_ON = 'inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg border border-ink bg-ink text-white text-[12.5px] font-semibold whitespace-nowrap'
const BTN_DARK = 'inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg bg-ink text-white text-[12.5px] font-semibold disabled:opacity-40 whitespace-nowrap'
const CHIP = 'shrink-0 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-line bg-white text-[12.5px] font-semibold text-ink hover:bg-app whitespace-nowrap'
const CHIP_ON = 'shrink-0 inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-ink bg-ink text-white text-[12.5px] font-semibold whitespace-nowrap'
const FIELD = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[16px] sm:text-[13px] text-ink'
const LABEL = 'text-[10.5px] font-bold uppercase tracking-wider text-muted'
const STRIP = 'flex items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible -mx-1 px-1'
const chip = (on: boolean) => (on ? CHIP_ON : CHIP)

async function send(url: string, body: any): Promise<{ ok: boolean; error?: string; [k: string]: any }> {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    return r.ok && j.ok !== false ? { ok: true, ...j } : { ok: false, error: String(j.error || j.message || 'Could not save (' + r.status + ')') }
  } catch (e: any) { return { ok: false, error: String(e?.message || e) } }
}

function dueTag(due: string | null, done: boolean, t: string): { tone: Tone; label: string } | null {
  if (!due) return null
  if (done) return { tone: 'slate', label: niceDate(due) }
  if (due < t) { const d = Math.round((Date.parse(t) - Date.parse(due)) / 86400_000); return { tone: 'rose', label: d + (d === 1 ? ' day late' : ' days late') } }
  if (due === t) return { tone: 'amber', label: 'Today' }
  if (due === addDays(t, 1)) return { tone: 'slate', label: 'Tomorrow' }
  return { tone: 'slate', label: niceDate(due) }
}

// ── Tasks & Projects, mapped in and out ─────────────────────────────────────────────────────────
function fromTeam(it: any): Card {
  const links: CLink[] = [...(it.links || []).map((l: any) => ({ id: String(l.id), label: String(l.label || linkLabel(l.url)), url: String(l.url) }))]
  return {
    id: String(it.id), title: String(it.title || ''), notes: String(it.details || ''), lane: String(it.priority || 'normal'), area: String(it.lane || 'Tasks'),
    due: it.due || null, due0: null, done: !!it.done, doneAt: it.doneAt || null, assignees: Array.isArray(it.assignees) ? it.assignees : [], links, subs: [],
    summary: null, src: it.createdBy || null, fromEmail: false, property: it.property || null, comments: (it.comments || []).length, photos: (it.photos || []).length, auto: !!it.auto,
  }
}
function fromMine(c: any): Card {
  return {
    id: String(c.id), title: String(c.title || ''), notes: String(c.notes || ''), lane: String(c.bucket || 'inbox'), area: c.area || null,
    due: c.due_on || null, due0: c.due0 || null, done: !!c.done, doneAt: c.done_at || null, assignees: c.assignees || [], links: c.links || [], subs: c.subs || [],
    summary: c.summary || null, src: c.src || null, fromEmail: sourceOfKey(c.thread_id) === 'gmail', source: sourceOfKey(c.thread_id),
  }
}

// ── The page ────────────────────────────────────────────────────────────────────────────────────
export function Boards({ initial, initialCard }: { initial: string | null; initialCard: string | null }) {
  const [home, setHome] = useState<Home | null>(null)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState<Sel>(initial === 'team' ? { kind: 'team' } : initial === 'agents' ? { kind: 'agents' } : initial && initial !== 'me' ? { kind: 'shared', id: initial } : { kind: 'me' })
  const [modal, setModal] = useState<null | 'setup' | 'settings' | 'new'>(null)

  const loadHome = useCallback(async () => {
    const r = await fetch('/api/boards', { cache: 'no-store' }).then(x => x.json()).catch(() => null)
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

  if (err && !home) return <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-[13px] text-rose-700">{err}</div>
  if (!home) return <div className="flex items-center gap-2 text-muted text-[13px]"><Loader2 className="w-4 h-4 animate-spin" /> Loading your boards…</div>

  const board: Board | null = sel.kind === 'me' ? home.personal : sel.kind === 'shared' ? home.shared.find(b => b.id === sel.id) || null : null
  const isTeam = sel.kind === 'team'

  return (
    <div className="flex flex-col lg:flex-row gap-4">
      {err ? <div className="lg:hidden rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700">{err}</div> : null}
      <Rail home={home} sel={sel} onPick={setSel} onNew={() => setModal('new')} />
      <div className="min-w-0 flex-1">
        {sel.kind === 'agents' ? (home.agents ? <AgentDeskView key="agents" embedded canEdit={home.agents.canEdit} /> : <div className="rounded-xl border border-line bg-white p-6 text-[13px] text-muted">The agent desk is the owner’s.</div>)
          : isTeam && home.team ? <BoardView key="team" team canEdit={home.team.canEdit} me={home.me} people={home.people} boards={[]} title="Tasks & Projects" areas={TEAM_AREAS} initialCard={initialCard} />
          : board ? <BoardView key={board.id} board={board} canEdit me={home.me} people={home.people} title={board.name} areas={board.areas}
              boards={[home.personal, ...home.shared].filter(Boolean) as Board[]} initialCard={initialCard}
              onSettings={board.owner_email === home.me ? () => setModal(board.kind === 'personal' ? 'setup' : 'settings') : undefined}
              onLeave={board.kind === 'shared' && board.owner_email !== home.me ? async () => { const r = await send('/api/boards', { action: 'remove', id: board.id }); if (!r.ok) { setErr(r.error || 'Could not leave.'); return } setSel({ kind: 'me' }); loadHome() } : undefined}
              feed={board.kind === 'personal' && home.agents ? <FeedPanel onOpen={() => { setSel({ kind: 'agents' }); try { const u = new URL(window.location.href); u.searchParams.set('view', 'feed'); window.history.replaceState(null, '', u.toString()) } catch { /* fine */ } }} /> : null} />
            : sel.kind === 'me' ? <div className="rounded-xl border border-line bg-white p-6 text-[13px] text-muted">Set up My board to start. <button className="underline text-ink font-semibold" onClick={() => setModal('setup')}>Set it up</button></div>
              : <div className="rounded-xl border border-line bg-white p-6 text-[13px] text-muted">That board is not shared with you.</div>}
      </div>
      {modal === 'setup' ? <SetupModal board={home.personal} googleConnected={home.googleConnected} money={home.money} people={home.people} onClose={() => setModal(null)} onSaved={() => { setModal(null); loadHome() }} /> : null}
      {modal === 'settings' && board ? <SharedModal board={board} people={home.people} me={home.me} onClose={() => setModal(null)} onSaved={(gone) => { setModal(null); if (gone) setSel({ kind: 'me' }); loadHome() }} /> : null}
      {modal === 'new' ? <SharedModal board={null} people={home.people} me={home.me} onClose={() => setModal(null)} onSaved={(_, id) => { setModal(null); loadHome().then(() => { if (id) setSel({ kind: 'shared', id }) }) }} /> : null}
    </div>
  )
}

function Rail({ home, sel, onPick, onNew }: { home: Home; sel: Sel; onPick: (s: Sel) => void; onNew: () => void }) {
  const on = (s: Sel) => s.kind === sel.kind && (s.kind !== 'shared' || (sel.kind === 'shared' && sel.id === s.id))
  const row = (s: Sel, label: string, icon: any, key: string) => (
    <button key={key} onClick={() => onPick(s)} className={`lg:w-full text-left ${chip(on(s))} lg:h-9 lg:justify-start`}>{icon}<span className="truncate max-w-[180px]">{label}</span></button>
  )
  return (
    <nav className="lg:w-56 shrink-0">
      <div className={`${STRIP} lg:flex-col lg:items-stretch lg:gap-1`}>
        {row({ kind: 'me' }, home.personal?.name ? 'My board · ' + home.personal.name : 'My board', <Lock className="w-3.5 h-3.5" />, 'me')}
        {home.agents ? row({ kind: 'agents' }, 'Agents', <Bot className="w-3.5 h-3.5" />, 'agents') : null}
        <div className={`${LABEL} hidden lg:block mt-3 mb-0.5 px-1`}>Shared</div>
        {home.team ? row({ kind: 'team' }, 'Tasks & Projects', <Users className="w-3.5 h-3.5" />, 'team') : null}
        {home.shared.map(b => row({ kind: 'shared', id: b.id }, b.name, <Users className="w-3.5 h-3.5" />, b.id))}
        <button onClick={onNew} className={`${CHIP} lg:h-9 lg:justify-start text-muted`}><Plus className="w-3.5 h-3.5" />New shared board</button>
      </div>
    </nav>
  )
}

// ── One board ───────────────────────────────────────────────────────────────────────────────────
function BoardView({ board, team, canEdit, me, people, title, areas, boards, initialCard, onSettings, onLeave, feed }: {
  board?: Board; team?: boolean; canEdit: boolean; me: string; people: Person[]; title: string; areas: Area[]; boards: Board[]; initialCard: string | null; onSettings?: () => void; onLeave?: () => void; feed?: ReactNode
}) {
  const [cards, setCards] = useState<Card[] | null>(null)
  const [err, setErr] = useState('')
  const [area, setArea] = useState<string>('all')
  const [q, setQ] = useState('')
  const [showDone, setShowDone] = useState(false)
  const [openId, setOpenId] = useState<string | null>(initialCard)
  const [adding, setAdding] = useState('')
  const [busy, setBusy] = useState('')
  const t = todayET()
  const lanes = team ? TEAM_LANES.map(l => ({ id: l.id, name: l.name, hint: '' })) : BUCKETS.map(b => ({ id: b.id, name: b.name, hint: b.hint }))
  const areaOf = (id: string | null) => areas.find(a => a.id === id) || null

  const load = useCallback(async () => {
    const url = team ? '/api/leadership' : '/api/boards/cards?board=' + encodeURIComponent(board!.id)
    const r = await fetch(url, { cache: 'no-store' }).then(x => x.json()).catch(() => null)
    if (!r || r.ok === false) { setErr(String(r?.error || 'Could not load the board.')); return }
    setErr(''); setCards(team ? (r.items || []).map(fromTeam) : (r.cards || []).map(fromMine))
  }, [team, board])
  useEffect(() => { load() }, [load])

  /** Save one change: shown at once, written behind, re-read after. */
  const save = useCallback(async (id: string, patch: Partial<Card>) => {
    setCards(cs => (cs || []).map(c => (c.id === id ? { ...c, ...patch } : c)))
    let r: { ok: boolean; error?: string }
    if (team) {
      const b: any = { action: 'set', id }
      if (patch.title !== undefined) b.title = patch.title
      if (patch.notes !== undefined) b.details = patch.notes
      if (patch.lane !== undefined) b.priority = patch.lane
      if (patch.area !== undefined) b.lane = patch.area
      if (patch.due !== undefined) b.due = patch.due
      if (patch.assignees !== undefined) b.assignees = patch.assignees
      if (patch.property !== undefined) b.property = patch.property
      if (patch.done !== undefined) b.status = patch.done ? 'done' : 'open'
      r = await send('/api/leadership', b)
    } else {
      const b: any = { action: 'set', board: board!.id, id }
      for (const k of ['title', 'notes', 'area', 'assignees', 'links', 'subs', 'done'] as const) if (patch[k] !== undefined) b[k] = patch[k]
      if (patch.lane !== undefined) b.bucket = patch.lane
      if (patch.due !== undefined) b.due = patch.due
      r = await send('/api/boards/cards', b)
    }
    if (!r.ok) setErr(r.error || 'Could not save.')
    load()
  }, [team, board, load])

  const add = async () => {
    const title = adding.trim()
    if (!title) return
    setAdding(''); setBusy('add')
    const a = area !== 'all' ? area : null
    const r = team
      ? await send('/api/leadership', { action: 'add', title, lane: a && (TEAM_ADD_KINDS as readonly string[]).includes(a) ? a : 'Tasks', priority: 'normal' })
      : await send('/api/boards/cards', { action: 'add', board: board!.id, title, area: a })
    setBusy('')
    if (!r.ok) { setErr(r.error || 'Could not add.'); return }
    await load()
    if (r.id) setOpenId(String(r.id))
  }
  const remove = async (id: string) => {
    setOpenId(null)
    const r = team ? await send('/api/leadership', { action: 'delete', id }) : await send('/api/boards/cards', { action: 'delete', board: board!.id, id })
    if (!r.ok) setErr(r.error || 'Could not delete.')
    load()
  }
  const sweep = async () => {
    setBusy('sweep')
    const r = await send('/api/boards', { action: 'sweep' })
    setBusy('')
    if (!r.ok) { setErr(r.error || 'Could not check.'); return }
    const why = [r.mail && r.mail !== 'ok' ? 'Email: ' + r.mail : '', ...Object.entries(r.sources || {}).filter(([, v]) => !String(v).startsWith('ok')).map(([k, v]) => (SOURCES.find(x => x.key === k)?.label || k) + ': ' + v)].filter(Boolean)
    setErr(why.join(' · '))
    load()
  }

  const fold = (s: string) => s.toLowerCase()
  const shown = useMemo(() => (cards || []).filter(c => (showDone ? c.done : !c.done)
    && (area === 'all' || c.area === area)
    && (!q.trim() || fold([c.title, c.notes, c.summary || '', c.property || '', ...c.assignees, ...c.subs.map(s => s.title)].join(' ')).includes(fold(q.trim())))), [cards, showDone, area, q])
  const open = (cards || []).filter(c => !c.done)
  const late = open.filter(c => c.due && c.due < t).length
  const dueToday = open.filter(c => c.due === t).length
  const openCard = (cards || []).find(c => c.id === openId) || null
  const mail = board?.kind === 'personal' ? board.settings : null
  const anySource = !!mail && (mail.gmail || mail.slack || mail.work || mail.money)
  const srcTrouble = mail ? Object.entries(mail.sourceStatus || {}).filter(([k, v]) => (mail as any)[k] && v && !String(v).startsWith('ok')) : []

  return (
    <div>
      <LeanHead title={title} icon={team || board?.kind === 'shared' ? <Users className="w-5 h-5 text-muted" /> : <Lock className="w-5 h-5 text-muted" />}
        sub={team ? 'Shared with the team · the briefs read this board' : board?.kind === 'shared' ? 'Shared · ' + [board.owner_email, ...board.members].map(first).map(cap).join(', ') : 'Only you see this board'}>
        <Pill>{open.length} open</Pill>
        {late ? <Pill tone="rose">{late} late</Pill> : null}
        {dueToday ? <Pill tone="amber">{dueToday} today</Pill> : null}
        {anySource ? <button className={BTN} onClick={sweep} disabled={busy === 'sweep'} title="Check your sources now (email, Slack, Lighthouse work, Revenue App) and refresh the Claude lines">{busy === 'sweep' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}Check now</button> : null}
        {team ? <Link href="/tasks?classic=1" className={BTN} title="The full Tasks & Projects screen: meeting notes into tasks, photos, comments, offline listings">Classic view</Link> : null}
        {onSettings ? <button className={BTN} onClick={onSettings} title="Board settings"><Settings className="w-3.5 h-3.5" /></button> : null}
        {onLeave ? <button className={BTN} onClick={onLeave} title="Take this board off your list. The owner can add you again.">Leave</button> : null}
      </LeanHead>
      {err ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-700 flex items-start gap-2"><span className="flex-1">{err}</span><button onClick={() => setErr('')} aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button></div> : null}
      {mail?.gmail && mail.gmailStatus && mail.gmailStatus !== 'ok' ? <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">Email: {mail.gmailStatus} <a className="underline font-semibold" href="/api/google/auth?scopes=mail">Connect Gmail</a></div> : null}
      {srcTrouble.map(([k, v]) => <div key={k} className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">{SOURCES.find(x => x.key === k)?.label || k}: {v}</div>)}

      {canEdit ? (
        <form onSubmit={e => { e.preventDefault(); add() }} className="flex gap-2 mb-3">
          <input value={adding} onChange={e => setAdding(e.target.value)} placeholder={team ? 'Add a task and press Enter' : 'Add a card and press Enter'} className={FIELD + ' h-9'} aria-label="New card" />
          <button className={BTN_DARK} disabled={!adding.trim() || busy === 'add'}>{busy === 'add' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}Add</button>
        </form>
      ) : null}

      <div className="flex flex-col sm:flex-row sm:items-center gap-2 mb-3">
        <div className={STRIP + ' flex-1'}>
          <button className={chip(area === 'all')} onClick={() => setArea('all')}>All</button>
          {areas.map(a => <button key={a.id} className={chip(area === a.id)} onClick={() => setArea(area === a.id ? 'all' : a.id)}>{a.name}<span className="opacity-60 tabular-nums">{open.filter(c => c.area === a.id).length}</span></button>)}
          <button className={chip(showDone)} onClick={() => setShowDone(!showDone)}><Check className="w-3.5 h-3.5" />Done</button>
        </div>
        <label className="relative sm:w-56"><Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search" className={FIELD + ' h-9 pl-8'} aria-label="Search cards" /></label>
      </div>

      {!cards ? <div className="flex items-center gap-2 text-muted text-[13px]"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div> : (
        <div className="space-y-4">
          {lanes.map(l => {
            const rows = shown.filter(c => c.lane === l.id || (!lanes.some(x => x.id === c.lane) && l.id === lanes[0].id))
            if (!rows.length && (showDone || l.id === 'claude' || l.id === 'air' || q || area !== 'all')) return null
            return (
              <section key={l.id}>
                <div className="flex items-baseline gap-2 mb-1"><h2 className="text-[13px] font-bold text-ink">{l.name}</h2><span className="text-[12px] text-muted tabular-nums">{rows.length}</span>{l.hint ? <span className="text-[11.5px] text-muted hidden sm:inline">{l.hint}</span> : null}</div>
                <div className="rounded-xl border border-line bg-white divide-y divide-line">
                  {rows.length ? rows.map(c => <Row key={c.id} c={c} t={t} area={areaOf(c.area)} me={me} canToggle={canEdit || c.assignees.includes(me)} onOpen={() => setOpenId(c.id)} onDone={() => save(c.id, { done: !c.done })} />)
                    : <div className="px-3 py-2.5 text-[12.5px] text-muted">Nothing here.</div>}
                </div>
              </section>
            )
          })}
          {!shown.length && (showDone || q || area !== 'all') ? <div className="text-[13px] text-muted">Nothing matches.</div> : null}
        </div>
      )}
      {feed}

      {openCard ? <Drawer key={openCard.id} c={openCard} team={!!team} board={board} boards={boards} canEdit={canEdit} lanes={lanes} areas={areas} people={people} me={me}
        onClose={() => setOpenId(null)} onSave={p => save(openCard.id, p)} onDelete={() => remove(openCard.id)} onMoved={() => { setOpenId(null); load() }} onError={setErr} reload={load} /> : null}
    </div>
  )
}

const SRC_MARK: Record<string, { icon: ReactNode; label: string }> = {
  gmail: { icon: <Mail className="w-3 h-3" />, label: 'email' }, slack: { icon: <MessageSquare className="w-3 h-3" />, label: 'slack' },
  work: { icon: <Wrench className="w-3 h-3" />, label: 'lighthouse' }, money: { icon: <DollarSign className="w-3 h-3" />, label: 'revenue' },
  agents: { icon: <Bot className="w-3 h-3" />, label: 'agent' },
}

/** My board's feed panel (owner): the latest from the agent team, one line each; the whole feed is on Agents. */
function FeedPanel({ onOpen }: { onOpen: () => void }) {
  const [events, setEvents] = useState<FeedEvent[] | null>(null)
  useEffect(() => { fetch('/api/agent-desk?view=feed', { cache: 'no-store' }).then(r => r.json()).then(j => setEvents(j?.ok ? (j.events || []).slice(0, 6) : [])).catch(() => setEvents([])) }, [])
  if (!events || !events.length) return null
  const who = (k: string | null) => (!k ? 'Team' : DESK_AGENTS.find(a => a.key === k)?.name || k)
  const when = (iso: string) => { const d = new Date(iso); return new Date().toDateString() === d.toDateString() ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) }
  return (
    <section className="mt-5">
      <div className="flex items-baseline gap-2 mb-1"><h2 className="text-[13px] font-bold text-ink">Agent feed</h2><button onClick={onOpen} className="text-[12px] text-muted hover:text-ink inline-flex items-center gap-0.5">All of it<ArrowUpRight className="w-3 h-3" /></button></div>
      <div className="rounded-xl border border-line bg-white divide-y divide-line">
        {events.map(e => (
          <button key={e.id} onClick={onOpen} className="w-full text-left flex items-baseline gap-2 px-3 py-2 hover:bg-app">
            <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{e.title}</span>
            <span className="shrink-0 text-[11.5px] text-muted">{who(e.agent)} · {when(e.at)}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

function Row({ c, t, area, me, canToggle, onOpen, onDone }: { c: Card; t: string; area: Area | null; me: string; canToggle: boolean; onOpen: () => void; onDone: () => void }) {
  const due = dueTag(c.due, c.done, t)
  const subsOpen = c.subs.filter(s => !s.done).length
  return (
    <div className="flex items-start gap-2 px-3 py-2 hover:bg-app">
      <button onClick={onDone} disabled={!canToggle} aria-label={c.done ? 'Reopen' : 'Mark done'} title={c.done ? 'Reopen' : 'Mark done'}
        className={`mt-0.5 w-5 h-5 shrink-0 rounded-md border flex items-center justify-center ${c.done ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-strong bg-white'} disabled:opacity-40`}>{c.done ? <Check className="w-3.5 h-3.5" /> : null}</button>
      <button onClick={onOpen} className="min-w-0 flex-1 text-left">
        <div className={`text-[13.5px] font-medium text-ink ${c.done ? 'line-through text-muted' : ''}`}>{c.title}</div>
        <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[11.5px] text-muted">
          {due ? <Tag tone={due.tone}>{due.label}</Tag> : null}
          {area ? <Tag tone={area.color as Tone}>{area.name}</Tag> : null}
          {c.source && SRC_MARK[c.source] ? <span className="inline-flex items-center gap-0.5">{SRC_MARK[c.source].icon}{SRC_MARK[c.source].label}</span> : null}
          {c.subs.length ? <span className="inline-flex items-center gap-0.5"><ListChecks className="w-3 h-3" />{c.subs.length - subsOpen}/{c.subs.length}</span> : null}
          {c.assignees.length ? <span>{c.assignees.map(e => e === me ? 'you' : cap(first(e))).join(', ')}</span> : null}
          {c.property ? <span>{c.property}</span> : null}
          {c.summary ? <span className="truncate max-w-[420px]" title={c.summary}><Sparkles className="w-3 h-3 inline -mt-0.5" /> {c.summary.split('\n')[0]}</span> : null}
        </div>
      </button>
    </div>
  )
}

// ── The card, opened ────────────────────────────────────────────────────────────────────────────
function Drawer({ c, team, board, boards, canEdit, lanes, areas, people, me, onClose, onSave, onDelete, onMoved, onError, reload }: {
  c: Card; team: boolean; board?: Board; boards: Board[]; canEdit: boolean; lanes: { id: string; name: string }[]; areas: Area[]; people: Person[]; me: string
  onClose: () => void; onSave: (p: Partial<Card>) => void; onDelete: () => void; onMoved: () => void; onError: (s: string) => void; reload: () => void
}) {
  const [title, setTitle] = useState(c.title)
  const [notes, setNotes] = useState(c.notes)
  const [sub, setSub] = useState('')
  const [url, setUrl] = useState('')
  const [who, setWho] = useState('')
  const shared = team || board?.kind === 'shared'
  const pool = team ? people : people.filter(p => board && [board.owner_email, ...board.members].includes(p.email))
  const matches = who.trim() ? pool.filter(p => !c.assignees.includes(p.email) && (p.name + ' ' + p.email).toLowerCase().includes(who.trim().toLowerCase())).slice(0, 6) : []
  const ro = !canEdit
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])

  const addLink = async () => {
    const l = cleanLink(url)
    if (!l) { onError('That is not a link.'); return }
    setUrl('')
    if (team) { const r = await send('/api/leadership', { action: 'link', id: c.id, url: l.url }); if (!r.ok) onError(r.error || 'Could not attach.'); reload() }
    else onSave({ links: [...c.links, { id: rid(), label: linkLabel(l.url), url: l.url }] })
  }
  const dropLink = async (id: string) => {
    if (team) { const r = await send('/api/leadership', { action: 'unattach', attachment: id }); if (!r.ok) onError(r.error || 'Could not remove.'); reload() }
    else onSave({ links: c.links.filter(l => l.id !== id) })
  }
  const move = async (to: string) => {
    const r = await send('/api/boards/cards', { action: 'set', board: board!.id, id: c.id, moveTo: to })
    if (!r.ok) onError(r.error || 'Could not move.')
    onMoved()
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-label={c.title}>
      <button className="absolute inset-0 bg-black/20" onClick={onClose} aria-label="Close" />
      <div className="relative w-full sm:w-[460px] h-full bg-white shadow-xl overflow-y-auto p-4 space-y-4">
        <div className="flex items-start gap-2">
          <textarea value={title} onChange={e => setTitle(e.target.value)} onBlur={() => title.trim() && title !== c.title && onSave({ title: title.trim() })} readOnly={ro} rows={2}
            className="flex-1 resize-none text-[16px] font-semibold text-ink border-0 focus:ring-0 p-0" aria-label="Title" />
          <button onClick={onClose} className={BTN} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex gap-2">
          <button className={c.done ? BTN : BTN_DARK} disabled={ro && !c.assignees.includes(me)} onClick={() => onSave({ done: !c.done })}><Check className="w-3.5 h-3.5" />{c.done ? 'Reopen' : 'Mark done'}</button>
          {c.due0 && c.due && c.due0 !== c.due ? <span className="text-[11.5px] text-muted self-center">first due {niceDate(c.due0)}</span> : null}
        </div>

        {c.summary ? (
          <div className="rounded-lg bg-app border border-line p-3">
            <div className={LABEL + ' mb-1 flex items-center gap-1'}><Sparkles className="w-3 h-3" />Where it stands</div>
            <p className="text-[13px] text-ink whitespace-pre-line">{c.summary}</p>
          </div>
        ) : null}

        <div>
          <div className={LABEL + ' mb-1'}>{team ? 'Priority' : 'Lane'}</div>
          <div className="flex flex-wrap gap-1.5">{lanes.map(l => <button key={l.id} disabled={ro} className={chip(c.lane === l.id)} onClick={() => onSave({ lane: l.id })}>{l.name}</button>)}</div>
        </div>
        {areas.length ? (
          <div>
            <div className={LABEL + ' mb-1'}>{team ? 'Kind' : 'Area'}</div>
            <div className="flex flex-wrap gap-1.5">
              {!team ? <button disabled={ro} className={chip(!c.area)} onClick={() => onSave({ area: null })}>None</button> : null}
              {areas.filter(a => !team || a.id !== 'Offline listings' || c.area === a.id).map(a => <button key={a.id} disabled={ro || c.auto} className={chip(c.area === a.id)} onClick={() => onSave({ area: a.id })}>{a.name}</button>)}
            </div>
          </div>
        ) : null}

        <div>
          <div className={LABEL + ' mb-1'}>Due</div>
          <div className="flex flex-wrap gap-1.5 items-center">
            {[['Today', todayET()], ['Tomorrow', addDays(todayET(), 1)], ['Next week', addDays(todayET(), 7)]].map(([l, d]) => <button key={l} disabled={ro} className={chip(c.due === d)} onClick={() => onSave({ due: d })}>{l}</button>)}
            <input type="date" value={c.due || ''} disabled={ro} onChange={e => onSave({ due: e.target.value || null })} className={FIELD + ' h-8 w-auto'} aria-label="Due date" />
            {c.due ? <button disabled={ro} className={CHIP} onClick={() => onSave({ due: null })}>No date</button> : null}
          </div>
        </div>

        {shared ? (
          <div>
            <div className={LABEL + ' mb-1'}>Who</div>
            <div className="flex flex-wrap gap-1.5 mb-1.5">{c.assignees.map(e => <span key={e} className={CHIP}>{cap(first(people.find(p => p.email === e)?.name || e))}{!ro ? <button onClick={() => onSave({ assignees: c.assignees.filter(x => x !== e) })} aria-label={'Remove ' + e}><X className="w-3 h-3" /></button> : null}</span>)}</div>
            {!ro ? <input value={who} onChange={e => setWho(e.target.value)} placeholder="Type a name to add someone" className={FIELD} aria-label="Add a person" /> : null}
            {matches.length ? <div className="flex flex-wrap gap-1.5 mt-1.5">{matches.map(p => <button key={p.email} className={CHIP} onClick={() => { setWho(''); onSave({ assignees: [...c.assignees, p.email] }) }}><Plus className="w-3 h-3" />{p.name}</button>)}</div> : null}
          </div>
        ) : null}

        {team ? (
          <div>
            <div className={LABEL + ' mb-1'}>Property</div>
            <input defaultValue={c.property || ''} disabled={ro} onBlur={e => e.target.value !== (c.property || '') && onSave({ property: e.target.value })} className={FIELD} aria-label="Property" />
          </div>
        ) : null}

        <div>
          <div className={LABEL + ' mb-1'}>Notes</div>
          <textarea value={notes} onChange={e => setNotes(e.target.value)} onBlur={() => notes !== c.notes && onSave({ notes })} readOnly={ro} rows={4} className={FIELD} aria-label="Notes" />
        </div>

        {!team ? (
          <div>
            <div className={LABEL + ' mb-1'}>Subtasks</div>
            <div className="space-y-1">
              {c.subs.map(s => (
                <div key={s.id} className="flex items-center gap-2">
                  <button onClick={() => onSave({ subs: c.subs.map(x => x.id === s.id ? { ...x, done: !x.done } : x) })} aria-label={s.done ? 'Reopen subtask' : 'Finish subtask'}
                    className={`w-4 h-4 shrink-0 rounded border flex items-center justify-center ${s.done ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-strong'}`}>{s.done ? <Check className="w-3 h-3" /> : null}</button>
                  <span className={`flex-1 text-[13px] ${s.done ? 'line-through text-muted' : 'text-ink'}`}>{s.title}</span>
                  {s.due ? <span className="text-[11px] text-muted">{niceDate(s.due)}</span> : null}
                  <button onClick={() => onSave({ subs: c.subs.filter(x => x.id !== s.id) })} aria-label="Remove subtask" className="text-muted"><X className="w-3.5 h-3.5" /></button>
                </div>
              ))}
            </div>
            <form onSubmit={e => { e.preventDefault(); if (sub.trim()) { onSave({ subs: [...c.subs, { id: rid(), title: sub.trim(), done: false, due: null }] }); setSub('') } }} className="flex gap-2 mt-1.5">
              <input value={sub} onChange={e => setSub(e.target.value)} placeholder="Add a subtask" className={FIELD} aria-label="New subtask" />
              <button className={BTN} disabled={!sub.trim()}><Plus className="w-3.5 h-3.5" /></button>
            </form>
          </div>
        ) : null}

        <div>
          <div className={LABEL + ' mb-1'}>Links</div>
          <div className="space-y-1">
            {c.links.map(l => (
              <div key={l.id} className="flex items-center gap-2 text-[13px]">
                <a href={l.url} target={l.url.startsWith('/') ? undefined : '_blank'} rel="noreferrer" className="flex-1 truncate text-ink underline decoration-line inline-flex items-center gap-1">{l.url.startsWith('/') ? <Link2 className="w-3.5 h-3.5" /> : <ExternalLink className="w-3.5 h-3.5" />}{l.label}</a>
                {!ro ? <button onClick={() => dropLink(l.id)} aria-label="Remove link" className="text-muted"><X className="w-3.5 h-3.5" /></button> : null}
              </div>
            ))}
          </div>
          {!ro ? (
            <form onSubmit={e => { e.preventDefault(); addLink() }} className="flex gap-2 mt-1.5">
              <input value={url} onChange={e => setUrl(e.target.value)} placeholder="Paste a link (a Lighthouse page or any web address)" className={FIELD} aria-label="New link" />
              <button className={BTN} disabled={!url.trim()}><Plus className="w-3.5 h-3.5" /></button>
            </form>
          ) : null}
        </div>

        {team && (c.comments || c.photos) ? <Link href={'/tasks?classic=1&item=' + c.id} className="text-[12.5px] underline text-ink">{c.comments || 0} comments, {c.photos || 0} photos: open in Classic view</Link> : null}
        {!team && boards.length > 1 && canEdit ? (
          <div>
            <div className={LABEL + ' mb-1 flex items-center gap-1'}><ArrowRightLeft className="w-3 h-3" />Move to</div>
            <div className="flex flex-wrap gap-1.5">{boards.filter(b => b.id !== board?.id).map(b => <button key={b.id} className={CHIP} onClick={() => move(b.id)}>{b.kind === 'personal' ? 'My board' : b.name}</button>)}</div>
          </div>
        ) : null}
        {canEdit && !c.auto ? <button className={BTN + ' text-rose-700'} onClick={() => onDelete()}><Trash2 className="w-3.5 h-3.5" />{c.fromEmail ? 'Remove (closes it; the email stays)' : 'Delete'}</button> : null}
        {c.src ? <div className="text-[11px] text-muted">Added by {c.src}</div> : null}
      </div>
    </div>
  )
}

// ── Setup and settings ──────────────────────────────────────────────────────────────────────────
const SUGGESTED = ['Work', 'Personal', 'Finance', 'Health', 'Family', 'Projects']

function AreasEditor({ value, onChange }: { value: Area[]; onChange: (a: Area[]) => void }) {
  const [name, setName] = useState('')
  const addArea = (n: string) => { const v = n.trim(); if (!v || value.some(a => a.name.toLowerCase() === v.toLowerCase()) || value.length >= 12) return; onChange([...value, { id: '', name: v, color: AREA_COLORS[value.length % AREA_COLORS.length] }]); setName('') }
  return (
    <div>
      <div className="flex flex-wrap gap-1.5 mb-1.5">
        {value.map(a => <span key={a.name} className={CHIP}><Tag tone={a.color as Tone}>{a.name}</Tag><button onClick={() => onChange(value.filter(x => x !== a))} aria-label={'Remove ' + a.name}><X className="w-3 h-3" /></button></span>)}
        {SUGGESTED.filter(s => !value.some(a => a.name.toLowerCase() === s.toLowerCase())).map(s => <button key={s} className={CHIP + ' text-muted'} onClick={() => addArea(s)}><Plus className="w-3 h-3" />{s}</button>)}
      </div>
      <form onSubmit={e => { e.preventDefault(); addArea(name) }} className="flex gap-2">
        <input value={name} onChange={e => setName(e.target.value)} placeholder="Name an area, e.g. Stay ops" className={FIELD} aria-label="New area" />
        <button className={BTN} disabled={!name.trim()}><Plus className="w-3.5 h-3.5" /></button>
      </form>
    </div>
  )
}

function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <button type="button" onClick={() => onChange(!on)} className="w-full text-left flex items-start gap-3 rounded-lg border border-line p-3 hover:bg-app" aria-pressed={on}>
      <span className={`mt-0.5 w-9 h-5 rounded-full shrink-0 relative ${on ? 'bg-ink' : 'bg-slate-300'}`}><span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} /></span>
      <span><span className="block text-[13px] font-semibold text-ink">{label}</span><span className="block text-[12px] text-muted">{hint}</span></span>
    </button>
  )
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-label={title}>
      <button className="absolute inset-0 bg-black/30" onClick={onClose} aria-label="Close" />
      <div className="relative w-full sm:w-[520px] max-h-[92vh] overflow-y-auto bg-white rounded-t-2xl sm:rounded-2xl shadow-xl p-5 space-y-4">
        <div className="flex items-center justify-between"><h2 className="text-[17px] font-bold text-ink">{title}</h2><button onClick={onClose} className={BTN} aria-label="Close"><X className="w-4 h-4" /></button></div>
        {children}
      </div>
    </div>
  )
}

function SetupModal({ board, googleConnected, money, people, onClose, onSaved }: { board: Board | null; googleConnected: boolean; money: Home['money']; people: Person[]; onClose: () => void; onSaved: () => void }) {
  const first = !board?.settings?.setupDone
  const [name, setName] = useState(board?.name || 'To Do')
  const [areas, setAreas] = useState<Area[]>(board?.areas || [])
  const [gmail, setGmail] = useState(board?.settings?.gmail ?? false)
  const [summaries, setSummaries] = useState(board?.settings?.summaries ?? true)
  const [slack, setSlack] = useState(board?.settings?.slack ?? false)
  const [emoji, setEmoji] = useState(board?.settings?.slackEmoji || 'pushpin')
  const [work, setWork] = useState(board?.settings?.work ?? false)
  const [moneyOn, setMoneyOn] = useState((board?.settings?.money ?? false) && money.allowed)
  const [rollover, setRollover] = useState(board?.settings?.rollover ?? true)
  const [moneyPeople, setMoneyPeople] = useState<string[]>(money.people || [])
  const [who, setWho] = useState('')
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState('')
  const [suggesting, setSuggesting] = useState(false)
  const [err, setErr] = useState('')
  // CLAUDE SUGGESTS (from the person's role and the tabs they can open): the areas, and which sources fit. Asked once on a
  // first setup with no areas yet; the person can take, change or drop any of it.
  const suggest = useCallback(async () => {
    setSuggesting(true)
    const r = await send('/api/boards', { action: 'suggest' })
    setSuggesting(false)
    if (!r.ok) { setErr(r.error || 'No suggestion right now.'); return }
    const got: string[] = Array.isArray(r.areas) ? r.areas : []
    setAreas(cur => { const out = [...cur]; for (const n of got) if (out.length < 12 && !out.some(x => x.name.toLowerCase() === String(n).toLowerCase())) out.push({ id: '', name: String(n), color: AREA_COLORS[out.length % AREA_COLORS.length] }); return out })
    const src: string[] = Array.isArray(r.sources) ? r.sources : []
    if (src.includes('gmail')) setGmail(true)
    if (src.includes('slack')) setSlack(true)
    if (src.includes('work')) setWork(true)
    if (src.includes('money') && money.allowed) setMoneyOn(true)
    setHint((r.by === 'claude' ? 'Claude: ' : '') + String(r.why || ''))
  }, [money.allowed])
  useEffect(() => { if (first && !(board?.areas || []).length) suggest() }, [first, board, suggest])
  const saveMoneyPeople = async (next: string[]) => {
    const prev = moneyPeople
    setMoneyPeople(next)
    const r = await send('/api/boards', { action: 'money-people', people: next })
    if (!r.ok) { setMoneyPeople(prev); setErr(r.error || 'Could not save.') } else if (Array.isArray(r.people)) setMoneyPeople(r.people)
  }
  const whoMatches = who.trim() ? people.filter(p => !moneyPeople.includes(p.email) && (p.name + ' ' + p.email).toLowerCase().includes(who.trim().toLowerCase())).slice(0, 6) : []
  const save = async (thenConnect: boolean) => {
    setBusy(true)
    const r = await send('/api/boards', { action: 'setup', name, areas, settings: { gmail, summaries, rollover, slack, slackEmoji: emoji, work, money: moneyOn } })
    setBusy(false)
    if (!r.ok) { setErr(r.error || 'Could not save.'); return }
    if (thenConnect) { window.location.href = '/api/google/auth?scopes=mail'; return }
    onSaved()
  }
  const needConnect = gmail && (!googleConnected || board?.settings?.gmailStatus && board.settings.gmailStatus !== 'ok')
  const hintOf = (k: SourceKey) => SOURCES.find(x => x.key === k)?.hint || ''
  return (
    <Modal title={first ? 'Set up My board' : 'My board settings'} onClose={onClose}>
      {first ? <p className="text-[13px] text-muted">Your own to-do board. Only you see it. A few quick choices; change any of them later with the gear.</p> : null}
      <div><div className={LABEL + ' mb-1'}>1. Name it</div><input value={name} onChange={e => setName(e.target.value)} className={FIELD} aria-label="Board name" /></div>
      <div>
        <div className="flex items-center justify-between mb-1"><div className={LABEL}>2. Your areas</div>
          <button type="button" className={CHIP + ' h-7'} onClick={suggest} disabled={suggesting}>{suggesting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}Suggest from my role</button></div>
        <p className="text-[12px] text-muted mb-1.5">{hint || 'The parts of your work you want to filter by. Pick some or type your own.'}</p>
        <AreasEditor value={areas} onChange={setAreas} />
      </div>
      <div className="space-y-2">
        <div className={LABEL}>3. What becomes a card</div>
        <p className="text-[12px] text-muted">Read only, every hour 7 AM to 7 PM. Nothing is sent, posted or changed for you.</p>
        <Toggle on={gmail} onChange={setGmail} label="Email" hint={hintOf('gmail')} />
        <Toggle on={slack} onChange={setSlack} label="Slack" hint={hintOf('slack')} />
        {slack ? (
          <div className="pl-3">
            <div className="text-[12px] text-muted mb-1">React with this to make a message a card:</div>
            <div className="flex flex-wrap gap-1.5">{SLACK_EMOJI_CHOICES.map(e => <button type="button" key={e} className={chip(emoji === e)} onClick={() => setEmoji(e)}>:{e}:</button>)}</div>
          </div>
        ) : null}
        <Toggle on={work} onChange={setWork} label="Lighthouse work" hint={hintOf('work')} />
        {money.allowed ? <Toggle on={moneyOn} onChange={setMoneyOn} label="Revenue App" hint={hintOf('money')} />
          : <div className="rounded-lg border border-line p-3 text-[12px] text-muted"><span className="font-semibold text-ink">Revenue App</span> · not turned on for you. Jon decides who gets money data.</div>}
        {gmail || slack ? <Toggle on={summaries} onChange={setSummaries} label="Claude line on email and Slack cards" hint="Claude writes where each one stands and whose move it is. Never a guest name or a door code." /> : null}
      </div>
      <div className="space-y-2">
        <div className={LABEL}>4. Roll-over</div>
        <Toggle on={rollover} onChange={setRollover} label="Unfinished cards move to today" hint="A card past its date moves to today, so nothing goes stale quietly. Its first date is kept." />
      </div>
      {money.canSet ? (
        <div className="space-y-1.5 rounded-lg border border-line p-3">
          <div className={LABEL}>Money data on boards · only you see this</div>
          <p className="text-[12px] text-muted">Only these people can turn on the Revenue App source. Everyone else’s board never shows revenue, budget or profit, and their Claude lines leave money out. Saved as soon as you tap.</p>
          <div className="flex flex-wrap gap-1.5">{moneyPeople.map(e => <span key={e} className={CHIP}>{people.find(p => p.email === e)?.name || e}<button type="button" onClick={() => saveMoneyPeople(moneyPeople.filter(x => x !== e))} aria-label={'Remove ' + e}><X className="w-3 h-3" /></button></span>)}</div>
          <input value={who} onChange={e => setWho(e.target.value)} placeholder="Type a name to add someone" className={FIELD} aria-label="Add a person to the money list" />
          {whoMatches.length ? <div className="flex flex-wrap gap-1.5">{whoMatches.map(p => <button type="button" key={p.email} className={CHIP} onClick={() => { setWho(''); saveMoneyPeople([...moneyPeople, p.email]) }}><Plus className="w-3 h-3" />{p.name}</button>)}</div> : null}
        </div>
      ) : null}
      {err ? <div className="text-[12.5px] text-rose-700">{err}</div> : null}
      <div className="flex gap-2 justify-end">
        {needConnect ? <button className={BTN_DARK} disabled={busy} onClick={() => save(true)}><Mail className="w-3.5 h-3.5" />Save and connect Gmail</button>
          : <button className={BTN_DARK} disabled={busy} onClick={() => save(false)}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}{first ? 'Start my board' : 'Save'}</button>}
      </div>
    </Modal>
  )
}

function SharedModal({ board, people, me, onClose, onSaved }: { board: Board | null; people: Person[]; me: string; onClose: () => void; onSaved: (gone: boolean, id?: string) => void }) {
  const [name, setName] = useState(board?.name || '')
  const [areas, setAreas] = useState<Area[]>(board?.areas || [])
  const [members, setMembers] = useState<string[]>(board?.members || [])
  const [who, setWho] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const matches = who.trim() ? people.filter(p => p.email !== me && !members.includes(p.email) && (p.name + ' ' + p.email).toLowerCase().includes(who.trim().toLowerCase())).slice(0, 6) : []
  const save = async () => {
    setBusy(true)
    const r = board ? await send('/api/boards', { action: 'update', id: board.id, name, areas, members }) : await send('/api/boards', { action: 'create', name, areas, members })
    setBusy(false)
    if (!r.ok) { setErr(r.error || 'Could not save.'); return }
    onSaved(false, r.board?.id)
  }
  const remove = async () => {
    setBusy(true)
    const r = await send('/api/boards', { action: 'remove', id: board!.id })
    setBusy(false)
    if (!r.ok) { setErr(r.error || 'Could not delete.'); return }
    onSaved(true)
  }
  return (
    <Modal title={board ? 'Board settings' : 'New shared board'} onClose={onClose}>
      <div><div className={LABEL + ' mb-1'}>Name</div><input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Leadership, Miami ops, Owner onboarding" className={FIELD} aria-label="Board name" /></div>
      <div>
        <div className={LABEL + ' mb-1'}>Shared with</div>
        <div className="flex flex-wrap gap-1.5 mb-1.5">{members.map(e => <span key={e} className={CHIP}>{people.find(p => p.email === e)?.name || e}<button onClick={() => setMembers(members.filter(x => x !== e))} aria-label={'Remove ' + e}><X className="w-3 h-3" /></button></span>)}</div>
        <input value={who} onChange={e => setWho(e.target.value)} placeholder="Type a name to share with someone" className={FIELD} aria-label="Add a person" />
        {matches.length ? <div className="flex flex-wrap gap-1.5 mt-1.5">{matches.map(p => <button key={p.email} className={CHIP} onClick={() => { setMembers([...members, p.email]); setWho('') }}><Plus className="w-3 h-3" />{p.name}</button>)}</div> : null}
        <p className="text-[12px] text-muted mt-1">Everyone here sees and edits the cards. Only you change the name, areas and who it is shared with.</p>
      </div>
      <div><div className={LABEL + ' mb-1'}>Areas</div><AreasEditor value={areas} onChange={setAreas} /></div>
      {err ? <div className="text-[12.5px] text-rose-700">{err}</div> : null}
      <div className="flex gap-2 justify-between">
        {board ? <button className={BTN + ' text-rose-700'} disabled={busy} onClick={remove}><Trash2 className="w-3.5 h-3.5" />Delete board</button> : <span />}
        <button className={BTN_DARK} disabled={busy || !name.trim()} onClick={save}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}{board ? 'Save' : 'Create'}</button>
      </div>
    </Modal>
  )
}
