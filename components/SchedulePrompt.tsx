'use client'
// ASK THE SCHEDULER (Jon, 2026-12-16: "a prompt feature in the scheduler: e.g. 'please assign an inspection for
// every unit at 17 West and assign it to a person'. It thinks and works, then asks: 'Would you like to assign
// 17 West 403, 407, 408, 409 to Guillermo?' and you say yes.")
//
// Type a sentence → /api/schedule/prompt reads it and plans (read-only) → this shows the question and the list:
// unit, proposed day and why ("checkout Dec 18 11am", "vacant"), the person, and every unit skipped with its
// reason. Each row can be removed, re-dated (the same stay-aware picker as Add task) or given to someone else.
// NOTHING is created until Yes. Yes creates each task through /api/ops-today/add-task — the Add task sheet's own
// route, its permission check and never-assign rule — and that route records who approved.
import { useEffect, useMemo, useState } from 'react'
import { Sparkles, Loader2, X, Check, AlertTriangle } from 'lucide-react'
import { StayDatePicker } from '@/components/StayDatePicker'
import { isInspectionTask } from '@/lib/occupancy-rules'
import { questionFor, type Proposal, type ProposalRow } from '@/lib/schedule-prompt-rules'
import type { PlanTab } from '@/lib/task-tabs-rules'

type Person = { id: number; name: string; departments: string[] }
type Row = ProposalRow & { keep: boolean; personId: number | null; state?: 'busy' | 'done' | 'fail'; msg?: string }
type Plan = Proposal & { reader: 'model' | 'keywords'; model?: string; intent: { building: string | null } }

export function SchedulePrompt({ tab, placeholder, onCreated }: { tab?: PlanTab; placeholder?: string; onCreated?: () => void } = {}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [plan, setPlan] = useState<Plan | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [title, setTitle] = useState('')
  const [roster, setRoster] = useState<Person[]>([])
  const [running, setRunning] = useState(false)
  const [finished, setFinished] = useState(false)

  useEffect(() => {
    if (!plan || roster.length) return
    fetch('/api/breezeway/people', { cache: 'no-store' }).then(r => r.json()).then(j => setRoster(Array.isArray(j.people) ? j.people : [])).catch(() => {})
  }, [plan, roster.length])

  const ask = async () => {
    if (text.trim().length < 4 || busy) return
    setBusy(true); setErr(''); setPlan(null); setRows([]); setFinished(false)
    try {
      const r = await fetch('/api/schedule/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: text.trim(), ...(tab ? { tab } : {}) }) })
      const j = await r.json().catch(() => null)
      if (!j || !j.ok) throw new Error((j && (j.error || j.message)) || 'The scheduler could not plan that.')
      const p = j as Plan
      setPlan(p); setTitle(p.title)
      setRows(p.rows.map(x => ({ ...x, keep: !x.skip && !!x.date, personId: p.assignee ? p.assignee.id : null })))
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setBusy(false) }
  }

  const live = rows.filter(r => r.keep && r.date && !r.skip)
  const skipped = rows.filter(r => r.skip)
  // The question follows the edits: removed rows leave it, one person for all reads as "to <name>".
  const question = useMemo(() => {
    if (!plan) return ''
    const ids = Array.from(new Set(live.map(r => r.personId)))
    const one = ids.length === 1 && ids[0] != null ? roster.find(p => p.id === ids[0]) || (plan.assignee && plan.assignee.id === ids[0] ? plan.assignee : null) : null
    return questionFor({ rows: live, noun: plan.noun, assignee: one ? { id: one.id, name: one.name } : null }, plan.intent?.building || null)
  }, [plan, live, roster])

  const setRow = (i: number, patch: Partial<Row>) => setRows(rs => rs.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  const everyone = (id: number | null) => setRows(rs => rs.map(r => ({ ...r, personId: id })))

  const yes = async () => {
    if (!plan || running || !live.length || !title.trim()) return
    setRunning(true)
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]
      if (!r.keep || !r.date || r.skip || r.state === 'done') continue
      setRow(i, { state: 'busy', msg: '' })
      try {
        const res = await fetch('/api/ops-today/add-task', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            listingId: r.listingId, title: title.trim(), department: plan.department, priority: plan.priority, date: r.date,
            assigneeIds: r.personId != null ? [r.personId] : [],
            // The tab's template: its Breezeway checklist travels with the task (the "format we want").
            ...(plan.templateId ? { templateId: plan.templateId } : {}),
            description: 'Scheduled for ' + r.date + ' — ' + r.why + '.',
            ...(plan.department === 'maintenance' ? { troubleshoot: '' } : {}),
            origin: 'scheduler-prompt',
          }),
        })
        const j = await res.json().catch(() => null)
        if (!res.ok || !j || !j.ok) throw new Error((j && (j.error || j.message)) || 'Could not create')
        setRow(i, { state: 'done', msg: '#' + j.taskId + (j.assigned === false ? ' · created, but the assignment failed' : '') })
      } catch (e: any) { setRow(i, { state: 'fail', msg: String(e?.message || e) }) }
    }
    setRunning(false); setFinished(true)
    try { window.dispatchEvent(new CustomEvent('task:added')) } catch { /* SSR */ }
    if (onCreated) onCreated()
  }
  const cancel = () => { setPlan(null); setRows([]); setErr(''); setFinished(false) }

  return (
    <div className="mb-3 rounded-2xl border border-line bg-white">
      <div className="flex items-center gap-2 px-3 py-2">
        <Sparkles size={14} className="text-brand-600 shrink-0" />
        <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ask() }}
          placeholder={placeholder || 'Ask the scheduler… e.g. an inspection for every unit at 17 West to Guillermo next week'}
          className="flex-1 min-w-0 bg-transparent outline-none text-[13px] text-ink placeholder:text-muted" aria-label="Ask the scheduler" />
        <button onClick={ask} disabled={busy || text.trim().length < 4}
          className="rounded-lg bg-ink text-white px-3 py-1.5 text-[12px] font-bold disabled:opacity-40 inline-flex items-center gap-1">
          {busy && <Loader2 size={11} className="animate-spin" />} {busy ? 'Thinking…' : 'Go'}
        </button>
      </div>
      {err && <p className="px-3 pb-2 text-[12px] text-rose-700">{err}</p>}
      {plan && (
        <div className="border-t border-line px-3 py-2.5">
          <p className="text-[14px] font-bold text-ink">{finished ? 'Done.' : question}</p>
          <p className="text-[11.5px] text-muted mt-0.5">
            {plan.window.label} · {plan.department} · read by {plan.reader === 'model' ? 'AI' : 'keywords'} · nothing is created until you press Yes
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="text-[11px] text-muted">Task</label>
            <input value={title} onChange={e => setTitle(e.target.value)} disabled={running || finished} className="rounded-lg border border-line px-2 py-1 text-[12px] min-w-[220px] flex-1" />
            <label className="text-[11px] text-muted">Everyone to</label>
            <select disabled={running || finished} onChange={e => everyone(e.target.value ? Number(e.target.value) : null)} value=""
              className="rounded-lg border border-line bg-white px-1.5 py-1 text-[12px]">
              <option value="">— pick —</option>
              {roster.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          {plan.assigneeNote && <p className="mt-1.5 text-[11.5px] text-amber-700">{plan.assigneeNote}</p>}
          {plan.notes.map((n, i) => <p key={i} className="mt-1 text-[11.5px] text-muted">{n}</p>)}
          <div className="mt-2 rounded-xl border border-line divide-y divide-line">
            {rows.map((r, i) => r.skip ? null : (
              <div key={r.listingId} className={'flex flex-wrap items-center gap-2 px-2.5 py-1.5 ' + (!r.keep ? 'opacity-40' : '')}>
                <span className="text-[12.5px] font-semibold text-ink w-[150px] truncate" title={r.unit}>{r.unit}</span>
                <StayDatePicker listingId={r.listingId} value={r.date || ''} onChange={d => setRow(i, { date: d, why: 'picked by hand' })} className="w-[230px]" label={'Date for ' + r.unit} inspection={isInspectionTask(title, plan.department)} />
                <span className="text-[11px] text-muted min-w-[120px]">{r.why}</span>
                <select value={r.personId ?? ''} disabled={running || r.state === 'done'} onChange={e => setRow(i, { personId: e.target.value ? Number(e.target.value) : null })}
                  className="rounded-lg border border-line bg-white px-1.5 py-1 text-[12px] max-w-[160px]">
                  <option value="">Unassigned</option>
                  {plan.assignee && !roster.some(p => p.id === plan.assignee!.id) && <option value={plan.assignee.id}>{plan.assignee.name}</option>}
                  {roster.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <span className="ml-auto inline-flex items-center gap-1.5 text-[11px]">
                  {r.state === 'busy' && <Loader2 size={11} className="animate-spin text-muted" />}
                  {r.state === 'done' && <span className="text-emerald-700 inline-flex items-center gap-0.5"><Check size={11} />{r.msg}</span>}
                  {r.state === 'fail' && <span className="text-rose-700">{r.msg}</span>}
                  {!r.state && <button onClick={() => setRow(i, { keep: !r.keep })} disabled={running} title={r.keep ? 'Leave this unit out' : 'Put it back'} className="text-muted hover:text-rose-600"><X size={13} /></button>}
                </span>
              </div>
            ))}
            {skipped.map(r => (
              <div key={r.listingId} className="flex items-center gap-2 px-2.5 py-1.5 bg-app/40">
                <AlertTriangle size={11} className="text-amber-600 shrink-0" />
                <span className="text-[12px] font-semibold text-ink w-[150px] truncate" title={r.unit}>{r.unit}</span>
                <span className="text-[11.5px] text-muted">Skipped — {r.skip}</span>
              </div>
            ))}
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            {!finished && <button onClick={yes} disabled={running || !live.length || !title.trim()}
              className="rounded-lg bg-brand-600 text-white px-4 py-1.5 text-[12.5px] font-bold disabled:opacity-40 inline-flex items-center gap-1">
              {running && <Loader2 size={11} className="animate-spin" />} Yes, create {live.length} task{live.length === 1 ? '' : 's'}
            </button>}
            <button onClick={cancel} disabled={running} className="rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-semibold text-muted hover:text-ink">{finished ? 'Close' : 'Cancel'}</button>
          </div>
        </div>
      )}
    </div>
  )
}
