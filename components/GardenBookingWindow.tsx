'use client'
// THE BOOKING WINDOW on the Garden reports (Jon, 2026-12-30). A stat beside the other stats, Botanica against the Garden
// against the whole property, that opens into when every booking was made: by date, in one or two hour blocks, down to the
// bookings themselves. All the adding up is lib/garden/booking-window; the rows are ?window=1.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Loader2, X } from 'lucide-react'
import { LEADS, HOTEL_IMPORT, blockLabel, byChannel, byDate, clockLabel, curve, daysLabel, hourBlocks, leadShares, onSide, summarize, type BwRow, type Side, type Summary } from '@/lib/garden/booking-window'

type Data = { ok: boolean; error?: string; needsPassword?: boolean; from: string; to: string; by: 'arrival' | 'booked'; rows: BwRow[]; cancelled: { garden: number; botanica: number }; partial?: boolean }
// Checked with the palette validator on white: apart for every kind of color vision, 3:1 or better on the page.
const COLOR: Record<'botanica' | 'garden', string> = { botanica: '#3B74C9', garden: '#2F8F57' }
const SIDES: [Side, string][] = [['botanica', 'Botanica'], ['garden', 'Garden'], ['all', 'Whole property']]
const pct = (n: number | null) => (n == null ? '—' : n + '%')
const day = (d: string, wk = false) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: wk ? 'short' : undefined, month: 'short', day: 'numeric', timeZone: 'UTC' })
const todayNY = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const Dot = ({ s }: { s: Side }) => (s === 'all' ? null : <span className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5 align-baseline" style={{ background: COLOR[s] }} />)

export function useBookingWindow(api: string, from: string, to: string, fq = '', by: 'arrival' | 'booked' = 'arrival', on = true, tick = 0) {
  const [d, setD] = useState<Data | null>(null)
  useEffect(() => {
    if (!on || !from || !to) return
    let live = true
    setD(null)
    fetch(`${api}?window=1&by=${by}&from=${from}&to=${to}${fq}`, { cache: 'no-store' }).then(r => r.json()).catch(e => ({ ok: false, error: String(e) })).then(j => { if (live) setD(j) })
    return () => { live = false }
  }, [api, from, to, fq, by, on, tick])
  return d
}

/** The stat: the average window of each side, with the last-day and the seven-day share under it. Tap to open. */
export function BookingWindowStat({ data, onOpen }: { data: Data | null; onOpen: () => void }) {
  const sums = useMemo(() => (data?.ok ? SIDES.map(([k, l]) => ({ k, l, x: summarize(onSide(data.rows, k)) })) : null), [data])
  return (
    <button type="button" onClick={onOpen} className="col-span-full text-left rounded-xl border border-line bg-white px-3.5 py-3 hover:border-brand-400 transition-colors">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">Average booking window</span>
        <span className="text-[11.5px] font-semibold text-brand-700 whitespace-nowrap inline-flex items-center">See when<span className="hidden sm:inline">&nbsp;they booked</span><ChevronRight size={13} /></span>
      </div>
      {sums ? (
        <div className="grid grid-cols-3 gap-2 mt-1.5">
          {sums.map(({ k, l, x }) => (
            <div key={k} className="min-w-0">
              <div className="text-[11.5px] font-semibold text-ink truncate"><Dot s={k} />{l}</div>
              <div className="text-[24px] font-semibold text-ink leading-tight">{x.avg == null ? '—' : x.avg}<span className="text-[12px] font-normal text-muted"> days</span></div>
              <div className="text-[11px] text-muted leading-snug">{x.known ? <>{pct(x.within1)} within a day<br />{pct(x.within7)} within 7 days</> : 'no bookings'}</div>
            </div>
          ))}
        </div>
      ) : data && !data.ok ? <p className="text-[12.5px] text-muted mt-1">{data.error || 'Could not read the bookings.'}</p>
        : <p className="text-[12.5px] text-muted mt-1.5 inline-flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Reading when each stay was booked…</p>}
    </button>
  )
}

const H = ({ children, note }: { children: React.ReactNode; note?: string }) => (
  <div className="mb-2"><h3 className="text-[14px] font-semibold text-ink normal-case">{children}</h3>{note ? <p className="text-[12px] text-muted leading-snug">{note}</p> : null}</div>
)
const Card = ({ children }: { children: React.ReactNode }) => <section className="rounded-xl border border-line bg-white p-3.5 mb-3">{children}</section>
const Seg = <T extends string | number>({ value, opts, onPick, label }: { value: T; opts: [T, string][]; onPick: (v: T) => void; label: string }) => (
  <div role="group" aria-label={label} className="inline-flex rounded-lg border border-line overflow-hidden text-[12px]">
    {opts.map(([v, l]) => <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onPick(v)} className={'px-2.5 py-1.5 font-semibold border-l border-line first:border-l-0 ' + (value === v ? 'bg-ink text-white' : 'bg-white text-muted hover:text-ink')}>{l}</button>)}
  </div>
)
const Legend = () => <div className="flex gap-4 text-[12px] text-ink mb-2">{(['botanica', 'garden'] as const).map(k => <span key={k}><Dot s={k} />{k === 'botanica' ? 'Botanica' : 'Garden'}</span>)}</div>

/** The booking curve: how much of what sells is already sold, day by day, up to arrival. */
function Curve({ rows }: { rows: BwRow[] }) {
  const FROM = 30, HT = 190, L = 40, R = 10, T = 10, B = 24
  // Drawn at the width it is shown at, so the labels keep their size on a phone.
  const box = useRef<HTMLDivElement>(null), [W, setW] = useState(320)
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(Math.max(260, el.clientWidth))); ro.observe(el); return () => ro.disconnect() }, [])
  const lines = useMemo(() => (['botanica', 'garden'] as const).map(k => ({ k, pts: curve(onSide(rows, k), FROM) })).filter(x => onSide(rows, x.k).length), [rows])
  const [at, setAt] = useState<number | null>(null)
  const x = (d: number) => L + ((FROM - d) / FROM) * (W - L - R), y = (p: number) => T + (1 - p / 100) * (HT - T - B)
  const pick = (e: React.PointerEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - b.left) / b.width) * W; setAt(Math.max(0, Math.min(FROM, Math.round(FROM - ((px - L) / (W - L - R)) * FROM)))) }
  const d = at ?? 7
  return (
    <>
      <Legend />
      <div ref={box}><svg width={W} height={HT} viewBox={`0 0 ${W} ${HT}`} className="block max-w-full touch-pan-y select-none" role="img" aria-label="Share of bookings already made, by days before arrival" onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setAt(null)}>
        {[0, 50, 100].map(p => <g key={p}><line x1={L} x2={W - R} y1={y(p)} y2={y(p)} style={{ stroke: 'rgb(var(--c-line))' }} /><text x={L - 6} y={y(p) + 4} textAnchor="end" fontSize="11" style={{ fill: 'rgb(var(--c-muted))' }}>{p}%</text></g>)}
        {[30, 21, 14, 7, 0].map(t => <text key={t} x={x(t)} y={HT - 6} textAnchor={t === 0 ? 'end' : t === 30 ? 'start' : 'middle'} fontSize="11" style={{ fill: 'rgb(var(--c-muted))' }}>{t === 0 ? 'Arrival' : t === 30 ? '30 days' : t}</text>)}
        <line x1={x(d)} x2={x(d)} y1={T} y2={HT - B} strokeWidth="1" style={{ stroke: 'rgb(var(--c-muted))' }} />
        {lines.map(l => <path key={l.k} d={l.pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)},${y(p.pct).toFixed(1)}`).join('')} fill="none" stroke={COLOR[l.k]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}
        {lines.map(l => <circle key={l.k} cx={x(d)} cy={y(l.pts[FROM - d].pct)} r="5" fill={COLOR[l.k]} stroke="#fff" strokeWidth="2" />)}
      </svg></div>
      <p className="text-[12.5px] text-ink mt-1" aria-live="polite">{d === 0 ? 'By the day of arrival' : d === 1 ? 'By the day before arrival' : `${d} days before arrival`}: {lines.map((l, i) => <Fragment key={l.k}>{i ? ' · ' : ''}<Dot s={l.k} />{l.k === 'botanica' ? 'Botanica' : 'Garden'} <b>{Math.round(l.pts[FROM - d].pct)}%</b></Fragment>)} already booked</p>
    </>
  )
}

/** Paired bars, Botanica over Garden, each as a share of its own bookings (the two sides differ a lot in size). */
function LeadBars({ rows }: { rows: BwRow[] }) {
  const b = leadShares(onSide(rows, 'botanica')), g = leadShares(onSide(rows, 'garden')), max = Math.max(1, ...b, ...g)
  const Bar = ({ v, k, label }: { v: number; k: 'botanica' | 'garden'; label: string }) => (
    <div className="flex items-center gap-1.5" title={`${label} · ${k === 'botanica' ? 'Botanica' : 'Garden'}: ${v.toFixed(1)}% of its bookings`}>
      <div className="h-2.5 rounded-r" style={{ width: `calc((100% - 40px) * ${(v / max).toFixed(4)})`, minWidth: v > 0 ? 2 : 0, background: COLOR[k] }} /><span className="text-[11px] tabular-nums text-ink">{Math.round(v)}%</span>
    </div>
  )
  return <><Legend />{LEADS.map((l, i) => <div key={l.label} className="grid grid-cols-[78px_1fr] items-center gap-2 py-1"><span className="text-[12px] text-ink">{l.label}</span><div className="space-y-0.5"><Bar v={b[i]} k="botanica" label={l.label} /><Bar v={g[i]} k="garden" label={l.label} /></div></div>)}</>
}

function HourBars({ rows, size }: { rows: BwRow[]; size: 1 | 2 }) {
  const side = (k: 'botanica' | 'garden') => { const r = onSide(rows, k).filter(x => x.m != null); return hourBlocks(r, size).map(n => ({ n, p: r.length ? (n / r.length) * 100 : 0 })) }
  const b = side('botanica'), g = side('garden'), max = Math.max(1, ...b.map(x => x.p), ...g.map(x => x.p))
  const [at, setAt] = useState<number | null>(null)
  const peak = (a: { p: number }[]) => a.reduce((m, x, i) => (x.p > a[m].p ? i : m), 0)
  const i = at ?? peak(g.some(x => x.n) ? g : b)
  return (
    <>
      <Legend />
      <div className="flex items-end gap-[2px] h-32 border-b border-line" onPointerLeave={() => setAt(null)}>
        {b.map((_, k) => (
          <button key={k} type="button" aria-label={`${blockLabel(k * size, size)}: Botanica ${Math.round(b[k].p)}%, Garden ${Math.round(g[k].p)}%`} onPointerEnter={() => setAt(k)} onFocus={() => setAt(k)} onClick={() => setAt(k)} className={'flex-1 h-full flex items-end justify-center gap-[2px] rounded-t ' + (i === k ? 'bg-app' : '')}>
            <span className="w-[42%] max-w-[14px] rounded-t" style={{ height: `${(b[k].p / max) * 100}%`, background: COLOR.botanica }} />
            <span className="w-[42%] max-w-[14px] rounded-t" style={{ height: `${(g[k].p / max) * 100}%`, background: COLOR.garden }} />
          </button>
        ))}
      </div>
      <div className="flex justify-between text-[10.5px] text-muted mt-1"><span>12 AM</span><span>6 AM</span><span>Noon</span><span>6 PM</span><span>12 AM</span></div>
      <p className="text-[12.5px] text-ink mt-1.5" aria-live="polite">{blockLabel(i * size, size)}: <Dot s="botanica" />Botanica <b>{Math.round(b[i].p)}%</b> · <Dot s="garden" />Garden <b>{Math.round(g[i].p)}%</b> of its bookings</p>
    </>
  )
}

/** Every day bookings were made, by block; tap a block or a day to read the bookings in it. */
function DateGrid({ rows, size }: { rows: BwRow[]; size: 1 | 2 }) {
  const days = useMemo(() => byDate(rows, size), [rows, size])
  const [n, setN] = useState(14)
  const [open, setOpen] = useState<{ d: string; b: number | null } | null>(null)
  useEffect(() => { setOpen(null) }, [size, rows])
  const max = Math.max(1, ...days.flatMap(d => d.blocks)), anyNoTime = days.slice(0, n).some(d => d.noTime)
  if (!days.length) return <p className="text-[12.5px] text-muted py-3">No bookings with a known date here.</p>
  const list = open ? rows.filter(r => r.d === open.d && (open.b == null || (open.b === -1 ? r.m == null : r.m != null && Math.floor(r.m / 60 / size) === open.b))).sort((a, b) => (a.m ?? -1) - (b.m ?? -1)) : []
  const tog = (d: string, b: number | null) => setOpen(o => (o && o.d === d && o.b === b ? null : { d, b }))
  const cols = 24 / size
  return (
    <>
      <div className="overflow-x-auto -mx-1 px-1">
        <table className="w-full border-separate tabular-nums" style={{ borderSpacing: 2, tableLayout: 'fixed', minWidth: size === 2 ? 330 : 660 }}>
          <colgroup><col style={{ width: 62 }} />{Array.from({ length: cols }, (_, i) => <col key={i} />)}{anyNoTime ? <col style={{ width: 34 }} /> : null}<col style={{ width: 28 }} /></colgroup>
          <thead><tr className="text-[9.5px] text-muted">
            <th />{Array.from({ length: cols }, (_, i) => { const h = i * size; return <th key={i} className="font-normal text-left whitespace-nowrap overflow-visible">{h % 6 === 0 ? (h === 0 ? '12a' : h === 12 ? '12p' : h < 12 ? h + 'a' : h - 12 + 'p') : ''}</th> })}
            {anyNoTime ? <th className="font-normal leading-tight">no time</th> : null}<th className="font-semibold text-right">All</th>
          </tr></thead>
          <tbody>
            {days.slice(0, n).map(d => (
              <Fragment key={d.date}>
                <tr>
                  <td className="p-0"><button type="button" onClick={() => tog(d.date, null)} className="w-full text-left text-[11px] text-ink whitespace-nowrap py-1.5 hover:underline">{day(d.date)} <span className="text-muted">{new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'narrow', timeZone: 'UTC' })}</span></button></td>
                  {d.blocks.map((v, i) => { const t = v / max, on = open?.d === d.date && open.b === i; return (
                    <td key={i} className="p-0"><button type="button" disabled={!v} onClick={() => tog(d.date, i)} title={`${day(d.date, true)}, ${blockLabel(i * size, size)}: ${v} booking${v === 1 ? '' : 's'}`} aria-label={`${day(d.date, true)}, ${blockLabel(i * size, size)}: ${v} bookings`} className={'w-full h-7 rounded text-[11px] ' + (on ? 'ring-2 ring-ink' : '')} style={{ background: v ? `rgb(var(--c-brand-${t > 0.75 ? 700 : t > 0.5 ? 600 : t > 0.25 ? 300 : 100}))` : 'rgb(var(--c-app))', color: t > 0.5 ? '#fff' : 'rgb(var(--c-ink))' }}>{v || ''}</button></td>
                  ) })}
                  {anyNoTime ? <td className="p-0"><button type="button" disabled={!d.noTime} onClick={() => tog(d.date, -1)} className="w-full h-7 rounded border border-dashed border-line text-[11px] text-muted">{d.noTime || ''}</button></td> : null}
                  <td className="p-0 text-right text-[11.5px] font-semibold text-ink">{d.total}</td>
                </tr>
                {open?.d === d.date ? (
                  <tr><td colSpan={cols + 2 + (anyNoTime ? 1 : 0)} className="p-0 pb-2">
                    <div className="rounded-lg border border-line bg-app/60 px-2.5 py-2">
                      <div className="flex items-baseline justify-between text-[12px] font-semibold text-ink mb-1"><span>{day(d.date, true)}{open.b == null ? '' : open.b === -1 ? ', no time kept' : ', ' + blockLabel(open.b * size, size)}: {list.length} booking{list.length === 1 ? '' : 's'}</span><button type="button" onClick={() => setOpen(null)} className="text-muted font-normal hover:text-ink">Close</button></div>
                      <ul className="max-h-72 overflow-y-auto divide-y divide-line/70">
                        {list.map(r => <li key={r.id} className="py-1 text-[12px] leading-snug flex gap-2"><span className="w-[62px] shrink-0 font-semibold text-ink">{r.m == null ? '—' : clockLabel(r.m)}</span><span className="min-w-0"><Dot s={r.s} />{r.c}<span className="text-muted"> · arrives {day(r.a)}, {r.l == null ? 'window not known' : r.l === 0 ? 'same day' : daysLabel(r.l) + ' ahead'} · {r.n} night{r.n === 1 ? '' : 's'} · {r.id.replace(/^gy:/, '').slice(0, 12)}</span></span></li>)}
                      </ul>
                    </div>
                  </td></tr>) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {days.length > n ? <button type="button" onClick={() => setN(x => x + 28)} className="w-full mt-1 py-2 text-[12px] font-semibold text-brand-700 hover:underline">Show earlier dates ({days.length - n} more)</button> : null}
    </>
  )
}

export function BookingWindowView({ api, from, to, fq = '', filterN = 0, period, onClose }: { api: string; from: string; to: string; fq?: string; filterN?: number; period?: string; onClose: () => void }) {
  const [by, setBy] = useState<'arrival' | 'booked'>('arrival')
  const [side, setSide] = useState<Side>('all')
  const [size, setSize] = useState<1 | 2>(2)
  const d = useBookingWindow(api, from, to, fq, by)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const o = document.body.style.overflow; document.body.style.overflow = 'hidden'; document.addEventListener('keydown', k)
    return () => { document.body.style.overflow = o; document.removeEventListener('keydown', k) }
  }, [onClose])
  const rows = d?.ok ? d.rows : null
  const sums = useMemo(() => (rows ? SIDES.map(([k, l]) => ({ k, l, x: summarize(onSide(rows, k)) })) : []), [rows])
  const seen = useMemo(() => (rows ? onSide(rows, side) : []), [rows, side])
  const chans = useMemo(() => (rows ? byChannel(rows) : []), [rows])
  const LINES: [string, (x: Summary) => string][] = [
    ['Average window', x => (x.avg == null ? '—' : daysLabel(x.avg))], ['Typical booking', x => (x.median === 0 ? 'Same day' : daysLabel(x.median))],
    ['Booked same day', x => pct(x.sameDay)], ['Same day or day before', x => pct(x.within1)], ['Within 7 days', x => pct(x.within7)], ['More than 7 days ahead', x => pct(x.over7)], ['More than 30 days ahead', x => pct(x.over30)],
    ['Average booking time', x => (x.usual == null ? '—' : clockLabel(x.usual))], ['Busiest two hours', x => (x.busiest ? blockLabel(x.busiest.from, 2) : '—')], ['Bookings counted', x => x.bookings.toLocaleString('en-US')],
  ]
  const all = sums[2]?.x, late = by === 'arrival' && to > todayNY(), noTime = all ? all.bookings - all.timed : 0
  return (
    <div className="fixed inset-0 z-[60] bg-black/30 flex items-end sm:items-center justify-center sm:p-4 print:hidden" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Booking window" className="w-full max-w-3xl h-[94dvh] sm:h-auto sm:max-h-[92vh] bg-app rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-start gap-2 px-4 pt-3.5 pb-2.5 border-b border-line bg-white rounded-t-2xl">
          <div className="min-w-0 flex-1"><h2 className="text-[17px] font-semibold text-ink normal-case leading-tight">Booking window</h2><p className="text-[12px] text-muted">{period || `${day(from)} – ${day(to)}`}{filterN ? ` · ${filterN} filter${filterN === 1 ? '' : 's'} on` : ''}</p></div>
          <button type="button" autoFocus onClick={onClose} aria-label="Close" className="h-9 w-9 inline-flex items-center justify-center rounded-lg hover:bg-app"><X size={17} /></button>
        </div>
        <div className="overflow-y-auto overscroll-contain px-3 sm:px-4 py-3">
          <div className="mb-3"><Seg label="Which bookings" value={by} onPick={setBy} opts={[['arrival', 'Arriving in this period'], ['booked', 'Booked in this period']]} /></div>
          {!d ? <p className="text-[13px] text-muted py-8 inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Reading when each stay was booked…</p>
            : !d.ok || !rows ? <p className="text-[13px] text-rose-700 py-6">{d.error || 'Could not read the bookings.'}</p>
            : !rows.length ? <p className="text-[13px] text-muted py-6">No bookings in this period{filterN ? ' with these filters' : ''}.</p> : (<>
            {d.partial ? <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 mb-3 text-[12.5px] text-rose-800">Some bookings could not be read just now, so these numbers may be off. Close this and press Refresh in a moment.</p> : null}
            {late ? <p className="rounded-xl border border-line bg-white px-3 py-2 mb-3 text-[12.5px] text-ink">Part of this period is still ahead, and its last-minute bookings have not come yet, so the window reads longer than it will end up.</p> : null}
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px] tabular-nums">
                  <thead><tr className="border-b border-line"><th />{sums.map(({ k, l }) => <th key={k} className="pl-2 py-1.5 text-right font-semibold text-ink whitespace-nowrap"><Dot s={k} />{k === 'all' ? <>Whole<span className="hidden sm:inline"> property</span></> : l}</th>)}</tr></thead>
                  <tbody>{LINES.map(([label, f], i) => <tr key={label} className="border-b border-line/60 last:border-0"><td className="py-1.5 text-muted">{label}</td>{sums.map(({ k, x }) => <td key={k} className={'pl-2 py-1.5 text-right text-ink whitespace-nowrap ' + (i === 0 ? 'font-semibold' : '')}>{f(x)}</td>)}</tr>)}</tbody>
                </table>
              </div>
            </Card>
            <Card><H note="How much of what each side sells is already booked as arrival gets closer. Drag along it to read any day.">Booking curve</H><Curve rows={rows} /></Card>
            <Card><H note="Share of each side's own bookings.">How far ahead they book</H><LeadBars rows={rows} /></Card>
            <Card>
              <div className="flex items-start justify-between gap-2"><H note="New York time.">Time of day they book</H><Seg label="Block size" value={size} onPick={setSize} opts={[[2, '2 hours'], [1, '1 hour']]} /></div>
              {all?.timed ? <HourBars rows={rows} size={size} /> : <p className="text-[12.5px] text-muted py-3">None of these bookings has a time. Times start on {day(HOTEL_IMPORT)}, 2026.</p>}
            </Card>
            <Card>
              <H note="Newest first. Tap a block, or a date, to see the bookings in it.">When the bookings were made</H>
              <div className="flex flex-wrap gap-2 mb-2"><Seg label="Side" value={side} onPick={setSide} opts={[['all', 'All'], ['botanica', 'Botanica'], ['garden', 'Garden']]} /><Seg label="Block size" value={size} onPick={setSize} opts={[[2, '2 hours'], [1, '1 hour']]} /></div>
              <DateGrid rows={seen} size={size} />
            </Card>
            <Card>
              <H>By channel</H>
              <div className="overflow-x-auto"><table className="w-full text-[12.5px] tabular-nums">
                <thead><tr className="border-b border-line text-[11px] text-muted">{['Channel', 'Bookings', 'Average', 'Within a day', 'Within 7 days'].map((h, i) => <th key={h} className={'py-1.5 font-semibold ' + (i ? 'pl-2 text-right' : 'text-left')}>{h}</th>)}</tr></thead>
                <tbody>{chans.map(c => <tr key={c.channel} className="border-b border-line/60 last:border-0"><td className="py-1.5 text-ink"><Dot s={c.side} />{c.channel}</td><td className="pl-2 text-right">{c.sum.bookings}</td><td className="pl-2 text-right font-semibold whitespace-nowrap">{c.sum.avg == null ? '—' : daysLabel(c.sum.avg)}</td><td className="pl-2 text-right">{pct(c.sum.within1)}</td><td className="pl-2 text-right">{pct(c.sum.within7)}</td></tr>)}</tbody>
              </table></div>
            </Card>
            <details className="text-[12px] text-muted px-1 pb-2">
              <summary className="cursor-pointer font-semibold hover:text-ink inline-flex items-center gap-1">How this is counted <ChevronDown size={12} /></summary>
              <div className="mt-1.5 space-y-1.5 leading-relaxed">
                <p>The window is the number of nights between the day a guest booked and the day they arrive. Each booking counts once. Botanica is the Airbnb bookings; the Garden is every other channel.</p>
                <p>Left out: {(d.cancelled.garden + d.cancelled.botanica).toLocaleString('en-US')} cancelled or no-show ({d.cancelled.botanica} Botanica, {d.cancelled.garden} Garden), owner stays, house rooms and blocked rooms.</p>
                {noTime ? <p>{noTime.toLocaleString('en-US')} of these bookings have a date but no time: the hotel&apos;s bookings from before it moved to Cloudbeds on {day(HOTEL_IMPORT)}, 2026. They count in the window, not in the time of day.</p> : null}
                {all?.atLeast ? <p>{all.atLeast} Garden booking{all.atLeast === 1 ? '' : 's'} lost the real booking date when Expedia changed them after that move. They are counted as booked on {day(HOTEL_IMPORT)}, so their true window is longer.</p> : null}
                <p>Botanica&apos;s bookings from before Dec 8, 2026 use the date and time Guesty recorded, not the day they were moved.</p>
              </div>
            </details>
          </>)}
        </div>
      </div>
    </div>
  )
}
