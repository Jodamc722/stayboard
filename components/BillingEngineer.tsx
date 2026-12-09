'use client'
// MONEY → BILLING ENGINEER (lib/billing-engineer; Jon, 2026-12-09). One screen, one line per thing:
// the capture score, today's missing-cost nudges, what is still missing, who is missing it, upkeep that
// is late or due, how we charge, and the questions for Jon. The picture is built by the evening run
// (or Run now) and read from storage, so the page opens at once.
//
// Propose mode: each nudge is a draft; only the GM's Send puts it in Slack. Send mode: the evening
// run DMs each person itself, once a day.
import { useEffect, useState } from 'react'
import { RefreshCw, Send, X, ChevronDown, ChevronRight } from 'lucide-react'

type Lang = 'en' | 'es'
type Draft = { id: string; person: string; slackId: string | null; lang: Lang | 'both'; langFrom: 'set' | 'profile' | 'unknown'; tasks: { id: string; unit: string; name: string; finishedDay: string | null }[]; text: string; status: string; sentAt: string | null; sentBy: string | null; error: string | null }
type Score = { billable: number; captured: number; missing: number; score: number | null }
type State = {
  at: string; today: string; mode: 'propose' | 'send'; drafts: Draft[]
  weeks: (Score & { week: string })[]; people: (Score & { name: string; vendor: boolean })[]; refreshers: string[]
  open: { id: string; unit: string; name: string; doer: string | null; finishedDay: string | null; vendor: boolean }[]
  upkeep: { late: number; week: number; unknown: number; scheduled: number; buildings: { building: string; late: number; week: number }[]; error: string | null }
  charge: { houseRate: number | null; builtAt: string | null; lines: { category: string; n: number; median: number; low: number; high: number; perHour: number | null }[] }
  questions: string[]; error: string | null
}
type Cfg = { mode: 'propose' | 'send'; lookbackDays: number; lang: Record<string, Lang>; skip: string[] }

const CAT: Record<string, string> = { repair: 'Repair', pm: 'Preventative', pest: 'Pest control', extra_clean: 'Onboarding / extra clean', owner_item: 'Owner item / install', guest_fix: 'Guest-reported fix', building: 'Building / exterior', other: 'Other' }
const money = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
const day = (ymd: string | null) => ymd ? new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '—'
const tone = (s: number | null) => s == null ? 'text-muted' : s >= 90 ? 'text-emerald-700' : s >= 70 ? 'text-amber-700' : 'text-rose-700'
const Tag = ({ children, cls = 'bg-slate-100 text-slate-700' }: { children: any; cls?: string }) => <span className={'inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-semibold ' + cls}>{children}</span>
const Section = ({ title, right, children }: { title: string; right?: any; children: any }) => (
  <section className="rounded-xl border border-line bg-white">
    <header className="flex items-center justify-between gap-2 px-3 py-2 border-b border-line"><h2 className="text-[12px] uppercase tracking-wider font-bold text-muted">{title}</h2>{right}</header>
    <div className="px-3 py-2">{children}</div>
  </section>
)
const STATUS: Record<string, [string, string]> = {
  draft: ['waiting for you', 'bg-amber-100 text-amber-800'], sent: ['sent', 'bg-emerald-100 text-emerald-800'], skipped: ['skipped', 'bg-slate-100 text-slate-600'],
  no_slack: ['no Slack match', 'bg-rose-100 text-rose-800'], failed: ['failed', 'bg-rose-100 text-rose-800'], held: ['already nudged today', 'bg-slate-100 text-slate-600'],
}
const LANG: Record<string, string> = { es: 'Español', en: 'English', both: 'ES + EN' }

export function BillingEngineer() {
  const [state, setState] = useState<State | null>(null)
  const [cfg, setCfg] = useState<Cfg | null>(null)
  const [isGm, setIsGm] = useState(false)
  const [maySend, setMaySend] = useState(false)
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [open, setOpen] = useState<Record<string, boolean>>({})

  const load = async () => {
    const r = await fetch('/api/billing/engineer', { cache: 'no-store' }).then(x => x.json()).catch(() => null)
    if (r?.ok) { setState(r.state); setCfg(r.cfg); setIsGm(!!r.me?.isGm); setMaySend(!!r.me?.canSend) } else setMsg(r?.error || 'Could not load.')
  }
  useEffect(() => { load() }, [])
  const post = async (body: any, label: string) => {
    setBusy(label); setMsg('')
    const r = await fetch('/api/billing/engineer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(x => x.json()).catch(() => ({ ok: false, error: 'Network error' }))
    setBusy('')
    if (!r.ok) { setMsg(r.error || 'Did not work.'); if (r.draft && state) setState({ ...state, drafts: state.drafts.map(d => d.id === r.draft.id ? r.draft : d) }); return null }
    return r
  }
  const run = async () => { const r = await post({ action: 'run' }, 'run'); if (r?.state) { setState(r.state); setMsg('Rebuilt. Nothing was sent.') } }
  const decide = async (id: string, action: 'send' | 'skip') => { const r = await post({ action, id }, action + id); if (r?.draft && state) setState({ ...state, drafts: state.drafts.map(d => d.id === id ? r.draft : d) }) }
  const setMode = async (mode: 'propose' | 'send') => {
    if (mode === 'send' && !window.confirm('Send mode: the evening run will DM each person directly in Slack, once a day, without a draft. Switch?')) return
    const r = await post({ action: 'cfg', mode }, 'mode'); if (r?.cfg) setCfg(r.cfg)
  }
  const setLang = async (person: string, lang: Lang) => { const r = await post({ action: 'cfg', lang: { [person]: lang } }, 'lang' + person); if (r?.cfg) { setCfg(r.cfg); setMsg('Saved. The next run writes ' + person + '’s note in ' + LANG[lang] + '.') } }

  const wk = state?.weeks?.[0]
  const waiting = state?.drafts.filter(d => d.status === 'draft').length || 0
  return (
    <div className="max-w-5xl mx-auto space-y-3 px-1 py-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-[18px] font-bold text-ink">Billing engineer</h1>
          <p className="text-[12px] text-muted">Finished maintenance with no cost, who to ask, and how much we capture. {state ? 'Built ' + new Date(state.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '.' : ''}</p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {cfg ? <Tag cls={cfg.mode === 'send' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}>{cfg.mode === 'send' ? 'Sending' : 'Proposing'}</Tag> : null}
          {isGm && cfg ? <button disabled={!!busy} onClick={() => setMode(cfg.mode === 'send' ? 'propose' : 'send')} className="h-7 px-2.5 rounded-md border border-line text-[11.5px] font-semibold text-ink disabled:opacity-40">{cfg.mode === 'send' ? 'Back to proposing' : 'Switch to sending'}</button> : null}
          <button disabled={!!busy} onClick={run} className="h-7 px-2.5 rounded-md bg-ink text-white text-[11.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"><RefreshCw size={12} className={busy === 'run' ? 'animate-spin' : ''} /> {busy === 'run' ? 'Running…' : 'Run now'}</button>
          <a href="/billing" className="text-[12px] font-semibold text-muted hover:text-ink px-1">Review desk</a>
        </div>
      </div>
      {msg ? <p className="text-[12px] text-ink bg-slate-50 border border-line rounded-lg px-3 py-1.5">{msg}</p> : null}
      {state?.error ? <p className="text-[12px] text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3 py-1.5">{state.error}</p> : null}
      {!state ? <p className="text-[13px] text-muted">No picture yet. Press Run now to build the first one; nothing is sent.</p> : (
        <>
          <Section title="Billable capture">
            <div className="flex items-end gap-4 flex-wrap">
              <div><div className={'text-[30px] font-bold tabular-nums leading-none ' + tone(wk?.score ?? null)}>{wk?.score == null ? '—' : wk.score + '%'}</div><div className="text-[11.5px] text-muted mt-1">this week · {wk ? `${wk.captured} of ${wk.billable} costed, ${wk.missing} missing` : ''}</div></div>
              <div className="flex gap-1.5 flex-wrap">
                {state.weeks.slice(1).map(w => <Tag key={w.week}>{'wk of ' + day(w.week) + ': '}<b className={'ml-1 ' + tone(w.score)}>{w.score == null ? '—' : w.score + '%'}</b><span className="ml-1 text-muted">({w.missing} missing)</span></Tag>)}
              </div>
            </div>
            <p className="text-[11px] text-muted mt-2">Finished work the rules bill (maintenance and onboarding cleans) that has a cost on it, or a person's decision that it bills nothing.</p>
          </Section>

          <Section title={'Today’s nudges' + (waiting ? ` · ${waiting} waiting` : '')} right={<span className="text-[11px] text-muted">one DM per person per day</span>}>
            {!state.drafts.length ? <p className="text-[12.5px] text-muted">Nobody to nudge: every billable task finished in the last {cfg?.lookbackDays ?? 3} days has a cost.</p> : (
              <ul className="divide-y divide-line">
                {state.drafts.map(d => {
                  const st = STATUS[d.status] || [d.status, 'bg-slate-100 text-slate-700']
                  return (
                    <li key={d.id} className="py-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button onClick={() => setOpen({ ...open, [d.id]: !open[d.id] })} className="text-muted">{open[d.id] ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
                        <span className="text-[13px] font-semibold text-ink">{d.person}</span>
                        <Tag>{d.tasks.length} task{d.tasks.length === 1 ? '' : 's'}</Tag>
                        <Tag cls={d.langFrom === 'unknown' ? 'bg-violet-100 text-violet-800' : 'bg-sky-100 text-sky-800'}>{LANG[d.lang]}{d.langFrom === 'unknown' ? ' · language unknown' : ''}</Tag>
                        <Tag cls={st[1]}>{st[0]}</Tag>
                        {d.error && d.status !== 'draft' ? <span className="text-[11px] text-muted">{d.error}</span> : null}
                        <span className="flex-1" />
                        {isGm && d.langFrom === 'unknown' ? <span className="inline-flex gap-1">{(['es', 'en'] as Lang[]).map(l => <button key={l} disabled={!!busy} onClick={() => setLang(d.person, l)} className="h-6 px-2 rounded border border-line text-[10.5px] font-semibold text-muted hover:text-ink">{l.toUpperCase()}</button>)}</span> : null}
                        {maySend && d.status === 'draft' ? <>
                          <button disabled={!!busy} onClick={() => decide(d.id, 'send')} className="h-7 px-2.5 rounded-md bg-brand-600 text-white text-[11.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"><Send size={12} /> {busy === 'send' + d.id ? 'Sending…' : 'Send'}</button>
                          <button disabled={!!busy} onClick={() => decide(d.id, 'skip')} className="h-7 px-2 rounded-md border border-line text-[11.5px] font-semibold text-muted inline-flex items-center gap-1 disabled:opacity-40"><X size={12} /> Skip</button>
                        </> : null}
                      </div>
                      {open[d.id] ? <pre className="mt-1.5 ml-6 whitespace-pre-wrap rounded-lg bg-slate-50 border border-line px-3 py-2 text-[12px] text-ink font-sans">{d.text}</pre> : null}
                    </li>
                  )
                })}
              </ul>
            )}
          </Section>

          <div className="grid gap-3 md:grid-cols-2">
            <Section title={`Still missing a cost · ${state.open.length}`} right={<span className="text-[11px] text-muted">last 14 days</span>}>
              {!state.open.length ? <p className="text-[12.5px] text-muted">Nothing missing.</p> : (
                <ul className="space-y-1 max-h-80 overflow-auto">
                  {state.open.map(t => (
                    <li key={t.id} className="text-[12px] flex items-center gap-1.5 min-w-0">
                      <a href={'https://app.breezeway.io/task/' + encodeURIComponent(t.id)} target="_blank" rel="noreferrer" className="font-semibold text-ink hover:underline shrink-0">{t.unit}</a>
                      <span className="text-ink/80 truncate min-w-0" title={t.name}>{t.name}</span>
                      <span className="flex-1" />
                      {t.vendor ? <Tag cls="bg-slate-100 text-slate-600">vendor</Tag> : null}
                      <span className="text-muted shrink-0">{t.doer || 'nobody named'} · {day(t.finishedDay)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Who is missing costs" right={<span className="text-[11px] text-muted">last two weeks</span>}>
              {!state.people.length ? <p className="text-[12.5px] text-muted">No billable work finished.</p> : (
                <ul className="space-y-1 max-h-80 overflow-auto">
                  {state.people.map(p => (
                    <li key={p.name} className="text-[12px] flex items-center gap-1.5">
                      <span className="font-semibold text-ink">{p.name}</span>
                      {p.vendor ? <Tag>vendor</Tag> : null}
                      {state.refreshers.indexOf(p.name) >= 0 ? <Tag cls="bg-violet-100 text-violet-800">suggest a refresher</Tag> : null}
                      <span className="flex-1" />
                      <span className="text-muted">{p.missing} missing of {p.billable}</span>
                      <b className={'tabular-nums w-10 text-right ' + tone(p.score)}>{p.score == null ? '—' : p.score + '%'}</b>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Upkeep" right={<a href="/upkeep" className="text-[11px] font-semibold text-muted hover:text-ink">Open Upkeep</a>}>
              <div className="flex gap-1.5 flex-wrap mb-2">
                <Tag cls={state.upkeep.late ? 'bg-rose-100 text-rose-800' : undefined}>{state.upkeep.late} late</Tag>
                <Tag cls="bg-amber-100 text-amber-800">{state.upkeep.week} due this week</Tag>
                <Tag>{state.upkeep.scheduled} on the board</Tag>
                <Tag>{state.upkeep.unknown} never recorded</Tag>
              </div>
              {state.upkeep.error ? <p className="text-[11px] text-muted mb-1">{state.upkeep.error}</p> : null}
              <ul className="space-y-0.5">
                {state.upkeep.buildings.map(b => <li key={b.building} className="text-[12px] flex gap-2"><span className="font-semibold text-ink">{b.building}</span><span className="flex-1" /><span className="text-rose-700">{b.late ? b.late + ' late' : ''}</span><span className="text-muted">{b.week ? b.week + ' this week' : ''}</span></li>)}
              </ul>
            </Section>

            <Section title="How we charge" right={<span className="text-[11px] text-muted">{state.charge.houseRate ? 'house rate ' + money(state.charge.houseRate) + '/h' : ''}</span>}>
              {!state.charge.lines.length ? <p className="text-[12.5px] text-muted">The price book has not been built yet. It builds from the review desk.</p> : (
                <ul className="space-y-0.5">
                  {state.charge.lines.map(l => (
                    <li key={l.category} className="text-[12px] flex gap-2">
                      <span className="font-semibold text-ink">{CAT[l.category] || l.category}</span>
                      <span className="flex-1" />
                      <span className="text-muted">{l.n} jobs</span>
                      <span className="tabular-nums text-ink">usual {money(l.median)}</span>
                      <span className="tabular-nums text-muted">{money(l.low)}–{money(l.high)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11px] text-muted mt-2">Only maintenance bills. Onboarding cleans bill. A/C filter changes and routine exterior cleans do not.</p>
            </Section>
          </div>

          <Section title={`Questions for Jon · ${state.questions.length}`}>
            <ol className="list-decimal ml-5 space-y-1">
              {state.questions.map((q, i) => <li key={i} className="text-[12.5px] text-ink">{q}</li>)}
            </ol>
          </Section>
        </>
      )}
    </div>
  )
}
