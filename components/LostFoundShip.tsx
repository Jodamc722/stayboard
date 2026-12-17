'use client'
// LOST & FOUND — WHERE IT GOES AND WHAT IT COSTS.
//
// ShipToEditor (Jon, 2026-12-16: "Enhance the Lost and Found tab, have address connection, meaning as you type the
// address it populates, etc."): the ship-to in parts. As the street is typed, real addresses are suggested (the same
// lookup as the owner forms: /api/geo, OpenStreetMap's Photon + the US Census geocoder, free, no key, server-side);
// a pick fills street, city, state, ZIP and country. The guest's name comes from the attached stay, the booking's
// address (or hometown) from Guesty in one tap, "Check address" verifies a US address and fills its ZIP. State and
// ZIP are checked before it saves. It is still kept as one line (ship_to) — the guest message, the USPS ZIP hint and
// the Breezeway delivery task read it unchanged.
//
// ShipEstimate (Jon, 2026-12-16: "Can you help get estimated cost with 20% markup for our time."): the package the
// team picks and its weight, the destination ZIP → postage from the built-in table (lib/lost-found-ship, an estimate,
// said so on the page), plus the markup for our time (a setting, 20%), = the total to charge the guest. One tap puts
// the total in the shipping cost the guest is asked for.
import { useAccess } from '@/lib/useAccess'
import { useEffect, useMemo, useState } from 'react'
import { MapPin, Check, Calculator, Pencil, ExternalLink } from 'lucide-react'
import { AddressInput } from './AddressInput'
import { EMPTY_ADDR, applyPick, checkShipAddr, formatShipTo, fromGuestyGuest, isUS, parseShipTo, stateCode, type ShipAddr } from '@/lib/ship-address'
import { DEFAULT_MARKUP_PCT, PACKAGES, estimateShipping, zipFromShipTo, type PackageKey } from '@/lib/lost-found-ship'

type ShipItem = {
  id: string; market?: string | null; category: string; reservation_id: string | null; guest_name: string | null; ship_to?: string | null
  shipping_paid: boolean; shipping_cost: number | null; sent_at?: string | null; status: string
  ship_estimate?: { pkg?: string; lbs?: number; total?: number; markupPct?: number; at?: string } | null
}
type Run = (body: any) => Promise<void>

// The page's own look (app/lost-found/page.tsx): 16px inputs on a phone, 36px buttons.
const inp = 'text-[16px] sm:text-[12.5px] border border-line rounded-lg px-2.5 py-2 sm:py-1.5 bg-white w-full focus:outline-none focus:ring-2 focus:ring-brand-200'
const btn = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] text-[12.5px] font-semibold rounded-lg px-3 py-1.5 border border-line bg-white text-ink hover:bg-slate-50 disabled:opacity-50'
const btnP = 'inline-flex items-center justify-center gap-1.5 min-h-[36px] text-[12.5px] font-semibold rounded-lg px-3 py-1.5 bg-brand-700 text-white hover:bg-brand-800 disabled:opacity-50'
const lab = 'text-[13px] font-semibold text-slate-600'
const fmt$ = (n: number) => '$' + n.toFixed(2)

export function ShipToEditor({ i, run, busy }: { i: ShipItem; run: Run; busy: boolean }) {
  const acc = useAccess()
  const [editing, setEditing] = useState(false)
  const [a, setA] = useState<ShipAddr>(EMPTY_ADDR)
  const [pin, setPin] = useState<{ lat?: number; lng?: number }>({})
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad' | 'muted'; text: string } | null>(null)
  const [working, setWorking] = useState<'' | 'booking' | 'check' | 'save'>('')
  const open = () => {
    const p = parseShipTo(i.ship_to || '')
    setA({ ...p, name: p.name || i.guest_name || '' }); setPin({}); setMsg(null); setEditing(true)
  }
  const set = (k: keyof ShipAddr, v: string) => { setA(x => ({ ...x, [k]: v })); if (k !== 'name' && k !== 'unit') setPin({}) }
  const us = isUS(a.country)
  const check = useMemo(() => checkShipAddr(a), [a])

  const fromBooking = async () => {
    if (!i.reservation_id) return
    setWorking('booking'); setMsg(null)
    try {
      const j = await fetch('/api/lost-found?guestaddr=' + encodeURIComponent(i.id), { cache: 'no-store' }).then(r => r.json())
      const g = j?.addr ? (j.addr as ShipAddr) : null
      if (!g) { setMsg({ tone: 'muted', text: 'The booking has no address for this guest — ask them for it.' }); return }
      setA(x => ({ ...x, name: x.name || g.name, street: g.street || x.street, unit: g.unit || x.unit, city: g.city || x.city, state: g.state || x.state, zip: g.zip || x.zip, country: g.country })); setPin({})
      setMsg({ tone: 'muted', text: g.street ? 'Filled from the booking — check it with the guest.' : 'The booking only has the guest’s hometown (' + [g.city, g.state || g.country].filter(Boolean).join(', ') + ') — add the street.' })
    } catch { setMsg({ tone: 'bad', text: 'Could not read the booking — try again.' }) } finally { setWorking('') }
  }
  const verify = async () => {
    setWorking('check'); setMsg(null)
    try {
      const line = formatShipTo({ ...a, name: '', unit: '' })
      const j = await fetch('/api/geo?verify=' + encodeURIComponent(line)).then(r => r.json())
      if (j?.hit?.parts) { setA(x => applyPick(x, x.street, j.hit.parts)); setPin({ lat: j.hit.lat, lng: j.hit.lng }); setMsg({ tone: 'ok', text: 'Found: ' + j.hit.label }) }
      else setMsg({ tone: 'bad', text: 'That address was not found. Check the street number, city and ZIP — you can still save it.' })
    } catch { setMsg({ tone: 'bad', text: 'Could not check it right now — you can still save it.' }) } finally { setWorking('') }
  }
  const save = async () => {
    if (check.problems.length) return
    if (check.warnings.length && !confirm(check.warnings.join('\n') + '\n\nSave anyway?')) return
    setWorking('save')
    try { await run({ shipTo: formatShipTo({ ...a, state: us ? (stateCode(a.state) || a.state) : a.state }) }); setEditing(false) } finally { setWorking('') }
  }

  if (!editing) {
    // The address is for the guest team (guest messages view or Lost & Found full); others see "(address on file)".
    const canEditAddr = acc.atLeast('messages', 'view') || acc.atLeast('lost-found', 'full')
    return (
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <span className={lab}>Ship to</span>
          <div className={'py-1 text-[12.5px] break-words ' + (i.ship_to ? 'text-ink' : 'text-muted')}>{i.ship_to || 'No address yet'}</div>
        </div>
        {canEditAddr && <button type="button" disabled={busy} onClick={open} className={(i.ship_to ? btn : btnP) + ' shrink-0'}>{i.ship_to ? <><Pencil size={13} /> Edit</> : <><MapPin size={13} /> Add address</>}</button>}
      </div>
    )
  }
  return (
    <div className="rounded-lg border border-line bg-app/60 p-2 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <span className={lab}>Ship to</span>
        {i.reservation_id && <button type="button" disabled={!!working} onClick={fromBooking} className={btn + ' ml-auto'}>{working === 'booking' ? 'Reading…' : 'Use the booking’s address'}</button>}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-6 gap-1.5">
        <label className="block sm:col-span-6"><span className={lab}>Name on the parcel</span><input value={a.name} onChange={e => set('name', e.target.value)} placeholder="Guest name" autoComplete="off" className={inp} /></label>
        <div className="block sm:col-span-4"><span className={lab}>Street — start typing, pick the address</span>
          <AddressInput value={a.street} lat={pin.lat} lng={pin.lng} world showMap={false} showCheck={false} inputClassName={inp} placeholder="12 Elm St" ariaLabel="Street address"
            onChange={p => {
              if (p.parts) { setA(x => applyPick(x, x.street, p.parts!)); setPin({ lat: p.lat, lng: p.lng }); setMsg(null); return }
              // A whole address pasted into the street box ("12 Elm St, Austin, TX 78701") is split into the boxes.
              if ((p.address.match(/,/g) || []).length >= 2) { const q = parseShipTo(p.address); if (q.city && q.street) { setA(x => ({ ...q, name: x.name || q.name })); setPin({}); return } }
              set('street', p.address)
            }} />
        </div>
        <label className="block sm:col-span-2"><span className={lab}>Apt / suite</span><input value={a.unit} onChange={e => set('unit', e.target.value)} placeholder="4B" autoComplete="off" className={inp} /></label>
        <label className="block sm:col-span-3"><span className={lab}>City</span><input value={a.city} onChange={e => set('city', e.target.value)} autoComplete="off" className={inp} /></label>
        <label className="block sm:col-span-1"><span className={lab}>{us ? 'State' : 'Region'}</span><input value={a.state} onChange={e => set('state', e.target.value)} onBlur={() => { if (us && stateCode(a.state)) set('state', stateCode(a.state)) }} placeholder={us ? 'FL' : ''} maxLength={40} autoComplete="off" autoCapitalize="characters" className={inp} /></label>
        <label className="block sm:col-span-2"><span className={lab}>{us ? 'ZIP' : 'Postal code'}</span><input value={a.zip} onChange={e => set('zip', e.target.value)} inputMode={us ? 'numeric' : 'text'} placeholder={us ? '33132' : ''} maxLength={12} autoComplete="off" className={inp} /></label>
        <label className="block sm:col-span-6"><span className={lab}>Country</span><input value={a.country} onChange={e => set('country', e.target.value)} placeholder="United States" autoComplete="off" className={inp} /></label>
      </div>
      {msg && <div className={'text-[12px] ' + (msg.tone === 'ok' ? 'text-emerald-700' : msg.tone === 'bad' ? 'text-amber-800' : 'text-muted')}>{msg.text}</div>}
      {check.problems.length > 0 && (a.street || a.city || a.zip) && <ul className="text-[12px] text-rose-700 list-disc pl-4">{check.problems.map(p => <li key={p}>{p}</li>)}</ul>}
      {check.problems.length === 0 && check.warnings.length > 0 && <ul className="text-[12px] text-amber-800 list-disc pl-4">{check.warnings.map(p => <li key={p}>{p}</li>)}</ul>}
      <div className="flex flex-wrap gap-1.5">
        <button type="button" disabled={!!working || busy || check.problems.length > 0} onClick={save} className={btnP}><Check size={13} /> {working === 'save' ? 'Saving…' : 'Save address'}</button>
        {us && a.street.trim() && (a.city.trim() || a.zip.trim()) && <button type="button" disabled={!!working} onClick={verify} className={btn}>{working === 'check' ? 'Checking…' : 'Check address'}</button>}
        <button type="button" disabled={working === 'save'} onClick={() => setEditing(false)} className={btn}>Cancel</button>
      </div>
    </div>
  )
}

// The markup setting (and whether live carrier quotes are on, and where parcels ship from), read once per page load.
type ShipCfg = { markupPct: number; live: boolean; from: Record<string, any> | null }
let _cfg: Promise<ShipCfg> | null = null
function shipCfg(): Promise<ShipCfg> {
  if (!_cfg) _cfg = fetch('/api/lost-found?shipcfg=1', { cache: 'no-store' }).then(r => r.json()).then(j => ({ markupPct: Number(j?.markupPct ?? DEFAULT_MARKUP_PCT), live: !!j?.live, from: j?.from || null })).catch(() => ({ markupPct: DEFAULT_MARKUP_PCT, live: false, from: null }))
  return _cfg
}
type Live = { provider: string; service: string; days: number | null; postage: number; markupPct: number; markup: number; total: number; others: { provider: string; service: string; amount: number; days: number | null }[] }
const daysTxt = (d: number | null) => d ? ' · ' + d + (d === 1 ? ' day' : ' days') : ''
const pkgFor = (category: string): PackageKey => /jewelry|keys_cards|documents/.test(category) ? 'envelope' : /clothing/.test(category) ? 'medium' : 'small'

export function ShipEstimate({ i, run, busy, canSetMarkup }: { i: ShipItem; run: Run; busy: boolean; canSetMarkup: boolean }) {
  const saved = i.ship_estimate || null
  const [pkg, setPkg] = useState<PackageKey>(((saved?.pkg && PACKAGES.some(p => p.key === saved.pkg)) ? saved.pkg : pkgFor(i.category)) as PackageKey)
  const [lbs, setLbs] = useState<string>(saved?.lbs ? String(saved.lbs) : String((PACKAGES.find(p => p.key === pkg) || PACKAGES[1]).lbs))
  const [markup, setMarkup] = useState<number>(saved?.markupPct ?? DEFAULT_MARKUP_PCT)
  const [editMk, setEditMk] = useState(false)
  const [mkDraft, setMkDraft] = useState('')
  const [err, setErr] = useState('')
  const [cfg, setCfg] = useState<ShipCfg | null>(null)
  const [live, setLive] = useState<Live | null>(null)
  const [liveMsg, setLiveMsg] = useState('')
  const [quoting, setQuoting] = useState(false)
  const [editFrom, setEditFrom] = useState(false)
  const [fromDraft, setFromDraft] = useState('')
  useEffect(() => { let off = false; shipCfg().then(c => { if (!off) { setMarkup(c.markupPct); setCfg(c) } }); return () => { off = true } }, [])
  useEffect(() => { setLive(null); setLiveMsg('') }, [pkg, lbs, i.ship_to])
  const market = String(i.market || 'Miami')
  const from = cfg?.from ? (cfg.from[market] || cfg.from.Miami) : null
  const getQuote = async () => {
    setQuoting(true); setLiveMsg(''); setLive(null)
    try {
      const j = await fetch('/api/lost-found?quote=' + encodeURIComponent(i.id) + '&pkg=' + pkg + '&lbs=' + encodeURIComponent(lbs), { cache: 'no-store' }).then(r => r.json())
      if (j?.quote) setLive(j.quote as Live); else setLiveMsg(j?.reason || j?.error || 'No quote came back.')
    } catch { setLiveMsg('Could not reach the carrier service — try again.') } finally { setQuoting(false) }
  }
  const saveFrom = async () => {
    const a = parseShipTo(fromDraft)
    const j = await fetch('/api/lost-found', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: { market, ...a, name: 'Stay Hospitality' } }) }).then(r => r.json()).catch(() => null)
    if (!j?.ok) { setErr(j?.error || 'Could not save the address.'); return }
    const c = { ...(cfg as ShipCfg), from: j.from }; _cfg = Promise.resolve(c); setCfg(c); setEditFrom(false); setLive(null)
  }
  const [keyDraft, setKeyDraft] = useState('')
  const [keyOpen, setKeyOpen] = useState(false)
  const saveKey = async () => {
    const j = await fetch('/api/lost-found', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shippoKey: keyDraft }) }).then(r => r.json()).catch(() => null)
    setKeyDraft('')
    if (!j?.ok) { setErr(j?.error || 'Could not save the key.'); return }
    const c = { ...(cfg as ShipCfg), live: true }; _cfg = Promise.resolve(c); setCfg(c); setKeyOpen(false); setErr('')
  }
  const fromLine = from ? [from.street, from.city, [from.state, from.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') : ''
  const country = parseShipTo(i.ship_to || '').country
  const zip = zipFromShipTo(i.ship_to)
  const est = estimateShipping({ zip, country, pkg, lbs: Number(lbs) || null, markupPct: markup })
  const locked = i.shipping_paid || !!i.sent_at || i.status === 'shipping'
  const pickPkg = (k: PackageKey) => { setPkg(k); setLbs(String((PACKAGES.find(p => p.key === k) || PACKAGES[1]).lbs)) }
  const save = (useAsCost: boolean) => { setErr(''); void run({ shipEstimate: { pkg, lbs: Number(lbs) || null, country, useAsCost } }) }
  const saveMarkup = async () => {
    const n = Number(mkDraft)
    if (!Number.isFinite(n) || n < 0 || n > 200) { setErr('The markup should be a percent between 0 and 200.'); return }
    const j = await fetch('/api/lost-found', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ markupPct: n }) }).then(r => r.json()).catch(() => null)
    if (!j?.ok) { setErr(j?.error || 'Could not save the markup.'); return }
    const c = { ...(cfg || { live: false, from: null }), markupPct: Number(j.markupPct) } as ShipCfg; _cfg = Promise.resolve(c); setCfg(c); setMarkup(Number(j.markupPct)); setEditMk(false); setErr('')
  }

  return (
    <div className="rounded-lg border border-line bg-white px-2.5 py-2 space-y-1.5">
      <div className={lab + ' flex items-center gap-1'}><Calculator size={11} /> {cfg?.live ? 'Cost to ship it back' : 'Estimated cost to ship it back'}</div>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Package">
        {PACKAGES.map(p => <button key={p.key} type="button" role="radio" aria-checked={pkg === p.key} title={p.hint} disabled={locked} onClick={() => pickPkg(p.key)} className={'min-h-[36px] px-2.5 rounded-lg border text-[12px] font-semibold ' + (pkg === p.key ? 'bg-ink text-white border-ink' : 'bg-white border-line text-muted hover:text-ink')}>{p.label}</button>)}
      </div>
      <div className="flex items-end gap-2 flex-wrap">
        <label className="block w-28"><span className={lab}>Weight (lb)</span><input value={lbs} disabled={locked} onChange={e => setLbs(e.target.value.replace(/[^0-9.]/g, ''))} inputMode="decimal" className={inp} /></label>
        <div className="text-[11.5px] text-muted pb-2">{(PACKAGES.find(p => p.key === pkg) || PACKAGES[1]).hint}</div>
      </div>
      {cfg?.live && (
        <div className="space-y-1.5">
          <div className="text-[11.5px] text-muted">Ships from {fromLine || 'the ' + market + ' hub'} ({market} hub){canSetMarkup && !editFrom && <button type="button" onClick={() => { setFromDraft(fromLine); setEditFrom(true) }} className="ml-1 underline hover:text-ink">change</button>}</div>
          {editFrom && <div className="flex items-center gap-1.5 flex-wrap text-[12.5px]"><input value={fromDraft} onChange={e => setFromDraft(e.target.value)} placeholder="Street, City, FL 33139" className={inp + ' flex-1 min-w-[14rem]'} aria-label="Ship-from address" /><button type="button" onClick={saveFrom} className={btnP}>Save</button><button type="button" onClick={() => setEditFrom(false)} className={btn}>Cancel</button></div>}
          {!locked && <button type="button" disabled={quoting || !i.ship_to} onClick={getQuote} className={btnP}>{quoting ? 'Asking the carriers…' : live ? 'Quote again' : 'Get the carrier price'}</button>}
          {!i.ship_to && <div className="text-[12px] text-muted">Add the ship-to address first.</div>}
          {liveMsg && <div className="text-[12px] text-muted">{liveMsg}</div>}
          {live && (
            <div className="text-[12.5px] space-y-0.5">
              <div className="flex justify-between gap-2"><span>{live.provider} {live.service}<span className="text-muted">{daysTxt(live.days)} · cheapest quote</span></span><b>{fmt$(live.postage)}</b></div>
              <div className="flex justify-between gap-2"><span>Markup for our time ({live.markupPct}%)</span><b>{fmt$(live.markup)}</b></div>
              <div className="flex justify-between gap-2 border-t border-line pt-1"><span className="font-semibold">Total to charge the guest</span><b className="text-[14px]">{fmt$(live.total)}</b></div>
              {live.others.length > 0 && <div className="text-[11.5px] text-muted">Also: {live.others.map(o => o.provider + ' ' + o.service + ' ' + fmt$(o.amount) + daysTxt(o.days)).join(' · ')}</div>}
              {!locked && <div className="flex flex-wrap gap-1.5 pt-1"><button type="button" disabled={busy} onClick={() => save(true)} className={btnP}><Check size={13} /> Use {fmt$(live.total)} as the shipping cost</button></div>}
              <div className="text-[11px] text-muted">A live carrier price (USPS, UPS, FedEx). Saving asks the carriers again, so the saved price is the current one.</div>
            </div>
          )}
        </div>
      )}
      {!cfg?.live && (est.ok ? (
        <div className="text-[12.5px] space-y-0.5">
          <div className="flex justify-between gap-2"><span>Shipping estimate <span className="text-muted">· zone {est.zone}, ~{est.miles} mi to {est.zip}{est.billable > est.lbs ? ' · billed as ' + est.billable + ' lb for its size' : ''}</span></span><b>{fmt$(est.postage)}</b></div>
          <div className="flex justify-between gap-2"><span>Markup for our time ({est.markupPct}%)
            {canSetMarkup && !editMk && <button type="button" onClick={() => { setMkDraft(String(est.markupPct)); setEditMk(true) }} className="ml-1 underline text-muted hover:text-ink">change</button>}</span><b>{fmt$(est.markup)}</b></div>
          <div className="flex justify-between gap-2 border-t border-line pt-1"><span className="font-semibold">Total to charge the guest</span><b className="text-[14px]">{fmt$(est.total)}</b></div>
        </div>
      ) : <div className="text-[12px] text-muted">{est.reason}</div>)}
      {editMk && <div className="flex items-center gap-1.5 flex-wrap text-[12.5px]">Markup for every item <input value={mkDraft} onChange={e => setMkDraft(e.target.value)} inputMode="decimal" className={inp + ' w-20'} aria-label="Markup percent" /> % <button type="button" onClick={saveMarkup} className={btnP}>Save</button><button type="button" onClick={() => setEditMk(false)} className={btn}>Cancel</button></div>}
      {!cfg?.live && <div className="text-[11px] text-muted">An estimate from a built-in table (USPS Ground Advantage retail, from South Florida) — not a carrier quote. <a href="https://postcalc.usps.com/" target="_blank" rel="noreferrer" className="underline inline-flex items-center gap-0.5">Exact price on USPS <ExternalLink size={9} /></a>
        {canSetMarkup && cfg && !keyOpen && <> · <button type="button" onClick={() => setKeyOpen(true)} className="underline hover:text-ink">Turn on live carrier prices</button></>}</div>}
      {canSetMarkup && cfg && !cfg.live && keyOpen && (
        <div className="flex items-center gap-1.5 flex-wrap text-[12.5px]">
          <input type="password" autoComplete="off" value={keyDraft} onChange={e => setKeyDraft(e.target.value)} placeholder="Shippo live token (shippo_live_…)" className={inp + ' flex-1 min-w-[14rem]'} aria-label="Shippo live API token" />
          <button type="button" disabled={!keyDraft.trim()} onClick={saveKey} className={btnP}>Save</button><button type="button" onClick={() => { setKeyOpen(false); setKeyDraft('') }} className={btn}>Cancel</button>
          <div className="basis-full text-[11px] text-muted">Paste it here only. It is saved on the server and never shown again; don't send it in Slack or email.</div>
        </div>
      )}
      {err && <div role="alert" className="text-[12px] text-amber-800">{err}</div>}
      {!cfg?.live && est.ok && !locked && (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" disabled={busy} onClick={() => save(true)} className={btnP}><Check size={13} /> Use {fmt$(est.total)} as the shipping cost</button>
          <button type="button" disabled={busy} onClick={() => save(false)} className={btn}>Save estimate</button>
        </div>
      )}
      {saved?.total != null && saved.at && <div className="text-[11px] text-muted">Last saved estimate {fmt$(Number(saved.total))}{i.shipping_cost != null && Number(i.shipping_cost) === Number(saved.total) ? ' — this is the shipping cost' : ''}</div>}
    </div>
  )
}
