'use client'
// OPS DESK DASHBOARD TAB (Jon, 2026-12-18 10:39 AM ET). A date picker (Today, Yesterday, This week, Last 7, Last 30,
// pick dates), the KPI tiles (each opens its tab), the team table (first names) and the homes coming online.
// Under All markets: Miami | Broward (+ Palm Beach) side by side. Data: /api/one-page/dash + /api/one-page/newprops. Read-only.
import { useEffect, useState } from 'react'
import { DASH_PRESETS, type DashPreset, type DashTile, type TeamRow } from '@/lib/one-page-dash-rules'
import type { NewProp } from '@/lib/one-page-tabs-rules'
import { kpiSourceLine, type DrrPerson, type DrrTeam } from '@/lib/drr-kpi-rules'
import type { MaintRow } from '@/lib/one-page-maint-rules'

const NAVY = '#0A175F', SLATE = '#6D7480'
type Dash = { ok: boolean; from: string; to: string; today: string; kpiView: boolean; clockedAt?: string | null; notKpi?: number; staffingKnown?: boolean | null; tiles: DashTile[]; team: TeamRow[]; kpiSource?: 'drr' | 'estimate' | 'mixed' | null; drr?: Drr | null; truncated?: boolean; error?: string }
type Drr = { from: string | null; to: string | null; syncedAt: string | null; staffing?: boolean; people: DrrPerson[]; team: DrrTeam }
const md = (ymd: string) => { const [, m, d] = ymd.split('-').map(Number); return `${m}/${d}` }

function useDash(market: string, preset: DashPreset, from: string, to: string) {
  const [d, setD] = useState<Dash | null>(null)
  useEffect(() => {
    setD(null)
    // ONLY THE ANSWER TO THE LAST TAP (today audit, Jon 2026-12-19: "Yesterday" showed today's numbers under a 12/19
    // header). Every date tap starts a read; a slower earlier one (Today, with its Homebase hours) landed after the
    // Yesterday one and replaced it. A read that is no longer the current one is cancelled and its answer dropped.
    const ac = new AbortController()
    let live = true
    const q = new URLSearchParams({ market, preset, ...(preset === 'custom' ? { from, to } : {}) })
    fetch('/api/one-page/dash?' + q.toString(), { cache: 'no-store', signal: ac.signal }).then(r => r.json())
      .then(j => { if (live) setD(j) }).catch(() => { if (live) setD({ ok: false, error: 'Could not load the dashboard.' } as Dash) })
    return () => { live = false; ac.abort() }
  }, [market, preset, from, to])
  return d
}

type Maint = { ok: boolean; hidden?: boolean; from: string; to: string; today?: string; rate?: number; rows: MaintRow[]; total: MaintRow | null; error?: string }
function useMaint(market: string, preset: DashPreset, from: string, to: string) {
  const [d, setD] = useState<Maint | null>(null)
  useEffect(() => {
    setD(null)
    const ac = new AbortController()
    let live = true
    const q = new URLSearchParams({ market, preset, ...(preset === 'custom' ? { from, to } : {}) })
    fetch('/api/one-page/maint?' + q.toString(), { cache: 'no-store', signal: ac.signal }).then(r => r.json())
      .then(j => { if (live) setD(j) }).catch(() => { if (live) setD({ ok: false, error: 'Could not read maintenance hours.' } as Maint) })
    return () => { live = false; ac.abort() }
  }, [market, preset, from, to])
  return d
}

// MAINTENANCE: BILLED vs CLOCKED (Jon 2026-12-19: "billable time versus maintenance hours"). The maintenance crew only.
function MaintCard({ market, preset, from, to }: { market: string; preset: DashPreset; from: string; to: string }) {
  const m = useMaint(market, preset, from, to)
  if (m && m.ok && m.hidden) return null
  // Charges go on at the end of the job, so a bare 0% mid-day reads as failure (Jon 12-21).
  const open = !!(m && m.ok && m.today && m.to >= m.today)
  const pctCell = (r: MaintRow) => (open && !r.billedH ? '—' : r.pct == null ? '—' : r.pct + '%')
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <h3 className="text-[13px] font-semibold text-ink">Maintenance: billed vs clocked {m && m.ok ? <span className="ml-1 font-normal text-slate-500">{m.from === m.to ? md(m.from) : `${md(m.from)} – ${md(m.to)}`}</span> : null}</h3>
      {!m ? <p className="mt-1 text-[12.5px] text-slate-400">Loading…</p> : !m.ok ? <p className="mt-1 text-[12.5px] text-slate-600">{m.error || 'Could not read maintenance hours.'}</p>
        : !m.rows.length ? <p className="mt-1 text-[12.5px] text-slate-500">No maintenance hours in this window.</p> : (
          <>
            <table className="mt-2 w-full text-left text-[12.5px]">
              <thead><tr className="text-[11.5px]" style={{ color: SLATE }}>
                <th className="py-1 pr-2 font-semibold">Name</th><th className="py-1 pr-2 font-semibold">Clocked</th><th className="py-1 pr-2 font-semibold">Billed</th><th className="py-1 pr-2 font-semibold">Billed share</th><th className="py-1 font-semibold">Closed, no charge</th>
              </tr></thead>
              <tbody className="divide-y divide-[#EEF0F4]">
                {m.rows.concat(m.total && m.rows.length > 1 ? [m.total] : []).map(r => (
                  <tr key={r.name} className={'text-ink ' + (r === m.total ? 'font-semibold' : '')}>
                    <td className="py-1.5 pr-2 font-semibold">{r.name}</td><td className="py-1.5 pr-2">{r.clockedH} h</td><td className="py-1.5 pr-2">{r.billedH} h</td>
                    <td className="py-1.5 pr-2">{pctCell(r)}</td><td className="py-1.5">{r.noCharge} of {r.tasks}</td>
                  </tr>))}
              </tbody>
            </table>
            <p className="mt-1 text-[11.5px] text-slate-500">Clocked: Homebase. Billed: charges entered on finished Breezeway tasks at ${m.rate || 40} an hour. 17WEST work is not billed by design.{open ? ' Charges go on as jobs finish, so today\'s billed share fills in by end of day.' : ''}</p>
          </>)}
    </section>)
}

/** Also used by the ops board preview (/ops) Dashboard, which shows Today and the KPI week side by side and keeps Eric's
 *  scorecard once, below them (noDrr). */
export function DashColumn(p: { title?: string; market: string; preset: DashPreset; from: string; to: string; onTab: (t: string) => void; compact?: boolean; noDrr?: boolean }) { return <Column {...p} /> }
function Column({ title, market, preset, from, to, onTab, compact, noDrr }: { title?: string; market: string; preset: DashPreset; from: string; to: string; onTab: (t: string) => void; compact?: boolean; noDrr?: boolean }) {
  const d = useDash(market, preset, from, to)
  const hasClock = !!d?.ok && d.team.some(r => r.clockedH != null)
  const timed = !!d?.ok && d.team.some(r => r.hours != null)
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3">
      {title ? <h2 className="text-[15px] font-bold" style={{ color: NAVY }}>{title}</h2> : null}
      {!d ? <p className="text-[13px] text-slate-500">Loading…</p> : !d.ok ? <p className="text-[13px] text-slate-600">{d.error || 'Could not load the dashboard.'}</p> : (
        <>
          {/* MIA 12-21: the KPI budget tile leads (wide); empty values stay quiet; label + one line, the explainer in ⓘ;
              "Departures to assign" folds into the Departure cleans tile, so rows stay full. */}
          <div className={'grid grid-cols-2 gap-2 ' + (compact ? '' : 'xl:grid-cols-4')}>
            {(() => {
              const assign = d.tiles.find(t => t.key === 'assign')
              const order = ['clocked', 'hours', 'within', 'cleans', 'ready', 'insp']
              const list = d.tiles.filter(t => t.key !== 'assign').sort((a, b) => (order.indexOf(a.key) + 99) % 99 - (order.indexOf(b.key) + 99) % 99)
              return list.map(t => {
                const wide = t.key === 'clocked' || t.key === 'cleans'
                const empty = t.value === 'Not yet' || t.value === '—'
                return (
                  <button key={t.key} onClick={() => t.tab && onTab(t.tab)} className={'rounded-xl border border-line bg-white px-3 py-2.5 text-left hover:shadow-sm ' + (wide ? 'col-span-2' : '')}>
                    {empty ? <div className="text-[18px] font-semibold leading-tight" style={{ color: SLATE }}>{t.key === 'hours' || t.key === 'within' ? 'No finished cleans yet' : 'Nothing yet'}</div>
                      : <div className="text-[28px] font-bold leading-none" style={{ color: t.alert ? '#B42318' : NAVY }}>{t.value}</div>}
                    {t.hero ? <div className="mt-1 text-[15px] font-bold" style={{ color: NAVY }}>{t.hero}</div> : null}
                    <div className="mt-1 text-[13px] font-semibold" style={{ color: SLATE }}>{t.label}{t.what ? <span className="ml-1 cursor-help font-normal" title={t.what} aria-label={t.what}>ⓘ</span> : null}{t.draft ? <span className="ml-1 rounded border px-1 text-[10.5px] font-semibold" style={{ borderColor: SLATE, color: SLATE }}>Draft</span> : null}</div>
                    {t.bar && t.bar.total ? <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-[#EEF0F4]" aria-hidden>
                      <span style={{ width: `${(100 * t.bar.done) / t.bar.total}%`, background: NAVY }} /><span style={{ width: `${(100 * t.bar.doing) / t.bar.total}%`, background: '#D9C7A6' }} />
                    </div> : null}
                    {t.sub && !(empty && (t.key === 'hours' || t.key === 'within') && /^No /.test(t.sub)) ? <div className="truncate text-[12px] leading-snug" style={{ color: '#475467' }} title={t.sub}>{t.sub}{t.key === 'cleans' && assign ? <> · <span style={assign.alert ? { color: '#B42318', fontWeight: 700 } : undefined}>{assign.value} unassigned</span></> : null}</div> : null}
                  </button>)
              })
            })()}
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
                      <div className="text-slate-600">{r.cleans} done{r.cleaning ? ` · ${r.cleaning} cleaning now` : ''}{r.toClean ? ` · ${r.toClean} to clean` : ''}{r.hours != null ? ` · ${r.hours} h per clean (KPI ${r.kpiHours})` : ''}{r.withinPct != null ? ` · ${r.withinPct}% within KPI` : ''}{r.inspections ? ` · ${r.inspections} inspections` : ''}{r.other ? ` · ${r.other} other` : ''}</div>
                      {r.clockedH != null ? <div className="text-slate-600">Clocked {r.clockedH} h of {r.budgetH ?? 0} h KPI budget{r.shared ? ' (shared)' : ''}{r.gap ? <> · <span style={r.gap.over ? { color: NAVY, fontWeight: 700 } : undefined}>{r.gap.text}</span></> : null}</div> : null}
                    </li>))}
                </ul>
                <div className="hidden overflow-x-auto sm:block"><table className="w-full whitespace-nowrap text-left text-[12.5px]">
                  <thead><tr className="text-[11.5px]" style={{ color: SLATE }}>
                    <th className="py-1 pr-2 font-semibold">Name</th><th className="py-1 pr-2 font-semibold">Done</th><th className="py-1 pr-2 font-semibold">Cleaning</th><th className="py-1 pr-2 font-semibold">To clean</th>{timed ? <><th className="py-1 pr-2 font-semibold" title="Average hours per finished clean (its KPI time)">h / clean (KPI)</th><th className="py-1 pr-2 font-semibold" title="Finished cleans within KPI time">In KPI</th></> : null}<th className="py-1 pr-2 font-semibold" title="Finished inspections and other tasks">Other tasks</th>
                    {hasClock ? <><th className="py-1 pr-2 font-semibold">Clocked</th><th className="py-1 pr-2 font-semibold" title="KPI hours of every departure clean assigned to them; split when two people share a clean">Budget</th><th className="py-1 font-semibold">Left</th></> : null}
                  </tr></thead>
                  <tbody className="divide-y divide-[#EEF0F4]">
                    {d.team.map(r => (
                      <tr key={r.name} className="text-ink">
                        <td className="py-1.5 pr-2 font-semibold">{r.name}</td>
                        <td className="py-1.5 pr-2">{r.cleans}</td><td className="py-1.5 pr-2" style={r.cleaning ? { color: NAVY, fontWeight: 700 } : undefined}>{r.cleaning || 0}</td><td className="py-1.5 pr-2">{r.toClean || 0}</td>
                        {timed ? <><td className="py-1.5 pr-2"><span style={r.hours != null && r.kpiHours != null && r.hours > r.kpiHours ? { color: NAVY, fontWeight: 700 } : undefined}>{r.hours ?? '—'}</span>{r.kpiHours != null ? <span className="text-slate-500"> ({r.kpiHours})</span> : null}</td><td className="py-1.5 pr-2">{r.withinPct == null ? '—' : r.withinPct + '%'}</td></> : null}
                        <td className="py-1.5 pr-2">{r.inspections + r.other}</td>
                        {hasClock ? <><td className="py-1.5 pr-2">{r.clockedH == null ? '—' : r.clockedH + ' h'}</td><td className="py-1.5 pr-2" title={r.shared ? 'Some cleans were shared: KPI hours split between the cleaners' : undefined}>{r.budgetH == null ? '—' : r.budgetH + ' h'}{r.shared && r.budgetH != null ? <span className="ml-1 text-slate-500">(shared)</span> : null}</td><td className="py-1.5" style={r.gap?.over ? { color: NAVY, fontWeight: 700 } : undefined}>{r.gap?.text || '—'}</td></> : null}
                      </tr>))}
                  </tbody>
                </table></div>
                {/* Mia 12-21: one footnote line; the long version sits in ⓘ. */}
                {(() => {
                  const long = (d.kpiView ? 'Housekeepers with work in range: the KPI applies to housekeepers only' + (d.notKpi ? ` (${d.notKpi} other ${d.notKpi === 1 ? 'person' : 'people'} with tasks not shown)` : '') + (d.staffingKnown === false ? '; staff list not loaded, so everyone is shown' : '') + '. Budget = KPI hours of their assigned cleans; Left = budget minus clocked. ' : '') + 'h / clean and In KPI count finished cleans only.' + (d.to >= d.today ? ' The day is not over: cleaning and to clean fill in as the team works.' : '') + (hasClock ? ' Edited punches show on the next load.' : '')
                  const parts = [kpiSourceLine(d.kpiSource) ? 'KPI: ' + (d.kpiSource === 'estimate' ? 'Lighthouse estimate' : "Eric's scorecard") : '', hasClock && d.clockedAt ? 'Clocked: Homebase, ' + new Date(d.clockedAt).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) : '', !d.kpiView ? 'Hours show once KPIs go to the team' : '', d.notKpi ? 'Housekeepers only' : ''].filter(Boolean)
                  return <p className="mt-1 text-[11.5px] text-slate-500">{parts.join(' · ')} <span className="cursor-help" title={long} aria-label={long}>ⓘ</span></p>
                })()}
              </div>) : <p className="mt-1 text-[12.5px] text-slate-500">Nobody has work assigned in this window.</p>}
          </section>
          {d.kpiView ? <MaintCard market={market} preset={preset} from={from} to={to} /> : null}
          {d.drr && !noDrr ? <DrrCard drr={d.drr} /> : null}
        </>)}
    </div>)
}

// ERIC'S KPI SCORECARD (Jon 12-18 22:37Z). Person and team lines straight from the DRR document, over the DRR's own window.
// Speed vs budget = actual ÷ budget (1.00 on budget, lower is faster); at 1.10 or more it is navy bold, never red.
const fmtX = (n: number | null) => (n == null ? '—' : n.toFixed(2) + '×')
const stamp = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
function DrrCard({ drr }: { drr: Drr }) {
  const t = drr.team
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <h3 className="text-[13px] font-semibold text-ink">KPI scorecard <span className="ml-1 font-normal text-slate-500">{drr.from && drr.to ? `${md(drr.from)} – ${md(drr.to)}` : ''}</span></h3>
      <div className="mt-2 grid grid-cols-2 gap-2 text-[12.5px] sm:grid-cols-5">
        {[['Team score', t.score == null ? '—' : String(t.score)], ['Cleans', String(t.cleans)], ['Clocked', t.hoursClocked == null ? '—' : t.hoursClocked + ' h'], ['Min / clean', t.minPerClean == null ? '—' : String(t.minPerClean)], ['Speed vs budget', fmtX(t.vsBudget)]].map(([k, v], i) => (
          <div key={k} className="rounded-lg border border-line px-2.5 py-1.5"><div className="text-[18px] font-bold leading-tight" style={{ color: NAVY, ...(i === 4 && t.slow ? { fontWeight: 800 } : {}) }}>{v}</div><div className="text-[11.5px]" style={{ color: SLATE }}>{k}</div></div>))}
      </div>
      <ul className="mt-2 flex flex-col gap-1.5 sm:hidden">
        {drr.people.map(p => (
          <li key={p.name} className="text-[12.5px]"><span className="font-semibold text-ink">{p.name}</span>{p.counted === false ? <span className="text-slate-500"> · not counted</span> : null} <span className="text-slate-600">· {p.score ?? '—'} · {p.cleans} cleans · {p.hoursClocked == null ? '—' : p.hoursClocked + ' h'} · <span style={p.slow ? { color: NAVY, fontWeight: 700 } : undefined}>{fmtX(p.vsBudget)}</span></span></li>))}
      </ul>
      <table className="mt-2 hidden w-full text-left text-[12.5px] sm:table">
        <thead><tr className="text-[11.5px]" style={{ color: SLATE }}>
          <th className="py-1 pr-2 font-semibold">Name</th><th className="py-1 pr-2 font-semibold">Score</th><th className="py-1 pr-2 font-semibold">Cleans</th><th className="py-1 pr-2 font-semibold">Clocked</th><th className="py-1 pr-2 font-semibold">Min / clean</th><th className="py-1 font-semibold">Speed vs budget</th>
        </tr></thead>
        <tbody className="divide-y divide-[#EEF0F4]">
          {drr.people.map(p => (
            <tr key={p.name} className="text-ink">
              <td className="py-1.5 pr-2 font-semibold">{p.name}{p.counted === false ? <span className="ml-1 font-normal text-slate-500">· not counted</span> : null}</td><td className="py-1.5 pr-2">{p.score ?? '—'}</td><td className="py-1.5 pr-2">{p.cleans}</td>
              <td className="py-1.5 pr-2">{p.hoursClocked == null ? '—' : p.hoursClocked + ' h'}</td><td className="py-1.5 pr-2">{p.minPerClean ?? '—'}</td>
              <td className="py-1.5" style={p.slow ? { color: NAVY, fontWeight: 700 } : undefined}>{fmtX(p.vsBudget)}</td>
            </tr>))}
        </tbody>
      </table>
      <p className="mt-1 text-[11.5px] text-slate-500">From Eric's KPI scorecard{drr.syncedAt ? ' · synced ' + stamp(drr.syncedAt) : ''}. Speed 1.00× is on budget; lower is faster. {drr.staffing ? 'Team totals count only people the KPI applies to (from our Homebase shifts and Breezeway assignments).' : 'Staffing not loaded yet: everyone counts.'}</p>
    </section>)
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
          <Column title="Broward" market="NorthAll" preset={preset} from={from} to={to} onTab={onTab} compact />
        </div>
      ) : (
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          <Column market={market} preset={preset} from={from} to={to} onTab={onTab} />
          <aside className="w-full shrink-0 lg:w-[300px]"><NewProps market={market} onTab={onTab} /></aside>
        </div>)}
    </div>)
}
