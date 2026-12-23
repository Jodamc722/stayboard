'use client'
// THE GM DESK (Jon, 2026-12-23): the first tab of the GM dashboard, Jon only. His email sorted into piles, each item
// with what it is, what to do, a plan, and the reply drafted and shown as the email itself. He can edit anything by
// hand, or tell Claude what to change in the box under it, and undo any change. Nothing here sends: "Approve" marks
// an item ready to send, and sending stays off until Jon turns it on. The rules are in lib/gm-desk-rules.ts.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Loader2, RefreshCw, Lock, ExternalLink, Undo2, Sparkles, Check, Clock, X, ChevronLeft } from 'lucide-react'
import {
  BUCKETS, BUCKET_LABEL, BUCKET_HINT, KIND_LABEL, STATUS_LABEL, differLine, fieldWord,
  type Bucket, type Item, type Version, type Status,
} from '@/lib/gm-desk-rules'

const CARD = 'rounded-2xl border border-line bg-white'
const EYEBROW = 'text-[10.5px] uppercase tracking-wider font-semibold text-muted'
const btn = (on = false) => `inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12.5px] font-semibold ${on ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-white text-ink hover:border-brand-600'}`
const input = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink focus:outline-none focus:border-brand-600'
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const tomorrowET = () => { const d = new Date(todayET() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }
const when = (iso: string | null) => {
  if (!iso) return ''
  const d = new Date(iso); if (!Number.isFinite(d.getTime())) return ''
  const sameDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) === todayET()
  return d.toLocaleString('en-US', sameDay ? { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' } : { month: 'short', day: 'numeric', timeZone: 'America/New_York' })
}
const PILE_TONE: Record<Bucket, string> = {
  needs_you: 'bg-brand-600 text-white', look_into: 'bg-[#E9E3D6] text-ink', waiting: 'bg-slate-200 text-slate-800',
  close: 'bg-emerald-50 text-emerald-800', notification: 'bg-slate-100 text-slate-600', noise: 'bg-slate-50 text-slate-500',
}
const senderName = (s: string) => (s.replace(/<[^>]*>/, '').replace(/"/g, '').trim() || s).slice(0, 60)

type State = { on: boolean; lastRunAt: string | null; mailbox: string | null; granted: boolean }

export function GmDesk() {
  const [items, setItems] = useState<Item[] | null>(null)
  const [state, setState] = useState<State | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [notReady, setNotReady] = useState(false)
  const [pile, setPile] = useState<Bucket | 'all'>('needs_you')
  const [openId, setOpenId] = useState<string | null>(null)
  const [sorting, setSorting] = useState(false)
  const [sortMsg, setSortMsg] = useState<string | null>(null)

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

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const it of items || []) if (it.status !== 'done') c[it.bucket] = (c[it.bucket] || 0) + 1
    return c
  }, [items])
  const shown = useMemo(() => (items || []).filter(it => pile === 'all' || it.bucket === pile), [items, pile])
  const open = useMemo(() => (items || []).find(x => x.id === openId) || null, [items, openId])
  const replace = (it: Item) => setItems(list => (list || []).map(x => (x.id === it.id ? it : x)))

  const sortNow = async () => {
    setSorting(true); setSortMsg(null)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'sort' }) })
      const j = await r.json().catch(() => ({}))
      setSortMsg(j?.ok ? `Read ${j.looked} thread${j.looked === 1 ? '' : 's'}: ${j.made} new, ${j.updated} updated.${j.stopped ? ' Stopped early; tap again for the rest.' : ''}` : (j?.why || j?.error || 'The inbox could not be read.'))
      await load()
    } finally { setSorting(false) }
  }

  if (notReady) return <div className={CARD + ' p-4 text-[13px] text-muted'}>The desk is built but its tables are not set up yet. It starts once the release is approved.</div>

  return (
    <div className="space-y-3">
      {/* What this is, and the one control */}
      <div className={CARD + ' px-3.5 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2'}>
        <div className="flex-1 min-w-[200px] text-[12.5px] text-muted">
          <span className="font-semibold text-ink">Practice mode.</span> Nothing is sent, archived or labelled. Approve marks a reply ready to send.
          {state?.lastRunAt ? <> Last read {when(state.lastRunAt)}.</> : null}
          {state && !state.granted ? <span className="text-rose-700"> Gmail read permission is off.</span> : null}
        </div>
        <button type="button" className={btn()} onClick={sortNow} disabled={sorting}>{sorting ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Read my inbox now</button>
        {sortMsg ? <div className="w-full text-[12px] text-muted">{sortMsg}</div> : null}
      </div>
      {err ? <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-800 px-3 py-2 text-[12.5px]">{err} <button type="button" className="font-semibold underline" onClick={load}>Try again</button></div> : null}

      {/* The piles */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-0.5 px-0.5">
        {BUCKETS.map(b => (
          <button key={b} type="button" onClick={() => { setPile(b); setOpenId(null) }} title={BUCKET_HINT[b]}
            className={`shrink-0 rounded-xl border px-3 py-2 text-left ${pile === b ? 'border-brand-600 ring-1 ring-brand-600 bg-white' : 'border-line bg-white hover:border-brand-600'}`}>
            <div className="text-[11px] font-semibold text-muted whitespace-nowrap">{BUCKET_LABEL[b]}</div>
            <div className="text-[18px] font-bold tabular-nums text-ink leading-tight">{items ? counts[b] || 0 : '…'}</div>
          </button>
        ))}
        <button type="button" onClick={() => { setPile('all'); setOpenId(null) }} className={`shrink-0 rounded-xl border px-3 py-2 text-[12px] font-semibold ${pile === 'all' ? 'border-brand-600 ring-1 ring-brand-600' : 'border-line text-muted'}`}>All</button>
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(280px,380px)_1fr]">
        {/* The list (hidden on a phone while an item is open) */}
        <section className={(open ? 'hidden lg:block ' : '') + CARD + ' divide-y divide-line overflow-hidden'}>
          {!items ? <div className="p-4 text-[13px] text-muted">Loading…</div> : null}
          {items && !shown.length ? <div className="p-4 text-[13px] text-muted">Nothing in {pile === 'all' ? 'the desk' : BUCKET_LABEL[pile as Bucket]} right now.</div> : null}
          {shown.map(it => (
            <button key={it.id} type="button" onClick={() => setOpenId(it.id)} className={`block w-full text-left px-3.5 py-2.5 hover:bg-slate-50 ${openId === it.id ? 'bg-slate-50' : ''}`}>
              <div className="flex items-baseline gap-2">
                {it.private ? <Lock size={12} className="shrink-0 text-muted" /> : null}
                <span className="flex-1 min-w-0 truncate text-[13.5px] font-semibold text-ink">{it.title}</span>
                <span className="shrink-0 text-[11.5px] text-muted">{when(it.last_msg_at)}</span>
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 text-[12px] text-muted">
                <span className="truncate">{senderName(it.sender)}</span>
                {it.due ? <span className="shrink-0 rounded bg-amber-50 text-amber-800 px-1.5">due {it.due.slice(5)}</span> : null}
                {it.status !== 'open' ? <span className="shrink-0 rounded bg-slate-100 px-1.5">{STATUS_LABEL[it.status]}</span> : null}
                {it.audit && !it.audit.agreed ? <span className="shrink-0 rounded bg-rose-50 text-rose-700 px-1.5" title={differLine(it)}>checker differed</span> : null}
                {it.draft?.body ? <span className="shrink-0 rounded bg-brand-50 text-brand-700 px-1.5">draft</span> : null}
              </div>
              {it.todo || it.what ? <div className="mt-0.5 text-[12.5px] text-ink/80 line-clamp-2">{it.todo || it.what}</div> : null}
            </button>
          ))}
        </section>

        {/* The open item */}
        {open ? <ItemPane key={open.id} item={open} onChange={replace} onClose={() => setOpenId(null)} /> : (
          <section className={CARD + ' hidden lg:flex items-center justify-center p-8 text-[13px] text-muted'}>Pick an item to see the email, the plan and the draft.</section>
        )}
      </div>
    </div>
  )
}

function ItemPane({ item, onChange, onClose }: { item: Item; onChange: (it: Item) => void; onClose: () => void }) {
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [editing, setEditing] = useState(false)
  const [d, setD] = useState({ to: '', cc: '', subject: '', body: '' })
  const [plan, setPlan] = useState(item.plan)
  const [ask, setAsk] = useState('')

  const loadVersions = useCallback(async () => {
    const r = await fetch('/api/gm/desk?id=' + item.id, { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (j?.ok) { setVersions(j.versions || []); onChange(j.item) }
  }, [item.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadVersions() }, [loadVersions])
  useEffect(() => { setPlan(item.plan) }, [item.plan])

  const post = async (label: string, body: any) => {
    setBusy(label); setMsg(null)
    try {
      const r = await fetch('/api/gm/desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (j?.ok && j.item) { onChange(j.item); setMsg({ ok: true, text: 'Saved. You can undo it below.' }); await loadVersions(); return true }
      if (j?.item) onChange(j.item)
      setMsg({ ok: false, text: j?.error || 'That did not save.' }); await loadVersions(); return false
    } finally { setBusy(null) }
  }
  const patch = (label: string, p: Record<string, unknown>) => post(label, { action: 'patch', id: item.id, patch: p, expect: item.updated_at })
  const startEdit = () => { setD({ to: (item.draft?.to || []).join(', '), cc: (item.draft?.cc || []).join(', '), subject: item.draft?.subject || '', body: item.draft?.body || '' }); setEditing(true) }
  const saveEdit = async () => {
    const p: Record<string, unknown> = {}
    const cur = item.draft || { to: [], cc: [], subject: '', body: '' }
    if (d.to !== cur.to.join(', ')) p['draft.to'] = d.to
    if (d.cc !== cur.cc.join(', ')) p['draft.cc'] = d.cc
    if (d.subject !== cur.subject) p['draft.subject'] = d.subject
    if (d.body !== cur.body) p['draft.body'] = d.body
    if (!Object.keys(p).length) { setEditing(false); return }
    if (await patch('draft', p)) setEditing(false)
  }
  const differ = differLine(item)

  return (
    <section className={CARD + ' p-4 min-w-0 space-y-4'}>
      {/* Head */}
      <div>
        <button type="button" onClick={onClose} className="lg:hidden inline-flex items-center gap-1 text-[12.5px] font-semibold text-brand-700 mb-2"><ChevronLeft size={14} /> Back</button>
        <div className="flex flex-wrap items-center gap-1.5 mb-1">
          <span className={'rounded-md px-2 py-0.5 text-[11px] font-semibold ' + PILE_TONE[item.bucket]}>{BUCKET_LABEL[item.bucket]}</span>
          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">{KIND_LABEL[item.kind]}</span>
          {item.status !== 'open' ? <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">{STATUS_LABEL[item.status]}</span> : null}
          {item.link ? <a href={item.link} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-[12px] font-semibold text-brand-700 hover:underline">Open in Gmail <ExternalLink size={12} /></a> : null}
        </div>
        <h2 className="text-[17px] font-bold text-ink leading-snug">{item.title}</h2>
        <div className="text-[12.5px] text-muted">{senderName(item.sender)}{item.last_msg_at ? ' · ' + when(item.last_msg_at) : ''}</div>
      </div>

      {item.private ? (
        <div className="rounded-xl border border-line bg-slate-50 px-3 py-2.5 text-[13px] text-ink/80 flex gap-2"><Lock size={15} className="shrink-0 mt-0.5 text-muted" />Private mail. It is not read, summarised or sent to any model. Open it in Gmail.</div>
      ) : (
        <div className="space-y-1.5 text-[13.5px]">
          {item.what ? <p><span className={EYEBROW + ' mr-1.5'}>What</span>{item.what}</p> : null}
          {item.todo ? <p><span className={EYEBROW + ' mr-1.5'}>To do</span>{item.todo}</p> : null}
          {differ ? <p className="rounded-lg bg-rose-50 text-rose-800 px-2.5 py-1.5 text-[12.5px]">{differ}</p> : item.audit?.agreed ? <p className="text-[12px] text-muted">The checker agreed.</p> : null}
        </div>
      )}

      {/* Jon's taps */}
      <div className="flex flex-wrap gap-1.5">
        {item.draft?.body ? <button type="button" className={btn(item.status === 'ready')} disabled={!!busy} onClick={() => patch('ready', { status: item.status === 'ready' ? 'open' : 'ready' })}><Check size={14} /> {item.status === 'ready' ? 'Approved' : 'Approve reply'}</button> : null}
        <button type="button" className={btn(item.status === 'snoozed')} disabled={!!busy} onClick={() => patch('snooze', item.status === 'snoozed' ? { status: 'open' } : { status: 'snoozed', due: tomorrowET() })}><Clock size={14} /> Tomorrow</button>
        <button type="button" className={btn(item.status === 'done')} disabled={!!busy} onClick={() => patch('done', { status: item.status === 'done' ? 'open' : 'done' })}><Check size={14} /> {item.status === 'done' ? 'Reopen' : 'Done'}</button>
        <button type="button" className={btn(item.status === 'no')} disabled={!!busy} onClick={() => patch('no', { status: item.status === 'no' ? 'open' : 'no' })}><X size={14} /> {item.status === 'no' ? 'Bring back' : 'No'}</button>
        <select aria-label="Move to pile" className="rounded-lg border border-line bg-white px-2 py-1.5 text-[12.5px]" value={item.bucket} disabled={!!busy} onChange={e => patch('pile', { bucket: e.target.value })}>
          {BUCKETS.map(b => <option key={b} value={b}>Move to: {BUCKET_LABEL[b]}</option>)}
        </select>
      </div>
      {msg ? <div className={'text-[12.5px] ' + (msg.ok ? 'text-emerald-700' : 'text-rose-700')}>{msg.text}</div> : null}

      {/* The email as it would go */}
      {!item.private && (item.draft || item.bucket === 'needs_you') ? (
        <div>
          <div className="flex items-center justify-between mb-1.5"><h3 className={EYEBROW}>Reply draft</h3>
            {!editing ? <button type="button" className="text-[12.5px] font-semibold text-brand-700 hover:underline" onClick={startEdit}>{item.draft ? 'Edit' : 'Write a reply'}</button> : null}
          </div>
          <div className="rounded-xl border border-line overflow-hidden">
            <div className="bg-slate-50 px-3 py-2 text-[12.5px] space-y-1 border-b border-line">
              <Row label="From">Jon</Row>
              <Row label="To">{editing ? <input className={input} value={d.to} onChange={e => setD({ ...d, to: e.target.value })} /> : (item.draft?.to || []).join(', ') || <span className="text-muted">nobody yet</span>}</Row>
              {editing || item.draft?.cc?.length ? <Row label="Cc">{editing ? <input className={input} value={d.cc} onChange={e => setD({ ...d, cc: e.target.value })} /> : item.draft!.cc.join(', ')}</Row> : null}
              <Row label="Subject">{editing ? <input className={input} value={d.subject} onChange={e => setD({ ...d, subject: e.target.value })} /> : <span className="font-semibold">{item.draft?.subject || ''}</span>}</Row>
            </div>
            {editing ? (
              <div className="p-3 space-y-2">
                <textarea className={input + ' min-h-[220px] leading-relaxed'} value={d.body} onChange={e => setD({ ...d, body: e.target.value })} />
                <div className="flex gap-1.5"><button type="button" className={btn(true)} disabled={!!busy} onClick={saveEdit}>{busy === 'draft' ? <Loader2 size={14} className="animate-spin" /> : null} Save</button><button type="button" className={btn()} onClick={() => setEditing(false)}>Cancel</button></div>
              </div>
            ) : (
              <div className="px-3.5 py-3 text-[14px] leading-relaxed text-ink whitespace-pre-wrap bg-white min-h-[80px]">{item.draft?.body || <span className="text-muted">No reply drafted. Write one, or ask Claude below.</span>}</div>
            )}
          </div>
        </div>
      ) : null}

      {/* Tell Claude what to change */}
      {!item.private ? (
        <div>
          <h3 className={EYEBROW + ' mb-1.5'}>Tell Claude what to change</h3>
          <div className="flex gap-1.5">
            <input className={input} value={ask} placeholder="e.g. shorter, and say we can do Friday morning" onChange={e => setAsk(e.target.value)}
              onKeyDown={async e => { if (e.key === 'Enter' && ask.trim() && !busy) { if (await post('ask', { action: 'ask', id: item.id, text: ask })) setAsk('') } }} />
            <button type="button" className={btn(true)} disabled={!ask.trim() || !!busy} onClick={async () => { if (await post('ask', { action: 'ask', id: item.id, text: ask })) setAsk('') }}>
              {busy === 'ask' ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Change
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5 mt-1.5">{['Shorter', 'Warmer', 'More direct', 'Ask for an answer by Friday'].map(q => (
            <button key={q} type="button" className="rounded-full bg-[#E9E3D6] px-3 py-1.5 text-[12.5px] text-ink" disabled={!!busy} onClick={() => post('ask', { action: 'ask', id: item.id, text: q })}>{q}</button>))}</div>
          <p className="text-[11.5px] text-muted mt-1">Claude can change the words, plan, owner and date. It cannot approve, add a new address or add a dollar amount.</p>
        </div>
      ) : null}

      {/* Plan, owner, due */}
      <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
        <div>
          <h3 className={EYEBROW + ' mb-1.5'}>Plan</h3>
          <textarea className={input + ' min-h-[84px]'} value={plan} placeholder="The steps, one a line" onChange={e => setPlan(e.target.value)} onBlur={() => { if (plan !== item.plan) patch('plan', { plan }) }} />
        </div>
        <div className="space-y-2">
          <div><h3 className={EYEBROW + ' mb-1.5'}>Owner</h3>
            <input className={input} defaultValue={item.owner || ''} placeholder="Jon, an agent or a person" onBlur={e => { if (e.target.value !== (item.owner || '')) patch('owner', { owner: e.target.value }) }} /></div>
          <div><h3 className={EYEBROW + ' mb-1.5'}>Due</h3>
            <input type="date" className={input} value={item.due || ''} onChange={e => patch('due', { due: e.target.value })} /></div>
        </div>
      </div>

      {/* Every change, with undo */}
      <div>
        <h3 className={EYEBROW + ' mb-1.5'}>Changes</h3>
        {!versions ? <div className="text-[12.5px] text-muted">Loading…</div> : !versions.length ? <div className="text-[12.5px] text-muted">No changes yet.</div> : (
          <ul className="space-y-1">
            {versions.map(v => (
              <li key={v.id} className="flex items-center gap-2 text-[12.5px]">
                <span className={'flex-1 min-w-0 truncate ' + (v.undone_at ? 'line-through text-muted' : 'text-ink/85')}>
                  <span className="font-semibold">{v.by}</span> changed the {v.changes.map(c => fieldWord(c.field)).join(', ')} · {when(v.at)}
                </span>
                {!v.undone_at ? <button type="button" className="shrink-0 inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline" disabled={!!busy} onClick={() => post('undo', { action: 'undo', version: v.id })}><Undo2 size={12} /> Undo</button> : <span className="shrink-0 text-muted">undone</span>}
              </li>
            ))}
          </ul>
        )}
        {item.receipt.length ? (
          <details className="mt-2 text-[12px] text-muted"><summary className="cursor-pointer">What happened ({item.receipt.length})</summary>
            <ul className="mt-1 space-y-0.5">{[...item.receipt].reverse().map((r, i) => <li key={i}>{when(r.at)} · {r.by}: {r.what}</li>)}</ul>
          </details>
        ) : null}
      </div>
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex items-baseline gap-2"><span className="w-[56px] shrink-0 text-muted">{label}</span><span className="flex-1 min-w-0 break-words">{children}</span></div>
}
