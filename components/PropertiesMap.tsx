'use client'
// CALENDAR & MAP (Jon, 2026-12-07: "Lets keep map and add a robust multicalendar to it, think it can
// be super useful" — then, on seeing the calendar under the map: "The map should be a tab on the page
// vs showing at top, multi cal should be full page").
//
// TWO TABS, ONE PAGE.
//   Calendar  the multi-calendar, the whole page (components/ScheduleMultiCal — the same component the
//             Scheduler has, so blocking, notes and the six day cards work exactly as they do there).
//   Map       every building as a pin with its unit count, the homes being onboarded in gold, a list to
//             search and jump from, and the units behind each pin.
// The two still drive each other:
//   · On the Map, pick a day and a card (Checkouts, Out + in, Arrivals, Vacant, Occupied, Blocked) and
//     only the properties with units in that state that day stay on it, counted on the pin.
//   · Open a property on the Map and "See its calendar" opens the Calendar on that property's units.
// What a unit is doing on a day is one rule (lib/multical-rules.ts), read from the calendar itself, so
// the map can never disagree with it. The calendar stays loaded while the Map tab is open, so a day or
// a card picked on either tab is still on when you come back.
//
// Someone who may open the map but not the scheduler gets the Map alone, with no tabs.
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { StayMap, type MapPoint } from './StayMap'
import { ScheduleMultiCal, type MultiCalView, type MultiCalPick } from './ScheduleMultiCal'
import { placesByAddress } from '@/lib/map-places'
import { DAY_FILTERS, DAY_WORD, passesDayFilter, type DayState } from '@/lib/multical-rules'

type Unit = { id: string; name: string; building: string; address: string; city: string; lat: number; lng: number; bd: number | null; ba: number | null; acc: number | null; pic: string }
type Onb = { code: string; name: string; address: string; stage: string; lat: number; lng: number }
type Place = { id: string; name: string; address: string; city: string; lat: number; lng: number; units: Unit[]; onb?: Onb }
type Tab = 'calendar' | 'map'
const lab = 'text-[10.5px] uppercase tracking-[0.16em] text-muted font-semibold'
const nice = (d: string) => (d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '')
const TABS: { key: Tab; label: string; title: string }[] = [
  { key: 'calendar', label: 'Calendar', title: 'Every unit across the coming weeks: stays, blocks, gaps and each night\'s occupancy' },
  { key: 'map', label: 'Map', title: 'Every property on a real map; pick a day to see checkouts, arrivals or vacant units on it' },
]
const chip = (on: boolean) => 'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12.5px] font-semibold whitespace-nowrap disabled:opacity-40 ' + (on ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-line hover:text-ink hover:border-ink/40')

export function PropertiesMap() {
  const [data, setData] = useState<{ units: Unit[]; unplaced: number; onboarding: Onb[] } | null>(null)
  const [err, setErr] = useState(''); const [q, setQ] = useState(''); const [sel, setSel] = useState<string | null>(null)
  const [hov, setHov] = useState<string | null>(null)
  const [tab, setTabRaw] = useState<Tab>('calendar')
  // What the calendar is showing: its day, the card that is on, every unit's state that day.
  const [view, setView] = useState<MultiCalView | null>(null)
  // A day or a card asked for from the Map tab's strip.
  const [pick, setPick] = useState<MultiCalPick | null>(null)
  const ask = (p: { day?: string; filter?: DayState | 'all' }) => setPick(prev => ({ n: (prev ? prev.n : 0) + 1, ...p }))
  // the map frames the search results once typing settles, not on every keystroke
  const [fitQ, setFitQ] = useState('')
  useEffect(() => { const t = setTimeout(() => setFitQ(q.trim().toLowerCase()), 350); return () => clearTimeout(t) }, [q])
  useEffect(() => { fetch('/api/map').then(r => r.json()).then(d => (d?.ok ? setData(d) : setErr(d?.message || d?.error || 'Could not load the map.'))).catch(() => setErr('Could not load the map.')) }, [])
  // The tab lives in the address (?view=map), so a link or a reload opens the same one.
  useEffect(() => { try { if (new URLSearchParams(window.location.search).get('view') === 'map') setTabRaw('map') } catch { /* fine */ } }, [])
  const setTab = (t: Tab) => {
    setTabRaw(t)
    try { const u = new URL(window.location.href); if (t === 'map') u.searchParams.set('view', 'map'); else u.searchParams.delete('view'); window.history.replaceState(null, '', u.toString()) } catch { /* fine */ }
  }

  const places = useMemo<Place[]>(() => {
    if (!data) return []
    // one property per street address (lib/map-places), not per listing
    const out: Place[] = placesByAddress(data.units)
    for (const o of data.onboarding) out.push({ id: 'o:' + o.code, name: o.name, address: o.address, city: '', lat: o.lat, lng: o.lng, units: [], onb: o })
    return out
  }, [data])

  // No calendar for this person (they may open the map but not the scheduler): the Map alone.
  const noCal = !!view && view.ready === null
  const shownTab: Tab = noCal ? 'map' : tab

  // The calendar's card, applied to the map. 'all' (no card on) leaves the map exactly as it was.
  const calOn = !!view && view.ready === true
  const filter = calOn ? view!.filter : 'all'
  const fDef = filter === 'all' ? null : DAY_FILTERS.find(f => f.k === filter) || null
  const hit = (u: Unit) => passesDayFilter(filter, calOn ? view!.states[u.id] : null)
  const hits = (p: Place) => (fDef ? p.units.filter(hit).length : p.units.length)
  const dayWord = calOn ? (view!.day === view!.today ? 'today' : nice(view!.day)) : ''
  // The six numbers for the day, over every unit the calendar holds.
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    if (calOn) { const vals = Object.values(view!.states); for (const f of DAY_FILTERS) c[f.k] = vals.filter(x => f.match(x)).length }
    return c
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])
  const di = calOn ? view!.days.indexOf(view!.day) : -1

  const textMatch = (list: Place[], s: string) => (s ? list.filter(p => (p.name + ' ' + p.address + ' ' + p.city + ' ' + p.units.map(u => u.name).join(' ')).toLowerCase().includes(s)) : list)
  const shown = useMemo(() => {
    const byText = textMatch(places, q.trim().toLowerCase())
    // With a card on, only the properties that have a unit in that state that day (never an onboarding home).
    return fDef ? byText.filter(p => !p.onb && p.units.some(hit)) : byText
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places, q, filter, view])
  const points: MapPoint[] = shown.map(p => {
    const n = hits(p)
    return {
      id: p.id, name: p.name, lat: p.lat, lng: p.lng,
      label: p.name + (p.onb ? ' · onboarding' : fDef ? ` · ${n} of ${p.units.length} ${fDef.label.toLowerCase()}` : ' · ' + p.units.length + (p.units.length === 1 ? ' unit' : ' units')),
      count: p.onb ? undefined : n, kind: p.onb ? 'onboarding' : 'live',
    }
  })
  const cur = places.find(p => p.id === sel) || null
  const live = places.filter(p => !p.onb)
  const gmaps = (p: Place) => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.address || p.lat + ',' + p.lng)
  const hitUnits = fDef ? shown.reduce((a, p) => a + hits(p), 0) : 0

  // What the calendar is scoped to: the property that is open on the map, else every property.
  const only = useMemo<string[] | null>(() => (cur && !cur.onb ? cur.units.map(u => u.id) : null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  , [sel, places])

  if (err) return <p className="p-8 text-muted">{err}</p>
  const paneH = 'lg:h-[calc(100vh-250px)] lg:min-h-[440px]'
  return (
    <div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2 mb-3">
        <div className="mr-auto"><p className={lab}>Properties</p><h1 className="font-serif text-[34px] leading-none text-ink mt-1">{noCal ? 'Map' : 'Calendar & map'}</h1></div>
        {data ? <p className="text-[13px] text-muted"><b className="text-ink">{live.length}</b> {live.length === 1 ? 'property' : 'properties'} · <b className="text-ink">{data.units.length}</b> units{data.onboarding.length ? <> · <b style={{ color: '#8C6D3A' }}>{data.onboarding.length}</b> onboarding</> : null}{data.unplaced ? <> · {data.unplaced} with no map location in Guesty</> : null}</p> : null}
        <Link href="/buildings" className="text-[13px] font-semibold text-ink underline">Properties list</Link>
      </div>

      {noCal ? null : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3">
          {/* The same look as the Scheduler's tab strip. */}
          <div className="lh-tabs-strip inline-flex rounded-xl border border-line overflow-hidden text-[12.5px]">
            {TABS.map(t => (
              <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-pressed={shownTab === t.key} title={t.title}
                className={`lh-tab px-3 py-1.5 font-semibold border-l border-line first:border-l-0 whitespace-nowrap ${shownTab === t.key ? 'lh-tab-on bg-brand-600 text-white' : 'bg-white text-muted hover:text-ink'}`}>
                {t.label}
              </button>
            ))}
          </div>
          {cur && !cur.onb ? (
            <span className="text-[13px] text-ink">
              {shownTab === 'calendar' ? 'Showing ' : 'Open: '}<b>{cur.name}</b> <span className="text-muted">· {cur.units.length} {cur.units.length === 1 ? 'unit' : 'units'}</span>
              <button type="button" onClick={() => setSel(null)} className="ml-2 text-[12.5px] font-semibold underline">Show every property</button>
            </span>
          ) : null}
        </div>
      )}

      {/* CALENDAR — the whole page. It stays loaded (only hidden) on the Map tab so its day and card carry over. */}
      {noCal ? null : (
        <div className={shownTab === 'calendar' ? '' : 'hidden'}>
          <ScheduleMultiCal only={only} onView={setView} pick={pick} embedded />
        </div>
      )}

      {/* MAP */}
      {shownTab === 'map' ? (
        <div>
          {calOn ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-2 mb-3">
              <span className="text-[12.5px] text-muted mr-1">On the map:</span>
              <button type="button" className={chip(filter === 'all')} onClick={() => ask({ filter: 'all' })} title="Every property, with its unit count">All units</button>
              {DAY_FILTERS.map(f => (
                <button key={f.k} type="button" className={chip(filter === f.k)} onClick={() => ask({ filter: filter === f.k ? 'all' : f.k })} title={f.s + ' on ' + dayWord}>
                  {f.label} <span className={filter === f.k ? 'opacity-80' : 'text-ink'}>{counts[f.k] ?? '–'}</span>
                </button>
              ))}
              <span className="ml-auto inline-flex items-center gap-1.5">
                <button type="button" className={chip(false)} disabled={di <= 0} onClick={() => ask({ day: view!.days[di - 1] })} title="The day before">‹</button>
                <span className="text-[13px] font-semibold text-ink min-w-[7.5rem] text-center">{view!.day === view!.today ? 'Today · ' : ''}{nice(view!.day)}</span>
                <button type="button" className={chip(false)} disabled={di < 0 || di >= view!.days.length - 1} onClick={() => ask({ day: view!.days[di + 1] })} title="The day after">›</button>
                {view!.day !== view!.today ? <button type="button" className={chip(false)} onClick={() => ask({ day: '' })}>Today</button> : null}
              </span>
            </div>
          ) : null}
          {fDef ? (
            <p className="text-[13px] text-ink mb-2">
              <b>{hitUnits}</b> {hitUnits === 1 ? 'unit' : 'units'} with <b>{fDef.label.toLowerCase()}</b> {view!.day === view!.today ? 'today' : 'on ' + nice(view!.day)}, in <b>{shown.length}</b> {shown.length === 1 ? 'property' : 'properties'}.
            </p>
          ) : null}
          <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
            {/* the list, or the place that is open: one pane, its own scroll, nothing pushes anything */}
            <div className={'order-2 lg:order-1 min-w-0 flex flex-col rounded-2xl border border-line bg-white overflow-hidden ' + paneH}>
              {cur ? (<>
                <div className="p-4 border-b border-line">
                  <button type="button" onClick={() => setSel(null)} className="text-[12.5px] font-semibold text-muted hover:text-ink mb-2">← All properties</button>
                  <p className={lab}>{cur.onb ? 'Onboarding · ' + cur.onb.stage : cur.units.length + (cur.units.length === 1 ? ' unit' : ' units')}</p>
                  <h2 className="font-serif text-[24px] leading-tight text-ink mt-0.5">{cur.name}</h2>
                  {cur.address ? <p className="text-[12.5px] text-muted mt-0.5">{cur.address}</p> : null}
                  <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[12.5px] font-semibold">
                    {!cur.onb && !noCal ? <button type="button" onClick={() => setTab('calendar')} className="underline text-ink">See its calendar</button> : null}
                    <a href={gmaps(cur)} target="_blank" rel="noreferrer" className="underline text-ink">Open in Google Maps</a>
                    {cur.onb ? <Link href={'/owner-onboarding/' + cur.onb.code} className="underline text-ink">Open the onboarding</Link> : null}
                  </div>
                </div>
                <ul className="flex-1 overflow-y-auto divide-y divide-line max-h-[60vh] lg:max-h-none">{cur.units.map(u => {
                  const st = calOn ? view!.states[u.id] : null
                  return (
                    <li key={u.id}><Link href={'/listings/' + u.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-app">{u.pic ? <img src={u.pic} alt="" className="w-11 h-11 rounded-lg object-cover shrink-0" loading="lazy" decoding="async" /> : <span className="w-11 h-11 rounded-lg bg-app shrink-0" />}<span className="min-w-0 flex-1"><span className="block text-[13.5px] font-semibold text-ink truncate">{u.name}</span><span className="block text-[12px] text-muted">{[u.bd === 0 ? 'Studio' : u.bd != null ? u.bd + ' BR' : '', u.ba != null ? u.ba + ' BA' : '', u.acc != null ? 'sleeps ' + u.acc : ''].filter(Boolean).join(' · ')}</span></span>
                      {st ? <span className={'shrink-0 text-[12px] ' + (fDef && hit(u) ? 'font-semibold text-ink' : 'text-muted')} title={view!.day === view!.today ? 'Today' : nice(view!.day)}>{DAY_WORD[st]}</span> : null}</Link></li>
                  )
                })}</ul>
              </>) : (<>
                <div className="p-3 border-b border-line"><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search a building, unit or street" className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13.5px] text-ink" /></div>
                {!data ? <ul className="flex-1 divide-y divide-line" aria-busy="true">{Array.from({ length: 8 }, (_, i) => <li key={i} className="px-3 py-3 flex items-center gap-3"><span className="w-7 h-7 rounded-full bg-app animate-pulse" /><span className="flex-1"><span className="block h-3 w-2/3 rounded bg-app animate-pulse" /><span className="block h-2.5 w-1/3 rounded bg-app animate-pulse mt-2" /></span></li>)}</ul>
                  : !shown.length ? <p className="p-4 text-[13px] text-muted">{fDef ? `No property has ${fDef.label.toLowerCase()} that day${q.trim() ? ' in this search' : ''}.` : 'Nothing matches that search.'}</p> : (
                  <ul className="flex-1 overflow-y-auto divide-y divide-line max-h-[52vh] lg:max-h-none" onMouseLeave={() => setHov(null)}>
                    {shown.map(p => <li key={p.id}><button type="button" onClick={() => setSel(p.id)} onMouseEnter={() => setHov(p.id)} className="w-full text-left px-3 py-2.5 flex items-center gap-3 hover:bg-app">
                      <span className="grid place-items-center min-w-[28px] h-7 px-1.5 rounded-full text-white text-[12px] font-semibold shrink-0" style={{ background: p.onb ? '#8C6D3A' : '#14161B' }}>{p.onb ? '•' : hits(p)}</span>
                      <span className="min-w-0"><span className="block text-[13.5px] font-semibold text-ink truncate">{p.name}</span><span className="block text-[12px] text-muted truncate">{p.onb ? 'Onboarding · ' + p.onb.stage : fDef ? `${hits(p)} of ${p.units.length} ${fDef.label.toLowerCase()}` : p.address || p.city}</span></span></button></li>)}
                  </ul>
                )}
              </>)}
            </div>
            <div className="order-1 lg:order-2 min-w-0 w-full">
              <StayMap points={points} selected={sel} hovered={hov} onSelect={setSel} fitKey={fitQ + '|' + filter + '|' + (fDef && view ? view.day : '')} height="100%" className={'h-[56vh] min-h-[320px] ' + paneH} />
            </div>
          </div>
          <p className="text-[11.5px] text-muted mt-2">Properties are grouped by street address. Dark pins are live properties with their unit count, and nearby pins gather into one until you zoom in. Gold pins are homes being onboarded.</p>
        </div>
      ) : null}
    </div>
  )
}
