'use client'
// THE TASK DATE PICKER WITH THE UNIT'S STAYS ON IT (Jon, 2026-12-16: "when we click to assign a date to a task,
// it shows the checkouts (from /calendar) so we know when we can book the next activity. This needs to be
// accurate and exact").
//
// THE LOOK is Breezeway's own task date picker (the screenshot Jon sent): a compact month grid; every stay a
// band across its nights, starting with a diagonal in the second half of its check-in day and ending with a
// diagonal in the first half of its checkout day, so a same-day turn shows both diagonals meeting; vacant
// days white; today outlined; the picked day a filled blue circle; a small dot under a day with a check-in or
// checkout. Colours (Jon, same day): guest stays light green, owner stays and owner/maintenance blocks red,
// open days white, with a legend under the grid.
//
// THE DATA is the multi-calendar's own (/api/schedule/occupancy → lib/multical-data loadMultiCal), and each
// day's state is the calendar's dayState (lib/occupancy-rules dayInfo), so the picker and /schedule?view=calendar
// cannot disagree. Hover a day for the guest's first name, channel and the check-in/checkout times; picking an
// occupied or owner-blocked day shows a warning under the field (it does not stop you).
import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, AlertTriangle } from 'lucide-react'
import { dayInfo, monthGrid, bandCss, clock12, shortDay, inspectionBlocked, INSPECTION_BLOCK_MSG, type DayInfo, type PickStay, type PickBlock } from '@/lib/occupancy-rules'

type Occ = { ok: boolean; today: string; stays: PickStay[]; blocks: PickBlock[]; unsure: string[]; onCalendar?: boolean; error?: string }
const CACHE = new Map<string, { at: number; p: Promise<Occ> }>()
function loadOcc(listingId: string, start: string): Promise<Occ> {
  const k = listingId + '|' + start
  const hit = CACHE.get(k)
  if (hit && Date.now() - hit.at < 60_000) return hit.p
  const p = fetch('/api/schedule/occupancy?listingId=' + encodeURIComponent(listingId) + '&start=' + start + '&days=42', { cache: 'no-store' })
    .then(r => r.json()).catch(() => ({ ok: false, error: 'Could not read the calendar' }))
  CACHE.set(k, { at: Date.now(), p })
  return p
}
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const addMonth = (m: string, n: number) => { const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7)) - 1 + n; const d = new Date(Date.UTC(y, mo, 1)); return d.toISOString().slice(0, 7) }
const chName = (s?: string | null) => { const x = String(s || '').toLowerCase(); return !x ? '' : /airbnb/.test(x) ? 'Airbnb' : /vrbo|homeaway/.test(x) ? 'Vrbo' : /booking/.test(x) ? 'Booking.com' : /expedia/.test(x) ? 'Expedia' : /owner/.test(x) ? 'Owner' : /direct|website|manual/.test(x) ? 'Direct' : String(s) }
const first = (g?: string) => String(g || 'Guest').split(/\s+/)[0]

/** The hover text for a day: who leaves, who arrives, who is in, what holds it. */
export function dayTitle(i: DayInfo): string {
  const lines = [shortDay(i.day) + ' — ' + ({ out: 'Checkout', turn: 'Same-day turn', in: 'Check-in', stay: 'Occupied', vacant: 'Vacant', blocked: 'Blocked' } as any)[i.state]]
  if (i.out) lines.push('Out: ' + (i.out.owner ? 'Owner stay' : first(i.out.guest)) + (chName(i.out.source) && !i.out.owner ? ' (' + chName(i.out.source) + ')' : '') + (i.out.coTime ? ' · checkout ' + clock12(i.out.coTime) : ''))
  if (i.arrive) lines.push('In: ' + (i.arrive.owner ? 'Owner stay' : first(i.arrive.guest)) + (chName(i.arrive.source) && !i.arrive.owner ? ' (' + chName(i.arrive.source) + ')' : '') + (i.arrive.ciTime ? ' · check-in ' + clock12(i.arrive.ciTime) : ''))
  if (i.inHouse && !i.out && !i.arrive) lines.push('In house: ' + (i.inHouse.owner ? 'Owner stay' : first(i.inHouse.guest)) + ' until ' + shortDay(i.inHouse.co) + (i.inHouse.coTime ? ' ' + clock12(i.inHouse.coTime) : ''))
  if (i.block) lines.push((i.block.kind === 'owner' ? 'Owner block' : 'Blocked') + ': ' + (i.block.label || ''))
  if (i.fit === 'best') lines.push('Good day for a task (' + i.why + ')')
  return lines.join('\n')
}

export function StayDatePicker({ listingId, value, onChange, min, className, label = 'Date', inspection = false }: {
  listingId: string | null | undefined
  value: string
  onChange: (d: string) => void
  min?: string
  className?: string
  label?: string
  /** An inspection: days with a guest or owner in the unit cannot be picked (Jon, 2026-12-16). */
  inspection?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState((value || todayET()).slice(0, 7))
  const [occ, setOcc] = useState<Occ | null>(null)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const lid = listingId && !String(listingId).startsWith('bz:') ? String(listingId) : ''
  const grid = useMemo(() => monthGrid(month), [month])
  useEffect(() => { if (value) setMonth(value.slice(0, 7)) }, [value])
  useEffect(() => {
    if (!lid) { setOcc(null); return }
    let dead = false
    setBusy(true)
    loadOcc(lid, grid[0]).then(o => { if (!dead) setOcc(o) }).finally(() => { if (!dead) setBusy(false) })
    return () => { dead = true }
  }, [lid, grid])
  useEffect(() => {
    if (!open) return
    const on = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', on); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', on); document.removeEventListener('keydown', key) }
  }, [open])
  const infos = useMemo(() => {
    const m: Record<string, DayInfo> = {}
    if (occ && occ.ok) for (const d of grid) m[d] = dayInfo(occ.stays, occ.blocks, d)
    return m
  }, [occ, grid])
  const today = (occ && occ.today) || todayET()
  // The picked day's info: from the loaded month when it is on it, else read for that month too.
  const [picked, setPicked] = useState<DayInfo | null>(null)
  useEffect(() => {
    if (!lid || !value) { setPicked(null); return }
    if (infos[value]) { setPicked(infos[value]); return }
    let dead = false
    loadOcc(lid, monthGrid(value.slice(0, 7))[0]).then(o => { if (!dead) setPicked(o && o.ok ? dayInfo(o.stays, o.blocks, value) : null) })
    return () => { dead = true }
  }, [lid, value, infos])
  const nice = value ? new Date(value + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'Pick a date'

  return (
    <div ref={box} className={'relative ' + (className || '')}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-label={label} aria-expanded={open}
        className="w-full flex items-center gap-1.5 rounded-xl border border-line px-2.5 py-2 text-[12.5px] bg-white text-left hover:border-ink/40">
        <CalendarDays size={13} className="text-muted shrink-0" />
        <span className="font-semibold text-ink">{nice}</span>
        {picked && <span className={'ml-auto text-[10.5px] font-semibold truncate ' + (picked.fit === 'warn' ? 'text-rose-700' : picked.fit === 'best' ? 'text-emerald-700' : 'text-amber-700')}>{picked.why}</span>}
        {busy && !picked && <Loader2 size={11} className="ml-auto animate-spin text-muted" />}
      </button>
      {inspection && picked && inspectionBlocked(picked) ? (
        <p className="mt-1 text-[11px] leading-snug flex gap-1 text-rose-700 font-semibold"><AlertTriangle size={11} className="shrink-0 mt-[2px]" />{inspectionBlocked(picked)}. Pick a checkout or vacant day.</p>
      ) : picked && picked.warn && (
        <p className={'mt-1 text-[11px] leading-snug flex gap-1 ' + (picked.fit === 'warn' ? 'text-rose-700' : 'text-amber-700')}><AlertTriangle size={11} className="shrink-0 mt-[2px]" />{picked.warn}</p>
      )}
      {open && (
        <div className="absolute z-[70] mt-1 right-0 w-[262px] rounded-xl border border-line bg-white shadow-xl p-2.5" role="dialog" aria-label="Pick a date">
          <div className="flex items-center mb-1.5">
            <p className="text-[13px] font-bold text-ink flex-1">{MONTHS[Number(month.slice(5, 7)) - 1]} {month.slice(0, 4)}</p>
            {busy && <Loader2 size={11} className="animate-spin text-muted mr-1" />}
            <button type="button" onClick={() => setMonth(m => addMonth(m, -1))} aria-label="Previous month" className="p-1 text-muted hover:text-ink"><ChevronLeft size={14} /></button>
            <button type="button" onClick={() => setMonth(m => addMonth(m, 1))} aria-label="Next month" className="p-1 text-muted hover:text-ink"><ChevronRight size={14} /></button>
          </div>
          <div className="grid grid-cols-7 text-center text-[10.5px] font-semibold text-muted mb-0.5">
            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => <span key={d}>{d}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-y-[3px]">
            {grid.map(d => {
              const i = infos[d]
              const other = d.slice(0, 7) !== month
              const sel = d === value
              const isToday = d === today
              const noInsp = inspection && i ? inspectionBlocked(i) : null
              const off = !!min && d < min
              const dot = i && (i.out || i.arrive)
              return (
                <button type="button" key={d} disabled={off} aria-disabled={off || !!noInsp} onClick={() => { if (noInsp) return; onChange(d); setOpen(false) }}
                  title={(i ? dayTitle(i) : shortDay(d)) + (noInsp ? '\n' + INSPECTION_BLOCK_MSG : '')}
                  className={'relative h-[30px] flex items-center justify-center disabled:opacity-30 ' + (noInsp ? 'cursor-not-allowed ' : '') + (other ? 'opacity-50' : '')}>
                  {/* the band, mid-height like Breezeway's */}
                  {i && (i.am || i.pm) && <span aria-hidden className="absolute inset-x-0 top-[5px] bottom-[5px]" style={{ background: bandCss(i.am, i.pm) }} />}
                  <span className={'relative z-[1] w-[24px] h-[24px] rounded-full flex items-center justify-center text-[11.5px] '
                    + (sel ? 'bg-[#4a9fe0] text-white font-bold' : isToday ? 'ring-2 ring-[#4a9fe0] text-ink font-semibold' : 'text-[#1f2933]')
                    + (!sel && i && i.fit === 'best' ? ' font-bold' : '')}>
                    {noInsp ? <s className="opacity-60">{Number(d.slice(8, 10))}</s> : Number(d.slice(8, 10))}
                  </span>
                  {dot && !sel && <span aria-hidden className="absolute z-[1] bottom-[3px] left-1/2 -translate-x-1/2 w-[3px] h-[3px] rounded-full bg-[#1f2933]" />}
                </button>
              )
            })}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-muted">
            <span className="inline-flex items-center gap-1"><i className="inline-block w-3 h-2 rounded-sm" style={{ background: '#bfe6c8' }} />guest stay</span>
            <span className="inline-flex items-center gap-1"><i className="inline-block w-3 h-2 rounded-sm" style={{ background: '#f3b4b4' }} />owner / block</span>
            <span className="inline-flex items-center gap-1"><i className="inline-block w-3 h-2 rounded-sm border border-line bg-white" />open</span>
            <span><b className="text-ink">bold</b> = checkout or vacant</span>
            <span>• = check-in/out</span>
            {inspection && <span className="text-rose-700"><s>12</s> = guest/owner in, no inspection</span>}
          </div>
          {!lid && <p className="mt-1.5 text-[10.5px] text-muted">Pick a unit to see its stays on the calendar.</p>}
          {occ && !occ.ok && <p className="mt-1.5 text-[10.5px] text-rose-700">{occ.error || 'Could not read the calendar'} — the dates are not checked.</p>}
          {occ && occ.ok && occ.unsure && occ.unsure.length > 0 && <p className="mt-1.5 text-[10.5px] text-amber-700">{occ.unsure.join(' · ')}</p>}
        </div>
      )}
    </div>
  )
}
