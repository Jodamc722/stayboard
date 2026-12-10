'use client'
// THE BULLETIN SCREENSAVER (Jon, 2026-12-09: "Pop up is bad, make it more of like a screensaver mode").
// One full-screen ambient view: dark, big type, one scene at a time with slow cross-fades, a clock top
// left and "updated" bottom right. It starts from the band on Today (tap, the Screensaver button, or
// idle time) and ends on any key, click, tap or real mouse move. /bulletin/live is this view for
// leaders in its own window; /bulletin/tv is this view with team scenes only, for the office TV.
// Which scenes, the idle setting, dismiss and drift rules: lib/bulletin-saver.ts (tested).
// THE LOOK is Jon's approved mockup (2026-12-10, https://claude.ai/artifact/JtJZcQE56vqSdqxkxF7Zx4): a fixed
// 1920x1080 stage scaled to the screen, navy radial ground, Fraunces numbers, Inter labels, conic rings.
// Colours: emerald = good or working, blue = available or phones, amber = waiting or not in.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { TODAY_URL, type TodayRes } from './BulletinSections'
import { scenesFor, shouldDismiss, driftAt, clockParts, ringPct, SCENE_SECONDS, SCENE_LABEL, type SaverMode, type SceneKey } from '@/lib/bulletin-saver'
import { taskTime } from '@/lib/bulletin-live'
import { changeText, greeting } from '@/lib/bulletin-today'
import { cleanText } from '@/lib/api-v1-text'

const BOARD_URL = '/api/command/bulletin'
const LIVE_URL = '/api/command/bulletin/live'
const wall = (s: any, max: number) => String(cleanText(String(s || '').slice(0, max)) || '')

type Board = { posts?: { id: string; kind: string; title?: string; body?: string; review?: { text: string; guest: string; unit: string } }[]; quote?: { q: string; a: string } }
type Live = {
  ok: boolean; asOf: string; live: { tone: 'green' | 'amber'; old: string[] }
  phones: { inbound: number; answered: number; missed: number; medianAnswerSec: number | null; longestAnswerSec: number | null; notCalledBack: { id: string; who: string; ageMin: number }[] }
  messages: { waiting: number; oldestWaitMin: number | null; medianFirstMin: number | null; withinSla: number | null; slaCount: number; list?: { unit: string; guest: string; waitMin: number }[] }
  people: { rows: { name: string; status: 'working' | 'available' | 'break' | 'not_in' | 'done'; detail: string; minutes?: number; team?: boolean; done?: number; total?: number; role?: string | null; task?: string; startedAt?: string | null; next?: { label: string; at: string | null }[]; shiftStart?: string | null }[] }
  sources?: { source: string; at: string | null }[]
}

const mins = (m: number | null | undefined) => m == null ? '–' : m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
const secs = (s: number | null | undefined) => s == null ? '–' : Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0')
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

  // The stage is the mockup's 1920x1080, scaled to fit whatever screen it's on.
  const [scale, setScale] = useState(1)
  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / W, window.innerHeight / H))
    fit(); window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  const minute = Math.floor(now / 60_000)
  const drift = driftAt(minute)
  const c = clockParts(now)
  const updated = live?.asOf || t?.asOf || null
  const tone = live ? live.live.tone : t && !t.fresh.stale ? 'green' : 'amber'

  const scene = (k: SceneKey): ReactNode => {
    switch (k) {
      case 'today': {
        if (!t) return null
        const g = greeting(hourET())
        const arr = t.buildings.reduce((a, x) => a + x.checkIns, 0)
        const out = t.buildings.reduce((a, x) => a + x.checkOuts, 0)
        const left = Math.max(0, t.band.cleans.due - t.band.cleans.done)
        const blds = t.buildings.filter(x => x.cleansDue > 0).slice(0, 6)
        return <div style={{ display: 'flex', gap: 96, alignItems: 'center', height: '100%' }}>
          <Ring pct={ringPct(t.band.cleans.done, t.band.cleans.due)} color={EMERALD} size={460} inner={380}>
            <div style={{ ...SERIF, fontSize: 115, lineHeight: 1, fontWeight: 600 }}>{t.band.cleans.done}<span style={{ fontSize: 56, color: MUTED }}> / {t.band.cleans.due}</span></div>
            <div style={{ fontSize: 22, color: MUTED }}>cleans done today</div>
          </Ring>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 44, minWidth: 0 }}>
            <div style={{ ...SERIF, fontSize: 64, lineHeight: 1.1 }}>{g.en}<br /><span style={{ color: MUTED, fontSize: 44 }}>{g.es}</span></div>
            <div style={{ display: 'flex', gap: 80 }}>
              <Stat v={arr} l="guests arriving" />
              <Stat v={out} l="checking out" />
              <Stat v={left} l="units left to clean" color={left ? AMBER : EMERALD} />
            </div>
            {blds.length > 0 && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '28px 64px' }}>
              {blds.map(x => <Bar key={x.building} label={x.label} done={x.cleansDone} total={x.cleansDue} />)}
            </div>}
          </div>
        </div>
      }
      case 'guests': {
        if (!live) return null
        const p = live.phones, m = live.messages
        return <div style={{ display: 'flex', gap: 40, height: '100%' }}>
          <Panel title="Phones · today">
            <div style={{ display: 'flex', gap: 44, alignItems: 'center' }}>
              <Ring pct={ringPct(p.answered, p.inbound)} color={BLUE} size={260} inner={210}>
                <div style={{ ...SERIF, fontSize: 65, lineHeight: 1, fontWeight: 600 }}>{p.answered}</div>
                <div style={{ fontSize: 22, color: MUTED }}>of {p.inbound} answered</div>
              </Ring>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
                <Stat v={secs(p.medianAnswerSec)} l="median time to answer" />
                <Stat v={secs(p.longestAnswerSec)} l="longest wait today" color={SOFT} />
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 26 }}>
              {p.notCalledBack.length
                ? <><div style={{ color: AMBER, fontWeight: 600 }}>{p.notCalledBack.length} missed {p.notCalledBack.length === 1 ? 'call' : 'calls'} not returned yet</div>
                  {p.notCalledBack.slice(0, 2).map(x => <div key={x.id} style={{ color: SOFT }}>{wall(x.who, 60)} · {mins(x.ageMin)} ago</div>)}</>
                : <div style={{ color: EMERALD, fontWeight: 600 }}>Every missed call returned</div>}
            </div>
          </Panel>
          <Panel title="Guest messages · today">
            <div style={{ display: 'flex', gap: 44, alignItems: 'center' }}>
              <Ring pct={m.withinSla ?? 0} color={EMERALD} size={260} inner={210}>
                <div style={{ ...SERIF, fontSize: 65, lineHeight: 1, fontWeight: 600 }}>{m.withinSla == null ? '–' : m.withinSla + '%'}</div>
                <div style={{ fontSize: 22, color: MUTED }}>within 1 hour</div>
              </Ring>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
                <Stat v={m.medianFirstMin == null ? '–' : m.medianFirstMin + ' min'} l="median first reply" />
                <Stat v={m.waiting} l="guests waiting now" color={m.waiting ? AMBER : EMERALD} />
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 26 }}>
              {m.list?.length
                ? <><div style={{ color: MUTED }}>Longest waiting</div>
                  {m.list.slice(0, 2).map((x, n) => <div key={n} style={{ color: SOFT }}>{wall(x.guest, 30)} · {wall(x.unit, 40)} · {mins(x.waitMin)}</div>)}</>
                : <div style={{ color: EMERALD, fontWeight: 600 }}>No guest is waiting</div>}
            </div>
          </Panel>
        </div>
      }
      case 'staff': {
        if (!live) return null
        const rows = live.people.rows
        const n = (st: string) => rows.filter(r => r.status === st).length
        const total = rows.reduce((a, r) => a + (r.total || 0), 0), done = rows.reduce((a, r) => a + (r.done || 0), 0)
        const bz = live.sources?.find(x => /breezeway/i.test(x.source))
        const shown = rows.filter(r => r.status !== 'done').slice(0, 8)
        // Who is working on what (Jon, 2026-12-10: "should show who working what their tasks").
        return <div style={{ display: 'flex', flexDirection: 'column', gap: 28, height: '100%' }}>
          <div style={{ display: 'flex', gap: 56, alignItems: 'center', fontSize: 24 }}>
            <span><b style={{ ...SERIF, fontSize: 56, color: EMERALD }}>{n('working')}</b> working now</span>
            <span><b style={{ ...SERIF, fontSize: 56, color: BLUE }}>{n('available')}</b> available</span>
            <span><b style={{ ...SERIF, fontSize: 56, color: AMBER }}>{n('not_in') + n('break')}</b> not in or on break</span>
            {total > 0 && <span><b style={{ ...SERIF, fontSize: 56, color: INK }}>{done}</b><span style={{ color: MUTED }}> of {total} tasks done</span></span>}
            <span style={{ flex: 1 }} />
            <span style={{ fontSize: 18, color: FAINT, textAlign: 'right' }}>Tasks: Breezeway, up to 30 min behind{bz?.at ? ' (synced ' + hm(bz.at) + ')' : ''}<br />Clock-ins and shifts: Homebase</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gap: 20 }}>
            {shown.map(r => <Person key={r.name} r={r} />)}
          </div>
        </div>
      }
      case 'wins': {
        if (!t) return null
        const shout = t.named[0]
        return <div style={{ display: 'flex', gap: 96, alignItems: 'center', height: '100%' }}>
          <div style={{ flex: 1.3, display: 'flex', flexDirection: 'column', gap: 28, minWidth: 0 }}>
            {loveOne ? <>
              <Kicker>From our guests</Kicker>
              <div style={{ ...SERIF, fontSize: 68, lineHeight: 1.2 }}>“{wall(loveOne.quote, 220)}”</div>
              <div style={{ fontSize: 28, color: MUTED }}>{wall(loveOne.guest, 30)} · {wall(loveOne.unit, 40)} · from recent reviews</div>
            </> : <>
              <Kicker>This week · Esta semana</Kicker>
              <div style={{ ...SERIF, fontSize: 68, lineHeight: 1.2 }}>Thank you, team.<br /><span style={{ color: MUTED, fontSize: 48 }}>Gracias, equipo.</span></div>
            </>}
          </div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 44, borderLeft: '1px solid ' + LINE, paddingLeft: 72, minWidth: 0 }}>
            <Kicker>This week · Esta semana</Kicker>
            {t.wins.slice(0, 2).map(w => <Stat key={w.label.en} v={w.now} l={w.label.en.toLowerCase() + ' · ' + changeText(w.now, w.prev)} />)}
            {shout
              ? <div style={{ fontSize: 28, lineHeight: 1.4, color: TEXT }}>Shout-out to <b>{wall(shout.who, 30)}</b>, named by guests at {wall(shout.unit, 40)}.</div>
              : t.top[0] ? <div style={{ fontSize: 28, lineHeight: 1.4, color: TEXT }}>Shout-out to <b>{wall(t.top[0].who, 30)}</b>, {t.top[0].n} cleans this week.</div> : null}
          </div>
        </div>
      }
      case 'people':
        return <div style={{ display: 'flex', flexDirection: 'column', gap: 40, justifyContent: 'center', height: '100%', maxWidth: 1500 }}>
          {t?.birthdays.filter(x => x.inDays <= 1).map(x => <div key={x.name} style={{ ...SERIF, fontSize: 64 }}>Happy birthday, {wall(x.name, 40)}{x.inDays ? <span style={{ color: MUTED }}> (tomorrow)</span> : null}</div>)}
          {t?.hires.length ? <div style={{ ...SERIF, fontSize: 56 }}>Welcome to the team: {t.hires.map(h => wall(h.name, 40)).join(', ')}</div> : null}
          {quote ? <div style={{ ...SERIF, fontSize: 52, lineHeight: 1.25, color: TEXT }}>“{wall(quote.q, 220)}”{quote.a ? <span style={{ color: MUTED, fontSize: 32 }}> · {wall(quote.a, 60)}</span> : null}</div> : null}
          {t?.tip ? <div style={{ fontSize: 32, lineHeight: 1.4, color: SOFT }}>{t.tip.en}<br /><span style={{ color: MUTED }}>{t.tip.es}</span></div> : null}
        </div>
      case 'posts':
        return <div style={{ display: 'flex', flexDirection: 'column', gap: 40, justifyContent: 'center', height: '100%', maxWidth: 1500 }}>
          {posts.map(p => <div key={p.id}>{p.review
            ? <><div style={{ ...SERIF, fontSize: 52, lineHeight: 1.25 }}>“{wall(p.review.text, 200)}”</div><div style={{ fontSize: 26, color: MUTED, marginTop: 10 }}>{wall(p.review.guest, 30)} · {wall(p.review.unit, 40)}</div></>
            : <><div style={{ ...SERIF, fontSize: 52, lineHeight: 1.2 }}>{wall(p.title, 120)}</div>{p.body ? <div style={{ fontSize: 30, color: SOFT, marginTop: 10, lineHeight: 1.4 }}>{wall(p.body, 220)}</div> : null}</>}</div>)}
        </div>
      case 'arrivals':
        return <div style={{ display: 'flex', flexDirection: 'column', gap: 28, justifyContent: 'center', height: '100%' }}>
          <div style={{ ...SERIF, fontSize: 64 }}><span style={{ color: AMBER }}>{arrivals.length}</span> arriving before the clean is finished</div>
          {arrivals.slice(0, 6).map(n => <div key={n.key} style={{ fontSize: 30, color: SOFT }}>{wall(n.text.en, 120)}</div>)}
        </div>
    }
    return null
  }

  return (
    <div className="fixed inset-0 z-[80] overflow-hidden select-none cursor-none" style={{ background: BG }} role="dialog" aria-label="Bulletin screensaver">
      <div style={{ position: 'absolute', left: '50%', top: '50%', width: W, height: H, transform: `translate(-50%, -50%) scale(${scale}) translate(${drift.x}px, ${drift.y}px)`, transformOrigin: 'center', transition: 'transform 3s' }}>
        <div style={{ width: W, height: H, boxSizing: 'border-box', padding: '72px 96px', background: BG, color: INK, fontFamily: "var(--font-inter), Inter, system-ui, sans-serif", display: 'flex', flexDirection: 'column', gap: 48, position: 'relative' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 24 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ ...SERIF, fontSize: 96, lineHeight: 1, fontWeight: 400 }} className="tabular-nums">{c.time}<span style={{ fontSize: 40, color: MUTED }}> {c.ampm}</span></div>
              <div style={{ fontSize: 26, color: MUTED }}>{c.date}</div>
            </div>
            <div style={{ flex: 1 }} />
            {key && <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}>
              <div style={{ fontSize: 22, letterSpacing: '.2em', textTransform: 'uppercase', color: MUTED }}>{SCENE_LABEL[key]}</div>
              {scenes.length > 1 && <div style={{ display: 'flex', gap: 8 }} aria-hidden>{scenes.map((sk, n) => <span key={sk} style={{ width: n === i % scenes.length ? 36 : 12, height: 6, borderRadius: 9, background: n === i % scenes.length ? INK : '#334155', transition: 'width .6s' }} />)}</div>}
            </div>}
          </div>
          <div style={{ flex: 1, minHeight: 0, marginBottom: 56 }}>
            {key ? <div key={key + ':' + i} className="lh-saver-fade" style={{ height: '100%' }}>{scene(key)}</div>
              : <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 32, color: MUTED }}>{err ? 'Reconnecting…' : 'Loading the board…'}</div>}
          </div>
          <div style={{ position: 'absolute', left: 96, right: 96, bottom: 40, display: 'flex', alignItems: 'center', gap: 14, fontSize: 18, color: FAINT }}>
            <span style={{ width: 10, height: 10, borderRadius: '50%', background: tone === 'green' ? EMERALD : AMBER }} />
            <span>{tone === 'green' ? 'Live' : 'Catching up'} · updated {hm(updated)}</span>
            <span style={{ flex: 1 }} />
            {!standalone && <span>Press any key or click to return to Today</span>}
            {standalone && <span>Click for full screen</span>}
          </div>
        </div>
      </div>
    </div>
  )
}

// ── the mockup's pieces ──────────────────────────────────────────────────────────────────────────
const W = 1920, H = 1080
const BG = 'radial-gradient(1200px 700px at 85% 10%, #13223b 0%, #0a1120 60%)'
const INK = '#f1f5f9', TEXT = '#e2e8f0', SOFT = '#cbd5e1', MUTED = '#94a3b8', FAINT = '#64748b', LINE = '#1e293b', TRACK = '#1e293b', HOLE = '#0d1628'
const EMERALD = '#34d399', BLUE = '#60a5fa', AMBER = '#fbbf24'
const SERIF = { fontFamily: "var(--font-serif), Fraunces, Georgia, serif" } as const

function Ring({ pct, color, size, inner, children }: { pct: number; color: string; size: number; inner: number; children: ReactNode }) {
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', background: `conic-gradient(${color} 0 ${pct}%, ${TRACK} ${pct}% 100%)`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
      <div style={{ width: inner, height: inner, borderRadius: '50%', background: HOLE, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4 }}>{children}</div>
    </div>
  )
}
function Stat({ v, l, color = INK }: { v: ReactNode; l: string; color?: string }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}><div style={{ ...SERIF, fontSize: 72, lineHeight: 1, fontWeight: 600, color }} className="tabular-nums">{v}</div><div style={{ fontSize: 24, color: MUTED }}>{l}</div></div>
}
function Kicker({ children }: { children: ReactNode }) {
  return <div style={{ fontSize: 24, letterSpacing: '.18em', textTransform: 'uppercase', color: MUTED }}>{children}</div>
}
function Bar({ label, done, total }: { label: string; done: number; total: number }) {
  const pct = ringPct(done, total)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', fontSize: 26 }}><span style={{ fontWeight: 600 }}>{wall(label, 30)}</span><span style={{ flex: 1 }} /><span style={{ color: SOFT }} className="tabular-nums">{done} / {total}</span></div>
      <div style={{ height: 12, borderRadius: 9, background: TRACK, overflow: 'hidden' }}><div style={{ width: pct + '%', height: '100%', background: pct >= 100 ? EMERALD : BLUE }} /></div>
    </div>
  )
}
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <div style={{ flex: 1, background: 'rgba(15,23,42,.6)', border: '1px solid ' + LINE, borderRadius: 32, padding: '44px 48px', display: 'flex', flexDirection: 'column', gap: 36, minWidth: 0 }}><Kicker>{title}</Kicker>{children}</div>
}

type PersonCard = Live['people']['rows'][number]
const STATUS: Record<PersonCard['status'], { label: string; color: string }> = {
  working: { label: 'Working now', color: EMERALD }, available: { label: 'Available', color: BLUE },
  not_in: { label: 'Not in yet', color: AMBER }, break: { label: 'On break', color: AMBER }, done: { label: 'Done for the day', color: FAINT },
}
function Person({ r }: { r: PersonCard }) {
  const st = STATUS[r.status]
  const name = r.team ? r.name : r.name.split(/\s+/)[0]
  const pct = ringPct(r.done || 0, r.total || 0)
  const line = r.status === 'working' && r.task ? wall(r.task, 60)
    : r.status === 'not_in' ? (r.shiftStart ? 'Shift started ' + hm(r.shiftStart) : 'Tasks waiting, not started')
      : r.status === 'available' ? 'On the clock, no task open'
        : r.status === 'break' ? 'Punched out, shift still on' : wall(r.detail, 60)
  const sub = r.status === 'working' && r.startedAt ? 'Started ' + hm(r.startedAt) + (r.minutes != null ? ' · ' + mins(r.minutes) : '')
    : r.status === 'not_in' && r.shiftStart ? 'No clock-in yet' : r.team ? wall(r.detail, 60) : ''
  return (
    <div style={{ background: 'rgba(15,23,42,.65)', border: '1px solid ' + LINE, borderRadius: 24, padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div style={{ width: 48, height: 48, borderRadius: '50%', background: TRACK, border: '3px solid ' + st.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, fontWeight: 700, flexShrink: 0 }}>{name.charAt(0).toUpperCase()}</div>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span style={{ fontSize: 26, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{wall(name, 30)}</span>
          {r.role ? <span style={{ fontSize: 17, color: MUTED }}>{wall(r.role, 40)}</span> : null}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontSize: 15, letterSpacing: '.14em', textTransform: 'uppercase', color: st.color }}>{st.label}</div>
        <div style={{ fontSize: 24, fontWeight: 600, lineHeight: 1.25, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{line}</div>
        {sub ? <div style={{ fontSize: 18, color: MUTED }}>{sub}</div> : null}
      </div>
      {r.total ? <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', fontSize: 16, color: MUTED }}><span>Today’s tasks</span><span style={{ flex: 1 }} /><span>{r.done || 0} of {r.total} done</span></div>
        <div style={{ height: 8, borderRadius: 9, background: TRACK, overflow: 'hidden' }}><div style={{ width: pct + '%', height: '100%', background: st.color }} /></div>
      </div> : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {r.next?.length ? r.next.slice(0, 2).map((x, n) => <div key={n} style={{ display: 'flex', gap: 10, fontSize: 18, color: SOFT, minWidth: 0 }}><span style={{ color: FAINT, width: 62, flexShrink: 0 }}>{taskTime(x.at) || 'Next'}</span><span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{wall(x.label, 60)}</span></div>)
          : !r.team ? <div style={{ fontSize: 18, color: FAINT }}>Nothing else assigned today</div> : null}
      </div>
    </div>
  )
}
