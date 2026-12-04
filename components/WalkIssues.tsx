'use client'
// THE OPEN ITEMS OF A PROGRAM, FOR THE TEAM (lib/walk-issues; Jon, 2026-12-04: "let's add all the
// issues on a live link, where it shows all tasks from reports"). The same list the owners see at
// /walks/open/<code>, one row an item: its plain title, where it stands, and behind a click the
// words, the status line the owners read, the Breezeway task it follows, Done and Hide. An item a
// walk could only guess at is marked "check wording". Something raised outside a walk is added here.
// After a change, "Write the letter again" on the waiting report puts it into the draft.
import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, ListChecks, Loader2, Plus, Copy, Check } from 'lucide-react'
import { Tag } from '@/components/lean'
import type { ListedIssue } from '@/lib/walk-issues-rules'

const inp = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12.5px] focus:outline-none focus:ring-2 focus:ring-ink/10'
const ghost = 'inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink/40 disabled:opacity-50'
const dark = 'rounded-lg bg-ink px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-50'
const post = (body: Record<string, any>) => fetch('/api/walks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  .then(async r => ({ ok: r.ok, data: await r.json().catch(() => ({})) })).catch(() => ({ ok: false, data: {} as any }))
const taskIdOf = (v: string) => { const m = /(\d{6,12})/.exec(v || ''); return m ? m[1] : '' }

type Loaded = { link: string; open: ListedIssue[]; done: ListedIssue[]; hidden: number }
type Draft = { id?: string; title: string; detail: string; note: string; task: string }

function Form({ programId, start, onDone }: { programId: string; start: Draft; onDone: (saved: boolean) => void }) {
  const [f, setF] = useState<Draft>(start)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k: keyof Draft, v: string) => setF(x => ({ ...x, [k]: v }))
  const save = async () => {
    if (!f.title.trim()) { setErr('Give it a short title.'); return }
    setBusy(true); setErr('')
    const r = await post({ op: 'issue-save', programId, issue: { ...(f.id ? { id: f.id } : {}), title: f.title, detail: f.detail, note: f.note, taskId: taskIdOf(f.task) } })
    setBusy(false)
    if (!r.ok) { setErr(String(r.data?.error || 'That did not save. Try again.')); return }
    onDone(true)
  }
  return (
    <div className="rounded-lg border border-line bg-paper/60 p-2.5 space-y-2 my-1.5">
      <input className={inp} value={f.title} onChange={e => set('title', e.target.value)} placeholder="What and where, in a few plain words" aria-label="Title" autoFocus />
      <textarea className={inp} rows={2} value={f.detail} onChange={e => set('detail', e.target.value)} placeholder="What was seen and what it needs, as an owner would read it" aria-label="Detail" />
      <div className="grid gap-2 sm:grid-cols-[1fr_12rem]">
        <input className={inp} value={f.note} onChange={e => set('note', e.target.value)} placeholder="Where it stands (the owners read this)" aria-label="Where it stands" />
        <input className={inp} value={f.task} onChange={e => set('task', e.target.value)} placeholder="Breezeway task number or link" aria-label="Breezeway task" />
      </div>
      {err ? <p className="text-[12px] text-rose-700" role="alert">{err}</p> : null}
      <div className="flex items-center gap-2">
        <button type="button" className={dark} onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className={ghost} onClick={() => onDone(false)} disabled={busy}>Cancel</button>
      </div>
    </div>
  )
}

export function WalkIssues({ programId, canEdit }: { programId: string; canEdit: boolean }) {
  const [open, setOpen] = useState(false)
  const [d, setD] = useState<Loaded | null>(null)
  const [editing, setEditing] = useState('')
  const [busy, setBusy] = useState('')
  const [copied, setCopied] = useState(false)
  const [showDone, setShowDone] = useState(false)
  const load = useCallback(() => {
    fetch('/api/walks?issues=' + encodeURIComponent(programId), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => { if (j) setD(j) }).catch(() => {})
  }, [programId])
  useEffect(() => { if (open) load() }, [open, load])
  const act = async (i: ListedIssue, patch: Record<string, any>) => { setBusy(i.id); await post({ op: 'issue-save', programId, issue: { id: i.id, ...patch } }); setBusy(''); load() }
  const raise = async (i: ListedIssue) => { setBusy(i.id); await post({ op: 'issue-raise', programId, id: i.id }); setBusy(''); load() }
  const copy = async () => { if (!d) return; try { await navigator.clipboard.writeText(d.link); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* the link is beside it */ } }
  const row = (i: ListedIssue) => {
    const k = i.standing.kind
    return (
      <li key={i.id} className="py-1.5">
        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" className="font-semibold text-ink text-left hover:underline flex-1 min-w-[160px]" onClick={() => setEditing(editing === i.id ? '' : i.id)} title={i.detail || 'Open to change the words'}>{i.title}</button>
          {i.note ? <span className="text-muted truncate max-w-[220px]" title={i.note}>{i.note}</span> : null}
          {i.unsure ? <Tag tone="amber" title="Written from the photos alone, because the walker left no note">check wording</Tag> : <Tag tone={k === 'done' ? 'emerald' : 'slate'}>{i.standing.label.toLowerCase()}</Tag>}
          {i.taskId ? <a href={'https://app.breezeway.io/task/' + i.taskId} target="_blank" rel="noreferrer" className="text-muted hover:text-ink" title="The Breezeway task its status follows"><ExternalLink size={13} /></a> : null}
        </div>
        {editing === i.id ? (
          canEdit ? <>
            <Form programId={programId} start={{ id: i.id, title: i.title, detail: i.detail, note: i.note, task: i.taskId }} onDone={saved => { setEditing(''); if (saved) load() }} />
            <div className="flex items-center gap-2 flex-wrap pb-1">
              {i.state === 'done' ? <button type="button" className={ghost} disabled={busy === i.id} onClick={() => act(i, { state: 'open' })}>Reopen</button>
                : <button type="button" className={ghost} disabled={busy === i.id} onClick={() => act(i, { state: 'done' })}>Mark done</button>}
              {!i.taskId && k !== 'done' ? <button type="button" className={ghost} disabled={busy === i.id} onClick={() => raise(i)} title="Create the maintenance task in Breezeway for the program's people">Raise the task</button> : null}
              <button type="button" className={ghost} disabled={busy === i.id} onClick={() => act(i, { state: 'hidden' })} title="Take it off the list and out of the letters">Hide</button>
            </div>
          </> : <p className="text-muted py-1">{i.detail}</p>
        ) : null}
      </li>
    )
  }
  return (
    <div className="px-3 py-2 border-t border-line text-[12.5px]">
      <button onClick={() => setOpen(o => !o)} className="inline-flex items-center gap-1.5 font-semibold text-ink hover:underline"><ListChecks size={13} className="text-muted" /> {open ? 'Hide open items' : 'Open items'}</button>
      {open ? (!d ? <Loader2 size={13} className="animate-spin text-muted ml-2 inline" /> : (
        <div className="mt-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <a href={d.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-ink hover:underline font-semibold">The owners&rsquo; live list <ExternalLink size={12} /></a>
            <button type="button" className={ghost} onClick={copy}>{copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy link'}</button>
            {canEdit && editing !== 'new' ? <button type="button" className={ghost + ' ml-auto'} onClick={() => setEditing('new')}><Plus size={12} /> Add an item</button> : null}
          </div>
          {editing === 'new' ? <Form programId={programId} start={{ title: '', detail: '', note: '', task: '' }} onDone={saved => { setEditing(''); if (saved) load() }} /> : null}
          {d.open.length ? <ul className="mt-1 divide-y divide-line">{d.open.map(row)}</ul> : <p className="text-muted mt-1">Nothing is open.</p>}
          {d.done.length ? <button type="button" className="mt-1 text-[12px] font-semibold text-ink hover:underline" onClick={() => setShowDone(s => !s)}>{showDone ? 'Hide' : 'Show'} {d.done.length} done</button> : null}
          {showDone ? <ul className="divide-y divide-line">{d.done.map(row)}</ul> : null}
        </div>
      )) : null}
    </div>
  )
}
