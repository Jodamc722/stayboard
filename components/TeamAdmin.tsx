'use client'
import { ROLES } from '@/lib/team-roles'
// THE MANAGER'S TEAM TOOLS (Jon, 2026-12-09). Server side: lib/team-admin + lib/training-inspections.
//
//   PersonAdmin   on one person's Record tab: their first cleans + the training inspection on each, the keys /
//                 fobs / apps they hold (give, mark returned), and Reset lessons (no issue, no email)
//   RolePaths     Training → Course: each role's lessons (module by module), apps, and how many first cleans a
//                 supervisor inspects
//   TeamLog       Training → Log: everything recorded across the team, filtered, downloadable
//   ShirtsKeys    Training → Shirts + keys: everyone's shirt size to select and download for an order, and
//                 every key / fob still out
//
// Buttons, never drop-downs; one line per row.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Loader2, Check, RotateCcw, Plus, Download, KeyRound, Shirt, Undo2 } from 'lucide-react'
import { Tag } from '@/components/lean'
import type { Profile } from '@/components/MemberProfile'

const field = 'w-full rounded-xl border border-line px-3 py-2 text-[13px] bg-white focus:outline-none focus:ring-2 focus:ring-brand-200'
const btn = (tone: 'ink' | 'ghost' | 'ok' | 'bad' = 'ink') => `inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-semibold disabled:opacity-50 ${tone === 'ink' ? 'bg-ink text-white hover:opacity-90' : tone === 'ok' ? 'bg-emerald-600 text-white hover:opacity-90' : tone === 'bad' ? 'bg-rose-600 text-white hover:opacity-90' : 'border border-line bg-white text-ink hover:bg-app'}`
const chip = (on: boolean) => `rounded-full border px-2.5 py-1 text-[12px] font-semibold ${on ? 'bg-ink text-white border-ink' : 'bg-white border-line text-muted hover:text-ink'}`
const H = ({ children, n, right }: { children: ReactNode; n?: number; right?: ReactNode }) => <div className="flex items-center gap-2 mt-5 mb-2 px-1"><h2 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500">{children}{n != null ? ` · ${n}` : ''}</h2>{right ? <span className="ml-auto">{right}</span> : null}</div>
const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`rounded-2xl border border-neutral-200 bg-white ${className}`}>{children}</div>
const dayShort = (s: string | null) => s ? new Date(s.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
// Roles (lib/team-roles.ts). Labels show every role a stored row can have; pickers offer only ROLE_PICK.
const TRACKS: { v: string; label: string }[] = ROLES.map(r => ({ v: r.key, label: r.label.en }))
const APP_LABEL: Record<string, string> = { homebase: 'Homebase', breezeway: 'Breezeway', slack: 'Slack', lighthouse: 'Lighthouse' }
const ACCESS_KINDS = [{ v: 'key', label: 'Key' }, { v: 'fob', label: 'Fob' }, { v: 'garage', label: 'Garage remote' }, { v: 'lockbox', label: 'Lockbox' }, { v: 'app', label: 'Building app' }, { v: 'smartlock', label: 'Smart lock user' }, { v: 'other', label: 'Other' }]
const kindLabel = (k: string) => ACCESS_KINDS.find(x => x.v === k)?.label || k

async function post(body: Record<string, any>) {
  const r = await fetch('/api/training/member', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${r.status}`)
  return j
}
async function get(q: string) {
  const r = await fetch('/api/training/member?' + q, { cache: 'no-store' })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${r.status}`)
  return j
}
function csv(rows: (string | number | null | undefined)[][]): string {
  return rows.map(r => r.map(v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }).join(',')).join('\n')
}
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

// ================================================================ one person (Record tab)
export function PersonAdmin({ data, onChanged, say }: { data: Profile; onChanged: () => void; say: (m: string) => void }) {
  return <>
    <TrainingCleans data={data} />
    <AccessCard data={data} onChanged={onChanged} say={say} />
    <ResetLessons data={data} onChanged={onChanged} say={say} />
  </>
}

function TrainingCleans({ data }: { data: Profile }) {
  const tc = data.trainingCleans
  if (!tc || !tc.inspectFirst) return null
  const STATE: Record<string, { t: string; tone: 'emerald' | 'amber' | 'slate' | 'rose' }> = {
    filed: { t: 'Inspection filed', tone: 'emerald' }, due: { t: 'Filing on the next run', tone: 'amber' }, later: { t: 'Filed closer to the day', tone: 'slate' }, missed: { t: 'Before the rule · not inspected', tone: 'slate' },
  }
  return <>
    <H n={tc.rows.length}>Training inspections · first {tc.inspectFirst} cleans</H>
    {!tc.rows.length ? <p className="text-[13px] text-neutral-500 px-1">No departure cleans yet. Each of their first {tc.inspectFirst} gets a supervisor inspection, noted TRAINING INSPECTION, once it is on the schedule.</p> : (
      <Card className="divide-y divide-neutral-100">{tc.rows.map(r => (
        <div key={r.taskId} className="flex items-center gap-2.5 px-4 py-2 text-[13px]">
          <span className="w-6 h-6 rounded-full bg-neutral-100 inline-flex items-center justify-center text-[11.5px] font-bold shrink-0">{r.n}</span>
          <span className="w-16 text-neutral-500 shrink-0">{dayShort(r.date)}</span>
          <span className="flex-1 min-w-0 truncate">{r.unit || 'Unit'}</span>
          {r.inspectedBy.length ? <span className="text-[12px] text-neutral-500 shrink-0">{r.inspectedBy.join(', ')}</span> : null}
          <Tag tone={STATE[r.state].tone}>{STATE[r.state].t}{r.inspectionTaskId ? ` #${r.inspectionTaskId}` : ''}</Tag>
        </div>
      ))}</Card>
    )}
  </>
}

function AccessCard({ data, onChanged, say }: { data: Profile; onChanged: () => void; say: (m: string) => void }) {
  const rows = data.access || []
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ kind: 'key', place: '', label: '', givenOn: todayET(), note: '' })
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const run = async (k: string, body: Record<string, any>, done?: string) => {
    setBusy(k); setErr('')
    try { await post(body); if (done) say(done); onChanged(); return true } catch (e: any) { setErr(e?.message || String(e)); return false } finally { setBusy(null) }
  }
  const out = rows.filter(r => !r.returnedOn), back = rows.filter(r => r.returnedOn)
  return <>
    <H n={out.length} right={!open ? <button onClick={() => setOpen(true)} className={btn('ghost')}><Plus size={13} /> Give access</button> : null}>Keys + access</H>
    {open ? (
      <Card className="p-3 space-y-2.5 mb-2">
        <div className="flex flex-wrap gap-1.5">{ACCESS_KINDS.map(k => <button key={k.v} type="button" onClick={() => setF(s => ({ ...s, kind: k.v }))} className={chip(f.kind === k.v)}>{k.label}</button>)}</div>
        <div className="grid sm:grid-cols-2 gap-2">
          <input value={f.place} onChange={e => setF(s => ({ ...s, place: e.target.value }))} className={field} placeholder="Building or unit (e.g. 17 West, Capri 115)" />
          <input value={f.label} onChange={e => setF(s => ({ ...s, label: e.target.value }))} className={field} placeholder="Which one (e.g. Key #14, Fob 2231)" />
        </div>
        <div className="grid sm:grid-cols-[180px_1fr] gap-2">
          <input type="date" value={f.givenOn} onChange={e => setF(s => ({ ...s, givenOn: e.target.value }))} className={field} />
          <input value={f.note} onChange={e => setF(s => ({ ...s, note: e.target.value }))} className={field} placeholder="Note (optional). Never a code or password." />
        </div>
        <div className="flex items-center gap-2">
          {err ? <span className="text-[12px] text-rose-700">{err}</span> : <span className="text-[12px] text-muted">What they hold, not the code.</span>}
          <button onClick={() => setOpen(false)} className={btn('ghost') + ' ml-auto'}>Cancel</button>
          <button disabled={!!busy || !f.place.trim()} onClick={async () => { if (await run('add', { action: 'access.add', personKey: data.person.key, ...f }, 'Access recorded.')) { setOpen(false); setF({ kind: 'key', place: '', label: '', givenOn: todayET(), note: '' }) } }} className={btn()}>{busy === 'add' ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Save</button>
        </div>
      </Card>
    ) : null}
    {!rows.length && !open ? <p className="text-[13px] text-neutral-500 px-1">Nothing recorded. Keys, fobs, garage remotes and building apps they are given go here.</p> : null}
    {rows.length ? <Card className="divide-y divide-neutral-100">{out.concat(back).map(r => (
      <div key={r.id} className={`flex items-center gap-2.5 px-4 py-2 text-[13px] ${r.returnedOn ? 'opacity-60' : ''}`}>
        <KeyRound size={14} className="text-neutral-400 shrink-0" />
        <Tag>{kindLabel(r.kind)}</Tag>
        <span className="flex-1 min-w-0 truncate"><b className="font-semibold">{r.place}</b>{r.label ? ` · ${r.label}` : ''}{r.note ? <span className="text-neutral-500"> · {r.note}</span> : null}</span>
        <span className="text-[12px] text-neutral-500 shrink-0">{r.returnedOn ? `Returned ${dayShort(r.returnedOn)}` : `Given ${dayShort(r.givenOn)}`}</span>
        <button disabled={!!busy} onClick={() => run('r' + r.id, { action: 'access.return', id: r.id, undo: !!r.returnedOn }, r.returnedOn ? 'Marked as still out.' : 'Marked returned.')} className="shrink-0 text-[12px] font-semibold text-neutral-500 hover:text-ink inline-flex items-center gap-1">{busy === 'r' + r.id ? <Loader2 size={12} className="animate-spin" /> : r.returnedOn ? <Undo2 size={12} /> : <Check size={12} />}{r.returnedOn ? 'Undo' : 'Returned'}</button>
      </div>
    ))}</Card> : null}
  </>
}

function ResetLessons({ data, onChanged, say }: { data: Profile; onChanged: () => void; say: (m: string) => void }) {
  const [open, setOpen] = useState(false)
  const [ids, setIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const done = data.training.filter(t => t.assignment?.completedAt || t.quiz?.passedAt)
  if (!done.length) return null
  const go = async () => {
    setBusy(true); setErr('')
    try { const r = await post({ action: 'reset', personKey: data.person.key, itemIds: ids }); say(`${r.reset} lesson${r.reset === 1 ? '' : 's'} reset. They redo ${r.reset === 1 ? 'it' : 'them'} and the quiz on their page. No email sent.`); setIds([]); setOpen(false); onChanged() }
    catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(false) }
  }
  return <>
    <H right={!open ? <button onClick={() => setOpen(true)} className={btn('ghost')}><RotateCcw size={13} /> Reset a quiz</button> : null}>Retake</H>
    {open ? (
      <Card className="p-3 space-y-2.5">
        <p className="text-[12.5px] text-muted">Pick the lessons to redo. Each re-opens with its quiz (100% to pass). No issue is logged and nothing is emailed.</p>
        <div className="flex flex-wrap gap-1.5">{done.map(t => <button key={t.id} type="button" onClick={() => setIds(s => s.indexOf(t.id) >= 0 ? s.filter(x => x !== t.id) : s.concat([t.id]))} className={chip(ids.indexOf(t.id) >= 0)}>{t.title.en}{t.quiz ? ' · quiz' : ''}</button>)}</div>
        <div className="flex items-center gap-2">
          {err ? <span className="text-[12px] text-rose-700">{err}</span> : null}
          <button onClick={() => { setOpen(false); setIds([]) }} className={btn('ghost') + ' ml-auto'}>Cancel</button>
          <button disabled={busy || !ids.length} onClick={go} className={btn()}>{busy ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />} Reset {ids.length || ''}</button>
        </div>
      </Card>
    ) : <p className="text-[13px] text-neutral-500 px-1">A lesson reset here comes back on their page to redo, quiz included.</p>}
  </>
}

// ================================================================ role paths (Course tab)
type Mod = { id: string; title: { en: string; es: string | null }; summary: { en: string | null; es: string | null }; tracks: string[]; itemIds: string[]; sortOrder: number; status: 'active' | 'draft' }
type Path = { apps: string[]; inspectFirst: number }
export function RolePaths({ say }: { say: (m: string) => void }) {
  const [paths, setPaths] = useState<Record<string, Path> | null>(null)
  const [mods, setMods] = useState<Mod[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [role, setRole] = useState('housekeeper')
  const load = useCallback(async () => {
    try {
      const [p, m] = await Promise.all([get('paths=1'), fetch('/api/training/modules', { cache: 'no-store' }).then(r => r.json())])
      setPaths(p.paths); setMods((m.modules || []).filter((x: Mod) => x.status === 'active')); setErr('')
    } catch (e: any) { setErr(e?.message || String(e)) }
  }, [])
  useEffect(() => { load() }, [load])
  const savePath = async (patch: Partial<Path>) => {
    if (!paths) return
    setBusy('path'); setErr('')
    try { const r = await post({ action: 'path.save', track: role, ...paths[role], ...patch }); setPaths(r.paths) } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(null) }
  }
  const toggleModule = async (m: Mod) => {
    const on = m.tracks.indexOf(role) >= 0
    const tracks = on ? m.tracks.filter(t => t !== role) : m.tracks.concat([role])
    setBusy('m' + m.id); setErr('')
    try {
      const r = await fetch('/api/training/modules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', module: { ...m, tracks } }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${r.status}`)
      // Added to the role: everyone already on it gets the lessons now (no email).
      if (!on && m.itemIds.length) await fetch('/api/training/modules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'sync', id: m.id }) }).catch(() => null)
      say(on ? `${m.title.en} taken off ${TRACKS.find(t => t.v === role)?.label}.` : `${m.title.en} added to ${TRACKS.find(t => t.v === role)?.label}.`)
      await load()
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(null) }
  }
  const p = paths?.[role]
  const mine = mods.filter(m => m.tracks.indexOf(role) >= 0)
  const lessons = mine.reduce((s, m) => s + m.itemIds.length, 0)
  return (
    <div className="rounded-2xl border border-line bg-white p-4 mb-4">
      <div className="flex items-center gap-2 flex-wrap">
        <h3 className="text-[14px] font-semibold">Role paths</h3>
        <span className="text-[12px] text-muted">What each role does to be onboarded.</span>
        {busy ? <Loader2 size={13} className="animate-spin text-muted" /> : null}
      </div>
      <div className="flex flex-wrap gap-1.5 mt-2.5">{TRACKS.map(t => <button key={t.v} onClick={() => setRole(t.v)} className={chip(role === t.v)}>{t.label}</button>)}</div>
      {!p ? <div className="text-[12.5px] text-muted mt-3">{err || 'Loading…'}</div> : <div className="mt-3 space-y-3">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-1">Lessons · {mine.length} module{mine.length === 1 ? '' : 's'}, {lessons} lesson{lessons === 1 ? '' : 's'} · tap to add or take off</div>
          <div className="flex flex-wrap gap-1.5">{mods.map((m, i) => <button key={m.id} disabled={!!busy} onClick={() => toggleModule(m)} className={chip(m.tracks.indexOf(role) >= 0)}>{i + 1}. {m.title.en}{m.itemIds.length ? '' : ' (empty)'}</button>)}</div>
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-1">Apps to set up</div>
          <div className="flex flex-wrap gap-1.5">{Object.keys(APP_LABEL).map(a => { const on = p.apps.indexOf(a) >= 0; return <button key={a} disabled={!!busy || (on && p.apps.length === 1)} onClick={() => savePath({ apps: on ? p.apps.filter(x => x !== a) : p.apps.concat([a]) })} className={chip(on)}>{APP_LABEL[a]}</button> })}</div>
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-1">Training inspections · a supervisor inspects their first cleans</div>
          <div className="flex flex-wrap gap-1.5">{[0, 1, 2, 3, 5].map(n => <button key={n} disabled={!!busy} onClick={() => savePath({ inspectFirst: n })} className={chip(p.inspectFirst === n)}>{n === 0 ? 'None' : `First ${n}`}</button>)}</div>
        </div>
        <div className="text-[12px] text-muted">Then they sign the standards. Onboarded is stamped when lessons, apps and the signature are all done.</div>
        {err ? <div className="text-[12px] text-rose-700">{err}</div> : null}
      </div>}
    </div>
  )
}

// ================================================================ the team log
type LogRow = { at: string; personKey: string; name: string; kind: string; detail: any; by: string | null }
const LOG_GROUPS: { v: string; label: string; kinds: string[] }[] = [
  { v: 'all', label: 'All', kinds: [] },
  { v: 'training', label: 'Training', kinds: ['watched', 'completed', 'quiz', 'signed', 'onboarded', 'assigned', 'reset', 'retrained', 'onboard'] },
  { v: 'inspections', label: 'Training inspections', kinds: ['training_inspection'] },
  { v: 'access', label: 'Keys + access', kinds: ['access'] },
  { v: 'profile', label: 'Profile + files', kinds: ['about', 'photo', 'details', 'document', 'step'] },
  { v: 'issues', label: 'Issues', kinds: ['issue', 'retrained'] },
  { v: 'mail', label: 'Emails', kinds: ['invited', 'schedule'] },
]
function describe(r: LogRow, titles: Record<string, string>): string {
  const d = r.detail || {}
  const item = d.itemId ? titles[d.itemId] || 'a lesson' : ''
  switch (r.kind) {
    case 'quiz': return `Quiz ${d.passed ? 'passed' : 'failed'} ${d.score}/${d.total}${item ? ' · ' + item : ''}`
    case 'watched': return `Opened a lesson${item ? ' · ' + item : ''}`
    case 'completed': return `Finished${item ? ' · ' + item : ''}`
    case 'signed': return 'Signed the standards'
    case 'onboarded': return 'Onboarded'
    case 'step': return `App set up · ${APP_LABEL[d.app] || d.app}${d.on === false ? ' (unticked)' : ''}`
    case 'about': return 'About me saved'
    case 'photo': return 'Photo added'
    case 'details': return 'Details updated'
    case 'document': return 'Document added'
    case 'reset': return `Lesson reset · ${(d.items || []).map((i: string) => titles[i] || 'a lesson').join(', ')}`
    case 'assigned': return `Lessons assigned · ${d.items || ''}`
    case 'access': return `${d.returned ? 'Returned' : d.returned === false ? 'Still out' : 'Given'} · ${kindLabel(d.kind)} · ${d.place}${d.label ? ' · ' + d.label : ''}`
    case 'training_inspection': return `Training inspection filed · clean ${d.n} of ${d.of} · ${d.unit}${d.supervisor ? ' · ' + d.supervisor : ''}`
    case 'issue': return 'Issue logged'
    case 'retrained': return 'Retraining finished'
    case 'invited': return 'Invite emailed'
    case 'schedule': return 'Schedule emailed'
    case 'opened': return 'Opened their page'
    default: return r.kind
  }
}
export function TeamLog() {
  const [days, setDays] = useState(30)
  const [group, setGroup] = useState('all')
  const [q, setQ] = useState('')
  const [opens, setOpens] = useState(false)
  const [data, setData] = useState<{ rows: LogRow[]; titles: Record<string, string> } | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    setData(null)
    const kinds = LOG_GROUPS.find(g => g.v === group)?.kinds || []
    get(`log=1&days=${days}${kinds.length ? '&kinds=' + kinds.join(',') : ''}`).then(j => { if (live) { setData(j); setErr('') } }).catch(e => live && setErr(e?.message || String(e)))
    return () => { live = false }
  }, [days, group])
  const rows = useMemo(() => (data?.rows || []).filter(r => (opens || r.kind !== 'opened') && (!q.trim() || r.name.toLowerCase().indexOf(q.trim().toLowerCase()) >= 0)), [data, q, opens])
  const dl = () => download(`team-log-${todayET()}.csv`, csv(([['When', 'Person', 'What', 'By']] as (string | number)[][]).concat(rows.map(r => [r.at.replace('T', ' ').slice(0, 16), r.name, describe(r, data?.titles || {}), r.by || 'them']))))
  return (
    <div className="mt-3">
      <div className="flex items-center gap-1.5 flex-wrap">
        {LOG_GROUPS.map(g => <button key={g.v} onClick={() => setGroup(g.v)} className={chip(group === g.v)}>{g.label}</button>)}
      </div>
      <div className="flex items-center gap-1.5 flex-wrap mt-2">
        {[7, 30, 90].map(n => <button key={n} onClick={() => setDays(n)} className={chip(days === n)}>{n} days</button>)}
        <button onClick={() => setOpens(v => !v)} className={chip(opens)}>Page opens</button>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Person" className={field + ' w-40'} />
        <button onClick={dl} disabled={!rows.length} className={btn('ghost') + ' ml-auto'}><Download size={13} /> Download CSV</button>
      </div>
      {err ? <p className="text-[12.5px] text-rose-700 mt-3">{err}</p> : null}
      {!data && !err ? <div className="flex items-center gap-2 text-muted text-[13px] py-8 justify-center"><Loader2 size={15} className="animate-spin" /> Loading the log…</div> : null}
      {data ? <>
        <H n={rows.length}>Activity</H>
        {!rows.length ? <p className="text-[13px] text-neutral-500 px-1">Nothing in this window.</p> : (
          <Card className="divide-y divide-neutral-100">{rows.slice(0, 600).map((r, i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-1.5 text-[12.5px]">
              <span className="w-28 text-neutral-500 shrink-0 tabular-nums">{dayShort(r.at)} {new Date(r.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>
              <span className="w-36 shrink-0 truncate font-semibold">{r.name}</span>
              <span className="flex-1 min-w-0 truncate">{describe(r, data.titles)}</span>
              <span className="text-neutral-400 shrink-0">{r.by || 'them'}</span>
            </div>
          ))}</Card>
        )}
      </> : null}
    </div>
  )
}

// ================================================================ shirts + keys
type ShirtRow = { key: string; name: string; market: string | null; track: string | null; size: string | null }
type AccessRow = NonNullable<Profile['access']>[number]
const SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL']
export function ShirtsKeys() {
  const [shirts, setShirts] = useState<ShirtRow[] | null>(null)
  const [access, setAccess] = useState<AccessRow[] | null>(null)
  const [accessErr, setAccessErr] = useState('')
  const [market, setMarket] = useState('all')
  const [sel, setSel] = useState<Record<string, boolean>>({})
  const [err, setErr] = useState('')
  useEffect(() => {
    get('shirts=1').then(j => setShirts(j.rows)).catch(e => setErr(e?.message || String(e)))
    get('access=all').then(j => setAccess(j.rows)).catch(e => setAccessErr(e?.message || String(e)))
  }, [])
  const list = (shirts || []).filter(r => market === 'all' || r.market === market)
  const markets = Array.from(new Set((shirts || []).map(r => r.market).filter(Boolean))) as string[]
  const picked = list.filter(r => sel[r.key])
  const counts = (rows: ShirtRow[]) => SIZES.map(s => ({ s, n: rows.filter(r => r.size === s).length }))
  const basis = picked.length ? picked : list
  const missing = list.filter(r => !r.size)
  const dl = () => download(`shirt-sizes-${todayET()}.csv`, csv(
    ([['Name', 'Market', 'Role', 'Size']] as (string | number)[][]).concat(basis.map(r => [r.name, r.market || '', TRACKS.find(t => t.v === r.track)?.label || '', r.size || 'not given']))
      .concat([[], ['Size', 'Count']]).concat(counts(basis).filter(c => c.n).map(c => [c.s, c.n])).concat(basis.some(r => !r.size) ? [['not given', basis.filter(r => !r.size).length]] : []),
  ))
  const nameOf: Record<string, string> = {}
  for (const r of shirts || []) nameOf[r.key] = r.name
  const out = (access || []).filter(a => !a.returnedOn)
  const dlAccess = () => download(`keys-access-${todayET()}.csv`, csv(([['Person', 'Type', 'Building / unit', 'Which', 'Given', 'Given by', 'Returned', 'Note']] as (string | number)[][]).concat((access || []).map(a => [nameOf[a.personKey] || a.personKey.replace(/^crew:/, ''), kindLabel(a.kind), a.place, a.label || '', a.givenOn, a.givenBy || '', a.returnedOn || '', a.note || '']))))
  return (
    <div className="mt-3">
      <H right={<button onClick={dl} disabled={!basis.length} className={btn('ghost')}><Download size={13} /> Download {picked.length ? `${picked.length} selected` : 'all'}</button>}>Shirt sizes</H>
      {err ? <p className="text-[12.5px] text-rose-700">{err}</p> : null}
      {!shirts && !err ? <div className="flex items-center gap-2 text-muted text-[13px] py-6 justify-center"><Loader2 size={15} className="animate-spin" /> Loading…</div> : null}
      {shirts ? <>
        <div className="flex items-center gap-1.5 flex-wrap mb-2">
          {['all'].concat(markets).map(m => <button key={m} onClick={() => { setMarket(m); setSel({}) }} className={chip(market === m)}>{m === 'all' ? 'Everyone' : m}</button>)}
          <button onClick={() => { const n: Record<string, boolean> = {}; for (const r of list) if (r.size) n[r.key] = true; setSel(n) }} className={chip(false)}>Select with a size</button>
          {picked.length ? <button onClick={() => setSel({})} className={chip(false)}>Clear</button> : null}
        </div>
        <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 mb-3">
          {counts(basis).map(c => <Card key={c.s} className="px-3 py-2 text-center"><div className="text-[11px] font-semibold text-muted">{c.s}</div><div className="text-[20px] font-bold tabular-nums">{c.n}</div></Card>)}
          <Card className="px-3 py-2 text-center"><div className="text-[11px] font-semibold text-muted">No size</div><div className="text-[20px] font-bold tabular-nums text-amber-700">{basis.filter(r => !r.size).length}</div></Card>
        </div>
        <p className="text-[12px] text-muted px-1 mb-2">{picked.length ? `${picked.length} selected for the order.` : 'Tap people to pick who is in this order, or download everyone.'}{missing.length ? ` ${missing.length} have not given a size yet (they add it in About me).` : ''}</p>
        <Card className="divide-y divide-neutral-100">{list.map(r => (
          <button key={r.key} type="button" onClick={() => setSel(s => ({ ...s, [r.key]: !s[r.key] }))} className="w-full text-left flex items-center gap-3 px-4 py-2 text-[13px] hover:bg-neutral-50">
            <span className={`w-5 h-5 rounded-md border inline-flex items-center justify-center shrink-0 ${sel[r.key] ? 'bg-ink border-ink text-white' : 'border-neutral-300 text-transparent'}`}><Check size={12} /></span>
            <Shirt size={14} className="text-neutral-400 shrink-0" />
            <span className="flex-1 min-w-0 truncate font-semibold">{r.name}</span>
            <span className="text-[12px] text-neutral-500 shrink-0 hidden sm:inline">{[r.market, TRACKS.find(t => t.v === r.track)?.label].filter(Boolean).join(' · ')}</span>
            {r.size ? <Tag tone="sky">{r.size}</Tag> : <Tag tone="amber">No size</Tag>}
          </button>
        ))}</Card>
      </> : null}

      <H n={out.length} right={<button onClick={dlAccess} disabled={!(access || []).length} className={btn('ghost')}><Download size={13} /> Download</button>}>Keys + access out</H>
      {accessErr ? <p className="text-[12.5px] text-rose-700">{accessErr}</p> : null}
      {access && !out.length ? <p className="text-[13px] text-neutral-500 px-1">Nothing out. Give keys, fobs and building apps from a person's Record tab.</p> : null}
      {out.length ? <Card className="divide-y divide-neutral-100">{out.map(a => (
        <div key={a.id} className="flex items-center gap-2.5 px-4 py-2 text-[13px]">
          <KeyRound size={14} className="text-neutral-400 shrink-0" />
          <span className="w-36 shrink-0 truncate font-semibold">{nameOf[a.personKey] || a.personKey.replace(/^crew:/, '')}</span>
          <Tag>{kindLabel(a.kind)}</Tag>
          <span className="flex-1 min-w-0 truncate">{a.place}{a.label ? ` · ${a.label}` : ''}</span>
          <span className="text-[12px] text-neutral-500 shrink-0">Given {dayShort(a.givenOn)}</span>
        </div>
      ))}</Card> : null}
    </div>
  )
}

