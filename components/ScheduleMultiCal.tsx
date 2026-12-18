'use client'
// THE SCHEDULER'S MULTI-CALENDAR — REVAMP (Jon, 2026-11-10). The first cut was "not great, blocking
// hard to do, hard to see and really really ugly"; this is the mockup he approved ("better"), built
// in. Also asked for: "need to see notes in calendar", and "the new booking thing, just say new
// booking for the date, arrival we know is always 4pm" — so no clock times anywhere.
//
// READ IT: every live unit is a row grouped under its building (with "3/6 in" on the band), every
// day a column that stretches to fill the width. Stays are soft bars with dark text; the thin left
// edge is the channel. Owner stays are brass hatching, Guesty holds grey hatching with their reason.
// A booking made in the last 36 hours wears a NEW BOOKING tag. Notes ride on the bar (✎ …) and the
// whole note is in the hover and the side panel; "Notes on bars" turns the inline text off.
//
// FILTER IT: the six cards on top are the day's numbers AND the filters — Checkouts, Out + in,
// Arrivals, Vacant, Occupied, Blocked. Click a card to keep only those units; click a date in the
// header to read the cards for that day.
//
// BLOCK (approved people only — the server decides): press "Block nights", press on an open night
// and drag along the row. The drag stops at the first booked night, so it can never run over a
// guest. The side panel has the dates, reason buttons and a note; Block, then Confirm. The server
// re-checks the stays before writing to Guesty.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useCachedFetch } from '@/lib/swr'
import type { MultiCalData, McUnit, McStay, McBlock } from '@/app/api/schedule/multical/route'
import { dayState, DAY_FILTERS, noteBits, gapRuns, occupancyOn, type DayState, type Sentiment } from '@/lib/multical-rules'

const plus = (d: string, n: number) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const dow = (d: string) => new Date(d + 'T12:00:00Z').getUTCDay()
const nice = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const short = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const guestShort = (n: string) => { const p = String(n || 'Guest').trim().split(/\s+/); return p.length > 1 ? p[0] + ' ' + p[p.length - 1][0] + '.' : p[0] }
/** The newest line of a note — what fits on a bar. */
const lastLine = (t: string | null) => { const ls = String(t || '').split('\n').map(x => x.trim()).filter(Boolean); return ls.length ? ls[ls.length - 1] : '' }
const nightsBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)

/** Channel edge colour — a hint, not a fill. */
const chColor = (src: string | null) => {
  const x = String(src || '').toLowerCase()
  return /airbnb/.test(x) ? '#d85c4f' : /booking/.test(x) ? '#2a5da8' : /vrbo|homeaway/.test(x) ? '#4b7dc4' : /expedia|hotels\.com/.test(x) ? '#cf8e2e' : /direct|website|manual/.test(x) ? '#1e7a4a' : '#9fb2cc'
}
const chName = (src: string | null) => {
  const x = String(src || '').toLowerCase()
  return /airbnb/.test(x) ? 'Airbnb' : /booking/.test(x) ? 'Booking.com' : /vrbo|homeaway/.test(x) ? 'VRBO' : /expedia|hotels\.com/.test(x) ? 'Expedia' : /direct|website|manual/.test(x) ? 'Direct' : (src || 'Guesty')
}

// The day rule and the six filters are lib/multical-rules.ts (shared with the map above the calendar
// on /buildings/map); only the swatch colours live here.
const SWATCH: Record<DayState, string> = {
  out: 'rgb(var(--s-rose-500))',
  turn: 'linear-gradient(90deg, rgb(var(--s-rose-500)) 50%, rgb(var(--s-emerald-500)) 50%)',
  in: 'rgb(var(--s-emerald-500))', vacant: '#fff', stay: '#9fb2cc', blocked: '#cfcdc6',
}
const FILTERS = DAY_FILTERS.map(f => ({ ...f, sw: SWATCH[f.k] }))

/** What the calendar is showing right now, for a page that draws something else from it (the map). */
export type MultiCalView = {
  /** The day the numbers are read for. */
  day: string; today: string
  /** The card that is on, or 'all'. */
  filter: DayState | 'all'
  /** Every unit the calendar holds, by listing id, with what it is doing on `day`. */
  states: Record<string, DayState>
  /** False until the calendars have been read; null when they could not be. */
  ready: boolean | null
  /** The days on screen, first to last. */
  days: string[]
}
/** Ask the calendar to show a day and/or a card from outside it (the map's own strip). `n` changes on every ask. */
export type MultiCalPick = { n: number; day?: string; filter?: DayState | 'all' }

const SENTIMENT_DOT: Record<Sentiment, string> = { Happy: 'rgb(var(--s-emerald-500))', Neutral: '#9aa3ad', Frustrated: 'rgb(var(--s-amber-500))', Sensitive: 'rgb(var(--s-rose-500))' }
const SPANS = [[14, '2 weeks'], [28, '4 weeks'], [42, '6 weeks']] as const
/** A view choice remembered on this device (how many weeks, compact rows, notes on bars). */
const recall = (k: string, fallback: string): string => { try { return window.localStorage.getItem('mc:' + k) || fallback } catch { return fallback } }
const remember = (k: string, v: string) => { try { window.localStorage.setItem('mc:' + k, v) } catch { /* private window: the choice lasts for the visit */ } }
const MARKETS = ['All', 'Miami', 'Broward', 'North'] as const
const REASONS = [['Maintenance', 'Maintenance'], ['Owner block', 'Owner stay'], ['Other', 'Other']] as const

type Drawer = { type: 'stay'; s: McStay } | { type: 'block'; b: McBlock } | { type: 'pick' } | null

/**
 * `only`     keep just these listings (the map passes the units of the property that is open).
 * `onView`   told the focus day, the filter and every unit's state whenever they change.
 * `embedded` lives inside another page (Calendar & map): it draws nothing at all for someone who may
 *            not read the calendar, instead of an error line.
 * `pick`     show this day and/or card (the map's strip sets them from outside).
 *
 * VISUAL PASS 2026-12-07 (Jon: "run a visual audit and pass, make it nicer and more functional"):
 *   · bars read clean: the guest, the nights, a small sentiment dot, and only a note a PERSON wrote —
 *     the date-stamped system lines stay in the hover and the side panel
 *   · a line under the dates gives each night's occupancy for the units on screen
 *   · "Short gaps" marks open nights squeezed between two bookings (1–3 nights) and keeps only the
 *     units that have one
 *   · 2 / 4 / 6 weeks, compact rows; both remembered on the device
 *   · the toolbar is one row, with Block nights on it
 */
export function ScheduleMultiCal({ only, onView, embedded, pick, lockMarket }: { only?: string[] | null; onView?: (v: MultiCalView) => void; embedded?: boolean; pick?: MultiCalPick | null; lockMarket?: 'Miami' | 'Broward' | 'North' } = {}) {
  const [start, setStart] = useState('')
  const [span, setSpanRaw] = useState(28)
  const [compact, setCompactRaw] = useState(false)
  const [gapsOn, setGapsOn] = useState(false)
  useEffect(() => {
    const sp = Number(recall('span', '28')); if (sp === 14 || sp === 28 || sp === 42) setSpanRaw(sp)
    setCompactRaw(recall('compact', '0') === '1')
    setShowNotes(recall('notes', '1') === '1')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const setSpan = (n: number) => { setSpanRaw(n); remember('span', String(n)) }
  const setCompact = (on: boolean) => { setCompactRaw(on); remember('compact', on ? '1' : '0') }
  const key = '/api/schedule/multical?days=' + span + (start ? '&start=' + start : '')
  const { data, loading, error, refresh } = useCachedFetch<MultiCalData & { error?: string }>(key, { ttl: 2 * 60_000 })
  const d = data && (data as any).ok ? data : null
  const days = d ? d.days : []
  const today = d ? d.today : ''

  // lockMarket (ops desk Calendar tab, Jon 12-18): held on the desk's market, the market buttons hide.
  const [marketRaw, setMarket] = useState<(typeof MARKETS)[number]>('All')
  const market = lockMarket || marketRaw
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<DayState | 'all'>('all')
  const [focusRaw, setFocus] = useState('')
  const focus = focusRaw && days.indexOf(focusRaw) >= 0 ? focusRaw : (days.indexOf(today) >= 0 ? today : days[0] || '')
  const [showNotes, setShowNotes] = useState(true)
  const [blockMode, setBlockMode] = useState(false)
  const [sel, setSel] = useState<{ listingId: string; a: string; b: string } | null>(null)
  const drag = useRef<{ listingId: string; a: string } | null>(null)
  const [drawer, setDrawer] = useState<Drawer>(null)
  const [reason, setReason] = useState<'Maintenance' | 'Owner block' | 'Other'>('Maintenance')
  const [note, setNote] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null)
  const [newNote, setNewNote] = useState('')
  const [full, setFull] = useState(false)
  useEffect(() => { if (!full) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setFull(false) }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [full])
  const [lift, setLift] = useState(false)
  const [panelMsg, setPanelMsg] = useState<{ text: string; bad: boolean } | null>(null)

  // Day width stretches to fill the calendar; never below 46px.
  const calRef = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(46)
  useEffect(() => {
    const el = calRef.current; if (!el) return
    const fit = () => setW(Math.max(span > 28 ? 34 : 46, Math.floor((el.clientWidth - 202) / Math.max(1, days.length))))
    fit()
    const ro = new ResizeObserver(fit); ro.observe(el)
    return () => ro.disconnect()
  }, [days.length, drawer, span])
  useEffect(() => { const up = () => { drag.current = null }; window.addEventListener('mouseup', up); return () => window.removeEventListener('mouseup', up) }, [])

  const staysBy = useMemo(() => { const m: Record<string, McStay[]> = {}; for (const s of (d ? d.stays : [])) (m[s.listingId] = m[s.listingId] || []).push(s); return m }, [d])
  const blocksBy = useMemo(() => { const m: Record<string, McBlock[]> = {}; for (const b of (d ? d.blocks : [])) (m[b.listingId] = m[b.listingId] || []).push(b); return m }, [d])
  const unitOf = useMemo(() => { const m: Record<string, McUnit> = {}; for (const u of (d ? d.units : [])) m[u.listingId] = u; return m }, [d])

  const stateOn = (lid: string, day: string): DayState => dayState(staysBy[lid], blocksBy[lid], day)
  /** A night nobody sleeps in and nothing holds — the only nights the drag can pick. */
  const free = (lid: string, day: string) => !(staysBy[lid] || []).some(s => s.ci <= day && s.co > day) && !(blocksBy[lid] || []).some(b => b.from <= day && b.to >= day)

  const onlySet = useMemo(() => (only ? new Set(only) : null), [only])
  const inScope = (d ? d.units : []).filter(u => (!onlySet || onlySet.has(u.listingId)) && (market === 'All' || u.market === market) && (!q.trim() || (u.unit + ' ' + u.building).toLowerCase().includes(q.trim().toLowerCase())))

  // Tell the page above (the map) what is on screen: the day, the card that is on, every unit's state.
  const viewCb = useRef(onView); viewCb.current = onView
  const failed = !d && !loading && !!(error || (data as any)?.error)
  useEffect(() => {
    if (!viewCb.current) return
    const states: Record<string, DayState> = {}
    if (d && focus) for (const u of d.units) states[u.listingId] = dayState(staysBy[u.listingId], blocksBy[u.listingId], focus)
    viewCb.current({ day: focus, today, filter, states, ready: d ? true : failed ? null : false, days })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, focus, today, filter, staysBy, blocksBy, failed])
  // A day or a card asked for from outside (the map's strip).
  const pickN = pick ? pick.n : 0
  useEffect(() => {
    if (!pick) return
    if (pick.filter !== undefined) setFilter(pick.filter)
    if (pick.day !== undefined) { if (!pick.day) { setStart(''); setFocus('') } else setFocus(pick.day) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickN])

  // Short gaps, per unit in scope: open nights squeezed between two bookings.
  const gapsBy = useMemo(() => {
    const m: Record<string, { from: string; to: string; nights: number }[]> = {}
    if (d) for (const u of d.units) { const g = gapRuns(staysBy[u.listingId], blocksBy[u.listingId], days, today, 3); if (g.length) m[u.listingId] = g }
    return m
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, staysBy, blocksBy])
  const f = filter === 'all' ? null : FILTERS.find(x => x.k === filter) || null
  const gapUnits = inScope.filter(u => gapsBy[u.listingId]).length
  const gapNights = inScope.reduce((a, u) => a + (gapsBy[u.listingId] || []).reduce((x, g) => x + g.nights, 0), 0)
  const rows = inScope.filter(u => (!f || f.match(stateOn(u.listingId, focus))) && (!gapsOn || !!gapsBy[u.listingId]))
  // Each night's occupancy for the units in scope (blocked units are out of the count).
  const occ = useMemo(() => {
    const us = inScope.map(u => ({ stays: staysBy[u.listingId], blocks: blocksBy[u.listingId] }))
    return days.map(day => occupancyOn(us, day))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d, staysBy, blocksBy, market, q, onlySet, days.length])

  function startDrag(lid: string, day: string) {
    if (!blockMode || !free(lid, day) || day < today) return
    drag.current = { listingId: lid, a: day }
    setSel({ listingId: lid, a: day, b: day }); setDrawer({ type: 'pick' }); setConfirm(false); setMsg(null)
  }
  function overDrag(lid: string, day: string) {
    const g = drag.current; if (!g || g.listingId !== lid) return
    const step = day < g.a ? -1 : 1
    let end = g.a
    while (end !== day && free(lid, plus(end, step)) && plus(end, step) >= today) end = plus(end, step)
    setSel({ listingId: lid, a: step < 0 ? end : g.a, b: step < 0 ? g.a : end }); setConfirm(false)
  }
  async function doBlock() {
    if (!sel || busy) return
    setBusy(true); setMsg(null)
    try {
      const r = await fetch('/api/schedule/multical', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'block', listingId: sel.listingId, from: sel.a, to: sel.b, reason, note }) })
      const j = await r.json().catch(() => ({}))
      if (r.ok && j.ok) {
        const u = unitOf[sel.listingId]
        setMsg({ text: 'Blocked ' + (u ? u.unit : '') + ' · ' + short(sel.a) + (sel.b !== sel.a ? ' – ' + short(sel.b) : '') + ' in Guesty.', bad: false })
        setSel(null); setNote(''); setConfirm(false); setDrawer(null); setBlockMode(false)
        refresh()
      } else setMsg({ text: String(j.error || 'Could not block.'), bad: true })
    } catch { setMsg({ text: 'Could not block.', bad: true }) }
    setBusy(false)
  }

  async function addNote(st: McStay) {
    const text = newNote.trim(); if (!text || busy) return
    setBusy(true); setPanelMsg(null)
    try {
      const r = await fetch('/api/schedule/multical', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'note', reservationId: st.id, note: text }) })
      const j = await r.json().catch(() => ({}))
      if (r.ok && j.ok) {
        const line = '[' + (today || '') + '] you: ' + text
        setDrawer({ type: 'stay', s: { ...st, note: st.note ? st.note + '\n' + line : line } })
        setNewNote(''); setPanelMsg({ text: 'Saved to the reservation in Guesty.', bad: false }); refresh()
      } else setPanelMsg({ text: String(j.error || 'Could not save the note.'), bad: true })
    } catch { setPanelMsg({ text: 'Could not save the note.', bad: true }) }
    setBusy(false)
  }
  async function liftBlock(b: McBlock) {
    if (busy) return
    if (!lift) { setLift(true); return }
    setBusy(true); setPanelMsg(null)
    try {
      const r = await fetch('/api/schedule/multical', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'unblock', listingId: b.listingId, from: b.from, to: b.to }) })
      const j = await r.json().catch(() => ({}))
      if (r.ok && j.ok) { setDrawer(null); setLift(false); setMsg({ text: 'Block lifted in Guesty — ' + short(j.from) + (j.to !== j.from ? ' – ' + short(j.to) : '') + ' open again.', bad: false }); refresh() }
      else setPanelMsg({ text: String(j.error || 'Could not lift the block.'), bad: true })
    } catch { setPanelMsg({ text: 'Could not lift the block.', bad: true }) }
    setBusy(false)
  }
  const openDrawer = (dr: Drawer) => { setDrawer(dr); setNewNote(''); setLift(false); setPanelMsg(null) }

  const nd = days.length || 1
  const xOf = (day: string, edge: 'start' | 'end') => {
    const i = days.indexOf(day)
    if (i >= 0) return (i + 0.5) * W
    if (edge === 'start') return day < days[0] ? -6 : null
    return day > days[nd - 1] ? nd * W + 6 : null
  }

  // Building bands
  const groups: { building: string; market: string; units: McUnit[] }[] = []
  for (const u of rows) { const g = groups[groups.length - 1]; if (g && g.building === u.building) g.units.push(u); else groups.push({ building: u.building, market: u.market, units: [u] }) }

  const selNights = sel ? nightsBetween(sel.a, sel.b) + 1 : 0
  const selUnit = sel ? unitOf[sel.listingId] : null

  // Under a map, someone who may not read the calendar sees the map alone, not an error under it.
  if (embedded && failed) return null
  return (
    <div className={'mc' + (full ? ' mc-full' : '') + (compact ? ' mc-compact' : '') + (embedded ? ' mc-embed' : '') + (lockMarket ? ' mc-desk' : '')}>
      <style dangerouslySetInnerHTML={{ __html: CSS + (lockMarket ? DESK_CSS : '') }} />

      {/* THE DAY'S NUMBERS — also the filters. One slim row (Jon, 2026-11-10: "need more space"). */}
      <div className="mc-strip">
        <div className="mc-seg">
          <button onClick={() => setStart(plus(start || days[0] || today, -7))} title="Back a week">‹</button>
          <button onClick={() => { setStart(''); setFocus('') }} title="Back to today">Today</button>
          <button onClick={() => setStart(plus(start || days[0] || today, 7))} title="Forward a week">›</button>
        </div>
        <span className="mc-day" title="The six numbers are for this day. Click a date in the calendar to read another day.">{focus === today ? 'Today' : focus ? nice(focus) : ''}</span>
        {FILTERS.map(x => {
          const n = inScope.filter(u => x.match(stateOn(u.listingId, focus))).length
          return (
            <button key={x.k} className={'mc-stat' + (filter === x.k ? ' on' : '')} onClick={() => setFilter(filter === x.k ? 'all' : x.k)}>
              <span className="n">{d ? n : '–'}</span>
              <span className="k"><span className="sw" style={{ background: x.sw, border: x.k === 'vacant' ? '1px solid rgb(var(--c-line))' : undefined }} />{x.label}</span>
            </button>
          )
        })}
      </div>

      {/* TOOLBAR — one row: how much time, which units, how to read it, and Block nights at the end. */}
      <div className="mc-bar">
        <span className="mc-range">{days.length ? short(days[0]) + ' – ' + short(days[nd - 1]) : ''}</span>
        <div className="mc-seg" title="How many weeks to show">
          {SPANS.map(([n, label]) => <button key={n} className={span === n ? 'on' : ''} onClick={() => setSpan(n)} title={'Show ' + label}>{n / 7} wk</button>)}
        </div>
        {!lockMarket && <div className="mc-seg">
          {MARKETS.map(m => <button key={m} className={market === m ? 'on' : ''} onClick={() => setMarket(m)} title={m === 'All' ? 'Every market' : m + ' only'}>{m}</button>)}
        </div>}
        <input className="mc-search" value={q} onChange={e => setQ(e.target.value)} placeholder="Find a unit or building" />
        <button className={'mc-btn' + (gapsOn ? ' mc-on' : '')} onClick={() => setGapsOn(!gapsOn)}
          title="Open nights squeezed between two bookings (1 to 3 nights). On: they are marked, and only the units that have one are listed.">
          Gaps{d ? ' · ' + gapUnits : ''}
        </button>
        <button className={'mc-btn' + (showNotes ? ' mc-on' : '')} onClick={() => { remember('notes', showNotes ? '0' : '1'); setShowNotes(!showNotes) }} title="Show the newest note a person wrote on each bar">Notes</button>
        <button className={'mc-btn' + (compact ? ' mc-on' : '')} onClick={() => setCompact(!compact)} title="Shorter rows: more units on the screen">Compact</button>
        <button className={'mc-btn' + (full ? ' mc-on' : '')} onClick={() => setFull(!full)} title={full ? 'Leave full screen (Esc)' : 'Fill the screen (Esc to leave)'}>{full ? '✕ Exit' : '⤢'}</button>
        {loading ? <span className="mc-hint">Reading calendars…</span> : null}
        {d && d.canBlock ? (
          <button className={'mc-block' + (blockMode ? ' on' : '')} onClick={() => { const on = !blockMode; setBlockMode(on); setSel(null); setConfirm(false); setDrawer(on ? { type: 'pick' } : null) }}>
            {blockMode ? '✓ Blocking — drag across open nights' : '＋ Block nights'}
          </button>
        ) : null}
      </div>
      {gapsOn && d ? <p className="mc-gapline">{gapUnits ? `${gapNights} open ${gapNights === 1 ? 'night' : 'nights'} in short gaps across ${gapUnits} ${gapUnits === 1 ? 'unit' : 'units'} — nights between two bookings that sell only if someone acts on them.` : 'No short gaps in these units for these dates.'}</p> : null}
      {error || (data as any)?.error ? <p className="mc-err">{String(error || (data as any).error)}</p> : null}
      {d && d.unsure.length ? <p className="mc-warn-line">Partly read: {d.unsure.join('; ')}.</p> : null}
      {msg && !drawer ? <p className={msg.bad ? 'mc-err' : 'mc-ok-line'}>{msg.text}</p> : null}

      <div className={'mc-main' + (drawer ? ' drawer' : '')}>
        <div>
          <div className="mc-cal" ref={calRef}>
            {!d ? (
              <div className="mc-empty">{loading ? 'Reading every unit’s calendar…' : 'No calendar yet.'}</div>
            ) : (
              <div className={'mc-grid' + (blockMode ? ' blocking' : '')} style={{ ['--dayw' as any]: W + 'px' }}>
                {/* HEAD */}
                <div className="mc-row head">
                  <div className="u"><span>Unit</span></div>
                  <div className="days">
                    {days.map((day, i) => {
                      const we = dow(day) === 5 || dow(day) === 6
                      return (
                        <div key={day} className={'d' + (we ? ' wk' : '') + (day === today ? ' today' : '') + (day === focus ? ' focus' : '')} onClick={() => setFocus(day)} title={'Read the numbers for ' + nice(day)}>
                          {(i === 0 || day.slice(8) === '01') ? <span className="m">{new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })}</span> : null}
                          <span className="w">{'SMTWTFS'[dow(day)]}</span>
                          <span className="n">{Number(day.slice(8))}</span>
                        </div>
                      )
                    })}
                  </div>
                </div>
                {/* EACH NIGHT'S OCCUPANCY for the units in scope. */}
                <div className="mc-row occ">
                  <div className="u"><span>Occupied</span></div>
                  <div className="days">
                    {days.map((day, i) => {
                      const o = occ[i]
                      const we = dow(day) === 5 || dow(day) === 6
                      return (
                        <div key={day} className={'d' + (we ? ' wk' : '') + (day === focus ? ' focus' : '')}
                          title={o ? `${nice(day)} night: ${o.guests} of ${o.total - o.blocked} sellable units have a guest · ${o.open} open · ${o.blocked} blocked` : ''}>
                          {o && o.pct != null ? <><span>{o.pct}%</span><i style={{ width: Math.max(4, o.pct) + '%' }} /></> : <span>–</span>}
                        </div>
                      )
                    })}
                  </div>
                </div>
                {rows.length === 0 ? <div className="mc-empty">No units {gapsOn ? 'with a short gap' : f ? 'with ' + f.label.toLowerCase() + ' on ' + nice(focus) : 'match'}.</div> : null}
                {groups.map(g => {
                  const inN = g.units.filter(u => ['stay', 'in', 'turn'].indexOf(stateOn(u.listingId, focus)) >= 0).length
                  return (
                    <div key={g.building + g.units[0].listingId}>
                      <div className="mc-band"><div className="u"><b>{g.building}</b><span>{g.market} · {inN}/{g.units.length} in</span></div><div className="fill" /></div>
                      {g.units.map(u => {
                        const ss = (staysBy[u.listingId] || [])
                        const bs = (blocksBy[u.listingId] || [])
                        const st = stateOn(u.listingId, focus)
                        const fi = days.indexOf(focus)
                        return (
                          <div key={u.listingId} className="mc-row">
                            <div className="u" title={u.unit}><b>{u.unit}</b><span>{u.beds == null ? '' : u.beds <= 0 ? 'Studio' : u.beds + 'BR'}</span></div>
                            <div className="days">
                              {days.map(day => {
                                const we = dow(day) === 5 || dow(day) === 6
                                const isFree = blockMode && day >= today && free(u.listingId, day)
                                const inSel = sel && sel.listingId === u.listingId && day >= sel.a && day <= sel.b
                                return (
                                  <div key={day}
                                    className={'d' + (we ? ' wk' : '') + (day === today ? ' today' : '') + (day === focus && filter !== 'all' ? ' focus' : '') + (isFree ? ' free' : '') + (inSel ? ' sel' + (day === sel!.a ? ' first' : '') + (day === sel!.b ? ' last' : '') : '')}
                                    onMouseDown={e => { if (isFree) { e.preventDefault(); startDrag(u.listingId, day) } }}
                                    onMouseEnter={() => overDrag(u.listingId, day)} />
                                )
                              })}
                              {ss.map(s => {
                                const L = xOf(s.ci, 'start'), R = xOf(s.co, 'end')
                                if (L == null || R == null || R <= L) return null
                                const wide = R - L > 70
                                const nb = noteBits(s.note)
                                return (
                                  <div key={s.id} className={'mc-b ' + (s.owner ? 'owner' : 'guest')}
                                    style={{ left: L + 2, width: R - L - 4, ['--ch' as any]: chColor(s.source) }}
                                    title={(s.owner ? 'Owner stay' : s.guest) + ' · ' + short(s.ci) + ' → ' + short(s.co) + ' · ' + s.nights + 'n' + (s.owner ? '' : ' · ' + chName(s.source)) + (s.isNew ? ' · New booking' : '') + (s.note ? '\n✎ ' + s.note : '')}
                                    onClick={e => { e.stopPropagation(); openDrawer({ type: 'stay', s }); setSel(null) }}>
                                    {wide ? (
                                      <>
                                        {s.isNew ? <span className="new">New booking</span> : null}
                                        {nb.sentiment ? <span className={'sent s-' + nb.sentiment} style={{ background: SENTIMENT_DOT[nb.sentiment] }} title={'Guest sentiment: ' + nb.sentiment} /> : null}
                                        {s.owner ? <span className="tag">Owner</span> : <>{guestShort(s.guest)} <span className="nts">{s.nights}n</span></>}
                                        {showNotes && nb.line ? <span className="bn">✎ {nb.line}</span> : null}
                                      </>
                                    ) : (s.isNew ? <span className="new dot" /> : nb.sentiment === 'Sensitive' || nb.sentiment === 'Frustrated' ? <span className={'sent s-' + nb.sentiment} style={{ background: SENTIMENT_DOT[nb.sentiment] }} title={'Guest sentiment: ' + nb.sentiment} /> : null)}
                                  </div>
                                )
                              })}
                              {bs.map(b => {
                                const L = xOf(b.from, 'start'), R = xOf(plus(b.to, 1), 'end')
                                if (L == null || R == null || R <= L) return null
                                return (
                                  <div key={b.listingId + b.from} className={'mc-b ' + (b.kind === 'owner' ? 'owner' : 'block')}
                                    style={{ left: L + 2, width: R - L - 4 }}
                                    title={b.label + ' · ' + short(b.from) + ' → ' + short(plus(b.to, 1)) + (b.note ? '\n✎ ' + b.note : '')}
                                    onClick={e => { e.stopPropagation(); openDrawer({ type: 'block', b }); setSel(null) }}>
                                    {R - L > 70 ? <><span className="tag">{b.kind === 'owner' ? 'Owner' : 'Blocked'}</span> {lockMarket && b.kind === 'owner' && /^owner/i.test(b.label.trim()) ? '· ' + (Math.round((Date.parse(b.to) - Date.parse(b.from)) / 86400000) + 1) + 'n' : b.label}{b.note ? <span className="bn">✎{showNotes ? ' ' + lastLine(b.note) : ''}</span> : null}</> : null}
                                  </div>
                                )
                              })}
                              {gapsOn ? (gapsBy[u.listingId] || []).map(g => {
                                const L = xOf(g.from, 'start'), R = xOf(plus(g.to, 1), 'end')
                                if (L == null || R == null || R <= L) return null
                                return <div key={'gap' + g.from} className="mc-gap" style={{ left: L + 3, width: R - L - 6 }} title={`${g.nights}-night gap: ${short(g.from)} → ${short(plus(g.to, 1))}, open between two bookings`}>{R - L > 44 ? g.nights + 'n gap' : g.nights}</div>
                              }) : null}
                              {f && fi >= 0 && (st === 'out' || st === 'turn') ? <div className="mc-mark out" style={{ left: (fi + 0.5) * W - 7 }} /> : null}
                              {f && fi >= 0 && (st === 'in' || st === 'turn') ? <div className="mc-mark in" style={{ left: (fi + 0.5) * W + 3 }} /> : null}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
          {lockMarket ? (
          <div className="mc-legend">
            <span><i style={{ background: '#EEF0F4', boxShadow: 'inset 3px 0 0 rgba(10,23,95,.35)' }} />Guest stay</span>
            <span><i style={{ background: 'repeating-linear-gradient(135deg,#F3EADB 0 5px,#FBF7F4 5px 9px)', boxShadow: 'inset 0 0 0 1px #E6D9C2' }} />Owner stay</span>
            <span><i style={{ background: 'repeating-linear-gradient(135deg,#E4E6EB 0 5px,#F4F5F7 5px 9px)' }} />Blocked</span>
            <span><i className="dot" style={{ background: '#B42318' }} />Guest frustrated or sensitive</span>
            <span style={{ marginLeft: 'auto' }}>{rows.length} of {d ? d.units.length : 0} units</span>
          </div>) : (
          <div className="mc-legend">
            <span><i style={{ background: '#e7ecf3', boxShadow: 'inset 3px 0 0 #9fb2cc' }} />Guest stay (edge = channel)</span>
            <span><i style={{ background: 'repeating-linear-gradient(135deg,#f3ead8 0 5px,#f8f2e5 5px 9px)', boxShadow: 'inset 0 0 0 1px #e2d2ad' }} />Owner stay</span>
            <span><i style={{ background: 'repeating-linear-gradient(135deg,#ecebe7 0 5px,#f4f3f0 5px 9px)', boxShadow: 'inset 0 0 0 1px #d6d4ce' }} />Blocked in Guesty</span>
            <span><i style={{ background: '#fff', border: '1px solid rgb(var(--c-line))' }} />Open</span>
            <span>✎ Note a person wrote</span>
            <span><i className="dot" style={{ background: SENTIMENT_DOT.Happy }} /><i className="dot" style={{ background: SENTIMENT_DOT.Neutral }} /><i className="dot" style={{ background: SENTIMENT_DOT.Frustrated }} /><i className="dot" style={{ background: SENTIMENT_DOT.Sensitive }} />Guest sentiment: happy, neutral, frustrated, sensitive</span>
            <span><b className="mc-newchip">New booking</b></span>
            <span style={{ marginLeft: 'auto' }}>{rows.length} of {d ? d.units.length : 0} units</span>
          </div>)}
        </div>

        {/* SIDE PANEL */}
        {drawer ? (
          <aside className="mc-drawer">
            {drawer.type === 'stay' ? (() => {
              const s = drawer.s, u = unitOf[s.listingId]
              return (
                <>
                  <div className="eyebrow">{s.owner ? 'Owner stay' : 'Reservation'}</div>
                  <h2>{s.owner ? 'Owner stay' : s.guest}</h2>
                  <div className="sub">{u ? u.building + ' · ' + u.unit : ''}</div>
                  <dl className="kv">
                    <dt>Arrives</dt><dd>{nice(s.ci)}</dd>
                    <dt>Leaves</dt><dd>{nice(s.co)}</dd>
                    <dt>Nights</dt><dd>{s.nights}</dd>
                    {!s.owner ? <><dt>Channel</dt><dd><span className="sw" style={{ background: chColor(s.source), marginRight: 6 }} />{chName(s.source)}</dd></> : null}
                    {s.isNew ? <><dt>Booking</dt><dd><span className="mc-newchip">New booking</span></dd></> : null}
                  </dl>
                  <div className="field"><label>Notes</label><div className="notebox">{s.note || <span style={{ color: 'rgb(var(--c-muted))' }}>No notes on this reservation.</span>}</div></div>
                  {/* ADD A NOTE — appended to the reservation's notes in Guesty, never replacing them. */}
                  <div className="field"><label>Add a note</label><textarea className="note" value={newNote} onChange={e => setNewNote(e.target.value)} placeholder="Saved to the reservation in Guesty" /></div>
                  {panelMsg ? <div className={panelMsg.bad ? 'warn' : 'ok'}>{panelMsg.text}</div> : null}
                  <button className="go" disabled={!newNote.trim() || busy} style={!newNote.trim() ? { opacity: 0.4 } : undefined} onClick={() => addNote(s)}>{busy ? 'Saving…' : 'Save note'}</button>
                  <button className="cancel" onClick={() => setDrawer(null)}>Close</button>
                </>
              )
            })() : drawer.type === 'block' ? (() => {
              const b = drawer.b, u = unitOf[b.listingId]
              return (
                <>
                  <div className="eyebrow">{b.kind === 'owner' ? 'Owner block' : 'Guesty block'}</div>
                  <h2>{b.label}</h2>
                  <div className="sub">{u ? u.building + ' · ' + u.unit : ''}</div>
                  <dl className="kv">
                    <dt>First night</dt><dd>{nice(b.from)}</dd>
                    <dt>Last night</dt><dd>{nice(b.to)}</dd>
                    <dt>Nights</dt><dd>{nightsBetween(b.from, b.to) + 1}</dd>
                  </dl>
                  <div className="field"><label>Note</label><div className="notebox">{b.note || <span style={{ color: 'rgb(var(--c-muted))' }}>No note in Guesty.</span>}</div></div>
                  {panelMsg ? <div className={panelMsg.bad ? 'warn' : 'ok'}>{panelMsg.text}</div> : null}
                  {d && d.canBlock && b.to >= today ? (
                    <button className={'go' + (lift ? ' confirm' : '')} disabled={busy} onClick={() => liftBlock(b)}>
                      {busy ? 'Lifting…' : lift ? 'Confirm — reopen ' + short(b.from < today ? today : b.from) + (b.to !== b.from ? ' – ' + short(b.to) : '') + ' for booking' : 'Lift this block'}
                    </button>
                  ) : null}
                  <button className="cancel" onClick={() => setDrawer(null)}>Close</button>
                </>
              )
            })() : !sel ? (
              <>
                <div className="eyebrow">Block nights</div>
                <h2>Pick the nights</h2>
                <p className="mc-p">Press on an open night and drag along the row to the last night you want closed. Booked nights can’t be picked.</p>
                <button className="cancel" onClick={() => { setDrawer(null); setBlockMode(false) }}>Close</button>
              </>
            ) : (
              <>
                <div className="eyebrow">Block in Guesty</div>
                <h2>{selUnit ? selUnit.unit : ''}</h2>
                <div className="sub">{selUnit ? selUnit.building + (selUnit.beds != null ? ' · ' + (selUnit.beds <= 0 ? 'Studio' : selUnit.beds + 'BR') : '') : ''}</div>
                <div className="nights">{selNights}<span>night{selNights === 1 ? '' : 's'} closed on every channel</span></div>
                <div className="field"><label>First night → last night</label>
                  <div className="dates">
                    <input type="date" value={sel.a} min={today} onChange={e => { const a = e.target.value; if (a) setSel({ ...sel, a, b: sel.b < a ? a : sel.b }); setConfirm(false) }} />
                    <input type="date" value={sel.b} min={sel.a} onChange={e => { const b = e.target.value; if (b) setSel({ ...sel, b: b < sel.a ? sel.a : b }); setConfirm(false) }} />
                  </div>
                </div>
                <div className="field"><label>Reason</label>
                  <div className="reasons">{REASONS.map(([v, l]) => <button key={v} className={reason === v ? 'on' : ''} onClick={() => { setReason(v); setConfirm(false) }}>{l}</button>)}</div>
                </div>
                <div className="field"><label>Note for Guesty</label><textarea className="note" value={note} onChange={e => setNote(e.target.value)} placeholder="What, and who asked for it" /></div>
                {(() => {
                  const clash: string[] = []
                  for (let x = sel.a; x <= sel.b && clash.length < 40; x = plus(x, 1)) if (!free(sel.listingId, x)) clash.push(x)
                  return (
                    <>
                      {clash.length ? <div className="warn">Already booked or blocked on {clash.slice(0, 6).map(short).join(', ')}{clash.length > 6 ? '…' : ''} — shorten the range.</div> : null}
                      {msg ? <div className={msg.bad ? 'warn' : 'ok'}>{msg.text}</div> : null}
                      <button className={'go' + (confirm ? ' confirm' : '')} disabled={!!clash.length || busy} style={clash.length ? { opacity: 0.4 } : undefined}
                        onClick={() => { if (!confirm) setConfirm(true); else doBlock() }}>
                        {busy ? 'Blocking…' : confirm ? 'Confirm — close ' + short(sel.a) + (selNights > 1 ? ' – ' + short(sel.b) : '') : 'Block ' + selNights + ' night' + (selNights === 1 ? '' : 's')}
                      </button>
                    </>
                  )
                })()}
                <button className="cancel" onClick={() => { setSel(null); setConfirm(false); setDrawer({ type: 'pick' }) }}>Cancel</button>
              </>
            )}
          </aside>
        ) : null}
      </div>
    </div>
  )
}

// THE OPS DESK LOOK (Mia 12-18, desk Calendar tab only; the Scheduler's calendar is unchanged): navy only on the
// header and the picked day, sand building bands, white occupied row, slate stays with navy text, sand-hatched owner
// stays, slate-hatched blocks, sentence case, no coloured dots; red only for a frustrated / sensitive guest.
const DESK_CSS = `
.mc-desk .mc-band, .mc-desk .mc-band .u { background:#F3EADB; }
.mc-desk .mc-band .u b { color:#0A175F; font-size:14px; font-weight:600; letter-spacing:0; text-transform:none; }
.mc-desk .mc-band .u span { color:#6D7480; }
.mc-desk .mc-band .u { width:auto; min-width:var(--unitw); }
.mc-desk .mc-band .u b { overflow:visible; text-overflow:clip; }
.mc-desk .mc-row.occ, .mc-desk .mc-row.occ .u { background:#fff; }
.mc-desk .mc-row.occ .u span { text-transform:none; letter-spacing:0; font-size:12px; color:#6D7480; }
.mc-desk .mc-row.occ .d span { color:#0A175F; font-size:13px; font-weight:600; }
.mc-desk .mc-row.occ .d i { background:#0A175F; opacity:.3; }
.mc-desk .mc-row.head .u span { text-transform:none; letter-spacing:0; font-size:12px; }
.mc-desk .mc-row.head .d .m { color:#0A175F; }
.mc-desk .mc-row.head .d.today .n { background:#0A175F; }
.mc-desk .mc-row .d.focus, .mc-desk .mc-row.head .d.focus { background: rgba(243,234,219,.6); }
.mc-desk .mc-row .d.today::after { background:#0A175F; opacity:.35; }
.mc-desk .mc-b.guest { background:#EEF0F4; color:#0A175F; box-shadow: inset 3px 0 0 rgba(10,23,95,.35); }
.mc-desk .mc-b.owner { background: repeating-linear-gradient(135deg,#F3EADB 0 7px,#FBF7F4 7px 12px); color:#0A175F; box-shadow: inset 0 0 0 1px #E6D9C2; }
.mc-desk .mc-b .tag { text-transform:none; letter-spacing:0; }
.mc-desk .mc-b.block { background: repeating-linear-gradient(135deg,#E4E6EB 0 7px,#F4F5F7 7px 12px); color:#6D7480; box-shadow:none; }
.mc-desk .mc-b .sent { display:none; }
.mc-desk .mc-b .sent.s-Frustrated, .mc-desk .mc-b .sent.s-Sensitive { display:inline-block; background:#B42318 !important; }
.mc-desk .mc-b .new, .mc-desk .mc-newchip { background:#0A175F; text-transform:none; letter-spacing:0; }
.mc-desk .mc-mark.out, .mc-desk .mc-mark.in { background:#0A175F; opacity:.45; }
.mc-desk .mc-seg button.on { background:#0A175F; }
.mc-desk .mc-stat .sw { display:none; }
.mc-desk .mc-stat .k { text-transform:none; letter-spacing:0; font-size:12.5px; color:#6D7480; }
.mc-desk .mc-stat .n { color:#0A175F; }
.mc-desk .mc-stat.on { border-color:#0A175F; box-shadow: inset 0 0 0 1px #0A175F; background:#F3EADB; }
.mc-desk .mc-btn.mc-on { background:#F3EADB; border-color:#E6D9C2; }
`

const CSS = `
.mc { --stay:#e7ecf3; --stay-ink:#24364f; --owner:#f3ead8; --owner-ink:#6b5226; --block:#ecebe7; --block-ink:#55554f; --wk:#f6f5f1;
  --ink: rgb(var(--c-ink)); --muted: rgb(var(--c-muted)); --line: rgb(var(--c-line)); --line2: rgb(var(--c-line) / .55);
  --brass: rgb(var(--c-brand-600)); --brass-50: rgb(var(--c-brand-50)); --brass-100: rgb(var(--c-brand-100)); --brass-300: rgb(var(--c-brand-300)); color: var(--ink); }
.mc button { cursor: pointer; }
.mc-strip { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-bottom:10px; }
.mc-day { font-size:13px; font-weight:600; margin:0 4px 0 2px; white-space:nowrap; }
.mc-stat { display:inline-flex; align-items:center; gap:8px; background:#fff; border:1px solid var(--line); border-radius:10px; padding:4px 11px 4px 9px; }
.mc-stat:hover { border-color: var(--brass-300); }
.mc-stat.on { border-color: var(--brass); box-shadow: inset 0 0 0 1px var(--brass); background: var(--brass-50); }
.mc-stat .k { font-size:10.5px; font-weight:600; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); display:inline-flex; align-items:center; gap:6px; }
.mc-stat .n { font-family: var(--font-display); font-size:22px; line-height:1; font-variant-numeric: tabular-nums; min-width:16px; }
.mc.mc-full { position:fixed; inset:0; z-index:60; background: rgb(var(--c-app)); padding:14px 18px; display:flex; flex-direction:column; }
.mc.mc-full .mc-main { flex:1; min-height:0; }
.mc.mc-full .mc-main > div:first-child { display:flex; flex-direction:column; min-height:0; }
.mc.mc-full .mc-cal { max-height:none; flex:1; }
.mc .sw { width:10px; height:10px; border-radius:3px; display:inline-block; }
.mc-bar { display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:10px; }
.mc-btn { padding:6px 11px; font-size:12.5px; font-weight:600; border:1px solid var(--line); border-radius:9px; background:#fff; color:var(--muted); }
.mc-btn:hover { color: var(--ink); }
.mc-btn.mc-on { background: var(--brass-50); border-color: var(--brass-300); color: var(--ink); }
.mc-range { font-size:13px; font-weight:600; color: var(--ink); margin:0 4px; white-space:nowrap; }
.mc-seg { display:inline-flex; border:1px solid var(--line); border-radius:9px; overflow:hidden; background:#fff; }
.mc-seg button { padding:6px 10px; font-size:12.5px; font-weight:600; color:var(--muted); border-left:1px solid var(--line); background:#fff; }
.mc-seg button:hover { color: var(--ink); }
.mc-seg button:first-child { border-left:0; }
.mc-seg button.on { background: var(--ink); color:#fff; }
.mc-search { border:1px solid var(--line); border-radius:9px; padding:6px 10px; font-size:12.5px; width:160px; background:#fff; }
.mc-block { margin-left:auto; padding:6px 12px; border-radius:9px; font-weight:600; font-size:12.5px; background: var(--ink); color:#fff; border:1px solid var(--ink); white-space:nowrap; }
.mc-block.on { background: var(--brass); border-color: var(--brass); }
.mc-hint { font-size:12px; color:var(--muted); }
.mc-err { color: rgb(var(--s-rose-600)); font-size:12.5px; margin:0 0 8px; }
.mc-warn-line { color: rgb(var(--s-amber-700)); font-size:12px; margin:0 0 8px; }
.mc-ok-line { color: rgb(var(--s-emerald-700)); font-size:12.5px; margin:0 0 8px; }
.mc-main { position:relative; }
.mc-cal { background:#fff; border:1px solid var(--line); border-radius:14px; overflow:auto; max-height: calc(100vh - 205px); min-height: 360px; position:relative; }
.mc-embed .mc-cal { max-height: calc(100vh - 262px); }
.mc.mc-full.mc-embed .mc-cal { max-height:none; }
.mc-empty { padding:40px; text-align:center; color:var(--muted); font-size:13px; }
.mc-grid { --unitw:200px; position:relative; width:max-content; min-width:100%; user-select:none; }
.mc-row { display:flex; height:44px; border-bottom:1px solid var(--line2); }
.mc-row .u { position:sticky; left:0; z-index:3; width:var(--unitw); flex:0 0 auto; background:#fff; border-right:1px solid var(--line); padding:0 12px; display:flex; flex-direction:column; justify-content:center; }
.mc-row .u b { font-weight:600; font-size:13.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.mc-row .u span { font-size:11px; color:var(--muted); opacity:.75; }
.mc-row .days { position:relative; display:flex; }
.mc-row .d { width:var(--dayw); flex:0 0 auto; border-left:1px solid var(--line2); position:relative; }
.mc-row .d.wk { background: var(--wk); }
.mc-row .d.focus { background: var(--brass-50); }
.mc-row .d.today::after { content:''; position:absolute; top:0; bottom:0; left:50%; width:2px; margin-left:-1px; background: var(--brass); opacity:.55; z-index:1; }
.mc-grid.blocking .d.free { cursor: crosshair; }
.mc-grid.blocking .d.free:hover { background: var(--brass-50); }
.mc-grid.blocking .d.free:hover::before { content:'+'; position:absolute; inset:0; display:grid; place-items:center; color: var(--brass); font-weight:600; font-size:16px; }
.mc-row .d.sel { background: var(--brass-100) !important; box-shadow: inset 0 2px 0 var(--brass), inset 0 -2px 0 var(--brass); }
.mc-row .d.sel.first { box-shadow: inset 2px 0 0 var(--brass), inset 0 2px 0 var(--brass), inset 0 -2px 0 var(--brass); }
.mc-row .d.sel.last { box-shadow: inset -2px 0 0 var(--brass), inset 0 2px 0 var(--brass), inset 0 -2px 0 var(--brass); }
.mc-row .d.sel.first.last { box-shadow: inset 0 0 0 2px var(--brass); }
.mc-row.head { position:sticky; top:0; z-index:5; background:#fff; height:66px; border-bottom:1px solid var(--line); }
.mc-row.head .u { justify-content:flex-end; padding-bottom:8px; }
.mc-row.head .u span { font-size:10.5px; letter-spacing:.12em; text-transform:uppercase; font-weight:600; opacity:1; }
.mc-row.head .d { display:flex; flex-direction:column; align-items:center; justify-content:flex-end; padding-bottom:7px; cursor:pointer; }
.mc-row.head .d .w { font-size:10px; color:var(--muted); font-weight:600; letter-spacing:.06em; }
.mc-row.head .d .n { font-size:15px; font-weight:500; font-variant-numeric: tabular-nums; margin-top:1px; }
.mc-row.head .d.wk .n { font-weight:700; }
.mc-row.head .d .m { position:absolute; top:7px; left:50%; transform:translateX(-50%); font-size:10px; font-weight:700; letter-spacing:.12em; text-transform:uppercase; color: var(--brass); }
.mc-row.head .d.today .n { color:#fff; background: var(--brass); border-radius:999px; width:26px; height:26px; display:grid; place-items:center; font-weight:700; }
.mc-row.head .d.focus { background: var(--brass-100); }
.mc-row.head .d.today::after { display:none; }
.mc-band { display:flex; height:30px; background: rgb(var(--c-rail)); border-bottom:1px solid var(--line); }
.mc-band .u { position:sticky; left:0; z-index:3; background: rgb(var(--c-rail)); width:var(--unitw); flex:0 0 auto; padding:0 12px; display:flex; align-items:center; justify-content:space-between; gap:8px; border-right:1px solid var(--line); white-space:nowrap; }
.mc-band .u b { font-size:11px; letter-spacing:.14em; text-transform:uppercase; overflow:hidden; text-overflow:ellipsis; }
.mc-band .u span { font-size:11px; color:var(--muted); }
.mc-band .fill { flex:1; }
.mc-b { position:absolute; top:7px; height:30px; border-radius:7px; display:flex; align-items:center; gap:6px; padding:0 9px; font-size:12.5px; font-weight:600; white-space:nowrap; overflow:hidden; z-index:2; cursor:pointer; }
.mc-b:hover { filter: brightness(.97); outline: 1px solid rgba(0,0,0,.18); }
.mc-b.guest { background: var(--stay); color: var(--stay-ink); box-shadow: inset 3px 0 0 var(--ch, #9fb2cc); }
.mc-b.owner { background: repeating-linear-gradient(135deg, var(--owner) 0 7px, #f8f2e5 7px 12px); color: var(--owner-ink); box-shadow: inset 0 0 0 1px #e2d2ad; }
.mc-b.block { background: repeating-linear-gradient(135deg, var(--block) 0 7px, #f4f3f0 7px 12px); color: var(--block-ink); box-shadow: inset 0 0 0 1px #d6d4ce; }
.mc-b .nts { font-weight:500; opacity:.6; font-size:11.5px; }
.mc-b .tag { font-size:10px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; opacity:.7; }
.mc-b .bn { font-weight:500; font-size:11.5px; opacity:.72; overflow:hidden; text-overflow:ellipsis; padding-left:5px; border-left:1px solid rgba(0,0,0,.15); }
.mc-b .new, .mc-newchip { font-size:9.5px; font-weight:700; letter-spacing:.06em; text-transform:uppercase; background: var(--brass); color:#fff; border-radius:4px; padding:2px 5px; white-space:nowrap; }
.mc-b .new.dot { width:7px; height:7px; padding:0; border-radius:7px; }
.mc-mark { position:absolute; top:4px; bottom:4px; width:4px; border-radius:3px; z-index:3; }
.mc-mark.out { background: rgb(var(--s-rose-500)); }
.mc-mark.in { background: rgb(var(--s-emerald-500)); }
.mc-legend { display:flex; gap:16px; flex-wrap:wrap; align-items:center; font-size:12px; color:var(--muted); margin:10px 2px 0; }
.mc-legend i { display:inline-block; width:22px; height:12px; border-radius:4px; vertical-align:-2px; margin-right:6px; }
.mc-legend i.dot { width:8px; height:8px; border-radius:8px; margin-right:3px; vertical-align:0; }
.mc-legend i.dot:last-of-type { margin-right:6px; }
.mc-gapline { font-size:12.5px; color: var(--ink); margin:0 0 8px; }
.mc-row.occ { position:sticky; top:66px; z-index:4; height:26px; background: rgb(var(--c-rail)); border-bottom:1px solid var(--line); }
.mc-row.occ .u { background: rgb(var(--c-rail)); justify-content:center; }
.mc-row.occ .u span { font-size:10.5px; letter-spacing:.12em; text-transform:uppercase; font-weight:600; opacity:1; }
.mc-row.occ .d { display:flex; align-items:center; justify-content:center; padding-bottom:3px; }
.mc-row.occ .d span { font-size:10.5px; font-weight:600; font-variant-numeric: tabular-nums; color: var(--ink); }
.mc-row.occ .d i { position:absolute; left:0; bottom:0; height:3px; background: var(--brass); opacity:.7; }
.mc-row.occ .d.wk, .mc-row.occ .d.focus { background: transparent; }
.mc-b .sent { width:7px; height:7px; border-radius:7px; flex:0 0 auto; }
.mc-gap { position:absolute; top:9px; height:26px; border-radius:6px; border:1.5px dashed rgb(var(--s-amber-500)); background: rgb(var(--s-amber-50)); color: rgb(var(--s-amber-700)); font-size:11px; font-weight:700; display:grid; place-items:center; white-space:nowrap; overflow:hidden; z-index:1; pointer-events:auto; }
.mc-compact .mc-row { height:32px; }
.mc-compact .mc-row.head { height:66px; }
.mc-compact .mc-row.occ { height:26px; }
.mc-compact .mc-row .u b { font-size:12.5px; }
.mc-compact .mc-row .u { flex-direction:row; align-items:center; justify-content:flex-start; gap:6px; }
.mc-compact .mc-row.head .u { flex-direction:column; align-items:flex-start; justify-content:flex-end; }
.mc-compact .mc-b { top:4px; height:24px; font-size:12px; }
.mc-compact .mc-gap { top:5px; height:22px; }
.mc-compact .mc-band { height:26px; }
.mc-drawer { position:absolute; top:0; right:0; width:340px; max-height:100%; overflow:auto; z-index:20; background:#fff; border:1px solid var(--line); border-radius:14px; padding:20px; box-shadow: 0 12px 40px -12px rgba(16,17,20,.28); }
.mc-drawer .eyebrow { font-size:10.5px; font-weight:600; letter-spacing:.14em; text-transform:uppercase; color: var(--brass); }
.mc-drawer h2 { font-family: var(--font-display); font-weight:400; font-size:28px; line-height:1.05; margin:6px 0 2px; }
.mc-drawer .sub { color:var(--muted); font-size:12.5px; }
.mc-drawer .mc-p { color:var(--muted); font-size:13px; line-height:1.6; }
.mc-drawer .field { margin-top:16px; }
.mc-drawer .field label { display:block; font-size:10.5px; font-weight:600; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); margin-bottom:6px; }
.mc-drawer .dates { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
.mc-drawer .dates input, .mc-drawer .note { width:100%; border:1px solid var(--line); border-radius:9px; padding:8px 10px; font-size:13px; background: rgb(var(--c-rail)); }
.mc-drawer .note { min-height:64px; resize:vertical; }
.mc-drawer .notebox { border:1px solid var(--line); border-radius:9px; padding:10px 12px; font-size:13px; line-height:1.55; background: rgb(var(--c-rail)); white-space:pre-wrap; }
.mc-drawer .nights { font-family: var(--font-display); font-size:44px; line-height:1; margin-top:14px; }
.mc-drawer .nights span { font-family: var(--font-ui); font-size:13px; font-weight:500; color:var(--muted); margin-left:6px; }
.mc-drawer .reasons { display:grid; grid-template-columns:repeat(3,1fr); gap:6px; }
.mc-drawer .reasons button { border:1px solid var(--line); border-radius:9px; padding:9px 6px; font-weight:600; font-size:12.5px; background: rgb(var(--c-rail)); color:var(--muted); }
.mc-drawer .reasons button.on { border-color: var(--ink); background: var(--ink); color:#fff; }
.mc-drawer .go { width:100%; margin-top:18px; padding:12px; border-radius:10px; background: var(--ink); color:#fff; font-weight:600; font-size:14px; }
.mc-drawer .go.confirm { background: rgb(var(--s-rose-600)); }
.mc-drawer .cancel { width:100%; margin-top:8px; padding:9px; border-radius:10px; color:var(--muted); font-weight:600; border:1px solid var(--line); }
.mc-drawer .warn { margin-top:14px; background: rgb(var(--s-rose-50)); color: rgb(var(--s-rose-600)); border-radius:9px; padding:9px 11px; font-size:12.5px; }
.mc-drawer .ok { margin-top:14px; background: rgb(var(--s-emerald-50)); color: rgb(var(--s-emerald-700)); border-radius:9px; padding:9px 11px; font-size:12.5px; }
.mc-drawer .kv { display:grid; grid-template-columns:96px 1fr; gap:8px 10px; margin-top:16px; font-size:13px; }
.mc-drawer .kv dt { color:var(--muted); font-size:12px; }
.mc-drawer .kv dd { margin:0; font-weight:500; }
`
