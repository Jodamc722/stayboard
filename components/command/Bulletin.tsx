'use client'
// THE BULLETIN — since 2026-12-10 a slim band on Today that opens the full board as a pop-up (revamp below).
// History: one cycling slide strip at the top of Today (Jon, 2026-10-06). Replaced the week
// Scoreboard; then, after the first two looks: "nothing should be static … everything should be
// cycling … a quote of the day that takes up the page … Eve's recommendations, things to prioritize
// … still too big, too clunky, not cohesive with our name, should look professional and clean".
//
// So: ONE card, one slide at a time, in Lighthouse's own type and colours (the display serif for the
// one big thing on each slide, ink on white, the app's emerald / amber / rose for state). It
// advances every few seconds with a thin progress line; it pauses while you point at it, type in it
// or have the post form open; the dots and arrows jump. Every slide is something:
//   Ops health    the day's one number (computed in DayKpis, lib/ops-health; health-bus carries it)
//   Have to       the day's must-dos + leader reminders (tick done in place)
//   Eve recommends one plan per slide from her latest review — what to prioritise, and the first step
//   Stats         welcome calls (3 / 7 days), glitch close time, 5★ reviews, guest rating, billable
//                 this week and claims recovered (money switch only)
//   Posts         Employee of the month, Quote of the day (a full slide), shout-outs, five-star
//                 reviews, announcements — with reactions
// Rules: lib/bulletin.ts. Data: /api/command/bulletin (+ /stats), /api/command/scoreboard,
// /api/eve/review (plans), the day already loaded (d.tiles).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Trash2, X, Check, Loader2, ChevronLeft, ChevronRight, Pin, ImagePlus, Crop } from 'lucide-react'
import { useCachedFetch, invalidateCache } from '@/lib/swr'
import type { CommandDay } from '@/lib/command-day'
import { TODAY_URL, type TodayRes } from './BulletinSections'
import { Screensaver } from './Screensaver'
import { IDLE_KEY, IDLE_AFTER_MIN, idleMinutes } from '@/lib/bulletin-saver'
import { changeText, type Lang } from '@/lib/bulletin-today'
import { KINDS, REACTIONS, MAX_PHOTOS, DEFAULT_FRAME, dueState, type Frame, type Post, type PostKind, type ReviewRef } from '@/lib/bulletin'

export const BULLETIN_URL = '/api/command/bulletin'

type BoardRes = { ok: boolean; error?: string; today: string; me: string; canPost: boolean; posts: Post[]; haveTo: Post[]; reviews?: ReviewRef[]; people?: string[]; quote?: { q: string; a: string; src: string }; celebrations?: { name: string; md: string; inDays: number }[]; birthdays?: Record<string, string> }

const KIND_LABEL: Record<PostKind, string> = { eotm: 'Employee of the month', quote: 'Quote of the day', reminder: 'Reminder', announcement: 'Announcement', review: 'Five-star review', shoutout: 'Shout-out' }

async function send(body: any): Promise<BoardRes> {
  const r = await fetch(BULLETIN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j.ok === false) throw new Error(j.error || 'Could not save')
  return j
}
const shortDay = (ymd?: string | null) => { if (!ymd) return ''; try { return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(ymd + 'T12:00:00Z')) } catch { return ymd } }
/** Shrink a phone photo in the browser (longest side 1600px, JPEG) so big iPhone shots and HEICs
 *  upload under the request limit, then store it through the app's uploader. null = it failed. */
async function uploadPhoto(file: File): Promise<string | null> {
  let blob: Blob = file
  try {
    const url = URL.createObjectURL(file)
    const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url })
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight))
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    URL.revokeObjectURL(url)
    const out = await new Promise<Blob | null>(ok => c.toBlob(ok, 'image/jpeg', 0.85))
    if (out) blob = out
  } catch { /* the browser couldn't read it — send the original and let the server decide */ }
  const fd = new FormData()
  fd.append('file', new File([blob], (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg', { type: blob.type || file.type }))
  try {
    const r = await fetch('/api/guidebook/upload', { method: 'POST', body: fd })
    const j = await r.json().catch(() => ({}))
    return j?.ok && j?.url ? String(j.url) : null
  } catch { return null }
}
/** Words that make a recommendation read as blame or bad news about people. */
const cap = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : s

type ComposeRes = { ok?: boolean; reviews?: ReviewRef[]; people?: string[] }
const oneLine = (s: string, max = 140) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, '') + '…' : t }

// ── THE REVAMP (Jon approved 2026-12-09; spec /mnt/project-files/bulletin/bulletin-revamp-spec.md) ──────
// On Today: ONE slim band (~72px), never a carousel. Three numbers and one rotating line; the whole band is
// a button that starts the screensaver (components/command/Screensaver.tsx; Jon 2026-12-09: "Pop up is bad,
// make it more of like a screensaver mode"). Leader posting sits under the band behind its Post button.
// The KPI / highlight / lowlight slides left Today: the tiles and the Hub already carry them. Bell and
// Slack links to a post (/command?tab=bulletin) open the pop-up. The old fold state (lh.bulletin.open.v2) is gone.
export function BulletinBoard({ d: _d }: { d: CommandDay }) {
  const q = useCachedFetch<BoardRes>(BULLETIN_URL, { ttl: 300_000 })
  const tq = useCachedFetch<TodayRes>(TODAY_URL, { ttl: 300_000 })
  // An old copy the server is rebuilding behind (`stale`), or a cold miss after a deploy: ask again soon.
  const tries = useRef(0)
  useEffect(() => {
    if (tries.current >= 4 || (!tq.data?.stale && !(tq.error && !tq.data))) return
    const t = setTimeout(() => { tries.current++; tq.refresh() }, tq.data?.stale ? 6000 : 10_000)
    return () => clearTimeout(t)
  }, [tq.data, tq.error, tq.refresh])
  const t = tq.data?.ok ? tq.data : null
  const [local, setLocal] = useState<BoardRes | null>(null)
  const data = local || q.data
  const [composing, setComposing] = useState<PostKind | null>(null)
  const [framing, setFraming] = useState<Post | null>(null)
  const [viewing, setViewing] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [posting, setPosting] = useState(false)
  const [saver, setSaver] = useState(false)
  const [lang, setLangState] = useState<Lang>('en')
  useEffect(() => { try { if (localStorage.getItem('lh.bulletin.lang') === 'es') setLangState('es'); localStorage.removeItem('lh.bulletin.open.v2'); if (new URLSearchParams(window.location.search).get('tab') === 'bulletin') setSaver(true) } catch { /* private window */ } }, [])
  const setLang = (l: Lang) => { setLangState(l); try { localStorage.setItem('lh.bulletin.lang', l) } catch { /* fine */ } }
  const cq = useCachedFetch<ComposeRes>(composing && data?.canPost ? BULLETIN_URL + '?compose=1' : null, { ttl: 300_000, live: false })
  const act = useCallback(async (body: any) => {
    setErr('')
    try { const j = await send(body); setLocal(prev => ({ ...(prev || q.data || {} as any), ...j })); invalidateCache(BULLETIN_URL); invalidateCache(BULLETIN_URL + '?compose=1') }
    catch (e: any) { setErr(e?.message || String(e)) }
  }, [q.data])

  // ── the band's one rotating line: a guest quote, an auto shout-out, a birthday, a new hire, a leader post
  const lines = useMemo(() => {
    const out: { key: string; text: string }[] = []
    const posts = (data?.posts || []).filter(p => p.kind !== 'reminder')
    for (const p of posts.filter(p => p.pinned || p.kind === 'eotm').slice(0, 2)) out.push({ key: 'p:' + p.id, text: postLine(p) })
    for (const b of (t?.birthdays || []).filter(b => b.inDays === 0)) out.push({ key: 'b:' + b.name, text: (lang === 'es' ? '🎂 Feliz cumpleaños, ' : '🎂 Happy birthday, ') + b.name })
    if (t?.hires?.length) out.push({ key: 'h', text: (lang === 'es' ? '👋 Bienvenidos: ' : '👋 Welcome to the team: ') + t.hires.map(h => h.name).join(', ') })
    for (const n of (t?.named || []).slice(0, 2)) out.push({ key: 'n:' + n.who + n.unit, text: (lang === 'es' ? 'Un huésped mencionó a ' + n.who : n.who + ' got a shout-out in a 5★ review') + ' · ' + n.unit })
    for (const l of (t?.love || []).slice(0, 4)) out.push({ key: 'l:' + l.id, text: '“' + l.quote + '” — ' + l.guest + ', ' + l.unit })
    for (const p of posts.filter(p => !p.pinned && p.kind !== 'eotm').slice(0, 3)) out.push({ key: 'p:' + p.id, text: postLine(p) })
    if (!out.length && data?.quote?.q) out.push({ key: 'q', text: '“' + data.quote.q + '” — ' + data.quote.a })
    return out
  }, [data, t, lang])
  const [paused, setPaused] = useState(false)
  const [tick, setTick] = useState(0)
  useEffect(() => { if (paused || lines.length < 2) return; const id = setInterval(() => setTick(n => n + 1), 10_000); return () => clearInterval(id) }, [paused, lines.length])
  const line = lines.length ? lines[tick % lines.length] : null

  const num = (v: ReactNode, label: string) => (
    <div className="min-w-0 shrink-0">
      <div className="lh-display text-[24px] leading-none text-ink tabular-nums">{v}</div>
      <div className="text-[11px] text-muted mt-1 truncate">{label}</div>
    </div>
  )
  const es = lang === 'es'
  const third = t?.band?.five
    ? num(<>{t.band.five.now}<span className="text-[12px] text-muted font-sans"> {changeText(t.band.five.now, t.band.five.prev, lang).split(' ')[0]}</span></>, es ? '5★ esta semana' : '5★ this week')
    : num(t ? t.band.answered : '–', es ? 'chats respondidos hoy' : 'guest chats answered today')
  const me = data?.me || '', canPost = !!data?.canPost
  const shown = (data?.posts || []).filter(p => p.kind !== 'quote')
  const reminders = data?.haveTo || []
  const viewingPost = viewing ? data?.posts.find(x => x.id === viewing) : null

  // ── THE SCREENSAVER (Jon, 2026-12-09: "Pop up is bad, make it more of like a screensaver mode") ──
  // The "Screensaver mode" button asks for fullscreen (allowed on a click; the band itself no longer starts it,
  // Jon 2026-12-10: "should be a mode you select"); the opt-in idle start
  // can't, so it fills the window instead. Rules: lib/bulletin-saver.ts.
  const startSaver = useCallback((full: boolean) => {
    if (full) { try { document.documentElement.requestFullscreen?.().catch(() => { /* fills the window instead */ }) } catch { /* not supported */ } }
    setSaver(true)
  }, [])
  const [idleMin, setIdleMin] = useState(0)
  // Jon, 2026-12-10: "Screensaver should be a mode you select". Idle start is an opt-in tick, off for everyone.
  useEffect(() => { let v: string | null = null; try { v = localStorage.getItem(IDLE_KEY); localStorage.removeItem('lh.bulletin.idle') } catch { /* private window */ } setIdleMin(idleMinutes(v)) }, [])
  const pickIdle = (on: boolean) => { setIdleMin(on ? IDLE_AFTER_MIN : 0); try { localStorage.setItem(IDLE_KEY, on ? '1' : '0') } catch { /* fine */ } }
  useEffect(() => {
    if (!idleMin || saver) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const arm = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => { if (document.visibilityState === 'visible') setSaver(true) }, idleMin * 60_000) }
    const evs = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'wheel'] as const
    evs.forEach(e => window.addEventListener(e, arm, { passive: true }))
    arm()
    return () => { if (timer) clearTimeout(timer); evs.forEach(e => window.removeEventListener(e, arm)) }
  }, [idleMin, saver])

  // LIVE (Jon, 2026-12-09): the screensaver with the leader scenes, in its own window for a second monitor.
  const openLive = () => { try { window.open('/bulletin/live', 'lh-live', 'popup,width=1600,height=900') } catch { /* blocked */ } }
  // THE BAND (design pass, 2026-12-11: "the bulletin is quite messy"). One calm card, laid out in flow — the
  // controls used to float over it (absolute), and on a phone they sat on top of the word "Bulletin".
  // Phone: name + controls, then the numbers, then the line. Tablet: name + controls, then numbers and line.
  // Wide: everything on one row. The controls are quiet text buttons; Screensaver mode is the one outlined.
  const ctl = 'inline-flex items-center gap-1.5 rounded-lg px-2.5 h-8 text-[12.5px] font-medium text-muted hover:text-ink hover:bg-app whitespace-nowrap'
  return (
    <div>
      <div
        onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
        className="w-full rounded-2xl border border-line bg-white px-4 py-3.5 sm:px-5 sm:py-4 flex flex-wrap items-center gap-x-8 gap-y-3">
        <div className="order-1 shrink-0 flex items-baseline gap-2.5">
          <span className="lh-display text-[22px] leading-none text-ink">Bulletin</span>
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden />{es ? 'Hoy, en vivo' : 'Today, live'}</span>
        </div>
        <div className="order-3 xl:order-2 basis-full xl:basis-0 grow min-w-0 flex flex-wrap sm:flex-nowrap items-center gap-x-8 gap-y-3">
          <div className="flex items-center gap-7 sm:gap-8 shrink-0">
            {num(t ? <>{t.band.cleans.done}<span className="text-muted text-[15px]"> / {t.band.cleans.due}</span></> : '–', es ? 'limpiezas hoy' : 'cleans done today')}
            {num(t ? t.band.issuesOpen : '–', es ? 'problemas abiertos' : 'guest issues open')}
            {third}
          </div>
          <div className="basis-full sm:basis-auto flex-1 min-w-0 sm:border-l sm:border-line sm:pl-8 text-[13.5px] leading-snug text-ink/80 line-clamp-2 sm:line-clamp-1" aria-live="polite">
            {line ? <span key={line.key} className="lh-fade">{line.text}</span> : null}
          </div>
        </div>
        <div className="order-2 xl:order-3 ml-auto flex items-center gap-0.5 -mr-1.5">
          <label className="inline-flex items-center gap-1.5 px-2 h-8 text-[12px] text-muted cursor-pointer hover:text-ink" title={es ? 'Abrir el protector solo tras ' + IDLE_AFTER_MIN + ' min sin actividad en Hoy' : 'Start the screensaver by itself after ' + IDLE_AFTER_MIN + ' minutes with no activity on Today'}>
            <input type="checkbox" checked={idleMin > 0} onChange={e => pickIdle(e.target.checked)} className="accent-ink" />
            {es ? 'Auto' : 'Auto-start'}
          </label>
          <button type="button" onClick={() => startSaver(true)} className={ctl + ' !text-ink border border-line hover:border-ink/40 hover:!bg-white'} title={es ? 'Abrir el protector de pantalla a pantalla completa' : 'Open the screensaver, full screen'}>{es ? 'Protector' : 'Screensaver'}<span className="hidden sm:inline">{es ? '' : ' mode'}</span></button>
          {canPost && <button type="button" onClick={() => setPosting(p => !p)} aria-expanded={posting} className={ctl + (posting ? ' !text-ink bg-app' : '')}>{es ? 'Publicar' : 'Post'}</button>}
          {canPost && <button type="button" onClick={openLive} title="Open Live in its own window, for a second screen" className={ctl}>Live</button>}
        </div>
      </div>

      {/* LEADER POSTING, BACK UNDER THE BAND (no pop-up any more): the composer and the posts, inline. */}
      {posting && canPost && data && (
        <div className="mt-2 rounded-2xl border border-line bg-white p-4 sm:p-5">
          {viewingPost ? (
            <PostView p={viewingPost} me={me} canPost={canPost} act={act} onClose={() => setViewing(null)} />
          ) : framing ? (
            <FrameDialog p={framing} onClose={() => setFraming(null)} onSave={async frames => { await act({ action: 'edit', id: framing.id, post: { frames } }); setFraming(null) }} />
          ) : composing ? (
            <Composer data={{ ...data, reviews: cq.data?.reviews ?? data.reviews, people: cq.data?.people ?? data.people }} loadingLists={!cq.data && !cq.error} initial={composing} onClose={() => setComposing(null)} onPost={async p => { await act({ action: 'create', post: p }); setComposing(null) }} onAct={act} />
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-[13.5px] font-semibold text-ink">{es ? 'Publicaciones' : 'Posts'}</span>
                <button onClick={() => setComposing('eotm')} className="ml-auto inline-flex items-center gap-1 rounded-lg bg-ink text-white px-3 h-8 text-[12.5px] font-semibold">{es ? 'Nueva publicación' : 'New post'}</button>
                <button onClick={() => setPosting(false)} aria-label="Close" className="w-8 h-8 rounded-lg flex items-center justify-center text-muted hover:text-ink hover:bg-slate-100"><X size={15} /></button>
              </div>
              {reminders.length > 0 && (
                <div className="rounded-xl border border-line px-3 py-2">
                  <div className="text-[12px] font-medium text-muted mb-1">{es ? 'Recordatorios' : 'Reminders'}</div>
                  {reminders.map(r => <PostSlide key={r.id} p={r} me={me} canPost={canPost} act={act} onOpen={x => setViewing(x.id)} />)}
                </div>
              )}
              {shown.filter(p => p.kind !== 'reminder').length ? (
                <div className="grid md:grid-cols-2 gap-3">
                  {shown.filter(p => p.kind !== 'reminder').map(p => (
                    <div key={p.id} className="rounded-xl border border-line px-4 py-3">
                      <div className="text-[11.5px] font-medium text-muted mb-1.5">{KIND_LABEL[p.kind]}</div>
                      <PostSlide p={p} me={me} canPost={canPost} act={act} onFrame={setFraming} onOpen={x => setViewing(x.id)} />
                    </div>
                  ))}
                </div>
              ) : <p className="text-[12.5px] text-muted">{es ? 'Nada publicado todavía.' : 'Nothing posted yet.'}</p>}
            </div>
          )}
          {err && <div className="mt-3 text-[12px] text-rose-700">{err}</div>}
        </div>
      )}

      {saver && <Screensaver mode={canPost ? 'leader' : 'team'} onExit={() => setSaver(false)} />}
    </div>
  )
}

const postLine = (p: Post) => oneLine(p.kind === 'review' && p.review ? '“' + p.review.text + '” — ' + p.review.guest + ', ' + p.review.unit : p.kind === 'quote' ? '“' + (p.body || p.title) + '”' + (p.body && p.title ? ' — ' + p.title : '') : (KIND_LABEL[p.kind] + ': ') + [p.title, p.body].filter(Boolean).join(' — '), 160)

// ── SLIDES ──────────────────────────────────────────────────────────────────────────────────────
// A post with photos: the photos on the left (they cross-fade every few seconds when there are
// several — nothing on the board sits still), the words on the right. Tap a photo to open it full size.
function PostSlide(props: { p: Post; me: string; canPost: boolean; act: (b: any) => Promise<void>; onFrame?: (p: Post) => void; onOpen?: (p: Post) => void }) {
  const ph = props.p.photos || []
  // Tap anywhere on a post that isn't a control → open it full size (photos, the whole text, replies).
  const open = (e: React.MouseEvent) => { if (!(e.target as Element).closest('button,a,input,label')) props.onOpen?.(props.p) }
  if (!ph.length) return <div onClick={open} className="cursor-pointer"><PostBody {...props} /></div>
  return (
    <div onClick={open} className="flex flex-row gap-3 sm:gap-4 items-center cursor-pointer">
      <div className="relative shrink-0 group">
        <PhotoCycler photos={ph} frames={props.p.frames} />
        {props.canPost && props.onFrame && (
          <button onClick={() => props.onFrame!(props.p)} className="absolute top-1.5 right-1.5 inline-flex items-center gap-1 rounded-md bg-black/55 text-white text-[11px] font-semibold px-1.5 h-6 opacity-0 group-hover:opacity-100 focus:opacity-100">
            <Crop size={11} /> Adjust
          </button>
        )}
      </div>
      <div className="flex-1 min-w-0"><PostBody {...props} /></div>
    </div>
  )
}

// THE SLIDE'S PHOTO BOX — 210×132 on a desktop, full width on a phone. Every photo sits in it the
// way its frame says: FILL crops to the box at the chosen spot and zoom; FIT shows the whole photo
// over a soft blurred copy of itself, so a tall phone shot never gets its head cut off.
const BOX = 'w-[118px] h-[104px] sm:w-[210px] sm:h-[124px]'
function FramedImg({ src, frame, className = '' }: { src: string; frame?: Frame; className?: string }) {
  const f = frame || DEFAULT_FRAME
  /* eslint-disable @next/next/no-img-element */
  if (f.fit === 'fit') return (
    <span className={'absolute inset-0 overflow-hidden ' + className}>
      <img src={src} alt="" aria-hidden className="absolute inset-0 w-full h-full object-cover scale-110 blur-md opacity-60" />
      <img src={src} alt="" className="absolute inset-0 w-full h-full object-contain" draggable={false} />
    </span>
  )
  return (
    <span className={'absolute inset-0 overflow-hidden ' + className}>
      <img src={src} alt="" draggable={false} className="absolute inset-0 w-full h-full object-cover"
        style={{ objectPosition: f.x + '% ' + f.y + '%', transform: 'scale(' + f.z + ')', transformOrigin: f.x + '% ' + f.y + '%' }} />
    </span>
  )
  /* eslint-enable @next/next/no-img-element */
}
function PhotoCycler({ photos, frames }: { photos: string[]; frames?: Frame[] }) {
  const [i, setI] = useState(0)
  useEffect(() => {
    if (photos.length < 2) return
    const t = setInterval(() => setI(x => (x + 1) % photos.length), 3000)
    return () => clearInterval(t)
  }, [photos.length])
  return (
    <span className={'relative block rounded-xl overflow-hidden bg-slate-100 ' + BOX}>
      {photos.map((u, k) => <FramedImg key={u} src={u} frame={frames?.[k]} className={'transition-opacity duration-700 ' + (k === i ? 'opacity-100' : 'opacity-0')} />)}
      {photos.length > 1 && (
        <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 flex gap-1">
          {photos.map((u, k) => <span key={u} className={'h-1 rounded-full ' + (k === i ? 'w-3 bg-white' : 'w-1 bg-white/60')} />)}
        </span>
      )}
    </span>
  )
}

// THE FRAMING EDITOR — one photo at a time in a box the shape of the slide's. Fill: drag the photo
// to choose what shows, the slider zooms in. Fit: the whole photo. What you see is what the slide shows.
function FrameEditor({ photos, frames, onChange }: { photos: string[]; frames: Frame[]; onChange: (f: Frame[]) => void }) {
  const [at, setAt] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; fx: number; fy: number } | null>(null)
  const f = frames[at] || DEFAULT_FRAME
  const set = (patch: Partial<Frame>) => onChange(frames.map((x, k) => k === at ? { ...(x || DEFAULT_FRAME), ...patch } : (x || DEFAULT_FRAME)))
  const down = (e: React.PointerEvent) => { if (f.fit !== 'fill') return; (e.target as Element).setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, fx: f.x, fy: f.y } }
  const move = (e: React.PointerEvent) => {
    const d = drag.current, el = box.current
    if (!d || !el) return
    const r = el.getBoundingClientRect()
    // Dragging right shows more of the left of the photo, so the focus point moves the other way.
    const k = 100 / f.z
    set({ x: Math.max(0, Math.min(100, d.fx - ((e.clientX - d.x) / r.width) * k)), y: Math.max(0, Math.min(100, d.fy - ((e.clientY - d.y) / r.height) * k)) })
  }
  const up = () => { drag.current = null }
  if (!photos.length) return null
  return (
    <div className="flex flex-col sm:flex-row gap-3">
      <div ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        className={'relative rounded-xl overflow-hidden bg-slate-100 shrink-0 w-full sm:w-[315px] h-[198px] touch-none select-none ' + (f.fit === 'fill' ? 'cursor-grab active:cursor-grabbing' : '')}>
        <FramedImg src={photos[at]} frame={f} />
      </div>
      <div className="flex-1 min-w-0 space-y-2.5">
        {photos.length > 1 && (
          <div className="flex gap-1.5">
            {photos.map((u, k) => (
              <button key={u} onClick={() => setAt(k)} aria-label={'Photo ' + (k + 1)} className={'relative w-12 h-9 rounded-md overflow-hidden ' + (k === at ? 'ring-2 ring-ink' : 'opacity-70 hover:opacity-100')}>
                <FramedImg src={u} frame={frames[k]} />
              </button>
            ))}
          </div>
        )}
        <div className="inline-flex rounded-lg border border-line p-0.5" role="radiogroup" aria-label="How the photo fits">
          {([['fill', 'Fill the box'], ['fit', 'Show whole photo']] as const).map(([k, l]) => (
            <button key={k} role="radio" aria-checked={f.fit === k} onClick={() => set({ fit: k })}
              className={'text-[12px] font-medium rounded-md px-2.5 h-7 ' + (f.fit === k ? 'bg-ink text-white' : 'text-ink hover:bg-slate-50')}>{l}</button>
          ))}
        </div>
        {f.fit === 'fill' ? (
          <>
            <label className="flex items-center gap-2 text-[12px] text-muted">Zoom
              <input type="range" min={1} max={3} step={0.05} value={f.z} onChange={e => set({ z: Number(e.target.value) })} className="flex-1 accent-[#0f172a]" />
              <span className="tabular-nums w-9 text-right">{f.z.toFixed(1)}×</span>
            </label>
            <p className="text-[11.5px] text-muted">Drag the photo to choose what shows.</p>
          </>
        ) : <p className="text-[11.5px] text-muted">The whole photo shows, with a soft blur filling the sides.</p>}
        <button onClick={() => set({ ...DEFAULT_FRAME })} className="text-[12px] text-muted hover:text-ink underline">Reset</button>
      </div>
    </div>
  )
}

/** A post opened full size: every photo whole, the full text, reactions and replies. The strip pauses. */
function PostView({ p, me, canPost, act, onClose }: { p: Post; me: string; canPost: boolean; act: (b: any) => Promise<void>; onClose: () => void }) {
  const ph = p.photos || []
  const [at, setAt] = useState(0)
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const doReply = async () => { if (!reply.trim()) return; setBusy(true); try { await act({ action: 'reply', id: p.id, text: reply }); setReply('') } finally { setBusy(false) } }
  const text = p.kind === 'review' && p.review ? p.review.text : p.body
  return (
    <div className="px-4 py-3">
      <div className="flex items-center gap-2 mb-2"><span className="text-[12px] text-muted flex-1">{KIND_LABEL[p.kind]} · {p.by}</span><button onClick={onClose} aria-label="Close" className="text-muted hover:text-ink"><X size={15} /></button></div>
      <div className="flex flex-col md:flex-row gap-4">
        {ph.length > 0 && (
          <div className="md:w-[420px] shrink-0">
            <div className="relative rounded-xl overflow-hidden bg-slate-100 h-[260px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ph[at]} alt="" aria-hidden className="absolute inset-0 w-full h-full object-cover scale-110 blur-md opacity-50" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ph[at]} alt="" className="absolute inset-0 w-full h-full object-contain" />
              {ph.length > 1 && <>
                <button onClick={() => setAt((at - 1 + ph.length) % ph.length)} aria-label="Previous photo" className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/45 text-white flex items-center justify-center"><ChevronLeft size={15} /></button>
                <button onClick={() => setAt((at + 1) % ph.length)} aria-label="Next photo" className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/45 text-white flex items-center justify-center"><ChevronRight size={15} /></button>
              </>}
              <a href={ph[at]} target="_blank" rel="noreferrer" className="absolute bottom-2 right-2 text-[11px] font-semibold rounded-md bg-black/50 text-white px-1.5 h-6 inline-flex items-center">Open original</a>
            </div>
          </div>
        )}
        <div className="flex-1 min-w-0">
          {p.kind === 'review' && p.review && <div className="text-amber-500 text-[13px] tracking-[1px]">{'★'.repeat(Math.round(p.review.stars))}</div>}
          {p.title && <div className="lh-display text-[26px] leading-[1.15] text-ink">{p.kind === 'quote' && !p.body ? '“' + p.title + '”' : p.title}</div>}
          {text && <div className={(p.kind === 'quote' || p.kind === 'review' ? 'lh-display text-[19px] leading-[1.35] text-ink' : 'text-[13.5px] text-ink/80') + ' mt-1 whitespace-pre-line'}>{p.kind === 'quote' || p.kind === 'review' ? '“' + text + '”' : text}</div>}
          {p.kind === 'review' && p.review && <div className="text-[12px] text-muted mt-1">{p.review.guest}, {p.review.unit}, {shortDay(p.review.date)}</div>}
          <div className="flex items-center gap-1 mt-3">
            {REACTIONS.map(e => {
              const who = p.reactions?.[e] || [], mine = who.includes(me)
              return <button key={e} onClick={() => act({ action: 'react', id: p.id, emoji: e })} aria-pressed={mine} className={'text-[13px] rounded-full px-2 h-7 inline-flex items-center gap-1 border ' + (mine ? 'border-ink/30 bg-slate-50' : 'border-line')}>{e}{who.length ? <span className="text-[11px] font-semibold tabular-nums">{who.length}</span> : null}</button>
            })}
          </div>
          <div className="mt-3 space-y-1">
            {(p.replies || []).map(r => (
              <div key={r.id} className="text-[12.5px] flex gap-1.5 group"><span className="font-semibold text-ink shrink-0">{r.by}</span><span className="text-ink/80 flex-1">{r.text}</span>
                {canPost && <button onClick={() => act({ action: 'unreply', id: p.id, replyId: r.id })} aria-label="Remove reply" className="opacity-0 group-hover:opacity-100 text-muted hover:text-rose-600"><X size={11} /></button>}</div>
            ))}
            <div className="flex gap-1.5 pt-1">
              <input value={reply} onChange={e => setReply(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') doReply() }} placeholder={p.kind === 'eotm' || p.kind === 'shoutout' ? 'Say congrats…' : 'Write a reply… @name tags them'} className="flex-1 min-w-0 text-[12.5px] rounded-lg border border-line px-2.5 py-1.5" />
              <button onClick={doReply} disabled={busy || !reply.trim()} className="rounded-lg px-3 text-[12px] font-semibold bg-ink text-white disabled:opacity-40">{busy ? <Loader2 size={12} className="animate-spin" /> : 'Send'}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** Adjusting the photos of a post already on the board (leaders): the strip pauses on this. */
function FrameDialog({ p, onSave, onClose }: { p: Post; onSave: (frames: Frame[]) => Promise<void>; onClose: () => void }) {
  const [frames, setFrames] = useState<Frame[]>(() => (p.photos || []).map((_, k) => p.frames?.[k] || DEFAULT_FRAME))
  const [busy, setBusy] = useState(false)
  return (
    <div className="px-4 py-3 space-y-3">
      <div className="flex items-center gap-2"><span className="text-[13px] font-semibold text-ink flex-1">Adjust photos{p.title ? ' · ' + p.title : ''}</span><button onClick={onClose} aria-label="Close" className="text-muted hover:text-ink"><X size={15} /></button></div>
      <FrameEditor photos={p.photos || []} frames={frames} onChange={setFrames} />
      <div className="flex justify-end gap-2">
        <button onClick={onClose} className="rounded-lg px-3 h-8 text-[12.5px] font-semibold border border-line text-ink">Cancel</button>
        <button disabled={busy} onClick={async () => { setBusy(true); try { await onSave(frames) } finally { setBusy(false) } }} className="rounded-lg px-3 h-8 text-[12.5px] font-semibold bg-ink text-white inline-flex items-center gap-1.5 disabled:opacity-40">{busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Save</button>
      </div>
    </div>
  )
}

function PostBody({ p, me, canPost, act }: { p: Post; me: string; canPost: boolean; act: (b: any) => Promise<void> }) {
  const reactions = (
    <div className="flex items-center gap-1 mt-2">
      {REACTIONS.map(e => {
        const who = p.reactions?.[e] || [], mine = who.includes(me)
        return (
          <button key={e} onClick={() => act({ action: 'react', id: p.id, emoji: e })} aria-pressed={mine} aria-label={'React ' + e}
            className={'text-[12px] rounded-full px-1.5 h-6 inline-flex items-center gap-1 border ' + (mine ? 'border-ink/30 bg-slate-50' : who.length ? 'border-line' : 'border-transparent opacity-50 hover:opacity-100')}>
            {e}{who.length ? <span className="text-[11px] font-semibold tabular-nums text-ink">{who.length}</span> : null}
          </button>
        )
      })}
      <span className="flex-1" />
      <span className="text-[11px] text-muted">{p.by}</span>
      {canPost && <button onClick={() => act({ action: 'edit', id: p.id, post: { pinned: !p.pinned } })} aria-label={p.pinned ? 'Unpin' : 'Pin first'} className={'ml-1 ' + (p.pinned ? 'text-ink' : 'text-muted hover:text-ink')}><Pin size={12} /></button>}
      {canPost && <button onClick={() => act({ action: 'delete', id: p.id })} aria-label="Take down" className="text-muted hover:text-rose-600"><Trash2 size={12} /></button>}
    </div>
  )
  if (p.kind === 'quote') return (
    <figure>
      <blockquote className="lh-display text-[26px] sm:text-[30px] leading-[1.2] text-ink">“{p.body || p.title}”</blockquote>
      {p.body && p.title && <figcaption className="text-[13px] text-muted mt-1">— {p.title}</figcaption>}
      {reactions}
    </figure>
  )
  if (p.kind === 'eotm') return (
    <div>
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-full bg-ink text-white flex items-center justify-center lh-display text-[19px] shrink-0">{(p.title || '?').split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}</div>
        <div className="min-w-0">
          <div className="lh-display text-[28px] leading-none text-ink">{p.title}</div>
          {p.body && <div className="text-[13px] text-ink/75 mt-1 line-clamp-2">{p.body}</div>}
        </div>
      </div>
      {reactions}
    </div>
  )
  if (p.kind === 'review' && p.review) return (
    <figure>
      <div className="text-amber-500 text-[13px] tracking-[1px] leading-none" aria-label={p.review.stars + ' stars'}>{'★'.repeat(Math.round(p.review.stars))}</div>
      <blockquote className="lh-display text-[19px] leading-[1.3] text-ink mt-1 line-clamp-2">“{p.review.text}”</blockquote>
      <figcaption className="text-[12px] text-muted mt-0.5">{p.review.guest}, {p.review.unit}{p.review.channel ? ', ' + cap(p.review.channel) : ''}, {shortDay(p.review.date)}</figcaption>
      {reactions}
    </figure>
  )
  return (
    <div>
      {p.title && <div className="lh-display text-[24px] leading-[1.15] text-ink">{p.title}</div>}
      {p.body && <div className="text-[13px] text-ink/75 mt-0.5 line-clamp-2 whitespace-pre-line">{p.body}</div>}
      {reactions}
    </div>
  )
}


function Composer({ data, loadingLists, initial, onClose, onPost, onAct }: { data: BoardRes; loadingLists?: boolean; initial: PostKind; onClose: () => void; onPost: (p: any) => Promise<void>; onAct: (b: any) => Promise<void> }) {
  const [kind, setKind] = useState<PostKind>(initial)
  const [bday, setBday] = useState(false)
  const [bName, setBName] = useState(''); const [bDate, setBDate] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [due, setDue] = useState('')
  const [owner, setOwner] = useState('')
  const [pinned, setPinned] = useState(false)
  const [review, setReview] = useState<ReviewRef | null>(null)
  const [busy, setBusy] = useState(false)
  const person = kind === 'eotm' || kind === 'shoutout'
  const field = 'w-full text-[13px] rounded-lg border border-line px-2.5 py-1.5 bg-white focus:outline-none focus:border-ink/40'
  const [photos, setPhotos] = useState<string[]>([])
  const [frames, setFrames] = useState<Frame[]>([])
  const [framingOpen, setFramingOpen] = useState(false)
  const [up, setUp] = useState(false)
  const [upErr, setUpErr] = useState('')
  const addPhotos = async (files: FileList | null) => {
    if (!files || !files.length) return
    setUp(true); setUpErr('')
    const got: string[] = []
    for (const f of Array.from(files).slice(0, MAX_PHOTOS - photos.length)) { const u = await uploadPhoto(f); if (u) got.push(u) }
    setPhotos(x => x.concat(got).slice(0, MAX_PHOTOS))
    setFrames(x => x.concat(got.map(() => DEFAULT_FRAME)).slice(0, MAX_PHOTOS))
    if (got.length < Math.min(files.length, MAX_PHOTOS - photos.length)) setUpErr('A photo did not upload. Try a JPG or PNG.')
    setUp(false)
  }
  const ok = kind === 'review' ? !!review : !!(title.trim() || body.trim() || photos.length)
  const submit = async () => { setBusy(true); try { await onPost({ kind, title, body, due: due || null, owner: owner || null, pinned, review, photos, frames }) } finally { setBusy(false) } }
  const titleLabel = person ? 'Who' : kind === 'quote' ? 'Who said it (optional)' : kind === 'reminder' ? 'What has to get done' : kind === 'review' ? 'Headline (optional)' : 'Headline'
  const bodyLabel = kind === 'eotm' ? 'Why they earned it' : kind === 'shoutout' ? 'What they did' : kind === 'quote' ? 'The quote' : kind === 'reminder' ? 'Details (optional)' : kind === 'review' ? 'Your note (optional)' : 'Details'
  const life = kind === 'quote' ? 'Up today only.' : kind === 'eotm' ? 'Up until the end of the month.' : kind === 'reminder' ? 'Shows under Have to until ticked done.' : kind === 'review' ? 'Up for two weeks.' : 'Up for a week.'
  return (
    <div className="px-4 py-3 space-y-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {KINDS.map(k => (
          <button key={k.key} onClick={() => { setKind(k.key); setBday(false) }} aria-pressed={!bday && kind === k.key}
            className={'text-[12px] font-medium rounded-lg px-2.5 h-7 border ' + (!bday && kind === k.key ? 'bg-ink text-white border-ink' : 'border-line text-ink hover:border-ink/40')}>{k.label}</button>
        ))}
        <button onClick={() => setBday(true)} aria-pressed={bday}
          className={'text-[12px] font-medium rounded-lg px-2.5 h-7 border ' + (bday ? 'bg-ink text-white border-ink' : 'border-line text-ink hover:border-ink/40')}>Birthday</button>
        <span className="flex-1" />
        <button onClick={onClose} aria-label="Close" className="text-muted hover:text-ink"><X size={15} /></button>
      </div>
      {bday && (
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_auto_auto] gap-2 items-end">
            <label className="block"><span className="text-[11.5px] text-muted">Who</span><input value={bName} onChange={e => setBName(e.target.value)} list="bulletin-people" className={field} placeholder="Start typing a name" /><datalist id="bulletin-people">{(data.people || []).map(n => <option key={n} value={n} />)}</datalist></label>
            <label className="block"><span className="text-[11.5px] text-muted">Birthday</span><input type="date" value={bDate} onChange={e => setBDate(e.target.value)} className={field} /></label>
            <button disabled={!bName.trim() || !bDate || busy} onClick={async () => { setBusy(true); try { await onAct({ action: 'birthday', name: bName, date: bDate }); setBName(''); setBDate('') } finally { setBusy(false) } }}
              className="rounded-lg px-3 h-8 text-[12.5px] font-semibold bg-ink text-white disabled:opacity-40">Save</button>
          </div>
          <div className="text-[11.5px] text-muted">Only the month and day are kept. It shows on the board on the day, and in the week before.</div>
          {Object.keys(data.birthdays || {}).length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(data.birthdays || {}).sort((a, b) => a[1].localeCompare(b[1])).map(([n, md]) => (
                <span key={n} className="inline-flex items-center gap-1 text-[12px] rounded-lg border border-line px-2 h-7">{n} <span className="text-muted">{shortDay('2000-' + md)}</span>
                  <button onClick={() => onAct({ action: 'unbirthday', name: n })} aria-label={'Remove ' + n} className="text-muted hover:text-rose-600"><X size={11} /></button></span>
              ))}
            </div>
          )}
        </div>
      )}
      {!bday && kind === 'review' && (
        <div className="space-y-1 max-h-[220px] overflow-y-auto pr-1">
          {!(data.reviews || []).length && <div className="text-[12.5px] text-muted">{loadingLists ? 'Reading the last three weeks of five-star reviews…' : 'No new five-star reviews with a written comment in the last three weeks.'}</div>}
          {(data.reviews || []).map(r => (
            <button key={r.id} onClick={() => setReview(r)} className={'block w-full text-left rounded-lg border px-2.5 py-1.5 ' + (review?.id === r.id ? 'border-ink' : 'border-line hover:border-ink/30')}>
              <div className="text-[11.5px] text-muted"><span className="text-amber-500">★★★★★</span> {r.guest}, {r.unit}, {shortDay(r.date)}</div>
              <div className="text-[12.5px] text-ink line-clamp-1">{r.text}</div>
            </button>
          ))}
        </div>
      )}
      {!bday && <>
      <div className="grid sm:grid-cols-[1fr_1fr] gap-2">
        <label className="block"><span className="text-[11.5px] text-muted">{titleLabel}</span>
          <input value={title} onChange={e => setTitle(e.target.value)} list={person ? 'bulletin-people' : undefined} className={field} placeholder={person ? 'Start typing a name' : ''} />
          {person && <datalist id="bulletin-people">{(data.people || []).map(n => <option key={n} value={n} />)}</datalist>}
        </label>
        {kind === 'reminder' ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="block"><span className="text-[11.5px] text-muted">Due</span><input type="date" value={due} onChange={e => setDue(e.target.value)} className={field} /></label>
            <label className="block"><span className="text-[11.5px] text-muted">Whose</span><input value={owner} onChange={e => setOwner(e.target.value)} list="bulletin-people2" className={field} /><datalist id="bulletin-people2">{(data.people || []).map(n => <option key={n} value={n} />)}</datalist></label>
          </div>
        ) : (
          <label className="block"><span className="text-[11.5px] text-muted">{bodyLabel}</span><input value={body} onChange={e => setBody(e.target.value)} className={field} /></label>
        )}
      </div>
      {kind === 'reminder' && <label className="block"><span className="text-[11.5px] text-muted">{bodyLabel}</span><input value={body} onChange={e => setBody(e.target.value)} className={field} /></label>}
      {kind !== 'reminder' && (
        <div className="flex flex-wrap items-center gap-2">
          {photos.map((u, i) => (
            <span key={u} className="relative w-16 h-12 rounded-lg overflow-hidden bg-slate-100">
              <FramedImg src={u} frame={frames[i]} />
              <button onClick={() => { setPhotos(x => x.filter((_, k) => k !== i)); setFrames(x => x.filter((_, k) => k !== i)) }} aria-label="Remove photo" className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/60 text-white flex items-center justify-center"><X size={10} /></button>
            </span>
          ))}
          {photos.length < MAX_PHOTOS && (
            <label className={'inline-flex items-center gap-1.5 rounded-lg border border-dashed border-line px-2.5 h-8 text-[12px] font-medium text-ink cursor-pointer hover:border-ink/40 ' + (up ? 'opacity-60 pointer-events-none' : '')}>
              {up ? <Loader2 size={12} className="animate-spin" /> : <ImagePlus size={13} />} {up ? 'Uploading…' : photos.length ? 'Add more' : 'Add photos'}
              <input type="file" accept="image/*" multiple className="hidden" onChange={e => { addPhotos(e.target.files); e.target.value = '' }} />
            </label>
          )}
          {photos.length > 0 && <button onClick={() => setFramingOpen(o => !o)} className={'inline-flex items-center gap-1.5 rounded-lg border px-2.5 h-8 text-[12px] font-medium ' + (framingOpen ? 'border-ink text-ink' : 'border-line text-ink hover:border-ink/40')}><Crop size={12} /> Crop & fit</button>}
          <span className="text-[11.5px] text-muted">Up to {MAX_PHOTOS}. They rotate on the slide.</span>
          {upErr && <span className="text-[11.5px] text-rose-700">{upErr}</span>}
        </div>
      )}
      {kind !== 'reminder' && framingOpen && photos.length > 0 && <FrameEditor photos={photos} frames={frames} onChange={setFrames} />}
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-[12px] text-ink inline-flex items-center gap-1.5"><input type="checkbox" checked={pinned} onChange={e => setPinned(e.target.checked)} /> Show first</label>
        <span className="text-[12px] text-muted flex-1">{life}</span>
        <button onClick={submit} disabled={!ok || busy} className="rounded-lg px-3 h-8 text-[12.5px] font-semibold bg-ink text-white inline-flex items-center gap-1.5 disabled:opacity-40">
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Post
        </button>
      </div>
      </>}
    </div>
  )
}
