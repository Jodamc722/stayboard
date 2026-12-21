'use client'
// ONE-PAGE DESK, ROUND 2 pieces D + E: the Inspections and New properties tabs, read-only.
// Rules: lib/one-page-tabs-rules. Inspections read /api/one-page/week (the Schedule's own week); a tap opens the
// same task sheet as the Day board. New properties read /api/one-page/newprops.
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { TaskSheet } from '@/components/TaskSheet'
import type { RosterPerson } from '@/lib/dispatch-rules'
import type { WeekCard } from '@/lib/one-page-move-rules'
import { inspectionsView, type InspRow, type NewProp } from '@/lib/one-page-tabs-rules'

const NAVY = '#0A175F', SLATE = '#6D7480', SAND = '#F3EADB', RED = '#B42318'
const getJson = (u: string) => fetch(u, { cache: 'no-store' }).then(async r => ({ status: r.status, j: r.ok ? await r.json() : null })).catch(() => ({ status: 0, j: null }))
const yesterdayNY = () => { const d = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10) }
const where = (m: string) => (m === 'All' ? 'all markets' : m === 'North' ? 'Palm Beach' : m === 'NorthAll' ? 'Broward + Palm Beach' : m)
const dayLabel = (d: string, today: string) => d === today ? 'Today' : new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
const clock = (t?: string | null) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); if (!Number.isFinite(h)) return ''; return ((h % 12) || 12) + (m ? ':' + String(m).padStart(2, '0') : '') + (h < 12 ? ' AM' : ' PM') }

function Note({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-line bg-white p-4 text-[13px] text-slate-600">{children}</p>
}
function Tile({ label, value, now }: { label: string; value: string | number; now?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <div className="text-[28px] font-bold leading-none" style={{ color: now ? RED : NAVY }}>{value}</div>
      <div className="mt-1.5 text-[14px] font-semibold" style={{ color: SLATE }}>{label}</div>
    </div>)
}
function StateTag({ s }: { s: InspRow['state'] }) {
  const m = { done: { t: 'Done', bg: '#fff', c: SLATE, b: '#D9DCE3' }, started: { t: 'In progress', bg: SAND, c: NAVY, b: SAND }, late: { t: 'Late', bg: '#fff', c: RED, b: '#F1C9C5' }, due: { t: 'Due', bg: '#fff', c: NAVY, b: '#D9DCE3' } }[s]
  return <span className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold" style={{ background: m.bg, color: m.c, borderColor: m.b }}>{m.t}</span>
}

export function DeskInspections({ market }: { market: string }) {
  const [data, setData] = useState<{ today: string; cards: WeekCard[] } | 'none' | 'err' | null>(null)
  const [roster, setRoster] = useState<RosterPerson[]>([])
  const [sheet, setSheet] = useState<InspRow | null>(null)
  const [toast, setToast] = useState('')
  // From yesterday, so a missed inspection still shows (as Late) the next morning.
  const load = () => getJson('/api/one-page/week?market=' + encodeURIComponent(market) + '&from=' + yesterdayNY()).then(({ status, j }) => {
    if (status === 401 || status === 403) return setData('none')
    setData(j && j.ok ? { today: j.today, cards: j.cards || [] } : 'err')
  })
  useEffect(() => { setData(null); load() }, [market]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { fetch('/api/breezeway/people', { cache: 'no-store' }).then(r => r.json()).then(j => setRoster(Array.isArray(j.people) ? j.people : [])).catch(() => {}) }, [])
  const v = useMemo(() => (data && typeof data === 'object' ? inspectionsView(data.cards, data.today) : null), [data])

  if (data === null) return <Note>Loading inspections for {where(market)}…</Note>
  if (data === 'none') return <Note>Your login can't see the schedule yet.</Note>
  if (data === 'err' || !v) return <Note>Inspections didn't load. <Link href="/walks" className="font-semibold underline" style={{ color: NAVY }}>Open inspections</Link></Note>
  const today = (data as any).today as string
  return (
    <div className="max-w-3xl">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Today" value={v.tiles.today ? v.tiles.todayDone + ' of ' + v.tiles.today : '0'} />
        <Tile label="This week" value={v.tiles.week} />
        <Tile label="Late" value={v.tiles.late} now={v.tiles.late > 0} />
        <Tile label="Nobody assigned" value={v.tiles.open} />
      </div>
      <p className="mt-2 text-[12px]" style={{ color: SLATE }}>Breezeway inspections from yesterday through the next 5 days. Pass or fail isn't in Breezeway's feed yet, so this shows done, due and late.</p>
      {!v.days.length ? <div className="mt-3"><Note>No inspections scheduled in {where(market)} this week.</Note></div> : v.days.map(d => (
        <section key={d.date} className="mt-4">
          <h3 className="text-[14px] font-bold text-ink">{dayLabel(d.date, today)} <span className="font-semibold" style={{ color: SLATE }}>· {d.rows.length}</span></h3>
          <ul className="mt-2 flex flex-col gap-2">
            {d.rows.map(r => (
              <li key={r.id}>
                <button onClick={() => setSheet(r)} className={'flex w-full items-center gap-3 rounded-xl border border-line bg-white px-3 py-2.5 text-left hover:border-slate-400' + (r.state === 'done' ? ' opacity-60' : '')}>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-semibold text-ink" title={r.unit}>{r.unit}</div>
                    <div className="truncate text-[12px]" style={{ color: SLATE }}>{r.name}{r.time ? ' · ' + clock(r.time) : ''} · {r.assignees.length ? r.assignees.map(n => n.split(/\s+/)[0]).join(', ') : 'Nobody assigned'}</div>
                  </div>
                  <StateTag s={r.state} />
                </button>
              </li>))}
          </ul>
        </section>))}
      {sheet && <TaskSheet task={{ id: sheet.id, unit: sheet.unit, name: sheet.name, kind: sheet.kind, date: sheet.date, time: sheet.time, done: sheet.done, started: sheet.started, listingId: sheet.listingId, assigneeIds: sheet.assigneeIds, assignees: sheet.assignees }}
        roster={roster} onShift={[]} today={today} onClose={() => setSheet(null)}
        onSaved={text => { setSheet(null); setToast(text); setTimeout(() => setToast(''), 4000); load() }} />}
      {toast ? <div role="status" className="fixed bottom-4 left-1/2 z-50 max-w-[92vw] -translate-x-1/2 rounded-xl px-4 py-2.5 text-[13px] font-semibold text-white shadow-lg" style={{ background: NAVY }}>{toast}</div> : null}
    </div>)
}

export function DeskNewProps({ market }: { market: string }) {
  const [data, setData] = useState<NewProp[] | 'none' | 'err' | null>(null)
  useEffect(() => {
    setData(null)
    getJson('/api/one-page/newprops?market=' + encodeURIComponent(market)).then(({ status, j }) => {
      if (status === 401 || status === 403) return setData('none')
      setData(j && j.ok ? j.rows || [] : 'err')
    })
  }, [market])
  if (data === null) return <Note>Loading new properties for {where(market)}…</Note>
  if (data === 'none') return <Note>Your login can't see onboarding yet.</Note>
  if (data === 'err') return <Note>New properties didn't load.</Note>
  const live = (d: string | null) => d ? 'Live ' + new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No live date yet'
  return (
    <div className="max-w-3xl">
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Tile label="Coming online" value={data.length} />
        <Tile label="Past live date" value={data.filter(r => r.late).length} now={data.some(r => r.late)} />
        <Tile label="Waiting on owner" value={data.filter(r => r.nextWho === 'owner').length} />
      </div>
      {!data.length ? <div className="mt-3"><Note>No new homes onboarding in {where(market)}.</Note></div> : (
        <ul className="mt-4 flex flex-col gap-2">
          {data.map(r => (
            <li key={r.key} className="rounded-xl border border-line bg-white px-3 py-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-semibold text-ink" title={r.name}>{r.name}{r.units > 1 ? ' · ' + r.units + ' units' : ''}</div>
                  <div className="text-[12px]" style={{ color: SLATE }}>{live(r.liveDate)} · {r.stage}{r.owner ? ' · Owner ' + r.owner : ''}{r.market ? '' : ' · Market not set'}</div>
                </div>
                <span className="shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold" style={r.late ? { color: RED, borderColor: '#F1C9C5' } : { color: SLATE, borderColor: '#D9DCE3' }}>{r.status}</span>
              </div>
              <div className="mt-1.5 text-[12.5px] text-slate-700"><span className="font-semibold" style={{ color: NAVY }}>Next:</span> {r.next}{r.nextWho === 'owner' ? ' (owner)' : ''}</div>
            </li>))}
        </ul>)}
    </div>)
}
