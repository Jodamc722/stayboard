'use client'
// OPS DESK RETHINK, PIECE 2 (Jon 12-18 20:42Z: "I don't know if any of the pushes actually took place"): the one place
// the desk says what is staged and what reached Breezeway. "N changes not pushed" + Push, and under it the last push
// ("Last push 3:12 PM by Ana · 14 of 15 in Breezeway"). Push → /api/one-page/push (guard again, then Breezeway).
import { useEffect, useState } from 'react'
import { UploadCloud, RefreshCw } from 'lucide-react'

const NAVY = '#0A175F', SAND = '#F3EADB', RED = '#B42318'
type Failed = { taskId: string; name: string; reason: string }

export function DeskPushBar({ market, pending: given, lastPush: givenLast, onPushed, refresh = 0, floatWhenPending = false }: { market: string; pending?: number; lastPush?: string; onPushed: (text: string) => void; refresh?: number; floatWhenPending?: boolean }) {
  const [busy, setBusy] = useState(false)
  // Without counts from the caller (the Scheduler's Day view, the calendar), the bar reads its own.
  const [own, setOwn] = useState<{ pending: number; lastPush?: string } | null>(null)
  useEffect(() => {
    if (given != null) return
    fetch('/api/one-page/push?market=' + encodeURIComponent(market), { cache: 'no-store' }).then(r => r.json()).then(j => setOwn(j && j.ok ? { pending: j.pending || 0, lastPush: j.lastPush } : null)).catch(() => setOwn(null))
  }, [market, given, refresh, busy])
  const pending = given ?? own?.pending ?? 0, lastPush = givenLast ?? own?.lastPush
  const [failed, setFailed] = useState<Failed[]>([])
  // Tasks this push CANCELLED (only the owner's /ops push stages cancels): Undo reopens each one in Breezeway.
  const [gone, setGone] = useState<{ taskId: string; name: string; state?: 'busy' | 'back' | 'error' }[]>([])
  const reopen = async (id: string) => {
    setGone(g => g.map(x => (x.taskId === id ? { ...x, state: 'busy' } : x)))
    const r = await fetch('/api/one-page/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: id, reopen: true }) }).catch(() => null)
    const ok = !!r?.ok && !!(await r.json().catch(() => null))?.ok
    setGone(g => g.map(x => (x.taskId === id ? { ...x, state: ok ? 'back' : 'error' } : x)))
    if (ok) onPushed('Reopened in Breezeway')
  }
  const push = async () => {
    setBusy(true); setFailed([]); setGone([])
    try {
      const r = await fetch('/api/one-page/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ market }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j) { onPushed('Push failed. Nothing was lost: the changes are still staged.'); return }
      setFailed(Array.isArray(j.failed) ? j.failed : [])
      setGone(Array.isArray(j.cancelled) ? j.cancelled : [])
      onPushed(j.error ? String(j.error) : `${j.pushed} of ${j.tried} sent to Breezeway` + (j.failed?.length ? ` · ${j.failed.length} need a look` : ''))
    } catch { onPushed('Push failed. Nothing was lost: the changes are still staged.') } finally { setBusy(false) }
  }
  return (
    <section className={(floatWhenPending && pending ? 'fixed inset-x-3 bottom-3 z-30 shadow-lg sm:static sm:shadow-none ' : '') + "rounded-xl border px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1"} style={{ borderColor: pending ? NAVY : '#E6E1D8', background: pending ? SAND : '#FFFFFF' }} aria-label="Push">
      <span className="text-[13px] font-semibold" style={{ color: NAVY }}>{pending ? `${pending} change${pending === 1 ? '' : 's'} not pushed` : 'Everything is in Breezeway'}</span>
      {lastPush ? <span className="text-[12px] text-slate-600">{lastPush}</span> : null}
      {pending ? <button onClick={push} disabled={busy} className="ml-auto inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-semibold text-white disabled:opacity-50" style={{ background: NAVY }}>
        {busy ? <RefreshCw size={14} className="animate-spin" /> : <UploadCloud size={14} />} Push {pending} to Breezeway</button> : null}
      {gone.length ? <ul className="basis-full text-[12px]" style={{ color: NAVY }}>{gone.slice(0, 5).map(g => <li key={g.taskId} className="flex items-center gap-2">Cancelled: {g.name}
        {g.state === 'back' ? <span>· reopened</span> : g.state === 'error' ? <span style={{ color: RED }}>· could not reopen, do it in Breezeway</span> : <button onClick={() => reopen(g.taskId)} disabled={g.state === 'busy'} className="font-semibold underline">Undo</button>}</li>)}</ul> : null}
      {failed.length ? <ul className="basis-full text-[12px]" style={{ color: RED }}>{failed.slice(0, 5).map(f => <li key={f.taskId}>{f.name}: {f.reason}</li>)}</ul> : null}
    </section>)
}
