'use client'
// THE CREW PILL, IN THE TEAM PANEL (Lighthouse revamp PR 3, 2026-12-10). It sat in the page header ("Work is
// uneven 81%") two inches above the Team panel it was talking about. It now sits in that panel's header, and a
// click still opens the full capacity plan (CapacityPanel) across the board. The words and rules are the ones
// ScheduleHead had; only the place changed.
import { Users, ChevronDown } from 'lucide-react'
import { Pill, type Tone } from '@/components/lean'
import { useCachedFetch } from '@/lib/swr'

type Kpi = {
  peopleOnShift: number; workMinutes: number; travelMinutes: number; capacityMinutes: number
  utilisationPct: number; overloaded: number; unassignedCount: number
}

const hrs = (mins: number) => {
  const m = Math.max(0, Math.round(mins))
  const h = Math.floor(m / 60), r = m % 60
  return h ? h + 'h' + (r ? ' ' + r + 'm' : '') : r + 'm'
}

/** `date` is the day the board shows, `today` the ET day; `short` = cleaners under the labor guide (from the rail). */
export function ScheduleCrewPill({ date, today, short, open, onToggle }: { date: string; today: string; short: number; open: boolean; onToggle: () => void }) {
  // Today keeps the bare key, so it shares one cache entry with CapacityPanel's own read; another
  // day uses the same key the panel's pager does.
  const other = !!date && !!today && date !== today
  const dayWord = other ? new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : 'today'
  const { data } = useCachedFetch<{ ok?: boolean; kpi?: Kpi }>(!date ? null : other ? '/api/capacity?date=' + date : '/api/capacity', { ttl: 5 * 60_000 })
  const k = data && data.ok ? data.kpi : undefined
  // ONE VERDICT (2026-11-16): the rail owns "short", so the pill leads with it and people past a full day keep it
  // off green. The labor KPI is a guide, not an alarm (Jon, 2026-11-02): under it is amber, never red.
  const tone: Tone = !k ? 'slate' : k.utilisationPct > 100 ? 'rose' : short > 0 || k.utilisationPct >= 85 || k.overloaded > 0 ? 'amber' : 'emerald'
  // SAID ONCE (Jon, 2026-11-20): the pill says the one thing nothing else says, how full the day is by the clock.
  const words = !k ? 'Is the day doable?' : short > 0 ? 'Crew ' + k.utilisationPct + '% by the clock'
    : (k.utilisationPct > 100 ? 'Too much work' : k.utilisationPct >= 85 ? 'Nearly full' : k.overloaded > 0 ? 'Work is uneven' : 'Has room') + ' · ' + k.utilisationPct + '%'
  const extra = !k ? '' : (short > 0 ? short + (short === 1 ? ' cleaner' : ' cleaners') + ' under the labor guide. ' : '')
    + (k.unassignedCount > 0 ? k.unassignedCount + (k.unassignedCount === 1 ? ' clean has' : ' cleans have') + ' nobody on ' + (k.unassignedCount === 1 ? 'it. ' : 'them. ') : '')
    + (k.overloaded > 0 ? k.overloaded + (k.overloaded === 1 ? ' person is' : ' people are') + ' past a full day. ' : '')
  const title = (k
    ? (other ? dayWord : 'Today') + ', by the clock (cleaning time + travel vs. shift time, a different question from the KPI hours below): ' + hrs(k.workMinutes + k.travelMinutes) + ' of work on ' + k.peopleOnShift + ' '
      + (k.peopleOnShift === 1 ? 'person' : 'people') + ' ≈ ' + hrs(k.capacityMinutes) + ' capacity. ' + extra
    : 'Is the day doable? ')
    + (other ? 'The plan that opens starts on today; use its pager for ' + dayWord + '. ' : '')
    + (open ? 'Click to hide the capacity plan.' : 'Click for the capacity plan, other days and suggested moves.')
  return (
    <Pill tone={tone} title={title} onClick={onToggle}>
      <span className="inline-flex items-center gap-1">
        <Users size={12} />
        <span>{words}</span>
        <ChevronDown size={12} className={open ? 'rotate-180 transition-transform' : 'transition-transform'} />
      </span>
    </Pill>
  )
}
