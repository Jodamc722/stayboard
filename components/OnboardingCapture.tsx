'use client'
// ADD DETAILS (Jon, 2026-12-16: "I can add details and you'll fill in details with AI to organize my thoughts into concrete
// words, not just transcript"). Type or dictate rough notes; AI turns them into a clean note and to-dos
// (/api/owner-notes/organize). Nothing is saved until Save, and the person's own words are kept with the note.
import { useState } from 'react'
import { Loader2, Sparkles, X } from 'lucide-react'

export type ONote = { id: string; owner_name: string; oo_code: string | null; property: string | null; kind: string; title: string | null; body: string; happened_on: string | null; created_at: string }
type Draft = { ownerCode: string | null; ownerName: string; property: string; kind: string; title: string; note: string; todos: { keep: boolean; title: string; due_date: string | null; assignee: string | null; priority: 'high' | 'normal' }[] }
export const KIND_LABEL: Record<string, string> = { call: 'Call', meeting: 'Meeting', email: 'Email', text: 'Text', note: 'Note' }
const inp = 'w-full rounded-lg border border-line bg-white px-2.5 py-2 text-[16px] sm:text-[13px] text-ink focus:outline-none focus:ring-2 focus:ring-brand-200'
const btn = 'inline-flex items-center justify-center gap-1.5 min-h-[40px] rounded-lg border border-line bg-white px-3 py-1.5 text-[12.5px] font-semibold text-ink hover:bg-slate-50 disabled:opacity-50'
const btnP = 'inline-flex items-center justify-center gap-1.5 min-h-[40px] rounded-lg bg-ink px-3 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-50'
const cap = 'text-[12px] text-muted font-semibold'
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
async function api(url: string, method: string, body?: any) {
  const r = await fetch(url, { method, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok || j.ok === false) throw new Error(j.error && j.error !== 'forbidden' ? j.error : j.message || 'Something went wrong (' + r.status + ')')
  return j
}

export function OnboardingCapture({ owners, owner, onClose, onSaved, onErr }: {
  owners: { code: string; name: string; home: string }[]; owner: string
  onClose: () => void; onSaved: (n: ONote) => void; onErr: (e: string) => void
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
      if (d && !asIs) for (const t of d.todos.filter(t => t.keep && t.title.trim())) {
        await api('/api/owner-notes', 'POST', { type: 'todo', ...base, note_id: n.note.id, title: t.title, due_date: t.due_date, assignee: t.assignee, priority: t.priority })
      }
      onSaved(n.note)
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
