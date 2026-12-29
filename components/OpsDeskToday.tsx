'use client'
// OPS DESK ROUND 2 · Today (Jon 2026-12-21 15:26Z: "radical revamp, it's really really bad"). Owner preview /ops only;
// the team's /plan desk is untouched. Mock: board 4 "Round 2"; build list ops-desk-audit/2026-12-21/build-list-round2.md.
// Top to bottom: KPI strip, "Schedule cleaners to KPI" (suggested moves first, then one row per cleaner), and the field
// brief rail. Every change is STAGED through the desk's guarded move (task guard) and only Push sends it to Breezeway.
import { useEffect, useMemo, useState } from 'react'
import { OpsAddTasks } from '@/components/OpsV3Add'
import { NeedsYouCard, VipCard, useVip } from '@/components/OpsTodayTop'
import { NAVY, SAND, SLATE, RED, getJson, todayET, Box, useStage, type useDay, type LTask } from '@/components/ops-v3-ui'
import { clock, type V3Task } from '@/lib/ops-v3-rules'
import { budgetWord } from '@/lib/one-page-kpi-rules'
import { cleanerRows, suggestMoves, kpiStrip, briefToday, inspectorFor, laborPct, ownerPrepDay, onboardCleanDay, dayWord, weekOf, routinePlan, routineDept, type RoutineIn, type Routine, type R2Row, type R2Chip, type ChipLook } from '@/lib/ops-desk-r2-rules'

type Day = ReturnType<typeof useDay>
const first = (n: string) => n.split(/\s+/)[0]
const h1 = (min: number) => { const h = Math.round(min / 6) / 10; return Number.isInteger(h) ? String(h) : h.toFixed(1) }
/** The desk dashboard's market keys differ from the ops keys: ops North = Broward + Palm Beach, ops PalmBeach = dash North. */
const dashKey = (api: string) => (api === 'North' ? 'NorthAll' : api === 'PalmBeach' ? 'North' : api)
const label = (t: V3Task) => t.unit

// Chip spec (Mia, build list): 13 px text, hours 12 px.
const LOOK: Record<ChipLook, React.CSSProperties> = {
  toClean: { border: `1.5px dashed ${SLATE}`, background: '#FFFFFF', color: NAVY },
  started: { border: `1.5px solid ${SAND}`, background: SAND, color: NAVY },
  clean: { border: `1.5px solid ${NAVY}`, background: '#FFFFFF', color: NAVY },
  inspected: { border: `1.5px solid ${NAVY}`, background: NAVY, color: '#FFFFFF' },
  atRisk: { border: `1.5px solid ${RED}`, background: '#FFFFFF', color: NAVY },
  other: { border: '1.5px solid #ECEDF0', background: '#ECEDF0', color: '#3D4351' },
}

export function OpsDeskToday({ day, api, desks, date, onStaged }: { day: Day; api: string; desks: string[]; date: string; onStaged: () => void }) {
  const { cc, stays, roster, tasks, people, nowMin } = day
  const { staged, give, idOf } = useStage(roster, tasks, onStaged)
  const [crew, setCrew] = useState<Set<string> | null>(null)
  const [today, setToday] = useState<Record<string, number | null>>({})
  const [week, setWeek] = useState<{ value: string; sub: string } | null | false>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [changing, setChanging] = useState<string | null>(null)
  // KPI BUDGET (Jon 12-21 12:25 PM ET): the day's KPI = KPI hours of every clean scheduled; clocked hours count against it.
  // Piece 2: VIP + big arrivals (and the open-claims count for Needs you), one read per market and day.
  const vip = useVip(api, date)
  const [dayBudget, setDayBudget] = useState<{ value: string; sub: string; over: boolean } | false | null>(null)
  // One round of side reads, all at once (speed audit A: no waterfall): the crew (they are not cleaner rows), today's clocked
  // hours per first name and this week's labor vs KPI, both from the desk dashboard (Homebase live, the PR 518 source).
  useEffect(() => {
    setCrew(null); setToday({}); setWeek(null); setDayBudget(null)
    getJson(`/api/ops-v3/crew?market=${api}&date=${date}`).then(j => setCrew(new Set(j && j.ok ? (j.crew as { name: string }[]).map(p => p.name) : [])))
    getJson(`/api/one-page/dash?market=${dashKey(api)}&preset=custom&from=${date}&to=${date}&noDrr=1`).then(j => {
      const m: Record<string, number | null> = {}; for (const r of (j?.team || []) as { name: string; clockedH?: number | null }[]) m[r.name] = r.clockedH ?? null; setToday(m)
      const t = ((j?.tiles || []) as { key: string; value: string; sub: string; strong?: boolean }[]).find(x => x.key === 'clocked'); setDayBudget(t ? { value: t.value, sub: t.sub, over: !!t.strong } : false)
    })
    getJson(`/api/one-page/dash?market=${dashKey(api)}&preset=week&noDrr=1`).then(j => {
      const t = ((j?.tiles || []) as { key: string; value: string; sub: string }[]).find(x => x.key === 'clocked'); setWeek(t ? { value: t.value, sub: t.sub } : false)
    })
  }, [api, date])

  const shiftMin = cc ? cc.shiftMin : 480
  const cleaners = useMemo(() => (crew ? people.filter(p => !crew.has(p)) : people), [people, crew])
  const rows = useMemo(() => (stays ? cleanerRows(tasks, stays, cleaners, nowMin, shiftMin, label) : []), [tasks, stays, cleaners, nowMin, shiftMin])
  const done = useMemo(() => new Set(Object.entries(staged).filter(([, v]) => v.state === 'staged').map(([k]) => k)), [staged])
  const moves = useMemo(() => (stays ? suggestMoves(tasks, stays, rows, shiftMin, label, done) : []), [tasks, stays, rows, shiftMin, done])
  const strip = useMemo(() => (stays ? kpiStrip(rows, tasks, stays, shiftMin) : null), [rows, tasks, stays, shiftMin])
  const brief = useMemo(() => (stays ? briefToday(tasks as (LTask & { guestReported?: boolean })[], stays, label) : null), [tasks, stays])
  // CLOCKED BY PERSON ID (ops desk audit 12-22): the dash's team table is keyed by first name, so two cleaners named
  // Maria read each other's hours. Each row's Breezeway id goes to /api/ops-v3/lanes (person_xref -> Homebase).
  const [byId, setById] = useState<Record<string, number | null> | null>(null)
  const idKey = rows.map(r => r.person + ':' + (typeof idOf(r.person) === 'number' ? idOf(r.person) : '')).join(',')
  useEffect(() => {
    if (!idKey) return
    let live = true
    fetch('/api/ops-v3/lanes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ date, markets: desks, people: rows.map(r => { const i = idOf(r.person); return { name: r.person, id: typeof i === 'number' ? i : null } }) }) })
      .then(x => (x.ok ? x.json() : null)).catch(() => null)
      .then(j => { if (!live || !j?.ok) return; const m: Record<string, number | null> = {}; for (const [k, v] of Object.entries(j.people || {}) as [string, { clockedMin: number | null }][]) m[k] = v.clockedMin == null ? null : Math.round(v.clockedMin / 6) / 10; setById(m) })
    return () => { live = false }
  }, [idKey, date]) // eslint-disable-line react-hooks/exhaustive-deps

  if (cc === false || stays === false) return <Box><p className="text-[13px] text-slate-600">Could not read the day. Try again in a minute.</p></Box>
  if (!cc || !stays || !strip || !brief) return <Box><p className="text-[13px] text-slate-400">Loading the day…</p></Box>

  const lp = week ? laborPct(week.value) : null
  const stageNote = (id: string) => {
    const st = staged[id]; if (!st) return null
    if (st.state === 'staged') return <span className="text-[12.5px] font-semibold" style={{ color: NAVY }}>Staged for {first(st.person)} · Push to send</span>
    if (st.state === 'busy') return <span className="text-[12.5px]" style={{ color: SLATE }}>Staging…</span>
    if (st.state === 'check') return <span className="flex flex-wrap items-center gap-2 text-[12px]" style={{ color: SLATE }}>{st.msg}<button onClick={() => give(id, st.person, true)} className="rounded-lg px-2.5 py-1 text-[12px] font-semibold text-white" style={{ background: NAVY }}>Give anyway</button></span>
    return <span className="text-[12px]" style={{ color: RED }}>{st.msg}</span>
  }

  const stageBits = { staged, give, note: stageNote }
  return (
    <div className="flex flex-col gap-4">
      {/* 0. Piece 2 (ops desk audit 12-22): Needs you, then VIP and big arrivals, above everything else. */}
      <div className="order-0 flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 lg:basis-3/5"><NeedsYouCard day={day} desks={desks} date={date} stage={stageBits} claimsOpen={vip.claimsOpen} onStaged={onStaged} /></div>
        <div className="min-w-0 lg:basis-2/5"><VipCard rows={vip.rows} date={date} nowMin={nowMin} inspector={inspectorFor(tasks)} stage={stageBits} /></div>
      </div>
      {/* 1. KPI strip (on a phone it follows Suggested moves: build list, phone = one column, moves first) */}
      <section className="order-2 grid grid-cols-2 gap-4 rounded-2xl lg:order-1 border border-line bg-white p-4 lg:grid-cols-[2fr_1fr_1fr_1.2fr_1.2fr]">
        <div className="col-span-2 min-w-0 lg:col-span-1">
          <div className="text-[12px]" style={{ color: SLATE }}>Cleaner time vs KPI · this day</div>
          <div className="text-ink"><span className="text-[26px] font-bold" style={{ color: NAVY }}>{h1(strip.kpiMin)}</span> <span className="text-[14px] font-semibold">KPI h booked of {h1(strip.capMin)} h on shift</span></div>
          <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-[#F4F5F7]" aria-hidden>
            <span style={{ width: `${strip.capMin ? Math.min(100, (100 * strip.kpiMin) / strip.capMin) : 0}%`, background: NAVY }} />
            <span style={{ width: `${strip.capMin ? Math.min(100, (100 * strip.otherMin) / strip.capMin) : 0}%`, background: '#C4C8D0' }} />
          </div>
          <div className="mt-1 text-[12px]" style={{ color: SLATE }}>Navy = KPI cleans · grey = other tasks {h1(strip.otherMin)} h · {h1(Math.max(0, strip.capMin - strip.kpiMin - strip.otherMin))} h open</div>
        </div>
        <Stat big={dayBudget ? dayBudget.value : dayBudget === null ? '…' : '—'} sub="Cleaning hours: clocked vs KPI budget" note={dayBudget ? dayBudget.sub : dayBudget === false ? 'Could not read Homebase' : undefined} strong={!!dayBudget && dayBudget.over} />
        <Stat big={lp == null ? (week === null ? '…' : '—') : lp + '%'} sub="Labor vs KPI · this week" note={lp != null && lp > 100 ? `+${lp - 100}% over · goal 100% or less` : 'Goal 100% or less'} strong={lp != null && lp > 100} />
        {/* Mia fix 6: plain text labels, so the strip doesn't compete with Suggested moves. */}
        <div className="col-span-2 min-w-0 self-center text-[13px] text-ink lg:col-span-2">
          <p><b style={{ color: NAVY }}>{strip.turnsHeld} of {strip.turns}</b> turns have a cleaner</p>
          <p className="mt-1"><b style={{ color: NAVY }}>{strip.withRoom.length} {strip.withRoom.length === 1 ? 'cleaner' : 'cleaners'} with room</b>{strip.withRoom.length ? <span style={{ color: SLATE }}> · {strip.withRoom.slice(0, 4).map(x => `${first(x.person)} ${x.h} h`).join(' · ')}</span> : null}</p>
        </div>
      </section>

      <div className="order-1 flex flex-col gap-4 lg:order-2 lg:flex-row lg:items-start">
        {/* 2. Schedule cleaners to KPI (~60%) */}
        <section className="min-w-0 rounded-2xl border border-line bg-white p-4 lg:basis-3/5">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="text-[16px] font-bold text-ink">Schedule cleaners to KPI</h2>
            <span className="ml-auto text-[12px]" style={{ color: SLATE }}>Fill each day to {h1(shiftMin)} KPI hours · one building per cleaner · turns first</span>
          </div>
          <div className="mt-3 rounded-xl p-3" style={{ background: SAND }}>
            <div className="flex flex-wrap items-baseline gap-2"><h3 className="text-[13px] font-bold" style={{ color: NAVY }}>Suggested moves</h3><span className="ml-auto text-[12px]" style={{ color: SLATE }}>From who has room, building and check-in times</span></div>
            {moves.length ? <ul className="mt-2 flex flex-col gap-2">{moves.map(mv => {
              const st = staged[mv.taskId]
              return <li key={mv.taskId} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-white p-2.5">
                <div className="min-w-[220px] flex-1 text-[13px] text-ink"><b>Give {mv.unit} ({mv.hours} h) to {first(mv.to)}</b> <span style={{ color: SLATE }}>· {mv.why}</span></div>
                {st && st.state !== 'error' ? stageNote(mv.taskId) : <span className="flex items-center gap-3">
                  <button onClick={() => give(mv.taskId, mv.to)} className="h-8 rounded-lg px-3 text-[12.5px] font-semibold text-white" style={{ background: NAVY }}>Apply</button>
                  <button onClick={() => setChanging(changing === mv.taskId ? null : mv.taskId)} aria-expanded={changing === mv.taskId} className="text-[12.5px] font-semibold underline" style={{ color: NAVY }}>Change</button>
                </span>}
                {changing === mv.taskId ? <PersonPick rows={rows} not={mv.from} onPick={p => { setChanging(null); give(mv.taskId, p) }} /> : null}
                {st?.state === 'error' ? <div className="basis-full">{stageNote(mv.taskId)}</div> : null}
              </li>
            })}</ul> : <p className="mt-1.5 text-[12.5px]" style={{ color: SLATE }}>{tasks.some(t => t.kind === 'departures' && !t.done && !t.assignees.length) ? 'Nobody on shift has room for the cleans nobody holds. Open Schedule to rearrange.' : 'Every departure has a cleaner and nobody is over their shift.'}</p>}
          </div>

          <div className="mt-3 hidden grid-cols-[150px_1fr_150px] gap-3 border-b border-line pb-1.5 text-[12px] sm:grid" style={{ color: SLATE }}><span>Cleaner</span><span>Their day, in order</span><span className="text-right">KPI budget h · clocked</span></div>
          {rows.length ? <ul className="flex flex-col">{rows.map(r => <CleanerRow key={r.person} r={r} shiftMin={shiftMin} clocked={byId && r.person in byId ? byId[r.person] : today[first(r.person)]} staged={staged} adding={adding === r.person} onAdd={() => setAdding(adding === r.person ? null : r.person)}>
            {adding === r.person ? <OpsAddTasks desks={desks} date={date} people={cleaners} startPerson={r.person} shiftMin={shiftMin} idOf={idOf} onStaged={onStaged} onClose={() => setAdding(null)} kpiNow={p => rows.find(x => x.person === p)?.kpiMin ?? 0} /> : null}
          </CleanerRow>)}</ul> : <p className="py-3 text-[12.5px]" style={{ color: SLATE }}>Nobody on shift holds work in this market on this day.</p>}

          <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px]" style={{ color: SLATE }}>
            <span className="rounded-md px-2 py-0.5" style={LOOK.toClean}>To clean</span>
            <span className="rounded-md px-2 py-0.5" style={LOOK.clean}>Clean</span>
            <span className="rounded-md px-2 py-0.5" style={LOOK.inspected}>✓ Inspected</span>
            <span className="rounded-md px-2 py-0.5" style={LOOK.atRisk}>Guest at risk</span>
            <span className="rounded-md px-2 py-0.5" style={LOOK.other}>Other task (not KPI)</span>
            <span className="ml-auto">Changes wait for Push</span>
          </div>
        </section>

        {/* 3. Field brief rail (~40%) */}
        <aside className="w-full rounded-2xl border border-line bg-white p-4 lg:basis-2/5">
          <h2 className="text-[16px] font-bold text-ink">Field brief</h2>
          <h3 className="mt-3 text-[12.5px] font-bold" style={{ color: NAVY }}>Today</h3>
          <p className="mt-1 text-[13px] text-ink"><b>{brief.checkIns} check-ins</b>, {brief.turns} same-day turns{brief.firstIn != null ? ` · first guest ${clock(brief.firstIn)}` : ''}</p>
          <InspList brief={brief} tasks={tasks} staged={staged} give={give} stageNote={stageNote} />
          {brief.requests.length ? <ul className="mt-2 flex flex-col divide-y divide-line">{brief.requests.slice(0, 6).map(q => <li key={q.taskId} className="flex items-baseline gap-2 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1 text-ink"><b>Guest request</b> · {q.name} · {q.unit}</span>
            <span className="shrink-0 text-[12px]" style={{ color: q.who.length ? SLATE : RED }}>{q.who.length ? q.who.map(first).join(' + ') : 'Nobody'}</span>
          </li>)}</ul> : null}
          <OwnerArrivals api={api} date={date} onStaged={onStaged} />
          <NewUnits api={api} onStaged={onStaged} />
        </aside>
      </div>
      {/* 4. Routines this week (full width) */}
      <div className="order-3"><RoutinesWeek api={api} date={date} onStaged={onStaged} /></div>
    </div>
  )
}

// Over KPI is navy bold, never red (build list: red only for "now").
function Stat({ big, sub, note, strong }: { big: string; sub: string; note?: string; strong?: boolean }) {
  return <div className="min-w-0"><div className="text-[26px] font-bold leading-tight" style={{ color: NAVY }}>{big}</div><div className="text-[12.5px] font-semibold text-ink">{sub}</div>{note ? <div className="line-clamp-2 text-[12px]" style={strong ? { color: NAVY, fontWeight: 700 } : { color: SLATE }}>{note}</div> : null}</div>
}

function PersonPick({ rows, not, onPick }: { rows: R2Row[]; not: string | null; onPick: (p: string) => void }) {
  const list = rows.filter(r => r.person !== not).sort((a, b) => b.room - a.room)
  return <select aria-label="Give to" defaultValue="" onChange={e => e.target.value && onPick(e.target.value)} className="h-8 basis-full rounded-lg border border-line bg-white px-2 text-[12.5px] sm:basis-auto">
    <option value="">Give to…</option>
    {list.map(r => <option key={r.person} value={r.person}>{r.person} · {r.building || 'no building'} · {h1(r.room)} h open</option>)}
  </select>
}

function CleanerRow({ r, shiftMin, clocked, staged, adding, onAdd, children }: { r: R2Row; shiftMin: number; clocked: number | null | undefined; staged: ReturnType<typeof useStage>['staged']; adding: boolean; onAdd: () => void; children: React.ReactNode }) {
  const pct = (m: number) => `${Math.min(100, (100 * m) / shiftMin)}%`
  return <li className="border-b border-line py-2.5 last:border-b-0">
    <div className="grid gap-2 sm:grid-cols-[150px_1fr_150px] sm:gap-3">
      <div className="min-w-0"><div className="truncate text-[13.5px] font-bold text-ink">{r.person.split(/\s+/).slice(0, 2).map((w, i) => (i ? w[0] + '.' : w)).join(' ')}</div><div className="truncate text-[12px]" style={{ color: SLATE }}>{r.building}</div></div>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {r.chips.map(c => <Chip key={c.taskId} c={c} staged={staged[c.taskId]?.state === 'staged'} />)}
        <button onClick={onAdd} aria-expanded={adding} className="h-7 rounded-md border border-line px-2 text-[12.5px] font-semibold" style={{ color: NAVY }}>+ Task</button>
      </div>
      <div className="sm:text-right">
        <div className="text-[13px] font-bold" style={{ color: NAVY }}>{h1(r.kpiMin)} of {h1(shiftMin)}{r.otherMin ? <span className="font-semibold" style={{ color: SLATE }}> · +{h1(r.otherMin)} other</span> : null}</div>
        <div className="ml-auto mt-1 flex h-1.5 w-full max-w-[150px] overflow-hidden rounded-full bg-[#F4F5F7] sm:w-[150px]" aria-hidden><span style={{ width: pct(r.kpiMin), background: NAVY }} /><span style={{ width: pct(r.otherMin), background: '#C4C8D0' }} /></div>
        {/* Their budget = KPI hours of the cleans on their row (Jon 12-21); clocked counts against it. */}
        {(() => { const w = clocked == null || !r.kpiMin ? null : budgetWord(Math.round(clocked * 60), r.kpiMin)
          return <div className="mt-0.5 text-[12px]" style={{ color: SLATE }}>{clocked == null ? 'clocked: not read yet' : `${clocked} h clocked`}{w ? <> · <span style={w.over ? { color: NAVY, fontWeight: 700 } : undefined}>{w.text}</span></> : null}</div> })()}
      </div>
    </div>
    {adding ? <div className="mt-2">{children}</div> : null}
  </li>
}

function Chip({ c, staged }: { c: R2Chip; staged: boolean }) {
  return <span className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[13px] font-semibold" style={{ ...LOOK[c.look], ...(c.look === 'other' ? { fontWeight: 500, opacity: c.done ? 0.55 : 1 } : null), ...(staged ? { outlineOffset: 2, outline: `1.5px dotted ${NAVY}` } : null) }} title={c.title + (c.done ? ' · done' : '') + (staged ? ' · staged, Push to send' : '')}>
    {c.look === 'inspected' ? '✓ ' : ''}{c.label}
    {c.guestIn != null ? <span className="inline-flex items-center gap-0.5 text-[12px] font-semibold"><span aria-hidden className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: c.look === 'inspected' ? '#FFFFFF' : NAVY }} />{clock(c.guestIn)}</span> : null}
    {c.hours != null ? <span className="text-[12px] font-normal">{c.hours} h</span> : null}
  </span>
}

function InspList({ brief, tasks, staged, give, stageNote }: { brief: ReturnType<typeof briefToday>; tasks: V3Task[]; staged: ReturnType<typeof useStage>['staged']; give: (id: string, p: string) => Promise<boolean>; stageNote: (id: string) => React.ReactNode }) {
  const [all, setAll] = useState(false)
  const open = brief.insp.filter(x => !x.done), inspector = inspectorFor(tasks)
  if (!brief.insp.length) return <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>No inspections on this day.</p>
  const shown = all ? open : open.slice(0, 6)
  return <div className="mt-1">
    <p className="text-[12.5px]" style={{ color: SLATE }}>{brief.insp.length} inspections · {brief.insp.length - open.length} done{open.filter(x => !x.who.length).length ? ` · ${open.filter(x => !x.who.length).length} with nobody` : ''}</p>
    <ul className="flex flex-col divide-y divide-line">{shown.map(x => <li key={x.taskId} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-[13px]">
      <span className="min-w-0 flex-1 text-ink"><b>{x.name}</b> · {x.unit}{x.guestIn != null ? ` · guest ${clock(x.guestIn)}` : ''}</span>
      {x.who.length ? <span className="shrink-0 text-[12px]" style={{ color: SLATE }}>{x.who.map(first).join(' + ')}</span>
        : staged[x.taskId] ? stageNote(x.taskId)
        : inspector ? <button onClick={() => give(x.taskId, inspector)} className="h-7 shrink-0 rounded-md border px-2 text-[12.5px] font-semibold" style={{ borderColor: NAVY, color: NAVY }}>Give {first(inspector)}</button>
        : <span className="shrink-0 text-[12px] font-semibold" style={{ color: RED }}>Nobody</span>}
    </li>)}</ul>
    {open.length > 6 ? <button onClick={() => setAll(v => !v)} className="mt-1 text-[12.5px] font-semibold" style={{ color: NAVY }}>{all ? 'Show fewer' : `Show all ${open.length}`}</button> : null}
  </div>
}

// ---- Field brief: owner arrivals + new units (round 2, piece B). Both STAGE creates through /api/ops-v3/add (task guard per
// unit; a warn needs a second tap; Push sends them). Nothing writes to Breezeway from here.
type AddRes = { state: 'busy' | 'staged' | 'check' | 'error'; msg?: string }
async function stageCreate(body: Record<string, unknown>): Promise<AddRes> {
  const res = await fetch('/api/ops-v3/add', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
  const j = res ? await res.json().catch(() => null) : null
  if (res?.ok && j?.ok && (j.staged || []).length) return { state: 'staged' }
  if (j?.needsConfirm) return { state: 'check', msg: String(j.warn?.[0]?.reason || 'Check this day first.') }
  return { state: 'error', msg: String(j?.blocked?.[0]?.reason || j?.error || 'Could not stage it.') }
}
function AddNote({ r, onAnyway }: { r: AddRes; onAnyway: () => void }) {
  if (r.state === 'staged') return <span className="text-[12.5px] font-semibold" style={{ color: NAVY }}>Staged · Push to send</span>
  if (r.state === 'busy') return <span className="text-[12.5px]" style={{ color: SLATE }}>Staging…</span>
  if (r.state === 'check') return <span className="flex flex-wrap items-center gap-2 text-[12px]" style={{ color: SLATE }}>{r.msg}<button onClick={onAnyway} className="rounded-lg px-2.5 py-1 text-[12px] font-semibold text-white" style={{ background: NAVY }}>Add anyway</button></span>
  return <span className="text-[12px]" style={{ color: RED }}>{r.msg}</span>
}
const deskOf = (api: string) => (api === 'North' ? 'NorthAll' : api === 'PalmBeach' ? 'North' : api)

function OwnerArrivals({ api, date, onStaged }: { api: string; date: string; onStaged: () => void }) {
  // Piece 2: owner stays AND owner blocks on the Guesty calendar; owners already in the unit first (no prep for them).
  const [rows, setRows] = useState<{ listingId: string; unit: string; checkIn: string; nights: number | null; kind: 'stay' | 'block'; inHouse: boolean }[] | null | false>(null)
  const [blocksRead, setBlocksRead] = useState(true)
  const [st, setSt] = useState<Record<string, AddRes>>({})
  useEffect(() => { setRows(null); getJson(`/api/ops-v3/owners?market=${api}&date=${date}`).then(j => { setRows(j && j.ok ? j.owners : false); setBlocksRead(!j || j.blocksRead !== false) }) }, [api, date])
  const today = todayET()
  // Two creates; a retry after a warn ("Add anyway") never stages the unit check twice.
  const [checkDone, setCheckDone] = useState<Record<string, boolean>>({})
  const both = async (id: string, checkIn: string, confirm = false) => {
    const day = ownerPrepDay(checkIn, today), note = 'Owner arrives ' + checkIn
    setSt(s => ({ ...s, [id]: { state: 'busy' } }))
    let a: AddRes = { state: 'staged' }
    if (!checkDone[id]) {
      a = await stageCreate({ name: 'Unit check · owner arriving', department: 'housekeeping', priority: 'high', date: day, listingIds: [id], note, confirm })
      if (a.state === 'staged') { setCheckDone(c => ({ ...c, [id]: true })); onStaged() }
    }
    const b = a.state === 'staged' ? await stageCreate({ name: 'Inspection · owner arriving', department: 'inspection', priority: 'high', date: day, listingIds: [id], note, confirm }) : a
    if (b.state === 'staged' && a.state === 'staged') onStaged()
    setSt(s => ({ ...s, [id]: b }))
  }
  return <div className="mt-4 border-t border-line pt-3">
    <h3 className="text-[12.5px] font-bold" style={{ color: NAVY }}>Owners · in the unit and this week</h3>
    {!blocksRead ? <p className="mt-1 text-[12px]" style={{ color: SLATE }}>Guesty&apos;s calendar did not answer, so owner blocks may be missing. Owner bookings are shown.</p> : null}
    {rows === null ? <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>Loading…</p>
      : rows === false ? <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>Owner stays did not load.</p>
      : !rows.length ? <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>No owner in a unit, and no owner stays or blocks in the next 7 days.</p>
      : <ul className="mt-1 flex flex-col divide-y divide-line">{rows.map(r => {
        const prep = ownerPrepDay(r.checkIn, today), s = st[r.listingId]
        const how = r.kind === 'block' ? 'owner block' : 'owner booking'
        if (r.inHouse) return <li key={r.listingId + r.checkIn} className="py-1.5 text-[13px]"><b className="text-ink">{r.unit}</b> · <span style={{ color: NAVY, fontWeight: 600 }}>owner in the unit</span>
          <span className="block text-[12px]" style={{ color: SLATE }}>{how[0].toUpperCase() + how.slice(1)}{r.nights ? ` · ${r.nights} ${r.nights === 1 ? 'night' : 'nights'}` : ''} · since {dayWord(r.checkIn, today) === 'today' ? 'today' : r.checkIn.slice(5).replace('-', '/')} · ask before entering</span></li>
        return <li key={r.listingId + r.checkIn} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-[13px]">
          <span className="min-w-0 flex-1 text-ink"><b>{r.unit}</b> · {dayWord(r.checkIn, today)}<span style={{ color: SLATE }}> · {how}{r.nights ? ` · ${r.nights} ${r.nights === 1 ? 'night' : 'nights'}` : ''}</span>
            <span className="block text-[12px]" style={{ color: SLATE }}>Owner prep: unit check + inspection {dayWord(prep, today)}</span></span>
          {s ? <AddNote r={s} onAnyway={() => both(r.listingId, r.checkIn, true)} />
            : <button onClick={() => both(r.listingId, r.checkIn)} className="h-8 shrink-0 rounded-lg px-3 text-[12.5px] font-semibold text-white" style={{ background: NAVY }}>Add both · {dayWord(prep, today)}</button>}
        </li>
      })}</ul>}
  </div>
}

type NewUnit = { key: string; name: string; liveDate: string | null; late: boolean; next: string; steps: { label: string; state: 'done' | 'doing' | 'todo' }[]; listingId: string | null }
function NewUnits({ api, onStaged }: { api: string; onStaged: () => void }) {
  const [rows, setRows] = useState<NewUnit[] | null | false>(null)
  const [st, setSt] = useState<Record<string, AddRes>>({})
  useEffect(() => { setRows(null); getJson(`/api/one-page/newprops?market=${deskOf(api)}`).then(j => setRows(j && j.ok ? j.rows : false)) }, [api])
  const today = todayET()
  const stage = async (u: NewUnit, confirm = false) => {
    if (!u.listingId) return
    setSt(s => ({ ...s, [u.key]: { state: 'busy' } }))
    const r = await stageCreate({ name: 'Onboarding clean', department: 'housekeeping', priority: 'normal', date: onboardCleanDay(u.liveDate, today), listingIds: [u.listingId], confirm })
    setSt(s => ({ ...s, [u.key]: r })); if (r.state === 'staged') onStaged()
  }
  const chip = (x: NewUnit['steps'][number]) => <span key={x.label} className="rounded-md px-1.5 py-0.5 text-[12px] font-semibold" style={x.state === 'done' ? { background: NAVY, color: '#FFFFFF', border: `1.5px solid ${NAVY}` } : x.state === 'doing' ? { background: SAND, color: NAVY, border: `1.5px solid ${SAND}` } : { color: NAVY, border: `1.5px dashed ${SLATE}` }}>{x.state === 'done' ? '✓ ' : ''}{x.label}</span>
  return <div className="mt-4 border-t border-line pt-3">
    <h3 className="text-[12.5px] font-bold" style={{ color: NAVY }}>New units coming online</h3>
    {rows === null ? <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>Loading…</p>
      : rows === false ? <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>New units did not load.</p>
      : !rows.length ? <p className="mt-1 text-[12.5px]" style={{ color: SLATE }}>No new units onboarding in this market.</p>
      : <ul className="mt-1 flex flex-col divide-y divide-line">{rows.slice(0, 5).map(u => {
        const s = st[u.key], day = onboardCleanDay(u.liveDate, today)
        return <li key={u.key} className="flex flex-col gap-1.5 py-2">
          <div className="flex items-baseline gap-2 text-[13px]"><b className="min-w-0 flex-1 truncate text-ink">{u.name}</b>
            <span className="shrink-0 text-[12.5px] font-bold" style={{ color: NAVY }}>{u.liveDate ? (u.late ? 'Was due ' : 'Live ') + dayWord(u.liveDate, today) : 'No live date'}</span></div>
          <div className="flex flex-wrap gap-1">{u.steps.map(chip)}</div>
          <div className="flex flex-wrap items-center gap-2 text-[12px]" style={{ color: SLATE }}>
            <span className="min-w-0 flex-1">Next: {u.next}</span>
            {!u.listingId ? <span>No Guesty listing yet</span> : s ? <AddNote r={s} onAnyway={() => stage(u, true)} />
              : <button onClick={() => stage(u)} className="h-7 shrink-0 rounded-md border px-2 text-[12.5px] font-semibold" style={{ borderColor: NAVY, color: NAVY }}>Stage onboarding clean · {dayWord(day, today)}</button>}
          </div>
        </li>
      })}</ul>}
    {rows && rows.length > 5 ? <p className="mt-1 text-[12px]" style={{ color: SLATE }}>+{rows.length - 5} more under More → New properties</p> : null}
  </div>
}

// ---- Routines this week (round 2, piece C). Upkeep's recurring programs (PM, AC filters, deep cleans... Gus + Hazel's
// cadences, lib/pm-calendar) due by Sunday. Suggested on Upkeep's smart day or the lightest day (dashed); Accept turns a cell
// sand; tapping another day moves it; "Lock week plan" STAGES every accepted one through /api/ops-v3/add (task guard per
// unit) and Push sends them. Booked ones show as "Locked · in Breezeway". Nothing here writes to Breezeway.
const upkeepKeys = (api: string) => (api === 'All' ? ['all'] : api === 'North' ? ['Broward', 'North'] : api === 'PalmBeach' ? ['North'] : [api])
// Staged UNASSIGNED: Jon's 12-17 rule is no assigning from Upkeep (Vic 12-21). The plan's person shows only as a hint.
export function RoutinesWeek({ api, date, onStaged }: { api: string; date: string; onStaged: () => void }) {
  const [rows, setRows] = useState<RoutineIn[] | null | false>(null)
  const [pick, setPick] = useState<Record<string, string>>({})
  const [acc, setAcc] = useState<Set<string>>(new Set())
  const [locked, setLocked] = useState<Record<string, AddRes>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setRows(null); setPick({}); setAcc(new Set()); setLocked({})
    Promise.all(upkeepKeys(api).map(m => Promise.all([getJson('/api/upkeep?market=' + m), getJson('/api/upkeep?rows=all&market=' + m)]).then(([sum, rs]) => {
      if (!sum?.ok || !rs?.ok) return null
      const on = new Set(((sum.programs || []) as { key: string; mode: string; setup: string | null }[]).filter(p => p.mode !== 'off' && !p.setup).map(p => p.key))
      return Object.entries((rs.rows || {}) as Record<string, RoutineIn[]>).filter(([k]) => on.has(k)).flatMap(([, v]) => v)
    }))).then(parts => setRows(parts.some(x => x === null) ? false : (parts as RoutineIn[][]).flat()))
  }, [api])
  const week = weekOf(date), today = todayET()
  const plan = useMemo(() => (rows ? routinePlan(rows, week, today) : null), [rows, week.join(), today])
  if (rows === false) return <Box title="Routines this week"><p className="text-[12.5px]" style={{ color: SLATE }}>Upkeep did not load. Try again in a minute.</p></Box>
  if (!plan) return <Box title="Routines this week"><p className="text-[12.5px]" style={{ color: SLATE }}>Loading routines…</p></Box>
  const dayOf = (r: Routine) => pick[r.key] || r.suggest
  const waiting = plan.list.filter(r => !r.booked && !acc.has(r.key) && !locked[r.key]).length
  const toLock = plan.list.filter(r => acc.has(r.key) && locked[r.key]?.state !== 'staged')
  const lockAll = async () => {
    setBusy(true)
    for (const r of toLock) {
      const d = dayOf(r); if (!d) continue
      setLocked(m => ({ ...m, [r.key]: { state: 'busy' } }))
      const res = await stageCreate({ name: r.label, department: routineDept(r.dept), priority: r.daysLate ? 'high' : 'normal', date: d, listingIds: [r.listingId], note: 'Week plan · due ' + r.dueOn })
      setLocked(m => ({ ...m, [r.key]: res }))
    }
    setBusy(false); onStaged()
  }
  const wd = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1"><h2 className="text-[16px] font-bold text-ink">Routines this week</h2>
          <p className="text-[12px]" style={{ color: SLATE }}>Suggested on the lightest day, or the day someone of the trade is already there. Accept, move, then lock the plan.</p></div>
        <span className="text-[12.5px]" style={{ color: SLATE }}>{waiting} {waiting === 1 ? 'suggestion' : 'suggestions'} waiting</span>
        <button disabled={busy || !toLock.length} onClick={lockAll} className="h-9 rounded-lg px-3 text-[13px] font-semibold text-white disabled:!bg-[#C4C7CE]" style={{ background: NAVY }}>{busy ? 'Locking…' : `Lock week plan${toLock.length ? ' · ' + toLock.length : ''}`}</button>
      </div>
      {!plan.list.length ? <p className="mt-2 text-[12.5px]" style={{ color: SLATE }}>No routines are due this week.</p> : <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[760px] table-fixed border-collapse text-[12.5px]">
          <thead><tr className="text-left" style={{ color: SLATE }}><th className="w-[230px] py-1 font-semibold">Routine</th>{week.map(d => <th key={d} className="py-1 font-semibold" style={d === today ? { color: NAVY } : undefined}>{wd(d)}</th>)}</tr></thead>
          <tbody>{plan.list.map(r => {
            const d = dayOf(r), lk = locked[r.key], isAcc = acc.has(r.key)
            return <tr key={r.key} className="border-t border-line align-top">
              <td className="py-2 pr-2"><div className="font-semibold text-ink">{r.label} · {r.unit}</div>
                <div className="text-[12px]" style={r.daysLate ? { color: NAVY, fontWeight: 700 } : { color: SLATE }}>{r.daysLate ? `${r.daysLate} ${r.daysLate === 1 ? 'day' : 'days'} late` : 'Due ' + dayWord(r.dueOn, today)}</div>
                {lk && lk.state !== 'staged' && lk.state !== 'busy' ? <div className="mt-1"><AddNote r={lk} onAnyway={async () => { setAcc(a => new Set(a).add(r.key)); const res = await stageCreate({ name: r.label, department: routineDept(r.dept), date: d, listingIds: [r.listingId], note: 'Week plan · due ' + r.dueOn, confirm: true }); setLocked(m => ({ ...m, [r.key]: res })); if (res.state === 'staged') onStaged() }} /></div> : null}</td>
              {week.map(day => {
                const here = r.booked ? r.booked === day : d === day
                const past = day < today
                if (!here) return <td key={day} className="py-2">{!r.booked && !past && lk?.state !== 'staged' ? <button aria-label={`Move to ${wd(day)}`} onClick={() => setPick(p => ({ ...p, [r.key]: day }))} className="h-7 w-full rounded-md hover:bg-[#FBF7F4]" /> : null}</td>
                const who = r.booked && r.person ? first(r.person) : 'Unassigned'
                const style: React.CSSProperties = r.booked || lk?.state === 'staged' ? { background: NAVY, color: '#FFFFFF', border: `1.5px solid ${NAVY}` } : isAcc ? { background: SAND, color: NAVY, border: `1.5px solid ${SAND}` } : { color: NAVY, border: `1.5px dashed ${SLATE}`, background: '#FFFFFF' }
                return <td key={day} className="py-2"><button disabled={!!r.booked || lk?.state === 'staged'} onClick={() => setAcc(a => { const n = new Set(a); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n })} aria-pressed={isAcc}
                  title={(r.booked ? 'Locked · in Breezeway' : lk?.state === 'staged' ? 'Staged · Push to send' : isAcc ? 'Accepted · tap to undo' : 'Suggested · tap to accept') + (!r.booked && r.person ? ' · Upkeep plan names ' + first(r.person) : '')}
                  className="h-7 max-w-full truncate rounded-md px-2 text-[12.5px] font-semibold" style={style}>{who}</button></td>
              })}
            </tr>
          })}</tbody>
        </table>
        {plan.more ? <p className="mt-1 text-[12px]" style={{ color: SLATE }}>+{plan.more} more due this week in More → Upkeep</p> : null}
      </div>}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px]" style={{ color: SLATE }}>
        <span className="rounded-md px-2 py-0.5" style={{ color: NAVY, border: `1.5px dashed ${SLATE}` }}>Suggested</span>
        <span className="rounded-md px-2 py-0.5" style={{ background: SAND, color: NAVY }}>Accepted</span>
        <span className="rounded-md px-2 py-0.5" style={{ background: NAVY, color: '#FFFFFF' }}>Locked · in Breezeway or staged</span>
        <span className="ml-auto">Tap an empty day to move a suggestion</span>
      </div>
    </section>
  )
}
