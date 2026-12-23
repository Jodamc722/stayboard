'use client'
// BANK DETAILS IN THE VAULT (Jon, 2026-12-22) — the form that seals them, the panel that shows them once
// opened, and the box where a person chooses their own PIN. The rules are in lib/vault-rules; the server
// checks every one of them again.
//
// What is typed lives in this component's memory until it is sent, and what is opened lives in the
// board's memory until its timer hides it. Neither goes to the URL, to storage or to a log.
import { useEffect, useState } from 'react'
import { Check, Copy, EyeOff, Landmark, Loader2, Lock } from 'lucide-react'
import { BANK, BANK_FIELDS, cleanBank, bankTouched, looksLikeAccountNumber, pinProblem, readBank, PIN_MIN, type BankDetails } from '@/lib/vault-rules'

export type VaultPerson = { email: string; name: string; page: boolean }
export const personLabel = (p: { email: string; name?: string }) => p.name ? p.name + ' · ' + p.email : p.email

const inp = 'w-full rounded-lg border border-line bg-white px-2.5 py-2 sm:py-1.5 text-[16px] sm:text-[13px] text-ink outline-none focus:border-brand-400'
const lbl = 'block text-[11px] uppercase tracking-wider text-muted font-semibold mb-1'
const primary = 'inline-flex items-center gap-1.5 rounded-lg bg-brand-600 text-white px-3 py-2 sm:py-1.5 text-[13px] font-semibold hover:bg-brand-700 disabled:opacity-40'
const quiet = 'text-[13px] font-semibold px-3 py-2 sm:py-1.5 rounded-lg border border-line text-muted hover:text-ink'

/** The people an item can be shared with. null while loading, [] when it could not be read. */
export function useVaultPeople(on: boolean): VaultPerson[] | null {
  const [people, setPeople] = useState<VaultPerson[] | null>(null)
  useEffect(() => {
    if (!on) return
    let live = true
    fetch('/api/vault/grants?people=1', { cache: 'no-store' }).then(r => r.json())
      .then(j => { if (live) setPeople(j.ok ? j.people || [] : []) }).catch(() => { if (live) setPeople([]) })
    return () => { live = false }
  }, [on])
  return people
}

/** What the sharer needs to hear after a share, in one sentence. */
export function sharedMessage(j: { person?: VaultPerson; door?: { on: boolean; hasPin: boolean } }): string {
  const who = j.person?.name || j.person?.email || 'They'
  if (j.door && !j.door.on) return 'Shared with ' + who + ', but they do not have vault access yet. The owner lets them in under People.'
  if (j.person && !j.person.page) return 'Shared with ' + who + ', but their role does not show the Vault page. Turn Vault on for them in Users & admin.'
  if (j.door && !j.door.hasPin) return 'Shared with ' + who + '. The first time they open the Vault page, it asks them to choose a password.'
  return 'Shared with ' + who + '. They open it with their own password.'
}

export function BankForm({ editing, onDone, onCancel }: {
  editing: { id: string; title: string } | null
  onDone: (msg: string) => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(editing?.title || '')
  const [bank, setBank] = useState<BankDetails>({})
  const [who, setWho] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const people = useVaultPeople(!editing)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setErr('')
    if (!title.trim()) { setErr('Give it a name.'); return }
    if (looksLikeAccountNumber(title)) { setErr('Keep numbers out of the name: it shows on the list.'); return }
    if (!editing || bankTouched(bank)) { const c = cleanBank(bank); if (!c.ok) { setErr(c.error); return } }
    setBusy(true)
    try {
      const body = editing ? { id: editing.id, title: title.trim(), ...(bankTouched(bank) ? { bank } : {}) } : { category: BANK, title: title.trim(), bank }
      const j = await fetch('/api/vault', { method: editing ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(body) }).then(r => r.json())
      if (!j.ok) throw new Error(j.error || 'Could not save.')
      setBank({})
      if (editing) { onDone('Saved.'); return }
      if (!who) { onDone('Stored. Only you can open it until you share it.'); return }
      const s = await fetch('/api/vault/grants', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: j.item.id, email: who }) }).then(r => r.json()).catch(() => ({}))
      onDone(s.ok ? 'Stored. ' + sharedMessage(s) : 'Stored, but not shared: ' + (s.error || 'that did not go through') + ' Open its menu and choose Who can open it.')
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={save} autoComplete="off" className="rounded-2xl border border-line bg-white p-4 space-y-3">
      <div>
        <div className="text-[13.5px] font-bold text-ink flex items-center gap-1.5"><Landmark size={15} /> {editing ? 'Change bank details' : 'Add bank details'}</div>
        <p className="text-[12px] text-muted mt-0.5">{editing
          ? 'Leave the details blank to keep what is stored. If you fill any in, they replace everything stored.'
          : 'Everything except the name is encrypted before it is stored, and only the people you pick can open it.'}</p>
      </div>
      <label className="block">
        <span className={lbl}>Name on the list *</span>
        <input value={title} onChange={e => setTitle(e.target.value)} className={inp} placeholder="e.g. Operating account" maxLength={160} />
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {BANK_FIELDS.map(f => (
          <label key={f.id} className={'block ' + (f.long ? 'sm:col-span-3' : '')}>
            <span className={lbl}>{f.label}</span>
            {f.long
              ? <textarea rows={2} value={bank[f.id] || ''} onChange={e => setBank(b => ({ ...b, [f.id]: e.target.value }))} className={inp + ' font-sans'} placeholder={f.placeholder} />
              : <input type={!show && (f.id === 'routing' || f.id === 'account' || f.id === 'swift') ? 'password' : 'text'} autoComplete="new-password" data-1p-ignore data-lpignore="true" spellCheck={false}
                  inputMode={f.digits ? 'numeric' : undefined} value={bank[f.id] || ''} onChange={e => setBank(b => ({ ...b, [f.id]: e.target.value }))} className={inp} placeholder={f.placeholder} />}
          </label>
        ))}
      </div>
      <label className="inline-flex items-center gap-1.5 text-[12px] text-muted cursor-pointer"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} /> Show the numbers while I type</label>
      {!editing && (
        <label className="block sm:max-w-sm">
          <span className={lbl}>Share with</span>
          <select value={who} onChange={e => setWho(e.target.value)} className={inp}>
            <option value="">{people === null ? 'Loading the team…' : 'Nobody yet, just me'}</option>
            {(people || []).map(p => <option key={p.email} value={p.email}>{personLabel(p)}</option>)}
          </select>
        </label>
      )}
      {err && <div role="alert" className="text-[12.5px] text-rose-700">{err}</div>}
      <div className="flex items-center gap-2">
        <button type="submit" disabled={busy} className={primary}>{busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} {editing ? 'Save changes' : who ? 'Store and share' : 'Store it'}</button>
        <button type="button" onClick={onCancel} className={quiet}>Cancel</button>
      </div>
    </form>
  )
}

/** Opened bank details: one line per field, each with its own Copy, logged like any other. */
export function BankReveal({ plain, onHide, onCopy }: { plain: string; onHide: () => void; onCopy: () => Promise<unknown> }) {
  const [copied, setCopied] = useState('')
  const v = readBank(plain)
  const copy = async (id: string, s: string) => { try { await onCopy(); await navigator.clipboard.writeText(s); setCopied(id); setTimeout(() => setCopied(''), 1500) } catch { /* no clipboard */ } }
  return (
    <div className="px-3 sm:px-4 pb-3">
      <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 space-y-1.5">
        {BANK_FIELDS.filter(f => v[f.id]).map(f => (
          <div key={f.id} className="flex items-start gap-2 text-[13px]">
            <span className="w-28 shrink-0 text-[11.5px] text-emerald-900/70 pt-0.5">{f.label}</span>
            <span className={'min-w-0 flex-1 break-words whitespace-pre-wrap text-emerald-950 font-semibold ' + (f.long ? '' : 'font-mono')}>{v[f.id]}</span>
            <button type="button" onClick={() => copy(f.id, v[f.id] || '')} aria-label={'Copy ' + f.label} className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 h-8 text-[12px] font-semibold text-emerald-900">
              {copied === f.id ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}
            </button>
          </div>
        ))}
        <button type="button" onClick={onHide} className="inline-flex items-center gap-1 text-[12px] font-semibold text-emerald-900 pt-1"><EyeOff size={12} /> Hide now (hides itself in a minute and a half, or when you leave this page)</button>
      </div>
    </div>
  )
}

/** Choose or change your own PIN. `needsCurrent` is the label of what is asked first, or null for a first PIN. */
export function PinSetup({ needsCurrent, onDone, onCancel }: { needsCurrent: 'password' | 'vault code' | null; onDone: (pin: string) => void; onCancel?: () => void }) {
  const [current, setCurrent] = useState('')
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function save(e: React.FormEvent) {
    e.preventDefault()
    const p = pinProblem(pin)
    if (p) { setErr(p); return }
    if (pin !== again) { setErr('The two passwords do not match.'); return }
    setBusy(true); setErr('')
    try {
      const j = await fetch('/api/vault/pin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ pin, current: current || undefined }) }).then(r => r.json())
      if (!j.ok) throw new Error(j.error || 'Could not save the password.')
      onDone(pin.trim())
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setBusy(false) }
  }
  const box = inp + ' sm:w-44'
  return (
    <form onSubmit={save} className="rounded-2xl border border-brand-200 bg-brand-50/40 p-4 space-y-3">
      <div>
        <div className="text-[13.5px] font-bold text-ink flex items-center gap-1.5"><Lock size={14} /> {needsCurrent === 'password' ? 'Change your Vault password' : 'Choose your Vault password'}</div>
        <p className="text-[12px] text-muted mt-0.5">Letters, numbers and symbols all work. Use one you haven’t used or shared anywhere else.</p>
      </div>
      <div className="flex flex-wrap gap-3">
        {needsCurrent && <label className="block w-full sm:w-auto"><span className={lbl}>{needsCurrent === 'password' ? 'Current password' : 'Vault code'}</span><input type="password" autoComplete="off" value={current} onChange={e => setCurrent(e.target.value)} className={box} /></label>}
        <label className="block w-full sm:w-auto"><span className={lbl}>New password ({PIN_MIN} or more)</span><input type="password" autoComplete="new-password" value={pin} onChange={e => setPin(e.target.value)} className={box} /></label>
        <label className="block w-full sm:w-auto"><span className={lbl}>Same password again</span><input type="password" autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value)} className={box} /></label>
      </div>
      {err && <div role="alert" className="text-[12.5px] text-rose-700">{err}</div>}
      <div className="flex items-center gap-2">
        <button type="submit" disabled={busy || !pin || !again || (!!needsCurrent && !current)} className={primary}>{busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Save my password</button>
        {onCancel && <button type="button" onClick={onCancel} className={quiet}>Cancel</button>}
      </div>
    </form>
  )
}
