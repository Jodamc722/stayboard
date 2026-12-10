'use client'
// THE BULLETIN SCREENSAVER (Jon, 2026-12-09: "Pop up is bad, make it more of like a screensaver mode").
// One full-screen ambient view: dark, big type, one scene at a time with slow cross-fades, a clock top
// left and "updated" bottom right. It starts from the band on Today (tap, the Screensaver button, or
// idle time) and ends on any key, click, tap or real mouse move. /bulletin/live is this view for
// leaders in its own window; /bulletin/tv is this view with team scenes only, for the office TV.
// Which scenes, the idle setting, dismiss and drift rules: lib/bulletin-saver.ts (tested).
// The scene LOOK is a first pass; the approved mockup restyles it (Bulletin thread, 2026-12-10).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { TODAY_URL, type TodayRes } from './BulletinSections'
import { scenesFor, shouldDismiss, driftAt, clockParts, SCENE_SECONDS, type SaverMode, type SceneKey } from '@/lib/bulletin-saver'
import { changeText, greeting } from '@/lib/bulletin-today'
import { cleanText } from '@/lib/api-v1-text'

const BOARD_URL = '/api/command/bulletin'
const LIVE_URL = '/api/command/bulletin/live'
const wall = (s: any, max: number) => String(cleanText(String(s || '').slice(0, max)) || '')

type Board = { posts?: { id: string; kind: string; title?: string; body?: string; review?: { text: string; guest: string; unit: string } }[]; quote?: { q: string; a: string } }
type Live = {
  ok: boolean; asOf: string; live: { tone: 'green' | 'amber'; old: string[] }
  phones: { inbound: number; answered: number; missed: number; medianAnswerSec: number | null; longestAnswerSec: number | null; notCalledBack: { id: string; who: string; ageMin: number }[] }
  messages: { waiting: number; oldestWaitMin: number | null; medianFirstMin: number | null; withinSla: number | null; slaCount: number }
  people: { rows: { name: string; status: 'working' | 'available' | 'break' | 'not_in' | 'done'; detail: string; minutes?: number; team?: boolean }[] }
  sources?: { source: string; at: string | null }[]
}

const mins = (m: number | null | undefined) => m == null ? '–' : m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
const secs = (s: number | null | undefined) => s == null ? '–' : s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's'
const hm = (iso?: string | null) => { if (!iso) return '–'; try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(new Date(iso)) } catch { return '–' } }
const hourET = () => { try { return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).format(new Date())) } catch { return 9 } }

/** The data reads, refreshed every minute while showing. Live only for leaders (the API refuses anyone else). */
function useSaverData(mode: SaverMode) {
  const [t, setT] = useState<TodayRes | null>(null)
  const [b, setB] = useState<Board | null>(null)
  const [live, setLive] = useState<Live | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    let stop = false
    const load = async () => {
      try {
        const [a, c, l] = await Promise.all([
          fetch(TODAY_URL, { cache: 'no-store' }).then(r => r.json()).catch(() => null),
          fetch(BOARD_URL, { cache: 'no-store' }).then(r => r.json()).catch(() => null),
          mode === 'leader' ? fetch(LIVE_URL, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null) : Promise.resolve(null),
        ])
        if (stop) return
        if (a?.ok) setT(a); setErr(!a?.ok)
        if (c && c.ok !== false) setB(c)
        if (l?.ok) setLive(l)
      } catch { if (!stop) setErr(true) }
    }
    load()
    const id = setInterval(load, 60_000)
    return () => { stop = true; clearInterval(id) }
  }, [mode])
  return { t, b, live, err }
}

function useWakeLock() {
  const lock = useRef<any>(null)
  useEffect(() => {
    const get = async () => { try { if ((navigator as any).wakeLock && document.visibilityState === 'visible') lock.current = await (navigator as any).wakeLock.request('screen') } catch { /* the screen may sleep */ } }
    get()
    const vis = () => { if (document.visibilityState === 'visible') get() }
    document.addEventListener('visibilitychange', vis)
    return () => { document.removeEventListener('visibilitychange', vis); try { lock.current?.release?.() } catch { /* fine */ } }
  }, [])
}

export function Screensaver({ mode, onExit, tv, standalone }: {
  mode: SaverMode
  /** Called when a key, click, tap or real mouse move ends it. Not set on the standalone pages. */
  onExit?: () => void
  /** Office TV: only a key or a click ends it, never a mouse move. */
  tv?: boolean
  /** /bulletin/live and /bulletin/tv: nothing to return to; a click toggles fullscreen instead. */
  standalone?: boolean
}) {
  const { t, b, live, err } = useSaverData(mode)
  useWakeLock()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(id) }, [])

  // ── dismiss ──
  const started = useRef(Date.now())
  const origin = useRef<{ x: number; y: number } | null>(null)
  const end = useCallback(() => {
    try { if (document.fullscreenElement) document.exitFullscreen() } catch { /* fine */ }
    onExit?.()
  }, [onExit])
  useEffect(() => {
    const since = () => Date.now() - started.current
    const onKey = (e: KeyboardEvent) => { if (standalone && !tv) return; if (shouldDismiss({ kind: 'key', msSinceStart: since() }, { tv })) { e.preventDefault(); end() } }
    const onClick = () => {
      if (standalone) { try { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen() } catch { /* not supported */ } return }
      end()
    }
    const onMove = (e: MouseEvent) => {
      if (standalone) return
      if (!origin.current) { origin.current = { x: e.clientX, y: e.clientY }; return }
      if (since() < 2000) { origin.current = { x: e.clientX, y: e.clientY }; return }
      if (shouldDismiss({ kind: 'move', msSinceStart: since(), dx: e.clientX - origin.current.x, dy: e.clientY - origin.current.y }, { tv })) end()
    }
    const onTouch = () => { if (!standalone) end() }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onClick)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('touchstart', onTouch, { passive: true })
    // Esc that the browser spends on leaving fullscreen still ends the screensaver.
    const onFs = () => { if (!document.fullscreenElement && !standalone && since() > 500) end() }
    document.addEventListener('fullscreenchange', onFs)
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onClick); window.removeEventListener('mousemove', onMove); window.removeEventListener('touchstart', onTouch)
      document.removeEventListener('fullscreenchange', onFs); document.body.style.overflow = prev
    }
  }, [end, tv, standalone])

  // ── the scenes ──
  const posts = useMemo(() => (b?.posts || []).filter(p => p.kind !== 'reminder' && p.kind !== 'quote').slice(0, 3), [b])
  const quotePost = (b?.posts || []).find(p => p.kind === 'quote')
  const quote = quotePost ? { q: String(quotePost.body || quotePost.title || ''), a: quotePost.body && quotePost.title ? String(quotePost.title) : '' } : b?.quote?.q ? b.quote : null
  const arrivals = (t?.needs || []).filter(n => n.key.startsWith('arr:'))
  const scenes = scenesFor(mode, {
    hasToday: !!t, buildings: t?.buildings.length || 0, wins: t?.wins.length || 0, named: t?.named.length || 0, top: t?.top.length || 0, love: t?.love.length || 0,
    hires: t?.hires.length || 0, birthdays: t?.birthdays.length || 0, hasTip: !!t?.tip, hasQuote: !!quote, posts: posts.length,
    hasLive: !!live, arrivalsBeforeClean: arrivals.length, staff: live?.people.rows.length || 0,
  })
  const [i, setI] = useState(0)
  useEffect(() => { const id = setInterval(() => setI(n => n + 1), SCENE_SECONDS * 1000); return () => clearInterval(id) }, [])
  const key: SceneKey | null = scenes.length ? scenes[i % scenes.length] : null
  const loveOne = t?.love.length ? t.love[Math.floor(i / Math.max(1, scenes.length)) % t.love.length] : null

  const minute = Math.floor(now / 60_000)
  const drift = driftAt(minute)
  const c = clockParts(now)
  const updated = live?.asOf || t?.asOf || null
  const tone = live ? live.live.tone : t && !t.fresh.stale ? 'green' : 'amber'

  const scene = (k: SceneKey): ReactNode => {
    if (!t && k !== 'posts' && k !== 'people' && k !== 'phones' && k !== 'messages' && k !== 'staff') return null
    switch (k) {
      case 'morning': {
        const g = greeting(hourET())
        const arr = t!.buildings.reduce((a, x) => a + x.checkIns, 0)
        return <Scene title={g.en} sub={g.es}>
          <Nums items={[[t!.band.cleans.done + ' / ' + t!.band.cleans.due, 'cleans done'], [arr, 'arrivals today'], [t!.band.issuesOpen, 'guest issues open'], [t!.band.answered, 'guest chats answered']]} />
        </Scene>
      }
      case 'buildings':
        return <Scene title="Today by building">
          <table className="w-full text-[clamp(18px,2.2vw,30px)] tabular-nums">
            <thead><tr className="text-white/50 text-left"><th className="font-normal pb-2">Building</th><th className="font-normal text-right">In</th><th className="font-normal text-right">Out</th><th className="font-normal text-right">Cleans</th></tr></thead>
            <tbody>{t!.buildings.slice(0, 7).map(x => <tr key={x.building} className="border-t border-white/10"><td className="py-2">{x.label}</td><td className="text-right">{x.checkIns}</td><td className="text-right">{x.checkOuts}</td><td className="text-right">{x.cleansDone} / {x.cleansDue}</td></tr>)}</tbody>
          </table>
        </Scene>
      case 'wins':
        return <Scene title="This week" sub="Esta semana">
          <Nums items={t!.wins.slice(0, 4).map(w => [w.now, w.label.en + ' · ' + changeText(w.now, w.prev)] as [ReactNode, string])} />
        </Scene>
      case 'named':
        return <Scene title="Named by guests" sub="Mencionados por huéspedes">
          <div className="space-y-4 text-[clamp(22px,3vw,40px)]">
            {t!.named.slice(0, 3).map(n => <div key={n.who + n.unit}><span className="font-semibold">{n.who}</span> <span className="text-white/50">· {n.unit}</span></div>)}
            {!t!.named.length && t!.top.length > 0 && t!.top.map(x => <div key={x.who}><span className="font-semibold">{x.who}</span> <span className="text-white/50">· {x.n} cleans this week</span></div>)}
          </div>
        </Scene>
      case 'love':
        return loveOne ? <Scene title="Guest love">
          <blockquote className="lh-display text-[clamp(28px,4vw,60px)] leading-[1.2]">“{wall(loveOne.quote, 260)}”</blockquote>
          <div className="mt-4 text-[clamp(16px,1.6vw,24px)] text-white/60">{loveOne.guest}, {loveOne.unit}</div>
        </Scene> : null
      case 'people':
        return <Scene title="Our people" sub="Nuestro equipo">
          <div className="space-y-4 text-[clamp(20px,2.4vw,34px)]">
            {t?.birthdays.filter(x => x.inDays <= 1).map(x => <div key={x.name}>Happy birthday, {x.name}{x.inDays ? ' (tomorrow)' : ''}</div>)}
            {t?.hires.length ? <div>Welcome to the team: {t.hires.map(h => h.name).join(', ')}</div> : null}
            {quote ? <div className="lh-display text-white/90">“{wall(quote.q, 220)}”{quote.a ? <span className="text-white/50"> · {wall(quote.a, 60)}</span> : null}</div> : null}
            {t?.tip ? <div className="text-white/70 text-[0.8em]">{t.tip.en}<br /><span className="text-white/45">{t.tip.es}</span></div> : null}
          </div>
        </Scene>
      case 'posts':
        return <Scene title="From the leaders">
          <div className="space-y-6 text-[clamp(20px,2.4vw,34px)]">
            {posts.map(p => <div key={p.id}>{p.review ? <>“{wall(p.review.text, 200)}” <span className="text-white/50">· {p.review.guest}, {p.review.unit}</span></> : <><div className="font-semibold">{wall(p.title, 120)}</div>{p.body ? <div className="text-white/70">{wall(p.body, 220)}</div> : null}</>}</div>)}
          </div>
        </Scene>
      case 'phones': {
        const p = live!.phones
        return <Scene title="Phones today">
          <Nums items={[[p.inbound, 'calls in'], [p.answered, 'answered'], [p.missed, 'missed'], [secs(p.medianAnswerSec), 'median answer']]} />
          {p.notCalledBack.length > 0 && <div className="mt-6 text-[clamp(16px,1.8vw,26px)] text-amber-300">Not called back yet: {p.notCalledBack.slice(0, 4).map(x => x.who).join(', ')}</div>}
        </Scene>
      }
      case 'messages': {
        const m = live!.messages
        return <Scene title="Guest messages">
          <Nums items={[[m.waiting, 'waiting now'], [mins(m.oldestWaitMin), 'longest wait'], [m.medianFirstMin == null ? '–' : m.medianFirstMin + 'm', 'median first reply'], [m.withinSla == null ? '–' : m.withinSla + '%', 'answered within 1h']]} />
        </Scene>
      }
      case 'arrivals':
        return <Scene title="Arriving, clean not finished">
          <div className="space-y-3 text-[clamp(20px,2.4vw,34px)]">{arrivals.slice(0, 6).map(n => <div key={n.key}>{wall(n.text.en, 120)}</div>)}</div>
        </Scene>
      case 'staff': {
        const rows = live!.people.rows
        const n = (s: string) => rows.filter(r => r.status === s).length
        const bz = live!.sources?.find(x => /breezeway/i.test(x.source))
        // Who is working on what (Jon, 2026-12-10: "should show who working what their tasks").
        return <Scene title="People on today">
          <Nums items={[[n('working'), 'working'], [n('available'), 'available'], [n('break') + n('not_in'), 'on break or not in'], [n('done'), 'done for the day']]} />
          <ul className="mt-8 grid lg:grid-cols-2 gap-x-10 gap-y-2 text-[clamp(16px,1.7vw,24px)]">
            {rows.filter(r => r.status !== 'done').slice(0, 10).map(r => <li key={r.name} className="truncate"><span className="font-semibold">{r.team ? r.name : r.name.split(/\s+/)[0]}</span> <span className="text-white/55">· {wall(r.detail, 140)}{r.status === 'working' && r.minutes != null ? ' · ' + mins(r.minutes) : ''}</span></li>)}
          </ul>
          <div className="mt-4 text-[clamp(12px,1.1vw,16px)] text-white/40">Tasks: Breezeway, up to 30 min behind{bz?.at ? ' (synced ' + hm(bz.at) + ')' : ''}. Shifts and punches: Homebase.</div>
        </Scene>
      }
    }
    return null
  }

  return (
    <div className="fixed inset-0 z-[80] bg-[#0f1114] text-white overflow-hidden select-none cursor-none" role="dialog" aria-label="Bulletin screensaver">
      <div className="absolute inset-0 transition-transform duration-[3000ms]" style={{ transform: `translate(${drift.x}px, ${drift.y}px)` }}>
        <div className="absolute top-8 left-10">
          <div className="lh-display text-[clamp(40px,5vw,72px)] leading-none tabular-nums">{c.time}</div>
          <div className="text-[clamp(14px,1.4vw,20px)] text-white/55 mt-2">{c.date}</div>
        </div>
        <div className="absolute inset-x-10 top-[24%] bottom-[14%] flex items-center">
          {key ? <div key={key + ':' + i} className="w-full lh-saver-fade">{scene(key)}</div>
            : <div className="w-full text-center text-[clamp(18px,2vw,28px)] text-white/50">{err ? 'Reconnecting…' : 'Loading the board…'}</div>}
        </div>
        <div className="absolute bottom-6 right-10 flex items-center gap-2 text-[clamp(12px,1.1vw,16px)] text-white/55">
          <span className={'w-2.5 h-2.5 rounded-full ' + (tone === 'green' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400')} />
          updated {hm(updated)}
        </div>
        {!standalone && <div className="absolute bottom-6 left-10 text-[12px] text-white/25">tap to exit</div>}
        {scenes.length > 1 && <div className="absolute bottom-7 left-1/2 -translate-x-1/2 flex gap-1.5" aria-hidden>{scenes.map((s, n) => <span key={s} className={'w-1.5 h-1.5 rounded-full ' + (n === i % scenes.length ? 'bg-white/70' : 'bg-white/15')} />)}</div>}
      </div>
    </div>
  )
}

function Scene({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="max-w-[1400px] mx-auto">
      <div className="mb-8"><h2 className="lh-display text-[clamp(30px,3.6vw,54px)] leading-tight">{title}</h2>{sub && <div className="text-[clamp(14px,1.4vw,20px)] text-white/45 mt-1">{sub}</div>}</div>
      {children}
    </div>
  )
}
function Nums({ items }: { items: [ReactNode, string][] }) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-8">
      {items.map(([v, l], n) => <div key={n}><div className="lh-display text-[clamp(44px,6vw,96px)] leading-none tabular-nums">{v}</div><div className="text-[clamp(14px,1.4vw,22px)] text-white/55 mt-2">{l}</div></div>)}
    </div>
  )
}
