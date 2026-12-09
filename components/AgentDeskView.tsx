'use client'
// JON'S AGENT DESK (app/agents). Four lists — Needs you · In progress · Coming up · Done — over
// agent_desk_tasks (migration 190), filtered by agent, with every agent's chat one tap away. Jon adds
// and moves tasks here; the agents fill and move them from their own chats. Phone first.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Check, Play, RotateCcw, Trash2 } from 'lucide-react'
import { DESK_AGENTS, DESK_STATES, type DeskState } from '@/lib/agent-desk'

type Task = {
  id: string; title: string; detail: string | null; agent: string; state: DeskState; due: string | null
  link: string | null; source: string; sort: number; created_at: string; updated_at: string; done_at: string | null
}

const nameOf = (k: string) => (k === 'jon' ? 'You' : DESK_AGENTS.find(a => a.key === k)?.name || k)
const chatOf = (k: string) => DESK_AGENTS.find(a => a.key === k)?.chat || null
const shortDay = (d: string | null) => {
  if (!d) return ''
  const [y, m, dd] = d.slice(0, 10).split('-').map(Number)
  return new Date(y, m - 1, dd).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function AgentDeskView() {
  const [tasks, setTasks] = useState<Task[]>([])
  const [ready, setReady] = useState(true)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [tab, setTab] = useState<DeskState>('needs')
  const [who, setWho] = useState<string>('all')
  const [title, setTitle] = useState('')
  const [assign, setAssign] = useState('jon')
  const [busy, setBusy] = useState<string | null>(null)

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
      await load()
    } catch (e: any) { setErr(e?.message || 'That did not save.') } finally { setBusy(null) }
  }

  const mine = useMemo(() => tasks.filter(t => who === 'all' || t.agent === who), [tasks, who])
  const counts = useMemo(() => {
    const c: Record<string, number> = { needs: 0, doing: 0, next: 0, done: 0 }
    for (const t of mine) c[t.state] = (c[t.state] || 0) + 1
    return c
  }, [mine])
  const list = useMemo(() => {
    const xs = mine.filter(t => t.state === tab)
    if (tab === 'done') return xs.sort((a, b) => String(b.done_at || b.updated_at).localeCompare(String(a.done_at || a.updated_at)))
    if (tab === 'next') return xs.sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')) || a.sort - b.sort)
    return xs.sort((a, b) => a.sort - b.sort || String(b.created_at).localeCompare(String(a.created_at)))
  }, [mine, tab])
  const openByAgent = useMemo(() => {
    const c: Record<string, number> = {}
    for (const t of tasks) if (t.state !== 'done') c[t.agent] = (c[t.agent] || 0) + 1
    return c
  }, [tasks])

  const add = async () => {
    const t = title.trim(); if (!t) return
    await post({ action: 'add', title: t, agent: assign }, 'add')
    setTitle('')
  }

  return (
    <div className="max-w-4xl">
      <div className="flex items-end justify-between gap-3 flex-wrap mb-4">
        <div>
          <h1 className="text-[22px] font-bold text-ink">Agent desk</h1>
          <p className="text-[13px] text-muted">Everything you and your agents are working on. Tell the Chief of Staff a task and it hands the work out.</p>
        </div>
        <a href={chatOf('eve') || '#'} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-ink text-white px-3 py-2 text-[13px] font-semibold">Ask Chief of Staff <ArrowUpRight size={14} /></a>
      </div>

      {err ? <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">{err}</div> : null}
      {!ready ? <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">The task table is not set up yet (migration 190). The agent list below works already.</div> : null}

      <div className="flex gap-1.5 flex-wrap mb-2" role="tablist">
        {DESK_STATES.map(s => (
          <button key={s.key} role="tab" aria-selected={tab === s.key} title={s.hint} onClick={() => setTab(s.key)}
            className={'rounded-full px-3 py-1.5 text-[13px] font-semibold border ' + (tab === s.key ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line hover:border-ink') + (s.key === 'needs' && counts.needs ? ' ring-1 ring-rose-300' : '')}>
            {s.label} <span className="tabular-nums opacity-70">{counts[s.key] || 0}</span>
          </button>
        ))}
      </div>
      <div className="flex gap-1 flex-wrap mb-3">
        {[{ key: 'all', name: 'Everyone' }, { key: 'jon', name: 'You' }, ...DESK_AGENTS].map(a => (
          <button key={a.key} onClick={() => setWho(a.key)}
            className={'rounded-md px-2 py-1 text-[12px] font-semibold ' + (who === a.key ? 'bg-brand-50 text-brand-700' : 'text-muted hover:text-ink')}>{a.name}</button>
        ))}
      </div>

      <ul className="rounded-2xl border border-line bg-white divide-y divide-line/70">
        {loading ? <li className="px-4 py-6 text-[13px] text-muted">Loading…</li> : null}
        {!loading && !list.length ? <li className="px-4 py-6 text-[13px] text-muted">{tab === 'needs' ? 'Nothing needs you right now.' : 'Nothing here.'}</li> : null}
        {list.map(t => {
          const chat = chatOf(t.agent)
          return (
            <li key={t.id} className="flex items-start gap-3 px-3 sm:px-4 py-3">
              <div className="flex-1 min-w-0">
                <div className="text-[14px] font-semibold text-ink">{t.title}</div>
                {t.detail ? <p className="mt-0.5 text-[12.5px] text-ink/80 whitespace-pre-line">{t.detail}</p> : null}
                <p className="mt-1 text-[11.5px] text-muted">
                  {chat ? <a href={chat} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 hover:underline">{nameOf(t.agent)}</a> : <span className="font-semibold">{nameOf(t.agent)}</span>}
                  {t.due ? <span> · {t.state === 'done' ? '' : 'due '}{shortDay(t.due)}</span> : null}
                  {t.state === 'done' && t.done_at ? <span> · done {shortDay(t.done_at)}</span> : null}
                  {t.link ? <> · <a href={t.link} target="_blank" rel="noopener noreferrer" className="hover:underline">open</a></> : null}
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {t.state === 'next' ? <button disabled={!!busy} onClick={() => post({ action: 'update', id: t.id, state: 'doing' }, t.id)} title="Start" className="rounded-md border border-line p-1.5 text-muted hover:text-ink"><Play size={14} /></button> : null}
                {t.state !== 'done'
                  ? <button disabled={!!busy} onClick={() => post({ action: 'update', id: t.id, state: 'done' }, t.id)} title="Mark done" className="rounded-md border border-line p-1.5 text-emerald-700 hover:border-emerald-600"><Check size={14} /></button>
                  : <button disabled={!!busy} onClick={() => post({ action: 'update', id: t.id, state: 'needs' }, t.id)} title="Reopen" className="rounded-md border border-line p-1.5 text-muted hover:text-ink"><RotateCcw size={14} /></button>}
                <button disabled={!!busy} onClick={() => post({ action: 'delete', id: t.id }, t.id)} title="Delete" className="rounded-md p-1.5 text-muted hover:text-rose-700"><Trash2 size={14} /></button>
              </div>
            </li>
          )
        })}
      </ul>

      <form onSubmit={e => { e.preventDefault(); add() }} className="mt-3 flex gap-2 flex-wrap">
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Add a task" className="flex-1 min-w-[14rem] rounded-lg border border-line bg-white px-3 py-2 text-[14px]" />
        <select value={assign} onChange={e => setAssign(e.target.value)} className="rounded-lg border border-line bg-white px-2 py-2 text-[13px]" aria-label="Who">
          <option value="jon">For me</option>
          {DESK_AGENTS.map(a => <option key={a.key} value={a.key}>{a.name}</option>)}
        </select>
        <button type="submit" disabled={!title.trim() || busy === 'add' || !ready} className="rounded-lg bg-ink text-white px-4 py-2 text-[13px] font-semibold disabled:opacity-40">Add</button>
      </form>
      <p className="mt-1 text-[11.5px] text-muted">A task you give an agent here waits in Coming up. To start it now, tell the Chief of Staff.</p>

      <h2 className="mt-8 mb-2 text-[16px] font-bold text-ink">Your agents</h2>
      <ul className="rounded-2xl border border-line bg-white divide-y divide-line/70">
        {DESK_AGENTS.map(a => (
          <li key={a.key} className="flex items-center gap-3 px-3 sm:px-4 py-2.5">
            <div className="flex-1 min-w-0">
              <div className="text-[14px] font-semibold text-ink">{a.name} <span className="text-[12px] font-normal text-muted">{a.role}</span></div>
              <div className="text-[11.5px] text-muted">Runs {a.runs}{openByAgent[a.key] ? ` · ${openByAgent[a.key]} open` : ''}</div>
            </div>
            <a href={a.chat} target="_blank" rel="noopener noreferrer" className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12.5px] font-semibold text-ink hover:border-ink">Open chat <ArrowUpRight size={13} /></a>
          </li>
        ))}
      </ul>
    </div>
  )
}
