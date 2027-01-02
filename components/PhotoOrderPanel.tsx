'use client'
// PHOTO ORDER, BY NUMBER (Jon, 2026-10-30: "a more simple reorder process for photos at the property
// level … once it's organized … just pick a number: 1 is the hero photo, 2 is the second … once we
// select it, it moves it to the correct spot … across the entire photo catalog").
//
// The live photos in their live order. Every photo carries a number; pick a different number and
// the photo moves there, everything between shifting by one. 1–5 are marked — 1 is the cover (hero),
// 2–5 the rest of the first five a guest sees. Nothing goes to Guesty until "Save order".
//
// Per photo, two tools (Jon, same day): FLIP turns the photo left-to-right ("mirror"), and OPTIONS
// makes several enhanced versions to choose from. Either becomes the photo's new image on save.
import { useMemo, useState } from 'react'
import { Check, Crown, FlipHorizontal2, Loader2, RotateCcw, Save, Sparkles, Trash2, Undo2, X, SlidersHorizontal, Wand2, MousePointerClick, GripVertical } from 'lucide-react'
import { ListingPhotoEditor } from '@/components/ListingPhotoEditor'
import { PRO_TOOLS, PRO_PRICE_EST, type ProTool } from '@/lib/photo-pro'

type Pic = { _id?: string; thumbnail?: string; original?: string; large?: string; caption?: string }
type Variant = { preset: string; name: string; url: string; why?: string }

const OPTION_PRESETS = ['auto', 'natural', 'bright', 'warm', 'crisp']
const FLAG_BELOW = 60
const ghost = 'inline-flex items-center gap-1 rounded-md border border-line bg-white px-1.5 py-0.5 text-[11px] font-semibold text-ink hover:border-ink/40 disabled:opacity-40'

export function PhotoOrderPanel({ listingId, pictures, quality = {} }: {
  listingId: string; pictures: Pic[]
  /** The photo analyst's 0–100 quality per photo id (raw._photoIndex). Below FLAG_BELOW the photo is flagged for Pro. */
  quality?: Record<string, number>
}) {
  const pics = useMemo(() => pictures.map((p, i) => {
    // Guesty's picture objects carry the _id the order is saved by; a bare URL string (the summary
    // column) is a last resort and keeps its position key.
    const o: any = typeof p === 'string' ? (() => { const t = String(p); if (/^https?:/.test(t)) return { original: t }; try { return JSON.parse(t) } catch { return {} } })() : (p || {})
    return { id: String(o._id || 'idx-' + i), url: String(o.thumbnail || o.large || o.original || ''), caption: String(o.caption || '') }
  }).filter(p => p.url), [pictures])
  const start = useMemo(() => pics.map(p => p.id), [pics])
  const byId = useMemo(() => new Map(pics.map(p => [p.id, p])), [pics])
  const [order, setOrder] = useState<string[]>(start)
  const [swap, setSwap] = useState<Record<string, { url: string; label: string }>>({})   // new image per photo
  const [options, setOptions] = useState<Record<string, Variant[]>>({})
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(true)
  // DELETE (Jon, 2026-10-30: "make the delete button visible and easy"). One red button on every photo
  // marks it for deletion; it greys out with Undo until Save. On save the originals are backed up to
  // Stay storage first, then the photos leave the listing.
  const [del, setDel] = useState<Set<string>>(new Set())
  const toggleDel = (id: string) => setDel(d => { const n = new Set(d); n.has(id) ? n.delete(id) : n.add(id); return n })
  const [asking, setAsking] = useState('')   // photo id awaiting the are-you-sure step
  // EDIT FROM THE PHOTO (Jon, 2026-10-31): tap a photo → the editor (looks, fine-tune, caption, place,
  // replace, delete). Its changes stage here and go out with "Save".
  const [editing, setEditing] = useState<string | null>(null)
  const [caps, setCaps] = useState<Record<string, string>>({})
  const capChanged = Object.entries(caps).filter(([id, c]) => (byId.get(id)?.caption || '') !== c)
  const changed = order.join() !== start.join() || Object.keys(swap).length > 0 || del.size > 0 || capChanged.length > 0

  const moveTo = (id: string, pos: number) => setOrder(o => { const n = o.filter(x => x !== id); n.splice(Math.max(0, Math.min(n.length, pos - 1)), 0, id); return n })

  // PICK THE FIRST FIVE BY TAPPING (Jon, 2026-12-18: "find an easier way to do this select 5"). Choosing the first
  // five used to mean opening a position menu on each photo and picking 1, then 2, then 3, each move shifting the
  // others. Now: press "Pick first five", tap five photos in the order guests should see them, press "Use these".
  // The picks become 1 to 5 in tap order and every other photo keeps its place relative to the rest. Like every
  // other change here, nothing goes to Guesty until Save.
  const [picking, setPicking] = useState(false)
  const [picks, setPicks] = useState<string[]>([])
  const tapPick = (id: string) => setPicks(p => p.includes(id) ? p.filter(x => x !== id) : p.length >= 5 ? p : [...p, id])
  const usePicks = () => {
    if (picks.length) setOrder(o => [...picks, ...o.filter(x => !picks.includes(x))])
    setPicking(false); setPicks([])
  }
  // DRAG TO REORDER (same ask): drop a photo on another and it takes that photo's place; drop it on a first-five
  // slot and it takes that slot.
  const [dragId, setDragId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)
  const dropOn = (targetId: string) => {
    if (dragId && dragId !== targetId) { const to = order.indexOf(targetId); if (to >= 0) moveTo(dragId, to + 1) }
    setDragId(null); setOverId(null)
  }

  // PRO ENHANCE (Jon, 2026-12-18: "a much more powerful enhance model on flagged photos, especially the first 5").
  // An AI image model, one photo per call (app/api/photo-enhance/ai), about a quarter a photo. The bulk button runs
  // the plain Pro enhance on the first five plus every photo the analyst flagged as weak; the per-photo menu has the
  // other tools. Results stage on the card like any other version.
  const flagged = (id: string) => typeof quality[id] === 'number' && quality[id] < FLAG_BELOW
  const [proMenu, setProMenu] = useState<string | null>(null)
  const runPro = async (id: string, tool: ProTool): Promise<boolean> => {
    const r = await fetch('/api/photo-enhance/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listingId, photoId: id, tool }) })
    const j = await r.json().catch(() => null)
    if (!r.ok || !j?.ok) throw new Error((j && j.error) || 'The AI photo service did not answer. Try again.')
    setSwap(s => ({ ...s, [id]: { url: j.url, label: j.honest ? j.label : 'AI edit: ' + j.label } }))
    return true
  }
  const proOne = async (id: string, tool: ProTool) => {
    setProMenu(null); setBusy(id + ':pro'); setErr(''); setMsg('')
    try { await runPro(id, tool); setMsg('Pro version ready on the card. It goes live when you save.') } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy('')
  }
  const proTargets = () => {
    const live = order.filter(id => !del.has(id) && !id.startsWith('idx-'))
    return live.filter((id, i) => i < 5 || flagged(id))
  }
  const proAll = async () => {
    const ids = proTargets()
    if (!ids.length) return
    if (!window.confirm(`Run Pro enhance on ${ids.length} photo${ids.length === 1 ? '' : 's'} (the first five${ids.length > 5 ? ' and the flagged ones' : ''})? About $${(ids.length * PRO_PRICE_EST).toFixed(2)}. Results stage on the cards; nothing goes live until Save.`)) return
    setBusy('pro'); setErr(''); setMsg('')
    let done = 0
    const bad: string[] = []
    for (let i = 0; i < ids.length; i += 2) {
      setBulkNote('Pro enhance ' + Math.min(i + 2, ids.length) + ' of ' + ids.length + '… (about 30 seconds a photo)')
      const got = await Promise.all(ids.slice(i, i + 2).map(id => runPro(id, 'enhance').catch(e => { bad.push(id); setErr(String(e?.message || e)); return false })))
      done += got.filter(Boolean).length
    }
    setFailed(f => ({ ...f, img: bad }))
    setMsg(done + ' Pro version' + (done === 1 ? '' : 's') + ' ready' + (bad.length ? ' · ' + bad.length + ' did not come back (marked below)' : '') + '. Check them, then Save.')
    setBulkNote(''); setBusy('')
  }

  const call = async (body: any) => {
    const r = await fetch('/api/photo-enhance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listingId, ...body }) })
    const j = await r.json().catch(() => null)
    if (!r.ok || !j || j.error) throw new Error((j && j.error) || 'The photo service did not answer — try again.')
    return j
  }
  const flip = async (id: string) => {
    setBusy(id + ':flip'); setErr(''); setMsg('')
    try {
      const j = await call({ photoIds: [id], flip: true })
      const u = j.photos?.[0]?.flippedUrl
      if (!u) throw new Error((j.errors && j.errors[0]?.error) || 'Could not flip that photo.')
      setSwap(s => ({ ...s, [id]: { url: u, label: 'Flipped' } }))
      setMsg('Flipped — it goes live when you save the order.')
    } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy('')
  }
  const makeOptions = async (id: string) => {
    setBusy(id + ':opt'); setErr(''); setMsg('')
    try {
      const j = await call({ photoIds: [id], variants: OPTION_PRESETS, strength })
      const v: Variant[] = j.photos?.[0]?.variants || []
      if (!v.length) throw new Error((j.errors && j.errors[0]?.error) || 'Could not make options for that photo.')
      setOptions(o => ({ ...o, [id]: v }))
    } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy('')
  }
  // ALL PHOTOS AT ONCE (Jon, 2026-11-05: "a mirror images button that flips all images, and enhance
  // actually enhances all images … a combo option … with redo caption as a bulk change"). Tick any
  // mix, press Apply: every photo is flipped and/or enhanced (none skipped as "already good") and/or
  // re-captioned. Results stage on the cards like a single edit; Save sends them all.
  const [bulk, setBulk] = useState({ mirror: false, enhance: true, captions: false })
  const [bulkNote, setBulkNote] = useState('')
  // STRENGTH (2026-11-09): how far Enhance moves each photo from the original — Subtle, Standard or a
  // little more. The server keeps every look inside the same honesty caps whatever is picked.
  const [strength, setStrength] = useState(1)
  // WHAT DID NOT WORK, BY PHOTO (2026-11-09): a failed photo used to be a number in a sentence. Now the
  // ids are kept, the cards are marked, and "Retry" runs just those.
  const [failed, setFailed] = useState<{ img: string[]; cap: string[] }>({ img: [], cap: [] })
  const applyAll = async (retry?: { img: string[]; cap: string[] }) => {
    const all = order.filter(id => !del.has(id) && !id.startsWith('idx-'))
    const imgIds = retry ? retry.img.filter(id => all.indexOf(id) >= 0) : (bulk.mirror || bulk.enhance) ? all : []
    const capIds = retry ? retry.cap.filter(id => all.indexOf(id) >= 0) : bulk.captions ? all : []
    if (!imgIds.length && !capIds.length) return
    setBusy('bulk'); setErr(''); setMsg('')
    const doMirror = bulk.mirror, doEnhance = bulk.enhance || !bulk.mirror
    let done = 0, capsDone = 0
    const badImg: string[] = [], badCap: string[] = []
    try {
      if (imgIds.length) {
        const size = doMirror ? 6 : 8
        const label = doMirror && doEnhance ? 'Flipped + enhanced' : doMirror ? 'Flipped' : 'Enhanced'
        for (let i = 0; i < imgIds.length; i += size) {
          setBulkNote('Photos ' + Math.min(i + size, imgIds.length) + ' of ' + imgIds.length + '…')
          const chunk = imgIds.slice(i, i + size)
          // The basic Enhance is always the rebuilt Auto (lib/photo-auto), whatever preset the analyst stored.
          const body: any = { photoIds: chunk, force: true, strength, ...(doEnhance ? { preset: 'auto' } : {}) }
          if (doMirror) { body.flip = true; if (doEnhance) body.flipEnhance = true }
          const j = await call(body).catch(() => null)
          if (!j) { badImg.push(...chunk); continue }
          const add: Record<string, { url: string; label: string }> = {}
          for (const p of (j.photos || []) as any[]) { const u = p.flippedUrl || p.enhancedUrl; if (u) { add[String(p._id)] = { url: u, label }; done++ } }
          for (const id of chunk) if (!add[id]) badImg.push(id)
          setSwap(s => ({ ...s, ...add }))
        }
      }
      if (capIds.length) {
        for (let i = 0; i < capIds.length; i += 3) {
          setBulkNote('Captions ' + Math.min(i + 3, capIds.length) + ' of ' + capIds.length + '…')
          const got = await Promise.all(capIds.slice(i, i + 3).map(id => fetch('/api/photo-caption', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listingId, photoId: id }) })
            .then(r => r.json()).then(d => [id, d && d.caption ? String(d.caption) : ''] as [string, string]).catch(() => [id, ''] as [string, string])))
          const add: Record<string, string> = {}
          for (const g of got) { if (g[1]) { add[g[0]] = g[1]; capsDone++ } else badCap.push(g[0]) }
          setCaps(c => ({ ...c, ...add }))
        }
      }
      const bad = badImg.length + badCap.length
      setMsg([imgIds.length ? done + ' photo' + (done === 1 ? '' : 's') + ' ' + (doMirror && doEnhance ? 'flipped + enhanced' : doMirror ? 'flipped' : 'enhanced') : '', capIds.length ? capsDone + ' new caption' + (capsDone === 1 ? '' : 's') : ''].filter(Boolean).join(' · ') + (bad ? ' · ' + bad + ' could not be done — they are marked below; press Retry' : '') + ' — check them below, then Save.')
    } catch (e: any) { setErr(String(e?.message || e)) }
    setFailed({ img: badImg, cap: badCap })
    setBulkNote(''); setBusy('')
  }
  const failedCount = failed.img.length + failed.cap.length
  const save = async () => {
    if (del.size && !window.confirm(`Delete ${del.size} photo${del.size === 1 ? '' : 's'} from this listing on every channel? The originals are backed up to Stay storage first.`)) return
    setBusy('save'); setErr(''); setMsg('')
    try {
      if (del.size) await call({ mirrorOnly: true, photoIds: Array.from(del) })
      const urls: Record<string, string> = {}
      for (const [id, s] of Object.entries(swap)) urls[id] = s.url
      const r = await fetch('/api/photo-order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listingId, order: order.filter(id => !del.has(id)), ...(del.size ? { remove: Array.from(del) } : {}), ...(Object.keys(urls).length ? { urls } : {}), ...(capChanged.length ? { captions: Object.fromEntries(capChanged) } : {}) }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j?.error) throw new Error(j?.error || 'Guesty would not take the order.')
      setMsg('Saved to Guesty — the channels pick it up on their next sync. Refreshing…'); setSwap({}); setTimeout(() => { try { window.location.reload() } catch { /* fine */ } }, 1500)
    } catch (e: any) { setErr(String(e?.message || e)) }
    setBusy('')
  }

  if (!pics.length) return null
  const N = order.length
  return (
    <section className="rounded-2xl border border-line bg-white">
      <div className="px-4 py-3 flex items-center gap-2 flex-wrap">
        <span className="text-[14px] font-bold text-ink">Photo order</span>
        <span className="text-[12px] text-muted">Tap a photo to edit it. Drag it to move it.</span>
        <a href="#ai-photo-tools" onClick={e => { e.preventDefault(); document.getElementById('ai-photo-tools')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }} className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand-700 hover:text-brand-800"><Wand2 size={12} /> AI: best first 5 &amp; captions</a>
        <span className="ml-auto flex items-center gap-2">
          {del.size > 0 && <span className="text-[12px] font-semibold text-rose-700">{del.size} to delete</span>}
          {changed && <button onClick={() => { setOrder(start); setSwap({}); setDel(new Set()); setCaps({}); setFailed({ img: [], cap: [] }) }} className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-ink"><RotateCcw size={12} /> Reset</button>}
          <button onClick={save} disabled={!changed || busy === 'save'} className="inline-flex items-center gap-1.5 rounded-lg bg-ink text-white px-3 py-1.5 text-[12.5px] font-bold disabled:opacity-40">
            {busy === 'save' ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} {del.size ? 'Save & delete' : 'Save order'}
          </button>
          <button onClick={() => setOpen(o => !o)} className="text-[12px] font-semibold text-muted hover:text-ink">{open ? 'Hide' : 'Show'}</button>
        </span>
      </div>
      <div className="mx-4 mb-2 rounded-lg border border-line bg-app px-3 py-2 flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-bold uppercase tracking-wider text-muted">All photos</span>
        {([['mirror', 'Mirror', FlipHorizontal2], ['enhance', 'Enhance', Sparkles], ['captions', 'Redo captions', Wand2]] as const).map(([k, l, I]) => (
          <button key={k} onClick={() => setBulk(b => ({ ...b, [k]: !b[k] }))} disabled={busy === 'bulk'}
            className={'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[12px] font-semibold ' + (bulk[k] ? 'bg-ink text-white border-ink' : 'bg-white text-ink border-line hover:border-ink/40')}>
            {bulk[k] ? <Check size={12} /> : <I size={12} />} {l}
          </button>
        ))}
        {(bulk.enhance || bulk.mirror) && (
          <label className="inline-flex items-center gap-1 text-[11.5px] text-muted" title="How far Enhance moves each photo from the original. Every setting stays a correction — light, colour and sharpness only.">
            Strength
            <select value={strength} onChange={e => setStrength(Number(e.target.value))} disabled={busy === 'bulk'} className="rounded-md border border-line bg-white px-1 py-1 text-[12px] font-semibold text-ink">
              <option value={0.6}>Subtle</option>
              <option value={1}>Standard</option>
              <option value={1.3}>Stronger</option>
            </select>
          </label>
        )}
        <button onClick={() => applyAll()} disabled={!!busy || !(bulk.mirror || bulk.enhance || bulk.captions)} className="inline-flex items-center gap-1.5 rounded-md bg-brand-600 text-white px-2.5 py-1 text-[12px] font-bold disabled:opacity-40">
          {busy === 'bulk' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} Apply to all {order.filter(id => !del.has(id)).length}
        </button>
        {failedCount > 0 && busy !== 'bulk' && (
          <button onClick={() => applyAll(failed)} disabled={!!busy} className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 text-amber-800 px-2.5 py-1 text-[12px] font-bold disabled:opacity-40" title="Run only the photos that did not come back">
            <RotateCcw size={12} /> Retry {failedCount} that failed
          </button>
        )}
        <span className="text-[11.5px] text-muted">{bulkNote || 'Free. Any mix in one pass. Staged on the cards; nothing goes live until Save.'}</span>
      </div>
      <div className="mx-4 mb-2 rounded-lg border border-violet-200 bg-violet-50/50 px-3 py-2 flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-bold uppercase tracking-wider text-violet-800">Pro</span>
        <span className="text-[12px] text-ink">AI retouch for the photos that matter most: the first five and {proTargets().length > 5 ? `${proTargets().length - 5} flagged as weak` : 'any flagged as weak'}.</span>
        <button onClick={proAll} disabled={!!busy || !proTargets().length} className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 text-white px-2.5 py-1 text-[12px] font-bold disabled:opacity-40">
          {busy === 'pro' ? <Loader2 size={12} className="animate-spin" /> : <Wand2 size={12} />} Pro enhance {proTargets().length}
        </button>
        <span className="text-[11.5px] text-muted">about ${(proTargets().length * PRO_PRICE_EST).toFixed(2)} · more tools on each photo</span>
      </div>
      {(err || msg) && <div className={'mx-4 mb-2 rounded-lg px-3 py-1.5 text-[12.5px] ' + (err ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-800 border border-emerald-200')}>{err || msg}</div>}
      {open && (() => {
        // The five slots: the live first five, or, while picking, the picks so far.
        const shown = picking ? picks : order.filter(id => !del.has(id)).slice(0, 5)
        return (
          <div className="mx-4 mb-3 rounded-xl border border-amber-200 bg-amber-50/40 p-3">
            <div className="flex items-center gap-2 flex-wrap mb-2">
              <span className="text-[13px] font-bold text-ink">First five</span>
              <span className="text-[12px] text-muted">{picking ? `Tap photos below in the order guests should see them (${picks.length} of 5).` : 'What guests see first. 1 is the cover. Drag a photo onto a slot, or pick all five at once.'}</span>
              <span className="ml-auto flex items-center gap-2">
                {picking ? (
                  <>
                    {picks.length > 0 && <button onClick={() => setPicks([])} className="text-[12px] text-muted hover:text-ink">Clear</button>}
                    <button onClick={() => { setPicking(false); setPicks([]) }} className="text-[12px] font-semibold text-muted hover:text-ink">Cancel</button>
                    <button onClick={usePicks} disabled={!picks.length} className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 text-white px-3 py-1.5 text-[12.5px] font-bold disabled:opacity-40">
                      <Check size={13} /> Use {picks.length === 5 ? 'these five' : picks.length ? `these ${picks.length}` : 'these'}
                    </button>
                  </>
                ) : (
                  <button onClick={() => { setPicking(true); setPicks([]) }} disabled={!!busy} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white text-amber-800 px-3 py-1.5 text-[12.5px] font-bold hover:bg-amber-50 disabled:opacity-40">
                    <MousePointerClick size={13} /> Pick first five
                  </button>
                )}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-2">
              {[0, 1, 2, 3, 4].map(k => {
                const id = shown[k], p = id ? byId.get(id) : null, sw = id ? swap[id] : null
                return (
                  <div key={k} onDragOver={e => { if (dragId && !picking) { e.preventDefault(); setOverId('slot' + k) } }} onDragLeave={() => setOverId(null)}
                    onDrop={e => { e.preventDefault(); if (dragId && !picking) { moveTo(dragId, k + 1); setDragId(null); setOverId(null) } }}
                    className={'relative rounded-lg overflow-hidden border-2 aspect-[4/3] bg-white ' + (overId === 'slot' + k ? 'border-brand-500' : p ? (k === 0 ? 'border-amber-400' : 'border-amber-300') : 'border-dashed border-amber-300')}>
                    {p ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={sw ? sw.url : p.url} alt={p.caption || ''} className="w-full h-full object-cover" />
                        {picking && <button onClick={() => tapPick(id)} title="Take this one out" className="absolute top-1 right-1 grid place-items-center w-5 h-5 rounded bg-black/50 text-white"><X size={11} /></button>}
                      </>
                    ) : (
                      <span className="absolute inset-0 grid place-items-center text-[11px] text-amber-700/70">{picking ? 'Tap a photo' : 'Empty'}</span>
                    )}
                    <span className="absolute top-1 left-1 text-[11px] font-bold px-1.5 py-0.5 rounded bg-amber-500 text-white">{k === 0 ? <span className="inline-flex items-center gap-0.5"><Crown size={10} /> Cover</span> : k + 1}</span>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })()}
      {open && (
        <div className="px-4 pb-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {order.map((id, i) => {
            const p = byId.get(id); if (!p) return null
            const pos = i + 1, top = pos <= 5, sw = swap[id], opts = options[id]
            const pickNo = picking ? picks.indexOf(id) + 1 : 0
            return (
              <div key={id}
                draggable={!picking && !del.has(id)}
                onDragStart={e => { setDragId(id); try { e.dataTransfer.effectAllowed = 'move' } catch { /* old browser */ } }}
                onDragEnd={() => { setDragId(null); setOverId(null) }}
                onDragOver={e => { if (dragId && dragId !== id) { e.preventDefault(); setOverId(id) } }}
                onDrop={e => { e.preventDefault(); dropOn(id) }}
                className={'rounded-xl overflow-hidden border transition-shadow ' + (overId === id ? 'ring-2 ring-brand-500 border-brand-500 ' : '') + (dragId === id ? 'opacity-50 ' : '') + (pickNo ? 'border-amber-500 ring-2 ring-amber-300' : del.has(id) ? 'border-rose-300 bg-rose-50' : pos === 1 ? 'border-amber-400 ring-2 ring-amber-200' : top ? 'border-amber-300' : 'border-line')}>
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={sw ? sw.url : p.url} alt={p.caption || ''} draggable={false}
                    onClick={() => (picking ? (del.has(id) ? null : tapPick(id)) : setEditing(id))}
                    title={picking ? (pickNo ? 'Tap again to take it out' : 'Tap to add to the first five') : 'Edit this photo · drag to move it'}
                    className={'w-full aspect-[4/3] object-cover hover:opacity-90 ' + (picking ? 'cursor-pointer' : 'cursor-grab') + (del.has(id) ? ' opacity-30 grayscale' : '')} loading="lazy" />
                  {picking && !del.has(id) && (
                    <span className={'absolute inset-0 pointer-events-none grid place-items-center ' + (pickNo ? 'bg-amber-500/25' : '')}>
                      {pickNo ? <span className="grid place-items-center w-10 h-10 rounded-full bg-amber-500 text-white text-[18px] font-black shadow">{pickNo}</span> : null}
                    </span>
                  )}
                  {!picking && flagged(id) && !del.has(id) && <span className="absolute bottom-1.5 left-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-600 text-white" title={`The photo analyst scored this ${quality[id]}/100`}>Weak · {quality[id]}</span>}
                  {!picking && !sw && <GripVertical size={14} className="absolute top-1.5 right-1.5 text-white/80 drop-shadow pointer-events-none" />}
                  {del.has(id) ? (
                    <button onClick={() => toggleDel(id)} title="Keep this photo"
                      className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded-md bg-white/90 border border-line px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                      <Undo2 size={11} /> Undo
                    </button>
                  ) : asking === id ? (
                    <div className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded-md bg-white/95 border border-line px-1.5 py-1 text-[11px] shadow">
                      <span className="font-semibold text-rose-700">Are you sure?</span>
                      <button onClick={() => { toggleDel(id); setAsking('') }} className="rounded px-1.5 py-0.5 bg-rose-600 text-white font-semibold">Yes</button>
                      <button onClick={() => setAsking('')} className="rounded px-1.5 py-0.5 border border-line text-ink">No</button>
                    </div>
                  ) : (
                    <button onClick={() => setAsking(id)} title="Delete photo" aria-label="Delete photo"
                      className="absolute bottom-1.5 right-1.5 grid place-items-center w-6 h-6 rounded-md bg-black/40 text-white/90 hover:bg-black/60">
                      <Trash2 size={12} />
                    </button>
                  )}
                  {del.has(id) && <span className="absolute inset-0 grid place-items-center text-[12px] font-bold text-rose-700 pointer-events-none">Will be deleted</span>}
                  <span className={'absolute top-1.5 left-1.5 text-[11px] font-bold px-1.5 py-0.5 rounded ' + (top ? 'bg-amber-500 text-white' : 'bg-black/60 text-white')}>{pos === 1 ? <span className="inline-flex items-center gap-0.5"><Crown size={10} /> 1 · cover</span> : pos}</span>
                  {sw && <span className={'absolute top-1.5 right-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded text-white ' + (sw.label.startsWith('AI edit') ? 'bg-amber-600' : 'bg-emerald-600')} title={sw.label.startsWith('AI edit') ? 'This version changes what is in the photo. Check it matches the home before saving.' : undefined}>{sw.label}</span>}
                  {!sw && (failed.img.indexOf(id) >= 0 || failed.cap.indexOf(id) >= 0) && <span className="absolute top-1.5 right-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500 text-white" title="This photo did not come back from the last run — press Retry above">Not done</span>}
                </div>
                <div className="p-1.5 space-y-1">
                  <label className="flex items-center gap-1.5 text-[11.5px]">
                    <span className="text-muted">Position</span>
                    <select value={pos} onChange={e => moveTo(id, Number(e.target.value))} className="flex-1 min-w-0 rounded-md border border-line bg-white px-1 py-0.5 text-[12px] font-semibold">
                      {Array.from({ length: N }, (_, k) => k + 1).map(n => <option key={n} value={n}>{n === 1 ? '1 — Cover' : n <= 5 ? n + ' — first five' : String(n)}</option>)}
                    </select>
                  </label>
                  <div className="flex items-center gap-1 flex-wrap">
                    <button onClick={() => setEditing(id)} className={ghost + ' border-ink/30'} title="Looks, fine-tune, caption, place"><SlidersHorizontal size={11} /> Edit</button>
                    <button onClick={() => flip(id)} disabled={!!busy} className={ghost} title="Mirror the photo left-to-right">{busy === id + ':flip' ? <Loader2 size={11} className="animate-spin" /> : <FlipHorizontal2 size={11} />} Flip</button>
                    <button onClick={() => makeOptions(id)} disabled={!!busy} className={ghost} title="Make several enhanced versions to choose from (free)">{busy === id + ':opt' ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />} Enhance options</button>
                    <span className="relative">
                      <button onClick={() => setProMenu(m => (m === id ? null : id))} disabled={!!busy} className={ghost + ' border-violet-300 text-violet-800'} title="AI retouch tools (about $0.25 each)">
                        {busy === id + ':pro' ? <Loader2 size={11} className="animate-spin" /> : <Wand2 size={11} />} Pro
                      </button>
                      {proMenu === id && (
                        <span className="absolute left-0 top-full mt-1 z-30 w-56 rounded-lg border border-line bg-white shadow-lg p-1 flex flex-col">
                          {PRO_TOOLS.map(t => (
                            <button key={t.key} onClick={() => proOne(id, t.key)} title={t.hint} className="text-left px-2 py-1.5 rounded-md hover:bg-app">
                              <span className="block text-[12px] font-semibold text-ink">{t.label}{!t.honest && <span className="ml-1 text-[10px] font-bold text-amber-700">changes the scene</span>}</span>
                              <span className="block text-[10.5px] text-muted leading-snug">{t.hint}</span>
                            </button>
                          ))}
                        </span>
                      )}
                    </span>
                    {sw && <button onClick={() => setSwap(s => { const n = { ...s }; delete n[id]; return n })} className={ghost} title="Keep the original"><X size={11} /> Original</button>}
                  </div>
                  {opts && (
                    <div className="grid grid-cols-3 gap-1 pt-1">
                      {opts.map(v => (
                        <button key={v.preset} onClick={() => { setSwap(s => ({ ...s, [id]: { url: v.url, label: v.name } })); setOptions(o => { const n = { ...o }; delete n[id]; return n }) }} title={v.why || v.name}
                          className={'rounded-md overflow-hidden border text-left ' + (sw?.url === v.url ? 'border-emerald-500' : 'border-line hover:border-ink/40')}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={v.url} alt="" className="w-full aspect-[4/3] object-cover" />
                          <span className="block px-1 text-[9.5px] font-semibold truncate">{v.name}</span>
                        </button>
                      ))}
                      <button onClick={() => setOptions(o => { const n = { ...o }; delete n[id]; return n })} className="text-[10px] text-muted col-span-3 text-left inline-flex items-center gap-0.5"><Check size={10} /> Done — keep current</button>
                    </div>
                  )}
                  {(caps[id] ?? p.caption) && <div className={'text-[10.5px] truncate ' + (caps[id] != null && caps[id] !== p.caption ? 'text-emerald-700' : 'text-muted')} title={caps[id] ?? p.caption}>{caps[id] ?? p.caption}</div>}
                </div>
              </div>
            )
          })}
        </div>
      )}
      {editing && byId.get(editing) && (() => {
        const p = byId.get(editing)!, i = order.indexOf(editing)
        const step = (d: number) => { const n = order[(i + d + order.length) % order.length]; if (n) setEditing(n) }
        return (
          <ListingPhotoEditor listingId={listingId} photo={{ id: p.id, url: p.url.replace(/h_\d+,c_fit\//, ''), caption: p.caption }} position={i + 1} total={order.length}
            current={swap[editing] || null} caption={caps[editing] ?? p.caption} deleted={del.has(editing)}
            strength={strength} onStrength={setStrength}
            onClose={() => setEditing(null)} onPrev={() => step(-1)} onNext={() => step(1)}
            onUse={(url, label) => setSwap(s => ({ ...s, [editing]: { url, label } }))}
            onRevert={() => setSwap(s => { const n = { ...s }; delete n[editing]; return n })}
            onCaption={t => setCaps(c => ({ ...c, [editing]: t }))}
            onMove={n => moveTo(editing, n)}
            onDelete={() => toggleDel(editing)} />
        )
      })()}
    </section>
  )
}
