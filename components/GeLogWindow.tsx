'use client'
// THE GE LOG AS A WINDOW (Jon, 2026-12-23: "can we have it as a pop up window that we can move for the ge log in
// scheduler"). A floating panel over the Scheduler: drag it by its title bar, resize it from the corner, shrink it
// to its title bar, close it. Where it sits and how big it is are remembered on this browser.
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Minus, Maximize2, X, ExternalLink, GripHorizontal } from 'lucide-react'
import GeLog from '@/components/GeLog'

type Box = { x: number; y: number; w: number; h: number }
const KEY = 'schedule.gelogWindow'
const todayEt = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const clamp = (b: Box): Box => {
  const W = typeof window !== 'undefined' ? window.innerWidth : 1400, H = typeof window !== 'undefined' ? window.innerHeight : 900
  const w = Math.min(Math.max(b.w, 360), W - 16), h = Math.min(Math.max(b.h, 200), H - 16)
  return { w, h, x: Math.min(Math.max(b.x, 8), W - Math.min(w, 160)), y: Math.min(Math.max(b.y, 8), H - 44) }
}

export function GeLogWindow({ onClose }: { onClose: () => void }) {
  const [box, setBox] = useState<Box>(() => {
    try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); if (v && typeof v.x === 'number') return clamp(v) } catch { /* default */ }
    const W = typeof window !== 'undefined' ? window.innerWidth : 1400
    return clamp({ x: Math.max(16, W - 760), y: 90, w: 740, h: 560 })
  })
  const [min, setMin] = useState(false)
  const [date, setDate] = useState(todayEt())
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(box)) } catch { /* fine */ } }, [box])
  // The corner handle is the browser's own (CSS resize); read the size back when it changes.
  useEffect(() => {
    const el = frame.current; if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); setBox(b => (Math.abs(b.w - r.width) > 2 || Math.abs(b.h - r.height) > 2) && !min ? { ...b, w: r.width, h: r.height } : b) })
    ro.observe(el); return () => ro.disconnect()
  }, [min])
  const drag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button,input,a')) return
    const sx = e.clientX, sy = e.clientY, start = box
    const mv = (ev: PointerEvent) => setBox(clamp({ ...start, x: start.x + ev.clientX - sx, y: start.y + ev.clientY - sy }))
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up)
  }
  const step = (n: number) => { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() + n); setDate(d.toISOString().slice(0, 10)) }
  return (
    <div ref={frame} role="dialog" aria-label="GE Log window"
      className="fixed z-[60] flex flex-col rounded-xl border border-neutral-300 bg-white shadow-2xl"
      style={{ left: box.x, top: box.y, width: box.w, height: min ? 'auto' : box.h, resize: min ? 'none' : 'both', overflow: 'hidden' }}>
      <div onPointerDown={drag} className="flex items-center gap-2 px-2.5 py-1.5 border-b border-line bg-neutral-50 cursor-move select-none rounded-t-xl">
        <GripHorizontal size={14} className="text-muted" />
        <span className="text-[12.5px] font-bold text-ink">GE Log</span>
        <div className="inline-flex items-center gap-0.5 border border-line rounded-lg bg-white px-0.5">
          <button aria-label="Previous day" onClick={() => step(-1)} className="p-1 rounded hover:bg-neutral-100"><ChevronLeft size={13} /></button>
          <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} className="text-[11.5px] font-semibold text-ink bg-transparent outline-none" />
          <button aria-label="Next day" onClick={() => step(1)} className="p-1 rounded hover:bg-neutral-100"><ChevronRight size={13} /></button>
        </div>
        {date !== todayEt() && <button onClick={() => setDate(todayEt())} className="text-[11px] font-semibold px-2 py-0.5 rounded border border-line bg-white">Today</button>}
        <span className="ml-auto inline-flex items-center gap-0.5">
          <a href="/schedule?tab=gelog" target="_blank" rel="noopener" title="Open in a new tab" className="p-1 rounded hover:bg-neutral-200 text-muted"><ExternalLink size={13} /></a>
          <button onClick={() => setMin(v => !v)} title={min ? 'Expand' : 'Shrink to title bar'} className="p-1 rounded hover:bg-neutral-200 text-muted">{min ? <Maximize2 size={13} /> : <Minus size={13} />}</button>
          <button onClick={onClose} title="Close" className="p-1 rounded hover:bg-neutral-200 text-muted"><X size={14} /></button>
        </span>
      </div>
      {!min && <div className="flex-1 overflow-auto p-2"><GeLog date={date} /></div>}
    </div>
  )
}
