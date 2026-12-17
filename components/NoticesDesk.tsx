'use client'
// TRAINING → NOTICES: THE NOTIFICATIONS HUB, MANAGER SIDE (Jon, 2026-12-17: "if we need to retrain on walk-ins, I can
// push to everybody and it'll send them an email and let them know in their notifications. They need to complete
// the training.") Write it once in English and Spanish, pick who (role, market, agency), link the lessons they must
// redo, PREVIEW who it reaches and what blocks it, then send. Below: every notice with reached / emailed / read / done
// and who is still open. Text can be fixed in place; nobody is emailed twice. Server: app/api/training/notices.
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Send, Eye, Pencil, Archive, Bell, Check, X } from 'lucide-react'
import { LeanList, LeanRow, LeanEmpty, Tag, IconBtn } from '@/components/lean'
import { ROLES } from '@/lib/team-roles'

type Item = { id: string; status: string; title: { en: string; es: string | null } }
type Row = { id: string; title: string; titleEs: string | null; body: string; bodyEs: string | null; at: string; by: string | null; dueOn: string | null; items: { id: string; title: string }[]; people: number; emailed: number; read: number; done: number; open: { name: string; read: boolean; done: boolean; email: string | null }[] }
type Preview = { people: { key: string; name: string; role: string | null; market: string | null; email: boolean }[]; problems: string[]; noEmail: string[] }

const MARKETS = ['Miami', 'Broward', 'North']
const FIELD_ROLES = ROLES.filter(r => r.pickable)
const input = 'w-full rounded-xl border border-line bg-white px-3 py-2 text-[13.5px] text-ink placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-brand-200'
const btn = (tone: 'ink' | 'ghost' = 'ink') => `inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-semibold disabled:opacity-50 ${tone === 'ink' ? 'bg-brand-600 text-white hover:opacity-90' : 'border border-line bg-white text-ink hover:bg-app'}`
const chip = (on: boolean) => `rounded-full px-3 py-1.5 text-[12.5px] font-semibold border ${on ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-line text-ink/80 hover:bg-app'}`
const Label = ({ children }: { children: React.ReactNode }) => <div className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-1">{children}</div>
const when = (s: string) => new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })

const EMPTY = { title: '', body: '', titleEs: '', bodyEs: '', roles: [] as string[], markets: [] as string[], agency: false, everyone: false, itemIds: [] as string[], dueOn: '' }

export function NoticesDesk({ items, say }: { items: Item[]; say: (m: string) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [migrated, setMigrated] = useState(true)
  const [f, setF] = useState(EMPTY)
  const [pv, setPv] = useState<Preview | null>(null)
  const [busy, setBusy] = useState<'' | 'preview' | 'send' | 'edit'>('')
  const [editing, setEditing] = useState<Row | null>(null)
  const set = <K extends keyof typeof EMPTY>(k: K, v: (typeof EMPTY)[K]) => { setF(x => ({ ...x, [k]: v })); setPv(null) }
  const toggle = (k: 'roles' | 'markets' | 'itemIds', v: string) => set(k, f[k].indexOf(v) >= 0 ? f[k].filter(x => x !== v) : [...f[k], v])

  const load = useCallback(async () => {
    const r = await fetch('/api/training/notices', { cache: 'no-store' }).then(r => r.json()).catch(() => null)
    if (r?.ok) { setRows(r.notices); setMigrated(r.migrated !== false) } else setRows([])
  }, [])
  useEffect(() => { load() }, [load])

  const notice = () => ({ title: f.title, body: f.body, titleEs: f.titleEs || null, bodyEs: f.bodyEs || null, itemIds: f.itemIds, dueOn: f.dueOn || null, audience: { roles: f.roles, markets: f.markets, agency: f.agency, everyone: f.everyone } })
  const post = (body: any) => fetch('/api/training/notices', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
  const preview = async () => {
    setBusy('preview')
    try { const r = await post({ action: 'preview', notice: notice() }); if (r.ok) setPv(r); else say(r.error || 'Could not check it.') } finally { setBusy('') }
  }
  const send = async () => {
    if (!pv || pv.problems.length) return
    if (!window.confirm(`Send to ${pv.people.length} ${pv.people.length === 1 ? 'person' : 'people'}? They get an email and it shows on their page.`)) return
    setBusy('send')
    try {
      const r = await post({ action: 'push', notice: notice() })
      if (!r.ok) { say(r.error || 'Not sent.'); return }
      say(`Sent to ${r.people}. ${r.emailed} emailed${r.noEmail?.length ? `, ${r.noEmail.length} see it on their page only` : ''}.`)
      setF(EMPTY); setPv(null); load()
    } finally { setBusy('') }
  }
  const saveEdit = async () => {
    if (!editing) return
    setBusy('edit')
    try {
      const r = await post({ action: 'edit', id: editing.id, patch: { title: editing.title, body: editing.body, titleEs: editing.titleEs, bodyEs: editing.bodyEs } })
      if (!r.ok) { say(r.error || 'Not saved.'); return }
      say('Fixed. Nobody was emailed again.'); setEditing(null); load()
    } finally { setBusy('') }
  }
  const archive = async (id: string) => {
    if (!window.confirm('Take this notice off everyone’s page?')) return
    const r = await post({ action: 'archive', id }); if (r.ok) load(); else say(r.error || 'Could not archive it.')
  }

  const live = items.filter(i => i.status === 'active')
  return (
    <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="rounded-2xl border border-line bg-white p-4">
        <h2 className="text-[18px] text-ink" style={{ fontFamily: 'var(--font-display)', fontWeight: 400 }}>New notice</h2>
        <p className="text-[12.5px] text-muted mt-0.5">Goes to their email and their portal. Linked lessons open again and must be finished, quiz passed.</p>
        {!migrated ? <p className="mt-3 rounded-xl bg-[#F3EADB] px-3 py-2 text-[12.5px] text-ink">Notices need migration 244 in Supabase before anything can be sent.</p> : null}
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div><Label>Title · English</Label><input className={input} value={f.title} onChange={e => set('title', e.target.value)} placeholder="Walk-in retraining" maxLength={160} /></div>
          <div><Label>Título · Español</Label><input className={input} value={f.titleEs} onChange={e => set('titleEs', e.target.value)} placeholder="Repaso de walk-ins" maxLength={160} /></div>
          <div><Label>Message · English</Label><textarea className={input + ' min-h-[88px]'} value={f.body} onChange={e => set('body', e.target.value)} /></div>
          <div><Label>Mensaje · Español</Label><textarea className={input + ' min-h-[88px]'} value={f.bodyEs} onChange={e => set('bodyEs', e.target.value)} /></div>
        </div>
        <div className="mt-3"><Label>Who</Label>
          <div className="flex flex-wrap gap-1.5">{FIELD_ROLES.map(r => <button key={r.key} type="button" className={chip(f.roles.indexOf(r.key) >= 0)} onClick={() => toggle('roles', r.key)}>{r.label.en}</button>)}</div>
          <div className="flex flex-wrap gap-1.5 mt-1.5">{MARKETS.map(m => <button key={m} type="button" className={chip(f.markets.indexOf(m) >= 0)} onClick={() => toggle('markets', m)}>{m}</button>)}
            <label className="inline-flex items-center gap-1.5 text-[12.5px] text-ink/80 ml-1"><input type="checkbox" checked={f.agency} onChange={e => set('agency', e.target.checked)} />Include agency staff</label>
          </div>
          <label className="mt-1.5 inline-flex items-center gap-1.5 text-[12.5px] text-ink/80"><input type="checkbox" checked={f.everyone} onChange={e => set('everyone', e.target.checked)} />Everyone (all roles, all markets)</label>
          <p className="text-[11.5px] text-muted mt-1">Pick roles and markets, or tick everyone. A blank pick reaches nobody.</p>
        </div>
        <div className="mt-3"><Label>Lessons they must finish</Label>
          <select className={input} value="" onChange={e => { if (e.target.value) toggle('itemIds', e.target.value) }}>
            <option value="">Add a lesson…</option>
            {live.filter(i => f.itemIds.indexOf(i.id) < 0).map(i => <option key={i.id} value={i.id}>{i.title.en}{i.title.es ? '' : ' (no Spanish yet)'}</option>)}
          </select>
          {f.itemIds.length ? <div className="flex flex-wrap gap-1.5 mt-1.5">{f.itemIds.map(id => <span key={id} className="inline-flex items-center gap-1 rounded-full bg-brand-50 text-brand-600 px-2.5 py-1 text-[12px] font-semibold">{items.find(i => i.id === id)?.title.en || id}<button type="button" aria-label="Remove" onClick={() => toggle('itemIds', id)}><X size={13} /></button></span>)}</div> : null}
          {f.itemIds.length ? <div className="mt-2 max-w-[200px]"><Label>Finish by (blank = in 3 days)</Label><input type="date" className={input} value={f.dueOn} onChange={e => set('dueOn', e.target.value)} /></div> : null}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className={btn('ghost')} onClick={preview} disabled={!!busy || !f.title.trim()}>{busy === 'preview' ? <Loader2 size={14} className="animate-spin" /> : <Eye size={14} />}Check who it reaches</button>
          <button type="button" className={btn()} onClick={send} disabled={!!busy || !pv || pv.problems.length > 0 || !migrated}>{busy === 'send' ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}Send{pv && !pv.problems.length ? ` to ${pv.people.length}` : ''}</button>
        </div>
        {pv ? (
          <div className="mt-3 rounded-xl border border-line bg-app px-3 py-2.5 text-[12.5px]">
            {pv.problems.length ? <ul className="space-y-0.5 text-[#B42318]">{pv.problems.map(p => <li key={p}>• {p}</li>)}</ul> : <p className="font-semibold text-ink">Ready. {pv.people.length} {pv.people.length === 1 ? 'person' : 'people'}.</p>}
            {pv.people.length ? <p className="mt-1 text-muted">{pv.people.map(p => p.name).join(', ')}</p> : null}
            {pv.noEmail.length ? <p className="mt-1 text-muted">No email (not invited or none on file), portal only: {pv.noEmail.join(', ')}</p> : null}
          </div>
        ) : null}
      </section>

      <section>
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-2 px-1">Sent</h2>
        {rows == null ? <div className="py-8 text-center text-muted"><Loader2 size={18} className="animate-spin inline" /></div> : !rows.length ? <LeanEmpty>No notices yet.</LeanEmpty> : (
          <LeanList>
            {rows.map(r => (
              <LeanRow key={r.id} lead={<Bell size={16} className="text-brand-600" />} name={r.title}
                meta={`${when(r.at)}${r.by ? ` · ${r.by}` : ''}${r.dueOn ? ` · due ${new Date(r.dueOn + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}` : ''}`}
                tags={<><Tag tone="slate">{r.people} reached</Tag><Tag tone="slate">{r.emailed} emailed</Tag><Tag tone="slate">{r.read} read</Tag><Tag tone={r.done === r.people ? 'emerald' : 'brand'}>{r.done}/{r.people} done</Tag></>}
                actions={<><IconBtn title="Fix the words" onClick={() => setEditing(r)}><Pencil size={14} /></IconBtn><IconBtn title="Archive" onClick={() => archive(r.id)}><Archive size={14} /></IconBtn></>}>
                <div className="text-[12.5px] text-ink/80 space-y-1.5">
                  {r.body ? <p>{r.body}</p> : null}
                  {r.items.length ? <p className="text-muted">Lessons: {r.items.map(i => i.title).join(', ')}</p> : null}
                  {r.open.length ? <div><div className="font-semibold text-ink">Still open ({r.open.length})</div><ul className="mt-0.5 grid sm:grid-cols-2 gap-x-3">{r.open.map(p => <li key={p.name} className="flex items-center gap-1.5">{p.read ? <Check size={12} className="text-muted" /> : <span className="w-3" />}{p.name}{p.email ? <span className="text-muted">· {p.email}</span> : null}</li>)}</ul></div> : <p className="text-emerald-700">Everyone is done.</p>}
                </div>
              </LeanRow>
            ))}
          </LeanList>
        )}
      </section>

      {editing ? (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4" onClick={() => setEditing(null)}>
          <div className="w-full max-w-lg rounded-2xl bg-white p-4" onClick={e => e.stopPropagation()}>
            <h3 className="text-[15px] font-semibold text-ink">Fix the words</h3>
            <p className="text-[12px] text-muted">Changes what everyone sees. Nobody is emailed again.</p>
            <div className="mt-3 grid gap-2">
              <input className={input} value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} />
              <textarea className={input + ' min-h-[70px]'} value={editing.body} onChange={e => setEditing({ ...editing, body: e.target.value })} />
              <input className={input} value={editing.titleEs || ''} onChange={e => setEditing({ ...editing, titleEs: e.target.value })} placeholder="Título" />
              <textarea className={input + ' min-h-[70px]'} value={editing.bodyEs || ''} onChange={e => setEditing({ ...editing, bodyEs: e.target.value })} placeholder="Mensaje" />
            </div>
            <div className="mt-3 flex justify-end gap-2"><button type="button" className={btn('ghost')} onClick={() => setEditing(null)}>Cancel</button><button type="button" className={btn()} onClick={saveEdit} disabled={busy === 'edit'}>Save</button></div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
