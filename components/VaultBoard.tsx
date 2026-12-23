'use client'
// THE VAULT (rebuilt 2026-12-23. Jon: "It just needs to be very simple and easy to access the login credentials and
// passwords" · "Once you log into the vault which is password protected it creates a log of whose access it and
// whatever they copy with the copy feature or open up").
//
//   1. One way in: your Vault password. Locked means nothing is on screen, not even the names.
//   2. One list, one search box. Every row has Copy for the username, and Show and Copy for the password.
//   3. Every Show and Copy asks the server, which writes the log line before it answers.
//   4. It locks itself after ten quiet minutes. A shown password hides after 45 seconds or when you leave the tab.
//
// What is shown lives in this component's memory only: never in the URL, in storage or in a log.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, ExternalLink, Eye, EyeOff, FileText, Loader2, Lock, MoreHorizontal, Plus, Search, StickyNote, Upload } from 'lucide-react'
import { LeanHead, LeanTabs, Tag } from '@/components/lean'
import { BankForm, BankReveal, PinSetup } from '@/components/VaultBank'
import { ActivityView, RecordsView } from '@/components/VaultRecords'
import { LogView, PeopleView, SharePanel } from '@/components/VaultAdmin'
import { VaultImport } from '@/components/VaultImport'
import { CopyButton, Note, TYPES, input, label, primary, quiet, small, typeLabel, type Group, type Login, type VaultCall } from '@/components/VaultBits'
import { BANK, BANK_ENTRY } from '@/lib/vault-rules'
import { PROPERTIES, propertyLabel } from '@/lib/vault-import'

type View = 'logins' | 'records' | 'log' | 'people'
type Info = { enabled: boolean; hasPin: boolean; level: 'view' | 'manage' | null; unlockSeconds: number }
type Board = { locked: boolean; items: Login[]; groups: Group[]; grants: { item_id: string; email: string }[]; me: string; isOwner: boolean; isAdmin: boolean; keyReady: boolean; codeSet: boolean; access: Info }
const SHOW_MS = 45_000

export function VaultBoard() {
  const [b, setB] = useState<Board | null>(null)
  const [fatal, setFatal] = useState('')
  const [view, setView] = useState<View>('logins')
  const [until, setUntil] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [msg, setMsg] = useState('')
  const seconds = useRef(600)

  /** Locked means gone: everything loaded is dropped from the page, not just covered. */
  const shut = useCallback(() => { setUntil(0); setView('logins'); setB(x => x && { ...x, locked: true, items: [], grants: [] }) }, [])

  const call = useCallback<VaultCall>(async (path, body, method) => {
    let r: Response
    try { r = await fetch(path, body === undefined && !method ? { cache: 'no-store' } : { method: method || 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }) }
    catch { throw new Error('No connection. Try again.') }
    const j = await r.json().catch(() => ({}))
    if (!r.ok || j.ok === false) { if (j.locked) shut(); throw new Error(j.error || (r.status === 413 ? 'That is too large to send.' : 'That did not work. Try again.')) }
    if (path.startsWith('/api/vault/reveal') || path.startsWith('/api/vault/file?') || path.includes('records?sign=')) setUntil(Date.now() + seconds.current * 1000)
    return j
  }, [shut])

  const load = useCallback(async () => {
    try {
      const j = await call('/api/vault')
      seconds.current = Number(j.access?.unlockSeconds) || 600
      setB({ locked: !!j.locked || !j.access?.enabled, items: j.items || [], groups: j.collections || [], grants: j.grants || [], me: j.me || '', isOwner: !!j.isOwner, isAdmin: !!j.isAdmin, keyReady: j.keyReady !== false, codeSet: j.codeSet !== false, access: j.access })
      if (!j.locked && j.access?.enabled) setUntil(u => u > Date.now() ? u : Date.now() + seconds.current * 1000)
    } catch (e: any) { setFatal(e.message) }
  }, [call])
  useEffect(() => { load() }, [load])

  const open = !!b && !b.locked
  useEffect(() => {
    if (!open) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [open])
  const left = Math.max(0, Math.ceil((until - now) / 1000))
  useEffect(() => { if (open && until && until <= now) shut() }, [open, until, now, shut])

  const lock = async () => { shut(); try { await fetch('/api/vault/unlock', { method: 'DELETE' }) } catch { /* the window runs out by itself */ } }

  if (!b) return (
    <div className="space-y-3">
      <LeanHead title="Vault" icon={<Lock size={20} className="text-muted" />} />
      {fatal ? <Note tone="bad">{fatal}</Note> : <div className="p-8 text-center text-[13px] text-muted"><Loader2 size={16} className="animate-spin inline mr-2" />Loading…</div>}
    </div>
  )
  if (!open) return <LockScreen b={b} onOpen={load} />

  const tabs = ([['logins', 'Logins'], ['records', 'Records'], ['log', 'Log'], ['people', 'People']] as [View, string][])
    .filter(([k]) => b.isAdmin || (k !== 'log' && k !== 'people')).map(([key, l]) => ({ key, label: l }))
  return (
    <div className="space-y-3">
      <LeanHead title="Vault" icon={<Lock size={20} className="text-muted" />}>
        <button type="button" onClick={lock} className={quiet} title="It also locks itself after ten quiet minutes"><Lock size={14} /> Lock{left > 0 && left <= 120 ? ' · ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') : ''}</button>
      </LeanHead>
      <LeanTabs tabs={tabs} value={view} onChange={v => { setMsg(''); setView(v) }} />
      {!b.keyReady && <Note tone="warn">Passwords cannot be saved until VAULT_KEY is set on the server.</Note>}
      {msg && <Note tone="good" onClose={() => setMsg('')}>{msg}</Note>}
      {view === 'logins' && <Logins b={b} call={call} reload={load} say={setMsg} />}
      {view === 'records' && <RecordsView call={call} />}
      {view === 'log' && b.isAdmin && <LogView call={call} activity={<ActivityView />} />}
      {view === 'people' && b.isAdmin && <PeopleView call={call} groups={b.groups} isOwner={b.isOwner} me={b.me} reload={load} />}
    </div>
  )
}

// ── The one way in ───────────────────────────────────────────────────────────────────────────────
function LockScreen({ b, onOpen }: { b: Board; onOpen: () => Promise<void> }) {
  const [pin, setPin] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [change, setChange] = useState(false)
  const code = b.isOwner && !b.access.hasPin          // the owner may still use the shared vault code
  const enter = async (value: string) => {
    setBusy(true); setErr('')
    try {
      const j = await fetch('/api/vault/unlock', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: value }) }).then(r => r.json())
      if (!j.ok) throw new Error(j.error || 'That did not work. Try again.')
      await onOpen()
    } catch (e: any) { setErr(String(e?.message || e)); setPin('') } finally { setBusy(false) }
  }
  const card = 'mx-auto mt-6 sm:mt-14 w-full max-w-sm rounded-2xl border border-line bg-white shadow-soft p-6'
  if (!b.access.enabled) return (
    <div className={card + ' text-center'}>
      <Lock size={26} className="mx-auto text-muted" />
      <h1 className="mt-3 text-[18px] font-bold text-ink">You don’t have access to the Vault</h1>
      <p className="mt-1 text-[13px] text-muted">Ask the owner to let you in. They pick which logins you can open.</p>
    </div>
  )
  if (change || (!b.access.hasPin && !(b.isOwner && b.codeSet))) return (
    <div className="mx-auto mt-6 sm:mt-14 w-full max-w-lg">
      {err && <div className="mb-3"><Note tone="bad">{err}</Note></div>}
      <PinSetup needsCurrent={b.access.hasPin ? 'password' : code && b.codeSet ? 'vault code' : null} onDone={p => { setChange(false); enter(p) }} onCancel={change ? () => setChange(false) : undefined} />
    </div>
  )
  return (
    <form className={card} onSubmit={e => { e.preventDefault(); if (pin.trim()) enter(pin.trim()) }}>
      <div className="text-center">
        <Lock size={26} className="mx-auto text-brand-600" />
        <h1 className="mt-3 text-[20px] font-bold text-ink">Vault</h1>
        <p className="mt-1 text-[13px] text-muted">{code ? 'Enter the vault code, or choose your own password below.' : 'Enter your Vault password to see the logins.'}</p>
      </div>
      <input type="password" autoFocus autoComplete="off" data-1p-ignore data-lpignore="true" aria-label={code ? 'Vault code' : 'Your Vault password'} value={pin} onChange={e => setPin(e.target.value)}
        className={input + ' mt-4 text-center !py-3'} placeholder={code ? 'Vault code' : 'Vault password'} />
      {err && <p role="alert" className="mt-2 text-[13px] text-rose-700 text-center">{err}</p>}
      <button type="submit" disabled={busy || !pin.trim()} className={primary + ' w-full mt-3'}>{busy ? <Loader2 size={14} className="animate-spin" /> : null} Open</button>
      <button type="button" onClick={() => setChange(true)} className="block mx-auto mt-3 text-[12.5px] font-semibold text-brand-700 hover:underline">{b.access.hasPin ? 'Change my password' : 'Choose my own password'}</button>
      {b.isOwner && b.codeSet && <a href="/users?tab=settings&panel=share" className="block mt-2 text-center text-[12.5px] text-muted hover:underline">Forgot the vault code? Set a new one in Settings</a>}
      <p className="mt-4 pt-3 border-t border-line text-[12px] text-muted text-center">Everything you open or copy is logged with your name.{!b.isOwner && b.access.hasPin ? ' Forgot your password? The owner can clear it.' : ''}</p>
    </form>
  )
}

// ── The list ─────────────────────────────────────────────────────────────────────────────────────
type Shown = Record<string, { password?: string; notes?: string }>
type Panel = { kind: 'edit' | 'share' | 'bank'; id: string } | { kind: 'new' | 'newbank' | 'import' } | null

function Logins({ b, call, reload, say }: { b: Board; call: VaultCall; reload: () => Promise<void>; say: (s: string) => void }) {
  const [q, setQ] = useState(''), [type, setType] = useState(''), [prop, setProp] = useState('')
  const [shown, setShown] = useState<Shown>({})
  const [panel, setPanel] = useState<Panel>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [oldOpen, setOldOpen] = useState(false)
  const [busy, setBusy] = useState(''), [err, setErr] = useState('')
  const timers = useRef<Record<string, any>>({})

  const hideAll = useCallback(() => { Object.values(timers.current).forEach(clearTimeout); timers.current = {}; setShown({}) }, [])
  useEffect(() => {
    const gone = () => { if (document.hidden) hideAll() }
    document.addEventListener('visibilitychange', gone)
    return () => { document.removeEventListener('visibilitychange', gone); hideAll() }
  }, [hideAll])

  const ask = useCallback((i: Login, action: 'open' | 'copy', field: 'password' | 'username' | 'notes') => call('/api/vault/reveal', { id: i.id, action, field }).then(j => String(j.value)), [call])
  const toggle = async (i: Login, field: 'password' | 'notes') => {
    const k = i.id + field, drop = () => setShown(s => ({ ...s, [i.id]: { ...s[i.id], [field]: undefined } }))
    clearTimeout(timers.current[k])
    if (shown[i.id]?.[field] !== undefined) { drop(); return }
    setBusy(k); setErr('')
    try {
      const value = await ask(i, 'open', field)
      setShown(s => ({ ...s, [i.id]: { ...s[i.id], [field]: value } }))
      timers.current[k] = setTimeout(drop, field === 'notes' || i.category === BANK ? SHOW_MS * 2 : SHOW_MS)
    } catch (e: any) { setErr(e.message) } finally { setBusy('') }
  }
  const openFile = async (i: Login) => { setErr(''); try { const j = await call('/api/vault/file?id=' + encodeURIComponent(i.id)); window.open(j.url, '_blank', 'noopener') } catch (e: any) { setErr(e.message) } }
  const remove = async (i: Login) => {
    if (!window.confirm('Delete "' + i.title + '"? It leaves the list. The log keeps a record of it.')) return
    try { await call('/api/vault?id=' + encodeURIComponent(i.id), undefined, 'DELETE'); await reload(); say('Deleted ' + i.title + '.') } catch (e: any) { setErr(e.message) }
  }
  const groupName = (id?: string | null) => id ? b.groups.find(g => g.id === id)?.name || 'A group' : ''
  const sharedWith = useMemo(() => { const m: Record<string, number> = {}; for (const g of b.grants) m[g.item_id] = (m[g.item_id] || 0) + 1; return m }, [b.grants])
  const whoText = (i: Login) => [groupName(i.collection_id), sharedWith[i.id] ? sharedWith[i.id] + (sharedWith[i.id] === 1 ? ' person' : ' people') : ''].filter(Boolean).join(' + ') || (i.owner_email === b.me.toLowerCase() ? 'Only you' : 'Only its owner')

  const props = useMemo(() => Array.from(new Set(b.items.map(i => i.property_id || '').filter(Boolean))).sort((x, y) => propertyLabel(x).localeCompare(propertyLabel(y))), [b.items])
  const matches = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return b.items.filter(i => {
      if (prop && i.property_id !== prop) return false
      if (!words.length) return true
      const hay = [i.title, i.username, i.url, propertyLabel(i.property_id), i.property_id, i.unit_no, typeLabel(i.category), i.doc_name, ...(i.tags || [])].join(' ').toLowerCase()
      return words.every(w => hay.includes(w))
    }).sort((x, y) => x.title.localeCompare(y.title, undefined, { numeric: true }))
  }, [b.items, q, prop])
  const known = new Set(TYPES.map(t => t.id))
  const sections = [...TYPES, { id: '', label: 'Other' }].map(t => ({ ...t, all: matches.filter(i => t.id ? i.category === t.id : !known.has(i.category)) })).filter(s => s.all.length)
  const filtering = !!(q.trim() || prop || type)
  const visible = type ? sections.filter(s => s.id === type) : sections
  const ids = Object.keys(picked).filter(k => picked[k])

  const move = async (group: string | null) => {
    setBusy('move'); setErr('')
    try {
      const j = await call('/api/vault/collections', { action: 'move', ids, collection_id: group })
      setPicked({}); setPicking(false); await reload()
      say(j.moved + (j.moved === 1 ? ' login' : ' logins') + (group ? ' can now be opened by ' + groupName(group) + '.' : ' can now be opened only by you.') + (j.refused?.length ? ' ' + j.refused.length + ' were left as they were.' : ''))
    } catch (e: any) { setErr(e.message) } finally { setBusy('') }
  }
  const done = async (m: string) => { setPanel(null); await reload(); say(m) }

  if (panel?.kind === 'import') return <VaultImport call={call} groups={b.groups} isOwner={b.isOwner} items={b.items} onClose={() => setPanel(null)} onDone={done} />

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative basis-full sm:basis-0 sm:grow min-w-[14rem]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input type="search" autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={'Search ' + b.items.length + ' logins'} aria-label="Search the vault" className={input + ' !pl-9 !py-2.5'} />
        </div>
        {props.length > 1 && (
          <select value={prop} onChange={e => setProp(e.target.value)} aria-label="Property" className={input + ' !w-auto max-w-[11rem]'}>
            <option value="">Every property</option>
            {props.map(p => <option key={p} value={p}>{propertyLabel(p)}</option>)}
          </select>
        )}
        <button type="button" onClick={() => { say(''); setPanel({ kind: 'new' }) }} className={primary}><Plus size={14} /> Add</button>
        {b.isAdmin && <button type="button" onClick={() => { say(''); setPanel({ kind: 'import' }) }} className={quiet}><Upload size={14} /> Load a file</button>}
        {b.items.some(i => i.level === 'manage') && b.groups.length > 0 && <button type="button" onClick={() => { setPicking(!picking); setPicked({}) }} className={quiet}>{picking ? 'Done' : 'Select'}</button>}
      </div>

      {sections.length > 1 && (
        <div className="flex gap-1.5 overflow-x-auto pb-1 -mb-1" role="group" aria-label="Type">
          {[{ id: '', label: 'All', n: matches.length }, ...sections.filter(s => s.id).map(s => ({ id: s.id, label: s.label, n: s.all.length }))].map(t => (
            <button key={t.id || 'all'} type="button" onClick={() => setType(t.id === type ? '' : t.id)} aria-pressed={type === t.id}
              className={'shrink-0 rounded-full border px-3 h-9 sm:h-7 text-[12px] font-semibold whitespace-nowrap ' + (type === t.id ? 'bg-brand-600 border-brand-600 text-white' : 'bg-white border-line text-muted hover:text-ink')}>{t.label} <span className="opacity-70 tabular-nums">{t.n}</span></button>
          ))}
        </div>
      )}

      {err && <Note tone="bad" onClose={() => setErr('')}>{err}</Note>}
      {panel?.kind === 'new' && <LoginForm b={b} call={call} props={props} onDone={done} onCancel={() => setPanel(null)} onBank={BANK_ENTRY ? () => setPanel({ kind: 'newbank' }) : undefined} />}
      {panel?.kind === 'newbank' && <BankForm editing={null} onDone={done} onCancel={() => setPanel(null)} />}

      {picking && (
        <div className="sticky top-0 z-10 rounded-xl border border-brand-200 bg-brand-50 px-3.5 py-2.5 flex items-center gap-2 flex-wrap text-[13px]">
          <span className="font-semibold text-ink">{ids.length} selected</span>
          <button type="button" className="font-semibold text-brand-700" onClick={() => setPicked(Object.fromEntries(visible.flatMap(s => s.all).filter(i => i.level === 'manage' && i.category !== BANK).map(i => [i.id, true])))}>Select all shown</button>
          <span className="grow" />
          <label className="inline-flex items-center gap-2 text-muted">Who can open them
            <select value="" disabled={!ids.length || !!busy} onChange={e => { if (e.target.value) move(e.target.value === '-' ? null : e.target.value) }} className={input + ' !w-auto'}>
              <option value="">Choose…</option><option value="-">Only me</option>{b.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </label>
        </div>
      )}

      {!b.items.length && <div className="rounded-2xl border border-line bg-white p-8 text-center text-[13px] text-muted">{b.isOwner ? 'No logins yet. Add one, or load a file.' : 'Nothing has been shared with you yet. You’ll see it here as soon as it is.'}</div>}
      {!!b.items.length && !visible.length && <div className="rounded-2xl border border-line bg-white p-8 text-center text-[13px] text-muted">Nothing matches. <button type="button" className="font-semibold text-brand-700" onClick={() => { setQ(''); setType(''); setProp('') }}>Show everything</button></div>}

      {visible.map(s => {
        const closed = s.id === 'archive' && !filtering && !oldOpen && visible.length > 1
        return (
          <section key={s.id || 'other'} aria-label={s.label}>
            <h2 className="px-1 pt-1.5 pb-1.5 text-[12.5px] font-bold text-muted flex items-center gap-2">{s.label} <span className="font-semibold tabular-nums opacity-70">{s.all.length}</span>
              {s.id === 'archive' && !filtering && visible.length > 1 && <button type="button" onClick={() => setOldOpen(!oldOpen)} className="text-brand-700">{closed ? 'Show' : 'Hide'}</button>}</h2>
            {!closed && (
              <ul className="rounded-2xl border border-line bg-white divide-y divide-line">
                {s.all.map(i => {
                  const v = shown[i.id] || {}, bank = i.category === BANK
                  return (
                    <li key={i.id}>
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1.15fr)_auto] gap-x-4 gap-y-2 items-center px-3.5 sm:px-4 py-3 lg:py-2">
                        <div className="min-w-0 flex items-center gap-2.5">
                          {picking && <input type="checkbox" aria-label={'Select ' + i.title} disabled={i.level !== 'manage' || bank} checked={!!picked[i.id]} onChange={e => setPicked(p => ({ ...p, [i.id]: e.target.checked }))} className="w-5 h-5 sm:w-4 sm:h-4 shrink-0 accent-brand-600" />}
                          <div className="min-w-0">
                            <div className="text-[14px] font-semibold text-ink break-words">{i.title}</div>
                            <div className="text-[12px] text-muted flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                              {i.property_id && <span>{propertyLabel(i.property_id)}{i.unit_no ? ' ' + i.unit_no : ''}</span>}
                              {i.level === 'manage' && <span title="Who can open it">{whoText(i)}</span>}
                              {i.expires_on && <Expiry d={i.expires_on} />}
                            </div>
                          </div>
                        </div>
                        <div className="lg:order-last flex items-center gap-1.5 self-start lg:self-auto justify-end">
                          {i.url && <a href={i.url} target="_blank" rel="noopener noreferrer" className={small} aria-label={'Go to the site for ' + i.title}><ExternalLink size={13} /><span className="hidden sm:inline">Site</span></a>}
                          {i.level === 'manage' && <RowMenu open={menu === i.id} set={o => setMenu(o ? i.id : null)} name={i.title} items={[
                            ['Edit', () => setPanel({ kind: bank ? 'bank' : 'edit', id: i.id })], ['Who can open it', () => setPanel({ kind: 'share', id: i.id })], ['Delete', () => remove(i)]]} />}
                        </div>
                        <div className="min-w-0 col-span-2 lg:col-span-1 flex items-center gap-2 empty:hidden">
                          {i.username && <><span className="min-w-0 flex-1 text-[13px] text-ink break-all" translate="no">{i.username}</span><CopyButton what={'username for ' + i.title} get={() => ask(i, 'copy', 'username')} onError={setErr} /></>}
                        </div>
                        <div className="min-w-0 col-span-2 lg:col-span-1 flex items-center gap-1.5 flex-wrap sm:flex-nowrap empty:hidden">
                          {i.hasSecret && !bank && <>
                            <code translate="no" className={'min-w-0 flex-1 text-[14px] break-all ' + (v.password !== undefined ? 'text-ink font-semibold' : 'text-muted tracking-widest')}>{v.password !== undefined ? v.password : '••••••••'}</code>
                            <button type="button" onClick={() => toggle(i, 'password')} disabled={busy === i.id + 'password'} aria-label={(v.password !== undefined ? 'Hide' : 'Show') + ' password for ' + i.title} className={small}>{busy === i.id + 'password' ? <Loader2 size={13} className="animate-spin" /> : v.password !== undefined ? <EyeOff size={13} /> : <Eye size={13} />} {v.password !== undefined ? 'Hide' : 'Show'}</button>
                            <CopyButton what={'password for ' + i.title} get={() => ask(i, 'copy', 'password')} onError={setErr} />
                          </>}
                          {bank && <button type="button" onClick={() => toggle(i, 'password')} className={small}>{v.password !== undefined ? 'Hide' : 'Show bank details'}</button>}
                          {i.hasFile && <button type="button" onClick={() => openFile(i)} className={small}><Download size={13} /> Open file</button>}
                          {i.hasNotes && <button type="button" onClick={() => toggle(i, 'notes')} disabled={busy === i.id + 'notes'} aria-expanded={v.notes !== undefined} className={small}><StickyNote size={13} /> Notes</button>}
                        </div>
                      </div>
                      {bank && v.password !== undefined && <BankReveal plain={v.password} onHide={() => toggle(i, 'password')} onCopy={() => ask(i, 'copy', 'password')} />}
                      {v.notes !== undefined && <div translate="no" className="mx-3.5 sm:mx-4 mb-3 rounded-lg bg-app px-3 py-2.5 text-[13px] text-ink whitespace-pre-wrap break-words">{v.notes}</div>}
                      {panel?.kind === 'edit' && panel.id === i.id && <div className="p-3 border-t border-line bg-app/50"><LoginForm b={b} call={call} props={props} item={i} readNotes={() => ask(i, 'open', 'notes')} onDone={done} onCancel={() => setPanel(null)} /></div>}
                      {panel?.kind === 'bank' && panel.id === i.id && <div className="p-3 border-t border-line bg-app/50"><BankForm editing={{ id: i.id, title: i.title }} onDone={done} onCancel={() => setPanel(null)} /></div>}
                      {panel?.kind === 'share' && panel.id === i.id && <div className="p-3 border-t border-line bg-app/50"><SharePanel call={call} item={i} groups={bank ? [] : b.groups} isOwner={b.isOwner} onClose={() => setPanel(null)} reload={reload} /></div>}
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}

function Expiry({ d }: { d: string }) {
  const days = Math.round((Date.parse(d.slice(0, 10) + 'T12:00:00Z') - Date.now()) / 86400000)
  if (!Number.isFinite(days) || days > 30) return null
  return <Tag tone={days < 0 ? 'rose' : 'amber'}>{days < 0 ? 'expired' : days < 1 ? 'expires today' : 'expires in ' + days + (days === 1 ? ' day' : ' days')}</Tag>
}

function RowMenu({ open, set, items, name }: { open: boolean; set: (o: boolean) => void; items: [string, () => void][]; name: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) set(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') set(false) }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open, set])
  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={'More for ' + name} aria-haspopup="menu" aria-expanded={open} onClick={() => set(!open)} className={small + ' !px-2'}><MoreHorizontal size={15} /></button>
      {open && <div role="menu" className="absolute right-0 top-full mt-1 z-20 w-44 rounded-xl border border-line bg-white shadow-lifted py-1">
        {items.map(([l, go]) => <button key={l} role="menuitem" type="button" onClick={() => { set(false); go() }} className={'block w-full text-left px-3.5 py-2 text-[13px] font-semibold hover:bg-app ' + (l === 'Delete' ? 'text-rose-700' : 'text-ink')}>{l}</button>)}
      </div>}
    </div>
  )
}

// ── Add and edit ─────────────────────────────────────────────────────────────────────────────────
function LoginForm({ b, call, props, item, readNotes, onDone, onCancel, onBank }: {
  b: Board; call: VaultCall; props: string[]; item?: Login; readNotes?: () => Promise<string>; onDone: (m: string) => Promise<void>; onCancel: () => void; onBank?: () => void
}) {
  const [f, setF] = useState({ title: item?.title || '', username: item?.username || '', secret: '', url: item?.url || '', category: item?.category || 'apps', property_id: item?.property_id || '', unit_no: item?.unit_no || '', expires_on: (item?.expires_on || '').slice(0, 10), description: '', collection_id: item?.collection_id || '' })
  const [notes, setNotes] = useState<'none' | 'sealed' | 'open'>(item?.hasNotes ? 'sealed' : 'none')
  const [see, setSee] = useState(false), [more, setMore] = useState(!!(item?.unit_no || item?.expires_on)), [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const put = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(x => ({ ...x, [k]: e.target.value }))
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('')
    if (!f.title.trim()) { setErr('Give it a name.'); return }
    if (!item && !f.secret && !f.description.trim() && !file) { setErr('Add a password, notes or a file.'); return }
    if (file && file.size > 3 * 1024 * 1024) { setErr('That file is larger than 3 MB.'); return }
    setBusy(true)
    try {
      const body: any = { ...f, kind: item?.kind || (f.secret ? 'secret' : 'note') }
      if (item && !f.secret) delete body.secret
      if (item && notes === 'sealed') delete body.description       // untouched notes stay exactly as they are
      if (item) body.id = item.id
      const j = await call('/api/vault', body, item ? 'PATCH' : 'POST')
      if (file) {
        const fileBase64: string = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => { const s = String(r.result || ''); ok(s.slice(s.indexOf(',') + 1)) }; r.onerror = () => no(new Error('Could not read that file.')); r.readAsDataURL(file) })
        await call('/api/vault/file', { id: j.item.id, name: file.name, mime: file.type || 'application/octet-stream', fileBase64 })
      }
      await onDone((item ? 'Saved ' : 'Added ') + f.title.trim() + '.')
    } catch (x: any) { setErr(x.message); setBusy(false) }
  }
  const options = Array.from(new Set([...props, ...PROPERTIES.map(p => p.key), ...(f.property_id ? [f.property_id] : [])])).sort((x, y) => propertyLabel(x).localeCompare(propertyLabel(y)))
  return (
    <form onSubmit={save} autoComplete="off" className="rounded-2xl border border-line bg-white p-4 space-y-3">
      <div className="text-[14px] font-bold text-ink">{item ? 'Edit login' : 'Add a login'}</div>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="sm:col-span-2"><span className={label}>Name</span><input autoFocus value={f.title} onChange={put('title')} maxLength={160} className={input} placeholder="Comcast, Eden" /></label>
        <label><span className={label}>Username</span><input value={f.username} onChange={put('username')} autoCapitalize="none" spellCheck={false} data-1p-ignore data-lpignore="true" className={input} /></label>
        <div><label htmlFor="vault-secret" className={label}>{item?.hasSecret ? 'New password (leave empty to keep it)' : 'Password'}</label>
          <div className="flex gap-1.5"><input id="vault-secret" type={see ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" spellCheck={false} data-1p-ignore data-lpignore="true" value={f.secret} onChange={put('secret')} className={input} />
            <button type="button" onClick={() => setSee(!see)} aria-label={see ? 'Hide what I type' : 'Show what I type'} className={small + ' !h-auto'}>{see ? <EyeOff size={14} /> : <Eye size={14} />}</button></div></div>
        <label><span className={label}>Link</span><input value={f.url} onChange={put('url')} inputMode="url" autoCapitalize="none" className={input} placeholder="https://" /></label>
        <label><span className={label}>Type</span><select value={f.category} onChange={put('category')} className={input}>{TYPES.filter(t => t.id !== BANK).map(t => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
        <label><span className={label}>Property</span><select value={f.property_id} onChange={put('property_id')} className={input}><option value="">None</option>{options.map(p => <option key={p} value={p}>{propertyLabel(p)}</option>)}</select></label>
        {(b.isOwner || !!item) && b.groups.length > 0 && <label><span className={label}>Who can open it</span><select value={f.collection_id} onChange={put('collection_id')} className={input}><option value="">Only me, and people I name</option>{b.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>}
        <div className="sm:col-span-2"><span className={label}>Notes</span>
          {notes === 'sealed'
            ? <button type="button" className={small} onClick={async () => { try { const d = readNotes ? await readNotes() : ''; setF(x => ({ ...x, description: d })); setNotes('open') } catch (x: any) { setErr(x.message) } }}><Lock size={12} /> Open the notes to edit them</button>
            : <textarea rows={3} value={f.description} onChange={put('description')} aria-label="Notes" className={input} placeholder="Encrypted like the password" />}</div>
        {more ? <>
          <label><span className={label}>Unit</span><input value={f.unit_no} onChange={put('unit_no')} className={input} /></label>
          <label><span className={label}>Expires</span><input type="date" value={f.expires_on} onChange={put('expires_on')} className={input} /></label>
          <label className="sm:col-span-2"><span className={label}>{item?.hasFile ? 'Replace the file' : 'File'}</span><input type="file" onChange={e => setFile(e.target.files?.[0] || null)} className="text-[13px] text-muted" /></label>
        </> : <button type="button" onClick={() => setMore(true)} className="justify-self-start text-[12.5px] font-semibold text-brand-700">Add a unit, an expiry date or a file</button>}
      </div>
      {err && <Note tone="bad">{err}</Note>}
      <div className="flex items-center gap-2 flex-wrap">
        <button type="submit" disabled={busy} className={primary}>{busy && <Loader2 size={14} className="animate-spin" />} Save</button>
        <button type="button" onClick={onCancel} className={quiet}>Cancel</button>
        {onBank && <button type="button" onClick={onBank} className="ml-auto text-[12.5px] font-semibold text-brand-700 inline-flex items-center gap-1"><FileText size={13} /> Bank details instead</button>}
      </div>
    </form>
  )
}
