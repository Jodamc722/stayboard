'use client'
// HER TEAM — the six specialists behind Eve (lib/eve/specialists.ts) on one page: the stage each is
// at, how its private practice scored against what the team did, what it holds, where it is weakest,
// and where the team's own replies disagree with what is written down.
//
// Jon, 2026-12-03: "We need Eve and agents to self learn through observations and training. We need
// her to build models, seek ways to improve and help our team."
//
// Read from /api/eve/team (lib/eve/team.ts). Everyone sees the scores; the cases themselves (her
// private answer beside the reply the team sent) are for admins, as are the stage and the run buttons.
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Play, ChevronRight, ChevronLeft } from 'lucide-react'
import { LeanList, LeanRow, LeanSection, LeanEmpty, Tag, type Tone } from '@/components/lean'

type Score = { graded: number; match: number; close: number; different: number; rate: number | null; exact: number | null; fairGraded?: number; fair?: number | null; grounded?: number }
type Member = {
  key: string; head?: string; label: string; owns: string; number: string; never: string[]; team: string; owner: { email: string; name: string } | null
  stage: string; stageLabel: string; stageMeans: string; ready: { next: string | null; ready: boolean; line: string }; practiceHow: string | null
  practice: { window: Score; last7: Score; prev7: Score; weeks: { week: string; rate: number | null; graded: number }[] } | null
  rules: { person: number; observed: number; records: number; total: number }; waiting: number
  tests: { asked: number; passed: number; rate: number | null }; asked7: number; grades7?: { up: number; down: number }; working: string[]
}
type Case = { id: string; at: string; unit: string | null; channel: string | null; topic: string; question: string; answer: string; expected: string; expectedBy: string | null; outcome: string; why: string | null; missing: string | null; rulesUsed: number; lesson: boolean }
type Snap = {
  ok: boolean; error?: string; admin?: boolean; members: Member[]; heads?: { key: string; label: string; owns: string }[]
  house: { rules: number; observed: number; waiting: number; waitingAll: number }
  guest: { all: Score; last7: Score; prev7: Score; weeks: { week: string; score: Score }[]; topics: { topic: string; label: string; score: Score; lacked: Record<string, number> }[]; lacked: Record<string, number>; withRules: Score; withoutRules: Score; recent: Case[] } | null
  records: { checked: number; confirmed: number; contradicted: number; lastAt: string | null; disputes: { id: string; text: string; note: string; supports: number; contradicts: number; examples: { by: string | null; quote: string }[] }[]; newlyObserved: { id: string; text: string; note: string }[] }
  study: { on: boolean; dayUsd: number; unitsDone: number; lastAt: string | null; lines: { rules: number; waiting: number; twoWays: number; insights: number }; bySubject: Record<string, number>; recent: { text: string; subject: string; unit: string; n: number | null; status: string }[]; spentToday: number | null } | null
  outside: Outside | null
  app?: { at: string; windowDays: number; people: number; broken: { name: string; fails: number; lastError: string; since: string; lastOk: string | null; always: boolean; recovered?: boolean }[]; top: { page: string; visits: number; people: number; days: number }[]; quiet: { page: string; people: number; visits: number }[]; briefs: { page: string; people: number; days: number; visits: number; perDay: number }[] } | null
  cfg: { on: boolean; perNight: number; lessonsPerNight: number }
  runs: { practice: { at: string; ok: boolean; graded: number; note: string } | null; corroborate: { at: string; ok: boolean; checked: number; note: string } | null }
  cost7: number | null
}

type Outside = { on: boolean; dayUsd: number; subjects: number; read: number; lastAt: string | null; counts: { same: number; different: number; unknown: number }; recent: { text: string; area: string; url: string; source: string; compare: string; ours: string; idea: string }[]; buildings?: { read: number; facts: number; recent: { building: string; text: string; category: string; url: string; source: string }[] }; spentToday: number | null }
const COMPARE_TONE: Record<string, Tone> = { different: 'amber', unknown: 'slate', same: 'emerald' }
const COMPARE_NAME: Record<string, string> = { different: 'We do it differently', unknown: 'Nothing on record for us', same: 'We already do this' }
const STAGE_TONE: Record<string, Tone> = { study: 'slate', shadow: 'sky', propose: 'violet', trusted: 'emerald' }
const STAGE_ORDER = ['study', 'shadow', 'propose', 'trusted']
const STAGE_NAME: Record<string, string> = { study: 'Studying', shadow: 'Practising', propose: 'Proposing', trusted: 'Trusted' }
const OUT_TONE: Record<string, Tone> = { match: 'emerald', close: 'amber', different: 'rose', grounded: 'violet', skip: 'slate' }
const OUT_NAME: Record<string, string> = { match: 'Matched', close: 'Close', different: 'Different', grounded: 'She had a fact the team did not use', skip: 'Not graded' }
const LACK: Record<string, string> = { rule: 'a house rule', fact: 'a fact about the unit', moment: 'something only the team knew then' }
const STUDY_SUBJECT: Record<string, string> = { guest: 'What the team tells guests', glitch: 'Guest issues', claims: 'Claims', slack: 'Slack', reviews: 'Reviews', tasks: 'Maintenance work', calls: 'Phone calls', inspections: 'Inspections', bookings: 'Bookings' }
const rateTone = (r: number | null): Tone => (r == null ? 'slate' : r >= 80 ? 'emerald' : r >= 60 ? 'amber' : 'rose')
const when = (iso: string | null | undefined) => { if (!iso) return ''; try { return new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) } catch { return '' } }
const weekLabel = (ymd: string) => { try { return new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) } catch { return ymd } }

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' | 'warn' | 'bad' }) {
  const c = tone === 'good' ? 'text-emerald-700' : tone === 'warn' ? 'text-amber-700' : tone === 'bad' ? 'text-rose-700' : 'text-ink'
  return (
    <div className="rounded-2xl border border-line bg-white px-4 py-3 min-w-0">
      <div className="text-[11px] font-bold uppercase tracking-wider text-muted">{label}</div>
      <div className={`text-[22px] font-semibold tabular-nums leading-tight mt-0.5 ${c}`}>{value}</div>
      {sub ? <div className="text-[12px] text-muted mt-0.5">{sub}</div> : null}
    </div>
  )
}

export function EveTeam({ isAdmin }: { canEdit?: boolean; isAdmin?: boolean }) {
  const [snap, setSnap] = useState<Snap | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/eve/team', { cache: 'no-store' }).then(x => x.json())
      if (!r?.ok) { setErr(r?.error || 'Could not load her team.'); return }
      setSnap(r); setErr('')
    } catch (e: any) { setErr(String(e?.message || e)) }
  }, [])
  useEffect(() => { load() }, [load])

  const post = async (body: any, label: string) => {
    setBusy(label); setNote('')
    try {
      const r = await fetch('/api/eve/team', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json())
      if (!r?.ok) setNote(r?.error || r?.practice?.error || r?.corroborate?.error || 'That did not go through.')
      else if (r.practice) setNote(r.practice.skipped ? 'Practice: ' + r.practice.skipped + '.' : `Practised ${r.practice.graded} cases: ${r.practice.byOutcome.match || 0} matched, ${r.practice.byOutcome.close || 0} close, ${r.practice.byOutcome.different || 0} different. ${r.practice.lessons.saved} new lessons, ${r.practice.lessons.promoted} now standing.`)
      else if (r.quiz) setNote(r.quiz.ok ? `Wrote ${r.quiz.written} new quiz questions (${Object.keys(r.quiz.byAgent || {}).length} agents); ${r.quiz.waiting} more lines waiting their turn. Asked ${r.quiz.asked} that were due: ${r.quiz.passed} passed.` : 'The quiz did not run: ' + (r.quiz.error || ''))
      else if (r.weekly) setNote(r.weekly.ok ? (r.weekly.skipped ? 'Weekly email: ' + r.weekly.skipped + '.' : `Weekly email sent to ${(r.weekly.to || []).join(', ')} with ${r.weekly.recs.length} recommendations.`) : 'The weekly email did not send: ' + (r.weekly.error || ''))
      else if (r.app) setNote(r.app.ok ? `Checked Lighthouse: ${r.app.broken.length} scheduled jobs failing, ${r.app.quiet.length} pages that lost their readers.` : 'Could not read the logs: ' + (r.app.error || ''))
      else if (r.outside) setNote(r.outside.skipped ? 'Outside reading: ' + r.outside.skipped + '.' : `Read ${r.outside.read.length} subjects outside and kept ${r.outside.kept} findings; ${r.outside.read.reduce((a: number, x: any) => a + x.different, 0)} where we do it differently. ${r.outside.left} subjects still to read.`)
      else if (r.study) setNote(r.study.skipped ? 'Study: ' + r.study.skipped + '.' : `Studied ${r.study.units} slices of the records in ${r.study.calls} readings: ${r.study.learned.rules} rules now standing, ${r.study.learned.waiting} waiting, ${r.study.learned.twoWays} the team does two ways, ${r.study.learned.insights} insights. ${r.study.unitsLeft} slices still to read.`)
      else if (r.corroborate) setNote(r.corroborate.skipped ? 'Records check: ' + r.corroborate.skipped + '.' : `Checked ${r.corroborate.checked} waiting lines against ${r.corroborate.replies} team replies: ${r.corroborate.confirmed} now stand as observed, ${r.corroborate.contradicted} the team does differently.`)
      await load()
    } catch (e: any) { setNote(String(e?.message || e)) }
    setBusy('')
  }

  if (err) return <LeanEmpty>{err}</LeanEmpty>
  if (!snap) return <LeanEmpty><Loader2 size={14} className="animate-spin inline mr-1" /> Reading her team…</LeanEmpty>
  const admin = !!(isAdmin && snap.admin)
  const g = snap.guest
  const delta = g && g.last7.rate != null && g.prev7.rate != null ? g.last7.rate - g.prev7.rate : null
  const btn = 'rounded-lg px-2.5 min-h-[30px] text-[12px] font-semibold border bg-white text-ink border-line hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1'

  return (
    <div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 mb-3">
        <Tile label="Practice, last 7 days" value={g && g.last7.rate != null ? g.last7.rate + '%' : 'No score yet'}
          sub={g && g.last7.graded ? `${g.last7.match + g.last7.close} of ${g.last7.graded} answers matched the team${g.last7.fair != null && g.last7.fairGraded !== g.last7.graded ? ` · ${g.last7.fair}% of the ${g.last7.fairGraded} she could have known` : ''}${delta != null ? ` · ${delta >= 0 ? 'up' : 'down'} ${Math.abs(delta)} from the week before` : ''}` : 'She practises each night on guest questions the team already answered.'}
          tone={g && g.last7.rate != null ? (g.last7.rate >= 80 ? 'good' : g.last7.rate >= 60 ? 'warn' : 'bad') : undefined} />
        <Tile label="Learned by watching" value={String(snap.members.reduce((a, m) => a + m.rules.observed, 0) + (snap.house.observed || 0))}
          sub="Lines that now stand because the team showed them in three threads by two people." />
        <Tile label="The team does it differently" value={String(snap.records.contradicted)} sub="Lines she was given that the team's own replies contradict. Worth a person's minute." tone={snap.records.contradicted ? 'warn' : undefined} />
        <Tile label="Still waiting on a person" value={String(snap.house.waitingAll)} sub="Read or overheard, not yet confirmed. The nightly records check works through these." />
      </div>

      {admin ? (
        <div className="flex items-center gap-1.5 flex-wrap mb-3 px-1">
          <button className={btn} disabled={!!busy} onClick={() => post({ op: 'run', phase: 'practice', limit: 12 }, 'practice')} title="She answers twelve guest questions the team already answered, privately, and is compared with the team's reply.">{busy === 'practice' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Practise now</button>
          <button className={btn} disabled={!!busy} onClick={() => post({ op: 'run', phase: 'corroborate', limit: 20 }, 'corroborate')} title="Twenty waiting lines are put next to the team's real replies on the same subject.">{busy === 'corroborate' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Check the records now</button>
          <button className={btn} disabled={!!busy} onClick={() => post({ op: 'run', phase: 'study', limit: 30 }, 'study')} title="She reads the next slices of the last six months: a building's replies on one subject, its guest issues, the claims, a Slack room, its reviews.">{busy === 'study' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Study the history now</button>
          <button className={btn} disabled={!!busy} onClick={() => post({ op: 'run', phase: 'outside', limit: 3 }, 'outside')} title="She searches the web on the next three subjects of her reading list and sets what she finds beside what we do.">{busy === 'outside' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Read outside now</button>
          <button className={btn} disabled={!!busy} onClick={() => post({ op: 'run', phase: 'outside', limit: 1, only: 'building' }, 'building')} title="She reads the next three buildings we are in from their own websites.">{busy === 'building' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Read our buildings now</button>
          <button className={btn} disabled={!!busy} onClick={() => post({ op: 'run', phase: 'app' }, 'app')} title="She counts failing jobs, page use and brief readership from the app's own logs. No AI call.">{busy === 'app' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Check Lighthouse now</button>
          <button className={btn} disabled={!!busy} onClick={() => post({ op: 'run', phase: 'quiz', limit: 10 }, 'quiz')} title="Turns the newest things she learned into quiz questions, one agent at a time, and asks the ones that are due.">{busy === 'quiz' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Quiz her now</button>
          <button className={btn} disabled={!!busy} onClick={() => post({ op: 'run', phase: 'weekly', send: true }, 'weekly')} title="Sends this week's recommendations email now, marked as a test. The real one goes every Monday at 7:05am ET.">{busy === 'weekly' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Email me this week&apos;s recommendations</button>
          <button className={btn} disabled={!!busy} onClick={() => post({ op: 'practice', value: { on: !snap.cfg.on } }, 'toggle')}>{snap.cfg.on ? 'Nightly practice is on' : 'Nightly practice is off'}</button>
          <span className="text-[12px] text-muted">
            {snap.runs.practice ? `Last practice ${when(snap.runs.practice.at)}${snap.runs.practice.note ? ' (' + snap.runs.practice.note + ')' : ''}` : 'No practice run yet'}
            {snap.cost7 != null ? ` · $${snap.cost7.toFixed(2)} in the last 7 days` : ''}
          </span>
        </div>
      ) : null}
      {note ? <div className="rounded-xl border border-line bg-slate-50 px-3 py-2 text-[12.5px] text-ink mb-3">{note}</div> : null}

      {(snap.heads && snap.heads.length ? snap.heads : [{ key: '', label: 'Her specialists', owns: '' }]).map(h => (
      <LeanSection key={h.key || 'all'} title={h.label} right={h.owns ? <span className="text-muted">{h.owns}</span> : undefined}>
        <LeanList>
          {snap.members.filter(m => !h.key || m.head === h.key).map(m => {
            const p = m.practice
            const i = STAGE_ORDER.indexOf(m.stage)
            return (
              <LeanRow key={m.key} name={m.label} meta={m.owns}
                tags={<>
                  <Tag tone={STAGE_TONE[m.stage] || 'slate'} title={m.stageMeans}>{m.stageLabel}</Tag>
                  {p && p.window.rate != null ? <Tag tone={rateTone(p.window.rate)} title="Practice that matched what the team did">{p.window.rate}% of {p.window.graded}</Tag> : <Tag title={m.practiceHow ? 'No practice graded yet' : 'No practice built for this work yet'}>{m.practiceHow ? 'no score yet' : 'no practice yet'}</Tag>}
                  <Tag tone="brand" title={`Confirmed lines for this work: ${m.rules.person} from a person, ${m.rules.observed} shown by the team, ${m.rules.records} from the records`}>{m.rules.total} rules</Tag>
                  {m.waiting ? <Tag tone="amber" title="Lines for this work still waiting to be confirmed">{m.waiting} waiting</Tag> : null}
                  {m.ready.ready ? <Tag tone="emerald">ready for the next stage</Tag> : null}
                </>}>
                <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-[12.5px]">
                  <div><span className="text-muted">Judged on: </span>{m.number}</div>
                  <div><span className="text-muted">Taught by: </span>{m.team}{m.owner ? ` · ${m.owner.name}` : ''}</div>
                  <div><span className="text-muted">How she practises: </span>{m.practiceHow || 'Not built yet. She reads the records and the rules for this work, and answers under its charter.'}</div>
                  <div><span className="text-muted">Always a person&apos;s decision: </span>{m.never.join('; ')}.</div>
                  <div><span className="text-muted">Next stage: </span>{m.ready.line}</div>
                  <div><span className="text-muted">Her quiz: </span>{m.tests.asked ? `${m.tests.passed} of ${m.tests.asked} passed` : 'none filed under this work yet'}{m.asked7 ? ` · answered ${m.asked7} questions this week` : ''}</div>
                  <div><span className="text-muted">Your grades this week: </span>{m.grades7 && (m.grades7.up || m.grades7.down) ? `👍 ${m.grades7.up} well done · 👎 ${m.grades7.down} bad job` : 'none yet. React 👍 or 👎 to her answers in Slack, or use the thumbs in the app.'}</div>
                </div>
                {m.working.length ? (
                  <div className="text-[12.5px]"><div className="text-muted mb-0.5">What she is working on</div><ul className="list-disc pl-5 space-y-0.5">{m.working.map((w, k) => <li key={k}>{w}</li>)}</ul></div>
                ) : null}
                {admin ? (
                  <div className="flex items-center gap-1.5 flex-wrap pt-1">
                    {i > 0 ? <button className={btn} disabled={!!busy} onClick={() => post({ op: 'stage', key: m.key, stage: STAGE_ORDER[i - 1] }, 'stage')}><ChevronLeft size={13} /> Back to {STAGE_NAME[STAGE_ORDER[i - 1]].toLowerCase()}</button> : null}
                    {i < STAGE_ORDER.length - 1 ? <button className={btn} disabled={!!busy} onClick={() => post({ op: 'stage', key: m.key, stage: STAGE_ORDER[i + 1] }, 'stage')} title={m.ready.ready ? 'The numbers support this.' : 'The numbers do not support this yet: ' + m.ready.line}>Move to {STAGE_NAME[STAGE_ORDER[i + 1]].toLowerCase()} <ChevronRight size={13} /></button> : null}
                    <span className="text-[12px] text-muted">{m.stageMeans}</span>
                  </div>
                ) : null}
              </LeanRow>
            )
          })}
        </LeanList>
      </LeanSection>
      ))}

      {g && g.all.graded ? (
        <LeanSection title="Guest Care practice: her answer against the team's">
          <div className="rounded-2xl border border-line bg-white px-4 py-3 mb-2 text-[12.5px] space-y-2">
            <div className="flex items-end gap-2 h-[64px]">
              {g.weeks.slice(-8).map(w => (
                <div key={w.week} className="flex flex-col items-center justify-end h-full min-w-[44px]" title={`Week of ${weekLabel(w.week)}: ${w.score.rate ?? '-'}% of ${w.score.graded}`}>
                  <div className="text-[10.5px] tabular-nums text-muted">{w.score.rate != null ? w.score.rate + '%' : ''}</div>
                  <div className={`w-7 rounded-t ${w.score.rate == null ? 'bg-slate-200' : w.score.rate >= 80 ? 'bg-emerald-500' : w.score.rate >= 60 ? 'bg-amber-400' : 'bg-rose-400'}`} style={{ height: Math.max(3, Math.round(((w.score.rate || 0) / 100) * 40)) }} />
                  <div className="text-[10.5px] text-muted whitespace-nowrap">{weekLabel(w.week)}</div>
                </div>
              ))}
              <div className="text-muted pb-1 pl-2">Share of her private answers that matched what the team sent, by week.</div>
            </div>
            {g.withRules.graded >= 5 && g.withoutRules.graded >= 5 ? (
              <div>With a house rule in front of her: <b>{g.withRules.rate}%</b> of {g.withRules.graded} matched. With none: <b>{g.withoutRules.rate}%</b> of {g.withoutRules.graded}.</div>
            ) : null}
            {g.all.grounded ? (
              <div><b>{g.all.grounded}</b> {g.all.grounded === 1 ? 'time' : 'times'} her answer differed because she used a fact the team&apos;s reply did not (the calendar, the unit&apos;s own times, a house answer). Those are not counted either way; they are at the top of her practice cases below, for a person to say who was right.</div>
            ) : null}
            {Object.keys(g.lacked).length ? (
              <div>When she missed, she lacked: {Object.entries(g.lacked).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${LACK[k] || k} (${n})`).join(', ')}.</div>
            ) : null}
          </div>
          <LeanList>
            {g.topics.filter(t => t.score.graded > 0).map(t => {
              const top = Object.entries(t.lacked).sort((a, b) => b[1] - a[1])[0]
              return (
                <LeanRow key={t.topic} name={t.label} meta={`${t.score.match + t.score.close} of ${t.score.graded} matched the team in the last 4 weeks`}
                  tags={<>
                    <Tag tone={t.score.graded >= 4 ? rateTone(t.score.rate) : 'slate'}>{t.score.graded >= 4 ? t.score.rate + '%' : 'too few to say'}</Tag>
                    {top ? <Tag tone="slate" title="What she most often lacked when she missed">missing {LACK[top[0]] || top[0]}</Tag> : null}
                  </>} />
              )
            })}
          </LeanList>
        </LeanSection>
      ) : null}

      {snap.app ? (
        <LeanSection title="Lighthouse itself: what is broken, what is used, who reads the briefs" right={<span className="text-muted">last {snap.app.windowDays} days · {snap.app.people} people · checked {when(snap.app.at)}</span>}>
          <LeanList>
            {snap.app.broken.map(b => (
              <LeanRow key={'b' + b.name} name={b.name} meta={b.lastError}
                tags={<><Tag tone={b.recovered ? 'emerald' : b.always ? 'rose' : 'amber'}>{b.recovered ? 'fixed: its last three runs worked' : b.always ? 'has not worked this week' : 'failing sometimes'}</Tag><Tag>{b.fails} failures in 7 days</Tag></>}>
                <div className="text-[12.5px]">{b.lastError}</div>
                <div className="text-[12px] text-muted">Failing since {when(b.since)}{b.lastOk ? ' · last worked ' + when(b.lastOk) : ' · no success in the last 7 days'}</div>
              </LeanRow>
            ))}
            {!snap.app.broken.length ? <LeanRow name="No scheduled job is failing" tags={<Tag tone="emerald">working</Tag>} /> : null}
            <LeanRow name="The briefs and daily pages" meta={snap.app.briefs.length ? snap.app.briefs.map(b => `${b.page} ${b.people}`).join(' · ') : 'nobody opened one'} tags={<Tag>{snap.app.briefs.length} pages</Tag>}>
              {snap.app.briefs.map(b => <div key={b.page} className="text-[12.5px]"><b>{b.page}</b>: {b.people} {b.people === 1 ? 'person' : 'people'} on {b.days} of {snap.app!.windowDays} days, {b.perDay} opens a day</div>)}
              <div className="text-[12px] text-muted">A daily brief opened on few of the days is not being read by the people it is written for.</div>
            </LeanRow>
            <LeanRow name="Pages that lost their readers" meta={snap.app.quiet.map(q => q.page).join(' · ') || 'none'} tags={<Tag tone={snap.app.quiet.length ? 'amber' : 'emerald'}>{snap.app.quiet.length}</Tag>}>
              {snap.app.quiet.map(q => <div key={q.page} className="text-[12.5px]"><b>{q.page}</b>: {q.people ? 'one person' : 'nobody'} in {snap.app!.windowDays} days ({q.visits} opens); it had regular readers in the three months before</div>)}
            </LeanRow>
            <LeanRow name="Most used pages" meta={snap.app.top.slice(0, 5).map(t => t.page).join(' · ')} tags={<Tag>{snap.app.top.length}</Tag>}>
              {snap.app.top.map(t => <div key={t.page} className="text-[12.5px]"><b>{t.page}</b>: {t.visits} opens by {t.people} people</div>)}
            </LeanRow>
          </LeanList>
        </LeanSection>
      ) : null}

      {snap.outside && snap.outside.buildings && snap.outside.buildings.recent.length ? (
        <LeanSection title="The buildings we are in, from their own websites" right={<span className="text-muted">{snap.outside.buildings.read} buildings read · {snap.outside.buildings.facts} facts</span>}>
          <LeanList>
            {snap.outside.buildings.recent.map((r, k) => (
              <LeanRow key={k} name={r.text.slice(0, 120)} tags={<><Tag tone="brand">{r.building}</Tag><Tag>{r.category}</Tag></>}>
                <div className="text-[12.5px]">{r.text}</div>
                <div className="text-[12px] text-muted">{r.url ? <a className="underline" href={r.url} target="_blank" rel="noreferrer">{r.source || r.url}</a> : r.source} · read from the web; check before telling a guest</div>
              </LeanRow>
            ))}
          </LeanList>
        </LeanSection>
      ) : null}

      {snap.outside && (snap.outside.read || snap.outside.recent.length) ? (
        <LeanSection title="What the best operators do, beside what we do" right={<span className="text-muted">{snap.outside.read} of {snap.outside.subjects} subjects read{snap.outside.lastAt ? ' · last ' + when(snap.outside.lastAt) : ''}{snap.outside.spentToday != null ? ` · $${snap.outside.spentToday.toFixed(2)} of $${snap.outside.dayUsd.toFixed(2)} today` : ''}</span>}>
          <div className="rounded-2xl border border-line bg-white px-4 py-2.5 mb-2 text-[12.5px]">
            From her reading on the web: <b>{snap.outside.counts.different}</b> where we do it differently · <b>{snap.outside.counts.unknown}</b> where our records say nothing · <b>{snap.outside.counts.same}</b> we already do. This is reading for a person to act on. It is never a house rule and never reaches a guest.
          </div>
          <LeanList>
            {snap.outside.recent.map((r, k) => (
              <LeanRow key={k} name={r.text.replace(/^Outside practice \([^)]*\):\s*/, '').slice(0, 120)}
                tags={<><Tag tone={COMPARE_TONE[r.compare] || 'slate'}>{COMPARE_NAME[r.compare] || r.compare}</Tag><Tag>{r.area}</Tag></>}>
                <div className="text-[12.5px]">{r.text.replace(/^Outside practice \([^)]*\):\s*/, '')}</div>
                {r.ours ? <div className="text-[12.5px]"><b>We:</b> {r.ours}</div> : null}
                {r.idea ? <div className="text-[12.5px]"><b>To try:</b> {r.idea}</div> : null}
                <div className="text-[12px] text-muted">{r.url ? <a className="underline" href={r.url} target="_blank" rel="noreferrer">{r.source || r.url}</a> : r.source}</div>
              </LeanRow>
            ))}
          </LeanList>
        </LeanSection>
      ) : null}

      {snap.study && (snap.study.unitsDone || snap.study.recent.length) ? (
        <LeanSection title="What she has studied in the records" right={<span className="text-muted">{snap.study.unitsDone} slices read{snap.study.lastAt ? ' · last ' + when(snap.study.lastAt) : ''}{snap.study.spentToday != null ? ` · $${snap.study.spentToday.toFixed(2)} of $${snap.study.dayUsd.toFixed(2)} today` : ''}</span>}>
          <div className="rounded-2xl border border-line bg-white px-4 py-2.5 mb-2 text-[12.5px]">
            <b>{snap.study.lines.rules}</b> rules now standing from the team&apos;s own replies · <b>{snap.study.lines.waiting}</b> shown twice and waiting · <b>{snap.study.lines.twoWays}</b> the team answers two ways · <b>{snap.study.lines.insights}</b> insights from guest issues, claims, Slack and reviews. Every line names at least three records it came from.
          </div>
          <LeanList>
            {snap.study.recent.map((r, k) => (
              <LeanRow key={k} name={r.text.length > 120 ? r.text.slice(0, 120) + '…' : r.text}
                tags={<>
                  <Tag tone={r.status === 'rule' ? 'emerald' : r.status === 'two ways' ? 'amber' : r.status === 'waiting' ? 'slate' : 'sky'}>{r.status}</Tag>
                  {r.n ? <Tag title="Records behind this line">{r.n} records</Tag> : null}
                </>}>
                <div className="text-[12.5px]">{r.text}</div>
                <div className="text-[12px] text-muted">{STUDY_SUBJECT[r.subject] || r.subject}{r.unit ? ' · ' + r.unit.replace(/^[a-z]+:/, '').replace(/:/g, ' · ') : ''}</div>
              </LeanRow>
            ))}
          </LeanList>
        </LeanSection>
      ) : null}

      {snap.records.disputes.length ? (
        <LeanSection title="Where the team does it differently than what is written" n={snap.records.contradicted}>
          <LeanList>
            {snap.records.disputes.map(d => (
              <LeanRow key={d.id} tint="amber" name={d.text.length > 90 ? d.text.slice(0, 90) + '…' : d.text} tags={<Tag tone="amber">{d.contradicts} replies say otherwise</Tag>} defaultOpen={false}>
                <div className="text-[12.5px]"><span className="text-muted">What she was given: </span>{d.text}</div>
                {d.note ? <div className="text-[12.5px]"><span className="text-muted">What the team does: </span>{d.note}</div> : null}
                {d.examples.map((e, k) => <div key={k} className="text-[12px] text-muted border-l-2 border-line pl-2">&ldquo;{e.quote}&rdquo;{e.by ? ' · ' + e.by : ''}</div>)}
                <div className="text-[12px] text-muted">It stays unconfirmed until a person says which is right, on Today, Teach Eve.</div>
              </LeanRow>
            ))}
          </LeanList>
        </LeanSection>
      ) : null}

      {snap.records.newlyObserved.length ? (
        <LeanSection title="Now standing because the team showed it" n={snap.records.confirmed}>
          <LeanList>
            {snap.records.newlyObserved.map(o => <LeanRow key={o.id} name={o.text.length > 110 ? o.text.slice(0, 110) + '…' : o.text} tags={<Tag tone="emerald">observed</Tag>}>
              <div className="text-[12.5px]">{o.text}</div>
              {o.note ? <div className="text-[12.5px] text-muted">{o.note}</div> : null}
            </LeanRow>)}
          </LeanList>
        </LeanSection>
      ) : null}

      {admin && g && g.recent.length ? (
        <LeanSection title="Her latest practice cases, misses first">
          <LeanList>
            {g.recent.map(c => (
              <LeanRow key={c.id} name={c.question.length > 80 ? c.question.slice(0, 80) + '…' : c.question} meta={[c.unit, when(c.at)].filter(Boolean).join(' · ')}
                tags={<>
                  <Tag tone={OUT_TONE[c.outcome] || 'slate'}>{OUT_NAME[c.outcome] || c.outcome}</Tag>
                  {c.missing && c.missing !== 'none' ? <Tag>missing {LACK[c.missing] || c.missing}</Tag> : null}
                  {c.lesson ? <Tag tone="violet">lesson kept</Tag> : null}
                  {c.rulesUsed ? <Tag tone="brand">{c.rulesUsed} house {c.rulesUsed === 1 ? 'rule' : 'rules'} read</Tag> : null}
                </>}>
                <div className="text-[12.5px]"><span className="text-muted">The guest: </span>{c.question}</div>
                <div className="grid sm:grid-cols-2 gap-3 text-[12.5px]">
                  <div className="rounded-xl border border-line px-3 py-2"><div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1">What she would have sent</div>{c.answer}</div>
                  <div className="rounded-xl border border-line px-3 py-2"><div className="text-[11px] font-bold uppercase tracking-wider text-muted mb-1">What the team sent{c.expectedBy ? ' · ' + c.expectedBy : ''}</div>{c.expected}</div>
                </div>
                {c.why ? <div className="text-[12.5px]"><span className="text-muted">The difference: </span>{c.why}</div> : null}
              </LeanRow>
            ))}
          </LeanList>
        </LeanSection>
      ) : null}
    </div>
  )
}
export default EveTeam
