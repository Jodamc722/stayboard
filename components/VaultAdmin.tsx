'use client'
// Who may open the vault, who did, and who can open one login. Admins see the log and the list of people;
// letting someone in is the owner's alone (lib/vault-rules accessChangeProblem, checked again on the server).
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { sharedMessage, useVaultPeople, personLabel } from '@/components/VaultBank'
import { Note, input, label, personName, primary, quiet, small, useBusy, when, type Group, type Login, type VaultCall } from '@/components/VaultBits'
import { logWords, quietLog, type LogKind } from '@/lib/vault-rules'

const box = 'rounded-2xl border border-line bg-white'

// ── The log ──────────────────────────────────────────────────────────────────────────────────────
type LogLine = { id: string; email: string | null; action: string; detail: string | null; title: string | null; created_at: string }
const KINDS: [string, string, (k: LogKind) => boolean][] = [
  ['all', 'Everything', () => true], ['seen', 'Opened and copied', k => k === 'open' || k === 'copy'], ['in', 'Who came in', k => k === 'in'],
  ['refused', 'Refused', k => k === 'refused'], ['change', 'Changes', k => k === 'change'],
]
export function LogView({ call, activity }: { call: VaultCall; activity: ReactNode }) {
  const [rows, setRows] = useState<LogLine[] | null>(null)
  const [days, setDays] = useState(30), [who, setWho] = useState(''), [kind, setKind] = useState('all'), [err, setErr] = useState(''), [all, setAll] = useState(false)
  useEffect(() => { setRows(null); call('/api/vault/log?days=' + days).then(j => setRows((j.rows || []).filter((r: LogLine) => !quietLog(r)))).catch(e => { setErr(e.message); setRows([]) }) }, [call, days])
  if (all) return <div className="space-y-3"><button type="button" className={quiet} onClick={() => setAll(false)}>Back to the Vault’s log</button>{activity}</div>
  const people = Array.from(new Set((rows || []).map(r => r.email || '').filter(Boolean))).sort()
  const test = KINDS.find(k => k[0] === kind)![2]
  const shown = (rows || []).map(r => ({ r, w: logWords(r) })).filter(({ r, w }) => (!who || r.email === who) && test(w.kind))
  let day = ''
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <select value={who} onChange={e => setWho(e.target.value)} aria-label="Person" className={input + ' !w-auto'}><option value="">Everyone</option>{people.map(p => <option key={p} value={p}>{personName({ email: p })} · {p}</option>)}</select>
        <select value={kind} onChange={e => setKind(e.target.value)} aria-label="What" className={input + ' !w-auto'}>{KINDS.map(k => <option key={k[0]} value={k[0]}>{k[1]}</option>)}</select>
        <select value={days} onChange={e => setDays(Number(e.target.value))} aria-label="How far back" className={input + ' !w-auto'}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={365}>Last year</option></select>
        <button type="button" className="ml-auto text-[12.5px] font-semibold text-brand-700" onClick={() => setAll(true)}>All Lighthouse activity</button>
      </div>
      {err && <Note tone="bad">{err}</Note>}
      {rows === null ? <div className="p-8 text-center text-[13px] text-muted"><Loader2 size={16} className="animate-spin inline mr-2" />Loading…</div>
        : !shown.length ? <div className={box + ' p-8 text-center text-[13px] text-muted'}>Nothing here for these choices.</div>
        : <ul className={box + ' divide-y divide-line'}>
            {shown.slice(0, 500).map(({ r, w }) => {
              const [d, t] = [new Date(r.created_at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'America/New_York' }), new Date(r.created_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })]
              const head = d !== day; day = d
              return (
                <li key={r.id}>
                  {head && <div className="px-4 pt-3 pb-1 text-[12px] font-bold text-muted">{d}</div>}
                  <div className="px-4 py-2 flex gap-3 text-[13px]">
                    <span className="w-[4.5rem] shrink-0 text-muted tabular-nums">{t}</span>
                    <span className="min-w-0 break-words"><b className="font-semibold text-ink" title={r.email || ''}>{personName({ email: r.email || '' })}</b> <span className={w.kind === 'refused' ? 'text-rose-700 font-semibold' : 'text-ink/80'}>{w.verb.charAt(0).toLowerCase() + w.verb.slice(1)}</span>{w.thing ? <> <span className="font-semibold text-ink">{w.thing}</span></> : null}</span>
                  </div>
                </li>
              )
            })}
          </ul>}
      {(rows || []).length >= 790 && <p className="text-[12px] text-muted">The newest 800 lines are shown. Choose a shorter time to see all of it.</p>}
    </div>
  )
}

// ── People, groups and backups ───────────────────────────────────────────────────────────────────
type Person = { email: string; name: string; role: string | null; page: boolean; named: boolean; owner: boolean; enabled: boolean; level: 'view' | 'manage' | null; collections: string[] | null; hasPin: boolean; lastUnlockAt: string | null; use30: { opens: number; copies: number; wrong: number } }

export function PeopleView({ call, groups, isOwner, me, reload }: { call: VaultCall; groups: Group[]; isOwner: boolean; me: string; reload: () => Promise<void> }) {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, run, err, setErr] = useBusy()
  const load = useCallback(() => call('/api/vault/access').then(j => setPeople(j.people || [])).catch(e => { setErr(e.message); setPeople([]) }), [call, setErr])
  useEffect(() => { load() }, [load])
  const set = (p: { email: string }, body: any, done: string) => run(p.email, async () => { setMsg(''); await call('/api/vault/access', { email: p.email, ...body }); await load(); setMsg(done) })
  if (!people) return <div className="p-8 text-center text-[13px] text-muted"><Loader2 size={16} className="animate-spin inline mr-2" />Loading…</div>
  const inside = people.filter(p => p.enabled), outside = people.filter(p => !p.enabled)
  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <h2 className="text-[14px] font-bold text-ink">Who can open the Vault</h2>
        <p className="text-[12.5px] text-muted">{isOwner ? 'Tick what each person can open. They choose their own password the first time.' : 'Only the owner lets people in or changes what they can open.'}</p>
        {err && <Note tone="bad">{err}</Note>}
        {msg && <Note tone="good" onClose={() => setMsg('')}>{msg}</Note>}
        <ul className={box + ' divide-y divide-line'}>
          {inside.map(p => (
            <li key={p.email} className="px-4 py-3 space-y-2">
              <div className="flex items-start gap-3 flex-wrap">
                <div className="min-w-0 grow">
                  <div className="text-[14px] font-semibold text-ink">{personName(p)}{p.email === me.toLowerCase() ? ' (you)' : ''}</div>
                  <div className="text-[12px] text-muted break-words">{p.email}{p.lastUnlockAt ? ' · last in ' + when(p.lastUnlockAt) : p.owner ? '' : ' · not in yet'}{!p.owner && !p.hasPin ? ' · no password yet' : ''}{p.use30.opens + p.use30.copies ? ' · ' + p.use30.opens + ' opened, ' + p.use30.copies + ' copied in 30 days' : ''}{p.use30.wrong ? ' · ' + p.use30.wrong + (p.use30.wrong === 1 ? ' wrong password' : ' wrong passwords') : ''}</div>
                </div>
                {!p.owner && <div className="flex gap-1.5">
                  {isOwner && p.hasPin && <button type="button" disabled={!!busy} className={small} onClick={() => set(p, { clearPin: true }, personName(p) + ' chooses a new password next time.')}>Clear password</button>}
                  {(isOwner || (p.role !== 'admin' && p.email !== me.toLowerCase())) && <button type="button" disabled={!!busy} className={small + ' !text-rose-700'} onClick={() => { if (window.confirm('Take Vault access away from ' + personName(p) + '? It stops right away.')) set(p, { revoke: true }, personName(p) + ' can no longer open the Vault.') }}>Take access away</button>}
                </div>}
              </div>
              {p.owner ? <div className="text-[13px] text-ink">Everything</div> : (
                <div className="flex items-center gap-x-4 gap-y-2 flex-wrap text-[13px] text-ink">
                  {groups.map(g => {
                    const on = p.collections === null || p.collections.includes(g.id)
                    return <label key={g.id} className="inline-flex items-center gap-2 min-h-[32px]"><input type="checkbox" className="w-5 h-5 sm:w-4 sm:h-4 accent-brand-600" disabled={!isOwner || !!busy} checked={on} onChange={() => {
                      const cur = p.collections === null ? groups.map(x => x.id) : p.collections
                      set(p, { collections: on ? cur.filter(x => x !== g.id) : [...cur, g.id] }, personName(p) + (on ? ' can no longer open ' : ' can now open ') + g.name + '.')
                    }} />{g.name}</label>
                  })}
                  <label className="inline-flex items-center gap-2 min-h-[32px] text-muted"><input type="checkbox" className="w-5 h-5 sm:w-4 sm:h-4 accent-brand-600" disabled={!isOwner || !!busy} checked={p.level === 'manage'} onChange={() => set(p, { level: p.level === 'manage' ? 'view' : 'manage' }, 'Saved.')} />Can also change them</label>
                </div>
              )}
              {!p.owner && p.collections !== null && !p.collections.length && <div className="text-[12.5px] text-muted">Opens only logins shared with them one by one.</div>}
            </li>
          ))}
        </ul>
        {isOwner && !!outside.length && <LetIn people={outside} groups={groups} busy={!!busy} onAdd={(emails, collections) => run('add', async () => { setMsg(''); const j = await call('/api/vault/access', { people: emails, collections }); await load(); setMsg((j.added === 1 ? '1 person is' : j.added + ' people are') + ' in. Each chooses their own password the first time they open the Vault.') })} />}
      </section>
      <Groups call={call} isOwner={isOwner} people={inside} reload={async () => { await reload(); await load() }} />
      <Backups call={call} isOwner={isOwner} />
    </div>
  )
}

/** Everyone who is not in yet. The people the owner named start ticked, on top, and go in together. */
function LetIn({ people: all, groups, busy, onAdd }: { people: Person[]; groups: Group[]; busy: boolean; onAdd: (emails: string[], collections: string[]) => void }) {
  const [open, setOpen] = useState(false), [off, setOff] = useState<Record<string, boolean>>({}), [cols, setCols] = useState<Record<string, boolean>>({})
  const people = useMemo(() => [...all.filter(p => p.named), ...all.filter(p => !p.named)], [all])
  const on = (p: Person) => off[p.email] === undefined ? p.named : !off[p.email]
  const picked = people.filter(on), tick = 'w-5 h-5 sm:w-4 sm:h-4 shrink-0 accent-brand-600'
  if (!open) return <button type="button" onClick={() => setOpen(true)} className={primary}>Let people in</button>
  return (
    <form className={box + ' p-4 space-y-3'} onSubmit={e => { e.preventDefault(); onAdd(picked.map(p => p.email), groups.filter(g => cols[g.id]).map(g => g.id)) }}>
      <div className="flex items-center justify-between gap-3">
        <div className="text-[14px] font-bold text-ink">Let people in</div>
        <button type="button" onClick={() => setOff(Object.fromEntries(people.map(p => [p.email, picked.length > 0])))} className="text-[12.5px] font-semibold text-brand-700">{picked.length ? 'Untick everyone' : 'Tick everyone'}</button>
      </div>
      <ul className="grid sm:grid-cols-2 gap-x-4">
        {people.map(p => <li key={p.email}><label className="flex items-center gap-2.5 min-h-[40px] text-[13px] text-ink"><input type="checkbox" className={tick} checked={on(p)} onChange={() => setOff(o => ({ ...o, [p.email]: on(p) }))} />
          <span className="min-w-0"><span className="font-semibold">{personName(p)}</span> <span className="block text-[12px] text-muted break-all">{p.email}{p.page ? '' : ' · no Vault tab in their menu'}</span></span></label></li>)}
      </ul>
      {!!groups.length && <div><span className={label}>They can open</span>
        <div className="flex items-center gap-x-4 gap-y-1 flex-wrap text-[13px] text-ink">{groups.map(g => <label key={g.id} className="inline-flex items-center gap-2 min-h-[32px]"><input type="checkbox" className={tick} checked={!!cols[g.id]} onChange={() => setCols(c => ({ ...c, [g.id]: !c[g.id] }))} />{g.name}</label>)}</div>
        <p className="text-[12px] text-muted">With no group ticked, they see nothing until you share a login with them.</p></div>}
      <div className="flex items-center gap-2"><button type="submit" disabled={!picked.length || busy} className={primary}>{busy && <Loader2 size={14} className="animate-spin" />} Let {picked.length} {picked.length === 1 ? 'person' : 'people'} in</button><button type="button" onClick={() => setOpen(false)} className={quiet}>Cancel</button></div>
    </form>
  )
}

function Groups({ call, isOwner, people, reload }: { call: VaultCall; isOwner: boolean; people: Person[]; reload: () => Promise<void> }) {
  const [rows, setRows] = useState<(Group & { items: number })[]>([]), [name, setName] = useState('')
  const [busy, run, err] = useBusy()
  const load = useCallback(() => call('/api/vault/collections').then(j => setRows(j.collections || [])).catch(() => {}), [call])
  useEffect(() => { load() }, [load])
  const who = (g: Group) => people.filter(p => !p.owner && (p.collections === null || p.collections.includes(g.id))).map(personName).join(', ')
  return (
    <section className="space-y-2">
      <h2 className="text-[14px] font-bold text-ink">Groups</h2>
      <p className="text-[12.5px] text-muted">A group is a set of logins that the same people can open.</p>
      {err && <Note tone="bad">{err}</Note>}
      <ul className={box + ' divide-y divide-line'}>
        {rows.map(g => (
          <li key={g.id} className="px-4 py-2.5 flex items-center gap-3 text-[13px]">
            <div className="min-w-0 grow"><span className="font-semibold text-ink">{g.name}</span> <span className="text-muted">· {g.items} {g.items === 1 ? 'login' : 'logins'} · {who(g) || 'nobody but the owner yet'}</span></div>
            {isOwner && <button type="button" disabled={!!busy} className={small + ' !text-rose-700'} onClick={() => { if (window.confirm('Delete the group "' + g.name + '"? Its logins stay in the Vault and only you can open them.')) run(g.id, async () => { await call('/api/vault/collections?id=' + encodeURIComponent(g.id), undefined, 'DELETE'); await load(); await reload() }) }}>Delete</button>}
          </li>
        ))}
        {!rows.length && <li className="px-4 py-3 text-[13px] text-muted">No groups yet.</li>}
      </ul>
      {isOwner && <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); if (name.trim()) run('new', async () => { await call('/api/vault/collections', { name: name.trim() }); setName(''); await load(); await reload() }) }}>
        <input value={name} onChange={e => setName(e.target.value)} maxLength={60} placeholder="New group" aria-label="New group" className={input + ' !w-56'} /><button type="submit" disabled={!name.trim() || !!busy} className={quiet}>Add group</button></form>}
    </section>
  )
}

function Backups({ call, isOwner }: { call: VaultCall; isOwner: boolean }) {
  const [snaps, setSnaps] = useState<{ name: string; at: string }[] | null>(null), [open, setOpen] = useState(false), [pick, setPick] = useState<string | null>(null), [pin, setPin] = useState(''), [msg, setMsg] = useState('')
  const [busy, run, err] = useBusy()
  useEffect(() => { if (open && !snaps) call('/api/vault/backup').then(j => setSnaps(j.snapshots || [])).catch(() => setSnaps([])) }, [open, snaps, call])
  const stamp = (n: string) => { const m = n.match(/vault-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})/); return m ? when(m[1] + 'T' + m[2] + ':' + m[3] + ':00Z') : n }
  const get = (e: React.FormEvent) => {
    e.preventDefault()
    run('get', async () => {
      const r = await fetch('/api/vault/backup', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: pin, snapshot: pick || undefined }) })
      setPin('')
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not make the file.')
      const url = URL.createObjectURL(await r.blob()), a = document.createElement('a')
      a.href = url; a.download = 'vault-backup.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000)
      setPick(null); setMsg('Downloaded. The file shows every password, so keep it locked away and delete it when you’re done.')
    })
  }
  return (
    <section className="space-y-2">
      <h2 className="text-[14px] font-bold text-ink">Backups</h2>
      <p className="text-[12.5px] text-muted">An encrypted copy is kept after every change. {isOwner && <button type="button" className="font-semibold text-brand-700" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Download one'}</button>}</p>
      {err && <Note tone="bad">{err}</Note>}{msg && <Note tone="warn" onClose={() => setMsg('')}>{msg}</Note>}
      {open && isOwner && (
        <form onSubmit={get} className={box + ' p-4 flex items-end gap-2 flex-wrap'}>
          <label><span className={label}>Copy</span><select value={pick || ''} onChange={e => setPick(e.target.value || null)} className={input}><option value="">As it is now</option>{(snaps || []).map(s => <option key={s.name} value={s.name}>{stamp(s.name)}</option>)}</select></label>
          <label><span className={label}>Your Vault password again</span><input type="password" autoComplete="off" value={pin} onChange={e => setPin(e.target.value)} className={input} /></label>
          <button type="submit" disabled={!pin || !!busy} className={primary}>Download</button>
          <p className="basis-full text-[12px] text-muted">The file is not encrypted. The log records the download.</p>
        </form>
      )}
    </section>
  )
}

// ── Who can open one login ───────────────────────────────────────────────────────────────────────
export function SharePanel({ call, item, groups, isOwner, onClose, reload }: { call: VaultCall; item: Login; groups: Group[]; isOwner: boolean; onClose: () => void; reload: () => Promise<void> }) {
  const [d, setD] = useState<{ grants: { email: string; level: string }[]; log: LogLine[] } | null>(null)
  const [who, setWho] = useState(''), [msg, setMsg] = useState('')
  const people = useVaultPeople(true)
  const [busy, run, err] = useBusy()
  const load = useCallback(() => call('/api/vault/grants?id=' + encodeURIComponent(item.id)).then(j => setD({ grants: j.grants || [], log: j.log || [] })), [call, item.id])
  useEffect(() => { load().catch(() => setD({ grants: [], log: [] })) }, [load])
  const seen = (d?.log || []).map(r => ({ r, w: logWords({ ...r, title: '' }) })).filter(x => x.w.kind === 'open' || x.w.kind === 'copy' || x.w.kind === 'refused').slice(0, 8)
  return (
    <div className={box + ' p-4 space-y-3'}>
      <div className="flex items-center justify-between gap-3"><div className="text-[14px] font-bold text-ink">Who can open {item.title}</div><button type="button" onClick={onClose} className={small}>Done</button></div>
      {err && <Note tone="bad">{err}</Note>}{msg && <Note tone="good">{msg}</Note>}
      {!!groups.length && <label className="block sm:max-w-xs"><span className={label}>Group</span>
        <select value={item.collection_id || ''} disabled={!!busy} onChange={e => { const to = e.target.value || null; run('group', async () => { await call('/api/vault/collections', { action: 'move', ids: [item.id], collection_id: to }); await reload() }) }} className={input}>
          <option value="">No group</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>}
      <div>
        <span className={label}>People</span>
        {!d ? <Loader2 size={14} className="animate-spin text-muted" /> : <ul className="space-y-1.5">
          {d.grants.map(g => <li key={g.email} className="flex items-center gap-2 text-[13px] text-ink">{g.email}{g.level === 'manage' ? <span className="text-muted">can change it</span> : null}
            <button type="button" disabled={!!busy} className={small + ' ml-auto'} onClick={() => run(g.email, async () => { await call('/api/vault/grants?id=' + encodeURIComponent(item.id) + '&email=' + encodeURIComponent(g.email), undefined, 'DELETE'); setMsg(''); await load(); await reload() })}>Remove</button></li>)}
          {!d.grants.length && <li className="text-[13px] text-muted">Nobody by name.</li>}
        </ul>}
        <form className="mt-2 flex items-center gap-2 flex-wrap" onSubmit={e => { e.preventDefault(); if (who) run('add', async () => { const j = await call('/api/vault/grants', { id: item.id, email: who }); setWho(''); setMsg(sharedMessage(j)); await load(); await reload() }) }}>
          <select value={who} onChange={e => setWho(e.target.value)} aria-label="Add a person" className={input + ' !w-auto max-w-full'}><option value="">{people === null ? 'Loading the team…' : 'Add a person…'}</option>{(people || []).filter(p => !d?.grants.some(g => g.email === p.email)).map(p => <option key={p.email} value={p.email}>{personLabel(p)}</option>)}</select>
          <button type="submit" disabled={!who || !!busy} className={quiet}>Add</button>
        </form>
        {!isOwner && <p className="mt-1 text-[12px] text-muted">Someone who isn’t in the Vault yet needs the owner to let them in.</p>}
      </div>
      {!!seen.length && <div><span className={label}>Last opened</span><ul className="space-y-1 text-[12.5px] text-muted">{seen.map(({ r, w }, n) => <li key={n}>{when(r.created_at)} · {personName({ email: r.email || '' })} {w.verb.charAt(0).toLowerCase() + w.verb.slice(1).replace(/ for$/, '')}</li>)}</ul></div>}
    </div>
  )
}
