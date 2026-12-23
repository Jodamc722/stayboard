'use client'
// TASK SHEET (one-page desk, piece 3b; Jon 12-17 6:41 PM on his phone: "tapping a card opens the report, I need to
// edit from the card"). Tapping a task card on the desk Board or Schedule opens this: a bottom sheet on a phone, a
// drawer on desktop. People (on shift first, up to 3), day and time, the status line, "Open in Breezeway", and the
// report only as a small secondary link. Every save goes through /api/one-page/move (task guard first), except the
// first person on an unassigned departure clean, which goes through the scheduler's push (door code and notes).
import { useMemo, useState } from 'react'
import { Check, ExternalLink, X } from 'lucide-react'
import { isDepartureClean, hhmm } from '@/lib/one-page-move-rules'
import type { RosterPerson } from '@/lib/dispatch-rules'

const NAVY = '#0A175F'
export type SheetTask = { id: string; unit: string; name: string; kind: string; date: string; time?: string | null; done: boolean; started: boolean
  listingId?: string | null; assigneeIds: number[]; assignees: string[]; reportUrl?: string | null; note?: string }
export type SheetUndo = { taskId: string; date: string; assigneeIds: number[]; time?: string }

/** `remove` (the /ops preview only): an extra row of remove actions under Save (Unassign, Cancel task). Others pass nothing. */
export function TaskSheet(p: { task: SheetTask; roster: RosterPerson[]; onShift: string[]; today: string; onClose: () => void; onSaved: (text: string, undo: SheetUndo | null) => void; remove?: React.ReactNode }) {
  const t = p.task
  const [ids, setIds] = useState<number[]>(t.assigneeIds)
  const [date, setDate] = useState(t.date)
  const [time, setTime] = useState(hhmm(t.time))
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; confirm?: boolean; error?: boolean } | null>(null)
  const idsKnown = t.assigneeIds.length === t.assignees.length
  const dayLocked = t.done || t.started || isDepartureClean(t)
  const onShift = useMemo(() => new Set(p.onShift.map(n => n.toLowerCase())), [p.onShift])
  const people = useMemo(() => {
    const ql = q.trim().toLowerCase()
    return p.roster.filter(r => !ql || r.name.toLowerCase().includes(ql))
      .sort((a, b) => Number(ids.includes(b.id)) - Number(ids.includes(a.id)) || Number(onShift.has(b.name.toLowerCase())) - Number(onShift.has(a.name.toLowerCase())) || a.name.localeCompare(b.name))
      .slice(0, 40)
  }, [p.roster, q, ids, onShift])
  const toggle = (id: number) => setIds(cur => cur.includes(id) ? cur.filter(x => x !== id) : cur.length >= 3 ? cur : [...cur, id])
  const changed = date !== t.date || time !== hhmm(t.time) || ids.length !== t.assigneeIds.length || ids.some(x => !t.assigneeIds.includes(x))
  const status = t.done ? 'Done' : t.started ? 'In progress' : 'Not started'
  // ROW NOTE (team feedback via Jon 12-21: "add a note in the schedule"): same NOTE the Scheduler writes onto the
  // Breezeway task (/api/schedule/note, schedule edit), shown on the Today row. Saved straight away, not staged.
  const [note, setNote] = useState('')
  const [noteNow, setNoteNow] = useState(t.note || '')
  const [noteBusy, setNoteBusy] = useState(false)
  const addNote = async () => {
    const n = note.trim(); if (!n) return
    setNoteBusy(true); setMsg(null)
    try {
      const r = await fetch('/api/schedule/note', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: t.id, note: n }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) { setMsg({ text: String(j?.error || 'Could not add the note'), error: true }); return }
      setNoteNow(n); setNote('')
    } finally { setNoteBusy(false) }
  }
  const nameOf = (id: number) => p.roster.find(r => r.id === id)?.name || ''

  const save = async (confirm: boolean) => {
    setBusy(true); setMsg(null)
    try {
      // RETHINK PIECE 2 (Jon 12-18, one save model): every change is staged; Push on the desk sends it to Breezeway.
      const r = await fetch('/api/one-page/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: t.id, assigneeIds: ids, ...(date !== t.date ? { date } : {}), ...(time && time !== hhmm(t.time) ? { time } : {}), confirm }) })
      const j = await r.json().catch(() => null)
      if (r.status === 409 && j?.needsConfirm) { setMsg({ text: 'Check: ' + j.reason, confirm: true }); return }
      const err = !r.ok || !j || j.ok === false ? (j?.reason || j?.error || 'Could not save the change') : null
      if (err) { setMsg({ text: String(err), error: true }); return }
      const who = ids.length ? ids.map(nameOf).filter(Boolean).join(', ') : 'To assign'
      p.onSaved(j.staged === false ? `${t.unit} is back as Breezeway has it` : `${t.unit} → ${who} · staged, Push to send`, j.undo || null)
    } catch (e: any) { setMsg({ text: String(e?.message || e).slice(0, 140), error: true }) }
    finally { setBusy(false) }
  }

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={'Task ' + t.unit}>
      <button aria-label="Close" onClick={p.onClose} className="absolute inset-0 bg-[#0A175F]/30" />
      <div className="absolute inset-x-0 bottom-0 max-h-[88vh] overflow-y-auto rounded-t-2xl bg-white shadow-xl md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-[420px] md:rounded-none md:rounded-l-2xl">
        <div className="sticky top-0 flex items-start gap-2 border-b border-line bg-white px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-[16px] font-bold leading-tight" style={{ color: NAVY }}>{t.unit}</div>
            <div className="truncate text-[12.5px] text-[#6D7480]">{t.name}</div>
            <div className="mt-1 text-[12px] text-ink"><b>{status}</b> · {t.assignees.length ? t.assignees.join(', ') : 'nobody yet'}</div>
          </div>
          <button aria-label="Close" onClick={p.onClose} className="rounded-lg p-1 text-[#6D7480] hover:text-ink"><X size={18} /></button>
        </div>

        <div className="space-y-4 px-4 py-3">
          <section>
            <h3 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-[#6D7480]">People <span className="normal-case tracking-normal">(up to 3)</span></h3>
            {!idsKnown || t.done ? <p className="text-[12.5px] text-[#6D7480]">{t.done ? 'Done tasks keep their people.' : 'Change the people in Breezeway for this one.'}</p> : (<>
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a person" className="mb-1.5 h-9 w-full rounded-lg border border-line px-2 text-[13px]" />
              <div className="max-h-[220px] overflow-y-auto rounded-lg border border-line">
                {people.map(r => {
                  const on = ids.includes(r.id), shift = onShift.has(r.name.toLowerCase())
                  return (
                    <button key={r.id} onClick={() => toggle(r.id)} aria-pressed={on} disabled={!on && ids.length >= 3}
                      className={'flex w-full items-center gap-2 border-b border-line/60 px-2.5 py-2 text-left text-[13px] last:border-b-0 disabled:opacity-40 ' + (on ? 'bg-[#F3EADB]' : 'hover:bg-[#FBF7F4]')}>
                      <span className={'grid h-4 w-4 place-items-center rounded border ' + (on ? 'border-[#0A175F] bg-[#0A175F] text-white' : 'border-slate-300')}>{on && <Check size={11} />}</span>
                      <span className="flex-1 text-ink">{r.name}</span>
                      {shift && <span className="text-[11px] font-semibold" style={{ color: NAVY }}>on shift</span>}
                    </button>)
                })}
              </div>
            </>)}
          </section>

          <section className="grid grid-cols-2 gap-2">
            <label className="text-[12px] font-semibold text-[#6D7480]">Day
              <input type="date" value={date} min={p.today} disabled={dayLocked} onChange={e => setDate(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line px-2 text-[13px] text-ink disabled:bg-[#FBF7F4]" />
            </label>
            <label className="text-[12px] font-semibold text-[#6D7480]">Time
              <input type="time" value={time} disabled={t.done} onChange={e => setTime(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-line px-2 text-[13px] text-ink disabled:bg-[#FBF7F4]" />
            </label>
            {dayLocked && !t.done && <p className="col-span-2 text-[11.5px] text-[#6D7480]">{isDepartureClean(t) ? 'A departure clean stays on its checkout day.' : 'It has started, so it stays on its day.'}</p>}
          </section>

          <section>
            <h3 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-[#6D7480]">Note</h3>
            {noteNow ? <p className="mb-1.5 rounded-lg bg-[#F3EADB] px-2.5 py-1.5 text-[12.5px] text-ink">{noteNow}</p> : null}
            <div className="flex gap-2">
              <input value={note} onChange={e => setNote(e.target.value.slice(0, 300))} onKeyDown={e => { if (e.key === 'Enter') addNote() }} placeholder="e.g. Unit already clean, task removed" className="h-9 min-w-0 flex-1 rounded-lg border border-line px-2 text-[13px]" />
              <button disabled={!note.trim() || noteBusy} onClick={addNote} className="h-9 shrink-0 rounded-lg border px-3 text-[12.5px] font-semibold disabled:opacity-40" style={{ borderColor: NAVY, color: NAVY }}>{noteBusy ? 'Adding…' : 'Add note'}</button>
            </div>
            <p className="mt-1 text-[11px] text-[#6D7480]">Goes on the Breezeway task now, so the cleaner sees it too. No door codes.</p>
          </section>

          {msg && <div className={'rounded-lg px-3 py-2 text-[12.5px] ' + (msg.error ? 'border border-[#B42318]/40 text-[#B42318]' : 'bg-[#F3EADB] text-ink')}>{msg.text}
            {msg.confirm && <button onClick={() => save(true)} className="ml-2 font-semibold underline" style={{ color: NAVY }}>Save anyway</button>}</div>}

          <div className="flex items-center gap-2">
            <button disabled={!changed || busy || t.done} onClick={() => save(false)} className="h-10 flex-1 rounded-lg text-[13.5px] font-semibold text-white disabled:opacity-40" style={{ background: NAVY }}>{busy ? 'Saving…' : 'Save'}</button>
            <a href={'https://app.breezeway.io/task/' + encodeURIComponent(t.id)} target="_blank" rel="noreferrer" className="inline-flex h-10 items-center gap-1 rounded-lg border px-3 text-[13px] font-semibold" style={{ borderColor: NAVY, color: NAVY }}>Open in Breezeway <ExternalLink size={13} /></a>
          </div>
          {p.remove ? <div className="border-t border-line pt-3">{p.remove}</div> : null}
          {/* Breezeway report pages are public and HK/inspection ones can carry door-code answers (Vic 12-17): maintenance only. */}
          {t.reportUrl && t.kind === 'maintenance' && <a href={t.reportUrl} target="_blank" rel="noreferrer" className="block text-[12px] text-[#6D7480] underline">Report</a>}
        </div>
      </div>
    </div>
  )
}
