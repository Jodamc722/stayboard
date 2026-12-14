'use client'
// /learning (Learning PR 2): three tabs. Proposed (approve, edit then approve, reject with a reason, snooze, undo
// the same day), Live rules (retire, undo the same day) and Scoreboard (the PR 1 summary card plus per-agent weeks).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { LearningSummaryCard } from './LearningSummaryCard'
import { LearningAgents } from './LearningAgents'

type Verdict = { risk: 'jon' | 'team'; who: string; reasons: string[] }
type Ev = { id: string; at: string; action: string; proposed: string | null; final: string | null; by: string | null; diff: number | null }
type Proposal = { id: string; text: string; why: string | null; scope: string; agent: string; feature: string; specialist: string | null; specialistLabel: string | null; from: string; at: string; verdict: Verdict; canDecide: boolean; snoozedUntil: string | null; evidence: Ev[]; people: string[] }
type Rule = { id: string; text: string; scope: string; agent: string; specialist: string | null; source: string; approver: string | null; approvedAt: string | null; hits: number; uses: number; fromProposal: boolean; canRetire: boolean }
type Score = { agent: string; weeks: { week: string; n: number; approved: number; edited: number; rejected: number; meanDiff: number | null; approvalPct: number | null }[] }

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : '')
const WHO: Record<string, string> = { jon: 'Jon', ccs: 'Jon or a Customer Care teacher', ops: 'Jon or an Ops teacher', admin: 'Jon or an Admin teacher' }
const post = async (url: string, body: any) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const d = await r.json().catch(() => ({})); return { ok: r.ok && d.ok !== false, error: d.error || d.message } }

export function LearningPage({ isJon }: { isJon: boolean }) {
  // Agents first (Jon 2026-12-14: "We should be able to see it all"); ?tab= opens another tab.
  const [tab, setTab] = useState<'agents' | 'proposed' | 'live' | 'score'>('agents')
  useEffect(() => { const t = new URLSearchParams(window.location.search).get('tab'); if (t === 'proposed' || t === 'live' || t === 'score' || t === 'agents') setTab(t) }, [])
  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      <h1 className="text-[20px] font-semibold text-ink">Learning</h1>
      <p className="text-[13px] text-muted mt-1">Rules the agents learned from the team’s edits. Nothing here reaches an agent until a person approves it. Money, refunds, owners, codes, legal and claims are Jon’s to approve.</p>
      <div className="flex gap-2 mt-4 border-b border-line overflow-x-auto">
        {([['agents', 'Agents'], ['proposed', 'Proposed'], ['live', 'Live rules'], ['score', 'Edit scores']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`px-3 py-2 text-[13px] -mb-px border-b-2 ${tab === k ? 'border-ink text-ink font-semibold' : 'border-transparent text-muted'}`}>{l}</button>
        ))}
      </div>
      <div className="mt-4">
        {tab === 'agents' && <LearningAgents />}
        {tab === 'proposed' && <Proposed />}
        {tab === 'live' && <Live />}
        {tab === 'score' && <Scoreboard isJon={isJon} />}
      </div>
    </div>
  )
}

function Proposed() {
  const [list, setList] = useState<Proposal[] | null>(null)
  const [snoozedN, setSnoozedN] = useState(0)
  const [showSnoozed, setShowSnoozed] = useState(false)
  const [note, setNote] = useState('')
  const [undo, setUndo] = useState<{ id: string; label: string } | null>(null)
  const load = useCallback(() => {
    fetch('/api/learning/proposals' + (showSnoozed ? '?snoozed=1' : '')).then(r => r.json()).then(j => { if (j?.ok) { setList(j.proposals); setSnoozedN(j.snoozed || 0) } else setNote(j?.message || j?.error || 'Could not load.') }).catch(() => setNote('Could not load.'))
  }, [showSnoozed])
  useEffect(() => { load() }, [load])
  const groups = useMemo(() => {
    const m = new Map<string, Proposal[]>()
    for (const p of list || []) { const k = p.agent + (p.specialistLabel ? ' · ' + p.specialistLabel : ''); m.set(k, (m.get(k) || []).concat(p)) }
    return Array.from(m.entries())
  }, [list])
  const act = async (p: Proposal, op: string, extra: any = {}) => {
    setNote('')
    const r = await post('/api/learning/proposals', { op, id: p.id, ...extra })
    if (!r.ok) { setNote(r.error || 'Not done.'); return }
    if (op === 'approve' || op === 'edit' || op === 'reject') setUndo({ id: p.id, label: op === 'reject' ? 'Rejected' : 'Approved' })
    load()
  }
  if (!list) return <div className="text-[13px] text-muted">{note || 'Loading…'}</div>
  return (
    <div>
      {undo && <div className="text-[13px] mb-3">{undo.label}. <button className="underline" onClick={async () => { const r = await post('/api/learning/proposals', { op: 'undo', id: undo.id }); setNote(r.ok ? 'Undone.' : r.error || 'Could not undo.'); setUndo(null); load() }}>Undo</button></div>}
      {note && <div className="text-[13px] text-red-700 mb-3">{note}</div>}
      <div className="text-[12px] text-muted mb-3">
        {showSnoozed ? 'Snoozed proposals.' : `${list.length} waiting.`}{' '}
        {(snoozedN > 0 || showSnoozed) && <button className="underline" onClick={() => setShowSnoozed(s => !s)}>{showSnoozed ? 'Back to waiting' : `${snoozedN} snoozed`}</button>}
      </div>
      {!list.length && <div className="text-[13px] text-muted">Nothing to decide. The trainer runs nightly and proposes a rule only when 3 or more edits from 2 or more people (or 3 from Jon) point the same way.</div>}
      {groups.map(([g, items]) => (
        <div key={g} className="mb-5">
          <div className="text-[12px] uppercase tracking-wide text-muted mb-2">{g}</div>
          {items.map(p => <ProposalCard key={p.id} p={p} act={act} />)}
        </div>
      ))}
    </div>
  )
}

function ProposalCard({ p, act }: { p: Proposal; act: (p: Proposal, op: string, extra?: any) => void }) {
  const [edit, setEdit] = useState<string | null>(null)
  const [reason, setReason] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-xl border border-line p-3 mb-2">
      <div className="flex items-start gap-2">
        <div className="flex-1">
          {edit == null ? <div className="text-[14px] text-ink">{p.text}</div>
            : <textarea className="w-full border border-line rounded p-2 text-[14px]" rows={2} value={edit} onChange={e => setEdit(e.target.value)} />}
          {p.why && <div className="text-[12px] text-muted mt-1">{p.why}</div>}
          <div className="text-[11px] text-muted mt-1">
            {p.from === 'agent-thread' ? 'Sent by an agent thread' : `From ${p.evidence.length} edits`}{p.people.length ? ' by ' + p.people.join(', ') : ''} · {day(p.at)}{p.scope !== 'portfolio' ? ' · ' + p.scope.replace(/^building:/, '') : ''}
          </div>
        </div>
        <span className={`text-[11px] px-2 py-0.5 rounded-full whitespace-nowrap ${p.verdict.risk === 'jon' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700'}`} title={p.verdict.reasons.join(', ')}>
          {p.verdict.risk === 'jon' ? 'Jon only' + (p.verdict.reasons.length ? ': ' + p.verdict.reasons.slice(0, 2).join(', ') : '') : WHO[p.verdict.who] || 'Jon'}
        </span>
      </div>
      {p.evidence.length > 0 && <button className="text-[12px] underline mt-2" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'Show'} the edits</button>}
      {open && (
        <div className="mt-2 space-y-2">
          {p.evidence.map(e => (
            <div key={e.id} className="text-[12px] border-l-2 border-line pl-2">
              <div className="text-muted">{e.action} by {e.by} · {day(e.at)}{e.diff != null ? ` · changed ${Math.round(e.diff * 100)}%` : ''}</div>
              <div><span className="text-muted">Proposed: </span>{e.proposed}</div>
              {e.action !== 'rejected' && <div><span className="text-muted">Kept: </span>{e.final}</div>}
            </div>
          ))}
        </div>
      )}
      {reason != null && (
        <div className="mt-2 flex gap-2">
          <input className="flex-1 border border-line rounded px-2 py-1 text-[13px]" placeholder="Why not? (so it is not proposed again)" value={reason} onChange={e => setReason(e.target.value)} />
          <button className="text-[13px] px-3 py-1 rounded bg-red-600 text-white" onClick={() => act(p, 'reject', { reason })}>Reject</button>
          <button className="text-[13px] px-2" onClick={() => setReason(null)}>Cancel</button>
        </div>
      )}
      {p.canDecide ? (
        <div className="flex flex-wrap gap-2 mt-3">
          {edit == null ? <>
            <button className="text-[13px] px-3 py-1 rounded bg-ink text-white" onClick={() => act(p, 'approve')}>Approve</button>
            <button className="text-[13px] px-3 py-1 rounded border border-line" onClick={() => setEdit(p.text)}>Edit</button>
            <button className="text-[13px] px-3 py-1 rounded border border-line" onClick={() => setReason('')}>Reject</button>
            <button className="text-[13px] px-3 py-1 rounded border border-line" onClick={() => act(p, p.snoozedUntil ? 'unsnooze' : 'snooze')}>{p.snoozedUntil ? 'Unsnooze' : 'Snooze 7 days'}</button>
          </> : <>
            <button className="text-[13px] px-3 py-1 rounded bg-ink text-white" onClick={() => act(p, 'edit', { text: edit })}>Approve as edited</button>
            <button className="text-[13px] px-2" onClick={() => setEdit(null)}>Cancel</button>
          </>}
        </div>
      ) : <div className="text-[12px] text-muted mt-2">Waiting for {WHO[p.verdict.who] || 'Jon'}.</div>}
    </div>
  )
}

function Live() {
  const [rules, setRules] = useState<Rule[] | null>(null)
  const [q, setQ] = useState('')
  const [only, setOnly] = useState(true)
  const [note, setNote] = useState('')
  const [retired, setRetired] = useState<Rule | null>(null)
  const load = useCallback(() => { fetch('/api/learning/rules').then(r => r.json()).then(j => { if (j?.ok) setRules(j.rules); else setNote(j?.message || j?.error || 'Could not load.') }).catch(() => setNote('Could not load.')) }, [])
  useEffect(() => { load() }, [load])
  const shown = useMemo(() => (rules || []).filter(r => (!only || r.fromProposal || r.hits > 0) && (!q || r.text.toLowerCase().includes(q.toLowerCase()))), [rules, q, only])
  const groups = useMemo(() => { const m = new Map<string, Rule[]>(); for (const r of shown) m.set(r.agent, (m.get(r.agent) || []).concat(r)); return Array.from(m.entries()) }, [shown])
  if (!rules) return <div className="text-[13px] text-muted">{note || 'Loading…'}</div>
  return (
    <div>
      <div className="flex gap-3 items-center mb-3">
        <input className="border border-line rounded px-2 py-1 text-[13px] w-64" placeholder="Search rules" value={q} onChange={e => setQ(e.target.value)} />
        <label className="text-[12px] text-muted flex items-center gap-1"><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} /> Learned from edits, or used at least once</label>
        <span className="text-[12px] text-muted">{shown.length} of {rules.length}</span>
      </div>
      {retired && <div className="text-[13px] mb-3">Retired. <button className="underline" onClick={async () => { const r = await post('/api/learning/rules', { op: 'unretire', id: retired.id }); setNote(r.ok ? 'Back in use.' : r.error || 'Could not undo.'); setRetired(null); load() }}>Undo</button></div>}
      {note && <div className="text-[13px] text-red-700 mb-3">{note}</div>}
      {groups.map(([g, items]) => (
        <div key={g} className="mb-5">
          <div className="text-[12px] uppercase tracking-wide text-muted mb-2">{g}</div>
          {items.slice(0, 200).map(r => (
            <div key={r.id} className="flex gap-3 items-start border-b border-line py-2">
              <div className="flex-1">
                <div className="text-[13px] text-ink">{r.text}</div>
                <div className="text-[11px] text-muted">{r.source}{r.approver ? ' · approved by ' + r.approver : ''}{r.approvedAt ? ' · ' + day(r.approvedAt) : ''}{r.scope !== 'portfolio' ? ' · ' + r.scope.replace(/^building:/, '') : ''} · used {r.hits}×</div>
              </div>
              {r.canRetire && <button className="text-[12px] px-2 py-1 rounded border border-line" onClick={async () => { setNote(''); const x = await post('/api/learning/rules', { op: 'retire', id: r.id }); if (x.ok) { setRetired(r); load() } else setNote(x.error || 'Not retired.') }}>Retire</button>}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function Scoreboard({ isJon }: { isJon: boolean }) {
  const [rows, setRows] = useState<Score[] | null>(null)
  useEffect(() => { fetch('/api/learning/scoreboard').then(r => r.json()).then(j => setRows(j?.ok ? j.rows : [])).catch(() => setRows([])) }, [])
  return (
    <div>
      <LearningSummaryCard canEdit={isJon} />
      <div className="text-[13px] font-semibold text-ink mb-2">Per agent, by week</div>
      <div className="text-[12px] text-muted mb-2">Approved as is: the share of decisions where a person sent the draft unchanged. Edit size: how much of an edited draft was rewritten (0% to 100%).</div>
      {!rows ? <div className="text-[13px] text-muted">Loading…</div> : !rows.length ? <div className="text-[13px] text-muted">No decisions logged in the last 8 weeks yet.</div> : (
        <table className="text-[12px] w-full">
          <thead><tr className="text-muted text-left"><th className="py-1">Agent</th><th>Week of</th><th>Decisions</th><th>Approved as is</th><th>Edited</th><th>Rejected</th><th>Edit size</th></tr></thead>
          <tbody>
            {rows.flatMap(r => r.weeks.slice().reverse().map((w, i) => (
              <tr key={r.agent + w.week} className="border-t border-line">
                <td className="py-1">{i === 0 ? r.agent : ''}</td><td>{day(w.week + 'T12:00:00Z')}</td><td>{w.n}</td>
                <td>{w.approvalPct == null ? '—' : w.approvalPct + '%'}</td><td>{w.edited}</td><td>{w.rejected}</td><td>{w.meanDiff == null ? '—' : Math.round(w.meanDiff * 100) + '%'}</td>
              </tr>
            )))}
          </tbody>
        </table>
      )}
    </div>
  )
}
