'use client'
// OWNER NOTES (Jon, 2026-12-16: "offload conversations that I had … with particular owners and then you can add notes to
// lighthouse … in an organized way for internal notes and things that we need to do and then you can add to do list based
// on that"). Its own list. Claude adds notes and to-dos from Claude Duet when Jon recaps an owner call, mail or meeting;
// the team reads, ticks off and adds here. Internal only, never shown to owners. API: /api/owner-notes.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Shell } from '@/components/Shell'
import { Plus, RefreshCw, Search, X, Square, CheckSquare, Trash2, Phone, Mail, Users, MessageSquare, StickyNote, Sparkles } from 'lucide-react'
import { LeanHead, LeanTabs, LeanList, LeanRow, LeanSection, LeanEmpty, Pill, Tag, Tip } from '@/components/lean'

type Note = { id: string; owner_name: string; oo_code: string | null; property: string | null; kind: Kind; title: string | null; body: string; happened_on: string | null; author: string | null; source: 'claude' | 'lighthouse'; created_at: string; updated_at: string }
type Todo = { id: string; owner_name: string; oo_code: string | null; property: string | null; note_id: string | null; title: string; detail: string | null; status: 'open' | 'done'; priority: 'high' | 'normal'; due_date: string | null; assignee: string | null; source: 'claude' | 'lighthouse'; created_by: string | null; created_at: string; done_at: string | null; done_by: string | null }
type Owner = { code: string; name: string; property: string }
type Kind = 'call' | 'meeting' | 'email' | 'text' | 'note'
type TabKey = 'todos' | 'notes' | 'done'

const KIND_LABEL: Record<Kind, string> = { call: 'Call', meeting: 'Meeting', email: 'Email', text: 'Text', note: 'Note' }
const KIND_ICON: Record<Kind, any> = { call: Phone, meeting: Users, email: Mail, text: MessageSquare, note: StickyNote }
const inp = 'text-[16px] sm:text-[13px] border border-line rounded-lg px-2.5 py-2 sm:py-1.5 bg-white w-full focus:outline-none focus:ring-2 focus:ring-brand-200'
const btn = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] text-[12.5px] font-semibold rounded-lg px-3 py-1.5 border border-line bg-white text-ink hover:bg-slate-50 disabled:opacity-50'
const btnP = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] text-[12.5px] font-semibold rounded-lg px-3 py-1.5 bg-brand-700 text-white hover:bg-brand-800 disabled:opacity-50'
const tool = 'shrink-0 inline-flex items-center justify-center w-9 h-9 rounded-lg border border-line bg-white text-muted hover:text-ink hover:bg-slate-50 disabled:opacity-40'
const cap = 'text-[10.5px] uppercase tracking-wide text-muted font-semibold'

function todayET() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()) }
function fmtDay(iso: string | null | undefined) { if (!iso) return ''; const d = new Date(iso.slice(0, 10) + 'T12:00:00'); return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }
const ownerKey = (x: { owner_name: string; oo_code: string | null }) => x.oo_code || x.owner_name.trim().toLowerCase()
const who = (email: string | null | undefined) => (email ? email.split('@')[0] : '')

async function call(method: string, body?: any): Promise<any> {
  const r = await fetch('/api/owner-notes', { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok || j.ok === false) throw new Error(j.error || j.message || 'Could not save (' + r.status + ')')
  return j
}

export default function OwnerNotesPage() {
  const [tab, setTab] = useState<TabKey>('todos')
  const [notes, setNotes] = useState<Note[]>([])
  const [todos, setTodos] = useState<Todo[]>([])
  const [owners, setOwners] = useState<Owner[]>([])
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [owner, setOwner] = useState(() => { try { return new URLSearchParams(window.location.search).get('owner') || '' } catch { return '' } })
  const [adding, setAdding] = useState<null | { type: 'note' } | { type: 'todo'; from?: Note }>(null)
  const today = todayET()

  const load = useCallback(async () => {
    try { setErr(''); const j = await call('GET'); setNotes(j.notes || []); setTodos((j.todos || []).filter((t: any) => !t.checklist_key)) /* old launch checklist rows: now steps on Onboarding */; setOwners(j.owners || []) }
    catch (e: any) { setErr(e.message || 'Could not load the list.') } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  // Everyone with a note or a to-do, plus the onboarding owners: one entry per owner for the filter.
  const ownerList = useMemo(() => {
    const m = new Map<string, { key: string; name: string; property: string }>()
    for (const o of owners) m.set(o.code, { key: o.code, name: o.name, property: o.property })
    for (const x of [...notes, ...todos]) { const k = ownerKey(x); if (!m.has(k)) m.set(k, { key: k, name: x.owner_name, property: x.property || '' }) }
    return Array.from(m.values()).sort((a, b) => a.name.localeCompare(b.name))
  }, [owners, notes, todos])

  const match = useCallback((x: Note | Todo) => {
    if (owner && ownerKey(x) !== owner) return false
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return true
    const hay = [x.owner_name, x.property, (x as any).title, (x as any).body, (x as any).detail, (x as any).assignee].map(v => String(v || '').toLowerCase()).join(' \n ')
    return words.every(w => hay.includes(w))
  }, [owner, q])

  const open = useMemo(() => todos.filter(t => t.status === 'open' && match(t)), [todos, match])
  const done = useMemo(() => todos.filter(t => t.status === 'done' && match(t)).sort((a, b) => String(b.done_at).localeCompare(String(a.done_at))), [todos, match])
  const shownNotes = useMemo(() => notes.filter(match), [notes, match])
  const late = open.filter(t => t.due_date && t.due_date < today).length

  const groupBy = <T extends Note | Todo>(arr: T[]) => {
    const g = new Map<string, { name: string; property: string; items: T[] }>()
    for (const x of arr) { const k = ownerKey(x); if (!g.has(k)) g.set(k, { name: x.owner_name, property: x.property || '', items: [] }); g.get(k)!.items.push(x) }
    return Array.from(g.entries())
  }
  const byDue = (a: Todo, b: Todo) => (a.priority !== b.priority ? (a.priority === 'high' ? -1 : 1) : String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')) || a.created_at.localeCompare(b.created_at))

  const saveTodo = async (id: string, p: Partial<Todo>) => {
    try { const j = await call('PATCH', { type: 'todo', id, ...p }); setTodos(l => l.map(t => (t.id === id ? j.todo : t))) } catch (e: any) { setErr(e.message) }
  }
  const saveNote = async (id: string, p: Partial<Note>) => {
    try { const j = await call('PATCH', { type: 'note', id, ...p }); setNotes(l => l.map(n => (n.id === id ? j.note : n))) } catch (e: any) { setErr(e.message) }
  }
  const remove = async (type: 'note' | 'todo', id: string) => {
    if (!confirm(type === 'note' ? 'Delete this note?' : 'Delete this to-do?')) return
    try { await call('DELETE', { type, id }); if (type === 'note') setNotes(l => l.filter(n => n.id !== id)); else setTodos(l => l.filter(t => t.id !== id)) } catch (e: any) { setErr(e.message) }
  }

  const todoRow = (t: Todo) => <TodoRow key={t.id} t={t} today={today} note={notes.find(n => n.id === t.note_id) || null} onSave={p => saveTodo(t.id, p)} onDelete={() => remove('todo', t.id)} />
  const noteRow = (n: Note) => <NoteRow key={n.id} n={n} todos={todos.filter(t => t.note_id === n.id)} onSave={p => saveNote(n.id, p)} onDelete={() => remove('note', n.id)} onTodo={() => setAdding({ type: 'todo', from: n })} />

  return (
    <Shell>
      <LeanHead title="Owner notes" sub={loading ? undefined : open.length ? open.length + ' to-do' + (open.length === 1 ? '' : 's') + ' open' : 'No open to-dos'}>
        <button onClick={() => setAdding({ type: 'note' })} className={btnP + ' lh-primary'}><Plus size={14} /> Add note</button>
        <button onClick={() => setAdding({ type: 'todo' })} className={btn}><Plus size={14} /> Add to-do</button>
        {late > 0 && <Pill tone="rose" onClick={() => setTab('todos')} title="Open to-dos past their due date">{late} late</Pill>}
      </LeanHead>

      <LeanTabs value={tab} onChange={setTab}
        tabs={[{ key: 'todos', label: 'To-dos', n: open.length }, { key: 'notes', label: 'Notes', n: shownNotes.length }, { key: 'done', label: 'Done', n: done.length }]}
        right={<>
          <select value={owner} onChange={e => setOwner(e.target.value)} aria-label="Owner" className={inp + ' sm:w-52'}>
            <option value="">All owners</option>
            {ownerList.map(o => <option key={o.key} value={o.key}>{o.name}{o.property ? ' · ' + o.property : ''}</option>)}
          </select>
          <span className="relative flex-1 min-w-[10rem] sm:flex-none">
            <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search notes and to-dos" aria-label="Search" className={inp + ' pl-8 sm:w-52'} />
            {q && <button onClick={() => setQ('')} aria-label="Clear search" className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 inline-flex items-center justify-center text-muted hover:text-ink"><X size={13} /></button>}
          </span>
          <Tip label="Reload"><button aria-label="Reload" onClick={() => { setLoading(true); load() }} className={tool}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /></button></Tip>
        </>} />

      {err && <div role="alert" className="sticky top-2 z-20 text-[12.5px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3 flex items-start gap-2"><span className="flex-1">{err}</span><button onClick={() => setErr('')} aria-label="Dismiss" className="w-8 h-8 -my-1 -mr-1.5 inline-flex items-center justify-center"><X size={14} /></button></div>}

      {adding && <AddForm kind={adding.type} from={adding.type === 'todo' ? adding.from : undefined} owners={ownerList} owner={owner} onClose={() => setAdding(null)}
        onSaved={(type, row) => { if (type === 'note') { setNotes(l => [row, ...l]); setTab('notes') } else { setTodos(l => [row, ...l]); setTab('todos') } setAdding(null) }} onErr={setErr} />}

      {loading ? <LeanEmpty>Loading…</LeanEmpty>
        : tab === 'todos' ? (open.length ? groupBy(open).map(([k, g]) => (
            <LeanSection key={k} title={g.name + (g.property ? ' · ' + g.property : '')} n={g.items.length}><LeanList>{g.items.sort(byDue).map(todoRow)}</LeanList></LeanSection>
          )) : <LeanEmpty>No open to-dos{owner || q ? ' here' : ''}.</LeanEmpty>)
        : tab === 'notes' ? (shownNotes.length ? groupBy(shownNotes).map(([k, g]) => (
            <LeanSection key={k} title={g.name + (g.property ? ' · ' + g.property : '')} n={g.items.length}><LeanList>{g.items.map(noteRow)}</LeanList></LeanSection>
          )) : <LeanEmpty>No notes{owner || q ? ' here' : ' yet'}.</LeanEmpty>)
        : (done.length ? <LeanList>{done.map(todoRow)}</LeanList> : <LeanEmpty>Nothing done yet.</LeanEmpty>)}
    </Shell>
  )
}

function TodoRow({ t, today, note, onSave, onDelete }: { t: Todo; today: string; note: Note | null; onSave: (p: Partial<Todo>) => void; onDelete: () => void }) {
  const isLate = t.status === 'open' && !!t.due_date && t.due_date < today
  const meta = [t.status === 'done' ? t.owner_name : '', t.due_date ? 'due ' + fmtDay(t.due_date) : '', t.assignee || '', t.status === 'done' && t.done_at ? 'done ' + fmtDay(t.done_at) : ''].filter(Boolean).join(' · ')
  return (
    <LeanRow tint={isLate ? 'rose' : undefined}
      lead={<button onClick={() => onSave({ status: t.status === 'done' ? 'open' : 'done' })} aria-label={t.status === 'done' ? 'Mark not done' : 'Mark done'} className="shrink-0 w-9 h-9 inline-flex items-center justify-center text-muted hover:text-ink">{t.status === 'done' ? <CheckSquare size={18} className="text-emerald-600" /> : <Square size={18} />}</button>}
      name={<span className={t.status === 'done' ? 'line-through text-muted' : ''}>{t.title}</span>}
      meta={meta}
      tags={isLate ? <Tag tone="rose">late</Tag> : t.priority === 'high' && t.status === 'open' ? <Tag tone="amber">high</Tag> : null}>
      {t.detail && <p className="text-[12.5px] text-ink/85 whitespace-pre-wrap">{t.detail}</p>}
      {note && <p className="text-[12px] text-muted">From the {KIND_LABEL[note.kind].toLowerCase()}{note.happened_on ? ' on ' + fmtDay(note.happened_on) : ''}: {note.title || note.body.slice(0, 120)}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <label><span className={cap}>Due</span><input type="date" defaultValue={t.due_date || ''} onBlur={e => e.target.value !== (t.due_date || '') && onSave({ due_date: e.target.value || null })} className={inp} /></label>
        <label><span className={cap}>Who</span><input defaultValue={t.assignee || ''} onBlur={e => e.target.value.trim() !== (t.assignee || '') && onSave({ assignee: e.target.value.trim() || null })} className={inp} /></label>
        <label><span className={cap}>Priority</span><select value={t.priority} onChange={e => onSave({ priority: e.target.value as any })} className={inp}><option value="normal">Normal</option><option value="high">High</option></select></label>
        <div className="flex items-end justify-end"><button onClick={onDelete} className={btn}><Trash2 size={13} /> Delete</button></div>
      </div>
      <p className="text-[11.5px] text-muted">{t.source === 'claude' ? 'Added by Claude' : 'Added by ' + (who(t.created_by) || 'the team')} · {fmtDay(t.created_at)}{t.done_by ? ' · done by ' + who(t.done_by) : ''}</p>
    </LeanRow>
  )
}

function NoteRow({ n, todos, onSave, onDelete, onTodo }: { n: Note; todos: Todo[]; onSave: (p: Partial<Note>) => void; onDelete: () => void; onTodo: () => void }) {
  const [editing, setEditing] = useState(false)
  const [body, setBody] = useState(n.body)
  const Icon = KIND_ICON[n.kind] || StickyNote
  const openN = todos.filter(t => t.status === 'open').length
  return (
    <LeanRow
      lead={<span className="shrink-0 w-9 h-9 inline-flex items-center justify-center text-muted" title={KIND_LABEL[n.kind]}><Icon size={16} /></span>}
      name={n.title || n.body.split('\n')[0].slice(0, 90)}
      meta={[fmtDay(n.happened_on || n.created_at), KIND_LABEL[n.kind]].join(' · ')}
      tags={<>{n.source === 'claude' && <Tip label="Added by Claude"><span className="text-muted"><Sparkles size={12} /></span></Tip>}{openN > 0 && <Tag>{openN} to-do{openN === 1 ? '' : 's'}</Tag>}</>}>
      {editing
        ? <><textarea rows={8} value={body} onChange={e => setBody(e.target.value)} className={inp} />
            <div className="flex gap-2"><button onClick={() => { onSave({ body }); setEditing(false) }} className={btnP}>Save</button><button onClick={() => { setBody(n.body); setEditing(false) }} className={btn}>Cancel</button></div></>
        : <p className="text-[13px] text-ink/90 whitespace-pre-wrap">{n.body}</p>}
      {todos.length > 0 && <ul className="text-[12.5px] space-y-0.5">{todos.map(t => <li key={t.id} className={t.status === 'done' ? 'line-through text-muted' : ''}>• {t.title}{t.due_date ? ' · due ' + fmtDay(t.due_date) : ''}</li>)}</ul>}
      <div className="flex flex-wrap gap-2 items-center">
        <button onClick={onTodo} className={btn}><Plus size={13} /> To-do from this</button>
        {!editing && <button onClick={() => setEditing(true)} className={btn}>Edit</button>}
        <button onClick={onDelete} className={btn}><Trash2 size={13} /> Delete</button>
        <span className="text-[11.5px] text-muted ml-auto">{n.source === 'claude' ? 'Added by Claude' : 'Added by ' + (who(n.author) || 'the team')} · {fmtDay(n.created_at)}</span>
      </div>
    </LeanRow>
  )
}

function AddForm({ kind, from, owners, owner, onClose, onSaved, onErr }: {
  kind: 'note' | 'todo'; from?: Note; owners: { key: string; name: string; property: string }[]; owner: string
  onClose: () => void; onSaved: (type: 'note' | 'todo', row: any) => void; onErr: (e: string) => void
}) {
  const start = from ? owners.find(o => o.key === ownerKey(from)) : owners.find(o => o.key === owner)
  const [name, setName] = useState(from?.owner_name || start?.name || '')
  const [f, setF] = useState<any>({ kind: 'call', happened_on: todayET(), title: '', body: '', detail: '', due_date: '', assignee: '', priority: 'normal' })
  const [busy, setBusy] = useState(false)
  const pick = owners.find(o => o.name.toLowerCase() === name.trim().toLowerCase())
  const save = async () => {
    setBusy(true)
    try {
      const base = { owner_name: name.trim(), oo_code: from?.oo_code || (pick && /^[0-9a-f]{10,32}$/.test(pick.key) ? pick.key : null), property: from?.property || pick?.property || null }
      const j = kind === 'note'
        ? await call('POST', { type: 'note', ...base, kind: f.kind, happened_on: f.happened_on, title: f.title, body: f.body })
        : await call('POST', { type: 'todo', ...base, title: f.title, detail: f.detail, due_date: f.due_date, assignee: f.assignee, priority: f.priority, note_id: from?.id })
      onSaved(kind, kind === 'note' ? j.note : j.todo)
    } catch (e: any) { onErr(e.message) } finally { setBusy(false) }
  }
  return (
    <div className="rounded-2xl border border-line bg-white p-4 mb-4 space-y-3">
      <div className="flex items-center"><h2 className="text-[14px] font-semibold flex-1">{kind === 'note' ? 'New note' : from ? 'To-do from this note' : 'New to-do'}</h2><button onClick={onClose} aria-label="Close" className={tool}><X size={14} /></button></div>
      <label className="block"><span className={cap}>Owner</span>
        <input list="owner-notes-owners" value={name} onChange={e => setName(e.target.value)} disabled={!!from} placeholder="Pick or type an owner" className={inp} />
        <datalist id="owner-notes-owners">{owners.map(o => <option key={o.key} value={o.name}>{o.property}</option>)}</datalist>
      </label>
      {kind === 'note' ? <>
        <div className="grid grid-cols-2 gap-2">
          <label><span className={cap}>What</span><select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })} className={inp}>{(Object.keys(KIND_LABEL) as Kind[]).map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
          <label><span className={cap}>When</span><input type="date" value={f.happened_on} onChange={e => setF({ ...f, happened_on: e.target.value })} className={inp} /></label>
        </div>
        <label className="block"><span className={cap}>Subject</span><input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="Optional" className={inp} /></label>
        <label className="block"><span className={cap}>Notes</span><textarea rows={6} value={f.body} onChange={e => setF({ ...f, body: e.target.value })} className={inp} /></label>
      </> : <>
        <label className="block"><span className={cap}>To-do</span><input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} className={inp} /></label>
        <label className="block"><span className={cap}>Details</span><textarea rows={3} value={f.detail} onChange={e => setF({ ...f, detail: e.target.value })} placeholder="Optional" className={inp} /></label>
        <div className="grid grid-cols-3 gap-2">
          <label><span className={cap}>Due</span><input type="date" value={f.due_date} onChange={e => setF({ ...f, due_date: e.target.value })} className={inp} /></label>
          <label><span className={cap}>Who</span><input value={f.assignee} onChange={e => setF({ ...f, assignee: e.target.value })} className={inp} /></label>
          <label><span className={cap}>Priority</span><select value={f.priority} onChange={e => setF({ ...f, priority: e.target.value })} className={inp}><option value="normal">Normal</option><option value="high">High</option></select></label>
        </div>
      </>}
      <div className="flex gap-2"><button onClick={save} disabled={busy || !name.trim() || (kind === 'note' ? !f.body.trim() : !f.title.trim())} className={btnP}>{busy ? 'Saving…' : 'Save'}</button><button onClick={onClose} className={btn}>Cancel</button></div>
    </div>
  )
}
