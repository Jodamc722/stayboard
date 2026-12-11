'use client'
// OWNER CONTACTS (Jon, 2026-12-11: "have a owner contact page with all owner details please pull from guesty like
// vendor"). One row per Guesty owner, the same look as /vendors: who they are, their units, how to reach them.
// Open a row for the mailing address, the Guesty owner portal, onboarding (LLC, fee, live date, agreement, W-9
// and ACH as received or missing, never a number), the latest statement and the team's note.
//
// Guesty is the source: a wrong name, email or phone is fixed in Guesty, then "Pull owners now". The rules are
// lib/owner-contacts; the data is /api/owners/contacts.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, Mail, Phone, RefreshCw, Search, UserRound } from 'lucide-react'
import { LeanHead, Tag, LeanSection, LeanList, LeanRow, LeanEmpty, IconBtn, LeanPick } from '@/components/lean'
import { filterCards, searchCards, type OCBoard, type OCCard, type OCFilter } from '@/lib/owner-contacts'

type Payload = OCBoard & { ok: boolean; canEdit: boolean; error?: string }
const input = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink placeholder:text-muted/70 focus:outline-none focus:border-ink/40'
const btn = 'inline-flex items-center gap-1 rounded-lg bg-ink text-white px-2.5 py-1.5 text-[12px] font-bold hover:opacity-90 disabled:opacity-50'
const ghost = 'inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink/40 disabled:opacity-50'
const dial = (p: string) => { const d = String(p || '').replace(/\D/g, ''); return d.length === 11 && d[0] === '1' ? d.slice(1) : d.length === 10 ? d : '' }
const when = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '' }
const day = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }) : '' }
const usd = (n: number | null) => n == null ? '' : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const copy = (t: string) => { try { void navigator.clipboard.writeText(t) } catch { /* nothing to do */ } }

export function OwnerContacts() {
  const [data, setData] = useState<Payload | null>(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [f, setF] = useState<OCFilter>('active')
  const [openId, setOpenId] = useState('')
  const [pulling, setPulling] = useState('')
  const load = useCallback(async () => {
    const r = await fetch('/api/owners/contacts', { cache: 'no-store' }).then(x => x.json()).catch(() => null)
    if (!r || !r.ok) { setErr(r?.error || r?.message || 'Owners did not load.'); return }
    setErr(''); setData(r)
  }, [])
  useEffect(() => { void load() }, [load])

  const pull = async () => {
    setPulling('Pulling owners from Guesty…')
    const r = await fetch('/api/owners/contacts/pull', { method: 'POST' }).then(x => x.json()).catch(() => null)
    setPulling(!r ? 'That did not work. Try again.' : r.cooldown ? `Pulled a moment ago. Try again in ${r.wait}s.` : r.ok ? `Pulled ${r.owners} owners.` : (r.error || r.message || 'That did not work.'))
    if (r?.ok && !r.cooldown) await load()
  }

  const cards = data?.owners || []
  const shown = useMemo(() => searchCards(filterCards(cards, f), q), [cards, f, q])
  const counts = useMemo(() => ({
    inactive: cards.filter(c => !c.active).length, paperwork: filterCards(cards, 'paperwork').length,
    nounits: filterCards(cards, 'nounits').length, mismatch: filterCards(cards, 'mismatch').length,
  }), [cards])

  return (
    <div>
      <LeanHead title="Owner contacts" icon={<UserRound size={20} className="text-brand-600" />}
        sub={data ? `${cards.length} owners from Guesty${data.syncedAt ? ' · synced ' + when(data.syncedAt) : ''}` : 'Every owner, from Guesty'}>
        {data?.canEdit ? <button className={ghost} onClick={pull} disabled={pulling === 'Pulling owners from Guesty…'} title="Read the owners from Guesty again now (it also runs twice a day)"><RefreshCw size={13} /> Pull owners now</button> : null}
      </LeanHead>
      {pulling ? <p className="mb-2 px-1 text-[12px] text-muted">{pulling}</p> : null}
      {err ? <p className="mb-2 px-1 text-[12.5px] text-rose-700">{err}</p> : null}

      <div className="mb-3 flex items-center gap-2 flex-wrap">
        <label className="relative flex-1 min-w-[14rem] max-w-md">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="A name, LLC, email, unit or building…" aria-label="Search owners" className={input + ' pl-8'} />
        </label>
        <LeanPick<OCFilter> size="sm" title="Which owners" value={f} onPick={setF}
          options={([{ v: 'active', label: 'Active' }, { v: 'all', label: 'Everyone' }] as { v: OCFilter; label: string; title?: string }[])
            .concat(counts.inactive ? [{ v: 'inactive', label: `Inactive (${counts.inactive})` }] : [])
            .concat(counts.paperwork ? [{ v: 'paperwork', label: `W-9 or ACH missing (${counts.paperwork})`, title: 'Onboarding has not received the W-9 or the ACH' }] : [])
            .concat(counts.nounits ? [{ v: 'nounits', label: `No units (${counts.nounits})`, title: 'No listing linked to this owner in Guesty' }] : [])
            .concat(counts.mismatch ? [{ v: 'mismatch', label: `Name differs (${counts.mismatch})`, title: 'Onboarding has this owner under a different name' }] : [])} />
      </div>

      {data && data.noOwner.length > 0 && !q ? (
        <LeanSection title="Units with no owner in Guesty" n={data.noOwner.length} tone="rose">
          <div className="flex flex-wrap gap-1.5 px-1 pb-1">
            {data.noOwner.map(u => <a key={u.id} href={'/listings/' + u.id} className="rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[11.5px] font-semibold text-rose-800 hover:border-rose-400">{u.name}</a>)}
          </div>
          <p className="px-1 text-[11.5px] text-muted">Active listings that no owner has. Link the owner in Guesty, then Pull owners now.</p>
        </LeanSection>
      ) : null}
      {data && data.notInGuesty.length > 0 && !q ? (
        <LeanSection title="Onboarding, not in Guesty yet" n={data.notInGuesty.length}>
          <LeanList>
            {data.notInGuesty.map(o => (
              <LeanRow key={o.code} name={o.name} meta={[o.stage, o.units.join(', ')].filter(Boolean).join(' · ') || undefined}
                actions={<a className="text-[12px] font-semibold text-brand-700 hover:underline" href={'/owner-onboarding/' + o.code}>Onboarding</a>} />
            ))}
          </LeanList>
        </LeanSection>
      ) : null}

      <LeanSection title={q || f !== 'active' ? 'Matches' : 'Owners'} n={shown.length}>
        {!data ? <LeanEmpty>{err ? 'Nothing to show.' : 'Loading owners…'}</LeanEmpty>
          : !shown.length ? <LeanEmpty>No owner fits that.</LeanEmpty> : (
            <LeanList>
              {shown.map(c => <OwnerRow key={c.id} c={c} open={openId === c.id} onToggle={() => setOpenId(k => k === c.id ? '' : c.id)} canEdit={!!data.canEdit} onSaved={load} />)}
            </LeanList>
          )}
      </LeanSection>
      <p className="px-1 text-[11.5px] text-muted">From Guesty, refreshed twice a day. Fix a name, email or phone in Guesty, then Pull owners now. W-9 and ACH show only whether onboarding has them, never the numbers.</p>
    </div>
  )
}

function OwnerRow({ c, open, onToggle, canEdit, onSaved }: { c: OCCard; open: boolean; onToggle: () => void; canEdit: boolean; onSaved: () => void }) {
  const tel = dial(c.phone)
  const units = c.units.map(u => u.name).join(', ')
  return (
    <LeanRow name={c.name || 'Owner'} meta={[c.entity, units || 'No units', c.phone].filter(Boolean).join(' · ')}
      open={open} onToggle={onToggle}
      tags={<>
        {!c.active ? <Tag title="Inactive in Guesty">Inactive</Tag> : null}
        {c.mismatch ? <Tag tone="amber" title={'Onboarding has this owner as ' + c.mismatch}>Name differs</Tag> : null}
        {c.w9 === 'missing' || c.ach === 'missing' ? <Tag tone="rose" title="Onboarding has not received the W-9 or the ACH">Paperwork</Tag> : null}
        {!c.units.length ? <Tag tone="amber" title="No listing linked in Guesty">No units</Tag> : null}
        {c.onboarding.some(o => !o.archived) ? <Tag tone="sky" title="An owner onboarding record matches">Onboarding</Tag> : null}
      </>}
      actions={<>
        {tel ? <IconBtn title={'Call ' + c.phone} href={'tel:+1' + tel}><Phone size={14} /></IconBtn> : null}
        {c.email ? <IconBtn title={'Email ' + c.email} href={'mailto:' + c.email}><Mail size={14} /></IconBtn> : null}
      </>}>
      <div className="grid gap-x-6 gap-y-1 text-[12.5px] text-ink/85 sm:grid-cols-2">
        <Line label="Email" value={c.email} copyable />
        <Line label="Phone" value={c.phone} copyable />
        <Line label="Mailing address" value={c.addressLine} copyable />
        <Line label="Owner portal" value={c.portal.loggedIn ? 'Signed in' + (c.portal.lastAt ? ', last ' + day(c.portal.lastAt) : '') : 'Never signed in'} />
        {c.mismatch ? <Line label="Onboarding name" value={c.mismatch + ' (Guesty says ' + c.name + ')'} /> : null}
        {c.entity ? <Line label="LLC" value={c.entity} /> : null}
        {c.fee != null ? <Line label="Management fee" value={c.fee + '%'} /> : null}
        {c.liveDate ? <Line label="Live date" value={day(c.liveDate + 'T12:00:00Z')} /> : null}
        {c.agreement ? <Line label="Agreement" value={c.agreement === 'on file' ? 'On file' : 'Missing'} /> : null}
        {c.w9 ? <Line label="W-9" value={c.w9 === 'received' ? 'Received' : 'Missing'} /> : null}
        {c.ach ? <Line label="ACH" value={c.ach === 'received' ? 'Received' : 'Missing'} /> : null}
        {c.statement ? <p><span className="text-muted">Last statement:</span> <a className="text-brand-700 hover:underline" href="/owner-audit">{[c.statement.month, c.statement.status.toLowerCase().replace(/_/g, ' '), c.statement.due != null ? usd(c.statement.due) + ' due' : ''].filter(Boolean).join(' · ')}</a></p> : null}
        {c.createdAt ? <Line label="In Guesty since" value={day(c.createdAt)} /> : null}
      </div>
      {c.units.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {c.units.map(u => <a key={u.id} href={'/listings/' + u.id} title={u.building || undefined} className={`rounded-md border px-1.5 py-0.5 text-[11.5px] font-semibold hover:border-ink/40 ${u.active ? 'border-line bg-white text-ink' : 'border-line bg-slate-50 text-muted'}`}>{u.name}</a>)}
        </div>
      ) : null}
      {c.onboarding.length ? (
        <div className="mt-2 flex flex-wrap gap-3 text-[12px]">
          {c.onboarding.map(o => <a key={o.code} className="font-semibold text-brand-700 hover:underline" href={'/owner-onboarding/' + o.code}>Onboarding: {o.archived ? 'archived' : o.stage}</a>)}
        </div>
      ) : null}
      <OwnerNote c={c} canEdit={canEdit} onSaved={onSaved} />
    </LeanRow>
  )
}

function Line({ label, value, copyable }: { label: string; value: string; copyable?: boolean }) {
  if (!value) return null
  return (
    <p className="flex items-center gap-1 min-w-0">
      <span className="text-muted shrink-0">{label}:</span> <span className="select-all break-words min-w-0">{value}</span>
      {copyable ? <button type="button" className="shrink-0 text-muted hover:text-ink" title={'Copy ' + label.toLowerCase()} aria-label={'Copy ' + label.toLowerCase()} onClick={() => copy(value)}><Copy size={12} /></button> : null}
    </p>
  )
}

function OwnerNote({ c, canEdit, onSaved }: { c: OCCard; canEdit: boolean; onSaved: () => void }) {
  const [text, setText] = useState(c.note?.note || '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const by = c.note?.updated_by ? c.note.updated_by.split('@')[0] : ''
  if (!canEdit) return c.note?.note ? <p className="mt-3 whitespace-pre-wrap text-[12.5px] text-ink/85"><span className="text-muted">Team note:</span> {c.note.note}</p> : null
  const save = async () => {
    setBusy(true); setMsg('')
    const r = await fetch('/api/owners/contacts/note', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ownerId: c.id, note: text }) }).then(x => x.json()).catch(() => null)
    setBusy(false)
    if (!r?.ok) { setMsg(r?.error || 'That did not save.'); return }
    setMsg('Saved.'); onSaved()
  }
  return (
    <div className="mt-3 space-y-1.5">
      <textarea className={input} rows={2} value={text} onChange={e => setText(e.target.value)} placeholder="Team note: how they like to be reached, who to copy, anything to know (Lighthouse only, not Guesty)" aria-label="Team note" />
      <div className="flex items-center gap-2">
        <button className={btn} disabled={busy || text === (c.note?.note || '')} onClick={save}>{busy ? 'Saving…' : 'Save note'}</button>
        {msg ? <span className="text-[12px] text-muted">{msg}</span> : c.note?.updated_at ? <span className="text-[11.5px] text-muted">Last changed {when(c.note.updated_at)}{by ? ' by ' + by : ''}</span> : null}
      </div>
    </div>
  )
}
