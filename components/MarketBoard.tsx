'use client'
// THE MARKET BOARD (Jon, 2026-12-08: "create a market dashboard, should have KPI, should have overall key
// measurement and each supervisor should manage. It should track when schedule is completed, how they are
// tracking toward KPIs, inspections, units onboarded, guest satisfaction (smart based on properties). This
// should be a robust board. Look at upkeep etc.").
//
// TOP TO BOTTOM
//   THE MARKETS      one card per market: who runs it, units, KPIs on target, today's cleans live.
//   THE SCOREBOARD   every KPI × every market, against its target, with the move from the period before.
//                    Targets are edited here (Targets) and saved for everyone.
//   THE SCHEDULE     day by day: when each market's departure cleans were all done ("3:42 pm"), or how
//                    many were left. Today is live.
//   SUPERVISORS      each one's own work: inspections, how many followed a clean, days out, pass rate,
//                    overdue checks on them. "Who runs which market" is edited here.
//   INSPECTIONS      the unit inspections still open after their day, oldest first.
//   UPKEEP           the Upkeep page's own numbers for each market: current, late, over 90 days late.
//   GUESTS           reviews against each unit's normal, low reviews, issues per 100 stays, the units
//                    below their normal.
//   NEW UNITS        units created in the last 90 days, live or not, days to the first booking.
//
// The market chips narrow the lists below the scoreboard; the scoreboard always shows every market so they
// can be compared by looking. No drop-downs (Jon's rule). A number still loading is "…"; unread is a dash.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, RefreshCw, Target, Users } from 'lucide-react'
import { LeanHead, LeanSection, LeanEmpty, Tag, IconBtn } from '@/components/lean'
import { chip, BOX, TABLE, THEAD, TR, LIST } from '@/components/GmParts'
import { Meter } from '@/components/GmCharts'
import {
  BOARD_MARKETS, KPI_DEFS, verdictOf, changeOf, changeTone, fmtKpi, fmtChange, hm, pct,
  type KpiKey, type KpiDef, type Reading, type Targets, type DayRow, type MarketKey,
} from '@/lib/market-board-core'
import type { MarketBoard as Board, MarketBlock, SupervisorRow } from '@/lib/market-board'

type Col = MarketKey | 'All'
type RangeKey = 'today' | '7' | '14' | '30' | 'month' | 'last'
const RANGES: { key: RangeKey; label: string }[] = [
  { key: 'today', label: 'Today' }, { key: '7', label: '7 days' }, { key: '14', label: '14 days' },
  { key: '30', label: '30 days' }, { key: 'month', label: 'This month' }, { key: 'last', label: 'Last month' },
]
const etToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const addDays = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
function rangeOf(k: RangeKey): { from: string; to: string } {
  const t = etToday()
  if (k === 'today') return { from: t, to: t }
  if (k === 'month') return { from: t.slice(0, 8) + '01', to: t }
  if (k === 'last') { const first = t.slice(0, 8) + '01'; const end = addDays(first, -1); return { from: end.slice(0, 8) + '01', to: end } }
  return { from: addDays(t, -(Number(k) - 1)), to: t }
}
const fmtDay = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const shortDay = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'numeric', day: 'numeric', timeZone: 'UTC' })
const dow = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'narrow', timeZone: 'UTC' })
const ago = (iso: string | null) => { if (!iso) return '—'; const d = Math.round((Date.now() - Date.parse(iso)) / 864e5); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago' }
const MKEY = 'lh.markets.v1'

type UpkeepSum = { healthPct: number | null; current: number; late: number; late90: number; soon: number; units: number; awaiting: number; worst: { label: string; late: number }[] }

export function MarketBoard() {
  const [range, setRange] = useState<RangeKey>('7')
  const [focus, setFocus] = useState<Col>('All')
  const [ready, setReady] = useState(false)
  const [tick, setTick] = useState(0)
  const [data, setData] = useState<(Board & { canEdit?: boolean }) | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [upkeep, setUpkeep] = useState<Record<string, UpkeepSum | null | 'err'>>({})
  const [editTargets, setEditTargets] = useState(false)
  const [editSup, setEditSup] = useState(false)

  useEffect(() => {
    try { const s = JSON.parse(localStorage.getItem(MKEY) || 'null'); if (s && RANGES.some(r => r.key === s.range)) setRange(s.range); if (s && (s.focus === 'All' || BOARD_MARKETS.indexOf(s.focus) >= 0)) setFocus(s.focus) } catch { /* fine */ }
    setReady(true)
  }, [])
  useEffect(() => { if (ready) try { localStorage.setItem(MKEY, JSON.stringify({ range, focus })) } catch { /* fine */ } }, [range, focus, ready])

  const { from, to } = useMemo(() => rangeOf(range), [range, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready) return
    let dead = false
    setLoading(true); setErr(null)
    fetch(`/api/markets?from=${from}&to=${to}${tick ? '&fresh=1' : ''}`, { cache: 'no-store' })
      .then(async r => { const j = await r.json().catch(() => null); if (!r.ok || !j || j.ok === false) throw new Error((j && (j.message || j.error)) || `HTTP ${r.status}`); return j })
      .then(j => { if (!dead) { setData(j); setLoading(false) } })
      .catch(e => { if (!dead) { setErr(String(e?.message || e).slice(0, 200)); setLoading(false) } })
    return () => { dead = true }
  }, [from, to, tick, ready])

  // Upkeep: the Upkeep page's own summary, one read per market (it does not change with the period).
  useEffect(() => {
    if (!ready) return
    let dead = false
    for (const m of BOARD_MARKETS) {
      fetch('/api/upkeep?market=' + m, { cache: 'no-store' })
        .then(async r => { const j = await r.json().catch(() => null); if (!r.ok || !j || j.ok === false) throw new Error('x'); return j })
        .then(j => {
          if (dead) return
          const progs: any[] = (j.programs || []).filter((p: any) => !p.inert && p.units > 0)
          const tot = progs.reduce((a: any, p: any) => ({ late: a.late + p.late, ok: a.ok + p.ok + p.booked + p.soon, l90: a.l90 + (p.late90plus || 0), soon: a.soon + p.soon, units: a.units + p.units, aw: a.aw + (p.awaiting || 0) }), { late: 0, ok: 0, l90: 0, soon: 0, units: 0, aw: 0 })
          const den = tot.late + tot.ok
          setUpkeep(u => ({ ...u, [m]: {
            healthPct: den ? (tot.ok / den) * 100 : null, current: tot.ok, late: tot.late, late90: tot.l90, soon: tot.soon, units: tot.units, awaiting: tot.aw,
            worst: progs.filter(p => p.late > 0).sort((a, b) => b.late - a.late).slice(0, 4).map(p => ({ label: String(p.label), late: Number(p.late) })),
          } }))
        })
        .catch(() => { if (!dead) setUpkeep(u => ({ ...u, [m]: 'err' })) })
    }
    return () => { dead = true }
  }, [ready, tick])

  const blockOf = useCallback((c: Col): MarketBlock | null => !data ? null : c === 'All' ? data.all : data.markets.find(m => m.market === c) || null, [data])
  const upkeepRead = useCallback((c: Col): Reading | null => {
    if (c === 'All') {
      let cur = 0, late = 0, n = 0
      for (const m of BOARD_MARKETS) { const u = upkeep[m]; if (!u || u === 'err') return null; cur += u.current; late += u.late; n += u.units }
      return { value: cur + late ? (cur / (cur + late)) * 100 : null, n, prev: null, prevN: 0 }
    }
    const u = upkeep[c]
    if (!u || u === 'err') return null
    return { value: u.healthPct, n: u.units, prev: null, prevN: 0 }
  }, [upkeep])
  const reading = useCallback((c: Col, k: KpiKey): Reading | null => k === 'upkeep' ? upkeepRead(c) : (blockOf(c)?.kpis[k] as Reading | undefined) || null, [blockOf, upkeepRead])
  const targets: Targets | null = data ? data.targets : null
  const cols: Col[] = ['All', 'Miami', 'Broward', 'North']
  const onTarget = (c: Col) => {
    if (!targets) return null
    let hit = 0, judged = 0
    for (const d of KPI_DEFS) { const v = verdictOf(d, reading(c, d.key), targets[d.key]); if (v === 'hit' || v === 'miss') { judged++; if (v === 'hit') hit++ } }
    return { hit, judged }
  }

  return (
    <div className="max-w-[1400px]">
      <LeanHead title="Market board" sub={data ? `${fmtDay(data.from)}${data.from !== data.to ? ' – ' + fmtDay(data.to) : ''} · compared with the ${data.from === data.to ? 'day' : 'period'} before` : 'Each market against its KPIs'}>
        {loading ? <Loader2 className="w-4 h-4 animate-spin text-muted" /> : null}
        {data?.canEdit ? <button className={chip(editTargets)} onClick={() => setEditTargets(v => !v)} title="Set the target for each KPI"><Target className="w-3.5 h-3.5" />Targets</button> : null}
        <IconBtn title="Read it again now" onClick={() => setTick(t => t + 1)}><RefreshCw className="w-4 h-4" /></IconBtn>
      </LeanHead>

      <div className="flex items-center gap-1.5 flex-wrap mb-2">
        {RANGES.map(r => <button key={r.key} className={chip(range === r.key)} onClick={() => setRange(r.key)}>{r.label}</button>)}
      </div>
      <div className="flex items-center gap-1.5 flex-wrap mb-4">
        {cols.map(c => <button key={c} className={chip(focus === c)} onClick={() => setFocus(c)}>{c === 'All' ? 'All markets' : c}</button>)}
      </div>

      {err ? <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] text-rose-700">Could not read the board: {err}</div> : null}
      {data?.degraded?.length ? <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">{data.degraded.join(' · ')}</div> : null}

      {/* THE MARKETS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-5">
        {cols.map(c => <MarketCard key={c} col={c} b={blockOf(c)} sup={c === 'All' ? null : (data?.supervisorsSetting?.[c] || [])} all={data?.supervisorsSetting?.All || []} score={onTarget(c)} on={focus === c} onPick={() => setFocus(c)} loading={loading && !data} />)}
      </div>

      {/* THE SCOREBOARD */}
      <LeanSection title="KPIs against target" right={<span className="text-[11.5px] text-muted">Hover a KPI for how it is counted</span>}>
        {editTargets && data ? <TargetEditor targets={data.targets} onDone={(saved) => { setEditTargets(false); if (saved) setTick(t => t + 1) }} /> : null}
        <div className={BOX}>
          <table className={TABLE}>
            <thead className={THEAD}><tr>
              <th className="px-3 py-2 font-semibold">KPI</th>
              <th className="px-3 py-2 font-semibold text-right">Target</th>
              {cols.map(c => <th key={c} className={'px-3 py-2 font-semibold min-w-[130px] ' + (focus === c ? 'text-ink' : '')}><button onClick={() => setFocus(c)} className="hover:text-ink">{c === 'All' ? 'All markets' : c}</button></th>)}
            </tr></thead>
            <tbody>
              {KPI_DEFS.map(d => (
                <tr key={d.key} className={TR}>
                  <td className="px-3 py-2.5"><a href={d.href} className="font-semibold text-ink hover:underline" title={d.hint}>{d.label}</a></td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-muted whitespace-nowrap">{targets ? (d.better === 'down' ? '≤ ' : '≥ ') + fmtKpi(d.fmt, targets[d.key]) : '…'}</td>
                  {cols.map(c => <td key={c} className={'px-3 py-2.5 align-top ' + (focus === c ? 'bg-app/60' : '')}><KpiCell def={d} r={reading(c, d.key)} target={targets ? targets[d.key] : null} loading={d.key === 'upkeep' ? upkeep[c === 'All' ? 'Miami' : c] === undefined : loading && !data} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </LeanSection>

      {/* THE SCHEDULE */}
      <LeanSection title="When the schedule was done" right={<span className="text-[11.5px] text-muted">Time the day’s last departure clean finished · green by 4 pm · amber after · rose: cleans left</span>}>
        <ScheduleGrid data={data} focus={focus} />
      </LeanSection>

      {/* SUPERVISORS */}
      <LeanSection title="Supervisors" right={data?.canEdit ? <button className={chip(editSup)} onClick={() => setEditSup(v => !v)}><Users className="w-3.5 h-3.5" />Who runs which market</button> : null}>
        {editSup && data ? <SupervisorEditor setting={data.supervisorsSetting} onDone={(saved) => { setEditSup(false); if (saved) setTick(t => t + 1) }} /> : null}
        <Supervisors rows={data?.supervisors || null} focus={focus} board={data} reading={reading} />
      </LeanSection>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-4">
        {/* INSPECTIONS */}
        <LeanSection title="Inspections overdue" n={blockOf(focus)?.inspections.overdue.length} tone={(blockOf(focus)?.inspections.overdue.length || 0) > 0 ? 'rose' : undefined}>
          <Overdue b={blockOf(focus)} showMarket={focus === 'All'} />
        </LeanSection>
        {/* UPKEEP */}
        <LeanSection title="Upkeep" right={<a href="/upkeep" className="text-[11.5px] text-brand-700 hover:underline">Open Upkeep</a>}>
          <UpkeepBlock upkeep={upkeep} focus={focus} target={targets?.upkeep ?? null} />
        </LeanSection>
      </div>

      {/* GUESTS */}
      <LeanSection title="Guests, against each unit’s normal" right={<span className="text-[11.5px] text-muted">Each review vs what that unit usually gets · Booking vs Booking</span>}>
        <Guests b={blockOf(focus)} cols={cols} blockOf={blockOf} focus={focus} />
      </LeanSection>

      {/* NEW UNITS */}
      <LeanSection title="New units · last 90 days" n={blockOf(focus)?.newUnits.length}>
        <NewUnits b={blockOf(focus)} showMarket={focus === 'All'} />
      </LeanSection>

      {data ? <p className="text-[11px] text-muted mt-2 mb-8">Read {new Date(data.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} · vendor-run buildings (Botanica, Park Towers) are not on this board · inspections count only when a supervisor or manager did them</p> : null}
    </div>
  )
}

// ---------------------------------------------------------------- pieces

function MarketCard({ col, b, sup, all, score, on, onPick, loading }: { col: Col; b: MarketBlock | null; sup: string[] | null; all: string[]; score: { hit: number; judged: number } | null; on: boolean; onPick: () => void; loading: boolean }) {
  const t = b?.today
  const live = t && t.total ? t : null
  return (
    <button onClick={onPick} className={'text-left rounded-2xl border bg-white p-3.5 transition ' + (on ? 'border-ink shadow-sm' : 'border-line hover:border-ink/40')}>
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-[15px] font-bold text-ink">{col === 'All' ? 'All markets' : col}</div>
        <div className="text-[11.5px] text-muted tabular-nums">{b ? b.units + ' units' : loading ? '…' : '—'}</div>
      </div>
      <div className="text-[12px] text-muted mt-0.5 truncate" title={sup ? sup.concat(all).join(', ') : ''}>
        {col === 'All' ? 'Every market together' : sup && sup.length ? sup.map(firstLast).join(' · ') : <span className="text-rose-700">No supervisor set</span>}
      </div>
      <div className="mt-3 flex items-end justify-between gap-2">
        <div>
          <div className="text-[22px] font-bold leading-none tabular-nums text-ink">{score && score.judged ? score.hit + '/' + score.judged : loading ? '…' : '—'}</div>
          <div className="text-[11px] text-muted mt-1">KPIs on target</div>
        </div>
        <div className="text-right">
          <div className="text-[13px] font-semibold tabular-nums text-ink">{live ? live.done + ' of ' + live.total : b ? 'No cleans' : '…'}</div>
          <div className="text-[11px] text-muted">cleans done today</div>
        </div>
      </div>
      {live ? (
        <div className="mt-2">
          <Meter pct={pct(live.done, live.total)} title={`${live.done} done, ${live.started} in progress, ${live.open - live.started} not started`} />
          <div className="mt-1.5 flex flex-wrap gap-1">
            {live.started ? <Tag tone="sky">{live.started} in progress</Tag> : null}
            {live.unassigned ? <Tag tone="rose">{live.unassigned} nobody on it</Tag> : null}
            {live.turns ? <Tag tone={live.turnsLate ? 'rose' : live.turnsBy4 === live.turns ? 'emerald' : 'amber'}>{live.turnsBy4}/{live.turns} turns by 4 pm</Tag> : null}
            {live.completeAt != null ? <Tag tone={live.completeAt <= 16 * 60 ? 'emerald' : 'amber'}>all done {hm(live.completeAt)}</Tag> : null}
          </div>
        </div>
      ) : null}
    </button>
  )
}
const firstLast = (n: string) => { const p = n.split(' '); return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '.' : n }

function KpiCell({ def, r, target, loading }: { def: KpiDef; r: Reading | null; target: number | null; loading: boolean }) {
  if (!r || r.value == null) return <span className="text-muted">{loading ? '…' : '—'}</span>
  const v = target == null ? 'none' : verdictOf(def, r, target)
  const ch = changeOf(def, r)
  const tone = changeTone(def, ch)
  const showN = def.fmt !== 'count'
  return (
    <div title={`${def.label}: ${fmtKpi(def.fmt, r.value)}${showN ? ' from ' + r.n : ''}${r.prev != null ? ' · before ' + fmtKpi(def.fmt, r.prev) : ''}`}>
      <div className="flex items-baseline gap-1.5">
        <span className={'text-[15px] font-bold tabular-nums ' + (v === 'miss' ? 'text-rose-700' : v === 'thin' ? 'text-muted' : 'text-ink')}>{fmtKpi(def.fmt, r.value)}</span>
        {ch != null && tone !== 'flat' ? <span className={'text-[11px] font-semibold tabular-nums ' + (tone === 'good' ? 'text-emerald-700' : 'text-rose-700')}>{fmtChange(def, ch)}</span> : null}
      </div>
      {def.fmt === 'pct' ? <div className="mt-1 max-w-[120px]"><Meter pct={r.value} target={target ?? undefined} miss={v === 'miss'} /></div> : null}
      <div className="text-[10.5px] text-muted mt-0.5 tabular-nums">{v === 'thin' ? 'too few to judge (' + r.n + ')' : showN ? 'from ' + r.n : v === 'miss' ? 'over the limit' : ''}</div>
    </div>
  )
}

function TargetEditor({ targets, onDone }: { targets: Targets; onDone: (saved: boolean) => void }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(KPI_DEFS.map(d => [d.key, String(targets[d.key])])))
  const [busy, setBusy] = useState(false), [e, setE] = useState<string | null>(null)
  const save = async () => {
    setBusy(true); setE(null)
    const t: Record<string, number> = {}
    for (const d of KPI_DEFS) t[d.key] = Number(vals[d.key])
    const r = await fetch('/api/markets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ targets: t }) }).then(r => r.json()).catch(() => null)
    setBusy(false)
    if (!r || !r.ok) { setE((r && r.error) || 'Could not save'); return }
    onDone(true)
  }
  return (
    <div className="mb-3 rounded-2xl border border-line bg-white p-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {KPI_DEFS.map(d => (
          <label key={d.key} className="flex items-center justify-between gap-2 text-[12.5px]">
            <span className="text-ink">{d.label} <span className="text-muted">{d.fmt === 'pct' ? '(%)' : d.fmt === 'stars' ? '(stars vs normal)' : '(most)'}</span></span>
            <input value={vals[d.key]} onChange={ev => setVals(v => ({ ...v, [d.key]: ev.target.value }))} inputMode="decimal" className="w-20 rounded-lg border border-line px-2 py-1 text-right tabular-nums" />
          </label>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button onClick={save} disabled={busy} className="rounded-lg bg-ink text-white px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50">{busy ? 'Saving…' : 'Save targets'}</button>
        <button onClick={() => onDone(false)} className="rounded-lg border border-line px-3 py-1.5 text-[12.5px]">Cancel</button>
        {e ? <span className="text-[12px] text-rose-700">{e}</span> : null}
      </div>
    </div>
  )
}

function SupervisorEditor({ setting, onDone }: { setting: Record<string, string[]>; onDone: (saved: boolean) => void }) {
  const keys = ['Miami', 'Broward', 'North', 'All']
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(keys.map(k => [k, (setting[k] || []).join(', ')])))
  const [busy, setBusy] = useState(false), [e, setE] = useState<string | null>(null)
  const save = async () => {
    setBusy(true); setE(null)
    const s: Record<string, string[]> = {}
    for (const k of keys) s[k] = vals[k].split(',').map(x => x.trim()).filter(Boolean)
    const r = await fetch('/api/markets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ supervisors: s }) }).then(r => r.json()).catch(() => null)
    setBusy(false)
    if (!r || !r.ok) { setE((r && r.error) || 'Could not save'); return }
    onDone(true)
  }
  return (
    <div className="mb-3 rounded-2xl border border-line bg-white p-3">
      <div className="text-[12px] text-muted mb-2">Full names as they appear in Breezeway, separated by commas. “Every market” is for someone who covers all of them (maintenance).</div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {keys.map(k => (
          <label key={k} className="flex items-center gap-2 text-[12.5px]">
            <span className="w-28 shrink-0 font-semibold text-ink">{k === 'All' ? 'Every market' : k}</span>
            <input value={vals[k]} onChange={ev => setVals(v => ({ ...v, [k]: ev.target.value }))} className="flex-1 min-w-0 rounded-lg border border-line px-2 py-1" />
          </label>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button onClick={save} disabled={busy} className="rounded-lg bg-ink text-white px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-50">{busy ? 'Saving…' : 'Save'}</button>
        <button onClick={() => onDone(false)} className="rounded-lg border border-line px-3 py-1.5 text-[12.5px]">Cancel</button>
        {e ? <span className="text-[12px] text-rose-700">{e}</span> : null}
      </div>
    </div>
  )
}

function dayTone(r: DayRow): { cls: string; text: string; title: string } {
  if (r.when === 'future') return { cls: 'bg-app text-muted', text: r.total ? String(r.total) : '', title: r.total + ' due' }
  if (!r.total) return { cls: 'bg-app text-muted/60', text: '·', title: 'No departure cleans' }
  if (r.completeAt != null) {
    const good = r.completeAt <= 16 * 60
    return { cls: good ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800', text: hm(r.completeAt).replace(' pm', 'p').replace(' am', 'a'), title: `All ${r.total} done at ${hm(r.completeAt)}${r.turns ? ` · ${r.turnsBy4}/${r.turns} turns by 4 pm` : ''}` }
  }
  if (r.when === 'today') return { cls: 'bg-sky-100 text-sky-800', text: r.done + '/' + r.total, title: `${r.done} of ${r.total} done so far · ${r.started} in progress${r.unassigned ? ' · ' + r.unassigned + ' with nobody on it' : ''}` }
  const left = r.total - r.onDay
  return { cls: 'bg-rose-100 text-rose-700', text: left + ' left', title: `${r.onDay} of ${r.total} finished on the day; ${left} finished later or never${r.turnsLate ? ` · ${r.turnsLate} turns after 4 pm` : ''}` }
}

function ScheduleGrid({ data, focus }: { data: Board | null; focus: Col }) {
  if (!data) return <LeanEmpty>…</LeanEmpty>
  const rows: { name: string; days: DayRow[] }[] = (focus === 'All' ? data.markets.map(m => ({ name: m.market as string, days: m.days })).concat([{ name: 'All', days: data.all.days }]) : data.markets.filter(m => m.market === focus).map(m => ({ name: m.market as string, days: m.days })))
  const days = rows[0]?.days || []
  if (!days.length) return <LeanEmpty>No days in this period.</LeanEmpty>
  return (
    <div className={BOX}>
      <table className="text-[12px] border-separate border-spacing-[3px] p-1">
        <thead><tr>
          <th className="text-left text-[10.5px] uppercase tracking-wider text-muted font-semibold pr-2">Market</th>
          {days.map(d => <th key={d.date} className="text-[10.5px] text-muted font-semibold text-center min-w-[52px]" title={fmtDay(d.date)}>{dow(d.date)} {shortDay(d.date)}</th>)}
          <th className="text-[10.5px] text-muted font-semibold text-right pl-2">Done on day</th>
        </tr></thead>
        <tbody>
          {rows.map(r => {
            const past = r.days.filter(d => d.when !== 'future')
            const due = past.reduce((s, d) => s + (d.when === 'past' ? d.total : d.done), 0), onDay = past.reduce((s, d) => s + d.onDay, 0)
            const complete = r.days.filter(d => d.when === 'past' && d.total)
            const lateDays = complete.filter(d => d.completeAt == null || d.completeAt > 16 * 60).length
            return (
              <tr key={r.name}>
                <td className={'pr-2 font-semibold whitespace-nowrap ' + (r.name === 'All' ? 'text-muted' : 'text-ink')}>{r.name === 'All' ? 'All markets' : r.name}</td>
                {r.days.map(d => { const t = dayTone(d); return <td key={d.date} title={fmtDay(d.date) + ' · ' + t.title} className={'rounded-md text-center tabular-nums font-semibold py-1.5 px-1 whitespace-nowrap ' + t.cls}>{t.text}</td> })}
                <td className="pl-2 text-right tabular-nums whitespace-nowrap"><span className="font-semibold text-ink">{due ? Math.round((onDay / due) * 100) + '%' : '—'}</span>{complete.length ? <span className="text-muted"> · {lateDays} late day{lateDays === 1 ? '' : 's'}</span> : null}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function Supervisors({ rows, focus, board, reading }: { rows: SupervisorRow[] | null; focus: Col; board: Board | null; reading: (c: Col, k: KpiKey) => Reading | null }) {
  if (!rows) return <LeanEmpty>…</LeanEmpty>
  const list = focus === 'All' ? rows : rows.filter(s => s.markets.indexOf(focus) >= 0 || s.markets.indexOf('All markets') >= 0 || (s.byMarket[focus] || 0) > 0)
  if (!list.length) return <LeanEmpty>No supervisor set for {focus} yet. Use “Who runs which market”.</LeanEmpty>
  const span = board ? Math.round((Date.parse(board.to) - Date.parse(board.from)) / 864e5) + 1 : 1
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
      {list.map(s => {
        const ownMarkets = s.markets.filter(m => m !== 'All markets') as MarketKey[]
        const delta = s.inspections - s.prevInspections
        return (
          <div key={s.name} className="rounded-2xl border border-line bg-white p-3.5">
            <div className="flex items-baseline justify-between gap-2">
              <div className="font-bold text-ink text-[14px] truncate">{s.name}</div>
              <div className="text-[11.5px] text-muted whitespace-nowrap">{s.markets.length ? s.markets.join(' · ') : 'inspected here'}</div>
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-2">
              <Stat v={String(s.inspections)} label="inspections" sub={s.prevInspections || s.inspections ? (delta > 0 ? '+' : delta < 0 ? '−' : '±') + Math.abs(delta) + ' vs before' : ''} tone={delta < 0 ? 'bad' : delta > 0 ? 'good' : undefined} />
              <Stat v={s.inspections ? Math.round((s.afterClean / s.inspections) * 100) + '%' : '—'} label="after a clean" sub={s.afterClean + ' checked a clean'} />
              <Stat v={s.daysActive + '/' + span} label="days out" sub={s.passAvg != null ? 'pass ' + Math.round(s.passAvg) + '% (' + s.scored + ')' : 'no scored checks'} />
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1">
              {s.overdue ? <Tag tone="rose">{s.overdue} overdue on them</Tag> : <Tag tone="emerald">nothing overdue</Tag>}
              {s.dueToday ? <Tag tone="amber">{s.dueToday} due today</Tag> : null}
              <Tag>last {ago(s.lastAt)}</Tag>
              {Object.keys(s.byMarket).length > 1 ? <Tag>{Object.keys(s.byMarket).map(m => m + ' ' + s.byMarket[m]).join(' · ')}</Tag> : null}
            </div>
            {ownMarkets.length && board ? (
              <div className="mt-2.5 pt-2 border-t border-line/70 text-[11.5px] text-muted">
                {ownMarkets.map(m => {
                  const misses = KPI_DEFS.filter(d => verdictOf(d, reading(m, d.key), board.targets[d.key]) === 'miss')
                  return <div key={m}><span className="font-semibold text-ink">{m}</span>: {misses.length ? <span className="text-rose-700">off target on {misses.map(d => d.short).join(', ')}</span> : <span className="text-emerald-700">every judged KPI on target</span>}</div>
                })}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
function Stat({ v, label, sub, tone }: { v: string; label: string; sub?: string; tone?: 'good' | 'bad' }) {
  return (
    <div>
      <div className="text-[18px] font-bold leading-none tabular-nums text-ink">{v}</div>
      <div className="text-[10.5px] text-muted mt-1">{label}</div>
      {sub ? <div className={'text-[10.5px] mt-0.5 tabular-nums ' + (tone === 'bad' ? 'text-rose-700' : tone === 'good' ? 'text-emerald-700' : 'text-muted')}>{sub}</div> : null}
    </div>
  )
}

function Overdue({ b, showMarket }: { b: MarketBlock | null; showMarket: boolean }) {
  if (!b) return <LeanEmpty>…</LeanEmpty>
  const list = b.inspections.overdue
  if (!list.length) return <LeanEmpty>No unit inspection is past its day.{b.inspections.dueToday ? ` ${b.inspections.dueToday} due today.` : ''}</LeanEmpty>
  return (
    <div className={LIST + ' max-h-[420px] overflow-y-auto'}>
      {list.slice(0, 60).map(o => (
        <div key={o.id} className="px-3 py-2 flex items-start gap-2">
          <Tag tone={o.daysLate > 3 ? 'rose' : 'amber'}>{o.daysLate}d late</Tag>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] text-ink truncate" title={o.name}>{o.name}</div>
            <div className="text-[11.5px] text-muted truncate">{o.unit}{showMarket ? '' : ''} · due {shortDay(o.date)} · {o.who.length ? o.who.join(', ') : <span className="text-rose-700">nobody on it</span>}</div>
          </div>
        </div>
      ))}
    </div>
  )
}

function UpkeepBlock({ upkeep, focus, target }: { upkeep: Record<string, UpkeepSum | null | 'err'>; focus: Col; target: number | null }) {
  const ms = focus === 'All' ? BOARD_MARKETS : [focus as MarketKey]
  return (
    <div className={LIST}>
      {ms.map(m => {
        const u = upkeep[m]
        if (u === undefined) return <div key={m} className="px-3 py-2.5 text-[13px] text-muted">{m} …</div>
        if (u === 'err' || u === null) return <div key={m} className="px-3 py-2.5 text-[13px] text-muted">{m}: could not read Upkeep</div>
        const miss = target != null && u.healthPct != null && u.healthPct < target
        return (
          <div key={m} className="px-3 py-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold text-ink text-[13px]">{m}</span>
              <span className={'tabular-nums font-bold text-[14px] ' + (miss ? 'text-rose-700' : 'text-ink')}>{u.healthPct != null ? Math.round(u.healthPct) + '% current' : '—'}</span>
            </div>
            <div className="mt-1.5"><Meter pct={u.healthPct} target={target ?? undefined} miss={miss} /></div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {u.late ? <Tag tone="rose">{u.late} late</Tag> : <Tag tone="emerald">nothing late</Tag>}
              {u.late90 ? <Tag tone="rose">{u.late90} over 90 days</Tag> : null}
              {u.soon ? <Tag tone="amber">{u.soon} due in 14 days</Tag> : null}
              {u.awaiting ? <Tag tone="violet">{u.awaiting} waiting on approval</Tag> : null}
              {u.worst.map(w => <Tag key={w.label}>{w.label} {w.late}</Tag>)}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Guests({ b, cols, blockOf, focus }: { b: MarketBlock | null; cols: Col[]; blockOf: (c: Col) => MarketBlock | null; focus: Col }) {
  if (!b) return <LeanEmpty>…</LeanEmpty>
  const star = (v: number | null) => v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(2)
  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-3">
      <div className={BOX}>
        <table className={TABLE}>
          <thead className={THEAD}><tr>
            <th className="px-3 py-2 font-semibold">Market</th>
            <th className="px-3 py-2 font-semibold text-right" title="Reviews written in the period">Reviews</th>
            <th className="px-3 py-2 font-semibold text-right" title="Average stars (stored out of 5)">Avg</th>
            <th className="px-3 py-2 font-semibold text-right" title="Each review against that unit’s normal">vs normal</th>
            <th className="px-3 py-2 font-semibold text-right" title="Airbnb cleanliness against that unit’s cleanliness normal">Clean vs normal</th>
            <th className="px-3 py-2 font-semibold text-right" title="3 or under (Booking 7/10 or under)">Low</th>
            <th className="px-3 py-2 font-semibold text-right" title="Guest issues opened per 100 check-ins">Issues / 100</th>
            <th className="px-3 py-2 font-semibold text-right" title="Guest issues open right now">Open</th>
          </tr></thead>
          <tbody>
            {cols.map(c => { const x = blockOf(c); if (!x) return null; const g = x.guests; return (
              <tr key={c} className={TR + (focus === c ? ' bg-app/60' : '')}>
                <td className="px-3 py-2 font-semibold text-ink">{c === 'All' ? 'All markets' : c}</td>
                <td className="px-3 py-2 text-right tabular-nums">{g.reviews}</td>
                <td className="px-3 py-2 text-right tabular-nums">{g.avg != null ? g.avg.toFixed(2) : '—'}</td>
                <td className={'px-3 py-2 text-right tabular-nums font-semibold ' + (g.vsNorm != null && g.vsNorm < -0.05 ? 'text-rose-700' : g.vsNorm != null && g.vsNorm > 0.05 ? 'text-emerald-700' : 'text-ink')}>{star(g.vsNorm)}</td>
                <td className={'px-3 py-2 text-right tabular-nums font-semibold ' + (g.cleanVsNorm != null && g.cleanVsNorm < -0.05 ? 'text-rose-700' : g.cleanVsNorm != null && g.cleanVsNorm > 0.05 ? 'text-emerald-700' : 'text-ink')}>{star(g.cleanVsNorm)}<span className="text-muted font-normal text-[11px]"> ({g.cleanN})</span></td>
                <td className={'px-3 py-2 text-right tabular-nums ' + (g.low ? 'text-rose-700 font-semibold' : '')}>{g.low}</td>
                <td className="px-3 py-2 text-right tabular-nums">{g.issuesPer100 != null ? g.issuesPer100.toFixed(1) : '—'}<span className="text-muted text-[11px]"> ({g.issues})</span></td>
                <td className={'px-3 py-2 text-right tabular-nums ' + (g.issuesOpen ? 'font-semibold text-ink' : 'text-muted')}>{g.issuesOpen}</td>
              </tr>
            ) })}
          </tbody>
        </table>
      </div>
      <div>
        <div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1.5 px-1">Units below their normal{focus !== 'All' ? ' · ' + focus : ''}</div>
        {b.guests.below.length ? (
          <div className={LIST}>
            {b.guests.below.map(u => (
              <a key={u.listingId} href="/reviews" className="px-3 py-2 flex items-center gap-2 hover:bg-app/60">
                <Tag tone={u.gap <= -0.3 || u.low ? 'rose' : 'amber'}>{star(u.gap)}</Tag>
                <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{u.unit}</span>
                <span className="text-[11.5px] text-muted tabular-nums whitespace-nowrap">{u.avg.toFixed(2)} vs {u.norm.toFixed(2)} · {u.n} review{u.n === 1 ? '' : 's'}{u.low ? ' · ' + u.low + ' low' : ''}</span>
              </a>
            ))}
          </div>
        ) : <LeanEmpty>Every unit with reviews in the period is at or above its normal.</LeanEmpty>}
      </div>
    </div>
  )
}

function NewUnits({ b, showMarket }: { b: MarketBlock | null; showMarket: boolean }) {
  if (!b) return <LeanEmpty>…</LeanEmpty>
  if (!b.newUnits.length) return <LeanEmpty>No unit created in the last 90 days.</LeanEmpty>
  const live = b.newUnits.filter(u => u.live).length
  return (
    <div className={BOX}>
      <div className="px-3 py-2 text-[12px] text-muted border-b border-line">{live} of {b.newUnits.length} live{b.newUnits.length - live ? <span className="text-rose-700 font-semibold"> · {b.newUnits.length - live} not live yet</span> : null}</div>
      <table className={TABLE}>
        <thead className={THEAD}><tr>
          <th className="px-3 py-2 font-semibold">Unit</th>
          <th className="px-3 py-2 font-semibold">State</th>
          <th className="px-3 py-2 font-semibold text-right">Created</th>
          <th className="px-3 py-2 font-semibold text-right" title="Days from created in Guesty to its first confirmed booking">To first booking</th>
        </tr></thead>
        <tbody>
          {b.newUnits.map(u => (
            <tr key={u.id} className={TR}>
              <td className="px-3 py-2"><div className="text-ink font-semibold">{u.unit}</div>{showMarket ? null : null}<div className="text-[11.5px] text-muted">{u.building}</div></td>
              <td className="px-3 py-2"><Tag tone={u.live ? 'emerald' : (u.age || 0) > 14 ? 'rose' : 'amber'} title={u.why}>{u.state.toLowerCase()}</Tag></td>
              <td className="px-3 py-2 text-right tabular-nums text-muted whitespace-nowrap">{u.age != null ? u.age + ' days ago' : '—'}</td>
              <td className="px-3 py-2 text-right tabular-nums">{u.toFirstBooking != null ? u.toFirstBooking + ' days' : <span className="text-muted">no booking yet</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

