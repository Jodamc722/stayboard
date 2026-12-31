'use client'
// THE ONE ONBOARDING PAGE (Jon, 2026-12-30: "I see a to do and an owner onboarding board. I feel like those should be kind of
// unified and be the same thing. I also think it needs to be a little bit more user friendly").
//   · Homes: by live date. Each home says what is in the way, who has it, and one count. Open it for its to-dos and the
//     one checklist (B_STEPS, four parts). On a computer the home opens beside the list; on a phone, in place.
//   · To-dos: every open item on every home, late first, with a filter for one person.
//   · NOTHING JUMPS: a tick never changes the order. What you tick stays where it is, crossed out, until Refresh.
// Homes, steps, to-dos and what's in the way: /api/owner-onboarding/board (a home is an opaque key there). The owner list
// (/api/owner-onboarding) adds each owner's next step and the link to their page; /api/owner-notes adds the notes. The page
// still works when either of those two fails. Internal only: owners see their own steps on /join.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Check, ChevronDown, ExternalLink, Loader2, Plus, RefreshCw, Search, Sparkles, X } from 'lucide-react'
import { B_STEPS, DUE_TITLES, HOME_GROUPS, STAGES, day, dueGroup, homeGroup, progress, sortTodos, stepOfTodo, wayLine, type BMark, type BRow, type BState, type BStepKey, type BTask, type BWay, type DueGroup, type WayLine } from '@/lib/onboard-board-rules'
import { readRow, laneOf, shortDate, type NextRow } from '@/lib/owner-onboard-next'
import { NewOwner, OnboardingSettings } from '@/components/OwnerOnboardingDesk'
import { HomeBuildingSteps } from '@/components/BuildingRules'
import { OnboardingCapture, KIND_LABEL, type ONote } from '@/components/OnboardingCapture'

const inp = 'rounded-lg border border-line bg-white px-2.5 py-2 min-h-[40px] text-[16px] sm:text-[13px] text-ink focus:outline-none focus:ring-2 focus:ring-brand-200'
const btn = 'inline-flex items-center justify-center gap-1.5 min-h-[40px] rounded-lg border border-line bg-white px-3 py-1.5 text-[13px] font-semibold whitespace-nowrap text-ink hover:bg-slate-50 disabled:opacity-50'
const btnP = 'inline-flex items-center justify-center gap-1.5 min-h-[40px] rounded-lg bg-ink px-3.5 py-1.5 text-[13px] font-semibold whitespace-nowrap text-white disabled:opacity-50'
const link = 'font-semibold text-ink underline-offset-2 hover:underline'
const WORD: Record<BState, string> = { done: 'Done', doing: 'Started', issue: 'Problem', todo: 'To do', na: 'Not needed' }
// First names only: this repository is public.
const PEOPLE = ['Bernadette', 'Jon', 'Guillermo', 'Yoslenis', 'Ryan', 'Bethany']
const BOARD = '/api/owner-onboarding/board', NOBODY = 'No one yet'
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const first = (by: string) => { const n = by.split('@')[0].split(/[._]/)[0]; return n.charAt(0).toUpperCase() + n.slice(1) }
const isOpen = (s: BState) => s !== 'done' && s !== 'na'

async function api(url: string, method = 'GET', body?: unknown) {
  const r = await fetch(url, { method, cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok || j.ok === false) throw new Error(j.error && j.error !== 'forbidden' ? j.error : j.message || 'Something went wrong (' + r.status + ')')
  return j
}
function useWide(): boolean {
  const [wide, setWide] = useState(false)
  useEffect(() => { const m = window.matchMedia('(min-width: 1024px)'), f = () => setWide(m.matches); f(); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return wide
}

type Owner = NextRow & { ref?: string; email?: string }
type Acts = {
  tick: (t: BTask) => void; change: (t: BTask, assignee: string, due: string) => Promise<void>; add: (r: BRow, title: string, assignee: string, due: string) => Promise<void>
  mark: (r: BRow, step: BStepKey, s: BState | null, note: string) => Promise<void>; steps: (r: BRow, ids: string[]) => Promise<void>; way: (r: BRow, w: { text: string; who: string; follow: string }) => Promise<void>
}

export function OnboardingHome() {
  const [rows, setRows] = useState<BRow[] | null>(null)
  const [tasks, setTasks] = useState<BTask[]>([])
  const [noTasks, setNoTasks] = useState(false)
  const [owners, setOwners] = useState<Owner[]>([])
  const [notes, setNotes] = useState<ONote[] | null>(null)
  const [synced, setSynced] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<'homes' | 'todos'>('homes')
  const [cur, setCur] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [whose, setWhose] = useState('')
  const [panel, setPanel] = useState<'' | 'owner' | 'details'>('')
  const [about, setAbout] = useState('')
  // What was open when the page was read, so a tick leaves the line where it is.
  const [stepsOpen, setStepsOpen] = useState<Record<string, BStepKey[]>>({})
  const [cleared, setCleared] = useState<Record<string, BWay>>({})
  const wide = useWide(), today = todayET(), seq = useRef(0)

  /** `fresh` starts over (the page load and Refresh); otherwise what was ticked here keeps its place. */
  const put = useCallback((j: any, fresh: boolean) => {
    const rs: BRow[] = j.rows || [], now: BTask[] = j.tasks || []
    setRows(rs); setSynced(j.syncedAt || ''); setNoTasks(j.tasks === null)
    setTasks(ts => (fresh ? now : [...now, ...ts.filter(t => t.status === 'done' && !now.some(x => x.id === t.id))]))
    setStepsOpen(was => Object.fromEntries(rs.map(r => [r.key, B_STEPS.filter(s => isOpen(r.cells[s.key].state) || (!fresh && was[r.key]?.includes(s.key))).map(s => s.key)])))
    if (fresh) setCleared({})
  }, [])
  const load = useCallback(async () => {
    setBusy(true); setErr('')
    const mine = ++seq.current
    api('/api/owner-onboarding').then(j => setOwners(j.links || [])).catch(() => { /* the homes still show */ })
    api('/api/owner-notes').then(j => setNotes(j.notes || [])).catch(() => setNotes(null))
    try { const j = await api(BOARD); if (mine === seq.current) put(j, true) } catch (e: any) { setErr(e.message); setRows(r => r || []) }
    setBusy(false)
  }, [put])
  useEffect(() => {
    load()
    const p = new URLSearchParams(window.location.search)
    if (p.get('view') === 'todos') setView('todos')
    if (p.get('home')) setCur(p.get('home'))
  }, [load])
  const reread = useCallback(async () => { const mine = ++seq.current; const j = await api(BOARD); if (mine === seq.current) put(j, false) }, [put])
  const go = (v: 'homes' | 'todos', home: string | null = cur) => {
    setView(v); setCur(home)
    window.history.replaceState(null, '', '/owner-onboarding' + (v === 'todos' ? '?view=todos' : home ? '?home=' + home : ''))
  }

  const all = useMemo(() => rows || [], [rows])
  const ownerOf = useMemo(() => new Map(owners.filter(o => o.ref).map(o => [String(o.ref), o])), [owners])
  const lineOf = useMemo(() => {
    const now = Date.now()
    return new Map(all.map(r => { const o = ownerOf.get(r.ref); return [r.key, wayLine(r, o ? readRow(o, today, now).next : null)] as [string, WayLine | null] }))
  }, [all, ownerOf, today])
  const tasksOf = useMemo(() => { const m = new Map<string, BTask[]>(); for (const t of sortTodos(tasks)) if (t.row) m.set(t.row, [...(m.get(t.row) || []), t]); return m }, [tasks])

  // ── saving: shown at once, put back if it did not save ──
  const say = (e: any) => setErr(e?.message || 'That did not save. Try again.')
  const show = (id: string, p: Partial<BTask>) => setTasks(ts => ts.map(t => (t.id === id ? { ...t, ...p } : t)))
  const acts: Acts = {
    tick: async t => { const done = t.status === 'open'; setErr(''); show(t.id, { status: done ? 'done' : 'open' }); try { await api(BOARD, 'PATCH', { task: t.id, done }) } catch (e) { show(t.id, { status: t.status }); say(e) } },
    change: async (t, assignee, due) => { await api(BOARD, 'PATCH', { task: t.id, assignee, due_date: due || null }); show(t.id, { assignee: assignee.trim() || null, due_date: due || null }) },
    add: async (r, title, assignee, due) => { await api(BOARD, 'POST', { row: r.key, task: { title, assignee, due_date: due || null } }); await reread() },
    steps: async (r, ids) => { await api('/api/owner-onboarding/building-steps', 'POST', { row: r.key, steps: ids, live: r.liveDate }); await reread() },
    mark: async (r, step, s, note) => {
      const was = r.cells[step], set = (c: BRow['cells'][BStepKey]) => setRows(rs => (rs || []).map(x => (x.key === r.key ? { ...x, cells: { ...x.cells, [step]: c } } : x)))
      setErr('')
      if (s) set({ ...was, state: s, mark: { s, by: '', at: new Date().toISOString(), ...(note ? { note } : {}) } })
      try {
        const j = await api(BOARD, 'POST', { row: r.key, step, state: s, note })
        for (const id of j.closed || []) show(id, { status: 'done' })
        await reread()
      } catch (e) { set(was); say(e); throw e }
    },
    way: async (r, w) => {
      const next = w.text.trim() ? { ...w, by: '', at: new Date().toISOString() } : null, set = (x: BWay | null) => setRows(rs => (rs || []).map(y => (y.key === r.key ? { ...y, way: x } : y)))
      setErr(''); set(next)
      if (!next && r.way) setCleared(c => ({ ...c, [r.key]: r.way! })); else setCleared(c => { const n = { ...c }; delete n[r.key]; return n })
      try { await api(BOARD, 'POST', { row: r.key, way: w }) } catch (e) { set(r.way); setCleared(c => { const n = { ...c }; delete n[r.key]; return n }); say(e); throw e }
    },
  }

  // ── what shows ──
  const openTasks = tasks.filter(t => t.status === 'open')
  const names = Array.from(new Set([...openTasks.map(t => (t.assignee || '').trim()), ...all.map(r => lineOf.get(r.key)?.who || '')].filter(x => x && x !== 'Us'))).sort()
  const nobody = openTasks.some(t => !t.assignee?.trim())
  const isFor = (who: string | null | undefined) => !whose || (who?.trim() || NOBODY) === whose
  const finds = (...xs: (string | null | undefined)[]) => xs.join(' ').toLowerCase().includes(q.trim().toLowerCase())
  const shown = all.filter(r => finds(r.name, r.owner) && (!whose || lineOf.get(r.key)?.who === whose || (tasksOf.get(r.key) || []).some(t => isFor(t.assignee))))
  const setup = all.filter(r => !r.live), past = setup.filter(r => homeGroup(r, today) === 'late').length
  const late = openTasks.filter(t => dueGroup(t.due_date, today) === 'late').length + all.filter(r => r.way?.follow && dueGroup(r.way.follow, today) === 'late').length
  const count = openTasks.length + all.filter(r => r.way).length
  // On a computer one home is always open beside the list.
  const opened = shown.find(r => r.key === cur) || (wide ? shown[0] : undefined)
  const finished = owners.filter(o => o.archived || laneOf(readRow(o, today, 0)) === 'done')

  const detail = (r: BRow) => <HomeDetail key={r.key} row={r} line={lineOf.get(r.key) || null} was={cleared[r.key]} tasks={noTasks ? null : tasksOf.get(r.key) || []} open={stepsOpen[r.key] || []} today={today} acts={acts}
    owner={ownerOf.get(r.ref)} notes={(notes || []).filter(n => !!n.oo_code && n.oo_code === ownerOf.get(r.ref)?.code)}
    onSay={notes ? () => { setAbout(ownerOf.get(r.ref)?.code || ''); setPanel('details'); window.scrollTo({ top: 0 }); document.getElementById('onb-top')?.scrollIntoView() } : undefined} />

  return (
    <div id="onb-top" className="mx-auto max-w-[1240px]">
      <header className="mb-3 flex flex-wrap items-end gap-x-6 gap-y-3 rounded-2xl bg-ink px-4 py-4 text-white sm:px-5">
        <div className="mr-auto">
          <h1 className="font-serif text-[30px] leading-none !text-white">Owner onboarding</h1>
          <p className="mt-2 text-[13.5px] text-white/80">{!rows ? 'Reading the homes…' : <>{setup.length} being set up{past ? <>, <b className="text-white">{past} past the live date</b></> : null}. {count} open {count === 1 ? 'to-do' : 'to-dos'}{late ? <>, <b className="text-white">{late} late</b></> : null}.</>}</p>
        </div>
        <div className="flex w-full rounded-xl bg-white/15 p-1 sm:w-auto" role="group" aria-label="View">
          {(['homes', 'todos'] as const).map(v => <button key={v} type="button" aria-pressed={view === v} onClick={() => go(v)} className={'min-h-[42px] flex-1 rounded-lg px-5 text-[14px] font-semibold sm:flex-none ' + (view === v ? 'bg-white text-brand-700' : 'text-white')}>{v === 'homes' ? 'Homes' : 'To-dos'}</button>)}
        </div>
      </header>

      <div className="mb-2 flex flex-wrap items-center gap-2">
        <label className="flex min-h-[40px] min-w-0 flex-1 basis-[150px] items-center gap-2 rounded-lg border border-line bg-white px-2.5"><Search size={14} className="text-muted" aria-hidden /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a home or owner" aria-label="Find a home or owner" className="w-full bg-transparent text-[16px] outline-none sm:text-[13px]" /></label>
        <select aria-label="Whose" value={whose} onChange={e => setWhose(e.target.value)} className={inp + ' w-[118px] sm:w-auto'}><option value="">Everyone</option>{names.map(n => <option key={n}>{n}</option>)}{nobody ? <option>{NOBODY}</option> : null}</select>
        <button type="button" onClick={load} disabled={busy} aria-label="Refresh" title="Refresh" className={btn + ' px-2.5'}>{busy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}</button>
        {notes ? <button type="button" onClick={() => { setAbout(''); setPanel(p => (p === 'details' ? '' : 'details')) }} className={btn}><Sparkles size={14} /> Say what happened</button> : null}
        <button type="button" onClick={() => setPanel(p => (p === 'owner' ? '' : 'owner'))} className={btnP}><Plus size={15} /> New owner</button>
      </div>
      {err ? <p role="alert" className="mb-3 flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-700"><span className="flex-1">{err}</span><button type="button" onClick={() => setErr('')} aria-label="Dismiss"><X size={15} /></button></p> : null}
      {panel === 'details' ? <OnboardingCapture key={about} owner={about} owners={owners.filter(o => !o.archived && o.ownerName).map(o => ({ code: o.code, name: String(o.ownerName), home: [o.property, o.unitLabel].filter(Boolean).join(' ') })).sort((a, b) => a.name.localeCompare(b.name))}
        onClose={() => setPanel('')} onErr={setErr} onSaved={n => { setNotes(l => [n, ...(l || [])]); setPanel(''); reread().catch(say) }} /> : null}
      {panel === 'owner' ? <NewOwner onClose={() => setPanel('')} onMade={load} /> : null}

      {!rows ? <p className="flex items-center gap-2 py-10 text-[13.5px] text-muted"><Loader2 size={15} className="animate-spin" /> Reading the homes…</p>
        : view === 'todos' ? <Todos tasks={tasks.filter(t => isFor(t.assignee) && finds(t.title, t.owner_name, t.property, all.find(r => r.key === t.row)?.name))} noTasks={noTasks} cleared={cleared} today={today} acts={acts} rows={all}
          ways={all.filter(r => { const w = r.way || cleared[r.key]; return !!w && isFor(w.who) && finds(w.text, r.name, r.owner) })} onOpen={k => { setQ(''); setWhose(''); go('homes', k); setTimeout(() => document.querySelector('[data-home="' + k + '"]')?.scrollIntoView({ block: 'start' }), 50) }} />
        : <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div>
            {!shown.length ? <p className="rounded-xl border border-line bg-white p-6 text-center text-[13.5px] text-muted">{all.length ? 'No homes match.' : 'No homes are being onboarded right now.'}</p> : null}
            {HOME_GROUPS.map(g => { const xs = shown.filter(r => homeGroup(r, today) === g.key); return xs.length ? (
              <section key={g.key} className="mb-5">
                <h2 className={'mb-2 mt-3 text-[13.5px] font-semibold ' + (g.key === 'late' ? 'text-rose-700' : 'text-ink')}>{g.title} <span className="font-normal text-muted">{xs.length}</span></h2>
                <ul className="space-y-2">{xs.map(r => <HomeCard key={r.key} r={r} line={lineOf.get(r.key) || null} n={(tasksOf.get(r.key) || []).filter(t => t.status === 'open').length} today={today} on={opened?.key === r.key} onOpen={() => go('homes', !wide && opened?.key === r.key ? null : r.key)}>{!wide && opened?.key === r.key ? detail(r) : null}</HomeCard>)}</ul>
              </section>) : null })}
          </div>
          {wide && opened ? <aside aria-label={opened.name} className="sticky top-3 mt-[38px] max-h-[calc(100vh-24px)] self-start overflow-y-auto rounded-2xl border border-line bg-white p-5">
            <h2 className="font-serif text-[26px] leading-tight text-ink">{opened.name}</h2>
            <p className="mb-3 text-[13px] text-muted">{[opened.owner, when(opened, today), progress(opened).done + ' of ' + progress(opened).total + ' steps done'].filter(Boolean).join(' · ')}</p>
            {detail(opened)}
          </aside> : null}
        </div>}

      {rows ? <footer className="mt-8">
        {synced ? <p className="mb-3 text-[12.5px] text-muted">Guesty as of {new Date(synced).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET. Only our team sees this page. Owners see their own steps.</p> : null}
        {finished.length ? <details className="rounded-2xl border border-line bg-white">
          <summary className="cursor-pointer px-4 py-3 text-[13.5px] font-semibold text-ink">Finished and archived <span className="font-normal text-muted">{finished.length}</span></summary>
          <ul className="px-4 pb-3">{finished.filter(o => finds(o.ownerName, o.property, o.unitLabel)).map(o => <li key={o.code} className="border-t border-line"><a href={'/owner-onboarding/' + o.code} className="flex min-h-[44px] flex-wrap items-center gap-x-3 py-2 text-[13.5px]"><span className="font-semibold text-ink">{o.ownerName || 'Owner'}</span><span className="text-muted">{[o.property, o.unitLabel].filter(Boolean).join(' ')}</span><span className="ml-auto text-[12.5px] text-muted">{o.archived ? 'Archived' : o.liveSince ? 'Live since ' + shortDate(o.liveSince) : 'Finished'}</span></a></li>)}</ul>
        </details> : null}
        <OnboardingSettings />
      </footer> : null}
      <datalist id="onb-people">{PEOPLE.map(p => <option key={p} value={p} />)}</datalist>
      <datalist id="onb-way-people">{[...PEOPLE, 'Owner'].map(p => <option key={p} value={p} />)}</datalist>
    </div>
  )
}

const when = (r: BRow, today: string) => r.live ? 'Live' + (r.liveDate ? ' since ' + day(r.liveDate) : '') : !r.liveDate ? 'No live date' : (r.liveDate < today ? 'Was due ' : 'Live ') + day(r.liveDate)

function HomeCard({ r, line, n, today, on, onOpen, children }: { r: BRow; line: WayLine | null; n: number; today: string; on: boolean; onOpen: () => void; children: ReactNode }) {
  const p = progress(r)
  return (
    <li data-home={r.key} className={'scroll-mt-3 overflow-hidden rounded-xl border bg-white ' + (on ? 'border-ink ring-1 ring-ink' : 'border-line')}>
      <button type="button" onClick={onOpen} aria-expanded={on} className="block w-full px-3.5 py-3 text-left hover:bg-slate-50/60">
        <span className="flex items-baseline gap-2"><span className="flex-1 text-[16px] font-semibold text-ink">{r.name}{r.units > 1 ? <span className="font-normal text-muted"> · {r.units} units</span> : null}</span><span className={'whitespace-nowrap text-[12.5px] ' + (homeGroup(r, today) === 'late' ? 'font-semibold text-rose-700' : 'text-muted')}>{when(r, today)}</span></span>
        <span className="mt-0.5 block text-[14px] text-ink">{line ? <>{line.text}{line.who ? <span className="text-muted"> · {line.who}</span> : null}</> : <span className="text-muted">{n ? n + (n === 1 ? ' to-do open' : ' to-dos open') : p.done === p.total ? 'Everything is done' : 'Nothing in the way'}</span>}</span>
        <span className="mt-2 flex items-center gap-2.5 text-[12.5px] tabular-nums text-muted"><span className="block h-[5px] flex-1 overflow-hidden rounded-full bg-brand-100"><span className="block h-full rounded-full bg-ink" style={{ width: (p.total ? (p.done / p.total) * 100 : 0) + '%' }} /></span>{p.done} of {p.total}{n ? ' · ' + n + (n === 1 ? ' to-do' : ' to-dos') : ''}</span>
      </button>
      {children ? <div className="px-3.5 pb-4">{children}</div> : null}
    </li>
  )
}

/** The box you tick. `fixed` is one Lighthouse reads as done itself, so there is nothing to undo. */
function Box({ on, fixed, label, onClick }: { on: boolean; fixed?: boolean; label: string; onClick?: () => void }) {
  if (fixed) return <span className="-ml-2.5 flex h-11 w-11 shrink-0 items-center justify-center text-emerald-700" title="Lighthouse sees this one itself"><Check size={18} strokeWidth={2.6} aria-label="Done" /></span>
  return <button type="button" onClick={onClick} aria-pressed={on} aria-label={(on ? 'Undo: ' : 'Mark done: ') + label} className="-ml-2.5 flex h-11 w-11 shrink-0 items-center justify-center"><span className={'flex h-[21px] w-[21px] items-center justify-center rounded-md border-2 ' + (on ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-ink bg-white')}>{on ? <Check size={14} strokeWidth={3} aria-hidden /> : null}</span></button>
}

function HomeDetail({ row, line, was, tasks, open, today, acts, owner, notes, onSay }: { row: BRow; line: WayLine | null; was?: BWay; /** null = no access to to-dos */ tasks: BTask[] | null; open: BStepKey[]; today: string; acts: Acts; owner?: Owner; notes: ONote[]; onSay?: () => void }) {
  const [all, setAll] = useState(false)
  const n = (tasks || []).filter(t => t.status === 'open').length
  const folded = B_STEPS.filter(s => row.cells[s.key].state !== 'na' && !open.includes(s.key)).length
  const skipped = B_STEPS.filter(s => row.cells[s.key].state === 'na' && !open.includes(s.key))
  return (
    <div>
      <Way row={row} line={line} was={was} today={today} onSave={w => acts.way(row, w)} />
      {tasks ? <section className="mt-4">
        <h3 className="flex items-baseline justify-between text-[14px] font-semibold text-ink">To-dos <span className="text-[13px] font-normal text-muted">{n || 'None'} open</span></h3>
        <ul>{tasks.map(t => <TaskLine key={t.id} t={t} today={today} acts={acts} hint={(k => k && t.status === 'open' && row.cells[k].state === 'done' ? B_STEPS.find(s => s.key === k)!.label + ' is done on the checklist, so this may be finished.' : '')(stepOfTodo(t.title))} />)}</ul>
        <AddTask onAdd={(a, b, c) => acts.add(row, a, b, c)} />
      </section> : null}
      <div className="mt-2 grid gap-x-8 sm:grid-cols-2">{STAGES.map(g => {
        const mine = B_STEPS.filter(s => s.stage === g.key), p = progress(row, mine), show = mine.filter(s => open.includes(s.key) || all)
        return p.total || all ? <section key={g.key} className="mt-4">
          <h3 className="flex items-baseline justify-between text-[14px] font-semibold text-ink">{g.title} <span className="text-[13px] font-normal text-muted">{p.done} of {p.total}</span></h3>
          {show.length ? <ul>{show.map(s => <StepLine key={s.key} step={s} c={row.cells[s.key]} onMark={(st, note) => acts.mark(row, s.key, st, note)} />)}</ul> : <p className="flex min-h-[44px] items-center gap-2 text-[13.5px] text-muted"><Check size={17} className="text-emerald-700" aria-hidden /> All done</p>}
        </section> : null
      })}</div>
      {folded || skipped.length ? <button type="button" onClick={() => setAll(a => !a)} aria-expanded={all} className="mt-2 min-h-[44px] text-[13.5px] font-semibold text-ink underline underline-offset-4">{all ? 'Hide the finished steps' : folded ? 'Show the ' + folded + ' finished ' + (folded === 1 ? 'step' : 'steps') : 'Show the steps this home doesn’t need'}</button> : null}
      <HomeBuildingSteps row={row.key} home={row.name} todos={tasks || []} onAdd={tasks ? ids => acts.steps(row, ids) : undefined} />
      {notes.length ? <details className="mt-3 border-t border-line pt-1"><summary className="min-h-[40px] cursor-pointer py-2.5 text-[13.5px] font-semibold text-ink">Notes <span className="font-normal text-muted">{notes.length}, last {shortDate((notes[0].happened_on || notes[0].created_at).slice(0, 10))}</span></summary>
        <div className="space-y-3 pb-2">{notes.map(x => <div key={x.id}><p className="text-[12.5px] text-muted">{KIND_LABEL[x.kind] || 'Note'} · {shortDate((x.happened_on || x.created_at).slice(0, 10))}{x.title ? ' · ' + x.title : ''}</p><p className="whitespace-pre-wrap text-[13.5px] text-ink">{x.body}</p></div>)}</div></details> : null}
      {owner?.notes?.trim() ? <p className="mt-3 whitespace-pre-wrap border-t border-line pt-3 text-[13.5px] text-ink"><b>Team notes.</b> {owner.notes.trim()}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        {onSay ? <button type="button" onClick={onSay} className={btn}><Sparkles size={14} /> Say what happened</button> : null}
        {owner ? <a href={'/owner-onboarding/' + owner.code} className={btn}><ExternalLink size={14} /> {owner.ownerName ? 'Open ' + owner.ownerName : 'Open the owner'}</a> : null}
      </div>
    </div>
  )
}

/** What's in the way: one line, who has it, the day to follow up. Tick it when it is cleared; it stays, crossed out, until Refresh. */
function Way({ row, line, was, today, onSave }: { row: BRow; line: WayLine | null; was?: BWay; today: string; onSave: (w: { text: string; who: string; follow: string }) => Promise<void> }) {
  const [edit, setEdit] = useState(false)
  const [w, setW] = useState({ text: '', who: '', follow: '' })
  const [busy, setBusy] = useState(false)
  const save = async (v: typeof w) => { setBusy(true); try { await onSave(v); setEdit(false) } catch { /* said at the top */ } setBusy(false) }
  const start = () => { setW(row.way ? { text: row.way.text, who: row.way.who, follow: row.way.follow } : { text: '', who: '', follow: '' }); setEdit(true) }
  if (edit) return (
    <form onSubmit={e => { e.preventDefault(); if (w.text.trim()) save(w) }} className="mt-1 space-y-2 rounded-xl border border-line bg-app p-3">
      <label className="block text-[12.5px] font-semibold text-ink">What’s in the way?<input autoFocus required maxLength={200} value={w.text} onChange={e => setW({ ...w, text: e.target.value })} placeholder="e.g. Building certificate" className={inp + ' mt-1 w-full font-normal'} /></label>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex-1 basis-[120px] text-[12.5px] font-semibold text-ink">Who has it<input list="onb-way-people" maxLength={60} value={w.who} onChange={e => setW({ ...w, who: e.target.value })} className={inp + ' mt-1 w-full font-normal'} /></label>
        <label className="flex-1 basis-[140px] text-[12.5px] font-semibold text-ink">Follow up<input type="date" value={w.follow} onChange={e => setW({ ...w, follow: e.target.value })} className={inp + ' mt-1 w-full font-normal'} /></label>
        <button disabled={busy} className={btnP}>{busy ? <Loader2 size={14} className="animate-spin" /> : null}Save</button><button type="button" onClick={() => setEdit(false)} className={btn}>Cancel</button>
      </div>
    </form>
  )
  if (!row.way && was) return (
    <div className="mt-1 flex items-start gap-1.5 rounded-xl bg-emerald-50 px-3 py-1.5"><Box on label={was.text} onClick={() => save(was)} /><p className="py-2 text-[14px] text-emerald-700"><b>Cleared</b><span className="block line-through">{was.text}</span></p></div>
  )
  if (row.way) { const late = !!row.way.follow && row.way.follow < today; return (
    <div className="mt-1 flex items-start gap-1.5 rounded-xl bg-amber-50 px-3 py-1.5"><Box on={false} label={row.way.text} onClick={() => save({ text: '', who: '', follow: '' })} />
      <p className="min-w-0 flex-1 py-2 text-[14px] text-ink"><b>In the way</b><span className="block">{row.way.text}</span><span className="block text-[12.5px] text-amber-800">{row.way.who || NOBODY}{row.way.follow ? <>, {late ? <b className="text-rose-700">was to follow up {day(row.way.follow)}</b> : 'follow up ' + day(row.way.follow)}</> : null}</span></p>
      <button type="button" onClick={start} className="min-h-[44px] px-1 text-[13px] font-semibold text-ink underline underline-offset-2">Change</button></div>
  ) }
  return (
    <div className="mt-1 flex items-start gap-3 rounded-xl bg-app px-3 py-2.5">
      <p className="min-w-0 flex-1 text-[14px] text-ink">{line ? <><b>{line.from === 'step' ? 'Problem' : 'Next'}</b><span className="block">{line.text}{line.who ? <span className="text-muted"> · {line.who}</span> : null}</span></> : <span className="text-muted">Nothing in the way.</span>}</p>
      <button type="button" onClick={start} className="min-h-[36px] text-right text-[13px] font-semibold text-ink underline underline-offset-2">Add what’s in the way</button>
    </div>
  )
}

function StepLine({ step, c, onMark }: { step: { key: BStepKey; label: string }; c: BRow['cells'][BStepKey]; onMark: (s: BState | null, note: string) => Promise<void> }) {
  const [more, setMore] = useState(false)
  const [note, setNote] = useState(c.mark?.note || '')
  const [busy, setBusy] = useState(false)
  const before = useRef<BMark | undefined>(undefined)
  const save = async (s: BState | null, n: string) => { setBusy(true); try { await onMark(s, n) } catch { /* said at the top */ } setBusy(false) }
  const done = c.state === 'done', own = c.mark?.s === 'done'
  // Undo puts back the mark that was there before the tick, or what Lighthouse reads.
  const toggle = () => { if (done) { const b = before.current; before.current = undefined; save(b ? b.s : null, b?.note || '') } else { before.current = c.mark; save('done', '') } }
  const by = c.mark?.by ? ' by ' + first(c.mark.by) : ''
  return (
    <li className="border-b border-line/70 last:border-0">
      <div className="flex items-start gap-1">
        <Box on={done} fixed={(done && !own) || c.state === 'na'} label={step.label} onClick={busy ? undefined : toggle} />
        <button type="button" onClick={() => setMore(m => !m)} aria-expanded={more} className="flex min-w-0 flex-1 items-start gap-2 py-2.5 text-left">
          <span className="min-w-0 flex-1"><span className={'block text-[14px] ' + (done ? 'text-muted' + (own ? ' line-through' : '') : c.state === 'issue' ? 'font-semibold text-rose-700' : 'font-medium text-ink')}>{c.state === 'issue' ? <AlertTriangle size={13} className="mr-1 inline" aria-hidden /> : null}{step.label}</span>
            <span className="block text-[12.5px] text-muted">{own ? 'Ticked' + by + (c.mark?.at ? ', ' + day(c.mark.at) : '') + '.' : c.mark?.note || c.detail}</span></span>
          {c.state === 'issue' || c.state === 'doing' ? <span className={'shrink-0 text-[12.5px] ' + (c.state === 'issue' ? 'font-semibold text-rose-700' : 'text-muted')}>{WORD[c.state]}</span> : null}
          {busy ? <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin text-muted" /> : <ChevronDown size={15} className={'mt-0.5 shrink-0 text-muted ' + (more ? 'rotate-180' : '')} aria-hidden />}
        </button>
      </div>
      {more ? <form onSubmit={e => { e.preventDefault(); save(c.mark?.s || c.state, note.trim()) }} className="mb-3 space-y-2 pl-9">
        {c.mark ? <p className="text-[12.5px] text-muted">Lighthouse reads: {c.detail}</p> : null}
        <div className="flex flex-wrap gap-2">
          <select aria-label={step.label + ' status'} disabled={busy} value={c.mark ? c.mark.s : ''} onChange={e => save((e.target.value || null) as BState | null, e.target.value ? note.trim() : '')} className={inp}>
            <option value="">What Lighthouse reads</option>{(['done', 'doing', 'issue', 'todo', 'na'] as BState[]).map(s => <option key={s} value={s}>{WORD[s]}</option>)}
          </select>
          <input value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder="Add a note" aria-label={step.label + ' note'} className={inp + ' min-w-0 flex-1 basis-[140px]'} />
          {note.trim() !== (c.mark?.note || '') ? <button disabled={busy} className={btn}>Save</button> : null}
        </div>
      </form> : null}
    </li>
  )
}

function DueTag({ due, today, done }: { due: string | null; today: string; done: boolean }) {
  if (!due) return null
  const g = dueGroup(due, today), hot = !done && (g === 'late' || g === 'today')
  return <span className={'mt-3 shrink-0 whitespace-nowrap text-[12.5px] ' + (hot ? 'font-semibold text-rose-700' : 'text-muted')}>{!done && g === 'late' ? 'Late, ' + day(due) : g === 'today' ? 'Today' : day(due)}</span>
}

function TaskLine({ t, today, acts, home, hint, onOpen }: { t: BTask; today: string; acts: Acts; home?: string; hint?: string; onOpen?: () => void }) {
  const [edit, setEdit] = useState(false)
  const [who, setWho] = useState(t.assignee || '')
  const [due, setDue] = useState(t.due_date || '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const done = t.status === 'done'
  return (
    <li className="border-b border-line/70 last:border-0">
      <div className="flex items-start gap-1">
        <Box on={done} label={t.title} onClick={() => acts.tick(t)} />
        <div className="min-w-0 flex-1 py-2.5">
          <p className={'text-[14px] ' + (done ? 'text-muted line-through' : 'font-medium text-ink')}>{t.title}</p>
          <p className="text-[12.5px] text-muted">{home ? <>{onOpen ? <button type="button" onClick={onOpen} className={link}>{home}</button> : <b className="text-ink">{home}</b>} · </> : null}
            <button type="button" onClick={() => setEdit(e => !e)} aria-expanded={edit} aria-label={'Who has it and when: ' + t.title} className="underline decoration-dotted underline-offset-2">{t.assignee || NOBODY}</button></p>
          {t.detail && !home ? <p className="mt-0.5 text-[12.5px] text-muted">{t.detail}</p> : null}
          {hint ? <p className="mt-0.5 text-[12.5px] text-emerald-700">{hint}</p> : null}
        </div>
        <DueTag due={t.due_date} today={today} done={done} />
      </div>
      {edit ? <form className="mb-3 flex flex-wrap gap-2 pl-9" onSubmit={async e => { e.preventDefault(); setBusy(true); setErr(''); try { await acts.change(t, who.trim(), due); setEdit(false) } catch (x: any) { setErr(x.message) } setBusy(false) }}>
        <input autoFocus list="onb-people" value={who} onChange={e => setWho(e.target.value)} placeholder="Who" aria-label="Who" className={inp + ' min-w-0 flex-1 basis-[110px]'} /><input type="date" value={due} onChange={e => setDue(e.target.value)} aria-label="Due date" className={inp} />
        <button disabled={busy} className={btnP}>Save</button>{err ? <p role="alert" className="w-full text-[12.5px] text-rose-700">{err}</p> : null}
      </form> : null}
    </li>
  )
}

function AddTask({ onAdd }: { onAdd: (title: string, who: string, due: string) => Promise<void> }) {
  const [title, setTitle] = useState('')
  const [who, setWho] = useState('')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  return (
    <form className="mt-2 flex flex-wrap gap-2" onSubmit={async e => { e.preventDefault(); if (!title.trim()) return; setBusy(true); setErr(''); try { await onAdd(title.trim(), who.trim(), due); setTitle(''); setDue('') } catch (x: any) { setErr(x.message) } setBusy(false) }}>
      <input value={title} onChange={e => setTitle(e.target.value)} maxLength={300} placeholder="Add a to-do" aria-label="Add a to-do" className={inp + ' min-w-0 flex-1 basis-[180px]'} />
      {title.trim() ? <><input list="onb-people" value={who} onChange={e => setWho(e.target.value)} placeholder="Who" aria-label="Who" className={inp + ' min-w-0 flex-1 basis-[100px]'} /><input type="date" value={due} onChange={e => setDue(e.target.value)} aria-label="Due date" className={inp} /></> : null}
      <button disabled={busy || !title.trim()} className={btnP}>{busy ? <Loader2 size={14} className="animate-spin" /> : null}Add</button>
      {err ? <p role="alert" className="w-full text-[12.5px] text-rose-700">{err}</p> : null}
    </form>
  )
}

/** Every to-do on every home, and what's in the way, in one list by date. */
function Todos({ tasks, ways, cleared, rows, noTasks, today, acts, onOpen }: { tasks: BTask[]; ways: BRow[]; cleared: Record<string, BWay>; rows: BRow[]; noTasks: boolean; today: string; acts: Acts; onOpen: (key: string) => void }) {
  type Item = { id: string; title: string; due_date: string | null; t?: BTask; r?: BRow; w?: BWay }
  const items: Item[] = [...tasks.map(t => ({ id: t.id, title: t.title, due_date: t.due_date, t })), ...ways.map(r => { const w = (r.way || cleared[r.key])!; return { id: 'way' + r.key, title: w.text, due_date: w.follow || null, r, w } })]
  return (
    <div className="max-w-[860px]">
      {noTasks ? <p className="mt-3 rounded-xl border border-line bg-white p-4 text-[13.5px] text-muted">To-dos need Owner notes access. Below is what’s in the way of each home.</p> : null}
      {!items.length ? <p className="mt-3 rounded-xl border border-line bg-white p-6 text-center text-[13.5px] text-muted">Nothing here.</p> : null}
      {(['late', 'today', 'week', 'later', 'none'] as DueGroup[]).map(g => { const xs = sortTodos(items).filter(x => dueGroup(x.due_date, today) === g); return xs.length ? (
        <section key={g} className="mb-5">
          <h2 className={'mb-2 mt-3 text-[13.5px] font-semibold ' + (g === 'late' ? 'text-rose-700' : 'text-ink')}>{DUE_TITLES[g]} <span className="font-normal text-muted">{xs.length}</span></h2>
          <ul className="rounded-xl border border-line bg-white px-3.5">{xs.map(x => x.t ? <TaskLine key={x.id} t={x.t} today={today} acts={acts} home={rows.find(r => r.key === x.t!.row)?.name || x.t.property || x.t.owner_name} onOpen={x.t.row ? () => onOpen(x.t!.row!) : undefined} />
            : <li key={x.id} className="flex items-start gap-1 border-b border-line/70 last:border-0"><Box on={!x.r!.way} label={x.title} onClick={() => { acts.way(x.r!, x.r!.way ? { text: '', who: '', follow: '' } : x.w!).catch(() => { /* said at the top */ }) }} />
              <div className="min-w-0 flex-1 py-2.5"><p className={'text-[14px] ' + (x.r!.way ? 'font-medium text-ink' : 'text-muted line-through')}>{x.title}</p><p className="text-[12.5px] text-muted"><button type="button" onClick={() => onOpen(x.r!.key)} className={link}>{x.r!.name}</button> · {x.w!.who || NOBODY}{x.r!.live ? '' : ' · in the way of going live'}</p></div>
              <DueTag due={x.due_date} today={today} done={!x.r!.way} /></li>)}</ul>
        </section>) : null })}
    </div>
  )
}
