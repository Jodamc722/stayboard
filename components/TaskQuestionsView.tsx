'use client'
// STAFF QUESTIONS ON TASKS (app/task-questions, lib/task-questions). What the crew asked with "@Stay Help" in a
// Breezeway task, the answer Customer Service drafted, and an Approve button that posts it back to the task. Below,
// task completions Customer Service prepared, each waiting for a person to confirm. Nothing posts or completes until
// someone here presses the button (Jon: nothing completes automatically).
import { useCallback, useEffect, useState } from 'react'

type Q = { id: number; task_id: string; task_name: string | null; unit: string | null; asked_by: string | null; question: string; asked_at: string | null; status: string; draft_answer: string | null; drafted_by: string | null; post_error: string | null; approved_by: string | null; approved_at: string | null }
type C = { id: number; task_id: string; task_name: string | null; unit: string | null; note: string | null; prepared_by: string; prepared_at: string; result: string | null }
const when = (s: string | null) => (s ? new Date(s).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '')
const card = 'rounded-2xl border border-line bg-white p-4'
const btn = 'rounded-full px-3 py-1.5 text-[12.5px] font-semibold'

export function TaskQuestionsView() {
  const [d, setD] = useState<{ open: Q[]; recent: Q[]; completions: C[] } | null>(null)
  const [err, setErr] = useState('')
  const [text, setText] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState('')
  const load = useCallback(() => fetch('/api/task-questions', { cache: 'no-store' }).then(r => r.json()).then(x => { if (x?.ok) { setD(x); setErr('') } else setErr(x?.error || 'Could not load.') }).catch(() => setErr('Could not load.')), [])
  useEffect(() => { load() }, [load])
  const act = async (key: string, body: any) => {
    setBusy(key); setErr('')
    const r = await fetch('/api/task-questions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json()).catch(() => null)
    setBusy('')
    if (!r?.ok) setErr(r?.error || 'That did not work.')
    load()
  }
  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-6">
      <header>
        <h1 className="font-serif text-[30px] leading-none text-ink">Staff questions</h1>
        <p className="text-[13.5px] text-muted mt-2">Questions the crew asked in a Breezeway task with <b>@Stay Help</b>. Approve an answer and it is posted to that task as you.</p>
      </header>
      {err ? <p className="text-[13px] text-red-700 font-semibold">{err}</p> : null}
      {!d ? <p className="text-[13px] text-muted">Loading…</p> : (
        <>
          <section className="space-y-3">
            <h2 className="text-[12px] uppercase tracking-wide text-muted font-semibold">Waiting ({d.open.length})</h2>
            {d.open.length ? d.open.map(q => {
              const v = text[q.id] ?? q.draft_answer ?? ''
              return (
                <div key={q.id} className={card}>
                  <p className="text-[12px] text-muted">{[q.unit, q.task_name, q.asked_by, when(q.asked_at)].filter(Boolean).join(' · ')}</p>
                  <p className="text-[15px] text-ink mt-1">{q.question}</p>
                  {q.drafted_by ? <p className="text-[11.5px] text-muted mt-2">Draft by {q.drafted_by}</p> : null}
                  <textarea rows={3} value={v} onChange={e => setText({ ...text, [q.id]: e.target.value })} placeholder="The answer the crew will see in Breezeway" className="mt-2 w-full rounded-xl border border-line px-3 py-2 text-[14px]" />
                  {q.post_error ? <p className="text-[12px] text-red-700 mt-1">Last try: {q.post_error}</p> : null}
                  <div className="flex flex-wrap gap-2 mt-2">
                    <button disabled={!!busy || !v.trim()} onClick={() => act('a' + q.id, { op: 'approve', id: q.id, answer: v })} className={btn + ' bg-ink text-white disabled:opacity-40'}>{busy === 'a' + q.id ? 'Posting…' : 'Approve and post'}</button>
                    <button disabled={!!busy || !v.trim()} onClick={() => act('d' + q.id, { op: 'draft', id: q.id, answer: v })} className={btn + ' bg-app text-ink disabled:opacity-40'}>Save draft</button>
                    <button disabled={!!busy} onClick={() => act('x' + q.id, { op: 'dismiss', id: q.id })} className={btn + ' text-muted'}>Not for us</button>
                  </div>
                </div>
              )
            }) : <p className="text-[13px] text-muted">No questions waiting.</p>}
          </section>
          <section className="space-y-3">
            <h2 className="text-[12px] uppercase tracking-wide text-muted font-semibold">Completions to confirm ({d.completions.length})</h2>
            {d.completions.length ? d.completions.map(c => (
              <div key={c.id} className={card}>
                <p className="text-[12px] text-muted">{[c.unit, 'Task ' + c.task_id, 'prepared by ' + c.prepared_by, when(c.prepared_at)].filter(Boolean).join(' · ')}</p>
                <p className="text-[15px] text-ink mt-1">{c.task_name || 'Task ' + c.task_id}</p>
                {c.note ? <p className="text-[13.5px] text-ink mt-1">{c.note}</p> : null}
                {c.result ? <p className="text-[12px] text-red-700 mt-1">Last try: {c.result}</p> : null}
                <div className="flex gap-2 mt-2">
                  <button disabled={!!busy} onClick={() => act('c' + c.id, { op: 'confirm', id: c.id })} className={btn + ' bg-ink text-white disabled:opacity-40'}>{busy === 'c' + c.id ? 'Completing…' : 'Confirm: complete in Breezeway'}</button>
                  <button disabled={!!busy} onClick={() => act('r' + c.id, { op: 'reject', id: c.id })} className={btn + ' text-muted'}>Not yet</button>
                </div>
              </div>
            )) : <p className="text-[13px] text-muted">Nothing to confirm.</p>}
          </section>
          {d.recent.length ? (
            <section className="space-y-2">
              <h2 className="text-[12px] uppercase tracking-wide text-muted font-semibold">Recently answered</h2>
              {d.recent.map(q => <div key={q.id} className="text-[13px] text-ink border-b border-line py-2"><span className="text-muted">{[q.unit, q.asked_by].filter(Boolean).join(' · ')}</span> {q.question}<br /><span className="text-muted">{q.status === 'dismissed' ? 'Not for us' : 'Answered: ' + (q.draft_answer || '')} · {q.approved_by} {when(q.approved_at)}</span></div>)}
            </section>
          ) : null}
        </>
      )}
    </div>
  )
}
