'use client'
// KPI STRIP at the top of Glitches, Claims and Reviews (Jon 2026-12-17). Range: Today / Last 7 days (default) /
// 30 days / Custom; each number sits beside the prior period of the same length. A number the data can't support
// shows "—" and "Not tracked yet". Red only for an alert (missing receipts). Pillar: Absolute clarity.
import { useEffect, useState } from 'react'
import type React from 'react'
import type { Kpi } from '@/lib/board-kpis-rules'

const PRESETS: { key: string; label: string }[] = [{ key: 'today', label: 'Today' }, { key: '7d', label: 'Last 7 days' }, { key: '30d', label: '30 days' }, { key: 'custom', label: 'Custom' }]

function fmt(v: number | null | undefined, unit?: Kpi['unit']): string {
  if (v == null) return '—'
  if (unit === 'usd') return '$' + Math.round(v).toLocaleString('en-US')
  if (unit === 'hours') return v < 1 ? Math.round(v * 60) + 'm' : v < 48 ? (Math.round(v * 10) / 10) + 'h' : (Math.round((v / 24) * 10) / 10) + 'd'
  if (unit === 'stars') return v.toFixed(2)
  if (unit === 'pct') return Math.round(v) + '%'
  if (unit === 'sec') return v < 90 ? Math.round(v) + ' sec' : (Math.round((v / 60) * 10) / 10) + ' min'
  return String(v)
}

// BAND (board 9/10, Mia 12-17): a page can hand its eyebrow + title, and the strip draws the navy page band with ONLY
// those and the range picker in it; the KPIs sit below as white tiles on sand (one KPI style across the app).
export type KpiBoard = 'glitches' | 'claims' | 'reviews' | 'calls' | 'lost_found'
export function BoardKpis({ board, band }: { board: KpiBoard; band?: { eyebrow: string; title: string; right?: React.ReactNode } }) {
  const [preset, setPreset] = useState('7d')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [kpis, setKpis] = useState<Kpi[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (preset === 'custom' && (!from || !to)) return
    let live = true
    const qs = new URLSearchParams({ board, range: preset, ...(preset === 'custom' ? { from, to } : {}) })
    setErr('')
    fetch('/api/kpis/board?' + qs.toString(), { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (!live) return
      if (!j || !j.ok) { setErr((j && j.error) || 'Could not read the numbers.'); return }
      setKpis(j.kpis)
    }).catch(() => live && setErr('Could not read the numbers.'))
    return () => { live = false }
  }, [board, preset, from, to])
  const priorLabel = preset === 'today' ? 'yesterday' : preset === '30d' ? 'prior 30 days' : preset === 'custom' ? 'prior period' : 'prior 7 days'
  return (
    <section className="mb-4" aria-label="Key numbers">
      {band ? (
        <div className="rounded-2xl mb-4 bg-brand-800 text-white px-4 sm:px-6 py-5 flex items-end gap-4 flex-wrap">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/75">{band.eyebrow}</div>
            <h1 className="lh-display text-[28px] sm:text-[32px] leading-tight text-white uppercase">{band.title}</h1>
          </div>
          <div className="ml-auto max-w-full overflow-x-auto flex items-center gap-1 rounded-full bg-white/10 p-1 whitespace-nowrap" role="group" aria-label="Range">
            {PRESETS.map(p => (
              <button key={p.key} type="button" onClick={() => setPreset(p.key)} aria-pressed={preset === p.key}
                className={'px-3 py-1 rounded-full text-[12.5px] font-semibold ' + (preset === p.key ? 'bg-white text-brand-800' : 'text-white hover:bg-white/10')}>{p.label}</button>
            ))}
            {preset === 'custom' && (
              <span className="inline-flex items-center gap-1 text-[12.5px] text-white/85 px-1">
                <input type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label="From" className="rounded-lg px-2 py-0.5 bg-white text-ink" />
                to <input type="date" value={to} onChange={e => setTo(e.target.value)} aria-label="To" className="rounded-lg px-2 py-0.5 bg-white text-ink" />
              </span>
            )}
          </div>
          {band.right}
        </div>
      ) : (
      <div className="flex flex-wrap items-center gap-1.5 mb-2">
        {PRESETS.map(p => (
          <button key={p.key} type="button" onClick={() => setPreset(p.key)} aria-pressed={preset === p.key}
            className={'px-3 py-1 rounded-full text-[12.5px] font-semibold border ' + (preset === p.key ? 'bg-brand-700 border-brand-700 text-white' : 'bg-white border-line text-muted hover:text-ink')}>{p.label}</button>
        ))}
        {preset === 'custom' && (
          <span className="inline-flex items-center gap-1 text-[12.5px] text-muted">
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label="From" className="border border-line rounded-lg px-2 py-0.5 bg-white text-ink" />
            to <input type="date" value={to} onChange={e => setTo(e.target.value)} aria-label="To" className="border border-line rounded-lg px-2 py-0.5 bg-white text-ink" />
          </span>
        )}
        {err && <span className="text-[12.5px] text-muted ml-2">{err}</span>}
      </div>
      )}
      {band && err ? <p className="text-[12.5px] text-muted mb-2">{err}</p> : null}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
        {(kpis?.filter(k => !k.row) || Array.from({ length: board === 'reviews' ? 5 : 6 }).map((_, i) => ({ key: 'l' + i, label: '', value: null } as Kpi))).map(k => (
          <div key={k.key} className="bg-white border border-line rounded-2xl px-3.5 py-3 min-w-0" title={k.note || undefined}>
            {/* ONE KPI STYLE (Mia 12-17): number 28/700 navy, sentence-case label 14/600 slate that wraps, one meta line. */}
            <div className={'text-[28px] font-bold leading-none tabular-nums ' + (k.alert ? 'text-rose-700' : kpis && k.value == null ? 'text-slate-400' : 'text-brand-800')}>{kpis ? fmt(k.value, k.unit) : '…'}</div>
            <div className="mt-1.5 text-[14px] font-semibold text-slate-600 leading-snug">{k.label || ' '}</div>
            <div className="mt-0.5 text-[12px] text-muted leading-snug">
              {kpis && k.value == null ? (k.note ? 'Not tracked yet' : 'None in this range') : [k.sub, kpis && k.prior !== undefined ? fmt(k.prior, k.unit) + ' ' + priorLabel : ''].filter(Boolean).join(' · ')}
            </div>
          </div>
        ))}
      </div>
      {kpis && kpis.some(k => k.row === 'channels') && (
        <div className="mt-2 flex flex-wrap items-stretch gap-2" aria-label="Average rating by channel">
          {kpis.filter(k => k.row === 'channels').map(k => (
            <div key={k.key} className="bg-white border border-line rounded-xl px-3 py-1.5 flex items-baseline gap-2 min-w-0">
              <span className="text-[11.5px] font-semibold uppercase tracking-[0.12em] text-muted truncate">{k.label}</span>
              <span className="text-[15px] font-semibold text-ink">{fmt(k.value, k.unit)}</span>
              <span className="text-[12px] text-muted whitespace-nowrap">{k.value == null ? 'none in this range' : k.sub}{k.prior != null ? ' · ' + fmt(k.prior, k.unit) + ' ' + priorLabel : ''}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
