'use client'
// KPI STRIP at the top of Glitches, Claims and Reviews (Jon 2026-12-17). Range: Today / Last 7 days (default) /
// 30 days / Custom; each number sits beside the prior period of the same length. A number the data can't support
// shows "—" and "Not tracked yet". Red only for an alert (missing receipts). Pillar: Absolute clarity.
import { useEffect, useState } from 'react'
import type { Kpi } from '@/lib/board-kpis-rules'

const PRESETS: { key: string; label: string }[] = [{ key: 'today', label: 'Today' }, { key: '7d', label: 'Last 7 days' }, { key: '30d', label: '30 days' }, { key: 'custom', label: 'Custom' }]

function fmt(v: number | null | undefined, unit?: Kpi['unit']): string {
  if (v == null) return '—'
  if (unit === 'usd') return '$' + Math.round(v).toLocaleString('en-US')
  if (unit === 'hours') return v < 1 ? Math.round(v * 60) + 'm' : v < 48 ? (Math.round(v * 10) / 10) + 'h' : (Math.round((v / 24) * 10) / 10) + 'd'
  if (unit === 'stars') return v.toFixed(2)
  if (unit === 'pct') return Math.round(v) + '%'
  return String(v)
}

export function BoardKpis({ board }: { board: 'glitches' | 'claims' | 'reviews' }) {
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
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
        {(kpis?.filter(k => !k.row) || Array.from({ length: board === 'reviews' ? 5 : 6 }).map((_, i) => ({ key: 'l' + i, label: '', value: null } as Kpi))).map(k => (
          <div key={k.key} className="bg-white border border-line rounded-2xl px-3.5 py-3 min-w-0" title={k.note || undefined}>
            <div className="text-[11.5px] font-semibold uppercase tracking-[0.12em] text-muted truncate">{k.label || ' '}</div>
            <div className={'mt-1 text-[22px] font-semibold leading-tight ' + (k.alert ? 'text-rose-600' : 'text-ink')}>{kpis ? fmt(k.value, k.unit) : '…'}</div>
            <div className="mt-0.5 text-[12px] text-muted truncate">
              {kpis && k.value == null ? (k.note ? 'Not tracked yet' : 'None in this range') : k.sub || ''}
            </div>
            {kpis && k.prior !== undefined && (
              <div className="text-[12px] text-muted truncate">{fmt(k.prior, k.unit)} {priorLabel}</div>
            )}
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
