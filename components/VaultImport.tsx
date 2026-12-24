'use client'
// LOAD LOGINS FROM A FILE (Jon, 2026-12-23: "Just do an export and then an upload is fine and then sort it out
// appropriately"). The export is read and sorted here, in this browser (lib/vault-import). The file is never
// uploaded, stored or sent to an AI; the ticked rows go to the vault, which encrypts them.
import { useEffect, useMemo, useState } from 'react'
import { Eye, EyeOff, Loader2, Upload } from 'lucide-react'
import { Tag } from '@/components/lean'
import { Note, input, label, personName, primary, quiet, small, useBusy, when, type Group, type Login, type VaultCall } from '@/components/VaultBits'
import { FLAG_TEXT, IMPORT_TYPES, PROPERTIES, ROLE_LABEL, nameNeedsLook, openFile, propertyLabel, readLogins, type ImportLogin, type ParsedFile, type Role } from '@/lib/vault-import'

type Verdict = { state: 'new' | 'same' | 'different'; id?: string; title?: string; updated_at?: string }
type Row = ImportLogin & { verdict?: Verdict; choice?: 'keep' | 'replace' | 'both'; nameOk?: boolean }
const ROLES = Object.keys(ROLE_LABEL) as Role[]

export function VaultImport({ call, groups, isOwner, items, onClose, onDone }: { call: VaultCall; groups: Group[]; isOwner: boolean; items: Login[]; onClose: () => void; onDone: (m: string) => Promise<void> }) {
  const [file, setFile] = useState<(ParsedFile & { name: string }) | null>(null)
  const [rows, setRows] = useState<Row[]>([]), [skipped, setSkipped] = useState<{ line: number; title: string }[]>([])
  const [group, setGroup] = useState(''), [who, setWho] = useState<{ email: string; name: string; owner: boolean; enabled: boolean; collections: string[] | null }[]>([])
  const [see, setSee] = useState<Record<string, boolean>>({}), [cols, setCols] = useState(false), [onlyLook, setOnlyLook] = useState(false)
  const [busy, run, err, setErr] = useBusy()
  const known = useMemo(() => Array.from(new Set(items.map(i => i.property_id || '').filter(Boolean))), [items])
  useEffect(() => { call('/api/vault/access').then(j => setWho(j.people || [])).catch(() => {}) }, [call])
  // A refresh or a closed tab would lose the corrections; nothing is lost from the vault or the file.
  useEffect(() => { if (!rows.length) return; const h = (e: BeforeUnloadEvent) => { e.preventDefault() }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h) }, [rows.length])

  const read = (f: ParsedFile & { name: string }) => run('read', async () => {
    const r = readLogins(f, known)
    setFile(f); setSkipped(r.skipped); setSee({})
    if (!r.logins.length) { setRows([]); throw new Error('No logins found in that file.') }
    const j = await call('/api/vault/import', { action: 'check', rows: r.logins.map(({ title, username, password, url, notes }) => ({ title, username, password, url, notes })) })
    setRows(r.logins.map((l, i) => { const v: Verdict = j.verdicts[i]; return { ...l, verdict: v, choice: v.state === 'different' ? (l.password ? undefined : 'both') : undefined, include: v.state === 'same' ? false : l.include } }))
  })
  const pick = (f?: File) => {
    if (!f) return
    setErr('')
    if (f.size > 3 * 1024 * 1024) { setErr('That file is larger than 3 MB.'); return }
    run('read', async () => {
      const p = openFile(await f.text())
      if (p.problem) throw new Error(p.problem)
      await read({ ...p, name: f.name })
    })
  }
  const put = (id: string, patch: Partial<Row>) => setRows(rs => rs.map(r => r.id === id ? { ...r, ...patch } : r))
  const setRole = (i: number, role: Role) => { if (file) read({ ...file, roles: file.roles.map((r, n) => n === i ? role : r === role && role !== 'extra' && role !== 'ignore' ? 'extra' : r) }) }

  const needs = (r: Row): string => {
    if (!r.include) return ''
    if (!r.title.trim()) return 'Give it a name.'
    if (nameNeedsLook(r, known) && !r.nameOk) return FLAG_TEXT['secret-in-name']
    if (r.verdict?.state === 'different' && !r.choice) return 'Saved already with another password. Choose which one to keep.'
    if (r.flags.includes('two-passwords') && rows.some(o => o !== r && o.include && o.title === r.title && o.username === r.username && o.password !== r.password)) return FLAG_TEXT['two-passwords']
    return ''
  }
  const hints = (r: Row) => r.flags.filter(f => f === 'no-password' || f === 'guessed' || f === 'long-password' || f === 'bank').map(f => FLAG_TEXT[f])
  const chosen = rows.filter(r => r.include && r.choice !== 'keep'), blocked = rows.filter(needs), same = rows.filter(r => r.verdict?.state === 'same').length
  const reads = who.filter(p => p.enabled && (p.owner || (group && (p.collections === null || p.collections.includes(group))))).map(personName)

  const save = () => run('save', async () => {
    const j = await call('/api/vault/import', { action: 'save', collection_id: group || null, rows: chosen.map(({ title, username, password, url, building, unit, category, tags, notes, choice, verdict }) => ({ title, username, password, url, building, unit, category, tags, notes, replace: choice === 'replace' ? verdict?.id : '' })) })
    setRows([])
    const did = [j.created ? j.created + (j.created === 1 ? ' login added' : ' logins added') : '', j.updated ? j.updated + (j.updated === 1 ? ' password replaced' : ' passwords replaced') : '', j.skipped ? j.skipped + ' already saved' : ''].filter(Boolean).join(', ')
    await onDone((did || 'Nothing new') + '. The passwords are still where you exported them from, and in the file you downloaded. Check a few here, then delete both.')
  })

  const head = (
    <div className="flex items-start justify-between gap-3">
      <div><h2 className="text-[16px] font-bold text-ink">Load logins from a file</h2>
        <p className="text-[13px] text-muted">{file && rows.length ? file.name + ' · ' + rows.length + ' logins found' + (same ? ', ' + same + ' already saved' : '') + '. Nothing is saved yet.' : 'The file is read on this device and is not kept.'}</p></div>
      <button type="button" onClick={onClose} className={quiet}>Cancel</button>
    </div>
  )
  if (!rows.length) return (
    <div className="space-y-4">
      {head}
      {err && <Note tone="bad">{err}</Note>}
      <ol className="list-decimal pl-5 space-y-1 text-[13.5px] text-ink">
        <li>Export your logins as a CSV file.</li>
        <li>In Asana that is the arrow next to the project’s name, then <b>Export</b> and <b>CSV</b>. In a sheet it is <b>File</b>, then <b>Download</b>.</li>
        <li>Choose that file here. You’ll see it sorted before anything is saved.</li>
      </ol>
      <label onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); pick(e.dataTransfer.files?.[0]) }}
        className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-line bg-white p-8 cursor-pointer hover:border-brand-300 text-[13.5px] font-semibold text-ink focus-within:border-brand-400">
        {busy ? <Loader2 size={20} className="animate-spin text-muted" /> : <Upload size={20} className="text-muted" />}{busy ? 'Reading…' : 'Choose the CSV file, or drop it here'}
        <input type="file" accept=".csv,text/csv" className="sr-only" disabled={!!busy} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; pick(f) }} />
      </label>
      <p className="text-[12.5px] text-muted">An Asana export leaves out comments and attached files, so check those for logins too.</p>
    </div>
  )

  const list = onlyLook ? rows.filter(r => needs(r) || (r.include && hints(r).length)) : rows
  const look = rows.filter(r => needs(r) || (r.include && hints(r).length)).length
  const options = Array.from(new Set([...PROPERTIES.map(p => p.key), ...known, ...rows.map(r => r.building).filter(Boolean)])).sort((a, b) => propertyLabel(a).localeCompare(propertyLabel(b)))
  const cell = '!py-1.5 !px-2'
  return (
    <div className="space-y-3">
      {head}
      <div className="rounded-2xl border border-line bg-white p-4 grid gap-3 sm:grid-cols-2">
        <label><span className={label}>Who can open these</span><select value={group} onChange={e => setGroup(e.target.value)} className={input}><option value="">Only me</option>{(isOwner ? groups : []).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
        <p className="self-end text-[13px] text-muted pb-2">{reads.length ? 'Right now that is ' + reads.join(', ') + '. ' : ''}You can let people in later, under People.</p>
        <div className="sm:col-span-2 flex items-center gap-4 flex-wrap text-[12.5px] font-semibold">
          <button type="button" className="text-brand-700" onClick={() => setCols(!cols)}>{cols ? 'Hide the columns' : 'Columns read wrong? Change them'}</button>
          {!!skipped.length && <details className="text-muted font-normal"><summary className="cursor-pointer">{skipped.length} left out (nothing to save, or an exact repeat)</summary><ul className="mt-1 list-disc pl-5">{skipped.slice(0, 100).map((s, i) => <li key={i}>Line {s.line}{s.title && !nameNeedsLook(s, known) ? ': ' + s.title : ''}</li>)}</ul></details>}
        </div>
        {cols && file && <div className="sm:col-span-2 grid gap-2 sm:grid-cols-3">{file.headers.map((h, i) => <label key={i} className="text-[12.5px] text-ink"><span className="block truncate mb-0.5">{h || 'Column ' + (i + 1)}</span><select value={file.roles[i]} disabled={!!busy} onChange={e => setRole(i, e.target.value as Role)} className={input + ' ' + cell}>{ROLES.map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>)}<p className="sm:col-span-3 text-[12px] text-muted">Changing a column reads the file again, so do this before you correct rows.</p></div>}
      </div>
      {!!look && <label className="inline-flex items-center gap-2 text-[13px] font-semibold text-ink"><input type="checkbox" checked={onlyLook} onChange={e => setOnlyLook(e.target.checked)} className="w-4 h-4 accent-brand-600" /> Show only the {look} to check</label>}

      {[...IMPORT_TYPES].map(t => ({ ...t, rows: list.filter(r => r.category === t.id) })).filter(t => t.rows.length).map(t => (
        <section key={t.id}>
          <h3 className="px-1 pb-1.5 text-[12.5px] font-bold text-muted">{t.label} <span className="font-semibold opacity-70">{t.rows.length}</span></h3>
          <ul className="rounded-2xl border border-line bg-white divide-y divide-line">
            {t.rows.map(r => {
              const need = needs(r), v = r.verdict
              return (
                <li key={r.id} className={'px-3.5 py-3 ' + (r.include ? '' : 'opacity-60')}>
                  <div className="grid gap-2 grid-cols-[auto_minmax(0,1fr)] lg:grid-cols-[auto_minmax(0,1.5fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_9rem_10.5rem] items-center">
                    <input type="checkbox" checked={r.include} onChange={e => put(r.id, { include: e.target.checked })} aria-label={'Load line ' + r.line} className="w-5 h-5 sm:w-4 sm:h-4 accent-brand-600" />
                    <input value={r.title} onChange={e => put(r.id, { title: e.target.value, nameOk: false })} aria-label="Name" maxLength={160} className={input + ' font-semibold ' + cell} />
                    <input value={r.username} onChange={e => put(r.id, { username: e.target.value })} aria-label="Username" placeholder="No username" autoCapitalize="none" spellCheck={false} data-1p-ignore data-lpignore="true" className={input + ' col-start-2 lg:col-start-auto ' + cell} />
                    <span className="col-start-2 lg:col-start-auto flex gap-1.5"><input type={see[r.id] ? 'text' : 'password'} autoComplete="new-password" value={r.password} onChange={e => put(r.id, { password: e.target.value })} aria-label="Password" placeholder="No password" spellCheck={false} data-1p-ignore data-lpignore="true" className={input + ' ' + cell} />
                      <button type="button" aria-label={see[r.id] ? 'Hide' : 'Show'} onClick={() => setSee(s => ({ ...s, [r.id]: !s[r.id] }))} className={small + ' !px-2'}>{see[r.id] ? <EyeOff size={13} /> : <Eye size={13} />}</button></span>
                    <select value={r.building} onChange={e => put(r.id, { building: e.target.value })} aria-label="Property" className={input + ' col-start-2 lg:col-start-auto ' + cell}><option value="">No property</option>{options.map(p => <option key={p} value={p}>{propertyLabel(p)}</option>)}</select>
                    <select value={r.category} onChange={e => put(r.id, { category: e.target.value })} aria-label="Type" className={input + ' col-start-2 lg:col-start-auto ' + cell}>{IMPORT_TYPES.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
                  </div>
                  <div className="pl-7 sm:pl-6 mt-1.5 flex items-center gap-x-3 gap-y-1.5 flex-wrap text-[12.5px] text-muted">
                    {v?.state === 'same' && <Tag tone="emerald">already saved</Tag>}
                    {v?.state === 'different' && r.include && !!r.password && <span className="inline-flex items-center gap-2 flex-wrap text-ink">Saved as {v.title}, changed {when(v.updated_at)}, with another password.
                      <select value={r.choice || ''} onChange={e => put(r.id, { choice: (e.target.value || undefined) as Row['choice'] })} aria-label="Which password to keep" className={input + ' !w-auto ' + cell}><option value="">Choose…</option><option value="replace">Use the one in this file</option><option value="keep">Keep the Vault’s</option><option value="both">Keep both</option></select></span>}
                    {need && v?.state !== 'different' && <span className="text-amber-800">{need}</span>}
                    {need === FLAG_TEXT['secret-in-name'] && <button type="button" className={small} onClick={() => put(r.id, { nameOk: true })}>The name is fine</button>}
                    {hints(r).map(h => <span key={h} className={r.flags.includes('bank') ? 'text-amber-800' : ''}>{h}</span>)}
                    {!!r.notes && !r.flags.includes('no-password') && <span>Other text from the task is saved as locked notes.</span>}
                    {r.url && <span className="truncate max-w-full">{r.url.replace(/^https?:\/\//, '')}</span>}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      <div className="sticky bottom-0 -mx-1 px-1 pt-2 pb-3 bg-app/95 space-y-2">
        {err && <Note tone="bad">{err}</Note>}
        <div className="flex items-center gap-3 flex-wrap">
          <button type="button" onClick={save} disabled={!!busy || !chosen.length || !!blocked.length} className={primary}>{busy === 'save' && <Loader2 size={14} className="animate-spin" />} Save {chosen.length} to the Vault</button>
          <span className="text-[13px] text-muted">{blocked.length ? blocked.length + (blocked.length === 1 ? ' still needs' : ' still need') + ' an answer from you.' : 'Passwords and notes are encrypted when they’re saved.'}</span>
        </div>
      </div>
    </div>
  )
}
