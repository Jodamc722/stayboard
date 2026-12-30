'use client'
// Public (per-link passcode) STAY REPORT — the Botanica performance report for Margaux / hotel
// ownership, at /report/botanica (the old /report/stay alias was removed). Row 'botanica-report'.
// High-level tiles for the selected date range + per-night detail, always live from the mirror.
import { Fragment, useEffect, useMemo, useState, useCallback } from 'react'

// WHICH LINK (2026-12-21): a partner's own Botanica link opens here as ?k=<its code>, with its own passcode.
// Every call below carries it; without it the page is the standing 'botanica-report' link.
function linkK(): string { if (typeof window === 'undefined') return ''; const k = new URLSearchParams(window.location.search).get('k') || ''; return /^[0-9a-f]{16}$/.test(k) ? k : '' }
const withK = (u: string) => { const k = linkK(); return k ? u + (u.indexOf('?') >= 0 ? '&' : '?') + 'k=' + k : u }

// ONE HOTEL (Jon, 2026-12-21): `inv` is the hotel's rooms, `rns` Botanica's (Airbnb) nights, hotelRns every channel's.
// Botanica's occupancy is its share of the hotel; Garden = hotel − Botanica. `unpriced` nights have no rate in Cloudbeds:
// counted as nights, left out of ADR.
type Day = { date: string; dow: string; inv: number; rns: number; rev: number; cleaning: number; arr?: number; arrNights?: number; arrLead?: number; arrLeadCnt?: number; unpriced?: number; hotelRns?: number; hotelRev?: number }
type Data = { ok: boolean; label?: string; rule?: string; basis?: string; rateMissingStays?: number; openedOn?: string; today?: string; through?: string; bannerImage?: string | null; bannerOverride?: string | null; bannerOptions?: { name: string; url: string }[]; lastSync?: string | null; days: Day[]; error?: string }
type PresetKey = 'month' | 'mtd' | 'upcoming' | 'lastMonth' | 'last30' | 'all' | 'custom'

const PRESETS: { key: PresetKey; label: string }[] = [
  { key: 'month', label: 'This month' },
  { key: 'mtd', label: 'MTD' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'lastMonth', label: 'Last month' },
  { key: 'last30', label: 'Last 30 days' },
  { key: 'all', label: 'Since opening' },
  { key: 'custom', label: 'Custom' },
]

const EXPORTS: { view: string; label: string; hint: string }[] = [
  { view: 'nights', label: 'Night by night', hint: 'One row per occupied room-night: date, room, channel, check-in, check-out' },
  { view: 'stays', label: 'Stays', hint: 'One row per reservation: room, channel, confirmation, check-in, check-out, nights' },
  { view: 'grid', label: 'Room grid', hint: 'Rooms down, dates across, channel letter where occupied' },
  { view: 'daily', label: 'Daily totals', hint: 'Per date: rooms live, occupied, arrivals, departures, stayovers' },
  { view: 'raw', label: 'Raw reservations', hint: 'One row per Guesty reservation, every status (incl. cancelled), every money field' },
  { view: 'rooms', label: 'Room list', hint: 'Every Botanica room: nights occupied, in house today, next arrival' },
]

const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const money0 = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const pct1 = (n: number) => (Math.round(n * 1000) / 10).toFixed(1) + '%'
const fmtDate = (iso: string) => { const d = new Date(iso + 'T12:00:00'); return d.toLocaleDateString('en-US', { month: '2-digit', day: '2-digit' }) }
const monthLabel = (ym: string) => new Date(ym + '-15T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
const firstOfMonth = (iso: string) => iso.slice(0, 8) + '01'
const addDaysIso = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }

type Agg = { inv: number; rns: number; rev: number; cleaning: number; occ: number; adr: number; arr: number; arrNights: number; los: number; bookWin: number; unpriced: number; hotelRns: number; hotelRev: number; hotelOcc: number }
const aggregate = (rows: Day[]): Agg => {
  let inv = 0, rns = 0, rev = 0, cleaning = 0, arr = 0, arrNights = 0, arrLead = 0, arrLeadCnt = 0, unpriced = 0, hotelRns = 0, hotelRev = 0
  for (const r of rows) { inv += r.inv; rns += r.rns; rev += r.rev; cleaning += r.cleaning; arr += (r.arr || 0); arrNights += (r.arrNights || 0); arrLead += (r.arrLead || 0); arrLeadCnt += (r.arrLeadCnt || 0); unpriced += (r.unpriced || 0); hotelRns += (r.hotelRns ?? r.rns); hotelRev += (r.hotelRev ?? r.rev) }
  const priced = rns - unpriced
  return { inv, rns, rev, cleaning, occ: inv > 0 ? rns / inv : 0, adr: priced > 0 ? rev / priced : 0, arr, arrNights, los: arr > 0 ? arrNights / arr : 0, bookWin: arrLeadCnt > 0 ? arrLead / arrLeadCnt : 0, unpriced, hotelRns, hotelRev, hotelOcc: inv > 0 ? hotelRns / inv : 0 }
}

const Tile = ({ label, value, sub }: { label: string; value: string; sub?: string }) => (
  <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
    <div className="text-[11px] uppercase tracking-widest text-neutral-400 font-semibold">{label}</div>
    <div className="text-2xl font-bold text-neutral-900 mt-1 tabular-nums">{value}</div>
    {sub ? <div className="text-xs text-neutral-500 mt-0.5">{sub}</div> : null}
  </div>
)

// Headline stat inside the dark banner — the three numbers Margaux checks first.
const HeroStat = ({ label, value, sub }: { label: string; value: string; sub?: string }) => (
  <div className="rounded-xl bg-black/30 backdrop-blur-sm border border-white/15 px-4 py-3">
    <div className="text-[10px] uppercase tracking-widest text-amber-300 font-semibold">{label}</div>
    <div className="text-2xl sm:text-3xl font-bold text-white mt-0.5 tabular-nums leading-tight">{value}</div>
    {sub ? <div className="text-[11px] text-neutral-400 mt-0.5">{sub}</div> : null}
  </div>
)

const RowCells = ({ d, today }: { d: Day; today: string }) => {
  const noInv = d.inv <= 0
  const weekend = d.dow === 'Fri' || d.dow === 'Sat'
  const future = !!today && d.date > today
  return (
    <tr className={future ? 'bg-sky-50/50' : (weekend ? 'bg-amber-50/60' : '')}>
      <td className="px-3 py-1.5 whitespace-nowrap text-neutral-700">{fmtDate(d.date)} <span className="text-neutral-400">{d.dow}</span>{future ? <span className="ml-1.5 text-[10px] uppercase tracking-wide text-sky-500 font-semibold">soon</span> : null}</td>
      <td className="px-3 py-1.5 text-right text-neutral-500">{noInv ? '—' : d.inv}</td>
      <td className="px-3 py-1.5 text-right font-medium text-neutral-900">{noInv ? '—' : d.rns}</td>
      <td className="px-3 py-1.5 text-right text-neutral-700">{noInv ? '—' : pct1(d.rns / d.inv)}</td>
      <td className="px-3 py-1.5 text-right text-neutral-700">{noInv || d.rns === 0 ? '—' : money(d.rev)}</td>
      <td className="px-3 py-1.5 text-right text-neutral-500">{noInv || d.cleaning === 0 ? '—' : money(d.cleaning)}</td>
      <td className="px-3 py-1.5 text-right font-medium text-neutral-900">{noInv || d.rns - (d.unpriced || 0) <= 0 ? '—' : money(d.rev / (d.rns - (d.unpriced || 0)))}</td>
    </tr>
  )
}

export default function BotanicaReportPage() {
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(true)
  const [needsPw, setNeedsPw] = useState(false)
  const [pw, setPw] = useState('')
  const [pwErr, setPwErr] = useState('')
  const [pwBusy, setPwBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState('')
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [preset, setPreset] = useState<PresetKey>('month')
  const [fromD, setFromD] = useState('')
  const [toD, setToD] = useState('')
  // Banner photo pick — saved on the server (app_settings) so it sticks for everyone on the link.
  const [pickerOpen, setPickerOpen] = useState(false)
  const [savingBanner, setSavingBanner] = useState(false)

  const load = useCallback(async () => {
    try {
      setErr('')
      const res = await fetch(withK('/api/public/botanica-report'), { cache: 'no-store' })
      const j: Data = await res.json()
      if (res.status === 401 || (j as any).needsPassword) { setNeedsPw(true); setLoading(false); return }
      if (!res.ok || j.ok === false) { setErr(j.error || 'Failed to load'); setLoading(false); return }
      setData(j)
      setLastUpdated(new Date())
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])
  useEffect(() => { const tm = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30 * 60 * 1000); return () => clearInterval(tm) }, [load])
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onFocus)
    window.addEventListener('focus', onFocus)
    return () => { document.removeEventListener('visibilitychange', onFocus); window.removeEventListener('focus', onFocus) }
  }, [load])

  const doRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }
  const chooseBanner = async (url: string | null) => {
    setSavingBanner(true)
    try { await fetch('/api/public/banner-set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ surface: 'report:botanica', url: url || '' }) }) } catch {}
    await load()
    setSavingBanner(false); setPickerOpen(false)
  }
  const resync = async () => {
    setSyncing(true); setSyncMsg('')
    try {
      const r = await fetch('/api/public/board-resync', { method: 'POST' })
      const j = await r.json()
      if (r.status === 429 && j.nextAt) {
        const mins = Math.max(1, Math.ceil((new Date(j.nextAt).getTime() - Date.now()) / 60000))
        setSyncMsg('Synced recently — again in ' + mins + ' min')
      } else if (!r.ok || !j.ok) { setSyncMsg(j.error || 'Sync failed') }
      else { setSyncMsg('Synced ' + (j.synced || 0) + ' reservations') }
    } catch (e: any) { setSyncMsg(String(e?.message || e)) }
    await load()
    setSyncing(false)
  }
  const submitPw = async (e: any) => {
    e.preventDefault()
    setPwBusy(true); setPwErr('')
    try {
      const r = await fetch('/api/public/link-auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: linkK() || 'botanica-report', password: pw }) })
      const jr = await r.json()
      if (!r.ok || !jr.ok) { setPwErr(jr.error || 'Wrong password'); setPwBusy(false); return }
      setNeedsPw(false); setPw(''); setLoading(true); await load()
    } catch (ex: any) { setPwErr(String(ex?.message || ex)) }
    setPwBusy(false)
  }

  const today = data?.today || ''
  const openedOn = data?.openedOn || '2026-05-01'
  const through = data?.through || today

  const range = useMemo((): { from: string; to: string } => {
    if (!today) return { from: openedOn, to: today }
    if (preset === 'month') { const eom = addDaysIso(firstOfMonth(addDaysIso(firstOfMonth(today), 32)), -1); return { from: firstOfMonth(today), to: eom <= through ? eom : through } }
    if (preset === 'mtd') return { from: firstOfMonth(today), to: today }
    if (preset === 'upcoming') return { from: today, to: through }
    if (preset === 'last30') return { from: addDaysIso(today, -29), to: today }
    if (preset === 'lastMonth') { const lastM = addDaysIso(firstOfMonth(today), -1); return { from: firstOfMonth(lastM), to: lastM } }
    if (preset === 'custom' && fromD && toD) return { from: fromD <= toD ? fromD : toD, to: fromD <= toD ? toD : fromD }
    return { from: openedOn, to: today }
  }, [preset, fromD, toD, today, openedOn, through])

  const rows = useMemo(() => (data?.days || []).filter(d => d.date >= range.from && d.date <= range.to), [data, range])
  const total = useMemo(() => aggregate(rows), [rows])
  const months = useMemo(() => {
    const keys: string[] = []
    const by: Record<string, Day[]> = {}
    for (const d of rows) { const k = d.date.slice(0, 7); if (!by[k]) { by[k] = []; keys.push(k) } by[k].push(d) }
    return keys.map(k => ({ key: k, rows: by[k], agg: aggregate(by[k]) }))
  }, [rows])

  const downloadCsv = () => {
    const lines = ['Date,Day,Sellable Hotel Rooms,Botanica Room Nights,Botanica Share of Hotel %,Revenue,Cleaning Revenue,ADR']
    for (const d of rows) {
      const occ = d.inv > 0 ? (Math.round((d.rns / d.inv) * 1000) / 10) + '%' : ''
      const adr = d.rns - (d.unpriced || 0) > 0 ? (d.rev / (d.rns - (d.unpriced || 0))).toFixed(2) : ''
      lines.push([d.date, d.dow, d.inv, d.rns, occ, d.rev.toFixed(2), d.cleaning.toFixed(2), adr].join(','))
    }
    lines.push(['TOTAL', '', total.inv, total.rns, (Math.round(total.occ * 1000) / 10) + '%', total.rev.toFixed(2), total.cleaning.toFixed(2), total.adr.toFixed(2)].join(','))
    lines.push('')
    lines.push('Avg length of stay (nights) - arrivals in range,' + (total.arr > 0 ? total.los.toFixed(1) : ''))
    lines.push('Booking window (days) - avg lead to check-in,' + (total.arr > 0 ? String(Math.round(total.bookWin)) : ''))
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'botanica-report-' + range.from + '-to-' + range.to + '.csv'
    a.click()
  }

  if (needsPw) return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-neutral-100">
      <form onSubmit={submitPw} className="w-full max-w-sm bg-white border border-neutral-200 rounded-2xl shadow-lg overflow-hidden">
        <div className="bg-gradient-to-br from-neutral-900 to-neutral-800 px-6 pt-6 pb-7">
          <div className="text-[10px] uppercase tracking-[0.2em] text-amber-300 font-semibold">Stay Hospitality</div>
          <h1 className="text-2xl font-bold text-white mt-1">Botanica report</h1>
          <p className="text-xs text-neutral-400 mt-1">Performance report · passcode protected. Don’t have it? Ask Jon for this link’s passcode.</p>
        </div>
        <div className="p-6 space-y-3">
          <input type="password" value={pw} onChange={e => setPw(e.target.value)} autoFocus placeholder="Enter password" className="w-full text-sm border border-neutral-200 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-amber-400/50 focus:border-amber-400" />
          {pwErr && <div className="text-xs text-red-600">{pwErr}</div>}
          <button type="submit" disabled={pwBusy || !pw} className="w-full text-sm font-semibold px-3 py-2.5 rounded-lg bg-neutral-900 text-white hover:bg-neutral-800 disabled:opacity-40 transition-colors">{pwBusy ? 'Checking…' : 'View report'}</button>
        </div>
      </form>
    </div>
  )
  if (err) return <div className="min-h-screen flex items-center justify-center text-neutral-500 text-sm p-6">{err}</div>
  if (loading || !data) return <div className="min-h-screen flex items-center justify-center text-neutral-400 text-sm">Loading…</div>

  const effBanner = data.bannerImage || null
  const bannerOpts = data.bannerOptions || []
  const bannerOverride = data.bannerOverride || null

  // NO SHELL AROUND THIS PAGE — the hotel's ownership opens the link on their own phone, so the
  // safe-area padding comes from here: px-safe against a landscape notch, pb-safe so the footnote
  // clears the home indicator. On the outer wrapper so the inner p-4 gutter survives.
  return (
    <div className="min-h-screen bg-neutral-100 print:bg-white px-safe pb-safe">
      <div className="max-w-5xl mx-auto p-4 sm:p-6">
        <div className="relative rounded-2xl bg-neutral-900 shadow-lg overflow-hidden" style={{ printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' }}>
          {effBanner ? <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: 'url("' + effBanner + '")' }} aria-hidden="true" /> : null}
          <div className={'absolute inset-0 ' + (effBanner ? 'bg-gradient-to-br from-black/85 via-black/70 to-black/55' : 'bg-gradient-to-br from-neutral-900 via-neutral-900 to-neutral-800')} aria-hidden="true" />
          <div className="relative p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2.5">
                  <span className="text-[10px] uppercase tracking-[0.2em] text-amber-300 font-semibold">Stay Hospitality</span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300 print:hidden">
                    <span className="relative flex h-1.5 w-1.5"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span><span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400"></span></span>
                    LIVE
                  </span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-bold text-white mt-1.5 tracking-tight">Botanica report</h1>
                <p className="text-xs text-neutral-400 mt-1.5 max-w-xl">
                  Nightly ADR (incl. cleaning), room nights sold, occupancy &amp; cleaning revenue · always live
                  {data.lastSync ? ' · synced ' + new Date(data.lastSync).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''}
                  {lastUpdated ? ' · updated ' + lastUpdated.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''}
                </p>
              </div>
              {/* Refresh · Resync · CSV · Photo · Print is wider than a phone screen — wrap it
                  rather than let the banner push the page sideways. */}
              <div className="flex flex-wrap items-center gap-2 print:hidden">
                <button onClick={doRefresh} disabled={refreshing} className="text-xs font-medium px-3 py-1.5 rounded-lg border border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20 disabled:opacity-40 transition-colors">{refreshing ? 'Refreshing…' : 'Refresh'}</button>
                <button onClick={resync} disabled={syncing} className="text-xs font-medium px-3 py-1.5 rounded-lg border border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20 disabled:opacity-40 transition-colors">{syncing ? 'Syncing…' : 'Resync'}</button>
                <button onClick={downloadCsv} className="text-xs font-medium px-3 py-1.5 rounded-lg border border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20 transition-colors">CSV</button>
                {bannerOpts.length > 0 && <button onClick={() => setPickerOpen(v => !v)} className={'text-xs font-medium px-3 py-1.5 rounded-lg border transition-colors ' + (pickerOpen ? 'border-amber-400 bg-amber-400/20 text-amber-200' : 'border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20')}>Photo</button>}
                <button onClick={() => window.print()} className="text-xs font-medium px-3 py-1.5 rounded-lg border border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20 transition-colors">Print</button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5">
              <HeroStat label="Botanica revenue" value={money0(total.rev)} sub={total.hotelRev > 0 ? pct1(total.rev / total.hotelRev) + ' of the hotel\'s ' + money0(total.hotelRev) : fmtDate(range.from) + ' – ' + fmtDate(range.to)} />
              <HeroStat label="Average ADR" value={total.rns - total.unpriced > 0 ? money(total.adr) : '—'} sub={'gross, before Airbnb\'s host fee (est.) · includes cleaning' + (total.unpriced ? ' · ' + total.unpriced + ' nights with no rate left out' : '')} />
              <HeroStat label="Hotel occupancy" value={total.inv > 0 ? pct1(total.hotelOcc) : '—'} sub={total.inv > 0 ? 'Botanica ' + pct1(total.occ) + ' + Garden ' + pct1(total.hotelOcc - total.occ) + ' · ' + total.rns + ' of ' + total.hotelRns + ' nights are Botanica' : ''} />
            </div>
            <p className="text-[11px] text-neutral-400 mt-3 max-w-2xl">Botanica is the hotel&apos;s Airbnb bookings (never HotelTonight); every other channel is the Garden. Both share the hotel&apos;s {rows[0]?.inv || ''} sellable rooms, so their occupancy adds up to the hotel&apos;s. Occupancy divides by the hotel&apos;s sellable rooms: every room less the ones blocked in Cloudbeds. Lighthouse does not keep a night-by-night history of blocks, so every night uses today&apos;s count.{data.basis ? ' Revenue: ' + data.basis + '.' : ''}</p>
            {pickerOpen && bannerOpts.length > 0 && (
              <div className="mt-4 print:hidden">
                <div className="text-[10px] uppercase tracking-widest text-neutral-400 font-semibold mb-1.5">Banner photo{savingBanner ? ' · saving…' : ' · saved for everyone on this link'}</div>
                <div className={'flex gap-2 flex-wrap' + (savingBanner ? ' opacity-50 pointer-events-none' : '')}>
                  <button onClick={() => chooseBanner(null)} className={'h-14 w-20 rounded-lg border-2 flex items-center justify-center text-[10px] font-semibold ' + (!bannerOverride ? 'border-amber-400 bg-white/10 text-amber-200' : 'border-white/20 bg-white/5 text-neutral-300 hover:border-white/40')}>Auto</button>
                  {bannerOpts.map(o => (
                    <button key={o.url} onClick={() => chooseBanner(o.url)} title={o.name} className={'h-14 w-20 rounded-lg bg-cover bg-center border-2 transition-colors ' + (bannerOverride === o.url ? 'border-amber-400' : 'border-white/20 hover:border-white/50')} style={{ backgroundImage: 'url("' + o.url + '")' }} />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        {syncMsg && <div className="text-xs text-neutral-500 mt-2 print:hidden">{syncMsg}</div>}

        <div className="flex flex-wrap items-center gap-2 mt-4 print:hidden">
          {PRESETS.map(p => (
            <button key={p.key} onClick={() => { setPreset(p.key); if (p.key === 'custom' && !fromD) { setFromD(firstOfMonth(today)); setToD(today) } }}
              className={'text-xs font-medium px-3 py-1.5 rounded-full border transition-colors ' + (preset === p.key ? 'bg-amber-500 text-white border-amber-500 shadow-sm' : 'bg-white text-neutral-700 border-neutral-200 hover:bg-neutral-100')}>
              {p.label}
            </button>
          ))}
          {preset === 'custom' && (
            <span className="flex flex-wrap items-center gap-1 text-xs text-neutral-600">
              <input type="date" value={fromD} min={openedOn} max={through} onChange={e => setFromD(e.target.value)} className="border border-neutral-200 rounded-lg px-2 py-1 bg-white" />
              <span>to</span>
              <input type="date" value={toD} min={openedOn} max={through} onChange={e => setToD(e.target.value)} className="border border-neutral-200 rounded-lg px-2 py-1 bg-white" />
            </span>
          )}
        </div>
        <div className="text-xs text-neutral-500 mt-2">{fmtDate(range.from)} – {fmtDate(range.to)} · {rows.length} nights{range.to > today ? <span className="ml-1.5 text-sky-600 font-medium">· includes upcoming (on the books)</span> : null}</div>

        {/* ROOM-BY-ROOM EXPORTS (2026-09-23, hotel labor-vs-occupancy audit). Same range as the
            report above; each is a CSV straight from /api/public/botanica-occupancy. No guest names. */}
        <div className="flex flex-wrap items-center gap-1.5 mt-2 text-xs print:hidden">
          <span className="text-neutral-400 font-semibold uppercase tracking-wide text-[10px] mr-1">Room exports · Guesty history to Dec 7</span>
          {EXPORTS.map(x => (
            <a key={x.view} title={x.hint} href={withK('/api/public/botanica-occupancy?view=' + x.view + '&format=csv&from=' + range.from + '&to=' + range.to)}
              className="px-2.5 py-1 rounded-full border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-100 transition-colors">{x.label}</a>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mt-3">
          <Tile label="Active units" value={String(rows.length ? rows[rows.length - 1].inv : 0)} sub={rows.length ? 'avg ' + Math.round(total.inv / rows.length) + ' across range' : 'units live'} />
          <Tile label="RevPAR" value={total.inv > 0 ? money(total.rev / total.inv) : '—'} sub="per available night" />
          <Tile label="Cleaning revenue" value={money0(total.cleaning)} sub={'of ' + money0(total.rev) + ' total'} />
          <Tile label="Avg length of stay" value={total.arr > 0 ? total.los.toFixed(1) + ' nights' : '—'} sub={total.arr + ' arrivals in range'} />
          <Tile label="Booking window" value={total.arr > 0 ? Math.round(total.bookWin) + ' days' : '—'} sub="avg lead time to check-in" />
        </div>

        <div className="mt-4 rounded-2xl border border-neutral-200 bg-white overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            {/* Seven columns of nightly numbers. The min width stops a phone crushing "$1,234.00"
                into three wrapped lines per cell — the table scrolls in its box instead. Print is
                wider than 640px, so it prints exactly as it always has. */}
            <table className="w-full min-w-[560px] sm:min-w-0 text-xs sm:text-sm">
              <thead>
                <tr className="text-[11px] uppercase tracking-wide text-neutral-400 border-b border-neutral-200">
                  <th className="px-3 py-2 text-left font-semibold">Date</th>
                  <th className="px-3 py-2 text-right font-semibold">Sellable rooms</th>
                  <th className="px-3 py-2 text-right font-semibold">Botanica nights</th>
                  <th className="px-3 py-2 text-right font-semibold">Share of hotel</th>
                  <th className="px-3 py-2 text-right font-semibold">Revenue</th>
                  <th className="px-3 py-2 text-right font-semibold">Cleaning</th>
                  <th className="px-3 py-2 text-right font-semibold">ADR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {months.map(m => (
                  <Fragment key={m.key}>
                    {months.length > 1 && (
                      <tr className="bg-neutral-100/80">
                        <td colSpan={7} className="px-3 py-1.5 text-[11px] uppercase tracking-wide font-semibold text-neutral-500">{monthLabel(m.key)}</td>
                      </tr>
                    )}
                    {m.rows.map(d => <RowCells key={d.date} d={d} today={today} />)}
                    {months.length > 1 && (
                      <tr className="bg-neutral-50 font-semibold text-neutral-900 border-t border-neutral-200">
                        <td className="px-3 py-2">{monthLabel(m.key)} total</td>
                        <td className="px-3 py-2 text-right">{m.agg.inv}</td>
                        <td className="px-3 py-2 text-right">{m.agg.rns}</td>
                        <td className="px-3 py-2 text-right">{m.agg.inv > 0 ? pct1(m.agg.occ) : '—'}</td>
                        <td className="px-3 py-2 text-right">{money(m.agg.rev)}</td>
                        <td className="px-3 py-2 text-right">{money(m.agg.cleaning)}</td>
                        <td className="px-3 py-2 text-right">{m.agg.rns > 0 ? money(m.agg.adr) : '—'}</td>
                      </tr>
                    )}
                  </Fragment>
                ))}
                <tr className="bg-neutral-900 text-white font-semibold">
                  <td className="px-3 py-2">Total</td>
                  <td className="px-3 py-2 text-right">{total.inv}</td>
                  <td className="px-3 py-2 text-right">{total.rns}</td>
                  <td className="px-3 py-2 text-right">{total.inv > 0 ? pct1(total.occ) : '—'}</td>
                  <td className="px-3 py-2 text-right">{money(total.rev)}</td>
                  <td className="px-3 py-2 text-right">{money(total.cleaning)}</td>
                  <td className="px-3 py-2 text-right">{total.rns > 0 ? money(total.adr) : '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
        <p className="text-[11px] text-neutral-400 mt-3">Botanica = Airbnb bookings · money is gross, before Airbnb&apos;s host fee (est.: Airbnb&apos;s payout ÷ 0.845, cleaning as paid) · share = Botanica nights ÷ the hotel&apos;s rooms, so Botanica + Garden = the hotel&apos;s occupancy · ADR includes cleaning and leaves out nights with no rate · today&apos;s night is still in progress · <span className="text-sky-600">shaded &ldquo;soon&rdquo; rows</span> are upcoming reservations on the books, not yet arrived.</p>
      </div>
    </div>
  )
}
