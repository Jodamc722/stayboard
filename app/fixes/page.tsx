'use client'
// FIXES (Jon, 2026-12-19). Every "this is wrong" report from the Fix button, newest first: what the
// agent found and the fixes it proposed. Admins approve data fixes (applied and read back, with Undo)
// and code fixes (Claude builds them as a pull request). Anyone else sees their own reports.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Shell } from '@/components/Shell'
import { RefreshCw, Wrench } from 'lucide-react'
import { LeanHead, LeanTabs } from '@/components/lean'
import { FixRequestView, FIX_STATUS, openFix, type FixRequest } from '@/components/FixThis'

type TabKey = 'open' | 'building' | 'done' | 'all'
const OPEN = ['investigating', 'answered', 'needs_approval', 'failed']
const DONE = ['fixed', 'not_wrong', 'closed']

const when = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }

export default function FixesPage() {
  const [rows, setRows] = useState<FixRequest[]>([])
  const [admin, setAdmin] = useState(false)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [tab, setTab] = useState<TabKey>('open')
  const [openId, setOpenId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setErr('')
    try {
      const r = await fetch('/api/fix', { cache: 'no-store' }); const j = await r.json()
      if (!r.ok) throw new Error(j.error || 'Could not load')
      setRows(j.requests || []); setAdmin(!!j.admin)
    } catch (e: any) { setErr(e.message) } finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])
  // Something still being checked: look again shortly.
  useEffect(() => {
    if (!rows.some(r => r.status === 'investigating')) return
    const t = setTimeout(load, 5000); return () => clearTimeout(t)
  }, [rows, load])

  const shown = useMemo(() => rows.filter(r => tab === 'all' ? true : tab === 'open' ? OPEN.includes(r.status) : tab === 'building' ? r.status === 'building' : DONE.includes(r.status)), [rows, tab])
  const n = (k: TabKey) => rows.filter(r => k === 'open' ? OPEN.includes(r.status) : k === 'building' ? r.status === 'building' : DONE.includes(r.status)).length
  const replace = (r: FixRequest | null) => { if (r) setRows(rows.map(x => x.id === r.id ? { ...x, ...r } : x)) }

  return (
    <Shell>
      <LeanHead title="Fixes" icon={<Wrench size={18} />} sub={admin ? 'Wrong numbers reported with the Fix button, what the agent found, and the fixes waiting for your OK.' : 'What you reported with the Fix button and what the agent found.'}>
        <button onClick={openFix} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-brand-700 text-white text-[12.5px] font-semibold"><Wrench size={13} /> Report something</button>
        <button onClick={load} aria-label="Refresh" className="w-8 h-8 grid place-items-center rounded-lg border border-line text-muted hover:text-ink"><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /></button>
      </LeanHead>
      <LeanTabs value={tab} onChange={k => setTab(k as TabKey)} tabs={[
        { key: 'open', label: 'Open', n: n('open') || null },
        { key: 'building', label: 'Code being built', n: n('building') || null },
        { key: 'done', label: 'Done', n: n('done') || null },
        { key: 'all', label: 'All' },
      ]} />
      {err && <p className="text-[13px] text-rose-700 mt-3">{err}</p>}
      {!loading && !shown.length && <p className="text-[13px] text-muted mt-4">Nothing here. Tap Fix at the top of any page when a number looks wrong.</p>}
      <div className="mt-3 space-y-2 max-w-3xl">
        {shown.map(r => {
          const st = FIX_STATUS[r.status] || FIX_STATUS.answered
          const isOpen = openId === r.id
          return (
            <div key={r.id} className="rounded-2xl border border-line bg-white">
              <button className="w-full text-left px-4 py-3 flex items-start gap-3" onClick={() => setOpenId(isOpen ? null : r.id)}>
                <div className="flex-1 min-w-0">
                  <div className="text-[13.5px] font-semibold text-ink line-clamp-2">{r.message}</div>
                  <div className="text-[11.5px] text-muted mt-0.5">{r.page_label || r.page_path || 'Unknown page'} · {(r.reporter || '').split('@')[0]} · {when(r.created_at)}</div>
                  {!isOpen && r.finding?.summary && <div className="text-[12.5px] text-ink/80 mt-1 line-clamp-2">{r.finding.summary}</div>}
                </div>
                <span className={'shrink-0 text-[11px] font-semibold rounded-full px-2 py-0.5 ' + st.tone}>{st.label}</span>
              </button>
              {isOpen && <div className="px-4 pb-4"><FixRequestView req={r} admin={admin} onChange={replace} /></div>}
            </div>
          )
        })}
      </div>
    </Shell>
  )
}
