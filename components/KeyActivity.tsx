'use client'
// What one API key pulled (Jon only; /api/api-keys/activity): a 7-day summary per endpoint, then the last 500 calls.
import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'

const et = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })

export default function KeyActivity({ id }: { id: string }) {
  const [d, setD] = useState<any>(null)
  useEffect(() => {
    let alive = true
    fetch('/api/api-keys/activity?id=' + encodeURIComponent(id), { cache: 'no-store' }).then(r => r.json()).then(j => { if (alive) setD(j) }).catch(() => { if (alive) setD({ ok: false, error: 'Could not load' }) })
    return () => { alive = false }
  }, [id])
  if (!d) return <div className="px-4 py-3 text-[12.5px] text-muted inline-flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Loading activity…</div>
  if (d.ready === false) return <div className="px-4 py-3 text-[12.5px] text-muted">The request log is not set up yet (its migration has not been applied).</div>
  if (!d.ok) return <div className="px-4 py-3 text-[12.5px] text-rose-700">{d.error || 'Could not load'}</div>
  return (
    <div className="px-4 py-3 bg-app/40 space-y-3 text-[12.5px]">
      <div>
        <div className="font-semibold text-ink mb-1">Last 7 days</div>
        {d.summary.length === 0 ? <p className="text-muted">No calls.</p> : (
          <table className="text-left"><thead><tr className="text-muted"><th className="pr-4 font-semibold">Endpoint</th><th className="pr-4 font-semibold">Calls</th><th className="pr-4 font-semibold">Rows</th><th className="font-semibold">Refused</th></tr></thead>
            <tbody>{d.summary.map((s: any) => <tr key={s.path}><td className="pr-4 font-mono">{s.path}</td><td className="pr-4 tabular-nums">{s.calls}</td><td className="pr-4 tabular-nums">{s.rows}</td><td className={'tabular-nums ' + (s.refused ? 'text-rose-700 font-semibold' : '')}>{s.refused}</td></tr>)}</tbody></table>
        )}
      </div>
      <div>
        <div className="font-semibold text-ink mb-1">Last {d.calls.length} calls (ET)</div>
        <div className="max-h-80 overflow-y-auto">
          <table className="text-left w-full"><thead className="sticky top-0 bg-app"><tr className="text-muted"><th className="pr-3 font-semibold">When</th><th className="pr-3 font-semibold">Endpoint</th><th className="pr-3 font-semibold">Query</th><th className="pr-3 font-semibold">Status</th><th className="font-semibold">Rows</th></tr></thead>
            <tbody>{d.calls.map((c: any, i: number) => <tr key={i} className="align-top"><td className="pr-3 whitespace-nowrap">{et(c.at)}</td><td className="pr-3 font-mono">{c.path}</td><td className="pr-3 font-mono break-all">{c.query || ''}</td><td className={'pr-3 tabular-nums ' + (c.status >= 400 ? 'text-rose-700 font-semibold' : '')}>{c.status}</td><td className="tabular-nums">{c.rows ?? ''}</td></tr>)}</tbody></table>
        </div>
      </div>
    </div>
  )
}
