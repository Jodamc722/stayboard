'use client'
// CHANNELS — one tab per booking site (Jon, 2026-12-18: "it needs to be very simple and clear to be
// able to select which ones are off Airbnb in the tab. Same for Booking or Expedia").
//
// Reads /api/channels (ten-minute cache). The first four tabs are the major channels. Each one answers
// the only questions a GM asks about that site, top to bottom:
//   1. Stopped selling — was live there and is not now (page removed, suspended, failed, disconnected).
//   2. Not on <channel> — never set up there.
//   3. Off <channel> on purpose — units somebody ticked to keep off it. They stop counting as gaps,
//      stop opening Audits findings and drop out of the Today tile (lib/channel-off.ts).
//   4. Live — folded away; just the count.
// Tick units in 1 or 2 and press "Keep off <channel>"; tick units in 3 and press "Put back" to undo.
// "All channels" is the old matrix: every active listing × every channel, a pill per cell.
//
// Deep links: ?channel=<major key> opens that channel's tab; ?listing=<id> opens the matrix on that
// row; ?building= / ?q= filter every tab; a bare ?problems=1 (Slack, the morning email) opens the
// first channel with something that stopped selling. The same links work on /admin?tab=channels,
// where this component is the admin desk's Channels tab (`embedded`).
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Loader2, RefreshCw, Download, ExternalLink, AlertTriangle, ChevronDown } from 'lucide-react'
import { LeanHead, Tag, LeanTabs, LeanList, LeanRow, LeanEmpty, LeanPick, IconBtn } from '@/components/lean'
import { Sheet } from '@/components/Sheet'
import { GuestyAsOf } from '@/components/GuestyAsOf'
import {
  CHANNELS, MAJOR_KEYS, VERDICT_LABEL, VERDICT_ORDER, isProblem, verdictRank,
  type Cell, type CellVerdict, type ChannelHealth, type ChannelKey, type ListingHealth, type OffMap,
} from '@/lib/channel-types'

type Data = ChannelHealth & { ok: boolean; snapshotAt: string | null; guestyAt?: string | null; offOnPurpose?: OffMap; error?: string }

const PILL: Record<CellVerdict, string> = {
  live: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  stale: 'bg-sky-50 text-sky-800 border-sky-200',
  unknown: 'bg-amber-50 text-amber-800 border-amber-200',
  missing: 'bg-app text-muted border-line',
  disconnected: 'bg-rose-50 text-rose-700 border-rose-200',
  failed: 'bg-rose-100 text-rose-800 border-rose-300',
  suspended: 'bg-rose-600 text-white border-rose-700',
  delisted: 'bg-rose-600 text-white border-rose-700',
}
const OFF_PILL = 'bg-slate-100 text-slate-500 border-slate-200 border-dashed'
const SHORT: Record<CellVerdict, string> = { live: 'Live', stale: 'Quiet', unknown: '?', missing: '—', disconnected: 'Disc.', failed: 'Failed', suspended: 'Susp.', delisted: 'Gone' }

const when = (iso: string | null | undefined) => {
  if (!iso) return null
  const t = Date.parse(iso); if (!Number.isFinite(t)) return null
  return new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}
const dayOf = (iso: string | null | undefined) => {
  if (!iso) return 'none on file'
  const t = Date.parse(iso); if (!Number.isFinite(t)) return 'none on file'
  const d = Math.round((Date.now() - t) / 86400000)
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'
}
const byName = (a: ListingHealth, c: ListingHealth) => a.building.localeCompare(c.building) || a.name.localeCompare(c.name, undefined, { numeric: true })

// The verdicts that mean "was selling and stopped", against `missing` = never set up on the channel.
const STOPPED: CellVerdict[] = ['delisted', 'suspended', 'failed', 'disconnected']
const isStopped = (v: CellVerdict | undefined) => !!v && STOPPED.indexOf(v) >= 0
const isLiveV = (v: CellVerdict | undefined) => v === 'live' || v === 'stale'
const labelOf = (k: string) => CHANNELS.find(c => c.key === k)?.label || k

// CLICK THE STATUS, LAND ON THE OTA (Jon, 2026-11-19). When the channel gave us a public page the pill
// IS the link; the ⋮ beside it opens the detail panel. With no page on file the pill opens the panel.
function CellPill({ cell, off, onClick, ariaLabel }: { cell: Cell; off: boolean; onClick: () => void; ariaLabel: string }) {
  if (off && !isLiveV(cell.verdict)) {
    return <button onClick={onClick} aria-label={ariaLabel + ' — off on purpose'} title="Off this channel on purpose · click for details"
      className={'inline-flex items-center justify-center min-w-[44px] h-7 px-1.5 rounded-md border text-[10.5px] font-semibold ' + OFF_PILL}>Off</button>
  }
  const cls = 'inline-flex items-center justify-center min-w-[44px] h-7 px-1.5 rounded-md border text-[10.5px] font-semibold ' + PILL[cell.verdict]
  const tip = VERDICT_LABEL[cell.verdict] + (cell.status ? ' · ' + cell.status : '')
  if (!cell.url) return <button onClick={onClick} aria-label={ariaLabel} title={tip + ' · click for details'} className={cls}>{SHORT[cell.verdict]}</button>
  return (
    <span className="inline-flex items-center gap-0.5">
      <a href={cell.url} target="_blank" rel="noopener noreferrer" aria-label={ariaLabel + ' — open the listing on the channel'} title={tip + ' · click to open the listing on the channel'}
        className={cls + ' gap-0.5 hover:opacity-80'}>
        {SHORT[cell.verdict]}<ExternalLink size={9} className="opacity-60" />
      </a>
      <button onClick={onClick} aria-label={ariaLabel + ' — details'} title="Details and how to fix"
        className="h-7 w-3.5 inline-flex items-center justify-center text-muted hover:text-ink text-[13px] leading-none">⋮</button>
    </span>
  )
}

type Tab = ChannelKey | 'all'

/** `embedded`: mounted as the Channels tab of the admin desk, which already draws the page title. */
export function ChannelConnections({ canRun, embedded }: { canRun: boolean; embedded?: boolean }) {
  const params = useSearchParams()
  const focusId = params.get('listing') || ''
  const [data, setData] = useState<Data | null>(null)
  const [off, setOff] = useState<OffMap>({})
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [market, setMarket] = useState('all')
  const [building, setBuilding] = useState(params.get('building') || 'all')
  const [q, setQ] = useState(params.get('q') || '')
  const [tab, setTab] = useState<Tab>(() => {
    const c = params.get('channel') || ''
    if (focusId) return 'all'
    if ((MAJOR_KEYS as string[]).indexOf(c) >= 0) return c as ChannelKey
    if (c) return 'all'
    return 'airbnb2'
  })
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [sel, setSel] = useState<{ l: ListingHealth; key: string } | null>(null)
  // The matrix ("All channels") keeps its own controls.
  const [mxChannel, setMxChannel] = useState<string>(() => { const c = params.get('channel') || ''; return CHANNELS.some(x => x.key === c) && (MAJOR_KEYS as string[]).indexOf(c) < 0 ? c : 'all' })
  const [onlyProblems, setOnlyProblems] = useState(params.get('problems') === '1')
  const [showInactive, setShowInactive] = useState(false)
  const focusRef = useRef<HTMLTableRowElement | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setErr('')
    try {
      const r = await fetch('/api/channels', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error(j?.error || j?.message || 'Could not load channel connections.')
      setData(j); setOff(j.offOnPurpose || {})
    } catch (e: any) { setErr(String(e?.message || e)) }
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  // ?problems=1 lands on the first channel with something that stopped selling.
  const problemsLink = params.get('problems') === '1' && !focusId && !params.get('channel')
  useEffect(() => {
    if (!data || !problemsLink) return
    const k = MAJOR_KEYS.find(k => data.listings.some(l => isStopped(l.cells[k]?.verdict) && !(off[l.id] && off[l.id][k])))
    if (k) setTab(k)
  }, [data]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!data || !focusId) return
    const t = setTimeout(() => { focusRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, 50)
    return () => clearTimeout(t)
  }, [data, focusId])

  useEffect(() => { setPicked(new Set()); setNote('') }, [tab])

  const isOff = useCallback((id: string, k: string) => !!(off[id] && off[id][k]), [off])

  const runCheck = async () => {
    setRunning(true); setNote('')
    try {
      const r = await fetch('/api/channels/check', { method: 'POST' })
      const j = await r.json()
      if (!r.ok || (j && j.error && !j.at)) throw new Error(j?.error || j?.message || 'Check failed.')
      const n = Array.isArray(j.alerts) ? j.alerts.length : 0
      setNote(j.firstRun ? 'First run: snapshot saved.'
        : n ? n + ' listing' + (n === 1 ? '' : 's') + ' dropped off a channel since the last check. Posted to Slack.'
        : 'Checked. Nothing new since ' + (when(data?.snapshotAt) || 'the last run') + '.')
      await load()
      if (Array.isArray(j.errors) && j.errors.length) setErr('The check ran, but: ' + j.errors.join('; '))
    } catch (e: any) { setNote('Could not run the check: ' + String(e?.message || e)) }
    setRunning(false)
  }

  const saveOff = async (ids: string[], channel: string, makeOff: boolean) => {
    if (!ids.length) return
    setSaving(true); setErr('')
    try {
      const r = await fetch('/api/channels/off', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, channel, off: makeOff }) })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error(j?.error || 'Could not save.')
      setOff(j.offOnPurpose || {})
      setPicked(new Set())
      const n = ids.length
      setNote(makeOff
        ? n + ' unit' + (n === 1 ? '' : 's') + ' marked off ' + labelOf(channel) + ' on purpose.'
        : n + ' unit' + (n === 1 ? '' : 's') + ' put back on the ' + labelOf(channel) + ' to-do list.')
    } catch (e: any) { setErr(String(e?.message || e)) }
    setSaving(false)
  }

  const markets = useMemo(() => Array.from(new Set((data?.listings || []).map(l => l.market))).sort(), [data])
  const buildings = useMemo(() => Array.from(new Set((data?.listings || []).filter(l => market === 'all' || l.market === market).map(l => l.building))).sort(), [data, market])

  // Market, building and search apply on every tab. Search matches unit, building and market — and,
  // on the matrix, each channel's status ("airbnb failed").
  const pass = useCallback((l: ListingHealth, withStatus: boolean) => {
    if (market !== 'all' && l.market !== market) return false
    if (building !== 'all' && l.building !== building) return false
    const needle = q.trim().toLowerCase()
    if (!needle) return true
    const hay = (l.name + ' ' + l.building + ' ' + l.market + (withStatus ? ' ' + CHANNELS.map(c => c.label + ' ' + (l.cells[c.key]?.verdict || 'missing')).join(' ') : '')).toLowerCase()
    return needle.split(/\s+/).every(w => hay.indexOf(w) >= 0)
  }, [market, building, q])

  // Per major channel: the four buckets, over every active listing (unfiltered, for the tab counts).
  const buckets = useMemo(() => {
    const out: Record<string, { stopped: ListingHealth[]; missing: ListingHealth[]; off: ListingHealth[]; live: ListingHealth[]; other: ListingHealth[] }> = {}
    for (const k of MAJOR_KEYS) {
      const b = { stopped: [] as ListingHealth[], missing: [] as ListingHealth[], off: [] as ListingHealth[], live: [] as ListingHealth[], other: [] as ListingHealth[] }
      for (const l of data?.listings || []) {
        const v = l.cells[k]?.verdict || 'missing'
        if (isOff(l.id, k)) b.off.push(l)
        else if (isStopped(v)) b.stopped.push(l)
        else if (v === 'missing') b.missing.push(l)
        else if (isLiveV(v)) b.live.push(l)
        else b.other.push(l)   // 'unknown' — a status the page has not seen
      }
      const lost = (l: ListingHealth) => l.cells[k]?.bookings90d || 0
      b.stopped.sort((a, c) => lost(c) - lost(a) || c.bookings90d - a.bookings90d || byName(a, c))
      b.missing.sort(byName); b.off.sort(byName); b.live.sort(byName); b.other.sort(byName)
      out[k] = b
    }
    return out
  }, [data, isOff])

  const csv = () => {
    if (!data) return
    const head = ['Unit', 'Building', 'Market', 'Active', 'Bookings 90d'].concat(CHANNELS.flatMap(c => [c.label, c.label + ' status', c.label + ' bookings 90d', c.label + ' last booking', c.label + ' link']))
    const line = (l: ListingHealth) => [l.name, l.building, l.market, l.active ? 'yes' : 'no', String(l.bookings90d)]
      .concat(CHANNELS.flatMap(c => { const x = l.cells[c.key]; return [isOff(l.id, c.key) && !isLiveV(x.verdict) ? 'Off on purpose' : VERDICT_LABEL[x.verdict], (x.status || '') + (x.approval ? ' / ' + x.approval : ''), String(x.bookings90d), x.lastBookingAt ? x.lastBookingAt.slice(0, 10) : '', x.url || ''] }))
    const lines = [head].concat(data.listings.filter(l => pass(l, true)).map(line)).concat(showInactive ? (data.inactive || []).map(line) : [])
      .map(r => r.map(v => '"' + String(v).replace(/"/g, '""').replace(/\s+/g, ' ') + '"').join(','))
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }))
    const a = document.createElement('a'); a.href = url; a.download = 'channel-connections-' + new Date().toISOString().slice(0, 10) + '.csv'; a.click()
    URL.revokeObjectURL(url)
  }

  const head = (extra?: React.ReactNode) => embedded
    ? (extra ? <div className="flex items-center gap-1.5 flex-wrap justify-end">{extra}</div> : null)
    : <LeanHead title="Channels">{extra}</LeanHead>
  if (loading && !data) return <div>{head()}<LeanEmpty><Loader2 size={16} className="animate-spin inline mr-2" /> Reading every listing&apos;s channels…</LeanEmpty></div>
  if (err && !data) return <div>{head()}<div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-center gap-2"><AlertTriangle size={14} /> {err}</div></div>
  if (!data) return null

  const total = data.listings.length
  const selCell = sel ? sel.l.cells[sel.key] : null
  const selDef = sel ? CHANNELS.find(c => c.key === sel.key) : null
  const selOff = sel ? isOff(sel.l.id, sel.key) : false

  const toggle = (id: string) => setPicked(p => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const toggleAll = (ids: string[]) => setPicked(p => {
    const n = new Set(p); const all = ids.every(id => n.has(id))
    for (const id of ids) { if (all) n.delete(id); else n.add(id) }
    return n
  })

  return (
    <div className="space-y-3">
      {head(<>
        <span className="text-[12px] text-muted" title={'Data as of ' + (when(data.at) || '—')}>{total} active units · checked {when(data.snapshotAt) || 'never'}</span>
        <GuestyAsOf at={data.guestyAt} />
        <IconBtn title="Download as CSV" onClick={csv}><Download size={13} /></IconBtn>
        {canRun ? (
          <button onClick={runCheck} disabled={running} title="Re-read every listing from Guesty and check its connections now" className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1 text-[12px] font-semibold text-ink hover:bg-app disabled:opacity-60">
            {running ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Refresh
          </button>
        ) : null}
      </>)}

      <LeanTabs
        tabs={[
          ...MAJOR_KEYS.map(k => ({ key: k as Tab, label: labelOf(k), n: buckets[k].stopped.length + buckets[k].missing.length || null })),
          { key: 'all' as Tab, label: 'All channels' },
        ]}
        value={tab} onChange={setTab} />

      {/* ── filters — one line, every tab ─────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
        {markets.length > 1 ? <LeanPick value={market} onPick={v => { setMarket(v); setBuilding('all') }} options={[{ v: 'all', label: 'All markets' }, ...markets.map(m => ({ v: m, label: m }))]} /> : null}
        <select value={building} onChange={e => setBuilding(e.target.value)} className="rounded-lg border border-line bg-white px-2 py-1" aria-label="Building">
          <option value="all">All buildings</option>
          {buildings.map(b => <option key={b} value={b}>{b}</option>)}
        </select>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={tab === 'all' ? 'Search unit, building or status, e.g. “airbnb failed”' : 'Search unit or building'} className="rounded-lg border border-line bg-white px-2.5 py-1 w-64 max-w-full" aria-label="Search" />
        {tab === 'all' ? <>
          <select value={mxChannel} onChange={e => setMxChannel(e.target.value)} className="rounded-lg border border-line bg-white px-2 py-1" aria-label="Which channels the matrix shows">
            <option value="all">Every channel</option>
            {CHANNELS.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-2 py-1 cursor-pointer">
            <input type="checkbox" checked={onlyProblems} onChange={e => setOnlyProblems(e.target.checked)} /> Only problems
          </label>
        </> : null}
      </div>

      {note ? <div className="rounded-lg border border-line bg-white px-3 py-2 text-[12.5px] text-ink flex items-center gap-2">{note}<button onClick={() => setNote('')} className="ml-auto text-muted hover:text-ink" aria-label="Dismiss">×</button></div> : null}
      {err ? <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800">{err}</div> : null}

      {tab !== 'all' ? (
        <ChannelTab k={tab} b={buckets[tab]} pass={l => pass(l, false)} total={total} canEdit={canRun} saving={saving}
          picked={picked} toggle={toggle} toggleAll={toggleAll} clear={() => setPicked(new Set())}
          onSave={(ids, makeOff) => saveOff(ids, tab, makeOff)} onDetails={l => setSel({ l, key: tab })} />
      ) : (
        <Matrix data={data} rows={data.listings.filter(l => pass(l, true))} mxChannel={mxChannel} onlyProblems={onlyProblems}
          isOff={isOff} focusId={focusId} focusRef={focusRef} onCell={(l, key) => setSel({ l, key })}
          showInactive={showInactive} setShowInactive={setShowInactive} />
      )}

      {/* ── cell detail ──────────────────────────────────────────────────── */}
      <Sheet open={!!sel} onClose={() => setSel(null)} title={sel ? sel.l.name + ' · ' + (selDef?.label || sel.key) : ''} subtitle={sel ? sel.l.building + ' · ' + sel.l.market + (sel.l.active ? '' : ' · inactive (' + sel.l.status + ')') : undefined}>
        {sel && selCell ? (
          <div className="space-y-3 text-[13px]">
            <div className={'inline-flex items-center rounded-md border px-2 py-1 font-semibold ' + (selOff && !isLiveV(selCell.verdict) ? OFF_PILL : PILL[selCell.verdict])}>
              {selOff && !isLiveV(selCell.verdict) ? 'Off on purpose' : VERDICT_LABEL[selCell.verdict]}
            </div>
            <dl className="grid grid-cols-[130px_1fr] gap-y-1.5 gap-x-3">
              <dt className="text-muted">Guesty status</dt><dd className="font-mono text-[12px]">{selCell.connected ? selCell.status : 'no integration on this channel'}</dd>
              {sel.key === 'airbnb2' ? <><dt className="text-muted">Airbnb approval</dt><dd>{selCell.approval || <span className="text-muted">nothing recorded</span>}</dd></> : null}
              <dt className="text-muted">Last booking</dt><dd>{selCell.lastBookingAt ? when(selCell.lastBookingAt) + ' (' + dayOf(selCell.lastBookingAt) + ')' : <span className="text-muted">none in the last year</span>}</dd>
              <dt className="text-muted">Bookings, 90 days</dt><dd className="tabular-nums">{selCell.bookings90d} from this channel · {sel.l.bookings90d} in total</dd>
              <dt className="text-muted">Public page</dt><dd>{selCell.url ? <a href={selCell.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-brand-700 font-semibold hover:underline">Open on {selDef?.label} <ExternalLink size={12} /></a> : <span className="text-muted">no link from Guesty</span>}</dd>
              {selOff ? <><dt className="text-muted">Marked off by</dt><dd>{off[sel.l.id][sel.key].by} · {when(off[sel.l.id][sel.key].at)}</dd></> : null}
            </dl>
            {selOff ? (
              <div className="rounded-lg border border-line bg-app px-3 py-2 text-[12.5px] text-ink">
                This unit is kept off {selDef?.label} on purpose, so it is not counted as a gap and no alert is raised for it.
                {isLiveV(selCell.verdict) ? <b> It is still live on {selDef?.label} though.</b> : null}
              </div>
            ) : selCell.verdict === 'delisted' ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-900">
                Guesty still shows this connection as complete, but the listing’s page on {selDef?.label} answers “removed”, so guests cannot book it there. <b>Open it in the {selDef?.label} host account</b> to see whether it was unlisted, snoozed or taken down, then relist it.
              </div>
            ) : isProblem(selCell.verdict) && selCell.verdict !== 'missing' ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[12.5px] text-rose-900">
                Guests cannot book this unit on {selDef?.label} while it reads {VERDICT_LABEL[selCell.verdict].toLowerCase()}. <b>Reconnect on Guesty → Listings → Channels.</b>
              </div>
            ) : selCell.verdict === 'missing' ? (
              <div className="rounded-lg border border-line bg-app px-3 py-2 text-[12.5px] text-ink">
                Not set up on {selDef?.label}. Connect it in <b>Guesty → Listings → Channels</b>, or mark it as off {selDef?.label} on purpose if it should stay off.
              </div>
            ) : selCell.verdict === 'stale' ? (
              <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[12.5px] text-sky-900">Connected, but nothing has booked through it in 90 days while the unit books elsewhere. Worth checking the listing is actually visible on {selDef?.label}.</div>
            ) : selCell.verdict === 'unknown' ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">Guesty is reporting a status this page has never seen. It is shown as-is rather than assumed fine.</div>
            ) : null}
            <div className="flex items-center gap-3 flex-wrap">
              {canRun && (selOff || !isLiveV(selCell.verdict)) ? (
                <button disabled={saving} onClick={async () => { await saveOff([sel.l.id], sel.key, !selOff); setSel(null) }}
                  className="rounded-lg border border-line bg-white px-2.5 py-1 text-[12px] font-semibold text-ink hover:bg-app disabled:opacity-60">
                  {selOff ? 'Should be on ' + selDef?.label : 'Keep off ' + selDef?.label + ' on purpose'}
                </button>
              ) : null}
              <Link href={'/listings/' + sel.l.id} className="text-[11.5px] text-muted hover:underline">Open the listing →</Link>
            </div>
          </div>
        ) : null}
      </Sheet>
    </div>
  )
}

// ── one channel's tab ────────────────────────────────────────────────────────────────────────────
function ChannelTab({ k, b, pass, total, canEdit, saving, picked, toggle, toggleAll, clear, onSave, onDetails }: {
  k: ChannelKey
  b: { stopped: ListingHealth[]; missing: ListingHealth[]; off: ListingHealth[]; live: ListingHealth[]; other: ListingHealth[] }
  pass: (l: ListingHealth) => boolean; total: number; canEdit: boolean; saving: boolean
  picked: Set<string>; toggle: (id: string) => void; toggleAll: (ids: string[]) => void; clear: () => void
  onSave: (ids: string[], makeOff: boolean) => void; onDetails: (l: ListingHealth) => void
}) {
  const name = labelOf(k)
  const stopped = b.stopped.filter(pass)
  const missing = b.missing.concat(b.other).filter(pass)
  const offList = b.off.filter(pass)
  const live = b.live.filter(pass)
  const [showLive, setShowLive] = useState(false)
  const todoIds = stopped.concat(missing).map(l => l.id).filter(id => picked.has(id))
  const offIds = offList.map(l => l.id).filter(id => picked.has(id))

  const check = (id: string) => canEdit
    ? <input type="checkbox" checked={picked.has(id)} onChange={() => toggle(id)} aria-label="Select" className="h-4 w-4 shrink-0 accent-brand-600 cursor-pointer" />
    : null
  const selectAll = (ids: string[]) => canEdit && ids.length > 1
    ? <button onClick={() => toggleAll(ids)} className="text-brand-700 hover:underline">{ids.every(id => picked.has(id)) ? 'Clear' : 'Select all'}</button>
    : null
  const row = (l: ListingHealth, tag: React.ReactNode) => {
    const c = l.cells[k]
    return (
      <LeanRow key={l.id} lead={check(l.id)}
        name={<Link href={'/listings/' + l.id} className="hover:underline">{l.name}</Link>}
        meta={l.building}
        tags={tag}
        actions={<>
          {c?.url ? <IconBtn title={'Open on ' + name} href={c.url}><ExternalLink size={13} /></IconBtn> : null}
          <button onClick={() => onDetails(l)} className="lh-quiet text-[12px] text-muted hover:text-ink px-1">Details</button>
        </>} />
    )
  }

  return (
    <div className="space-y-4 pb-16">
      {/* One sentence that answers "how are we doing on this site?" */}
      <p className="text-[13px] text-ink">
        <b className="tabular-nums">{b.live.length}</b> of {total} units are live on {name}.
        {b.stopped.length ? <> <span className="text-rose-700 font-semibold">{b.stopped.length} stopped selling</span>.</> : null}
        {b.missing.length + b.other.length ? <> {b.missing.length + b.other.length} not set up.</> : null}
        {b.off.length ? <> {b.off.length} off on purpose.</> : null}
      </p>

      {stopped.length ? (
        <Section title={'Stopped selling on ' + name} n={stopped.length} tone="rose" hint="Fix in Guesty → Listings → Channels" right={selectAll(stopped.map(l => l.id))}>
          <LeanList>
            {stopped.map(l => row(l, <>
              <Tag tone="rose">{VERDICT_LABEL[l.cells[k].verdict].toLowerCase()}</Tag>
              {l.cells[k].bookings90d ? <span className="text-[11.5px] text-muted">{l.cells[k].bookings90d} booked here in 90d</span> : null}
            </>))}
          </LeanList>
        </Section>
      ) : null}

      <Section title={'Not on ' + name} n={missing.length} hint={canEdit ? 'Tick the ones that should stay off ' + name : undefined} right={selectAll(missing.map(l => l.id))}>
        {missing.length ? (
          <LeanList>
            {missing.map(l => row(l, <>
              {l.cells[k]?.verdict === 'unknown' ? <Tag tone="amber">status unclear</Tag> : null}
              <span className="text-[11.5px] text-muted">{l.bookings90d} booked elsewhere in 90d</span>
            </>))}
          </LeanList>
        ) : <LeanEmpty>Every unit {stopped.length || offList.length ? 'else ' : ''}is on {name}.</LeanEmpty>}
      </Section>

      <Section title={'Off ' + name + ' on purpose'} n={offList.length} hint={offList.length ? 'Not counted as gaps, no alerts' : undefined} right={selectAll(offList.map(l => l.id))}>
        {offList.length ? (
          <LeanList>
            {offList.map(l => row(l, isLiveV(l.cells[k]?.verdict) ? <Tag tone="amber" title={'Marked off on purpose, but Guesty shows it live on ' + name}>still live on {name}</Tag> : null))}
          </LeanList>
        ) : <LeanEmpty>None yet. {canEdit ? 'Tick units above and press “Keep off ' + name + '”.' : ''}</LeanEmpty>}
      </Section>

      <section>
        <button onClick={() => setShowLive(s => !s)} className="text-[11px] font-bold uppercase tracking-wider text-muted px-1 inline-flex items-center gap-1 hover:text-ink">
          Live on {name} <span className="tabular-nums">{live.length}</span> <ChevronDown size={13} className={showLive ? 'rotate-180 transition' : 'transition'} />
        </button>
        {showLive ? (
          <div className="mt-1.5">
            <LeanList>
              {live.map(l => (
                <LeanRow key={l.id} name={<Link href={'/listings/' + l.id} className="hover:underline">{l.name}</Link>} meta={l.building}
                  tags={l.cells[k].verdict === 'stale' ? <span className="text-[11.5px] text-sky-700">no bookings here in 90d</span> : <span className="text-[11.5px] text-muted">{l.cells[k].bookings90d} booked here in 90d</span>}
                  actions={l.cells[k].url ? <IconBtn title={'Open on ' + name} href={l.cells[k].url || ''}><ExternalLink size={13} /></IconBtn> : undefined} />
              ))}
            </LeanList>
          </div>
        ) : null}
      </section>

      {/* The action bar: appears only while something is ticked. */}
      {canEdit && (todoIds.length || offIds.length) ? (
        <div className="sticky bottom-3 z-30 mx-auto w-fit max-w-full rounded-xl border border-line bg-white shadow-lg px-3 py-2 flex items-center gap-2 flex-wrap text-[12.5px]">
          <span className="font-semibold tabular-nums">{todoIds.length + offIds.length} selected</span>
          {todoIds.length ? (
            <button disabled={saving} onClick={() => onSave(todoIds, true)} className="rounded-lg bg-ink text-white px-2.5 py-1 font-semibold disabled:opacity-60">
              {saving ? <Loader2 size={12} className="animate-spin inline mr-1" /> : null}Keep {todoIds.length} off {name}
            </button>
          ) : null}
          {offIds.length ? (
            <button disabled={saving} onClick={() => onSave(offIds, false)} className="rounded-lg border border-ink text-ink px-2.5 py-1 font-semibold disabled:opacity-60">
              Put {offIds.length} back: should be on {name}
            </button>
          ) : null}
          <button onClick={clear} className="text-muted hover:text-ink px-1">Cancel</button>
        </div>
      ) : null}
    </div>
  )
}

function Section({ title, n, tone, hint, right, children }: { title: string; n: number; tone?: 'rose'; hint?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <h2 className={'text-[11px] font-bold uppercase tracking-wider mb-1.5 px-1 flex items-center gap-2 ' + (tone === 'rose' ? 'text-rose-700' : 'text-muted')}>
        {title} <span className="tabular-nums">{n}</span>
        {hint ? <span className="normal-case tracking-normal font-normal text-muted">· {hint}</span> : null}
        {right ? <span className="ml-auto normal-case tracking-normal font-medium text-[12px]">{right}</span> : null}
      </h2>
      {children}
    </section>
  )
}

// ── All channels: the matrix ───────────────────────────────────────────────────────────────────
function Matrix({ data, rows: all, mxChannel, onlyProblems, isOff, focusId, focusRef, onCell, showInactive, setShowInactive }: {
  data: Data; rows: ListingHealth[]; mxChannel: string; onlyProblems: boolean; isOff: (id: string, k: string) => boolean
  focusId: string; focusRef: React.MutableRefObject<HTMLTableRowElement | null>; onCell: (l: ListingHealth, key: string) => void
  showInactive: boolean; setShowInactive: (v: boolean) => void
}) {
  const cols = mxChannel === 'all' ? CHANNELS : CHANNELS.filter(c => c.key === mxChannel)
  const rows = onlyProblems
    ? all.filter(l => cols.some(c => { const v = l.cells[c.key]?.verdict; return v && v !== 'live' && !isOff(l.id, c.key) }))
    : all
  const groups = useMemo(() => {
    const m: Record<string, ListingHealth[]> = {}
    for (const l of rows) (m[l.building] ||= []).push(l)
    return Object.keys(m).sort().map(b => ({ building: b, rows: m[b].slice().sort((a, c) => verdictRank(a.verdict) - verdictRank(c.verdict) || a.name.localeCompare(c.name, undefined, { numeric: true })) }))
  }, [rows])
  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-line bg-white shadow-soft overflow-hidden">
        {/* Scrolls inside its own frame so the channel names stay pinned (Jon, 2026-09-18). */}
        <div className="overflow-auto max-h-[calc(100vh-220px)]">
          <table className="min-w-full text-[12.5px]">
            <thead className="text-[10.5px] uppercase tracking-wide text-muted">
              <tr>
                <th className="text-left px-3 py-2 sticky left-0 top-0 bg-app z-30 border-b border-line">Unit</th>
                {cols.map(c => <th key={c.key} className={'px-1.5 py-2 text-center whitespace-nowrap sticky top-0 bg-app z-20 border-b border-line ' + (c.major ? 'text-ink' : '')} title={c.major ? 'Major channel' : 'Minor channel: shown, never alerted'}>{c.label}</th>)}
                <th className="px-2 py-2 text-right whitespace-nowrap sticky top-0 bg-app z-20 border-b border-line">Bookings 90d</th>
              </tr>
            </thead>
            <tbody>
              {groups.length === 0 ? (
                <tr><td colSpan={cols.length + 2} className="px-3 py-6 text-center text-muted">Nothing matches.</td></tr>
              ) : groups.map(g => (
                <Fragment key={g.building}>
                  <tr className="bg-app/40">
                    <td colSpan={cols.length + 2} className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-ink/70 sticky left-0">
                      {g.building} <span className="font-normal text-muted normal-case tracking-normal">· {g.rows.length} unit{g.rows.length === 1 ? '' : 's'}</span>
                    </td>
                  </tr>
                  {g.rows.map(l => {
                    const focus = focusId && l.id === focusId
                    return (
                      <tr key={l.id} ref={focus ? focusRef : undefined} className={'border-b border-line/60 ' + (focus ? 'bg-amber-50 ring-1 ring-inset ring-amber-300' : '')}>
                        <td className="px-3 py-1.5 whitespace-nowrap sticky left-0 bg-white z-10">
                          <Link href={'/listings/' + l.id} className="font-semibold text-ink hover:underline">{l.name}</Link>
                        </td>
                        {cols.map(c => <td key={c.key} className="px-1.5 py-1.5 text-center"><CellPill cell={l.cells[c.key]} off={isOff(l.id, c.key)} onClick={() => onCell(l, c.key)} ariaLabel={l.name + ' on ' + c.label + ': ' + VERDICT_LABEL[l.cells[c.key].verdict]} /></td>)}
                        <td className="px-2 py-1.5 text-right tabular-nums text-muted">{l.bookings90d}</td>
                      </tr>
                    )
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-3 py-1.5 border-t border-line text-[11px] text-muted flex flex-wrap gap-x-3 gap-y-1">
          {VERDICT_ORDER.slice().reverse().map(v => <span key={v} className="inline-flex items-center gap-1"><span className={'inline-flex items-center justify-center rounded border px-1 text-[9.5px] font-semibold ' + PILL[v]}>{SHORT[v]}</span> {VERDICT_LABEL[v]}</span>)}
          <span className="inline-flex items-center gap-1"><span className={'inline-flex items-center justify-center rounded border px-1 text-[9.5px] font-semibold ' + OFF_PILL}>Off</span> Off on purpose</span>
        </div>
      </div>

      {data.inactive.length ? (
        <section>
          <button onClick={() => setShowInactive(!showInactive)} className="text-[11px] font-bold uppercase tracking-wider text-muted px-1 inline-flex items-center gap-1 hover:text-ink">
            Inactive units <span className="tabular-nums">{data.inactive.length}</span> <ChevronDown size={13} className={showInactive ? 'rotate-180 transition' : 'transition'} />
          </button>
          {showInactive ? (
            <div className="mt-1.5 rounded-2xl border border-line bg-white shadow-soft overflow-x-auto">
              <table className="min-w-full text-[12.5px]">
                <tbody>
                  {data.inactive.map(l => (
                    <tr key={l.id} className="border-b border-line/60">
                      <td className="px-3 py-1.5 whitespace-nowrap"><span className="font-semibold">{l.name}</span> <span className="text-muted">· {l.building} · {l.status}</span></td>
                      {cols.map(c => <td key={c.key} className="px-1.5 py-1.5 text-center"><CellPill cell={l.cells[c.key]} off={isOff(l.id, c.key)} onClick={() => onCell(l, c.key)} ariaLabel={l.name + ' on ' + c.label + ': ' + VERDICT_LABEL[l.cells[c.key].verdict]} /></td>)}
                      <td className="px-2 py-1.5 text-right tabular-nums text-muted">{l.bookings90d}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  )
}
