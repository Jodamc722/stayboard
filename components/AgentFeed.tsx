'use client'
// THE AGENT DESK FEED (Jon, 2026-12-09: "create a feed in the agent portal / my to do list, gives me a full
// break down and different view of what's going on"). What happened across the agent team, read from
// agent_desk_events (migration 191; the Chief of Staff writes the rows from every agent's report).
//
// Four ways to read it, each for Today or This week (or everything on record):
//   All        newest first, grouped Today / Yesterday / This week / Earlier
//   By agent   one block per agent, busiest first
//   By area    one block per area (owner statements, billables, email…)
//   Needs me   open tasks waiting on Jon, plus every alert and decision
// Each row shows its kind as an icon and a badge, the agent, the area and the time; a link is a button.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowUpRight, CheckCircle2, Eye, GitPullRequest, Mail, MessageSquare, Scale, Loader2, RefreshCw } from 'lucide-react'
import { DESK_AGENTS, DESK_AREAS, FEED_KINDS, groupFeed, inWindow, type FeedEvent, type FeedKind } from '@/lib/agent-desk'

export type FeedTask = { id: string; title: string; detail: string | null; agent: string; state: string; area: string; due: string | null; link: string | null; created_at: string; updated_at: string }

/** Only an https:// link becomes a link (Security review, PR 171). */
const safeLink = (u: string | null | undefined) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null)
const KIND_ICON: Record<FeedKind, ReactNode> = {
  alert: <AlertTriangle size={14} />, decision: <Scale size={14} />, result: <CheckCircle2 size={14} />, pr: <GitPullRequest size={14} />,
  review: <Eye size={14} />, email: <Mail size={14} />, update: <MessageSquare size={14} />,
}
const kindOf = (k: string) => FEED_KINDS.find(x => x.key === k) || FEED_KINDS[FEED_KINDS.length - 1]
const nameOf = (k: string | null) => (!k ? 'Team' : k === 'jon' ? 'You' : DESK_AGENTS.find(a => a.key === k)?.name || k)
const areaOf = (k: string | null) => (!k ? null : DESK_AREAS.find(a => a.key === k)?.label || k)
const when = (iso: string) => {
  const d = new Date(iso)
  const today = new Date().toDateString() === d.toDateString()
  return today ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}
const linkLabel = (k: FeedKind) => (k === 'pr' ? 'Open PR' : k === 'email' ? 'Open draft' : 'Open')
type Sub = 'all' | 'agent' | 'area' | 'needs'
type Win = 'today' | 'week' | 'all'
const SUBS: { key: Sub; label: string }[] = [{ key: 'all', label: 'All' }, { key: 'agent', label: 'By agent' }, { key: 'area', label: 'By area' }, { key: 'needs', label: 'Needs me' }]
const WINS: { key: Win; label: string }[] = [{ key: 'today', label: 'Today' }, { key: 'week', label: 'This week' }, { key: 'all', label: 'Everything' }]
const pill = (on: boolean) => 'rounded-full px-3 py-1.5 text-[13px] font-semibold border ' + (on ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line hover:border-ink')
const seg = (on: boolean) => 'px-2.5 py-1 text-[12px] font-semibold rounded-md ' + (on ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink')

function Row({ e }: { e: FeedEvent }) {
  const k = kindOf(e.kind)
  return (
    <li className="flex items-start gap-3 px-3 sm:px-4 py-3">
      <span className={'mt-0.5 h-7 w-7 shrink-0 rounded-full inline-flex items-center justify-center ' + k.tone} aria-hidden>{KIND_ICON[k.key]}</span>
      <div className="flex-1 min-w-0">
        <div className="text-[14px] font-semibold text-ink">{e.title}</div>
        {e.detail ? <p className="mt-0.5 text-[12.5px] text-ink/80 whitespace-pre-line line-clamp-4">{e.detail}</p> : null}
        <p className="mt-1 text-[11.5px] text-muted flex flex-wrap gap-x-1.5 gap-y-0.5 items-center">
          <span className={'rounded px-1.5 py-0.5 font-semibold ' + k.tone}>{k.label}</span>
          <span className="font-semibold text-ink/80">{nameOf(e.agent)}</span>
          {areaOf(e.area) ? <span>· {areaOf(e.area)}</span> : null}
          <span>· {when(e.at)}</span>
        </p>
      </div>
      {safeLink(e.link) ? <a href={safeLink(e.link)!} target="_blank" rel="noopener noreferrer" className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink">{linkLabel(k.key)} <ArrowUpRight size={12} /></a> : null}
    </li>
  )
}
function Block({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <section className="mb-4">
      <h3 className="mb-1.5 px-1 text-[11.5px] font-bold uppercase tracking-wider text-muted">{title}{sub ? <span className="ml-1.5 normal-case tracking-normal font-medium">{sub}</span> : null}</h3>
      <ul className="rounded-2xl border border-line bg-white divide-y divide-line/70">{children}</ul>
    </section>
  )
}

export function AgentFeed({ tasks }: { tasks: FeedTask[] }) {
  const [events, setEvents] = useState<FeedEvent[]>([])
  const [ready, setReady] = useState(true)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [sub, setSub] = useState<Sub>('all')
  const [win, setWin] = useState<Win>('week')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const j = await fetch('/api/agent-desk?view=feed', { cache: 'no-store' }).then(r => r.json())
      if (!j.ok) throw new Error(j.error || 'Could not load the feed.')
      setReady(j.ready !== false); setEvents(j.events || []); setErr(null)
    } catch (e: any) { setErr(e?.message || 'Could not load the feed.') } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  const shown = useMemo(() => events.filter(e => inWindow(e.at, win)), [events, win])
  const byKey = (key: (e: FeedEvent) => string) => {
    const m = new Map<string, FeedEvent[]>()
    for (const e of shown) { const k = key(e); m.set(k, (m.get(k) || []).concat([e])) }
    return Array.from(m.entries()).sort((a, b) => b[1].length - a[1].length)
  }
  const needsTasks = tasks.filter(t => t.state === 'needs')
  const needsEvents = shown.filter(e => e.kind === 'alert' || e.kind === 'decision')

  return (
    <div>
      <div className="flex items-center gap-2 flex-wrap mb-3">
        <div className="flex gap-1.5 flex-wrap" role="tablist">
          {SUBS.map(s => <button key={s.key} role="tab" aria-selected={sub === s.key} onClick={() => setSub(s.key)} className={pill(sub === s.key)}>{s.label}{s.key === 'needs' ? <span className="ml-1 tabular-nums opacity-70">{needsTasks.length + needsEvents.length}</span> : null}</button>)}
        </div>
        <div className="ml-auto flex items-center gap-1">
          <div className="inline-flex rounded-lg bg-app p-0.5">{WINS.map(w => <button key={w.key} onClick={() => setWin(w.key)} className={seg(win === w.key)}>{w.label}</button>)}</div>
          <button onClick={load} title="Refresh" className="rounded-md border border-line p-1.5 text-muted hover:text-ink">{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}</button>
        </div>
      </div>

      {err ? <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">{err}</div> : null}
      {!ready ? <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">The feed table is not set up yet (migration 191). Tasks work already.</div> : null}

      {sub === 'needs' ? (
        <>
          <Block title="Waiting on you" sub={`${needsTasks.length} open`}>
            {!needsTasks.length ? <li className="px-4 py-4 text-[13px] text-muted">No open task waits on you.</li> : needsTasks.map(t => (
              <li key={t.id} className="flex items-start gap-3 px-3 sm:px-4 py-3">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-rose-600" />
                <div className="flex-1 min-w-0">
                  <div className="text-[14px] font-semibold text-ink">{t.title}</div>
                  {t.detail ? <p className="mt-0.5 text-[12.5px] text-ink/80 whitespace-pre-line line-clamp-3">{t.detail}</p> : null}
                  <p className="mt-1 text-[11.5px] text-muted">{nameOf(t.agent)}{areaOf(t.area) ? ' · ' + areaOf(t.area) : ''}{t.due ? ' · due ' + t.due : ''}</p>
                </div>
                {safeLink(t.link) ? <a href={safeLink(t.link)!} target="_blank" rel="noopener noreferrer" className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-semibold text-ink hover:border-ink">Open <ArrowUpRight size={12} /></a> : null}
              </li>
            ))}
          </Block>
          <Block title="Alerts and decisions" sub={WINS.find(w => w.key === win)?.label.toLowerCase()}>
            {!needsEvents.length ? <li className="px-4 py-4 text-[13px] text-muted">No alerts or decisions in this window.</li> : needsEvents.map(e => <Row key={e.id} e={e} />)}
          </Block>
        </>
      ) : loading && !events.length ? <div className="px-1 py-6 text-[13px] text-muted">Loading…</div>
        : !shown.length ? <div className="rounded-2xl border border-line bg-white px-4 py-6 text-[13px] text-muted">Nothing in this window yet.</div>
        : sub === 'all' ? groupFeed(shown).map(g => <Block key={g.key} title={g.label} sub={String(g.items.length)}>{g.items.map(e => <Row key={e.id} e={e} />)}</Block>)
        : sub === 'agent' ? byKey(e => e.agent || '').map(([k, xs]) => <Block key={k || 'none'} title={nameOf(k || null)} sub={String(xs.length)}>{xs.map(e => <Row key={e.id} e={e} />)}</Block>)
        : byKey(e => e.area || 'other').map(([k, xs]) => <Block key={k} title={areaOf(k) || 'Other'} sub={String(xs.length)}>{xs.map(e => <Row key={e.id} e={e} />)}</Block>)}
    </div>
  )
}
