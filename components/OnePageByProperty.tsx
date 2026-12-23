'use client'
// ONE-PAGE DESK, SCHEDULE "BY PROPERTY" (Jon, 2026-12-18 20:47Z + 21:25Z: "select by unit or by property and it'll
// organize it by property with all of the tasks associated so that you can bulk edit"; "by property should only show
// ones with departure cleans first and then it should show vacant ones so that you can add tasks").
// One day. Departure-clean units first, then vacant units, then the rest (folded). Tick units; a sticky navy bar:
// Assign to (one person, the ticked units' open departure cleans, or every open task), Move date, Add task (the bulk
// bar with those units ticked: presets, guard, Undo). Assign and Move go through /api/one-page/move one task at a time,
// so each is guarded and STAGED like every other desk edit (Push sends). Rules: lib/one-page-byprop-rules.
import { deskUnit, deskTitle, personName } from '@/lib/segments'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react'
import { addDays, guardSentence, isDepartureClean, type WeekCard } from '@/lib/one-page-move-rules'
import { filterTypes, type TypeKey } from '@/lib/one-page-byprop-rules'
import { propGroups, bulkTargets, actionable, arrivalWord, type PropUnit, type PropRow } from '@/lib/one-page-byprop-rules'
import type { RosterPerson } from '@/lib/dispatch-rules'
import { DeskPushBar } from '@/components/DeskPushBar'
import { OnePageBulk } from '@/components/OnePageBulk'
import { clock, minsOf } from '@/lib/one-page-today-rules'

const NAVY = '#0A175F', SAND = '#F3EADB', SLATE = '#6D7480', RED = '#B42318'
type Week = { ok: boolean; from: string; today: string; cards: WeekCard[]; error?: string }
type Result = { text: string; error?: boolean; checks?: { card: WeekCard; why: string }[]; redo?: (c: WeekCard) => Record<string, unknown> }

const dayName = (ymd: string, today: string) => {
  if (ymd === today) return 'Today'
  if (ymd === addDays(today, 1)) return 'Tomorrow'
  return new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', timeZone: 'UTC' })
}

/** `ops` (the /ops preview): the page's own Push bar is left out (the board's one bar shows), new tasks are STAGED
 *  (Push sends them) and every staged change tells the board so its count updates. /plan passes nothing: unchanged. */
export function OnePageByProperty(p: { market: string; types?: TypeKey[]; ops?: { onStaged: () => void; refresh?: number } }) {
  const [day, setDay] = useState('')
  const [week, setWeek] = useState<Week | null>(null)
  const [units, setUnits] = useState<PropUnit[] | null>(null)
  const [roster, setRoster] = useState<RosterPerson[]>([])
  const [tick, setTick] = useState<Record<string, boolean>>({})
  const [showRest, setShowRest] = useState(false)
  const [allTypes, setAllTypes] = useState(false)
  const [panel, setPanel] = useState<'' | 'assign' | 'move' | 'add'>('')
  const [who, setWho] = useState('')
  const [moveTo, setMoveTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<Result | null>(null)
  const [refresh, setRefresh] = useState(0)

  const load = useCallback((d: string) => {
    fetch('/api/one-page/week?' + new URLSearchParams({ market: p.market, ...(d ? { from: d } : {}) }).toString(), { cache: 'no-store' })
      .then(r => r.json()).then((j: Week) => { setWeek(j); if (j.ok && !d) setDay(j.from) })
      .catch(() => setWeek({ ok: false, error: 'Could not load the day.' } as Week))
  }, [p.market])
  useEffect(() => { load(day) }, [load, day, refresh, p.ops?.refresh])
  useEffect(() => {
    if (!day) return
    setUnits(null)
    fetch('/api/one-page/units?' + new URLSearchParams({ market: p.market, date: day }).toString(), { cache: 'no-store' })
      .then(r => r.json()).then(j => setUnits(Array.isArray(j.units) ? j.units : [])).catch(() => setUnits([]))
  }, [p.market, day])
  useEffect(() => { fetch('/api/breezeway/people', { cache: 'no-store' }).then(r => r.json()).then(j => setRoster(Array.isArray(j.people) ? j.people : [])).catch(() => {}) }, [])
  useEffect(() => { setTick({}); setPanel(''); setRes(null) }, [day, p.market])

  const groups = useMemo(() => (units && week?.ok && day ? propGroups(units, week.cards, day) : []), [units, week, day])
  const rows = useMemo(() => groups.flatMap(g => g.rows), [groups])
  const ticked = rows.filter(r => tick[r.id])
  const targets = bulkTargets(rows, tick, allTypes)
  // Schedule section (Jon 12-21): the unit list and its order stay; only the tasks listed under each unit follow the pick.
  const shown = (r: PropRow) => p.types ? filterTypes(r.tasks, p.types) : r.tasks
  const nameOf = (id: number) => roster.find(r => r.id === id)?.name || ''

  // One task at a time through the guarded, staged move. "Check" verdicts come back as a list to confirm together.
  const run = async (body: (c: WeekCard) => Record<string, unknown>, cards: WeekCard[], confirm = false) => {
    setBusy(true); setRes(null)
    let ok = 0; const failed: string[] = [], checks: { card: WeekCard; why: string }[] = []
    for (const c of cards) {
      try {
        const r = await fetch('/api/one-page/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: c.id, ...body(c), confirm }) })
        const j = await r.json().catch(() => null)
        if (r.status === 409 && j?.needsConfirm) checks.push({ card: c, why: String(j.reason || '') })
        else if (!r.ok || !j?.ok) failed.push(c.unit + ': ' + String(j?.reason || j?.error || 'did not save').slice(0, 80))
        else ok++
      } catch { failed.push(c.unit + ': did not save') }
    }
    setBusy(false)
    const text = [ok ? ok + ' staged, Push to send' : '', checks.length ? checks.length + ' need a check' : '', failed.length ? failed.length + ' not done (' + failed.slice(0, 3).join(' · ') + ')' : ''].filter(Boolean).join(' · ') || 'Nothing to change'
    setRes({ text, error: !ok && (failed.length > 0), checks: checks.length && !confirm ? checks : undefined, redo: body })
    if (ok) { setRefresh(n => n + 1); setPanel(''); p.ops?.onStaged() }
    return checks
  }
  const assign = () => { const id = Number(who); if (!id || !targets.length) return; void run(() => ({ assigneeIds: [id] }), targets) }
  const move = () => { if (!/^\d{4}-\d{2}-\d{2}$/.test(moveTo) || !targets.length) return; void run(() => ({ date: moveTo }), targets) }
  const confirmChecks = () => {
    const cs = res?.checks || []; if (!cs.length) return
    if (res?.redo) void run(res.redo, cs.map(x => x.card), true)
  }

  if (!week || (week.ok && !units)) return <div className="flex items-center gap-2 text-[13px] text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading units…</div>
  if (!week.ok) return <p className="text-[13px]" style={{ color: RED }}>{week.error || 'Could not load the day.'}</p>

  const row = (r: PropRow) => (
    <li key={r.id} className="flex items-start gap-2 border-t border-line px-3 py-2 first:border-t-0">
      {actionable(r) ? <input type="checkbox" className="mt-1 h-4 w-4 accent-[#0A175F]" checked={!!tick[r.id]} onChange={e => setTick(t => ({ ...t, [r.id]: e.target.checked }))} aria-label={'Select ' + r.unit} /> : <span className="w-4 shrink-0" />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-[13.5px] font-semibold" style={{ color: NAVY }}>{deskUnit(r.unit, r.building)}</span>
          {arrivalWord(r) ? <span className="text-[11.5px]" style={{ color: r.arriving && r.state === 'departure' ? NAVY : SLATE, fontWeight: r.arriving && r.state === 'departure' ? 600 : 400 }}>{arrivalWord(r)}</span> : null}
        </div>
        {shown(r).length ? <ul className="mt-0.5 space-y-0.5">
          {shown(r).map(c => (
            <li key={c.id} className={'flex flex-wrap items-baseline gap-x-2 text-[12.5px] ' + (c.done ? 'opacity-50' : '')}>
              <span className="text-slate-700">{isDepartureClean(c) ? 'Departure clean' : deskTitle(c.name, c.unit, r.building)}</span>
              {c.time ? <span style={{ color: SLATE }}>{clock(minsOf(c.time))}</span> : null}
              {c.done ? <span style={{ color: SLATE }}>done</span>
                : c.assignees.length ? <span className="font-medium" style={{ color: NAVY }}>{c.assignees.map(personName).join(' + ')}</span>
                : <span className="font-semibold" style={{ color: day === week.today ? RED : SLATE }}>No one</span>}
              {c.staged ? <span className="rounded px-1 text-[10.5px] font-semibold" style={{ background: SAND, color: NAVY }}>Staged</span> : null}
            </li>))}
        </ul> : <p className="text-[12px]" style={{ color: SLATE }}>No tasks this day</p>}
      </div>
    </li>
  )

  return (
    <div className="flex flex-col gap-3 pb-24">
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setDay(addDays(day, -1))} disabled={day <= week.today} className="rounded-md border border-line bg-white p-1 disabled:opacity-40" aria-label="Previous day"><ChevronLeft className="h-4 w-4" /></button>
        <span className="min-w-[96px] text-center text-[14px] font-semibold" style={{ color: NAVY }}>{dayName(day, week.today)}</span>
        <button onClick={() => setDay(addDays(day, 1))} className="rounded-md border border-line bg-white p-1" aria-label="Next day"><ChevronRight className="h-4 w-4" /></button>
        <span className="text-[12.5px]" style={{ color: SLATE }}>{groups[0]?.rows.length || 0} departure units · {groups[1]?.rows.length || 0} vacant</span>
      </div>
      {p.ops ? null : <DeskPushBar market={p.market} refresh={refresh} onPushed={() => setRefresh(n => n + 1)} />}

      {groups.map(g => {
        if (g.key === 'rest' && !g.rows.length) return null
        const open = g.key !== 'rest' || showRest
        const act = g.rows.filter(actionable), all = act.length > 0 && act.every(r => tick[r.id])
        return (
          <section key={g.key} className="rounded-2xl border border-line bg-white">
            <header className="flex items-center gap-2 px-3 py-2" style={{ background: g.key === 'departure' ? SAND : undefined, borderTopLeftRadius: 16, borderTopRightRadius: 16 }}>
              {open && act.length ? <input type="checkbox" className="h-4 w-4 accent-[#0A175F]" checked={all} onChange={e => setTick(t => ({ ...t, ...Object.fromEntries(act.map(r => [r.id, e.target.checked])) }))} aria-label={'Select all ' + g.label} /> : null}
              <h3 className="text-[13px] font-semibold" style={{ color: NAVY }}>{g.label} <span className="font-normal" style={{ color: SLATE }}>· {g.rows.length}</span></h3>
              {g.key === 'rest' ? <button onClick={() => setShowRest(v => !v)} className="ml-auto inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: NAVY }}>{showRest ? 'Hide' : 'Show'} <ChevronDown className={'h-3.5 w-3.5 ' + (showRest ? 'rotate-180' : '')} /></button> : null}
            </header>
            {open ? (g.rows.length ? <ul>{g.rows.map(row)}</ul> : <p className="px-3 pb-3 text-[12.5px]" style={{ color: SLATE }}>{g.key === 'departure' ? 'No departure cleans this day.' : 'No vacant units this day.'}</p>) : null}
          </section>
        )
      })}

      {panel === 'add' && ticked.length ? <OnePageBulk market={p.market} preselect={ticked.map(r => r.id)} date={day} onStaged={p.ops?.onStaged} /> : null}

      {res ? <div className="rounded-xl border border-line bg-white px-3 py-2 text-[12.5px]" style={{ color: res.error ? RED : NAVY }}>
        {res.text}
        {res.checks ? <div className="mt-1 space-y-0.5 text-slate-700">
          {res.checks.slice(0, 6).map(x => <div key={x.card.id}>{guardSentence(x.card.unit, dayName(x.card.date, week.today), x.why)}</div>)}
          <button onClick={confirmChecks} disabled={busy} className="mt-1 rounded-md px-2.5 py-1 text-[12px] font-semibold text-white" style={{ background: NAVY }}>Stage these anyway</button>
        </div> : null}
      </div> : null}

      {ticked.length ? (
        <div className="fixed inset-x-2 bottom-2 z-30 flex sm:sticky sm:inset-x-auto sm:bottom-2 sm:z-20 flex-wrap items-center gap-2 rounded-2xl px-3 py-2 text-white shadow-lg" style={{ background: NAVY }}>
          <span className="text-[13px] font-semibold">{ticked.length} unit{ticked.length === 1 ? '' : 's'}</span>
          <span className="text-[12px] opacity-80">{targets.length} open {allTypes ? 'task' : 'departure clean'}{targets.length === 1 ? '' : 's'}</span>
          <label className="flex items-center gap-1.5 rounded-md bg-white px-2 py-0.5 text-[12px] font-medium" style={{ color: NAVY }}><input type="checkbox" className="h-3.5 w-3.5 accent-[#0A175F]" checked={allTypes} onChange={e => setAllTypes(e.target.checked)} /> Include inspections and other tasks</label>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {panel === 'assign' ? <>
              <select value={who} onChange={e => setWho(e.target.value)} className="rounded-md px-2 py-1 text-[12.5px] text-slate-800" aria-label="Assign to">
                <option value="">Choose a person</option>
                {roster.map(r => <option key={r.id} value={r.id}>{personName(r.name)}</option>)}
              </select>
              <button onClick={assign} disabled={busy || !who || !targets.length} className="rounded-md bg-white px-2.5 py-1 text-[12.5px] font-semibold disabled:opacity-50" style={{ color: NAVY }}>{busy ? 'Staging…' : 'Assign ' + targets.length + (who ? ' to ' + nameOf(Number(who)).split(' ')[0] : '')}</button>
            </> : panel === 'move' ? <>
              <input type="date" value={moveTo} min={week.today} onChange={e => setMoveTo(e.target.value)} className="rounded-md px-2 py-1 text-[12.5px] text-slate-800" aria-label="Move to date" />
              <button onClick={move} disabled={busy || !moveTo || !targets.length} className="rounded-md bg-white px-2.5 py-1 text-[12.5px] font-semibold disabled:opacity-50" style={{ color: NAVY }}>{busy ? 'Staging…' : 'Move ' + targets.length}</button>
            </> : <>
              <button onClick={() => { setPanel('assign'); setRes(null) }} className="rounded-md bg-white px-2.5 py-1 text-[12.5px] font-semibold" style={{ color: NAVY }}>Assign to</button>
              <button onClick={() => { setPanel('move'); setRes(null) }} className="rounded-md border border-white/60 px-2.5 py-1 text-[12.5px] font-semibold">Move date</button>
              <button onClick={() => { setPanel('add'); setRes(null) }} className="rounded-md border border-white/60 px-2.5 py-1 text-[12.5px] font-semibold">Add task</button>
            </>}
            <button onClick={() => { setTick({}); setPanel(''); setRes(null) }} className="rounded-md p-1 opacity-80 hover:opacity-100" aria-label="Clear selection"><X className="h-4 w-4" /></button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
