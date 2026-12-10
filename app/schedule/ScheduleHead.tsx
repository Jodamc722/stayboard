'use client'
// THE SCHEDULER'S HEADER. Lighthouse revamp PR 3 (2026-12-10): one calm row. The title, when the board's
// data was built ("as of 9:41 AM", said by the board through 'lh:schedule-day'), and ONE Suggest button
// whose menu holds the two drafts that used to be two buttons: this day (the sandbox) and the week.
// The crew pill ("Work is uneven 81%") moved into the Team panel it describes (ScheduleCrewPill), and the
// capacity plan opens from there.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, CalendarRange, ChevronDown, Wand2 } from 'lucide-react'
import { LeanHead } from '@/components/lean'
import { ScheduleSuggester } from '@/components/ScheduleSuggester'
import { ScheduleWeekDraft } from '@/components/ScheduleWeekDraft'

const timeOf = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '' }

export function ScheduleHead() {
  const [asOf, setAsOf] = useState('')
  const [menu, setMenu] = useState(false)
  const [day, setDay] = useState<{ open: boolean; start?: string }>({ open: false })
  const [week, setWeek] = useState<{ open: boolean; start?: string }>({ open: false })
  const pushed = useRef(false)
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent).detail; if (d && typeof d.syncedAt === 'string') setAsOf(timeOf(d.syncedAt)) }
    window.addEventListener('lh:schedule-day', on)
    // Deep links kept: /schedule?suggest=YYYY-MM-DD opens the day sandbox, ?week=YYYY-MM-DD the week draft (Eve's links).
    try {
      const sp = new URLSearchParams(window.location.search)
      const s = sp.get('suggest'), w = sp.get('week')
      if (s && /^\d{4}-\d{2}-\d{2}$/.test(s)) setDay({ open: true, start: s })
      else if (w && /^\d{4}-\d{2}-\d{2}$/.test(w)) setWeek({ open: true, start: w })
    } catch { /* no window */ }
    return () => window.removeEventListener('lh:schedule-day', on)
  }, [])
  return (
    <>
      <LeanHead title="Schedule" icon={<CalendarRange size={18} className="text-brand-600" />}>
        {asOf && <span className="text-[12px] text-muted mr-1" title="When this copy of the schedule was built from the reservations and the Breezeway task mirror. Sync (in More) pulls both again.">as of {asOf}</span>}
        <div className="relative">
          <button onClick={() => setMenu(m => !m)} aria-expanded={menu} aria-haspopup="menu"
            className="lh-primary inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-ink text-white text-[12.5px] font-bold">
            <Wand2 size={14} /> Suggest <ChevronDown size={13} className={menu ? 'rotate-180 transition-transform' : 'transition-transform'} />
          </button>
          {menu && (<>
            <div className="fixed inset-0 z-20" onClick={() => setMenu(false)} />
            <div role="menu" className="absolute right-0 mt-1 z-30 min-w-[220px] rounded-xl border border-line bg-white shadow-lg p-1 flex flex-col">
              <button role="menuitem" onClick={() => { setMenu(false); setDay({ open: true }) }} className="text-left px-2.5 py-2 rounded-lg hover:bg-app">
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink"><Wand2 size={13} /> Plan the day</span>
                <span className="block text-[11px] text-muted">Who takes each clean, and why</span>
              </button>
              <button role="menuitem" onClick={() => { setMenu(false); setWeek({ open: true }) }} className="text-left px-2.5 py-2 rounded-lg hover:bg-app">
                <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink"><CalendarDays size={13} /> Plan the week</span>
                <span className="block text-[11px] text-muted">Who works each day; nothing saves until you do</span>
              </button>
            </div>
          </>)}
        </div>
      </LeanHead>
      {day.open && typeof document !== 'undefined' ? createPortal(
        <ScheduleSuggester initialDate={day.start} onClose={() => { setDay({ open: false }); if (pushed.current) window.location.reload() }} onPushed={() => { pushed.current = true }} />,
        document.body) : null}
      {week.open && typeof document !== 'undefined' ? createPortal(<ScheduleWeekDraft initialFrom={week.start} onClose={() => setWeek({ open: false })} />, document.body) : null}
    </>
  )
}
