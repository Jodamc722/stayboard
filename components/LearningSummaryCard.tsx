'use client'
// THE LEARNING SUMMARY (Learning system PR 1): is the team's teaching sticking? Read-only, last 7 days against
// the 7 before. The one action is Undo on the latest memory fade-out, which puts every row of that run back.
import { useCallback, useEffect, useState } from 'react'

type Pair = { now: number | null; before: number | null }
type S = {
  newMemories: Pair; pending: number | null; usedPct: number | null; practiceMatchPct: Pair; chatsRated: Pair; outcomesKnown: Pair
  events: { agent: string; action: string; n: number }[]; capDrops: Record<string, number>; lastFade: { at: string; count: number; undone: boolean } | null
}
const fmt = (n: number | null, pct = false) => (n == null ? '—' : pct ? `${n}%` : n.toLocaleString())
const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })

export function LearningSummaryCard({ canEdit }: { canEdit?: boolean }) {
  const [s, setS] = useState<S | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const load = useCallback(() => { fetch('/api/learning/summary').then(r => (r.ok ? r.json() : null)).then(j => { if (j?.ok) setS(j) }).catch(() => {}) }, [])
  useEffect(() => { load() }, [load])
  if (!s) return null
  const Tile = ({ label, p, pct, single }: { label: string; p?: Pair; pct?: boolean; single?: number | null }) => (
    <div className="rounded-lg border border-line px-3 py-2 min-w-[120px]">
      <div className="text-[11px] text-muted">{label}</div>
      <div className="text-[16px] font-semibold text-ink">{fmt(p ? p.now : single ?? null, pct)}</div>
      {p && <div className="text-[11px] text-muted">week before: {fmt(p.before, pct)}</div>}
    </div>
  )
  const undo = async () => {
    if (!s.lastFade || !window.confirm(`Bring back the ${s.lastFade.count} memories faded on ${when(s.lastFade.at)}?`)) return
    setBusy(true); setNote('')
    try {
      const r = await fetch('/api/eve/memory-audit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'undo_fade', at: s.lastFade.at }) })
      const d = await r.json().catch(() => ({}))
      setNote(r.ok && d.ok ? `Restored ${d.restored}.` : d.error || 'Could not undo.')
      load()
    } finally { setBusy(false) }
  }
  const drops = Object.entries(s.capDrops)
  return (
    <div className="rounded-xl border border-line p-3 mb-4">
      <div className="text-[13px] font-semibold text-ink">Learning: last 7 days</div>
      <div className="flex flex-wrap gap-2 mt-2">
        <Tile label="New memories" p={s.newMemories} />
        <Tile label="Waiting to be confirmed" single={s.pending} />
        <Tile label="Memories ever used in an answer" single={s.usedPct} pct />
        <Tile label="Practice match" p={s.practiceMatchPct} pct />
        <Tile label="Chats rated" p={s.chatsRated} />
        <Tile label="Desk tasks finished" p={s.outcomesKnown} />
      </div>
      <div className="text-[12px] text-muted mt-2">
        {s.events.length ? <>Team feedback logged: {s.events.slice(0, 8).map(e => `${e.agent} ${e.action} ${e.n}`).join(' · ')}</> : 'No team feedback logged yet this week.'}
        {drops.length > 0 && <> · Dropped at the daily cap: {drops.map(([o, n]) => `${o} ${n}`).join(', ')}</>}
      </div>
      {s.lastFade && (
        <div className="text-[12px] text-muted mt-1">
          Last fade-out {when(s.lastFade.at)}: {s.lastFade.count} unconfirmed, never-used memories {s.lastFade.undone ? '(undone)' : ''}
          {canEdit && !s.lastFade.undone && s.lastFade.count > 0 && <button disabled={busy} onClick={undo} className="ml-2 underline">Undo</button>}
          {note && <span className="ml-2">{note}</span>}
        </div>
      )}
    </div>
  )
}
