'use client'
// OPS BOARD v3.3 · Board, the two cards on top (owner-only preview at /ops). Jon 2026-12-19 23:22 ET:
//   "make it very clear and easy for the team to schedule the departures, which is the most important part of the
//    schedule because it's the one thing that you can influence, but also to be able to assign our maintenance team
//    supervisors tasks."
// 1. Departures to schedule: every departure clean of the day, same-day turns first by check-in, with a one-tap Give for the
//    suggested cleaner and a picker for anyone else. 2. Maintenance and supervisors: the day's other work and the overdue
//    maintenance, assigned to the maintenance crew and supervisors, plus + Add a task. Every change is staged through the
//    desk's guarded move (useStage) and goes to Breezeway with Push, like the rest of the board. Rules: lib/ops-v3-rules.
import { useEffect, useState } from 'react'
import { departureQueue, depLine, crewQueue, suggestPerson, clock, type V3Stay, type DepRow, type CrewPerson } from '@/lib/ops-v3-rules'
import { OpsAddTasks } from '@/components/OpsV3Add'
import { NAVY, SAND, SLATE, RED, Box, getJson, type LTask, type Staged } from '@/components/ops-v3-ui'

const first = (n: string) => String(n || '').split(/\s+/)[0]
const unitLabel = (u: string) => u.replace(/\/\d+$/, '')
const bzOpen = (id: string) => 'https://app.breezeway.io/task/' + encodeURIComponent(id)

/** One staged-state line under a row, or nothing. */
function StageNote({ st, onAnyway }: { st?: Staged[string]; onAnyway: () => void }) {
  if (!st) return null
  if (st.state === 'staged') return <span className="text-[12px] font-semibold" style={{ color: NAVY }}>Staged for {first(st.person)} · Push to send</span>
  if (st.state === 'check') return <span className="flex flex-wrap items-center gap-2 text-[12px]" style={{ color: SLATE }}>{st.msg}<button onClick={onAnyway} className="rounded-lg px-2.5 py-1 text-[12px] font-semibold text-white" style={{ background: NAVY }}>Give anyway</button></span>
  if (st.state === 'error') return <span className="text-[12px]" style={{ color: RED }}>{st.msg}</span>
  return <span className="text-[12px]" style={{ color: SLATE }}>Staging…</span>
}

// ---------------------------------------------------------------- 1. DEPARTURES TO SCHEDULE
const DEP_WORD: Record<DepRow['status'], string> = { toAssign: 'To assign', assigned: 'Assigned', cleaning: 'Cleaning', done: 'Done' }
export function DeparturesCard({ tasks, stays, nowMin, people, shiftMin, staged, give, isToday }: {
  tasks: LTask[]; stays: Record<string, V3Stay>; nowMin: number; people: string[]; shiftMin: number
  staged: Staged; give: (taskId: string, person: string, confirm?: boolean) => Promise<boolean>; isToday: boolean
}) {
  const [onlyOpen, setOnlyOpen] = useState(false)
  const [showDone, setShowDone] = useState(false)
  const { rows, sum } = departureQueue(tasks, stays, nowMin)
  const open = rows.filter(r => r.status !== 'done'), done = rows.filter(r => r.status === 'done')
  const shown = onlyOpen ? open.filter(r => r.status === 'toAssign' && !staged[r.t.id]) : open
  const pickable = people.length ? people : Array.from(new Set(tasks.flatMap(t => t.assignees))).sort()
  const turns = shown.filter(r => r.turn), rest = shown.filter(r => !r.turn)

  const row = (r: DepRow<LTask>) => {
    const s = r.t.listingId ? stays[r.t.listingId] : undefined, st = staged[r.t.id]
    const pick = r.status === 'toAssign' ? suggestPerson(r.t, people, tasks, shiftMin) : null
    const when = r.turn ? <>Out {s?.out ? clock(s.out) : 'today'} → <b style={{ color: r.late ? RED : NAVY }}>guest {clock(s!.in)}</b></> : <>Out {s?.out ? clock(s.out) : 'today'} · {s?.nextIn ? 'next guest ' + new Date(s.nextIn + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : 'no arrival today'}</>
    const who = r.t.assignees.length ? r.t.assignees.map(first).join(' + ') : null
    const tone = r.status === 'toAssign' ? (r.turn ? RED : NAVY) : SLATE
    return (
      <li key={r.t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line py-2 first:border-t-0">
        <div className="min-w-[180px] flex-1">
          <div className="text-[14px] font-bold text-ink">{unitLabel(r.t.unit)}{r.late ? <span className="ml-2 text-[11.5px] font-bold" style={{ color: RED }}>At risk</span> : null}</div>
          <div className="text-[12.5px]" style={{ color: SLATE }}>{when}</div>
        </div>
        <div className="w-[150px] text-[12.5px]">
          <span className="font-semibold" style={{ color: tone }}>{DEP_WORD[r.status]}</span>
          {who ? <span style={{ color: SLATE }}> · {who}</span> : null}
        </div>
        {r.status === 'toAssign' || r.status === 'assigned' ? (
          <div className="flex flex-wrap items-center gap-2">
            {pick && !st ? <button onClick={() => give(r.t.id, pick.person)} className="h-8 rounded-lg px-3 text-[12.5px] font-semibold text-white" style={{ background: NAVY }} title={pick.why}>Give {first(pick.person)}</button> : null}
            <select aria-label={'Assign ' + r.t.unit} value="" disabled={st?.state === 'busy'} onChange={e => { if (e.target.value) give(r.t.id, e.target.value) }} className="h-8 rounded-lg border border-line bg-white px-2 text-[12.5px]">
              <option value="">{r.status === 'assigned' ? 'Change…' : pick ? 'Someone else…' : 'Assign to…'}</option>
              {pickable.filter(p => !r.t.assignees.includes(p)).map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>) : <a href={bzOpen(r.t.id)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-lg border px-3 text-[12.5px] font-semibold" style={{ borderColor: NAVY, color: NAVY }}>Open</a>}
        {st ? <div className="basis-full"><StageNote st={st} onAnyway={() => give(r.t.id, st.person, true)} /></div> : null}
      </li>)
  }
  const group = (title: string, list: DepRow<LTask>[]) => list.length ? <div className="mt-2"><div className="mb-0.5 text-[12px] font-bold uppercase tracking-wide" style={{ color: SLATE }}>{title} · {list.length}</div><ul className="flex flex-col">{list.map(row)}</ul></div> : null
  return (
    <Box title={`Departures to schedule${isToday ? ' today' : ''}`} right={<label className="flex items-center gap-1.5 text-[12px]" style={{ color: SLATE }}><input type="checkbox" checked={onlyOpen} onChange={e => setOnlyOpen(e.target.checked)} /> Only the ones to assign</label>}>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <p className="text-[13px] font-semibold" style={{ color: NAVY }}>{depLine(sum)}</p>
        {sum.turnsToAssign ? <p className="text-[12.5px] font-bold" style={{ color: RED }}>{sum.turnsToAssign} same-day turn{sum.turnsToAssign === 1 ? '' : 's'} with nobody</p> : null}
        {sum.atRisk ? <p className="text-[12.5px] font-semibold" style={{ color: RED }}>{sum.atRisk} at risk for check-in</p> : null}
      </div>
      <p className="text-[12px]" style={{ color: SLATE }}>Same-day turns first, in check-in order. Give takes the suggested cleaner (same building first, then whoever has room). Changes wait for Push.</p>
      {!rows.length ? <p className="mt-2 text-[12.5px]" style={{ color: SLATE }}>No departure cleans on this day.</p>
        : !shown.length ? <p className="mt-2 text-[12.5px]" style={{ color: SLATE }}>{onlyOpen ? 'Every departure has someone.' : 'Every departure is done.'}</p>
        : <>{group('Same-day turns', turns)}{group(turns.length ? 'Departures, no arrival today' : 'Departures', rest)}</>}
      {done.length ? <div className="mt-2 border-t border-line pt-2">
        <button onClick={() => setShowDone(v => !v)} aria-expanded={showDone} className="text-[12.5px] font-semibold" style={{ color: SLATE }}>{done.length} done {showDone ? '▾' : '▸'}</button>
        {showDone ? <ul className="mt-1 flex flex-col opacity-60">{done.map(r => <li key={r.t.id} className="truncate py-1 text-[12.5px]" style={{ color: SLATE }}>{unitLabel(r.t.unit)} · {r.t.assignees.map(first).join(' + ') || 'nobody named'}</li>)}</ul> : null}
      </div> : null}
    </Box>
  )
}

// ---------------------------------------------------------------- 2. MAINTENANCE AND SUPERVISORS
type Overdue = { id: string; name: string; unit: string; building: string; date: string; assignees: string[] }
type CrewResp = { ok: boolean; crew: (CrewPerson & { area: string | null })[]; overdue: Overdue[]; rosterRead: boolean }
const DEPT_SHORT: Record<CrewPerson['dept'], string> = { maintenance: 'Maintenance', supervision: 'Supervisor' }

export function CrewCard({ api, desks, date, tasks, staged, give, idOf, shiftMin, onStaged }: {
  api: string; desks: string[]; date: string; tasks: LTask[]; staged: Staged
  give: (taskId: string, person: string, confirm?: boolean) => Promise<boolean>
  idOf: (name: string) => number | 'many' | null; shiftMin: number; onStaged: () => void
}) {
  const [d, setD] = useState<CrewResp | null | false>(null)
  const [adding, setAdding] = useState(false)
  const [showOver, setShowOver] = useState(false)
  const [showDone, setShowDone] = useState(false)
  useEffect(() => { setD(null); getJson(`/api/ops-v3/crew?market=${api}&date=${date}`).then(j => setD(j && j.ok ? j : false)) }, [api, date])
  const crew = d ? d.crew : []
  const { rows, load } = crewQueue(tasks, crew)
  const open = rows.filter(t => !t.done), done = rows.filter(t => t.done)
  const toAssign = open.filter(t => !t.assignees.length).length
  const over = d ? d.overdue : []
  const overNobody = over.filter(t => !t.assignees.length).length
  const md = (ymd: string) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

  const picker = (id: string, assignees: string[]) => {
    const st = staged[id]
    return <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Assign to" value="" disabled={!crew.length || st?.state === 'busy'} onChange={e => { if (e.target.value) give(id, e.target.value) }} className="h-8 rounded-lg border border-line bg-white px-2 text-[12.5px]">
        <option value="">{assignees.length ? 'Change…' : 'Assign to…'}</option>
        {(['maintenance', 'supervision'] as const).map(k => {
          const ps = crew.filter(p => p.dept === k && !assignees.includes(p.name))
          return ps.length ? <optgroup key={k} label={k === 'maintenance' ? 'Maintenance' : 'Supervisors'}>{ps.map(p => <option key={p.name} value={p.name}>{p.name} · {load[p.name] ?? 0} open today</option>)}</optgroup> : null
        })}
      </select>
      <a href={bzOpen(id)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-lg border px-3 text-[12.5px] font-semibold" style={{ borderColor: NAVY, color: NAVY }}>Open</a>
    </div>
  }
  const line = (id: string, unit: string, name: string, sub: React.ReactNode, assignees: string[]) => {
    const st = staged[id]
    return <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line py-2 first:border-t-0">
      <div className="min-w-[200px] flex-1">
        <div className="text-[13.5px] font-semibold text-ink">{unitLabel(unit)} <span className="font-normal" style={{ color: SLATE }}>· {name}</span></div>
        <div className="text-[12px]" style={{ color: SLATE }}>{sub}</div>
      </div>
      {picker(id, assignees)}
      {st ? <div className="basis-full"><StageNote st={st} onAnyway={() => give(id, st.person, true)} /></div> : null}
    </li>
  }
  return (
    <Box title="Maintenance and supervisors" right={<button onClick={() => setAdding(v => !v)} aria-expanded={adding} className="h-8 rounded-lg px-3 text-[12.5px] font-semibold text-white" style={{ background: NAVY }}>+ Add a task</button>}>
      {adding ? <div className="mb-3"><OpsAddTasks desks={desks} date={date} people={crew.map(p => p.name)} shiftMin={shiftMin} idOf={idOf} onStaged={onStaged} onClose={() => setAdding(false)} kpiNow={() => 0} startDept="maintenance" /></div> : null}
      {d === null ? <p className="text-[12.5px]" style={{ color: SLATE }}>Loading the crew…</p> : d === false ? <p className="text-[12.5px]" style={{ color: SLATE }}>Could not read the crew. Try again in a minute.</p> : <>
        <div className="flex flex-wrap gap-1.5">{crew.map(p => (
          <span key={p.name} className="rounded-full px-2.5 py-1 text-[12px]" style={{ background: p.dept === 'supervision' ? SAND : '#F4F5F7', color: NAVY }}>
            <b>{p.name}</b> · {DEPT_SHORT[p.dept]} · {load[p.name] ?? 0} open</span>))}
          {!crew.length ? <span className="text-[12.5px]" style={{ color: SLATE }}>No maintenance crew or supervisors are set for this market (Team settings, crew).</span> : null}
        </div>
        {!d.rosterRead ? <p className="mt-1 text-[12px]" style={{ color: RED }}>Breezeway&apos;s people list did not load, so assigning may not find everyone.</p> : null}
        <p className="mt-2 text-[13px] font-semibold" style={{ color: NAVY }}>{open.length} open on this day{toAssign ? <> · <span style={{ color: RED }}>{toAssign} with nobody</span></> : open.length ? ' · all assigned' : ''}{over.length ? ` · ${over.length} overdue` : ''}</p>
        {open.length ? <ul className="flex flex-col">{open.map(t => line(t.id, t.unit, t.name, t.assignees.length ? (t.started ? 'Started · ' : '') + t.assignees.map(first).join(' + ') : <span style={{ color: RED, fontWeight: 600 }}>Not assigned</span>, t.assignees))}</ul>
          : <p className="text-[12.5px]" style={{ color: SLATE }}>No maintenance or other tasks on this day.</p>}
        {over.length ? <div className="mt-2 border-t border-line pt-2">
          <button onClick={() => setShowOver(v => !v)} aria-expanded={showOver} className="text-[12.5px] font-semibold" style={{ color: NAVY }}>Overdue maintenance · {over.length}{overNobody ? ` · ${overNobody} with nobody` : ''} {showOver ? '▾' : '▸'}</button>
          {showOver ? <ul className="mt-1 flex flex-col">{over.map(t => line(t.id, t.unit, t.name, <>Due {md(t.date)} · {t.assignees.length ? t.assignees.map(first).join(' + ') : <span style={{ color: RED, fontWeight: 600 }}>Not assigned</span>}</>, t.assignees))}</ul> : null}
        </div> : null}
        {done.length ? <div className="mt-2 border-t border-line pt-2">
          <button onClick={() => setShowDone(v => !v)} aria-expanded={showDone} className="text-[12.5px] font-semibold" style={{ color: SLATE }}>{done.length} done {showDone ? '▾' : '▸'}</button>
          {showDone ? <ul className="mt-1 flex flex-col opacity-60">{done.map(t => <li key={t.id} className="truncate py-1 text-[12.5px]" style={{ color: SLATE }}>{unitLabel(t.unit)} · {t.name} · {t.assignees.map(first).join(' + ') || 'nobody named'}</li>)}</ul> : null}
        </div> : null}
      </>}
    </Box>
  )
}
