'use client'
// THE GE LOG ON A MARKET DESK (Jon, 2026-12-23: "create GE log view for each market in ops preview. This can be the
// standard scheduler ... with sorting and add recommended activities too"). The same GeLog the Scheduler shows (its
// own sorting, search, by department / by person, Add task), locked to the desk's market, with the day's suggested
// work for that market above it (the same suggestion engine the classic Ops board uses; nothing is created until
// someone presses Add).
import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import GeLog from '@/components/GeLog'
import { SuggestionsProvider, SuggestionsBand } from '@/components/SuggestionsBand'

const todayEt = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

/** `staged` (the /ops Schedule tab, Jon 12-29): assignee changes stage and go out on the desk's Push; departures lead
 *  each person. Without it (the /plan desk) assignments save straight to Breezeway, as before. */
export function DeskGeLog({ market, staged, onStaged }: { market: 'All' | 'Miami' | 'Broward' | 'North'; staged?: boolean; onStaged?: () => void }) {
  const [date, setDate] = useState(todayEt())
  const [roster, setRoster] = useState<{ id: number; name: string; departments: string[] }[]>([])
  const [tick, setTick] = useState(0)
  useEffect(() => {
    fetch('/api/breezeway/people', { cache: 'no-store' }).then(r => r.json()).then(j => {
      const ppl = (j && Array.isArray(j.people) ? j.people : []) as any[]
      setRoster(ppl.map(x => ({ id: Number(x.id), name: String(x.name || ''), departments: Array.isArray(x.departments) ? x.departments.map(String) : [] })).filter(x => x.id && x.name))
    }).catch(() => {})
  }, [])
  const step = (n: number) => { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() + n); setDate(d.toISOString().slice(0, 10)) }
  const label = market === 'North' ? 'Palm Beach' : market === 'All' ? 'All markets' : market
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[13px] font-semibold text-ink">GE Log · {label}</span>
        <div className="inline-flex items-center gap-1 border border-line rounded-xl bg-white p-1">
          <button aria-label="Previous day" onClick={() => step(-1)} className="px-1.5 py-1 rounded-lg hover:bg-neutral-100"><ChevronLeft size={14} /></button>
          <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} className="text-[12px] font-semibold text-ink bg-transparent outline-none px-1" />
          <button aria-label="Next day" onClick={() => step(1)} className="px-1.5 py-1 rounded-lg hover:bg-neutral-100"><ChevronRight size={14} /></button>
        </div>
        {date !== todayEt() && <button onClick={() => setDate(todayEt())} className="text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white hover:bg-neutral-50">Today</button>}
        <a href="/schedule?tab=gelog" target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-[11.5px] px-2 py-1.5 rounded-lg border border-line bg-white text-muted hover:text-ink"><ExternalLink size={12} /> Full GE Log</a>
        <span className="text-[11px] text-muted">{staged ? 'Assignments stage here and go out when you press Push. Renames, day moves and Add from suggestions go straight to Breezeway.' : 'Assignments here go straight to Breezeway.'}</span>
      </div>
      {/* RECOMMENDED ACTIVITIES: the day's suggested preventive / upkeep work in this market. */}
      <SuggestionsProvider date={date} roster={roster} onAdded={() => setTick(t => t + 1)}>
        <SuggestionsBand market={market === 'All' ? 'all' : market} />
      </SuggestionsProvider>
      <div className="overflow-x-auto"><GeLog key={date + ':' + tick} date={date} lockMarket={market} staged={staged} onStaged={onStaged} departuresFirst={staged} unassignedByProperty={staged} /></div>
    </div>
  )
}
