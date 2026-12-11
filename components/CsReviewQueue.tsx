'use client'
// The /cs-review queue: claims and glitches waiting on Customer Service, and its Flags and Denies nobody has overridden.
import { useEffect, useState } from 'react'
import { LeanHead, Pill, LeanEmpty } from '@/components/lean'
import { CS_VERDICT_LABEL } from '@/lib/cs-review'

const TONE: Record<string, 'slate' | 'amber' | 'rose'> = { open: 'slate', flagged: 'amber', denied: 'rose' }
const when = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) }

export function CsReviewQueue() {
  const [rows, setRows] = useState<any[]>([])
  const [ready, setReady] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [tab, setTab] = useState<'all' | 'open' | 'held'>('all')
  useEffect(() => {
    fetch('/api/cs-review?queue=1', { cache: 'no-store' }).then(r => r.json())
      .then(j => { if (j?.ok) { setRows(j.rows || []); setReady(j.ready !== false) } setLoaded(true) }).catch(() => setLoaded(true))
  }, [])
  const open = rows.filter(r => r.verdict === 'open'), held = rows.filter(r => r.verdict !== 'open')
  const list = tab === 'open' ? open : tab === 'held' ? held : rows
  return (
    <div>
      <LeanHead title="CS review" sub="Claims and glitches waiting on Customer Service, and its suggestions nobody has overridden">
        <Pill tone={tab === 'all' ? 'brand' : 'slate'} onClick={() => setTab('all')}>All {rows.length}</Pill>
        <Pill tone={tab === 'open' ? 'brand' : 'slate'} onClick={() => setTab('open')}>Not reviewed {open.length}</Pill>
        <Pill tone={tab === 'held' ? 'brand' : 'amber'} onClick={() => setTab('held')}>Flag or Deny {held.length}</Pill>
      </LeanHead>
      {!loaded ? <LeanEmpty>Loading…</LeanEmpty>
        : !ready ? <LeanEmpty>The CS review table is not set up yet (migration 197).</LeanEmpty>
        : !list.length ? <LeanEmpty>Nothing waiting.</LeanEmpty>
        : (
          <ul className="divide-y divide-line/60 rounded-2xl border border-line bg-white">
            {list.map(r => (
              <li key={r.entity_type + r.entity_id}>
                <a href={r.link} className="flex items-center gap-2 px-3 py-2.5 hover:bg-slate-50 flex-wrap">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-muted w-14 shrink-0">{r.entity_type}</span>
                  <span className="text-[13px] font-semibold text-ink flex-1 min-w-0 truncate">{r.title || r.entity_id}</span>
                  {r.state && <span className="text-[11.5px] text-muted">{r.state}</span>}
                  <Pill tone={TONE[r.verdict] || 'slate'}>{CS_VERDICT_LABEL[r.verdict] || r.verdict}</Pill>
                  <span className="text-[11.5px] text-muted w-14 text-right">{when(r.created_at)}</span>
                </a>
                {r.brief && <p className="px-3 pb-2.5 -mt-1 text-[12.5px] text-muted line-clamp-2">{r.brief}</p>}
              </li>
            ))}
          </ul>
        )}
    </div>
  )
}
