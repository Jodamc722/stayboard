'use client'
// PHOTOS AND VIDEOS ON A CARD (Jon, 2026-12-12: "there's no priority or photos or videos"). Staff in the field add them
// from the phone: "Take photo" opens the camera, "Add photo or video" the library. A grid of pictures; a tap opens it
// large; a video plays in place. Removing takes two taps. Not on Tasks & Projects cards: theirs stay on the classic view.
import { useEffect, useRef, useState } from 'react'
import { Camera, ImagePlus, Play, X, ChevronLeft, ChevronRight, Loader2, AlertCircle } from 'lucide-react'
import { MEDIA_MAX, type Media } from '@/lib/boards-rules'
import { BTN, LABEL, mediaUrl, durLabel } from './shared'
import { uploadMedia, removeMedia, sortFile } from './upload'

type Up = { key: string; name: string; pct: number }

export function MediaSection({ board, card, media, canEdit, onMedia }: {
  board: string; card: string; media: Media[]; canEdit: boolean; onMedia: (m: Media[] | ((prev: Media[]) => Media[])) => void
}) {
  const [ups, setUps] = useState<Up[]>([])
  const [errs, setErrs] = useState<string[]>([])
  const [sure, setSure] = useState('')
  const [view, setView] = useState<number | null>(null)
  const libRef = useRef<HTMLInputElement | null>(null)
  const camRef = useRef<HTMLInputElement | null>(null)
  const room = MEDIA_MAX - media.length - ups.length

  const pick = async (list: FileList | null) => {
    const files = Array.from(list || [])
    if (!files.length) return
    const bad: string[] = []
    const ok = files.filter(f => { const s = sortFile(f); if ('error' in s) { bad.push(s.error); return false } return true })
    const take = ok.slice(0, Math.max(0, room))
    if (ok.length > take.length) bad.push('A card holds ' + MEDIA_MAX + ' photos and videos. ' + (ok.length - take.length) + ' did not go on.')
    setErrs(bad)
    const jobs = take.map(f => ({ f, key: Math.random().toString(36).slice(2) }))
    setUps(u => [...u, ...jobs.map(j => ({ key: j.key, name: j.f.name, pct: 0 }))])
    // One at a time: a phone on a weak signal does better than with five uploads fighting.
    for (const j of jobs) {
      try {
        const next = await uploadMedia(board, card, j.f, pct => setUps(u => u.map(x => (x.key === j.key ? { ...x, pct } : x))))
        onMedia(next)
      } catch (e: any) { setErrs(x => [...x, String(e?.message || e)]) }
      setUps(u => u.filter(x => x.key !== j.key))
    }
  }
  const drop = async (m: Media) => {
    setSure('')
    onMedia(media.filter(x => x.id !== m.id))
    // On failure put it back into the list as it is now: an upload may have landed meanwhile.
    try { onMedia(await removeMedia(board, card, m.id)) } catch (e: any) { onMedia(prev => (prev.some(x => x.id === m.id) ? prev : [...prev, m])); setErrs([String(e?.message || e)]) }
  }

  return (
    <div>
      <div className={LABEL + ' mb-1.5 flex items-center gap-1'}><Camera className="w-3.5 h-3.5" />Photos & videos{media.length ? <span className="tabular-nums">· {media.length}</span> : null}</div>
      {media.length || ups.length ? (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mb-2">
          {media.map((m, i) => (
            <div key={m.id} className="relative aspect-square rounded-lg overflow-hidden bg-slate-100 border border-line">
              <button type="button" onClick={() => setView(i)} className="absolute inset-0" aria-label={'Open ' + (m.kind === 'video' ? 'video ' : 'photo ') + m.name}>
                {m.kind === 'image' || m.thumb
                  ? <img src={mediaUrl(board, card, m.kind === 'image' ? m.path : m.thumb!)} alt={m.name} loading="lazy" className="w-full h-full object-cover" />
                  : <span className="w-full h-full flex items-center justify-center text-muted text-[11px]">Video</span>}
                {m.kind === 'video' ? (
                  <>
                    <span className="absolute inset-0 flex items-center justify-center"><span className="w-9 h-9 rounded-full bg-black/55 text-white flex items-center justify-center"><Play className="w-4 h-4 ml-0.5" fill="currentColor" /></span></span>
                    {m.dur ? <span className="absolute bottom-1 right-1 rounded bg-black/60 text-white text-[10.5px] font-semibold px-1 tabular-nums">{durLabel(m.dur)}</span> : null}
                  </>
                ) : null}
              </button>
              {canEdit ? (sure === m.id
                ? <button type="button" onClick={() => drop(m)} className="absolute top-1 right-1 h-8 px-2 rounded-lg bg-rose-600 text-white text-[11.5px] font-semibold shadow">Remove</button>
                : <button type="button" onClick={() => setSure(m.id)} aria-label={'Remove ' + m.name} title="Remove (tap twice)" className="absolute top-1 right-1 w-8 h-8 rounded-lg bg-white/90 text-ink flex items-center justify-center shadow-sm"><X className="w-4 h-4" /></button>) : null}
            </div>
          ))}
          {ups.map(u => (
            <div key={u.key} className="relative aspect-square rounded-lg border border-dashed border-line bg-app flex flex-col items-center justify-center gap-1 p-1.5 text-center">
              <Loader2 className="w-4 h-4 animate-spin text-muted" />
              <span className="text-[11px] text-muted truncate w-full">{u.name}</span>
              <span className="w-full h-1 rounded-full bg-slate-200 overflow-hidden"><span className="block h-full bg-ink transition-all" style={{ width: u.pct + '%' }} /></span>
              <span className="text-[10.5px] text-muted tabular-nums">{u.pct}%</span>
            </div>
          ))}
        </div>
      ) : !canEdit ? <p className="text-[12.5px] text-muted">None yet.</p> : null}
      {errs.length ? (
        <div role="alert" className="mb-2 rounded-lg bg-rose-50 text-rose-800 text-[12.5px] px-2.5 py-1.5 flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" /><span className="flex-1 space-y-0.5">{errs.map((e, i) => <span key={i} className="block">{e}</span>)}</span>
          <button type="button" onClick={() => setErrs([])} aria-label="Dismiss" className="w-6 h-6 -m-0.5 shrink-0 inline-flex items-center justify-center"><X className="w-3.5 h-3.5" /></button>
        </div>
      ) : null}
      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          <input ref={libRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={e => { void pick(e.target.files); e.currentTarget.value = '' }} />
          <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => { void pick(e.target.files); e.currentTarget.value = '' }} />
          <button type="button" className={BTN + ' sm:hidden'} disabled={room <= 0} onClick={() => camRef.current?.click()}><Camera className="w-3.5 h-3.5" />Take photo</button>
          <button type="button" className={BTN} disabled={room <= 0} onClick={() => libRef.current?.click()}><ImagePlus className="w-3.5 h-3.5" />Add photo or video</button>
          {room <= 0 ? <span className="text-[12px] text-muted self-center">{MEDIA_MAX} is the most a card holds.</span> : null}
        </div>
      ) : null}
      {view !== null && media[view] ? <Lightbox board={board} card={card} media={media} at={view} onAt={setView} onClose={() => setView(null)} /> : null}
    </div>
  )
}

function Lightbox({ board, card, media, at, onAt, onClose }: { board: string; card: string; media: Media[]; at: number; onAt: (n: number) => void; onClose: () => void }) {
  const m = media[at]
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const go = (d: number) => onAt((at + d + media.length) % media.length)
  useEffect(() => {
    // Capture first, so Escape closes this and not the card under it.
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose() }
      else if (e.key === 'ArrowRight' && media.length > 1) { e.stopPropagation(); go(1) }
      else if (e.key === 'ArrowLeft' && media.length > 1) { e.stopPropagation(); go(-1) }
    }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  })
  useEffect(() => { closeRef.current?.focus({ preventScroll: true }) }, [])
  return (
    <div className="fixed inset-0 z-[60] bg-black/90 flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]" role="dialog" aria-modal="true" aria-label={m.name}>
      <div className="flex items-center gap-2 px-3 py-2 text-white">
        <span className="flex-1 min-w-0 truncate text-[13px]">{m.name}{media.length > 1 ? <span className="opacity-60 tabular-nums"> · {at + 1} of {media.length}</span> : null}</span>
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="w-10 h-10 inline-flex items-center justify-center rounded-lg hover:bg-white/10"><X className="w-5 h-5" /></button>
      </div>
      <div className="relative flex-1 min-h-0 flex items-center justify-center px-2 pb-4">
        {m.kind === 'video'
          ? <video key={m.id} src={mediaUrl(board, card, m.path)} poster={m.thumb ? mediaUrl(board, card, m.thumb) : undefined} controls playsInline preload="metadata" className="max-w-full max-h-full rounded-lg bg-black" />
          : <img key={m.id} src={mediaUrl(board, card, m.path)} alt={m.name} className="max-w-full max-h-full object-contain rounded-lg" />}
        {media.length > 1 ? (
          <>
            <button type="button" onClick={() => go(-1)} aria-label="Previous" className="absolute left-2 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/50 text-white inline-flex items-center justify-center"><ChevronLeft className="w-5 h-5" /></button>
            <button type="button" onClick={() => go(1)} aria-label="Next" className="absolute right-2 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/50 text-white inline-flex items-center justify-center"><ChevronRight className="w-5 h-5" /></button>
          </>
        ) : null}
      </div>
    </div>
  )
}

/** The first picture on a card, 40×40, at the end of its row. */
export function RowThumb({ board, card, m }: { board: string; card: string; m: Media }) {
  const src = m.kind === 'image' ? m.path : m.thumb
  return (
    <span className="relative shrink-0 w-10 h-10 rounded-lg overflow-hidden bg-slate-100 border border-line">
      {src ? <img src={mediaUrl(board, card, src)} alt="" loading="lazy" className="w-full h-full object-cover" /> : null}
      {m.kind === 'video' ? <span className="absolute inset-0 flex items-center justify-center"><span className="w-5 h-5 rounded-full bg-black/55 text-white flex items-center justify-center"><Play className="w-2.5 h-2.5 ml-px" fill="currentColor" /></span></span> : null}
    </span>
  )
}
