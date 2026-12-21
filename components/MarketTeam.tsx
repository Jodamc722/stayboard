'use client'
// THE TEAM TAB of the market dashboard (market dashboards PR 2b, Jon 2026-12-17): each person in the market head's
// markets with today's shift, within-KPI today, inspections passed, portal training, the ONE housekeeper score
// (Eric's DRR kpi-scorecard, read through /api/scorecards/kpi) and their personal dashboard in a side panel with
// Assign retraining. Never pay, HR notes, phone or email. A source that did not answer says so; nothing is guessed.
import { useEffect, useMemo, useState } from 'react'
import { X, ExternalLink, Trophy } from 'lucide-react'
import { teamRows, teamTiles, dashT, type DashLang, type TeamPerson, type TeamRow } from '@/lib/market-dash-rules'
import { scT, indexTone, noTaskTone, type ScBar, type ScMarketKpis, type ScPerson } from '@/lib/kpi-scorecard'
import { nameMatches } from '@/lib/person-name'

const NAVY = '#0A175F'
const getJson = (u: string) => fetch(u, { cache: 'no-store' }).then(async r => ({ status: r.status, j: r.ok ? await r.json().catch(() => null) : null })).catch(() => ({ status: 0, j: null }))
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

type Sc = { connected: boolean; reason?: string; period?: string; board: { rank: number; name: string; score: number; cleans: number }[]; team?: ScMarketKpis | null; people?: ScPerson[] } | null
type Me = { name: string; score: number | null; rank: number | null; of: number; ranked: boolean; bars: ScBar[]; nudge: string | null } | null

export function MarketTeam({ market, markets, lang }: { market: string; markets: string[]; lang: DashLang }) {
  const t = dashT(lang), st = scT(lang), es = lang === 'es'
  const [people, setPeople] = useState<TeamPerson[] | null | 'denied'>(null)
  const [cc, setCc] = useState<{ shifts: Record<string, string>; kpi: { person: string; within: number; finished: number; delta: number | null }[] } | null>(null)
  const [sc, setSc] = useState<Sc>(null)
  const [open, setOpen] = useState<TeamRow | null>(null)

  useEffect(() => {
    getJson('/api/training/member?overview=1').then(({ status, j }) => setPeople(status === 401 || status === 403 ? 'denied' : j && j.ok ? (j.people || []) : []))
  }, [])
  useEffect(() => {
    setCc(null); setSc(null)
    getJson('/api/command-center').then(({ j }) => {
      if (!j || !j.ok) { setCc({ shifts: {}, kpi: [] }); return }
      const shifts: Record<string, string> = {}
      for (const [n, v] of Object.entries<any>(j.onShift || {})) shifts[n] = (v && v.label) || 'On'
      const by = new Map<string, { within: number; finished: number; delta: number }>()
      for (const x of (j.tasks || [])) {
        if (x.kind !== 'departures' || !x.assignees?.length || !x.done || !x.kpiMin || !x.startedAt || !x.finishedAt) continue
        const mins = (Date.parse(x.finishedAt) - Date.parse(x.startedAt)) / 60000
        if (!(mins > 0)) continue
        const p = x.assignees[0], r = by.get(p) || { within: 0, finished: 0, delta: 0 }
        r.finished++; if (mins <= x.kpiMin) r.within++; r.delta += mins - x.kpiMin; by.set(p, r)
      }
      setCc({ shifts, kpi: Array.from(by.entries()).map(([person, r]) => ({ person, within: r.within, finished: r.finished, delta: Math.round(r.delta) })) })
    })
    getJson('/api/scorecards/kpi?market=' + encodeURIComponent(market) + '&lang=' + lang).then(({ status, j }) =>
      setSc(status === 401 || status === 403 ? { connected: false, reason: 'access', board: [] } : j && j.ok ? { connected: !!j.connected, reason: j.reason, period: j.period, board: j.board || [], team: j.team || null, people: Array.isArray(j.people) ? j.people : undefined } : { connected: false, board: [] }))
  }, [market, lang])

  const rows = useMemo(() => Array.isArray(people) && cc ? teamRows(people, [market], todayET(), cc.shifts, cc.kpi, nameMatches) : [], [people, cc, market])
  const tiles = useMemo(() => teamTiles(rows), [rows])
  // Eric's scorecard is THE team KPI (Jon 12-17). Owner/admin get his per-person rows; everyone else keeps the
  // within-KPI-today column until Jon turns the scores on for the team.
  const eric = sc && sc.connected && sc.people ? sc.people : null
  const ericOf = (name: string) => (eric ? eric.find(p => nameMatches(p.name, name)) || null : null)

  if (people === 'denied') return <p className="rounded-2xl border border-line bg-white p-4 text-[13px] text-slate-600">{t('Team numbers need Training edit access.')}</p>
  return (
    <div className="flex flex-col gap-4">
      {sc && sc.connected && sc.team ? <EricKpis team={sc.team} period={sc.period} es={es} /> : null}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.filter(x => !(eric && x.key === 'kpi')).map(x => <div key={x.key} className="rounded-2xl border border-line bg-white p-3">
          <div className="text-[12px] font-semibold text-slate-600">{es ? x.es : x.en}</div>
          <div className={'mt-0.5 text-[24px] font-bold ' + 'text-[#0A175F]'}>{people === null || !cc ? '…' : x.value}</div>
          {x.sub && <div className="text-[11.5px] text-slate-500">{es ? x.sub.es : x.sub.en}</div>}
        </div>)}
      </div>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <section className="min-w-0 flex-1 overflow-x-auto rounded-2xl border border-line bg-white">
          <table className="w-full text-left text-[13px]">
            <thead><tr className="border-b border-line text-[12px] text-slate-500">
              {['Person', 'Today', eric ? 'Score' : 'Within KPI', 'Inspections', 'Portal training', ''].map(h => <th key={h} className="px-3 py-2 font-semibold">{h ? t(h) : ''}</th>)}
            </tr></thead>
            <tbody>
              {people === null || !cc ? <tr><td colSpan={6} className="px-3 py-4 text-slate-500">…</td></tr>
                : !rows.length ? <tr><td colSpan={6} className="px-3 py-4 text-slate-500">{t('Nobody on this market yet.')}</td></tr>
                : rows.map(r => <tr key={r.key} className="border-b border-line/60 last:border-0">
                  <td className="px-3 py-2"><button type="button" onClick={() => setOpen(r)} className="text-left font-semibold text-[#0A175F] hover:underline">{r.name}</button><div className="text-[11.5px] text-slate-500">{[r.title, r.tenure && (es ? r.tenure.es : r.tenure.en)].filter(Boolean).join(' · ')}</div></td>
                  <td className="px-3 py-2 text-slate-700">{r.shift || <span className="text-slate-400">{t('Off')}</span>}</td>
                  {eric ? <EricCell p={ericOf(r.name)} es={es} />
                    : <td className="px-3 py-2" title={r.kpiPct == null ? t('No finished cleans yet') : undefined}>{r.kpiPct == null ? <span className="text-[12px] text-slate-500">{t('No finished cleans yet')}</span> : <span className="font-semibold text-[#0A175F]">{r.kpiPct}%</span>}</td>}
                  <td className="px-3 py-2">{r.inspPass == null ? <span className="text-[12px] text-slate-500">{t('No inspections yet')}</span> : r.inspPass + '%'}</td>
                  <td className="px-3 py-2"><span className={r.trainingLate > 0 ? 'font-bold text-[#0A175F]' : r.training.red ? 'font-semibold text-slate-500' : 'text-slate-700'}>{es ? r.training.es : r.training.en}</span>
                    {r.training.pct != null && <div className="mt-1 h-1 w-24 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: r.training.pct + '%', background: NAVY }} /></div>}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <button onClick={() => setOpen(r)} className="rounded-lg border border-line px-2.5 py-1 text-[12px] font-semibold text-ink">{t('Dashboard')}</button>
                    {r.code && <a href={'/learn/' + r.code} target="_blank" rel="noreferrer" className="ml-1.5 inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-[12px] font-semibold text-ink">{t('Portal')}<ExternalLink size={11} /></a>}
                  </td>
                </tr>)}
            </tbody>
          </table>
        </section>
        <Leaderboard sc={sc} st={st} />
      </div>
      {open && <PersonPanel row={open} market={market} lang={lang} onClose={() => setOpen(null)} />}
    </div>
  )
}

const IDX: Record<'good' | 'bad', string> = { good: 'text-emerald-700', bad: 'text-rose-700' }
const idx = (x: number | null) => x == null ? '—' : x.toFixed(2)
const pctOf = (x: number | null) => x == null ? '—' : Math.round(x * 100) + '%'

/** Eric's team KPIs for this market: team score, minutes per clean, off-task and untimed shares, the supervisor's grade. */
function EricKpis({ team, period, es }: { team: ScMarketKpis; period?: string; es: boolean }) {
  const nt = noTaskTone(team.noTaskShare)
  const cells: [string, string, string, string?][] = [
    [es ? 'Puntaje del equipo' : 'Team score', team.score == null ? '—' : String(Math.round(team.score)), es ? '70 = en meta' : '70 = on target'],
    [es ? 'Minutos por limpieza' : 'Minutes per clean', team.minutesPerClean == null ? '—' : String(Math.round(team.minutesPerClean)), es ? 'minutos-persona, Breezeway' : 'person-minutes, Breezeway'],
    [es ? 'Fuera de tarea' : 'Off-task', pctOf(team.noTaskShare), es ? 'horas marcadas sin tarea' : 'clocked hours not in a task', nt === 'good' ? 'text-emerald-700' : nt === 'bad' ? 'text-rose-700' : nt === 'mid' ? 'text-amber-700' : undefined],
    [es ? 'Sin temporizador' : 'Untimed cleans', pctOf(team.untimedShare), es ? '20% o más = 0 puntos' : '20% or more scores 0'],
  ]
  if (team.supervisor) cells.push([es ? 'Nota del supervisor' : 'Supervisor grade', team.supervisor.grade == null ? '—' : String(Math.round(team.supervisor.grade)),
    `${team.supervisor.name} · ${es ? 'equipo' : 'team'} ${team.supervisor.teamScore == null ? '—' : Math.round(team.supervisor.teamScore)} + ${(team.supervisor.bonus ?? 0).toFixed(1)}`])
  return (
    <section className="rounded-2xl border border-line bg-white p-3">
      <div className="flex items-center gap-2 text-[12px] font-semibold text-slate-600"><Trophy size={13} style={{ color: NAVY }} />{es ? 'KPIs de Eric' : "Eric's KPIs"}{period && <span className="ml-auto font-normal text-slate-500">{period} · {team.cleaners} {es ? 'en ranking' : 'ranked'}</span>}</div>
      <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-5">
        {cells.map(([k, v, sub, tone]) => <div key={k}><div className="text-[11.5px] text-slate-500">{k}</div><div className={'text-[22px] font-bold ' + (tone || 'text-[#0A175F]')}>{v}</div><div className="text-[11px] text-slate-500">{sub}</div></div>)}
      </div>
    </section>
  )
}

/** A person's Eric score with the two speed indexes under it (lower is better; ≤0.90 green, ≥1.10 red). */
function EricCell({ p, es }: { p: ScPerson | null; es: boolean }) {
  if (!p) return <td className="px-3 py-2 text-slate-400" title={es ? 'No está en la tabla de Eric' : "Not on Eric's scorecard"}>—</td>
  const n = indexTone(p.vsNorm), b = indexTone(p.vsBudget)
  return (
    <td className="px-3 py-2 whitespace-nowrap">
      <span className="font-semibold text-[#0A175F]">{p.score ?? '—'}</span>
      {p.ranked && p.rank ? <span className="ml-1 text-[11px] text-slate-500">#{p.rank}</span> : <span className="ml-1 text-[11px] text-slate-400">{es ? 'sin ranking' : 'not ranked'}</span>}
      <div className="text-[11px] text-slate-500">{es ? 'unidad' : 'unit'} <span className={n ? IDX[n] : ''}>{idx(p.vsNorm)}</span> · {es ? 'presup.' : 'budget'} <span className={b ? IDX[b] : ''}>{idx(p.vsBudget)}</span></div>
    </td>
  )
}

function Leaderboard({ sc, st }: { sc: Sc; st: (s: string) => string }) {
  // Scores stay Jon-only until he turns them on for the team: no card at all for anyone else.
  if (sc && sc.reason === 'jon_only') return null
  return (
    <aside className="w-full shrink-0 rounded-2xl border border-line bg-white p-4 lg:w-[300px]">
      <div className="flex items-center gap-2"><Trophy size={15} style={{ color: NAVY }} /><h3 className="text-[14px] font-bold text-ink">{st('Top of the team')}</h3>{sc?.period && <span className="ml-auto text-[11.5px] text-slate-500">{sc.period}</span>}</div>
      {!sc ? <p className="mt-2 text-[12.5px] text-slate-500">…</p>
        : !sc.connected ? <p className="mt-2 text-[12.5px] text-slate-600">{sc.reason === 'jon_only' ? <span className="font-semibold">{st('Shown to Jon only for now.')}</span> : <><span className="font-semibold">{st('Not connected yet')}</span>{sc.reason === 'not_shared' ? ' · ' + st("Eric's scorecard isn't shared with Lighthouse yet.") : ''}</>}</p>
        : !sc.board.length ? <p className="mt-2 text-[12.5px] text-slate-600">{st('Nobody ranked in this market yet.')}</p>
        : <ol className="mt-2 flex flex-col gap-1">{sc.board.slice(0, 10).map(r => <li key={r.rank + r.name} className="flex items-center gap-2 text-[13px]">
          <span className={'grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11.5px] font-bold ' + (r.rank <= 3 ? 'bg-[#F3EADB] text-[#0A175F]' : 'text-slate-500')}>{r.rank}</span>
          <span className="truncate text-ink">{r.name}</span><span className="ml-auto font-bold text-[#0A175F]">{r.score}</span></li>)}</ol>}
    </aside>
  )
}

// One bar colour (Mia 12-17): the number tells the story.
const TONE: Record<ScBar['tone'], string> = { good: NAVY, mid: NAVY, low: NAVY, nudge: NAVY }

function PersonPanel({ row, market, lang, onClose }: { row: TeamRow; market: string; lang: DashLang; onClose: () => void }) {
  const t = dashT(lang), st = scT(lang), es = lang === 'es'
  const [prof, setProf] = useState<any>(null)
  const [me, setMe] = useState<Me | 'none' | 'hidden'>(null)
  const [pick, setPick] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [due, setDue] = useState('')
  const [sent, setSent] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // PERSON STATS (Jon 12-21, ops thread list): last 7 days from the desk Dashboard's own read, so the numbers match it:
  // Homebase clocked vs the KPI budget of their departure cleans, and % of finished cleans within KPI. Housekeepers only
  // (the Dashboard leaves everyone else out); hours only where the Dashboard shows hours to this viewer.
  const [kpi, setKpi] = useState<{ budgetH: number | null; clockedH: number | null; gap: { text: string; over: boolean } | null; withinPct: number | null; cleans: number } | null | 'none'>(null)
  useEffect(() => {
    setKpi(null)
    const first = row.name.trim().split(/\s+/)[0].toLowerCase()
    getJson('/api/one-page/dash?' + new URLSearchParams({ market, preset: 'last7' }).toString()).then(({ j }) => {
      const hit = j && j.ok && Array.isArray(j.team) ? j.team.find((r: any) => String(r.name || '').trim().split(/\s+/)[0].toLowerCase() === first) : null
      setKpi(hit ? { budgetH: hit.budgetH ?? null, clockedH: hit.clockedH ?? null, gap: hit.gap ?? null, withinPct: hit.withinPct ?? null, cleans: hit.cleans || 0 } : 'none')
    })
  }, [row.name, market])
  useEffect(() => {
    getJson('/api/training/member?key=' + encodeURIComponent(row.key)).then(({ j }) => setProf(j && j.ok ? j : false))
    getJson('/api/scorecards/kpi?market=' + encodeURIComponent(market) + '&person=' + encodeURIComponent(row.name) + '&lang=' + lang).then(({ j }) => setMe(j && j.ok && j.reason === 'jon_only' ? 'hidden' : j && j.ok && j.me ? j.me : 'none'))
  }, [row.key, row.name, market, lang])
  const post = async (body: any, ok: string) => {
    setBusy(true)
    const r = await fetch('/api/training/member', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json()).catch(() => null)
    setBusy(false); setSent(r && r.ok !== false ? ok : (r && r.error) || 'That did not save.')
  }
  const training: any[] = (prof && prof.training) || []
  const s = prof && prof.stats
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div className="h-full w-full max-w-[440px] overflow-y-auto bg-white p-5 shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start gap-2"><div><h2 className="text-[18px] font-bold text-[#0A175F]">{row.name}</h2><div className="text-[12px] text-slate-500">{[row.title, row.tenure && (es ? row.tenure.es : row.tenure.en)].filter(Boolean).join(' · ')}</div></div>
          <button onClick={onClose} aria-label={t('Close')} className="ml-auto rounded-lg p-1 text-slate-500 hover:bg-slate-100"><X size={18} /></button></div>

        {me !== 'hidden' && <section className="mt-4">
          <h3 className="text-[13px] font-bold text-ink">{st('Score')}</h3>
          {me === null ? <p className="text-[12.5px] text-slate-500">…</p>
            : me === 'none' ? <p className="text-[12.5px] text-slate-600">{st('Not connected yet')}</p>
            : <>
              <div className="mt-1 flex items-baseline gap-3"><span className="text-[28px] font-bold text-[#0A175F]">{me.score ?? '—'}</span><span className="text-[12.5px] text-slate-600">{me.rank ? `${st('Rank')} ${me.rank} / ${me.of}` : st('Not ranked yet')}</span></div>
              {me.nudge && <p className="mt-1.5 inline-block rounded-full bg-[#F3EADB] px-2.5 py-0.5 text-[12px] font-semibold text-[#0A175F]">{me.nudge}</p>}
              <ul className="mt-2 flex flex-col gap-1.5">{me.bars.map(b => <li key={b.part}>
                <div className="flex text-[12px]"><span className="text-slate-700">{es ? b.es : b.en}</span><span className="ml-auto font-semibold text-ink">{b.points ?? '—'}</span></div>
                <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: (b.points ?? 0) + '%', background: TONE[b.tone] }} /></div></li>)}</ul>
            </>}
        </section>}

        <section className="mt-4 rounded-xl border border-line p-3">
          <h3 className="text-[13px] font-bold text-ink">{t('Last 7 days')}</h3>
          {kpi === null ? <p className="text-[12.5px] text-slate-500">…</p> : kpi === 'none' ? <p className="text-[12.5px] text-slate-600">{t('No departure cleans in the last 7 days.')}</p> : <div className="mt-1 grid grid-cols-2 gap-2">
            <div><div className="text-[11px] text-slate-500">{t('Clocked vs KPI budget')}</div>
              <div className="text-[16px] font-bold text-[#0A175F]">{kpi.budgetH == null ? '—' : `${kpi.clockedH == null ? '—' : kpi.clockedH + ' h'} / ${kpi.budgetH} h`}</div>
              {kpi.gap ? <div className="text-[11.5px]" style={kpi.gap.over ? { color: NAVY, fontWeight: 700 } : { color: '#6D7480' }}>{kpi.gap.text}</div> : null}</div>
            <div><div className="text-[11px] text-slate-500">{t('Within KPI')}</div>
              <div className="text-[16px] font-bold text-[#0A175F]">{kpi.withinPct == null ? '—' : kpi.withinPct + '%'}</div>
              <div className="text-[11.5px] text-slate-500">{kpi.cleans} {kpi.cleans === 1 ? t('clean finished') : t('cleans finished')}</div></div>
          </div>}
        </section>

        <section className="mt-5 grid grid-cols-3 gap-2">
          {[['Cleans (30 days)', s?.cleans30], ['Hours per clean', s?.hoursPerClean], ['Inspection pass', s?.avgPassRate != null ? Math.round(s.avgPassRate) + '%' : null]].map(([k, v]) =>
            <div key={k as string} className="rounded-xl border border-line p-2"><div className="text-[11px] text-slate-500">{t(k as string)}</div><div className="text-[16px] font-bold text-[#0A175F]">{prof === null ? '…' : v ?? '—'}</div></div>)}
        </section>

        <section className="mt-5">
          <h3 className="text-[13px] font-bold text-ink">{t('Training')}</h3>
          {prof === null ? <p className="text-[12.5px] text-slate-500">…</p> : prof === false ? <p className="text-[12.5px] text-slate-600">{st('Not connected yet')}</p>
            : <ul className="mt-1 flex max-h-[300px] flex-col gap-1 overflow-y-auto">{training.slice().sort((a, b) => Number(!!b.assignment) - Number(!!a.assignment)).map(x => {
              // ASSIGN TRAINING (Jon 12-21): lessons not given yet are listed too (hollow, slate), so a lead can assign a new one.
              const given = !!x.assignment, done = given && !!x.assignment.completedAt, late = given && !done && x.assignment.dueOn && x.assignment.dueOn < todayET()
              const on = pick.includes(x.id)
              return <li key={x.id}><button type="button" aria-pressed={on} title={t('Pick the lessons to redo')} onClick={() => setPick(p => on ? p.filter(y => y !== x.id) : [...p, x.id])}
                className={'flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-[12.5px] ' + (on ? 'bg-[#F3EADB]' : 'hover:bg-slate-50')}>
                <span aria-hidden className={'w-3 shrink-0 font-bold ' + (done ? 'text-[#0A175F]' : 'text-slate-400')}>{done ? '✓' : '○'}</span>
                <span className={'truncate ' + (late ? 'font-bold text-[#0A175F]' : done || !given ? 'text-slate-500' : 'text-[#0A175F]')}>{(es && x.title.es) || x.title.en}</span>
                {!given && <span className="ml-auto shrink-0 text-[11px] text-slate-400">{t('Not given yet')}</span>}
                {late && <span className="ml-auto shrink-0 text-[11px] font-bold text-[#0A175F]">{t('Overdue')}</span>}</button></li>
            })}</ul>}
        </section>

        <section className="mt-5 rounded-xl border border-line p-3">
          <h3 className="text-[13px] font-bold text-ink">{t('Assign training')}</h3>
          <p className="text-[11.5px] text-slate-500">{t('Tick lessons above: new ones or ones to redo')}</p>
          <textarea value={note} onChange={e => setNote(e.target.value.slice(0, 500))} placeholder={t('What happened (optional)')} className="mt-2 h-16 w-full rounded-lg border border-line p-2 text-[12.5px]" />
          <label className="mt-1 flex items-center gap-2 text-[12px] text-slate-600">{t('Due')}<input type="date" value={due} onChange={e => setDue(e.target.value)} className="rounded-lg border border-line px-2 py-1 text-[12px]" /></label>
          <button disabled={busy || !pick.length} onClick={() => post({ action: 'retrain', personKey: row.key, kind: 'other', note: note || null, itemIds: pick, dueOn: due || null }, t('Sent'))} className="mt-2 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold text-white" style={{ background: busy || !pick.length ? '#C4C7CE' : NAVY }}>{t('Assign')}{pick.length ? ' (' + pick.length + ')' : ''}</button>
        </section>

        <div className="mt-4 flex flex-wrap gap-2">
          {row.code && <a href={'/learn/' + row.code} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-semibold text-ink">{t('Open portal')}<ExternalLink size={12} /></a>}
          {row.portal === 'resend' && <button disabled={busy} onClick={() => post({ action: 'invite', personKey: row.key }, t('Sent'))} className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-semibold text-ink">{t('Send portal link')}</button>}
        </div>
        {sent && <p className="mt-2 text-[12.5px] font-semibold text-[#0A175F]">{sent}</p>}
      </div>
    </div>
  )
}
