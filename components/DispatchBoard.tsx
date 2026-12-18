'use client'
// THE DISPATCH BOARD (market dashboards PR 1; rules and the why: lib/dispatch-rules). A To-assign tray and one column
// per person. Drag a card onto a person (or tap it, then "Move here") and it goes to Breezeway at once: an unassigned
// departure clean through the scheduler's push (/api/schedule/assign, door code and notes written in), anything else
// through /api/breezeway/assign. The move shows straight away with an Undo toast; on an error the card snaps back
// with the reason. Dropping on the tray takes the person off, after a confirm. Done cards don't move.
// Behind app_settings market_dash_v2 { on } (off), or ?v2=1 for a preview. Mockup: artboard 3A.
import { useEffect, useMemo, useState } from 'react'
import { Check, GripVertical, Undo2, X } from 'lucide-react'
import { TaskSheet } from '@/components/TaskSheet'
import { ccT, esTask, typeTagOf } from '@/lib/command-center-rules'
import { kpiTiles, kpiByCleaner, timelineBlocks, TL_START, TL_END, boardOf, planMove, applyMove, quietTag, isGenericName, estMinOf, dispT, fmtH, plural, SHIFT_MIN, type DispatchTask, type DispatchColumn, type RosterPerson } from '@/lib/dispatch-rules'

const NAVY = '#0A175F'
type Toast = { text: string; undo?: { taskId: string; assigneeIds: number[] }; error?: boolean; confirm?: () => void }

export function DispatchBoard(p: {
  tasks: DispatchTask[]; onShift: Record<string, { label: string; market: string }>; roster: RosterPerson[]
  market: string; kind: string; lang: 'en' | 'es'; date: string; arrivals: number | null; vipUnits: string[]; shiftMin?: number
  onChanged: () => void; reportHref: (x: DispatchTask) => string; kpiView?: boolean
  /** One-page desk (piece 3): hand-offs go through /api/one-page/move, so the task guard checks the day first. */
  guarded?: boolean
}) {
  const t0 = ccT(p.lang), td = dispT(p.lang)
  const t = (s: string) => { const a = td(s); return a !== s ? a : t0(s) }
  const es = p.lang === 'es'
  const [tasks, setTasks] = useState<DispatchTask[]>(p.tasks)
  useEffect(() => { setTasks(p.tasks) }, [p.tasks])
  const [picked, setPicked] = useState<{ id: string; from: number | null } | null>(null)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [sheet, setSheet] = useState<DispatchTask | null>(null)
  const [confirm, setConfirm] = useState<{ id: string; from: number | null } | null>(null)
  useEffect(() => { if (!toast || toast.error || toast.confirm) return; const h = setTimeout(() => setToast(null), 8000); return () => clearTimeout(h) }, [toast])

  const shiftMin = p.shiftMin || SHIFT_MIN
  const [view, setView] = useState<'board' | 'kpi' | 'timeline'>('board')
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => { const h = setInterval(() => setNowMs(Date.now()), 60_000); return () => clearInterval(h) }, [])
  const tiles = useMemo(() => kpiTiles(tasks, p.market, nowMs), [tasks, p.market, nowMs])
  const kpiPeople = useMemo(() => kpiByCleaner(tasks, p.market, nowMs), [tasks, p.market, nowMs])
  const { tray, columns } = useMemo(() => boardOf(tasks, p.onShift, p.roster, { market: p.market, kind: p.kind }), [tasks, p.onShift, p.roster, p.market, p.kind])
  const vip = useMemo(() => new Set(p.vipUnits.map(u => u.toLowerCase())), [p.vipUnits])
  const rosterName = (id: number | null) => (id == null ? '' : p.roster.find(r => r.id === id)?.name || '')

  const post = async (url: string, body: any) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => null)
    const err = !r.ok || !j || j.ok === false || (url === '/api/schedule/assign' && !j.pushed) ? ((j && (j.error || j.results?.[0]?.error)) || 'Breezeway did not answer') : null
    if (err) throw new Error(String(err))
    return j
  }

  const move = async (taskId: string, to: number | null, from: number | null, confirmed = false) => {
    setPicked(null); setConfirm(null)
    const x = tasks.find(y => y.id === taskId)
    if (!x) return
    const m = planMove(x, to, from, p.date)
    if (!m.ok) { setToast({ text: es ? m.es : m.reason, error: true }); return }
    const before = tasks
    const ids = m.kind === 'assign-clean' ? [to as number] : m.body.assigneeIds
    setTasks(applyMove(tasks, taskId, ids, p.roster))
    setBusy(taskId)
    try {
      if (p.guarded && m.kind === 'reassign') {
        // The task guard (lib/task-guard) on the task's own day: a task that doesn't fit its day asks before it changes hands.
        const r = await fetch('/api/one-page/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId, assigneeIds: m.body.assigneeIds, confirm: confirmed }) })
        const j = await r.json().catch(() => null)
        if (r.status === 409 && j?.needsConfirm) { setTasks(before); setToast({ text: `${x.unit}: ${j.reason}`, confirm: () => move(taskId, to, from, true) }); return }
        if (!r.ok || !j?.ok) throw new Error(String(j?.reason || j?.error || 'Breezeway did not answer'))
      } else await post(m.url, m.body)
      const who = to == null ? t('To assign') : rosterName(to)
      setToast({ text: `${x.unit} → ${who} · ${t('sent to Breezeway')}`, undo: m.undo })
      p.onChanged()
    } catch (e: any) {
      setTasks(before)
      setToast({ text: `${t('Could not move')} ${x.unit}: ${String(e?.message || e).slice(0, 140)}`, error: true })
    } finally { setBusy(null) }
  }
  const undo = async (u: { taskId: string; assigneeIds: number[] }) => {
    setToast(null); setBusy(u.taskId)
    const before = tasks
    setTasks(applyMove(tasks, u.taskId, u.assigneeIds, p.roster))
    try { await post('/api/breezeway/assign', u); setToast({ text: t('Undone') }); p.onChanged() }
    catch (e: any) { setTasks(before); setToast({ text: `${t('Could not move')}: ${String(e?.message || e).slice(0, 140)}`, error: true }) }
    finally { setBusy(null) }
  }
  const drop = (target: number | null, colKey: string) => (e: React.DragEvent) => {
    e.preventDefault(); setDragOver(null)
    try {
      const d = JSON.parse(e.dataTransfer.getData('application/json') || '{}')
      if (!d.id) return
      if (target == null) { if (d.from != null || (tasks.find(y => y.id === d.id)?.assignees.length)) setConfirm({ id: d.id, from: d.from ?? null }); return }
      if (colKey === 'p:' + (d.fromName || '')) return
      move(d.id, target, d.from ?? null)
    } catch { /* not ours */ }
  }

  const Card = ({ x, col }: { x: DispatchTask; col: DispatchColumn | null }) => {
    const tag = quietTag(typeTagOf(x.name, x.kind))
    const from = col ? col.rosterId : null
    const isPicked = picked?.id === x.id && picked.from === from
    const needsNow = !x.done && x.sameDay && !x.started && !x.assignees.length
    return (
      <div
        draggable={!x.done && busy !== x.id}
        onDragStart={e => { e.dataTransfer.setData('application/json', JSON.stringify({ id: x.id, from, fromName: col?.person || '' })); e.dataTransfer.effectAllowed = 'move' }}
        onClick={() => setSheet(x)}
        role="button" tabIndex={0} aria-pressed={isPicked}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSheet(x) } }}
        title={[x.name, x.offShift.length ? 'Not on shift: ' + x.offShift.join(', ') : ''].filter(Boolean).join('\n')}
        className={'group relative rounded-xl border bg-white px-2.5 py-2 text-left transition ' +
          (x.done ? 'opacity-50 border-line' : needsNow ? 'border-line shadow-[inset_3px_0_0_#B42318] cursor-grab' : 'border-line cursor-grab hover:shadow-sm') +
          (isPicked ? ' ring-2 ring-[#0A175F]' : '') + (busy === x.id ? ' animate-pulse' : '')}>
        <div className="flex items-start gap-1">
          {!x.done && <GripVertical size={13} className="mt-0.5 shrink-0 text-slate-300 group-hover:text-slate-500" aria-hidden />}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {x.done && <Check size={13} className="text-[#1F6B45]" aria-label={t('Done')} />}
              <b className="min-w-0 truncate text-[13px] leading-snug text-[#0A175F]" title={x.unit}>{x.unit}</b>
            </div>
            {x.kind !== 'departures' && !isGenericName(x.name) && <div className="truncate text-[11px] text-[#5E6470]">{es ? esTask(x.name) : x.name}</div>}
            <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] font-bold">
              {tag && <span className={'rounded px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wide ' + tag.cls}>{es ? tag.es : tag.label}</span>}
              {estMinOf(x) ? <span className="font-semibold text-[#5E6470]">{t('est.')} {fmtH(estMinOf(x))}</span> : null}
              {x.sameDay && !x.done ? <span className={'rounded px-1 ' + (needsNow ? 'bg-[#B42318] text-white' : 'bg-[#0A175F]/10 text-[#0A175F]')}>{t('Same-day')}</span> : null}
              {vip.has(x.unit.toLowerCase()) ? <span className="rounded bg-[#0A175F] px-1 text-white">{t('VIP')}</span> : null}
              {x.started && !x.done ? <span className="rounded bg-[#F3EADB] px-1 text-[#0A175F]">{t('In progress')}</span> : null}
              {!p.guarded && (x.reportUrl || x.kind !== 'departures') ? <a href={p.reportHref(x)} target={x.reportUrl ? '_blank' : undefined} rel="noreferrer" onClick={e => e.stopPropagation()} className="ml-auto font-semibold text-slate-400 hover:text-ink">↗</a> : null}
            </div>
          </div>
        </div>
      </div>)
  }

  const STATE: Record<string, { en: string; es: string; cls: string; bar: string }> = {
    done: { en: '✓ Done', es: '✓ Hecha', cls: 'text-[#1F6B45]', bar: 'bg-[#1F6B45]' }, over: { en: '▲ Over', es: '▲ Pasada', cls: 'text-[#5E6470]', bar: 'bg-slate-500' },
    running: { en: 'Running', es: 'En curso', cls: 'text-[#0A175F]', bar: 'bg-[#0A175F]' }, risk: { en: 'At risk', es: 'En riesgo', cls: 'text-[#B42318] font-bold', bar: 'bg-[#B42318]' },
    notStarted: { en: 'Not started', es: 'Sin empezar', cls: 'text-slate-400', bar: 'bg-slate-200' },
  }
  const PILL = { on: { en: 'On KPI', es: 'En KPI', cls: 'bg-[#1F6B45]/10 text-[#1F6B45]' }, over: { en: 'Over KPI', es: 'Sobre KPI', cls: 'bg-slate-100 text-[#5E6470]' }, risk: { en: 'About to miss', es: 'A punto de pasarse', cls: 'bg-[#B42318] text-white' } }
  const KpiView = () => !kpiPeople.length ? <div className="py-6 text-center text-[13px] text-slate-500">{t('No departure cleans assigned yet.')}</div> : (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {kpiPeople.map(c => (
        <div key={c.person} className="rounded-xl border border-line p-3">
          <div className="flex items-center gap-2">
            <b className="truncate text-[13.5px] text-[#0A175F]">{c.person}</b>
            <span className={'ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ' + PILL[c.pill].cls}>{es ? PILL[c.pill].es : PILL[c.pill].en}</span>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 text-[11.5px] text-[#5E6470]">
            <span>{t('KPI hours')} <b className="text-[#0A175F]">{fmtH(c.kpiMin)}</b></span>
            <span>{t('Actual so far')} <b className="text-[#0A175F]">{fmtH(c.actualMin)}</b></span>
            {c.finishedDelta != null && <span>{t('vs KPI on finished')} <b className={c.finishedDelta > 0 ? 'text-[#5E6470]' : 'text-[#1F6B45]'}>{c.finishedDelta > 0 ? '▲ ' : '▼ '}{fmtH(Math.abs(c.finishedDelta))}</b></span>}
          </div>
          <div className="mt-2 flex flex-col gap-1.5">
            {c.rows.map(r => { const s = STATE[r.state], pct = r.kpiMin && r.actualMin != null ? Math.min(100, Math.round((r.actualMin / r.kpiMin) * 100)) : 0
              return (
                <div key={r.id} className="grid grid-cols-[1fr_auto] items-center gap-x-2">
                  <span className="truncate text-[12.5px] font-semibold text-[#0A175F]">{r.unit}</span>
                  <span className={'text-[11px] ' + s.cls}>{es ? s.es : s.en}</span>
                  <div className="col-span-2 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100"><div className={'h-full rounded-full ' + s.bar} style={{ width: pct + '%' }} /></div>
                    <span className="w-[74px] shrink-0 text-right text-[10.5px] text-[#5E6470]">{r.actualMin != null ? fmtH(r.actualMin) : '—'} / {r.kpiMin ? fmtH(r.kpiMin) : '—'}</span>
                  </div>
                </div>) })}
          </div>
        </div>))}
    </div>)
  const TimelineView = () => {
    const hours = Array.from({ length: (TL_END - TL_START) / 60 + 1 }, (_, i) => TL_START / 60 + i)
    const people = kpiPeople.map(c => c.person)
    return !people.length ? <div className="py-6 text-center text-[13px] text-slate-500">{t('No departure cleans assigned yet.')}</div> : (
      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          <div className="ml-[130px] mr-[94px] flex justify-between text-[10px] text-slate-400">{hours.map(h => <span key={h}>{h > 12 ? h - 12 : h}{h >= 12 ? 'p' : 'a'}</span>)}</div>
          {people.map(person => { const bl = timelineBlocks(tasks, person, nowMs), waiting = (kpiPeople.find(c => c.person === person)?.rows || []).filter(r => r.state === 'notStarted')
            return (
              <div key={person} className="flex items-center gap-2 border-t border-line/60 py-1.5">
                <span className="w-[122px] shrink-0 truncate text-[12.5px] font-semibold text-[#0A175F]">{person}</span>
                <div className="relative h-7 flex-1 rounded-md bg-[#FBF7F4]">
                  {bl.map(b => <div key={b.id} title={b.unit} className={'absolute top-1 bottom-1 overflow-hidden rounded px-1 text-[10px] font-semibold leading-5 text-white ' + STATE[b.state].bar} style={{ left: b.left + '%', width: b.width + '%' }}>{b.unit}</div>)}
                  {!bl.length && <span className="absolute inset-y-0 left-2 text-[11px] leading-7 text-slate-400">{t('Nothing started yet.')}</span>}
                </div>
                <span className="w-[86px] shrink-0 text-[10.5px] text-[#5E6470]">{waiting.length > 0 ? `+${waiting.length} ${t('Not started').toLowerCase()}` : ''}</span>
              </div>) })}
        </div>
      </div>)
  }

  const MoveHere = ({ to, label }: { to: number | null; label?: string }) => picked ? (
    <button onClick={() => (to == null ? setConfirm(picked) : move(picked.id, to, picked.from))}
      className="w-full rounded-lg border-2 border-dashed border-[#0A175F]/40 bg-[#0A175F]/5 py-1.5 text-[12px] font-bold text-[#0A175F]">{label || t('Move here')}</button>) : null


  return (
    <div className="flex flex-col gap-3">
      {/* SIX TILES (Jon 12-17 1:00 PM, artboard 0). Only To assign goes red. */}
      {/* On the ops desk the tiles live on Today (round 2), so the Day board is just the lanes. */}
      {!p.guarded && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {tiles.map(k => (
          <div key={k.key} className="rounded-xl border border-line bg-white px-3 py-2">
            <div className={'text-[19px] font-bold leading-tight ' + (k.red ? 'text-[#B42318]' : 'text-[#0A175F]')}>{k.value}</div>
            <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#5E6470]">{es ? k.es : k.en}</div>
            {k.sub && <div className="text-[10px] text-[#5E6470]">{es ? k.sub.es : k.sub.en}</div>}
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-100">{k.pct != null && <div className="h-full rounded-full bg-[#0A175F]" style={{ width: Math.max(0, Math.min(100, k.pct)) + '%' }} />}</div>
            {k.note && <div className="mt-0.5 text-[10px] text-slate-400">{es ? k.note.es : k.note.en}</div>}
          </div>))}
      </div>}

      {/* SCHEDULING: one card, three views */}
      <section className="rounded-2xl border border-line bg-white p-3 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-bold text-[#0A175F]">{t('Scheduling')}</h2>
        <span className="ml-auto inline-flex overflow-hidden rounded-lg border border-line" role="tablist">
          {(p.kpiView ? ['board', 'kpi', 'timeline'] as const : ['board', 'timeline'] as const).map(v => <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)} className={'h-8 whitespace-nowrap px-2.5 text-[12px] sm:px-3 sm:text-[12.5px] font-semibold ' + (view === v ? 'text-white' : 'text-[#5E6470] bg-white')} style={view === v ? { background: NAVY } : undefined}>{t(v === 'board' ? 'Ops board' : v === 'kpi' ? 'Cleans · KPI' : 'Timeline')}</button>)}
        </span>
      </div>
      {view === 'kpi' && p.kpiView && <KpiView />}
      {view === 'timeline' && <TimelineView />}
      {view === 'board' && <>
      {/* EQUAL LANES (round 2, Jon 12-18 "the board looks a little out of whack"): one grid, every lane the same width,
          filling the card; past ~5 people it scrolls sideways. On a phone each lane is most of the screen and snaps. */}
      <div className="grid grid-flow-col gap-3 overflow-x-auto pb-2 [grid-auto-columns:74vw] sm:[grid-auto-columns:minmax(220px,1fr)]" style={{ scrollSnapType: 'x proximity' }}>
        {/* TO ASSIGN TRAY */}
        <section aria-label={t('To assign')}
          onDragOver={e => { e.preventDefault(); setDragOver('tray') }} onDragLeave={() => setDragOver(null)} onDrop={drop(null, 'tray')}
          className={'min-w-0 rounded-2xl border p-2.5 flex flex-col gap-2 ' + (dragOver === 'tray' ? 'border-[#0A175F] bg-[#0A175F]/5' : 'border-line bg-[#FBF7F4]')}
          style={{ scrollSnapAlign: 'start' }}>
          <div className="flex items-baseline justify-between">
            <h3 className="text-[13px] font-bold text-ink">{t('To assign')}</h3>
            <span className={'text-[12px] font-bold ' + (tray.length ? 'text-[#B42318]' : 'text-slate-400')}>{tray.length}</span>
          </div>
          {picked && picked.from != null ? <MoveHere to={null} label={t('Unassign')} /> : null}
          {!tray.length && <div className="py-4 text-center text-[12px] text-slate-400">{t('Nothing to assign')}</div>}
          {tray.map(x => <Card key={x.id} x={x} col={null} />)}
          {dragOver === 'tray' && <div className="text-center text-[11px] text-slate-500">{t('Drop here to unassign')}</div>}
        </section>

        {/* ONE COLUMN PER PERSON */}
        {columns.map(c => {
          const tone = c.load.tone
          const bar = tone === 'over' ? 'bg-slate-500' : tone === 'offHolds' ? 'bg-[#B42318]' : tone === 'full' ? 'bg-[#0A175F]' : 'bg-[#1F6B45]'
          const doneTasks = c.tasks.filter(x => x.done), openTasks = c.tasks.filter(x => !x.done)
          const canDrop = c.rosterId != null
          return (
            <section key={c.key} aria-label={c.person}
              onDragOver={e => { if (canDrop) { e.preventDefault(); setDragOver(c.key) } }} onDragLeave={() => setDragOver(null)} onDrop={canDrop ? drop(c.rosterId, c.key) : undefined}
              className={'min-w-0 rounded-2xl border bg-white p-2.5 flex flex-col gap-2 ' + (dragOver === c.key ? 'border-[#0A175F] ring-2 ring-[#0A175F]/20' : 'border-line')}
              style={{ scrollSnapAlign: 'start' }}>
              <header className="flex items-center gap-2">
                <div className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full text-[12px] font-bold text-white" style={{ background: NAVY }}>
                  {c.person.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}
                  <span className={'absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white ' + (c.onShift ? 'bg-[#1F6B45]' : 'bg-slate-300')} title={c.onShift ? c.shift || t('on shift') : ''} />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-bold text-[#0A175F]">{c.person}</div>
                  <div className="truncate text-[11px] text-slate-500">{[c.market, plural(c.cleans, t('clean'), t('cleans')), c.done ? `${c.done} ${t('done')}` : ''].filter(Boolean).join(' · ')}</div>
                </div>
              </header>
              <div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100"><div className={'h-full rounded-full ' + bar} style={{ width: Math.min(100, Math.round((c.openKpiMin / shiftMin) * 100)) + '%' }} /></div>
                <div className={'mt-0.5 text-[11px] font-semibold ' + (tone === 'offHolds' ? 'text-[#B42318]' : tone === 'over' ? 'text-slate-600' : 'text-slate-500')}>{es ? c.load.es : c.load.en}{c.openKpiMin ? ` · ${fmtH(c.openKpiMin)}` : ''}</div>
              </div>
              {canDrop && picked && !(picked.from === c.rosterId) ? <MoveHere to={c.rosterId} /> : null}
              {openTasks.map(x => <Card key={x.id + c.key} x={x} col={c} />)}
              {doneTasks.length > 0 && <div className="rounded-lg bg-slate-50 px-2 py-1 text-[11px] font-semibold text-[#5E6470]" title={doneTasks.map(x => x.unit).join(', ')}><Check size={11} className="inline text-[#1F6B45]" /> {doneTasks.length} {t('done')}</div>}
              {!canDrop && <div className="text-[10.5px] text-slate-400">{es ? 'No está en la lista de Breezeway' : 'Not on the Breezeway roster'}</div>}
            </section>)
        })}
        {!columns.length && <div className="self-center px-4 text-[13px] text-slate-500">{t('Nobody on shift yet')}</div>}
      </div>
      <div className="text-[11.5px] text-slate-500">{t('Tap a card, then "Move here" on a person.')}</div>
      </>}
      </section>

      {/* CONFIRM UNASSIGN */}
      {confirm && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4" onClick={() => setConfirm(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-4 shadow-xl" onClick={e => e.stopPropagation()}>
            <div className="text-[15px] font-bold text-ink">{t('Take it off this person?')}</div>
            <div className="mt-1 text-[13px] text-slate-600">{tasks.find(y => y.id === confirm.id)?.unit} · {rosterName(confirm.from) || tasks.find(y => y.id === confirm.id)?.assignees.join(', ')}</div>
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setConfirm(null)} className="h-9 rounded-lg border border-line px-3 text-[13px] font-semibold">{t('Cancel')}</button>
              <button onClick={() => move(confirm.id, null, confirm.from)} className="h-9 rounded-lg px-3 text-[13px] font-semibold text-white" style={{ background: NAVY }}>{t('Yes, unassign')}</button>
            </div>
          </div>
        </div>)}

      {/* TOAST */}
      {sheet && <TaskSheet task={{ id: sheet.id, unit: sheet.unit, name: sheet.name, kind: sheet.kind, date: p.date, done: sheet.done, started: sheet.started, listingId: sheet.listingId, assigneeIds: sheet.assigneeIds || [], assignees: sheet.assignees, reportUrl: sheet.reportUrl }}
        roster={p.roster} onShift={Object.keys(p.onShift)} today={p.date} onClose={() => setSheet(null)}
        onSaved={(text, u) => { setSheet(null); setToast({ text, undo: u && !u.time && u.date === p.date ? { taskId: u.taskId, assigneeIds: u.assigneeIds } : undefined }); p.onChanged() }} />}
      {toast && (
        <div role="status" className={'fixed bottom-4 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-2.5 text-[13px] font-semibold text-white shadow-lg ' + (toast.error ? 'bg-[#B42318]' : '')} style={toast.error ? undefined : { background: NAVY }}>
          <span className="truncate">{toast.text}</span>
          {toast.confirm && <button onClick={() => { const c = toast.confirm!; setToast(null); c() }} className="rounded-md bg-white px-2 py-1" style={{ color: NAVY }}>{es ? 'Mover igual' : 'Move anyway'}</button>}
          {toast.undo && <button onClick={() => undo(toast.undo!)} className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2 py-1 hover:bg-white/25"><Undo2 size={13} />{t('Undo')}</button>}
          <button aria-label="Close" onClick={() => setToast(null)} className="opacity-70 hover:opacity-100"><X size={14} /></button>
        </div>)}
    </div>
  )
}
