'use client'
// BOARD | CALENDAR (Jon, 2026-11-10: "calendar on scheduler / multi cal view on tab at top"). The board
// stays the default; ?view=calendar opens (and links straight to) the multi-calendar.
//
// ONE TAB ROW (Jon, 2026-11-20: "think a professional webapp, organized and easy to use"). There were two rows of
// tabs stacked — Board / Multi-calendar here, then Day board / GE Log / Weekly planner inside the board — so four
// destinations took two rows and "Board" appeared twice. This file now owns one strip of four and hands it to the
// board, which draws it on its first line beside the week-ahead button. Nothing was removed: ?view=calendar still
// opens the calendar, and ?tab=gelog / ?tab=weekly (the board's old deep links) still open their tabs.
import { useEffect, useState, type ReactNode } from 'react'
import { ScheduleBoard } from '@/components/ScheduleBoard'
import { ScheduleMultiCal } from '@/components/ScheduleMultiCal'
import { ScheduleTaskTab } from '@/components/ScheduleTaskTab'
import { TaskLangPanel } from '@/components/TaskLangPanel'
import { PLAN_TABS, type PlanTab } from '@/lib/task-tabs-rules'
import GeLog from '@/components/GeLog'
import { GeLogWindow } from '@/components/GeLogWindow'
import { PanelTopOpen } from 'lucide-react'
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'

type View = 'board' | 'gelog' | 'split' | 'planner' | 'calendar' | PlanTab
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
  // SPLIT (Jon, 2026-12-23: "a split option where the team can select GE log and the Schedule tab and be able to see
  // both / open in a new tab as well"). Departures on the left, the GE Log on the right; stacked on a narrow screen.
  { key: 'split', label: 'Split', title: 'Departures and the GE Log side by side' },
  { key: 'planner', label: 'Weekly planner', title: 'The Homebase week and the staffing forecast' },
]

export function ScheduleTabs() {
  const [view, setView] = useState<View>('board')
  const [win, setWin] = useState(false)
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search)
      const t = sp.get('tab')
      if (sp.get('view') === 'calendar') setView('calendar')
      else if (t === 'weekly' || t === 'planner') setView('planner')
      else if (t === 'gelog' || t === 'ge') setView('gelog')
      else if (t === 'split') setView('split')
      else if (t && PLAN_TABS.indexOf(t as PlanTab) >= 0) setView(t as PlanTab)
    } catch { /* board */ }
  }, [])
  const pick = (v: View) => {
    setView(v)
    try {
      const u = new URL(window.location.href)
      if (v === 'calendar') u.searchParams.set('view', 'calendar'); else u.searchParams.delete('view')
      if (v === 'gelog') u.searchParams.set('tab', 'gelog'); else if (v === 'split') u.searchParams.set('tab', 'split'); else if (v === 'planner') u.searchParams.set('tab', 'weekly'); else if (PLAN_TABS.indexOf(v as PlanTab) >= 0) u.searchParams.set('tab', v); else u.searchParams.delete('tab')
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
  // OPEN IN A NEW TAB: the current view's own link, so a second window can hold the GE Log while this one holds the board.
  const hrefOf = (v: View) => v === 'calendar' ? '/schedule?view=calendar' : v === 'board' ? '/schedule' : v === 'planner' ? '/schedule?tab=weekly' : '/schedule?tab=' + v
  const newTab = (
    <span className="inline-flex items-center gap-1 ml-1 text-[11.5px]">
      <a href={hrefOf(view)} target="_blank" rel="noopener" title="Open this view in a new tab" className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-line bg-white text-muted hover:text-ink"><ExternalLink size={12} /> New tab</a>
      {view !== 'gelog' && <a href="/schedule?tab=gelog" target="_blank" rel="noopener" title="Open the GE Log in a new tab" className="px-2 py-1.5 rounded-lg border border-line bg-white text-muted hover:text-ink">GE Log ↗</a>}
      {view !== 'gelog' && <button onClick={() => setWin(w => !w)} aria-pressed={win} title="A GE Log window you can move and resize over the Scheduler" className={'inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border ' + (win ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-line bg-white text-muted hover:text-ink')}><PanelTopOpen size={12} /> GE Log window</button>}
    </span>
  )
  const bar = <span className="inline-flex items-center flex-wrap gap-1">{strip}{newTab}{win && view !== 'gelog' ? <GeLogWindow onClose={() => setWin(false)} /> : null}</span>
  // SPLIT, EASIER TO READ (Jon, 2026-12-23: "audit the split view, should be easier to view / maybe split is condensed").
  // Two full pages side by side squeezed both into half-width columns that each scrolled with the page, so neither
  // could be read whole. Now: a layout pick (Side by side · Stacked · Board wider · GE Log wider), each pane scrolls
  // inside its own frame at screen height so both stay in view, and the pick is remembered on this browser.
  if (view === 'split') return <SplitView bar={bar} />
  // The departure board and the calendar stay exactly as they were (Jon, 2026-12-16: "without impacting its primary
  // goal (departure cleans and KPIs)"). Ask the scheduler (components/SchedulePrompt) lives on the task tabs instead.
  if (view === 'calendar') return <><div className="mb-3">{bar}</div><ScheduleMultiCal /></>
  if (PLAN_TABS.indexOf(view as PlanTab) >= 0) return <ScheduleTaskTab tab={view as PlanTab} tabs={bar} />
  // Who reads Spanish lives with the roster (Jon, 2026-12-17: "based on how they assign their team and roster").
  if (view === 'planner') return <><ScheduleBoard tab="planner" tabs={bar} /><TaskLangPanel /></>
  return <ScheduleBoard tab={view as 'board' | 'gelog' | 'planner'} tabs={bar} />
}

/** The GE Log's half of the split: its own day picker, starting on today (ET). */
function SplitGeLog() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const [date, setDate] = useState(today)
  const step = (n: number) => { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() + n); setDate(d.toISOString().slice(0, 10)) }
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[13px] font-semibold text-ink">GE Log</span>
        <div className="inline-flex items-center gap-1 border border-line rounded-xl bg-white p-1">
          <button aria-label="Previous day" onClick={() => step(-1)} className="px-1.5 py-1 rounded-lg hover:bg-neutral-100"><ChevronLeft size={14} /></button>
          <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} className="text-[12px] font-semibold text-ink bg-transparent outline-none px-1" />
          <button aria-label="Next day" onClick={() => step(1)} className="px-1.5 py-1 rounded-lg hover:bg-neutral-100"><ChevronRight size={14} /></button>
        </div>
        {date !== today && <button onClick={() => setDate(today)} className="text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white hover:bg-neutral-50">Today</button>}
        <a href={'/schedule?tab=gelog'} target="_blank" rel="noopener" className="text-[11.5px] px-2 py-1.5 rounded-lg border border-line bg-white text-muted hover:text-ink">Open full ↗</a>
      </div>
      <div className="overflow-x-auto"><GeLog date={date} /></div>
    </div>
  )
}

type SplitLayout = 'side' | 'stack' | 'board' | 'gelog'
const SPLIT_LAYOUTS: { key: SplitLayout; label: string }[] = [
  { key: 'side', label: 'Side by side' }, { key: 'board', label: 'Board wider' }, { key: 'gelog', label: 'GE Log wider' }, { key: 'stack', label: 'Stacked' },
]
function SplitView({ bar }: { bar: ReactNode }) {
  const [layout, setLayoutRaw] = useState<SplitLayout>('side')
  useEffect(() => {
    try {
      const v = localStorage.getItem('schedule.split') as SplitLayout | null
      if (v && SPLIT_LAYOUTS.some(x => x.key === v)) setLayoutRaw(v)
      else if (window.innerWidth < 1280) setLayoutRaw('stack')
    } catch { /* default */ }
  }, [])
  const setLayout = (v: SplitLayout) => { setLayoutRaw(v); try { localStorage.setItem('schedule.split', v) } catch { /* fine */ } }
  const cols = layout === 'side' ? 'lg:grid-cols-2' : layout === 'board' ? 'lg:grid-cols-[3fr_2fr]' : layout === 'gelog' ? 'lg:grid-cols-[2fr_3fr]' : ''
  const framed = layout !== 'stack'
  const pane = 'min-w-0 rounded-xl border border-line bg-white/60 p-2 ' + (framed ? 'lg:h-[calc(100vh-150px)] lg:overflow-auto' : '')
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">Layout</span>
        <div className="inline-flex rounded-lg border border-line bg-white p-0.5 text-[12px] font-semibold" role="group" aria-label="Split layout">
          {SPLIT_LAYOUTS.map(x => <button key={x.key} onClick={() => setLayout(x.key)} aria-pressed={layout === x.key} className={'px-2.5 py-1 rounded-md ' + (layout === x.key ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100')}>{x.label}</button>)}
        </div>
        <span className="hidden lg:inline text-[11px] text-muted">{framed ? 'Each side scrolls on its own.' : 'Board on top, GE Log below.'}</span>
      </div>
      <div className={'grid gap-3 items-start ' + cols}>
        <div className={pane}><ScheduleBoard tab="board" tabs={bar} /></div>
        <div className={pane}><SplitGeLog /></div>
      </div>
    </div>
  )
}
