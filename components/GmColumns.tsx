'use client'
// THE WORK BOARD (Jon 2026-12-31: "an Asana type board ... under the GM desk ... delegate and see all of the different
// things that we're doing and working on"). Columns over the same rows as the To-do list (components/GmBoard.tsx):
//   by when    Urgent, Today, This week, Later, With others, Done today. Drag a card, or use Move on a phone or keyboard.
//   by person  one column per person or agent. Dropping a card on someone opens the hand-over with them picked.
// Dropping never sends anything by itself: handing work over always goes through GivePanel, which shows the exact message.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { TODO_SECTIONS, subtaskLine, type TodoItem, type TodoSection } from '@/lib/gm-todo-rules'
import { GIVE_LINK, giveText, whenET, WORDS_MAX } from '@/lib/gm-check-rules'
import { dueChoices } from '@/lib/gm-board-rules'

export type Mate = { email: string; name: string; covers: string; slack: boolean; login: boolean }
export type AgentRow = { key: string; name: string; role: string }
export type ClosedRow = { id: string; title: string; line: string; at: string; who: 'check' | 'slack' | 'you' | 'agent'; by: string; undo: { version: number } | { members: { source: string; id: string }[] } | null }
export type CheckState = { at: string; looked: number; closed: number; asked: number; left: number; problems: string[] } | null
type Item = TodoItem

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || '?'
const CARDS = 12
/** One person, whether Slack wrote "Sam Rivera" or the team list says "Sam". */
export function personKeyOf(it: Pick<Item, 'owner' | 'ownerName'>, team: Mate[]): { key: string; name: string } {
  if (!it.owner.startsWith('p:')) return { key: it.owner, name: it.ownerName }
  const first = it.ownerName.toLowerCase().split(/\s+/)[0]
  const hits = team.filter(t => t.name.toLowerCase() === it.ownerName.toLowerCase() || t.name.toLowerCase().split(/\s+/)[0] === first)
  return hits.length === 1 ? { key: 'mate:' + hits[0].email, name: hits[0].name } : { key: it.owner, name: it.ownerName }
}

export function Columns({ by, items, team, agents, today, closed, onOpen, onMove, onDone, onGive, onUndo, addFor, dueOf }: {
  by: 'when' | 'who'; items: Item[]; team: Mate[]; agents: AgentRow[]; today: string; closed: ClosedRow[]
  onOpen: (it: Item) => void; onMove: (it: Item, s: TodoSection) => void; onDone: (it: Item) => void
  onGive: (it: Item, to?: string) => void; onUndo: (r: ClosedRow) => void
  addFor: (s: TodoSection, name: string) => ReactNode; dueOf: (it: Item) => string
}) {
  const [over, setOver] = useState<string | null>(null)
  const [all, setAll] = useState<Record<string, boolean>>({})
  const drag = useRef<Item | null>(null)
  const live = useMemo(() => items.filter(i => i.section !== 'old'), [items])
  const cols = useMemo(() => {
    if (by === 'when') return TODO_SECTIONS.filter(s => s.id !== 'urgent' || live.some(i => i.section === 'urgent')).map(s => ({ id: s.id as string, name: s.id === 'waiting' ? 'With others' : s.name, rows: live.filter(i => i.section === s.id) }))
    const m = new Map<string, { id: string; name: string; rows: Item[] }>([['jon', { id: 'jon', name: 'You', rows: [] }]])
    for (const it of live) { const p = personKeyOf(it, team); const c = m.get(p.key) || { id: p.key, name: p.name, rows: [] }; c.rows.push(it); m.set(p.key, c) }
    const list = Array.from(m.values())
    return [list[0], ...list.slice(1).sort((a, b) => b.rows.length - a.rows.length || a.name.localeCompare(b.name))]
  }, [by, live, team])
  const drop = (col: string) => {
    const it = drag.current; drag.current = null; setOver(null)
    if (!it) return
    if (col === 'done') return onDone(it)
    if (by === 'when') { if (it.section === col) return; if (col === 'waiting') return onGive(it); return onMove(it, col as TodoSection) }
    if (personKeyOf(it, team).key === col) return
    if (col === 'jon') return onMove(it, 'today')
    onGive(it, agents.some(a => a.key === col) ? 'agent:' + col : col)
  }
  const zone = (id: string) => ({
    onDragOver: (e: React.DragEvent) => { if (drag.current) { e.preventDefault(); if (over !== id) setOver(id) } },
    onDragLeave: (e: React.DragEvent) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setOver(o => (o === id ? null : o)) },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); drop(id) },
  })
  // On a phone one column shows at a time: this line says which, and steps to the next (Mia 12-31).
  const strip = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(0)
  const names = [...cols.map(c => c.name), 'Done today'], pos = Math.min(at, names.length - 1)
  const colEls = () => Array.from(strip.current?.children || []) as HTMLElement[]
  const onScroll = () => {
    const box = strip.current, xs = colEls()
    if (!box || !xs.length) return
    const mid = box.getBoundingClientRect().left + box.clientWidth / 2
    let best = 0, d = Infinity
    xs.forEach((x, i) => { const b = x.getBoundingClientRect(), n = Math.abs(b.left + b.width / 2 - mid); if (n < d) { d = n; best = i } })
    setAt(best)
  }
  const step = (n: number) => { const el = colEls()[Math.max(0, Math.min(names.length - 1, pos + n))]; if (el && strip.current) strip.current.scrollBy({ left: el.getBoundingClientRect().left - strip.current.getBoundingClientRect().left - 16 }) }
  const card = (it: Item) => {
    const p = personKeyOf(it, team), due = dueOf(it), subs = subtaskLine(it.subtasks || []), group = !!it.kids?.length
    const doneAct = [it.main, ...it.more].some(a => a && /_done$/.test(a.id) && a.id !== 'group_done')
    return (
      <article key={it.key} className={'gk-card' + (it.section === 'urgent' ? ' gk-hot' : '')} draggable={!group}
        onDragStart={e => { drag.current = it; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.key) }} onDragEnd={() => { drag.current = null; setOver(null) }}>
        <div className="gk-top">
          {doneAct ? <button type="button" className="gb-check" aria-label={'Mark done: ' + it.title} title="Mark done. Nothing is sent." onClick={() => onDone(it)} /> : null}
          <button type="button" className="gk-title" onClick={() => onOpen(it)}>{it.title}</button>
        </div>
        {it.looksDone ? <span className="gk-chip">Is this done?</span> : null}
        {it.given?.reply ? <p className="gk-say"><b>{it.given.name}:</b> {it.given.reply.state === 'done' ? 'done' : 'working on it'}{it.given.reply.note ? `, "${it.given.reply.note}"` : ''}</p> : null}
        <div className="gk-foot">
          {it.owner === 'jon' ? null : <span className="gk-who" title={p.name}><span className="gb-ava gb-ag" aria-hidden="true">{initials(p.name)}</span>{by === 'who' ? '' : p.name.split(' ')[0]}</span>}
          {due && due !== 'No date' ? <span className={it.overdue ? 'gb-late' : ''}>{due}</span> : null}
          <span>{group ? it.kids!.length + ' items' : it.area}</span>
          {subs ? <span>{subs.replace(" of ", "/")}</span> : null}
          {group ? null : <select className="gk-move" aria-label={'Move ' + it.title} value="" onChange={e => { const v = e.target.value; e.target.value = ''; if (v === 'done') onDone(it); else if (v === 'waiting') onGive(it); else if (v) onMove(it, v as TodoSection) }}>
            <option value="">Move</option>
            {TODO_SECTIONS.filter(s => s.id !== 'waiting' && (s.id !== it.section || it.owner !== 'jon')).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            <option value="waiting">Give to someone…</option>
            {doneAct ? <option value="done">Done</option> : null}
          </select>}
        </div>
      </article>
    )
  }
  return (<>
    <div className="gk-pager">
      <button type="button" aria-label="Previous column" disabled={pos === 0} onClick={() => step(-1)}>‹</button>
      <span aria-live="polite"><b>{names[pos]}</b> · {pos + 1} of {names.length}</span>
      <button type="button" aria-label="Next column" disabled={pos === names.length - 1} onClick={() => step(1)}>›</button>
    </div>
    <div className="gk" ref={strip} onScroll={onScroll} role="group" aria-label={by === 'when' ? 'Board by when' : 'Board by person'}>
      {cols.map(c => {
        const rows = all[c.id] ? c.rows : c.rows.slice(0, CARDS)
        return (
          <section key={c.id} className={'gk-col' + (over === c.id ? ' gk-over' : '')} aria-label={`${c.name}, ${c.rows.length}`} {...zone(c.id)}>
            <h3 className={c.id === 'urgent' ? 'gb-red' : ''}>{c.name} <span>{c.rows.length}</span></h3>
            <div className="gk-cards">
              {rows.map(card)}
              {!c.rows.length ? <p className="gk-none">{by === 'when' && c.id === 'waiting' ? 'Drop a card here to give it to someone.' : 'Nothing here.'}</p> : null}
              {c.rows.length > rows.length ? <button type="button" className="gd-text" onClick={() => setAll(a => ({ ...a, [c.id]: true }))}>Show {c.rows.length - rows.length} more</button> : null}
              {by === 'when' && c.id !== 'waiting' ? addFor(c.id as TodoSection, c.name) : null}
            </div>
          </section>
        )
      })}
      <section className={'gk-col gk-donecol' + (over === 'done' ? ' gk-over' : '')} aria-label={`Done today, ${closed.length}`} {...zone('done')}>
        <h3>Done today <span>{closed.length}</span></h3>
        <div className="gk-cards">
          {(all.done ? closed : closed.slice(0, CARDS)).map(r => (
            <article key={r.id} className="gk-card gk-closed">
              <p className="gk-title">{r.title}</p>
              {r.line ? <p className="gk-say">{r.who === 'slack' ? 'Closed from Slack: ' : ''}{r.line}</p> : null}
              <div className="gk-foot"><span>{r.who === 'check' || r.who === 'slack' ? 'Closed for you' : r.by} · {whenET(r.at)}</span>{r.undo ? <button type="button" className="gd-text" onClick={() => onUndo(r)}>Undo</button> : null}</div>
            </article>
          ))}
          {!closed.length ? <p className="gk-none">Nothing closed yet today.</p> : null}
          {closed.length > CARDS && !all.done ? <button type="button" className="gd-text" onClick={() => setAll(a => ({ ...a, done: true }))}>Show {closed.length - CARDS} more</button> : null}
        </div>
      </section>
    </div>
  </>)
}

/** A panel over the board: closes on Escape and on the backdrop, and gives focus back to where it was. */
export function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null
    box.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current() }
      if (e.key !== 'Tab' || !box.current) return
      const f = Array.from(box.current.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,summary')).filter(x => !(x as HTMLButtonElement).disabled && x.offsetParent !== null)
      if (!f.length) return
      if (e.shiftKey && (document.activeElement === f[0] || document.activeElement === box.current)) { e.preventDefault(); f[f.length - 1].focus() }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus() }
    }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); was?.focus?.() }
  }, [])
  return (
    <div className="gk-back" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="gk-sheet" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={box}>
        <div className="gk-shead"><b>{label}</b><button type="button" className="gb-x" aria-label="Close" onClick={onClose}>×</button></div>
        {children}
      </div>
    </div>
  )
}

/** Hand a row to an agent or a teammate. Shows word for word what goes out before anything does. */
export function GivePanel({ it, to: to0, team, agents, today, onClose, onSend }: {
  it: Item; to?: string; team: Mate[]; agents: AgentRow[]; today: string; onClose: () => void
  onSend: (b: { to: string; words: string; due: string; tell: boolean }) => Promise<boolean>
}) {
  const [to, setTo] = useState(to0 || '')
  const [due, setDue] = useState(it.due && it.due >= today ? it.due : '')
  const [tell, setTell] = useState(true)
  const [typed, setTyped] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const agent = to.startsWith('agent:') ? agents.find(a => a.key === to.slice(6)) : undefined
  const mate = to.startsWith('mate:') ? team.find(t => t.email === to.slice(5)) : undefined
  // The agent desk is read by more people than this board, so an email's or a Slack issue's own words are never put in for Jon.
  const outside = [it, ...it.also].some(m => m.source === 'desk' || m.source === 'loop')
  const start = agent && outside ? '' : it.title.replace(/…$/, '')
  const words = typed ?? start
  const say = !!mate && tell && mate.slack
  const text = mate ? giveText({ name: mate.name, words: words.trim() || '…', due: due || null, link: mate.login ? '\u0001' : null }) : ''
  const send = async () => { setBusy(true); try { if (await onSend({ to, words, due, tell: say })) onClose() } finally { setBusy(false) } }
  return (
    <Sheet label="Give to someone" onClose={onClose}>
      <p className="gk-about">{it.title}</p>
      <label className="gk-f"><span>Who</span>
        <select value={to} onChange={e => setTo(e.target.value)}>
          <option value="">Pick a person or an agent</option>
          <optgroup label="Team">{team.map(t => <option key={t.email} value={'mate:' + t.email}>{t.name}{t.covers ? ' · ' + t.covers.slice(0, 40) : ''}</option>)}</optgroup>
          <optgroup label="Agents">{agents.map(a => <option key={a.key} value={'agent:' + a.key}>{a.name} · {a.role}</option>)}</optgroup>
        </select></label>
      <label className="gk-f"><span>What should they do?</span>
        <textarea rows={3} maxLength={WORDS_MAX} value={words} onChange={e => setTyped(e.target.value)} placeholder={agent && outside ? 'In your own words' : ''} /></label>
      {agent && outside ? <p className="gb-will">Only what you type here goes to {agent.name}. The {it.source === 'loop' ? 'Slack message' : 'email'} itself is not shared.</p> : null}
      <div className="gb-chips" role="group" aria-label="Due date"><span>Due</span>
        {dueChoices(today).slice(0, 3).filter((c, i, l) => l.findIndex(x => x.day === c.day) === i).map(c => <button key={c.day + c.label} type="button" aria-pressed={due === c.day} onClick={() => setDue(due === c.day ? '' : c.day)}>{c.label}</button>)}
        <input type="date" aria-label="Pick a date" value={due} min={today} onChange={e => setDue(e.target.value)} />
        {due ? <span>{new Date(due + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}</span> : null}
      </div>
      {mate ? (mate.slack
        ? <label className="gk-tick"><input type="checkbox" checked={tell} onChange={e => setTell(e.target.checked)} /><span>Send {mate.name} a Slack message now</span></label>
        : <p className="gb-will">{mate.name} was not found in Slack, so this only saves that they have it. Nobody is messaged.</p>) : null}
      {say ? <div className="gk-prev"><b>{mate!.name} gets exactly this</b><p>{"Jon's AI assistant (GM desk):\n" + text.split('\u0001')[0]}{mate!.login ? <u>{GIVE_LINK}</u> : null}{text.split('\u0001')[1] || ''}</p></div> : null}
      <div className="gs-act">
        <button type="button" className="gd-main gs-big" disabled={busy || !to || !words.trim()} onClick={send}>{!to ? 'Pick who gets it' : agent ? 'Give to ' + agent.name : say ? `Send to ${mate?.name} in Slack` : 'Save, no message'}</button>
        <p className="gb-will">{!to ? 'Nothing is sent until you press the button.' : agent ? `Goes on ${agent.name}'s desk. Nothing is sent outside Lighthouse.` : say ? 'It moves to With others. You see their answer on the card, and it closes when they mark it done.' : 'It moves to With others.'}</p>
      </div>
    </Sheet>
  )
}

/** "Is this done?": rows with a proof the check is not certain about. Two taps, no guessing. */
export function LooksDone({ items, status, busy, onYes, onNo, onOpen }: { items: Item[]; status: ReactNode; busy: string | null; onYes: (it: Item) => void; onNo: (it: Item) => void; onOpen: (it: Item) => void }) {
  const [all, setAll] = useState(false)
  if (!items.length) return <div className="gk-stat">{status}</div>
  return (
    <section aria-label="Is this done">
      <h3>Is this done? <span>{items.length}</span></h3>
      <div className="gk-stat">{status}</div>
      <div className="gb-list">
        {(all ? items : items.slice(0, 4)).map(it => (
          <div key={it.key} className="gb-item gk-ask">
            <button type="button" className="gk-title" onClick={() => onOpen(it)}>{it.title}</button>
            <p className="gk-say">{it.looksDone!.line}{it.looksDone!.link ? <> <a href={it.looksDone!.link} target="_blank" rel="noopener noreferrer">See it</a></> : null}</p>
            <div className="gk-yn"><button type="button" disabled={busy === it.key} onClick={() => onYes(it)}>Yes, close it</button><button type="button" disabled={busy === it.key} onClick={() => onNo(it)}>Not done</button></div>
          </div>
        ))}
      </div>
      {items.length > 4 && !all ? <button type="button" className="gd-text" onClick={() => setAll(true)}>Show {items.length - 4} more</button> : null}
    </section>
  )
}

export function ColumnStyle() {
  return <style dangerouslySetInnerHTML={{ __html: `
.gb .gs-page.gk-wide{max-width:1720px}
.gk-seg{display:flex;background:#fff;border-radius:14px;padding:4px;gap:2px}
.gb .gk-seg button{border:0;background:none;border-radius:10px;min-height:48px;padding:0 16px;font:inherit;font-size:15px;font-weight:600;color:var(--ink);cursor:pointer}
.gb .gk-seg button[aria-pressed=true]{background:var(--navy);color:#fff}
.gk-stat{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:2px 14px;margin:14px 2px 0;font-size:13px;color:var(--soft)}
.gk-stat b{color:var(--ink);font-weight:600}
section>.gk-stat{margin:-6px 0 8px}
.gb .gk-stat .gd-text{font-size:13px;padding:0 2px}
.gk-chip{align-self:flex-start;background:var(--sand);border-radius:999px;padding:3px 10px;font-size:13px;color:var(--navy);font-weight:600}
.gk-pager{display:none}
.gk{display:flex;gap:14px;overflow-x:auto;align-items:flex-start;padding:4px 2px 24px;margin-top:14px;scroll-snap-type:x proximity}
.gk-col{flex:1 0 236px;max-width:400px;min-width:0;background:var(--sand2);border-radius:16px;padding:12px;scroll-snap-align:start;border:2px solid transparent}
.gb .gk-col h3{margin:2px 4px 10px}
.gk-over{border-color:var(--navy)}
.gk-cards{display:flex;flex-direction:column;gap:10px}
.gk-card{background:#fff;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;cursor:grab}
.gk-hot{border-left:4px solid #A3271F}
.gk-closed{cursor:default}
.gk-top{display:flex;gap:10px;align-items:flex-start}
.gb .gk-top .gb-check{margin:0}
.gb .gk-title{flex:1;min-height:0;min-width:0;border:0;background:none;border-radius:0;padding:0;margin:0;text-align:left;font:inherit;font-size:15px;font-weight:600;line-height:1.35;color:var(--ink);cursor:pointer;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.gb .gk-title:hover{text-decoration:underline;text-underline-offset:3px}
.gb p.gk-title,.gb p.gk-title:hover{cursor:default;text-decoration:none;color:var(--soft)}
.gb .gk-title:focus-visible,.gb .gk-move:focus-visible,.gb .gk-seg button:focus-visible,.gb .gk-yn button:focus-visible{outline:3px solid #7C8BE0;outline-offset:2px}
.gk-say{margin:0;font-size:14px;line-height:1.4;color:var(--ink);overflow-wrap:anywhere}
.gk-card .gk-say{background:var(--sand);border-radius:10px;padding:8px 10px}
.gk-foot{display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px;font-size:13px;color:var(--soft)}
.gk-who{display:inline-flex;align-items:center;gap:6px;color:var(--ink)}
.gk-who .gb-ava{width:24px;height:24px;font-size:10px}
.gb .gk-move{margin-left:auto;appearance:none;-webkit-appearance:none;border:0;background:none;width:44px;min-height:28px;padding:0;font-size:13px;color:var(--soft);text-align:right;text-decoration:underline;text-underline-offset:3px;cursor:pointer}.gb .gk-move:hover{color:var(--navy)}.gb .gk-move option{color:#1B1B1F}
.gk-none{margin:4px;font-size:14px;color:var(--soft)}
.gk-cards .gb-add{border:0;background:none;padding:0 4px}
.gk-ask{padding:14px 16px;display:flex;flex-direction:column;gap:8px}
.gk-ask a{color:var(--navy);font-weight:600}
.gk-yn{display:flex;gap:8px}
.gb .gk-yn button{min-height:44px;border-radius:12px;border:1px solid var(--navy);background:#fff;color:var(--navy);padding:0 16px;font:inherit;font-size:15px;font-weight:600;cursor:pointer}
.gb .gk-yn button:first-child{background:var(--navy);color:#fff}
.gb .gk-one .gb-row{display:flex;flex-wrap:wrap;gap:6px 14px}.gb .gk-one .gb-row .gb-t{flex:1 0 100%}.gb .gk-one .gb-c{display:none}.gb .gk-one .gb-t .gb-sub-m{display:block}.gb .gk-one .gb-t .gb-sub-d{display:none}
@media (min-width:900px){.gk-ask{display:grid;grid-template-columns:1fr auto;gap:2px 20px;align-items:center}.gk-ask .gk-yn{grid-column:2;grid-row:1/3}}
.gk-back{position:fixed;inset:0;background:rgba(10,23,95,.32);z-index:80;display:flex;justify-content:flex-end}
.gk-sheet{background:var(--sand);width:min(560px,100%);height:100%;overflow-y:auto;padding:16px 18px 40px;display:flex;flex-direction:column;gap:16px;outline:none}
.gk-shead{display:flex;justify-content:space-between;align-items:center;font-size:18px}
.gk-about{margin:0;font-size:15px;line-height:1.4;color:var(--soft)}
.gk-f{display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600}
.gk-f textarea{border:1px solid var(--edge);border-radius:12px;padding:12px;font:inherit;font-size:16px;font-weight:400;color:var(--ink);background:#fff;resize:vertical}
.gk-tick{display:flex;gap:10px;align-items:center;font-size:15px;min-height:44px}.gk-tick input{width:20px;height:20px;accent-color:#0A175F}
.gk-prev{background:#fff;border-radius:14px;padding:14px 16px;font-size:14px}.gk-prev p{margin:8px 0 0;white-space:pre-wrap;line-height:1.5;font-size:15px;overflow-wrap:anywhere}
@media (max-width:640px){.gk{margin-left:-16px;margin-right:-16px;padding-left:16px;padding-right:16px;scroll-padding-left:16px;scroll-snap-type:x mandatory}.gk-col{flex:0 0 84vw}.gk-seg{flex:1 0 100%;order:-1}.gb .gk-seg button{flex:1;padding:0 6px}.gb .gk-move{min-height:44px}.gk{margin-top:4px}
.gk-pager{display:flex;align-items:center;justify-content:space-between;margin-top:16px;font-size:15px;color:var(--soft)}.gk-pager b{color:var(--ink)}
.gb .gk-pager button{width:44px;min-height:44px;border:0;border-radius:12px;background:#fff;color:var(--navy);font-size:22px;cursor:pointer}.gb .gk-pager button:disabled{opacity:.35;cursor:default}}
.gb-chips button[aria-pressed=true]{background:var(--navy);border-color:var(--navy);color:#fff}
` }} />
}
