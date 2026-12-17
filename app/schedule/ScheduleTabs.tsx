'use client'
// BOARD | CALENDAR (Jon, 2026-11-10: "calendar on scheduler / multi cal view on tab at top"). The board
// stays the default; ?view=calendar opens (and links straight to) the multi-calendar.
//
// ONE TAB ROW (Jon, 2026-11-20: "think a professional webapp, organized and easy to use"). There were two rows of
// tabs stacked — Board / Multi-calendar here, then Day board / GE Log / Weekly planner inside the board — so four
// destinations took two rows and "Board" appeared twice. This file now owns one strip of four and hands it to the
// board, which draws it on its first line beside the week-ahead button. Nothing was removed: ?view=calendar still
// opens the calendar, and ?tab=gelog / ?tab=weekly (the board's old deep links) still open their tabs.
import { useEffect, useState } from 'react'
import { ScheduleBoard } from '@/components/ScheduleBoard'
import { ScheduleMultiCal } from '@/components/ScheduleMultiCal'
import { ScheduleTaskTab } from '@/components/ScheduleTaskTab'
import { TaskLangPanel } from '@/components/TaskLangPanel'
import { PLAN_TABS, type PlanTab } from '@/lib/task-tabs-rules'

type View = 'board' | 'gelog' | 'planner' | 'calendar' | PlanTab
const TABS: { key: View; label: string; title: string }[] = [
  // DEPARTURES | INSPECTIONS | STRIPS | MAINTENANCE | OTHER (Jon, 2026-12-16: "Assign tasks other than departure cleans
  // in the scheduler without impacting its primary goal (departure cleans and KPIs) … click a tab to move to
  // Inspections … Same with stripping units, or any task we want"). Departures is the board, unchanged.
  { key: 'board', label: 'Departures', title: 'The day (or week) of departure cleans: assign, stage and push' },
  { key: 'inspections', label: 'Inspections', title: 'Unit checks and inspections: see them, and create them from a sentence' },
  { key: 'strips', label: 'Strips', title: 'Strip & walkthrough tasks, on checkout days' },
  { key: 'maintenance', label: 'Maintenance', title: 'Maintenance tasks' },
  { key: 'other', label: 'Other', title: 'Every other non-departure task' },
  // Second, beside Board, where it was before the rows were merged (Jon, 2026-11-20: "Multi calendar, where is that").
  { key: 'calendar', label: 'Multi-calendar', title: 'Every unit across the coming weeks: stays, blocks and gaps' },
  { key: 'gelog', label: 'GE Log', title: 'The same day read by person: every task under whoever holds it' },
  { key: 'planner', label: 'Weekly planner', title: 'The Homebase week and the staffing forecast' },
]

export function ScheduleTabs() {
  const [view, setView] = useState<View>('board')
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      const t = sp.get('tab')
      if (sp.get('view') === 'calendar') setView('calendar')
      else if (t === 'weekly' || t === 'planner') setView('planner')
      else if (t === 'gelog' || t === 'ge') setView('gelog')
      else if (t && PLAN_TABS.indexOf(t as PlanTab) >= 0) setView(t as PlanTab)
    } catch { /* board */ }
  }, [])
  const pick = (v: View) => {
    setView(v)
    try {
      const u = new URL(window.location.href)
      if (v === 'calendar') u.searchParams.set('view', 'calendar'); else u.searchParams.delete('view')
      if (v === 'gelog') u.searchParams.set('tab', 'gelog'); else if (v === 'planner') u.searchParams.set('tab', 'weekly'); else if (PLAN_TABS.indexOf(v as PlanTab) >= 0) u.searchParams.set('tab', v); else u.searchParams.delete('tab')
      window.history.replaceState(null, '', u.toString())
    } catch { /* fine */ }
  }
  // The same look as LeanTabs' strip (components/lean), without its wrapper row — the board places it.
  const strip = (
    <div className="lh-tabs-strip inline-flex rounded-xl border border-line overflow-hidden text-[12.5px] max-w-full overflow-x-auto">
      {TABS.map(t => (
        <button key={t.key} onClick={() => pick(t.key)} aria-pressed={view === t.key} title={t.title}
          className={`lh-tab px-2.5 sm:px-3 py-1.5 font-semibold border-l border-line first:border-l-0 whitespace-nowrap ${view === t.key ? 'lh-tab-on bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink'}`}>
          {t.label}
        </button>
      ))}
    </div>
  )
  // The departure board and the calendar stay exactly as they were (Jon, 2026-12-16: "without impacting its primary
  // goal (departure cleans and KPIs)"). Ask the scheduler (components/SchedulePrompt) lives on the task tabs instead.
  if (view === 'calendar') return <><div className="mb-3">{strip}</div><ScheduleMultiCal /></>
  if (PLAN_TABS.indexOf(view as PlanTab) >= 0) return <ScheduleTaskTab tab={view as PlanTab} tabs={strip} />
  // Who reads Spanish lives with the roster (Jon, 2026-12-17: "based on how they assign their team and roster").
  if (view === 'planner') return <><ScheduleBoard tab="planner" tabs={strip} /><TaskLangPanel /></>
  return <ScheduleBoard tab={view as 'board' | 'gelog' | 'planner'} tabs={strip} />
}
