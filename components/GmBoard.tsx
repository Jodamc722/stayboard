'use client'
// GM BOARD — Jon's one control center, step 1 (Jon 12-26: "very simple board where I can execute tasks ... due date ...
// top priorities ... urgent attention ... things that could be done later"). One list over his email desk, his own
// board cards and the agents' asks (lib/gm-board-rules.ts). Every button says what it does before he presses it.
// Jon only: the page shows this tab for the owner's login and /api/gm/board checks it again.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { GmDesk, Completed, Style, SimpleStyle } from '@/components/GmDesk'
import { SECTIONS, AREAS, OLD_DAYS, dueChoices, filterBoard, etDay, plusDays, draftBlanks, fillBlanks, type Act } from '@/lib/gm-board-rules'
import { TODO_SECTIONS, REPEATS, subtaskLine, eveTop, type TodoItem, type TodoSection, type Subtask } from '@/lib/gm-todo-rules'
import { readLine } from '@/lib/gm-desk-rules'
import { whenET } from '@/lib/gm-check-rules'
import { Columns, ColumnStyle, GivePanel, LooksDone, Sheet, type CheckState, type ClosedRow, type Mate } from '@/components/GmColumns'
import { safetyLine, type SafetyFeed } from '@/lib/gm-safety-rules'

type Agent = { key: string; name: string; role: string }
type Strip = { forYou: number; archived: number; worth: number }
type View = 'board' | 'email' | 'done'
// The To-do rows (piece A, 12-30): the board's rows plus section, area, repeat, subtasks and comments.
type BoardItem = TodoItem
const SRC_WORD: Record<string, string> = { desk: 'Email desk', card: 'My board card', task: 'Agent ask', loop: 'Slack' }
// How the To-do is laid out: columns by when, columns by person, or the list. Remembered on this device.
type Layout = 'when' | 'who' | 'list'
const LAYOUT_LS = 'gm:layout'
/** The long-term list of projects lives in one place, the roadmap; the board is what is being worked on now. */
const ROADMAP = 'https://claude.ai/artifact/DDGbnyjoqYUSV8VKrzhYBY'

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || '?'
/** The due word on a row. Hidden when it only repeats the section ("Today" under Today); overdue says by how much. */
function dueLabel(it: { due: string | null; section: string; overdue: boolean }, today: string): string {
  if (!it.due) return it.section === 'waiting' || it.section === 'old' ? 'No date' : ''
  if (it.due === today && it.section === 'today') return ''
  if (it.overdue) { const n = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(it.due + 'T12:00:00Z')) / 86400000); return `Overdue ${n} d` }
  return dayWord(it.due, today)
}
function dayWord(d: string, today: string): string {
  if (d === today) return 'Today'
  const t = new Date(today + 'T12:00:00Z'), x = new Date(d + 'T12:00:00Z')
  const diff = Math.round((x.getTime() - t.getTime()) / 86400000)
  if (diff === 1) return 'Tomorrow'
  return x.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export function GmBoard() {
  const [items, setItems] = useState<BoardItem[] | null>(null)
  const [strip, setStrip] = useState<Strip>({ forYou: 0, archived: 0, worth: 0 })
  const [agents, setAgents] = useState<Agent[]>([])
  const [lastRunAt, setLastRunAt] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [view, setView] = useState<View>('board')
  const [owner, setOwner] = useState('')
  const [area, setArea] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [oldOpen, setOldOpen] = useState(false)
  const [waitOpen, setWaitOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [notReady, setNotReady] = useState(false)
  // Desktop: "+ Add" in a section header opens the add line in that section (Mia 12-30). Phone: one add line at the end.
  const [adding, setAdding] = useState<TodoSection | null>(null)
  const [eve, setEve] = useState<{ at: string; picked: number } | null>(null)
  // Guest safety from Breezeway (GM desk 12-30): open reported hazards in occupied units. Read only; they close in Breezeway.
  const [safe, setSafe] = useState<SafetyFeed | null>(null)
  const safety = safe?.rows || []
  const [eveBusy, setEveBusy] = useState(false)
  const [undo, setUndo] = useState<null | (() => Promise<void>)>(null)
  const [layout, setLayoutRaw] = useState<Layout>('when')
  useEffect(() => { try { const v = localStorage.getItem(LAYOUT_LS); if (v === 'who' || v === 'list' || v === 'when') setLayoutRaw(v) } catch { /* the board */ } }, [])
  const setLayout = (v: Layout) => { setLayoutRaw(v); setOpenKey(null); try { localStorage.setItem(LAYOUT_LS, v) } catch { /* this visit only */ } }
  const [team, setTeam] = useState<Mate[]>([])
  const [closed, setClosed] = useState<ClosedRow[]>([])
  const [check, setCheck] = useState<CheckState>(null)
  const [checkOff, setCheckOff] = useState(false)      // migration 268 is not in yet: no hand-over to people, no check
  const [checking, setChecking] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [give, setGive] = useState<{ it: BoardItem; to?: string } | null>(null)
  const say = (m: string, u: null | (() => Promise<void>) = null) => { setToast(m); setUndo(() => u); setTimeout(() => setToast(t => { if (t === m) { setUndo(null); return null } return t }), u ? 9000 : 6000) }

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/gm/todo', { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j?.ok) { setErr(j?.error || j?.message || 'The board could not be read just now.'); return }
      setErr(null); setNotReady(!!j.notReady); setEve(j.eve || null); setSafe(j.safety && Array.isArray(j.safety.rows) ? j.safety : null); setItems(j.items || []); setStrip(j.strip || { forYou: 0, archived: 0, worth: 0 }); setAgents(j.agents || []); setTeam(j.team || []); setClosed(j.closed || []); setCheck(j.check || null); setCheckOff(!!j.checkOff); setLastRunAt(j.state?.lastRunAt || null)
    } catch { setErr('The board could not be read just now.') }
  }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible' && !openKey && !give) load() }, 60_000); return () => clearInterval(t) }, [load, openKey, give])

  const today = etDay()
  const filtered = useMemo(() => filterBoard(items || [], { owner, area }) as BoardItem[], [items, owner, area])
  // Eve's top 5 today sit above the sections; the rest stay in their sections, in Eve's order (spec, 12-30).
  const top = useMemo(() => eveTop(filtered), [filtered])
  const shown = useMemo(() => { const t = new Set(top.map(x => x.key)); return filtered.filter(x => !t.has(x.key)) }, [filtered, top])
  const askEve = async () => {
    setEveBusy(true)
    try {
      const j = await todo({ action: 'rank' })
      if (j) { say(j.skipped ? 'Eve: ' + j.skipped + '.' : `Eve ordered the list. ${j.changed || 0} rows moved. Nothing was sent.`); await load() }
    } finally { setEveBusy(false) }
  }
  const owners = useMemo(() => Array.from(new Map((items || []).map(i => [i.owner, i.ownerName])).entries()).sort((a, b) => (a[0] === 'jon' ? -1 : b[0] === 'jon' ? 1 : a[1].localeCompare(b[1]))), [items])
  const areas = useMemo(() => AREAS.filter(a => (items || []).some(i => i.area === a)), [items])
  const forJon = filtered.filter(i => i.section !== 'waiting' && i.section !== 'old').length
  const read = readLine(lastRunAt)
  const rp = { today, openKey, setOpenKey, agents, all: items || [], run: (it: BoardItem, a: Act) => run(it, a), post: (b: Record<string, unknown>) => post(b), todo: (b: Record<string, unknown>) => todo(b), reload: load, say, notReady, onGive: (it: BoardItem) => setGive({ it }) }

  const post = async (body: Record<string, unknown>): Promise<boolean> => {
    const r = await fetch('/api/gm/board', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || !j?.ok) { say(j?.error || j?.message || 'That did not save.'); return false }
    return true
  }
  // The To-do's own route: section, area, repeat, subtasks, comments, new tasks, Done with repeats, Undo.
  const todo = async (body: Record<string, unknown>): Promise<any> => {
    const r = await fetch('/api/gm/todo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || !j?.ok) { say(j?.error || 'That did not save.'); return null }
    return j
  }
  const addTask = async (section: TodoSection, title: string): Promise<boolean> => {
    const j = await todo({ action: 'add', section, title })
    if (!j) return false
    say('Added. Nothing was sent.'); await load(); setOpenKey(j.key); return true
  }
  const deskPatch = async (id: string, patch: Record<string, unknown>): Promise<boolean> => {
    const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'patch', id, patch }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || !j?.ok) { say(j?.error || 'That did not save.'); return false }
    return true
  }
  const membersOf = (it: BoardItem): { source: string; id: string }[] => it.kids?.length ? it.kids.flatMap(membersOf) : [{ source: it.source, id: it.id }, ...it.also.map(m => ({ source: m.source, id: m.id }))]
  const afterClose = (it: BoardItem, msg: string, u: null | (() => Promise<void>) = null) => {
    const list = shown.filter(x => x.section === it.section)
    const i = list.findIndex(x => x.key === it.key)
    // A row inside a group closes alone; the group goes when its last row does.
    setItems(l => (l || []).flatMap(x => {
      if (x.key === it.key) return []
      if (!x.kids?.some(k => k.key === it.key)) return [x]
      const kids = x.kids.filter(k => k.key !== it.key)
      return kids.length > 1 ? [{ ...x, kids, main: x.main && { ...x.main, label: `Mark all ${kids.length} done` } }] : kids
    }))
    setOpenKey(list[i + 1]?.key || null)
    say(msg, u)
  }

  const run = async (it: BoardItem, a: Act) => {
    if (a.id === 'copy_open') {
      try { await navigator.clipboard.writeText((a as Act & { text?: string }).text ?? it.draft?.body ?? '') } catch { say('Could not copy. Select the reply and copy it by hand.'); return }
      if (it.link) window.open(it.link, '_blank', 'noopener,noreferrer')
      say('Reply copied. Paste it in Gmail and send it there.')
      return
    }
    if (a.id === 'open_gmail') { if (it.link) window.open(it.link, '_blank', 'noopener,noreferrer'); return }
    if (a.id === 'use_fresh') { if (await post({ action: 'use_fresh', members: membersOf(it) })) { say('The new draft is in place. Yours is saved: Undo on the item brings it back. Nothing was sent.'); load() } return }
    if (a.id === 'group_done') {
      // The server takes at most 6 members a call: close the group's rows one row at a time.
      for (const k of it.kids || []) { if (!(await post({ action: 'done', members: membersOf(k) }))) { load(); return } }
      afterClose(it, `Done, ${it.kids?.length || 0} closed. Nothing was sent.`); return
    }
    if (a.id === 'open_slack') { if (it.link) window.open(it.link, '_blank', 'noopener,noreferrer'); return }
    if (a.id === 'desk_done' || a.id === 'card_done' || a.id === 'task_done' || a.id === 'loop_done') {
      const j = await todo({ action: 'done', key: it.key, members: membersOf(it), title: it.title, due: it.due })
      if (j) {
        // Undo opens every member again. On a repeat, the next copy goes too (only if nobody touched it).
        const back = j.next
          ? async () => { if (await todo({ action: 'undo_repeat', nextKey: j.nextKey, members: membersOf(it) })) { setToast('Brought back, with its ticks. The next copy is gone.'); setUndo(null); await load() } }
          : async () => { if (await post({ action: 'reopen', members: membersOf(it) })) { setToast('Brought back.'); setUndo(null); await load() } }
        afterClose(it, j.next ? `Done. Back ${new Date(j.next + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })}. Nothing was sent.` : 'Done. Nothing was sent.', back)
        if (j.next) load()
      }
      return
    }
    if (a.id === 'desk_ready') { if (await deskPatch(it.id, { status: 'ready' })) afterClose(it, 'Approved on your desk. Nothing was paid.'); return }
    if (a.id === 'desk_later') { if (await deskPatch(it.id, { status: 'snoozed', due: dueChoices(today)[1].day })) afterClose(it, 'Moved to tomorrow.'); return }
  }

  // ── The columns, the hand-over and the hourly check (Jon 12-31) ──
  const doneActOf = (it: BoardItem) => [it.main, ...it.more].find(a => !!a && /^(desk|card|task|loop)_done$/.test(a.id)) || null
  const markDone = async (it: BoardItem) => { const a = doneActOf(it); if (!a) { setOpenKey(it.key); return } await run(it, a); setOpenKey(null); load() }
  const move = async (it: BoardItem, section: TodoSection) => {
    const name = TODO_SECTIONS.find(x => x.id === section)?.name || section
    if (it.given && !(await todo({ action: 'take_back', key: it.key }))) return
    if (!it.given && it.owner !== 'jon' && it.also.concat(it as any).some(m => m.source === 'task') && !(await post({ action: 'owner', members: membersOf(it), owner: 'jon', key: it.key }))) return
    if (!(await todo({ action: 'set', key: it.key, patch: { section } }))) { await load(); return }
    say(it.given ? `${name}, and it is yours again. ${it.given.name} was not messaged.` : `Moved to ${name}. It stays there until you move it.`); await load()
  }
  const sendGive = async (it: BoardItem, b: { to: string; words: string; due: string; tell: boolean }): Promise<boolean> => {
    const j = await todo({ action: 'give', key: it.key, members: membersOf(it), ...b })
    if (!j) { load(); return false }
    say(j.line); setOpenKey(null); await load(); return true
  }
  const undoClosed = async (r: ClosedRow) => {
    if (!r.undo) return
    const ok = 'version' in r.undo ? !!(await todo({ action: 'undo_close', version: r.undo.version })) : await post({ action: 'reopen', members: r.undo.members })
    if (ok) { say('Open again. It will not close for that same reason.'); await load() }
  }
  const checkNow = async () => {
    setChecking(true)
    try { const j = await todo({ action: 'check' }); if (j) { say(j.closed || j.asked ? `Checked ${j.looked} items: ${j.closed} closed, ${j.asked} for you to confirm.` : `Checked ${j.looked} items. Nothing new is finished.`); await load() } } finally { setChecking(false) }
  }
  const answer = async (it: BoardItem, yes: boolean) => {
    setBusyKey(it.key)
    try { if (yes) await markDone(it); else if (await todo({ action: 'not_done', key: it.key })) { say('Kept open. That will not be used again.'); await load() } } finally { setBusyKey(null) }
  }
  const everyRow = filtered.flatMap(i => i.kids?.length ? (i.kids as BoardItem[]) : [i])
  const maybe = everyRow.filter(i => i.looksDone)
  const openItem = layout === 'list' ? null : [...filtered, ...everyRow].find(i => i.key === openKey) || null
  const old = filtered.filter(i => i.section === 'old').length

  if (view === 'email') return (
    <div>
      <p className="gb-back"><button type="button" className="gd-text" onClick={() => { setView('board'); load() }}>Back to the board</button></p>
      <GmDesk />
    </div>
  )

  return (
    <div className="gd gs gb">
      <Style /><SimpleStyle /><BoardStyle /><ColumnStyle />
      <header className="gs-top">
        <div className="gs-hin">
          <h1>GM Desk</h1>
          <span className={read.stale ? 'gs-stale' : ''}>{read.text}. <button type="button" onClick={load}>Refresh</button></span>
        </div>
        <nav aria-label="Desk">
          <button type="button" aria-current={view === 'board' ? 'page' : undefined} onClick={() => setView('board')}>To-do {forJon || ''}</button>
          <a href="/boards?b=agents" className="gb-navlink">Agents</a>
          <button type="button" aria-current={view === 'done' ? 'page' : undefined} onClick={() => setView('done')}>Done</button>
        </nav>
      </header>
      {err ? <p className="gd-alert gd-bad" role="alert">{err} <button type="button" className="gd-text" onClick={load}>Try again</button></p> : null}
      <main className="gs-main"><div className={'gs-page' + (view === 'board' && layout !== 'list' ? ' gk-wide' : '')}>
        {view === 'done' ? <Completed onBack={() => { load(); say('Brought back.') }} /> : <>
          <div className="gb-bar">
            <button type="button" className="gb-strip" onClick={() => setView('email')}>
              <span><b>Email</b> · {strip.forYou} need you</span>
              <span className="gb-go">Open</span>
            </button>
            {strip.archived ? <button type="button" className="gd-text gb-arch" onClick={() => setView('email')}>{strip.archived} archived email{strip.archived === 1 ? '' : 's'} with no reply</button> : null}
            <div className="gk-seg" role="group" aria-label="Layout">
              {([['when', 'Board'], ['who', 'By person'], ['list', 'List']] as [Layout, string][]).map(([k, n]) => <button key={k} type="button" aria-pressed={layout === k} onClick={() => setLayout(k)}>{n}</button>)}
            </div>
            <button type="button" className="gb-filt" aria-expanded={filterOpen} aria-pressed={!!(owner || area)} onClick={() => setFilterOpen(x => !x)}>Filter{owner || area ? ` (${(owner ? 1 : 0) + (area ? 1 : 0)})` : ''}</button>
          </div>
          {filterOpen ? <div className="gb-fil">
            <label><span>Who</span><select value={owner} onChange={e => setOwner(e.target.value)}><option value="">Everyone</option>{owners.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
            <label><span>Area</span><select value={area} onChange={e => setArea(e.target.value)}><option value="">All areas</option>{areas.map(a => <option key={a} value={a}>{a}</option>)}</select></label>
          </div> : null}
          {!items ? <p className="gs-empty">Loading…</p> : null}
          {items ? <LooksDone items={maybe} status={<>
            <span>{checkOff ? 'The hourly check is not switched on yet.' : check ? <><b>Last checked {new Date(check.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}</b>: {check.closed} closed, {check.asked} to confirm. {check.problems.length ? check.problems.join('. ') + '. ' : ''}Runs every hour, 7 AM to 8 PM.</> : 'Breezeway, Slack and email are checked every hour, 7 AM to 8 PM. The first check has not run yet.'}</span>
            <span>{checkOff ? null : <button type="button" className="gd-text" disabled={checking} onClick={checkNow}>{checking ? 'Checking…' : 'Check now'}</button>} <a className="gd-text" href={ROADMAP} target="_blank" rel="noopener noreferrer">Long-term projects</a></span>
          </>} busy={busyKey} onYes={it => answer(it, true)} onNo={it => answer(it, false)} onOpen={it => setOpenKey(it.key)} /> : null}
          {items && !shown.length ? <div className="gs-empty"><h2>Nothing here</h2><p>{owner || area ? 'Nothing matches these filters.' : 'New asks land here when they need you.'}</p></div> : null}
          {safe?.problem ? <section className="gb-safe" aria-label="Guest safety now">
            <h3 className="gb-red">Guest safety now</h3>
            <p className="gb-safe-warn">{safe.problem === 'stale' ? 'Couldn\u2019t check Breezeway: its copy here has not updated for over a day and a half. Check Breezeway directly for open guest reports.' : 'Couldn\u2019t check Breezeway just now. This does not mean everything is safe. Check Breezeway directly for open guest reports.'}</p>
          </section> : null}
          {safety.length ? <section className="gb-safe" aria-label="Guest safety now">
            <h3 className="gb-red">Guest safety now <span>{safety.length + (safe?.more || 0)}</span></h3>
            <p className="gb-safe-note">Open Breezeway reports in units with a guest today. Each one leaves this list when its Breezeway task is finished or closed.</p>
            <div className="gb-list">{safety.map(r => <a key={r.key} className="gb-item gb-srow" href={r.link} target="_blank" rel="noopener noreferrer">
              <span className="gb-kind">{r.kind}</span>
              <span className="gb-t">{r.unit}: {r.title}<small>{safetyLine(r, today)}{r.urgent ? ' · Marked urgent' : ''}</small></span>
              <em>Open in Breezeway</em>
            </a>)}</div>
            {safe?.more ? <p className="gb-safe-note">{safe.more} more not shown here. They are in Breezeway.</p> : null}
          </section> : null}
          {items && layout !== 'list' ? <>
            <Columns by={layout} items={filtered} team={team} agents={agents} today={today} closed={closed} onOpen={it => setOpenKey(it.key)} onMove={move} onDone={markDone}
              onGive={(it, to) => { if (it.kids?.length) return; if (to && !to.startsWith('agent:') && !team.some(t => 'mate:' + t.email === to)) { say('They are not on your team list. Pick someone who is.'); setGive({ it }); return } setGive({ it, to }) }}
              onUndo={undoClosed} dueOf={it => dueLabel(it, today)}
              addFor={(s, name) => (notReady ? null : <AddTask section={s} name={name} onAdd={addTask} off={false} />)} />
            {old ? <button type="button" className="gd-text" onClick={() => { setLayout('list'); setOldOpen(true) }}>{old} old item{old === 1 ? '' : 's'} to clear</button> : null}
          </> : null}
          {layout === 'list' ? <>
          {items && !notReady ? <div className="gb-eveline">
            <span>{eve ? `Eve ordered this list at ${new Date(eve.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}.` : 'Eve has not ordered this list yet.'} You can move anything; she won't move it back.</span>
            <button type="button" className="gd-text" disabled={eveBusy} onClick={askEve}>{eveBusy ? 'Eve is ordering…' : 'Ask Eve to order it now'}</button>
          </div> : null}
          {items && filtered.length ? <div className="gb-heads" aria-hidden="true"><span>Task</span><span>{filtered.some(i => i.owner !== 'jon' || i.section === 'waiting') ? 'Owner' : ''}</span><span>Due</span><span>Area</span></div> : null}
          {top.length ? <section><h3>Eve's top {top.length} today <span>{top.length}</span></h3><div className="gb-list">{top.map((it, i) => <Row key={it.key} it={it} {...rp} n={i + 1} />)}</div></section> : null}
          {items && !owner && !area && !shown.length ? null : SECTIONS.map(s => {
            const list = shown.filter(i => i.section === s.id)
            if (!list.length && (owner || area)) return null
            const add = s.id === 'old' || adding !== s.id ? null : <AddTask key={'add-' + s.id} section={s.id as TodoSection} name={s.name} onAdd={addTask} off={notReady} focus onClose={() => setAdding(null)} />
            const plus = s.id === 'old' || notReady ? null : <button type="button" className="gb-hadd" aria-label={'Add a task to ' + s.name} onClick={() => setAdding(adding === s.id ? null : s.id as TodoSection)}>+ Add</button>
            const rows = (l: BoardItem[], withAdd = true) => l.length || (withAdd && add) ? <div className="gb-list">{l.map(it => <Row key={it.key} it={it} {...rp} />)}{withAdd ? add : null}</div> : null
            if (s.id === 'waiting') {
              const hot = list.filter(i => i.hot), calm = list.filter(i => !i.hot)
              const ag = calm.filter(i => i.waitKind !== 'people'), pe = calm.filter(i => i.waitKind === 'people')
              return (
                <section key={s.id}>
                  {hot.length ? <><h3>Waiting, with news or past due <span>{hot.length}</span></h3>{rows(hot, false)}</> : <h3>Waiting on others <span>{plus}{list.length}</span></h3>}
                  {calm.length ? <button type="button" className="gs-fold gb-fold" aria-expanded={waitOpen} onClick={() => setWaitOpen(x => !x)}><span>{hot.length ? 'More waiting: ' : ''}{ag.length} with agents, {pe.length} with people</span><span>{waitOpen ? 'Hide' : 'Show'}</span></button> : null}
                  {waitOpen ? <>
                    {ag.length ? <><h4 className="gb-sub">With agents <span>{ag.length}</span></h4>{rows(ag, false)}</> : null}
                    {pe.length ? <><h4 className="gb-sub">With people <span>{pe.length}</span></h4>{rows(pe, false)}</> : null}
                  </> : null}
                  {add ? <div className="gb-list gb-addonly">{add}</div> : null}
                </section>
              )
            }
            if (s.id === 'old') return !list.length ? null : (
              <section key={s.id}>
                <button type="button" className="gs-fold gb-fold" aria-expanded={oldOpen} onClick={() => setOldOpen(x => !x)}><span>{list.length} old item{list.length === 1 ? '' : 's'}</span><span>{oldOpen ? 'Hide' : 'Show'}</span></button>
                {oldOpen ? rows(list, false) : null}
              </section>
            )
            // An empty section is hidden (Mia 12-30): a bare red "Urgent 0" reads as an alarm with nothing behind it.
            // Adding stays reachable from the add line at the end of the list.
            if (!list.length && !add) return null
            return (
              <section key={s.id}>
                <h3 className={s.id === 'urgent' && list.length ? 'gb-red' : ''}>{s.name} <span>{plus}{list.length}</span></h3>
                {rows(list)}
              </section>
            )
          })}
          {items && !notReady ? <div className="gb-list gb-add-m"><AddTask section="today" name="Today" onAdd={addTask} off={false} /></div> : null}
          </> : null}
        </>}
      </div></main>
      {openItem && !give ? <Sheet label="Task" onClose={() => setOpenKey(null)}><div className="gb-list gk-one"><Row it={openItem} {...rp} /></div></Sheet> : null}
      {give ? <GivePanel it={give.it} to={give.to} team={checkOff ? [] : team} agents={agents} today={today} onClose={() => setGive(null)} onSend={b => sendGive(give.it, b)} /> : null}
      {toast ? <div className="gd-toast" role="status"><span>{toast}</span>{undo ? <button type="button" onClick={() => { const u = undo; setUndo(null); u() }}>Undo</button> : null}<button type="button" onClick={() => { setToast(null); setUndo(null) }}>OK</button></div> : null}
    </div>
  )
}

type RowProps = {
  today: string; openKey: string | null; setOpenKey: (k: string | null) => void; agents: Agent[]; all: BoardItem[]
  run: (it: BoardItem, a: Act) => Promise<void>; post: (b: Record<string, unknown>) => Promise<boolean>; todo: (b: Record<string, unknown>) => Promise<any>
  reload: () => Promise<void>; say: (m: string) => void; notReady: boolean; onGive: (it: BoardItem) => void
}
function Row({ it, n, ...rp }: RowProps & { it: BoardItem; n?: number }) {
  const { today, openKey, setOpenKey, all, run, post, todo, reload, say, notReady, onGive } = rp
  const on = openKey === it.key
  const onOpen = () => setOpenKey(on ? null : it.key)
  if (it.kids?.length) return <GroupRow it={it} {...rp} />
  const [busy, setBusy] = useState(false)
  const [replying, setReplying] = useState(false)
  const [reply, setReply] = useState('')
  const [picked, setPicked] = useState<Act | null>(null)
  const [changing, setChanging] = useState(false)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const blanks = it.main?.id === 'fill_blanks' ? draftBlanks((it.draft?.body || '') + ' ' + (it.draft?.subject || '')) : []
  const filled = blanks.length ? fillBlanks(it.draft?.body || '', answers) : null
  const left = blanks.filter(b => !(answers[b] || '').trim()).length
  const red = it.section === 'urgent' || it.overdue
  const subs = subtaskLine(it.subtasks || [])
  // Phone meta line: the owner only when it is not Jon (Mia 12-30); in Eve's top list, no checklist or repeat words.
  const own = it.owner === 'jon' ? '' : ` · ${it.ownerName}`
  const sub = (it.section === 'waiting' ? `With ${it.waitingOn || it.ownerName} · ${it.area}` : `${it.area}${own}`) + (!n && subs ? ` · ${subs} done` : '') + (!n && it.repeat ? ' · Repeats' : '')
  const members = [{ source: it.source, id: it.id }, ...it.also.map(m => ({ source: m.source, id: m.id }))]
  const act = picked || it.main
  // Lee has it: replying to the agent who first asked is no longer the thing to press.
  const withMate = !!it.given && it.main?.id === 'task_reply'
  // The round check: the row's own Done, in one tap (desk, card or agent ask).
  const doneAct = [it.main, ...it.more].find(a => !!a && (a.id === 'desk_done' || a.id === 'card_done' || a.id === 'task_done' || a.id === 'loop_done')) || null
  const go = async (a: Act) => {
    if (a.id === 'task_reply') { setReplying(true); setPicked(a); return }
    setBusy(true); try { await run(it, a) } finally { setBusy(false) }
  }
  const sendReply = async () => {
    setBusy(true)
    try { if (await post({ action: 'reply', members, text: reply })) { setReplying(false); setReply(''); say('Sent to the agent desk. Nothing else was sent.'); await reload() } } finally { setBusy(false) }
  }
  const setDue = async (day: string) => { setBusy(true); try { if (await post({ action: 'due', members, day, key: it.key })) { say('Date saved.'); await reload() } } finally { setBusy(false) } }
  // Back to Jon: from a teammate (their page stops working) or from an agent (the ask is Jon's again).
  const takeBack = async () => { setBusy(true); try { const ok = it.given ? await todo({ action: 'take_back', key: it.key }) : await post({ action: 'owner', members, owner: 'jon', key: it.key }); if (ok) { say('It is yours again. Nobody was messaged.'); await reload() } } finally { setBusy(false) } }
  const legal = it.title.startsWith('Legal email')
  const setField = async (patch: Record<string, unknown>, msg: string) => { setBusy(true); try { if (await todo({ action: 'set', key: it.key, patch })) { say(msg); await reload() } } finally { setBusy(false) } }
  const same = async (other: string) => { if (!other) return; setBusy(true); try { if (await post({ action: 'merge', a: it.key, b: other })) { say('Joined into one item.'); await reload() } } finally { setBusy(false) } }
  const others = all.filter(x => x.key !== it.key).slice(0, 200)
  return (
    <div className={'gb-item' + (on ? ' gb-on' : '')}>
      <div className="gb-line">
        {doneAct ? <button type="button" className="gb-check" disabled={busy} aria-label={'Mark done: ' + it.title} title="Mark done. Nothing is sent." onClick={() => go(doneAct)} /> : <span className="gb-check gb-nocheck" aria-hidden="true" />}
        <button type="button" className="gb-row" aria-expanded={on} onClick={onOpen}>
          <span className="gb-t">{n ? <b className="gb-n">{n}.</b> : null}{it.title}{it.rankReason ? <small className="gb-sub-m gb-why">{it.rankReason}</small> : null}<small className="gb-sub-m">{sub}</small>{subs || it.repeat || it.rankReason ? <small className="gb-sub-d">{[it.rankReason, !n && subs ? subs + ' done' : '', !n && it.repeat ? 'Repeats' : ''].filter(Boolean).join(' · ')}</small> : null}</span>
          <span className="gb-c gb-cown">{it.owner === 'jon' ? null : <span className="gb-ava gb-ag" aria-hidden="true">{initials(it.ownerName)}</span>}{it.section === 'waiting' ? 'With ' + (it.waitingOn || it.ownerName) : it.owner === 'jon' ? '' : it.ownerName}</span>
          <em className={red && it.section === 'urgent' ? 'gb-red' : it.overdue ? 'gb-late' : ''}>{n && it.due ? dayWord(it.due, today) : dueLabel(it, today)}</em>
          <span className="gb-c gb-carea">{it.area}</span>
        </button>
      </div>
      {on ? <div className="gb-open">
        {it.why ? <p>{it.why}</p> : null}
        {it.draft?.before ? <p className="gb-stale">Written before their last reply{it.draft.fresh ? '. A new draft for it is ready.' : '.'}</p> : null}
        {it.draft ? <div className="gs-paper"><div className="gs-to"><span>To</span> {it.draft.to.join(', ') || 'nobody yet'}</div><p className="gb-draft">{filled ?? it.draft.body}</p></div> : null}
        {blanks.length ? <div className="gb-blanks">{blanks.map(b => <label key={b}><span>{b.slice(1, -1).replace(/^Jon:\s*/i, '')}</span><input type="text" value={answers[b] || ''} onChange={e => setAnswers(x => ({ ...x, [b]: e.target.value }))} /></label>)}</div> : null}
        {replying ? <div className="gs-paper"><textarea className="gs-ta" autoFocus aria-label="Your reply to the agent" value={reply} onChange={e => setReply(e.target.value)} placeholder="What should the agent do?" /></div> : null}
        <div className="gs-act">
          {replying ? <button type="button" className="gd-main gs-big" disabled={busy || !reply.trim()} onClick={sendReply}>Send to the agent</button>
            : blanks.length ? <button type="button" className="gd-main gs-big" disabled={busy || filled === null} onClick={() => go({ id: 'copy_open', label: 'Copy reply and open Gmail', will: '', text: filled || '' } as Act)}>{filled === null ? `Fill in ${left} blank${left === 1 ? '' : 's'}` : 'Copy reply and open Gmail'}</button>
            : it.main && !withMate ? <button type="button" className="gd-main gs-big" disabled={busy} onClick={() => go(it.main!)}>{it.main.label}</button>
            : doneAct ? <button type="button" className="gd-main gs-big" disabled={busy} onClick={() => go(doneAct)}>{doneAct.label}</button> : null}
          {act && !(withMate && !picked) ? <p className="gb-will">{blanks.length && filled !== null && !picked ? 'Copies the reply and opens the thread in Gmail, where you paste and send it. Nothing is sent from here.' : act.will}</p> : null}
          {!notReady ? <Checklist list={it.subtasks || []} busy={busy} onSave={l => setField({ subtasks: l }, 'Subtasks saved.')} /> : null}
          <div className="gs-pair">
            {it.more.filter(a => replying || !(a === doneAct && (!it.main || withMate) && !blanks.length)).map(a => <button key={a.id} type="button" className="gd-text" disabled={busy} onMouseEnter={() => !replying && setPicked(a)} onFocus={() => !replying && setPicked(a)} onMouseLeave={() => !replying && setPicked(null)} onBlur={() => !replying && setPicked(null)} onClick={() => go(a)}>{a.label}</button>)}
            {replying ? <button type="button" className="gd-text" onClick={() => { setReplying(false); setPicked(null) }}>Cancel</button> : null}
            {legal ? null : <button type="button" className="gd-text" disabled={busy} onClick={() => onGive(it)}>{it.given || it.owner !== 'jon' ? 'Give to someone else' : 'Give to someone'}</button>}
            {it.given || (it.owner !== 'jon' && [it, ...it.also].some(m => m.source === 'task')) ? <button type="button" className="gd-text" disabled={busy} onClick={takeBack}>Take it back</button> : null}
            <button type="button" className="gd-text" aria-expanded={changing} onClick={() => setChanging(x => !x)}>Details</button>
          </div>
        </div>
        {it.given ? <p className="gb-eve"><b>{it.given.name} has this.</b> {it.given.told === 'slack' ? 'Told in Slack' : 'Saved, not messaged'} {new Date(it.given.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}: "{it.given.words}"{it.given.reply ? ` They said: ${it.given.reply.state === 'done' ? 'done' : 'working on it'}${it.given.reply.note ? ', "' + it.given.reply.note + '"' : ''}.` : ' No answer yet.'}</p> : null}
        {it.since ? <p className="gs-soft">Raised in Slack {whenET(it.since)}.</p> : null}
        {it.rankReason ? <p className="gb-eve"><b>Why it is here:</b> {it.rankReason}</p> : null}
        {changing ? <div className="gb-meta">
          <div className="gb-chips" role="group" aria-label="Due date">
            <span>Due</span>
            {dueChoices(today).map(c => <button key={c.day} type="button" aria-pressed={it.due === c.day} disabled={busy} onClick={() => setDue(c.day)}>{c.label}</button>)}
            <input type="date" aria-label="Pick a date" value={it.due || ''} disabled={busy} onChange={e => e.target.value && setDue(e.target.value)} />
          </div>
          {!notReady ? <div className="gb-fields">
            <label><span>Section</span><select value={it.section === 'old' ? '' : it.section} disabled={busy} onChange={e => setField({ section: e.target.value || null }, 'Moved. It stays there until you move it.')}>
              {it.section === 'old' ? <option value="">Old items to clear</option> : null}
              {TODO_SECTIONS.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></label>
            <label><span>Area</span><select value={it.area} disabled={busy} onChange={e => setField({ area: e.target.value }, 'Area saved.')}>{AREAS.map(a => <option key={a} value={a}>{a}</option>)}</select></label>
            <label><span>Repeats</span><select value={it.repeat || ''} disabled={busy} onChange={e => setField({ repeat: e.target.value || null }, e.target.value ? 'It will come back after Done.' : 'It no longer repeats.')}>
              <option value="">Never</option>{REPEATS.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select></label>
          </div> : <p className="gs-soft">Sections, subtasks and comments turn on once the To-do update is set up.</p>}
          {!notReady ? <Comments list={it.comments || []} busy={busy} onAdd={t => setField({ comment: t }, 'Comment saved. Nobody was messaged.')} /> : null}
          {!notReady ? <History k={it.key} todo={todo} reload={reload} say={say} /> : null}
          {it.also.length ? <p className="gs-soft">Also on: {it.also.map((m, i) => <span key={m.source + m.id}>{i ? ', ' : ''}{m.link ? <a className="gd-text" href={m.link} target="_blank" rel="noopener noreferrer">{SRC_WORD[m.source]}</a> : SRC_WORD[m.source]}</span>)}. One item; Done closes all of them.</p> : null}
          {it.link && !it.draft ? <a className="gd-text" href={it.link} target="_blank" rel="noopener noreferrer">Open the source</a> : null}
          <details className="gd-details"><summary>Merge with another item</summary>
            <select defaultValue="" disabled={busy} aria-label="Join with" onChange={e => same(e.target.value)}><option value="">Pick the item this duplicates…</option>{others.map(o => <option key={o.key} value={o.key}>{o.title.slice(0, 70)}</option>)}</select>
          </details>
        </div> : null}
      </div> : null}
    </div>
  )
}

/** "Add a task" at the foot of a section: Enter saves it there. */
function AddTask({ section, name, onAdd, off, focus, onClose }: { section: TodoSection; name: string; onAdd: (s: TodoSection, t: string) => Promise<boolean>; off: boolean; focus?: boolean; onClose?: () => void }) {
  const [t, setT] = useState('')
  const [busy, setBusy] = useState(false)
  if (off) return null
  return (
    <form className="gb-add" onSubmit={async e => { e.preventDefault(); if (!t.trim() || busy) return; setBusy(true); try { if (await onAdd(section, t)) setT('') } finally { setBusy(false) } }}>
      <span aria-hidden="true">+</span>
      <input type="text" value={t} onChange={e => setT(e.target.value)} placeholder="Add a task" aria-label={'Add a task to ' + name} autoComplete="off" maxLength={200} disabled={busy} autoFocus={focus} onKeyDown={e => { if (e.key === 'Escape') onClose?.() }} />
      {t.trim() ? <button type="submit" className="gd-text" disabled={busy}>Add</button> : null}
    </form>
  )
}

/** Subtasks: tick, add, remove. A meeting is a repeating task whose subtasks are the questions. */
function Checklist({ list, busy, onSave }: { list: Subtask[]; busy: boolean; onSave: (l: { id: string; t: string; done: boolean }[]) => void }) {
  const [t, setT] = useState('')
  const base = list.map(s => ({ id: s.id, t: s.t, done: s.done }))
  return (
    <div className="gb-subs">
      <h4>Subtasks{list.length ? <span> {subtaskLine(list)}</span> : null}</h4>
      {list.map(s => (
        <div key={s.id} className="gb-subrow">
          <label><input type="checkbox" checked={s.done} disabled={busy} onChange={() => onSave(base.map(x => (x.id === s.id ? { ...x, done: !x.done } : x)))} /><span className={s.done ? 'gb-did' : ''}>{s.t}</span></label>
          <button type="button" className="gb-x" disabled={busy} aria-label={'Remove ' + s.t} title="Remove" onClick={() => onSave(base.filter(x => x.id !== s.id))}>×</button>
        </div>
      ))}
      <form onSubmit={e => { e.preventDefault(); if (!t.trim()) return; onSave([...base, { id: '', t, done: false }]); setT('') }}>
        <input type="text" value={t} onChange={e => setT(e.target.value)} placeholder="Add a subtask" aria-label="Add a subtask" autoComplete="off" maxLength={200} disabled={busy} />
      </form>
    </div>
  )
}

/** Comments: Jon's notes on the row. Saved only; nobody is messaged. */
function Comments({ list, busy, onAdd }: { list: { id: string; by: string; at: string; t: string }[]; busy: boolean; onAdd: (t: string) => void }) {
  const [t, setT] = useState('')
  return (
    <div className="gb-subs">
      <h4>Comments</h4>
      {list.map(c => <p key={c.id} className="gb-cm"><b>{c.by}</b> <small>{new Date(c.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}</small><br />{c.t}</p>)}
      <form className="gb-cmf" onSubmit={e => { e.preventDefault(); if (!t.trim()) return; onAdd(t); setT('') }}>
        <input type="text" value={t} onChange={e => setT(e.target.value)} placeholder="Leave a note" aria-label="Comment" autoComplete="off" maxLength={2000} disabled={busy} />
        <button type="submit" className={'gd-text' + (t.trim() ? ' gb-on-save' : '')} disabled={busy || !t.trim()}>Save</button>
      </form>
      <small className="gs-soft">Notes are saved here only. Nobody is messaged.</small>
    </div>
  )
}

/** Every change to the row's To-do fields, newest first, each with Undo. */
function History({ k, todo, reload, say }: { k: string; todo: (b: Record<string, unknown>) => Promise<any>; reload: () => Promise<void>; say: (m: string) => void }) {
  const [list, setList] = useState<{ id: number; at: string; by: string; changes: { field: string }[]; undone_at: string | null }[] | null>(null)
  const open = async () => { const r = await fetch('/api/gm/todo?key=' + encodeURIComponent(k), { cache: 'no-store' }); const j = await r.json().catch(() => ({})); setList(j?.versions || []) }
  const WORD: Record<string, string> = { section: 'section', area: 'area', repeat: 'repeat', subtasks: 'subtasks', comments: 'comments', rank: 'order', rank_reason: 'reason', closed: 'status to done' }
  return (
    <details className="gd-details" onToggle={e => { if ((e.currentTarget as HTMLDetailsElement).open && !list) open() }}>
      <summary>Changes</summary>
      {!list ? <p className="gs-soft">Loading…</p> : !list.length ? <p className="gs-soft">No changes yet.</p> : list.map(v => (
        <p key={v.id} className="gb-ver"><span>{v.by} changed the {v.changes.map(c => WORD[c.field] || c.field).join(', ')} · {new Date(v.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })}</span>
          {v.undone_at ? <small>Undone</small> : <button type="button" className="gd-text" onClick={async () => { if (await todo({ action: 'undo', version: v.id })) { say('Put back.'); setList(null); await reload() } }}>Undo</button>}</p>
      ))}
    </details>
  )
}

/** A group of rows (one person, time cards, alerts): opens to its rows, each with its own buttons, plus Mark all done. */
function GroupRow({ it, ...rp }: RowProps & { it: BoardItem }) {
  const { today, openKey, setOpenKey, run } = rp
  const on = openKey === it.key || !!it.kids?.some(k => k.key === openKey)
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState(false)
  const red = it.section === 'urgent' || it.overdue
  const sub = it.section === 'waiting' ? `With ${it.waitingOn || it.ownerName} · ${it.area}` : `${it.kids!.length} items · ${it.area}`
  const closeAll = it.main || it.more.find(a => a.id === 'group_done') || null
  const doAll = async () => { if (!closeAll) return; setBusy(true); try { await run(it, closeAll) } finally { setBusy(false) } }
  return (
    <div className={'gb-item' + (on ? ' gb-on' : '')}>
      <div className="gb-line">
        <span className="gb-ava gb-grp gb-gcount" aria-hidden="true">{it.kids!.length}</span>
        <button type="button" className="gb-row" aria-expanded={on} onClick={() => setOpenKey(on ? null : it.key)}>
          <span className="gb-t">{it.title}<small>{sub}</small></span>
          <span className="gb-c gb-cown">{it.section === 'waiting' ? 'With ' + (it.waitingOn || it.ownerName) : it.ownerName}</span>
          <em className={red && it.section === 'urgent' ? 'gb-red' : it.overdue ? 'gb-late' : ''}>{dueLabel(it, today)}</em>
          <span className="gb-c gb-carea">{it.area}</span>
        </button>
      </div>
      {on ? <div className="gb-open">
        {it.main ? <div className="gs-act"><button type="button" className="gd-main gs-big" disabled={busy} onClick={doAll}>{it.main.label}</button><p className="gb-will">{it.main.will}</p></div> : null}
        <div className="gb-list gb-kids">{it.kids!.map(k => <Row key={k.key} it={k} {...rp} />)}</div>
        {!it.main && closeAll ? <div className="gs-pair">
          {sure ? <><button type="button" className="gd-text gb-warn" disabled={busy} onClick={doAll}>Yes, close all {it.kids!.length}</button><button type="button" className="gd-text" onClick={() => setSure(false)}>Cancel</button></>
            : <button type="button" className="gd-text" onClick={() => setSure(true)}>{closeAll.label}</button>}
          {sure ? <p className="gb-will">{closeAll.will} Unanswered emails in it close too.</p> : null}
        </div> : null}
      </div> : null}
    </div>
  )
}

function BoardStyle() {
  return <style dangerouslySetInnerHTML={{ __html: `
.gb .gb-navlink{flex:1;display:flex;align-items:center;justify-content:center;color:#D5DAF3;min-height:48px;font-weight:600;text-decoration:none;border-bottom:4px solid transparent}
.gb-back{max-width:720px;margin:8px auto;padding:0 16px}
.gb .gb-strip{border:0;border-radius:14px;min-height:56px;padding:0 16px;font-weight:400}
.gb-strip{width:100%;display:flex;justify-content:space-between;align-items:center;gap:12px;background:#fff;border:0;border-radius:14px;min-height:56px;padding:0 16px;text-align:left;color:var(--ink);cursor:pointer;font-size:15px}
.gb-strip b{font-weight:700;margin-right:6px}.gb-go{white-space:nowrap;color:var(--navy);font-weight:600;text-decoration:underline;text-underline-offset:3px}
.gb-fil{display:flex;gap:10px;margin:14px 0 4px}.gb-fil label{flex:1;display:flex;flex-direction:column;font-size:13px;color:var(--soft);gap:2px}
.gb select,.gb input[type=date]{min-height:44px;border:1px solid var(--edge);border-radius:12px;background:#fff;padding:0 10px;font:inherit;color:var(--ink)}
.gb h3{font-size:16px;font-weight:700;margin:24px 0 8px;display:flex;justify-content:space-between;align-items:baseline}
.gb h3 span{font-weight:500;color:var(--soft);font-size:14px}
.gb .gb-red{color:#A3271F!important;font-weight:700!important}
.gb-list{background:#fff;border-radius:14px;overflow:hidden}
.gb-item{border-bottom:1px solid var(--sand2)}.gb-list>:last-child{border-bottom:0}
.gb .gb-row{border:0;border-radius:0;box-shadow:none;padding:16px 16px;min-height:68px;background:none;font-weight:600;font-size:16px}
.gb-row{display:flex;width:100%;gap:12px;align-items:center;text-align:left;border:0;background:none;padding:16px 16px;min-height:68px;font-weight:600;color:var(--ink);cursor:pointer;font-size:16px}
.gb-row:focus-visible{outline:3px solid #7C8BE0;outline-offset:-3px}
.gb-t{flex:1}.gb-t small{display:block;font-weight:400;font-size:14px;color:var(--soft)}
.gb-row em{flex:none;font-style:normal;font-weight:500;font-size:14px;color:var(--soft)}
.gb-ava{flex:none;width:34px;height:34px;border-radius:50%;background:var(--navy);color:#fff;display:grid;place-items:center;font-weight:700;font-size:13px}
.gb-ava.gb-ag{background:var(--sand2);color:var(--ink)}
.gb-ava.gb-grp{background:#fff;color:var(--navy);border:2px solid var(--navy)}
.gb .gb-fold{display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;margin-top:20px}
.gb .gb-fold span:first-child{flex:1;min-width:0}.gb .gb-fold span+span{flex:none;white-space:nowrap;margin-left:0}
.gb-sub{font-size:14px;font-weight:600;color:var(--soft);margin:14px 0 6px;display:flex;justify-content:space-between}
.gb-kids{border:1px solid var(--sand2)}
.gb-on .gb-row{padding-bottom:4px}
.gb-open{padding:6px 14px 18px;display:flex;flex-direction:column;gap:14px}
.gb-will{margin:0;color:var(--soft);font-size:14px;line-height:1.4}
.gb-stale{margin:0 0 6px;font-size:13px;color:var(--navy,#0A175F);font-weight:600}.gb-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:stretch}.gb-arch{order:3;flex-basis:100%;text-align:left;color:var(--soft)}.gb-bar .gb-strip{flex:1}
.gb .gb-filt{flex:none;border-radius:14px;min-height:56px;border:0;background:#fff;padding:0 16px}
.gb .gb-filt[aria-pressed=true]{background:var(--navy);color:#fff}
.gb-blanks{display:flex;flex-direction:column;gap:10px}.gb-blanks label{display:flex;flex-direction:column;gap:4px;font-size:14px;color:var(--soft)}
.gb-blanks input{min-height:44px;border:1px solid var(--edge);border-radius:12px;padding:0 12px;font:inherit;color:var(--ink);background:#fff}
.gb .gb-warn{color:#A3271F}
.gb-draft{padding:10px 14px;white-space:pre-wrap;font-size:15px}
.gb-meta{display:flex;flex-direction:column;gap:12px;border-top:1px solid var(--sand2);padding-top:12px}
.gb-chips{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.gb-chips>span{font-size:14px;color:var(--soft);margin-right:2px}
.gb-chips button{min-height:40px;border:1px solid var(--edge);border-radius:20px;background:#fff;padding:0 14px;font-size:14px;color:var(--ink);cursor:pointer}
.gb-chips [aria-pressed=true]{background:var(--navy);border-color:var(--navy);color:#fff}
.gb-own{display:flex;flex-direction:column;gap:4px;font-size:14px;color:var(--soft)}.gb-own small{font-size:13px}
.gb-line{display:flex;align-items:center}
.gb-line .gb-row{flex:1}
.gb .gb-check{flex:none;width:24px;height:24px;margin-left:16px;border-radius:50%;border:2px solid var(--edge);background:#fff;padding:0;min-height:0;cursor:pointer;position:relative}
.gb .gb-check::after{content:"";position:absolute;inset:-10px}
.gb .gb-check:hover,.gb .gb-check:focus-visible{border-color:var(--navy);background:var(--sand)}
.gb .gb-nocheck{border-style:dashed;opacity:.35;cursor:default}
.gb-line .gb-row{padding-left:12px}
.gb .gb-gcount{margin-left:6px;width:34px;height:34px}
.gb-c,.gb-heads,.gb .gb-t .gb-sub-d{display:none}
@media (min-width:900px){
  .gb .gs-page{max-width:1120px}
  .gb-heads{display:grid;grid-template-columns:1fr 170px 100px 120px;gap:14px;padding:18px 16px 0 52px;font-size:13px;font-weight:600;color:var(--soft)}
  .gb-line .gb-row{display:grid;grid-template-columns:1fr 170px 100px 120px;gap:14px;min-height:56px;padding-top:10px;padding-bottom:10px}
  .gb .gb-t .gb-sub-m{display:none}.gb .gb-t .gb-sub-d{display:block}
  .gb-c{display:flex;align-items:center;gap:8px;font-weight:400;font-size:14px;color:var(--ink)}
  .gb-carea{color:var(--soft)}
  .gb-c .gb-ava{width:26px;height:26px;font-size:11px}
  .gb-line .gb-row em{text-align:left}
}
.gb .gb-hadd{display:none;border:0;background:none;color:var(--soft);font:inherit;font-size:14px;font-weight:500;padding:0 10px;min-height:32px;cursor:pointer;margin-right:6px;border-radius:8px}
.gb .gb-hadd:hover,.gb .gb-hadd:focus-visible{color:var(--navy);background:#fff}
.gb-add-m{margin-top:24px}
@media (min-width:900px){.gb .gb-hadd{display:inline-block}}
.gb-eveline{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:6px 14px;margin:18px 2px 0;font-size:14px;color:var(--soft)}
.gb-safe-note{margin:-2px 2px 8px;font-size:14px;color:var(--soft)}
.gb-list+.gb-safe-note{margin:8px 2px 0}
.gb-safe-warn{background:#fff;border-left:4px solid #A3271F;border-radius:14px;padding:14px 16px;margin:0;font-size:15px;color:var(--ink)}
.gb .gb-srow{display:flex;gap:12px;align-items:center;padding:16px;min-height:68px;color:var(--ink);text-decoration:none;font-weight:600;font-size:16px;border-left:4px solid #A3271F}
.gb .gb-srow:focus-visible{outline:3px solid #7C8BE0;outline-offset:-3px}
.gb .gb-srow em{flex:none;font-style:normal;font-weight:600;font-size:14px;color:var(--navy);text-decoration:underline;text-underline-offset:3px}
.gb-kind{flex:none;font-size:13px;font-weight:600;color:var(--navy);background:var(--sand2);border-radius:999px;padding:4px 10px;white-space:nowrap}
@media (max-width:640px){.gb .gb-srow{flex-wrap:wrap;gap:6px 10px}.gb .gb-srow .gb-t{flex-basis:100%;order:2}.gb .gb-srow em{order:3}}
.gb-n{font-weight:600;color:var(--soft);margin-right:6px}
.gb .gb-t .gb-why{color:var(--ink)}
.gb .gb-late{color:var(--navy)!important;font-weight:700!important}
.gb .gb-x{border:0;background:none;color:var(--soft);font-size:20px;line-height:1;width:44px;height:44px;padding:0;cursor:pointer;border-radius:8px}
.gb .gb-x:hover,.gb .gb-x:focus-visible{color:var(--navy);background:var(--sand)}
@media (hover:hover){.gb .gb-subrow .gb-x{opacity:0}.gb .gb-subrow:hover .gb-x,.gb .gb-subrow .gb-x:focus-visible{opacity:1}}
.gb .gb-on-save{color:var(--navy)!important;font-weight:600}
.gb-add{display:flex;align-items:center;gap:10px;padding:0 16px;min-height:52px;border-top:1px solid var(--sand2)}
.gb-addonly{margin-top:8px}.gb-addonly .gb-add{border-top:0}
.gb-add>span{flex:none;width:34px;text-align:center;color:var(--soft);font-size:20px;font-weight:500}
.gb-add input{flex:1;border:0;background:none;font:inherit;font-size:16px;color:var(--ink);min-height:44px;outline:none}
.gb-add input::placeholder{color:var(--soft)}
.gb-fields{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.gb-fields label{display:flex;flex-direction:column;gap:4px;font-size:14px;color:var(--soft)}
@media (max-width:560px){.gb-fields{grid-template-columns:1fr}}
.gb-subs{display:flex;flex-direction:column;gap:6px}.gb-subs h4{margin:0;font-size:14px;font-weight:700}.gb-subs h4 span{font-weight:500;color:var(--soft)}
.gb-subrow{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:44px}
.gb-subrow label{display:flex;align-items:center;gap:10px;flex:1;font-size:15px}.gb-subrow input{width:20px;height:20px;accent-color:#0A175F}
.gb-did{text-decoration:line-through;color:var(--soft)}
.gb-subs input[type=text]{min-height:44px;border:1px solid var(--edge);border-radius:12px;padding:0 12px;font:inherit;font-size:16px;color:var(--ink);background:#fff;width:100%}
.gb-cmf{display:flex;gap:8px;align-items:center}
.gb-cm{margin:0;font-size:15px;background:var(--sand);border-radius:10px;padding:8px 12px}.gb-cm small{color:var(--soft)}
.gb-ver{display:flex;justify-content:space-between;gap:10px;font-size:14px;margin:6px 0}.gb-ver small{color:var(--soft)}
.gb-eve{margin:0;font-size:14px;color:var(--soft)}.gb-eve b{color:var(--ink)}
` }} />
}
