'use client'
// SUGGEST THE WEEK — who should work each day, drafted (Jon, 2026-11-30).
//
// "There should be a draft of the schedule based on the checkouts and the typical patterns of arrivals
// and departures, based on historical data. It should also make suggestions on who should work based on
// their historical working schedule. Use different data points like Breezeway, Homebase, and Slack."
//
// One pop-up on the Scheduler, next to Suggest a schedule. Per market: each day's cleans (on the books,
// and what usually still books), the people the labor KPI asks for and how many usually work that
// weekday; under it everyone on the team with the days the draft puts them on. A solid day is a day
// they usually work; a dashed one is not; a dot under a day is a shift Homebase has already published;
// a red mark is a day they said was off in Slack. Tap a day to switch it. Tapping also shows WHY — the
// evidence from each source for that person and weekday. Nothing changes until "Save to the roster",
// which writes the Working / OFF marks to the Week plan roster (/api/schedule/week-draft). Homebase is
// never written: shifts are published in Homebase.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, X, Loader2, Check, AlertTriangle, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import { useModal } from '@/components/Modal'

type Cell = 'W' | 'W?' | 'OFF'
type Day = { date: string; day: string; market: string; booked: number; cleans: number; sameDay: number; need: number; usuallyOn: number | null; drafted: number; short: number; names: string[]; homebase: number | null }
type Person = {
  name: string; role: string; market: string | null; days: number; buildings: string[]; cleansPerDay: number | null; usual: string[]
  cells: Record<string, Cell>; why: Record<string, string>; published: Record<string, string>
  saidOff: { date: string; quote: string; channel: string; by: string }[]
}
type Draft = { ok: boolean; error?: string; from: string; to: string; basis: string; sources: { breezeway: string; homebase: string; slack: string }; days: Day[]; people: Person[]; notes: string[] }

const MARKETS = ['Miami', 'Broward', 'North'] as const
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const shift = (ymd: string, n: number) => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const dowOf = (ymd: string) => new Date(ymd + 'T12:00:00Z').getUTCDay()
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8))}`
const short = (n: string) => { const p = String(n || '').trim().split(/\s+/); return p[0] + (p[1] ? ' ' + p[1][0] + '.' : '') }
function comingSunday(): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  return shift(today, (7 - dowOf(today)) % 7)
}

export function ScheduleWeekDraftButton() {
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState<string | undefined>(undefined)
  // /schedule?week=2026-12-06 opens the draft on that week (the link Eve's week draft gives).
  useEffect(() => {
    try { const d = new URLSearchParams(window.location.search).get('week'); if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) { setStart(d); setOpen(true) } } catch { /* no window */ }
  }, [])
  return (
    <>
      <button onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-line bg-white text-ink text-[12.5px] font-bold hover:border-ink/40">
        <CalendarDays size={14} /> <span><span className="hidden sm:inline">Suggest the </span>week</span>
      </button>
      {open && typeof document !== 'undefined' ? createPortal(<ScheduleWeekDraft initialFrom={start} onClose={() => setOpen(false)} />, document.body) : null}
    </>
  )
}

export function ScheduleWeekDraft({ onClose, initialFrom }: { onClose: () => void; initialFrom?: string }) {
  const [from, setFrom] = useState(initialFrom || comingSunday())
  const [data, setData] = useState<Draft | null>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [market, setMarket] = useState<typeof MARKETS[number]>('Broward')
  const [cells, setCells] = useState<Record<string, Record<string, Cell>>>({})
  const [picked, setPicked] = useState<{ name: string; date: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<{ ok: boolean; text: string } | null>(null)
  const { panelProps } = useModal(onClose, { closeOnEscape: !busy })

  const load = useCallback(async (wk: string) => {
    setLoading(true); setErr(''); setSaved(null); setPicked(null)
    try {
      const r: Draft = await fetch('/api/schedule/week-draft?from=' + wk, { cache: 'no-store' }).then(x => x.json())
      if (!r?.ok) { setErr(r?.error || 'Could not draft the week.'); setData(null) }
      else { setData(r); const c: Record<string, Record<string, Cell>> = {}; for (const p of r.people) c[p.name] = { ...p.cells }; setCells(c) }
    } catch (e: any) { setErr(String(e?.message || e)) }
    setLoading(false)
  }, [])
  useEffect(() => { load(from) }, [from, load])

  const dates = useMemo(() => Array.from({ length: 7 }, (_, i) => shift(data?.from || from, i)), [data, from])
  const people = useMemo(() => (data?.people || []).filter(p => p.market === market), [data, market])
  const cleaners = people.filter(p => p.role === 'cleaner')
  const others = people.filter(p => p.role !== 'cleaner')
  const dayOf = (d: string) => (data?.days || []).find(x => x.date === d && x.market === market)
  const onCount = (d: string) => cleaners.filter(p => (cells[p.name]?.[d] || 'OFF') !== 'OFF').length
  const daysOn = (name: string) => dates.filter(d => (cells[name]?.[d] || 'OFF') !== 'OFF').length
  const changed = useMemo(() => (data?.people || []).some(p => dates.some(d => (cells[p.name]?.[d] || 'OFF') !== (p.cells[d] || 'OFF'))), [data, cells, dates])

  const toggle = (p: Person, d: string) => {
    setPicked({ name: p.name, date: d }); setSaved(null)
    setCells(c => {
      const now = c[p.name]?.[d] || 'OFF'
      // Back on restores what the draft said (a usual day, or not); otherwise it is the person's own call.
      const back: Cell = p.cells[d] && p.cells[d] !== 'OFF' ? p.cells[d] : (p.usual.includes(DOW[dowOf(d)]) ? 'W' : 'W?')
      return { ...c, [p.name]: { ...(c[p.name] || {}), [d]: now === 'OFF' ? back : 'OFF' } }
    })
  }
  const reset = () => { if (!data) return; const c: Record<string, Record<string, Cell>> = {}; for (const p of data.people) c[p.name] = { ...p.cells }; setCells(c); setSaved(null) }
  const save = async () => {
    if (!data) return
    setBusy(true); setSaved(null)
    try {
      const rows = data.people.map(p => ({ name: p.name, market: p.market, cells: cells[p.name] || p.cells }))
      const r = await fetch('/api/schedule/week-draft', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: data.from, rows }) }).then(x => x.json())
      if (!r?.ok) setSaved({ ok: false, text: r?.error || 'Could not save the week.' })
      else setSaved({ ok: !(r.skipped || []).length, text: `${(r.markets || []).length ? `Saved to the Week plan roster for ${(r.markets || []).join(' and ')}.` : ''}${(r.skipped || []).length ? ` Not saved: ${(r.skipped || []).join('; ')}.` : ''} Homebase shifts are still published in Homebase.`.trim() })
    } catch (e: any) { setSaved({ ok: false, text: String(e?.message || e) }) }
    setBusy(false)
  }

  const pickedPerson = picked ? (data?.people || []).find(p => p.name === picked.name) : null
  const cellBtn = (p: Person, d: string) => {
    const v = cells[p.name]?.[d] || 'OFF'
    const pub = p.published[d]
    const off = p.saidOff.some(s => s.date === d)
    const sel = picked && picked.name === p.name && picked.date === d
    const base = 'relative w-full h-8 rounded-lg text-[12px] font-bold tabular-nums border '
    const look = v === 'W' ? 'bg-ink text-white border-ink' : v === 'W?' ? 'bg-white text-ink border-dashed border-ink/60' : 'bg-white text-faint border-line'
    return (
      <button onClick={() => toggle(p, d)} disabled={busy} title={p.why[d] || ''} className={base + look + (sel ? ' ring-2 ring-brand-300' : '')}>
        {v === 'OFF' ? '·' : v === 'W?' ? 'On?' : 'On'}
        {pub ? <span className="absolute left-1 top-1 w-1.5 h-1.5 rounded-full bg-emerald-500" aria-label="Homebase shift published" /> : null}
        {off ? <span className="absolute right-1 top-1 w-1.5 h-1.5 rounded-full bg-rose-500" aria-label="Said off in Slack" /> : null}
      </button>
    )
  }
  const row = (p: Person) => (
    <tr key={p.name} className="border-t border-line">
      <td className="py-1.5 pr-2 align-top min-w-[150px]">
        <p className="text-[12.5px] font-bold text-ink leading-tight">{short(p.name)} <span className={'font-semibold tabular-nums ' + (daysOn(p.name) > 5 ? 'text-amber-700' : 'text-muted')}>{daysOn(p.name)}d</span></p>
        <p className="text-[11px] text-muted leading-tight">{p.usual.length ? p.usual.join(' ') : 'days vary'}{p.buildings.length ? ' · ' + p.buildings.join(', ') : ''}</p>
      </td>
      {dates.map(d => <td key={d} className="p-0.5 align-top min-w-[58px]">{cellBtn(p, d)}</td>)}
    </tr>
  )

  return (
    <>
      <div className="fixed inset-0 z-40 bg-ink/40 backdrop-blur-[1px]" onClick={busy ? undefined : onClose} />
      <div {...panelProps} aria-label="Suggest the week"
        className="fixed z-50 inset-x-0 bottom-0 sm:inset-0 sm:m-auto w-full sm:max-w-[1080px] sm:h-fit sm:max-h-[92vh] max-h-[94vh]
                   rounded-t-2xl sm:rounded-2xl border border-line bg-white shadow-2xl flex flex-col overflow-hidden outline-none">
        <div className="px-4 py-3 border-b border-line flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[14px] font-bold text-ink inline-flex items-center gap-1.5"><CalendarDays size={14} className="text-brand-500" /> Suggest the week</p>
            <p className="text-[12px] text-muted mt-0.5">A draft of who works each day. Tap a day to switch someone on or off. Nothing changes until you save it to the roster.</p>
          </div>
          <div className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-ink">
            <button onClick={() => setFrom(f => shift(f, -7))} disabled={busy || loading} title="The week before" className="p-1.5 rounded-lg border border-line hover:border-ink/40 disabled:opacity-40"><ChevronLeft size={14} /></button>
            <span className="tabular-nums px-1 whitespace-nowrap">{md(dates[0])} – {md(dates[6])}</span>
            <button onClick={() => setFrom(f => shift(f, 7))} disabled={busy || loading} title="The week after" className="p-1.5 rounded-lg border border-line hover:border-ink/40 disabled:opacity-40"><ChevronRight size={14} /></button>
          </div>
          <button onClick={onClose} disabled={busy} title="Close" className="text-muted hover:text-ink disabled:opacity-40 mt-1"><X size={16} /></button>
        </div>

        {loading ? (
          <div className="p-8 text-[13px] text-muted inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Reading the checkouts, Breezeway, Homebase and Slack…</div>
        ) : err || !data ? (
          <div className="p-6 text-[13px] text-rose-700">{err || 'Could not draft the week.'}</div>
        ) : (
          <>
            <div className="px-4 py-2 border-b border-line bg-app/60 flex items-center gap-2 flex-wrap text-[12px]">
              <div className="inline-flex rounded-lg border border-line overflow-hidden">
                {MARKETS.map(m => <button key={m} onClick={() => { setMarket(m); setPicked(null) }} className={'px-3 h-7 font-semibold ' + (market === m ? 'bg-ink text-white' : 'bg-white text-muted')}>{m}</button>)}
              </div>
              <span className="text-muted">Breezeway: {data.sources.breezeway} · Homebase: {data.sources.homebase} · Slack: {data.sources.slack}</span>
            </div>

            <div className="flex-1 overflow-auto px-4 py-2">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="text-left align-bottom pb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">Cleaners</th>
                    {dates.map(d => {
                      const x = dayOf(d), on = onCount(d)
                      const under = !!x && on < x.need
                      return (
                        <th key={d} className="px-0.5 pb-1.5 align-bottom text-center font-normal">
                          <a href={'/schedule?suggest=' + d} title="Draft this day: who takes which unit, in order" className="block rounded-lg border border-line bg-app/60 px-1 py-1 hover:border-ink/40">
                            <span className="block text-[12px] font-bold text-ink">{DOW[dowOf(d)]} {Number(d.slice(8))}</span>
                            <span className="block text-[11px] text-muted tabular-nums" title={x ? `${x.booked} checkouts on the books; ${x.cleans} expected with what usually still books${x.sameDay ? `; ${x.sameDay} same-day turns` : ''}` : ''}>{x ? x.cleans : 0} cleans</span>
                            <span className={'block text-[11px] tabular-nums font-semibold ' + (under ? 'text-amber-700' : 'text-emerald-700')} title={x ? `The labor KPI asks for ${x.need}. On a usual ${DOW[dowOf(d)]} ${x.usuallyOn ?? '?'} people clean.${x.homebase != null ? ` Homebase has ${x.homebase} published.` : ''}` : ''}>{on} on · need {x ? x.need : 0}</span>
                            <span className="block text-[10.5px] text-faint tabular-nums">usually {x?.usuallyOn ?? '–'}</span>
                          </a>
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody>
                  {cleaners.map(row)}
                  {others.length ? <tr><td colSpan={8} className="pt-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-muted">Supervisors and maintenance · their own usual days, not counted against the cleans</td></tr> : null}
                  {others.map(row)}
                  {!people.length ? <tr><td colSpan={8} className="py-6 text-[13px] text-muted">Nobody on the {market} team finished work in the last twelve weeks.</td></tr> : null}
                </tbody>
              </table>

              <p className="text-[11.5px] text-muted mt-2 flex items-center gap-3 flex-wrap">
                <span><span className="inline-block align-middle w-6 h-4 rounded bg-ink mr-1" /> a day they usually work</span>
                <span><span className="inline-block align-middle w-6 h-4 rounded border border-dashed border-ink/60 mr-1" /> not their usual day</span>
                <span><span className="inline-block align-middle w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1" /> Homebase shift published</span>
                <span><span className="inline-block align-middle w-1.5 h-1.5 rounded-full bg-rose-500 mr-1" /> said off in Slack</span>
                <span>Tap a day's heading to draft that day.</span>
              </p>

              {picked && pickedPerson ? (
                <div className="mt-2 rounded-xl border border-line bg-app/60 px-3 py-2 text-[12px]">
                  <p className="font-bold text-ink">{pickedPerson.name} · {DOW[dowOf(picked.date)]} {md(picked.date)}</p>
                  <p className="text-muted mt-0.5">{pickedPerson.why[picked.date] || 'No history for this weekday.'}</p>
                  {pickedPerson.saidOff.length ? <p className="text-muted mt-0.5">Days off said in Slack lately: {pickedPerson.saidOff.map(s => `${DOW[dowOf(s.date)]} ${md(s.date)}`).join(', ')}.</p> : null}
                </div>
              ) : null}

              {data.notes.length ? (
                <ul className="mt-2 text-[12px] text-muted list-disc pl-4 space-y-0.5">
                  {data.notes.filter(n => !/short —/.test(n) && !/^Not their usual day/.test(n) && (n.indexOf(market) >= 0 || !MARKETS.some(m => n.startsWith(m + ':')))).slice(0, 6).map((n, i) => <li key={i}>{n}</li>)}
                </ul>
              ) : null}
            </div>

            <div className="px-4 py-2.5 border-t border-line flex items-center gap-2 flex-wrap">
              {saved ? (
                <p className={'text-[12px] font-semibold flex-1 min-w-[220px] ' + (saved.ok ? 'text-emerald-700' : 'text-amber-800')}>
                  {saved.ok ? <Check size={13} className="inline -mt-0.5 mr-1" /> : <AlertTriangle size={13} className="inline -mt-0.5 mr-1" />}{saved.text}
                </p>
              ) : <p className="text-[12px] text-muted flex-1 min-w-[220px]">{changed ? 'Changed from the suggestion.' : 'This is the suggestion as drafted.'} Saving marks each day Working or OFF on the Week plan roster for both markets.</p>}
              {changed ? <button onClick={reset} disabled={busy} className="text-[12.5px] font-semibold px-3 h-9 rounded-xl border border-line inline-flex items-center gap-1.5 whitespace-nowrap"><RotateCcw size={13} /> Undo changes</button> : null}
              <button onClick={onClose} disabled={busy} className="text-[12.5px] font-semibold px-3 h-9 rounded-xl border border-line">Close</button>
              <button onClick={save} disabled={busy} className="text-[12.5px] font-bold px-3 h-9 rounded-xl bg-ink text-white disabled:bg-line disabled:text-faint inline-flex items-center gap-1.5 whitespace-nowrap">
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Save to the roster
              </button>
            </div>
          </>
        )}
      </div>
    </>
  )
}
