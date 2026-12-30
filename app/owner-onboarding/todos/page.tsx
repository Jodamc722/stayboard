'use client'
// ONBOARDING TO-DOS (Jon, 2026-12-16: "its own separate page where I can see all owner onboarding, what needs to be done,
// when it needs to be followed up, and where I can add details and you'll fill in details with AI to organize my thoughts
// into concrete words, not just transcript … internal admin side, not owner facing").
//   · One card per owner in onboarding, most urgent first: live date, progress, the next step and who holds it, when the
//     next follow-up goes, what is still missing, the open to-dos and the latest note.
//   · Add details: type or dictate rough notes; AI turns them into a clean note and to-dos (/api/owner-notes/organize);
//     nothing is saved until Save. The person's own words are kept with the note.
// Reads /api/owner-onboarding (the list with next steps, lib/owner-onboard-next) and /api/owner-notes. Never owner facing.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Shell } from '@/components/Shell'
import { Plus, RefreshCw, X, Square, CheckSquare, Sparkles, Loader2, ExternalLink, ChevronDown, Search } from 'lucide-react'
import { readRow, pendingOf, isComplete, shortDate, type Read, type NextRow } from '@/lib/owner-onboard-next'
import { LAUNCH_ORDER } from '@/lib/onboarding-launch'

type Note = { id: string; owner_name: string; oo_code: string | null; property: string | null; kind: string; title: string | null; body: string; raw: string | null; happened_on: string | null; source: string; created_at: string }
type Todo = { id: string; owner_name: string; oo_code: string | null; property: string | null; note_id: string | null; title: string; detail: string | null; status: 'open' | 'done'; priority: 'high' | 'normal'; due_date: string | null; assignee: string | null; created_at: string; done_at: string | null; checklist_key?: string | null }
type Draft = { ownerCode: string | null; ownerName: string; property: string; kind: string; title: string; note: string; todos: { keep: boolean; title: string; due_date: string | null; assignee: string | null; priority: 'high' | 'normal' }[] }
type Filter = 'attention' | 'all' | 'owner' | 'live'
type Card = { key: string; name: string; home: string; read: Read | null; todos: Todo[]; launch: Todo[]; notes: Note[]; urgency: number }

const KIND_LABEL: Record<string, string> = { call: 'Call', meeting: 'Meeting', email: 'Email', text: 'Text', note: 'Note' }
const inp = 'w-full rounded-lg border border-line bg-white px-2.5 py-2 text-[16px] sm:text-[13px] text-ink focus:outline-none focus:ring-2 focus:ring-brand-200'
const btn = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-lg border border-line bg-white px-3 py-1.5 text-[12.5px] font-semibold text-ink hover:bg-slate-50 disabled:opacity-50'
const btnP = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-lg bg-ink px-3 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-50'
const cap = 'text-[10.5px] uppercase tracking-wide text-muted font-semibold'

const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86_400_000)
function dueWords(due: string, today: string) {
  const d = dayDiff(today, due)
  return d < 0 ? (d === -1 ? 'yesterday' : -d + ' days late') : d === 0 ? 'today' : d === 1 ? 'tomorrow' : d < 7 ? new Date(due + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }) : shortDate(due)
}
async function api(url: string, method: string, body?: any) {
  const r = await fetch(url, { method, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok || j.ok === false) throw new Error(j.error || j.message || 'Something went wrong (' + r.status + ')')
  return j
}

export default function OnboardingTodosPage() {
  const [links, setLinks] = useState<any[] | null>(null)
  const [notes, setNotes] = useState<Note[]>([])
  const [todos, setTodos] = useState<Todo[]>([])
  const [err, setErr] = useState('')
  const [filter, setFilter] = useState<Filter>('attention')
  const [q, setQ] = useState('')
  const [capture, setCapture] = useState<{ owner: string } | null>(null)
  const today = todayET()

  const load = useCallback(async () => {
    setErr('')
    try {
      const [a, b] = await Promise.all([api('/api/owner-onboarding', 'GET'), api('/api/owner-notes', 'GET')])
      setLinks(a.links || []); setNotes(b.notes || []); setTodos(b.todos || [])
    } catch (e: any) { setErr(e.message); setLinks(l => l || []) }
  }, [])
  useEffect(() => { load() }, [load])

  const owners = useMemo(() => (links || []).filter(l => !l.archived && l.ownerName).map(l => ({ code: String(l.code), name: String(l.ownerName), home: [l.property, l.unitLabel].filter(Boolean).join(' ') })).sort((a, b) => a.name.localeCompare(b.name)), [links])

  const cards = useMemo<Card[]>(() => {
    const now = Date.now()
    const byKey = new Map<string, Card>()
    for (const l of links || []) {
      if (l.archived) continue
      const read = readRow(l as NextRow, today, now)
      byKey.set(l.code, { key: l.code, name: l.ownerName || 'Owner', home: [l.property, l.unitLabel].filter(Boolean).join(' · '), read, todos: [], launch: [], notes: [], urgency: 0 })
    }
    const keyOf = (x: { oo_code: string | null; owner_name: string }) => (x.oo_code && byKey.has(x.oo_code) ? x.oo_code : (owners.find(o => o.name.toLowerCase() === x.owner_name.trim().toLowerCase())?.code || 'name:' + x.owner_name.trim().toLowerCase()))
    const get = (x: { oo_code: string | null; owner_name: string; property: string | null }) => { const k = keyOf(x); if (!byKey.has(k)) byKey.set(k, { key: k, name: x.owner_name, home: x.property || '', read: null, todos: [], launch: [], notes: [], urgency: 0 }); return byKey.get(k)! }
    for (const t of todos) { if (t.checklist_key) { if (byKey.has(keyOf(t))) get(t).launch.push(t) } else if (t.status === 'open') get(t).todos.push(t) }
    for (const n of notes) get(n).notes.push(n)
    const out = Array.from(byKey.values())
    for (const c of out) {
      c.launch.sort((a, b) => (LAUNCH_ORDER[a.checklist_key || ''] ?? 9) - (LAUNCH_ORDER[b.checklist_key || ''] ?? 9))
      c.todos.sort((a, b) => (a.priority !== b.priority ? (a.priority === 'high' ? -1 : 1) : String(a.due_date || '9999').localeCompare(String(b.due_date || '9999'))))
      const late = c.todos.filter(t => t.due_date && t.due_date < today).length
      const soon = c.todos.filter(t => t.due_date && t.due_date >= today && dayDiff(today, t.due_date) <= 3).length
      const st = c.read?.status.key
      c.urgency = late * 100 + (st === 'late' ? 50 + Math.min(40, c.read?.status.daysLate || 0) : 0) + soon * 10 + (c.read?.next.who === 'us' ? 5 : 0) + c.todos.length
    }
    const live = (c: Card) => String(c.read?.row.liveDate || '9999')
    return out.sort((a, b) => b.urgency - a.urgency || live(a).localeCompare(live(b)) || a.name.localeCompare(b.name))
  }, [links, notes, todos, owners, today])

  const shown = cards.filter(c => {
    if (c.read && isComplete(c.read) && !c.todos.length) return false
    if (q.trim() && !(c.name + ' ' + c.home).toLowerCase().includes(q.trim().toLowerCase())) return false
    if (filter === 'all') return true
    if (filter === 'owner') return c.read?.next.who === 'owner'
    if (filter === 'live') return c.read?.status.key === 'live'
    return c.todos.length > 0 || c.read?.status.key === 'late' || c.read?.next.who === 'us'
  })
  const openTodos = todos.filter(t => t.status === 'open' && !t.checklist_key)
  const lateTodos = openTodos.filter(t => t.due_date && t.due_date < today).length
  const dueToday = openTodos.filter(t => t.due_date === today).length

  const tick = async (t: Todo) => {
    const next = t.status === 'done' ? 'open' : 'done'
    setTodos(l => l.map(x => (x.id === t.id ? { ...x, status: next } : x)))
    try { const j = await api('/api/owner-notes', 'PATCH', { type: 'todo', id: t.id, status: next }); setTodos(l => l.map(x => (x.id === t.id ? j.todo : x))) }
    catch (e: any) { setErr(e.message); setTodos(l => l.map(x => (x.id === t.id ? t : x))) }
  }
  const addTodo = async (c: Card, title: string, due: string) => {
    const code = c.read ? c.key : null
    try { const j = await api('/api/owner-notes', 'POST', { type: 'todo', owner_name: c.name, oo_code: code, property: c.home || null, title, due_date: due || null }); setTodos(l => [j.todo, ...l]) }
    catch (e: any) { setErr(e.message) }
  }

  const FILTERS: { key: Filter; label: string }[] = [{ key: 'attention', label: 'Needs attention' }, { key: 'owner', label: 'Waiting on owner' }, { key: 'live', label: 'Live, finishing up' }, { key: 'all', label: 'All' }]
  return (
    <Shell>
      <div className="max-w-[920px] mx-auto">
        <header className="flex flex-wrap items-center gap-2 mb-4">
          <div className="mr-auto">
            <h1 className="font-serif text-[30px] leading-none text-ink">Onboarding to-dos</h1>
            <p className="text-[13px] text-muted mt-1.5">{links ? [openTodos.length + ' open', lateTodos ? lateTodos + ' late' : '', dueToday ? dueToday + ' due today' : ''].filter(Boolean).join(' · ') : 'Loading…'} · internal only</p>
          </div>
          <button onClick={() => setCapture({ owner: '' })} className={btnP}><Sparkles size={14} /> Add details</button>
          <a href="/owner-onboarding" className={btn}>All onboardings</a>
          <button onClick={() => { setLinks(null); load() }} aria-label="Reload" title="Reload" className={btn + ' px-2'}><RefreshCw size={14} /></button>
        </header>

        {err ? <div role="alert" className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900"><span className="flex-1">{err}</span><button onClick={() => setErr('')} aria-label="Dismiss"><X size={14} /></button></div> : null}

        {capture ? <Capture owners={owners} owner={capture.owner} onClose={() => setCapture(null)} onErr={setErr}
          onSaved={(n, ts) => { setNotes(l => [n, ...l]); setTodos(l => [...ts, ...l]); setCapture(null) }} /> : null}

        <div className="flex flex-wrap items-center gap-1.5 mb-3">
          {FILTERS.map(f => <button key={f.key} onClick={() => setFilter(f.key)} aria-pressed={filter === f.key} className={'rounded-full border px-3 py-1 text-[12.5px] ' + (filter === f.key ? 'bg-ink text-white border-ink font-semibold' : 'bg-white text-ink border-line')}>{f.label}</button>)}
          <label className="ml-auto flex items-center gap-2 rounded-lg border border-line bg-white px-2.5 py-1.5 w-full sm:w-56"><Search size={13} className="text-muted" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Find an owner" className="w-full bg-transparent text-[16px] sm:text-[13px] outline-none" /></label>
        </div>

        {!links ? <p className="py-12 text-center text-muted"><Loader2 size={16} className="inline animate-spin" /></p>
          : !shown.length ? <p className="rounded-2xl border border-line bg-white px-4 py-8 text-center text-[13px] text-muted">{filter === 'attention' ? 'Nothing needs attention right now.' : 'No owners here.'}</p>
          : <div className="space-y-3">{shown.map(c => <OwnerCard key={c.key} c={c} today={today} onTick={tick} onAdd={(t, d) => addTodo(c, t, d)} onDetails={() => { setCapture({ owner: c.read ? c.key : c.name }); try { window.scrollTo({ top: 0, behavior: 'smooth' }) } catch { /* fine */ } }} />)}</div>}
      </div>
    </Shell>
  )
}

function OwnerCard({ c, today, onTick, onAdd, onDetails }: { c: Card; today: string; onTick: (t: Todo) => void; onAdd: (title: string, due: string) => void; onDetails: () => void }) {
  const [adding, setAdding] = useState(false)
  const [title, setTitle] = useState('')
  const [due, setDue] = useState('')
  const [showNotes, setShowNotes] = useState(false)
  const r = c.read
  const p = r ? pendingOf(r.row, Date.now()) : null
  const live = r?.row.liveSince ? { text: 'Live since ' + shortDate(r.row.liveSince), tone: 'text-emerald-700' }
    : r?.row.liveDate ? (() => { const d = dayDiff(today, r.row.liveDate!); return { text: 'Live ' + shortDate(r.row.liveDate!) + (d < 0 ? ' · ' + -d + ' days late' : d === 0 ? ' · today' : ' · in ' + d + ' days'), tone: d < 0 ? 'text-red-700 font-semibold' : d <= 7 ? 'text-amber-800' : 'text-muted' } })()
    : r ? { text: 'No live date', tone: 'text-muted' } : null
  const last = c.notes[0]
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-[16px] font-semibold text-ink">{c.name}</h2>
        {c.home ? <span className="text-[12.5px] text-muted">{c.home}</span> : null}
        {live ? <span className={'ml-auto text-[12.5px] ' + live.tone}>{live.text}</span> : null}
      </div>
      {r ? (
        <div className="mt-2 space-y-1.5">
          <div className="flex items-center gap-2" title={r.progress.tip}>
            <span className="inline-block h-1.5 w-24 overflow-hidden rounded-full bg-line"><i className="block h-full bg-emerald-600" style={{ width: Math.round(100 * r.progress.done / r.progress.total) + '%' }} /></span>
            <span className="text-[11.5px] text-muted">{r.progress.label} steps</span>
          </div>
          <p className="text-[13.5px]"><span className={'mr-1.5 rounded px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide ' + (r.next.who === 'us' ? 'bg-ink text-white' : r.next.who === 'owner' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-600')}>{r.next.who === 'us' ? 'Us' : r.next.who === 'owner' ? 'Owner' : 'Next'}</span>{r.next.text}</p>
          {p?.reminder ? <p className="text-[12.5px] text-muted">Follow-up: {p.reminder}</p> : null}
          {p && p.open.length ? <p className="text-[12.5px] text-muted">Still missing: {p.open.map(o => o.label).join(', ')}</p> : null}
        </div>
      ) : <p className="mt-1 text-[12px] text-muted">Not in onboarding</p>}

      {c.launch.length ? (() => {
        const n = c.launch.filter(t => t.status === 'done').length
        return (
          <div className="mt-3 rounded-xl bg-slate-50 px-3 py-2">
            <p className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">Launch checklist · {n} of {c.launch.length}</p>
            <ul className="mt-1 grid gap-x-4 gap-y-0.5 sm:grid-cols-2">
              {c.launch.map(t => (
                <li key={t.id} className="flex items-start gap-2" title={t.detail || undefined}>
                  <button onClick={() => onTick(t)} aria-label={t.status === 'done' ? 'Mark not done' : 'Mark done'} className="mt-0.5 shrink-0 text-muted hover:text-ink">{t.status === 'done' ? <CheckSquare size={16} className="text-emerald-600" /> : <Square size={16} />}</button>
                  <span className={'min-w-0 flex-1 text-[13px] ' + (t.status === 'done' ? 'text-muted' : 'text-ink')}>{t.title}{t.detail ? <span className="block text-[11.5px] text-muted">{t.detail}</span> : null}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      })() : null}

      <ul className="mt-3 space-y-1">
        {c.todos.map(t => {
          const late = !!t.due_date && t.due_date < today
          return (
            <li key={t.id} className="flex items-start gap-2">
              <button onClick={() => onTick(t)} aria-label="Mark done" className="mt-0.5 shrink-0 text-muted hover:text-ink">{t.status === 'done' ? <CheckSquare size={17} className="text-emerald-600" /> : <Square size={17} />}</button>
              <span className="min-w-0 flex-1 text-[13.5px] text-ink">{t.title}{t.assignee ? <span className="text-muted"> · {t.assignee}</span> : null}</span>
              {t.due_date ? <span className={'shrink-0 text-[12px] ' + (late ? 'font-semibold text-red-700' : t.due_date === today ? 'font-semibold text-amber-800' : 'text-muted')}>{dueWords(t.due_date, today)}</span> : null}
              {t.priority === 'high' && !late ? <span className="shrink-0 rounded bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-900">high</span> : null}
            </li>
          )
        })}
      </ul>
      {adding ? (
        <form onSubmit={e => { e.preventDefault(); if (title.trim()) { onAdd(title.trim(), due); setTitle(''); setDue(''); setAdding(false) } }} className="mt-2 flex flex-wrap gap-2">
          <input autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="What needs doing" className={inp + ' flex-1 min-w-[12rem]'} />
          <input type="date" value={due} onChange={e => setDue(e.target.value)} aria-label="Due" className={inp + ' w-auto'} />
          <button type="submit" className={btnP}>Add</button><button type="button" onClick={() => setAdding(false)} className={btn}>Cancel</button>
        </form>
      ) : null}

      {last ? (
        <div className="mt-3 border-t border-line pt-2">
          <button onClick={() => setShowNotes(s => !s)} className="flex w-full items-center gap-2 text-left text-[12.5px] text-muted">
            <span className="min-w-0 flex-1 truncate"><span className="font-semibold text-ink">{last.title || KIND_LABEL[last.kind] || 'Note'}</span> · {shortDate((last.happened_on || last.created_at).slice(0, 10))}{c.notes.length > 1 ? ' · ' + c.notes.length + ' notes' : ''}</span>
            <ChevronDown size={14} className={showNotes ? 'rotate-180' : ''} />
          </button>
          {showNotes ? <div className="mt-2 space-y-3">{c.notes.map(n => (
            <div key={n.id}>
              <p className="text-[12px] text-muted">{KIND_LABEL[n.kind] || 'Note'} · {shortDate((n.happened_on || n.created_at).slice(0, 10))}{n.title ? ' · ' + n.title : ''}</p>
              <p className="whitespace-pre-wrap text-[13px] text-ink">{n.body}</p>
            </div>
          ))}</div> : null}
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <button onClick={onDetails} className={btn}><Sparkles size={13} /> Add details</button>
        <button onClick={() => setAdding(a => !a)} className={btn}><Plus size={13} /> To-do</button>
        {r ? <a href={'/owner-onboarding/' + c.key} className={btn + ' ml-auto'}><ExternalLink size={13} /> Open</a> : null}
      </div>
    </section>
  )
}

function Capture({ owners, owner, onClose, onSaved, onErr }: {
  owners: { code: string; name: string; home: string }[]; owner: string
  onClose: () => void; onSaved: (n: Note, ts: Todo[]) => void; onErr: (e: string) => void
}) {
  const [who, setWho] = useState(owner)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [d, setD] = useState<Draft | null>(null)
  const organize = async () => {
    setBusy(true)
    try {
      const j = await api('/api/owner-notes/organize', 'POST', { text, owner: who })
      setD({ ownerCode: j.ownerCode, ownerName: j.ownerName, property: j.property || '', kind: j.kind, title: j.title, note: j.note, todos: (j.todos || []).map((t: any) => ({ keep: true, ...t })) })
    } catch (e: any) { onErr(e.message) } finally { setBusy(false) }
  }
  const save = async (asIs: boolean) => {
    const o = d?.ownerCode ? owners.find(x => x.code === d.ownerCode) : owners.find(x => x.code === who)
    const name = (d?.ownerName || o?.name || who).trim()
    if (!name) { onErr('Pick the owner first.'); return }
    setBusy(true)
    try {
      const base = { owner_name: o?.name || name, oo_code: o?.code || null, property: o?.home || d?.property || null }
      const n = await api('/api/owner-notes', 'POST', asIs || !d
        ? { type: 'note', ...base, kind: 'note', body: text }
        : { type: 'note', ...base, kind: d.kind, title: d.title, body: d.note, raw: text, happened_on: todayET() })
      const ts: Todo[] = []
      if (d && !asIs) for (const t of d.todos.filter(t => t.keep && t.title.trim())) {
        const j = await api('/api/owner-notes', 'POST', { type: 'todo', ...base, note_id: n.note.id, title: t.title, due_date: t.due_date, assignee: t.assignee, priority: t.priority })
        ts.push(j.todo)
      }
      onSaved(n.note, ts)
    } catch (e: any) { onErr(e.message) } finally { setBusy(false) }
  }
  const setT = (i: number, p: any) => setD(x => (x ? { ...x, todos: x.todos.map((t, j) => (j === i ? { ...t, ...p } : t)) } : x))
  return (
    <section className="mb-4 rounded-2xl border border-line bg-white p-4 space-y-3">
      <div className="flex items-center"><h2 className="flex-1 text-[15px] font-semibold text-ink">Add details</h2><button onClick={onClose} aria-label="Close" className="text-muted"><X size={16} /></button></div>
      <label className="block"><span className={cap}>Owner</span>
        <select value={d ? (d.ownerCode || '') : who} onChange={e => (d ? setD({ ...d, ownerCode: e.target.value || null, ownerName: owners.find(o => o.code === e.target.value)?.name || d.ownerName }) : setWho(e.target.value))} className={inp}>
          <option value="">{d ? (d.ownerName ? d.ownerName + ' (not in onboarding)' : 'Pick the owner') : 'Let AI work it out from the note'}</option>
          {owners.map(o => <option key={o.code} value={o.code}>{o.name}{o.home ? ' · ' + o.home : ''}</option>)}
        </select>
      </label>
      {!d ? <>
        <label className="block"><span className={cap}>What happened, in your own words</span>
          <textarea rows={6} value={text} onChange={e => setText(e.target.value)} placeholder="e.g. talked to Bill, he's fine with the 20th, wants the linen quote by Friday, still owes the W-9, ask Bethany to chase…" className={inp} /></label>
        <div className="flex flex-wrap gap-2">
          <button onClick={organize} disabled={busy || text.trim().length < 3} className={btnP}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Organize</button>
          <button onClick={() => save(true)} disabled={busy || !text.trim() || !who} className={btn}>Save as written</button>
        </div>
      </> : <>
        <div className="grid grid-cols-3 gap-2">
          <label className="col-span-2"><span className={cap}>Subject</span><input value={d.title} onChange={e => setD({ ...d, title: e.target.value })} className={inp} /></label>
          <label><span className={cap}>What</span><select value={d.kind} onChange={e => setD({ ...d, kind: e.target.value })} className={inp}>{Object.keys(KIND_LABEL).map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
        </div>
        <label className="block"><span className={cap}>Note</span><textarea rows={Math.min(14, 3 + d.note.split('\n').length)} value={d.note} onChange={e => setD({ ...d, note: e.target.value })} className={inp} /></label>
        {d.todos.length ? <div><span className={cap}>To-dos</span>
          <ul className="mt-1 space-y-1.5">{d.todos.map((t, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <input type="checkbox" checked={t.keep} onChange={e => setT(i, { keep: e.target.checked })} aria-label="Keep this to-do" />
              <input value={t.title} onChange={e => setT(i, { title: e.target.value })} className={inp + ' flex-1 min-w-[12rem]'} />
              <input type="date" value={t.due_date || ''} onChange={e => setT(i, { due_date: e.target.value || null })} aria-label="Due" className={inp + ' w-auto'} />
              <input value={t.assignee || ''} onChange={e => setT(i, { assignee: e.target.value || null })} placeholder="Who" className={inp + ' w-28'} />
            </li>))}</ul></div> : <p className="text-[12.5px] text-muted">No to-dos in this note.</p>}
        <div className="flex flex-wrap gap-2">
          <button onClick={() => save(false)} disabled={busy || !d.note.trim()} className={btnP}>{busy ? 'Saving…' : 'Save note' + (d.todos.filter(t => t.keep).length ? ' and ' + d.todos.filter(t => t.keep).length + ' to-do' + (d.todos.filter(t => t.keep).length === 1 ? '' : 's') : '')}</button>
          <button onClick={() => setD(null)} disabled={busy} className={btn}>Back to my words</button>
        </div>
      </>}
    </section>
  )
}
