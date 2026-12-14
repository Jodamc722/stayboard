'use client'
// /learning > Agents (Learning PR B, Tess 2026-12-14). Read-only: this week's scoreboard, the work tracker (every
// finished item an agent logged, newest first, with its link and points), and each agent's training record (weekly
// test, open misses, rules, the trainer's log). Phone first: one column at 390px, tables scroll sideways.
import { useEffect, useMemo, useState } from 'react'

type Week = { agent: string; items: number; points: number; raw: number; capped: string[]; byKind: Record<string, { n: number; pts: number }>; noLink: number; tests: { pass: number; total: number }; jonMisses: number; catches: number }
type Work = { agent: string; kind: string; what: string; link: string | null; at: string; points: number }
type Agent = { agent: string; name: string; job: string; weekPoints: number; weekItems: number; lastDay: string | null; tests: { week: string | null; pass: number; partial: number; miss: number }; openMisses: number }
type Board = { today: string; week: string; lastWeek: string; board: Week[]; lastBoard: Week[]; work: Work[]; agents: Agent[]; misses: { agent: string; at: string; what: string; instead: string; source: string }[]; rules: { key: string; at: string; rule: string }[]; log: { day: string; line: string }[]; report: { week: string; summary: string } | null; empty: boolean }

const KIND: Record<string, string> = { pr: 'Code merged', ask_closed: 'Ask closed', listing: 'Listing', review_reply: 'Review reply', bz_task: 'Breezeway task', onboarding: 'Onboarding', catch: 'Catch', email: 'Email', audit: 'Audit', peer_review: 'Peer review', approved_draft: 'Approved draft', slack: 'Slack', report: 'Report', test: 'Test answer', other: 'Other' }
const d = (ymd: string) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const cap = (a: string) => a.charAt(0).toUpperCase() + a.slice(1)
/** A stored link as something to open, or null (thread ids and agent_ops numbers are records, not pages). */
const href = (l: string | null) => (l && /^https:\/\//.test(l) ? l : null)

export function LearningAgents() {
  const [b, setB] = useState<Board | null>(null)
  const [err, setErr] = useState('')
  const [who, setWho] = useState<string>('')
  const [kind, setKind] = useState<string>('')
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => { fetch('/api/learning/agents').then(r => r.json()).then(j => (j?.ok ? setB(j) : setErr(j?.message || j?.error || 'Could not load.'))).catch(() => setErr('Could not load.')) }, [])
  const nameOf = useMemo(() => new Map((b?.agents || []).map(a => [a.agent, a.name])), [b])
  const feed = useMemo(() => (b?.work || []).filter(w => (!who || w.agent === who) && (!kind || w.kind === kind)), [b, who, kind])
  if (!b) return <div className="text-[13px] text-muted">{err || 'Loading…'}</div>
  const top = b.board.slice(0, 3).map(x => `${nameOf.get(x.agent) || cap(x.agent)} ${x.points}`).join(' · ')
  const items = b.board.reduce((a, x) => a + x.items, 0)
  const catches = b.board.reduce((a, x) => a + x.catches, 0)
  const maxPts = Math.max(1, ...b.board.map(x => x.points))
  const kinds = Array.from(new Set(b.work.map(w => w.kind)))
  return (
    <div className="space-y-6">
      <div className="rounded-lg bg-[#EFE6D8] px-3 py-2 text-[13px] text-ink">
        <div className="font-semibold">Week of {d(b.week)}</div>
        <div>{items} finished items logged{catches ? `, ${catches} catches` : ''}.{top ? ` Top: ${top}.` : ''}</div>
        <div className="text-[12px] text-muted mt-1">Every finished item needs a link you can open. Each kind of work is capped at 30 points a week. A weekly test answer that passes adds 1; a mistake Jon caught costs 3.</div>
      </div>
      {b.empty && <div className="text-[13px] text-muted">Nothing synced yet. The trainer loads each day’s work logs and the weekly test here.</div>}

      <section>
        <h2 className="text-[15px] font-semibold text-[#0A175F] border-b-2 border-[#EFE6D8] pb-1 mb-2">Scoreboard</h2>
        {!b.board.length ? <div className="text-[13px] text-muted">No finished work logged this week yet.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] min-w-[340px]">
              <thead><tr className="text-[11px] uppercase tracking-wide text-muted text-left"><th className="py-1 pr-2">Agent <span className="normal-case tracking-normal">(tap for detail)</span></th><th className="pr-2 text-right">Items</th><th className="pr-2 text-right">Points</th><th className="w-[30%]"></th><th className="text-right">Tests</th></tr></thead>
              <tbody>
                {b.board.flatMap(x => {
                  const row = (
                    <tr key={x.agent} className="border-t border-line align-top cursor-pointer" onClick={() => setOpen(open === x.agent ? null : x.agent)}>
                      <td className="py-1.5 pr-2 font-medium">{nameOf.get(x.agent) || cap(x.agent)}</td>
                      <td className="pr-2 text-right tabular-nums">{x.items}</td>
                      <td className={`pr-2 text-right tabular-nums font-semibold ${x.points < 0 ? 'text-red-700' : ''}`}>{x.points}</td>
                      <td className="pt-2.5"><div className="h-2 rounded bg-[#0A175F]" style={{ width: `${Math.max(0, Math.round((x.points / maxPts) * 100))}%` }} /></td>
                      <td className="text-right tabular-nums text-muted">{x.tests.total ? `${x.tests.pass}/${x.tests.total}` : '—'}</td>
                    </tr>
                  )
                  if (open !== x.agent) return [row]
                  return [row, (
                    <tr key={x.agent + ':more'}><td colSpan={5} className="pb-2 text-[12px] text-muted">
                      {Object.entries(x.byKind).sort((p, q) => q[1].pts - p[1].pts).map(([k, v]) => `${KIND[k] || k}: ${v.n} for ${v.pts}`).join(' · ')}
                      {x.capped.length ? ` · capped at 30: ${x.capped.map(k => KIND[k] || k).join(', ')}` : ''}{x.noLink ? ` · ${x.noLink} with no link (0 points)` : ''}{x.jonMisses ? ` · ${x.jonMisses} corrected by Jon (−3 each)` : ''}
                    </td></tr>
                  )]
                })}
              </tbody>
            </table>
            {!!b.lastBoard.length && <div className="text-[12px] text-muted mt-2">Last week: {b.lastBoard.slice(0, 5).map(x => `${nameOf.get(x.agent) || cap(x.agent)} ${x.points}`).join(' · ')}</div>}
          </div>
        )}
      </section>

      <section>
        <h2 className="text-[15px] font-semibold text-[#0A175F] border-b-2 border-[#EFE6D8] pb-1 mb-2">Work tracker</h2>
        <div className="flex flex-wrap gap-2 mb-2 text-[13px]">
          <select value={who} onChange={e => setWho(e.target.value)} className="border border-line rounded px-2 py-1 bg-white"><option value="">All agents</option>{b.agents.map(a => <option key={a.agent} value={a.agent}>{a.name}</option>)}</select>
          <select value={kind} onChange={e => setKind(e.target.value)} className="border border-line rounded px-2 py-1 bg-white"><option value="">All kinds</option>{kinds.map(k => <option key={k} value={k}>{KIND[k] || k}</option>)}</select>
          <span className="text-muted self-center">{feed.length} items, last 3 weeks</span>
        </div>
        {!feed.length ? <div className="text-[13px] text-muted">No items.</div> : (
          <ul className="divide-y divide-line">
            {feed.slice(0, 200).map((w, i) => {
              const h = href(w.link)
              return (
                <li key={i} className="py-2 text-[13px] flex gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-[11px] text-muted">{d(w.at)} · {nameOf.get(w.agent) || cap(w.agent)} · {KIND[w.kind] || w.kind}</div>
                    <div className="break-words">{h ? <a href={h} target="_blank" rel="noopener noreferrer" className="underline decoration-line">{w.what}</a> : w.what}</div>
                    {!h && w.link && <div className="text-[11px] text-muted break-all">{w.link}</div>}
                  </div>
                  <div className={`tabular-nums text-right w-8 shrink-0 ${w.points ? 'text-[#1f7a4d] font-semibold' : 'text-muted'}`}>{w.points ? `+${w.points}` : '0'}</div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section>
        <h2 className="text-[15px] font-semibold text-[#0A175F] border-b-2 border-[#EFE6D8] pb-1 mb-2">Agents</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px] min-w-[340px]">
            <thead><tr className="text-[11px] uppercase tracking-wide text-muted text-left"><th className="py-1 pr-2">Agent</th><th className="pr-2">Last test</th><th className="pr-2 text-right">Open misses</th><th className="text-right">Last item</th></tr></thead>
            <tbody>
              {b.agents.map(a => (
                <tr key={a.agent} className="border-t border-line align-top">
                  <td className="py-1.5 pr-2"><div className="font-medium">{a.name}</div>{a.job && <div className="text-[12px] text-muted">{a.job}</div>}</td>
                  <td className="pr-2 whitespace-nowrap">{a.tests.week ? <><span className="text-[#1f7a4d]">{a.tests.pass}✓</span> {a.tests.partial ? <span className="text-amber-700">{a.tests.partial}~ </span> : null}{a.tests.miss ? <span className="text-red-700">{a.tests.miss}✗</span> : null}</> : <span className="text-muted">—</span>}</td>
                  <td className="pr-2 text-right tabular-nums">{a.openMisses || <span className="text-muted">0</span>}</td>
                  <td className="text-right text-muted whitespace-nowrap">{a.lastDay ? d(a.lastDay) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {!!b.misses.length && (
        <section>
          <h2 className="text-[15px] font-semibold text-[#0A175F] border-b-2 border-[#EFE6D8] pb-1 mb-2">Open misses</h2>
          <ul className="divide-y divide-line text-[13px]">
            {b.misses.map((m, i) => <li key={i} className="py-2"><div className="text-[11px] text-muted">{d(m.at)} · {nameOf.get(m.agent) || cap(m.agent)} · from {m.source}</div><div>{m.what}</div>{m.instead && <div className="text-muted">Instead: {m.instead}</div>}</li>)}
          </ul>
        </section>
      )}

      {!!b.rules.length && (
        <section>
          <h2 className="text-[15px] font-semibold text-[#0A175F] border-b-2 border-[#EFE6D8] pb-1 mb-2">Team rules</h2>
          <ul className="divide-y divide-line text-[13px]">{b.rules.map(r => <li key={r.key} className="py-2"><span className="text-[11px] text-muted">{d(r.at)}</span> {r.rule}</li>)}</ul>
        </section>
      )}

      {(b.report || !!b.log.length) && (
        <section>
          <h2 className="text-[15px] font-semibold text-[#0A175F] border-b-2 border-[#EFE6D8] pb-1 mb-2">Trainer</h2>
          {b.report && <div className="text-[13px] mb-2"><span className="font-medium">Week of {d(b.report.week)}:</span> {b.report.summary}</div>}
          <ul className="text-[13px] space-y-1">{b.log.map(l => <li key={l.day}><span className="text-[11px] text-muted">{d(l.day)}</span> {l.line}</li>)}</ul>
        </section>
      )}
    </div>
  )
}
