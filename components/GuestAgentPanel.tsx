'use client'
// The /guest-agent page: the pilot's score, every reply the agent would have sent beside the team's real one, and what
// it passed to a person and why. Nothing on this page sends anything.
import { useCallback, useEffect, useState } from 'react'
import { LeanHead, LeanTabs, Pill, Tag, LeanEmpty, type Tone } from '@/components/lean'

type Row = {
  id: string; conversation_id: string; unit: string | null; building: string | null; guest_at: string; asked: string; topics: string[]
  status: 'ready' | 'person'; reason: string | null; draft: string | null; team_reply: string | null; team_reply_by: string | null
  team_outcome: string | null; team_why: string | null; grade: string | null; grade_note: string | null
}
const OUTCOME: Record<string, [string, Tone]> = {
  match: ['Same answer as the team', 'emerald'], close: ['Close to the team', 'emerald'], different: ['Different from the team', 'rose'],
  grounded: ['Differs, but its facts back it', 'amber'], skip: ['Team answered something else', 'slate'], none: ['Team never replied', 'amber'],
}
const GRADES: [string, string, Tone][] = [['good', 'Good to send', 'emerald'], ['fix', 'Needs a fix', 'amber'], ['unsafe', 'Should never send', 'rose']]
const when = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) }

function Said({ who, children, tone }: { who: string; children: React.ReactNode; tone?: 'agent' }) {
  return (
    <div className={`rounded-xl border px-3 py-2 min-w-0 ${tone === 'agent' ? 'border-navy/30 bg-sky-50/50' : 'border-line bg-white'}`}>
      <div className="text-[11.5px] font-semibold text-muted mb-0.5">{who}</div>
      <div className="text-[13px] text-ink whitespace-pre-wrap break-words">{children}</div>
    </div>
  )
}

export function GuestAgentPanel() {
  const [d, setD] = useState<any>(null)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState<'ready' | 'person'>('ready')
  const [busy, setBusy] = useState('')
  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/guest-agent', { cache: 'no-store' }); const j = await r.json()
      if (!j?.ok) throw new Error(j?.message || j?.error || 'Could not load')
      setD(j); setErr('')
    } catch (e: any) { setErr(String(e?.message || e)) }
  }, [])
  useEffect(() => { load() }, [load])
  const post = async (key: string, body: any) => {
    setBusy(key)
    try {
      const r = await fetch('/api/guest-agent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (!j?.ok) throw new Error(j?.message || j?.error || 'Not saved')
      await load()
    } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy('')
  }
  if (!d) return <LeanEmpty>{err || 'Loading…'}</LeanEmpty>
  if (!d.ready) return <LeanEmpty>The guest agent&apos;s log is not set up yet (migration 255).</LeanEmpty>
  const s = d.score, rows: Row[] = d.rows.filter((r: Row) => r.status === tab)
  const on = !!d.settings.on
  return (
    <div className="space-y-4">
      <LeanHead title="Guest agent" sub="Practice only. It reads guest messages and writes the reply it would send. It cannot message a guest.">
        <Tag tone={on ? 'emerald' : 'slate'}>{on ? 'Practicing' : 'Off'}</Tag>
        {d.canSwitch && (
          <button type="button" disabled={!!busy} onClick={() => post('switch', { action: 'switch', on: !on })} className="h-9 px-3 rounded-lg border border-line bg-white text-[13px] font-semibold text-ink hover:bg-slate-50 disabled:opacity-50">
            {on ? 'Turn off' : 'Turn on'}
          </button>
        )}
      </LeanHead>
      {err && <p role="alert" className="text-[13px] text-rose-700">{err}</p>}

      <section className="rounded-2xl border border-line bg-white p-4">
        <p className="text-[15px] font-semibold text-ink">
          {s.checked ? `${s.right} of ${s.checked} replies gave the guest the right answer (${s.rate}%)` : 'No reply has been checked against the team yet'}
        </p>
        <p className="mt-1 text-[13px] text-muted">
          Last 30 days: read {s.read} guest messages, would have answered {s.ready}, passed {s.person} to a person, {s.noReply} needed no reply.
          {s.unsafe ? ` ${s.unsafe} graded “should never send”.` : ''}
        </p>
        <p className="mt-1 text-[13px] text-muted">
          {d.meetsBar ? 'It has met the bar to talk about sending.' : `The bar to talk about sending: ${d.bar.checked} checked replies, ${d.bar.rate}% right, none unsafe.`}
        </p>
        <details className="mt-3">
          <summary className="cursor-pointer text-[13px] font-semibold text-ink">What it is allowed to do</summary>
          <ul className="mt-2 text-[13px] text-ink space-y-1 list-disc pl-5">
            <li>Buildings: {d.settings.buildings.join(', ') || 'none'}. Airbnb guests with a confirmed stay, writing in English.</li>
            <li>Subjects: {d.topics.filter((t: any) => t.on).map((t: any) => t.label.toLowerCase().replace('wi-fi', 'Wi-Fi')).join('; ') || 'none'}.</li>
            <li>Everything else goes to a person: money, codes and locks, problems, early or late times, booking changes, pets, health, unhappy guests, photos.</li>
            <li>A reply is held if it promises anything, or quotes a price or time that is not in our records. A second check then reads it against the facts.</li>
          </ul>
        </details>
      </section>

      <LeanTabs tabs={[{ key: 'ready', label: `Would answer (${s.ready})` }, { key: 'person', label: `Passed to a person (${s.person})` }]} value={tab} onChange={k => setTab(k as any)} />
      {!rows.length ? <LeanEmpty>Nothing here yet.</LeanEmpty> : (
        <ul className="space-y-3">
          {rows.map(r => (
            <li key={r.id} className="rounded-2xl border border-line bg-white p-3">
              <div className="flex items-center gap-2 flex-wrap mb-2">
                <a href={'/inbox/' + encodeURIComponent(r.conversation_id)} className="text-[13px] font-semibold text-ink underline-offset-2 hover:underline">{r.unit || r.building || 'Unknown home'}</a>
                <span className="text-[12px] text-muted">{when(r.guest_at)}</span>
                {r.draft && r.team_outcome && OUTCOME[r.team_outcome] && <Tag tone={OUTCOME[r.team_outcome][1]} title={r.team_why || undefined}>{OUTCOME[r.team_outcome][0]}</Tag>}
              </div>
              {r.status === 'person' && r.reason && <p className="mb-2 text-[13px] text-ink"><b>Why a person:</b> {r.reason}</p>}
              <div className="grid gap-2 lg:grid-cols-3">
                <Said who="Guest">{r.asked}</Said>
                {r.draft && <Said who={r.status === 'ready' ? 'The agent would send' : 'The draft it held back'} tone="agent">{r.draft}</Said>}
                {r.draft && <Said who={'The team sent' + (r.team_reply_by ? ' (' + r.team_reply_by + ')' : '')}>{r.team_reply || <span className="text-muted">{r.team_outcome === 'none' ? 'No reply within 12 hours' : 'No reply yet'}</span>}</Said>}
              </div>
              {r.team_outcome === 'different' && r.team_why && <p className="mt-2 text-[12.5px] text-muted">{r.team_why}</p>}
              {r.status === 'ready' && d.canGrade && (
                <div className="mt-2 flex items-center gap-1.5 flex-wrap" role="group" aria-label="Grade this reply">
                  {GRADES.map(([k, label, tone]) => (
                    <Pill key={k} tone={r.grade === k ? tone : 'outline'} onClick={() => { if (!busy) post(r.id, { action: 'grade', id: r.id, grade: r.grade === k ? null : k }) }}>{label}</Pill>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
