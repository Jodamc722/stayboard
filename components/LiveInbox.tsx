'use client'
// THE LIVE INBOX (Jon, 2026-10-06: "revamp our inbox to be more live and more real raw data").
//
// The page renders once from lib/inbox-data; from then on this keeps it current by itself. Every
// 30 seconds while the tab is visible (and the moment you come back to it) it asks
// /api/messages/live, which pulls Guesty's own inbox and the posts of any thread that moved, then
// returns the whole list again. Nothing reloads, scroll and the open thread stay put; a thread that
// moved since you last looked flashes so the eye goes to it.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Suspense } from 'react'
import { LeanHead, Pill } from '@/components/lean'
import { SyncNowButton } from '@/components/SyncNowButton'
import { Settings2 } from 'lucide-react'
import { UnifiedInbox } from '@/components/UnifiedInbox'
import { itemKey } from '@/components/MessagesInbox'
import type { InboxData } from '@/lib/inbox-data'

const POLL_MS = 30_000
// INSTANT (2026-11-12, lib/guesty-webhooks): when Guesty tells us about every message the moment it lands, the
// page only needs to re-read OUR copy — every 10 seconds, cheap — and asks Guesty itself every 2 minutes as a
// safety net.
const LOCAL_MS = 10_000
const PULL_INSTANT_MS = 120_000
type Instant = { connected: boolean; alerts: boolean; canConnect: boolean; lastEventAt: string | null; signed: boolean }

const ago = (iso: string | null, now: number) => {
  if (!iso) return 'never'
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (s < 10) return 'just now'
  if (s < 60) return s + 's ago'
  const m = Math.round(s / 60)
  return m < 60 ? m + 'm ago' : Math.round(m / 60) + 'h ago'
}

/**
 * "12s ago", ticking by itself. The clock used to be state on the whole page, so every five
 * seconds the list, the open thread and the reply box all re-rendered to move one label.
 */
function Ago({ iso }: { iso: string | null }) {
  const [now, setNow] = useState(0)
  useEffect(() => { setNow(Date.now()); const c = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(c) }, [])
  // Nothing until mounted: the server cannot know the reader's "now".
  return <span suppressHydrationWarning>{now ? ago(iso, now) : ''}</span>
}

export function LiveInbox({ initial, me, v }: { initial: InboxData; me?: { email: string; name: string }
  /** The fingerprint of `initial` (lib/inbox-data inboxVersion): the first poll of an unchanged list answers in one line. */
  v?: string }) {
  const [data, setData] = useState<InboxData>(initial)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [moved, setMoved] = useState<Set<string>>(new Set())
  const seen = useRef<Record<string, string>>(Object.fromEntries(initial.items.map(it => [itemKey(it), it.at])))
  // Answers can come back out of order (a slow Guesty pull, then a quick local re-read): only the
  // newest ask may write.
  const asked = useRef(0)
  // The fingerprint of the list on screen: sent back so an unchanged list is not downloaded again.
  const ver = useRef(v || '')
  // The inbox version stamp of that list (lib/inbox-stamp): the 10-second check sends it, and an unmoved stamp answers in one line.
  const stampRef = useRef('')

  /** `pull: false` re-reads our own copy only — after a reply or a mark, where Guesty has nothing new to say. */
  const refresh = useCallback(async (pull: boolean = true, check: boolean = false) => {
    // A hidden tab keeps reading our own copy only when this person asked to be alerted (desktop alerts need it).
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible' && !(alertsRef.current && !pull)) return
    const mine = ++asked.current
    // Only a real Guesty pull shows "pulling…" — the 10-second re-reads of our own copy are silent, so the header
    // does not blink all day.
    if (pull) setBusy(true)
    try {
      const qs = [pull ? '' : 'pull=0', ver.current ? 'v=' + encodeURIComponent(ver.current) : '', !pull && check && stampRef.current ? 'stamp=' + encodeURIComponent(stampRef.current) : ''].filter(Boolean).join('&')
      const r = await fetch('/api/messages/live' + (qs ? '?' + qs : ''), { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error(j?.error || 'Could not reach the inbox.')
      if (mine !== asked.current) return
      // Nothing has changed the inbox since the last full read: leave everything as it is.
      if (j.same) return
      if (j.stamp != null) stampRef.current = String(j.stamp)
      if (j.unchanged) {
        // Same list: move the clock and the header pills, leave every row (and the open thread) alone.
        setData(d => ({ ...d, now: j.now, header: j.header }))
        if (pull) setErr(j.pull?.error ? 'Guesty: ' + j.pull.error : '')
        return
      }
      ver.current = String(j.v || '')
      // What moved since the last look: a new thread, or a newer last message on one we had.
      const fresh = new Set<string>()
      for (const it of j.items as InboxData['items']) {
        const k = itemKey(it), was = seen.current[k]
        if (was && it.at > was) fresh.add(k)
        if (!was && Object.keys(seen.current).length) fresh.add(k)
        seen.current[k] = it.at
      }
      if (fresh.size) { setMoved(fresh); setTimeout(() => setMoved(new Set()), 8000) }
      // DESKTOP ALERT: a guest's new message, when this person turned alerts on and is not looking at the inbox.
      if (fresh.size && alertsRef.current && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted' && (document.visibilityState !== 'visible' || !document.hasFocus())) {
        for (const it of j.items as InboxData['items']) {
          const k = itemKey(it)
          if (!fresh.has(k) || it.kind !== 'guesty' || it.c.last?.who !== 'guest') continue
          try {
            const n = new Notification((it.c.guest_name || 'A guest') + ' wrote', { body: String(it.c.last?.text || it.c.last_message_preview || '').slice(0, 180), tag: k })
            n.onclick = () => { window.focus(); const u = new URL(window.location.href); u.searchParams.set('open', k); window.location.href = u.toString() }
          } catch { /* a browser that refuses is fine */ }
        }
      }
      setData({ items: j.items, unitById: j.unitById, waiting: j.waiting, lastResponderById: j.lastResponderById, now: j.now, header: j.header, state: j.state || {} })
      if (pull) setErr(j.pull?.error ? 'Guesty: ' + j.pull.error : '')
    } catch (e: any) { if (mine === asked.current) setErr(String(e?.message || e)) }
    finally { setBusy(b => (mine === asked.current ? false : b)) }
  }, [])
  const changed = useCallback(() => { refresh(false) }, [refresh])

  // Instant messages + my alerts (lib/guesty-webhooks, /api/messages/instant).
  const [inst, setInst] = useState<Instant | null>(null)
  const alertsRef = useRef(false)
  const [instBusy, setInstBusy] = useState(false)
  useEffect(() => {
    fetch('/api/messages/instant', { cache: 'no-store' }).then(r => r.json()).then(j => { if (j?.ok) { setInst(j); alertsRef.current = !!j.alerts } }).catch(() => {})
  }, [])
  const toggleAlerts = async () => {
    if (!inst || instBusy) return
    const on = !inst.alerts
    if (on && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission() } catch { /* fine */ } }
    setInstBusy(true)
    try { const j = await (await fetch('/api/messages/instant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'alerts', on }) })).json(); if (j?.ok) { setInst({ ...inst, alerts: on }); alertsRef.current = on } else setErr(j?.error || 'Could not save.') }
    finally { setInstBusy(false) }
  }
  const connectInstant = async () => {
    if (!inst || instBusy) return
    if (!confirm('Turn on instant messages?\n\nThis adds one webhook to the Guesty account so Guesty tells Lighthouse the moment a guest writes (new message and message-sent events only). It can be turned off here at any time.')) return
    setInstBusy(true)
    try { const j = await (await fetch('/api/messages/instant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'connect' }) })).json(); if (j?.ok) setInst({ ...inst, connected: true, signed: !!j.signed }); else setErr(j?.error || 'Guesty did not take the subscription.') }
    finally { setInstBusy(false) }
  }

  useEffect(() => {
    // First live pull straight away: the server render read our copy; this asks Guesty.
    const instant = !!inst?.connected
    // With instant on, our copy is already Guesty's (pushed within seconds): opening or returning to the page reads
    // it — fast — and leaves Guesty itself to the 2-minute safety pull. Before `inst` is known, read ours first too.
    refresh(inst === null || instant ? false : true)
    const t = setInterval(() => { refresh() }, instant ? PULL_INSTANT_MS : POLL_MS)
    // With instant on (or alerts on), our own copy is re-read often — it is where Guesty's pushes land.
    const l = instant || inst?.alerts ? setInterval(() => { refresh(false, true) }, instant ? LOCAL_MS : POLL_MS) : null
    const onVis = () => { if (document.visibilityState === 'visible') refresh(!instant) }
    document.addEventListener('visibilitychange', onVis)
    return () => { clearInterval(t); if (l) clearInterval(l); document.removeEventListener('visibilitychange', onVis) }
  }, [refresh, inst?.connected, inst?.alerts])

  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const off = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc) }
  }, [menu])
  const h = data.header
  return (
    <>
      <LeanHead title="Inbox">
        {/* One number up top (2026-11-12 "make it simple"): who is waiting. Reply time and the 1-hour rate sit in its hover. */}
        <Pill tone={h.waiting.tone} title={h.waiting.title + ' · ' + h.reply.label + ' median reply (' + h.reply.title + ') · ' + h.within1h.label + ' (' + h.within1h.title + ')'}>{h.waiting.label}</Pill>
        <button onClick={() => { refresh() }} title={(err ? err + ' · ' : '') + h.threadsTitle + (inst?.connected ? ' · instant: Guesty tells Lighthouse the moment a guest writes' : ' · pulled from Guesty every 30 seconds while this page is open') + ' — click to pull now'}
          className={'inline-flex items-center gap-1.5 text-[11.5px] font-semibold rounded-full px-2 py-0.5 border ' + (err ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800')}>
          <span className="relative inline-flex w-2 h-2">
            {!err && <span className={'absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 ' + (busy ? 'animate-ping' : '')} />}
            <span className={'relative inline-flex rounded-full w-2 h-2 ' + (err ? 'bg-amber-500' : 'bg-emerald-500')} />
          </span>
          {err ? 'Live paused' : inst?.connected ? '⚡ Live' : 'Live'} · {busy ? 'pulling…' : <Ago iso={h.syncedAt} />}
        </button>
        {/* THE CONTROLS, TUCKED AWAY (inbox plan, Phase 0, 2026-12-09): the header keeps the waiting pill and the live dot;
            instant, alerts and the full Guesty sync sit behind one small settings button. */}
        <div className="relative" ref={menuRef}>
          <button onClick={() => setMenu(m => !m)} aria-expanded={menu} aria-label="Inbox settings" title="Inbox settings: live updates, alerts, full sync"
            className={'inline-flex items-center gap-1 text-[11.5px] font-semibold rounded-full px-2 py-0.5 border ' + (menu ? 'border-ink/30 bg-app text-ink' : 'border-line bg-white text-muted hover:text-ink')}>
            <Settings2 size={12} />{inst?.alerts ? <span aria-hidden>🔔</span> : null}
          </button>
          {menu ? (
            <div className="absolute right-0 top-full mt-1 z-30 w-72 rounded-xl border border-line bg-white shadow-lg p-2 space-y-1.5 text-[12px]">
              <div className="flex items-center gap-2 px-1">
                <span className="min-w-0 flex-1"><b className="text-ink">Live updates</b><span className="block text-muted text-[11px]">{inst?.connected ? 'Guesty sends each new guest message to Lighthouse the moment it arrives.' : 'Lighthouse checks Guesty for new messages every 30 seconds while this page is open.'}</span></span>
                {inst && !inst.connected && inst.canConnect ? <button onClick={connectInstant} disabled={instBusy} className="shrink-0 text-[11.5px] font-semibold rounded-full px-2 py-0.5 border border-line bg-white text-ink hover:bg-app disabled:opacity-50">Turn on</button> : null}
              </div>
              {inst ? (
                <div className="flex items-center gap-2 px-1">
                  <span className="min-w-0 flex-1"><b className="text-ink">Alert me</b><span className="block text-muted text-[11px]">{inst.alerts ? 'Every new guest message, in the bell and as a desktop notification.' : "Off: alerts only for conversations you've taken."}</span></span>
                  <button onClick={toggleAlerts} disabled={instBusy} aria-pressed={inst.alerts}
                    className={'shrink-0 text-[11.5px] font-semibold rounded-full px-2 py-0.5 border disabled:opacity-50 ' + (inst.alerts ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line bg-white text-muted hover:text-ink')}>{inst.alerts ? '🔔 On' : '🔕 Off'}</button>
                </div>
              ) : null}
              <div className="flex items-center gap-2 px-1 pt-1.5 border-t border-line/60">
                <span className="min-w-0 flex-1"><b className="text-ink">Full sync</b><span className="block text-muted text-[11px]">Re-imports reservations, properties and all conversations from Guesty. Use it if something looks missing.</span></span>
                <SyncNowButton />
              </div>
            </div>
          ) : null}
        </div>
      </LeanHead>
      {/* useSearchParams in UnifiedInbox needs a Suspense boundary. */}
      <Suspense fallback={null}>
        <UnifiedInbox items={data.items} unitById={data.unitById} waiting={data.waiting} lastResponderById={data.lastResponderById} now={data.now} moved={moved}
          state={data.state} me={me} onChanged={changed} />
      </Suspense>
    </>
  )
}
