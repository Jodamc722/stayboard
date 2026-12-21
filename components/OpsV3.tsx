'use client'
// OPS BOARD v3.3, owner-only preview at /ops (Jon 2026-12-19 14:40Z GO on the mock "OPS BOARD v3.1"; build list
// market-dashboards/v3/build-list-v3.md). PR A = shell + Board + Dashboard. Schedule Day (smart order, suggestions),
// + Add tasks and the new Week / By property come in the next PRs; until then those tabs embed today's desk views.
// The team's desk (/plan) is untouched. Rules: lib/ops-v3-rules.
import { useEffect, useState } from 'react'
import { ScheduleBoard } from '@/components/ScheduleBoard'
import { OnePageSchedule } from '@/components/OnePageSchedule'
import { OnePageByProperty } from '@/components/OnePageByProperty'
import { DeskPushBar } from '@/components/DeskPushBar'
import { MarketTeam } from '@/components/MarketTeam'
import { DeskUpkeep, DeskInventory } from '@/components/OnePageUpkeep'
import { DeskInspections, DeskNewProps } from '@/components/OnePageTabs'
import { OpsScheduleDay, ScheduleAdd } from '@/components/OpsV3Schedule'
import { OpenClose } from '@/components/OpenClose'
import { DeparturesCard, CrewCard } from '@/components/OpsV3Board'
import { DashColumn } from '@/components/OnePageDash'
import { kpiWeek } from '@/lib/one-page-dash-rules'
import { NAVY, SAND, SLATE, RED, getJson, todayET, STATE, LABEL, STATE_ORDER, Box, borderOf, useDay, useStage, type LTask } from '@/components/ops-v3-ui'
import {
  readiness, needsNow, inspOrder, suggestPerson, leadOf, unitState, groupUnits, layDay, arrivalWord, clock, isClean, toMin, DAY_START,
  type V3Task, type V3Stay, type UnitState, type V3Tile, type V3Person,
} from '@/lib/ops-v3-rules'

type Mk = 'All' | 'Miami' | 'North'
type Sub = 'Both' | 'Broward' | 'Palm Beach'
type Tab = 'board' | 'dashboard' | 'schedule' | 'inspections' | 'inventory' | 'team' | 'newprops' | 'upkeep' | 'openclose'
const TABS: { k: Tab; label: string }[] = [{ k: 'board', label: 'Board' }, { k: 'dashboard', label: 'Dashboard' }, { k: 'schedule', label: 'Schedule' }, { k: 'inspections', label: 'Inspections' }, { k: 'inventory', label: 'Inventory' }, { k: 'team', label: 'Team' }]
const MORE: { k: Tab; label: string }[] = [{ k: 'newprops', label: 'New properties' }, { k: 'upkeep', label: 'Upkeep (view only)' }, { k: 'openclose', label: 'Open / close' }]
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
  const [tab, setTab] = useState<Tab>('board')
  const [more, setMore] = useState(false)
  const [adding, setAdding] = useState(false)
  const [date, setDate] = useState(todayET())
  const [sched, setSched] = useState<'day' | 'classic' | 'week' | 'property'>('day')
  const [bump, setBump] = useState(0)
  const sc = scopeOf(m, sub)
  const pill = (on: boolean) => 'h-8 rounded-full px-3 text-[12.5px] font-semibold border ' + (on ? 'border-transparent text-[#0A175F]' : 'border-white/30 text-white/85 hover:text-white')
  const perDesk = (f: (d: 'Miami' | 'Broward' | 'North') => React.ReactNode) => (
    <div className="flex flex-col gap-5">{sc.desk.map(d => <div key={d}>{sc.desk.length > 1 ? <h3 className={'mb-2 ' + LABEL} style={{ color: SLATE }}>{deskName(d)}</h3> : null}{f(d)}</div>)}</div>)

  return (
    <div className="flex flex-col gap-4">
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
        <div className="ml-auto"><DeskPushBar key={sc.api} market={sc.desk.length === 1 ? sc.desk[0] : sc.desk.length === 2 ? 'NorthAll' : 'All'} refresh={bump} onPushed={() => { /* views reload on their own */ }} /></div>
      </div>

      {tab === 'board' && <Board key={sc.api + date} api={sc.api} markets={sc.markets} desks={sc.desk} date={date} onStaged={() => setBump(n => n + 1)} />}
      {tab === 'dashboard' && <Dashboard key={sc.api} api={sc.api} onTab={t => setTab(t === 'today' ? 'board' : t === 'team' ? 'team' : t === 'inspections' ? 'inspections' : t === 'newprops' ? 'newprops' : 'schedule')} />}
      {tab === 'schedule' && <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-line bg-white p-0.5 text-[12.5px] font-semibold" role="group" aria-label="Schedule view">
          {(['day', 'classic', 'week', 'property'] as const).map(v => <button key={v} onClick={() => setSched(v)} aria-pressed={sched === v} className={'rounded-md px-3 py-1 ' + (sched === v ? 'text-white' : 'text-slate-600')} style={sched === v ? { background: NAVY } : undefined}>{v === 'day' ? 'Day' : v === 'classic' ? 'Classic' : v === 'week' ? 'Week' : 'By property'}</button>)}
        </div>
          <button onClick={() => setAdding(v => !v)} aria-expanded={adding} className="ml-auto h-8 rounded-lg px-3 text-[12.5px] font-semibold text-white" style={{ background: NAVY }}>+ Add tasks</button>
        </div>
        {adding ? <ScheduleAdd key={sc.api + date} api={sc.api} markets={sc.markets} desks={sc.desk} date={date} onStaged={() => setBump(n => n + 1)} onClose={() => setAdding(false)} /> : null}
        {/* Jon 12-19 15:58Z: keep the classic Scheduler (quick clean assigning) next to the new Day (whole day, every task type). */}
        {sched === 'day' ? <OpsScheduleDay key={sc.api + date} api={sc.api} markets={sc.markets} desks={sc.desk} date={date} onStaged={() => setBump(n => n + 1)} /> : perDesk(d => sched === 'classic' ? <ScheduleBoard key={d} lockMarket={d} /> : sched === 'week' ? <OnePageSchedule key={d} market={d} /> : <OnePageByProperty key={d} market={d} />)}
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
        </li>
      })}</ul>}
      {done.length ? <div className="border-t border-line pt-2">
        <button onClick={() => setShowDone(v => !v)} aria-expanded={showDone} className="text-[12.5px] font-semibold" style={{ color: SLATE }}>{done.length} done {showDone ? '▾' : '▸'}</button>
        {showDone ? <ul className="mt-1 flex flex-col opacity-60">{done.map(({ t }) => <li key={t.id} className="truncate py-1 text-[12.5px]" style={{ color: SLATE }}>{unitLabel(t.unit)} · Inspector {t.assignees.length ? t.assignees.map(first).join(', ') : 'not assigned'}</li>)}</ul> : null}
      </div> : null}
    </Box>
  )
}

// ---------------------------------------------------------------- BOARD
function Board({ api, markets, desks, date, onStaged }: { api: string; markets: string[] | null; desks: string[]; date: string; onStaged: () => void }) {
  const { cc, stays, roster, tasks, people, nowMin, isToday } = useDay(api, markets, date)
  const { staged, give, idOf } = useStage(roster, tasks, onStaged)
  if (cc === false || stays === false) return <Box><p className="text-[13px] text-slate-600">Could not read the day. Try again in a minute.</p></Box>
  if (!cc || !stays) return <Box><p className="text-[13px] text-slate-400">Loading the day…</p></Box>
  const label = (t: { unit: string }) => t.unit
  const shiftMin: Record<string, number> = {}; for (const p of people) shiftMin[p] = cc.shiftMin
  const r = readiness(tasks, stays, nowMin, shiftMin)
  const nn = needsNow(tasks, stays, nowMin, label)
  return (
    <div className="flex flex-col gap-4">
      <Readiness r={r} />
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
        <div className="min-w-0 flex-1 flex flex-col gap-4">
          {/* Jon 12-19 23:22 ET: departures first (the part of the schedule the team can influence), then the maintenance
              crew and supervisors' work to assign. The timeline and the unit tiles follow. */}
          <DeparturesCard tasks={tasks} stays={stays} nowMin={nowMin} people={people} shiftMin={cc.shiftMin} staged={staged} give={give} isToday={isToday} />
          <CrewCard api={api} desks={desks} date={date} tasks={tasks} staged={staged} give={give} idOf={idOf} shiftMin={cc.shiftMin} onStaged={onStaged} />
          <Dispatch tasks={tasks} stays={stays} nowMin={nowMin} people={people} showNow={isToday} />
          <UnitTiles tasks={tasks} stays={stays} nowMin={nowMin} />
        </div>
        <aside className="w-full xl:w-[340px] shrink-0">
          <Box title="Needs action now">
            {nn.length ? <ul className="flex flex-col divide-y divide-line">{nn.map(x => {
              const t = tasks.find(y => y.id === x.taskId)!
              const pick = suggestPerson(t, people, tasks, cc.shiftMin), st = staged[x.taskId]
              return (
                <li key={x.key} className="flex flex-col gap-1.5 py-2.5">
                  <span>
                    <span className="block text-[13.5px] font-bold text-ink">{x.unit}</span>
                    <span className="block text-[12px]" style={{ color: x.late ? RED : SLATE }}>{x.line}</span>
                  </span>
                  {st?.state === 'staged' ? <span className="text-[12.5px] font-semibold" style={{ color: NAVY }}>Staged for {st.person} · Push to send</span>
                    : st?.state === 'check' ? <span className="flex flex-wrap items-center gap-2 text-[12px]" style={{ color: SLATE }}>{st.msg}<button onClick={() => give(x.taskId, st.person, true)} className="rounded-lg px-2.5 py-1 text-[12px] font-semibold text-white" style={{ background: NAVY }}>Give anyway</button></span>
                    : pick ? <button disabled={st?.state === 'busy'} onClick={() => give(x.taskId, pick.person)} className="self-start rounded-lg px-3 py-1.5 text-left text-[12.5px] font-semibold text-white disabled:!bg-[#C4C7CE]" style={{ background: NAVY }}>
                        {x.action === 'Move' ? 'Move to' : 'Give'} {pick.person.split(/\s+/)[0]} · {pick.why}</button>
                    : <span className="text-[12px]" style={{ color: SLATE }}>Nobody on shift has room. Open Schedule to rearrange.</span>}
                  {st?.state === 'error' ? <span className="text-[12px]" style={{ color: RED }}>{st.msg}</span> : null}
                </li>)
            })}</ul>
              : <p className="text-[12.5px] text-slate-600">Nothing needs you right now.</p>}
          </Box>
        </aside>
      </div>
    </div>
  )
}

function Readiness({ r }: { r: ReturnType<typeof readiness> }) {
  // The bar is UNITS with work today (Mia: not check-ins); units with no work stay out of it.
  const BAR = STATE_ORDER.filter(k => k !== 'noWork')
  const units = BAR.reduce((a, k) => a + r.byState[k], 0), total = units || 1
  const cell = (n: string | number, l: string, red = false) => <div className="min-w-[96px]"><div className="text-[24px] font-bold leading-none" style={{ color: red ? RED : NAVY }}>{n}</div><div className={'mt-1 ' + LABEL} style={{ color: SLATE }}>{l}</div></div>
  const h = (m: number) => Math.round(m / 6) / 10
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <div className="flex flex-wrap gap-6">
        {cell(r.checkIns, 'Check-ins today')}
        {cell(`${r.ready} of ${r.checkIns}`, 'Ready')}
        {cell(r.atRisk, 'At risk', r.atRisk > 0)}
        {cell(r.unassigned, 'Unassigned cleans')}
        {cell(r.capacity ? `${h(r.kpiBooked)} / ${h(r.capacity)} h` : `${h(r.kpiBooked)} h`, r.capacity ? 'KPI hours booked / on shift' : 'KPI hours booked')}
      </div>
      <div className="mt-3 flex h-2.5 overflow-hidden rounded-full" style={{ background: '#F4F5F7' }} aria-hidden>
        {BAR.map(k => r.byState[k] ? <div key={k} style={{ width: `${100 * r.byState[k] / total}%`, background: STATE[k].bar }} /> : null)}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-3 text-[12px]" style={{ color: SLATE }}>
        <span className="font-semibold">Units with work today · {units}</span>
        {BAR.map(k => <span key={k} className="inline-flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-full" style={{ background: STATE[k].bar }} />{STATE[k].label} {r.byState[k]}</span>)}
      </div>
    </section>
  )
}

const T0 = 8 * 60
function Dispatch({ tasks, stays, nowMin, people, showNow }: { tasks: V3Task[]; stays: Record<string, V3Stay>; nowMin: number; people: string[]; showNow: boolean }) {
  const byUnit = groupUnits(tasks)
  // A block wears its unit's state (same fills as the tiles): done → clean or inspected, started → cleaning, late → at risk.
  const blockState = (t: V3Task, late: boolean): UnitState => t.done ? (unitState(byUnit.get(t.listingId || '') || [t], undefined, nowMin) === 'inspected' ? 'inspected' : 'clean') : t.started ? 'cleaning' : late ? 'atRisk' : 'toClean'
  const cleans = tasks.filter(t => isClean(t.kind))
  const tray = cleans.filter(t => !t.assignees.length && !t.done)
  const names = Array.from(new Set([...people, ...cleans.map(leadOf).filter(Boolean)])).sort()
  const rows = names.map(p => ({ p, blocks: layDay(cleans.filter(t => leadOf(t) === p), stays, nowMin) })).filter(x => x.blocks.length || people.includes(x.p))
  // The axis runs to the latest planned end (at least 7 PM) so no clean runs off the right edge.
  const T1 = Math.max(19 * 60, Math.ceil((Math.max(0, ...rows.flatMap(r => r.blocks.map(b => b.end))) + 30) / 60) * 60)
  const pos = (min: number) => `${Math.max(0, Math.min(100, 100 * (min - T0) / (T1 - T0)))}%`
  const hours = Array.from({ length: (T1 - T0) / 60 + 1 }, (_, i) => T0 + i * 60)
  return (
    <Box title="People and hours" right={<span className="hidden sm:inline text-[12px]" style={{ color: SLATE }}>Each clean starts when its unit is free · striped = waiting for checkout</span>}>
      {tray.length ? <div className="mb-3 rounded-xl p-2.5" style={{ background: '#FBF7F4' }}>
        <div className="mb-1.5 text-[12px] font-bold" style={{ color: NAVY }}>Not assigned · {tray.length}</div>
        <div className="flex flex-wrap gap-1.5">{tray.map(t => { const s = t.listingId ? stays[t.listingId] : undefined; return <span key={t.id} className="rounded-lg border bg-white px-2 py-1 text-[12px]" style={{ borderColor: '#D5D8E0' }}><b className="text-ink">{t.unit}</b> <span style={{ color: SLATE }}>· {arrivalWord(s)}</span></span> })}</div>
      </div> : null}
      {/* Phone (Mia #5): one line per person instead of the timeline. */}
      <ul className="flex flex-col sm:hidden">{rows.map(({ p, blocks }) => {
        const next = blocks.find(b => !b.task.done), s = next?.task.listingId ? stays[next.task.listingId] : undefined
        const kpi = Math.round(blocks.reduce((a, b) => a + (b.end - b.start), 0) / 6) / 10
        return <li key={p} className="border-t border-line py-2 text-[13px]"><b className="text-ink">{p}</b> <span style={{ color: SLATE }}>· {kpi} KPI h · {next ? `next ${next.task.unit}, ${s?.in ? 'guest ' + clock(s.in) : 'no arrival today'}` : blocks.length ? 'all done' : 'free'}</span></li>
      })}</ul>
      <div className="hidden sm:block overflow-x-auto"><div className="min-w-[760px]">
      <div className="relative ml-[132px] h-5 text-[10.5px]" style={{ color: SLATE }}>{hours.map(h => <span key={h} className="absolute -translate-x-1/2" style={{ left: pos(h) }}>{clock(h).replace(' ', '')}</span>)}</div>
      {rows.length ? <ul className="flex flex-col">{rows.map(({ p, blocks }) => {
        const kpi = blocks.reduce((a, b) => a + (b.end - b.start), 0)
        return (
          <li key={p} className="flex items-center gap-2 border-t border-line py-1.5">
            <div className="w-[124px] shrink-0"><div className="truncate text-[12.5px] font-bold text-ink">{p}</div><div className="text-[11px]" style={{ color: SLATE }}>{Math.round(kpi / 6) / 10} KPI h · {blocks.length} clean{blocks.length === 1 ? '' : 's'}</div></div>
            <div className="relative h-11 flex-1 rounded-md" style={{ background: '#F7F8FA' }}>
              {showNow ? <div className="absolute inset-y-0 w-px" style={{ left: pos(nowMin), background: RED }} aria-hidden /> : null}
              {blocks.map(b => {
                const s = b.task.listingId ? stays[b.task.listingId] : undefined, bs = blockState(b.task, b.late), st = STATE[bs]
                return <div key={b.task.id}>
                  {b.waitFrom != null ? <div className="absolute inset-y-1 rounded" title="Waiting for checkout" style={{ left: pos(b.waitFrom), width: `calc(${pos(b.start)} - ${pos(b.waitFrom)})`, background: 'repeating-linear-gradient(135deg,#E7E9EF 0 4px,#F7F8FA 4px 8px)' }} /> : null}
                  <div className="absolute inset-y-1 overflow-hidden rounded px-1.5 py-0.5 text-[11px] leading-[1.25]" title={`${b.task.unit} · ${clock(b.start)}–${clock(b.end)} · ${arrivalWord(s)}`}
                    style={{ left: pos(b.start), width: `calc(${pos(b.end)} - ${pos(b.start)})`, background: st.bg, color: st.fg, border: borderOf(bs, b.late) }}>
                    <div className="truncate font-bold">{b.task.unit}{b.task.assignees.length > 1 ? ' + ' + b.task.assignees.slice(1).map(x => x.split(/\s+/)[0]).join(', ') : ''}</div><div className="truncate" style={{ opacity: 0.8 }}>{arrivalWord(s)}</div>
                  </div>
                </div>
              })}
            </div>
          </li>)
      })}</ul> : <p className="text-[12.5px] text-slate-600">No cleaners on shift or assigned for this day.</p>}
      </div></div>
    </Box>
  )
}

function UnitTiles({ tasks, stays, nowMin }: { tasks: V3Task[]; stays: Record<string, V3Stay>; nowMin: number }) {
  const [all, setAll] = useState(false)
  const byUnit = groupUnits(tasks)
  type U = { lid: string; unit: string; short: string; building: string; st: UnitState; s?: V3Stay }
  const units: U[] = []
  for (const [lid, ts] of Array.from(byUnit)) units.push({ lid, unit: ts[0].unit, short: (ts[0] as LTask).short || ts[0].unit, building: ts[0].building, st: unitState(ts, stays[lid], nowMin), s: stays[lid] })
  // Arrivals with no task still matter (a check-in on a unit nobody is cleaning): shown as No work, ready.
  const shown = all ? units : units.filter(u => u.st !== 'noWork')
  const byB = new Map<string, U[]>(); for (const u of shown) { const a = byB.get(u.building) || []; a.push(u); byB.set(u.building, a) }
  const blds = Array.from(byB.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  return (
    <Box title="Units by building" right={<label className="flex items-center gap-1.5 text-[12px]" style={{ color: SLATE }}><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> Show units with no work</label>}>
      {blds.length ? <div className="flex flex-col gap-3">{blds.map(([b, us]) => (
        <div key={b}>
          <div className={'mb-1 ' + LABEL} style={{ color: SLATE }}>{b} · {us.length}</div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1.5">
            {us.sort((x, y) => STATE_ORDER.indexOf(x.st) - STATE_ORDER.indexOf(y.st) || x.short.localeCompare(y.short, undefined, { numeric: true })).map(u => (
              <div key={u.lid} className="rounded-lg px-2 py-1.5" style={{ background: STATE[u.st].bg, color: STATE[u.st].fg, border: borderOf(u.st) }}>
                <div className="truncate text-[13px] font-bold">{u.short}</div>
                <div className="truncate text-[11.5px]" style={{ color: u.st === 'inspected' ? '#FFFFFF' : u.st === 'atRisk' ? RED : SLATE }}>{STATE[u.st].label} · {u.s?.in ? `in ${clock(u.s.in)}` : u.s?.occupied ? 'guest in house' : 'no arrival'}</div>
              </div>))}
          </div>
        </div>))}</div>
        : <p className="text-[12.5px] text-slate-600">No unit has a clean or inspection on this day.</p>}
    </Box>
  )
}

// ---------------------------------------------------------------- DASHBOARD
// Jon 2026-12-19 23:22 ET: "very clear KPI data for them to review ... default to the day and the KPI week, which is Sunday
// to Saturday". Today and the KPI week sit side by side (the desk's own numbers, /api/one-page/dash: cleans done, turns
// ready by check-in, hours per turn against KPI, inspections, departures to assign, the team, maintenance billed vs
// clocked); the second column can switch to the last full KPI week. Eric's DRR scorecard keeps its own window below.
const DASH_MARKET: Record<string, string> = { All: 'All', Miami: 'Miami', Broward: 'Broward', North: 'NorthAll', PalmBeach: 'North' }
function Dashboard({ api, onTab }: { api: string; onTab: (t: string) => void }) {
  const [second, setSecond] = useState<'week' | 'lastweek'>('week')
  const today = todayET()
  const md = (ymd: string, wd = false) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { ...(wd ? { weekday: 'short' as const } : {}), month: 'short', day: 'numeric' })
  const wk = kpiWeek(today), prev = kpiWeek(new Date(Date.parse(wk.from + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10))
  const dm = DASH_MARKET[api] || 'All'
  const weekTitle = second === 'week' ? `KPI week · ${md(wk.from, true)} – ${md(wk.to, true)}${today < wk.to ? ' (so far)' : ''}` : `Last KPI week · ${md(prev.from, true)} – ${md(prev.to, true)}`
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[12.5px]" style={{ color: SLATE }}>The KPI week runs Sunday to Saturday. Tap a tile to open the tab behind it.</p>
        <div className="ml-auto inline-flex rounded-lg border border-line bg-white p-0.5 text-[12.5px] font-semibold" role="group" aria-label="Second column">
          {(['week', 'lastweek'] as const).map(k => <button key={k} onClick={() => setSecond(k)} aria-pressed={second === k} className={'rounded-md px-3 py-1 ' + (second === k ? 'text-white' : 'text-slate-600')} style={second === k ? { background: NAVY } : undefined}>{k === 'week' ? 'This KPI week' : 'Last KPI week'}</button>)}
        </div>
      </div>
      <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
        <DashColumn key={'t' + dm} title={`Today · ${md(today, true)}`} market={dm} preset="today" from="" to="" onTab={onTab} compact noDrr />
        <DashColumn key={second + dm} title={weekTitle} market={dm} preset={second} from="" to="" onTab={onTab} compact noDrr />
      </div>
      <details className="rounded-2xl border border-line bg-white p-4">
        <summary className="cursor-pointer text-[14px] font-bold text-ink">Eric&apos;s KPI scorecard <span className="font-normal" style={{ color: SLATE }}>· its own date window, from the DRR</span></summary>
        <div className="mt-3"><EricScorecard api={api} /></div>
      </details>
    </div>
  )
}
function EricScorecard({ api }: { api: string }) {
  const [d, setD] = useState<{ tiles: V3Tile[]; people: V3Person[]; source: { from: string | null; to: string | null; syncedAt: string | null; staffing: boolean } | null } | null | false>(null)
  useEffect(() => { getJson('/api/ops-v3/kpi?market=' + api).then(j => setD(j && j.ok ? j : false)) }, [api])
  if (d === false) return <Box><p className="text-[13px] text-slate-600">Could not read Eric&apos;s KPI feed.</p></Box>
  if (!d) return <Box><p className="text-[13px] text-slate-400">Loading KPIs…</p></Box>
  if (!d.source) return <Box><p className="text-[13px] text-slate-600">Eric&apos;s KPI scorecard has no housekeepers yet.</p></Box>
  const f = (s: string | null) => (s ? new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '?')
  const v = (n: number | null, suf = '') => (n == null ? '—' : n + suf)
  return (
    <div className="flex flex-col gap-4">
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
