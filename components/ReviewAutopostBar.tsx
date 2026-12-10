'use client'
// The auto-post line on /reviews (Jon via Hospitality, 2026-12-10): is it on, how many went out today, a Pause
// anyone can press, and the last 50 posts and holds with the reason. Only Jon sees On / Off / Resume.
import { useCallback, useEffect, useState } from 'react'

type Entry = { at: string; reviewId: string; action: 'posted' | 'held' | 'failed'; reason?: string; stars?: number | null; channel?: string | null }
type State = { settings: { on: boolean; paused?: boolean; pausedBy?: string | null; dailyCap: number; holdMinutes: number; minStars: number }; today: number; log: Entry[]; canSwitch: boolean }

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })

export function ReviewAutopostBar() {
  const [s, setS] = useState<State | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const load = useCallback(() => { fetch('/api/reviews/autopost').then(r => (r.ok ? r.json() : null)).then(j => { if (j?.ok) setS(j) }).catch(() => {}) }, [])
  useEffect(() => { load() }, [load])
  if (!s) return null
  const act = async (action: string) => {
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/reviews/autopost', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.ok) setErr(j.message || j.error || 'Could not change it')
      load()
    } finally { setBusy(false) }
  }
  const st = s.settings
  const state = !st.on ? 'Off' : st.paused ? 'Paused' : 'On'
  const tone = !st.on ? 'text-muted' : st.paused ? 'text-amber-700' : 'text-emerald-700'
  const btn = 'px-2 py-0.5 rounded border border-line text-xs hover:bg-surface-2 disabled:opacity-50'
  return (
    <div className="mb-2 text-xs">
      <div className="flex items-center gap-2 flex-wrap">
        <span title={`Replies to reviews rated ${st.minStars}+ that pass every check post on their own at the next review sync, at least ${st.holdMinutes} minutes after drafting, up to ${st.dailyCap} a day. Lower ratings and anything that fails a check stay drafts for Jon.`}>
          Auto-post: <b className={tone}>{state}</b>{st.on ? ` · ${s.today}/${st.dailyCap} today` : ''}{st.paused && st.pausedBy ? ` (paused by ${st.pausedBy.split('@')[0]})` : ''}
        </span>
        {st.on && !st.paused && <button className={btn} disabled={busy} onClick={() => act('pause')}>Pause</button>}
        {s.canSwitch && st.on && st.paused && <button className={btn} disabled={busy} onClick={() => act('resume')}>Resume</button>}
        {s.canSwitch && !st.on && <button className={btn} disabled={busy} onClick={() => act('on')}>Turn on</button>}
        {s.canSwitch && st.on && <button className={btn} disabled={busy} onClick={() => act('off')}>Turn off</button>}
        {s.log.length > 0 && <button className="underline text-muted" onClick={() => setOpen(o => !o)}>{open ? 'Hide log' : `Log (${s.log.length})`}</button>}
        {err && <span className="text-rose-700">{err}</span>}
      </div>
      {open && (
        <ul className="mt-1 border border-line rounded p-2 max-h-60 overflow-y-auto space-y-0.5">
          {s.log.map((e, i) => (
            <li key={i}>
              <span className="text-muted">{when(e.at)}</span> · <b>{e.action}</b> · {e.stars == null ? '?' : e.stars}★ {e.channel || ''}{e.reason ? ` · ${e.reason}` : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
