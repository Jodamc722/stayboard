'use client'
// ONE BOARD, whichever it is: My board, a shared board, Tasks & Projects. They look and work alike (Jon, 2026-12-12:
// "make it good… visually improved as well and this should be for all boards").
//   · THE HEADER is calm: the open count, and Late / Today as filters. One primary button (Add). On a phone the rest
//     (Check now, Classic view, settings, Leave) folds into the gear.
//   · ADDING keeps you in the box: the card lands in Unassigned (or the priority picked beside the box) and a strip
//     says where, with Open. Nothing jumps open.
//   · LANES have a coloured accent per priority and a count. A fresh board shows one empty state; once it has cards,
//     empty lanes hide except Unassigned. Anything late sits in a rose Late section at the top, whatever its lane.
//   · A TAP IS NEVER UNDONE BY A SLOW READ: every local change bumps a counter, and a read that started before it (or
//     while a save is still out) is dropped. The board re-reads every minute and when the tab comes back.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Plus, Check, X, Settings, Search, Loader2, Users, Lock, RefreshCw, ArrowUpRight, ListChecks, LogOut, AlertTriangle, Camera, SlidersHorizontal } from 'lucide-react'
import { LeanHead, Pill } from '@/components/lean'
import { BUCKETS, TEAM_LANES, PRIORITIES, priorityLanePatch, type Area, type Media } from '@/lib/boards-rules'
import { SOURCES } from '@/lib/boards-sources-rules'
import { DESK_AGENTS, type FeedEvent } from '@/lib/agent-desk'
import { ADD_LANES as TEAM_ADD_KINDS } from '@/lib/board-rules'
import {
  type Card, type Board, type Person, type Lane, type SortKey, SORTS, BTN, BTN_DARK, FIELD, STRIP, chip, send, friendly, first, cap,
  todayET, addDays, lateSince, sortBy, PRIO_LOOK, TEAM_PRIO_LOOK, fromTeam, fromMine, ConfirmButton,
} from './shared'
import { Row } from './Row'
import { Drawer } from './Drawer'
import { ListView, type BoardTab } from './ListView'

type DueFilter = 'any' | 'late' | 'today' | 'week'
type Flash = { text: string; act?: { label: string; fn: () => void } }
const SORT_KEY = 'boards.sort'
const TAB_KEY = 'boards.tab'
const LANE_BAR: Record<string, string> = { inbox: 'bg-slate-300', air: 'bg-slate-200', claude: 'bg-violet-400', normal: 'bg-slate-300' }

export function BoardView({ board, team, canEdit, me, people, title, areas, boards, initialCard, onSettings, onLeave, feed, onAgents }: {
  board?: Board; team?: boolean; canEdit: boolean; me: string; people: Person[]; title: string; areas: Area[]; boards: Board[]; initialCard: string | null
  onSettings?: () => void; onLeave?: () => void; feed?: ReactNode; onAgents?: () => void
}) {
  const isTeam = !!team
  const [cards, setCards] = useState<Card[] | null>(null)
  const [loadErr, setLoadErr] = useState('')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')          // what Check now found (a source that could not be read)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [area, setArea] = useState<string>('all')
  const [q, setQ] = useState('')
  const [showDone, setShowDone] = useState(false)
  const [due, setDue] = useState<DueFilter>('any')
  const [mine, setMine] = useState(false)
  const [sort, setSort] = useState<SortKey>('priority')
  const [openId, setOpenId] = useState<string | null>(initialCard)
  const [adding, setAdding] = useState('')
  const [addPrio, setAddPrio] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const [more, setMore] = useState(false)
  const [desk, setDesk] = useState(false)       // this is the agent desk owner's board: cards can go to his agents
  // My board opens as the list (sections by date); Board is the priority lanes. Shared boards and Tasks & Projects keep lanes.
  const [tab, setTab] = useState<BoardTab>('list')
  const [askFocus, setAskFocus] = useState(false) // the card was opened from an Ask button: focus its Ask box
  const seq = useRef(0)            // bumped by every change made here
  const pending = useRef(0)        // saves not answered yet
  const pushed = useRef(false)     // this page pushed ?card= (so Back closes the card)
  const addRef = useRef<HTMLInputElement | null>(null)
  const t = todayET()
  const lanes: Lane[] = isTeam ? TEAM_LANES.map(l => ({ id: l.id, name: l.name, hint: '' })) : BUCKETS.map(b => ({ id: b.id, name: b.name, hint: b.hint }))
  const keepLane = isTeam ? 'normal' : 'inbox'
  const areaOf = (id: string | null) => areas.find(a => a.id === id) || null
  const isShared = isTeam || board?.kind === 'shared'

  useEffect(() => { try { const s = window.localStorage.getItem(SORT_KEY) as SortKey; if (SORTS.some(x => x.key === s)) setSort(s) } catch { /* fine */ } }, [])
  useEffect(() => { try { if (window.localStorage.getItem(TAB_KEY) === 'board') setTab('board') } catch { /* fine */ } }, [])
  const chooseTab = (x: BoardTab) => { setTab(x); try { window.localStorage.setItem(TAB_KEY, x) } catch { /* fine */ } }
  const chooseSort = (s: SortKey) => { setSort(s); try { window.localStorage.setItem(SORT_KEY, s) } catch { /* fine */ } }

  // ── reading ─────────────────────────────────────────────────────────────────────────────────
  const load = useCallback(async (quiet = false) => {
    const at = seq.current
    const url = isTeam ? '/api/leadership' : '/api/boards/cards?board=' + encodeURIComponent(board!.id)
    let r: any = null, why = ''
    try { const res = await fetch(url, { cache: 'no-store' }); r = await res.json().catch(() => null); if (!r) why = 'Could not load the board (' + res.status + ').' } catch (e) { why = friendly(e) }
    if (!r || r.ok === false) { if (!quiet) setLoadErr(String(r?.error || why || 'Could not load the board.')); return }
    // A tap since this read started, or a save still out: this copy may be older than the screen. The next read carries it.
    if (seq.current !== at || pending.current > 0) return
    setLoadErr('')
    // My boards: a card linked to an Agent desk task carries `agent`, an approvals card `approvals` (lib/boards-agents).
    setCards(isTeam ? (r.items || []).map(fromTeam) : (r.cards || []).map((x: any) => ({ ...fromMine(x), agent: x.agent || null, approvals: !!x.approvals })))
    if (!isTeam) setDesk(!!r.agentDesk)
  }, [isTeam, board])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') load(true) }
    const i = window.setInterval(again, 60_000)
    document.addEventListener('visibilitychange', again)
    return () => { window.clearInterval(i); document.removeEventListener('visibilitychange', again) }
  }, [load])
  useEffect(() => { if (!flash) return; const i = window.setTimeout(() => setFlash(null), 8000); return () => window.clearTimeout(i) }, [flash])

  // ── saving ──────────────────────────────────────────────────────────────────────────────────
  /** One change: shown at once (lane and priority kept in step as the server does), written behind, re-read after. */
  const save = useCallback(async (id: string, patch: Partial<Card>) => {
    seq.current++; pending.current++
    setCards(cs => (cs || []).map(c => {
      if (c.id !== id) return c
      const next: Card = { ...c, ...patch }
      if (!isTeam && (patch.lane !== undefined || patch.priority !== undefined)) {
        const pl = priorityLanePatch({ bucket: c.lane, priority: c.priority }, { bucket: patch.lane, priority: patch.priority })
        if (pl.bucket) next.lane = pl.bucket
        if (pl.priority !== undefined) next.priority = pl.priority
      }
      if (patch.done !== undefined) next.doneAt = patch.done ? new Date().toISOString() : null
      return next
    }))
    let r: { ok: boolean; error?: string }
    if (isTeam) {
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
      for (const k of ['title', 'notes', 'area', 'assignees', 'links', 'subs', 'done', 'priority'] as const) if (patch[k] !== undefined) b[k] = patch[k]
      if (patch.lane !== undefined) b.bucket = patch.lane
      if (patch.due !== undefined) b.due = patch.due
      r = await send('/api/boards/cards', b)
    }
    pending.current--
    if (!r.ok) setErr(r.error || 'Could not save.')
    if (pending.current === 0) load(true)
  }, [isTeam, board, load])
  const setMedia = useCallback((id: string, media: Media[] | ((prev: Media[]) => Media[])) => { seq.current++; setCards(cs => (cs || []).map(c => (c.id === id ? { ...c, media: typeof media === 'function' ? media(c.media || []) : media } : c))) }, [])

  const toggleDone = (c: Card) => {
    save(c.id, { done: !c.done })
    if (!c.done) setFlash({ text: 'Done: ' + c.title, act: { label: 'Undo', fn: () => { setFlash(null); save(c.id, { done: false }) } } })
    else setFlash(null)
  }

  // ── a card opens with ?card= pushed, so a phone's Back closes it ─────────────────────────────
  const openRef = useRef<string | null>(initialCard)
  openRef.current = openId
  const openCard = useCallback((id: string, ask = false) => {
    setAskFocus(ask)
    // Already open (a double tap): no second history entry, or Back would land on the card again.
    if (openRef.current === id) return
    setOpenId(id)
    try { const u = new URL(window.location.href); u.searchParams.set('card', id); window.history.pushState({ card: id }, '', u.toString()); pushed.current = true } catch { /* fine */ }
  }, [])
  const refocus = (id: string | null) => { if (id) window.setTimeout(() => { (document.querySelector('[data-row="' + id + '"]') as HTMLElement | null)?.focus() }, 30) }
  const closeCard = useCallback(() => {
    const id = openId
    setOpenId(null)
    if (pushed.current) { pushed.current = false; window.history.back() }
    else { try { const u = new URL(window.location.href); if (u.searchParams.has('card')) { u.searchParams.delete('card'); window.history.replaceState(null, '', u.toString()) } } catch { /* fine */ } }
    refocus(id)
  }, [openId])
  useEffect(() => {
    const pop = () => { const id = new URL(window.location.href).searchParams.get('card'); pushed.current = !!id; setOpenId(id) }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])

  // ── adding ──────────────────────────────────────────────────────────────────────────────────
  const add = async () => {
    const title = adding.trim()
    if (!title) return
    setAdding(''); setBusy('add')
    const a = area !== 'all' ? area : null
    const r = isTeam
      ? await send('/api/leadership', { action: 'add', title, lane: a && (TEAM_ADD_KINDS as readonly string[]).includes(a) ? a : 'Tasks', priority: addPrio || 'normal' })
      : await send('/api/boards/cards', { action: 'add', board: board!.id, title, area: a, ...(addPrio ? { priority: addPrio } : {}) })
    setBusy('')
    addRef.current?.focus()
    if (!r.ok) { setAdding(title); setErr(r.error || 'Could not add.'); return }
    const where = isTeam ? TEAM_LANES.find(l => l.id === (addPrio || 'normal'))?.name || 'Normal' : BUCKETS.find(b => b.id === (addPrio || 'inbox'))?.name || 'Unassigned'
    setAddPrio(null)
    await load(true)
    setFlash({ text: 'Added to ' + where, act: r.id ? { label: 'Open', fn: () => { setFlash(null); openCard(String(r.id)) } } : undefined })
  }
  /** The list's + Add task and the Ask bar: one card with no date and no area. The id, or null when it failed. */
  const addTitle = async (title: string): Promise<string | null> => {
    const r = await send('/api/boards/cards', { action: 'add', board: board!.id, title, area: null })
    if (!r.ok || !r.id) { setErr(r.error || 'Could not add.'); return null }
    await load(true)
    setFlash({ text: 'Added: ' + title, act: { label: 'Open', fn: () => { setFlash(null); openCard(String(r.id)) } } })
    return String(r.id)
  }
  const remove = async (id: string) => {
    closeCard()
    seq.current++
    setCards(cs => (cs || []).filter(c => c.id !== id))
    const r = isTeam ? await send('/api/leadership', { action: 'delete', id }) : await send('/api/boards/cards', { action: 'delete', board: board!.id, id })
    if (!r.ok) setErr(r.error || 'Could not delete.')
    load(true)
  }
  const sweep = async () => {
    setBusy('sweep'); setMore(false)
    const r = await send('/api/boards', { action: 'sweep' })
    setBusy('')
    if (!r.ok) { setErr(r.error || 'Could not check.'); return }
    const why = [r.mail && r.mail !== 'ok' ? 'Email: ' + r.mail : '', ...Object.entries(r.sources || {}).filter(([, v]) => !String(v).startsWith('ok')).map(([k, v]) => (SOURCES.find(x => x.key === k)?.label || k) + ': ' + v)].filter(Boolean)
    setNote(why.join(' · '))
    if (!why.length) setFlash({ text: 'Checked. The board is up to date.' })
    load(true)
  }

  // ── what shows ──────────────────────────────────────────────────────────────────────────────
  const all = cards || []
  const open = all.filter(c => !c.done)
  const isLate = (c: Card) => !!lateSince(c, t)
  const nLate = open.filter(isLate).length
  const nToday = open.filter(c => c.due === t && !isLate(c)).length
  const weekEnd = addDays(t, 6)
  const fold = (s: string) => s.toLowerCase()
  const filtering = !!q.trim() || area !== 'all' || due !== 'any' || mine || showDone
  const shown = useMemo(() => sortBy(all.filter(c => (showDone ? c.done : !c.done)
    && (area === 'all' || c.area === area)
    && (!mine || c.assignees.includes(me))
    && (due === 'any' || (due === 'late' ? !!lateSince(c, t) : due === 'today' ? c.due === t : !!c.due && c.due <= weekEnd))
    && (!q.trim() || fold([c.title, c.notes, c.summary || '', c.property || '', ...c.assignees, ...c.subs.map(s => s.title), ...c.media.map(m => m.name)].join(' ')).includes(fold(q.trim())))),
  sort, isTeam), [all, showDone, area, mine, me, due, t, weekEnd, q, sort, isTeam]) // eslint-disable-line react-hooks/exhaustive-deps
  const lateRows = showDone ? [] : shown.filter(isLate)
  const rest = showDone ? shown : shown.filter(c => !isLate(c))
  const openCardObj = all.find(c => c.id === openId) || null
  const allRef = useRef(all); allRef.current = all   // the drawer's last save on its way out checks the card is still here
  const mail = board?.kind === 'personal' ? board.settings : null
  const anySource = !!mail && (mail.gmail || mail.slack || mail.work || mail.money)
  const warnings: { key: string; text: string; link?: { href: string; label: string } }[] = []
  if (mail?.gmail && mail.gmailStatus && mail.gmailStatus !== 'ok') warnings.push({ key: 'gmail', text: 'Email: ' + mail.gmailStatus, link: { href: '/api/google/auth?scopes=mail', label: 'Connect Gmail' } })
  if (mail) for (const [k, v] of Object.entries(mail.sourceStatus || {})) if ((mail as any)[k] && v && !String(v).startsWith('ok')) warnings.push({ key: k, text: (SOURCES.find(x => x.key === k)?.label || k) + ': ' + v })
  if (note) warnings.push({ key: 'sweep', text: note })
  const canToggle = (c: Card) => canEdit || c.assignees.includes(me)
  const look = isTeam ? TEAM_PRIO_LOOK : PRIO_LOOK
  const addChoices = isTeam ? [{ id: 'urgent', name: 'Urgent' }, { id: 'high', name: 'High' }, { id: 'low', name: 'Low' }] : PRIORITIES.map(p => ({ id: p.id as string, name: p.name as string }))
  const clearFilters = () => { setArea('all'); setQ(''); setDue('any'); setMine(false); setShowDone(false) }

  const rowsOf = (list: Card[], section: string) => list.map(c => (
    <Row key={c.id} c={c} t={t} section={section} team={isTeam} board={board?.id || null} area={areaOf(c.area)} me={me} canToggle={canToggle(c)}
      onOpen={() => openCard(c.id)} onDone={() => toggleDone(c)} />
  ))
  const section = (id: string, name: string, bar: string, list: Card[], hint?: string, empty?: ReactNode) => (
    <section key={id} aria-label={name}>
      <div className="flex items-center gap-2 mb-1.5 px-0.5 min-w-0">
        <span className={`w-1 h-4 rounded-full shrink-0 ${bar}`} aria-hidden="true" />
        <h2 className="text-[13.5px] font-bold text-ink whitespace-nowrap">{name}</h2>
        <span className="text-[12px] font-semibold text-muted tabular-nums">{list.length}</span>
        {hint ? <span className="text-[11.5px] text-muted hidden sm:inline truncate">{hint}</span> : null}
      </div>
      <div className={`rounded-xl border bg-white divide-y divide-line/70 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${id === 'late' ? 'border-rose-200' : 'border-line'}`}>
        {list.length ? rowsOf(list, id) : <div className="px-4 py-3 text-[12.5px] text-muted">{empty}</div>}
      </div>
    </section>
  )

  // ── header actions: inline on a desktop, folded into the gear on a phone ────────────────────
  const checkNow = anySource ? (cls: string) => <button type="button" className={cls} onClick={sweep} disabled={busy === 'sweep'} title="Check your sources now (email, Slack, Lighthouse work, Revenue App) and refresh the Claude lines">{busy === 'sweep' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}Check now</button> : null
  const classic = isTeam ? (cls: string) => <Link href="/tasks?classic=1" className={cls} title="The full Tasks & Projects screen: meeting notes into tasks, photos, comments, offline listings">Classic view</Link> : null
  const menuItem = 'w-full justify-start ' + BTN
  const phoneItems = [checkNow, classic].filter(Boolean).length + (onLeave ? 1 : 0)

  const drawerEl = openCardObj ? <Drawer key={openCardObj.id} c={openCardObj} team={isTeam} board={board} boards={boards} canEdit={canEdit} canToggle={canToggle(openCardObj)} lanes={lanes} areas={areas} people={people} me={me} desk={desk} askFocus={askFocus} hideLane={!isShared && tab === 'list'}
        onClose={closeCard} onSave={p => { if (!allRef.current.some(x => x.id === openCardObj.id)) return; save(openCardObj.id, p); if (p.done === true) setFlash({ text: 'Done: ' + openCardObj.title, act: { label: 'Undo', fn: () => { setFlash(null); save(openCardObj.id, { done: false }) } } }) }}
        onDelete={() => remove(openCardObj.id)} onMoved={() => { closeCard(); load(true) }} onError={setErr} reload={() => load(true)} onMedia={m => setMedia(openCardObj.id, m)} /> : null
  const errEl = err ? (
    <div role="alert" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800 flex items-center gap-2">
      <span className="flex-1 min-w-0 break-words">{err}</span>
      <button type="button" onClick={() => setErr('')} aria-label="Dismiss" className="w-8 h-8 shrink-0 inline-flex items-center justify-center"><X className="w-3.5 h-3.5" /></button>
    </div>
  ) : null

  // ── My board: the list (sections by date) unless the person picked Board (the lanes) ─────────
  if (!isShared && board && tab === 'list') {
    const warnEl = warnings.length ? (
      <div className="mb-3 rounded-xl border border-line bg-[#FAF6EF] px-3 py-2 text-[12.5px] text-[#0A175F] flex items-start gap-2">
        <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
        <ul className="flex-1 min-w-0 space-y-0.5">{warnings.map(w => <li key={w.key} className="break-words">{w.text}{w.link ? <> <a className="underline font-semibold" href={w.link.href}>{w.link.label}</a></> : null}</li>)}</ul>
        {note ? <button type="button" onClick={() => setNote('')} aria-label="Dismiss" className="w-6 h-6 -m-0.5 shrink-0 inline-flex items-center justify-center"><X className="w-3.5 h-3.5" /></button> : null}
      </div>
    ) : null
    return (
      <div>
        {errEl}
        {flash ? (
          <div role="status" className="mx-auto max-w-[1240px] mb-3 rounded-xl bg-[#F3EADB] px-3 py-1 text-[12.5px] text-[#0A175F] flex items-center gap-2">
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{flash.text}</span>
            {flash.act ? <button type="button" onClick={flash.act.fn} className="font-semibold underline shrink-0 px-2 h-8">{flash.act.label}</button> : null}
            <button type="button" onClick={() => setFlash(null)} aria-label="Dismiss" className="shrink-0 w-8 h-8 inline-flex items-center justify-center opacity-70 hover:opacity-100"><X className="w-3.5 h-3.5" /></button>
          </div>
        ) : <div role="status" className="sr-only" />}
        {!cards ? (
          loadErr ? (
            <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-800 flex items-center gap-3 flex-wrap">
              <span className="flex-1 min-w-0">Could not load this board. {loadErr}</span>
              <button type="button" className={BTN} onClick={() => { setLoadErr(''); load() }}><RefreshCw className="w-3.5 h-3.5" />Try again</button>
            </div>
          ) : <div className="flex items-center gap-2 text-muted text-[13px] py-6"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
        ) : (
          <ListView board={board} cards={all as any} t={t} areas={areas} me={me} desk={desk} canEdit={canEdit} canToggle={canToggle} tab={tab} onTab={chooseTab}
            onOpen={openCard} onDone={toggleDone} onAdd={addTitle} onSettings={onSettings} onAgents={onAgents} onError={setErr} reload={() => load(true)} warnings={warnEl} />
        )}
        {drawerEl}
      </div>
    )
  }

  return (
    <div>
      <LeanHead title={title} icon={isShared ? <Users className="w-5 h-5 text-muted" /> : <Lock className="w-5 h-5 text-muted" />}
        sub={isTeam ? 'Shared with the team · the briefs read this board' : board?.kind === 'shared' ? 'Shared · ' + [board.owner_email, ...board.members].map(first).map(cap).join(', ') : 'Only you see this board'}>
        {!isShared ? <button type="button" className={BTN} onClick={() => chooseTab('list')} title="Sections by date">List view</button> : null}
        <Pill title="Open cards">{open.length} open</Pill>
        {nLate ? <Pill tone="rose" title={due === 'late' ? 'Show everything' : 'Show only what is late'} onClick={() => { setDue(due === 'late' ? 'any' : 'late'); setShowDone(false) }}>{nLate} late{due === 'late' ? ' ✓' : ''}</Pill> : null}
        {nToday ? <Pill tone="amber" title={due === 'today' ? 'Show everything' : 'Show only what is due today'} onClick={() => { setDue(due === 'today' ? 'any' : 'today'); setShowDone(false) }}>{nToday} today{due === 'today' ? ' ✓' : ''}</Pill> : null}
        <span className="hidden sm:inline-flex items-center gap-1.5">
          {checkNow?.(BTN)}
          {classic?.(BTN)}
          {onSettings ? <button type="button" className={BTN + ' w-9 px-0'} onClick={onSettings} aria-label="Board settings" title="Board settings"><Settings className="w-4 h-4" /></button> : null}
          {onLeave ? <ConfirmButton label="Leave" yes="Yes, leave it" icon={<LogOut className="w-3.5 h-3.5" />} onYes={onLeave} className={BTN} /> : null}
        </span>
        {phoneItems || onSettings ? (
          <span className="sm:hidden relative">
            <button type="button" className={BTN + ' w-9 px-0'} aria-label={phoneItems ? 'More' : 'Board settings'} aria-expanded={phoneItems ? more : undefined}
              onClick={() => (phoneItems ? setMore(!more) : onSettings?.())}><Settings className="w-4 h-4" /></button>
            {more ? (
              <>
                <button type="button" className="fixed inset-0 z-30 cursor-default" aria-label="Close menu" tabIndex={-1} onClick={() => setMore(false)} />
                <div className="absolute right-0 top-full mt-1 z-40 w-60 rounded-xl border border-line bg-white shadow-lg p-1.5 flex flex-col gap-1">
                  {checkNow?.(menuItem)}
                  {classic?.(menuItem)}
                  {onSettings ? <button type="button" className={menuItem} onClick={() => { setMore(false); onSettings() }}><Settings className="w-3.5 h-3.5" />Board settings</button> : null}
                  {onLeave ? <ConfirmButton label="Leave this board" yes="Yes, leave it" icon={<LogOut className="w-3.5 h-3.5" />} onYes={() => { setMore(false); onLeave() }} className={menuItem} /> : null}
                </div>
              </>
            ) : null}
          </span>
        ) : null}
      </LeanHead>

      {err ? (
        <div role="alert" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800 flex items-center gap-2">
          <span className="flex-1 min-w-0 break-words">{err}</span>
          <button type="button" onClick={() => setErr('')} aria-label="Dismiss" className="w-8 h-8 shrink-0 inline-flex items-center justify-center"><X className="w-3.5 h-3.5" /></button>
        </div>
      ) : null}
      {warnings.length ? (
        <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <ul className="flex-1 min-w-0 space-y-0.5">{warnings.map(w => <li key={w.key} className="break-words">{w.text}{w.link ? <> <a className="underline font-semibold" href={w.link.href}>{w.link.label}</a></> : null}</li>)}</ul>
          {note ? <button type="button" onClick={() => setNote('')} aria-label="Dismiss" className="w-6 h-6 -m-0.5 shrink-0 inline-flex items-center justify-center"><X className="w-3.5 h-3.5" /></button> : null}
        </div>
      ) : null}

      {canEdit ? (
        <form onSubmit={e => { e.preventDefault(); add() }} className="mb-3 rounded-xl border border-line bg-white p-2 flex flex-wrap items-center gap-2 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
          <input ref={addRef} value={adding} onChange={e => setAdding(e.target.value)} placeholder={isTeam ? 'Add a task and press Enter' : 'Add a card and press Enter'}
            className={FIELD + ' h-10 flex-1 min-w-0 basis-40'} aria-label="New card" enterKeyHint="done" />
          <div className="order-3 sm:order-2 w-full sm:w-auto flex items-center gap-1" role="group" aria-label="Priority for the new card">
            <span className="text-[12px] text-muted mr-0.5">Priority</span>
            {addChoices.map(p => <button type="button" key={p.id} aria-pressed={addPrio === p.id} onClick={() => setAddPrio(addPrio === p.id ? null : p.id)}
              className={chip(addPrio === p.id) + ' h-8'}>{look[p.id] ? <span className={`w-2 h-2 rounded-full ${look[p.id].bar}`} /> : null}{p.name}</button>)}
          </div>
          <button className={BTN_DARK + ' order-2 sm:order-3 h-10 lh-primary'} disabled={!adding.trim() || busy === 'add'}>{busy === 'add' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-4 h-4" />}Add</button>
        </form>
      ) : null}

      {flash ? (
        <div role="status" className="mb-3 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-1 text-[12.5px] text-emerald-900 flex items-center gap-2">
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{flash.text}</span>
          {flash.act ? <button type="button" onClick={flash.act.fn} className="font-semibold underline shrink-0 px-2 h-8">{flash.act.label}</button> : null}
          <button type="button" onClick={() => setFlash(null)} aria-label="Dismiss" className="shrink-0 w-8 h-8 inline-flex items-center justify-center opacity-70 hover:opacity-100"><X className="w-3.5 h-3.5" /></button>
        </div>
      ) : (
        <div role="status" className="sr-only" />
      )}

      {all.length ? (
        <div className="mb-3 space-y-2">
          <div className={STRIP}>
            <button type="button" className={chip(area === 'all')} aria-pressed={area === 'all'} onClick={() => setArea('all')}>All</button>
            {areas.map(a => <button type="button" key={a.id} className={chip(area === a.id)} aria-pressed={area === a.id} onClick={() => setArea(area === a.id ? 'all' : a.id)}>{a.name}<span className="opacity-60 tabular-nums">{open.filter(c => c.area === a.id).length || ''}</span></button>)}
            <span className="w-px h-5 bg-line shrink-0 mx-0.5" aria-hidden="true" />
            {([['late', 'Late'], ['today', 'Today'], ['week', 'This week']] as [DueFilter, string][]).map(([k, l]) => <button type="button" key={k} className={chip(due === k)} aria-pressed={due === k} onClick={() => setDue(due === k ? 'any' : k)}>{l}</button>)}
            {isShared ? <button type="button" className={chip(mine)} aria-pressed={mine} onClick={() => setMine(!mine)}>Assigned to me</button> : null}
            <button type="button" className={chip(showDone)} aria-pressed={showDone} onClick={() => setShowDone(!showDone)}><Check className="w-3.5 h-3.5" />Done</button>
          </div>
          <div className="flex items-center gap-2">
            <label className="relative flex-1 sm:flex-none sm:w-64"><Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search" className={FIELD + ' h-9 pl-8'} aria-label="Search cards" /></label>
            <div className="ml-auto inline-flex items-center gap-1.5 shrink-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-muted hidden sm:block" aria-hidden="true" /><span className="text-[12px] text-muted hidden sm:inline">Sort</span>
              <div className="inline-flex rounded-lg border border-line overflow-hidden text-[12px]" role="group" aria-label="Sort">
                {SORTS.map(s => <button type="button" key={s.key} aria-pressed={sort === s.key} onClick={() => chooseSort(s.key)}
                  className={`h-9 px-2.5 font-semibold border-l border-line first:border-l-0 ${sort === s.key ? 'bg-ink text-white' : 'bg-white text-muted hover:text-ink'}`}>{s.label}</button>)}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {!cards ? (
        loadErr ? (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-800 flex items-center gap-3 flex-wrap">
            <span className="flex-1 min-w-0">Could not load this board. {loadErr}</span>
            <button type="button" className={BTN} onClick={() => { setLoadErr(''); load() }}><RefreshCw className="w-3.5 h-3.5" />Try again</button>
          </div>
        ) : <div className="flex items-center gap-2 text-muted text-[13px] py-6"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
      ) : !all.length ? (
        <div className="rounded-2xl border border-dashed border-line bg-white px-5 py-10 text-center">
          <span className="mx-auto w-11 h-11 rounded-full bg-app flex items-center justify-center text-muted"><ListChecks className="w-5 h-5" /></span>
          <h3 className="mt-3 text-[15px] font-bold text-ink">{isTeam ? 'No tasks yet' : 'Nothing on this board yet'}</h3>
          <p className="mt-1 text-[13px] text-muted max-w-sm mx-auto">
            {canEdit ? 'Type the first thing above and press Enter. It lands in ' + (isTeam ? 'Normal' : 'Unassigned') + '; pick a priority beside the box to put it straight in a lane.' : 'Nothing has been added yet.'}
            {!isTeam && canEdit ? <> Open a card to add notes, subtasks, links, and <Camera className="w-3.5 h-3.5 inline -mt-0.5" /> photos or videos.</> : null}
          </p>
          {board?.kind === 'shared' ? <p className="mt-2 text-[12.5px] text-muted">Everyone it is shared with sees and edits the cards.</p> : null}
          {board?.kind === 'personal' && !anySource && onSettings ? <button type="button" className={BTN + ' mt-4'} onClick={onSettings}>Fill it from email or Slack</button> : null}
        </div>
      ) : (
        <div className="space-y-5">
          {lateRows.length ? section('late', 'Late', 'bg-rose-600', lateRows, 'Past its date, whatever the lane') : null}
          {showDone ? section('done', 'Done', 'bg-emerald-500', rest.slice().sort((a, b) => ((a.doneAt || '') < (b.doneAt || '') ? 1 : -1))) : lanes.map(l => {
            const rows = rest.filter(c => c.lane === l.id || (!lanes.some(x => x.id === c.lane) && l.id === lanes[0].id))
            if (!rows.length && (filtering || l.id !== keepLane)) return null
            return section(l.id, l.name, look[l.id]?.bar || LANE_BAR[l.id] || 'bg-slate-300', rows, l.hint, 'Nothing new. Cards you add land here.')
          })}
          {!shown.length && filtering ? (
            <div className="rounded-xl border border-line bg-white px-4 py-6 text-center text-[13px] text-muted">
              {showDone && !q.trim() && area === 'all' && due === 'any' && !mine ? 'Nothing done yet.' : 'Nothing matches.'}{' '}
              <button type="button" className="underline font-semibold text-ink" onClick={clearFilters}>Show everything</button>
            </div>
          ) : null}
        </div>
      )}
      {feed}

      {drawerEl}
    </div>
  )
}

/** My board's feed panel (owner): the latest from the agent team, one line each; the whole feed is on Agents. */
export function FeedPanel({ onOpen }: { onOpen: () => void }) {
  const [events, setEvents] = useState<FeedEvent[] | null>(null)
  useEffect(() => { fetch('/api/agent-desk?view=feed', { cache: 'no-store' }).then(r => r.json()).then(j => setEvents(j?.ok ? (j.events || []).slice(0, 6) : [])).catch(() => setEvents([])) }, [])
  if (!events || !events.length) return null
  const who = (k: string | null) => (!k ? 'Team' : DESK_AGENTS.find(a => a.key === k)?.name || k)
  const when = (iso: string) => { const d = new Date(iso); return new Date().toDateString() === d.toDateString() ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) }
  return (
    <section className="mt-6" aria-label="Agent feed">
      <div className="flex items-center gap-2 mb-1.5 px-0.5">
        <span className="w-1 h-4 rounded-full bg-violet-300" aria-hidden="true" />
        <h2 className="text-[13.5px] font-bold text-ink">Agent feed</h2>
        <button type="button" onClick={onOpen} className="text-[12px] text-muted hover:text-ink inline-flex items-center gap-0.5">All of it<ArrowUpRight className="w-3 h-3" /></button>
      </div>
      <div className="rounded-xl border border-line bg-white divide-y divide-line/70">
        {events.map(e => (
          <button type="button" key={e.id} onClick={onOpen} className="w-full text-left flex items-baseline gap-2 px-3 py-2.5 hover:bg-app/60">
            <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{e.title}</span>
            <span className="shrink-0 text-[11.5px] text-muted">{who(e.agent)} · {when(e.at)}</span>
          </button>
        ))}
      </div>
    </section>
  )
}
