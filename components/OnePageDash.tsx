'use client'
// OPS DESK DASHBOARD TAB (Jon, 2026-12-18 10:39 AM ET). A date picker (Today, Yesterday, This week, Last 7, Last 30,
// pick dates), the KPI tiles (each opens its tab), the team table (first names) and the homes coming online.
// Under All markets: Miami | North side by side. Data: /api/one-page/dash + /api/one-page/newprops. Read-only.
import { useEffect, useState } from 'react'
import { DASH_PRESETS, type DashPreset, type DashTile, type TeamRow } from '@/lib/one-page-dash-rules'
import type { NewProp } from '@/lib/one-page-tabs-rules'

const NAVY = '#0A175F', SLATE = '#6D7480'
type Dash = { ok: boolean; from: string; to: string; today: string; kpiView: boolean; clockedAt?: string | null; tiles: DashTile[]; team: TeamRow[]; truncated?: boolean; error?: string }
const md = (ymd: string) => { const [, m, d] = ymd.split('-').map(Number); return `${m}/${d}` }

function useDash(market: string, preset: DashPreset, from: string, to: string) {
  const [d, setD] = useState<Dash | null>(null)
  useEffect(() => {
    setD(null)
    const q = new URLSearchParams({ market, preset, ...(preset === 'custom' ? { from, to } : {}) })
    fetch('/api/one-page/dash?' + q.toString(), { cache: 'no-store' }).then(r => r.json()).then(setD).catch(() => setD({ ok: false, error: 'Could not load the dashboard.' } as Dash))
  }, [market, preset, from, to])
  return d
}

function Column({ title, market, preset, from, to, onTab, compact }: { title?: string; market: string; preset: DashPreset; from: string; to: string; onTab: (t: string) => void; compact?: boolean }) {
  const d = useDash(market, preset, from, to)
  const hasClock = !!d?.ok && d.team.some(r => r.clockedH != null)
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      {title ? <h2 className="text-[15px] font-bold" style={{ color: NAVY }}>{title}</h2> : null}
      {!d ? <p className="text-[13px] text-slate-500">Loading…</p> : !d.ok ? <p className="text-[13px] text-slate-600">{d.error || 'Could not load the dashboard.'}</p> : (
        <>
          <div className={'grid grid-cols-2 gap-2 ' + (compact ? 'xl:grid-cols-3' : 'sm:grid-cols-3 xl:grid-cols-4')}>
            {d.tiles.map(t => (
              <button key={t.key} onClick={() => t.tab && onTab(t.tab)} className="rounded-xl border border-line bg-white px-3 py-2.5 text-left hover:shadow-sm">
                <div className="text-[28px] font-bold leading-none" style={{ color: t.alert ? '#B42318' : NAVY }}>{t.value}</div>
                <div className="mt-1 text-[13px] font-semibold" style={{ color: SLATE }}>{t.label}{t.draft ? <span className="ml-1 rounded border px-1 text-[10.5px] font-semibold" style={{ borderColor: SLATE, color: SLATE }}>Draft</span> : null}</div>
                {t.sub ? <div className="truncate text-[11.5px] text-slate-500">{t.sub}</div> : null}
              </button>))}
          </div>
          <section className="rounded-2xl border border-line bg-white p-4">
            <h3 className="text-[13px] font-semibold text-ink">Team performance <span className="ml-1 font-normal text-slate-500">{d.from === d.to ? md(d.from) : `${md(d.from)} – ${md(d.to)}`}</span></h3>
            {d.team.length ? (
              <div className="mt-2">
                {/* KPI DAY (Jon 12-18 22:27Z): Homebase total clocked hours vs KPI hours earned; over = navy bold, never red. */}
                {/* phone: one card per person (Mia 12-18) */}
                <ul className="flex flex-col gap-2 sm:hidden">
                  {d.team.map(r => (
                    <li key={r.name} className="rounded-xl border border-line px-3 py-2 text-[12.5px]">
                      <div className="font-semibold text-ink">{r.name}</div>
                      <div className="text-slate-600">{r.cleans} {r.cleans === 1 ? 'clean' : 'cleans'}{r.hours != null ? ` · ${r.hours} h per clean (KPI ${r.kpiHours})` : ''}{r.withinPct != null ? ` · ${r.withinPct}% within KPI` : ''}{r.inspections ? ` · ${r.inspections} inspections` : ''}{r.other ? ` · ${r.other} other` : ''}</div>
                      {r.clockedH != null ? <div className="text-slate-600">Clocked {r.clockedH} h · KPI earned {r.earnedH} h{r.gap ? <> · <span style={r.gap.over ? { color: NAVY, fontWeight: 700 } : undefined}>{r.gap.text}</span></> : null}</div> : null}
                    </li>))}
                </ul>
                <table className="hidden w-full text-left text-[12.5px] sm:table">
                  <thead><tr className="text-[11.5px]" style={{ color: SLATE }}>
                    <th className="py-1 pr-2 font-semibold">Name</th><th className="py-1 pr-2 font-semibold">Cleans</th><th className="py-1 pr-2 font-semibold">Hours / clean</th>
                    <th className="py-1 pr-2 font-semibold">KPI</th><th className="py-1 pr-2 font-semibold">Within KPI</th><th className="py-1 pr-2 font-semibold">Inspections</th><th className="py-1 pr-2 font-semibold">Other</th>
                    {hasClock ? <><th className="py-1 pr-2 font-semibold">Clocked</th><th className="py-1 pr-2 font-semibold">KPI earned</th><th className="py-1 font-semibold">Gap</th></> : null}
                  </tr></thead>
                  <tbody className="divide-y divide-[#EEF0F4]">
                    {d.team.map(r => (
                      <tr key={r.name} className="text-ink">
                        <td className="py-1.5 pr-2 font-semibold">{r.name}</td><td className="py-1.5 pr-2">{r.cleans}</td>
                        <td className="py-1.5 pr-2" style={r.hours != null && r.kpiHours != null && r.hours > r.kpiHours ? { color: NAVY, fontWeight: 700 } : undefined}>{r.hours ?? '—'}</td>
                        <td className="py-1.5 pr-2">{r.kpiHours ?? '—'}</td><td className="py-1.5 pr-2">{r.withinPct == null ? '—' : r.withinPct + '%'}</td>
                        <td className="py-1.5 pr-2">{r.inspections}</td><td className="py-1.5 pr-2">{r.other}</td>
                        {hasClock ? <><td className="py-1.5 pr-2">{r.clockedH == null ? '—' : r.clockedH + ' h'}</td><td className="py-1.5 pr-2">{r.earnedH == null ? '—' : r.earnedH + ' h'}</td><td className="py-1.5" style={r.gap?.over ? { color: NAVY, fontWeight: 700 } : undefined}>{r.gap?.text || '—'}</td></> : null}
                      </tr>))}
                  </tbody>
                </table>
                {!d.kpiView ? <p className="mt-1 text-[11.5px] text-slate-500">Hours show once KPIs go to the team.</p> : null}
                {hasClock && d.clockedAt ? <p className="mt-1 text-[11.5px] text-slate-500">Clocked hours read live from Homebase · refreshed {new Date(d.clockedAt).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. Edited punches show on the next load.</p> : null}
              </div>) : <p className="mt-1 text-[12.5px] text-slate-500">No finished work in this window.</p>}
          </section>
        </>)}
    </div>)
}

function NewProps({ market, onTab }: { market: string; onTab: (t: string) => void }) {
  const [rows, setRows] = useState<NewProp[] | null | false>(null)
  useEffect(() => { setRows(null); fetch('/api/one-page/newprops?market=' + market, { cache: 'no-store' }).then(r => r.json()).then(j => setRows(j && j.ok ? j.rows || [] : false)).catch(() => setRows(false)) }, [market])
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <h3 className="text-[13px] font-semibold text-ink">Coming online {rows ? <span className="ml-1 font-normal text-slate-500">{rows.length}</span> : null}</h3>
      {rows === null ? <p className="mt-1 text-[12.5px] text-slate-400">Loading…</p> : rows === false ? <p className="mt-1 text-[12.5px] text-slate-600">Could not read the new homes.</p>
        : !rows.length ? <p className="mt-1 text-[12.5px] text-slate-500">No homes onboarding here.</p> : (
          <ul className="mt-1 divide-y divide-[#EEF0F4]">
            {rows.slice(0, 6).map(r => (
              <li key={r.key} className="py-1.5 text-[12.5px]">
                <span className="font-semibold text-ink">{r.name}</span>
                <span className="block text-slate-500">{r.liveDate ? 'Live ' + md(r.liveDate) + ' · ' : ''}{r.status}{r.late ? ' · behind' : ''}</span>
              </li>))}
          </ul>)}
      {rows && rows.length ? <button onClick={() => onTab('newprops')} className="mt-1 text-[12px] font-semibold hover:underline" style={{ color: NAVY }}>See all</button> : null}
    </section>)
}

export function OnePageDash({ market, onTab }: { market: string; onTab: (t: string) => void }) {
  const [preset, setPreset] = useState<DashPreset>('today')
  const [from, setFrom] = useState(''), [to, setTo] = useState('')
  const all = market === 'All'
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex flex-wrap rounded-lg border border-line bg-white p-0.5 text-[12.5px] font-semibold" role="group" aria-label="Dates">
          {DASH_PRESETS.map(p => <button key={p.key} onClick={() => setPreset(p.key)} aria-pressed={preset === p.key} className={'rounded-md px-3 py-1 ' + (preset === p.key ? 'text-white' : 'text-slate-600')} style={preset === p.key ? { background: NAVY } : undefined}>{p.label}</button>)}
        </div>
        {preset === 'custom' ? <>
          <input type="date" aria-label="From" value={from} onChange={e => setFrom(e.target.value)} className="h-8 rounded-lg border border-line bg-white px-2 text-[12.5px]" />
          <input type="date" aria-label="To" value={to} onChange={e => setTo(e.target.value)} className="h-8 rounded-lg border border-line bg-white px-2 text-[12.5px]" />
        </> : null}
      </div>
      {preset === 'custom' && !from ? <p className="text-[13px] text-slate-500">Pick a start date.</p> : all ? (
        <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
          <Column title="Miami" market="Miami" preset={preset} from={from} to={to} onTab={onTab} compact />
          <Column title="North" market="NorthAll" preset={preset} from={from} to={to} onTab={onTab} compact />
        </div>
      ) : (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <Column market={market} preset={preset} from={from} to={to} onTab={onTab} />
          <aside className="w-full shrink-0 lg:w-[300px]"><NewProps market={market} onTab={onTab} /></aside>
        </div>)}
    </div>)
}
