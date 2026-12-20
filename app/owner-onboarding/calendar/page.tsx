'use client'
// THE OWNER'S MULTI-CALENDAR, A PREVIEW FOR JON ONLY (Jon, 2026-12-20: "set up a multi calendar view for listings and make
// sure each of those onboarding portals are linked to particular units"; "Don't make the multi calendar active, but you
// can build it. Don't give them access to view it, only me for now.").
//   · Link check: every onboarding portal, each of its units and the Guesty listing it is linked to, unlinked ones flagged.
//   · One owner's calendar: their units as rows, nights as columns, exactly what an owner would be shown: booked (with the
//     channel), owner stay, maintenance, blocked or open. No guest names, money or notes.
// Reads /api/owner-portal/calendar, which only the superadmins can open. Nothing here is on any owner's page.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Shell } from '@/components/Shell'
import { ChevronLeft, ChevronRight, Loader2, RefreshCw, AlertTriangle, Check, Lock } from 'lucide-react'

type Unit = { label: string; listingId: string; nickname?: string; listingStatus?: string }
type Portal = { code: string; owner: string; property: string; archived: boolean; completed: boolean; units: Unit[] }
type Night = { date: string; kind: 'booked' | 'owner' | 'maintenance' | 'blocked' | 'open'; arrive?: boolean; depart?: boolean; channel?: string }
type Row = { label: string; listingId: string; nights: Night[]; booked: number; owner: number; held: number; open: number }
type Cal = { portal: { code: string; owner: string; property: string; completed: boolean }; start: string; days: string[]; rows: Row[]; blocksOk: boolean }

const btn = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-lg border border-line bg-white px-3 py-1.5 text-[12.5px] font-semibold text-ink hover:bg-slate-50 disabled:opacity-50'
const KIND: Record<Night['kind'], { label: string; cls: string }> = {
  booked: { label: 'Booked', cls: 'bg-sky-600' },
  owner: { label: 'Owner stay', cls: 'bg-violet-500' },
  maintenance: { label: 'Maintenance', cls: 'bg-amber-500' },
  blocked: { label: 'Blocked', cls: 'bg-slate-400' },
  open: { label: 'Open', cls: 'bg-white' },
}
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const monthStart = (d: string) => d.slice(0, 8) + '01'
const shiftMonth = (d: string, n: number) => { const x = new Date(d.slice(0, 7) + '-01T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10) }
const monthDays = (d: string) => { const x = new Date(d.slice(0, 7) + '-01T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + 1); x.setUTCDate(0); return x.getUTCDate() }
const monthName = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
async function get(url: string) {
  const r = await fetch(url, { cache: 'no-store' })
  const j: any = await r.json().catch(() => ({}))
  if (!r.ok || j.ok === false) throw new Error(j.error || j.message || 'Something went wrong (' + r.status + ')')
  return j
}

export default function OwnerCalendarPreview() {
  const [portals, setPortals] = useState<Portal[] | null>(null)
  const [code, setCode] = useState('')
  const [month, setMonth] = useState(monthStart(todayET()))
  const [cal, setCal] = useState<Cal | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [ownersCanSee, setOwnersCanSee] = useState(false)
  const [ask, setAsk] = useState<'' | 'overviewOn' | 'ownersCanSee'>('')
  const [overviewOn, setOverviewOn] = useState(false)

  const loadList = useCallback(async () => {
    setErr('')
    try {
      const j = await get('/api/owner-portal/calendar')
      setPortals(j.portals || []); setOwnersCanSee(!!j.ownersCanSee); setOverviewOn(!!j.overviewOn)
      const want = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('code') || '' : ''
      setCode(c => c || want || (j.portals || []).find((p: Portal) => !p.archived && p.units.some(u => u.listingId))?.code || '')
    } catch (e: any) { setErr(e.message); setPortals([]) }
  }, [])
  useEffect(() => { loadList() }, [loadList])

  useEffect(() => {
    if (!code) return
    let gone = false
    setBusy(true); setErr('')
    get('/api/owner-portal/calendar?code=' + encodeURIComponent(code) + '&from=' + month + '&days=' + monthDays(month))
      .then(j => { if (!gone) setCal(j) }).catch(e => { if (!gone) setErr(e.message) }).finally(() => { if (!gone) setBusy(false) })
    try { const u = new URL(window.location.href); u.searchParams.set('code', code); window.history.replaceState(null, '', u.toString()) } catch { /* fine */ }
    return () => { gone = true }
  }, [code, month])

  const live = useMemo(() => (portals || []).filter(p => !p.archived), [portals])
  const unlinked = live.flatMap(p => p.units.filter(u => !u.listingId).map(u => ({ p, u })))
  const linkedCount = live.reduce((n, p) => n + p.units.filter(u => u.listingId).length, 0)
  const today = todayET()

  return (
    <Shell>
      <div className="max-w-[1200px] mx-auto">
        <header className="flex flex-wrap items-center gap-2 mb-3">
          <div className="mr-auto">
            <h1 className="font-serif text-[30px] leading-none text-ink">Owner calendars</h1>
            <p className="text-[13px] text-muted mt-1.5 flex items-center gap-1.5"><Lock size={12} /> {overviewOn && ownersCanSee ? 'Live owners see their own calendar on their Overview tab.' : overviewOn ? 'Live owners see their Overview tab, without the calendar.' : 'Preview for you only. Owners can’t see the Overview tab or the calendar yet.'}</p>
          </div>
          {/* THE SWITCHES (Jon, 2026-12-20: "Keep it off but built"): the owners' Overview tab and its calendar, both off
              until Jon turns them on; each asks once before it changes */}
          {ask ? <span className="inline-flex items-center gap-2 rounded-lg border border-line bg-white px-3 py-1.5 text-[12.5px] text-ink">{ask === 'overviewOn' ? (overviewOn ? 'Hide the Overview tab from owners?' : 'Show live owners their Overview tab?') : (ownersCanSee ? 'Hide calendars from owners?' : 'Show each live owner their calendar?')}
            <button className="font-semibold underline" onClick={async () => { const k = ask; setAsk(''); try { const r = await fetch('/api/owner-portal/calendar', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [k]: k === 'overviewOn' ? !overviewOn : !ownersCanSee }) }); const j = await r.json(); if (!r.ok || !j.ok) throw new Error(j.error || j.message || 'Could not change it.'); setOwnersCanSee(!!j.ownersCanSee); setOverviewOn(!!j.overviewOn) } catch (e: any) { setErr(e.message) } }}>Yes</button>
            <button className="text-muted underline" onClick={() => setAsk('')}>Cancel</button></span>
            : <>
              <button onClick={() => setAsk('overviewOn')} className={btn}>{overviewOn ? 'Overview shown to owners · Hide' : 'Overview hidden from owners · Show'}</button>
              <button onClick={() => setAsk('ownersCanSee')} className={btn}>{ownersCanSee ? 'Calendar shown to owners · Hide' : 'Calendar hidden from owners · Show'}</button>
            </>}
          <a href="/owner-onboarding" className={btn}>All onboardings</a>
          <button onClick={() => { setPortals(null); loadList() }} aria-label="Reload" title="Reload" className={btn + ' px-2'}><RefreshCw size={14} /></button>
        </header>

        {err ? <div role="alert" className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">{err}</div> : null}

        {!portals ? <p className="py-12 text-center text-muted"><Loader2 size={16} className="inline animate-spin" /></p> : <>
          <section className="mb-4 rounded-2xl border border-line bg-white p-4">
            <h2 className="text-[15px] font-semibold text-ink">Portals and their listings</h2>
            <p className="text-[12.5px] text-muted mt-0.5">{linkedCount} unit{linkedCount === 1 ? '' : 's'} linked · {unlinked.length ? unlinked.length + ' not linked to a Guesty listing' : 'every unit is linked'}</p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead><tr className="text-left text-muted"><th className="py-1 pr-3 font-semibold">Owner</th><th className="py-1 pr-3 font-semibold">Unit</th><th className="py-1 pr-3 font-semibold">Guesty listing</th><th /></tr></thead>
                <tbody>
                  {live.flatMap(p => p.units.map((u, i) => (
                    <tr key={p.code + i} className={'border-t border-line ' + (p.code === code ? 'bg-slate-50' : '')}>
                      <td className="py-1.5 pr-3">{i === 0 ? <><span className="font-semibold text-ink">{p.owner || 'Owner'}</span>{p.completed ? <span className="ml-1.5 rounded bg-emerald-100 px-1.5 text-[10.5px] font-semibold text-emerald-800">Complete</span> : null}<div className="text-muted">{p.property}</div></> : null}</td>
                      <td className="py-1.5 pr-3 text-ink">{u.label}</td>
                      <td className="py-1.5 pr-3">{u.listingId
                        ? u.listingStatus === 'missing' ? <span className="text-red-700 inline-flex items-center gap-1"><AlertTriangle size={12} /> Linked listing not found in Guesty</span>
                          : <span className="inline-flex items-center gap-1 text-ink"><Check size={12} className="text-emerald-600" /> {u.nickname || u.listingId}{u.listingStatus && u.listingStatus !== 'active' ? <span className="text-amber-800"> ({u.listingStatus})</span> : null}</span>
                        : <span className="inline-flex items-center gap-1 text-amber-800"><AlertTriangle size={12} /> Not linked</span>}</td>
                      <td className="py-1.5 text-right">{i === 0 && p.units.some(x => x.listingId) ? <button onClick={() => setCode(p.code)} className="underline underline-offset-2 text-ink">{p.code === code ? 'Showing' : 'Calendar'}</button> : null}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-white p-4">
            <div className="flex flex-wrap items-center gap-2">
              <select value={code} onChange={e => setCode(e.target.value)} className="rounded-lg border border-line bg-white px-2.5 py-2 text-[16px] sm:text-[13px] text-ink mr-auto">
                <option value="">Pick an owner</option>
                {live.filter(p => p.units.some(u => u.listingId)).map(p => <option key={p.code} value={p.code}>{p.owner || 'Owner'} · {p.property}</option>)}
              </select>
              <button onClick={() => setMonth(m => shiftMonth(m, -1))} aria-label="Previous month" className={btn + ' px-2'}><ChevronLeft size={14} /></button>
              <span className="min-w-[9rem] text-center text-[13.5px] font-semibold text-ink">{monthName(month)}</span>
              <button onClick={() => setMonth(m => shiftMonth(m, 1))} aria-label="Next month" className={btn + ' px-2'}><ChevronRight size={14} /></button>
              {month !== monthStart(today) ? <button onClick={() => setMonth(monthStart(today))} className={btn}>This month</button> : null}
            </div>

            <div className="mt-3 flex flex-wrap gap-3 text-[11.5px] text-muted">
              {(Object.keys(KIND) as Night['kind'][]).map(k => <span key={k} className="inline-flex items-center gap-1.5"><i className={'inline-block h-3 w-3 rounded-sm border border-line ' + KIND[k].cls} />{KIND[k].label}</span>)}
            </div>

            {busy && !cal ? <p className="py-10 text-center text-muted"><Loader2 size={16} className="inline animate-spin" /></p>
              : !cal ? <p className="py-8 text-center text-[13px] text-muted">Pick an owner to see their calendar.</p>
              : <div className={'mt-3 overflow-x-auto ' + (busy ? 'opacity-60' : '')}>
                {!cal.blocksOk ? <p className="mb-2 text-[12px] text-amber-800">Guesty’s calendar didn’t answer, so owner stays and blocks may be missing. Bookings are shown.</p> : null}
                <table className="border-separate border-spacing-0 text-[11px]">
                  <thead><tr>
                    <th className="sticky left-0 z-10 bg-white pr-3 text-left font-semibold text-muted">Unit</th>
                    {cal.days.map(d => { const dt = new Date(d + 'T12:00:00Z'); const we = [0, 6].includes(dt.getUTCDay()); return <th key={d} className={'w-7 min-w-[1.75rem] text-center font-normal ' + (d === today ? 'text-ink font-semibold' : we ? 'text-ink' : 'text-muted')}><div>{'SMTWTFS'[dt.getUTCDay()]}</div><div>{dt.getUTCDate()}</div></th> })}
                    <th className="pl-3 text-left font-semibold text-muted whitespace-nowrap">Booked · Owner · Held · Open</th>
                  </tr></thead>
                  <tbody>{cal.rows.map(r => (
                    <tr key={r.label + r.listingId}>
                      <td className="sticky left-0 z-10 bg-white py-1 pr-3 text-[12.5px] font-semibold text-ink whitespace-nowrap">{r.label}{!r.listingId ? <span className="ml-1 font-normal text-amber-800">(not linked)</span> : null}</td>
                      {r.nights.map(n => (
                        <td key={n.date} className="p-[1px]" title={n.date + ' · ' + KIND[n.kind].label + (n.channel && n.kind === 'booked' ? ' · ' + n.channel : '') + (n.arrive ? ' · arrival' : '') + (n.depart ? ' · departure' : '')}>
                          <div className={'relative h-7 rounded-sm border ' + (n.kind === 'open' ? 'border-line' : 'border-transparent') + ' ' + KIND[n.kind].cls + (n.date === today ? ' ring-1 ring-ink' : '')}>
                            {n.arrive ? <i className="absolute left-0 top-0 h-full w-[3px] rounded-l-sm bg-sky-900" /> : null}
                          </div>
                        </td>
                      ))}
                      <td className="pl-3 text-[12px] text-ink whitespace-nowrap">{r.booked} · {r.owner} · {r.held} · {r.open}</td>
                    </tr>
                  ))}</tbody>
                </table>
                <p className="mt-2 text-[11.5px] text-muted">A dark edge marks an arrival. Bookings come from Lighthouse’s copy of Guesty; owner stays and blocks are read live from Guesty’s calendar. No guest names, prices or notes are shown, as an owner would see it.</p>
              </div>}
          </section>
        </>}
      </div>
    </Shell>
  )
}
