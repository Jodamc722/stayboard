'use client'
// JON'S AGENT DESK (app/agents). A super to-do list (Jon, 2026-12-09: "operate like a super to do list,
// with ability for agents to review; keep tabs on owner statements, billables, emails, slack,
// onboarding") over agent_desk_tasks (migration 190). Four lists — Needs you · In progress · Coming
// up · Done — filtered by agent, area and search, sorted by priority then due date, overdue in red.
// Any task can be sent to another agent for review; the reviewer approves or asks for changes from
// its own chat. Every agent's chat is one tap away. Phone first.
// TWO VIEWS (Jon, 2026-12-09: "a feed … gives me a full break down and different view of what's going on"):
// Tasks (the lists below) and Feed (components/AgentFeed: what happened, by time, agent or area, and what
// needs him). One summary strip sits above both: done this week, open, overdue, in review, and each
// agent's open count. /agents?view=feed opens the Feed.
// ON MY BOARDS (Jon, 2026-12-11: "the agent desk and my board should combine"): this is the Agents board on /boards
// (/agents redirects there). Same tasks, statuses, feed and owner-only reads; the writes show only to the owner (canEdit),
// and every choice is a row of buttons, not a drop-down (his standing UI rule).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, ArrowUpRight, Check, ListTodo, Play, RotateCcw, Search, Trash2 } from 'lucide-react'
import { DESK_AGENTS, DESK_AREAS, DESK_PRIORITIES, DESK_STATES, deskChat, type DeskPriority, type DeskState } from '@/lib/agent-desk'
import { AgentFeed } from '@/components/AgentFeed'

type Task = {
  id: string; title: string; detail: string | null; agent: string; state: DeskState; area: string; priority: DeskPriority
  reviewer: string | null; review_state: 'pending' | 'approved' | 'changes' | null; review_note: string | null
  due: string | null; link: string | null; source: string; sort: number; created_at: string; updated_at: string; done_at: string | null
}

/** Only an https:// link becomes a link (Security review, PR 171). */
const safeLink = (u: string | null | undefined) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null)
const nameOf = (k: string | null) => (!k ? '' : k === 'jon' ? 'You' : DESK_AGENTS.find(a => a.key === k)?.name || k)
const chatOf = (k: string) => deskChat(k)
const areaOf = (k: string) => DESK_AREAS.find(a => a.key === k)?.label || 'Other'
const PRI_RANK: Record<string, number> = { now: 0, week: 1, later: 2 }
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const shortDay = (d: string | null) => {
  if (!d) return ''
  const [y, m, dd] = d.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, dd).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
const REVIEW_LABEL: Record<string, string> = { pending: 'waiting for review', approved: 'approved', changes: 'changes asked' }
const REVIEW_TONE: Record<string, string> = { pending: 'bg-amber-50 text-amber-800', approved: 'bg-emerald-50 text-emerald-800', changes: 'bg-rose-50 text-rose-800' }
const chipCls = (on: boolean) => 'shrink-0 rounded-full border px-2.5 py-1 text-[12px] font-semibold whitespace-nowrap ' + (on ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line hover:border-ink')
const STRIP = 'flex gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible pb-1 -mx-1 px-1'

export function AgentDeskView({ canEdit = true, embedded = false }: { canEdit?: boolean; embedded?: boolean } = {}) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [ready, setReady] = useState(true)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [view, setView] = useState<'tasks' | 'feed'>('tasks')
  useEffect(() => { try { if (new URLSearchParams(window.location.search).get('view') === 'feed') setView('feed') } catch { /* server */ } }, [])
  const pickView = (v: 'tasks' | 'feed') => {
    setView(v)
    try { const u = new URL(window.location.href); if (v === 'feed') u.searchParams.set('view', 'feed'); else u.searchParams.delete('view'); window.history.replaceState(null, '', u.toString()) } catch { /* fine */ }
  }
  const [tab, setTab] = useState<DeskState>('needs')
  const [who, setWho] = useState('all')
  const [area, setArea] = useState('all')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [reviewFor, setReviewFor] = useState<string | null>(null)
  const [f, setF] = useState({ title: '', agent: 'jon', area: 'other', priority: 'week' as DeskPriority, due: '', reviewer: '' })

  const load = useCallback(async () => {
    try {
      const j = await fetch('/api/agent-desk', { cache: 'no-store' }).then(r => r.json())
      if (!j.ok) throw new Error(j.error || 'Could not load tasks.')
      setReady(j.ready !== false); setTasks(j.tasks || []); setErr(null)
    } catch (e: any) { setErr(e?.message || 'Could not load tasks.') } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const post = async (body: any, key: string) => {
    setBusy(key)
    try {
      const j = await fetch('/api/agent-desk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json())
      if (!j.ok) throw new Error(j.error || 'That did not save.')
      await load(); return true
    } catch (e: any) { setErr(e?.message || 'That did not save.'); return false } finally { setBusy(null) }
  }

  const today = todayKey()
  const late = useCallback((t: Task) => t.state !== 'done' && !!t.due && t.due < today, [today])
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    return tasks.filter(t => (who === 'all' || t.agent === who || t.reviewer === who) && (area === 'all' || t.area === area)
      && (!s || (t.title + ' ' + (t.detail || '')).toLowerCase().includes(s)))
  }, [tasks, who, area, q])
  const counts = useMemo(() => {
    const c: Record<string, number> = { needs: 0, doing: 0, next: 0, done: 0 }
    for (const t of filtered) c[t.state] = (c[t.state] || 0) + 1
    return c
  }, [filtered])
  const list = useMemo(() => {
    const xs = filtered.filter(t => t.state === tab)
    if (tab === 'done') return xs.sort((a, b) => String(b.done_at || b.updated_at).localeCompare(String(a.done_at || a.updated_at)))
    return xs.sort((a, b) => (PRI_RANK[a.priority] ?? 1) - (PRI_RANK[b.priority] ?? 1)
      || String(a.due || '9999').localeCompare(String(b.due || '9999')) || a.sort - b.sort)
  }, [filtered, tab])
  const open = tasks.filter(t => t.state !== 'done')
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString()
  const stats = {
    doneWeek: tasks.filter(t => t.state === 'done' && String(t.done_at || '') >= weekAgo).length,
    open: open.length, late: open.filter(late).length, review: open.filter(t => t.review_state === 'pending').length,
  }
  const openByAgent = useMemo(() => {
    const c: Record<string, { open: number; late: number }> = {}
    for (const t of tasks) if (t.state !== 'done') { const x = (c[t.agent] = c[t.agent] || { open: 0, late: 0 }); x.open++; if (late(t)) x.late++ }
    return c
  }, [tasks, late])

  const add = async () => {
    const t = f.title.trim(); if (!t) return
    const ok = await post({ action: 'add', title: t, agent: f.agent, area: f.area, priority: f.priority, due: f.due || null, reviewer: f.reviewer || null }, 'add')
    if (ok) setF(x => ({ ...x, title: '', due: '' }))
  }

  return (
    <div className="max-w-4xl">
      <div className="flex items-end justify-between gap-3 flex-wrap mb-3">
        <div>
          {embedded ? <h2 className="text-[18px] font-bold text-ink">Agents</h2> : <h1 className="text-[22px] font-bold text-ink">Agent desk</h1>}
          <p className="text-[13px] text-muted">Your to-do list across the agent team. Tell the Chief of Staff a task and it hands the work out.{!canEdit ? ' View only.' : ''}</p>
        </div>
        <a href={chatOf('eve') || '#'} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-ink text-white px-3 py-2 text-[13px] font-semibold">Ask Chief of Staff <ArrowUpRight size={14} /></a>
      </div>

      <div className="mb-2 grid grid-cols-2 sm:grid-cols-4 gap-2">
        {([['Done this week', stats.doneWeek, 'text-emerald-700'], ['Open', stats.open, 'text-ink'], ['Overdue', stats.late, 'text-rose-700'], ['In review', stats.review, 'text-amber-700']] as const).map(([l, n, c]) => (
          <div key={l} className="rounded-xl border border-line bg-white px-3 py-2">
            <div className={'text-[20px] font-bold tabular-nums ' + c}>{n}</div>
            <div className="text-[11.5px] text-muted">{l}</div>
          </div>
        ))}
      </div>
      <div className="mb-4 flex gap-1.5 overflow-x-auto pb-1" aria-label="Open tasks by agent">
        <button onClick={() => { setWho('all'); pickView('tasks') }} className={'shrink-0 rounded-full border px-2.5 py-1 text-[12px] font-semibold ' + (who === 'all' ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line hover:border-ink')}>Everyone</button>
        {[{ key: 'jon', name: 'You' }, ...DESK_AGENTS].filter(a => openByAgent[a.key] || who === a.key).map(a => {
          const c = openByAgent[a.key] || { open: 0, late: 0 }
          return (
            <button key={a.key} onClick={() => { setWho(who === a.key ? 'all' : a.key); pickView('tasks') }} title={`${a.name}: ${c.open} open${c.late ? `, ${c.late} overdue` : ''}`}
              className={'shrink-0 rounded-full border px-2.5 py-1 text-[12px] font-semibold ' + (who === a.key ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line hover:border-ink')}>
              {a.name} <span className="tabular-nums opacity-70">{c.open}</span>{c.late ? <span className="ml-1 text-rose-600 tabular-nums">· {c.late} late</span> : null}
            </button>
          )
        })}
      </div>

      <div className="mb-4 inline-flex rounded-xl bg-app p-1" role="tablist" aria-label="View">
        {([['tasks', 'Tasks', <ListTodo key="i" size={14} />], ['feed', 'Feed', <Activity key="i" size={14} />]] as const).map(([k, l, icon]) => (
          <button key={k} role="tab" aria-selected={view === k} onClick={() => pickView(k)}
            className={'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-semibold ' + (view === k ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink')}>{icon} {l}</button>
        ))}
      </div>

      {view === 'feed' ? <AgentFeed tasks={tasks} /> : (<>
      {err ? <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">{err}</div> : null}
      {!ready ? <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">The task table is not set up yet (migration 190). The agent list below works already.</div> : null}

      <div className="flex gap-1.5 flex-wrap mb-2" role="tablist">
        {DESK_STATES.map(s => (
          <button key={s.key} role="tab" aria-selected={tab === s.key} title={s.hint} onClick={() => setTab(s.key)}
            className={'rounded-full px-3 py-1.5 text-[13px] font-semibold border ' + (tab === s.key ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line hover:border-ink')}>
            {s.label} <span className="tabular-nums opacity-70">{counts[s.key] || 0}</span>
          </button>
        ))}
      </div>
      <div className={STRIP + ' mb-2'} aria-label="Area">
        <button onClick={() => setArea('all')} className={chipCls(area === 'all')}>All areas</button>
        {DESK_AREAS.filter(a => area === a.key || tasks.some(t => t.area === a.key && t.state !== 'done')).map(a => <button key={a.key} onClick={() => setArea(area === a.key ? 'all' : a.key)} className={chipCls(area === a.key)}>{a.label}</button>)}
      </div>
      <label className="mb-3 flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-2">
        <Search size={14} className="text-muted" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search" className="w-full bg-transparent text-[16px] sm:text-[14px] outline-none" />
      </label>

      <ul className="rounded-2xl border border-line bg-white divide-y divide-line/70">
        {loading ? <li className="px-4 py-6 text-[13px] text-muted">Loading…</li> : null}
        {!loading && !list.length ? <li className="px-4 py-6 text-[13px] text-muted">{tab === 'needs' ? 'Nothing needs you right now.' : 'Nothing here.'}</li> : null}
        {list.map(t => {
          const chat = chatOf(t.agent)
          return (
            <li key={t.id} className={'flex items-start gap-3 px-3 sm:px-4 py-3 ' + (late(t) ? 'bg-rose-50/40' : '')}>
              <span className={'mt-1.5 h-2 w-2 shrink-0 rounded-full ' + (t.priority === 'now' ? 'bg-rose-600' : t.priority === 'week' ? 'bg-amber-500' : 'bg-line')} title={DESK_PRIORITIES.find(p => p.key === t.priority)?.label} />
              <div className="flex-1 min-w-0">
                <div className="text-[14px] font-semibold text-ink">{t.title}</div>
                {t.detail ? <p className="mt-0.5 text-[12.5px] text-ink/80 whitespace-pre-line">{t.detail}</p> : null}
                <p className="mt-1 text-[11.5px] text-muted flex flex-wrap gap-x-1.5 gap-y-0.5 items-center">
                  <span className="rounded bg-brand-50 text-brand-700 px-1.5 py-0.5 font-semibold">{areaOf(t.area)}</span>
                  {chat ? <a href={chat} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 hover:underline">{nameOf(t.agent)}</a> : <span className="font-semibold">{nameOf(t.agent)}</span>}
                  {t.due && t.state !== 'done' ? <span className={late(t) ? 'font-semibold text-rose-700' : ''}>{late(t) ? 'overdue ' : 'due '}{shortDay(t.due)}</span> : null}
                  {t.state === 'done' && t.done_at ? <span>done {shortDay(t.done_at)}</span> : null}
                  {safeLink(t.link) ? <a href={safeLink(t.link)!} target="_blank" rel="noopener noreferrer" className="hover:underline">open</a> : null}
                  {t.reviewer && t.review_state ? <span className={'rounded px-1.5 py-0.5 font-semibold ' + (REVIEW_TONE[t.review_state] || '')}>{nameOf(t.reviewer)}: {REVIEW_LABEL[t.review_state]}</span> : null}
                </p>
                {t.review_note ? <p className="mt-1 text-[12px] text-ink/80 border-l-2 border-line pl-2">{nameOf(t.reviewer)}: {t.review_note}</p> : null}
                {canEdit && reviewFor === t.id ? (
                  <div className={STRIP + ' mt-2'} aria-label="Send for review">
                    {t.reviewer ? <button disabled={!!busy} onClick={() => { setReviewFor(null); post({ action: 'update', id: t.id, reviewer: null }, t.id) }} className={chipCls(false)}>No review</button> : null}
                    {DESK_AGENTS.filter(a => a.key !== t.agent).map(a => <button key={a.key} disabled={!!busy} onClick={() => { setReviewFor(null); post({ action: 'update', id: t.id, reviewer: a.key }, t.id) }} className={chipCls(t.reviewer === a.key)}>{a.name}</button>)}
                  </div>
                ) : null}
              </div>
              {canEdit ? <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                {t.state !== 'done' ? <button disabled={!!busy} onClick={() => setReviewFor(reviewFor === t.id ? null : t.id)} title="Send to an agent for review" className={'rounded-md border px-2 py-1 text-[12px] font-semibold ' + (reviewFor === t.id ? 'border-ink text-ink' : 'border-line text-muted hover:text-ink')}>Review</button> : null}
                {t.state === 'next' ? <button disabled={!!busy} onClick={() => post({ action: 'update', id: t.id, state: 'doing' }, t.id)} title="Start" className="rounded-md border border-line p-1.5 text-muted hover:text-ink"><Play size={14} /></button> : null}
                {t.state !== 'done'
                  ? <button disabled={!!busy} onClick={() => post({ action: 'update', id: t.id, state: 'done' }, t.id)} title="Mark done" className="rounded-md border border-line p-1.5 text-emerald-700 hover:border-emerald-600"><Check size={14} /></button>
                  : <button disabled={!!busy} onClick={() => post({ action: 'update', id: t.id, state: 'needs' }, t.id)} title="Reopen" className="rounded-md border border-line p-1.5 text-muted hover:text-ink"><RotateCcw size={14} /></button>}
                <button disabled={!!busy} onClick={() => post({ action: 'delete', id: t.id }, t.id)} title="Delete" className="rounded-md p-1.5 text-muted hover:text-rose-700"><Trash2 size={14} /></button>
              </div> : null}
            </li>
          )
        })}
      </ul>

      {canEdit ? <form onSubmit={e => { e.preventDefault(); add() }} className="mt-3 rounded-2xl border border-line bg-white p-3 space-y-2">
        <div className="flex gap-2">
          <input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} placeholder="Add a task" className="w-full rounded-lg border border-line bg-white px-3 py-2 text-[16px] sm:text-[14px]" />
          <button type="submit" disabled={!f.title.trim() || busy === 'add' || !ready} className="rounded-lg bg-ink text-white px-4 py-2 text-[13px] font-semibold disabled:opacity-40">Add</button>
        </div>
        {f.title.trim() ? (<>
          <div className={STRIP} aria-label="Who does it">
            <button type="button" onClick={() => setF({ ...f, agent: 'jon' })} className={chipCls(f.agent === 'jon')}>For me</button>
            {DESK_AGENTS.map(a => <button type="button" key={a.key} onClick={() => setF({ ...f, agent: a.key })} className={chipCls(f.agent === a.key)}>{a.name}</button>)}
          </div>
          <div className={STRIP} aria-label="Area">{DESK_AREAS.map(a => <button type="button" key={a.key} onClick={() => setF({ ...f, area: a.key })} className={chipCls(f.area === a.key)}>{a.label}</button>)}</div>
          <div className="flex gap-1.5 flex-wrap items-center" aria-label="Priority and due date">
            {DESK_PRIORITIES.map(p => <button type="button" key={p.key} onClick={() => setF({ ...f, priority: p.key })} className={chipCls(f.priority === p.key)}>{p.label}</button>)}
            <input type="date" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} className="rounded-lg border border-line bg-white px-2 py-1 text-[13px]" aria-label="Due date" />
          </div>
          <div className={STRIP} aria-label="Reviewer">
            <button type="button" onClick={() => setF({ ...f, reviewer: '' })} className={chipCls(!f.reviewer)}>No review</button>
            {DESK_AGENTS.map(a => <button type="button" key={a.key} onClick={() => setF({ ...f, reviewer: a.key })} className={chipCls(f.reviewer === a.key)}>Review: {a.name}</button>)}
          </div>
        </>) : null}
        <p className="text-[11.5px] text-muted">A task you give an agent waits in Coming up until it picks it up. To start it now, tell the Chief of Staff.</p>
      </form> : null}

      </>)}

      <h2 className="mt-8 mb-2 text-[16px] font-bold text-ink">Your agents</h2>
      <ul className="rounded-2xl border border-line bg-white divide-y divide-line/70">
        {DESK_AGENTS.map(a => {
          const c = openByAgent[a.key]
          return (
            <li key={a.key} className="flex items-center gap-3 px-3 sm:px-4 py-2.5">
              <div className="flex-1 min-w-0">
                <div className="text-[14px] font-semibold text-ink">{a.name} <span className="text-[12px] font-normal text-muted">{a.role}</span></div>
                <div className="text-[11.5px] text-muted">Runs {a.runs}{c ? ` · ${c.open} open` : ''}{c && c.late ? <span className="text-rose-700 font-semibold"> · {c.late} overdue</span> : null}</div>
              </div>
              <button onClick={() => { setWho(a.key); setTab('needs'); pickView('tasks'); window.scrollTo({ top: 0, behavior: 'smooth' }) }} className="shrink-0 text-[12.5px] font-semibold text-muted hover:text-ink">Tasks</button>
              {/* An agent with no thread yet (Bea, Jon 2026-12-16) says so instead of a dead link. */}
              {chatOf(a.key)
                ? <a href={chatOf(a.key)!} target="_blank" rel="noopener noreferrer" className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12.5px] font-semibold text-ink hover:border-ink">Open chat <ArrowUpRight size={13} /></a>
                : <span className="shrink-0 rounded-lg border border-dashed border-line px-2.5 py-1.5 text-[12.5px] text-muted">Chat not set up yet</span>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
