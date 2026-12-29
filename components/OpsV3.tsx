'use client'
// OPS BOARD v3.3, owner-only preview at /ops (Jon 2026-12-19 14:40Z GO on the mock "OPS BOARD v3.1"; build list
// market-dashboards/v3/build-list-v3.md). PR A = shell + Board + Dashboard. Schedule Day (smart order, suggestions),
// + Add tasks and the new Week / By property come in the next PRs; until then those tabs embed today's desk views.
// The team's desk (/plan) is untouched. Rules: lib/ops-v3-rules.
// ROUND 2 (Jon 2026-12-21 15:26Z "radical revamp"): Board replaced by Today (components/OpsDeskToday, lib/ops-desk-r2-rules).
import { useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { DeskPushBar } from '@/components/DeskPushBar'
import { OpsScheduleDay } from '@/components/OpsV3Schedule'
import { CrewCard } from '@/components/OpsV3Board'
import { OpsDeskToday, RoutinesWeek } from '@/components/OpsDeskToday'
import { DashColumn } from '@/components/OnePageDash'
import { kpiWeek } from '@/lib/one-page-dash-rules'
import { NAVY, SAND, SLATE, RED, getJson, todayET, LABEL, Box, useDay, useStage, StageNote } from '@/components/ops-v3-ui'
import { inspOrder, arrivalWord, isClean, type V3Tile, type V3Person } from '@/lib/ops-v3-rules'

// SPEED (audit 12-21, C): the other tabs load only when opened (ScheduleBoard alone is ~1,900 lines).
const ld = <div className="rounded-2xl border border-line bg-white p-4 text-[13px] text-slate-400">Loading…</div>
const ScheduleBoard = dynamic(() => import('@/components/ScheduleBoard').then(m => m.ScheduleBoard), { loading: () => ld })
const OnePageSchedule = dynamic(() => import('@/components/OnePageSchedule').then(m => m.OnePageSchedule), { loading: () => ld })
const OnePageByProperty = dynamic(() => import('@/components/OnePageByProperty').then(m => m.OnePageByProperty), { loading: () => ld })
const MarketTeam = dynamic(() => import('@/components/MarketTeam').then(m => m.MarketTeam), { loading: () => ld })
const DeskUpkeep = dynamic(() => import('@/components/OnePageUpkeep').then(m => m.DeskUpkeep), { loading: () => ld })
const DeskInventory = dynamic(() => import('@/components/OnePageUpkeep').then(m => m.DeskInventory), { loading: () => ld })
const DeskInspections = dynamic(() => import('@/components/OnePageTabs').then(m => m.DeskInspections), { loading: () => ld })
const DeskNewProps = dynamic(() => import('@/components/OnePageTabs').then(m => m.DeskNewProps), { loading: () => ld })
const OpenClose = dynamic(() => import('@/components/OpenClose').then(m => m.OpenClose), { loading: () => ld })
// GE LOG per market on the Schedule tab (Jon 12-29): suggested work on top, departures first, assignments staged for Push.
// GE LOG IS THE DEFAULT Schedule view (Jon 12-29 16:53Z "implement that in the office preview"): one per market, unassigned
// cleans by building then unit. The Scheduler's own GE Log and the /plan desk are unchanged (Jon 16:54Z).
const DeskGeLog = dynamic(() => import('@/components/DeskGeLog').then(m => m.DeskGeLog), { loading: () => ld })
const ScheduleAdd = dynamic(() => import('@/components/OpsV3Schedule').then(m => m.ScheduleAdd), { loading: () => ld })

type Mk = 'All' | 'Miami' | 'North'
type Sub = 'Both' | 'Broward' | 'Palm Beach'
// ROUND 2 (Jon 2026-12-21): Today · Week plan · Schedule (Classic kept, Jon 12-19) · Inspections · Maintenance (out of Today)
// · KPIs (the old Dashboard). The rest under More.
type Tab = 'today' | 'week' | 'schedule' | 'inspections' | 'maintenance' | 'kpis' | 'inventory' | 'team' | 'newprops' | 'upkeep' | 'openclose'
const TABS: { k: Tab; label: string }[] = [{ k: 'today', label: 'Today' }, { k: 'week', label: 'Week plan' }, { k: 'schedule', label: 'Schedule' }, { k: 'inspections', label: 'Inspections' }, { k: 'maintenance', label: 'Maintenance' }, { k: 'kpis', label: 'KPIs' }]
const MORE: { k: Tab; label: string }[] = [{ k: 'inventory', label: 'Inventory' }, { k: 'team', label: 'Team' }, { k: 'newprops', label: 'New properties' }, { k: 'upkeep', label: 'Upkeep (view only)' }, { k: 'openclose', label: 'Open / close' }]
/** API scope key, the task markets it covers, and the single desk markets the embedded tabs take. */
function scopeOf(m: Mk, sub: Sub): { api: string; markets: string[] | null; desk: ('Miami' | 'Broward' | 'North')[] } {
  if (m === 'Miami') return { api: 'Miami', markets: ['Miami'], desk: ['Miami'] }
  if (m === 'North') return sub === 'Broward' ? { api: 'Broward', markets: ['Broward'], desk: ['Broward'] } : sub === 'Palm Beach' ? { api: 'PalmBeach', markets: ['North'], desk: ['North'] } : { api: 'North', markets: ['Broward', 'North'], desk: ['Broward', 'North'] }
  return { api: 'All', markets: null, desk: ['Miami', 'Broward', 'North'] }
}
const deskName = (d: string) => (d === 'North' ? 'Palm Beach' : d)

export function OpsV3() {
  const [m, setM] = useState<Mk>('All')
  const [sub, setSub] = useState<Sub>('Both')
  const [tab, setTab] = useState<Tab>('today')
  const [more, setMore] = useState(false)
  const [adding, setAdding] = useState(false)
  const [date, setDate] = useState(todayET())
  const [sched, setSched] = useState<'day' | 'gelog' | 'classic' | 'week' | 'property'>('gelog')
  const [bump, setBump] = useState(0)
  // SPEED (audit D): one scope object per market pick, so the day's task filter isn't rebuilt every render.
  const sc = useMemo(() => scopeOf(m, sub), [m, sub])
  // SPEED (audit A): one day read for Today and Maintenance, kept across tab and market switches.
  const [pushed, setPushed] = useState(0)
  const day = useDay(sc.api, sc.markets, date, pushed)
  const onStaged = () => setBump(n => n + 1)
  const pill = (on: boolean) => 'h-8 rounded-full px-3 text-[12.5px] font-semibold border ' + (on ? 'border-transparent text-[#0A175F]' : 'border-white/30 text-white/85 hover:text-white')
  const perDesk = (f: (d: 'Miami' | 'Broward' | 'North') => React.ReactNode) => (
    <div className="flex flex-col gap-5">{sc.desk.map(d => <div key={d}>{sc.desk.length > 1 ? <h3 className={'mb-2 ' + LABEL} style={{ color: SLATE }}>{deskName(d)}</h3> : null}{f(d)}</div>)}</div>)

  return (
    <div className="flex flex-col gap-4 pb-20 sm:pb-0">
      <header className="rounded-2xl px-5 py-4 text-white flex flex-wrap items-center gap-4" style={{ background: NAVY }}>
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-[0.2em] text-white/70">Ops board · owner preview</div>
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Julius+Sans+One&display=swap" />
          <h1 className="text-[22px] leading-tight" style={{ fontFamily: '"Julius Sans One", var(--font-ui), sans-serif' }}>{m === 'All' ? 'All markets' : m === 'Miami' ? 'Miami' : sub === 'Both' ? 'Broward' : sub === 'Broward' ? 'Broward only' : `Broward · ${sub}`}</h1>
          {m === 'North' ? <div className="mt-1.5 inline-flex gap-1" role="group" aria-label="Broward area">
            {(['Both', 'Broward', 'Palm Beach'] as Sub[]).map(s => <button key={s} onClick={() => setSub(s)} aria-pressed={sub === s} className={'h-6 rounded-full px-2.5 text-[11.5px] font-semibold border ' + (sub === s ? 'border-transparent text-[#0A175F]' : 'border-white/30 text-white/85 hover:text-white')} style={sub === s ? { background: SAND } : undefined}>{s === 'Both' ? 'Broward + Palm Beach' : s === 'Broward' ? 'Broward only' : s}</button>)}
          </div> : null}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="flex gap-2" role="group" aria-label="Market">
            {(['All', 'Miami', 'North'] as Mk[]).map(x => <button key={x} onClick={() => setM(x)} aria-pressed={m === x} className={pill(m === x)} style={m === x ? { background: SAND } : undefined}>{x === 'All' ? 'All markets' : x === 'North' ? 'Broward' : x}</button>)}
          </div>
          <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} aria-label="Day" className="h-8 rounded-full border border-white/30 bg-transparent px-3 text-[12.5px] font-semibold text-white [color-scheme:dark]" />
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative max-w-full">
          <nav className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-white p-1" aria-label="Ops tabs">
            {TABS.map(t => <button key={t.k} onClick={() => { setTab(t.k); setMore(false) }} aria-pressed={tab === t.k} className={'shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-semibold ' + (tab === t.k ? 'text-white' : 'text-slate-600 hover:text-ink')} style={tab === t.k ? { background: NAVY } : undefined}>{t.label}</button>)}
            <button onClick={() => setMore(v => !v)} aria-expanded={more} className={'shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-semibold ' + (MORE.some(x => x.k === tab) ? 'text-white' : 'text-slate-600 hover:text-ink')} style={MORE.some(x => x.k === tab) ? { background: NAVY } : undefined}>{MORE.find(x => x.k === tab)?.label || 'More'} ▾</button>
          </nav>
          {more ? <div role="menu" className="absolute right-0 top-full z-30 mt-1 w-52 rounded-xl border border-line bg-white p-1 shadow-lg">
            {MORE.map(x => <button key={x.k} role="menuitem" onClick={() => { setTab(x.k); setMore(false) }} className="block w-full rounded-lg px-3 py-2 text-left text-[13px] font-semibold text-slate-700 hover:bg-[#FBF7F4]">{x.label}</button>)}
          </div> : null}
        </div>
        {/* One save model: every desk change is staged; one Push sends it to Breezeway with a stamp. */}
        {/* Jon 12-19 23:22 ET (schedule clearly and easily): Push shows on every scope. Assigning on "All markets" staged changes
            that had no Push on screen until a single market was picked; /api/one-page/push takes All and NorthAll. */}
        <div className="sm:ml-auto"><DeskPushBar floatWhenPending key={sc.api} market={sc.desk.length === 1 ? sc.desk[0] : sc.desk.length === 2 ? 'NorthAll' : 'All'} refresh={bump} onPushed={() => setPushed(n => n + 1)} /></div>
      </div>

      {tab === 'today' && <OpsDeskToday day={day} api={sc.api} desks={sc.desk} date={date} onStaged={onStaged} />}
      {tab === 'week' && <div className="flex flex-col gap-4"><RoutinesWeek api={sc.api} date={date} onStaged={onStaged} /><h2 className="text-[14px] font-semibold" style={{ color: SLATE }}>This week by cleaner</h2>{perDesk(d => <OnePageSchedule key={d} market={d} onStaged={onStaged} />)}</div>}
      {tab === 'maintenance' && <div className="flex flex-col gap-4"><Maintenance day={day} api={sc.api} desks={sc.desk} date={date} onStaged={onStaged} />{perDesk(d => <DeskUpkeep key={d} market={d} />)}</div>}
      {tab === 'kpis' && <Dashboard key={sc.api} api={sc.api} date={date} onTab={t => setTab(t === 'today' ? 'today' : t === 'team' ? 'team' : t === 'inspections' ? 'inspections' : t === 'newprops' ? 'newprops' : 'schedule')} />}
      {tab === 'schedule' && <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-line bg-white p-0.5 text-[12.5px] font-semibold" role="group" aria-label="Schedule view">
          {(['gelog', 'day', 'classic', 'week', 'property'] as const).map(v => <button key={v} onClick={() => setSched(v)} aria-pressed={sched === v} className={'rounded-md px-3 py-1 ' + (sched === v ? 'text-white' : 'text-slate-600')} style={sched === v ? { background: NAVY } : undefined}>{v === 'day' ? 'Day' : v === 'gelog' ? 'GE Log' : v === 'classic' ? 'Classic' : v === 'week' ? 'Week' : 'By property'}</button>)}
        </div>
          <button onClick={() => setAdding(v => !v)} aria-expanded={adding} className="ml-auto h-8 rounded-lg px-3 text-[12.5px] font-semibold text-white" style={{ background: NAVY }}>+ Add tasks</button>
        </div>
        {adding ? <ScheduleAdd key={sc.api + date} api={sc.api} markets={sc.markets} desks={sc.desk} date={date} onStaged={() => setBump(n => n + 1)} onClose={() => setAdding(false)} /> : null}
        {/* Jon 12-19 15:58Z: keep the classic Scheduler (quick clean assigning) next to the new Day (whole day, every task type). */}
        {sched === 'day' ? <OpsScheduleDay key={sc.api + date} api={sc.api} markets={sc.markets} desks={sc.desk} date={date} reload={pushed} onStaged={() => setBump(n => n + 1)} /> : perDesk(d => sched === 'gelog' ? <DeskGeLog key={d + date} market={d} staged onStaged={onStaged} /> : sched === 'classic' ? <ScheduleBoard key={d} lockMarket={d} /> : sched === 'week' ? <OnePageSchedule key={d} market={d} onStaged={onStaged} /> : <OnePageByProperty key={d} market={d} ops={{ onStaged, refresh: pushed }} />)}
      </div>}
      {tab === 'inspections' && <div className="flex flex-col gap-3">
        <InspectionsDay key={sc.api + date} api={sc.api} markets={sc.markets} date={date} onStaged={() => setBump(n => n + 1)} />
        <h2 className="text-[14px] font-semibold" style={{ color: SLATE }}>This week</h2>
        {perDesk(d => <DeskInspections key={d} market={d} />)}
      </div>}
      {tab === 'inventory' && perDesk(d => <DeskInventory key={d} market={d} />)}
      {tab === 'team' && perDesk(d => <MarketTeam key={d} market={d} markets={[d]} lang="en" />)}
      {tab === 'newprops' && perDesk(d => <DeskNewProps key={d} market={d} />)}
      {tab === 'upkeep' && perDesk(d => <DeskUpkeep key={d} market={d} />)}
      {tab === 'openclose' && <OpenClose />}
    </div>
  )
}

// ---------------------------------------------------------------- INSPECTIONS (build list 7)
// The day's inspections in check-in order: late (guest due in, not done) first, then by arrival, done at the bottom.
const INSP_TAG: Record<string, { label: string; color: string; bold?: boolean }> = {
  late: { label: 'Late', color: RED, bold: true }, started: { label: 'Started', color: NAVY, bold: true }, due: { label: 'Due', color: SLATE }, done: { label: 'Done', color: SLATE },
}
function InspectionsDay({ api, markets, date, onStaged }: { api: string; markets: string[] | null; date: string; onStaged: () => void }) {
  const { cc, stays, roster, tasks, people, nowMin, isToday } = useDay(api, markets, date)
  const { staged, give } = useStage(roster, tasks, onStaged)
  const [showDone, setShowDone] = useState(false)
  if (cc === null || stays === null) return <Box title="Inspections today"><p className="text-[12.5px]" style={{ color: SLATE }}>Loading…</p></Box>
  if (cc === false) return <Box title="Inspections today"><p className="text-[12.5px]" style={{ color: SLATE }}>Inspections did not load. Try again in a minute.</p></Box>
  const rows = inspOrder(tasks, stays || {}, nowMin, isToday)
  // The chain that matters: an inspection can't start until the unit's clean is done.
  const cleanOf = (lid: string | null) => (lid ? tasks.find(x => isClean(x.kind) && x.listingId === lid) : undefined)
  const open = rows.filter(r => r.state !== 'done'), done = rows.filter(r => r.state === 'done')
  const waiting = open.filter(r => { const c = cleanOf(r.t.listingId); return !!c && !c.done }).length
  const first = (n: string) => n.split(/\s+/)[0]
  const unitLabel = (u: string) => u.replace(/\/\d+$/, '')
  return (
    <Box title={`Inspections ${isToday ? 'today' : 'this day'} · ${rows.length}`} right={<span className="text-[12px]" style={{ color: SLATE }}>In check-in order · late first</span>}>
      <p className="mb-1 text-[12.5px]" style={{ color: SLATE }}>{open.length} due · {done.length} done{waiting ? <> · <b style={{ color: NAVY }}>{waiting} waiting on the clean</b></> : null}</p>
      {!rows.length ? <p className="text-[12.5px]" style={{ color: SLATE }}>No inspections on this day.</p> : <ul className="flex flex-col">{open.map(({ t, state }) => {
        const tag = INSP_TAG[state], s = t.listingId ? (stays || {})[t.listingId] : undefined, c = cleanOf(t.listingId)
        const wait = !!c && !c.done, st = c ? staged[c.id] : undefined
        const cleanWord = !c ? null : c.done ? 'Clean done' : (c.started ? 'Cleaning' : 'To clean') + (c.assignees.length ? ' · ' + first(c.assignees[0]) : ': not assigned')
        return <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2 first:border-t-0">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13.5px] font-semibold text-ink">{unitLabel(t.unit)} <span className="font-normal" style={{ color: SLATE }}>· {arrivalWord(s)}</span></div>
            <div className="truncate text-[12px]" style={{ color: SLATE }}>Inspector {t.assignees.length ? t.assignees.map(first).join(', ') : 'not assigned'}{cleanWord ? <> · <span style={wait ? { color: NAVY, fontWeight: 700 } : undefined}>{cleanWord}</span></> : null}</div>
          </div>
          {wait && !c.done ? <select aria-label="Reassign the clean" value="" disabled={st?.state === 'busy'} onChange={e => { if (e.target.value) give(c.id, e.target.value) }} className="h-8 rounded-lg border border-line bg-white px-2 text-[12.5px]">
            <option value="">{st?.state === 'staged' ? 'Clean staged' : 'Reassign clean…'}</option>{people.map(p => <option key={p} value={p}>{p}</option>)}
          </select> : null}
          <a href={'https://app.breezeway.io/task/' + encodeURIComponent(t.id)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-lg border px-3 text-[12.5px] font-semibold" style={{ borderColor: NAVY, color: NAVY }}>Open</a>
          <span className="w-[86px] text-right text-[12px]" style={{ color: tag.color, fontWeight: tag.bold ? 700 : 600 }}>{wait && state !== 'late' ? 'Waiting on clean' : tag.label}</span>
          {c && st && st.state !== 'staged' && st.state !== 'busy' ? <div className="basis-full"><StageNote st={st} onAnyway={() => give(c.id, st.person, true)} /></div> : null}
        </li>
      })}</ul>}
      {done.length ? <div className="border-t border-line pt-2">
        <button onClick={() => setShowDone(v => !v)} aria-expanded={showDone} className="text-[12.5px] font-semibold" style={{ color: SLATE }}>{done.length} done {showDone ? '▾' : '▸'}</button>
        {showDone ? <ul className="mt-1 flex flex-col opacity-60">{done.map(({ t }) => <li key={t.id} className="truncate py-1 text-[12.5px]" style={{ color: SLATE }}>{unitLabel(t.unit)} · Inspector {t.assignees.length ? t.assignees.map(first).join(', ') : 'not assigned'}</li>)}</ul> : null}
      </div> : null}
    </Box>
  )
}


// ---------------------------------------------------------------- MAINTENANCE (round 2: its own tab, out of Today)
function Maintenance({ day, api, desks, date, onStaged }: { day: ReturnType<typeof useDay>; api: string; desks: string[]; date: string; onStaged: () => void }) {
  const { staged, give, idOf } = useStage(day.roster, day.tasks, onStaged)
  if (day.cc === false) return <Box><p className="text-[13px] text-slate-600">Could not read the day. Try again in a minute.</p></Box>
  if (!day.cc) return <Box><p className="text-[13px] text-slate-400">Loading the day…</p></Box>
  return <CrewCard api={api} desks={desks} date={date} tasks={day.tasks} staged={staged} give={give} idOf={idOf} shiftMin={day.shiftMin} onStaged={onStaged} />
}

// ---------------------------------------------------------------- DASHBOARD
// Jon 2026-12-19 23:22 ET: "very clear KPI data for them to review ... default to the day and the KPI week, which is Sunday
// to Saturday". Today and the KPI week sit side by side (the desk's own numbers, /api/one-page/dash: cleans done, turns
// ready by check-in, hours per turn against KPI, inspections, departures to assign, the team, maintenance billed vs
// clocked); the second column can switch to the last full KPI week. Eric's DRR scorecard keeps its own window below.
const DASH_MARKET: Record<string, string> = { All: 'All', Miami: 'Miami', Broward: 'Broward', North: 'NorthAll', PalmBeach: 'North' }
// THE DESK DATE DRIVES THE KPI TAB (Dana 12-29: it always showed today and Eric's window whatever day was picked). The day
// column is the picked day and the KPI weeks are the picked day's week and the one before. Eric's scorecard keeps its own
// window (Jon 12-29 17:04Z: KPIs come from Eric's app), and says so when the picked day is outside it.
function Dashboard({ api, date, onTab }: { api: string; date: string; onTab: (t: string) => void }) {
  const [second, setSecond] = useState<'week' | 'lastweek'>('week')
  const realToday = todayET()
  const today = date || realToday
  const md = (ymd: string, wd = false) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { ...(wd ? { weekday: 'short' as const } : {}), month: 'short', day: 'numeric' })
  const wk = kpiWeek(today), prev = kpiWeek(new Date(Date.parse(wk.from + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10))
  const dm = DASH_MARKET[api] || 'All'
  const weekTitle = second === 'week' ? `KPI week · ${md(wk.from, true)} – ${md(wk.to, true)}${realToday < wk.to ? ' (so far)' : ''}` : `Last KPI week · ${md(prev.from, true)} – ${md(prev.to, true)}`
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[12.5px]" style={{ color: SLATE }}>The KPI week runs Sunday to Saturday. Tap a tile to open the tab behind it.</p>
        <div className="ml-auto inline-flex rounded-lg border border-line bg-white p-0.5 text-[12.5px] font-semibold" role="group" aria-label="Second column">
          {(['week', 'lastweek'] as const).map(k => <button key={k} onClick={() => setSecond(k)} aria-pressed={second === k} className={'rounded-md px-3 py-1 ' + (second === k ? 'text-white' : 'text-slate-600')} style={second === k ? { background: NAVY } : undefined}>{k === 'week' ? 'This KPI week' : 'Last KPI week'}</button>)}
        </div>
      </div>
      <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
        <DashColumn key={'t' + dm + today} title={`${today === realToday ? 'Today' : 'Day'} · ${md(today, true)}`} market={dm} preset={today === realToday ? 'today' : 'custom'} from={today} to={today} onTab={onTab} compact noDrr />
        <DashColumn key={second + dm + today} title={weekTitle} market={dm} preset={today === realToday ? second : 'custom'} from={second === 'week' ? wk.from : prev.from} to={second === 'week' ? wk.to : prev.to} onTab={onTab} compact noDrr />
      </div>
      <details className="rounded-2xl border border-line bg-white p-4">
        <summary className="cursor-pointer text-[14px] font-bold text-ink">Eric&apos;s KPI scorecard <span className="font-normal" style={{ color: SLATE }}>· its own date window, from the DRR</span></summary>
        <div className="mt-3"><EricScorecard api={api} date={today} /></div>
      </details>
    </div>
  )
}
function EricScorecard({ api, date }: { api: string; date: string }) {
  const [d, setD] = useState<{ tiles: V3Tile[]; people: V3Person[]; source: { from: string | null; to: string | null; syncedAt: string | null; staffing: boolean } | null } | null | false>(null)
  useEffect(() => { getJson('/api/ops-v3/kpi?market=' + api).then(j => setD(j && j.ok ? j : false)) }, [api])
  if (d === false) return <Box><p className="text-[13px] text-slate-600">Could not read Eric&apos;s KPI feed.</p></Box>
  if (!d) return <Box><p className="text-[13px] text-slate-400">Loading KPIs…</p></Box>
  if (!d.source) return <Box><p className="text-[13px] text-slate-600">Eric&apos;s KPI scorecard has no housekeepers yet.</p></Box>
  const f = (s: string | null) => (s ? new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '?')
  const v = (n: number | null, suf = '') => (n == null ? '—' : n + suf)
  return (
    <div className="flex flex-col gap-4">
      {d.source.from && d.source.to && (date < d.source.from || date > d.source.to) ? <p className="rounded-lg border border-line bg-white px-3 py-2 text-[12.5px] font-semibold" style={{ color: NAVY }}>Eric&apos;s scorecard covers {f(d.source.from)} – {f(d.source.to)}, so it doesn&apos;t include {f(date)}. The day and week columns above follow the date you picked.</p> : null}
      <p className="text-[12.5px]" style={{ color: SLATE }}>Eric&apos;s KPI scorecard · {f(d.source.from)} – {f(d.source.to)}{d.source.syncedAt ? ` · synced ${new Date(d.source.syncedAt).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}{d.source.staffing ? '' : ' · staffing not read, everyone counted'}</p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
        {d.tiles.map(t => (
          <section key={t.key} className="rounded-2xl border border-line bg-white p-4">
            <div className={LABEL} style={{ color: SLATE }}>{t.label}{t.ownerOnly ? ' · only you' : ''}</div>
            <div className="mt-1 text-[28px] leading-none" style={{ color: NAVY, fontWeight: t.flag ? 800 : 500 }}>{t.value}</div>
            {t.flag ? <div className="mt-1 text-[12px] font-extrabold" style={{ color: NAVY }}>Misses goal</div> : null}
            {t.sub ? <div className="mt-1 text-[12px] text-slate-700">{t.sub}</div> : null}
            <div className="mt-1.5 text-[11.5px]" style={{ color: SLATE }}>{t.goal}</div>
          </section>))}
      </div>
      <Box title="Per cleaner">
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead><tr className="text-left" style={{ color: SLATE }}>{['Name', 'Cleans', 'Clocked h', 'KPI h', 'Labor vs KPI', 'Speed', 'Untimed', 'No task', 'Turns on time', 'Score'].map(h => <th key={h} className="py-1.5 pr-3 font-semibold">{h}</th>)}</tr></thead>
            <tbody>{d.people.map(p => (
              <tr key={p.name} className="border-t border-line" style={{ opacity: p.counted ? 1 : 0.55 }}>
                <td className="py-1.5 pr-3 font-semibold text-ink">{p.name}{p.counted ? '' : <span className="ml-1 text-[11px] font-normal" style={{ color: SLATE }}>not counted</span>}</td>
                <td className="pr-3">{p.cleans}</td><td className="pr-3">{v(p.clockedH)}</td><td className="pr-3">{v(p.kpiH)}</td>
                <td className="pr-3" style={{ color: NAVY, fontWeight: p.laborPct != null && p.laborPct > 105 ? 800 : 400 }}>{v(p.laborPct, '%')}</td>
                <td className="pr-3" style={{ color: NAVY, fontWeight: p.speed != null && p.speed >= 1.1 ? 800 : 400 }}>{p.speed == null ? '—' : p.speed.toFixed(2)}</td>
                <td className="pr-3">{v(p.untimedPct, '%')}</td><td className="pr-3">{v(p.noTaskPct, '%')}</td><td className="pr-3">{p.turns}</td><td className="pr-3">{v(p.score)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      </Box>
    </div>
  )
}
