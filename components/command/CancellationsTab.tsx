'use client'
// TODAY → CANCELLATIONS (Jon, 2026-12-23: "also add to today page as a tab"). The stays the cancellation watch caught
// (lib/cancel-watch.ts), newest first, with what it means on the ground: an arrival that is no longer coming, and a
// departure clean still sitting in Breezeway for a stay that will not happen.
import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'

type Row = { id: string; at: string; unit: string; market: string; guest: string; checkIn: string; checkOut: string; nights: number | null; source: string; code: string; total: number | null; cleanTaskDate: string | null; posted: boolean }
const fmt = (d: string) => { const t = new Date(d.slice(0, 10) + 'T12:00:00Z'); return isNaN(+t) ? d : t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) }
const when = (iso: string) => { const t = new Date(iso); return isNaN(+t) ? '' : t.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) }
const todayEt = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

export function CancellationsTab({ onCount }: { onCount?: (n: number) => void }) {
  const [days, setDays] = useState(7)
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const [market, setMarket] = useState('')
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let dead = false
    setErr('')
    fetch('/api/cancellations?days=' + days, { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (dead) return
      if (j && j.ok) { setRows(j.rows || []); onCount?.((j.rows || []).length) } else setErr((j && j.error) || 'Could not read cancellations.')
    }).catch(() => { if (!dead) setErr('Could not read cancellations.') })
    return () => { dead = true }
  }, [days, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  const today = todayEt()
  const markets = Array.from(new Set((rows || []).map(r => r.market).filter(Boolean))).sort()
  const shown = (rows || []).filter(r => !market || r.market === market)
  return (
    <div className="rounded-xl border border-line bg-white">
      <div className="flex items-center gap-2 flex-wrap px-3 py-2 border-b border-line">
        <span className="text-[13px] font-bold text-ink">Cancellations</span>
        <span className="text-[11.5px] text-muted">{rows ? shown.length + ' in the last ' + days + ' days' : 'reading…'}</span>
        <div className="inline-flex rounded-lg border border-line overflow-hidden text-[11.5px] font-semibold ml-2">
          {[1, 7, 30].map(d => <button key={d} onClick={() => setDays(d)} aria-pressed={days === d} className={'px-2 py-1 ' + (days === d ? 'bg-brand-800 text-white' : 'text-muted hover:text-ink')}>{d === 1 ? 'Today' : d + ' days'}</button>)}
        </div>
        {markets.length > 1 && <div className="inline-flex rounded-lg border border-line overflow-hidden text-[11.5px] font-semibold">
          {[''].concat(markets).map(m => <button key={m || 'all'} onClick={() => setMarket(m)} aria-pressed={market === m} className={'px-2 py-1 ' + (market === m ? 'bg-brand-800 text-white' : 'text-muted hover:text-ink')}>{m || 'All'}</button>)}
        </div>}
        <button onClick={() => setTick(t => t + 1)} className="ml-auto p-1.5 rounded-lg border border-line text-muted hover:text-ink" aria-label="Refresh"><RefreshCw size={13} /></button>
      </div>
      {err ? <p className="px-3 py-3 text-[12.5px] text-rose-700">{err}</p> : null}
      {rows && !shown.length && !err ? <p className="px-3 py-4 text-[12.5px] text-muted">No cancellations caught in this window.</p> : null}
      {shown.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead><tr className="text-left text-[10.5px] uppercase tracking-wide text-muted border-b border-line">
              <th className="px-3 py-1.5">Canceled</th><th className="px-3 py-1.5">Unit</th><th className="px-3 py-1.5">Guest</th><th className="px-3 py-1.5">Stay</th><th className="px-3 py-1.5">Channel</th><th className="px-3 py-1.5 text-right">Total</th><th className="px-3 py-1.5">On the ground</th>
            </tr></thead>
            <tbody>{shown.map(r => {
              const soon = r.checkIn <= today ? 'In house / today' : (Date.parse(r.checkIn) - Date.parse(today)) / 86400000 <= 2 ? 'Arriving within 2 days' : ''
              return (
                <tr key={r.id} className="border-b border-line last:border-0 align-top">
                  <td className="px-3 py-1.5 whitespace-nowrap text-muted">{when(r.at)}{r.posted ? <span className="ml-1 text-[10px] text-emerald-700" title="Posted to the market housekeeping room">· Slack</span> : null}</td>
                  <td className="px-3 py-1.5 font-semibold text-ink whitespace-nowrap">{r.unit}<span className="block text-[10.5px] font-normal text-muted">{r.market}</span></td>
                  <td className="px-3 py-1.5">{r.guest || '—'}{r.code ? <span className="block text-[10.5px] text-muted">{r.code}</span> : null}</td>
                  <td className="px-3 py-1.5 whitespace-nowrap">{fmt(r.checkIn)} → {fmt(r.checkOut)}{r.nights ? <span className="text-muted"> · {r.nights} nt</span> : null}</td>
                  <td className="px-3 py-1.5">{r.source || '—'}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{r.total != null ? '$' + Math.round(r.total).toLocaleString('en-US') : '—'}</td>
                  <td className="px-3 py-1.5">
                    {soon ? <span className="inline-block rounded-full bg-amber-100 text-amber-800 px-1.5 text-[10.5px] font-semibold mr-1">{soon}</span> : null}
                    {r.cleanTaskDate ? <span className="inline-block rounded-full bg-rose-100 text-rose-700 px-1.5 text-[10.5px] font-semibold">Clean still in Breezeway · {fmt(r.cleanTaskDate)}</span> : null}
                    {!soon && !r.cleanTaskDate ? <span className="text-muted">—</span> : null}
                  </td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>
      ) : null}
    </div>
  )
}
