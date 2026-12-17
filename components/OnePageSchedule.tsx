'use client'
// ONE-PAGE DESK, PIECE 3: the Schedule tab's week board. One row per person (To assign first), one column per day.
// Drag a card to another person and/or day (or tap it, then "Move here"); it goes to Breezeway through
// /api/one-page/move, which runs the task guard on the day it lands on. A departure clean only changes person.
// The move shows at once with an Undo toast; on a refusal the card snaps back with the reason; a "check" asks first.
// Behind market_dash_v2 / ?v2=1 like the rest of the desk. Rules: lib/one-page-move-rules.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, GripVertical, Undo2, X } from 'lucide-react'
import { weekRows, idsAfterDrop, addDays, isDepartureClean, type WeekCard } from '@/lib/one-page-move-rules'
import type { RosterPerson } from '@/lib/dispatch-rules'
import { TaskSheet } from '@/components/TaskSheet'

const NAVY = '#0A175F'
type Week = { ok: boolean; from: string; today: string; days: string[]; cards: WeekCard[]; error?: string }
type Ask = { card: WeekCard; fromPerson: number | null; toPerson: number | null; toDate: string }
type Toast = { text: string; error?: boolean; undo?: { taskId: string; date: string; assigneeIds: number[]; time?: string }; confirm?: Ask }

const dayLabel = (ymd: string) => {
  const d = new Date(ymd + 'T12:00:00Z')
  return { wd: d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }), md: (d.getUTCMonth() + 1) + '/' + d.getUTCDate() }
}
const tagOf = (c: WeekCard) => isDepartureClean(c) ? 'Departure' : c.kind === 'inspections' ? 'Inspection' : c.kind === 'maintenance' ? 'Maint.' : ''

export function OnePageSchedule(p: { market: string }) {
  const [from, setFrom] = useState<string>('')
  const [week, setWeek] = useState<Week | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [picked, setPicked] = useState<{ card: WeekCard; fromPerson: number | null } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [sheet, setSheet] = useState<WeekCard | null>(null)
  const [roster, setRoster] = useState<RosterPerson[]>([])
  const [extra, setExtra] = useState<{ id: number; name: string }[]>([])
  useEffect(() => { if (!toast || toast.error || toast.confirm) return; const h = setTimeout(() => setToast(null), 8000); return () => clearTimeout(h) }, [toast])

  const load = useCallback((f: string) => {
    fetch('/api/one-page/week?' + new URLSearchParams({ market: p.market, ...(f ? { from: f } : {}) }).toString(), { cache: 'no-store' })
      .then(r => r.json()).then((j: Week) => { setWeek(j); if (j.ok && !f) setFrom(j.from) })
      .catch(() => setWeek({ ok: false, error: 'Could not load the week.' } as Week))
  }, [p.market])
  useEffect(() => { load(from) }, [load, from])
  useEffect(() => { fetch('/api/breezeway/people', { cache: 'no-store' }).then(r => r.json()).then(j => setRoster(Array.isArray(j.people) ? j.people : [])).catch(() => {}) }, [])

  const rows = useMemo(() => week?.ok ? weekRows(week.cards, week.days, extra) : [], [week, extra])
  const nameOf = (id: number) => roster.find(r => r.id === id)?.name || rows.find(r => r.personId === id)?.person || ''

  const send = async (a: Ask, confirm: boolean) => {
    if (!week) return
    const ids = idsAfterDrop(a.card.assigneeIds, a.fromPerson, a.toPerson)
    const before = week
    // Optimistic: the card shows on its new row/day at once; snaps back on a refusal.
    setWeek({ ...week, cards: week.cards.map(c => c.id === a.card.id ? { ...c, date: a.toDate, assigneeIds: ids, assignees: ids.map(nameOf) } : c) })
    setBusy(a.card.id); setPicked(null); setToast(null)
    try {
      const r = await fetch('/api/one-page/move', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taskId: a.card.id, assigneeIds: ids, ...(a.toDate !== a.card.date ? { date: a.toDate } : {}), confirm }) })
      const j = await r.json().catch(() => null)
      if (r.status === 409 && j?.needsConfirm) { setWeek(before); setToast({ text: `Check ${a.card.unit}: ${j.reason}`, confirm: a }); return }
      if (!r.ok || !j?.ok) { setWeek(before); setToast({ text: `Could not move ${a.card.unit}: ${j?.reason || j?.error || 'Breezeway did not answer'}`, error: true }); return }
      const who = ids.length ? ids.map(nameOf).filter(Boolean).join(', ') : 'To assign'
      const when = a.toDate !== a.card.date ? ' · ' + dayLabel(a.toDate).wd + ' ' + dayLabel(a.toDate).md : ''
      setToast({ text: `${a.card.unit} → ${who}${when} · sent to Breezeway`, undo: j.undo })
      load(from)
    } catch (e: any) {
      setWeek(before); setToast({ text: `Could not move ${a.card.unit}: ${String(e?.message || e).slice(0, 140)}`, error: true })
    } finally { setBusy(null) }
  }
  const undo = async (u: { taskId: string; date: string; assigneeIds: number[]; time?: string }) => {
    setToast(null); setBusy(u.taskId)
    try {
      const r = await fetch('/api/one-page/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...u, confirm: true }) })
      const j = await r.json().catch(() => null)
      setToast(r.ok && j?.ok ? { text: 'Undone' } : { text: 'Could not undo: ' + (j?.reason || j?.error || 'Breezeway did not answer'), error: true })
      load(from)
    } finally { setBusy(null) }
  }
  const drop = (personId: number | null, day: string) => (e: React.DragEvent) => {
    e.preventDefault(); setOver(null)
    try {
      const d = JSON.parse(e.dataTransfer.getData('application/json') || '{}')
      const card = week?.cards.find(c => c.id === d.id)
      if (!card) return
      const fromPerson = d.fromPerson ?? null
      if (fromPerson === personId && card.date === day) return
      send({ card, fromPerson, toPerson: personId, toDate: day }, false)
    } catch { /* not ours */ }
  }
  const canDropOn = (day: string) => !picked || !(isDepartureClean(picked.card) && picked.card.date !== day)

  if (!week) return <p className="text-[13px] text-slate-500">Loading the week…</p>
  if (!week.ok) return <p className="text-[13px] text-[#B42318]">{week.error || 'Could not load the week.'}</p>
  const today = week.today
  const addable = roster.filter(r => !rows.some(x => x.personId === r.id))

  return (
    <div className="relative">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-bold" style={{ color: NAVY }}>Week</h2>
        <div className="flex items-center rounded-lg border border-line bg-white">
          <button aria-label="Earlier" disabled={week.from <= today} onClick={() => setFrom(addDays(week.from, -7) < today ? today : addDays(week.from, -7))} className="h-8 px-2 text-slate-600 disabled:opacity-30"><ChevronLeft size={15} /></button>
          <span className="px-1 text-[12.5px] font-semibold text-ink">{dayLabel(week.days[0]).md} – {dayLabel(week.days[6]).md}</span>
          <button aria-label="Later" disabled={week.from >= addDays(today, 7)} onClick={() => setFrom(addDays(week.from, 7))} className="h-8 px-2 text-slate-600 disabled:opacity-30"><ChevronRight size={15} /></button>
        </div>
        {week.from !== today && <button onClick={() => setFrom(today)} className="text-[12.5px] font-semibold hover:underline" style={{ color: NAVY }}>This week</button>}
        <span className="text-[12px] text-[#6D7480]">Tap a card to edit it, or drag it to a person or a day.</span>
        {addable.length > 0 && (
          <select aria-label="Add a person row" value="" onChange={e => { const id = Number(e.target.value); const r = roster.find(x => x.id === id); if (r) setExtra(x => [...x, { id: r.id, name: r.name }]) }}
            className="ml-auto h-8 rounded-lg border border-line bg-white px-2 text-[12.5px] text-ink">
            <option value="">+ Add a person</option>
            {addable.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        )}
      </div>
      {picked && <div className="mb-2 rounded-lg px-3 py-1.5 text-[12.5px] text-white" style={{ background: NAVY }}>Moving {picked.card.unit}: tap “Move here” on a person and day. <button onClick={() => setPicked(null)} className="ml-2 underline">Cancel</button></div>}
      <div className="overflow-x-auto rounded-xl border border-line bg-white">
        <table className="w-full min-w-[900px] table-fixed border-collapse text-left">
          <thead>
            <tr>
              <th className="w-[150px] border-b border-line px-2 py-1.5 text-[11.5px] font-semibold text-[#6D7480]">Person</th>
              {week.days.map(d => (
                <th key={d} className={'border-b border-l border-line px-2 py-1.5 text-[11.5px] font-semibold ' + (d === today ? 'text-white' : 'text-[#6D7480]')} style={d === today ? { background: NAVY } : undefined}>
                  {dayLabel(d).wd} <span className="font-normal">{dayLabel(d).md}</span>
                </th>))}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.key} className="align-top">
                <td className={'border-b border-line px-2 py-2 text-[12.5px] font-semibold ' + (r.personId == null ? 'bg-[#FBF7F4] text-[#6D7480]' : 'text-ink')}>
                  {r.person}<div className="text-[11px] font-normal text-[#6D7480]">{r.count} {r.count === 1 ? 'task' : 'tasks'}{r.readOnly ? ' · change in Breezeway' : ''}</div>
                </td>
                {week.days.map(d => {
                  const key = r.key + '|' + d
                  return (
                    <td key={d} onDragOver={r.readOnly ? undefined : e => { e.preventDefault(); setOver(key) }} onDragLeave={() => setOver(o => (o === key ? null : o))} onDrop={r.readOnly ? undefined : drop(r.personId, d)}
                      className={'min-w-[110px] border-b border-l border-line p-1 ' + (over === key ? 'bg-[#F3EADB]' : d === today ? 'bg-[#FBF7F4]' : '')}>
                      <div className="flex flex-col gap-1">
                        {r.byDay[d].map(c => {
                          const isPicked = picked?.card.id === c.id && picked.fromPerson === r.personId
                          const movable = !c.done && busy !== c.id && !r.readOnly
                          const tag = tagOf(c)
                          return (
                            <div key={c.id + r.key} draggable={movable}
                              onDragStart={e => { e.dataTransfer.setData('application/json', JSON.stringify({ id: c.id, fromPerson: r.personId })); e.dataTransfer.effectAllowed = 'move' }}
                              onClick={() => setSheet(c)}
                              role="button" tabIndex={0} aria-pressed={isPicked}
                              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSheet(c) } }}
                              title={c.name}
                              className={'group rounded-lg border border-line bg-white px-1.5 py-1 text-left ' + (c.done ? 'opacity-50' : 'cursor-grab hover:shadow-sm') + (isPicked ? ' ring-2 ring-[#0A175F]' : '') + (busy === c.id ? ' animate-pulse' : '')}>
                              <div className="flex items-start gap-1">
                                {movable && <GripVertical size={12} className="mt-0.5 shrink-0 text-slate-300 group-hover:text-slate-500" aria-hidden />}
                                {c.done && <Check size={12} className="mt-0.5 shrink-0 text-[#1F6B45]" aria-label="Done" />}
                                <div className="min-w-0">
                                  <b className="block text-[12px] leading-tight text-[#0A175F] break-words">{c.unit}</b>
                                  {!isDepartureClean(c) && <span className="block truncate text-[10.5px] text-[#6D7480]">{c.name}</span>}
                                  <span className="mt-0.5 flex flex-wrap gap-1">
                                    {tag && <span className="rounded border border-[#6D7480]/40 px-1 text-[9.5px] font-bold uppercase tracking-wide text-[#6D7480]">{tag}</span>}
                                    {c.started && <span className="rounded bg-[#1F6B45]/10 px-1 text-[9.5px] font-bold text-[#1F6B45]">In progress</span>}
                                  </span>
                                </div>
                              </div>
                            </div>)
                        })}
                        {picked && !r.readOnly && canDropOn(d) && !(picked.fromPerson === r.personId && picked.card.date === d) && (
                          <button onClick={() => send({ card: picked.card, fromPerson: picked.fromPerson, toPerson: r.personId, toDate: d }, false)}
                            className="rounded-lg border border-dashed px-1 py-0.5 text-[11px] font-semibold" style={{ borderColor: NAVY, color: NAVY }}>Move here</button>)}
                      </div>
                    </td>)
                })}
              </tr>))}
          </tbody>
        </table>
      </div>
      {sheet && <TaskSheet task={sheet} roster={roster} onShift={[]} today={today} onClose={() => setSheet(null)}
        onSaved={(text, u) => { setSheet(null); setToast({ text, undo: u || undefined }); load(from) }} />}
      {toast && (
        <div role="status" className={'fixed bottom-4 left-1/2 z-50 flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-2.5 text-[13px] shadow-lg ' + (toast.error ? 'bg-white text-[#B42318] border border-[#B42318]/40' : 'text-white')} style={toast.error ? undefined : { background: NAVY }}>
          <span>{toast.text}</span>
          {toast.confirm && <button onClick={() => send(toast.confirm!, true)} className="rounded-md bg-white px-2 py-1 text-[12px] font-semibold" style={{ color: NAVY }}>Move anyway</button>}
          {toast.undo && <button onClick={() => undo(toast.undo!)} className="flex items-center gap-1 font-semibold underline"><Undo2 size={13} />Undo</button>}
          <button aria-label="Close" onClick={() => setToast(null)} className="opacity-80"><X size={14} /></button>
        </div>)}
    </div>
  )
}
