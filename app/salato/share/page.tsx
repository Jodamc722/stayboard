'use client'
import { useEffect, useState, useRef, useCallback } from 'react'

type Row = { id?: string; unit: string; checkIn: string; checkOut: string; nights: number | null; checkInTime: string | null; checkOutTime: string | null; guests: number | null; source: string | null; sameDayTurn: boolean; oneNight?: boolean; verified?: boolean; verifyToken?: string; verifiedAt?: string | null; guest?: string | null; canceled?: boolean }
type Data = { ok: boolean; today: string; unitCount?: number; arrivals: Row[]; departures: Row[]; active: Row[]; minNights?: number; contact?: string; error?: string }
type ViewData = { ok: boolean; fullName?: string | null; unit?: string | null; signedAt?: string | null; idUrl?: string | null; selfieUrl?: string | null; signatureUrl?: string | null }

const SEEN_KEY = 'salato_share_seen_v1'
type TabKey = 'verify' | 'arrivals' | 'departures' | 'active' | 'past'
function addDaysIso(iso: string, n: number) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const TABS: { key: TabKey; label: string }[] = [
  { key: 'verify', label: 'Needs verification' },
  { key: 'arrivals', label: 'Arrivals' },
  { key: 'departures', label: 'Departure cleans' },
  { key: 'active', label: 'In-house' },
  { key: 'past', label: 'Past' },
]
type PastData = { ok: boolean; past: Row[]; pastCount: number; pastVerified: number; pastCanceled?: number; error?: string }
// One row per stay: today's arrivals are in both lists, and showed twice on the Verify tab.
function uniqById(rows: Row[]): Row[] { const seen: Record<string, boolean> = {}; return rows.filter(r => !r.id || (seen[r.id] ? false : (seen[r.id] = true))) }
function fmtDate(iso: string) { if (!iso) return ''; const d = new Date(iso + 'T12:00:00'); return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) }
// 12-hour clock: "16:00" -> "4:00 PM" (times come from the API as 24h HH:MM)
function fmtTime(t: string | null | undefined) { if (!t) return ''; const m = /^(\d{1,2}):(\d{2})/.exec(String(t)); if (!m) return String(t); let h = parseInt(m[1], 10); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + m[2] + ' ' + ap }
function keyOf(r: Row, mode: string) { return r.unit + '|' + (mode === 'departures' ? r.checkOut : r.checkIn) }
// A day heading reads better than a date on every row: "Today", "Tomorrow", then the weekday.
function dayLabel(iso: string, today: string) {
  if (!iso) return ''
  if (iso === today) return 'Today'
  const dd = Math.round((+new Date(iso + 'T12:00:00') - +new Date(today + 'T12:00:00')) / 86400000)
  if (dd === 1) return 'Tomorrow'
  if (dd === -1) return 'Yesterday'
  return fmtDate(iso)
}
function groupByDay(rows: Row[], dateOf: (r: Row) => string) {
  const m: Record<string, Row[]> = {}
  for (const r of rows) (m[dateOf(r)] = m[dateOf(r)] || []).push(r)
  return Object.keys(m).sort().map(d => ({ date: d, rows: m[d] }))
}

export default function SalatoShare() {
  const [data, setData] = useState<Data | null>(null)
  const [tab, setTab] = useState<TabKey>('verify')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState('')
  const [seen, setSeen] = useState<Set<string>>(new Set())
  const seenInit = useRef(false)

  // The board itself is behind the team password now (2026-09-03) — the same one the ID viewer
  // already asked for. One prompt, one cookie, ninety days.
  const [boardLocked, setBoardLocked] = useState(false)
  const [boardPw, setBoardPw] = useState('')
  const [boardPwErr, setBoardPwErr] = useState('')
  const [boardPwBusy, setBoardPwBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      setErr('')
      const res = await fetch('/api/public/salato', { cache: 'no-store' })
      const j: any = await res.json()
      if (res.status === 401 || j.needsPassword) { setBoardLocked(true); setLoading(false); return }
      setBoardLocked(false)
      if (!res.ok || j.ok === false) { setErr(j.error || 'Failed to load'); setLoading(false); return }
      const d: Data = j
      setData(d)
      setLastUpdated(new Date())
      const ids = [...d.arrivals.map(r => 'a' + keyOf(r, 'arrivals')), ...d.departures.map(r => 'd' + keyOf(r, 'departures')), ...d.active.map(r => 'v' + keyOf(r, 'active'))]
      if (!seenInit.current) { const s = new Set(ids); setSeen(s); seenInit.current = true; try { localStorage.setItem(SEEN_KEY, JSON.stringify(Array.from(s))) } catch {} }
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setLoading(false) }
  }, [])

  useEffect(() => { try { const raw = localStorage.getItem(SEEN_KEY); if (raw) { setSeen(new Set(JSON.parse(raw))); seenInit.current = true } } catch {} ; load() }, [load])
  useEffect(() => { const tm = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30 * 60 * 1000); return () => clearInterval(tm) }, [load])

  // PAST GUESTS (Jon, 2026-09-24) — every stay that has checked out, loaded when the tab opens.
  const [past, setPast] = useState<PastData | null>(null)
  const [pastLoading, setPastLoading] = useState(false)
  const [pastOnlyUnverified, setPastOnlyUnverified] = useState(false)
  const loadPast = useCallback(async () => {
    setPastLoading(true)
    try {
      const r = await fetch('/api/public/salato?past=1', { cache: 'no-store' })
      const j: any = await r.json()
      if (r.status === 401 || j.needsPassword) { setBoardLocked(true); return }
      if (!r.ok || j.ok === false) { setErr(j.error || 'Could not load past guests'); return }
      setPast(j)
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setPastLoading(false) }
  }, [])
  useEffect(() => { if ((tab === 'past' || tab === 'verify') && !past && !pastLoading) loadPast() }, [tab, past, pastLoading, loadPast])

  // Send the guest their own link (text, email, AirDrop) — so a desk on a computer does not need a webcam.
  const [sentId, setSentId] = useState<string | null>(null)
  const sendLink = async (r: Row) => {
    if (!r.verifyToken) return
    const url = window.location.origin + '/salato/verify/' + r.verifyToken
    const nav: any = navigator
    try {
      if (nav.share) { await nav.share({ title: 'Salato check-in', text: 'Please complete your Salato check-in verification:', url }); return }
    } catch (e: any) { if (e && e.name === 'AbortError') return }
    try { await navigator.clipboard.writeText(url) } catch {
      const ta = document.createElement('textarea'); ta.value = url; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy') } catch {} ; document.body.removeChild(ta)
    }
    setSentId(r.id || null); setTimeout(() => setSentId(null), 2500)
  }

  // The desk opens this on the link's passcode, not a Lighthouse login, and /api/sync/guesty is for
  // crons and signed-in staff — it 401'd here, so Resync quietly did nothing. board-resync is the
  // board links' own helper (this link's cookie or a login), incremental and at most every 30 min;
  // the 5-minute reservations feed usually got there first, which is what the line then says.
  const resync = useCallback(async () => {
    setSyncing(true); setSyncMsg('')
    try {
      const r = await fetch('/api/public/board-resync', { method: 'POST' })
      const j: any = await r.json().catch(() => ({}))
      if (r.status === 429 && j.lastSync) {
        const mins = Math.max(0, Math.round((Date.now() - new Date(j.lastSync).getTime()) / 60000))
        setSyncMsg('Up to date — synced ' + (mins < 1 ? 'just now' : mins + ' min ago'))
      } else if (!r.ok || !j.ok) setSyncMsg(j.error || 'Sync failed')
      else setSyncMsg('Synced ' + (j.synced || 0) + ' reservations')
    } catch (e: any) { setSyncMsg(String(e?.message || e)) }
    await load()
    setSyncing(false)
  }, [load])

  // "Verify" lists everyone a front desk checks in: upcoming arrivals + in-house guests.
  // Verify tab = everyone the desk checks in (upcoming arrivals + in-house), unverified first.
  // Everyone the desk might meet: arriving, in house, and leaving today (Jon, 2026-10-29: verify works any time).
  const verifyAll = data ? uniqById(data.arrivals.concat(data.active, data.departures.filter(r => r.checkOut === data.today))) : []
  // NEEDS VERIFICATION (Jon, 2026-12-18: "Needs verifications should show as a tab"): only the guests
  // still to verify — arriving, in house, leaving today, and recent checkouts never verified, so the
  // desk can follow up after the stay too. Verified guests stay on Arrivals / In-house / Past.
  const recentPastUnverified = (past && data) ? past.past.filter(r => !r.verified && !r.canceled && !!r.verifyToken && r.checkOut >= addDaysIso(data.today, -30)) : []
  const verifyRows = data ? uniqById(verifyAll.concat(recentPastUnverified)).filter(r => !r.verified) : []
  const pastRows = past ? (pastOnlyUnverified ? past.past.filter(r => !r.verified && !r.canceled) : past.past) : []
  const rows = data ? (tab === 'verify' ? verifyRows.slice().sort((a, b) => a.checkIn.localeCompare(b.checkIn)) : tab === 'past' ? pastRows : data[tab]) : []
  const dateOf = (r: Row) => (tab === 'departures' || tab === 'past') ? r.checkOut : r.checkIn
  const groups = tab === 'past' ? groupByDay(rows, dateOf).reverse() : groupByDay(rows, dateOf)
  // Everyone must be verified: an in-house guest who is not is already overdue.
  const inHouseUnverified = data ? uniqById(data.active).filter(r => !r.verified && !r.oneNight) : []
  const idPrefix = tab === 'arrivals' ? 'a' : tab === 'departures' ? 'd' : 'v'
  const isNew = (r: Row) => tab !== 'past' && seenInit.current && !seen.has(idPrefix + keyOf(r, tab))
  const allIds = data ? [...data.arrivals.map(r => 'a' + keyOf(r, 'arrivals')), ...data.departures.map(r => 'd' + keyOf(r, 'departures')), ...data.active.map(r => 'v' + keyOf(r, 'active'))] : []
  const newCount = seenInit.current ? allIds.filter(id => !seen.has(id)).length : 0
  const markSeen = () => { const s = new Set(allIds); setSeen(s); try { localStorage.setItem(SEEN_KEY, JSON.stringify(Array.from(s))) } catch {} }

  // ---- ID/selfie viewer (share-password gated) ----
  const [viewRid, setViewRid] = useState<string | null>(null)
  const [viewData, setViewData] = useState<ViewData | null>(null)
  const [viewBusy, setViewBusy] = useState(false)
  const [viewErr, setViewErr] = useState('')
  const [pwNeeded, setPwNeeded] = useState(false)
  const [pw, setPw] = useState('')
  const [pwBusy, setPwBusy] = useState(false)

  const fetchView = useCallback(async (rid: string) => {
    setViewBusy(true); setViewErr('')
    try {
      const r = await fetch('/api/public/salato-verify-view?rid=' + encodeURIComponent(rid), { cache: 'no-store' })
      const j = await r.json()
      if (r.status === 401 || j.needsPassword) { setPwNeeded(true); setViewBusy(false); return }
      if (!r.ok || j.ok === false) { setViewErr(j.error || 'Could not load.'); setViewBusy(false); return }
      setPwNeeded(false); setViewData(j)
    } catch (e: any) { setViewErr(String(e?.message || e)) } finally { setViewBusy(false) }
  }, [])

  const openViewer = (rid: string) => { setViewRid(rid); setViewData(null); setViewErr(''); setPwNeeded(false); fetchView(rid) }
  const closeViewer = () => { setViewRid(null); setViewData(null); setPwNeeded(false); setPw(''); setViewErr('') }
  const submitPw = async () => {
    if (!pw.trim() || !viewRid) return
    setPwBusy(true); setViewErr('')
    try {
      const r = await fetch('/api/public/link-auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'salato-desk', password: pw }) })
      const j = await r.json()
      if (!r.ok || j.ok === false) { setViewErr(j.error || 'Wrong password'); setPwBusy(false); return }
      setPw(''); setPwBusy(false); await fetchView(viewRid)
    } catch (e: any) { setViewErr(String(e?.message || e)); setPwBusy(false) }
  }

  // Deep link from Guesty / anywhere: /salato/share?verify=<reservationId> opens that guest's record.
  useEffect(() => {
    try { const p = new URLSearchParams(window.location.search).get('verify'); if (p && /^[a-z0-9]{6,40}$/i.test(p)) openViewer(p) } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const unlockBoard = async () => {
    if (!boardPw.trim()) return
    setBoardPwBusy(true); setBoardPwErr('')
    try {
      const r = await fetch('/api/public/link-auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'salato-desk', password: boardPw }) })
      const j = await r.json()
      if (!r.ok || j.ok === false) { setBoardPwErr(j.error || 'Wrong password'); setBoardPwBusy(false); return }
      setBoardPw(''); setBoardPwBusy(false); setLoading(true); await load()
    } catch (e: any) { setBoardPwErr(String(e?.message || e)); setBoardPwBusy(false) }
  }
  if (boardLocked) {
    return (
      <div className='min-h-screen bg-neutral-100 text-neutral-900 px-safe grid place-items-center px-4'>
        <div className='w-full max-w-sm rounded-2xl bg-white shadow-lg p-5'>
          <div className='text-base font-bold mb-1'>Salato front desk</div>
          <div className='text-sm text-neutral-600 mb-3'>Enter the team password to open the board.</div>
          <input type='password' value={boardPw} onChange={e => setBoardPw(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') unlockBoard() }} placeholder='Passcode' autoFocus className='w-full text-sm border border-neutral-200 rounded-lg px-3 py-2' />
          <p className='text-[11px] text-neutral-500'>Don’t have it? Ask Jon for this link’s passcode.</p>
          {boardPwErr && <div className='text-xs text-rose-600 mt-2'>{boardPwErr}</div>}
          <button onClick={unlockBoard} disabled={boardPwBusy || !boardPw.trim()} className='mt-3 w-full rounded-lg bg-neutral-900 text-white text-sm font-semibold py-2 disabled:opacity-40'>{boardPwBusy ? 'Checking…' : 'Open board'}</button>
        </div>
      </div>
    )
  }
  return (
    // No app Shell on this link, so it pads for the phone itself. px-safe goes on the outer element
    // because it would replace the px-4 gutter if it shared one.
    <div className='min-h-screen bg-neutral-100 text-neutral-900 px-safe'>
      <div className='max-w-2xl mx-auto px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]'>
        <div className='rounded-2xl bg-gradient-to-br from-neutral-900 via-neutral-900 to-neutral-800 shadow-lg overflow-hidden mb-4'>
          <div className='p-5'>
            <div className='flex items-start justify-between gap-3 flex-wrap'>
              <div>
                <div className='flex items-center gap-2.5'>
                  <span className='text-[10px] uppercase tracking-[0.2em] text-amber-300 font-semibold'>Stay Hospitality</span>
                  <span className='inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300'><span className='relative flex h-1.5 w-1.5'><span className='animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75'></span><span className='relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400'></span></span>LIVE</span>
                </div>
                <h1 className='text-2xl sm:text-3xl font-bold text-white mt-1.5 tracking-tight'>Salato</h1>
                <p className='text-xs text-neutral-400 mt-1.5'>Front desk{data?.unitCount ? ' · ' + data.unitCount + ' units' : ''}{lastUpdated ? ' · updated ' + lastUpdated.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''} · auto-refreshes every 30 min</p>
                {syncMsg && <p className='text-xs text-amber-300 mt-1'>{syncMsg}</p>}
              </div>
              <div className='flex items-center gap-2 flex-wrap gap-y-2'>
                {newCount > 0 && <button onClick={markSeen} className='text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-amber-400 text-neutral-900 hover:bg-amber-300 transition-colors'>{newCount} new</button>}
                <button onClick={resync} disabled={syncing} className='text-xs font-medium px-3 py-1.5 rounded-lg border border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20 disabled:opacity-40 transition-colors'>{syncing ? 'Syncing…' : 'Resync'}</button>
                <button onClick={() => { setLoading(true); load(); if (tab === 'past') loadPast() }} className='text-xs font-medium px-3 py-1.5 rounded-lg border border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20 transition-colors'>Refresh</button>
              </div>
            </div>
          </div>
        </div>

        {/* "Departure cleans" will not shrink below its text, so four tabs pushed the whole page
            sideways on a 375px screen. The strip scrolls itself instead. */}
        <div className='flex gap-1 mb-4 bg-white border border-neutral-200 rounded-xl p-1 shadow-sm overflow-x-auto'>
          {TABS.map(t => { const n: number | string = data ? (t.key === 'verify' ? verifyRows.length : t.key === 'past' ? (past ? past.pastCount : '') : data[t.key].length) : 0; return (
            <button key={t.key} onClick={() => setTab(t.key)} className={'flex-1 whitespace-nowrap text-sm font-medium px-3 py-2 rounded-lg transition-colors ' + (tab === t.key ? 'bg-neutral-900 text-white' : 'text-neutral-500 hover:bg-neutral-100')}>{t.label}<span className={'ml-1.5 text-xs ' + (tab === t.key ? 'text-neutral-300' : 'text-neutral-400')}>{n}</span></button>
          )})}
        </div>

        {/* TWO-NIGHT MINIMUM (Jon, 2026-09-24). A one-night stay is not permitted at Salato. The desk
            sees it before anything else, with who to call, and does not check the guest in until
            that call is made. Customer service is told separately in Slack. */}
        {data && (() => {
          const seenIds: Record<string, boolean> = {}
          const ones = data.arrivals.concat(data.active).filter(r => r.oneNight && (r.id ? (seenIds[r.id] ? false : (seenIds[r.id] = true)) : true))
          if (!ones.length) return null
          return (
            <div className='rounded-2xl border-2 border-rose-300 bg-rose-50 p-4 mb-4'>
              <div className='text-sm font-bold text-rose-800'>1-night stay{ones.length === 1 ? '' : 's'} — not permitted</div>
              <p className='text-xs text-rose-700 mt-1'>Salato has a {data.minNights || 2}-night minimum. Do not check the guest in. Contact {data.contact || 'Stay Hospitality Customer Service or Jon McGill (General Manager)'} first.</p>
              <ul className='mt-2 space-y-1'>
                {ones.map((r, i) => <li key={i} className='text-sm text-rose-900'><span className='font-semibold'>{r.unit}</span> · {dayLabel(r.checkIn, data.today)} {fmtDate(r.checkIn) !== dayLabel(r.checkIn, data.today) ? '(' + fmtDate(r.checkIn) + ')' : ''} → {fmtDate(r.checkOut)}{r.source ? ' · ' + r.source : ''}</li>)}
              </ul>
            </div>
          )
        })()}

        {data && tab === 'verify' && inHouseUnverified.length > 0 && (
          <div className='rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 mb-4'>
            <div className='text-sm font-bold text-amber-900'>{inHouseUnverified.length} in-house guest{inHouseUnverified.length === 1 ? '' : 's'} not verified</div>
            <p className='text-xs text-amber-800 mt-1'>Every guest must complete verification. Tap Verify, or Send link to text it to the guest.</p>
          </div>
        )}
        {tab === 'past' && past && (
          <div className='flex items-center gap-3 flex-wrap rounded-2xl border border-neutral-200 bg-white p-4 mb-4 shadow-sm'>
            <div className='text-sm'><span className='font-bold'>{past.pastCount}</span> past stays · <span className='font-semibold text-emerald-700'>{past.pastVerified} verified</span> · <span className={'font-semibold ' + (past.pastCount - past.pastVerified ? 'text-rose-700' : 'text-neutral-500')}>{past.pastCount - past.pastVerified} not verified</span>{past.pastCanceled ? <span className='text-neutral-500'> · {past.pastCanceled} cancelled</span> : null}</div>
            <span className='flex-1' />
            <label className='text-xs text-neutral-600 flex items-center gap-1.5 cursor-pointer'><input type='checkbox' checked={pastOnlyUnverified} onChange={e => setPastOnlyUnverified(e.target.checked)} /> Not verified only</label>
          </div>
        )}
        {tab === 'past' && pastLoading && !past && <div className='text-neutral-400 text-sm py-10 text-center'>Loading past guests…</div>}
        {loading && !data && <div className='text-neutral-400 text-sm py-10 text-center'>Loading…</div>}
        {err && <div className='text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3'>{err}</div>}
        {data && rows.length === 0 && !loading && !(tab === 'past' && !past) && <div className='text-neutral-400 text-sm py-10 text-center'>{tab === 'verify' ? 'Everyone is verified.' : 'Nothing here right now.'}</div>}

        {/* Grouped under one heading per day, so the desk reads "who is arriving today" at a
            glance instead of re-reading the date on every card. */}
        {data && groups.map(g => (
          <div key={g.date} className='mb-4'>
            <div className='flex items-baseline gap-2 px-1 mb-1.5'>
              <span className='text-sm font-bold text-neutral-900'>{dayLabel(g.date, data.today)}</span>
              {dayLabel(g.date, data.today) !== fmtDate(g.date) && <span className='text-xs text-neutral-400'>{fmtDate(g.date)}</span>}
              <span className='flex-1' />
              <span className='text-xs text-neutral-400'>{g.rows.length}</span>
            </div>
            <div className='rounded-2xl border border-neutral-200 bg-white shadow-sm divide-y divide-neutral-100 overflow-hidden'>
              {g.rows.map((r, i) => {
                const time = tab === 'departures' ? r.checkOutTime : r.checkInTime
                const showVerify = (tab === 'arrivals' || tab === 'active' || tab === 'verify' || tab === 'departures' || (tab === 'past' && !r.verified && !r.canceled)) && !!r.id && !!r.verifyToken
                return (
                  <div key={i} className={'px-4 py-3 ' + (isNew(r) ? 'bg-amber-50/60' : '')}>
                    <div className='flex items-start gap-3'>
                      <div className='flex-1 min-w-0'>
                        <div className='flex items-center gap-2 flex-wrap'>
                          <span className={'text-[15px] font-bold truncate ' + (r.canceled ? 'text-neutral-400 line-through' : 'text-neutral-900')}>{r.unit}</span>
                          {r.guest && <span className={'text-[14px] font-semibold truncate ' + (r.canceled ? 'text-neutral-400' : 'text-neutral-700')}>{r.guest}</span>}
                          {r.canceled && <span className='text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-neutral-200 text-neutral-600'>Cancelled</span>}
                          {isNew(r) && <span className='text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500 text-white'>New</span>}
                          {tab === 'departures' && r.sameDayTurn && <span className='text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-rose-100 text-rose-700'>Same-day turn</span>}
                          {tab !== 'departures' && tab !== 'past' && r.oneNight && <span className='text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-rose-600 text-white'>1 night · not permitted</span>}
                        </div>
                        <div className='text-xs text-neutral-500 mt-0.5'>
                          {(tab === 'past' ? [fmtDate(r.checkIn) + ' → ' + fmtDate(r.checkOut), r.nights ? r.nights + (r.nights === 1 ? ' night' : ' nights') : null, r.guests ? r.guests + ' guests' : null, r.source] : [time ? (tab === 'departures' ? 'Out ' : 'ETA ') + fmtTime(time) : null,
                            r.guests ? r.guests + ' guests' : null,
                            (tab === 'active' || tab === 'verify') ? 'out ' + fmtDate(r.checkOut) : null,
                            r.source]).filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      {showVerify && r.oneNight && !r.verified
                        ? <span className='shrink-0 text-[11px] font-semibold px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 max-w-[9rem] text-right'>Call customer service or Jon before check-in</span>
                        : showVerify && (r.verified
                        ? <button onClick={() => r.id && openViewer(r.id)} className='shrink-0 text-xs font-semibold px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800'>✓ Verified</button>
                        : <div className='shrink-0 flex flex-col items-end gap-1.5'>
                            <a href={'/salato/verify/' + (r.verifyToken || '')} target='_blank' rel='noopener noreferrer' className='text-xs font-semibold px-3 py-2 rounded-xl bg-neutral-900 text-white'>Verify</a>
                            <button onClick={() => sendLink(r)} className='text-[11px] font-semibold text-neutral-600 underline'>{sentId === r.id ? 'Link copied' : 'Send link'}</button>
                          </div>)}
                      {tab === 'past' && !r.canceled && r.verified && <button onClick={() => r.id && openViewer(r.id)} className='shrink-0 text-xs font-semibold px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800'>✓ Verified</button>}
                      {tab === 'past' && !r.canceled && !r.verified && !r.verifyToken && <span className='shrink-0 text-xs font-semibold px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700'>Not verified</span>}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>

      {viewRid && (
        <div className='fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4' onClick={closeViewer}>
          {/* 90vh counts Safari's URL bar, so on a phone the ID photo ran off the bottom of the
              glass with nothing to scroll. dvh is what you can actually see. */}
          <div className='bg-white rounded-2xl shadow-xl max-w-lg w-full max-h-[90dvh] sm:max-h-[90vh] overflow-y-auto' onClick={e => e.stopPropagation()}>
            <div className='flex items-center justify-between px-5 py-4 border-b border-neutral-100 sticky top-0 bg-white rounded-t-2xl'>
              <div className='font-bold'>Verification</div>
              <button onClick={closeViewer} className='text-neutral-400 hover:text-neutral-700 text-xl leading-none'>×</button>
            </div>
            <div className='p-5'>
              {viewErr && <div className='text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3'>{viewErr}</div>}
              {pwNeeded ? (
                <div>
                  <p className='text-sm text-neutral-600 mb-3'>Enter the share password to view this guest's ID and selfie.</p>
                  <input type='password' value={pw} onChange={e => setPw(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') submitPw() }} autoFocus placeholder='Password' className='w-full text-sm border border-neutral-300 rounded-lg px-3 py-2.5 mb-3 focus:outline-none focus:ring-2 focus:ring-amber-400/50 focus:border-amber-400' />
                  <button onClick={submitPw} disabled={pwBusy || !pw.trim()} className='w-full rounded-xl bg-neutral-900 text-white font-semibold py-2.5 hover:bg-neutral-800 disabled:opacity-40'>{pwBusy ? 'Unlocking…' : 'Unlock'}</button>
                </div>
              ) : viewBusy ? (
                <div className='text-neutral-400 text-sm py-8 text-center'>Loading…</div>
              ) : viewData ? (
                <div className='space-y-4'>
                  <div className='text-sm'>
                    <div className='font-semibold text-base'>{viewData.fullName || '—'}</div>
                    <div className='text-neutral-500'>{viewData.unit || ''}{viewData.signedAt ? ' · signed ' + new Date(viewData.signedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}</div>
                  </div>
                  {viewData.idUrl && <div><div className='text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-1'>Government ID</div><a href={viewData.idUrl} target='_blank' rel='noopener noreferrer'><img src={viewData.idUrl} alt='ID' className='w-full rounded-xl border border-neutral-200' /></a></div>}
                  {viewData.selfieUrl && <div><div className='text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-1'>Selfie</div><a href={viewData.selfieUrl} target='_blank' rel='noopener noreferrer'><img src={viewData.selfieUrl} alt='Selfie' className='w-full max-h-80 object-contain rounded-xl border border-neutral-200 bg-neutral-50' /></a></div>}
                  {viewData.signatureUrl && <div><div className='text-[11px] font-semibold uppercase tracking-wide text-neutral-400 mb-1'>Signature</div><img src={viewData.signatureUrl} alt='Signature' className='w-full rounded-xl border border-neutral-200 bg-white' /></div>}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
