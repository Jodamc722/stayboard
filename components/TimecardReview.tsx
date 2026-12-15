'use client'
// THE DAILY TIME CARD REVIEW PAGE (lib/timecard-review). One row per person per day: punches, hours, schedule, KPI hours,
// Breezeway tasks and flags. The manager fixes a card in Homebase ("Open Homebase"), then marks the row reviewed here.
// Open days first, oldest first; reviewed days of the last week below. A flagged row needs a short note to approve.
import { useEffect, useMemo, useState } from 'react'
import { Loader2, Check, CheckCircle2, ExternalLink, RotateCcw, RefreshCw } from 'lucide-react'
import { FLAG_LABEL, dayLabel, timeET, hm, wasLine, alertText, type TcFlag, type TcPlace, type TcWas, type TcAlert } from '@/lib/timecard-review-rules'

type Row = { day: string; key: string; name: string; place: TcPlace; firstIn: string | null; lastOut: string | null; open: boolean; cards: number; hours: number; scheduledH: number
  kpiH: number | null; cleans: number; tasks: number; flags: TcFlag[]; status: 'open' | 'approved'; reviewedBy?: string | null; reviewedAt?: string | null; note?: string | null; canApprove: boolean
  schedFromPunch?: boolean; hbApproved?: boolean; was?: TcWas | null; editedAt?: string | null; alerts?: TcAlert[]; hbLink: string }
type Data = { ok: boolean; admin: boolean; market: string | null; place: TcPlace | null; on: boolean; test: boolean; rows: Row[]; error?: string }
const PLACES: { key: TcPlace | ''; label: string }[] = [{ key: '', label: 'All' }, { key: 'Broward', label: 'Broward' }, { key: 'Miami', label: 'Miami' }, { key: 'Unplaced', label: 'Market not set' }]
const h1 = hm

export function TimecardReview() {
  const [place, setPlace] = useState<TcPlace | ''>(() => (typeof window === 'undefined' ? '' : ((new URLSearchParams(window.location.search).get('place') || '') as TcPlace | '')))
  const [d, setD] = useState<Data | null>(null)
  const [onlyOpen, setOnlyOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const load = () => fetch('/api/timecards' + (place ? '?place=' + place : ''), { cache: 'no-store' }).then(r => r.json()).then(setD).catch(() => setD({ ok: false, error: 'Could not load.' } as Data))
  useEffect(() => { load() }, [place]) // eslint-disable-line react-hooks/exhaustive-deps
  // RE-READ ON OPEN (Jon 12-15): the open days (up to 3) are read from Homebase again in the background, so a card fixed
  // there shows "Edited in Homebase: was …". The server reads a day at most once per 10 minutes for this.
  const [autoDone, setAutoDone] = useState(false)
  useEffect(() => {
    if (autoDone || !d?.ok) return
    setAutoDone(true)
    const open = Array.from(new Set(d.rows.filter(r => r.status === 'open').map(r => r.day))).sort().slice(-3)
    if (!open.length) return
    ;(async () => {
      let any = false
      for (const day of open) {
        const r = await fetch('/api/timecards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'refresh', day, auto: true }) }).then(x => x.json()).catch(() => null)
        if (r?.ok && !r.skipped) any = true
      }
      if (any) load()
    })()
  }, [d]) // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (body: any, tag: string) => {
    setBusy(tag); setErr('')
    const r = await fetch('/api/timecards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
    if (!r.ok) setErr(r.error || 'Could not save.')
    await load(); setBusy('')
  }
  const days = useMemo(() => {
    const rows = (d?.rows || []).filter(r => !onlyOpen || r.status === 'open')
    const ds = Array.from(new Set(rows.map(r => r.day)))
    const openDay = (x: string) => rows.some(r => r.day === x && r.status === 'open')
    // open days oldest first, then reviewed days newest first
    ds.sort((a, b) => Number(openDay(b)) - Number(openDay(a)) || (openDay(a) ? a.localeCompare(b) : b.localeCompare(a)))
    return ds.map(day => ({ day, rows: rows.filter(r => r.day === day).sort((a, b) => Number(a.status === 'approved') - Number(b.status === 'approved') || b.flags.length - a.flags.length || a.name.localeCompare(b.name)) }))
  }, [d, onlyOpen])
  const openCount = (d?.rows || []).filter(r => r.status === 'open').length

  return (
    <div className="max-w-[1200px] mx-auto">
      <header className="pb-5 mb-5 border-b border-line">
        <p className="text-[11px] uppercase tracking-[0.24em] text-muted font-semibold">Team</p>
        <h1 className="font-serif text-[40px] leading-tight text-ink">Time card review</h1>
        <p className="text-[14px] text-muted max-w-[720px]">Each person's day from Homebase, next to their schedule and KPI hours. Fix a card in Homebase (Edit in Homebase), press Refresh from Homebase to see the change here, then mark it reviewed. Days not reviewed come back in the next morning's email.</p>
        {d?.ok && d.admin && (!d.on || d.test) ? <p className="mt-2 text-[12.5px] text-amber-800">{!d.on ? 'Off: no daily snapshot or email yet.' : 'Test mode: the morning email goes to Jon only.'}</p> : null}
      </header>
      {d && !d.ok ? <p className="text-[13px] text-red-700">{d.error}</p> : null}
      {err ? <p className="mb-3 text-[13px] text-red-700">{err}</p> : null}
      <div className="flex flex-wrap items-center gap-2 mb-4">
        {d?.admin ? PLACES.map(p => <button key={p.key} type="button" onClick={() => setPlace(p.key)} className={'rounded-full border px-3 py-1 text-[12.5px] ' + (place === p.key ? 'bg-ink text-white border-ink font-semibold' : 'bg-white text-ink border-line')}>{p.label}</button>) : d?.market ? <span className="text-[13px] font-semibold text-ink">{d.market}</span> : null}
        <label className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] text-muted"><input type="checkbox" checked={onlyOpen} onChange={e => setOnlyOpen(e.target.checked)} /> Hide reviewed{d ? ` (${openCount} to review)` : ''}</label>
      </div>
      {!d ? <p className="py-10 text-center text-muted"><Loader2 size={15} className="inline animate-spin" /></p> : d.ok && !days.length ? <p className="rounded-2xl border border-line bg-white p-5 text-[13px] text-muted">{onlyOpen ? 'Nothing to review. Every day is done.' : 'No time cards yet.'}</p> : null}
      {days.map(({ day, rows }) => {
        const cleanOpen = rows.filter(r => r.status === 'open' && !r.flags.length && r.canApprove)
        const places = Array.from(new Set(cleanOpen.map(r => r.place)))
        return (
          <section key={day} className="mb-5 rounded-2xl border border-line bg-white">
            <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-line">
              <h2 className="text-[16px] font-semibold text-ink mr-auto">{dayLabel(day)} <span className="text-[13px] font-normal text-muted">· {rows.filter(r => r.status === 'open').length} to review</span></h2>
              <button type="button" disabled={!!busy} onClick={() => act({ action: 'refresh', day }, 'rf' + day)} title="Read this day from Homebase again, after fixing a card there" className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-semibold text-ink hover:border-ink/40 disabled:opacity-50">{busy === 'rf' + day ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Refresh from Homebase</button>
              {places.map(p => <button key={p} type="button" disabled={!!busy} onClick={() => act({ action: 'approve_clean', day, place: p }, 'all' + day + p)} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-semibold text-ink hover:border-ink/40 disabled:opacity-50">{busy === 'all' + day + p ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Approve all that look right{places.length > 1 ? ` (${p})` : ''} · {cleanOpen.filter(r => r.place === p).length}</button>)}
            </div>
            <div className="overflow-x-auto"><table className="w-full min-w-[980px] text-[13px]">
              <thead><tr className="text-left text-[10.5px] uppercase tracking-[0.14em] text-muted border-b border-line"><th className="py-2 pl-4 pr-3 font-semibold">Person</th><th className="pr-3 font-semibold">In</th><th className="pr-3 font-semibold">Out</th><th className="pr-3 font-semibold">Hours</th><th className="pr-3 font-semibold">Sched.</th><th className="pr-3 font-semibold">KPI</th><th className="pr-3 font-semibold">Tasks</th><th className="pr-3 font-semibold">Flags</th><th className="pr-4 font-semibold text-right">Review</th></tr></thead>
              <tbody>{rows.map(r => {
                const id = day + r.key, overKpi = r.kpiH != null && r.kpiH > 0 ? r.hours - r.kpiH : null
                return (
                  <tr key={r.key} className={'border-b border-line last:border-0 align-top ' + (r.status === 'approved' ? 'bg-emerald-50/40' : '')}>
                    <td className="py-2.5 pl-4 pr-3">{r.status === 'approved' ? <CheckCircle2 size={14} className="inline mr-1 -mt-0.5 text-emerald-600" aria-label="Reviewed" /> : null}<span className="font-semibold text-ink">{r.name}</span>{r.hbApproved ? <span className="block text-[11px] text-emerald-700">Approved in Homebase</span> : null}{place === '' && d?.admin ? <span className="block text-[11.5px] text-muted">{r.place === 'Unplaced' ? 'Market not set' : r.place}</span> : null}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{timeET(r.firstIn) || '–'}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">{r.open ? <span className="text-red-700 font-semibold">Missing</span> : timeET(r.lastOut) || '–'}</td>
                    <td className="py-2.5 pr-3 tabular-nums font-semibold">{h1(r.hours)}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{r.scheduledH ? h1(r.scheduledH) : r.schedFromPunch ? <span className="text-muted" title="Homebase's shift is the punch itself, not a schedule">no shift</span> : '–'}</td>
                    <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap">{h1(r.kpiH)}{overKpi != null ? <span className={'block text-[11.5px] ' + (overKpi >= 0.5 ? 'text-red-700' : 'text-muted')}>{overKpi >= 0 ? '+' : '−'}{h1(Math.abs(overKpi))} · {r.cleans} clean{r.cleans === 1 ? '' : 's'}</span> : null}</td>
                    <td className="py-2.5 pr-3 tabular-nums">{r.tasks}</td>
                    <td className="py-2.5 pr-3 max-w-[260px]">{r.flags.length ? <ul className="space-y-0.5">{r.flags.map(f => <li key={f} className="text-[12.5px] text-red-700">{FLAG_LABEL[f]}</li>)}</ul> : <span className="text-[12.5px] text-emerald-700">Looks right</span>}
                      {(r.alerts || []).map((a, i) => <span key={i} className="block text-[12px] text-amber-800">{alertText(a)}</span>)}
                      {r.was ? <span className="block text-[12px] text-muted">{wasLine(r.was)}</span> : null}</td>
                    <td className="py-2.5 pr-4">
                      {r.status === 'approved' ? (
                        <div className="text-right text-[12px] text-muted"><span className="inline-flex items-center gap-1 font-semibold text-emerald-700"><Check size={13} /> Reviewed</span>{r.reviewedBy ? ' by ' + r.reviewedBy.split('@')[0] : ''}{r.reviewedAt ? <span className="block">{dayLabel(new Date(r.reviewedAt).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }))}, {timeET(r.reviewedAt)}</span> : null}{r.note ? <span className="block text-ink/80">{r.note}</span> : null}{r.canApprove ? <button type="button" onClick={() => act({ action: 'reopen', day, key: r.key }, 'r' + id)} className="mt-1 inline-flex items-center gap-1 text-[12px] font-semibold text-ink"><RotateCcw size={12} /> Reopen</button> : null}</div>
                      ) : r.canApprove ? (
                        <div className="flex flex-col items-end gap-1.5">
                          {r.flags.length ? <input value={notes[id] ?? r.note ?? ''} onChange={e => setNotes({ ...notes, [id]: e.target.value })} placeholder="What you fixed, or why it's right" className="w-[220px] rounded-lg border border-line px-2 py-1 text-[12.5px]" /> : null}
                          <div className="flex items-center gap-1.5">
                            <a href={r.hbLink} target="_blank" rel="noreferrer" title="Fix the punch in Homebase, then Refresh from Homebase" className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-[12px] font-semibold text-ink hover:border-ink/40">Edit in Homebase <ExternalLink size={11} /></a>
                            <button type="button" disabled={!!busy || (!!r.flags.length && !(notes[id] ?? r.note ?? '').trim())} onClick={() => act({ action: 'approve', day, key: r.key, note: notes[id] ?? r.note ?? '' }, 'a' + id)} className="inline-flex items-center gap-1 rounded-lg bg-ink px-2.5 py-1 text-[12px] font-semibold text-white disabled:opacity-40">{busy === 'a' + id ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />} Reviewed</button>
                          </div>
                        </div>
                      ) : <span className="block text-right text-[12px] text-muted">Jon reviews this one</span>}
                    </td>
                  </tr>
                )
              })}</tbody>
            </table></div>
          </section>
        )
      })}
    </div>
  )
}
