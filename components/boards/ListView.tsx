'use client'
// MY BOARD, LIST VIEW (Jon, 2026-12-11 "Finish my board, I like your vision"; 2026-12-13 "not working the way it should,
// does not look the way it should"; "did we implement the AI embedded into the task… I don't see it").
// Pillar: Absolute clarity. Layout = agent-board/connections-spec.md section A; rules in lib/boards-list-rules.
//   · TOP: the date, "My board" (Julius Sans One), Connections (3 status dots) and + Add task; four tiles that filter
//     (Overdue, Due today, Need your yes, Agents working); tabs List / Board / Roadmap / Calendar; one search box and,
//     for the agent desk owner, the Ask or delegate bar (a new card, routed like the card box, PR 329).
//   · ONE LINE FROM EVE: the latest agent update and Open (the whole feed is on Agents).
//   · SECTIONS BY DATE: Overdue, Today ("Nothing due today."), Next 7 days, Later, No date, Agents working on it,
//     Finished (collapsed: the count, then the last 7 days).
//   · COLUMNS: Task | Assignee | Due | Area. Area hides at 1100px and below, Assignee at 700px and below (CSS classes,
//     not inline display, so the media queries win). Rows are at least 48px; the title is one line.
//   · ASK ON EVERY ROW (the desk owner): a sparkle button that opens the card with the Ask box focused. Always shown on
//     a phone; on a desktop on hover and on keyboard focus.
//   · BRAND: navy #0A175F, sand, white; Julius Sans One headings, Montserrat body. Red only for overdue.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, Plus, Search, Sparkles, Loader2, ChevronDown, ChevronRight, ArrowUpRight, Send, Plug } from 'lucide-react'
import type { Area, AgentLink } from '@/lib/boards-rules'
import type { FeedEvent } from '@/lib/agent-desk'
import { DESK_AGENTS } from '@/lib/agent-desk'
import { LIST_SECTIONS, sectionOf, sortInSection, tileCounts, tileMatch, recentlyDone, needsYes, initials, dateLine, type ListSection, type ListTile } from '@/lib/boards-list-rules'
import { type Card, type Board, dueTag, first, cap, send } from './shared'

type ACard = Card & { agent?: AgentLink | null; approvals?: boolean }
export type BoardTab = 'list' | 'board'

const TILES: { id: ListTile; label: string }[] = [
  { id: 'overdue', label: 'Overdue' }, { id: 'today', label: 'Due today' }, { id: 'yes', label: 'Need your yes' }, { id: 'agents', label: 'Agents working' },
]

export function ListView({ board, cards, t, areas, me, desk, canEdit, canToggle, tab, onTab, onOpen, onDone, onAdd, onSettings, onAgents, onError, reload, warnings }: {
  board: Board; cards: ACard[]; t: string; areas: Area[]; me: string; desk: boolean; canEdit: boolean; canToggle: (c: Card) => boolean
  tab: BoardTab; onTab: (t: BoardTab) => void
  onOpen: (id: string, ask?: boolean) => void; onDone: (c: Card) => void; onAdd: (title: string) => Promise<string | null>
  onSettings?: () => void; onAgents?: () => void; onError: (s: string) => void; reload: () => void; warnings: ReactNode
}) {
  const [tile, setTile] = useState<ListTile | null>(null)
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [showDone, setShowDone] = useState(false)
  const addRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => { if (adding) addRef.current?.focus() }, [adding])

  const counts = useMemo(() => tileCounts(cards, t), [cards, t])
  const fold = (s: string) => s.toLowerCase()
  const areaOf = (id: string | null) => areas.find(a => a.id === id) || null
  const shown = cards.filter(c => (!tile || tileMatch(c, tile, t))
    && (!q.trim() || fold([c.title, c.notes, c.summary || '', areaOf(c.area)?.name || '', c.agent?.name || '', ...c.subs.map(s => s.title)].join(' ')).includes(fold(q.trim()))))
  const groups = new Map<ListSection, ACard[]>()
  for (const c of shown) { const s = sectionOf(c, t); groups.set(s, [...(groups.get(s) || []), c]) }
  const filtering = !!tile || !!q.trim()
  const doneAll = groups.get('finished') || []
  const doneRecent = doneAll.filter(c => recentlyDone(c, t))

  const addIt = async () => {
    const title = newTitle.trim()
    if (!title || busy) return
    setBusy(true)
    const id = await onAdd(title)
    setBusy(false)
    if (id !== null) { setNewTitle(''); addRef.current?.focus() }
  }

  const s = board.settings
  const dot = (on: boolean, status?: string | null) => (!on ? 'mbl-dot off' : status && status !== 'ok' && !String(status).startsWith('ok') ? 'mbl-dot bad' : 'mbl-dot on')
  const conn = [
    { k: 'Email', cls: dot(!!s.gmail, s.gmailStatus) },
    { k: 'Slack', cls: dot(!!s.slack, (s.sourceStatus as any)?.slack) },
    { k: 'Lighthouse', cls: dot(!!s.work, (s.sourceStatus as any)?.work) },
  ]

  return (
    <div className="mbl">
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Julius+Sans+One&family=Montserrat:wght@400;500;600;700&display=swap" />
      <style>{CSS}</style>

      <header className="mbl-top">
        <div className="min-w-0">
          <div className="mbl-date">{dateLine(t)}</div>
          <h1 className="mbl-h1">My board</h1>
        </div>
        <div className="mbl-actions">
          {onSettings ? (
            <button type="button" className="mbl-btn" onClick={onSettings} title={'Connections: ' + conn.map(x => x.k + (x.cls.endsWith('on') ? ' on' : x.cls.endsWith('bad') ? ' needs a look' : ' off')).join(', ')}>
              <Plug className="w-3.5 h-3.5" />Connections{conn.some(x => x.cls.endsWith('bad')) ? <span className="mbl-dot bad" aria-label="A connection needs a look" /> : null}
            </button>
          ) : null}
          {canEdit ? <button type="button" className="mbl-btn mbl-primary" onClick={() => setAdding(true)}><Plus className="w-4 h-4" />Add task</button> : null}
        </div>
      </header>

      <div className="mbl-tiles" role="group" aria-label="Filter the list">
        {TILES.map(x => (
          <button type="button" key={x.id} aria-pressed={tile === x.id} onClick={() => setTile(tile === x.id ? null : x.id)}
            className={'mbl-tile' + (tile === x.id ? ' sel' : '') + (x.id === 'overdue' && counts.overdue ? ' red' : '')}>
            <span className="mbl-tile-n">{counts[x.id]}</span><span className="mbl-tile-l">{x.label}</span>
          </button>
        ))}
      </div>

      <div className="mbl-bar">
        <div className="mbl-tabs" role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected={tab === 'list'} className={tab === 'list' ? 'on' : ''} onClick={() => onTab('list')}>List</button>
          <button type="button" role="tab" aria-selected={tab === 'board'} className={tab === 'board' ? 'on' : ''} onClick={() => onTab('board')} title="The priority lanes">Board</button>
          <button type="button" role="tab" aria-selected={false} disabled title="Coming next: Nova's roadmap">Roadmap</button>
          <button type="button" role="tab" aria-selected={false} disabled title="Later">Calendar</button>
        </div>
        <label className="mbl-search"><Search className="w-3.5 h-3.5" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search" aria-label="Search cards" /></label>
      </div>

      {desk && canEdit ? <AskBar board={board} onAdd={onAdd} onOpen={onOpen} onError={onError} reload={reload} /> : null}
      {onAgents ? <EveLine onOpen={onAgents} /> : null}
      {warnings}

      {adding && canEdit ? (
        <form className="mbl-add" onSubmit={e => { e.preventDefault(); addIt() }}>
          <input ref={addRef} value={newTitle} onChange={e => setNewTitle(e.target.value)} placeholder="Task name, then Enter" aria-label="New task"
            onKeyDown={e => { if (e.key === 'Escape') { setAdding(false); setNewTitle('') } }} enterKeyHint="done" />
          <button className="mbl-btn mbl-primary" disabled={!newTitle.trim() || busy}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-4 h-4" />}Add</button>
          <button type="button" className="mbl-btn" onClick={() => { setAdding(false); setNewTitle('') }}>Done</button>
        </form>
      ) : null}

      <div className="mbl-list" role="table" aria-label="My board">
        <div className="mbl-row mbl-head" role="row">
          <span role="columnheader" className="mbl-th-task">Task<span className="mbl-legend" aria-label="Priority: filled dot high, half dot medium, ring low"><i className="mbl-prio high" />High<i className="mbl-prio med" />Medium<i className="mbl-prio low" />Low</span></span><span role="columnheader" className="mbl-c-who">Assignee</span>
          <span role="columnheader" className="mbl-c-due">Due</span><span role="columnheader" className="mbl-c-area">Area</span>
        </div>
        {LIST_SECTIONS.map(sec => {
          if (sec.id === 'finished') {
            if (!doneAll.length || tile) return null
            return (
              <section key="finished" aria-label="Finished">
                <button type="button" className="mbl-sec mbl-sec-btn" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
                  {showDone ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}Finished<span className="mbl-n">{doneAll.length}</span>
                  {showDone ? <span className="mbl-hint">last 7 days</span> : null}
                </button>
                {showDone ? (doneRecent.length ? sortInSection(doneRecent, 'finished').map(c => <ListRow key={c.id} c={c} t={t} me={me} area={areaOf(c.area)} desk={desk && canEdit} canToggle={canToggle(c)} onOpen={onOpen} onDone={onDone} />)
                  : <div className="mbl-empty">Nothing finished in the last 7 days.</div>) : null}
              </section>
            )
          }
          const list = sortInSection(groups.get(sec.id) || [], sec.id)
          if (!list.length && (filtering || sec.id !== 'today')) return null
          return (
            <section key={sec.id} aria-label={sec.name}>
              <div className={'mbl-sec' + (sec.id === 'overdue' ? ' red' : '')}>{sec.name}<span className="mbl-n">{list.length}</span></div>
              {list.length ? list.map(c => <ListRow key={c.id} c={c} t={t} me={me} area={areaOf(c.area)} desk={desk && canEdit} canToggle={canToggle(c)} onOpen={onOpen} onDone={onDone} />)
                : <div className="mbl-empty">{sec.empty}</div>}
            </section>
          )
        })}
        {filtering && !shown.some(c => !c.done) ? (
          <div className="mbl-empty">Nothing matches. <button type="button" className="underline font-semibold" onClick={() => { setTile(null); setQ('') }}>Show everything</button></div>
        ) : null}
      </div>
    </div>
  )
}

function ListRow({ c, t, me, area, desk, canToggle, onOpen, onDone }: {
  c: ACard; t: string; me: string; area: Area | null; desk: boolean; canToggle: boolean; onOpen: (id: string, ask?: boolean) => void; onDone: (c: Card) => void
}) {
  const due = dueTag(c, t)
  const who = c.agent && c.agent.state !== 'done' ? c.agent.name || 'Agent'
    : c.assignees.length ? c.assignees.map(e => (e === me ? 'You' : cap(first(e)))).join(', ') : 'You'
  const yes = needsYes(c)
  const prio = c.priority
  return (
    <div className={'mbl-row' + (c.done ? ' done' : '')} role="row">
      <span className="mbl-task" role="cell">
        <button type="button" className="mbl-check" onClick={() => onDone(c)} disabled={!canToggle} aria-label={c.done ? 'Reopen' : 'Mark done'} title={c.done ? 'Reopen' : 'Mark done'}>
          <span className={c.done ? 'on' : ''}>{c.done ? <Check className="w-3 h-3" /> : null}</span>
        </button>
        <button type="button" className="mbl-title" data-row={c.id} onClick={() => onOpen(c.id)}>
          {prio ? <span className={'mbl-prio ' + prio} title={'Priority: ' + (prio === 'med' ? 'Medium' : cap(prio))} /> : <span className="mbl-prio none" aria-hidden="true" />}
          <span className="mbl-t">{c.title}</span>
          {yes ? <span className="mbl-yes">Needs yes</span> : null}
        </button>
        {desk && !c.done && !c.approvals ? <button type="button" className="mbl-ask" onClick={() => onOpen(c.id, true)} aria-label={'Ask or delegate: ' + c.title} title="Ask or delegate"><Sparkles className="w-3.5 h-3.5" /><span>Ask</span></button> : null}
      </span>
      <span className="mbl-c-who" role="cell"><span className="mbl-av" aria-hidden="true">{initials(who)}</span><span className="mbl-ell">{who}</span></span>
      <span className={'mbl-c-due' + (due?.tone === 'rose' ? ' red' : '')} role="cell">{due ? due.label.replace('Late since ', 'Since ') : <span className="mbl-muted">No date</span>}</span>
      <span className="mbl-c-area" role="cell">{area ? <><span className="mbl-adot" aria-hidden="true" /><span className="mbl-ell">{area.name}</span></> : null}</span>
    </div>
  )
}

/** Ask or delegate from the board itself: the text becomes a new card, then goes through the card box's routing (PR 329). */
function AskBar({ board, onAdd, onOpen, onError, reload }: { board: Board; onAdd: (title: string) => Promise<string | null>; onOpen: (id: string, ask?: boolean) => void; onError: (s: string) => void; reload: () => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ line: string; id: string } | null>(null)
  const go = async () => {
    const tx = text.trim()
    if (!tx || busy) return
    setBusy(true); setSaid(null)
    const title = tx.length > 120 ? tx.slice(0, 117).replace(/\s+\S*$/, '') + '…' : tx
    const id = await onAdd(title)
    if (!id) { setBusy(false); return }
    const r = await send('/api/boards/cards', { action: 'prompt', board: board.id, id, text: tx })
    setBusy(false)
    if (!r.ok) { onError(r.error || 'The card was added, but it did not reach the agents. Open it and try the Ask box.'); reload(); return }
    setText(''); setSaid({ line: String(r.line || 'Sent.'), id }); reload()
  }
  return (
    <div className="mbl-askbar">
      <form onSubmit={e => { e.preventDefault(); go() }}>
        <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
        <input value={text} onChange={e => setText(e.target.value)} maxLength={2000} aria-label="Ask or delegate"
          placeholder="Ask a question or hand off a job…" />
        <button className="mbl-btn mbl-primary" disabled={busy || !text.trim()} aria-label="Send">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}<span className="mbl-hide-s">Send</span></button>
      </form>
      {said ? <p role="status" className="mbl-said">{said.line} <button type="button" className="underline font-semibold" onClick={() => onOpen(said.id)}>Open</button></p> : null}
    </div>
  )
}

/** One line from the agent team: the latest feed item, and Open for all of it. */
function EveLine({ onOpen }: { onOpen: () => void }) {
  const [e, setE] = useState<FeedEvent | null | undefined>(undefined)
  useEffect(() => { fetch('/api/agent-desk?view=feed', { cache: 'no-store' }).then(r => r.json()).then(j => setE(j?.ok ? (j.events || [])[0] || null : null)).catch(() => setE(null)) }, [])
  if (!e) return null
  const who = (DESK_AGENTS.find(a => a.key === e.agent)?.name || (e.agent ? cap(e.agent) : 'Eve')).split(' · ')[0]
  return (
    <button type="button" className="mbl-eve" onClick={onOpen}>
      <span className="mbl-eve-who">{who}</span><span className="mbl-ell">{e.title}</span><span className="mbl-eve-open">Open<ArrowUpRight className="w-3 h-3" /></span>
    </button>
  )
}

const CSS = `
.mbl{--navy:#0A175F;--sand:#F3EADB;--sand2:#FAF6EF;--line:#E6E1D6;--mut:#6B6F80;--red:#B42318;font-family:Montserrat,system-ui,sans-serif;color:var(--navy);max-width:1240px;margin:0 auto}
.mbl-top{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px}
.mbl-date{font-size:12px;font-weight:600;color:var(--mut);letter-spacing:.02em}
.mbl-h1{font-family:'Julius Sans One',Montserrat,sans-serif;font-weight:400;font-size:28px;letter-spacing:.06em;text-transform:uppercase;line-height:1.15;margin-top:2px}
.mbl-actions{display:flex;gap:8px;flex-wrap:wrap}
.mbl-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 12px;border-radius:8px;border:1px solid var(--line);background:#fff;color:var(--navy);font-size:12.5px;font-weight:600;white-space:nowrap}
.mbl-btn:hover{background:var(--sand2)}
.mbl-btn:disabled{opacity:.45}
.mbl-primary{background:var(--navy);border-color:var(--navy);color:#fff}
.mbl-primary:hover{background:#121f73}
.mbl-dot{width:7px;height:7px;border-radius:99px;display:inline-block}
.mbl-dot.on{background:var(--navy)}.mbl-dot.off{border:1.5px solid #B9BCC8}.mbl-dot.bad{background:var(--red)}
.mbl-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-bottom:14px}
.mbl-tile{text-align:left;border:1px solid var(--line);background:#fff;border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:2px;min-height:72px}
@media (max-width:700px){.mbl-tile{min-height:60px;padding:10px 12px}}
.mbl-tile:hover{background:var(--sand2)}
.mbl-tile.sel{border-color:var(--navy);box-shadow:inset 0 0 0 1px var(--navy);background:var(--sand2)}
.mbl-tile-n{font-family:'Julius Sans One',Montserrat,sans-serif;font-size:26px;line-height:1.1}
.mbl-tile-l{font-size:12px;font-weight:600;color:var(--mut)}
.mbl-tile.red .mbl-tile-n{color:var(--red)}
.mbl-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;border-bottom:1px solid var(--line)}
.mbl-tabs{display:flex;gap:2px}
.mbl-tabs button{height:38px;padding:0 12px;font-size:13px;font-weight:600;color:var(--mut);border-bottom:2px solid transparent;margin-bottom:-1px}
.mbl-tabs button.on{color:var(--navy);border-bottom-color:var(--navy)}
.mbl-tabs button:disabled{opacity:.45;cursor:default}
.mbl-search{margin-left:auto;display:flex;align-items:center;gap:6px;height:34px;padding:0 10px;border:1px solid var(--line);border-radius:8px;background:#fff;color:var(--mut);width:260px;margin-bottom:6px}
.mbl-search input{border:0;outline:0;flex:1;min-width:0;font-size:13px;color:var(--navy);background:transparent;padding:0}
.mbl-askbar{margin-bottom:10px}
.mbl-askbar form{display:flex;align-items:center;gap:8px;border:1.5px solid var(--navy);border-radius:12px;background:#fff;padding:6px 6px 6px 12px}
.mbl-askbar input{flex:1;min-width:0;border:0;outline:0;font-size:14px;color:var(--navy);background:transparent;padding:6px 0}
.mbl-said{margin-top:6px;font-size:12.5px;color:var(--navy)}
.mbl-eve{width:100%;display:flex;align-items:center;gap:8px;text-align:left;background:var(--sand);border-radius:10px;padding:9px 12px;margin-bottom:12px;font-size:13px}
.mbl-eve-who{font-weight:700;white-space:nowrap}
.mbl-eve-open{margin-left:auto;display:inline-flex;align-items:center;gap:2px;font-weight:600;font-size:12px;white-space:nowrap}
.mbl-add{display:flex;gap:8px;margin-bottom:10px}
.mbl-add input{flex:1;min-width:0;height:40px;border:1px solid var(--navy);border-radius:8px;padding:0 12px;font-size:16px;color:var(--navy)}
.mbl-list{border:1px solid var(--line);border-radius:12px;background:#fff;overflow:hidden}
.mbl-row{display:grid;grid-template-columns:minmax(0,1fr) 170px 120px 150px;align-items:center;gap:12px;min-height:48px;padding:0 14px 0 6px;border-top:1px solid #F0ECE3}
.mbl-row:hover{background:var(--sand2)}
.mbl-head{min-height:36px;border-top:0;background:#fff;font-size:11.5px;font-weight:700;color:var(--mut);text-transform:uppercase;letter-spacing:.05em;padding-left:48px}
.mbl-head:hover{background:#fff}
.mbl-sec{display:flex;align-items:center;gap:8px;padding:14px 14px 6px;font-size:13.5px;font-weight:700;border-top:1px solid var(--line);background:#fff}
.mbl-sec.red{color:var(--red)}
.mbl-sec-btn{width:100%;text-align:left;padding-left:10px}
.mbl-n{font-size:12px;font-weight:600;color:var(--mut)}
.mbl-hint{font-size:11.5px;font-weight:500;color:var(--mut)}
.mbl-empty{padding:10px 14px 14px 48px;font-size:12.5px;color:var(--mut);border-top:1px solid #F0ECE3}
.mbl-task{display:flex;align-items:center;min-width:0;gap:2px}
.mbl-check{width:40px;height:40px;flex:none;display:inline-flex;align-items:center;justify-content:center}
.mbl-check>span{width:18px;height:18px;border-radius:99px;border:2px solid #B9BCC8;display:inline-flex;align-items:center;justify-content:center;color:#fff}
.mbl-check:hover>span{border-color:var(--navy)}
.mbl-check>span.on{background:var(--navy);border-color:var(--navy)}
.mbl-check:disabled{opacity:.4}
.mbl-title{flex:1;min-width:0;display:flex;align-items:center;gap:8px;text-align:left;height:44px}
.mbl-t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:600}
.mbl-row.done .mbl-t{text-decoration:line-through;color:var(--mut)}
.mbl-prio{width:8px;height:8px;border-radius:99px;flex:none;border:1.5px solid var(--navy)}
.mbl-prio.none{border-color:transparent}.mbl-prio.high{background:var(--navy)}.mbl-prio.med{background:rgba(10,23,95,.4)}.mbl-prio.low{background:transparent}
.mbl-yes{flex:none;font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;border:1.5px solid var(--navy);border-radius:6px;padding:1px 6px}
.mbl-ask{flex:none;display:inline-flex;align-items:center;gap:4px;height:30px;padding:0 9px;border-radius:8px;border:1px solid var(--navy);color:var(--navy);background:#fff;font-size:12px;font-weight:600;opacity:0}
.mbl-row:hover .mbl-ask,.mbl-row:focus-within .mbl-ask,.mbl-ask:focus-visible{opacity:1}
.mbl-ask:hover{background:var(--navy);color:#fff}
.mbl-c-who,.mbl-c-area{display:flex;align-items:center;gap:8px;min-width:0;font-size:13px}
.mbl-c-due{font-size:13px;white-space:nowrap}
.mbl-c-due.red{color:var(--red);font-weight:600}
.mbl-av{width:24px;height:24px;flex:none;border-radius:99px;background:var(--sand);color:var(--navy);font-size:10px;font-weight:700;display:inline-flex;align-items:center;justify-content:center}
.mbl-adot{width:7px;height:7px;border-radius:99px;background:var(--navy);opacity:.55;flex:none}
.mbl-ell{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mbl-muted{color:#A3A6B4}
.mbl-th-task{display:flex;align-items:center;gap:14px}
.mbl-legend{display:inline-flex;align-items:center;gap:5px;text-transform:none;letter-spacing:0;font-weight:500;font-size:11px}
.mbl-legend i{display:inline-block;margin-left:6px}
@media (hover:none){.mbl-ask{opacity:1}}
@media (max-width:1100px){.mbl-row{grid-template-columns:minmax(0,1fr) 150px 110px}.mbl-c-area{display:none}}
@media (max-width:700px){
  .mbl-row{grid-template-columns:minmax(0,1fr) auto;padding-right:10px;gap:8px}.mbl-c-who{display:none}
  .mbl-tiles{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .mbl-h1{font-size:22px}
  .mbl-search{width:100%;margin-left:0}
  .mbl-bar{border-bottom:0}
  .mbl-tabs{width:100%;border-bottom:1px solid var(--line)}
  .mbl-yes{display:none}.mbl-legend{display:none}
  .mbl-ask{opacity:1;border:0;width:44px;height:44px;padding:0;justify-content:center;background:transparent}.mbl-ask span{display:none}.mbl-ask:hover{background:transparent;color:var(--navy)}
  .mbl-ask svg{width:18px;height:18px}
  .mbl-hide-s{display:none}
  .mbl-c-due{font-size:12px}
}
`
