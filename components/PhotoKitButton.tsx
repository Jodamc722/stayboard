'use client'
// PHOTO KIT (admins): download this listing's own photos as a zip, in a chosen order, with a light
// exposure/warmth edit. Photos are never mirrored. Server: app/api/listings/[id]/photo-kit.
import { useState } from 'react'
import { Download } from 'lucide-react'

export function PhotoKitButton({ listingId, count }: { listingId: string; count: number }) {
  const [open, setOpen] = useState(false)
  const [order, setOrder] = useState('')
  const [edit, setEdit] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const go = async () => {
    setBusy(true); setMsg('Building the zip, about a minute…')
    try {
      const r = await fetch(href, { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.url) { setMsg(j.error || 'Could not build the kit.'); return }
      setMsg(`${j.count} photos${j.skipped ? `, ${j.skipped} could not be fetched` : ''}. Downloading…`)
      window.location.href = j.url
    } catch { setMsg('Could not build the kit.') } finally { setBusy(false) }
  }
  if (!count) return null
  const href = `/api/listings/${encodeURIComponent(listingId)}/photo-kit?order=${encodeURIComponent(order)}${edit ? '' : '&edit=0'}`
  return (
    <span className="relative">
      <button type="button" onClick={() => setOpen(o => !o)}
        className="text-[11.5px] font-semibold rounded-lg border border-line bg-white text-muted px-2.5 py-1.5 hover:text-ink hover:bg-app inline-flex items-center gap-1">
        <Download size={11} /> Photo kit
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-72 rounded-xl border border-line bg-white p-3 shadow-lg text-[12.5px]">
          <div className="font-semibold text-ink">Photo kit · {count} photos</div>
          <label className="block mt-2 text-muted">Order (photo numbers, e.g. 3,1,2; the rest follow)</label>
          <input value={order} onChange={e => setOrder(e.target.value.replace(/[^0-9, ]/g, '').slice(0, 400))}
            className="mt-1 w-full rounded-lg border border-line px-2 py-1" placeholder="Leave empty for the Guesty order" />
          <label className="mt-2 flex items-center gap-2 text-muted"><input type="checkbox" checked={edit} onChange={e => setEdit(e.target.checked)} /> Light edit (exposure + warmth)</label>
          <button type="button" onClick={go} disabled={busy} className="mt-3 inline-flex items-center gap-1 rounded-lg bg-brand-700 text-white px-3 py-1.5 font-semibold disabled:opacity-60"><Download size={12} /> {busy ? 'Building…' : 'Download zip'}</button>
          {msg && <div className="mt-2 text-[11.5px] text-ink">{msg}</div>}
          <div className="mt-2 text-[11px] text-muted">Read-only on Guesty. Photos are never mirrored.</div>
        </div>
      )}
    </span>
  )
}
