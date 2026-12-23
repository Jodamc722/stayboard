'use client'
import { kpiSourceLine } from '@/lib/drr-kpi-rules'
// ROUND 3 SCHEDULE TAB (Jon, 2026-12-18 10:36 AM ET: "I'd rather do it in a list format ... cleaners on the right
// column. Tasks at top need to be assigned, and then from there you can drag the tasks where you need them").
// One day at a time. Left: To assign on top, then each cleaner's tasks. Right: the cleaners holding work that day
// (plus anyone added), each a drop target. Drag a task onto a cleaner (or back onto To assign); it goes to Breezeway
// through /api/one-page/move, the same guarded move as the week board (task guard, "check" asks first, Undo toast).
// Tap a task for the edit sheet (assign on a phone). Desk only, behind market_dash_v2. Rules: lib/one-page-move-rules.
import { kpiDays, hrs, roomWord } from '@/lib/one-page-kpi-rules'
import { deskUnit, deskTitle, personName } from '@/lib/segments'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, GripVertical, Undo2, X } from 'lucide-react'
import { guardSentence, weekRows, idsAfterDrop, addDays, isDepartureClean, MOVE_DAYS_AHEAD, type WeekCard, type WeekRow } from '@/lib/one-page-move-rules'
import type { RosterPerson } from '@/lib/dispatch-rules'
import { TaskSheet } from '@/components/TaskSheet'
import { DeskPushBar } from '@/components/DeskPushBar'
import { clock, minsOf } from '@/lib/one-page-today-rules'
import { TYPE_FILTERS, DEFAULT_TYPES, filterTypes, type TypeKey } from '@/lib/one-page-byprop-rules'

const NAVY = '#0A175F', SAND = '#F3EADB', SLATE = '#6D7480', RED = '#B42318'
type Week = { ok: boolean; from: string; today: string; days: string[]; cards: WeekCard[]; pending?: number; lastPush?: string; kpiSource?: 'drr' | 'estimate' | 'mixed' | null; error?: string }
type Ask = { card: WeekCard; fromPerson: number | null; toPerson: number | null }
type Undo = { taskId: string; date: string; assigneeIds: number[]; time?: string }
type Toast = { text: string; error?: boolean; undo?: Undo; confirm?: Ask; bulk?: WeekCard[] }

const dayName = (ymd: string, today: string) => {
  if (ymd === today) return 'Today'
  if (ymd === addDays(today, 1)) return 'Tomorrow'
  const d = new Date(ymd + 'T12:00:00Z')
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric', timeZone: 'UTC' })
}
/** A full housekeeping day; shift data per person isn't on this view yet. */
const SHIFT_MIN = 480
const kindWord = (c: WeekCard) => isDepartureClean(c) ? 'Departure clean' : deskTitle(c.name, c.unit, null)

export function OnePageScheduleList(p: { market: string; types?: TypeKey[] }) {
  const [day, setDay] = useState('')
  const [week, setWeek] = useState<Week | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [dragging, setDragging] = useState<WeekCard | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [sheet, setSheet] = useState<WeekCard | null>(null)
  const [roster, setRoster] = useState<RosterPerson[]>([])
  const [extra, setExtra] = useState<{ id: number; name: string }[]>([])
  // Departure cleans by default; Inspections / Maintenance / Other add those tasks on their assignee's row (Jon 20:48Z).
  const [ownTypes, setTypes] = useState<TypeKey[]>(DEFAULT_TYPES)
  // The Schedule tab's section pick (Jon 12-21) wins when the desk passes one; the chips below then hide.
  const types = p.types || ownTypes
  // Unassigned tasks: drag, or tick a few and "Assign to" one person (Jon 20:48Z).
  const [pick, setPick] = useState<Record<string, boolean>>({})
  const [bulkWho, setBulkWho] = useState('')
  useEffect(() => { if (!toast || toast.error || toast.confirm || toast.bulk) return; const h = setTimeout(() => setToast(null), 8000); return () => clearTimeout(h) }, [toast])

  const load = useCallback((d: string) => {
    fetch('/api/one-page/week?' + new URLSearchParams({ market: p.market, ...(d ? { from: d } : {}) }).toString(), { cache: 'no-store' })
      .then(r => r.json()).then((j: Week) => { setWeek(j); if (j.ok && !d) setDay(j.from) })
      .catch(() => setWeek({ ok: false, error: 'Could not load the day.' } as Week))
  }, [p.market])
  useEffect(() => { load(day) }, [load, day])
  useEffect(() => { fetch('/api/breezeway/people', { cache: 'no-store' }).then(r => r.json()).then(j => setRoster(Array.isArray(j.people) ? j.people : [])).catch(() => {}) }, [])

  const rows: WeekRow[] = useMemo(() => week?.ok && day ? weekRows(filterTypes(week.cards, types), [day], extra) : [], [week, day, extra, types])
  const tray = rows[0], people = rows.slice(1)
  const nameOf = (id: number) => personName(roster.find(r => r.id === id)?.name || people.find(r => r.personId === id)?.person || '')

  const send = async (a: Ask, confirm: boolean) => {
    if (!week) return
    const ids = idsAfterDrop(a.card.assigneeIds, a.fromPerson, a.toPerson)
    const before = week
    setWeek({ ...week, cards: week.cards.map(c => c.id === a.card.id ? { ...c, assigneeIds: ids, assignees: ids.map(nameOf) } : c) })
    setBusy(a.card.id); setDragging(null); setToast(null)
    try {
      const r = await fetch('/api/one-page/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: a.card.id, assigneeIds: ids, confirm }) })
      const j = await r.json().catch(() => null)
      if (r.status === 409 && j?.needsConfirm) { setWeek(before); setToast({ text: guardSentence(a.card.unit, dayName(a.card.date, week.today), String(j.reason || '')), confirm: a }); return }
      if (!r.ok || !j?.ok) { setWeek(before); setToast({ text: `Could not assign ${a.card.unit}: ${j?.reason || j?.error || 'it did not save'}`, error: true }); return }
      setToast({ text: j.staged === false ? `${a.card.unit} is back as Breezeway has it` : `${a.card.unit} → ${ids.length ? ids.map(nameOf).filter(Boolean).join(', ') : 'To assign'} · staged, Push to send`, undo: j.undo })
      load(day)
    } catch (e: any) {
      setWeek(before); setToast({ text: `Could not assign ${a.card.unit}: ${String(e?.message || e).slice(0, 140)}`, error: true })
    } finally { setBusy(null) }
  }
  const undo = async (u: Undo) => {
    setToast(null); setBusy(u.taskId)
    try {
      const r = await fetch('/api/one-page/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...u, confirm: true }) })
      const j = await r.json().catch(() => null)
      setToast(r.ok && j?.ok ? { text: 'Undone' } : { text: 'Could not undo: ' + (j?.reason || j?.error || 'it did not save'), error: true })
      load(day)
    } finally { setBusy(null) }
  }
  const bulkAssign = async (confirm = false, only?: WeekCard[]) => {
    const id = Number(bulkWho); if (!id || !week) return
    const cards = only || (tray?.byDay[day] || []).filter(c => pick[c.id] && !c.done)
    if (!cards.length) return
    setBusy('bulk'); setToast(null)
    let ok = 0; const checks: WeekCard[] = [], failed: string[] = []
    for (const c of cards) {
      try {
        const r = await fetch('/api/one-page/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: c.id, assigneeIds: [id], confirm }) })
        const j = await r.json().catch(() => null)
        if (r.status === 409 && j?.needsConfirm) checks.push(c)
        else if (!r.ok || !j?.ok) failed.push(c.unit)
        else ok++
      } catch { failed.push(c.unit) }
    }
    setBusy(null); setPick({})
    const who = nameOf(id).split(' ')[0]
    const text = [ok ? `${ok} → ${who} · staged, Push to send` : '', checks.length ? `${checks.length} need a check (${checks.slice(0, 3).map(c => c.unit).join(', ')})` : '', failed.length ? `${failed.length} not assigned (${failed.slice(0, 3).join(', ')})` : ''].filter(Boolean).join(' · ')
    setToast({ text: text || 'Nothing to assign', error: !ok && failed.length > 0, ...(checks.length && !confirm ? { bulk: checks } : {}) })
    load(day)
  }
  const dropOn = (personId: number | null, key: string) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(key) },
    onDragLeave: () => setOver(o => (o === key ? null : o)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault(); setOver(null)
      try {
        const d = JSON.parse(e.dataTransfer.getData('application/json') || '{}')
        const card = week?.cards.find(c => c.id === d.id); if (!card) return
        const fromPerson = d.fromPerson ?? null
        if (fromPerson === personId || (personId != null && card.assigneeIds.includes(personId))) return
        send({ card, fromPerson, toPerson: personId }, false)
      } catch { /* not ours */ }
    },
  })

  if (!week) return <p className="text-[13px] text-slate-500">Loading the day…</p>
  if (!week.ok) return <p className="text-[13px]" style={{ color: RED }}>{week.error || 'Could not load the day.'}</p>
  const today = week.today
  const addable = roster.filter(r => !people.some(x => x.personId === r.id))

  const Card = ({ c, fromPerson, readOnly, pickable }: { c: WeekCard; fromPerson: number | null; readOnly?: boolean; pickable?: boolean }) => {
    const movable = !c.done && busy !== c.id && !readOnly
    return (
      <li draggable={movable} onDragEnd={() => setDragging(null)}
        onDragStart={e => { setDragging(c); e.dataTransfer.setData('application/json', JSON.stringify({ id: c.id, fromPerson })); e.dataTransfer.effectAllowed = 'move' }}
        onClick={() => setSheet(c)} role="button" tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSheet(c) } }}
        title={c.name}
        className={'group flex items-center gap-2 rounded-lg px-2 py-2 hover:bg-[#FBF7F4] ' + (c.done ? 'opacity-50' : movable ? 'cursor-grab' : '') + (busy === c.id ? ' animate-pulse' : '')}>
        {pickable && !c.done ? <input type="checkbox" className="h-4 w-4 shrink-0 accent-[#0A175F]" checked={!!pick[c.id]} onClick={e => e.stopPropagation()} onChange={e => setPick(x => ({ ...x, [c.id]: e.target.checked }))} aria-label={'Select ' + c.unit} /> : null}
        {movable ? <GripVertical size={14} className="shrink-0 text-slate-400 group-hover:text-slate-600" aria-hidden /> : c.done ? <Check size={14} className="shrink-0" style={{ color: SLATE }} aria-label="Done" /> : <span className="w-[14px]" />}
        <span className="min-w-0 flex-1">
          <b className="block text-[13.5px] leading-tight break-words" style={{ color: NAVY }}>{deskUnit(c.unit, null)}</b>
          <span className="block truncate text-[12px]" style={{ color: SLATE }}>{kindWord(c)}{c.time ? ' · ' + clock(minsOf(c.time)) : ''}{pickable && !c.done ? <> · <b style={{ color: c.date === today ? RED : SLATE }}>No one</b></> : null}</span>
        </span>
        {c.staged ? <span className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold" style={{ borderColor: NAVY, color: NAVY, background: SAND }} title="Not pushed to Breezeway yet">Staged</span> : null}
        {c.started ? <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white" style={{ background: NAVY }}>In progress</span> : null}
      </li>)
  }

  return (
    <div className="relative">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-lg border border-line bg-white">
          <button aria-label="Day before" disabled={day <= today} onClick={() => setDay(addDays(day, -1))} className="h-8 px-2 text-slate-600 disabled:opacity-30"><ChevronLeft size={15} /></button>
          <span className="min-w-[90px] px-1 text-center text-[13px] font-semibold text-ink">{dayName(day, today)}</span>
          <button aria-label="Next day" disabled={day >= addDays(today, MOVE_DAYS_AHEAD - 6)} onClick={() => setDay(addDays(day, 1))} className="h-8 px-2 text-slate-600 disabled:opacity-30"><ChevronRight size={15} /></button>
        </div>
        {day !== today && <button onClick={() => setDay(today)} className="text-[12.5px] font-semibold hover:underline" style={{ color: NAVY }}>Today</button>}
        {p.types ? null : <div className="flex max-w-full items-center gap-1 overflow-x-auto whitespace-nowrap" role="group" aria-label="Task types">
          {TYPE_FILTERS.map(t => { const on = types.includes(t.key); return (
            <button key={t.key} aria-pressed={on} onClick={() => { setPick({}); setTypes(x => on ? (x.length > 1 ? x.filter(k => k !== t.key) : x) : [...x, t.key]) }}
              className={'h-7 shrink-0 rounded-full border px-2.5 text-[12px] font-semibold ' + (on ? 'text-white' : 'bg-white text-slate-600')} style={on ? { background: NAVY, borderColor: NAVY } : undefined}>{t.label}</button>) })}
        </div>}
        <span className="text-[12px]" style={{ color: SLATE }}>Drag or tick to assign. Changes wait until you push.{kpiSourceLine(week.kpiSource) ? ' ' + kpiSourceLine(week.kpiSource) + '.' : ''}</span>
      </div>
      <div className="mb-3"><DeskPushBar market={p.market} pending={week.pending || 0} lastPush={week.lastPush} onPushed={text => { setToast({ text }); load(day) }} /></div>

      <div className="flex flex-col gap-4">
        <div className="min-w-0 flex-1 flex flex-col gap-3">
          <section {...dropOn(null, 'tray')} className={'rounded-2xl border bg-white p-4 ' + (over === 'tray' ? 'border-[#0A175F]' : 'border-line')} style={over === 'tray' ? { background: SAND } : undefined}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13px] font-semibold text-ink">To assign <span className="ml-1 font-normal" style={{ color: tray?.count ? RED : SLATE }}>{tray?.count || 0}</span></h3>
              {Object.values(pick).some(Boolean) ? <div className="ml-auto flex items-center gap-1.5">
                <span className="text-[12px]" style={{ color: SLATE }}>{Object.values(pick).filter(Boolean).length} picked</span>
                <select aria-label="Assign picked to" value={bulkWho} onChange={e => setBulkWho(e.target.value)} className="h-8 rounded-lg border border-line bg-white px-2 text-[12.5px] text-ink">
                  <option value="">Choose a person</option>
                  <optgroup label="Working today">{people.filter(r => r.personId != null && !r.readOnly).map(r => <option key={r.key} value={r.personId!}>{personName(r.person)}</option>)}</optgroup>
                  <optgroup label="Others">{addable.map(r => <option key={r.id} value={r.id}>{personName(r.name)}</option>)}</optgroup>
                </select>
                <button disabled={!bulkWho || busy === 'bulk'} onClick={() => bulkAssign()} className="h-8 rounded-lg px-3 text-[12.5px] font-semibold text-white disabled:opacity-50" style={{ background: NAVY }}>{busy === 'bulk' ? 'Staging…' : 'Assign'}</button>
                <button aria-label="Clear picks" onClick={() => setPick({})} className="text-slate-500"><X size={14} /></button>
              </div> : null}
            </div>
            {tray && tray.byDay[day].length ? <ul className="mt-1 divide-y divide-[#EEF0F4]">{tray.byDay[day].map(c => <Card key={c.id} c={c} fromPerson={null} pickable />)}</ul>
              : <p className="mt-1 text-[12.5px] text-slate-500">Everything on this day has someone.</p>}
          </section>
          {people.filter(r => r.count || extra.some(x => x.id === r.personId)).map(r => (
            <section key={r.key} {...(r.readOnly ? {} : dropOn(r.personId, 'l' + r.key))} className={'rounded-2xl border bg-white p-4 ' + (over === 'l' + r.key ? 'border-[#0A175F]' : 'border-line')}>
              <h3 className="text-[13px] font-semibold text-ink">{personName(r.person)} <span className="ml-1 font-normal text-slate-500">{((n: number) => n + (n === 1 ? ' clean' : ' cleans'))(r.byDay[day].filter(isDepartureClean).length)} · {r.byDay[day].filter(c => !c.done).length} open{r.readOnly ? ' · change in Breezeway' : dragging ? ' · drop here' : ''}</span></h3>
              {/* KPI DAY (Jon 12-18 22:27Z): schedule to the KPI hours of their cleans; other tasks counted apart. Over = navy bold. */}
              {(() => { const d = kpiDays(r.byDay[day].map(c => ({ kind: isDepartureClean(c) ? 'departures' : c.kind, done: c.done, kpiMin: c.kpiMin ?? null, assignees: c.assignees.length ? c.assignees : [r.person] })))
                .find(x => x.person === r.person) || { kpiMin: 0, other: 0 }; const room = roomWord(d.kpiMin, SHIFT_MIN)
                return <p className="text-[12px] text-slate-600">KPI day <b className="text-ink">{hrs(d.kpiMin)}</b>{d.other ? ` · +${d.other} other` : ''}{room.text ? <> · <span style={room.over ? { color: NAVY, fontWeight: 700 } : undefined}>{room.text}</span></> : null}</p> })()}
              <ul className="mt-1 divide-y divide-[#EEF0F4]">{r.byDay[day].map(c => <Card key={c.id + r.key} c={c} fromPerson={r.personId} readOnly={r.readOnly} />)}</ul>
            </section>))}
          {/* Mia 12-18: no separate cleaners rail; each lane header is the drop target. Add someone with no work yet here. */}
          {addable.length > 0 && (
            <select aria-label={types.some(k => k !== 'departures') && !types.includes('departures') ? 'Add a person' : 'Add a cleaner'} value="" onChange={e => { const id = Number(e.target.value); const r = roster.find(x => x.id === id); if (r) setExtra(x => [...x, { id: r.id, name: r.name }]) }}
              className="h-9 self-start rounded-lg border border-line bg-white px-2 text-[12.5px] text-ink">
              <option value="">{types.some(k => k !== 'departures') && !types.includes('departures') ? '+ Add a person' : '+ Add a cleaner'}</option>
              {addable.map(r => <option key={r.id} value={r.id}>{personName(r.name)}</option>)}
            </select>)}
        </div>

      </div>

      {sheet && <TaskSheet task={sheet} roster={roster} onShift={[]} today={today} onClose={() => setSheet(null)}
        onSaved={(text, u) => { setSheet(null); setToast({ text, undo: u || undefined }); load(day) }} />}
      {toast && (
        <div role="status" className={'fixed bottom-4 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-2.5 text-[13px] shadow-lg ' + (toast.error ? 'bg-white border border-[#B42318]/40' : 'text-white')} style={toast.error ? { color: RED } : { background: NAVY }}>
          <span>{toast.text}</span>
          {toast.confirm && <button onClick={() => setToast(null)} className="rounded-md bg-white px-2 py-1 text-[12px] font-semibold" style={{ color: NAVY }}>Cancel</button>}
          {toast.confirm && <button onClick={() => send(toast.confirm!, true)} className="rounded-md border border-white/60 px-2 py-1 text-[12px] font-semibold text-white">Assign anyway</button>}
          {toast.bulk && <button onClick={() => bulkAssign(true, toast.bulk)} className="rounded-md border border-white/60 px-2 py-1 text-[12px] font-semibold text-white">Assign those anyway</button>}
          {toast.undo && <button onClick={() => undo(toast.undo!)} className="flex items-center gap-1 font-semibold underline"><Undo2 size={13} />Undo</button>}
          {!toast.confirm && <button aria-label="Close" onClick={() => setToast(null)} className="opacity-80"><X size={14} /></button>}
        </div>)}
    </div>
  )
}
