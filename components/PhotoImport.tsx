'use client'
// NEW-UNIT PHOTO IMPORT, v1 (app/photos/import). Rules: lib/photo-import-rules.ts; server: app/api/photo-import.
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Check, X, Loader2, Images, Link2 } from 'lucide-react'

type Unit = { id: string; nickname: string; building: string }
type Info = { ok: boolean; error?: string; listing: { id: string; nickname: string; building: string; photos: number }; liveDate: string | null; channels: string[]; block: string; pricelabs?: { at: string; by: string } | null; checks: { key: string; label: string; ok: boolean; note?: string }[]; amenity: { from: string; photos: { url: string; caption: string }[] } }
const BTN = 'inline-flex items-center gap-1.5 rounded-lg px-3 min-h-[36px] text-[13px] font-semibold'

export function PhotoImport({ canPush }: { canPush: boolean }) {
  const [units, setUnits] = useState<Unit[]>([])
  const [q, setQ] = useState('')
  const [id, setId] = useState('')
  const [info, setInfo] = useState<Info | null>(null)
  const [link, setLink] = useState('')
  const [imgs, setImgs] = useState<string[]>([])
  const [off, setOff] = useState<Set<string>>(new Set())
  const [amOn, setAmOn] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState('')
  const [armed, setArmed] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => { fetch('/api/photo-import', { cache: 'no-store' }).then(r => r.json()).then(j => setUnits(j.units || [])).catch(() => null) }, [])
  useEffect(() => {
    setInfo(null); setMsg(''); setArmed(false)
    if (!id) return
    fetch('/api/photo-import?listingId=' + encodeURIComponent(id), { cache: 'no-store' }).then(r => r.json()).then((j: Info) => { setInfo(j); setAmOn(new Set((j.amenity?.photos || []).map(p => p.url))) }).catch(() => setMsg('Could not read that unit.'))
  }, [id])
  const shown = useMemo(() => units.filter(u => !q || (u.nickname + ' ' + u.building).toLowerCase().includes(q.toLowerCase())).slice(0, 40), [units, q])
  const pick = imgs.filter(u => !off.has(u))

  const fetchLink = async () => {
    setBusy('fetch'); setMsg('')
    try {
      const j = await fetch('/api/photo-import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'fetch', url: link }) }).then(r => r.json())
      if (!j.ok) setMsg(j.error || 'Could not read the link.'); else { setImgs(j.images || []); setOff(new Set()); if (j.note) setMsg(j.note) }
    } finally { setBusy('') }
  }
  const push = async () => {
    if (!info || !pick.length) return
    // NO BROWSER POP-UP (Jon, 2026-12-16): the confirm is two buttons on the page, so anyone (or an assistant driving the
    // page) can finish it. First press arms it; "Confirm push" sends.
    if (!armed) { setArmed(true); return }
    setArmed(false)
    setBusy('push'); setMsg('')
    try {
      const j = await fetch('/api/photo-import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'push', listingId: info.listing.id, own: pick, amenity: Array.from(amOn) }) }).then(r => r.json())
      setMsg(j.ok ? `Pushed ${j.count} photos (${j.own} of the unit, ${j.amenity} building amenity). Revenue has the optimize task.${j.failed?.length ? ' Skipped: ' + j.failed.join('; ') + '.' : ''}` : (j.error || 'Not pushed.'))
    } finally { setBusy('') }
  }
  const markPriceLabs = async (done: boolean) => {
    if (!info) return
    setBusy('pl'); setMsg('')
    try {
      const j = await fetch('/api/photo-import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'pricelabs', listingId: info.listing.id, done }) }).then(r => r.json())
      if (!j.ok) { setMsg(j.error || 'Not saved.'); return }
      const fresh: Info = await fetch('/api/photo-import?listingId=' + encodeURIComponent(info.listing.id), { cache: 'no-store' }).then(r => r.json())
      if (fresh?.ok) setInfo(fresh)
    } finally { setBusy('') }
  }
  const toggle = (set: Set<string>, setF: (s: Set<string>) => void, u: string) => { const n = new Set(set); n.has(u) ? n.delete(u) : n.add(u); setF(n) }

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-5 py-4 space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <h1 className="text-[18px] font-bold text-ink inline-flex items-center gap-2"><Images size={18} /> Import photos for a new unit</h1>
        <Link href="/photos" prefetch={false} className="ml-auto text-[12.5px] font-semibold text-brand-700 hover:underline">Photo library</Link>
      </div>
      <p className="text-[12.5px] text-muted">Only for units not live yet: no Airbnb, Booking.com, Vrbo or Expedia connected, and before the live date on the onboarding record. Building photos come from a sibling unit and never include interiors.</p>

      <section className="rounded-2xl border border-line bg-white p-3 space-y-2">
        <h2 className="text-[13px] font-bold text-ink">1. The unit</h2>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search new units" className="w-full sm:w-72 rounded-lg border border-line px-2.5 py-1.5 text-[13px]" />
        <div className="flex flex-wrap gap-1.5">
          {shown.map(u => <button key={u.id} onClick={() => setId(u.id)} aria-pressed={id === u.id} className={'rounded-full border px-2.5 py-1 text-[12px] ' + (id === u.id ? 'bg-ink text-white border-ink' : 'bg-white border-line text-ink hover:border-ink/40')}>{u.nickname}</button>)}
          {!shown.length && <span className="text-[12px] text-muted">No new units match.</span>}
        </div>
      </section>

      {info && info.ok && (
        <div className="grid gap-4 lg:grid-cols-[1fr_300px] items-start">
          <div className="space-y-4 min-w-0">
            <section className="rounded-2xl border border-line bg-white p-3 space-y-2">
              <h2 className="text-[13px] font-bold text-ink">2. The delivery link</h2>
              <div className="flex gap-2 flex-wrap">
                <div className="relative flex-1 min-w-[240px]"><Link2 size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" /><input value={link} onChange={e => setLink(e.target.value)} placeholder="https://… SwiftPix or Aryeo delivery page" className="w-full rounded-lg border border-line pl-7 pr-2 py-1.5 text-[13px]" /></div>
                <button onClick={fetchLink} disabled={!link || busy === 'fetch'} className={BTN + ' bg-ink text-white disabled:opacity-50'}>{busy === 'fetch' ? <Loader2 size={13} className="animate-spin" /> : null} Get photos</button>
              </div>
              {imgs.length > 0 && <>
                <div className="text-[12px] text-muted">{pick.length} of {imgs.length} picked. Tap a photo to leave it out.</div>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                  {imgs.map(u => <button key={u} onClick={() => toggle(off, setOff, u)} className={'relative aspect-[4/3] rounded-lg overflow-hidden border ' + (off.has(u) ? 'opacity-30 border-line' : 'border-brand-400')}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={u} alt="" loading="lazy" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                    {!off.has(u) && <span className="absolute top-1 right-1 rounded-full bg-ink text-white p-0.5"><Check size={11} /></span>}
                  </button>)}
                </div>
              </>}
            </section>

            <section className="rounded-2xl border border-line bg-white p-3 space-y-2">
              <h2 className="text-[13px] font-bold text-ink">3. Building amenity photos {info.amenity.from ? <span className="font-normal text-muted">from {info.amenity.from}</span> : null}</h2>
              {info.amenity.photos.length ? <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                {info.amenity.photos.map(p => <button key={p.url} onClick={() => toggle(amOn, setAmOn, p.url)} title={p.caption} className={'relative rounded-lg overflow-hidden border text-left ' + (amOn.has(p.url) ? 'border-brand-400' : 'opacity-30 border-line')}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={p.caption} loading="lazy" className="w-full aspect-[4/3] object-cover" />
                  <span className="block px-1.5 py-1 text-[11px] text-ink truncate">{p.caption}</span>
                </button>)}
              </div> : <p className="text-[12px] text-muted">No sibling unit in this building has captioned amenity photos.</p>}
            </section>

            <section className="rounded-2xl border border-line bg-white p-3 space-y-2">
              <h2 className="text-[13px] font-bold text-ink">4. Push to Guesty</h2>
              <p className="text-[12.5px] text-muted">This replaces the unit’s {info.listing.photos} current photos: the unit’s own first, then the amenity photos. Captions are written next by Revenue.</p>
              {info.block ? <p className="text-[12.5px] font-semibold text-rose-700">Can’t push: {info.block}.</p>
                : !canPush ? <p className="text-[12.5px] text-muted">Pushing needs edit on Listings or the Optimizer.</p>
                : armed
                  ? <span className="flex flex-wrap items-center gap-2"><span className="text-[12.5px] text-ink">Replace the photos on {info.listing.nickname} with {pick.length} unit photos and {amOn.size} building amenity photos?</span>
                      <button onClick={push} disabled={busy === 'push'} className={BTN + ' bg-ink text-white disabled:opacity-50'}>Confirm push</button>
                      <button onClick={() => setArmed(false)} className={BTN + ' border border-line bg-white text-ink'}>Cancel</button></span>
                  : <button onClick={push} disabled={!pick.length || busy === 'push'} className={BTN + ' bg-ink text-white disabled:opacity-50'}>{busy === 'push' ? <Loader2 size={13} className="animate-spin" /> : null} {busy === 'push' ? 'Pushing…' : `Push ${pick.length + amOn.size} photos`}</button>}
            </section>
          </div>

          <aside className="rounded-2xl border border-line bg-white p-3 space-y-2">
            <h2 className="text-[13px] font-bold text-ink">Launch checks</h2>
            <div className="text-[12px] text-muted">{info.listing.nickname}{info.liveDate ? ' · live ' + info.liveDate : ' · no live date'}</div>
            <ul className="space-y-1">
              {info.checks.map(c => <li key={c.key} className="flex items-start gap-2 text-[12.5px]">
                {c.ok ? <Check size={14} className="text-emerald-600 shrink-0 mt-0.5" /> : <X size={14} className="text-rose-600 shrink-0 mt-0.5" />}
                <span className={c.ok ? 'text-ink' : 'text-rose-800'}>{c.label}{c.note ? <span className="text-muted"> ({c.note})</span> : null}
                  {c.key === 'pricelabs' ? <button type="button" disabled={busy === 'pl'} onClick={() => markPriceLabs(!c.ok)} className="ml-2 text-[11.5px] font-semibold text-muted underline decoration-line underline-offset-2 hover:text-ink disabled:opacity-50">{c.ok ? 'Undo' : 'Mark done'}</button> : null}
                  {c.key === 'pricelabs' && c.ok && info.pricelabs ? <span className="text-muted"> · {info.pricelabs.by}, {info.pricelabs.at.slice(0, 10)}</span> : null}
                </span>
              </li>)}
            </ul>
            <p className="text-[11px] text-muted">Yes or no only. Codes and Wi-Fi values are never shown here.</p>
          </aside>
        </div>
      )}
      {msg && <p className="text-[12.5px] text-ink">{msg}</p>}
    </div>
  )
}
