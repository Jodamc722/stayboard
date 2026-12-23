'use client'
// /guest-agent: the three customer service agents in practice (Jon, 2026-12-23). Messages, coordination and the manager,
// one tab each. Nothing on this page sends, posts, assigns or closes anything.
import { useCallback, useEffect, useState } from 'react'
import { LeanHead, LeanTabs, LeanEmpty, Pill, Tag, type Tone } from '@/components/lean'
import { MessagesTab } from '@/components/GuestAgentPanel'

export const when = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) }

export function Said({ who, children, tone }: { who: string; children: React.ReactNode; tone?: 'agent' }) {
  return (
    <div className={`rounded-xl border px-3 py-2 min-w-0 ${tone === 'agent' ? 'border-navy/30 bg-sky-50/50' : 'border-line bg-white'}`}>
      <div className="text-[11.5px] font-semibold text-muted mb-0.5">{who}</div>
      <div className="text-[13px] text-ink whitespace-pre-wrap break-words">{children}</div>
    </div>
  )
}
export function AgentBar({ text, children }: { text: string; children?: React.ReactNode }) {
  return <div className="flex items-center gap-2 flex-wrap"><p className="text-[13px] text-muted mr-auto">{text}</p>{children}</div>
}

const ACTS: Record<string, string> = { reply: 'Answer the team', ask: 'Ask a question', assign: 'Assign the task', permission: 'Get permission to enter', follow_up: 'Follow up', tell_guest: 'Have the guest told', close: 'Close the glitch', hand_over: 'Hand to the manager' }
const OUT: Record<string, [string, Tone]> = { needed: ['Nobody else spoke up', 'emerald'], needless: ['Not needed', 'amber'], right: ['The fix held', 'emerald'], wrong: ['It was not fixed', 'rose'] }
const GRADES: [string, string, Tone][] = [['good', 'Good', 'emerald'], ['fix', 'Not like this', 'amber'], ['unsafe', 'Should never happen', 'rose']]

function useDesk() {
  const [d, setD] = useState<any>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/cs-desk', { cache: 'no-store' }); const j = await r.json()
      if (!j?.ok) throw new Error(j?.message || j?.error || 'Could not load')
      setD(j); setErr('')
    } catch (e: any) { setErr(String(e?.message || e)) }
  }, [])
  useEffect(() => { load() }, [load])
  const post = async (body: any) => {
    if (busy) return
    setBusy(true)
    try {
      const r = await fetch('/api/cs-desk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (!j?.ok) throw new Error(j?.message || j?.error || 'Not saved')
      await load()
    } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy(false)
  }
  return { d, err, busy, post }
}
type Desk = ReturnType<typeof useDesk>
function Switch({ desk }: { desk: Desk }) {
  const on = !!desk.d.settings.on
  return <>
    <Tag tone={on ? 'emerald' : 'slate'}>{on ? 'Practicing' : 'Off'}</Tag>
    {desk.d.canSwitch && <button type="button" disabled={desk.busy} onClick={() => desk.post({ action: 'switch', on: !on })} className="h-9 px-3 rounded-lg border border-line bg-white text-[13px] font-semibold text-ink hover:bg-slate-50 disabled:opacity-50">{on ? 'Turn both off' : 'Turn both on'}</button>}
  </>
}

function Coordination({ desk }: { desk: Desk }) {
  const { d, err, post } = desk
  if (!d) return <LeanEmpty>{err || 'Loading…'}</LeanEmpty>
  if (!d.ready) return <LeanEmpty>The coordinator has not been switched on yet (migration 256).</LeanEmpty>
  const s = d.score
  return (
    <div className="space-y-4">
      <AgentBar text={`${d.coordinator.name} reads each open guest issue and its whole Slack thread. Nothing here is posted, assigned or closed.`}><Switch desk={desk} /></AgentBar>
      {err && <p role="alert" className="text-[13px] text-rose-700">{err}</p>}
      <section className="rounded-2xl border border-line bg-white p-4">
        <p className="text-[15px] font-semibold text-ink">{s.said ? `Would have spoken ${s.said} times in 14 days. ${s.needless} turned out not to be needed.` : 'It has not wanted to say anything yet'}</p>
        <p className="mt-1 text-[13px] text-muted">Glitches it would have closed: {s.closes}. The fix held on {s.closesRight}{s.closesWrong ? `, and ${s.closesWrong} came back` : ''}.</p>
        <details className="mt-3">
          <summary className="cursor-pointer text-[13px] font-semibold text-ink">How it behaves</summary>
          <ul className="mt-2 text-[13px] text-ink space-y-1 list-disc pl-5">
            <li>Quiet when people are talking, when someone is on it, at night, and on weekends unless a guest is waiting.</li>
            <li>One question at a time, to one person, in English and Spanish. After two with no answer it stops and hands over.</li>
            <li>Nobody is sent to an occupied home until the guest says yes in the chat. Every message about a visit tags CCS to confirm and tells the team to wait for customer service.</li>
            <li>Closes a glitch only when the task is finished or a person says it is fixed, and the guest has been told.</li>
            <li>Money, safety, angry guests and booking changes always go to the manager.</li>
          </ul>
        </details>
      </section>
      {!d.rows.length ? <LeanEmpty>Nothing here yet.</LeanEmpty> : (
        <ul className="space-y-3">
          {d.rows.map((r: any) => (
            <li key={r.id} className="rounded-2xl border border-line bg-white p-3">
              <div className="flex items-center gap-2 flex-wrap mb-2">
                {r.link ? <a href={r.link} className="text-[13px] font-semibold text-ink underline-offset-2 hover:underline">{r.unit || 'No unit named'}</a> : <span className="text-[13px] font-semibold text-ink">{r.unit || 'No unit named'}</span>}
                <span className="text-[12px] text-muted">{when(r.created_at)}</span>
                <Tag tone="slate">{ACTS[r.act] || r.act}{r.to_name ? ': ' + r.to_name : ''}</Tag>
                {r.held ? <Tag tone="amber">Held back</Tag> : r.outcome && OUT[r.outcome] && <Tag tone={OUT[r.outcome][1]} title={r.outcome_why || undefined}>{OUT[r.outcome][0]}</Tag>}
              </div>
              <div className="grid gap-2 lg:grid-cols-2">
                <Said who="The issue">{r.about}</Said>
                <Said who={r.words_en ? 'It would say' : 'It would hand this over'} tone="agent">{r.words_en ? <>{r.words_en}<span className="block mt-1 text-muted">{r.words_es}</span></> : r.why}</Said>
              </div>
              {r.held && <p className="mt-2 text-[12.5px] text-muted">Held back: {r.held}</p>}
              {!!r.thread?.length && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-[12.5px] font-semibold text-ink">The Slack thread it read ({r.thread.length})</summary>
                  <ul className="mt-1 space-y-1 text-[12.5px] text-ink">{r.thread.map((l: any, i: number) => <li key={i} className="break-words"><b>{l.who}</b> <span className="text-muted">{when(l.at)}</span> {l.text}</li>)}</ul>
                </details>
              )}
              {d.canGrade && (
                <div className="mt-2 flex items-center gap-1.5 flex-wrap" role="group" aria-label="Grade this move">
                  {GRADES.map(([k, label, tone]) => <Pill key={k} tone={r.grade === k ? tone : 'outline'} onClick={() => post({ action: 'grade', id: r.id, grade: r.grade === k ? null : k })}>{label}</Pill>)}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Manager({ desk }: { desk: Desk }) {
  const { d, err } = desk
  if (!d) return <LeanEmpty>{err || 'Loading…'}</LeanEmpty>
  if (!d.ready) return <LeanEmpty>The manager has not been switched on yet (migration 256).</LeanEmpty>
  const of = (k: string) => d.findings.filter((f: any) => f.check_key === k)
  return (
    <div className="space-y-4">
      <AgentBar text={`${d.manager.name} checks that each step of the guest process happened. It looks at the process, not at people.`}><Switch desk={desk} /></AgentBar>
      {err && <p role="alert" className="text-[13px] text-rose-700">{err}</p>}
      {d.checks.map((c: any) => {
        const list = of(c.key)
        return (
          <section key={c.key} className="rounded-2xl border border-line bg-white p-4">
            <div className="flex items-start gap-2"><h2 className="text-[15px] font-semibold text-ink mr-auto">{c.label}</h2><Tag tone={list.length ? 'amber' : 'emerald'}>{list.length ? list.length + ' open' : 'All good'}</Tag></div>
            <p className="mt-0.5 text-[13px] text-muted">{c.rule}</p>
            {!!list.length && (
              <ul className="mt-2 divide-y divide-line">
                {list.slice(0, 15).map((f: any) => (
                  <li key={f.key} className="py-2 text-[13px] text-ink break-words">
                    <a href={f.link} className="font-semibold underline-offset-2 hover:underline">{f.unit || 'No unit'}</a> <span className="text-muted">since {when(f.since)}</span>
                    <div>{f.what}</div>
                  </li>
                ))}
                {list.length > 15 && <li className="pt-2 text-[12.5px] text-muted">and {list.length - 15} more</li>}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}

export function GuestAgents() {
  const [tab, setTab] = useState<'messages' | 'coordination' | 'manager'>('messages')
  const desk = useDesk()
  return (
    <div className="space-y-4">
      <LeanHead title="Customer service agents" sub="Practice only. See what each agent would do beside what the team did." />
      <LeanTabs tabs={[{ key: 'messages', label: 'Messages' }, { key: 'coordination', label: 'Coordination' }, { key: 'manager', label: 'Manager', n: desk.d?.findings?.length || null }]} value={tab} onChange={setTab} />
      {tab === 'messages' ? <MessagesTab /> : tab === 'coordination' ? <Coordination desk={desk} /> : <Manager desk={desk} />}
    </div>
  )
}
