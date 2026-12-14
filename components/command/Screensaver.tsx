'use client'
// THE BULLETIN SCREENSAVER (Jon, 2026-12-09: "Pop up is bad, make it more of like a screensaver mode").
// One full-screen ambient view: dark, big type, one scene at a time with slow cross-fades, a clock top
// left and "updated" bottom right. It starts from the band on Today (the Screensaver button, or idle
// time). PR 5 (Jon, 2026-12-10: "something you exit, can interact with, move along"): only the Exit button or
// Esc ends it; arrows, dots, keys and swipes move between scenes (a manual move holds 30 s); tapping a person,
// missed call, waiting guest, building or quote opens a detail panel; the controls fade after 4 s idle. /bulletin/live is this view for
// leaders in its own window; /bulletin/tv is this view with team scenes only, for the office TV.
// Which scenes, the idle setting, dismiss and drift rules: lib/bulletin-saver.ts (tested).
// THE LOOK is Jon's approved mockup (2026-12-10, https://claude.ai/artifact/JtJZcQE56vqSdqxkxF7Zx4): a fixed
// 1920x1080 stage scaled to the screen, navy radial ground, Fraunces numbers, Inter labels, conic rings.
// Colours: emerald = good or working, blue = available or phones, amber = waiting or not in.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { TODAY_URL, type TodayRes } from './BulletinSections'
import { scenesFor, sceneSecondsFor, driftAt, clockParts, ringPct, shortUsd, rangeLabel, SCENE_LABEL, keyAction, swipeAction, stepIndex, shouldAdvance, last4, HOLD_AFTER_MOVE_MS, CONTROLS_FADE_MS, type SaverMode, type SceneKey } from '@/lib/bulletin-saver'
import { taskTime } from '@/lib/bulletin-live'
import { changeText, greeting } from '@/lib/bulletin-today'
import { cleanText } from '@/lib/api-v1-text'
import { MARKET_NAME, MARKET_SECONDS, type Tile, type WallMarket } from '@/lib/saver-wall'

const BOARD_URL = '/api/command/bulletin'
const LIVE_URL = '/api/command/bulletin/live'
/** Owner only: every other login gets a 403 and the scene never appears. */
const FORECAST_URL = '/api/command/bulletin/forecast'
/** v2 A2: big dates (% booked), team KPIs, #everybody. Team-safe: no dollars, no people. */
const EXTRAS_URL = '/api/command/bulletin/extras'
/** v2 B2: leaders only (403 for anyone else), never fetched on the TV. */
const INACTIVITY_URL = '/api/command/bulletin/inactivity'
/** v3: the big-number wall and Ops watch. Team-safe tiles built on the server (no dollars, guests or people). */
const WALL_URL = '/api/command/bulletin/wall'
type WallRes = { ok: boolean; asOf: string; markets: WallMarket[]; wall: Partial<Record<WallMarket, Tile[]>>; ops: Partial<Record<WallMarket, Tile[]>> }
type Inactivity = { ok: boolean; homebaseOk: boolean; flags: { kind: 'idle' | 'long' | 'noclock'; line: string; minutes: number; market: string | null }[]; crews: { market: string; active: number; total: number }[] }
const wall = (s: any, max: number) => String(cleanText(String(s || '').slice(0, max)) || '')

type BigRate = { start: string; rate: number | null; multiple: number | null; revenue: number }
type Forecast = { ok: boolean; month: string; booked: number | null; budget: number | null; pct: number | null; rate?: { now: number; prev: number | null } | null; bigDates?: { normal: { night: string; rate: number | null; pct: number | null }; dates: BigRate[] } | null }
type Extras = {
  ok: boolean
  bigDates: { base: number; dates: { label: string; start: string; end: string; range: string; nights: number; pct: number }[] }
  kpis: { key: string; label: string; es: string; now: string; prev: string | null; better: boolean | null }[]
}
type Board = { posts?: { id: string; kind: string; title?: string; body?: string; review?: { text: string; guest: string; unit: string } }[]; quote?: { q: string; a: string } }
type Live = {
  ok: boolean; asOf: string; live: { tone: 'green' | 'amber'; old: string[] }
  phones: { inbound: number; answered: number; missed: number; medianAnswerSec: number | null; longestAnswerSec: number | null; notCalledBack: { id: string; who: string; number?: string; ageMin: number; result?: string }[] }
  messages: { waiting: number; oldestWaitMin: number | null; medianFirstMin: number | null; withinSla: number | null; slaCount: number; list?: { conversationId?: string; unit: string; guest: string; waitMin: number }[] }
  people: { rows: { name: string; status: 'working' | 'available' | 'break' | 'not_in' | 'done'; detail: string; minutes?: number; team?: boolean; done?: number; total?: number; role?: string | null; task?: string; startedAt?: string | null; next?: { label: string; at: string | null }[]; shiftStart?: string | null; tasks?: { at: string | null; name: string; unit: string; state: 'done' | 'running' | 'open'; url: string | null }[] }[] }
  sources?: { source: string; at: string | null }[]
}

const mins = (m: number | null | undefined) => m == null ? '–' : m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'
const secs = (s: number | null | undefined) => s == null ? '–' : Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0')
const hm = (iso?: string | null) => { if (!iso) return '–'; try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).format(new Date(iso)) } catch { return '–' } }
const monthLabel = (ymd: string) => { try { return new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(ymd.slice(0, 7) + '-15T12:00:00Z')) } catch { return 'This month' } }
const hourET = () => { try { return Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).format(new Date())) } catch { return 9 } }

/** The data reads, refreshed every minute while showing. Live only for leaders (the API refuses anyone else). */
function useSaverData(mode: SaverMode, tv?: boolean) {
  const [t, setT] = useState<TodayRes | null>(null)
  const [b, setB] = useState<Board | null>(null)
  const [live, setLive] = useState<Live | null>(null)
  const [fc, setFc] = useState<Forecast | null>(null)
  const [ex, setEx] = useState<Extras | null>(null)
  const [ia, setIa] = useState<Inactivity | null>(null)
  const [wl, setWl] = useState<WallRes | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    let stop = false
    const load = async () => {
      try {
        const [a, c, l, f, x, y, w] = await Promise.all([
          fetch(TODAY_URL, { cache: 'no-store' }).then(r => r.json()).catch(() => null),
          fetch(BOARD_URL, { cache: 'no-store' }).then(r => r.json()).catch(() => null),
          mode === 'leader' ? fetch(LIVE_URL, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null) : Promise.resolve(null),
          mode === 'leader' && !tv ? fetch(FORECAST_URL, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null) : Promise.resolve(null),
          fetch(EXTRAS_URL, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
          mode === 'leader' && !tv ? fetch(INACTIVITY_URL, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null) : Promise.resolve(null),
          fetch(WALL_URL, { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null),
        ])
        if (stop) return
        if (a?.ok) setT(a); setErr(!a?.ok)
        if (c && c.ok !== false) setB(c)
        if (l?.ok) setLive(l)
        setFc(f?.ok && f.booked != null ? f : null)
        if (x?.ok) setEx(x)
        setIa(y?.ok ? y : null)
        if (w?.ok) setWl(w)
      } catch { if (!stop) setErr(true) }
    }
    load()
    const id = setInterval(load, 60_000)
    return () => { stop = true; clearInterval(id) }
  }, [mode, tv])
  return { t, b, live, fc, ex, ia, wl, err }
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
  const { t, b, live, fc, ex, ia, wl, err } = useSaverData(mode, tv)
  useWakeLock()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(id) }, [])

  // ── exit, move, interact (PR 5) ──
  const [paused, setPaused] = useState(false)
  const [detail, setDetail] = useState<Detail | null>(null)
  // PR B: board search, Jon and admins only (the API refuses everyone else), never on the office TV.
  const canSearch = mode === 'leader' && !tv
  const [search, setSearch] = useState(false)
  const [showCtl, setShowCtl] = useState(true)
  const lastAdvance = useRef(Date.now())
  const holdUntil = useRef(0)
  const fadeT = useRef<any>(null)
  const end = useCallback(() => {
    try { if (document.fullscreenElement) document.exitFullscreen() } catch { /* fine */ }
    if (onExit) { onExit(); return }
    // The standalone pages have nothing to close back to: go back, or to Today.
    if (window.history.length > 1) window.history.back(); else window.location.assign('/')
  }, [onExit])
  const poke = useCallback(() => {
    setShowCtl(true)
    clearTimeout(fadeT.current)
    fadeT.current = setTimeout(() => setShowCtl(false), CONTROLS_FADE_MS)
  }, [])
  const fullscreen = () => { try { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen() } catch { /* not supported */ } }
  // ── the scenes ──
  const posts = useMemo(() => (b?.posts || []).filter(p => p.kind !== 'reminder' && p.kind !== 'quote').slice(0, 3), [b])
  const arrivals = (t?.needs || []).filter(n => n.key.startsWith('arr:'))
  const scenes = scenesFor(mode, {
    hasToday: !!t, buildings: t?.buildings.length || 0, wins: t?.wins.length || 0, named: t?.named.length || 0, top: t?.top.length || 0, love: t?.love.length || 0,
    hires: t?.hires.length || 0, birthdays: t?.birthdays.length || 0, hasTip: false, hasQuote: false, posts: posts.length,
    hasLive: !!live, arrivalsBeforeClean: arrivals.length, staff: live?.people.rows.length || 0,
    hasForecast: !!fc, reviews: t?.reviewScene?.n || 0, monthBirthdays: t?.birthdaysMonth?.length || 0,
    bigDates: ex?.bigDates.dates.length || 0, kpis: ex?.kpis.length || 0,
    inactivity: ia?.flags.length || 0,
    wallMarkets: wl?.markets.filter(m => (wl.wall[m] || []).length > 0).length || 0, opsTiles: wl?.ops.All?.length || 0,
  }, { tv })
  const [i, setI] = useState(0)
  const n = scenes.length
  const cur = n ? i % n : 0
  const go = useCallback((dir: 1 | -1) => {
    setI(x => stepIndex(n ? x % n : 0, n, dir)); lastAdvance.current = Date.now(); holdUntil.current = Date.now() + HOLD_AFTER_MOVE_MS
  }, [n])
  const goTo = (k: number) => { setI(k); lastAdvance.current = Date.now(); holdUntil.current = Date.now() + HOLD_AFTER_MOVE_MS }
  const curKey: SceneKey | null = n ? scenes[cur] : null
  const wallMk = (k: SceneKey | null): WallMarket[] => !wl || !k ? [] : wl.markets.filter(m => ((k === 'ops' ? wl.ops[m] : wl.wall[m]) || []).length > 0)
  const stateRef = useRef({ paused, detail: !!detail, secs: 13 })
  stateRef.current = { paused, detail: !!detail || search, secs: curKey ? sceneSecondsFor(curKey, wallMk(curKey).length) : 13 }
  useEffect(() => {
    const id = setInterval(() => {
      const now = Date.now()
      if (shouldAdvance({ msSinceAdvance: now - lastAdvance.current, paused: stateRef.current.paused, detailOpen: stateRef.current.detail, holdUntil: holdUntil.current, now }, stateRef.current.secs)) { setI(x => x + 1); lastAdvance.current = now }
    }, 1000)
    return () => clearInterval(id)
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // While search is open it owns the keyboard: Esc closes search (never the screensaver), the rest is typing.
      if (search) { if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); setSearch(false) } return }
      if (canSearch && e.key === '/' && !detail) { e.preventDefault(); poke(); setSearch(true); return }
      const a = keyAction(e.key)
      if (!a) return
      e.preventDefault(); poke()
      if (a === 'exit') { if (detail) setDetail(null); else end() }
      else if (a === 'pause') setPaused(p => !p)
      else go(a === 'next' ? 1 : -1)
    }
    let t0: { x: number; y: number } | null = null
    const onTs = (e: TouchEvent) => { poke(); const t = e.touches[0]; t0 = t ? { x: t.clientX, y: t.clientY } : null }
    const onTe = (e: TouchEvent) => { const t = e.changedTouches[0]; if (!t0 || !t || detail || search) return; const a = swipeAction(t.clientX - t0.x, t.clientY - t0.y); t0 = null; if (a) go(a === 'next' ? 1 : -1) }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousemove', poke)
    window.addEventListener('touchstart', onTs, { passive: true })
    window.addEventListener('touchend', onTe, { passive: true })
    // Esc that the browser spends on leaving fullscreen still ends the screensaver opened from Today.
    const onFs = () => { if (!document.fullscreenElement && !standalone && !detail && !search) end() }
    document.addEventListener('fullscreenchange', onFs)
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey); window.removeEventListener('mousemove', poke); window.removeEventListener('touchstart', onTs); window.removeEventListener('touchend', onTe)
      document.removeEventListener('fullscreenchange', onFs); document.body.style.overflow = prev
    }
  }, [end, go, poke, detail, standalone, search, canSearch])
  useEffect(() => { poke(); return () => clearTimeout(fadeT.current) }, [poke])
  const key: SceneKey | null = n ? scenes[cur] : null
  const loveOne = t?.love.length ? t.love[Math.floor(i / Math.max(1, n)) % t.love.length] : null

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
  const updated = live?.asOf || t?.asOf || wl?.asOf || null
  const tone = live ? live.live.tone : t && !t.fresh.stale ? 'green' : 'amber'

  const scene = (k: SceneKey): ReactNode => {
    switch (k) {
      case 'numbers':
      case 'ops': {
        // v3: the big-number wall and Ops watch, each market 15 s (All → Miami → Broward → Palm Beach).
        const mks = wallMk(k)
        if (!wl || !mks.length) return null
        // Jon only: revenue vs budget and tonight's nightly rate replace the last two wall tiles. The numbers come from the
        // owner-only forecast read (403 for anyone else) and that read is never made on the TV.
        const jon = (m: WallMarket): Tile[] => {
          if (k !== 'numbers' || m !== 'All' || !fc || tv) return []
          const out: Tile[] = []
          if (fc.pct != null) out.push({ key: 'jon-budget', label: 'Revenue vs budget', value: String(fc.pct), unit: '%', sub: monthLabel(fc.month + '-01') + ' · booked so far' })
          if (fc.rate?.now != null) out.push({ key: 'jon-rate', label: 'Avg nightly rate', value: '$' + fc.rate.now, sub: 'tonight, occupied homes', delta: fc.rate.prev != null && fc.rate.prev !== fc.rate.now ? { text: (fc.rate.now > fc.rate.prev ? '▲ $' : '▼ $') + Math.abs(fc.rate.now - fc.rate.prev) + ' vs last week', good: fc.rate.now > fc.rate.prev } : undefined })
          return out
        }
        return <MarketCycle key={k + ':' + i} markets={mks} paused={paused || !!detail}>{m => {
          const base = (k === 'ops' ? wl.ops[m] : wl.wall[m]) || []
          const extra = jon(m)
          const tiles = extra.length ? [...base.filter(x => !(extra.length >= 1 && x.key === 'house') && !(extra.length >= 2 && x.key === 'issues')), ...extra.map(x => ({ ...x, jon: true }))] : base
          return <TileWall tiles={tiles.slice(0, 12)} markets={mks} on={m} />
        }}</MarketCycle>
      }
      case 'today': {
        if (!t) return null
        const g = greeting(hourET())
        const arr = t.buildings.reduce((a, x) => a + x.checkIns, 0)
        const out = t.buildings.reduce((a, x) => a + x.checkOuts, 0)
        const left = Math.max(0, t.band.cleans.due - t.band.cleans.done)
        const blds = t.buildings.filter(x => x.cleansDue > 0).slice(0, 6)
        return <div style={{ display: 'flex', gap: 96, alignItems: 'center', height: '100%' }}>
          <Ring pct={ringPct(t.band.cleans.done, t.band.cleans.due)} color={EMERALD} size={460} inner={380}>
            <div style={{ ...SERIF, fontSize: 115, lineHeight: 1 }}>{t.band.cleans.done}<span style={{ fontSize: 56, color: MUTED }}> / {t.band.cleans.due}</span></div>
            <div style={{ fontSize: 31, color: MUTED }}>cleans done today</div>
          </Ring>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 44, minWidth: 0 }}>
            <div style={{ ...SERIF, fontSize: 64, lineHeight: 1.1 }}>{g.en}<br /><span style={{ color: MUTED, fontSize: 44 }}>{g.es}</span></div>
            <div style={{ display: 'flex', gap: 80 }}>
              <Stat v={arr} l="guests arriving" />
              <Stat v={out} l="checking out" />
              <Stat v={left} l="units left to clean" color={left ? AMBER : EMERALD} />
            </div>
            {blds.length > 0 && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '28px 64px' }}>
              {blds.map(x => <Tap key={x.building} onTap={() => setDetail({ kind: 'building', b: x })}><Bar label={x.label} done={x.cleansDone} total={x.cleansDue} /></Tap>)}
            </div>}
          </div>
        </div>
      }
      case 'forecast': {
        // JON ONLY: the data comes from an owner-only API (403 for anyone else) and the scene is never on the TV.
        if (!fc || fc.booked == null) return null
        const pct = fc.pct
        const monthName = (() => { try { return new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(fc.month + '-15T12:00:00Z')) } catch { return 'This month' } })()
        return <div style={{ display: 'flex', gap: 96, alignItems: 'center', height: '100%' }}>
          <Ring pct={Math.min(100, pct ?? 0)} color={pct != null && pct >= 100 ? EMERALD : SAND} size={460} inner={380}>
            <div style={{ ...SERIF, fontSize: 104, lineHeight: 1 }} className="tabular-nums">{pct == null ? '–' : pct + '%'}</div>
            <div style={{ fontSize: 31, color: MUTED }}>of budget booked</div>
          </Ring>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 48, minWidth: 0 }}>
            <div style={{ ...SERIF, fontSize: 64, lineHeight: 1.1 }}>{monthName}<br /><span style={{ color: MUTED, fontSize: 40 }}>room revenue on the books</span></div>
            <div style={{ display: 'flex', gap: 96 }}>
              <Stat v={shortUsd(fc.booked)} l="booked" />
              <Stat v={shortUsd(fc.budget)} l="budget" color={SOFT} />
              {fc.budget != null && fc.booked < fc.budget ? <Stat v={shortUsd(fc.budget - fc.booked)} l="to go" color={AMBER} /> : null}
            </div>
            <div style={{ fontSize: 25, color: FAINT }}>Only you see this scene. It never shows on the office TV.</div>
          </div>
        </div>
      }
      case 'inactivity': {
        // Leaders only, never the TV. Neutral wording from lib/saver-inactivity-rules: the fact and the time.
        if (!ia || !ia.flags.length) return null
        const fl = ia.flags.slice(0, 6)
        const big = fl.length <= 3
        const label: Record<string, string> = { idle: 'No task activity', long: 'Task running long', noclock: 'Not clocked in yet' }
        return <div style={{ display: 'flex', flexDirection: 'column', gap: big ? 40 : 26, justifyContent: 'center', height: '100%' }}>
          <div style={{ display: 'flex', gap: 48, alignItems: 'baseline' }}>
            <Kicker>Worth a check-in</Kicker><span style={{ flex: 1 }} />
            {ia.crews.map(c => <span key={c.market} style={{ fontSize: 29, color: SOFT }} className="tabular-nums">{wall(c.market, 20)}: <b style={{ fontWeight: 600, color: INK }}>{c.active}</b> of {c.total} active in the last 30 min</span>)}
          </div>
          {fl.map((f, k) => <div key={k} style={{ display: 'flex', gap: 36, alignItems: 'baseline', borderTop: '1px solid ' + LINE, paddingTop: big ? 26 : 18 }}>
            <span style={{ width: 360, flexShrink: 0, fontSize: big ? 31 : 27, color: f.kind === 'noclock' ? MUTED : SAND }}>{label[f.kind]}</span>
            <span style={{ fontSize: big ? 40 : 32, lineHeight: 1.3, color: TEXT }}>{wall(f.line, 200)}</span>
          </div>)}
          <div style={{ fontSize: 25, color: FAINT }}>Only clocked-in people are messaged (you and their supervisor). “Not clocked in yet” stays on this board.</div>
        </div>
      }
      case 'bigdates': {
        // Everyone: % of homes booked. Rates and revenue only from the owner-only read (fc), so only Jon's screen has them.
        const bd = ex?.bigDates
        if (!bd || !bd.dates.length) return null
        const rates = fc?.bigDates || null
        const big = bd.dates.length <= 3
        return <div style={{ display: 'flex', flexDirection: 'column', gap: big ? 56 : 34, justifyContent: 'center', height: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 32 }}>
            <Kicker>Homes booked · Ocupación</Kicker><span style={{ flex: 1 }} />
            {rates?.normal.rate != null ? <span style={{ fontSize: 25, color: FAINT }}>Normal night {rangeLabel(rates.normal.night, rates.normal.night)}: {rates.normal.pct ?? '–'}% at {shortUsd(rates.normal.rate)} · rates only you see</span> : null}
          </div>
          {bd.dates.map(d => {
            const r = rates?.dates.find(x => x.start === d.start)
            return <div key={d.start + d.label} style={{ display: 'flex', alignItems: 'center', gap: 40 }}>
              <div style={{ width: big ? 620 : 560, flexShrink: 0 }}>
                <div style={{ ...SERIF, fontSize: big ? 60 : 44, lineHeight: 1.1 }}>{wall(d.label, 40)}</div>
                <div style={{ fontSize: big ? 31 : 27, color: MUTED, marginTop: 6 }}>{d.range}</div>
              </div>
              <div style={{ flex: 1, height: big ? 22 : 16, borderRadius: 12, background: TRACK, overflow: 'hidden' }}><div style={{ width: Math.min(100, d.pct) + '%', height: '100%', background: SAND }} /></div>
              <div style={{ ...SERIF, fontSize: big ? 84 : 60, width: big ? 230 : 180, textAlign: 'right' }} className="tabular-nums">{d.pct}%</div>
              {r ? <div style={{ width: 300, fontSize: 27, color: SOFT, textAlign: 'right' }} className="tabular-nums">{r.rate != null ? shortUsd(r.rate) + '/night' : '–'}{r.multiple != null ? <span style={{ color: r.multiple >= 1.5 ? EMERALD : MUTED }}> · {r.multiple}x</span> : null}<div style={{ fontSize: 25, color: FAINT }}>{shortUsd(r.revenue)} on the books</div></div> : null}
            </div>
          })}
          <div style={{ fontSize: 25, color: FAINT }}>Share of our {bd.base} homes booked for those nights</div>
        </div>
      }
      case 'kpis': {
        const ks = ex?.kpis || []
        if (ks.length < 2) return null
        const cols = ks.length <= 4 ? 2 : 3
        return <div style={{ display: 'flex', flexDirection: 'column', gap: cols === 2 ? 48 : 30, justifyContent: 'center', height: '100%' }}>
          <Kicker>Team · this week vs last week</Kicker>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols},minmax(0,1fr))`, gap: cols === 2 ? '44px 56px' : '28px 40px' }}>
            {ks.map(k => <div key={k.key} style={{ border: '1px solid ' + LINE, borderRadius: 32, padding: cols === 2 ? '36px 40px' : '26px 34px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ ...SERIF, fontSize: cols === 2 ? 110 : 80, lineHeight: 1, color: k.better === false ? AMBER : INK }} className="tabular-nums">{k.now}</div>
              <div style={{ fontSize: 31, color: TEXT, lineHeight: 1.25 }}>{k.label}<br /><span style={{ color: MUTED, fontSize: 27 }}>{k.es}</span></div>
              {k.prev != null ? <div style={{ fontSize: 27, color: k.better ? EMERALD : k.better === false ? AMBER : MUTED }}>last week {k.prev}</div> : null}
            </div>)}
          </div>
        </div>
      }
      case 'reviews': {
        const rv = t?.reviewScene
        if (!rv) return null
        return <div style={{ display: 'flex', gap: 96, alignItems: 'center', height: '100%' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18, flexShrink: 0 }}>
            <Kicker>Last 30 days · Últimos 30 días</Kicker>
            <div style={{ ...SERIF, fontSize: 200, lineHeight: 1 }} className="tabular-nums">{rv.avg.toFixed(2)}</div>
            <div style={{ fontSize: 31, color: MUTED }}>average from {rv.n} guest reviews</div>
          </div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 40, borderLeft: '1px solid ' + LINE, paddingLeft: 72, minWidth: 0 }}>
            {rv.buildings.length > 0 && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: '22px 64px' }}>
              {rv.buildings.map(x => <div key={x.name} style={{ display: 'flex', alignItems: 'baseline', gap: 16, fontSize: 31 }}>
                <span style={{ fontWeight: 600 }}>{wall(x.name, 24)}</span><span style={{ flex: 1 }} />
                <span style={{ ...SERIF, fontSize: 44 }} className="tabular-nums">{x.avg.toFixed(2)}</span>
                <span style={{ fontSize: 25, color: MUTED, width: 70, textAlign: 'right' }}>{x.n}</span>
              </div>)}
            </div>}
            {rv.quote ? <Tap onTap={() => setDetail({ kind: 'quote', q: rv.quote!.text, by: [rv.quote!.guest, rv.quote!.building].filter(Boolean).join(' · ') })}>
              <div style={{ ...QUOTE, fontSize: 40, lineHeight: 1.35, color: TEXT }}>“{wall(rv.quote.text, 200)}”</div>
              <div style={{ fontSize: 25, color: MUTED, marginTop: 12 }}>{wall(rv.quote.guest, 30)}{rv.quote.building ? ' · ' + wall(rv.quote.building, 30) : ''} · 5 stars</div>
            </Tap> : null}
          </div>
        </div>
      }
      case 'guests': {
        if (!live) return null
        const p = live.phones, m = live.messages
        return <div style={{ display: 'flex', gap: 40, height: '100%' }}>
          <Panel title="Phones · today">
            <div style={{ display: 'flex', gap: 44, alignItems: 'center' }}>
              <Ring pct={ringPct(p.answered, p.inbound)} color={BLUE} size={300} inner={252}>
                <div style={{ ...SERIF, fontSize: 65, lineHeight: 1 }}>{p.answered}</div>
                <div style={{ fontSize: 25, color: MUTED }}>of {p.inbound} answered</div>
              </Ring>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
                <Stat v={secs(p.medianAnswerSec)} l="median time to answer" />
                <Stat v={secs(p.longestAnswerSec)} l="longest wait today" color={SOFT} />
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 31 }}>
              {p.notCalledBack.length
                ? <><div style={{ color: AMBER, fontWeight: 600 }}>{p.notCalledBack.length} missed {p.notCalledBack.length === 1 ? 'call' : 'calls'} not returned yet</div>
                  {p.notCalledBack.slice(0, 2).map(x => <Tap key={x.id} onTap={() => setDetail({ kind: 'call', c: x })}><div style={{ color: SOFT }}>{wall(x.who, 60)} · {mins(x.ageMin)} ago</div></Tap>)}</>
                : <div style={{ color: EMERALD, fontWeight: 600 }}>Every missed call returned</div>}
            </div>
          </Panel>
          <Panel title="Guest messages · today">
            <div style={{ display: 'flex', gap: 44, alignItems: 'center' }}>
              <Ring pct={m.withinSla ?? 0} color={EMERALD} size={300} inner={252}>
                <div style={{ ...SERIF, fontSize: 65, lineHeight: 1 }}>{m.withinSla == null ? '–' : m.withinSla + '%'}</div>
                <div style={{ fontSize: 25, color: MUTED }}>within 1 hour</div>
              </Ring>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
                <Stat v={m.medianFirstMin == null ? '–' : m.medianFirstMin + ' min'} l="median first reply" />
                <Stat v={m.waiting} l="guests waiting now" color={m.waiting ? AMBER : EMERALD} />
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 31 }}>
              {m.list?.length
                ? <><div style={{ color: MUTED }}>Longest waiting</div>
                  {m.list.slice(0, 2).map((x, k) => <Tap key={k} onTap={() => setDetail({ kind: 'guest', g: x })}><div style={{ color: SOFT }}>{wall(x.guest, 30)} · {wall(x.unit, 40)} · {mins(x.waitMin)}</div></Tap>)}</>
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
        // v2 (bigger type, Mia): one row of 4 full cards, the people working first; everyone else on one line below.
        const ORDER: Record<string, number> = { working: 0, not_in: 1, break: 2, available: 3, done: 4 }
        const open = rows.filter(r => r.status !== 'done').slice().sort((a, b) => ORDER[a.status] - ORDER[b.status])
        const shown = open.slice(0, 4), more = open.slice(4)
        // Who is working on what (Jon, 2026-12-10: "should show who working what their tasks").
        return <div style={{ display: 'flex', flexDirection: 'column', gap: 28, height: '100%' }}>
          <div style={{ display: 'flex', gap: 44, alignItems: 'baseline', fontSize: 31, whiteSpace: 'nowrap' }}>
            <span><b style={{ ...SERIF, fontSize: 56, color: EMERALD }}>{n('working')}</b> working</span>
            <span><b style={{ ...SERIF, fontSize: 56, color: BLUE }}>{n('available')}</b> available</span>
            <span><b style={{ ...SERIF, fontSize: 56, color: AMBER }}>{n('not_in') + n('break')}</b> not in or on break</span>
            {total > 0 && <span><b style={{ ...SERIF, fontSize: 56, color: INK }}>{done}</b><span style={{ color: MUTED }}> of {total} tasks done</span></span>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gap: 20 }}>
            {shown.map(r => <Tap key={r.name} onTap={() => setDetail({ kind: 'person', r })}><Person r={r} /></Tap>)}
          </div>
          {more.length ? <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px 28px', fontSize: 25, color: SOFT }}>
            {more.slice(0, 12).map(r => <Tap key={r.name} onTap={() => setDetail({ kind: 'person', r })}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}><span style={{ width: 12, height: 12, borderRadius: '50%', background: STATUS[r.status].color }} />{wall(r.team ? r.name : r.name.split(/\s+/)[0], 30)} · {STATUS[r.status].label.toLowerCase()}</span></Tap>)}
            {more.length > 12 ? <span style={{ color: MUTED }}>+{more.length - 12} more</span> : null}
          </div> : null}
          <div style={{ fontSize: 25, color: FAINT }}>Tasks: Breezeway, up to 30 min behind{bz?.at ? ' (synced ' + hm(bz.at) + ')' : ''} · Clock-ins and shifts: Homebase</div>
        </div>
      }
      case 'wins': {
        if (!t) return null
        const shout = t.named[0]
        return <div style={{ display: 'flex', gap: 96, alignItems: 'center', height: '100%' }}>
          <div style={{ flex: 1.3, display: 'flex', flexDirection: 'column', gap: 28, minWidth: 0 }}>
            {loveOne ? <>
              <Kicker>From our guests</Kicker>
              <Tap onTap={() => setDetail({ kind: 'quote', q: loveOne.quote, by: [loveOne.guest, loveOne.unit].filter(Boolean).join(' · ') })}><div style={{ ...QUOTE, fontSize: 50, lineHeight: 1.3 }}>“{wall(loveOne.quote, 220)}”</div></Tap>
              <div style={{ fontSize: 32, color: MUTED }}>{wall(loveOne.guest, 30)} · {wall(loveOne.unit, 40)} · from recent reviews</div>
            </> : <>
              <Kicker>This week · Esta semana</Kicker>
              <div style={{ ...SERIF, fontSize: 68, lineHeight: 1.2 }}>Thank you, team.<br /><span style={{ color: MUTED, fontSize: 48 }}>Gracias, equipo.</span></div>
            </>}
          </div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 44, borderLeft: '1px solid ' + LINE, paddingLeft: 72, minWidth: 0 }}>
            <Kicker>This week · Esta semana</Kicker>
            {t.wins.slice(0, 2).map(w => <Stat key={w.label.en} v={w.now} l={w.label.en.toLowerCase() + ' · ' + changeText(w.now, w.prev)} />)}
            {shout
              ? <div style={{ fontSize: 32, lineHeight: 1.4, color: TEXT }}>Shout-out to <b>{wall(shout.who, 30)}</b>, named by guests at {wall(shout.unit, 40)}.</div>
              : t.top[0] ? <div style={{ fontSize: 32, lineHeight: 1.4, color: TEXT }}>Shout-out to <b>{wall(t.top[0].who, 30)}</b>, {t.top[0].n} cleans this week.</div> : null}
          </div>
        </div>
      }
      case 'people': {
        const big = (t?.birthdaysMonth?.length ?? 0) <= 4 && (t?.hires.length ?? 0) <= 2
        return <div style={{ display: 'flex', flexDirection: 'column', gap: 40, justifyContent: 'center', height: '100%', maxWidth: 1500 }}>
          {t?.birthdays.filter(x => x.inDays <= 1).map(x => <div key={x.name} style={{ ...SERIF, fontSize: 64 }}>Happy birthday, {wall(x.name, 40)}{x.inDays ? <span style={{ color: MUTED }}> (tomorrow)</span> : null}</div>)}
          {/* v2: the whole month's birthdays, day and month only (Mia: their own row, space before the welcome line) */}
          {t?.birthdaysMonth?.length ? <div style={{ display: 'flex', flexDirection: 'column', gap: 18, marginBottom: 24 }}>
            <Kicker>{monthLabel(t.today)} birthdays · Cumpleaños</Kicker>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
              {t.birthdaysMonth.slice(0, 12).map(x => <div key={x.name + x.md} style={{ border: '1px solid ' + (x.today ? SAND : LINE), background: x.today ? 'rgba(232,220,196,.12)' : 'transparent', borderRadius: 20, padding: '14px 24px', fontSize: 31, display: 'flex', gap: 14, alignItems: 'baseline' }}>
                <span style={{ ...SERIF, fontSize: 36, color: SAND }} className="tabular-nums">{x.day}</span><span style={{ fontWeight: 600 }}>{wall(x.name, 30)}</span>
              </div>)}
            </div>
          </div> : null}
          {t?.hires.length ? <div style={{ ...SERIF, fontSize: big ? 72 : 56 }}>Welcome to the team: {t.hires.map(h => wall(h.name, 40)).join(', ')}</div> : null}
        </div>
      }
      case 'posts': {
        // Mia v2: one or two posts fill the screen instead of sitting as a small line.
        const big = posts.length <= 2
        return <div style={{ display: 'flex', flexDirection: 'column', gap: big ? 64 : 40, justifyContent: 'center', height: '100%', maxWidth: 1500 }}>
          {posts.map(p => <div key={p.id}>{p.review
            ? <><Tap onTap={() => setDetail({ kind: 'quote', q: p.review!.text, by: [p.review!.guest, p.review!.unit].filter(Boolean).join(' · ') })}><div style={{ ...QUOTE, fontSize: big ? 58 : 46, lineHeight: 1.3 }}>“{wall(p.review.text, 200)}”</div></Tap><div style={{ fontSize: big ? 38 : 31, color: MUTED, marginTop: 14 }}>{wall(p.review.guest, 30)} · {wall(p.review.unit, 40)}</div></>
            : <><div style={{ ...SERIF, fontSize: big ? 96 : 52, lineHeight: 1.15 }}>{wall(p.title, 120)}</div>{p.body ? <div style={{ fontSize: big ? 46 : 30, color: SOFT, marginTop: big ? 28 : 10, lineHeight: 1.4 }}>{wall(p.body, 220)}</div> : null}</>}</div>)}
        </div>
      }
      case 'arrivals': {
        const big = arrivals.length <= 3
        return <div style={{ display: 'flex', flexDirection: 'column', gap: big ? 40 : 28, justifyContent: 'center', height: '100%' }}>
          <div style={{ ...SERIF, fontSize: big ? 84 : 64, lineHeight: 1.15 }}><span style={{ color: AMBER }}>{arrivals.length}</span> arriving before the clean is finished</div>
          {arrivals.slice(0, 6).map(n => <div key={n.key} style={{ fontSize: big ? 42 : 30, color: SOFT }}>{wall(n.text.en, 120)}</div>)}
        </div>
      }
    }
    return null
  }

  return (
    <div className="fixed inset-0 z-[80] overflow-hidden select-none" style={{ background: BG, cursor: showCtl ? 'default' : 'none' }} role="dialog" aria-label="Bulletin screensaver">
      {/* Julius Sans One (brand headline face) is not in the app's font links; only the screensaver loads it. */}
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Julius+Sans+One&display=swap" />
      <div style={{ position: 'absolute', left: '50%', top: '50%', width: W, height: H, transform: `translate(-50%, -50%) scale(${scale}) translate(${drift.x}px, ${drift.y}px)`, transformOrigin: 'center', transition: 'transform 3s' }}>
        <div style={{ width: W, height: H, boxSizing: 'border-box', padding: '72px 96px', background: BG, color: INK, fontFamily: BODY, display: 'flex', flexDirection: 'column', gap: 48, position: 'relative' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 24 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ ...SERIF, fontSize: 76, lineHeight: 1 }} className="tabular-nums">{c.time}<span style={{ fontSize: 34, color: MUTED }}> {c.ampm}</span></div>
              <div style={{ fontSize: 31, color: MUTED }}>{c.date}</div>
            </div>
            <div style={{ flex: 1 }} />
            {key && <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8 }}>
              <div style={{ fontSize: 31, letterSpacing: '.2em', textTransform: 'uppercase', color: MUTED }}>{SCENE_LABEL[key]}</div>
              {n > 1 && <div style={{ display: 'flex', gap: 4 }} role="tablist" aria-label="Scenes">{scenes.map((sk, k) => <button key={sk} role="tab" aria-selected={k === cur} aria-label={SCENE_LABEL[sk]} onClick={() => goTo(k)} style={{ padding: '14px 4px', background: 'none', border: 0, cursor: 'pointer' }}><span style={{ display: 'block', width: k === cur ? 36 : 12, height: 6, borderRadius: 9, background: k === cur ? INK : '#334155', transition: 'width .6s' }} /></button>)}</div>}
            </div>}
          </div>
          <div style={{ flex: 1, minHeight: 0, marginBottom: 56 }}>
            {key ? <div key={key + ':' + i} className="lh-saver-fade" style={{ height: '100%' }}>{scene(key)}</div>
              : <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 32, color: MUTED }}>{err ? 'Reconnecting…' : 'Loading the board…'}</div>}
          </div>
          {/* v2 (Mia): no footer on the office TV; 1.1cqw in a browser. */}
          {/* Mia v2: the official white Stay logo on every scene; bottom-left on the TV, beside the status line on desk. */}
          {tv && <img src="/stay-logo-white.svg" alt="Stay" style={{ position: 'absolute', left: 96, bottom: 36, height: 46, width: 'auto', opacity: .9 }} />}
          {!tv && <div style={{ position: 'absolute', left: 96, right: 96, bottom: 36, display: 'flex', alignItems: 'center', gap: 14, fontSize: 21, color: FAINT }}>
            <img src="/stay-logo-white.svg" alt="Stay" style={{ height: 44, width: 'auto', opacity: .9, marginRight: 18 }} />
            <span style={{ width: 10, height: 10, borderRadius: '50%', background: tone === 'green' ? EMERALD : AMBER }} />
            <span>{tone === 'green' ? 'Live' : 'Catching up'} · updated {hm(updated)}</span>
            <span style={{ flex: 1 }} />
            <span>{paused ? 'Paused · ' : ''}Esc or Exit to leave · ← → to move · tap anything for more</span>
          </div>}
        </div>
      </div>
      {/* THE CONTROLS sit outside the scaled stage so they stay finger-sized on any screen. They fade after 4 s idle. */}
      <div style={{ position: 'fixed', inset: 0, pointerEvents: 'none', opacity: showCtl || detail ? 1 : 0, transition: 'opacity .5s' }}>
        <div style={{ position: 'absolute', top: 16, right: 16, display: 'flex', gap: 10, pointerEvents: showCtl ? 'auto' : 'none' }}>
          {canSearch && <CtlBtn onClick={() => setSearch(true)} label="Search (/)" wide>Search</CtlBtn>}
          {standalone && <CtlBtn onClick={fullscreen} label="Full screen">⛶</CtlBtn>}
          <CtlBtn onClick={() => setPaused(p => !p)} label={paused ? 'Play' : 'Pause'}>{paused ? '▶' : '❚❚'}</CtlBtn>
          <CtlBtn onClick={end} label="Exit" wide>Exit</CtlBtn>
        </div>
        {n > 1 && <>
          <div style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)', pointerEvents: showCtl ? 'auto' : 'none' }}><CtlBtn onClick={() => go(-1)} label="Back">‹</CtlBtn></div>
          <div style={{ position: 'absolute', right: 16, top: '50%', transform: 'translateY(-50%)', pointerEvents: showCtl ? 'auto' : 'none' }}><CtlBtn onClick={() => go(1)} label="Next">›</CtlBtn></div>
        </>}
      </div>
      {detail && <DetailPanel d={detail} onClose={() => setDetail(null)} />}
      {search && canSearch && <SearchOverlay onClose={() => setSearch(false)} />}
    </div>
  )
}

// ── PR B: board search (Jon and admins). Type a person, a unit or a building; Esc or ✕ closes it. ──────────────
const SEARCH_URL = '/api/command/bulletin/search'
type SHit = { kind: 'person' | 'unit' | 'building'; key: string; label: string; sub?: string }
type STask = { name: string; unit: string; state: 'done' | 'running' | 'open'; at: string | null; started: string | null; finished: string | null; url: string | null }
type SPerson = { kind: 'person'; name: string; status: string; homebase: { ok: boolean; clockIn?: string | null; clockOut?: string | null; open?: boolean; punches?: number }; today: { done: number; total: number; tasks: STask[] }; week: { tasksDone: number; reviewMentions: number; positive: number } }
type SHomes = { kind: 'unit' | 'building'; name: string; homes: number; today: { arrivals: number; departures: number; cleans: { done: number; total: number }; tasks: STask[] }; maintenance: { open: number; list: { name: string; unit: string; since: string | null }[] }; lastReview: { stars: number; date: string; guest: string; unit: string; text: string } | null }
const KIND_LABEL: Record<SHit['kind'], string> = { person: 'Person', unit: 'Unit', building: 'Building' }
const TASK_STATE: Record<STask['state'], { t: string; c: () => string }> = { done: { t: 'done', c: () => EMERALD }, running: { t: 'in progress', c: () => SAND }, open: { t: 'not started', c: () => MUTED } }

function SearchOverlay({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<SHit[]>([])
  const [pick, setPick] = useState<SHit | null>(null)
  const [res, setRes] = useState<SPerson | SHomes | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => {
    if (pick) return
    const t = q.trim()
    if (t.length < 2) { setHits([]); return }
    const id = setTimeout(() => {
      fetch(SEARCH_URL + '?q=' + encodeURIComponent(t), { cache: 'no-store' }).then(r => r.json()).then(j => { if (j?.ok) { setHits(j.hits || []); setErr(null) } else setErr(j?.error || 'Search failed') }).catch(() => setErr('Search failed'))
    }, 250)
    return () => clearTimeout(id)
  }, [q, pick])
  const open = (h: SHit) => {
    setPick(h); setRes(null); setBusy(true); setErr(null)
    fetch(SEARCH_URL + '?kind=' + h.kind + '&key=' + encodeURIComponent(h.key), { cache: 'no-store' }).then(r => r.json())
      .then(j => { if (j?.ok) setRes(j.result); else setErr(j?.error || 'Not found') }).catch(() => setErr('Could not load')).finally(() => setBusy(false))
  }
  const row = { display: 'flex', gap: 12, alignItems: 'baseline', fontSize: 19, padding: '8px 0', borderBottom: '1px solid ' + LINE } as const
  const tasks = (ts: STask[]) => ts.length ? <div>{ts.map((t, k) => <div key={k} style={row}>
    <span style={{ width: 110, color: TASK_STATE[t.state].c(), fontSize: 16 }}>{TASK_STATE[t.state].t}</span>
    <span style={{ flex: 1, minWidth: 0 }}>{wall(t.name, 60)}<span style={{ color: MUTED }}> · {wall(t.unit, 40)}</span></span>
    <span style={{ color: MUTED, fontSize: 16 }}>{t.finished || t.started || ''}</span>
    {t.url ? <a href={t.url} target="_blank" rel="noopener noreferrer" style={{ color: SAND, fontSize: 16 }}>report</a> : null}
  </div>)}</div> : <div style={{ color: MUTED, fontSize: 19 }}>No tasks today.</div>
  let body: ReactNode = null
  if (pick) {
    if (busy) body = <div style={{ color: MUTED, fontSize: 20 }}>Loading…</div>
    else if (res && res.kind === 'person') {
      const p = res as SPerson
      body = <>
        <div style={{ display: 'flex', gap: 40, flexWrap: 'wrap', fontSize: 20 }}>
          <div><div style={{ color: MUTED, fontSize: 15 }}>NOW</div><div style={{ ...SERIF, fontSize: 30 }}>{wall(p.status, 20)}</div></div>
          <div><div style={{ color: MUTED, fontSize: 15 }}>HOMEBASE TODAY</div><div style={{ fontSize: 22 }}>{!p.homebase.ok ? 'not reachable' : p.homebase.clockIn ? 'in ' + p.homebase.clockIn + (p.homebase.open ? ', still clocked in' : p.homebase.clockOut ? ', out ' + p.homebase.clockOut : '') : 'no clock-in'}</div></div>
          <div><div style={{ color: MUTED, fontSize: 15 }}>TODAY</div><div style={{ fontSize: 22 }}>{p.today.done} of {p.today.total} tasks done</div></div>
          <div><div style={{ color: MUTED, fontSize: 15 }}>LAST 7 DAYS</div><div style={{ fontSize: 22 }}>{p.week.tasksDone} tasks · {p.week.reviewMentions} review mention{p.week.reviewMentions === 1 ? '' : 's'}</div></div>
        </div>
        <div style={{ color: MUTED, fontSize: 15, marginTop: 8 }}>TODAY’S TASKS</div>
        {tasks(p.today.tasks)}
      </>
    } else if (res) {
      const u = res as SHomes
      body = <>
        <div style={{ display: 'flex', gap: 40, flexWrap: 'wrap', fontSize: 22 }}>
          {u.kind === 'building' ? <div><div style={{ color: MUTED, fontSize: 15 }}>HOMES</div>{u.homes}</div> : null}
          <div><div style={{ color: MUTED, fontSize: 15 }}>ARRIVING · LEAVING</div>{u.today.arrivals} · {u.today.departures}</div>
          <div><div style={{ color: MUTED, fontSize: 15 }}>CLEANS TODAY</div>{u.today.cleans.done} of {u.today.cleans.total}</div>
          <div><div style={{ color: MUTED, fontSize: 15 }}>OPEN MAINTENANCE</div>{u.maintenance.open}</div>
        </div>
        <div style={{ color: MUTED, fontSize: 15, marginTop: 8 }}>TODAY’S TASKS</div>
        {tasks(u.today.tasks)}
        {u.maintenance.list.length ? <><div style={{ color: MUTED, fontSize: 15, marginTop: 8 }}>OPEN MAINTENANCE</div>
          {u.maintenance.list.map((m, k) => <div key={k} style={row}><span style={{ flex: 1 }}>{wall(m.name, 60)}<span style={{ color: MUTED }}> · {wall(m.unit, 40)}</span></span><span style={{ color: MUTED, fontSize: 16 }}>{m.since || ''}</span></div>)}</> : null}
        {u.lastReview ? <><div style={{ color: MUTED, fontSize: 15, marginTop: 8 }}>LAST REVIEW · {u.lastReview.stars} STARS · {u.lastReview.date}</div>
          <div style={{ ...QUOTE, fontSize: 20, lineHeight: 1.4 }}>“{wall(u.lastReview.text, 200)}”<span style={{ color: MUTED }}> · {wall(u.lastReview.guest, 30)}{u.kind === 'building' && u.lastReview.unit ? ', ' + wall(u.lastReview.unit, 40) : ''}</span></div></> : null}
      </>
    }
  }
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(2,6,23,.6)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', paddingTop: '8vh', zIndex: 3 }}>
      <div role="dialog" aria-label="Search the board" onClick={e => e.stopPropagation()}
        style={{ width: 'min(920px, 94vw)', maxHeight: '82vh', overflowY: 'auto', background: '#0A175F', border: '1px solid ' + LINE, borderRadius: 24, padding: '24px 28px 30px', color: INK, display: 'flex', flexDirection: 'column', gap: 14, fontFamily: BODY, cursor: 'default' }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          {pick ? <CtlBtn onClick={() => { setPick(null); setRes(null); setErr(null); setTimeout(() => input.current?.focus(), 0) }} label="Back to results">‹</CtlBtn> : null}
          {pick ? <div style={{ ...SERIF, fontSize: 32, flex: 1, minWidth: 0 }}>{wall(res?.name || pick.label, 60)}<span style={{ fontSize: 18, color: MUTED }}> · {KIND_LABEL[pick.kind]}</span></div>
            : <input ref={input} value={q} onChange={e => setQ(e.target.value.slice(0, 40))} placeholder="Search a person, unit or building" aria-label="Search"
              style={{ flex: 1, fontSize: 24, padding: '12px 16px', borderRadius: 14, border: '1px solid ' + LINE, background: 'rgba(255,255,255,.06)', color: INK, outline: 'none', fontFamily: BODY }} />}
          <CtlBtn onClick={onClose} label="Close search">✕</CtlBtn>
        </div>
        {err ? <div style={{ color: AMBER, fontSize: 18 }}>{wall(err, 120)}</div> : null}
        {!pick ? (hits.length ? <div>{hits.map(h => <button key={h.kind + h.key} onClick={() => open(h)}
          style={{ display: 'flex', width: '100%', gap: 14, alignItems: 'baseline', textAlign: 'left', background: 'transparent', border: 0, borderBottom: '1px solid ' + LINE, color: INK, padding: '12px 4px', fontSize: 22, fontFamily: BODY, cursor: 'pointer' }}>
          <span style={{ flex: 1, minWidth: 0 }}>{wall(h.label, 60)}{h.sub ? <span style={{ color: MUTED, fontSize: 17 }}> · {wall(h.sub, 40)}</span> : null}</span>
          <span style={{ color: MUTED, fontSize: 15, letterSpacing: '.1em' }}>{KIND_LABEL[h.kind].toUpperCase()}</span>
        </button>)}</div> : q.trim().length >= 2 && !err ? <div style={{ color: MUTED, fontSize: 19 }}>No match yet.</div> : <div style={{ color: MUTED, fontSize: 17 }}>Type at least 2 letters. Esc closes search.</div>) : body}
      </div>
    </div>
  )
}

// ── PR 5: the tap targets, the controls and the detail panel ─────────────────────────────────────────
type Detail =
  | { kind: 'person'; r: PersonCard }
  | { kind: 'call'; c: Live['phones']['notCalledBack'][number] }
  | { kind: 'guest'; g: NonNullable<Live['messages']['list']>[number] }
  | { kind: 'building'; b: TodayRes['buildings'][number] }
  | { kind: 'quote'; q: string; by?: string }

/** Anything you can tap on the wall: a plain button around the drawing. */
function Tap({ onTap, children }: { onTap: () => void; children: ReactNode }) {
  return <button type="button" onClick={onTap} style={{ all: 'unset', display: 'block', cursor: 'pointer', minWidth: 0 }}>{children}</button>
}
function CtlBtn({ onClick, label, wide, children }: { onClick: () => void; label: string; wide?: boolean; children: ReactNode }) {
  return <button type="button" onClick={onClick} aria-label={label} title={label}
    style={{ minWidth: wide ? 88 : 52, height: 52, padding: '0 16px', borderRadius: 14, border: '1px solid #334155', background: 'rgba(15,23,42,.85)', color: INK, fontSize: wide ? 18 : 24, fontWeight: 600, cursor: 'pointer', fontFamily: BODY }}>{children}</button>
}
const STATE_LABEL = { done: 'done', running: 'in progress', open: 'not started' } as const
const stateColor = (k: 'done' | 'running' | 'open') => k === 'done' ? EMERALD : k === 'running' ? BLUE : MUTED
function DetailPanel({ d, onClose }: { d: Detail; onClose: () => void }) {
  const A: React.CSSProperties = { color: BLUE, textDecoration: 'underline' }
  const row: React.CSSProperties = { display: 'flex', gap: 12, fontSize: 18, color: SOFT, padding: '8px 0', borderBottom: '1px solid ' + LINE }
  let title = '', body: ReactNode = null
  if (d.kind === 'person') {
    const r = d.r
    title = r.team ? r.name : r.name.split(/\s+/)[0]
    body = <>
      <div style={{ fontSize: 18, color: MUTED }}>{STATUS[r.status].label}{r.total ? ' · ' + (r.done || 0) + ' of ' + r.total + ' tasks done' : ''}</div>
      {r.tasks?.length ? r.tasks.map((x, k) => <div key={k} style={row}>
        <span style={{ width: 70, flexShrink: 0, color: FAINT }}>{taskTime(x.at) || '–'}</span>
        <span style={{ flex: 1, minWidth: 0 }}>{wall(x.name, 60)} · {wall(x.unit, 40)}</span>
        <span style={{ color: stateColor(x.state), flexShrink: 0 }}>{STATE_LABEL[x.state]}</span>
        {x.url ? <a href={x.url} target="_blank" rel="noopener noreferrer" style={A}>Report</a> : null}
      </div>) : <div style={{ fontSize: 18, color: FAINT }}>No Breezeway tasks today.</div>}
    </>
  } else if (d.kind === 'call') {
    title = wall(d.c.who, 60) || 'Missed call'
    body = <>
      <div style={{ fontSize: 20, color: SOFT }}>{d.c.result === 'hangup' ? 'Hung up' : 'Missed'} {mins(d.c.ageMin)} ago{d.c.number ? ' · number ending ' + last4(d.c.number) : ''}</div>
      <div style={{ fontSize: 18, color: MUTED }}>Not called back yet. Call back in Talkroute.</div>
    </>
  } else if (d.kind === 'guest') {
    title = wall(d.g.guest, 30) + ' · ' + wall(d.g.unit, 40)
    body = <>
      <div style={{ fontSize: 20, color: SOFT }}>Waiting {mins(d.g.waitMin)} for a reply</div>
      <a href={d.g.conversationId ? '/inbox/' + encodeURIComponent(d.g.conversationId) : '/inbox'} target="_blank" rel="noopener" style={{ ...A, fontSize: 20 }}>Open in Inbox</a>
    </>
  } else if (d.kind === 'building') {
    const b = d.b
    title = wall(b.label, 40)
    body = <>
      <div style={row}><span style={{ flex: 1 }}>Cleans done</span><span>{b.cleansDone} of {b.cleansDue}</span></div>
      <div style={row}><span style={{ flex: 1 }}>Cleans left</span><span>{Math.max(0, b.cleansDue - b.cleansDone)}</span></div>
      <div style={row}><span style={{ flex: 1 }}>Same-day turns</span><span>{b.sameDayTurns}</span></div>
      <div style={row}><span style={{ flex: 1 }}>Inspections left</span><span>{b.inspectionsLeft}</span></div>
      <div style={row}><span style={{ flex: 1 }}>Arriving · checking out</span><span>{b.checkIns} · {b.checkOuts}</span></div>
      <a href="/schedule" target="_blank" rel="noopener" style={{ ...A, fontSize: 20 }}>Open the schedule</a>
    </>
  } else {
    title = 'Quote'
    body = <>
      <div style={{ ...SERIF, fontSize: 30, lineHeight: 1.35, color: TEXT }}>“{wall(d.q, 2000)}”</div>
      {d.by ? <div style={{ fontSize: 18, color: MUTED }}>{wall(d.by, 80)}</div> : null}
    </>
  }
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(2,6,23,.55)', display: 'flex', justifyContent: 'flex-end', zIndex: 2 }}>
      <div role="dialog" aria-label={title} onClick={e => e.stopPropagation()}
        style={{ width: 'min(560px, 100vw)', height: '100%', overflowY: 'auto', background: '#0b1324', borderLeft: '1px solid ' + LINE, padding: '28px 28px 40px', color: INK, display: 'flex', flexDirection: 'column', gap: 14, fontFamily: BODY, cursor: 'default' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ ...SERIF, fontSize: 34, flex: 1, minWidth: 0 }}>{title}</div>
          <CtlBtn onClick={onClose} label="Close">✕</CtlBtn>
        </div>
        {body}
      </div>
    </div>
  )
}

// ── the mockup's pieces ──────────────────────────────────────────────────────────────────────────
const W = 1920, H = 1080
// v2 BRAND (Mia 12-11, spec PR A item 1): Stay navy ground, sand accents, white type. No gold anywhere.
// Good = mint, attention = coral: functional colours only, always paired with words.
const BG = 'radial-gradient(1500px 1000px at 80% 0%, #13237a 0%, #0A175F 48%, #071047 100%)'
const INK = '#ffffff', TEXT = '#f4f5f9', SOFT = '#e3e5ee', MUTED = '#C7C9D7', FAINT = 'rgba(199,201,215,.78)', LINE = 'rgba(232,220,196,.2)', TRACK = 'rgba(255,255,255,.13)', HOLE = '#0A175F'
const SAND = '#E8DCC4'
const EMERALD = '#9FD9C0', BLUE = SAND, AMBER = '#F0937A'
/** Julius Sans One: clock, headlines, numbers. It has one weight; never fake-bold it. */
const SERIF = { fontFamily: "'Julius Sans One', Montserrat, system-ui, sans-serif", fontWeight: 400 } as const
/** Montserrat (the web stand-in for Gotham): every label, line and quote. */
const BODY = "Montserrat, system-ui, sans-serif"
/** Quotes: Montserrat 500, sentence case (Julius capitals are hard to read from 3 m). */
const QUOTE = { fontFamily: BODY, fontWeight: 500, textTransform: 'none' } as const

function Ring({ pct, color, size, inner, children }: { pct: number; color: string; size: number; inner: number; children: ReactNode }) {
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', background: `conic-gradient(${color} 0 ${pct}%, ${TRACK} ${pct}% 100%)`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
      <div style={{ width: inner, height: inner, borderRadius: '50%', background: HOLE, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4 }}>{children}</div>
    </div>
  )
}
function Stat({ v, l, color = INK }: { v: ReactNode; l: string; color?: string }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}><div style={{ ...SERIF, fontSize: 72, lineHeight: 1, color }} className="tabular-nums">{v}</div><div style={{ fontSize: 31, color: MUTED }}>{l}</div></div>
}
// ── v3: the big-number wall (Mia: labels ~24px, sub-lines 20px+, numbers about 1.5x v2, pinned to one top line) ──
const CORAL = '#F0937A'
/** Shows each market for 15 s, then the next. Holds while paused or while a panel is open. */
function MarketCycle({ markets, paused, children }: { markets: WallMarket[]; paused: boolean; children: (m: WallMarket) => ReactNode }) {
  const [k, setK] = useState(0)
  useEffect(() => {
    if (paused || markets.length < 2) return
    const id = setInterval(() => setK(x => (x + 1) % markets.length), MARKET_SECONDS * 1000)
    return () => clearInterval(id)
  }, [paused, markets.length])
  return <>{children(markets[k % markets.length])}</>
}
function TileWall({ tiles, markets, on }: { tiles: (Tile & { jon?: boolean })[]; markets: WallMarket[]; on: WallMarket }) {
  const rows = tiles.reduce((a, t) => a + (t.hero ? 2 : 1), 0) > 8 ? 3 : 2
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 18, height: '100%' }}>
    <div style={{ display: 'flex', gap: 14, flexShrink: 0 }}>
      {markets.map(m => <span key={m} style={{ fontSize: 24, padding: '6px 24px', borderRadius: 99, border: '1px solid ' + (m === on ? SAND : LINE), background: m === on ? SAND : 'transparent', color: m === on ? '#0A175F' : MUTED, fontWeight: m === on ? 600 : 400 }}>{MARKET_NAME[m]}</span>)}
    </div>
    <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gridTemplateRows: `repeat(${rows},minmax(0,1fr))`, gap: 22 }}>
      {tiles.map(t => <BigTile key={t.key} t={t} />)}
    </div>
  </div>
}
function BigTile({ t }: { t: Tile & { jon?: boolean } }) {
  const act = !!t.act
  const border = act ? 'rgba(240,147,122,.6)' : t.jon ? SAND : t.hero ? 'rgba(232,220,196,.4)' : LINE
  const line = (c: string): CSSProperties => ({ flexShrink: 0, fontSize: 20, lineHeight: 1.3, color: c, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' })
  const foot = t.delta ? <div style={line(t.delta.good === true ? EMERALD : t.delta.good === false ? CORAL : MUTED)}>{t.delta.text}</div>
    : t.sub ? <div style={line(MUTED)}>{t.sub}</div> : null
  const num = <div style={{ flexShrink: 0, ...SERIF, fontSize: t.hero ? 132 : 96, lineHeight: 1.02, letterSpacing: '-.02em', color: act ? '#FFD9CF' : INK, whiteSpace: 'nowrap' }} className="tabular-nums">
    {t.value}{t.unit ? <span style={{ fontFamily: t.unit === '/' || t.unit.startsWith('/') || t.unit === '%' ? undefined : BODY, fontSize: t.hero ? 56 : 42, color: MUTED }}>{t.unit.startsWith('/') || t.unit === '%' || t.unit === '★' ? '' : ' '}{t.unit}</span> : null}
  </div>
  return <div style={{ gridColumn: t.hero ? 'span 2' : undefined, minHeight: 0, overflow: 'hidden', borderRadius: 26, border: '1px solid ' + border, borderTop: act ? '7px solid ' + CORAL : '1px solid ' + border, background: act ? 'rgba(240,147,122,.08)' : t.hero ? 'rgba(232,220,196,.1)' : 'rgba(255,255,255,.04)', padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 2 }}>
    <div style={{ flexShrink: 0, display: 'flex', gap: 10, fontSize: 25, lineHeight: 1.3, fontWeight: 500, color: TEXT, whiteSpace: 'nowrap' }}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{t.label}</span>
      {act ? <span style={{ color: CORAL, fontWeight: 600, flexShrink: 0 }}>· Act now</span> : null}{t.jon ? <span style={{ color: SAND, flexShrink: 0 }}>· only you</span> : null}
    </div>
    {/* the hero is two tiles wide: its change sits beside the number, not under it */}
    {t.hero ? <div style={{ display: 'flex', alignItems: 'flex-end', gap: 40 }}>{num}<div style={{ paddingBottom: 18, minWidth: 0, fontSize: 25 }}>{foot}</div></div>
      : t.side?.length ? <div style={{ display: 'flex', alignItems: 'center', gap: 28 }}>{num}<div style={{ minWidth: 0, display: 'flex', flexDirection: 'column' }}>{t.side.map(l => <div key={l} style={line(SOFT)}>{l}</div>)}</div></div>
      : num}
    {t.bar != null && !foot ? <div style={{ flexShrink: 0, marginTop: 'auto', height: 12, borderRadius: 9, background: TRACK, overflow: 'hidden' }}><div style={{ width: Math.max(0, Math.min(100, t.bar)) + '%', height: '100%', background: SAND }} /></div> : null}
    {!t.hero && foot ? <div style={{ marginTop: 'auto' }}>{foot}</div> : null}
  </div>
}
function Kicker({ children }: { children: ReactNode }) {
  return <div style={{ fontSize: 31, letterSpacing: '.18em', textTransform: 'uppercase', color: MUTED }}>{children}</div>
}
function Bar({ label, done, total }: { label: string; done: number; total: number }) {
  const pct = ringPct(done, total)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', fontSize: 31 }}><span style={{ fontWeight: 600 }}>{wall(label, 30)}</span><span style={{ flex: 1 }} /><span style={{ color: SOFT }} className="tabular-nums">{done} / {total}</span></div>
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
        <div style={{ width: 48, height: 48, borderRadius: '50%', background: TRACK, border: '3px solid ' + st.color, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 25, fontWeight: 700, flexShrink: 0 }}>{name.charAt(0).toUpperCase()}</div>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span style={{ fontSize: 31, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{wall(name, 30)}</span>
          {r.role ? <span style={{ fontSize: 25, color: MUTED }}>{wall(r.role, 40)}</span> : null}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div style={{ fontSize: 25, letterSpacing: '.14em', textTransform: 'uppercase', color: st.color }}>{st.label}</div>
        <div style={{ fontSize: 31, fontWeight: 600, lineHeight: 1.25, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{line}</div>
        {sub ? <div style={{ fontSize: 25, color: MUTED }}>{sub}</div> : null}
      </div>
      {r.total ? <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', fontSize: 25, color: MUTED }}><span>Today’s tasks</span><span style={{ flex: 1 }} /><span>{r.done || 0} of {r.total} done</span></div>
        <div style={{ height: 8, borderRadius: 9, background: TRACK, overflow: 'hidden' }}><div style={{ width: pct + '%', height: '100%', background: st.color }} /></div>
      </div> : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {r.next?.length ? r.next.slice(0, 2).map((x, n) => <div key={n} style={{ display: 'flex', gap: 10, fontSize: 25, color: SOFT, minWidth: 0 }}><span style={{ color: FAINT, width: 62, flexShrink: 0 }}>{taskTime(x.at) || 'Next'}</span><span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{wall(x.label, 60)}</span></div>)
          : !r.team ? <div style={{ fontSize: 25, color: FAINT }}>Nothing else assigned today</div> : null}
      </div>
    </div>
  )
}
