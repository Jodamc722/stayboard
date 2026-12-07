'use client'
// THE MANAGER VIEW (Jon, 2026-12-07): "there should be a manager view on the team page where the portals
// live, where you can filter by team member, etc." The whole team on one screen:
//
//   a strip of team totals · filters (market, team, a name search) · one row per person with their numbers,
//   every column sortable · tap a person to filter the inspection reports underneath to them · Profile and
//   Portal on every row.
//
// Numbers are the same ones on a person's own page (lib/team-portal teamOverview). Buttons, no drop-downs.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, ExternalLink, X, ArrowUp, ArrowDown, RefreshCw } from 'lucide-react'

type P = {
  key: string; name: string; code: string; market: string | null; track: string | null; title: string | null; agency: string | null
  hasEmail: boolean; invited: boolean; onboarded: boolean
  cleans30: number; turns: number; late: number; onTime: number | null
  inspected30: number; inspPass: number | null; misses30: number; did30: number
  hoursThisWeek: number | null; hoursLastWeek: number | null
  trainingDone: number; trainingTotal: number; trainingLate: number; lastClean: string | null
}
type R = { id: string; at: string; unit: string; name: string; inspector: string | null; cleaner: string | null; score: number | null; passRate: number | null; misses: number | null; url: string | null; cleanerKey: string | null; inspectorKey: string | null }
type Data = { ok: boolean; today: string; hoursOk: boolean; people: P[]; reports: R[]; error?: string }
type SortKey = 'name' | 'cleans30' | 'onTime' | 'inspected30' | 'inspPass' | 'did30' | 'hoursThisWeek' | 'training'

const TRACK: Record<string, string> = { housekeeping: 'Housekeeping', maintenance: 'Maintenance', ops: 'Supervisors / Ops', ccs_admin: 'CCS + Admin' }
const marketOf = (m: string | null) => /brow/i.test(m || '') ? 'Broward' : /miami/i.test(m || '') ? 'Miami' : /north|vendor/i.test(m || '') ? 'North' : 'Other'
const pct = (n: number | null) => n == null ? '—' : `${Math.round(n * 100)}%`
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })
const chip = (on: boolean) => `rounded-full border px-3 py-1 text-[12.5px] font-semibold transition ${on ? 'bg-ink border-ink text-white' : 'bg-white border-line text-ink hover:bg-app'}`

export function TeamManagerView({ onProfile }: { onProfile: (key: string) => void }) {
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [market, setMarket] = useState('All')
  const [track, setTrack] = useState('all')
  const [q, setQ] = useState('')
  const [who, setWho] = useState<string | null>(null)
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: 'name', dir: 1 })
  const [role, setRole] = useState<'any' | 'cleaned' | 'inspected'>('any')
  const [all, setAll] = useState(false)

  const load = useCallback(async () => {
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/training/member?overview=1', { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${r.status}`)
      setData(j)
    } catch (e: any) { setErr(e?.message || String(e)) } finally { setBusy(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const people = useMemo(() => {
    const list = (data?.people || []).filter(p => (market === 'All' || marketOf(p.market) === market) && (track === 'all' || p.track === track) && (!q.trim() || p.name.toLowerCase().indexOf(q.trim().toLowerCase()) >= 0))
    const val = (p: P): number | string => sort.k === 'name' ? p.name.toLowerCase() : sort.k === 'training' ? (p.trainingTotal ? p.trainingDone / p.trainingTotal : -1) : ((p as any)[sort.k] ?? -1)
    return list.slice().sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : a.name.localeCompare(b.name)) * sort.dir })
  }, [data, market, track, q, sort])
  const keys = useMemo(() => { const s: Record<string, boolean> = {}; for (const p of people) s[p.key] = true; return s }, [people])
  const sel = who && data ? data.people.find(p => p.key === who) || null : null
  const reports = useMemo(() => (data?.reports || []).filter(r => {
    const c = r.cleanerKey, i = r.inspectorKey
    if (who) return role === 'cleaned' ? c === who : role === 'inspected' ? i === who : (c === who || i === who)
    return role === 'cleaned' ? !!(c && keys[c]) : role === 'inspected' ? !!(i && keys[i]) : !!((c && keys[c]) || (i && keys[i]))
  }), [data, who, keys, role])

  if (err) return <p className="text-[13px] text-rose-700 py-6">{err} <button onClick={load} className="underline font-semibold">Try again</button></p>
  if (!data) return <div className="py-16 flex justify-center"><Loader2 className="animate-spin text-muted" /></div>

  const sum = (f: (p: P) => number) => people.reduce((s, p) => s + f(p), 0)
  const turns = sum(p => p.turns), late = sum(p => p.late)
  const passed = people.filter(p => p.inspPass != null)
  const tracks = Array.from(new Set(data.people.map(p => p.track).filter(Boolean))) as string[]
  const markets = ['All'].concat(['Miami', 'Broward', 'North', 'Other'].filter(m => data.people.some(p => marketOf(p.market) === m)))
  const Th = ({ k, children, right }: { k: SortKey; children: React.ReactNode; right?: boolean }) => (
    <th className={`px-2.5 py-2 font-semibold whitespace-nowrap ${right ? 'text-right' : 'text-left'}`}>
      <button type="button" onClick={() => setSort(s => s.k === k ? { k, dir: (s.dir === 1 ? -1 : 1) as 1 | -1 } : { k, dir: (k === 'name' ? 1 : -1) as 1 | -1 })} className={`inline-flex items-center gap-1 hover:text-ink ${sort.k === k ? 'text-ink' : ''}`}>{children}{sort.k === k ? (sort.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />) : null}</button>
    </th>
  )
  const Stat = ({ label, value, sub }: { label: string; value: string; sub?: string }) => (
    <div className="rounded-xl border border-line bg-white px-3.5 py-2.5 min-w-[8.5rem] flex-1">
      <div className="text-[10.5px] font-bold uppercase tracking-wider text-muted">{label}</div>
      <div className="text-[22px] font-semibold text-ink tabular-nums leading-tight">{value}</div>
      {sub ? <div className="text-[11.5px] text-muted">{sub}</div> : null}
    </div>
  )
  const shown = all ? reports : reports.slice(0, 30)

  return (
    <div>
      <div className="flex gap-2 flex-wrap mb-3">
        <Stat label="People" value={String(people.length)} sub={`${people.filter(p => p.cleans30 > 0).length} cleaned in 30 days`} />
        <Stat label="Departure cleans" value={sum(p => p.cleans30).toLocaleString()} sub="last 30 days" />
        <Stat label="Ready by 4 pm" value={turns ? pct((turns - late) / turns) : '—'} sub={turns ? `${turns} same-day turns · ${late} after 4 pm` : 'no same-day turns'} />
        <Stat label="Inspected after clean" value={String(sum(p => p.inspected30))} sub={passed.length ? `pass ${pct(passed.reduce((s, p) => s + (p.inspPass || 0), 0) / passed.length)} where scored` : 'last 30 days'} />
        <Stat label="Hours this week" value={data.hoursOk ? `${Math.round(sum(p => p.hoursThisWeek || 0))} h` : '—'} sub={data.hoursOk ? `last week ${Math.round(sum(p => p.hoursLastWeek || 0))} h · Homebase` : 'Homebase did not answer'} />
      </div>

      <div className="flex items-center gap-1.5 flex-wrap mb-3">
        {markets.map(m => <button key={m} type="button" onClick={() => setMarket(m)} className={chip(market === m)}>{m}</button>)}
        {tracks.length > 1 ? <><span className="w-px h-5 bg-line mx-1" /><button type="button" onClick={() => setTrack('all')} className={chip(track === 'all')}>All teams</button>{tracks.map(t => <button key={t} type="button" onClick={() => setTrack(t)} className={chip(track === t)}>{TRACK[t] || t}</button>)}</> : null}
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a person…" className="ml-1 rounded-xl border border-line bg-white px-3 py-1.5 text-[13px] w-48 focus:outline-none focus:ring-2 focus:ring-brand-200" />
        <button type="button" onClick={load} title="Read it again" className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:bg-app">{busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Refresh</button>
      </div>

      <div className="rounded-xl border border-line bg-white overflow-x-auto">
        <table className="w-full text-[13px] min-w-[860px]">
          <thead className="text-[11px] uppercase tracking-wider text-muted border-b border-line bg-app/60">
            <tr>
              <Th k="name">Team member</Th>
              <Th k="cleans30" right>Cleans</Th>
              <Th k="onTime" right>Ready by 4 pm</Th>
              <Th k="inspected30" right>Inspected</Th>
              <Th k="inspPass" right>Pass</Th>
              <Th k="did30" right>Inspections done</Th>
              <Th k="hoursThisWeek" right>Hours wk</Th>
              <Th k="training" right>Training</Th>
              <th className="px-2.5 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {people.map(p => {
              const on = who === p.key
              return (
                <tr key={p.key} onClick={() => setWho(on ? null : p.key)} className={`cursor-pointer ${on ? 'bg-brand-50' : 'hover:bg-app/60'}`} title="Tap to filter the reports below to this person">
                  <td className="px-2.5 py-2">
                    <div className="font-semibold text-ink whitespace-nowrap">{p.name}</div>
                    <div className="text-[11.5px] text-muted whitespace-nowrap">{[p.title || TRACK[p.track || ''] || null, marketOf(p.market), p.agency].filter(Boolean).join(' · ')}{!p.invited ? ' · not invited' : ''}{!p.hasEmail ? ' · no email' : ''}</div>
                  </td>
                  <td className="px-2.5 py-2 text-right tabular-nums font-semibold">{p.cleans30 || <span className="text-muted font-normal">0</span>}</td>
                  <td className={`px-2.5 py-2 text-right tabular-nums ${p.onTime != null && p.onTime < 0.9 ? 'text-rose-700 font-semibold' : ''}`}>{pct(p.onTime)}{p.turns ? <span className="text-muted font-normal text-[11.5px]"> · {p.late}/{p.turns} late</span> : null}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{p.inspected30}</td>
                  <td className={`px-2.5 py-2 text-right tabular-nums ${p.inspPass != null && p.inspPass < 0.85 ? 'text-rose-700 font-semibold' : ''}`}>{pct(p.inspPass)}{p.misses30 ? <span className="text-muted font-normal text-[11.5px]"> · {p.misses30} missed</span> : null}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums">{p.did30}</td>
                  <td className="px-2.5 py-2 text-right tabular-nums whitespace-nowrap">{p.hoursThisWeek == null ? '—' : p.hoursThisWeek}<span className="text-muted text-[11.5px]"> · {p.hoursLastWeek == null ? '—' : p.hoursLastWeek} last</span></td>
                  <td className={`px-2.5 py-2 text-right tabular-nums whitespace-nowrap ${p.trainingLate ? 'text-rose-700 font-semibold' : ''}`}>{p.trainingDone}/{p.trainingTotal}{p.trainingLate ? ` · ${p.trainingLate} late` : ''}</td>
                  <td className="px-2.5 py-2 text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                    <button type="button" onClick={() => onProfile(p.key)} className="rounded-lg bg-ink text-white px-2.5 py-1 text-[12px] font-semibold">Profile</button>
                    <a href={'/learn/' + p.code + '?preview=1'} target="_blank" rel="noopener noreferrer" className="ml-1 rounded-lg border border-line bg-white px-2.5 py-1 text-[12px] font-semibold text-ink hover:bg-app inline-block">Portal</a>
                  </td>
                </tr>
              )
            })}
            {!people.length ? <tr><td colSpan={9} className="px-3 py-8 text-center text-muted">Nobody matches those filters.</td></tr> : null}
          </tbody>
        </table>
      </div>
      <p className="text-[11.5px] text-muted mt-1.5 px-1">Last 30 days. Ready by 4 pm counts only cleans where a guest arrived in that unit the same day. Pass is from inspections that were scored.</p>

      <div className="flex items-center gap-1.5 flex-wrap mt-6 mb-2">
        <h3 className="text-[13px] font-bold text-ink mr-1">Inspection reports · 30 days · {reports.length}</h3>
        {sel ? <button type="button" onClick={() => setWho(null)} className="inline-flex items-center gap-1 rounded-full bg-ink text-white text-[12px] font-semibold pl-3 pr-2 py-1">{sel.name} <X size={12} /></button> : <span className="text-[12px] text-muted">Tap a person above to see only theirs.</span>}
        <span className="ml-auto inline-flex gap-1.5">
          {([['any', 'All'], ['cleaned', 'After their clean'], ['inspected', 'They inspected']] as const).map(([k, l]) => <button key={k} type="button" onClick={() => setRole(k)} className={chip(role === k)}>{l}</button>)}
        </span>
      </div>
      {!reports.length ? <p className="text-[13px] text-muted px-1 py-3">No inspection reports for this selection in the last 30 days.</p> : (
        <div className="rounded-xl border border-line bg-white divide-y divide-line">
          {shown.map(r => (
            <div key={r.id} className="flex items-center gap-3 px-3 py-2 text-[13px]">
              <span className="w-14 shrink-0 text-muted">{day(r.at)}</span>
              <span className="flex-1 min-w-0">
                <span className="block truncate font-semibold text-ink">{r.unit || '—'}</span>
                <span className="block truncate text-[11.5px] text-muted">{r.name}</span>
              </span>
              <span className="hidden sm:block w-56 shrink-0 text-[12px] text-muted truncate">{r.cleaner ? <>Cleaned: <b className="text-ink font-semibold">{r.cleaner}</b></> : 'No clean in the 3 days before'}<br />Inspected: <b className="text-ink font-semibold">{r.inspector || '—'}</b></span>
              {r.passRate != null ? <span className={`shrink-0 rounded-full text-[11px] font-semibold px-2 py-0.5 ${r.misses ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700'}`}>{pct(r.passRate)}{r.misses ? ` · ${r.misses} missed` : ''}</span> : null}
              {r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer" className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1 text-[12px] font-semibold text-ink hover:bg-app"><ExternalLink size={12} /> Report</a> : null}
            </div>
          ))}
          {!all && reports.length > shown.length ? <button type="button" onClick={() => setAll(true)} className="w-full py-2 text-[12.5px] font-semibold text-muted hover:bg-app">Show all {reports.length}</button> : null}
        </div>
      )}
    </div>
  )
}
