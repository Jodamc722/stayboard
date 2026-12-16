'use client'
// THE SCHEDULER'S TASK TABS — Inspections | Strips | Maintenance | Other (Jon, 2026-12-16: "Assign tasks other than
// departure cleans in the scheduler without impacting its primary goal (departure cleans and KPIs). Keep the same
// format, but in the daily scheduler have the ability to click a tab to move to Inspections: see all assigned
// inspections, use an AI prompt to create inspections for units, label them and assign to a team member, click Go →
// it drafts the plan → I click Yes → it auto-assigns and creates the inspections in the format we want. Same with
// stripping units, or any task we want.")
//
// THE SAME FORMAT AS THE DEPARTURE BOARD: the tab strip on the first line, the day with ‹ › and Today, Day/Week,
// the market, then the work grouped by building. Read from /api/schedule/tasks (the Breezeway mirror, classified by
// lib/task-tabs-rules — departure cleans never appear here and nothing here touches the board or its KPIs).
//
// THE PROMPT sits on this tab only (components/SchedulePrompt with the tab): Go → the plan → Yes → each task is
// created through /api/ops-today/add-task from the tab's template (Breezeway template id, name, department, priority
// — /api/schedule/task-templates), with the label typed in the prompt after the name. Inspections never land on a
// day a guest or owner is in the unit; strips land on checkout days.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Loader2, Plus, ExternalLink, Settings2 } from 'lucide-react'
import { SchedulePrompt } from '@/components/SchedulePrompt'
import { openAddTask } from '@/components/AddTaskSheet'
import { TAB_EXAMPLE, TAB_LABEL, TAB_NOUN, type PlanTab, type TabTask, type TabTemplate } from '@/lib/task-tabs-rules'

type Resp = { ok: boolean; tab: PlanTab; from: string; to: string; today: string; groups: { building: string; tasks: TabTask[] }[]; counts: { total: number; assigned: number; unassigned: number; done: number }; truncated?: boolean; error?: string }
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const plus = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const sunday = (d: string) => plus(d, -new Date(d + 'T12:00:00Z').getUTCDay())
const nice = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const MARKETS = ['All', 'Miami', 'Broward', 'North']

export function ScheduleTaskTab({ tab, tabs }: { tab: PlanTab; tabs: ReactNode }) {
  const [date, setDate] = useState(todayET())
  const [view, setView] = useState<'day' | 'week'>('day')
  const [market, setMarket] = useState('All')
  const [onlyOpen, setOnlyOpen] = useState(false)
  const [data, setData] = useState<Resp | null>(null)
  const [busy, setBusy] = useState(false)
  const [tpl, setTpl] = useState<TabTemplate | null>(null)
  const [editTpl, setEditTpl] = useState(false)
  const [draft, setDraft] = useState<TabTemplate | null>(null)
  const [tplErr, setTplErr] = useState('')

  const from = view === 'week' ? sunday(date) : date
  const to = view === 'week' ? plus(from, 6) : date
  const load = useCallback(async () => {
    setBusy(true)
    try {
      const r = await fetch(`/api/schedule/tasks?tab=${tab}&from=${from}&to=${to}&market=${encodeURIComponent(market)}`, { cache: 'no-store' })
      setData(await r.json())
    } catch { setData({ ok: false, error: 'Could not load the tasks' } as any) } finally { setBusy(false) }
  }, [tab, from, to, market])
  useEffect(() => { load() }, [load])
  useEffect(() => { const on = () => load(); window.addEventListener('task:added', on); return () => window.removeEventListener('task:added', on) }, [load])
  useEffect(() => {
    fetch('/api/schedule/task-templates', { cache: 'no-store' }).then(r => r.json()).then(j => { if (j && j.ok) setTpl(j.templates[tab] || null) }).catch(() => {})
  }, [tab])

  const saveTpl = async (t: TabTemplate | null) => {
    setTplErr('')
    const r = await fetch('/api/schedule/task-templates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tab, template: t }) })
    const j = await r.json().catch(() => null)
    if (!r.ok || !j || !j.ok) { setTplErr((j && (j.message || j.error)) || 'Could not save'); return }
    setTpl(j.templates[tab] || null); setEditTpl(false)
  }
  const step = (n: number) => setDate(d => plus(d, view === 'week' ? 7 * n : n))
  const today = data?.today || todayET()
  const groups = (data?.groups || []).map(g => ({ ...g, tasks: onlyOpen ? g.tasks.filter(t => !t.assignees.length && !t.done) : g.tasks })).filter(g => g.tasks.length)
  const c = data?.counts

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        {tabs}
        <div className="inline-flex items-center gap-1 border border-line rounded-xl bg-white p-1">
          <button aria-label="Previous" onClick={() => step(-1)} className="px-1.5 py-1 rounded-lg hover:bg-neutral-100"><ChevronLeft size={14} /></button>
          <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} className="text-[12px] font-semibold text-ink bg-transparent outline-none px-1" />
          <button aria-label="Next" onClick={() => step(1)} className="px-1.5 py-1 rounded-lg hover:bg-neutral-100"><ChevronRight size={14} /></button>
        </div>
        {date !== today && <button onClick={() => setDate(today)} className="text-[12px] font-semibold px-2.5 py-1.5 rounded-lg border border-line bg-white hover:bg-neutral-50">Today</button>}
        <div className="inline-flex rounded-xl border border-line overflow-hidden text-[12px]">
          {(['day', 'week'] as const).map(v => <button key={v} onClick={() => setView(v)} className={'px-2.5 py-1.5 font-semibold ' + (view === v ? 'bg-ink text-white' : 'bg-white text-muted hover:text-ink')}>{v === 'day' ? 'Day' : 'Week'}</button>)}
        </div>
        <select value={market} onChange={e => setMarket(e.target.value)} className="rounded-xl border border-line bg-white px-2 py-1.5 text-[12px] font-semibold">
          {MARKETS.map(m => <option key={m} value={m}>{m === 'All' ? 'All markets' : m}</option>)}
        </select>
        <label className="inline-flex items-center gap-1 text-[12px] text-muted"><input type="checkbox" checked={onlyOpen} onChange={e => setOnlyOpen(e.target.checked)} /> Unassigned only</label>
        {busy && <Loader2 size={13} className="animate-spin text-muted" />}
      </div>

      <div className="flex items-center gap-2 flex-wrap text-[12px]">
        <span className="font-bold text-ink">{TAB_LABEL[tab]} · {view === 'week' ? nice(from) + ' – ' + nice(to) : nice(from)}</span>
        {c && <>
          <span className="rounded-full bg-app px-2 py-0.5">{c.total} total</span>
          <span className="rounded-full bg-emerald-50 text-emerald-800 px-2 py-0.5">{c.assigned} assigned</span>
          <span className={'rounded-full px-2 py-0.5 ' + (c.unassigned ? 'bg-amber-50 text-amber-800' : 'bg-app')}>{c.unassigned} unassigned</span>
          <span className="rounded-full bg-app px-2 py-0.5">{c.done} done</span>
        </>}
        <span className="ml-auto inline-flex items-center gap-1.5 text-muted">
          {tpl ? <>Creates: <b className="text-ink">{tpl.title}</b> · {tpl.department}{tpl.templateId ? ' · template #' + tpl.templateId : ''}</> : tab === 'other' ? 'Creates: the kind of task you name' : 'No template'}
          <button onClick={() => { setDraft(tpl || { title: '', department: 'maintenance', priority: 'normal', templateId: null }); setEditTpl(e => !e) }} title="The format this tab creates" className="text-muted hover:text-ink"><Settings2 size={13} /></button>
          {tpl && <button onClick={() => openAddTask({ title: tpl.title, dept: tpl.department, date: from })} className="inline-flex items-center gap-0.5 rounded-lg border border-line bg-white px-2 py-1 font-semibold text-ink hover:bg-neutral-50"><Plus size={12} /> Add one</button>}
        </span>
      </div>
      {editTpl && draft && (
        <div className="rounded-xl border border-line bg-white p-2.5 flex flex-wrap items-center gap-2 text-[12px]">
          <span className="text-muted">Format for {TAB_LABEL[tab]}:</span>
          <input value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder="Task name" className="rounded-lg border border-line px-2 py-1 min-w-[240px]" />
          <select value={draft.department} onChange={e => setDraft({ ...draft, department: e.target.value as any })} className="rounded-lg border border-line px-1.5 py-1">
            {['inspection', 'housekeeping', 'maintenance', 'safety'].map(d => <option key={d} value={d}>{d}</option>)}
          </select>
          <select value={draft.priority} onChange={e => setDraft({ ...draft, priority: e.target.value as any })} className="rounded-lg border border-line px-1.5 py-1">
            {['normal', 'high', 'urgent', 'low'].map(d => <option key={d} value={d}>{d}</option>)}
          </select>
          <input value={draft.templateId ?? ''} onChange={e => setDraft({ ...draft, templateId: e.target.value ? Number(e.target.value) : null })} placeholder="Breezeway template id" className="rounded-lg border border-line px-2 py-1 w-[150px]" />
          <button onClick={() => saveTpl(draft)} className="rounded-lg bg-ink text-white px-2.5 py-1 font-bold">Save</button>
          <button onClick={() => saveTpl(null)} className="rounded-lg border border-line px-2.5 py-1 font-semibold text-muted">Reset to default</button>
          {tplErr && <span className="text-rose-700">{tplErr}</span>}
        </div>
      )}

      <SchedulePrompt key={tab} tab={tab} placeholder={'Ask for ' + TAB_NOUN[tab] + 's… e.g. ' + TAB_EXAMPLE[tab]} onCreated={load} />

      {data && !data.ok && <p className="text-[12.5px] text-rose-700">{data.error || 'Could not load the tasks.'}</p>}
      {data && data.ok && !groups.length && <p className="text-[12.5px] text-muted px-1">No {TAB_NOUN[tab]}s {view === 'week' ? 'this week' : 'on ' + nice(from)}{onlyOpen ? ' without a person' : ''}{market !== 'All' ? ' in ' + market : ''}.</p>}
      <div className="space-y-2.5">
        {groups.map(g => (
          <div key={g.building} className="rounded-2xl border border-line bg-white overflow-hidden">
            <div className="px-3 py-1.5 bg-app/60 border-b border-line flex items-center gap-2">
              <span className="text-[12.5px] font-bold text-ink">{g.building}</span>
              <span className="text-[11px] text-muted">{g.tasks.length} · {g.tasks.filter(t => !t.assignees.length).length} unassigned</span>
            </div>
            {g.tasks.map(t => (
              <div key={t.id} className={'flex items-center gap-2 px-3 py-1.5 border-b border-line last:border-0 text-[12.5px] ' + (t.done ? 'opacity-60' : '')}>
                {view === 'week' && <span className="w-[86px] shrink-0 text-[11.5px] text-muted">{t.date ? nice(t.date) : '—'}</span>}
                <span className="w-[160px] shrink-0 font-semibold text-ink truncate" title={t.unit}>{t.unit}</span>
                <span className="flex-1 min-w-0 truncate" title={t.name}>{t.name}</span>
                {t.assignees.length ? <span className="text-ink truncate max-w-[180px]">{t.assignees.join(', ')}</span> : <span className="rounded-full bg-amber-50 text-amber-800 px-2 py-0.5 text-[11px] font-semibold">Unassigned</span>}
                <span className="text-[11px] text-muted w-[70px] text-right">{t.done ? 'done' : String(t.status || '').replace(/_/g, ' ')}</span>
                <a href={'https://app.breezeway.io/task/' + encodeURIComponent(t.id)} target="_blank" rel="noreferrer" title="Open in Breezeway" className="text-muted hover:text-ink"><ExternalLink size={12} /></a>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
