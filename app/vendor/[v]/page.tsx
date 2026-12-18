'use client'
import { useEffect, useState, useRef, useCallback } from 'react'

type Row = { id?: string; unit: string; checkIn: string; checkOut: string; nights: number | null; bedrooms: number | null; doorCode: string | null; checkInTime: string | null; checkOutTime: string | null; guests: number | null; source: string | null; sameDayTurn: boolean; extended?: boolean; extendedTo?: string | null; cleanDay?: string | null; guestName: string | null; phone: string | null; confirmationCode: string | null; notes: string | null; resNotes?: string; customFields?: { label: string; value: string }[]; verified?: boolean; verifyToken?: string; verifiedAt?: string | null; idUrl?: string | null; selfieUrl?: string | null; signatureUrl?: string | null; emailedTo?: string[]; emailedCc?: string[]; emailError?: string | null }
type Data = { ok: boolean; label?: string; today?: string; start?: string; end?: string; unitCount?: number; verifyEnabled?: boolean; isAppUser?: boolean; bannerImage?: string | null; bannerOverride?: string | null; bannerOptions?: { name: string; url: string }[]; lastSync?: string | null; arrivals: Row[]; departures: Row[]; active: Row[]; upcoming: Row[]; past?: Row[]; needsVerify?: Row[]; error?: string }
type TabKey = 'needsVerify' | 'arrivals' | 'departures' | 'active' | 'upcoming' | 'past' | 'rules'

// 'rules' is intentionally NOT a day tab — it opens from the header (Rules button), gated to
// signed-in users or the rules password.
const TABS: { key: TabKey; label: string }[] = [
  { key: 'arrivals', label: 'Arrivals' },
  { key: 'departures', label: 'Departure cleans' },
  { key: 'active', label: 'Active reservations' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'past', label: 'Past' },
]
function fmtDate(iso: string) { if (!iso) return ''; const d = new Date(iso + 'T12:00:00'); return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) }
// 12-hour clock: "16:00" -> "4:00 PM" (times come from the API as 24h HH:MM)
function fmtTime(t: string | null | undefined) { if (!t) return ''; const m = /^(\d{1,2}):(\d{2})/.exec(String(t)); if (!m) return String(t); let h = parseInt(m[1], 10); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return h + ':' + m[2] + ' ' + ap }
function dateFor(r: Row, tab: TabKey) { return tab === 'departures' ? (r.cleanDay || r.checkOut) : tab === 'past' ? r.checkOut : r.checkIn }
function bedLabel(n: number | null) { if (n == null) return ''; return n === 0 ? 'Studio' : n + 'BR' }
function keyOf(r: Row, tab: TabKey) { return tab.charAt(0) + r.unit + '|' + dateFor(r, tab) }
function relDay(iso: string, today: string) { if (!today) return ''; if (iso === today) return 'Today'; const a = new Date(iso + 'T12:00:00'), b = new Date(today + 'T12:00:00'); const dd = Math.round((+a - +b) / 86400000); if (dd === 1) return 'Tomorrow'; return '' }

export default function VendorPage({ params }: { params: { v: string } }) {
  const [data, setData] = useState<Data | null>(null)
  const [tab, setTab] = useState<TabKey>('departures')
  const [err, setErr] = useState('')
  const [, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [expanded, setExpanded] = useState('')
  const [needsPw, setNeedsPw] = useState(false)
  const [pw, setPw] = useState('')
  const [pwErr, setPwErr] = useState('')
  const [pwBusy, setPwBusy] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [seen, setSeen] = useState<Set<string>>(new Set())
  const seenInit = useRef(false)
  const SEEN_KEY = 'board_seen_' + params.v
  const [noteText, setNoteText] = useState('')
  const [noteBy, setNoteBy] = useState('')
  const [noteBusy, setNoteBusy] = useState(false)
  const [noteMsg, setNoteMsg] = useState('')
  // Banner photo pick — saved on the server (app_settings) so it sticks for everyone on the link.
  const [pickerOpen, setPickerOpen] = useState(false)
  const [savingBanner, setSavingBanner] = useState(false)
  // Rules editor (Salato only) — the team edits the house & building rules shown on the verify link.
  const [rulesDraft, setRulesDraft] = useState<{ id?: string; title: string; body: string }[] | null>(null)
  const [rulesBusy, setRulesBusy] = useState(false)
  const [rulesMsg, setRulesMsg] = useState('')
  const [rulesLoaded, setRulesLoaded] = useState(false)
  // Non-signed-in viewers must enter the dedicated rules password to save edits (signed-in app
  // users don't need it — the board API tells us who's who via data.isAppUser).
  const [rulesPw, setRulesPw] = useState('')
  // Reopen a completed verification (done incorrectly). App users reopen directly; share-only
  // viewers must supply the admin password. reopenFor holds the row id whose confirm box is open.
  const [reopenFor, setReopenFor] = useState('')
  const [reopenPw, setReopenPw] = useState('')
  const [reopenBusy, setReopenBusy] = useState(false)
  const [reopenMsg, setReopenMsg] = useState('')
  useEffect(() => { try { const b = localStorage.getItem('board_note_by'); if (b) setNoteBy(b) } catch {} }, [])

  const load = useCallback(async () => {
    try {
      setErr('')
      const res = await fetch('/api/public/board?v=' + encodeURIComponent(params.v), { cache: 'no-store' })
      const j: Data = await res.json()
      if (res.status === 401 || (j as any).needsPassword) { setNeedsPw(true); if ((j as any).unset) setPwErr(String((j as any).error || '')); setLoading(false); return }
      if (!res.ok || j.ok === false) { setErr(j.error || 'Failed to load'); setLoading(false); return }
      setData(j)
      setLastUpdated(new Date())
      const ids: string[] = []
      for (const r of j.arrivals) ids.push(keyOf(r, 'arrivals'))
      for (const r of j.departures) ids.push(keyOf(r, 'departures'))
      for (const r of j.active) ids.push(keyOf(r, 'active'))
      for (const r of (j.upcoming || [])) ids.push(keyOf(r, 'upcoming'))
      if (!seenInit.current) { const st = new Set(ids); setSeen(st); seenInit.current = true; try { localStorage.setItem(SEEN_KEY, JSON.stringify(Array.from(st))) } catch {} }
    } catch (e: any) { setErr(String(e?.message || e)) } finally { setLoading(false) }
  }, [params.v])

  useEffect(() => { try { const raw = localStorage.getItem(SEEN_KEY); if (raw) { setSeen(new Set(JSON.parse(raw))); seenInit.current = true } } catch {} ; load() }, [load])
  useEffect(() => { const tm = setInterval(() => { if (document.visibilityState === 'visible') load() }, 30 * 60 * 1000); return () => clearInterval(tm) }, [load])
  // refresh the moment someone opens / returns to the link, not just on the 30-min tick
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onFocus)
    window.addEventListener('focus', onFocus)
    return () => { document.removeEventListener('visibilitychange', onFocus); window.removeEventListener('focus', onFocus) }
  }, [load])

  const resync = async () => {
    setSyncing(true); setSyncMsg('')
    try {
      const r = await fetch('/api/public/board-resync', { method: 'POST' })
      const j = await r.json()
      if (r.status === 429 && j.nextAt) {
        const mins = Math.max(1, Math.ceil((new Date(j.nextAt).getTime() - Date.now()) / 60000))
        setSyncMsg('Synced recently — you can sync again in ' + mins + ' min')
      } else if (!r.ok || !j.ok) { setSyncMsg(j.error || 'Sync failed') }
      else { setSyncMsg('Synced ' + (j.synced || 0) + ' reservations') }
    } catch (e: any) { setSyncMsg(String(e?.message || e)) }
    await load()
    setSyncing(false)
  }
  const doRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }
  const chooseBanner = async (url: string | null) => {
    setSavingBanner(true)
    try { await fetch('/api/public/banner-set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ surface: 'board:' + params.v.toLowerCase(), url: url || '' }) }) } catch {}
    await load()
    setSavingBanner(false); setPickerOpen(false)
  }
  const loadRules = useCallback(async () => {
    setRulesMsg('')
    try {
      const r = await fetch('/api/public/salato-rules', { cache: 'no-store' })
      const j = await r.json()
      if (r.ok && j.ok) { setRulesDraft((j.rules || []).map((x: any) => ({ id: x.id, title: x.title || '', body: x.body || '' }))); setRulesLoaded(true) }
      else setRulesMsg(j.error || 'Could not load rules')
    } catch (e: any) { setRulesMsg(String(e?.message || e)) }
  }, [])
  useEffect(() => { if (tab === 'rules' && !rulesLoaded) loadRules() }, [tab, rulesLoaded, loadRules])
  const setRule = (i: number, field: 'title' | 'body', v: string) => setRulesDraft(d => { const n = (d || []).slice(); const cur = Object.assign({}, n[i]); if (field === 'title') cur.title = v; else cur.body = v; n[i] = cur; return n })
  const addRule = () => setRulesDraft(d => (d || []).concat([{ title: '', body: '' }]))
  const delRule = (i: number) => setRulesDraft(d => (d || []).filter((_, ix) => ix !== i))
  const moveRule = (i: number, dir: number) => setRulesDraft(d => { const n = (d || []).slice(); const j = i + dir; if (j < 0 || j >= n.length) return n; const t = n[i]; n[i] = n[j]; n[j] = t; return n })
  const saveRules = async () => {
    setRulesBusy(true); setRulesMsg('')
    try {
      const payload: any = { rules: rulesDraft || [] }
      if (!data?.isAppUser) payload.password = rulesPw
      const r = await fetch('/api/public/salato-rules', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const j = await r.json()
      if (!r.ok || !j.ok) { setRulesMsg(j.error || 'Could not save'); setRulesBusy(false); return }
      setRulesDraft((j.rules || []).map((x: any) => ({ id: x.id, title: x.title || '', body: x.body || '' }))); setRulesMsg('Saved — applies to new verification links')
    } catch (e: any) { setRulesMsg(String(e?.message || e)) }
    setRulesBusy(false)
  }
  const reopen = async (token: string) => {
    setReopenBusy(true); setReopenMsg('')
    try {
      const payload: any = { token, action: 'reopen' }
      if (!data?.isAppUser) payload.password = reopenPw
      const r = await fetch('/api/public/salato-verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const j = await r.json()
      if (!r.ok || !j.ok) { setReopenMsg(j.error || 'Could not reopen'); setReopenBusy(false); return }
      setReopenFor(''); setReopenPw(''); await load()
    } catch (e: any) { setReopenMsg(String(e?.message || e)) }
    setReopenBusy(false)
  }
  const saveNote = async (rid: string) => {
    if (!noteText.trim()) return
    setNoteBusy(true); setNoteMsg('')
    try {
      const r = await fetch('/api/public/board-note', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reservationId: rid, note: noteText.trim(), by: noteBy.trim() }) })
      const j = await r.json()
      if (!r.ok || !j.ok) { setNoteMsg(j.error || 'Could not save'); setNoteBusy(false); return }
      setNoteText(''); setNoteMsg('Saved to Guesty'); try { localStorage.setItem('board_note_by', noteBy.trim()) } catch {}
      await load()
    } catch (e: any) { setNoteMsg(String(e?.message || e)) }
    setNoteBusy(false)
  }
  const submitPw = async (e: any) => {
    e.preventDefault()
    setPwBusy(true); setPwErr('')
    try {
      // This board's OWN passcode (2026-09-18): the row is share_links[params.v].
      const r = await fetch('/api/public/link-auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: params.v.toLowerCase(), password: pw }) })
      const jr = await r.json()
      if (!r.ok || !jr.ok) { setPwErr(jr.error || 'Wrong password'); setPwBusy(false); return }
      setNeedsPw(false); setPw(''); setLoading(true); await load()
    } catch (ex: any) { setPwErr(String(ex?.message || ex)) }
    setPwBusy(false)
  }

  if (needsPw) return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-neutral-100">
      <form onSubmit={submitPw} className="w-full max-w-sm bg-white border border-neutral-200 rounded-2xl shadow-lg overflow-hidden">
        <div className="bg-gradient-to-br from-neutral-900 to-neutral-800 px-6 pt-6 pb-7">
          <div className="text-[10px] uppercase tracking-[0.2em] text-amber-300 font-semibold">Stay Hospitality</div>
          <h1 className="text-2xl font-bold text-white mt-1">Vendor schedule</h1>
          <p className="text-xs text-neutral-400 mt-1">Passcode protected · Don’t have it? Ask Jon for this link’s passcode.</p>
        </div>
        <div className="p-6 space-y-3">
          <input type="password" value={pw} onChange={e => setPw(e.target.value)} autoFocus placeholder="Enter password" className="w-full text-sm border border-neutral-200 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-amber-400/50 focus:border-amber-400" />
          {pwErr && <div className="text-xs text-red-600">{pwErr}</div>}
          <button type="submit" disabled={pwBusy || !pw} className="w-full text-sm font-semibold px-3 py-2.5 rounded-lg bg-neutral-900 text-white hover:bg-neutral-800 disabled:opacity-40 transition-colors">{pwBusy ? 'Checking…' : 'View schedule'}</button>
        </div>
      </form>
    </div>
  )
  if (err) return <div className="min-h-screen flex items-center justify-center text-neutral-500 text-sm p-6 bg-neutral-100">{err}</div>
  if (!data) return <div className="min-h-screen flex items-center justify-center text-neutral-400 text-sm bg-neutral-100">Loading…</div>

  const effBanner = data.bannerImage || null
  const bannerOpts = data.bannerOptions || []
  const bannerOverride = data.bannerOverride || null
  const rows: Row[] = (data as any)[tab] || []
  const allIds: string[] = []
  for (const r of data.arrivals) allIds.push(keyOf(r, 'arrivals'))
  for (const r of data.departures) allIds.push(keyOf(r, 'departures'))
  for (const r of data.active) allIds.push(keyOf(r, 'active'))
  for (const r of (data.upcoming || [])) allIds.push(keyOf(r, 'upcoming'))
  const newCount = seenInit.current ? allIds.filter(id => !seen.has(id)).length : 0
  const markSeen = () => { const st = new Set(allIds); setSeen(st); try { localStorage.setItem(SEEN_KEY, JSON.stringify(Array.from(st))) } catch {} }
  const isNew = (r: Row) => seenInit.current && !seen.has(keyOf(r, tab))

  // group rows into days
  const dayKeys: string[] = []
  const byDay: Record<string, Row[]> = {}
  for (const r of rows) { const k = dateFor(r, tab); if (!byDay[k]) { byDay[k] = []; dayKeys.push(k) } byDay[k].push(r) }
  dayKeys.sort()
  if (tab === 'past') dayKeys.reverse() // most recent checkout first

  const exportCsv = () => {
    const head = [['Date', 'Unit', 'Guest', 'Bedrooms', 'Code', (tab === 'departures' || tab === 'past') ? 'Checkout' : 'Check-in', 'Same-day turn', 'Notes']]
    const body = rows.map(r => [dateFor(r, tab), r.unit, r.guestName || '', bedLabel(r.bedrooms), r.doorCode || '', fmtTime((tab === 'departures' || tab === 'past') ? r.checkOutTime : r.checkInTime), r.sameDayTurn ? 'YES' : '', r.extended ? 'EXTENDED - do not clean (now out ' + (r.extendedTo || '') + ')' : (r.resNotes || r.notes || '')])
    const csv = head.concat(body).map(line => line.map(x => /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = params.v + '-' + tab + '.csv'
    a.click()
  }

  return (
    // Vendors open this link on a phone and there is no app Shell around it, so the page pads for
    // the iPhone itself: px-safe for the landscape notch, and a bottom pad that clears the home
    // indicator (py-6 is 24px, the indicator is 34px, so the last card sat under it).
    <div className="min-h-screen bg-neutral-100 text-neutral-900 print:bg-white px-safe">
      <div className="max-w-2xl mx-auto px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <div className="relative rounded-2xl bg-neutral-900 shadow-lg overflow-hidden mb-4" style={{ printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' }}>
          {effBanner ? <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: 'url("' + effBanner + '")' }} aria-hidden="true" /> : null}
          <div className={'absolute inset-0 ' + (effBanner ? 'bg-gradient-to-br from-black/85 via-black/70 to-black/55' : 'bg-gradient-to-br from-neutral-900 via-neutral-900 to-neutral-800')} aria-hidden="true" />
          <div className="relative p-5">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <div className="flex items-center gap-2.5">
                  <span className="text-[10px] uppercase tracking-[0.2em] text-amber-300 font-semibold">Stay Hospitality</span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300 print:hidden"><span className="relative flex h-1.5 w-1.5"><span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span><span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400"></span></span>LIVE</span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-bold text-white mt-1.5 tracking-tight">{data.label}</h1>
                <p className="text-xs text-neutral-400 mt-1.5">This week · {data.unitCount} units · {data.today ? fmtDate(data.today) : ''} – {data.end ? fmtDate(data.end) : ''}{lastUpdated ? ' · updated ' + lastUpdated.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''}{data.lastSync ? ' · synced ' + new Date(data.lastSync).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''}</p>
              </div>
              {/* Seven header buttons on one non-wrapping line ran off the right of a 375px screen
                  and took Print and Rules with them. */}
              <div className="flex items-center gap-2 flex-wrap gap-y-2 print:hidden">
                {newCount > 0 && <button onClick={markSeen} className="text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-amber-400 text-neutral-900 hover:bg-amber-300 transition-colors">{newCount} new</button>}
                <button onClick={resync} disabled={syncing} className="text-xs font-medium px-3 py-1.5 rounded-lg border border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20 disabled:opacity-40 transition-colors">{syncing ? 'Syncing…' : 'Resync'}</button>
                <button onClick={doRefresh} disabled={refreshing} className="text-xs font-medium px-3 py-1.5 rounded-lg border border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20 disabled:opacity-40 transition-colors">{refreshing ? 'Refreshing…' : 'Refresh'}</button>
                <button onClick={exportCsv} className="text-xs font-medium px-3 py-1.5 rounded-lg border border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20 transition-colors">CSV</button>
                {bannerOpts.length > 0 && <button onClick={() => setPickerOpen(v => !v)} className={'text-xs font-medium px-3 py-1.5 rounded-lg border transition-colors ' + (pickerOpen ? 'border-amber-400 bg-amber-400/20 text-amber-200' : 'border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20')}>Photo</button>}
                <button onClick={() => window.print()} className="text-xs font-medium px-3 py-1.5 rounded-lg border border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20 transition-colors">Print</button>
                {data.verifyEnabled && <button onClick={() => setTab(tab === 'rules' ? 'departures' : 'rules')} className={'text-xs font-medium px-3 py-1.5 rounded-lg border transition-colors ' + (tab === 'rules' ? 'border-amber-400 bg-amber-400/20 text-amber-200' : 'border-white/15 bg-white/10 text-neutral-100 hover:bg-white/20')}>Rules</button>}
              </div>
            </div>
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
        {syncMsg && <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 mb-3 inline-block print:hidden">{syncMsg}</div>}

        {tab !== 'rules' && (
        <div className="flex gap-1 mb-4 bg-white border border-neutral-200 rounded-xl p-1 shadow-sm print:hidden overflow-x-auto">
          {(data.verifyEnabled ? [{ key: 'needsVerify' as TabKey, label: 'Needs verification' }].concat(TABS) : TABS).map(t => { const n = ((data as any)[t.key] || []).length; return (
            <button key={t.key} onClick={() => setTab(t.key)} className={'flex-1 whitespace-nowrap text-sm font-medium px-3 py-2 rounded-lg transition-colors ' + (tab === t.key ? 'bg-neutral-900 text-white' : 'text-neutral-500 hover:bg-neutral-100')}>{t.label}<span className={'ml-1.5 text-xs ' + (tab === t.key ? 'text-neutral-300' : 'text-neutral-400')}>{n}</span></button>
          )})}
        </div>
        )}

        {tab === 'rules' ? (
          <div className="space-y-3">
            <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
              <div className="text-sm font-bold">Edit house &amp; building rules</div>
              <p className="text-xs text-neutral-500 mt-1">Add, edit, reorder, or remove the rules guests initial on the Salato verification link. Changes apply to new verifications.</p>
              {data.isAppUser ? (
                <div className="text-[11px] text-emerald-700 mt-2 font-medium">Signed in — you can save changes.</div>
              ) : (
                <div className="mt-3">
                  <label className="block text-xs font-semibold text-neutral-500 mb-1">Rules password</label>
                  <input type="password" value={rulesPw} onChange={e => setRulesPw(e.target.value)} placeholder="Enter the rules password to save" className="w-full max-w-xs text-sm border border-neutral-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neutral-300" />
                  <div className="text-[11px] text-neutral-400 mt-1">Set by an admin in Users → Share links &amp; security. Signed-in Lighthouse users don&rsquo;t need it.</div>
                </div>
              )}
            </div>
            {rulesDraft === null ? <div className="text-neutral-400 text-sm py-8 text-center">Loading rules…{rulesMsg ? ' ' + rulesMsg : ''}</div> : (
              <div className="space-y-3">
                {rulesDraft.map((rd, i) => (
                  <div key={i} className="rounded-2xl border border-neutral-200 bg-white p-3 shadow-sm">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="shrink-0 h-6 w-6 rounded-full bg-neutral-900 text-white text-xs font-bold flex items-center justify-center">{i + 1}</span>
                      <input value={rd.title} onChange={e => setRule(i, 'title', e.target.value)} placeholder="Rule title" className="flex-1 min-w-0 text-sm font-semibold border border-neutral-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-neutral-300" />
                      <button onClick={() => moveRule(i, -1)} disabled={i === 0} title="Move up" className="shrink-0 h-8 w-8 rounded-lg border border-neutral-200 text-neutral-500 hover:bg-neutral-50 disabled:opacity-30">↑</button>
                      <button onClick={() => moveRule(i, 1)} disabled={i === rulesDraft.length - 1} title="Move down" className="shrink-0 h-8 w-8 rounded-lg border border-neutral-200 text-neutral-500 hover:bg-neutral-50 disabled:opacity-30">↓</button>
                      <button onClick={() => delRule(i)} title="Delete rule" className="shrink-0 h-8 w-8 rounded-lg border border-red-200 text-red-600 hover:bg-red-50">✕</button>
                    </div>
                    <textarea value={rd.body} onChange={e => setRule(i, 'body', e.target.value)} placeholder="The rule text the guest agrees to…" rows={3} className="w-full text-[13px] border border-neutral-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-neutral-300" />
                  </div>
                ))}
                <button onClick={addRule} className="w-full rounded-2xl border-2 border-dashed border-neutral-300 text-neutral-600 text-sm font-semibold py-3 hover:border-neutral-400 hover:bg-neutral-50 transition-colors">+ Add rule</button>
                {/* The save bar sat 12px off the bottom, which is under the iPhone home indicator —
                    "Save rules" was there but not tappable. */}
                <div className="sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center gap-2 bg-white/95 backdrop-blur rounded-2xl border border-neutral-200 p-3 shadow-lg">
                  <button onClick={saveRules} disabled={rulesBusy || (!data.isAppUser && rulesPw.trim().length < 4)} className="flex-1 rounded-xl bg-neutral-900 text-white text-sm font-semibold py-2.5 disabled:opacity-40 hover:bg-neutral-800 transition-colors">{rulesBusy ? 'Saving…' : 'Save rules'}</button>
                  <button onClick={loadRules} disabled={rulesBusy} className="rounded-xl border border-neutral-300 text-neutral-700 text-sm font-semibold px-4 py-2.5 disabled:opacity-40">Reload</button>
                </div>
                {rulesMsg && <div className="text-xs text-neutral-500 text-center">{rulesMsg}</div>}
              </div>
            )}
          </div>
        ) : (<>
        {rows.length === 0 && <div className="text-neutral-400 text-sm py-10 text-center">{tab === 'needsVerify' ? 'Everyone is verified.' : tab === 'upcoming' ? 'No upcoming reservations in the next 30 days.' : tab === 'past' ? 'No checkouts in the last 30 days.' : 'Nothing here this week.'}</div>}

        <div className="space-y-5">
          {dayKeys.map(day => (
            <div key={day} className="break-inside-avoid">
              <div className="flex items-baseline gap-2 mb-2 px-1">
                <h2 className="text-sm font-bold text-neutral-900">{fmtDate(day)}</h2>
                {relDay(day, data.today || '') && <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-neutral-900 text-white">{relDay(day, data.today || '')}</span>}
                <span className="text-xs text-neutral-400">{byDay[day].length} {tab === 'needsVerify' ? 'to verify' : tab === 'departures' ? 'cleans' : (tab === 'arrivals' || tab === 'upcoming') ? 'arrivals' : tab === 'past' ? 'departed' : 'staying'}</span>
              </div>
              <div className="space-y-2">
                {byDay[day].map((r, i) => {
                  const time = (tab === 'departures' || tab === 'past') ? r.checkOutTime : r.checkInTime
                  const id = keyOf(r, tab) + i
                  const open = expanded === id
                  return (
                    <div key={id} className={'rounded-2xl border bg-white shadow-sm break-inside-avoid ' + (isNew(r) ? 'border-amber-300 ring-1 ring-amber-200' : 'border-neutral-200')}>
                      <button onClick={() => { setExpanded(open ? '' : id); setNoteText(''); setNoteMsg('') }} className="w-full text-left px-4 py-3 flex items-center gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold truncate">{r.unit}</span>
                            {isNew(r) && <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500 text-white">New</span>}
                            {tab === 'departures' && r.sameDayTurn && <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 border border-rose-200">Same-day turn</span>}
                            {r.extended && <span title="Guest extended - this unit is still occupied. Do not clean." className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500 text-white">Extended {'\u00b7'} do not clean</span>}
                            {(r.resNotes || r.notes) && <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">Note</span>}
                            {data.verifyEnabled && (tab === 'needsVerify' || tab === 'arrivals' || tab === 'active' || tab === 'upcoming' || tab === 'departures' || tab === 'past') && (r.verified
                              ? <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200">Verified</span>
                              : ((tab === 'past' || tab === 'departures')
                                ? <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-500 border border-neutral-200">Not verified</span>
                                : <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">Needs verification</span>))}
                          </div>
                          <div className="text-xs text-neutral-500 truncate">{r.guestName || 'Guest'}{r.guests ? ' · ' + r.guests + ' guests' : ''}{bedLabel(r.bedrooms) ? ' · ' + bedLabel(r.bedrooms) : ''}{r.doorCode ? ' · code ' + r.doorCode : ''}{r.extended && r.extendedTo ? ' · now out ' + fmtDate(r.extendedTo) : ''}</div>
                        </div>
                        <div className="text-right shrink-0">
                          {time && <div className="text-sm font-medium text-emerald-700">{(tab === 'departures' || tab === 'past') ? 'out ' : 'in '}{fmtTime(time)}</div>}
                          {(tab === 'active' || tab === 'upcoming' || tab === 'needsVerify') && <div className="text-xs text-neutral-400">out {fmtDate(r.checkOut)}</div>}
                        </div>
                        <span className="text-neutral-300 text-xs">{open ? '▲' : '▼'}</span>
                      </button>
                      {open && (
                        <div className="px-4 pb-4 pt-1 border-t border-neutral-100 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                          <Field label="Guest" value={r.guestName || '—'} />
                          <Field label="Phone" value={r.phone || '—'} />
                          <Field label="Check-in" value={fmtDate(r.checkIn) + (r.checkInTime ? ' · ' + fmtTime(r.checkInTime) : '')} />
                          <Field label="Check-out" value={fmtDate(r.checkOut) + (r.checkOutTime ? ' · ' + fmtTime(r.checkOutTime) : '')} />
                          <Field label="Nights" value={r.nights != null ? String(r.nights) : '—'} />
                          <Field label="Guests" value={r.guests != null ? String(r.guests) : '—'} />
                          <Field label="Door code" value={r.doorCode || '—'} />
                          <Field label="Confirmation" value={r.confirmationCode || '—'} />
                          <Field label="Source" value={r.source || '—'} />
                          <Field label="Unit" value={bedLabel(r.bedrooms) || '—'} />
                          {r.customFields && r.customFields.length > 0 && (
                            <div className="col-span-2 mt-1">
                              <div className="text-xs uppercase tracking-wide text-neutral-400 mb-1">Details</div>
                              <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                                {r.customFields.map((c, ci) => <Field key={ci} label={c.label} value={c.value} />)}
                              </div>
                            </div>
                          )}
                          {data.verifyEnabled && (tab === 'needsVerify' || tab === 'arrivals' || tab === 'active' || tab === 'upcoming' || tab === 'departures' || tab === 'past') && r.id && (
                            <div className="col-span-2 mt-1 print:hidden">
                              <div className="text-xs uppercase tracking-wide text-neutral-400 mb-1">ID verification</div>
                              {r.verified ? (
                                <div>
                                  <div className="text-emerald-700 text-[13px] font-semibold mb-2">✓ Verified{r.verifiedAt ? ' · ' + fmtDate(String(r.verifiedAt).slice(0, 10)) : ''}</div>
                                  {data.isAppUser ? (
                                    /* Three ID photos across 375px is ~100px each — too small to
                                       check a licence against a face. Two up on a phone. */
                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                      {r.idUrl && <a href={r.idUrl} target="_blank" rel="noopener noreferrer"><div className="text-[10px] text-neutral-400 mb-0.5">ID</div><img src={r.idUrl} alt="ID" className="w-full rounded-lg border border-neutral-200" /></a>}
                                      {r.selfieUrl && <a href={r.selfieUrl} target="_blank" rel="noopener noreferrer"><div className="text-[10px] text-neutral-400 mb-0.5">Selfie</div><img src={r.selfieUrl} alt="Selfie" className="w-full rounded-lg border border-neutral-200" /></a>}
                                      {r.signatureUrl && <a href={r.signatureUrl} target="_blank" rel="noopener noreferrer"><div className="text-[10px] text-neutral-400 mb-0.5">Signature</div><img src={r.signatureUrl} alt="Signature" className="w-full rounded-lg border border-neutral-200 bg-white" /></a>}
                                    </div>
                                  ) : (
                                    <div className="text-neutral-400 text-[12px]">Sign in to Lighthouse to view the ID, selfie &amp; signature.</div>
                                  )}
                                  {data.isAppUser && (
                                    <div className="text-[11px] mt-2">
                                      {r.emailError
                                        ? <span className="text-red-600">Email not sent: {r.emailError}</span>
                                        : (r.emailedTo && r.emailedTo.length)
                                          ? <span className="text-neutral-500">Emailed {r.emailedTo.join(', ')}{r.emailedCc && r.emailedCc.length ? ' · cc ' + r.emailedCc.join(', ') : ''}</span>
                                          : <span className="text-neutral-400">No email sent (no recipient set, or notifications off).</span>}
                                    </div>
                                  )}
                                  <div className="mt-3">
                                    {reopenFor === (keyOf(r, tab) + i) ? (
                                      <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-2.5">
                                        <div className="text-[12px] text-neutral-700 mb-1.5">Reopen this verification so the guest can complete it again?</div>
                                        {!data.isAppUser && (
                                          <input type="password" value={reopenPw} onChange={e => setReopenPw(e.target.value)} placeholder="Admin password" className="w-full max-w-xs text-sm border border-neutral-200 rounded-lg px-2 py-1.5 mb-1.5 focus:outline-none focus:ring-2 focus:ring-neutral-300" />
                                        )}
                                        <div className="flex items-center gap-2">
                                          <button onClick={() => reopen(r.verifyToken || '')} disabled={reopenBusy || (!data.isAppUser && reopenPw.trim().length < 4)} className="text-sm font-semibold px-3 py-1.5 rounded-lg bg-red-600 text-white disabled:opacity-40 hover:bg-red-700 transition-colors">{reopenBusy ? 'Reopening…' : 'Confirm reopen'}</button>
                                          <button onClick={() => { setReopenFor(''); setReopenPw(''); setReopenMsg('') }} className="text-sm font-medium px-3 py-1.5 rounded-lg border border-neutral-300 text-neutral-700">Cancel</button>
                                          {reopenMsg && <span className="text-xs text-red-600">{reopenMsg}</span>}
                                        </div>
                                      </div>
                                    ) : (
                                      <button onClick={() => { setReopenFor(keyOf(r, tab) + i); setReopenPw(''); setReopenMsg('') }} className="text-[12px] font-medium text-neutral-500 hover:text-red-600 underline">Reopen verification</button>
                                    )}
                                  </div>
                                </div>
                              ) : (
                                /* Open after check-in and after checkout too (Jon, 2026-12-18): the desk
                                   follows up with a guest it could not verify on arrival night. */
                                <div>
                                  {tab === 'past' && <div className="text-neutral-400 text-[13px] mb-2">No verification on file for this stay.</div>}
                                  {r.verifyToken && <a href={'/salato/verify/' + r.verifyToken} target="_blank" rel="noopener noreferrer" className="inline-flex items-center px-3 py-2 rounded-lg text-sm font-semibold bg-neutral-900 text-white hover:bg-neutral-800 transition-colors">{tab === 'past' ? 'Verify now' : 'Start verification'}</a>}
                                </div>
                              )}
                            </div>
                          )}
                          <div className="col-span-2 mt-1">
                            <div className="text-xs uppercase tracking-wide text-neutral-400">Reservation notes</div>
                            {(r.resNotes || r.notes) ? <div className="text-neutral-900 whitespace-pre-wrap bg-neutral-50 rounded px-2 py-1 mt-0.5 text-[13px]">{r.resNotes || r.notes}</div> : <div className="text-neutral-400 text-[13px] mt-0.5">No notes yet.</div>}
                            {r.id && (
                              <div className="mt-2 print:hidden">
                                <textarea value={noteText} onChange={e => setNoteText(e.target.value)} placeholder="Add a note — saves to Guesty…" rows={2} className="w-full text-sm border border-neutral-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-neutral-300" />
                                <div className="flex items-center gap-2 mt-1 flex-wrap">
                                  <input value={noteBy} onChange={e => setNoteBy(e.target.value)} placeholder="Your name" className="text-sm border border-neutral-200 rounded-lg px-2 py-1.5 w-32" />
                                  <button onClick={() => saveNote(r.id as string)} disabled={noteBusy || !noteText.trim()} className="text-sm font-medium px-3 py-1.5 rounded-lg bg-neutral-900 text-white disabled:opacity-40">{noteBusy ? 'Saving…' : 'Add note'}</button>
                                  {noteMsg && <span className="text-xs text-neutral-500">{noteMsg}</span>}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
        </>)}
      </div>
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (<div><div className="text-xs uppercase tracking-wide text-neutral-400">{label}</div><div className="text-neutral-900 break-words">{value}</div></div>)
}
