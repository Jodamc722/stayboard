'use client'
import { kpiSourceLine } from '@/lib/drr-kpi-rules'
// OPS TODAY on a market desk (Jon, 2026-12-18 8:34 AM ET: "the ops view of today"; mockup "0 · Today board").
// RETHINK (12-18 20:42Z): date + counts strip, Needs you, one line per job (done folded). Round 3: one counts line, then the work by building (late first, then by guest arrival), field issues, and a rail with the team on
// shift (KPI load of the shift), open / close and the brief card. No guest messages, claims, refunds or Eve here:
// those stay on the classic list under All markets. Tap a row → the task sheet (assign goes through the guard).
// Rules: lib/one-page-today-rules. Data: /api/command-center + /api/one-page/today.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { TaskSheet } from '@/components/TaskSheet'
import type { CcTask } from '@/lib/command-center-rules'
import type { RosterPerson } from '@/lib/dispatch-rules'
import { deskUnit, deskBuilding, deskTitle, personName, urgentIssue } from '@/lib/segments'
import { kpiDays, hrs, roomWord } from '@/lib/one-page-kpi-rules'
import { inMarket, todayCounts, workByBuilding, workByPerson, unitsOf, needsYou, fieldIssues, unitLabel, type TodayExtra, type CleanState, type WorkRow } from '@/lib/one-page-today-rules'

const NAVY = '#0A175F', SAND = '#F3EADB', RED = '#B42318', SLATE = '#6D7480'
type Cc = { ok: boolean; today: string; tasks: CcTask[]; onShift: Record<string, { label: string; market: string }>; kpiView?: boolean; shiftMin?: number; kpiSource?: 'drr' | 'estimate' | 'mixed' | null; error?: string }
const etNow = () => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()); const g = (k: string) => Number(p.find(x => x.type === k)?.value || 0); return g('hour') * 60 + g('minute') }

/** "Pompano 906 · 4" under "Pompano 906" → "4"; "Eden common areas" → "Common areas". */
const unitPart = (u: string, b: string) => { const r = u.startsWith(b) ? u.slice(b.length).replace(/^[\s·]+/, '') : u; return r ? r.charAt(0).toUpperCase() + r.slice(1) : u }
// Mia 12-21 chip spec: To clean = dashed slate outline; In progress = sand; Done = slate check on a faded row (no fill).
function StateTag({ s }: { s: CleanState }) {
  if (s === 'done') return <span className="shrink-0 text-[11px] font-semibold" style={{ color: SLATE }}>✓ Done</span>
  if (s === 'in progress') return <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ background: SAND, color: NAVY }}>In progress</span>
  return <span className="shrink-0 rounded-full border border-dashed px-2 py-0.5 text-[11px] font-semibold" style={{ borderColor: SLATE, color: SLATE }}>Not started</span>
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

/** One job line. Phone: label + job on line 1, person + state on line 2; the job is never cut (Mia 12-18). Done = faded.
 *  A team NOTE on the task shows under it (team feedback 12-21: "unit is clean, we delete the task in BW"). */
function JobRow({ r, label, onOpen, hideWho }: { r: WorkRow; label: string; onOpen: (t: CcTask) => void; hideWho?: boolean }) {
  return (
    <li><button type="button" onClick={() => onOpen(r.task)} className="block w-full rounded-md px-1 py-1.5 text-left text-[13px] hover:bg-[#FBF7F4]" style={r.state === 'done' ? { opacity: 0.5 } : undefined}>
      <span className="flex w-full flex-wrap items-center gap-x-2 sm:flex-nowrap">
        {label ? <span className="shrink-0 font-semibold text-ink sm:min-w-[110px] sm:max-w-[200px] sm:truncate">{label}</span> : null}
        {/* Mia 12-21: departure cleans are the default, so they carry no word; only a turn says so. Exceptions keep their name. */}
        <span className="min-w-0 flex-1 text-slate-600 sm:truncate">{r.task.kind === 'departures' ? (r.when ? <>Turn · <b className="text-ink">guest {r.when}</b></> : null) : <>{r.what.replace(/ · guest at .*/, '')}{r.when ? <> · <b className="text-ink">guest {r.when}</b></> : null}</>}</span>
        <span className="basis-full sm:hidden" aria-hidden />
        {hideWho ? null : <span className="shrink-0 font-semibold" style={{ color: r.who || r.state === 'done' ? NAVY : RED }}>{r.who ? r.task.assignees.map(a => personName(a.split(/\s+/)[0])).join(' + ') : 'No one'}</span>}
        {r.late ? <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: RED }} aria-label="now" /> : <StateTag s={r.state} />}
      </span>
      {r.task.note ? <span className={'mt-0.5 block text-[12px] italic text-slate-600 ' + (label ? 'sm:pl-[118px]' : '')}>Note · {r.task.note}</span> : null}
    </button></li>)
}

export function OnePageToday({ market, briefCard }: { market: string; briefCard?: ReactNode }) {
  const [cc, setCc] = useState<Cc | null>(null)
  const [extra, setExtra] = useState<(TodayExtra & { ok: boolean }) | null>(null)
  const [roster, setRoster] = useState<RosterPerson[]>([])
  const [sheet, setSheet] = useState<CcTask | null>(null)
  const [toast, setToast] = useState('')
  const [showDone, setShowDone] = useState<Record<string, boolean>>({})
  // Jon 12-21: Today groups by team member by default; By property (building > unit > tasks) is the switch.
  const [by, setBy] = useState<'person' | 'property'>('person')
  useEffect(() => { try { const v = localStorage.getItem('desk-today-by'); if (v === 'property') setBy('property') } catch {} }, [])
  const pickBy = (v: 'person' | 'property') => { setBy(v); try { localStorage.setItem('desk-today-by', v) } catch {} }
  const load = useCallback(() => {
    fetch('/api/command-center', { cache: 'no-store' }).then(r => r.json()).then(setCc).catch(() => setCc({ ok: false, error: 'Could not load the day.' } as Cc))
    fetch('/api/one-page/today?market=' + encodeURIComponent(market), { cache: 'no-store' }).then(r => r.json()).then(setExtra).catch(() => setExtra(null))
  }, [market])
  useEffect(() => { setCc(null); setExtra(null); load() }, [load])
  useEffect(() => { fetch('/api/breezeway/people', { cache: 'no-store' }).then(r => r.json()).then(j => setRoster(Array.isArray(j.people) ? j.people : [])).catch(() => {}) }, [])

  const ex: TodayExtra = extra && extra.ok ? extra : { arrivals: {}, issues: [], openClose: { opened: false, closed: false, openedBy: null, closedBy: null } }
  // Mia live review 12-18: rows read "Elser 4506" under "Elser", and clean titles. Display copy only; ids stay raw.
  const tasks = useMemo(() => cc?.ok ? inMarket(cc.tasks || [], market).map(t => ({ ...t, unit: deskUnit(t.unit, t.building), building: deskBuilding(t.building, t.unit), name: deskTitle(t.name, t.unit, t.building) })) : [], [cc, market])
  const nowMin = etNow()
  const v = useMemo(() => ({
    counts: todayCounts(tasks, ex), work: workByBuilding(tasks, ex, nowMin, Date.now()), people: { unassigned: [] as WorkRow[], people: [] as ReturnType<typeof workByPerson>['people'] }, need: [] as ReturnType<typeof needsYou>, issues: fieldIssues(ex), team: kpiDays(tasks),
  }), [tasks, extra, cc]) // eslint-disable-line react-hooks/exhaustive-deps

  v.people = workByPerson(v.work)
  v.need = needsYou(v.work, { onShift: cc?.onShift || null, issues: v.issues, arrivals: ex.arrivals, nowMin, occupied: ex.occupied, urgent: r => urgentIssue(r.task.kind, r.task.name, r.state, r.task.guestReported) })
  if (!cc) return <p className="text-[13px] text-slate-500">Loading the day…</p>
  if (!cc.ok) return <p className="text-[13px] text-slate-600">{cc.error || 'Could not load the day.'}</p>
  const open = (t: CcTask) => setSheet(t)
  const oc = ex.openClose

  return (
    <div className="flex flex-col gap-4">
      {/* RETHINK (Jon 12-18 20:42Z "too long, too texty"): the date and one count strip, a short "Needs you" box, then one
          line per job by building with the done ones folded away. KPIs live on the Dashboard. */}
      <p className="text-[13.5px] text-ink" aria-label="Today in numbers">
        <b>{new Date(cc.today + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}</b>{' · '}
        <b>{v.counts.departures}</b> departures · <b>{v.counts.arrivals}</b> arrivals · turns ready <b>{v.counts.turnsReady}/{v.counts.turns}</b> ·{' '}
        <span style={v.counts.unassigned ? { color: RED, fontWeight: 700 } : undefined}>{v.counts.unassigned} to assign</span> · inspections <b>{v.counts.inspDone}/{v.counts.insp}</b>
      </p>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1 flex flex-col gap-3">
          {v.need.length ? (
            <section className="rounded-2xl border border-line bg-white p-3" aria-label="Needs you">
              {/* Mia 12-21: a white card with a navy title; red stays only on the lines that are "now". */}
              <h3 className="text-[13px] font-bold" style={{ color: NAVY }}>Needs you <span className="font-normal text-slate-500">{v.need.length}</span></h3>
              <ul className="mt-1">
                {v.need.slice(0, 5).map(n => <li key={n.id}><button type="button" onClick={() => { if (n.row) open(n.row.task) }} className="flex w-full flex-wrap items-baseline gap-x-2 rounded-md px-1 py-1 text-left text-[13px] hover:bg-[#FBF7F4] sm:flex-nowrap">
                  <span className="font-semibold text-ink shrink-0">{n.unit}</span>{n.row ? <span className="min-w-0 truncate text-slate-600">{n.row.what.replace(/ · guest at .*/, '')}</span> : null}
                  {/* Phone: the reason gets its own line so it never runs past the box (Mia 12-18). */}
                  <span className="basis-full font-semibold sm:ml-auto sm:basis-auto sm:shrink-0" style={{ color: n.late ? RED : NAVY }}>{n.why}</span></button></li>)}
              </ul>
              {v.need.length > 5 ? <p className="px-1 text-[12px] text-slate-500">+{v.need.length - 5} more below</p> : null}
            </section>) : null}
          {v.work.length ? <div className="inline-flex self-start rounded-lg border border-line bg-white p-0.5 text-[12.5px] font-semibold" role="group" aria-label="Group by">
            {(['person', 'property'] as const).map(k => <button key={k} type="button" onClick={() => pickBy(k)} aria-pressed={by === k} className={'rounded-md px-3 py-1 ' + (by === k ? 'text-white' : 'text-slate-600')} style={by === k ? { background: NAVY } : undefined}>{k === 'person' ? 'By team member' : 'By property'}</button>)}
          </div> : null}
          {by === 'person' ? <>
            {v.people.unassigned.length ? (
              <section className="rounded-2xl border bg-white px-3 py-2" style={{ borderColor: RED }} aria-label="No one on it">
                <h3 className="flex items-baseline gap-2 py-1 text-[13px] font-semibold" style={{ color: RED }}>No one on it<span className="font-normal">{v.people.unassigned.length}</span></h3>
                <ul className="divide-y divide-[#EEF0F4]">{v.people.unassigned.map(r => <JobRow key={r.id} r={r} label={r.unit} onOpen={open} />)}</ul>
              </section>) : null}
            {v.people.people.map(p => {
              const key = 'p:' + p.person, rows = showDone[key] ? p.rows : p.rows.filter(r => r.state !== 'done')
              return (
              <section key={p.person} className="rounded-2xl border border-line bg-white px-3 py-2">
                <h3 className="flex items-baseline gap-2 py-1 text-[13px] font-semibold text-ink">{personName(p.person)}
                  <span className="font-normal text-slate-500">{p.open} open{p.done ? ` · ${p.done} done` : ''}{cc.onShift && !cc.onShift[p.person] && p.open ? ' · off shift' : ''}</span>
                  {!p.hk ? <span className="ml-auto text-[11px] font-semibold" style={{ color: SLATE }}>Other work</span> : null}</h3>
                {rows.length ? <ul className="divide-y divide-[#EEF0F4]">{rows.map(r => <JobRow key={r.id} r={r} label={r.unit} onOpen={open} hideWho={r.task.assignees.length < 2} />)}</ul> : <p className="px-1 pb-1 text-[12.5px] text-slate-500">All done.</p>}
                {p.done ? <button type="button" onClick={() => setShowDone(x => ({ ...x, [key]: !x[key] }))} className="px-1 py-1 text-[12px] font-semibold hover:underline" style={{ color: SLATE }}>{showDone[key] ? 'Hide done' : `Show ${p.done} done`}</button> : null}
              </section>) })}
          </> : <>
          {v.work.filter(g => g.rows.some(r => r.state !== 'done')).map(g => {
            const units = unitsOf(g), openU = units.filter(u => !u.done), doneU = units.filter(u => u.done)
            const open1 = g.rows.filter(r => r.state !== 'done')
            return (
            <section key={g.building} className="rounded-2xl border border-line bg-white px-3 py-2">
              <h3 className="flex items-baseline gap-2 py-1 text-[13px] font-semibold text-ink">{g.building}<span className="font-normal text-slate-500">{open1.length} open</span></h3>
              <ul className="divide-y divide-[#EEF0F4]">
                {(showDone[g.building] ? units : openU).map(u => <li key={u.unit} className="py-1">
                  <div className="px-1 pt-0.5 text-[12.5px] font-bold text-ink" style={u.done ? { opacity: 0.55 } : undefined}>{unitPart(u.unit, g.building)}</div>
                  <ul>{u.rows.map(r => <JobRow key={r.id} r={r} label="" onOpen={open} />)}</ul>
                </li>)}
              </ul>
              {doneU.length ? <button type="button" onClick={() => setShowDone(x => ({ ...x, [g.building]: !x[g.building] }))} className="px-1 py-1 text-[12px] font-semibold hover:underline" style={{ color: SLATE }}>{showDone[g.building] ? 'Hide done' : `${doneU.length} ${doneU.length === 1 ? 'unit' : 'units'} done`}</button> : null}
            </section>)
          })}
          {/* Mia live review 12-18: buildings with everything done fold into one line. */}
          {(() => { const done = v.work.filter(g => g.rows.every(r => r.state === 'done')); return done.length ? (
            <p className="rounded-2xl border border-line bg-white px-4 py-2.5 text-[12.5px] text-slate-600"><b className="text-ink">All done</b> · {done.map(g => `${g.building} (${g.rows.length})`).join(' · ')}</p>) : null })()}
          </>}
          {!v.work.length ? <section className="rounded-2xl border border-line bg-white px-6 py-10 text-center" aria-label="Nothing today">
            <p className="text-[15px] font-semibold text-ink">Nothing on the board today</p>
            <p className="mt-1 text-[12.5px] text-slate-500">No cleans, inspections or tasks are scheduled for this market. Check the Schedule for upcoming days.</p>
          </section> : null}
          {v.issues.filter(i => !(i.listingId && ex.arrivals[i.listingId] != null)).length ? <Section title="Field issues" count={v.issues.filter(i => !(i.listingId && ex.arrivals[i.listingId] != null)).length} empty="">
            {v.issues.filter(i => !(i.listingId && ex.arrivals[i.listingId] != null)).map(i => <Row key={i.id} left={deskUnit(i.unit, null)} sub={`${i.category} · open since ${i.since.slice(5).replace('-', '/')}`} />)}
          </Section> : null}
        </div>

        <aside className="flex w-full flex-col gap-3 lg:w-[300px] shrink-0">
          <section className="rounded-2xl border border-line bg-white p-4">
            <h3 className="text-[14px] font-bold text-ink">Team today</h3>
            {/* KPI DAY (Jon 12-18 22:27Z): a person's day = the KPI hours of their cleans; other tasks show apart. Over is navy bold, never red. */}
            {v.team.length ? <ul className="mt-2 flex flex-col gap-2.5">
              {/* Mia 12-21: most KPI room first, so the free person is on top. */}
              {v.team.slice().sort((a, b) => a.kpiMin - b.kpiMin || a.person.localeCompare(b.person)).map(p => { const shift = cc.shiftMin || 480; const room = roomWord(p.kpiMin, shift); return (
                <li key={p.person} className="text-[12.5px]">
                  <div className="flex items-baseline justify-between gap-2"><span className="font-semibold text-ink truncate">{personName(p.person.split(/\s+/)[0])}{cc.onShift[p.person] ? '' : ' · off shift'}</span><span className="text-slate-700 shrink-0">KPI day <b className="text-ink">{hrs(p.kpiMin)}</b></span></div>
                  <div className="mt-1 h-1.5 rounded-full" style={{ background: '#EEF0F4' }}><div className="h-1.5 rounded-full" style={{ width: Math.min(100, Math.round(100 * p.kpiMin / shift)) + '%', background: NAVY }} /></div>
                  <div className="mt-0.5 flex justify-between gap-2 text-[11.5px] text-slate-500"><span className="truncate">{p.cleans ? `${p.cleans} ${p.cleans === 1 ? 'clean' : 'cleans'}${p.other ? ` · +${p.other} other` : ''}` : `+${p.other} other`}</span>{room.text ? <span className="shrink-0" style={room.over ? { color: NAVY, fontWeight: 700 } : undefined}>{room.over ? room.text : room.text.replace(/^room for (.*)$/, '$1 room')}</span> : null}</div>
                </li>) })}
            </ul> : <p className="mt-1 text-[12.5px] text-slate-500">No one holds work here yet.</p>}
            {v.team.length && kpiSourceLine(cc.kpiSource) ? <p className="mt-2 text-[11px] text-slate-500">{kpiSourceLine(cc.kpiSource)}</p> : null}
          </section>
          <section className="rounded-2xl border border-line bg-white p-4">
            <h3 className="text-[14px] font-bold text-ink">Open / close</h3>
            <p className="mt-1 text-[12.5px] text-slate-700">{oc.opened ? `Opened${oc.openedBy ? ' by ' + oc.openedBy : ''}` : 'Not opened yet'} · {oc.closed ? `Closed${oc.closedBy ? ' by ' + oc.closedBy : ''}` : 'Not closed'}</p>
            <Link href="/checklist" className="mt-1 inline-block text-[12px] font-semibold hover:underline" style={{ color: NAVY }}>Open the checklist</Link>
          </section>
          {briefCard}
        </aside>
      </div>

      {sheet && <TaskSheet task={{ id: sheet.id, unit: unitLabel(sheet), name: sheet.name, kind: sheet.kind, date: cc.today, done: sheet.done, started: sheet.started, listingId: sheet.listingId, assigneeIds: sheet.assigneeIds || [], assignees: sheet.assignees, reportUrl: sheet.reportUrl, note: sheet.note }}
        roster={roster} onShift={Object.keys(cc.onShift || {})} today={cc.today} onClose={() => setSheet(null)}
        onSaved={text => { setSheet(null); setToast(text); setTimeout(() => setToast(''), 4000); load() }} />}
      {toast ? <div role="status" className="fixed bottom-4 left-1/2 z-50 max-w-[92vw] -translate-x-1/2 rounded-xl px-4 py-2.5 text-[13px] font-semibold text-white shadow-lg" style={{ background: NAVY }}>{toast}</div> : null}
    </div>)
}
