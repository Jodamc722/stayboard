'use client'
// THE GM DESK (Jon, 2026-12-23): the first tab of the GM dashboard, Jon only. His email sorted into piles; each item
// says what Yes does, shows the reply as the email itself (edit the words in place, or ask Claude for a change, and the
// new words are highlighted), the steps after Yes, who has it and when it is due, and every change with Undo.
// Nothing here sends: Yes marks an item "approved, not sent" while sending is off. The rules are in lib/gm-desk-rules.ts.
// The look follows the desk sample Mia passed (12-23): navy, sand and white, 44px targets, 16px inputs, red only for a
// failure.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BUCKETS, BUCKET_LABEL, KIND_LABEL, STATUS_LABEL, actLine, differLine, fieldWord, yesLine, sortItems, draftTimePassed, deskView, groupKey, WORTH_MAX, type DeskView,
  isOwnKind, trackerLine, type Item, type Version, type Question,
} from '@/lib/gm-desk-rules'

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const tomorrowET = () => { const d = new Date(todayET() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }
const dayWord = (d: string | null) => { if (!d) return ''; const t = todayET(); if (d === t) return 'Today'; if (d < t) return 'Overdue'; return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }
const when = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso); if (!Number.isFinite(d.getTime())) return ''
  const same = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) === todayET()
  return d.toLocaleString('en-US', same ? { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' } : { month: 'short', day: 'numeric', timeZone: 'America/New_York' })
}
const senderName = (s: string) => (s.replace(/<[^>]*>/, '').replace(/"/g, '').trim() || s).slice(0, 60)
const QUICK: Record<string, string[]> = { email: ['Shorter', 'Warmer', 'More direct', 'Ask for an answer by Friday'], task: ['Simpler', 'Add a photo step'] }
const OPEN = new Set(['open', 'failed'])
const fromLine = (it: Item) => (it.sender === 'Your ask' ? 'From your ask' : KIND_LABEL[it.kind] + ' from ' + senderName(it.sender))

/** The words that changed between two drafts, as runs to highlight (a word-level LCS, as in the sample). */
export function diffRuns(a: string, b: string): { t: string; new: boolean }[] {
  const A = a.split(/(\s+)/), B = b.split(/(\s+)/)
  if (A.length * B.length > 400_000) return [{ t: b, new: false }]
  const L = Array.from({ length: A.length + 1 }, () => new Uint16Array(B.length + 1))
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1])
  const out: { t: string; new: boolean }[] = []
  const add = (t: string, n: boolean) => { const last = out[out.length - 1]; if (last && last.new === n) last.t += t; else out.push({ t, new: n }) }
  let i = 0, j = 0
  while (j < B.length) {
    if (i < A.length && A[i] === B[j]) { add(B[j], false); i++; j++ }
    else if (i >= A.length || L[i][j + 1] >= L[i + 1][j]) { add(B[j], !/^\s+$/.test(B[j])); j++ }
    else i++
  }
  return out
}

const grow = (e: { currentTarget: HTMLTextAreaElement }) => { const t = e.currentTarget; t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px' }
const growRef = (t: HTMLTextAreaElement | null) => { if (t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px' } }

type Pile = DeskView | 'completed'
type State = { on: boolean; lastRunAt: string | null; lastRun?: { at: string; failed: number; left: number; stopped: string | null } | null; mailbox: string | null; granted: boolean }

export function GmDesk() {
  const [items, setItems] = useState<Item[] | null>(null)
  const [state, setState] = useState<State | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [notReady, setNotReady] = useState(false)
  const [pile, setPile] = useState<Pile>('needs_you')
  const [toastOpen, setToastOpen] = useState<string | null>(null)  // the item the chat box just made, for the toast's Open
  const [picked, setPicked] = useState<Set<string> | null>(null)   // Select mode: the ticked items
  const [undoIds, setUndoIds] = useState<string[] | null>(null)    // the last Done, for the toast's Undo
  const [openId, setOpenId] = useState<string | null>(null)
  const [sorting, setSorting] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const tt = useRef<any>(null)
  const say = (m: string, ms = 4000) => { clearTimeout(tt.current); setToast(m); tt.current = setTimeout(() => setToast(null), ms) }

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/gm/desk', { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (j?.notReady) { setNotReady(true); setItems([]); return }
      if (!r.ok || !j?.ok) { setErr(j?.error || j?.message || 'The desk could not be read just now.'); return }
      setErr(null); setItems(j.items || []); setState(j.state || null)
    } catch { setErr('The desk could not be read just now.') }
  }, [])
  useEffect(() => { load() }, [load])
  // Keep the page fresh: reload the list every minute while it is open and visible.
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') load() }, 60_000)
    return () => clearInterval(t)
  }, [load])

  const live = useMemo(() => (items || []).filter(it => OPEN.has(it.status)), [items])
  // Where each open item shows (display only): Needs you, Worth a look (newest 7), Waiting, Filed, Private.
  const views = useMemo(() => {
    const v: Record<DeskView, Item[]> = { needs_you: [], worth: [], waiting: [], filed: [], private: [], coming: [] }
    const why: Record<string, string> = {}
    for (const it of live) { const d = deskView(it); v[d.view].push(it); if (d.why) why[it.id] = d.why }
    v.worth = [...v.worth].sort((a, b) => (b.last_msg_at || '').localeCompare(a.last_msg_at || ''))
    v.filed = [...v.filed, ...v.worth.slice(WORTH_MAX)]
    v.worth = v.worth.slice(0, WORTH_MAX)
    v.coming = [...v.coming].sort((a, b) => (a.due || '').localeCompare(b.due || ''))
    // Rows about the same thing (time card reviews) show as one; Done on it closes them all.
    const group: Record<string, Item[]> = {}
    const firstOf: Record<string, string> = {}
    v.needs_you = sortItems(v.needs_you).filter(it => {
      const k = groupKey(it.title)
      if (!k) return true
      if (!firstOf[k]) { firstOf[k] = it.id; group[it.id] = [it]; return true }
      group[firstOf[k]].push(it); return false
    })
    return { v, why, group }
  }, [live])
  const shown = useMemo(() => (pile === 'completed' ? [] : pile === 'worth' || pile === 'coming' ? views.v[pile] : sortItems(views.v[pile])), [views, pile])
  const others = useMemo(() => (pile === 'needs_you' ? (items || []).filter(it => !OPEN.has(it.status) && deskView(it).view === 'needs_you').slice(0, 50) : []), [items, pile])
  const open = useMemo(() => (items || []).find(x => x.id === openId) || null, [items, openId])
  const replace = (it: Item) => setItems(list => { const l = list || []; return l.some(x => x.id === it.id) ? l.map(x => (x.id === it.id ? it : x)) : [it, ...l] })

  const [closing, setClosing] = useState(false)
  // Done, no reply: closes on the desk only (Gmail is never touched). Each is its own change, so each can be undone.
  const doneMany = async (list: Item[]) => {
    setClosing(true)
    const ok: string[] = []
    try {
      for (const it of list) {
        const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'patch', id: it.id, patch: { status: 'done' }, expect: it.updated_at }) })
        const j = await r.json().catch(() => ({}))
        if (j?.ok && j.item) { replace(j.item); ok.push(it.id) }
      }
      setPicked(null); setUndoIds(ok)
      if (openId && ok.includes(openId)) { const rest = shown.filter(x => !ok.includes(x.id)); setOpenId(rest[0]?.id || null) }
      say(ok.length === 1 ? 'Done.' : `Done: ${ok.length}.`, 8000)
    } finally { setClosing(false) }
  }
  const undoDone = async () => {
    const ids = undoIds || []
    setUndoIds(null); setToast(null)
    for (const id of ids) {
      const it = (items || []).find(x => x.id === id)
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'patch', id, patch: { status: 'open' }, expect: it?.updated_at }) })
      const j = await r.json().catch(() => ({}))
      if (j?.item) replace(j.item)
    }
    say('Brought back.')
  }

  const sortNow = async () => {
    setSorting(true)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'sort' }) })
      const j = await r.json().catch(() => ({}))
      say(j?.ok ? `Read ${j.looked} thread${j.looked === 1 ? '' : 's'}: ${j.made} new, ${j.updated} updated${j.rechecked ? `, ${j.rechecked} checked again against today` : ''}.${j.failed ? ` ${j.failed} could not be read; they are tried again next time.` : ''}${j.stopped ? ' Stopped early; refresh again for the rest.' : ''}` : (j?.why || j?.error || 'The inbox could not be read.'), 8000)
      await load()
    } finally { setSorting(false) }
  }

  if (notReady) return <div className="gd"><Style /><p className="gd-none">The desk is built but its tables are not set up yet. It starts once the release is approved.</p></div>

  const TITLE: Record<Pile, string> = { needs_you: 'Needs you', worth: 'Worth a look', waiting: 'Waiting on others', filed: 'Filed', private: 'Private mail', coming: 'Coming up', completed: 'Completed' }
  const heading = pile === 'needs_you'
    ? (shown.length ? `${shown.length} ${shown.length === 1 ? 'thing needs' : 'things need'} you` : 'Nothing needs you')
    : pile === 'completed' ? 'Completed' : `${TITLE[pile]}${shown.length ? ': ' + shown.length : ''}`
  const unread = (state?.lastRun?.failed || 0) + (state?.lastRun?.left || 0)
  const go = (v: Pile) => { setPile(v); setOpenId(null); setPicked(null) }
  const tick = (id: string) => setPicked(p => { const n = new Set(p || []); if (n.has(id)) n.delete(id); else n.add(id); return n })

  return (
    <div className={'gd' + (open ? ' gd-open' : '')}>
      <Style />
      <p className="gd-sample">Practice mode. Nothing is sent, archived or labelled.{state?.lastRunAt ? ' Updated ' + when(state.lastRunAt) + '.' : ''}{state?.on ? ' Refreshes every 15 minutes.' : ''}{unread ? ' ' + unread + ' email' + (unread === 1 ? ' is' : 's are') + ' not read yet; they are read over the next refreshes.' : ''}{state && !state.granted ? ' Gmail read permission is off.' : ''}</p>
      {err ? <p className="gd-alert gd-bad" role="alert">{err} <button type="button" className="gd-text" onClick={load}>Try again</button></p> : null}
      <div className="gd-wrap">
        <main className="gd-list">
          <div className="gd-head">
            <h2>{heading}</h2>
            <span className="gd-headbtns">
              <button type="button" onClick={() => setAsking(true)} aria-label="New ask"><span className="gd-plus" aria-hidden>+</span><span className="gd-wide">New ask</span></button>
              <button type="button" onClick={sortNow} disabled={sorting}>{sorting ? 'Refreshing…' : 'Refresh'}</button>
            </span>
          </div>
          <div className="gd-chips" role="group" aria-label="Lists">
            <button type="button" aria-pressed={pile === 'needs_you'} onClick={() => go('needs_you')}>Needs you{views.v.needs_you.length ? <span className="gd-n">{views.v.needs_you.length}</span> : null}</button>
            <button type="button" aria-pressed={pile === 'worth'} onClick={() => go('worth')}>Worth a look{views.v.worth.length ? <span className="gd-n">{views.v.worth.length}</span> : null}</button>
            <button type="button" aria-pressed={pile === 'completed'} onClick={() => go('completed')}>Completed</button>
          </div>
          <p className="gd-links">
            {views.v.coming.length ? <button type="button" className="gd-text" aria-pressed={pile === 'coming'} onClick={() => go('coming')}>Coming up ({views.v.coming.length})</button> : null}
            <button type="button" className="gd-text" aria-pressed={pile === 'waiting'} onClick={() => go('waiting')}>Waiting on others ({views.v.waiting.length})</button>
            {views.v.private.length ? <button type="button" className="gd-text" aria-pressed={pile === 'private'} onClick={() => go('private')}>Private mail: {views.v.private.length}</button> : null}
            <button type="button" className="gd-text" aria-pressed={pile === 'filed'} onClick={() => go('filed')}>Filed</button>
          </p>
          {shown.length && pile !== 'private' && pile !== 'filed' ? (
            <p className="gd-bulk">
              {picked ? <>
                <button type="button" className="gd-main" disabled={closing || !picked.size} onClick={() => doneMany(shown.filter(x => picked.has(x.id)).flatMap(x => views.group[x.id] || [x]))}>{closing ? 'Closing…' : `Done, no reply (${shown.filter(x => picked.has(x.id)).reduce((n, x) => n + (views.group[x.id]?.length || 1), 0)})`}</button>
                <button type="button" className="gd-text" onClick={() => setPicked(null)}>Cancel</button>
              </> : <>
                <button type="button" className="gd-text" onClick={() => setPicked(new Set())}>Select</button>
                {pile === 'worth' ? <button type="button" className="gd-text" disabled={closing} onClick={() => doneMany(shown)}>Close all</button> : null}
              </>}
            </p>
          ) : null}
          {pile === 'completed' ? <Completed onBack={it => { replace(it); say('Brought back.') }} /> : <div className="gd-rows">
            {!items ? <p className="gd-none">Loading…</p> : null}
            {items && !shown.length ? <p className="gd-none">{pile === 'needs_you' ? 'Nothing needs you right now.' : 'Nothing here right now.'}</p> : null}
            {pile === 'private' ? shown.map(it => (
              <div key={it.id} className="gd-prow"><span>{senderName(it.sender)} · {when(it.last_msg_at)}</span>{it.link ? <a className="gd-text" href={it.link} target="_blank" rel="noopener noreferrer">Open in Gmail</a> : null}</div>
            )) : shown.map(it => <Row key={it.id} it={it} why={views.why[it.id] || ''} on={openId === it.id} onOpen={() => setOpenId(it.id)}
              more={(views.group[it.id]?.length || 1) - 1}
              members={views.group[it.id]}
              picked={picked ? picked.has(it.id) : undefined} onPick={() => tick(it.id)} onDone={pile === 'filed' ? undefined : (list?: Item[]) => doneMany(list || [it])} />)}
          </div>}
          {others.length ? (
            <details className="gd-done"><summary>Handled ({others.length})</summary>
              <div className="gd-rows">{others.map(it => <Row key={it.id} it={it} why="" on={openId === it.id} onOpen={() => setOpenId(it.id)} />)}</div>
            </details>
          ) : null}
          <ChatBox onMade={(it, line) => { replace(it); setToastOpen(it.id); setUndoIds(null); say(line, 12000) }} />
        </main>
        <section className="gd-item" aria-label="Selected item">
          {open && isOwnKind(open.kind) ? <OwnPane key={open.id} item={open} onChange={it => { replace(it) }} onClose={() => setOpenId(null)} say={say} onDone={() => doneMany([open])} />
            : open ? <ItemPane key={open.id} item={open} onChange={replace} onClose={() => setOpenId(null)} say={say} onDone={() => doneMany([open])} />
            : <div className="gd-scroll"><p className="gd-none">Pick something from the list.</p></div>}
        </section>
      </div>
      {toast ? <div className="gd-toast" role="status"><span>{toast}</span>{undoIds?.length ? <button type="button" onClick={undoDone}>Undo</button> : null}{toastOpen && !undoIds?.length ? <button type="button" onClick={() => { const id = toastOpen; setToastOpen(null); setToast(null); const it = (items || []).find(x => x.id === id); if (it) go(deskView(it).view); setOpenId(id) }}>Open</button> : null}<button type="button" onClick={() => { setToast(null); setUndoIds(null) }}>OK</button></div> : null}
      {asking ? <NewAsk onClose={() => setAsking(false)} onMade={it => { replace(it); go('needs_you'); setOpenId(it.id); setAsking(false); say('Drafted. Nothing happens until your Yes.') }} /> : null}
    </div>
  )
}

function Row({ it, why, on, onOpen, picked, onPick, onDone, more = 0, members }: { it: Item; why: string; on: boolean; onOpen: () => void; picked?: boolean; onPick?: () => void; onDone?: (list?: Item[]) => void; more?: number; members?: Item[] }) {
  // A grouped row never closes blind: Done first lists every email it would close, each can be unticked.
  const [listing, setListing] = useState(false)
  const [keep, setKeep] = useState<Set<string>>(new Set())
  const many = (members?.length || 0) > 1
  const chosen = many ? members!.filter(m => !keep.has(m.id)) : []
  const lead = it.private ? 'Private email' : actLine(it)
  const due = it.due ? dayWord(it.due) : when(it.last_msg_at)
  const now = OPEN.has(it.status) && !!it.due && it.due <= todayET()
  const sub = (more ? `+${more} more like this · ` : '') + (why || ((it.title !== lead && !it.private ? it.title + ' · ' : '') + fromLine(it)))
  return (
    <div className="gd-row">
      {picked !== undefined ? <input type="checkbox" className="gd-tick" checked={picked} onChange={onPick} aria-label={'Select ' + it.title} /> : null}
      <button type="button" onClick={onOpen} aria-current={on || undefined}>
        <span className="gd-r1"><b>{lead}</b><em className={now ? 'gd-now' : ''}>{OPEN.has(it.status) ? due : STATUS_LABEL[it.status]}</em></span>
        <span className="gd-r2">{sub}{it.audit && !it.audit.agreed ? ' · checker differed' : ''}</span>
      </button>
      {onDone && picked === undefined && OPEN.has(it.status) ? <button type="button" className="gd-rdone" onClick={() => (many ? setListing(x => !x) : onDone())} aria-expanded={many ? listing : undefined} aria-label={'Done, no reply: ' + it.title}>Done</button> : null}
      {many && listing && onDone ? (
        <div className="gd-glist" role="group" aria-label="Emails this would close">
          <p>This closes these on the desk (Gmail is not touched):</p>
          {members!.map(m => (
            <label key={m.id}><input type="checkbox" checked={!keep.has(m.id)} onChange={() => setKeep(k => { const n = new Set(k); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n })} />
              <span>{m.private ? 'Private email' : m.title}<small> · {fromLine(m)}</small></span></label>
          ))}
          <div><button type="button" className="gd-main" disabled={!chosen.length} onClick={() => { setListing(false); onDone(chosen) }}>Close {chosen.length}</button>
            <button type="button" className="gd-text" onClick={() => setListing(false)}>Cancel</button></div>
        </div>
      ) : null}
    </div>
  )
}

function ItemPane({ item, onChange, onClose, say, onDone }: { item: Item; onChange: (it: Item) => void; onClose: () => void; say: (m: string, ms?: number) => void; onDone: () => void }) {
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [ask, setAsk] = useState('')
  const [before, setBefore] = useState<string | null>(null)   // the draft before Claude's last change, for the highlight
  const [noOpen, setNoOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [steps, setSteps] = useState<string[]>(() => (item.plan ? item.plan.split('\n') : []))
  useEffect(() => { setSteps(item.plan ? item.plan.split('\n') : []) }, [item.plan])

  const loadVersions = useCallback(async () => {
    const r = await fetch('/api/gm/desk?id=' + item.id, { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (j?.ok) { setVersions(j.versions || []); onChange(j.item) }
  }, [item.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadVersions() }, [loadVersions])

  const post = async (label: string, body: any, quiet = false): Promise<Item | null> => {
    setBusy(label)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (j?.item) onChange(j.item)
      await loadVersions()
      if (j?.ok && j.item) { if (!quiet) say('Saved. You can undo it.'); return j.item }
      say(j?.error || 'That did not save. Your words are kept.', 6000); return null
    } finally { setBusy(null) }
  }
  const patch = (label: string, p: Record<string, unknown>, quiet = false) => post(label, { action: 'patch', id: item.id, patch: p, expect: item.updated_at }, quiet)
  const askFor = async (text: string) => {
    if (!text.trim()) return
    const was = item.draft?.body || ''
    const it = await post('ask', { action: 'ask', id: item.id, text }, true)
    if (it) { setBefore(was); setAsk(''); say('Changed: ' + text.slice(0, 60) + '. The new words are highlighted.') }
  }
  const saveBody = (v: string) => { setBefore(null); if (v !== (item.draft?.body || '')) patch('body', { 'draft.body': v }, true) }
  const addTo = (k: 'draft.to' | 'draft.cc') => {
    const v = window.prompt(k === 'draft.to' ? 'Add an address to To' : 'Add an address to Cc')
    if (!v) return
    const cur = k === 'draft.to' ? item.draft?.to || [] : item.draft?.cc || []
    patch(k, { [k]: [...cur, v.trim()] })
  }
  const drop = (k: 'draft.to' | 'draft.cc', x: number) => { const cur = k === 'draft.to' ? item.draft?.to || [] : item.draft?.cc || []; patch(k, { [k]: cur.filter((_, i) => i !== x) }) }
  const yes = async () => { const it = await post('yes', { action: 'patch', id: item.id, patch: { status: 'ready' }, expect: item.updated_at }, true); if (it) say('Approved. Not sent, because sending is off.', 6000) }
  const later = async () => { const it = await patch('later', { status: 'snoozed', due: tomorrowET() }, true); if (it) say('Moved to tomorrow. Undo is under Changes.') }
  const no = async () => { const p: Record<string, unknown> = { status: 'no' }; if (reason.trim()) p.reason = reason.trim(); const it = await patch('no', p, true); if (it) { setNoOpen(false); say('Dropped. You can bring it back.') } }
  const lastUndo = versions?.find(v => !v.undone_at)
  const open = OPEN.has(item.status)
  const gap = /\[[^\]\n]{1,80}\]/.test((item.draft?.body || '') + ' ' + (item.draft?.subject || ''))
  const differ = differLine(item)
  const isTask = item.kind === 'task'
  const noTo = item.kind === 'email' && !!item.draft && !item.draft.to.length
  const late = item.draft ? draftTimePassed(item.draft.body, item.draft.at) : ''

  return (
    <>
      <div className="gd-scroll">
        <div className="gd-in">
          <div className="gd-bar">
            <button type="button" className="gd-text gd-back" onClick={onClose}>Back to the list</button>
            <span>{lastUndo ? <button type="button" className="gd-text" disabled={!!busy} onClick={() => post('undo', { action: 'undo', version: lastUndo.id })}>Undo</button> : null}
              {item.link ? <a className="gd-text" href={item.link} target="_blank" rel="noopener noreferrer">Open in Gmail</a> : null}</span>
          </div>
          <div>
            <p className="gd-meta">{fromLine(item)}{item.last_msg_at ? ' · ' + when(item.last_msg_at) : ''} · {BUCKET_LABEL[item.bucket]}</p>
            <h2>{item.title}</h2>
            {item.what ? <p style={{ marginTop: 6 }}>{item.what}</p> : null}
            {item.todo ? <p style={{ marginTop: 4 }} className="gd-meta">To do: {item.todo}</p> : null}
            {open && !item.private && (item.draft || item.kind === 'bill') ? <p className="gd-does">{yesLine(item)}</p> : null}
            {!open ? <p className="gd-does">{STATUS_LABEL[item.status]}{item.status === 'ready' ? '. Not sent, because sending is off.' : ''}{item.reason ? ' · ' + item.reason : ''}</p> : null}
          </div>
          {differ ? <p className="gd-alert">{differ}</p> : null}

          {item.private ? (
            <p className="gd-alert">Private mail. It is not read, summarised or sent to any model. Open it in Gmail.</p>
          ) : !item.draft && item.kind === 'bill' ? null : (
            <div>
              <h3>{isTask ? 'What ' + (item.owner || 'they') + ' will see' : 'What goes out'}</h3>
              <div className="gd-paper">
                {isTask ? null : <>
                  <div className="gd-field"><span>From</span><b>Jon</b></div>
                  <div className="gd-field"><span>To</span>{(item.draft?.to || []).map((n, x) => <span key={n} className="gd-who">{n}<button type="button" aria-label={'Remove ' + n} onClick={() => drop('draft.to', x)}>&times;</button></span>)}<button type="button" className="gd-text" onClick={() => addTo('draft.to')}>Add</button></div>
                  <div className="gd-field"><span>Cc</span>{(item.draft?.cc || []).map((n, x) => <span key={n} className="gd-who">{n}<button type="button" aria-label={'Remove ' + n} onClick={() => drop('draft.cc', x)}>&times;</button></span>)}<button type="button" className="gd-text" onClick={() => addTo('draft.cc')}>Add</button></div>
                </>}
                <div className="gd-field"><label htmlFor="gd-subj">{isTask ? 'Task' : 'Subject'}</label>
                  <textarea id="gd-subj" rows={1} className="gd-grow" key={'s' + item.updated_at} defaultValue={item.draft?.subject || ''} onInput={grow} ref={growRef} onBlur={e => { if (e.target.value !== (item.draft?.subject || '')) patch('subject', { 'draft.subject': e.target.value }, true) }} /></div>
                <Editable key={'b' + item.updated_at} value={item.draft?.body || ''} before={before} onSave={saveBody} placeholder={isTask ? 'The steps, one a line' : 'No reply drafted. Tap here to write one, or ask for a change below.'} />
                {isTask ? <div className="gd-tf"><span className="gd-ava">{(item.owner || '?').slice(0, 1).toUpperCase()}</span><span>{item.owner || 'Nobody yet'}</span><span>{item.due ? 'Due ' + dayWord(item.due) : 'No due date'}</span></div> : null}
              </div>
              {open ? <>
                <p className="gd-meta" style={{ margin: '10px 0 4px' }}>Tap any words to edit them, or pick a change:</p>
                <div className="gd-quick">{(QUICK[item.kind] || QUICK.email).map(q => <button key={q} type="button" disabled={!!busy} onClick={() => askFor(q)}>{q}</button>)}</div>
              </> : null}
            </div>
          )}

          {!item.private && item.link ? <Answers id={item.id} label={item.kind === 'bill' ? 'The email with the bill' : 'The email it answers'} /> : null}

          {!item.private ? (
            <div>
              <h3>After your yes</h3>
              <ul className="gd-steps">
                {steps.map((s, x) => (
                  <li key={x}><textarea rows={1} className="gd-grow" ref={growRef} onInput={grow} aria-label={'Step ' + (x + 1)} value={s} onChange={e => setSteps(st => st.map((y, i) => (i === x ? e.target.value : y)))}
                    onBlur={() => { const p = steps.filter(Boolean).join('\n'); if (p !== item.plan) patch('plan', { plan: p }, true) }} />
                    <button type="button" aria-label={'Remove step ' + (x + 1)} onClick={() => { const n = steps.filter((_, i) => i !== x); setSteps(n); patch('plan', { plan: n.filter(Boolean).join('\n') }, true) }}>&times;</button></li>
                ))}
              </ul>
              <button type="button" className="gd-text" onClick={() => setSteps(s => [...s, ''])}>Add a step</button>
            </div>
          ) : null}

          <div className="gd-set">
            <label>Who has it<input key={'o' + item.updated_at} defaultValue={item.owner || ''} placeholder="You, an agent or a person" onBlur={e => { if (e.target.value !== (item.owner || '')) patch('owner', { owner: e.target.value }) }} /></label>
            <label>Due<input type="date" value={item.due || ''} onChange={e => patch('due', { due: e.target.value })} /></label>
            <label>Pile<select value={item.bucket} onChange={e => patch('pile', { bucket: e.target.value })}>{BUCKETS.map(b => <option key={b} value={b}>{BUCKET_LABEL[b]}</option>)}</select></label>
          </div>

          <details className="gd-details"><summary>Changes ({versions?.length || 0})</summary>
            <ul className="gd-log">
              {(versions || []).map(v => (
                <li key={v.id}><span className={v.undone_at ? 'gd-gone' : ''}><b>{v.by}</b> changed the {v.changes.map(c => fieldWord(c.field)).join(', ')} · {when(v.at)}</span>
                  {!v.undone_at ? <button type="button" className="gd-text" disabled={!!busy} onClick={() => post('undo', { action: 'undo', version: v.id })}>Undo</button> : <span className="gd-meta">undone</span>}</li>
              ))}
            </ul>
            {item.receipt.length ? <ul className="gd-log">{[...item.receipt].reverse().map((r, i) => <li key={i} className="gd-meta">{when(r.at)} · {r.by}: {r.what}</li>)}</ul> : null}
          </details>
        </div>
      </div>

      <div className="gd-dock">
        {open ? <>
          {!item.private ? (
            <form className="gd-ask" onSubmit={e => { e.preventDefault(); askFor(ask) }}>
              <input value={ask} onChange={e => setAsk(e.target.value)} autoComplete="off" aria-label="Ask for a change" placeholder={busy === 'ask' ? 'Changing it…' : 'Ask for a change'} disabled={busy === 'ask'} />
              <button type="submit" aria-label="Send the change" disabled={!ask.trim() || !!busy}>&rarr;</button>
            </form>
          ) : null}
          {noOpen ? (
            <div className="gd-go"><input className="gd-reason" value={reason} onChange={e => setReason(e.target.value)} placeholder="Why not? (optional)" aria-label="Reason" />
              <button type="button" className="gd-main" disabled={!!busy} onClick={no}>Drop it</button><button type="button" className="gd-text" onClick={() => setNoOpen(false)}>Cancel</button></div>
          ) : (
            <div className="gd-go">
              {(item.draft || item.kind === 'bill') && !item.private ? <button type="button" className="gd-main" disabled={!!busy || gap || noTo || !!late} onClick={yes}>
                {gap ? 'Fill in the [blank] first' : noTo ? 'Add who it goes to first' : late ? '"' + late.trim() + '" has passed. Ask for a new draft' : 'Yes, approve it'}</button>
                : <button type="button" className="gd-main" disabled={!!busy} onClick={onDone}>Done</button>}
              {(item.draft || item.kind === 'bill') && !item.private ? <button type="button" className="gd-text" disabled={!!busy} onClick={onDone} title={item.kind === 'bill' ? 'Handled elsewhere. This does not approve it.' : 'Closes it here. Gmail is not touched.'}>{item.kind === 'bill' ? 'Done, handled elsewhere' : 'Done, no reply'}</button> : null}
              <button type="button" className="gd-text" disabled={!!busy} onClick={later}>Later</button>
              <button type="button" className="gd-text" disabled={!!busy} onClick={() => setNoOpen(true)}>No</button>
            </div>
          )}
        </> : <div className="gd-go"><button type="button" style={{ flex: 1 }} disabled={!!busy} onClick={() => patch('reopen', { status: 'open' })}>Bring it back</button></div>}
      </div>
    </>
  )
}

/** "The email it answers": read from Gmail when opened (masked on the server, never stored). */
function Answers({ id, label }: { id: string; label: string }) {
  const [mails, setMails] = useState<{ from: string; at: string; body: string }[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = async () => {
    if (mails) return
    const r = await fetch('/api/gm/desk?thread=1&id=' + id, { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (j?.ok) setMails(j.mails || []); else setErr(j?.error || 'Could not read the email just now.')
  }
  return (
    <details className="gd-details" onToggle={e => { if ((e.currentTarget as HTMLDetailsElement).open) load() }}>
      <summary>{label}</summary>
      {err ? <p className="gd-meta">{err}</p> : !mails ? <p className="gd-meta">Reading it from Gmail…</p> : !mails.length ? <p className="gd-meta">Nothing to show.</p> : mails.map((m, i) => (
        <div key={i} className="gd-mail"><b>{senderName(m.from)}</b> <span className="gd-meta">{when(m.at)}</span><p>{m.body}</p></div>
      ))}
    </details>
  )
}

/** Words that can be tapped and edited in place, with Claude's last change highlighted until the next edit. */
function Editable({ value, before, onSave, placeholder }: { value: string; before: string | null; onSave: (v: string) => void; placeholder: string }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(value)
  const runs = useMemo(() => (before != null ? diffRuns(before, value) : null), [before, value])
  if (editing) return <textarea className="gd-edit gd-ta" autoFocus value={v} onChange={e => setV(e.target.value)} onBlur={() => { setEditing(false); onSave(v) }} aria-label="The words" />
  return (
    <div className="gd-edit" role="textbox" tabIndex={0} aria-label="The words. Tap to edit." onClick={() => setEditing(true)} onKeyDown={e => { if (e.key === 'Enter') setEditing(true) }}>
      {!value ? <span className="gd-meta">{placeholder}</span> : runs ? runs.map((r, i) => (r.new ? <mark key={i}>{r.t}</mark> : <span key={i}>{r.t}</span>)) : value}
    </div>
  )
}

/** The chat box: "remind me ...", "follow up on ...", "track ...". Jon's words are saved on the server before Claude reads them. */
function ChatBox({ onMade }: { onMade: (it: Item, line: string) => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const send = async () => {
    const t = text.trim()
    if (!t || busy) return
    setBusy(true); setErr(null)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'chat', text: t }) })
      const j = await r.json().catch(() => ({}))
      if (j?.ok && j.item) { setText(''); onMade(j.item, j.line || 'Saved.') } else setErr(j?.error || 'That did not save. Your words are still here.')
    } catch { setErr('That did not save. Your words are still here.') } finally { setBusy(false) }
  }
  return (
    <form className="gd-chat" onSubmit={e => { e.preventDefault(); send() }}>
      {err ? <p role="alert" className="gd-err">{err}</p> : null}
      <div><input value={text} onChange={e => setText(e.target.value)} autoComplete="off" aria-label="Remind me, or follow up on" placeholder={busy ? 'Saving…' : 'Remind me, or follow up on…'} disabled={busy} maxLength={1500} />
        <button type="submit" className="gd-main" aria-label="Save it" disabled={!text.trim() || busy}>&uarr;</button></div>
    </form>
  )
}

type DoneLine = { key: string; at: string; title: string; outcome: string; by: string; itemId: string | null; source: 'desk' | 'agent' | 'board' }
/** Completed: everything finished, newest first, by day. Desk lines can be brought back. */
function Completed({ onBack }: { onBack: (it: Item) => void }) {
  const [lines, setLines] = useState<DoneLine[] | null>(null)
  const [q, setQ] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(async (search: string) => {
    const r = await fetch('/api/gm/desk?view=completed&q=' + encodeURIComponent(search), { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (j?.ok) { setLines(j.lines || []); setErr(null) } else setErr(j?.error || 'Completed could not be read just now.')
  }, [])
  useEffect(() => { const t = setTimeout(() => load(q), q ? 300 : 0); return () => clearTimeout(t) }, [q, load])
  const back = async (l: DoneLine) => {
    if (!l.itemId) return
    const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'patch', id: l.itemId, patch: { status: 'open' } }) })
    const j = await r.json().catch(() => ({}))
    if (j?.ok && j.item) { onBack(j.item); load(q) } else setErr(j?.error || 'That could not be brought back.')
  }
  const days: { day: string; list: DoneLine[] }[] = []
  for (const l of lines || []) {
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(l.at))
    const word = d === todayET() ? 'Today' : new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' })
    if (days[days.length - 1]?.day !== word) days.push({ day: word, list: [] })
    days[days.length - 1].list.push(l)
  }
  return (
    <div className="gd-done-log">
      <input className="gd-search" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search finished work" aria-label="Search finished work" />
      {err ? <p className="gd-meta" role="alert">{err}</p> : null}
      {!lines ? <p className="gd-none">Loading…</p> : !lines.length ? <p className="gd-none">{q ? 'Nothing finished matches that.' : 'Nothing finished yet.'}</p> : days.map(d => (
        <section key={d.day}><h3>{d.day}</h3>
          <div className="gd-rows">{d.list.map(l => (
            <div key={l.key} className="gd-row"><div className="gd-rowtext">
              <span className="gd-r1"><b>{l.title}</b><em>{when(l.at)}</em></span>
              <span className="gd-r2">{l.outcome} {l.source === 'desk' ? 'Closed by ' + (l.by === 'Jon' ? 'you' : l.by) + '.' : 'By ' + l.by + '.'}</span></div>
              {l.itemId ? <button type="button" className="gd-rdone" onClick={() => back(l)}>Bring back</button> : null}
            </div>
          ))}</div>
        </section>
      ))}
    </div>
  )
}

/** A reminder or a tracker Jon made from the chat box: edit it in place; a tracker keeps its questions and answers. */
function OwnPane({ item, onChange, onClose, say, onDone }: { item: Item; onChange: (it: Item) => void; onClose: () => void; say: (m: string, ms?: number) => void; onDone: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [nq, setNq] = useState(''); const [nwho, setNwho] = useState('')
  const isT = item.kind === 'tracker'
  const open = item.status === 'open' || item.status === 'snoozed' || item.status === 'failed'
  const loadVersions = useCallback(async () => {
    const r = await fetch('/api/gm/desk?id=' + item.id, { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (j?.ok) setVersions(j.versions || [])
  }, [item.id])
  useEffect(() => { loadVersions() }, [loadVersions])
  const post = async (label: string, body: any, quiet = false): Promise<any> => {
    setBusy(label)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (j?.item) onChange(j.item)
      await loadVersions()
      if (!j?.ok) { say(j?.error || 'That did not save. Your words are kept.', 6000); return null }
      if (!quiet) say('Saved. You can undo it.')
      return j
    } finally { setBusy(null) }
  }
  const patch = (label: string, p: Record<string, unknown>, quiet = true) => post(label, { action: 'patch', id: item.id, patch: p, expect: item.updated_at }, quiet)
  const setQs = (qs: Question[], label = 'questions') => patch(label, { questions: qs })
  const chase = async () => { const j = await post('chase', { action: 'chase', id: item.id }, true); if (j?.ok) say((j.drafts?.length || 0) === 1 ? 'One follow-up drafted. It is in Needs you; nothing is sent.' : (j.drafts?.length || 0) + ' follow-ups drafted, one a person. They are in Needs you; nothing is sent.', 8000) }
  const lastUndo = versions?.find(v => !v.undone_at)
  const dayOf = (d: string | null) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '')
  const ago = (iso: string | null) => { if (!iso) return ''; const n = Math.floor((Date.now() - Date.parse(iso)) / 86400_000); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago' }
  const state = (q: Question) => q.answer.trim() ? (q.source ? q.source : 'Answered') + (q.who ? ' · ' + q.who : '')
    : 'Waiting on ' + (q.who || 'someone') + '. ' + (q.asked_at ? 'Last asked ' + ago(q.asked_at) : q.drafted_at ? 'Follow-up drafted ' + ago(q.drafted_at) + ', not sent' : 'Not asked yet')
  return (
    <>
      <div className="gd-scroll"><div className="gd-in">
        <div className="gd-bar">
          <button type="button" className="gd-text gd-back" onClick={onClose}>Back to the list</button>
          <span>{lastUndo ? <button type="button" className="gd-text" disabled={!!busy} onClick={() => post('undo', { action: 'undo', version: lastUndo.id })}>Undo</button> : null}</span>
        </div>
        <div>
          <p className="gd-meta">{isT ? 'Tracker' : 'Reminder'} from your ask</p>
          <textarea rows={1} className="gd-grow gd-h" key={'t' + item.updated_at} defaultValue={item.title} onInput={grow} ref={growRef} aria-label="Title" onBlur={e => { if (e.target.value.trim() && e.target.value !== item.title) patch('title', { title: e.target.value }) }} />
          {isT ? <textarea rows={1} className="gd-grow gd-why" key={'w' + item.updated_at} defaultValue={item.what} placeholder="Why it matters (optional)" onInput={grow} ref={growRef} aria-label="Why it matters" onBlur={e => { if (e.target.value !== item.what) patch('what', { what: e.target.value }) }} /> : null}
          <p className="gd-does">{!open ? STATUS_LABEL[item.status] + '.' : isT ? 'I keep following up until every question has an answer. ' + trackerLine(item) : item.due ? 'This comes back to you on ' + dayOf(item.due) + '.' : 'This stays in Needs you until you mark it done.'}</p>
        </div>
        {isT ? (
          <div>
            <h3>What we need to know</h3>
            <div className="gd-qs">
              {item.questions.map(q => (
                <div key={q.id} className={'gd-q' + (q.answer.trim() ? ' gd-qdone' : '')}>
                  <div className="gd-qhead"><b>{q.q}</b><button type="button" className="gd-x" aria-label={'Remove: ' + q.q} disabled={!!busy || !open} onClick={() => setQs(item.questions.filter(x => x.id !== q.id), 'remove')}>&times;</button></div>
                  <p className="gd-meta">{state(q)}</p>
                  <input key={'a' + q.id + item.updated_at} defaultValue={q.answer} disabled={!open} placeholder="Type the answer when you have it" aria-label={'Answer: ' + q.q}
                    onBlur={e => { const v = e.target.value.trim(); if (v !== q.answer) setQs(item.questions.map(x => (x.id === q.id ? { ...x, answer: v, source: v ? 'You typed it' : '' } : x)), 'answer') }} />
                </div>
              ))}
              {open ? (
                <form className="gd-q" onSubmit={e => { e.preventDefault(); if (!nq.trim()) return; setQs([...item.questions, { id: '', q: nq, who: nwho, drafted_at: null, asked_at: null, answer: '', source: '', answered_at: null }], 'add').then(j => { if (j) { setNq(''); setNwho('') } }) }}>
                  <b>Add a question</b>
                  <input value={nq} onChange={e => setNq(e.target.value)} placeholder="Who holds the garage key?" aria-label="New question" />
                  <input value={nwho} onChange={e => setNwho(e.target.value)} placeholder="Who should answer it?" aria-label="Who should answer it" />
                  <button type="submit" disabled={!nq.trim() || !!busy}>Add it</button>
                </form>
              ) : null}
            </div>
            <p className="gd-meta" style={{ marginTop: 8 }}>A door or lock code is never kept here. It is saved as &ldquo;{'Yes, in the vault'}&rdquo;.</p>
          </div>
        ) : null}
        <div className="gd-set">
          <label>{isT ? 'Next follow-up' : 'Comes back on'}<input type="date" min={todayET()} value={item.due || ''} disabled={!open} onChange={e => { if (e.target.value && e.target.value >= todayET()) patch('due', { due: e.target.value }, false) }} /></label>
          {isT ? <label>Follow up every<select value={item.follow_every} disabled={!open} onChange={e => patch('every', { follow_every: Number(e.target.value) }, false)}>{[1, 2, 3, 5, 7, 14].map(n => <option key={n} value={n}>{n === 1 ? 'day' : n + ' days'}</option>)}</select></label> : null}
          {isT ? <label className="gd-check"><input type="checkbox" checked={item.workdays} disabled={!open} onChange={e => patch('workdays', { workdays: e.target.checked }, false)} /> Working days only (building offices)</label> : null}
        </div>
        <details className="gd-details"><summary>Changes ({versions?.length || 0})</summary>
          <ul className="gd-log">
            {(versions || []).map(v => (
              <li key={v.id}><span className={v.undone_at ? 'gd-gone' : ''}><b>{v.by}</b> changed the {v.changes.map(c => fieldWord(c.field)).join(', ')} · {when(v.at)}</span>
                {!v.undone_at ? <button type="button" className="gd-text" disabled={!!busy} onClick={() => post('undo', { action: 'undo', version: v.id })}>Undo</button> : <span className="gd-meta">undone</span>}</li>
            ))}
          </ul>
        </details>
      </div></div>
      <div className="gd-dock">
        {open ? (
          <div className="gd-go">
            {isT ? <button type="button" className="gd-main" disabled={!!busy || !item.questions.some(q => !q.answer.trim())} onClick={chase}>{busy === 'chase' ? 'Drafting…' : 'Draft follow-up'}</button>
              : <button type="button" className="gd-main" disabled={!!busy} onClick={onDone}>Done</button>}
            {isT ? <button type="button" disabled={!!busy} onClick={onDone}>Close it</button> : null}
            <button type="button" className="gd-text" disabled={!!busy} onClick={() => patch('later', { due: tomorrowET() }, true).then(j => { if (j) say('Moved to tomorrow.') })}>Later</button>
          </div>
        ) : <div className="gd-go"><button type="button" style={{ flex: 1 }} disabled={!!busy} onClick={() => patch('reopen', { status: 'open' }, false)}>Bring it back</button></div>}
      </div>
    </>
  )
}

function NewAsk({ onClose, onMade }: { onClose: () => void; onMade: (it: Item) => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    if (!text.trim()) return
    setBusy(true); setErr(null)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'new', text }) })
      const j = await r.json().catch(() => ({}))
      if (j?.ok && j.item) onMade(j.item); else setErr(j?.error || 'That did not work. Your words are kept.')
    } finally { setBusy(false) }
  }
  return (
    <div className="gd-modal" role="dialog" aria-modal="true" aria-label="New ask" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="gd-dialog">
        <h2>What do you need done?</h2>
        <p>Say it the way you&rsquo;d text it. You&rsquo;ll see the draft before anything happens.</p>
        <textarea value={text} onChange={e => setText(e.target.value)} aria-label="Your ask" placeholder="Email the owner and ask if the renewal is paid. I need it by Friday." autoFocus />
        {err ? <p role="alert" className="gd-err">{err}</p> : null}
        <div className="gd-go"><button type="button" className="gd-main" disabled={busy || !text.trim()} onClick={go}>{busy ? 'Drafting…' : 'Draft it'}</button><button type="button" onClick={onClose}>Cancel</button></div>
      </div>
    </div>
  )
}

/** The desk's own styles, scoped under .gd (from the desk sample). */
function Style() {
  return <style>{`
.gd{--navy:#0A175F;--ink:#171D3A;--soft:#565C78;--sand:#F6F2EA;--sand2:#E9E1D3;--line:#DDD4C3;--red:#A3271F;background:var(--sand);color:var(--ink);font:16px/1.5 Montserrat,Helvetica,Arial,sans-serif;border-radius:16px;overflow:hidden;border:1px solid var(--line)}
.gd *{box-sizing:border-box;min-width:0}
.gd button,.gd input,.gd select,.gd textarea{font-family:inherit}
.gd-grow{flex:1;width:100%;resize:none;overflow:hidden;border:0;background:none;font-size:16px;line-height:1.45;padding:10px 4px;color:var(--ink);font-weight:600}
.gd-steps .gd-grow{font-weight:400}
.gd-mail{padding:12px 0;border-bottom:1px solid var(--sand2)}.gd-mail p{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:4px;font-size:15px}
.gd button{cursor:pointer;min-height:44px;border:1px solid #A9A08D;border-radius:22px;background:#fff;padding:0 16px;font-weight:600;color:var(--ink);font-size:15px}
.gd button:disabled{color:#6D6A62;background:var(--sand2);border-color:var(--line);cursor:default}
.gd h2,.gd h3,.gd p{margin:0}
.gd h2,.gd h3{font-weight:700}
.gd .gd-text{border:0;background:none;color:var(--navy);text-decoration:underline;padding:0 6px;min-height:36px;font-weight:600;font-size:15px}
.gd .gd-text:disabled{background:none}
.gd .gd-main{background:var(--navy);color:#fff;border-color:var(--navy)}
.gd-sample{background:var(--sand2);padding:6px 16px;font-size:13px;text-align:center}
.gd-alert{background:var(--sand2);border-radius:10px;padding:12px 14px;font-size:15px}
.gd-bad{border:2px solid var(--red);background:#fff;margin:12px 16px}
.gd-wrap{display:flex;min-height:620px}
.gd-list{flex:1;padding:16px 16px 40px}
.gd-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}
.gd-head h2{font-size:20px}
.gd-headbtns{display:flex;gap:6px;flex:none}.gd-headbtns button{white-space:nowrap;padding:0 14px}
.gd-plus{font:500 22px/1 Montserrat,sans-serif}
.gd-chips{display:flex;flex-wrap:wrap;gap:8px;scrollbar-width:none;padding:3px;margin-bottom:14px}
.gd-chips button{flex:none;font-weight:500}
.gd-links{display:flex;flex-wrap:wrap;gap:0 14px;margin:-6px 0 8px}
.gd-links .gd-text,.gd-bulk .gd-text{min-height:36px}
.gd-links [aria-pressed=true]{text-decoration:underline;font-weight:700}
.gd-bulk{display:flex;gap:10px;align-items:center;margin:0 0 10px}
.gd-row{display:flex;flex-wrap:wrap;align-items:stretch;gap:6px}
.gd-row>button:first-of-type{flex:1;min-width:0}
.gd-rdone{flex:none;min-width:56px;padding:0 10px}
.gd-glist{flex-basis:100%;padding:8px 12px 10px;border-top:1px solid var(--sand2);font-size:13px}
.gd-glist p{margin:0 0 6px}
.gd-glist label{display:flex;gap:8px;align-items:flex-start;padding:4px 0}
.gd-glist small{color:var(--soft)}
.gd-glist div{display:flex;gap:10px;margin-top:6px}
.gd-tick{width:22px;height:22px;margin:auto 4px;accent-color:var(--navy)}
.gd-prow{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 16px;border-bottom:1px solid var(--sand2)}
.gd-chips [aria-pressed=true]{background:var(--navy);color:#fff;border-color:var(--navy)}
.gd-n{margin-left:6px;font-weight:700}
.gd-rows{background:#fff;border-radius:12px;overflow:hidden}
.gd .gd-row{border-bottom:1px solid var(--sand2)}
.gd .gd-row>button:first-of-type{display:block;width:100%;text-align:left;border:0;border-radius:0;padding:14px 16px;font-weight:400;min-height:0;background:transparent}
.gd .gd-row>button[aria-current]{background:var(--sand2)}
.gd .gd-rdone{border:0;border-left:1px solid var(--sand2);border-radius:0;background:transparent;color:var(--navy);font-weight:600}
.gd-r1{display:flex;justify-content:space-between;gap:12px;font-size:16px}
.gd-r1 b{font-weight:600;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.gd-r1 em{flex:none;font-style:normal;font-size:14px;color:var(--soft)}
.gd-r1 .gd-now{color:var(--navy);font-weight:700}
.gd-r2{display:block;font-size:14px;color:var(--soft);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gd-none{padding:22px 16px;color:var(--soft)}
.gd-done{margin-top:16px}.gd-done summary{cursor:pointer;font-weight:700;min-height:32px}
.gd-item{flex:1;display:none;flex-direction:column;background:#fff}
.gd-scroll{flex:1;padding:8px 16px 28px}
.gd-in{max-width:820px;margin:auto;display:flex;flex-direction:column;gap:18px}
.gd-bar{margin-bottom:-14px;display:flex;align-items:center;justify-content:space-between;gap:8px}
.gd-in h2{font-size:23px;line-height:1.25;text-wrap:balance}
.gd-in h3{font-size:16px;margin-bottom:6px}
.gd-meta{font-size:14px;color:var(--soft)}
.gd-does{margin-top:8px;font-weight:600;color:var(--navy)}
.gd-paper{border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#fff;box-shadow:0 2px 10px #171d3a14}
.gd-field{display:flex;gap:10px;align-items:center;flex-wrap:wrap;border-bottom:1px solid var(--sand2);padding:8px 14px;min-height:52px}
.gd-field>label,.gd-field>span:first-child{flex:none;width:62px;color:var(--soft);font-size:14px}
.gd-field input{flex:1;border:0;background:none;min-height:36px;font-weight:600;font-size:16px;padding:0 4px;border-radius:4px;color:var(--ink)}
.gd-who{display:inline-flex;align-items:center;background:var(--sand);border-radius:18px;padding-left:12px;font-size:15px}
.gd .gd-who button{border:0;background:none;padding:0 12px;min-height:36px;min-width:36px}
.gd-edit{display:block;width:100%;padding:16px 14px;white-space:pre-wrap;overflow-wrap:anywhere;min-height:90px;font-size:16px;line-height:1.55;cursor:text}
.gd-ta{border:0;min-height:240px;font:inherit;font-size:16px;background:#FBF9F5;resize:vertical;outline:none}
.gd mark{background:#F3E9D2;color:inherit;border-bottom:2px solid #B9A36F}
.gd-tf{display:flex;align-items:center;gap:10px;background:#fff;border-top:1px solid var(--line);padding:10px 14px;font-size:14px}.gd-tf span:last-child{margin-left:auto;color:var(--soft)}
.gd-ava{flex:none;width:32px;height:32px;border-radius:50%;background:var(--navy);color:#fff;display:grid;place-items:center;font-weight:700}
.gd-quick{display:flex;flex-wrap:wrap;gap:8px}
.gd .gd-quick button{background:var(--sand2);border-color:var(--sand2);font-weight:500}
.gd-steps{list-style:none;margin:0;padding:0}
.gd-steps li{display:flex;align-items:center;gap:6px;border-bottom:1px solid var(--sand2)}
.gd-steps input{flex:1;border:0;min-height:44px;background:none;border-radius:4px;font-size:16px;color:var(--ink)}
.gd .gd-steps button{border:0;background:none;color:var(--soft);min-width:44px;padding:0}
.gd-set{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.gd-set label{font-size:14px;color:var(--soft)}
.gd-set select,.gd-set input{display:block;width:100%;min-height:46px;border:1px solid #A9A08D;border-radius:8px;background:#fff;padding:0 10px;color:var(--ink);font-size:16px;margin-top:4px}
.gd-details{border-top:1px solid var(--line);padding-top:12px}.gd-details summary{cursor:pointer;font-weight:700;min-height:32px}
.gd-log{list-style:none;margin:0;padding:0}.gd-log li{padding:8px 0;border-bottom:1px solid var(--sand2);font-size:14px;display:flex;justify-content:space-between;gap:8px;align-items:center}
.gd-gone{text-decoration:line-through;color:var(--soft)}
.gd-dock{border-top:1px solid var(--line);background:#fff;padding:10px 16px 12px;position:sticky;bottom:0}
.gd-dock>*{max-width:820px;margin:0 auto 8px}.gd-dock>:last-child{margin-bottom:0}
.gd-ask{position:relative}
.gd .gd-ask button{position:absolute;right:3px;top:3px;min-height:40px;width:40px;padding:0;border:0;background:var(--navy);color:#fff;font-size:20px}
.gd .gd-ask button:disabled{background:var(--sand2);color:#6D6A62}
.gd-ask input,.gd-reason{width:100%;min-height:46px;padding:0 52px 0 16px;border:1px solid #A9A08D;border-radius:24px;font-size:16px;background:#fff;color:var(--ink)}
.gd-reason{padding-right:16px;flex:1}
.gd-go{display:flex;gap:8px;align-items:center}
.gd .gd-go .gd-main{flex:1;min-height:48px;border-radius:26px;font-size:17px}
.gd-chat{position:sticky;bottom:0;background:var(--sand);padding:10px 0 4px;margin-top:12px}
.gd-chat>div{display:flex;gap:8px;align-items:center;background:#fff;border:1px solid #A9A08D;border-radius:28px;padding:4px 4px 4px 16px}
.gd-chat input{flex:1;border:0;background:none;font-size:16px;min-height:44px;outline:none}
.gd .gd-chat .gd-main{width:44px;height:44px;min-height:44px;border-radius:22px;padding:0;font-size:18px}
.gd-chat>div:focus-within{box-shadow:0 0 0 3px rgba(10,23,95,.25)}
.gd-search{width:100%;min-height:46px;border:1px solid #A9A08D;border-radius:24px;padding:0 16px;font-size:16px;background:#fff;margin-bottom:12px}
.gd-done-log h3{margin:14px 0 6px}
.gd-rowtext{flex:1 1 0;padding:12px 16px;display:flex;flex-direction:column}
.gd .gd-done-log .gd-row{flex-wrap:nowrap}.gd .gd-done-log .gd-row>button{flex:none;width:auto;text-align:center;padding:0 14px;border-left:1px solid var(--sand2);font-weight:600;color:var(--navy)}
.gd-h{font-size:24px;font-weight:700;padding:2px 0}
.gd-why{font-weight:400;padding:2px 0}
.gd-qs{border:1px solid var(--line);border-radius:12px;background:#fff;overflow:hidden}
.gd-q{padding:12px 16px;border-top:1px solid var(--sand2);display:flex;flex-direction:column;gap:6px}
.gd-q:first-child{border-top:0}
.gd-qdone{background:#FBF8F2}
.gd-qhead{display:flex;justify-content:space-between;gap:8px}
.gd .gd-x{border:0;background:none;min-height:32px;padding:0 6px;color:var(--soft);font-size:20px}
.gd-q input{width:100%;min-height:46px;border:1px solid #A9A08D;border-radius:8px;padding:0 12px;font-size:16px}
.gd-q button[type=submit]{align-self:flex-start}
.gd-check{display:flex;gap:8px;align-items:center;grid-column:1/-1}
.gd-check input{width:auto;min-height:0;display:inline}
.gd-toast{position:fixed;left:16px;right:16px;bottom:22px;max-width:520px;margin:auto;background:var(--ink);color:#fff;border-radius:14px;padding:10px 10px 10px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px;z-index:50}
.gd .gd-toast button{background:#fff;color:var(--navy);border:0}
.gd-modal{position:fixed;inset:0;background:#171d3a99;display:grid;place-items:center;z-index:60;padding:16px}
.gd-dialog{background:#fff;border-radius:16px;padding:20px;width:min(520px,100%)}
.gd-dialog h2{font-size:21px;margin-bottom:8px}
.gd-dialog textarea{width:100%;min-height:110px;border:1px solid #A9A08D;border-radius:10px;padding:12px;font:inherit;font-size:16px;margin:12px 0}
.gd-err{color:var(--red);margin-bottom:8px}
.gd-wide{display:none}
.gd-open .gd-list{display:none}.gd-open .gd-item{display:flex}
@media(min-width:900px){
.gd-wrap{height:calc(100vh - 230px);min-height:560px}.gd-list{flex:0 0 400px;overflow-y:auto}.gd-item{overflow:hidden}.gd-item,.gd-open .gd-item{display:flex}.gd-open .gd-list{display:block}
.gd-back{visibility:hidden}.gd-scroll{padding:16px 32px 32px;overflow-y:auto;min-height:0}.gd-wide{display:inline;margin-left:6px}
}
`}</style>
}
