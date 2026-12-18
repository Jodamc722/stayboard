'use client'
// OPS TODAY on a market desk (Jon, 2026-12-18 8:34 AM ET: "the ops view of today"; mockup "0 · Today board").
// Six tiles, then Turns first · To assign · Running late · Inspections · Field issues, and a rail with the team on
// shift (KPI load of the shift), open / close and the brief card. No guest messages, claims, refunds or Eve here:
// those stay on the classic list under All markets. Tap a row → the task sheet (assign goes through the guard).
// Rules: lib/one-page-today-rules. Data: /api/command-center + /api/one-page/today.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { TaskSheet } from '@/components/TaskSheet'
import type { CcTask } from '@/lib/command-center-rules'
import type { RosterPerson } from '@/lib/dispatch-rules'
import { inMarket, todayTiles, turnsFirst, toAssign, runningLate, inspectionsDue, loads, fieldIssues, unitLabel, type TodayExtra, type CleanState } from '@/lib/one-page-today-rules'

const NAVY = '#0A175F', SAND = '#F3EADB', RED = '#B42318', SLATE = '#6D7480'
type Cc = { ok: boolean; today: string; tasks: CcTask[]; onShift: Record<string, { label: string; market: string }>; kpiView?: boolean; shiftMin?: number; error?: string }
const etNow = () => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()); const g = (k: string) => Number(p.find(x => x.type === k)?.value || 0); return g('hour') * 60 + g('minute') }

const STATE_STYLE: Record<CleanState, { bg: string; fg: string }> = { 'not started': { bg: '#FFFFFF', fg: SLATE }, 'in progress': { bg: SAND, fg: NAVY }, done: { bg: NAVY, fg: '#FFFFFF' } }
function StateTag({ s }: { s: CleanState }) {
  const st = STATE_STYLE[s]
  return <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[11px] font-semibold" style={{ background: st.bg, color: st.fg }}>{s[0].toUpperCase() + s.slice(1)}</span>
}
function Section({ title, count, children, empty }: { title: string; count: number; children: ReactNode; empty: string }) {
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <h3 className="text-[13px] font-semibold text-ink">{title} <span className="ml-1 text-slate-500 font-normal">{count}</span></h3>
      {count ? <ul className="mt-2 divide-y divide-[#EEF0F4]">{children}</ul> : <p className="mt-1 text-[12.5px] text-slate-500">{empty}</p>}
    </section>)
}
function Row({ onClick, left, right, sub }: { onClick?: () => void; left: ReactNode; right?: ReactNode; sub?: ReactNode }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="flex w-full items-start gap-2 py-2 text-left hover:bg-[#FBF7F4] rounded-md px-1">
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-semibold text-ink break-words">{left}</span>
          {sub ? <span className="block text-[12px] text-slate-600">{sub}</span> : null}
        </span>
        {right}
      </button>
    </li>)
}

export function OnePageToday({ market, briefCard }: { market: string; briefCard?: ReactNode }) {
  const [cc, setCc] = useState<Cc | null>(null)
  const [extra, setExtra] = useState<(TodayExtra & { ok: boolean }) | null>(null)
  const [roster, setRoster] = useState<RosterPerson[]>([])
  const [sheet, setSheet] = useState<CcTask | null>(null)
  const [toast, setToast] = useState('')
  const load = useCallback(() => {
    fetch('/api/command-center', { cache: 'no-store' }).then(r => r.json()).then(setCc).catch(() => setCc({ ok: false, error: 'Could not load the day.' } as Cc))
    fetch('/api/one-page/today?market=' + encodeURIComponent(market), { cache: 'no-store' }).then(r => r.json()).then(setExtra).catch(() => setExtra(null))
  }, [market])
  useEffect(() => { setCc(null); setExtra(null); load() }, [load])
  useEffect(() => { fetch('/api/breezeway/people', { cache: 'no-store' }).then(r => r.json()).then(j => setRoster(Array.isArray(j.people) ? j.people : [])).catch(() => {}) }, [])

  const ex: TodayExtra = extra && extra.ok ? extra : { arrivals: {}, issues: [], openClose: { opened: false, closed: false, openedBy: null, closedBy: null } }
  const tasks = useMemo(() => cc?.ok ? inMarket(cc.tasks || [], market) : [], [cc, market])
  const nowMin = etNow()
  const v = useMemo(() => ({
    tiles: todayTiles(tasks, ex, !!cc?.kpiView), turns: turnsFirst(tasks, ex), assign: toAssign(tasks, ex),
    late: runningLate(tasks, ex, nowMin, Date.now()), insp: inspectionsDue(tasks), issues: fieldIssues(ex), team: loads(tasks, cc?.shiftMin || 480),
  }), [tasks, extra, cc]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!cc) return <p className="text-[13px] text-slate-500">Loading the day…</p>
  if (!cc.ok) return <p className="text-[13px] text-slate-600">{cc.error || 'Could not load the day.'}</p>
  const open = (t: CcTask) => setSheet(t)
  const who = (t: CcTask) => t.assignees.length ? t.assignees.map(a => a.split(/\s+/)[0]).join(' + ') : 'No one yet'
  const oc = ex.openClose

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {v.tiles.map(t => (
          <div key={t.key} className="rounded-xl border border-line bg-white px-3 py-2.5">
            <div className="text-[28px] font-bold leading-none" style={{ color: t.now ? RED : NAVY }}>{t.value}</div>
            <div className="mt-1 text-[13px] font-semibold" style={{ color: SLATE }}>{t.label}</div>
            {t.sub ? <div className="text-[11.5px] text-slate-500 truncate">{t.sub}</div> : null}
          </div>))}
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1 grid gap-3 items-start xl:grid-cols-2">
          <Section title="Turns first" count={v.turns.length} empty="No same-day turns today.">
            {v.turns.map(r => <Row key={r.id} onClick={() => open(r.task)} left={r.unit} sub={`Guest at ${r.time} · ${r.who || 'No one yet'}`} right={<StateTag s={r.state} />} />)}
          </Section>
          <Section title="To assign" count={v.assign.length} empty="Every departure clean has someone.">
            {v.assign.map(t => <Row key={t.id} onClick={() => open(t)} left={unitLabel(t)} sub={t.sameDay || (t.listingId && ex.arrivals[t.listingId] != null) ? 'Guest arrives today' : 'Departure clean'}
              right={<span className="shrink-0 rounded-lg px-2.5 py-1 text-[12px] font-semibold text-white" style={{ background: NAVY }}>Assign</span>} />)}
          </Section>
          <Section title="Running late" count={v.late.length} empty="Nothing running late.">
            {v.late.map(r => <Row key={r.id} onClick={() => open(r.task)} left={r.unit} sub={`${r.why} · ${r.who}`} right={<span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: RED }} aria-label="now" />} />)}
          </Section>
          <Section title="Inspections due" count={v.insp.length} empty="No inspections left today.">
            {v.insp.map(t => <Row key={t.id} onClick={() => open(t)} left={unitLabel(t)} sub={`${t.name} · ${who(t)}`} right={<StateTag s={t.started ? 'in progress' : 'not started'} />} />)}
          </Section>
          <Section title="Field issues" count={v.issues.length} empty="No maintenance issues on today's turns.">
            {v.issues.map(i => <Row key={i.id} left={i.unit} sub={`${i.category} · open since ${i.since.slice(5).replace('-', '/')}`} />)}
          </Section>
        </div>

        <aside className="flex w-full flex-col gap-3 lg:w-[300px] shrink-0">
          <section className="rounded-2xl border border-line bg-white p-4">
            <h3 className="text-[14px] font-bold text-ink">Team today</h3>
            {v.team.length ? <ul className="mt-2 flex flex-col gap-2">
              {v.team.map(p => (
                <li key={p.person} className="text-[12.5px]">
                  <div className="flex items-baseline justify-between gap-2"><span className="font-semibold text-ink truncate">{p.person.split(/\s+/)[0]}{cc.onShift[p.person] ? '' : ' · off shift'}</span><span className="text-slate-500 shrink-0">{(p.kpiMin / 60).toFixed(1)} of {((cc.shiftMin || 480) / 60).toFixed(0)} h</span></div>
                  <div className="mt-1 h-1.5 rounded-full" style={{ background: '#EEF0F4' }}><div className="h-1.5 rounded-full" style={{ width: Math.min(100, p.pct) + '%', background: NAVY }} /></div>
                </li>))}
            </ul> : <p className="mt-1 text-[12.5px] text-slate-500">No one holds work here yet.</p>}
          </section>
          <section className="rounded-2xl border border-line bg-white p-4">
            <h3 className="text-[14px] font-bold text-ink">Open / close</h3>
            <p className="mt-1 text-[12.5px] text-slate-700">{oc.opened ? `Opened${oc.openedBy ? ' by ' + oc.openedBy : ''}` : 'Not opened yet'} · {oc.closed ? `Closed${oc.closedBy ? ' by ' + oc.closedBy : ''}` : 'Not closed'}</p>
            <Link href="/checklist" className="mt-1 inline-block text-[12px] font-semibold hover:underline" style={{ color: NAVY }}>Open the checklist</Link>
          </section>
          {briefCard}
        </aside>
      </div>

      {sheet && <TaskSheet task={{ id: sheet.id, unit: unitLabel(sheet), name: sheet.name, kind: sheet.kind, date: cc.today, done: sheet.done, started: sheet.started, listingId: sheet.listingId, assigneeIds: sheet.assigneeIds || [], assignees: sheet.assignees, reportUrl: sheet.reportUrl }}
        roster={roster} onShift={Object.keys(cc.onShift || {})} today={cc.today} onClose={() => setSheet(null)}
        onSaved={text => { setSheet(null); setToast(text); setTimeout(() => setToast(''), 4000); load() }} />}
      {toast ? <div role="status" className="fixed bottom-4 left-1/2 z-50 max-w-[92vw] -translate-x-1/2 rounded-xl px-4 py-2.5 text-[13px] font-semibold text-white shadow-lg" style={{ background: NAVY }}>{toast}</div> : null}
    </div>)
}
