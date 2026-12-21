'use client'
// THE WEEKLY MEETING (app/weekly; Jon, 2026-12-21). One page, ready every Monday:
//   1. Last week's numbers, against the week before  → /api/kpi, /api/reviews/kpi, /api/labor/report
//   2. A lot of hours, very few tasks                → the same Labor report, lib/weekly-meeting-rules hoursFlags
//   3. Bills to go over                              → kept on this page (app_settings weekly_meeting)
//   4. Pending items                                 → /api/weekly (onboardings, queues), /api/command/day, /api/blocked-units
//   5. Topics (Uniforms and the other standing ones) → kept on this page
//   6. Action items, with an owner and a due date    → kept on this page; open ones carry to next Monday
// Every number is the owning board's number. A block that cannot load says so and the rest of the page still works.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2, Plus, Printer, RefreshCw, Trash2, Check, Undo2, Presentation } from 'lucide-react'
import { WeeklyDeck } from '@/components/WeeklyDeck'
import { kpiRows, fmtValue, fmtDelta, type KpiRow } from '@/lib/gm-kpis'
import {
  meetingWeek, billView, hoursFlags, parseBillLines, parseAmount, parseDue, mkId, dayWords, isYmd,
  FLAG_MIN_HOURS, type MeetingDoc, type Bill, type Action, type Topic, type HoursFlag,
} from '@/lib/weekly-meeting-rules'

type Any = any
type Block<T> = { d: T | null; err: string | null; loading: boolean }

/** One read on its own: a failure stays inside its block. */
function useBlock<T = Any>(url: string, tick: number): Block<T> {
  const [s, setS] = useState<{ d: T | null; url: string; err: string | null; loading: boolean }>({ d: null, url: '', err: null, loading: false })
  useEffect(() => {
    if (!url) return
    let dead = false
    setS(p => ({ ...p, loading: true, err: null }))
    fetch(url, { cache: 'no-store' })
      .then(async r => { const j = await r.json().catch(() => null); if (!r.ok || !j || j.ok === false) throw new Error((j && (j.message || j.error)) || `HTTP ${r.status}`); return j })
      .then(j => { if (!dead) setS({ d: j, url, err: null, loading: false }) })
      .catch(e => { if (!dead) setS({ d: null, url, err: String(e?.message || e).slice(0, 160), loading: false }) })
    return () => { dead = true }
  }, [url, tick])
  const mine = s.url === url
  return { d: mine ? s.d : null, err: mine ? s.err : null, loading: s.loading || (!!url && !mine) }
}

const usd = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '—' : '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const num = (v: Any): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const r1 = (n: number | null) => (n == null ? '—' : String(Math.round(n * 10) / 10))
const DEPT: Record<string, string> = { housekeeping: 'Housekeeping', supervision: 'Supervision', maintenance: 'Maintenance', inspection: 'Inspection', other: 'Other' }

/** The numbers the meeting reads out, in order (keys from lib/gm-kpis KPIS). */
const KPI_KEYS = ['revenue', 'occupancy', 'adr', 'review_avg', 'five_star', 'low_reviews', 'departure_cleans', 'completion', 'on_time', 'issues_opened', 'issue_cost', 'labor_cost', 'labor_share']

const card = 'rounded-xl border border-line bg-white'
const h2 = 'text-[15px] font-semibold text-ink'
const sub = 'text-[12px] text-muted'
const inp = 'rounded-md border border-line bg-white px-2 py-1 text-[13px] text-ink placeholder:text-muted/70 focus:outline-none focus:ring-1 focus:ring-ink/30'
const btn = 'inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[12.5px] font-semibold text-ink hover:bg-app disabled:opacity-50'
const iconBtn = 'inline-flex items-center justify-center rounded-md p-1 text-muted hover:text-ink hover:bg-app print:hidden'
const linkCls = 'text-ink underline decoration-line underline-offset-2 hover:decoration-ink'

function BlockNote({ b, what }: { b: Block<Any>; what: string }) {
  if (b.loading && !b.d) return <p className={sub}><Loader2 size={12} className="inline animate-spin" /> Loading {what}…</p>
  if (b.err) return <p className="text-[12px] text-amber-700">Could not load {what}: {b.err}</p>
  return null
}

export function WeeklyMeeting() {
  const [tick, setTick] = useState(0)
  const [back, setBack] = useState(0)
  const [doc, setDoc] = useState<MeetingDoc | null>(null)
  const [meta, setMeta] = useState<{ today: string; canEdit: boolean; pending: Any } | null>(null)
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const [presenting, setPresenting] = useState(false)
  const rev = useRef(0)
  // The newest copy, for two changes made before the page repaints (the second must build on the first).
  const latest = useRef<MeetingDoc | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const show = (d: MeetingDoc) => { latest.current = d; setDoc(d) }

  const load = () => fetch('/api/weekly', { cache: 'no-store' }).then(r => r.json()).then(x => {
    if (!x?.ok) { setErr(x?.message || x?.error || 'Could not load the meeting page.'); return }
    rev.current = x.doc.rev; show(x.doc); setMeta({ today: x.today, canEdit: !!x.canEdit, pending: x.pending })
  }).catch(() => setErr('Could not load the meeting page.'))
  useEffect(() => { load() }, [tick])

  /** Change the saved page: paint it now, then save in order. A refused save reloads the newer copy. */
  const commit = (fn: (d: MeetingDoc) => MeetingDoc) => {
    const base = latest.current
    if (!base || !meta?.canEdit) return
    const next = fn(base)
    show(next); setErr(''); setSaving(true)
    queue.current = queue.current.then(async () => {
      try {
        const r = await fetch('/api/weekly', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rev: rev.current, doc: next }) })
        const j = await r.json().catch(() => null)
        if (r.status === 409 && j?.doc) { rev.current = j.doc.rev; show(j.doc); setErr('Someone else changed this page first. Their version is shown now; make your change again.'); return }
        if (!r.ok || !j?.ok) { setErr(j?.message || j?.error || 'Could not save. Your last change is not saved.'); return }
        rev.current = j.doc.rev
      } catch { setErr('Could not save. Your last change is not saved.') }
    }).finally(() => setSaving(false))
  }

  const today = meta?.today || ''
  const week = useMemo(() => (today ? meetingWeek(today, back) : null), [today, back])
  const q = week ? `from=${week.from}&to=${week.to}` : ''
  const kpi = useBlock<Any>(q ? `/api/kpi?${q}` : '', tick)
  const rvw = useBlock<Any>(q ? `/api/reviews/kpi?part=head&${q}` : '', tick)
  const labor = useBlock<Any>(q ? `/api/labor/report?${q}` : '', tick)
  const day = useBlock<Any>(today ? '/api/command/day' : '', tick)
  const blocked = useBlock<Any>(today ? '/api/blocked-units?cached=1' : '', tick)

  const showMoney = kpi.d ? kpi.d.moneyHidden !== true : true
  const rows = useMemo(() => {
    const all = kpiRows({ kpi: kpi.d, rev: rvw.d, day: day.d }, null, { showMoney })
    return KPI_KEYS.map(k => all.find(r => r.key === k)).filter((r): r is KpiRow => !!r && !r.hidden)
  }, [kpi.d, rvw.d, day.d, showMoney])
  const flags = useMemo(() => hoursFlags(((labor.d?.people || []) as Any[]).map(p => ({ name: p.name, dept: p.dept, hours: p.hours, tasks: p.tasks, taskHours: p.taskHours, cleans: p.cleans }))), [labor.d])
  const bills = useMemo(() => billView(doc?.bills || [], today || '1970-01-01'), [doc, today])

  if (!doc || !meta || !week) {
    return <div className="max-w-5xl mx-auto p-4">{err ? <p className="text-red-700 text-[13px]">{err}</p> : <p className={sub}><Loader2 size={14} className="inline animate-spin" /> Loading the weekly meeting…</p>}</div>
  }
  const can = meta.canEdit
  const ob = meta.pending?.onboarding, pq = meta.pending?.queue
  const obOpen: Any[] = ob ? (ob.rows as Any[]).filter(r => !r.live) : []

  return (
    <div className="max-w-5xl mx-auto p-4 space-y-5 print:p-0 print:max-w-none">
      {/* ---- Header ---- */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-[22px] font-semibold text-ink">Weekly meeting</h1>
          <p className="text-[13px] text-muted">Reviewing the week of <b className="text-ink">{week.label}</b>, against {dayWords(week.prevFrom)} to {dayWords(week.prevTo)}.</p>
        </div>
        <div className="flex items-center gap-1.5 print:hidden">
          <button className={btn} onClick={() => setBack(b => b + 1)} title="The week before"><ChevronLeft size={14} /> Earlier</button>
          <button className={btn} onClick={() => setBack(b => Math.max(0, b - 1))} disabled={back === 0} title="The week after">Later <ChevronRight size={14} /></button>
          <button className={btn} onClick={() => setTick(t => t + 1)} title="Read every number again"><RefreshCw size={13} /> Refresh</button>
          <button className={btn} onClick={() => window.print()} title="Print or save as a PDF"><Printer size={13} /> Print</button>
          <button className={'inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-brand-800'} onClick={() => setPresenting(true)} title="Open this meeting as slides, in English or Spanish"><Presentation size={14} /> Present</button>
        </div>
      </div>
      {presenting ? <WeeklyDeck onClose={() => setPresenting(false)} data={{ today, week, doc, rows, showMoney, labor: labor.d, laborErr: labor.err, flags, bills, onboarding: ob, queue: pq, day: day.d, blocked: blocked.d }} /> : null}
      {err ? <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">{err}</p> : null}
      {!can ? <p className={sub}>You can read this page. Changing bills, topics and action items needs edit access on Weekly meeting.</p> : null}

      {/* ---- 1. Last week's numbers ---- */}
      <section className="space-y-2">
        <div className="flex items-baseline gap-2"><h2 className={h2}>Last week in numbers</h2><span className={sub}>the change is against the week before</span></div>
        <BlockNote b={kpi} what="the KPI board" />
        <BlockNote b={rvw} what="reviews" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
          {rows.map(r => (
            <a key={r.key} href={r.href} title={r.hint} className={card + ' p-3 block hover:border-ink/30'}>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{r.label}</p>
              <p className="text-[21px] font-semibold text-ink mt-0.5 tabular-nums">{fmtValue(r.fmt, r.value)}</p>
              <p className={'text-[12px] tabular-nums ' + (r.trend === 1 ? 'text-emerald-700' : r.trend === -1 ? 'text-rose-700' : 'text-muted')}>
                {r.delta == null ? (r.prev == null ? ' ' : 'no change') : fmtDelta(r, r.delta) + ' vs ' + fmtValue(r.fmt, r.prev)}
              </p>
            </a>
          ))}
          {labor.d ? <>
            <a href="/labor" className={card + ' p-3 block hover:border-ink/30'} title="Housekeeping hours over departure cleans, from the Labor report">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Hours per clean</p>
              <p className="text-[21px] font-semibold text-ink mt-0.5 tabular-nums">{r1(num(labor.d.hoursPerClean))}</p>
              <p className="text-[12px] text-muted tabular-nums">{showMoney && num(labor.d.costPerClean) != null ? usd(labor.d.costPerClean) + ' labor a clean' : ' '}</p>
            </a>
            <a href="/labor" className={card + ' p-3 block hover:border-ink/30'} title="Every hour on the Homebase clock in the week, and how many were overtime">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Hours on the clock</p>
              <p className="text-[21px] font-semibold text-ink mt-0.5 tabular-nums">{r1(num(labor.d.totals?.hours))}</p>
              <p className={'text-[12px] tabular-nums ' + ((num(labor.d.totals?.overtime) || 0) > 0 ? 'text-amber-700' : 'text-muted')}>{r1(num(labor.d.totals?.overtime))} overtime · {labor.d.totals?.people ?? '—'} people</p>
            </a>
          </> : null}
        </div>
        {labor.d && labor.d.payrollComplete === false ? <p className="text-[12px] text-amber-700">Homebase did not return every day of this week, so the hours here are a floor.</p> : null}
      </section>

      {/* ---- 2. Hours against tasks ---- */}
      <section className="space-y-2">
        <div className="flex items-baseline gap-2"><h2 className={h2}>A lot of hours, very few tasks</h2><span className={sub}>{FLAG_MIN_HOURS}+ hours in the week with few closed tasks, or little of the clock on a task</span></div>
        <BlockNote b={labor} what="the Labor report" />
        {labor.d ? (flags.length ? <HoursTable flags={flags} /> : <p className={card + ' p-3 text-[13px] text-muted'}>Nobody stands out this week: everyone with {FLAG_MIN_HOURS} or more hours has tasks and task time to match.</p>) : null}
        {labor.d && flags.length ? <p className={sub}>A question to ask, not a verdict. A timer that was never started, or work done outside Breezeway, looks the same from here. Hours are Homebase; tasks and task time are Breezeway.</p> : null}
      </section>

      {/* ---- 3. Bills ---- */}
      <BillsSection can={can} today={today} view={bills} commit={commit} />

      {/* ---- 4. Pending items ---- */}
      <section className="space-y-2">
        <h2 className={h2}>Pending items</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
          <Count href="/owner-onboarding" label="Onboardings open" v={ob ? ob.open : null} warn={ob ? ob.late : 0} warnWords="past live date" />
          <Count href="/blocked" label="Units blocked now" v={num(blocked.d?.liveNow)} sub={blocked.d ? `${blocked.d.nightsBlocked ?? '—'} nights in 30 days` : blocked.err ? 'could not load' : ''} />
          <Count href="/glitches" label="Guest issues open" v={num(day.d?.tiles?.glitches?.open)} warn={num(day.d?.tiles?.glitches?.overdue) || 0} warnWords="overdue" />
          <Count href="/claims" label="Claims open" v={num(day.d?.tiles?.claims?.open)} warn={num(day.d?.tiles?.claims?.dueSoon) || 0} warnWords="due soon" />
          <Count href="/boards" label="Tasks & Projects open" v={pq?.tasks ? pq.tasks.open : null} warn={pq?.tasks ? pq.tasks.overdue : 0} warnWords="overdue" />
          <Count href="/plan" label="Field tasks overdue" v={num(day.d?.tiles?.overdue?.total)} />
          <Count href="/command" label="Unpaid stays" v={pq?.unpaid ? pq.unpaid.count : null} sub={pq?.unpaid ? `${pq.unpaid.inHouse} in house` : ''} />
          <Count href="/owner-audit" label="Statement items flagged" v={pq?.statements ? pq.statements.review + pq.statements.action : null} />
        </div>
        {(meta.pending?.degraded || []).length ? <p className="text-[12px] text-amber-700">Not all of this could be read: {(meta.pending.degraded as string[]).join(' · ')}</p> : null}
        {ob ? (
          <div className={card + ' overflow-x-auto'}>
            <table className="w-full text-[12.5px]">
              <thead><tr className="text-left text-muted"><th className="p-2 font-semibold">Onboarding</th><th className="p-2 font-semibold">Owner</th><th className="p-2 font-semibold">Stage</th><th className="p-2 font-semibold">Live date</th><th className="p-2 font-semibold">Still missing</th></tr></thead>
              <tbody>
                {obOpen.map(r => (
                  <tr key={r.code} className="border-t border-line align-top">
                    <td className="p-2 text-ink">{r.property || '—'}</td>
                    <td className="p-2">{r.owner}</td>
                    <td className="p-2">{r.stage}</td>
                    <td className={'p-2 whitespace-nowrap ' + (r.late ? 'text-rose-700 font-semibold' : '')}>{r.liveDate ? dayWords(r.liveDate) + (r.late ? ` · ${Math.abs(r.daysToLive)} days late` : '') : <span className="text-amber-700">not set</span>}</td>
                    <td className="p-2 text-muted">{(r.missing as string[]).filter(m => m !== 'Live date').join(', ') || '—'}</td>
                  </tr>
                ))}
                {!obOpen.length ? <tr className="border-t border-line"><td className="p-2 text-muted" colSpan={5}>No owner onboardings are open.</td></tr> : null}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {/* ---- 5. Topics ---- */}
      <TopicsSection can={can} topics={doc.topics} commit={commit} />

      {/* ---- 6. Action items ---- */}
      <ActionsSection can={can} today={today} actions={doc.actions} commit={commit} />

      <p className={sub + ' print:hidden'}>
        {saving ? <><Loader2 size={11} className="inline animate-spin" /> Saving…</> : doc.updatedAt ? `Bills, topics and action items last saved ${new Date(doc.updatedAt).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${doc.updatedBy ? ' by ' + doc.updatedBy : ''}.` : 'Nothing saved on this page yet.'}
        {' '}Paid bills and finished action items stay for two weeks, then drop off.
      </p>
    </div>
  )
}

function Count({ href, label, v, warn, warnWords, sub: s }: { href: string; label: string; v: number | null; warn?: number; warnWords?: string; sub?: string }) {
  return (
    <a href={href} className={card + ' p-3 block hover:border-ink/30'}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p>
      <p className="text-[21px] font-semibold text-ink mt-0.5 tabular-nums">{v == null ? '—' : v.toLocaleString('en-US')}</p>
      <p className={'text-[12px] ' + (warn ? 'text-rose-700 font-semibold' : 'text-muted')}>{warn ? `${warn} ${warnWords}` : s || ' '}</p>
    </a>
  )
}

function HoursTable({ flags }: { flags: HoursFlag[] }) {
  return (
    <div className={card + ' overflow-x-auto'}>
      <table className="w-full text-[12.5px]">
        <thead><tr className="text-left text-muted"><th className="p-2 font-semibold">Person</th><th className="p-2 font-semibold">Team</th><th className="p-2 font-semibold text-right">Hours</th><th className="p-2 font-semibold text-right">Tasks closed</th><th className="p-2 font-semibold text-right">Hours on tasks</th><th className="p-2 font-semibold text-right">Hours with no task</th><th className="p-2 font-semibold">Why it is here</th></tr></thead>
        <tbody>
          {flags.map(f => (
            <tr key={f.name} className="border-t border-line align-top">
              <td className="p-2 text-ink font-semibold">{f.name}</td>
              <td className="p-2">{DEPT[f.dept] || f.dept}</td>
              <td className="p-2 text-right tabular-nums">{f.hours}</td>
              <td className="p-2 text-right tabular-nums">{f.tasks}</td>
              <td className="p-2 text-right tabular-nums">{f.taskHours}</td>
              <td className="p-2 text-right tabular-nums text-rose-700 font-semibold">{f.untracked}</td>
              <td className="p-2 text-muted">{f.why.join('. ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type Commit = (fn: (d: MeetingDoc) => MeetingDoc) => void

function BillsSection({ can, today, view, commit }: { can: boolean; today: string; view: ReturnType<typeof billView>; commit: Commit }) {
  const [f, setF] = useState({ vendor: '', invoice: '', amount: '', due: '', note: '' })
  const [paste, setPaste] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const add = () => {
    const vendor = f.vendor.trim()
    if (!vendor) { setMsg('A bill needs a vendor.'); return }
    const b: Bill = { id: mkId('b'), vendor, invoice: f.invoice.trim(), amount: parseAmount(f.amount), due: parseDue(f.due, today), note: f.note.trim(), paidAt: null, addedAt: new Date().toISOString() }
    commit(d => ({ ...d, bills: [...d.bills, b] }))
    setF({ vendor: '', invoice: '', amount: '', due: '', note: '' })
    setMsg(f.amount.trim() && b.amount == null ? 'Added, but the amount was not a number so it is blank.' : f.due.trim() && !b.due ? 'Added, but the due date was not a date so it is blank.' : '')
  }
  const addPasted = () => {
    const r = parseBillLines(paste || '', today, new Date().toISOString())
    if (!r.bills.length) { setMsg('No bills found in what was pasted. One bill a line: Vendor | Invoice | Amount | Due | Note.'); return }
    commit(d => ({ ...d, bills: [...d.bills, ...r.bills] }))
    setPaste(null); setMsg(`Added ${r.bills.length} bill${r.bills.length === 1 ? '' : 's'}${r.skipped ? `, skipped ${r.skipped} line${r.skipped === 1 ? '' : 's'} with no vendor` : ''}.`)
  }
  const setPaid = (id: string, paid: boolean) => commit(d => ({ ...d, bills: d.bills.map(b => (b.id === id ? { ...b, paidAt: paid ? new Date().toISOString() : null } : b)) }))
  const remove = (id: string) => commit(d => ({ ...d, bills: d.bills.filter(b => b.id !== id) }))
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className={h2}>Bills</h2>
        <span className="text-[13px] text-ink tabular-nums"><b>{view.openCount}</b> open · <b>{usd(view.openTotal)}</b></span>
        {view.overdueCount ? <span className="text-[13px] text-rose-700 font-semibold tabular-nums">{view.overdueCount} past due · {usd(view.overdueTotal)}</span> : null}
        {view.noAmount ? <span className={sub}>{view.noAmount} with no amount, not in the total</span> : null}
      </div>
      <div className={card + ' overflow-x-auto'}>
        <table className="w-full text-[12.5px]">
          <thead><tr className="text-left text-muted"><th className="p-2 font-semibold">Vendor</th><th className="p-2 font-semibold">Invoice</th><th className="p-2 font-semibold text-right">Amount</th><th className="p-2 font-semibold">Due</th><th className="p-2 font-semibold">Note</th><th className="p-2 print:hidden" /></tr></thead>
          <tbody>
            {view.open.map(b => (
              <tr key={b.id} className="border-t border-line align-top">
                <td className="p-2 text-ink font-semibold">{b.vendor}</td>
                <td className="p-2">{b.invoice || '—'}</td>
                <td className="p-2 text-right tabular-nums">{usd(b.amount)}</td>
                <td className={'p-2 whitespace-nowrap ' + (b.overdue ? 'text-rose-700 font-semibold' : '')}>{b.due ? dayWords(b.due) + (b.daysLate ? ` · ${b.daysLate} day${b.daysLate === 1 ? '' : 's'} late` : '') : '—'}</td>
                <td className="p-2 text-muted">{b.note || '—'}</td>
                <td className="p-2 whitespace-nowrap text-right print:hidden">{can ? <>
                  <button className={btn + ' !py-1'} onClick={() => setPaid(b.id, true)} title="Mark this bill paid"><Check size={12} /> Paid</button>{' '}
                  <button className={iconBtn} onClick={() => remove(b.id)} title="Take this bill off the list"><Trash2 size={13} /></button>
                </> : null}</td>
              </tr>
            ))}
            {!view.open.length ? <tr className="border-t border-line"><td className="p-2 text-muted" colSpan={6}>No open bills on the list.</td></tr> : null}
            {view.paid.map(b => (
              <tr key={b.id} className="border-t border-line align-top text-muted">
                <td className="p-2 line-through">{b.vendor}</td><td className="p-2">{b.invoice || '—'}</td><td className="p-2 text-right tabular-nums">{usd(b.amount)}</td>
                <td className="p-2 text-emerald-700 whitespace-nowrap">paid {dayWords(String(b.paidAt).slice(0, 10))}</td><td className="p-2">{b.note || '—'}</td>
                <td className="p-2 text-right print:hidden">{can ? <button className={iconBtn} onClick={() => setPaid(b.id, false)} title="Not paid after all: back to open"><Undo2 size={13} /></button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {can ? (
        <div className="space-y-2 print:hidden">
          <div className="flex flex-wrap items-center gap-1.5">
            <input className={inp + ' w-44'} placeholder="Vendor" value={f.vendor} onChange={e => setF({ ...f, vendor: e.target.value })} />
            <input className={inp + ' w-32'} placeholder="Invoice" value={f.invoice} onChange={e => setF({ ...f, invoice: e.target.value })} />
            <input className={inp + ' w-28'} placeholder="Amount" inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} />
            <input className={inp + ' w-28'} placeholder="Due, 12/19" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} />
            <input className={inp + ' flex-1 min-w-[10rem]'} placeholder="Note" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') add() }} />
            <button className={btn} onClick={add}><Plus size={13} /> Add bill</button>
            <button className={btn} onClick={() => { setPaste(p => (p == null ? '' : null)); setMsg('') }}>{paste == null ? 'Paste several' : 'Close'}</button>
          </div>
          {paste != null ? (
            <div className="space-y-1.5">
              <textarea className={inp + ' w-full h-28 font-mono text-[12px]'} placeholder={'One bill a line:\nVendor | Invoice | Amount | Due | Note\nOpal Works | #339 | 5150.94 | 12/19 | vendor says unpaid'} value={paste} onChange={e => setPaste(e.target.value)} />
              <button className={btn} onClick={addPasted}><Plus size={13} /> Add these bills</button>
            </div>
          ) : null}
          {msg ? <p className={sub}>{msg}</p> : null}
        </div>
      ) : null}
    </section>
  )
}

function TopicsSection({ can, topics, commit }: { can: boolean; topics: Topic[]; commit: Commit }) {
  const [title, setTitle] = useState('')
  const add = () => { const t = title.trim(); if (!t) return; commit(d => ({ ...d, topics: [...d.topics, { id: mkId('t'), title: t, note: '' }] })); setTitle('') }
  return (
    <section className="space-y-2">
      <div className="flex items-baseline gap-2"><h2 className={h2}>Topics</h2><span className={sub}>they stay week to week until you take one off</span></div>
      <div className="grid md:grid-cols-2 gap-2.5">
        {topics.map(t => (
          <div key={t.id} className={card + ' p-3 space-y-1.5'}>
            <div className="flex items-center gap-2">
              <p className="text-[13.5px] font-semibold text-ink mr-auto">{t.title}</p>
              {can ? <button className={iconBtn} onClick={() => commit(d => ({ ...d, topics: d.topics.filter(x => x.id !== t.id) }))} title="Take this topic off the meeting"><Trash2 size={13} /></button> : null}
            </div>
            <NoteBox key={t.id + ':' + t.note} value={t.note} can={can} onSave={note => commit(d => ({ ...d, topics: d.topics.map(x => (x.id === t.id ? { ...x, note } : x)) }))} />
          </div>
        ))}
        {!topics.length ? <p className={card + ' p-3 text-[13px] text-muted'}>No topics on the meeting.</p> : null}
      </div>
      {can ? (
        <div className="flex items-center gap-1.5 print:hidden">
          <input className={inp + ' w-72'} placeholder="Add a topic" value={title} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add() }} />
          <button className={btn} onClick={add}><Plus size={13} /> Add topic</button>
        </div>
      ) : null}
    </section>
  )
}

/** A note that saves when you click away, so typing never fights a save. */
function NoteBox({ value, can, onSave }: { value: string; can: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  if (!can) return value ? <p className="text-[13px] text-ink whitespace-pre-wrap">{value}</p> : <p className={sub}>No notes.</p>
  return <>
    <textarea className={inp + ' w-full min-h-[3.5rem] print:hidden'} placeholder="Notes and decisions" value={v} onChange={e => setV(e.target.value)} onBlur={() => { if (v.trim() !== value) onSave(v.trim()) }} />
    <p className="hidden print:block text-[13px] text-ink whitespace-pre-wrap">{v}</p>
  </>
}

function ActionsSection({ can, today, actions, commit }: { can: boolean; today: string; actions: Action[]; commit: Commit }) {
  const [f, setF] = useState({ text: '', owner: '', due: '' })
  const add = () => {
    const text = f.text.trim(); if (!text) return
    commit(d => ({ ...d, actions: [...d.actions, { id: mkId('a'), text, owner: f.owner.trim(), due: parseDue(f.due, today), doneAt: null, addedAt: new Date().toISOString() }] }))
    setF({ text: '', owner: '', due: '' })
  }
  const open = actions.filter(a => !a.doneAt).sort((a, b) => (a.due || '9').localeCompare(b.due || '9'))
  const done = actions.filter(a => !!a.doneAt).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)))
  const toggle = (id: string, on: boolean) => commit(d => ({ ...d, actions: d.actions.map(a => (a.id === id ? { ...a, doneAt: on ? new Date().toISOString() : null } : a)) }))
  const row = (a: Action) => {
    const late = !a.doneAt && isYmd(a.due) && a.due < today
    return (
      <li key={a.id} className="flex items-start gap-2 py-1.5 border-t border-line first:border-t-0">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-emerald-700" checked={!!a.doneAt} disabled={!can} onChange={e => toggle(a.id, e.target.checked)} aria-label={'Done: ' + a.text} />
        <span className={'text-[13px] mr-auto ' + (a.doneAt ? 'text-muted line-through' : 'text-ink')}>{a.text}</span>
        {a.owner ? <span className="text-[12px] text-ink font-semibold whitespace-nowrap">{a.owner}</span> : <span className="text-[12px] text-amber-700 whitespace-nowrap">no owner</span>}
        <span className={'text-[12px] whitespace-nowrap w-24 text-right ' + (late ? 'text-rose-700 font-semibold' : 'text-muted')}>{a.doneAt ? 'done ' + dayWords(String(a.doneAt).slice(0, 10)) : a.due ? (late ? 'was due ' : 'due ') + dayWords(a.due) : 'no date'}</span>
        {can ? <button className={iconBtn} onClick={() => commit(d => ({ ...d, actions: d.actions.filter(x => x.id !== a.id) }))} title="Remove this action item"><Trash2 size={13} /></button> : null}
      </li>
    )
  }
  return (
    <section className="space-y-2">
      <div className="flex items-baseline gap-2"><h2 className={h2}>Action items</h2><span className={sub}>{open.length} open · open ones carry to next Monday</span></div>
      <ul className={card + ' px-3 py-1'}>
        {open.map(row)}{done.map(row)}
        {!actions.length ? <li className="py-2 text-[13px] text-muted">No action items yet.</li> : null}
      </ul>
      {can ? (
        <div className="flex flex-wrap items-center gap-1.5 print:hidden">
          <input className={inp + ' flex-1 min-w-[14rem]'} placeholder="What needs to happen" value={f.text} onChange={e => setF({ ...f, text: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') add() }} />
          <input className={inp + ' w-36'} placeholder="Owner" value={f.owner} onChange={e => setF({ ...f, owner: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') add() }} />
          <input className={inp + ' w-28'} placeholder="Due, 12/28" value={f.due} onChange={e => setF({ ...f, due: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') add() }} />
          <button className={btn} onClick={add}><Plus size={13} /> Add</button>
        </div>
      ) : null}
    </section>
  )
}
