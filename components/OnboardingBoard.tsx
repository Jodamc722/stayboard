'use client'
// THE ONBOARDING BOARD (Jon, 2026-12-30): every home being set up, every step, and the tasks, on one page.
//   · Board: one row per home, one cell per step. Tap a cell or a home to open its panel: what Lighthouse reads, a
//     mark for each step, and that home's tasks.
//   · Tasks: every open task by due date, with a "whose" filter, to tick off.
// Reads /api/owner-onboarding/board and /api/owner-notes (the tasks are the same ones the to-dos page shows).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, CheckSquare, ExternalLink, Loader2, Minus, Plus, RefreshCw, Square, X } from 'lucide-react'
import { B_STEPS, DUE_TITLES, day, dueGroup, progress, taskRow, type BCell, type BRow, type BState, type BStepKey, type BTask, type DueGroup } from '@/lib/onboard-board-rules'

const inp = 'rounded-lg border border-line bg-white px-2.5 py-2 text-[16px] sm:text-[13px] text-ink focus:outline-none focus:ring-2 focus:ring-brand-200'
const btn = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-lg border border-line bg-white px-3 py-1.5 text-[12.5px] font-semibold whitespace-nowrap text-ink hover:bg-slate-50 disabled:opacity-50'
const btnP = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-lg bg-ink px-3 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-50'
const WORD: Record<BState, string> = { done: 'Done', doing: 'In progress', issue: 'Problem', todo: 'To do', na: 'Not needed' }
const TINT: Record<BState, string> = { done: 'bg-emerald-50 text-emerald-700', doing: 'bg-amber-50 text-amber-700', issue: 'bg-rose-50 text-rose-700', todo: 'bg-white text-muted border border-dashed border-line', na: 'text-muted/60' }
// First names only: this repository is public.
const PEOPLE = ['Bernadette', 'Jon', 'Guillermo', 'Yoslenis', 'Ryan', 'Bethany']
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const who = (by: string) => { const n = by.split('@')[0].split(/[._]/)[0]; return n.charAt(0).toUpperCase() + n.slice(1) }

async function api(url: string, method = 'GET', body?: unknown) {
  const r = await fetch(url, { method, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok || j.ok === false) throw new Error(j.error && j.error !== 'forbidden' ? j.error : j.message || 'Something went wrong (' + r.status + ')')
  return j
}
function Icon({ s, size = 13 }: { s: BState; size?: number }) {
  if (s === 'done') return <Check size={size} strokeWidth={2.6} aria-hidden />
  if (s === 'issue') return <AlertTriangle size={size} aria-hidden />
  if (s === 'doing') return <span aria-hidden className="inline-block h-2 w-2 rounded-full bg-current" />
  if (s === 'na') return <Minus size={size} aria-hidden />
  return null
}
function Pill({ c, label, onClick }: { c: BCell; label: string; onClick: () => void }) {
  const says = label + ': ' + WORD[c.state] + '. ' + c.detail + (c.mark ? ' Marked by ' + who(c.mark.by) + '.' : '')
  return (
    <button type="button" onClick={onClick} title={says} aria-label={says}
      className={'inline-flex h-7 min-w-[34px] align-middle items-center justify-center gap-1 rounded-md px-1.5 text-[11.5px] font-semibold tabular-nums whitespace-nowrap hover:ring-2 hover:ring-brand-200 ' + TINT[c.state]}>
      <Icon s={c.state} />{c.value && c.state !== 'na' ? c.value : null}
    </button>
  )
}

export function OnboardingBoard() {
  const [rows, setRows] = useState<BRow[] | null>(null)
  const [synced, setSynced] = useState('')
  const [tasks, setTasks] = useState<BTask[]>([])
  const [err, setErr] = useState('')
  const [taskErr, setTaskErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<'board' | 'tasks'>('board')
  const [open, setOpen] = useState<{ key: string; step?: BStepKey } | null>(null)
  const [adding, setAdding] = useState(false)
  const [whose, setWhose] = useState('')
  const today = todayET()

  const load = useCallback(async () => {
    setBusy(true); setErr(''); setTaskErr('')
    const [a, b] = await Promise.allSettled([api('/api/owner-onboarding/board'), api('/api/owner-notes')])
    if (a.status === 'fulfilled') { setRows(a.value.rows || []); setSynced(a.value.syncedAt || '') } else { setErr(a.reason.message); setRows(r => r || []) }
    if (b.status === 'fulfilled') setTasks(b.value.todos || []); else setTaskErr(b.reason.message)
    setBusy(false)
  }, [])
  useEffect(() => { load() }, [load])

  const all = rows || []
  const openTasks = useMemo(() => tasks.filter(t => t.status === 'open'), [tasks])
  const tasksOf = useMemo(() => {
    const m = new Map<string, BTask[]>()
    for (const t of openTasks) { const k = taskRow(t, rows || []); if (k) m.set(k, [...(m.get(k) || []), t]) }
    return m
  }, [openTasks, rows])
  const lateRow = (r: BRow) => !r.live && !!r.liveDate && r.liveDate < today
  const setup = all.filter(r => !r.live), lateTasks = openTasks.filter(t => dueGroup(t.due_date, today) === 'late').length
  const late = setup.filter(lateRow).length

  async function tick(t: BTask) {
    const status = t.status === 'open' ? 'done' as const : 'open' as const
    const put = (s: BTask['status']) => setTasks(ts => ts.map(x => (x.id === t.id ? { ...x, status: s } : x)))
    put(status); setTaskErr('')
    try { await api('/api/owner-notes', 'PATCH', { type: 'todo', id: t.id, status }) } catch (e: any) { put(t.status); setTaskErr(e.message) }
  }
  async function mark(r: BRow, step: BStepKey, state: BState | null, note: string) {
    await api('/api/owner-onboarding/board', 'POST', { code: r.code, unit: r.unit, step, state, note })
    const j = await api('/api/owner-onboarding/board'); setRows(j.rows || [])
  }
  const cur = open ? all.find(r => r.key === open.key) : undefined
  const groups: { title: string; rows: BRow[] }[] = [{ title: 'Being set up', rows: setup }, { title: 'Live, finishing up', rows: all.filter(r => r.live) }].filter(g => g.rows.length)
  const when = (r: BRow) => r.live ? 'Live' + (r.liveDate ? ' since ' + day(r.liveDate) : '') : r.liveDate ? (lateRow(r) ? 'Was due live ' : 'Live date ') + day(r.liveDate) : 'No live date'

  return (
    <div className="mx-auto max-w-[1500px]">
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <h1 className="font-serif text-[30px] leading-none text-ink">Onboarding board</h1>
          {rows ? <p className="mt-1.5 text-[13px] text-muted">{setup.length} being set up{late ? <>, <b className="text-rose-700">{late} past the live date</b></> : null}. {openTasks.length} open {openTasks.length === 1 ? 'task' : 'tasks'}{lateTasks ? <>, <b className="text-rose-700">{lateTasks} overdue</b></> : null}.</p> : null}
        </div>
        <a href="/owner-onboarding" className={btn}>Owner onboarding</a>
        <button type="button" onClick={load} disabled={busy} aria-label="Refresh" className={btn}>{busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}</button>
        <button type="button" onClick={() => setAdding(a => !a)} className={btnP}><Plus size={14} /> Add a task</button>
      </header>
      {adding ? <AddTask rows={all} onClose={() => setAdding(false)} onAdded={load} /> : null}
      {err ? <p role="alert" className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">{err}</p> : null}
      {taskErr ? <p role="alert" className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700">Tasks: {taskErr}</p> : null}

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="inline-flex rounded-lg border border-line bg-white p-0.5" role="group" aria-label="View">
          {(['board', 'tasks'] as const).map(v => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={'min-h-[32px] rounded-md px-3 text-[12.5px] font-semibold ' + (view === v ? 'bg-ink text-white' : 'text-muted')}>{v === 'board' ? 'Homes' : 'Tasks (' + openTasks.length + ')'}</button>)}
        </div>
        {view === 'board' ? <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
          {(['done', 'doing', 'issue', 'todo', 'na'] as BState[]).map(s => <span key={s} className="inline-flex items-center gap-1"><span className={'inline-flex h-4 w-5 items-center justify-center rounded ' + TINT[s]}><Icon s={s} size={10} /></span>{WORD[s]}</span>)}
          {synced ? <span>Guesty as of {new Date(synced).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET</span> : null}
        </p> : null}
      </div>

      {!rows ? <p className="flex items-center gap-2 py-10 text-[13px] text-muted"><Loader2 size={14} className="animate-spin" /> Loading the homes…</p>
        : view === 'tasks' ? <TaskList tasks={tasks} rows={all} today={today} whose={whose} setWhose={setWhose} onTick={tick} onOpen={k => setOpen({ key: k })} />
        : !all.length && !err ? <p className="rounded-xl border border-line bg-white p-6 text-[13px] text-muted">No homes are being onboarded right now.</p>
        : groups.map(g => (
          <section key={g.title} className="mb-6">
            <h2 className="mb-2 text-[13px] font-semibold text-ink">{g.title} <span className="font-normal text-muted">{g.rows.length}</span></h2>
            {/* desktop: the grid */}
            <div className="hidden overflow-x-auto rounded-xl border border-line bg-white lg:block">
              <table className="w-full border-collapse text-left">
                <thead><tr className="border-b border-line text-[11px] font-semibold text-muted">
                  <th scope="col" className="sticky left-0 z-10 bg-white px-3 py-2">Home</th>
                  {B_STEPS.map(s => <th key={s.key} scope="col" title={s.label} className="px-1 py-2 text-center font-semibold whitespace-nowrap">{s.short}</th>)}
                  <th scope="col" className="px-3 py-2 text-center">Tasks</th>
                </tr></thead>
                <tbody>{g.rows.map(r => {
                  const p = progress(r), n = tasksOf.get(r.key)?.length || 0
                  return <tr key={r.key} className="border-b border-line last:border-0 hover:bg-slate-50/60">
                    <th scope="row" className="sticky left-0 z-10 bg-white px-3 py-2 font-normal">
                      <button type="button" onClick={() => setOpen({ key: r.key })} className="block text-left">
                        <span className="block whitespace-nowrap text-[13.5px] font-semibold text-ink">{r.name}{r.units > 1 ? ' (' + r.units + ' units)' : ''}</span>
                        <span className="block whitespace-nowrap text-[11.5px] text-muted"><span className={lateRow(r) ? 'font-semibold text-rose-700' : ''}>{when(r)}</span> · {p.done} of {p.total}</span>
                      </button>
                    </th>
                    {B_STEPS.map(s => <td key={s.key} className="px-1 py-2 text-center"><Pill c={r.cells[s.key]} label={s.label} onClick={() => setOpen({ key: r.key, step: s.key })} /></td>)}
                    <td className="px-3 py-2 text-center"><button type="button" onClick={() => setOpen({ key: r.key })} className={'text-[12.5px] tabular-nums ' + (n ? 'font-semibold text-ink' : 'text-muted')}>{n || '–'}</button></td>
                  </tr>
                })}</tbody>
              </table>
            </div>
            {/* phone and tablet: one card per home, only what is not done */}
            <div className="grid gap-2 sm:grid-cols-2 lg:hidden">{g.rows.map(r => {
              const p = progress(r), n = tasksOf.get(r.key)?.length || 0
              const left = B_STEPS.filter(s => !['done', 'na'].includes(r.cells[s.key].state))
              return <button key={r.key} type="button" onClick={() => setOpen({ key: r.key })} className="rounded-xl border border-line bg-white p-3 text-left">
                <span className="flex items-baseline justify-between gap-2"><span className="text-[15px] font-semibold text-ink">{r.name}{r.units > 1 ? ' (' + r.units + ' units)' : ''}</span><span className="text-[12px] tabular-nums text-muted">{p.done} of {p.total}</span></span>
                <span className={'block text-[12px] ' + (lateRow(r) ? 'font-semibold text-rose-700' : 'text-muted')}>{when(r)}{n ? ' · ' + n + (n === 1 ? ' task' : ' tasks') : ''}</span>
                <span className="mt-2 flex flex-wrap gap-1">{left.length ? left.map(s => <span key={s.key} className={'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium ' + TINT[r.cells[s.key].state]}><Icon s={r.cells[s.key].state} size={11} />{s.short}</span>) : <span className="text-[12px] text-emerald-700">Everything is done.</span>}</span>
              </button>
            })}</div>
          </section>
        ))}
      {cur ? <Panel key={cur.key} row={cur} step={open?.step} when={when(cur)} tasks={tasks.filter(t => taskRow(t, all) === cur.key)} today={today} onClose={() => setOpen(null)} onMark={mark} onTick={tick} onAdded={load} /> : null}
    </div>
  )
}

/** One home: every step with its mark, then its tasks. */
function Panel({ row, step, when, tasks, today, onClose, onMark, onTick, onAdded }: { row: BRow; step?: BStepKey; when: string; tasks: BTask[]; today: string; onClose: () => void; onMark: (r: BRow, s: BStepKey, state: BState | null, note: string) => Promise<void>; onTick: (t: BTask) => void; onAdded: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (step) box.current?.querySelector('[data-step="' + step + '"]')?.scrollIntoView({ block: 'center' }) }, [step])
  useEffect(() => { box.current?.focus(); const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={row.name} onClick={e => e.stopPropagation()} className="h-full w-full max-w-[520px] overflow-y-auto bg-white p-4 outline-none sm:p-5">
        <div className="mb-3 flex items-start gap-2">
          <div className="mr-auto"><h2 className="font-serif text-[24px] leading-tight text-ink">{row.name}</h2><p className="text-[12.5px] text-muted">{[row.owner, when].filter(Boolean).join(' · ')}</p></div>
          <a href={'/owner-onboarding/' + row.code} className={btn}><ExternalLink size={13} /> Full record</a>
          <button type="button" onClick={onClose} aria-label="Close" className={btn}><X size={15} /></button>
        </div>
        <h3 className="mb-1 text-[13px] font-semibold text-ink">Tasks</h3>
        <ul className="mb-2">{tasks.map(t => <TaskLine key={t.id} t={t} today={today} onTick={onTick} />)}</ul>
        <AddTask rows={[row]} fixed={row.key} onAdded={onAdded} />
        <h3 className="mb-1 mt-5 text-[13px] font-semibold text-ink">Set-up steps</h3>
        <ul className="divide-y divide-line">{B_STEPS.map(s => <StepLine key={s.key} label={s.label} hot={s.key === step} stepKey={s.key} c={row.cells[s.key]} onMark={(st, note) => onMark(row, s.key, st, note)} />)}</ul>
      </div>
    </div>
  )
}

function StepLine({ label, stepKey, c, hot, onMark }: { label: string; stepKey: BStepKey; c: BCell; hot: boolean; onMark: (s: BState | null, note: string) => Promise<void> }) {
  const [note, setNote] = useState(c.mark?.note || '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const save = async (s: BState | null, n: string) => { setBusy(true); setErr(''); try { await onMark(s, n); if (s === null) setNote('') } catch (e: any) { setErr(e.message) } setBusy(false) }
  return (
    <li data-step={stepKey} className={'py-2.5 ' + (hot ? '-mx-2 rounded-lg bg-brand-50 px-2' : '')}>
      <div className="flex items-center gap-2">
        <span className={'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md ' + TINT[c.state]}><Icon s={c.state} /></span>
        <span className="mr-auto text-[13.5px] font-semibold text-ink">{label}</span>
        {busy ? <Loader2 size={13} className="animate-spin text-muted" /> : null}
        <select aria-label={label + ' status'} disabled={busy} value={c.mark ? c.mark.s : ''} onChange={e => save((e.target.value || null) as BState | null, note)} className={inp + ' !py-1.5'}>
          <option value="">Automatic</option>
          {(['done', 'doing', 'issue', 'todo', 'na'] as BState[]).map(s => <option key={s} value={s}>{WORD[s]}</option>)}
        </select>
      </div>
      <p className="mt-0.5 pl-8 text-[12.5px] text-muted">{c.detail}</p>
      {c.mark ? <div className="mt-1 pl-8">
        <p className="text-[12px] text-ink">Marked {WORD[c.mark.s].toLowerCase()} by {who(c.mark.by)}, {day(c.mark.at)}.</p>
        <form className="mt-1 flex gap-1.5" onSubmit={e => { e.preventDefault(); save(c.mark!.s, note) }}>
          <input value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder="Add a note" aria-label={label + ' note'} className={inp + ' min-w-0 flex-1 !py-1.5'} />
          {note.trim() !== (c.mark.note || '') ? <button disabled={busy} className={btn}>Save</button> : null}
        </form>
      </div> : null}
      {err ? <p role="alert" className="mt-1 pl-8 text-[12.5px] text-rose-700">{err}</p> : null}
    </li>
  )
}

function TaskLine({ t, today, home, onTick, onOpen }: { t: BTask; today: string; home?: string; onTick: (t: BTask) => void; onOpen?: () => void }) {
  const done = t.status === 'done', g = dueGroup(t.due_date, today)
  return (
    <li className="flex items-start gap-1 border-b border-line last:border-0">
      <button type="button" onClick={() => onTick(t)} aria-label={(done ? 'Reopen: ' : 'Mark done: ') + t.title} className="flex h-10 w-9 shrink-0 items-center justify-center text-ink">{done ? <CheckSquare size={17} className="text-emerald-700" /> : <Square size={17} />}</button>
      <div className="min-w-0 flex-1 py-2">
        <p className={'text-[13.5px] ' + (done ? 'text-muted line-through' : 'text-ink')}>{t.title}</p>
        <p className="text-[12px] text-muted">
          {home ? (onOpen ? <button type="button" onClick={onOpen} className="font-semibold text-ink underline-offset-2 hover:underline">{home}</button> : <span className="font-semibold text-ink">{home}</span>) : null}
          {home ? ' · ' : ''}{t.assignee || 'No one yet'}{t.due_date ? <> · <span className={!done && g === 'late' ? 'font-semibold text-rose-700' : ''}>{!done && g === 'late' ? 'was due ' : 'due '}{day(t.due_date)}</span></> : null}
        </p>
      </div>
    </li>
  )
}

function TaskList({ tasks, rows, today, whose, setWhose, onTick, onOpen }: { tasks: BTask[]; rows: BRow[]; today: string; whose: string; setWhose: (s: string) => void; onTick: (t: BTask) => void; onOpen: (key: string) => void }) {
  // Ticked here stays on screen, struck through, until the page reloads, so a slip can be undone.
  const first = useRef(new Set<string>())
  for (const t of tasks) if (t.status === 'open') first.current.add(t.id)
  const mine = tasks.filter(t => first.current.has(t.id))
  const names = Array.from(new Set(mine.map(t => String(t.assignee || '').trim()).filter(Boolean))).sort()
  const shown = mine.filter(t => !whose || (whose === '-' ? !t.assignee : t.assignee?.trim() === whose)).sort((a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')) || a.title.localeCompare(b.title))
  return (
    <div className="max-w-[820px]">
      <label className="mb-3 inline-flex items-center gap-2 text-[12.5px] text-muted">Whose
        <select value={whose} onChange={e => setWhose(e.target.value)} className={inp + ' !py-1.5'}><option value="">Everyone</option>{names.map(n => <option key={n}>{n}</option>)}<option value="-">No one yet</option></select>
      </label>
      {!shown.length ? <p className="rounded-xl border border-line bg-white p-6 text-[13px] text-muted">No open tasks here. Use Add a task to start one.</p> : null}
      {(['late', 'today', 'week', 'later', 'none'] as DueGroup[]).map(g => {
        const xs = shown.filter(t => dueGroup(t.due_date, today) === g)
        return xs.length ? <section key={g} className="mb-4"><h2 className={'mb-1 text-[13px] font-semibold ' + (g === 'late' ? 'text-rose-700' : 'text-ink')}>{DUE_TITLES[g]} <span className="font-normal text-muted">{xs.length}</span></h2>
          <ul className="rounded-xl border border-line bg-white px-1.5">{xs.map(t => { const k = taskRow(t, rows); return <TaskLine key={t.id} t={t} today={today} home={(k && rows.find(r => r.key === k)?.name) || t.property || t.owner_name} onTick={onTick} onOpen={k ? () => onOpen(k) : undefined} /> })}</ul>
        </section> : null
      })}
    </div>
  )
}

function AddTask({ rows, fixed, onClose, onAdded }: { rows: BRow[]; fixed?: string; onClose?: () => void; onAdded: () => void }) {
  const [home, setHome] = useState(fixed || '')
  const [title, setTitle] = useState('')
  const [person, setPerson] = useState(PEOPLE[0])
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const row = rows.find(r => r.key === home)
  async function add(e: React.FormEvent) {
    e.preventDefault(); if (!row || !title.trim()) return
    setBusy(true); setErr('')
    try { await api('/api/owner-notes', 'POST', { type: 'todo', owner_name: row.owner || row.name, oo_code: row.code, property: row.name, title: title.trim(), assignee: person.trim() || null, due_date: due || null }); setTitle(''); onAdded() } catch (x: any) { setErr(x.message) }
    setBusy(false)
  }
  return (
    <form onSubmit={add} className={'flex flex-wrap items-center gap-2 ' + (fixed ? '' : 'mb-3 rounded-xl border border-line bg-white p-3')}>
      {fixed ? null : <select aria-label="Home" required value={home} onChange={e => setHome(e.target.value)} className={inp + ' w-full sm:w-auto'}><option value="">Which home?</option>{rows.map(r => <option key={r.key} value={r.key}>{r.name}</option>)}</select>}
      <input aria-label="Task" required maxLength={200} value={title} onChange={e => setTitle(e.target.value)} placeholder="What needs doing?" className={inp + ' min-w-[200px] flex-1'} />
      <input aria-label="Who" list="onb-people" value={person} onChange={e => setPerson(e.target.value)} placeholder="Who" className={inp + ' w-[128px]'} />
      <datalist id="onb-people">{PEOPLE.map(p => <option key={p} value={p} />)}</datalist>
      <input aria-label="Due date" type="date" value={due} onChange={e => setDue(e.target.value)} className={inp + ' w-[140px]'} />
      <button disabled={busy} className={btnP}>{busy ? <Loader2 size={13} className="animate-spin" /> : null}Add</button>
      {onClose ? <button type="button" onClick={onClose} aria-label="Close" className={btn}><X size={14} /></button> : null}
      {err ? <p role="alert" className="w-full text-[12.5px] text-rose-700">{err}</p> : null}
    </form>
  )
}
