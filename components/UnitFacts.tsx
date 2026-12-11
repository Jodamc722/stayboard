'use client'
// PROPERTY FAQ — UNIT FACTS (Jon, 2026-12-09: "FAQ should have wifi, past 5 door codes, programing codes if
// applicable. Property details, address, parking details. any quirks about the property … last inspection
// date, and if anything is missing it should create an inspection with those questions"). /faq → Unit facts.
//
// Buildings first, then a building's units, then one unit's card. Every field says where it came from.
// Codes and the Wi-Fi password are never in the page: Reveal asks for the vault PIN (people set to Direct
// only) and each reveal is logged. "Missing" shows units with open questions; the inspection date is red
// when it is missing or older than 90 days.
// Owner only, below: the "Unit facts check" inspections (review, create, read answers back) and Code
// sharing — who any agent, Eve included, may give a code to.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { QuestionsForYou, AskingPanel } from '@/components/FactQuestions'
import { Loader2, Search, Eye, EyeOff, RefreshCw, Building2, ChevronLeft, ShieldCheck, ClipboardList, PlayCircle } from 'lucide-react'
import { linkify, splitUnitQuirks, splitBuildingQuirks, type FaqVideo } from '@/lib/faq-videos'

type Unit = { listing_id: string; building: string | null; unit: string | null; nickname: string | null; bedrooms: number | null; bathrooms: number | null; max_guests: number | null; wifi_name: string | null; has_wifi_password: boolean; has_door_code: boolean; has_program_code: boolean; last_inspection_at: string | null; open_questions: { key: string; question: string }[]; parking: string | null; check_in_steps: string | null; quirks: { text: string; source?: string; at?: string }[]; updated_at: string }
type Bld = { building: string; address: string | null; market: string | null; cleaner: string | null; parking: string | null; access_type: string | null; quirks: string | null; contacts: string | null; units: number | null; updated_at: string }
type Fact = { key: string; group: string; question: string; answer: string | null; sameAs: string | null; photos: string[]; source: string | null; at: string }
type Detail = { unit: any; secrets: { kind: string; updated_at: string }[]; history: { id?: string; kind: string; first_seen_at: string; replaced_at: string | null; baseline?: boolean }[]; checks: any[]; facts?: { unit: Fact[]; building: Fact[] } }

const LABEL: Record<string, string> = { wifi_password: 'Wi-Fi password', door_code: 'Door code', program_code: 'Programming code', building_code: 'Building code', backup_code: 'Backup code' }
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
const stale = (d: string | null) => !d || (Date.parse(today()) - Date.parse(d)) / 86400000 > 90
const shortDay = (d: string | null | undefined) => (d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '')
const ago = (iso: string | null | undefined) => { if (!iso) return ''; const d = Math.round((Date.now() - Date.parse(iso)) / 86400000); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago` }
const srcLabel = (s: string | undefined) => (!s ? '' : s.startsWith('breezeway:') ? 'from a Breezeway check' : s.startsWith('form:') ? 'from the Breezeway form' : s.startsWith('person:') ? 'from ' + s.slice(7) : s.startsWith('slack:') ? 'from Slack' : s === 'guesty:custom' ? 'from a Guesty custom field' : s === 'guesty' ? 'from Guesty' : s)
const ghost = 'inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:bg-app disabled:opacity-50'
const input = 'rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px]'

function Field({ label, src, children }: { label: string; src?: string; children: ReactNode }) {
  return (
    <div className="py-2 border-b border-line/60 last:border-0">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted flex gap-2">{label}{src ? <span className="normal-case tracking-normal font-normal">{srcLabel(src)}</span> : null}</div>
      <div className="text-[13.5px] text-ink mt-0.5 whitespace-pre-line">{children}</div>
    </div>
  )
}

function Secret({ listingId, kind, historyId, label, canReveal }: { listingId: string; kind?: string; historyId?: string; label: string; canReveal: boolean }) {
  const [val, setVal] = useState<string | null>(null)
  const [ask, setAsk] = useState(false)
  const [pin, setPin] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const reveal = async (code: string) => {
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/faq/facts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reveal', listingId, kind, historyId, code }) })
      const j = await r.json()
      if (j.ok) { setVal(j.secret); setAsk(false); setPin(''); setTimeout(() => setVal(null), 60_000) }
      else if (r.status === 403 && /PIN/i.test(j.error || '') && !code) setAsk(true)
      else setErr(j.error || 'Could not reveal.')
    } catch (e: any) { setErr(e?.message || 'Could not reveal.') } finally { setBusy(false) }
  }
  if (!canReveal) return <span className="text-muted">On file · codes on this page are for people set to Direct</span>
  if (val) return <span className="inline-flex items-center gap-2"><code className="rounded bg-app px-1.5 py-0.5 font-semibold tracking-wider">{val}</code><button onClick={() => setVal(null)} className="text-muted hover:text-ink" title="Hide"><EyeOff size={14} /></button><span className="text-[11px] text-muted">hides in a minute · logged</span></span>
  return (
    <span className="inline-flex items-center gap-2 flex-wrap">
      <span className="text-muted">••••</span>
      {ask ? (
        <form onSubmit={e => { e.preventDefault(); reveal(pin) }} className="inline-flex items-center gap-1.5">
          <input type="password" autoFocus value={pin} onChange={e => setPin(e.target.value)} placeholder="Vault PIN" className={input + ' w-28'} />
          <button disabled={busy || !pin} className={ghost}>{busy ? <Loader2 size={12} className="animate-spin" /> : null} Reveal</button>
        </form>
      ) : <button onClick={() => reveal('')} disabled={busy} className={ghost}>{busy ? <Loader2 size={12} className="animate-spin" /> : <Eye size={12} />} Reveal {label.toLowerCase()}</button>}
      {err ? <span className="text-[12px] text-rose-700">{err}</span> : null}
    </span>
  )
}

function UnitCard({ id, canReveal, onBack }: { id: string; canReveal: boolean; onBack: () => void }) {
  const [d, setD] = useState<Detail | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { fetch('/api/faq/facts?listingId=' + encodeURIComponent(id), { cache: 'no-store' }).then(r => r.json()).then(j => { if (j.ok) setD(j); else setErr(j.error || 'Could not load') }).catch(e => setErr(String(e))) }, [id])
  if (err) return <div className="text-[13px] text-rose-700">{err}</div>
  if (!d) return <div className="text-[13px] text-muted flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading the unit…</div>
  const u = d.unit
  if (!u) return <div className="text-[13px] text-muted">This unit is not in the FAQ yet.</div>
  const src = (u.sources || {}) as Record<string, string>
  const has = new Set(d.secrets.map(s => s.kind))
  const hist = (k: string) => d.history.filter(h => h.kind === k)
  return (
    <div>
      <button onClick={onBack} className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-muted hover:text-ink mb-3"><ChevronLeft size={14} /> {u.building || 'Back'}</button>
      <div className="rounded-2xl border border-line bg-white px-4 py-3 max-w-3xl">
        <div className="text-[20px] font-bold text-ink">{u.nickname || u.unit || u.listing_id}</div>
        <div className="text-[12.5px] text-muted">{[u.bedrooms != null ? u.bedrooms + ' BR' : '', u.bathrooms != null ? u.bathrooms + ' BA' : '', u.max_guests ? 'sleeps ' + u.max_guests : ''].filter(Boolean).join(' · ')} · updated {ago(u.updated_at)}</div>
        {Array.isArray(u.open_questions) && u.open_questions.length ? (
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">
            <div className="font-semibold mb-1">Still missing ({u.open_questions.length})</div>
            <ul className="list-disc pl-5 space-y-0.5">{u.open_questions.map((q: any) => <li key={q.key}>{q.question}</li>)}</ul>
          </div>
        ) : null}
        <div className="mt-2">
          <Field label="Address" src={src.address}>{u.address || <span className="text-muted">Not on file</span>}</Field>
          <Field label="Last inspection" src={u.last_inspection_source || undefined}><span className={stale(u.last_inspection_at) ? 'text-rose-700 font-semibold' : ''}>{u.last_inspection_at ? shortDay(u.last_inspection_at) : 'None on record'}{stale(u.last_inspection_at) ? ' · over 90 days or missing' : ''}</span></Field>
          {u.last_ac_filter_at ? <Field label="A/C filter changed" src={src.last_ac_filter_at}>{shortDay(u.last_ac_filter_at)}</Field> : null}
          <Field label="Wi-Fi" src={src.wifi_name}>{u.wifi_name ? <>{u.wifi_name}<div className="mt-1">{has.has('wifi_password') ? <Secret listingId={u.listing_id} kind="wifi_password" label="Password" canReveal={canReveal} /> : <span className="text-muted">No password on file</span>}</div></> : <span className="text-muted">Not on file</span>}</Field>
          {(['door_code', 'program_code', 'building_code', 'backup_code'] as const).filter(k => has.has(k) || hist(k).length).map(k => (
            <Field key={k} label={LABEL[k]} src={src[k]}>
              {has.has(k) ? <Secret listingId={u.listing_id} kind={k} label={LABEL[k]} canReveal={canReveal} /> : <span className="text-muted">None now</span>}
              {hist(k).filter(h => h.replaced_at).length ? (
                <div className="mt-1.5 text-[12px] text-muted">
                  <div className="font-semibold">Before that</div>
                  <ul className="space-y-1 mt-0.5">{hist(k).filter(h => h.replaced_at).slice(0, 4).map(h => <li key={h.id} className="flex items-center gap-2 flex-wrap"><span className="w-40">{h.baseline ? 'On file by ' : ''}{shortDay(h.first_seen_at)} → {shortDay(h.replaced_at)}</span>{h.id ? <Secret listingId={u.listing_id} historyId={h.id} label="code" canReveal={canReveal} /> : null}</li>)}</ul>
                </div>
              ) : null}
            </Field>
          ))}
          <Field label="Getting in" src={src.check_in_steps}>{u.check_in_steps || <span className="text-muted">Not on file</span>}</Field>
          <Field label="Parking" src={src.parking}>{u.parking || <span className="text-muted">Not on file</span>}</Field>
          {(() => { const sq = splitUnitQuirks(u.quirks as any[]); return (<>
            {sq.videos.length ? <Field label="Videos"><VideoList videos={sq.videos} /></Field> : null}
            <Field label="Quirks">{sq.other.length ? <ul className="space-y-1">{sq.other.map((q: any, i: number) => <li key={i}><Linked text={q.text} /><span className="text-[11px] text-muted"> · {srcLabel(q.source)} {ago(q.at)}</span></li>)}</ul> : <span className="text-muted">None recorded yet</span>}</Field>
          </>) })()}
          {(d.facts?.building || []).length || (d.facts?.unit || []).length ? (
            <div className="pt-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">For guest issues</div>
              {(d.facts?.building || []).concat(d.facts?.unit || []).map(f => (
                <Field key={f.key} label={f.group + (d.facts?.building.includes(f) ? ' · building' : '')}>
                  <div className="text-[12px] text-muted">{f.question}</div>
                  <div>{f.answer || (f.sameAs ? 'Same as unit ' + f.sameAs : '')}{f.sameAs && f.answer ? <span className="text-[11px] text-muted"> (same as {f.sameAs})</span> : null}</div>
                  {f.photos.length ? <div className="flex gap-1.5 mt-1 flex-wrap">{f.photos.map((p, i) => <a key={i} href={p} target="_blank" rel="noreferrer"><img src={p} alt="" className="h-16 w-16 rounded-lg object-cover border border-line" /></a>)}</div> : null}
                  <div className="text-[11px] text-muted">{f.source ? 'from ' + f.source.replace(/^(person|slack|form):/, '') : ''} · {ago(f.at)}</div>
                </Field>
              ))}
            </div>
          ) : null}
          {u.house_manual ? <Field label="House manual" src={src.house_manual}><details><summary className="cursor-pointer text-[12.5px] text-muted">Show</summary>{u.house_manual}</details></Field> : null}
        </div>
        {d.checks.length ? <div className="mt-2 text-[12px] text-muted">Unit facts checks: {d.checks.map((c: any) => `${shortDay(c.created_at)} (${c.status})`).join(', ')}</div> : null}
      </div>
    </div>
  )
}

function ChecksPanel() {
  const [drafts, setDrafts] = useState<any[] | null>(null)
  const [pick, setPick] = useState<Set<string>>(new Set())
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const load = useCallback(() => fetch('/api/faq/facts?view=checks', { cache: 'no-store' }).then(r => r.json()).then(j => setDrafts(j.drafts || [])).catch(() => setDrafts([])), [])
  useEffect(() => { load() }, [load])
  const post = async (body: any, key: string) => {
    setBusy(key); setNote('')
    try { const j = await fetch('/api/faq/facts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()); setNote(j.ok === false ? (j.error || (j.errors || []).join('; ')) : JSON.stringify(Object.fromEntries(Object.entries(j).filter(([k]) => k !== 'ok')))); await load() }
    catch (e: any) { setNote(String(e?.message || e)) } finally { setBusy(''); setConfirm(false) }
  }
  const open = (drafts || []).filter(d => !d.open)
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <div className="flex items-center gap-2 flex-wrap mb-2">
        <ClipboardList size={16} /><span className="text-[14px] font-bold text-ink">Unit facts checks</span>
        <span className="text-[12px] text-muted">One Breezeway inspection per unit, asking only what it is missing. Nothing is sent until you create them.</span>
      </div>
      <div className="flex gap-2 flex-wrap mb-3">
        <button onClick={() => post({ action: 'build', dryRun: true }, 'dry')} disabled={!!busy} className={ghost}>{busy === 'dry' ? <Loader2 size={12} className="animate-spin" /> : null} Rebuild (dry run)</button>
        <button onClick={() => post({ action: 'build' }, 'build')} disabled={!!busy} className={ghost}>{busy === 'build' ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Rebuild from Guesty</button>
        <button onClick={() => post({ action: 'checks.sync' }, 'sync')} disabled={!!busy} className={ghost}>{busy === 'sync' ? <Loader2 size={12} className="animate-spin" /> : null} Read answers from finished checks</button>
      </div>
      {note ? <div className="text-[12px] text-muted mb-2 break-words">{note}</div> : null}
      {!drafts ? <div className="text-[12.5px] text-muted">Loading…</div> : !drafts.length ? <div className="text-[12.5px] text-muted">No unit is missing anything (or the FAQ has not been built yet).</div> : (
        <>
          <div className="flex items-center gap-2 mb-2 text-[12.5px]">
            <button onClick={() => setPick(pick.size === open.length ? new Set() : new Set(open.map(d => d.listingId)))} className="font-semibold text-ink hover:underline">{pick.size === open.length ? 'Clear' : `Select all ${open.length}`}</button>
            <span className="text-muted">{pick.size} picked · {drafts.length - open.length} already have a check open</span>
            {pick.size ? (confirm
              ? <span className="ml-auto inline-flex items-center gap-2"><span>Create {pick.size} inspection{pick.size === 1 ? '' : 's'} in Breezeway?</span><button onClick={() => setConfirm(false)} className={ghost}>Not yet</button><button onClick={() => post({ action: 'checks.create', listingIds: Array.from(pick), confirm: true }, 'create')} disabled={!!busy} className="rounded-lg bg-ink text-white px-2.5 py-1.5 text-[12px] font-semibold">{busy === 'create' ? 'Creating…' : 'Yes, create them'}</button></span>
              : <button onClick={() => setConfirm(true)} className="ml-auto rounded-lg bg-ink text-white px-2.5 py-1.5 text-[12px] font-semibold">Create {pick.size}…</button>) : null}
          </div>
          <ul className="max-h-96 overflow-y-auto divide-y divide-line/60 border border-line rounded-xl">
            {drafts.map(d => (
              <li key={d.listingId} className="flex items-start gap-2 px-3 py-2 text-[12.5px]">
                <input type="checkbox" disabled={d.open} checked={pick.has(d.listingId)} onChange={() => { const n = new Set(pick); n.has(d.listingId) ? n.delete(d.listingId) : n.add(d.listingId); setPick(n) }} className="mt-0.5" />
                <div className="flex-1 min-w-0"><div className="font-semibold text-ink">{d.nickname || d.unit || d.listingId} <span className="font-normal text-muted">{d.building}</span>{d.open ? <span className="ml-1 text-amber-700">· check open</span> : null}</div><div className="text-muted">{d.questions.filter((q: any) => q.key !== 'other').map((q: any) => q.key).join(', ')}</div></div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function SharingPanel() {
  const [d, setD] = useState<{ ready: boolean; rows: any[]; enforced: boolean; log: any[] } | null>(null)
  const [f, setF] = useState({ name: '', email: '', phone: '', slack_id: '', access_role: '', scope: 'all', building: '' })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const load = useCallback(() => fetch('/api/faq/facts?view=sharing', { cache: 'no-store' }).then(r => r.json()).then(j => setD(j)).catch(() => {}), [])
  useEffect(() => { load() }, [load])
  const post = async (body: any, key: string) => {
    setBusy(key); setErr('')
    try { const j = await fetch('/api/faq/facts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()); if (j.ok === false) setErr(j.error || 'Did not save.'); else await load(); return j.ok !== false }
    catch (e: any) { setErr(String(e?.message || e)); return false } finally { setBusy('') }
  }
  if (!d) return null
  const active = d.rows.filter(r => !r.revoked_at)
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <div className="flex items-center gap-2 flex-wrap mb-1">
        <ShieldCheck size={16} /><span className="text-[14px] font-bold text-ink">Code sharing</span>
        <span className="text-[12px] text-muted">Agents can read door codes; they may give one only to the people here. Every give and refusal is logged.</span>
      </div>
      {!d.ready ? <div className="text-[12.5px] text-amber-800">The list is not set up yet (migration 192).</div> : (
        <>
          <div className="flex items-center gap-2 my-2 text-[12.5px]">
            <span className={d.enforced ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>{d.enforced ? 'Enforced: anyone not on the list is refused' : 'Not enforced yet: checks are logged, nobody is refused'}</span>
            <button onClick={() => post({ action: 'share.enforce', on: !d.enforced }, 'enf')} disabled={!!busy} className={ghost + ' ml-auto'}>{d.enforced ? 'Stop enforcing' : 'Start enforcing'}</button>
          </div>
          <ul className="divide-y divide-line/60 border border-line rounded-xl mb-3">
            {active.map(r => (
              <li key={r.id} className="flex items-center gap-2 px-3 py-2 text-[12.5px]">
                <span className="font-semibold text-ink">{r.name || r.email || r.access_role}</span>
                <span className="text-muted truncate">{[r.email, r.phone, r.slack_id, r.access_role ? 'role: ' + r.access_role : '', r.scope === 'building' ? 'only ' + r.building : 'all buildings'].filter(Boolean).join(' · ')}</span>
                <button onClick={() => post({ action: 'share.revoke', id: r.id }, 'rv' + r.id)} disabled={!!busy} className="ml-auto text-[12px] font-semibold text-muted hover:text-rose-700">Revoke</button>
              </li>
            ))}
            {!active.length ? <li className="px-3 py-2 text-[12.5px] text-muted">Nobody yet.</li> : null}
          </ul>
          <form onSubmit={async e => { e.preventDefault(); if (await post({ action: 'share.add', ...f }, 'add')) setF({ name: '', email: '', phone: '', slack_id: '', access_role: '', scope: 'all', building: '' }) }} className="flex gap-2 flex-wrap items-center">
            <input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} placeholder="Name" className={input + ' w-32'} />
            <input value={f.email} onChange={e => setF({ ...f, email: e.target.value })} placeholder="Email" className={input + ' w-48'} />
            <input value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} placeholder="Phone" className={input + ' w-32'} />
            <input value={f.slack_id} onChange={e => setF({ ...f, slack_id: e.target.value })} placeholder="Slack id" className={input + ' w-28'} />
            <input value={f.access_role} onChange={e => setF({ ...f, access_role: e.target.value })} placeholder="or a role (cs)" className={input + ' w-28'} />
            <select value={f.scope} onChange={e => setF({ ...f, scope: e.target.value })} className={input}><option value="all">All buildings</option><option value="building">One building</option></select>
            {f.scope === 'building' ? <input value={f.building} onChange={e => setF({ ...f, building: e.target.value })} placeholder="Building" className={input + ' w-32'} /> : null}
            <button disabled={!!busy} className="rounded-lg bg-ink text-white px-3 py-1.5 text-[12.5px] font-semibold">Add</button>
            {err ? <span className="text-[12px] text-rose-700">{err}</span> : null}
          </form>
          {d.log.length ? (
            <details className="mt-3"><summary className="cursor-pointer text-[12px] font-semibold text-muted">Latest shares and refusals ({d.log.length})</summary>
              <ul className="mt-2 space-y-1 text-[12px]">{d.log.map(l => <li key={l.id} className={l.allowed ? 'text-ink' : 'text-rose-700'}>{new Date(l.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {l.agent} · {l.asker_name || l.asker || 'someone'} · {l.unit || l.listing_id || ''} · {l.allowed ? 'given' : 'refused'}{l.reason ? ' · ' + l.reason : ''}</li>)}</ul>
            </details>
          ) : null}
        </>
      )}
    </div>
  )
}

export function UnitFacts() {
  const [data, setData] = useState<{ ready: boolean; buildings: Bld[]; units: Unit[]; owner: boolean; canReveal: boolean; error?: string } | null>(null)
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [missing, setMissing] = useState(false)
  const [building, setBuilding] = useState<string | null>(null)
  const [unit, setUnit] = useState<string | null>(null)
  useEffect(() => { fetch('/api/faq/facts', { cache: 'no-store' }).then(r => r.json()).then(j => { if (j.ok) setData(j); else setErr(j.error || 'Could not load') }).catch(e => setErr(String(e))) }, [])
  const units = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (data?.units || []).filter(u => (!missing || (u.open_questions || []).length || stale(u.last_inspection_at)) && (!s || [u.nickname, u.unit, u.building, u.wifi_name].join(' ').toLowerCase().includes(s)))
  }, [data, q, missing])
  if (err) return <div className="text-[13px] text-rose-700">{err}</div>
  if (!data) return <div className="text-[13px] text-muted flex items-center gap-2 py-8"><Loader2 size={14} className="animate-spin" /> Loading unit facts…</div>
  if (!data.ready) return <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">Unit facts are not set up yet ({data.error || 'migration 192'}). The Q&A desk works already.</div>
  if (unit) return <UnitCard id={unit} canReveal={data.canReveal} onBack={() => setUnit(null)} />
  const byB = new Map<string, Unit[]>()
  for (const u of units) { const b = u.building || 'Other'; byB.set(b, (byB.get(b) || []).concat([u])) }
  const bInfo = (b: string) => data.buildings.find(x => x.building === b)
  const shownB = building ? [building] : Array.from(byB.keys()).sort()
  return (
    <div className="space-y-4">
      <QuestionsForYou owner={data.owner} />
      <div className="flex gap-2 flex-wrap items-center">
        {building ? <button onClick={() => setBuilding(null)} className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-muted hover:text-ink"><ChevronLeft size={14} /> All buildings</button> : null}
        <label className="flex-1 min-w-[12rem] flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-2"><Search size={14} className="text-muted" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search units, buildings, Wi-Fi names" className="w-full bg-transparent text-[14px] outline-none" /></label>
        <button onClick={() => setMissing(!missing)} className={'rounded-full border px-3 py-1.5 text-[12.5px] font-semibold ' + (missing ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line')}>Missing</button>
      </div>
      {shownB.map(b => {
        const us = byB.get(b) || []
        if (!us.length) return null
        const info = bInfo(b)
        return (
          <section key={b}>
            <button onClick={() => setBuilding(building ? null : b)} className="flex items-baseline gap-2 mb-1.5 text-left"><Building2 size={14} className="text-muted self-center" /><span className="text-[15px] font-bold text-ink">{b}</span><span className="text-[12px] text-muted">{us.length} unit{us.length === 1 ? '' : 's'}{info?.access_type ? ' · ' + info.access_type : ''}{info?.cleaner ? ' · ' + info.cleaner + ' cleaning' : ''}</span></button>
            {building && info ? (
              <div className="rounded-xl border border-line bg-white px-3 py-2 mb-2 text-[12.5px] max-w-3xl">
                {info.address ? <div><b>Address</b> {info.address}</div> : null}
                {info.parking ? <div className="mt-1 whitespace-pre-line"><b>Parking</b> {info.parking}</div> : null}
                {(() => { const bq = splitBuildingQuirks(info.quirks); return (<>
                  {bq.rest ? <div className="mt-1 whitespace-pre-line"><b>Quirks</b> <Linked text={bq.rest} /></div> : null}
                  {bq.videos.length ? <div className="mt-1"><b>Videos</b><VideoList videos={bq.videos} /></div> : null}
                </>) })()}
                {info.contacts ? <div className="mt-1 whitespace-pre-line"><b>Contacts</b> {info.contacts}</div> : null}
              </div>
            ) : null}
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {us.sort((a, z) => String(a.unit || a.nickname).localeCompare(String(z.unit || z.nickname))).map(u => (
                <button key={u.listing_id} onClick={() => setUnit(u.listing_id)} className="text-left rounded-xl border border-line bg-white px-3 py-2 hover:border-ink">
                  <div className="text-[13.5px] font-semibold text-ink truncate">{u.nickname || u.unit}</div>
                  <div className="text-[11.5px] text-muted flex flex-wrap gap-x-2">
                    <span>{u.wifi_name ? 'Wi-Fi ✓' : 'Wi-Fi —'}</span><span>{u.has_door_code ? 'Code ✓' : 'Code —'}</span><span>{u.parking ? 'Parking ✓' : 'Parking —'}</span>
                    <span className={stale(u.last_inspection_at) ? 'text-rose-700 font-semibold' : ''}>{u.last_inspection_at ? 'Inspected ' + shortDay(u.last_inspection_at) : 'No inspection'}</span>
                  </div>
                  {(u.open_questions || []).length ? <div className="text-[11.5px] text-amber-700 mt-0.5">{u.open_questions.length} missing</div> : null}
                </button>
              ))}
            </div>
          </section>
        )
      })}
      {data.owner ? <div className="grid lg:grid-cols-2 gap-3 pt-4 border-t border-line"><AskingPanel /><ChecksPanel /><SharingPanel /></div> : null}
    </div>
  )
}

// FAQ videos (Jon 12-11): how-to videos filed as "Video: <title> (date) <link>" quirks, shown as a list that opens in a new tab.
function VideoList({ videos }: { videos: FaqVideo[] }) {
  return (
    <ul className="space-y-1 mt-0.5">{videos.map((v, i) => (
      <li key={i}><a href={v.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-ink hover:underline"><PlayCircle size={14} className="text-sky-700 shrink-0" /><span>{v.title}</span>{v.date ? <span className="text-[11px] text-muted">{v.date}</span> : null}</a></li>
    ))}</ul>
  )
}

function Linked({ text }: { text: string }) {
  return <>{linkify(text).map((g, i) => 'url' in g ? <a key={i} href={g.url} target="_blank" rel="noopener noreferrer" className="underline break-all">{g.url}</a> : <span key={i}>{g.text}</span>)}</>
}
