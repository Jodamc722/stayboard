'use client'
// THE LEARNING TAB ON TODAY (Jon, 2026-11-30: "add Eve learning tab on Today page. This will be a KPI
// where the team will be required to teach Eve" · "CCS, Ops, Admin can teach Eve" · "she needs to learn,
// they can teach her, she asks questions").
//
// Everything on one screen, nothing folded:
//   the week      your count against the weekly target, and each team's
//   she asks      her open questions your team can answer — answer in place
//   she heard     things she overheard in Slack that nobody has checked — That's right / Not right / fix the wording
//   teach         one sentence she should know
//   who taught    every person on the three teams, this week
// "Not mine" and "Not sure" only put a row aside on this device; they change nothing for anyone else.
// The safety calls she is unsure of (admins, managers and the named trainers) sit at the bottom.
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Loader2, GraduationCap, Check } from 'lucide-react'
import { useCachedFetch, invalidateCache } from '@/lib/swr'
import { TrainEve } from '@/components/TrainEve'

type Team = 'ccs' | 'ops' | 'admin'
type TeamRow = { team: Team; label: string; people: number; met: number; taught: number; target: number }
type Question = { id: string; question: string; why: string | null }
type Fact = { id: string; text: string; where: string; speaker: string | null; said: string | null; quote: string | null }
type Resp = {
  ok: boolean; can: boolean; canDismiss?: boolean; week?: string; target?: number
  me?: { name: string; team: Team | null; teamLabel: string; total: number; answers: number; lessons: number; checks: number; met: boolean }
  teams?: TeamRow[]; board?: { name: string; team: Team; total: number; met: boolean; me: boolean }[]
  questions?: Question[]; facts?: Fact[]; waiting?: { questions: number; facts: number }
}

export const LEARN_URL = '/api/eve/learning-tab'
export const LEARN_LIGHT_URL = '/api/eve/learning-tab?light=1'
const SKIP_KEY = 'eve.learn.aside'
const BTN = 'inline-flex items-center gap-1 rounded-lg px-2.5 min-h-[30px] text-[12px] font-semibold whitespace-nowrap disabled:opacity-50'
const DARK = BTN + ' bg-ink text-white'
const LIGHT = BTN + ' border border-line text-ink hover:bg-app/60'
const QUIET = 'text-[12px] font-medium text-muted hover:text-ink px-1 min-h-[30px] disabled:opacity-50'
const INPUT = 'w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink placeholder:text-muted'
const CARD = 'rounded-2xl border border-line bg-white'
const HEAD = 'text-[11px] font-bold uppercase tracking-wider text-muted'
const md = (ymd: string) => { const d = new Date(ymd.slice(0, 10) + 'T12:00:00Z'); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '' }

async function post(body: any): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await fetch(LEARN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    return { ok: !!j?.ok, error: j?.error || (r.ok ? undefined : 'Could not save.') }
  } catch { return { ok: false, error: 'Could not reach the server.' } }
}

function Bar({ n, of, done }: { n: number; of: number; done: boolean }) {
  const pct = of > 0 ? Math.min(100, Math.round((n / of) * 100)) : 0
  return <div className="h-1.5 rounded-full bg-line/70 overflow-hidden" aria-hidden><div className={'h-full rounded-full ' + (done ? 'bg-emerald-600' : 'bg-ink')} style={{ width: pct + '%' }} /></div>
}

export function EveLearningTab() {
  const { data, loading } = useCachedFetch<Resp>(LEARN_URL, { ttl: 60_000, persist: false })
  const [gone, setGone] = useState<Record<string, true>>({})
  const [aside, setAside] = useState<string[]>([])
  const [done, setDone] = useState(0)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [ans, setAns] = useState<Record<string, string>>({})
  const [fix, setFix] = useState<Record<string, string>>({})
  const [teach, setTeach] = useState('')
  const [saved, setSaved] = useState(false)
  const [more, setMore] = useState(false)
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(SKIP_KEY) || '[]'); if (Array.isArray(v)) setAside(v.map(String)) } catch { /* nothing put aside */ } }, [])
  const putAside = (id: string) => setAside(a => { const next = a.concat(id).slice(-400); try { localStorage.setItem(SKIP_KEY, JSON.stringify(next)) } catch { /* this visit only */ } return next })

  const hidden = useMemo(() => new Set(aside), [aside])
  const questions = (data?.questions || []).filter(q => !gone['q:' + q.id] && !hidden.has('q:' + q.id))
  const factsAll = (data?.facts || []).filter(f => !gone['f:' + f.id] && !hidden.has('f:' + f.id))
  const facts = factsAll.slice(0, more ? 14 : 6)

  if (loading && !data) return <div className={CARD + ' p-4 mb-2 text-[13px] text-muted inline-flex items-center gap-2 w-full'}><Loader2 size={14} className="animate-spin" /> Opening what she needs to learn…</div>
  if (!data?.ok) return <div className={CARD + ' p-4 mb-2 text-[13px] text-muted'}>The Learning tab could not load. Try again in a minute.</div>
  if (!data.can || !data.me) return <div className={CARD + ' p-4 mb-2 text-[13px] text-muted'}>Teaching Eve is for Customer Care, Ops and Admin.</div>

  const target = data.target || 5
  const mine = data.me.total + done
  const metNow = mine >= target
  const counted = () => { setDone(n => n + 1); invalidateCache(LEARN_URL); invalidateCache(LEARN_LIGHT_URL) }
  const run = async (id: string, body: any) => {
    setBusy(id); setErr('')
    const r = await post(body)
    setBusy('')
    if (!r.ok) { setErr(r.error || 'Could not save.'); return false }
    setGone(g => ({ ...g, [id]: true }))
    if (body.op !== 'dismiss') counted()
    return true
  }
  const doTeach = async () => {
    if (teach.trim().length < 8) return
    setBusy('teach'); setErr(''); setSaved(false)
    const r = await post({ op: 'teach', text: teach })
    setBusy('')
    if (!r.ok) { setErr(r.error || 'Could not save.'); return }
    setTeach(''); setSaved(true); counted()
  }
  const board = data.board || []

  return (
    <div className="mb-2 space-y-3" id="eve-learning">
      {/* THE WEEK */}
      <div className={CARD + ' p-3'}>
        <div className="flex items-baseline gap-x-2 gap-y-1 flex-wrap">
          <h3 className="text-[13px] font-bold text-ink inline-flex items-center gap-1.5"><GraduationCap size={14} className="text-brand-500" /> Teach Eve</h3>
          <span className="text-[12px] text-muted">Week of {md(data.week || '')} · everyone teaches her {target} things a week</span>
          <span className={'ml-auto text-[13px] font-bold tabular-nums ' + (metNow ? 'text-emerald-700' : 'text-ink')}>
            {metNow ? <Check size={13} className="inline -mt-0.5 mr-1" /> : null}You: {mine} of {target}
          </span>
        </div>
        <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
          {(data.teams || []).map(t => {
            const isMine = data.me?.team === t.team
            const taught = t.taught + (isMine ? done : 0)
            return (
              <div key={t.team} className={'rounded-xl border px-3 py-2 ' + (isMine ? 'border-ink/40 bg-app/40' : 'border-line')}>
                <div className="flex items-baseline gap-2">
                  <span className="text-[12px] font-bold text-ink">{t.label}</span>
                  <span className="ml-auto text-[12.5px] font-bold tabular-nums text-ink">{taught} <span className="font-medium text-muted">of {t.target}</span></span>
                </div>
                <div className="mt-1.5"><Bar n={taught} of={t.target} done={t.target > 0 && taught >= t.target} /></div>
                <p className="mt-1 text-[11.5px] text-muted tabular-nums">{t.people ? `${t.met} of ${t.people} ${t.people === 1 ? 'person' : 'people'} at ${target} this week` : 'nobody on this team yet'}</p>
              </div>
            )
          })}
        </div>
      </div>

      {err ? <p className="text-[12.5px] text-rose-700 px-1">{err}</p> : null}

      <div className="grid gap-3 lg:grid-cols-3 items-start">
        <div className="lg:col-span-2 space-y-3 min-w-0">
          {/* SHE ASKS */}
          <section>
            <h4 className={HEAD + ' mb-1.5 px-1'}>She is asking <span className="tabular-nums">{questions.length}</span></h4>
            <div className={CARD + ' divide-y divide-line'}>
              {questions.map(q => {
                const id = 'q:' + q.id, b = busy === id
                return (
                  <div key={id} className="px-3 py-2">
                    <p className="text-[13px] text-ink">{q.question}</p>
                    {q.why ? <p className="text-[12px] text-muted">{q.why}</p> : null}
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <input className={INPUT + ' flex-1 min-w-[180px]'} placeholder="Your answer" value={ans[id] || ''} onChange={e => setAns(a => ({ ...a, [id]: e.target.value }))}
                        onKeyDown={e => { if (e.key === 'Enter' && (ans[id] || '').trim()) run(id, { op: 'answer', id: q.id, answer: ans[id] }) }} />
                      <button className={DARK} disabled={b || !(ans[id] || '').trim()} onClick={() => run(id, { op: 'answer', id: q.id, answer: ans[id] || '' })}>{b ? <Loader2 size={11} className="animate-spin" /> : null}Answer</button>
                      <button className={QUIET} disabled={b} onClick={() => putAside(id)} title="Leave it for someone who knows. Nothing changes for anyone else.">Not mine</button>
                      {data.canDismiss ? <button className={QUIET} disabled={b} onClick={() => run(id, { op: 'dismiss', id: q.id })} title="Take this question away for everyone">Remove</button> : null}
                    </div>
                  </div>
                )
              })}
              {!questions.length ? <p className="px-3 py-2 text-[12.5px] text-muted">She has no open question for your team right now.</p> : null}
            </div>
          </section>

          {/* SHE HEARD */}
          <section>
            <h4 className={HEAD + ' mb-1.5 px-1'}>She heard this in Slack. Is it right? <span className="tabular-nums">{data.waiting?.facts ?? factsAll.length}</span> waiting</h4>
            <div className={CARD + ' divide-y divide-line'}>
              {facts.map(f => {
                const id = 'f:' + f.id, b = busy === id, fixing = fix[id] != null
                const from = [f.where, f.speaker, f.said ? md(f.said) : ''].filter(Boolean).join(' · ')
                return (
                  <div key={id} className="px-3 py-2">
                    <p className="text-[13px] text-ink">{f.text}</p>
                    <p className="text-[12px] text-muted">{from}{f.quote ? <span> · “{f.quote.length > 180 ? f.quote.slice(0, 180) + '…' : f.quote}”</span> : null}</p>
                    {fixing ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <input className={INPUT + ' flex-1 min-w-[200px]'} value={fix[id]} onChange={e => setFix(x => ({ ...x, [id]: e.target.value }))} aria-label="The right wording" />
                        <button className={DARK} disabled={b || (fix[id] || '').trim().length < 8} onClick={() => run(id, { op: 'confirm', id: f.id, text: fix[id] })}>{b ? <Loader2 size={11} className="animate-spin" /> : null}Save this wording</button>
                        <button className={QUIET} disabled={b} onClick={() => setFix(x => { const n = { ...x }; delete n[id]; return n })}>Cancel</button>
                      </div>
                    ) : (
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <button className={DARK} disabled={b} onClick={() => run(id, { op: 'confirm', id: f.id })}>{b ? <Loader2 size={11} className="animate-spin" /> : null}That’s right</button>
                        <button className={LIGHT} disabled={b} onClick={() => run(id, { op: 'reject', id: f.id })}>Not right</button>
                        <button className={LIGHT} disabled={b} onClick={() => setFix(x => ({ ...x, [id]: f.text }))}>Fix the wording</button>
                        <button className={QUIET} disabled={b} onClick={() => putAside(id)} title="Leave it for someone who knows. Nothing changes for anyone else.">Not sure</button>
                      </div>
                    )}
                  </div>
                )
              })}
              {!facts.length ? <p className="px-3 py-2 text-[12.5px] text-muted">Nothing she overheard is waiting on your team.</p> : null}
              {!more && factsAll.length > facts.length ? <button onClick={() => setMore(true)} className="w-full text-left px-3 py-2 text-[12.5px] font-semibold text-ink hover:bg-app/60">Show {Math.min(8, factsAll.length - facts.length)} more</button> : null}
            </div>
          </section>
        </div>

        <div className="space-y-3 min-w-0">
          {/* TEACH */}
          <section>
            <h4 className={HEAD + ' mb-1.5 px-1'}>Teach her one thing</h4>
            <div className={CARD + ' p-3'}>
              <textarea className={INPUT + ' min-h-[76px] resize-y'} placeholder="One thing she should know. For example: At Elser, building security cannot enter a private unit." value={teach}
                onChange={e => { setTeach(e.target.value); setSaved(false) }} />
              <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                <button className={DARK} disabled={busy === 'teach' || teach.trim().length < 8} onClick={doTeach}>{busy === 'teach' ? <Loader2 size={11} className="animate-spin" /> : null}Teach</button>
                {saved ? <span className="text-[12px] text-emerald-700 inline-flex items-center gap-1"><Check size={12} /> Saved with your name</span> : <span className="text-[12px] text-muted">Saved with your name. She is tested on it later.</span>}
              </div>
            </div>
          </section>

          {/* WHO TAUGHT */}
          <section>
            <h4 className={HEAD + ' mb-1.5 px-1 flex items-center'}>This week <Link href="/eve" className="ml-auto normal-case tracking-normal font-medium hover:text-ink">Eve</Link></h4>
            <div className={CARD + ' p-3 space-y-2.5'}>
              {(data.teams || []).filter(t => t.people).map(t => (
                <div key={t.team}>
                  <p className="text-[11.5px] font-bold text-ink mb-1">{t.label}</p>
                  <ul className="space-y-0.5">
                    {board.filter(p => p.team === t.team).map((p, i) => {
                      const n = p.total + (p.me ? done : 0), ok = n >= target
                      return (
                        <li key={t.team + i} className="flex items-center gap-2 text-[12.5px]">
                          <span className={'truncate ' + (p.me ? 'font-bold text-ink' : 'text-ink')}>{p.name}{p.me ? ' (you)' : ''}</span>
                          <span className={'ml-auto tabular-nums font-semibold ' + (ok ? 'text-emerald-700' : n ? 'text-ink' : 'text-muted')}>{ok ? <Check size={12} className="inline -mt-0.5 mr-0.5" /> : null}{n} of {target}</span>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
              {!board.length ? <p className="text-[12.5px] text-muted">Nobody is on a teaching team yet.</p> : null}
              <p className="text-[11.5px] text-muted">Counts an answer, a lesson, or a check of something she heard. Teaching her in the Eve chat counts too.</p>
            </div>
          </section>
        </div>
      </div>

      {/* The safety calls she is unsure of: admins, managers and the named trainers only (the route decides). */}
      <TrainEve checksOnly />
    </div>
  )
}
