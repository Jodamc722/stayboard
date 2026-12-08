'use client'
// The GM dashboard's pictures: a trend line with the period before behind it, a small trend for a
// card, a meter and a bar. Drawn by hand in SVG so they take the theme's colours and add no library.
// All the arithmetic (axes, broken lines, buckets) is lib/gm-series.ts, which is tested.
//
// RULES EVERY CHART KEEPS
//   - a missing value breaks the line; it is never drawn as a zero
//   - money and counts start the axis at nothing; a rate's axis hugs the data and labels where it starts
//   - hovering any point says what it is, in words
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { axisFor, linePieces, place, type Num } from '@/lib/gm-series'

const ok = (v: Num): v is number => typeof v === 'number' && Number.isFinite(v)

/** The width of a box, kept up to date, so a chart is drawn at its real size and its text is never stretched. */
export function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    setW(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

export type TrendPoint = {
  /** Under the axis: "Dec 7". */
  label: string
  /** When hovered: "Dec 1 to Dec 7". */
  words: string
  v: Num
  /** The same point of the period before. */
  p?: Num
  pWords?: string
}

/**
 * THE BIG CHART. This period as a solid line over a soft fill, the period before as a dashed grey line
 * behind it, a target as a dotted rule. Move across it and it reads the point out.
 */
export function TrendChart({ points, fmt, zero, cap, target, height = 250, nowWord = 'This period', thenWord = 'Period before', empty }: {
  points: TrendPoint[]; fmt: (v: number) => string; zero?: boolean; cap?: number; target?: number | null; height?: number; nowWord?: string; thenWord?: string; empty?: ReactNode
}) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const cur = points.map(p => p.v), prev = points.map(p => p.p)
  const hasPrev = prev.some(ok)
  const any = cur.some(ok)
  const ax = axisFor([...cur, ...prev, ok(target) ? target : null], { zero, cap, ticks: 4 })
  const L = 46, R = 14, T = 12, B = 24
  const iw = Math.max(10, w - L - R), ih = height - T - B
  const n = points.length
  const x = (i: number) => (n <= 1 ? L + iw / 2 : L + (i / (n - 1)) * iw)
  const y = (v: number) => T + (1 - place(v, ax.min, ax.max)) * ih
  const now = linePieces(cur, x, y), then = linePieces(prev, x, y)
  const base = T + ih
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 64))))
  const showLabel = (i: number) => i === n - 1 || (i % every === 0 && n - 1 - i >= every * 0.6)
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - box.left
    setHover(n <= 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((px - L) / iw) * (n - 1)))))
  }
  const h = hover != null && points[hover] ? points[hover] : null
  const hx = hover != null ? x(hover) : 0
  return (
    <div ref={ref} className="relative w-full select-none" style={{ height }}>
      {!any ? <div className="absolute inset-0 flex items-center justify-center text-[13px] text-muted">{empty || 'Nothing to draw for this range yet.'}</div> : null}
      {w > 0 && any ? (
        <svg width={w} height={height} role="img" aria-label="Trend chart" onPointerMove={onMove} onPointerLeave={() => setHover(null)} className="block touch-pan-y">
          {ax.ticks.map(t => (
            <g key={t}>
              <line x1={L} x2={w - R} y1={y(t)} y2={y(t)} className="stroke-line" strokeWidth={1} />
              <text x={L - 8} y={y(t) + 3.5} textAnchor="end" className="fill-muted" fontSize={10.5}>{fmt(t)}</text>
            </g>
          ))}
          {points.map((p, i) => (showLabel(i) ? <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} className="fill-muted" fontSize={10.5}>{p.label}</text> : null))}
          {now.runs.map((r, k) => <path key={'a' + k} d={`${now.paths[k]} L${x(r.to)} ${base} L${x(r.from)} ${base} Z`} className="fill-brand-500/10" />)}
          {then.paths.map((d, k) => <path key={'p' + k} d={d} fill="none" className="stroke-muted/60" strokeWidth={1.5} strokeDasharray="4 4" strokeLinecap="round" />)}
          {then.dots.map((d, k) => <circle key={'pd' + k} cx={d.x} cy={d.y} r={2} className="fill-muted/60" />)}
          {ok(target) ? (
            <g>
              <line x1={L} x2={w - R} y1={y(target)} y2={y(target)} className="stroke-ink/50" strokeWidth={1} strokeDasharray="2 4" />
              <text x={L + 6} y={y(target) - 5} textAnchor="start" className="fill-ink stroke-white" strokeWidth={3} paintOrder="stroke" fontSize={10.5} fontWeight={600}>target {fmt(target)}</text>
            </g>
          ) : null}
          {now.paths.map((d, k) => <path key={'c' + k} d={d} fill="none" className="stroke-brand-600" strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />)}
          {now.dots.map((d, k) => <circle key={'cd' + k} cx={d.x} cy={d.y} r={3} className="fill-brand-600" />)}
          {h ? (
            <g>
              <line x1={hx} x2={hx} y1={T} y2={base} className="stroke-ink/25" strokeWidth={1} />
              {ok(h.p) ? <circle cx={hx} cy={y(h.p)} r={3.5} className="fill-white stroke-muted" strokeWidth={1.5} /> : null}
              {ok(h.v) ? <circle cx={hx} cy={y(h.v)} r={4.5} className="fill-brand-600 stroke-white" strokeWidth={2} /> : null}
            </g>
          ) : null}
        </svg>
      ) : null}
      {h && any ? (
        <div className="pointer-events-none absolute top-1 z-10 rounded-xl border border-line bg-white shadow-sm px-3 py-2 text-[12px] leading-snug whitespace-nowrap"
          style={hx > w / 2 ? { right: Math.max(4, w - hx + 12) } : { left: hx + 12 }}>
          <div className="font-semibold text-ink">{h.words}</div>
          <div className="flex items-center gap-2 mt-0.5"><span className="inline-block w-2.5 h-[3px] rounded bg-brand-600" /><span className="text-muted">{nowWord}</span><b className="text-ink tabular-nums ml-auto pl-3">{ok(h.v) ? fmt(h.v) : '—'}</b></div>
          {hasPrev ? <div className="flex items-center gap-2"><span className="inline-block w-2.5 border-t-2 border-dashed border-muted/70" /><span className="text-muted">{thenWord}{h.pWords ? ` (${h.pWords})` : ''}</span><b className="text-ink/80 tabular-nums ml-auto pl-3">{ok(h.p) ? fmt(h.p) : '—'}</b></div> : null}
        </div>
      ) : null}
    </div>
  )
}

/** The key under a chart: which line is which. */
export function TrendKey({ now, then, target }: { now: string; then?: string | null; target?: string | null }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted">
      <span className="inline-flex items-center gap-1.5"><span className="inline-block w-4 h-[3px] rounded bg-brand-600" />{now}</span>
      {then ? <span className="inline-flex items-center gap-1.5"><span className="inline-block w-4 border-t-2 border-dashed border-muted/70" />{then}</span> : null}
      {target ? <span className="inline-flex items-center gap-1.5"><span className="inline-block w-4 border-t border-dotted border-ink/60" />{target}</span> : null}
    </div>
  )
}

/**
 * THE SMALL TREND on a card. No axis, no numbers: just the shape, with the period before faint behind
 * it. `tone` colours the line by whether the move was the good way (green), the bad way (rose) or neither.
 */
export function Spark({ cur, prev, zero, tone = 'ink', title, height = 36 }: { cur: Num[]; prev?: Num[]; zero?: boolean; tone?: 'good' | 'bad' | 'ink'; title: string; height?: number }) {
  const W = 100, H = 30, pad = 2.5
  const all = [...cur, ...(prev || [])]
  if (!cur.some(ok)) return <div style={{ height }} aria-hidden />
  const ax = axisFor(all, { zero, ticks: 2 })
  const n = cur.length
  const x = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W)
  const y = (v: number) => pad + (1 - place(v, ax.min, ax.max)) * (H - pad * 2)
  const now = linePieces(cur, x, y), then = linePieces(prev || [], (i: number) => ((prev || []).length <= 1 ? W / 2 : (i / ((prev || []).length - 1)) * W), y)
  const stroke = tone === 'good' ? 'stroke-emerald-600' : tone === 'bad' ? 'stroke-rose-600' : 'stroke-ink'
  const fill = tone === 'good' ? 'fill-emerald-500/10' : tone === 'bad' ? 'fill-rose-500/10' : 'fill-ink/5'
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block w-full" style={{ height }} role="img" aria-label={title}>
      <title>{title}</title>
      {now.runs.map((r, k) => <path key={'a' + k} d={`${now.paths[k]} L${x(r.to)} ${H} L${x(r.from)} ${H} Z`} className={fill} />)}
      {then.paths.map((d, k) => <path key={'p' + k} d={d} fill="none" className="stroke-muted/50" strokeWidth={1} strokeDasharray="2 2.5" vectorEffect="non-scaling-stroke" />)}
      {now.paths.map((d, k) => <path key={'c' + k} d={d} fill="none" className={stroke} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
      {now.dots.map((d, k) => <line key={'d' + k} x1={d.x} x2={d.x} y1={d.y} y2={d.y} className={stroke} strokeWidth={4} strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
    </svg>
  )
}

/** A share, as a bar from nothing to 100. The tick is the target; the fill turns rose only when a target is missed. */
export function Meter({ pct, target, miss, title }: { pct: Num; target?: Num; miss?: boolean; title?: string }) {
  const v = ok(pct) ? Math.max(0, Math.min(100, pct)) : null
  return (
    <div className="relative h-1.5 rounded-full bg-line/70" title={title}>
      {v != null ? <div className={'absolute inset-y-0 left-0 rounded-full ' + (miss ? 'bg-rose-500' : 'bg-ink/80')} style={{ width: v + '%' }} /> : null}
      {ok(target) ? <div className="absolute -top-1 -bottom-1 w-[2px] rounded bg-ink" style={{ left: `calc(${Math.max(0, Math.min(100, target))}% - 1px)` }} title={`Target ${Math.round(target * 10) / 10}%`} /> : null}
    </div>
  )
}

/** A value drawn as a bar against the biggest value in its column, with the number beside it. */
export function Bar({ frac, tone = 'ink', children, title }: { frac: Num; tone?: 'ink' | 'brand' | 'soft'; children?: ReactNode; title?: string }) {
  const f = ok(frac) ? Math.max(0, Math.min(1, frac)) : 0
  const cls = tone === 'brand' ? 'bg-brand-500/80' : tone === 'soft' ? 'bg-ink/25' : 'bg-ink/75'
  return (
    <div className="flex items-center gap-2.5 min-w-0" title={title}>
      <div className="flex-1 h-2 rounded-full bg-line/60 min-w-[40px]"><div className={'h-2 rounded-full ' + cls} style={{ width: Math.max(f > 0 ? 2 : 0, f * 100) + '%' }} /></div>
      {children != null ? <span className="shrink-0 tabular-nums text-ink font-semibold text-[12.5px] w-[52px] text-right">{children}</span> : null}
    </div>
  )
}

/** One bar cut into named parts: "265 live, 3 not connected". Each part says what it is on hover. */
export function Split({ parts }: { parts: { label: string; n: number; cls: string }[] }) {
  const sum = parts.reduce((s, p) => s + Math.max(0, p.n), 0)
  if (!sum) return <div className="h-2.5 rounded-full bg-line/70" />
  return (
    <div className="flex h-2.5 rounded-full overflow-hidden bg-line/70 gap-[2px]">
      {parts.filter(p => p.n > 0).map(p => <div key={p.label} className={p.cls} style={{ width: (p.n / sum) * 100 + '%', minWidth: 4 }} title={`${p.n} ${p.label}`} />)}
    </div>
  )
}
