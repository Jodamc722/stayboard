'use client'
// Guidebook v3.4 — everything customizable: every fixed label/caption is editable via sections._labels.
// Editorial-grade rendering. Stay type (Julius Sans One + Montserrat, 2026-12-18), full-bleed cover with
// gradient scrim (text always readable over photos), vision-assigned imagery per page, lean page
// set (respects sections.omit + empty content), Salato-style hairline accents, page numbers, and
// print-exact US Letter (8.5x11) output (@page, exact colors, no app chrome).
import { themeForBook, THEME_CHOICES, SMART } from '@/lib/guide-themes'
import { stayHeading, photoRules } from '@/lib/guide-stay-rules'
import { guideFaq } from '@/components/GuideMobile'
import { printPrefs, isCommonSense, howtoShown, isMapItem, splitSteps, dedupeHowtos } from '@/lib/guide-print'
import { guideSignoff, guideHostLabel, guideHostName, guideBrand, flyerSignoffDefault, FLYER_WELCOME_DEFAULT, FLYER_WELCOME_MAX } from '@/lib/guide-voice'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { ArrowLeft, Paperclip, Pencil, Printer, Save, Share2, Sparkles, Trash2, Loader2, X } from 'lucide-react'
import { DEFAULT_EMERGENCY_CONTACTS, keepContact } from '@/lib/emergency'

const QR = 'https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=' + encodeURIComponent('https://stay-hospitality.com')
// Stay type (2026-12-18): Julius Sans One headings, Montserrat body — the digital guide's pair.
const SERIF = "'Julius Sans One', Helvetica, Arial, sans-serif"
const SANS = "Montserrat, Helvetica, Arial, sans-serif"

// The real Stay Hospitality logo (from brand assets, white-keyed to transparent, hosted in our
// public storage bucket). `light` inverts black -> white for dark pages and photo covers.
const LOGO_URL = 'https://ugbtsppfsgkkrdyyuxxg.supabase.co/storage/v1/object/public/guidebook-assets/1783090958148-l1zr8u.png'

function StayLogo({ light = false, small = false }: { light?: boolean; small?: boolean }) {
  return (
    <img src={LOGO_URL} alt="Stay Hospitality"
      className={(small ? 'h-9' : 'h-14') + ' w-auto mx-auto'}
      style={light ? { filter: 'invert(1)' } : undefined} />
  )
}

// THE MAGAZINE IS PAPER (Jon, 2026-11-06: "3 versions — guest digital view, magazine and 1-pager … magazine
// and 1-pager should not have clickable sections or tap things on it"). Phones, addresses, places, the map
// pages and the QR are plain print: nothing on a page is a link, and a page click does nothing. The
// digital guide (/g/<id>) is the tappable one. `autoPrint` opens the print dialog (/g/<id>?book=1&print=1).
export function GuidebookView({ initial, guest = false, photoToken = '', paper: asPaper = true, autoPrint = false }: { initial: any; guest?: boolean; photoToken?: string; paper?: boolean; autoPrint?: boolean }) {
  const router = useRouter()
  const [gb, setGb] = useState<any>(initial)
  const [edit, setEdit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [askOpen, setAskOpen] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)
  useEffect(() => { if (autoPrint) { const t = setTimeout(() => window.print(), 1500); return () => clearTimeout(t) } }, [autoPrint])
  const [printSaved, setPrintSaved] = useState('')
  // The 1-pager's welcome / signature fields (Print options) save when you click out of them, not per keystroke.
  const flyerDirty = useRef(false)
  const [askText, setAskText] = useState('')
  const [askBusy, setAskBusy] = useState(false)
  const [askErr, setAskErr] = useState('')
  const [matBusy, setMatBusy] = useState(false)
  const matRef = useRef<HTMLInputElement>(null)

  // Upload building info, appliance photos, manuals etc. AFTER generation — the AI reads them
  // and folds them into the book (How-To Guide items get the photo pinned).
  async function addMaterials(files: FileList | null) {
    if (!files || !files.length) return
    setMatBusy(true); setAskErr('')
    try {
      const photos: string[] = []; const docs: string[] = []
      for (const f of Array.from(files).slice(0, 10)) {
        const fd = new FormData(); fd.append('file', f)
        const r = await fetch('/api/guidebook/upload', { method: 'POST', body: fd })
        const d = await r.json().catch(() => ({}))
        if (!r.ok || !d?.url) throw new Error(d?.error || 'Upload failed')
        if (d.kind === 'doc') docs.push(d.url); else photos.push(d.url)
      }
      const r2 = await fetch('/api/guidebook/ingest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: gb.id, photoUrls: photos, docUrls: docs }) })
      const d2 = await r2.json().catch(() => ({}))
      if (!r2.ok || !d2?.sections) throw new Error(d2?.error || 'Could not read the materials')
      setGb((g: any) => ({ ...g, sections: d2.sections }))
    } catch (e: any) { setAskErr(e?.message || String(e)); setAskOpen(true) } finally { setMatBusy(false); if (matRef.current) matRef.current.value = '' }
  }

  async function askAI() {
    const prompt = askText.trim()
    if (!prompt) return
    setAskBusy(true); setAskErr('')
    try {
      const r = await fetch('/api/guidebook/revise', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: gb.id, prompt }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d?.sections) throw new Error(d?.error || 'Revision failed')
      setGb((g: any) => ({ ...g, sections: d.sections }))
      setAskText(''); setAskOpen(false)
    } catch (e: any) { setAskErr(e?.message || String(e)) } finally { setAskBusy(false) }
  }
  const s = gb.sections || {}
  const omit: string[] = Array.isArray(s.omit) ? s.omit : []
  // The first 8 how-tos a guest sees — hidden common-sense ones don't use up a place (Air conditioning and
  // Smart TV were cut off behind a hidden microwave and kettle). In Edit every item shows.
  const hgAll: any[] = Array.isArray(s.houseGuide?.items) ? s.houseGuide.items : []
  const hgKeep = dedupeHowtos(hgAll)   // one how-to per topic (no second "walk to the beach")
  const hgShow: number[] = hgAll.map((_: any, i: number) => i).filter((i: number) => edit || (hgKeep.indexOf(hgAll[i]) >= 0 && howtoShown(hgAll[i]?.title, printPrefs(s)))).slice(0, edit ? 99 : 8)
  const purl = (p: any): string | null => { if (!p) return null; if (typeof p === 'object') return p.original || p.thumbnail || p.url || null; if (typeof p === 'string') { const s = p.trim(); if (s.charAt(0) === '{') { try { const o = JSON.parse(s); return o.original || o.thumbnail || o.url || null } catch { return null } } return s } return null }
  const _paRaw = s._photoAssign || {}
  const pa: any = {}
  for (const _k of Object.keys(_paRaw)) pa[_k] = purl(_paRaw[_k])
  // Reading the book, never a photo with text on it, a collage or a lock, and the best one first
  // (lib/guide-stay-rules photoRules — the same rule as the digital guide). Edit mode shows the saved list.
  const rules = photoRules(s)
  const photos: string[] = ((Array.isArray(s._photos) ? s._photos : []).map(purl).filter(Boolean) as string[]).filter(u => edit || rules.clean(u))
  if (!edit) for (const u of rules.ranked) if (photos.indexOf(u) < 0) photos.push(u)
  // VARIETY IN THE MAGAZINE (Jon, 2026-10-29: the printed book is the magazine left in the unit).
  // The generator often gave four pages four shots of the same room — the kitchen on the cover, the
  // about page, the highlights and the arrival. Reading the book (not editing it), a page whose photo
  // repeats a room already shown takes an unused photo of a room not yet shown, when the listing has
  // one; a photo with text on it is never picked. Edit mode shows the saved choices untouched.
  if (!edit) {
    const metaArr: any[] = Array.isArray(s._photoMeta) ? s._photoMeta : []
    const catOf: Record<string, string> = {}, texty: Record<string, boolean> = {}
    for (const m of metaArr) { const u = purl(m && m.url); if (u) { catOf[u] = String(m.category || ''); if (m.hasText) texty[u] = true } }
    // Every saved page photo goes through the rule first: a blocked one is swapped for the best clean one.
    { const used: string[] = []; for (const k of Object.keys(pa)) { if (!pa[k]) continue; pa[k] = k === 'cover' ? rules.cover(pa[k]) : rules.slot(pa[k], used); if (pa[k]) used.push(pa[k]) } }
    if (!pa.cover) pa.cover = rules.cover(null)
    for (const u of Object.keys(texty)) if (rules.clean(u)) delete texty[u]
    for (const m of metaArr) { const u = purl(m && m.url); if (u && !rules.clean(u)) texty[u] = true }
    const usedU: string[] = [], usedC: string[] = []
    const take = (u: string | null) => { if (!u) return; usedU.push(u); const c = catOf[u]; if (c) usedC.push(c) }
    take(pa.cover || photos[0] || null)
    for (const k of ['about', 'special', 'arrival', 'wifi', 'closing']) {
      const u: string | null = pa[k] || null
      if (!u) continue
      const c = catOf[u]
      if (usedU.indexOf(u) >= 0 || (c && usedC.indexOf(c) >= 0)) {
        const alt = photos.find(x => usedU.indexOf(x) < 0 && !texty[x] && catOf[x] && usedC.indexOf(catOf[x]) < 0)
          || (usedU.indexOf(u) >= 0 ? photos.find(x => usedU.indexOf(x) < 0 && !texty[x]) : undefined)
        if (alt) pa[k] = alt
      }
      take(pa[k])
    }
  }
  // The guidelines page carries a fill photo (see .gb-fillslot) because its length depends on how
  // many rules a building has. Default it to a listing photo no other slot is already using —
  // photos[0] counts as used when there is no explicit cover, since the cover falls back to it —
  // so a short book never prints the same picture twice. Swappable in Edit like every other photo.
  const usedPhotos: string[] = (['cover', 'about', 'special', 'arrival', 'wifi', 'closing']
    .map(k => pa[k]).filter(Boolean) as string[]).concat(pa.cover ? [] : photos.slice(0, 1))
  const guidelinesPhoto: string | null = pa.guidelines || photos.filter(u => usedPhotos.indexOf(u) < 0)[0] || null

  // Photos that failed to load. Place imagery is auto-sourced from third-party URLs, so any one of
  // them can go away without warning; when that happened the card kept its frame and printed the
  // browser's broken-image icon inside it. Recording the failure lets the card fall back to the
  // text-only treatment we already ship, so a dead URL degrades quietly instead of looking broken.
  const [badPhotos, setBadPhotos] = useState<string[]>([])
  const photoOk = (u?: string | null): boolean => !!u && badPhotos.indexOf(u) < 0
  const photoFailed = (u?: string | null) => { if (u) setBadPhotos(b => b.indexOf(u) < 0 ? b.concat(u) : b) }
  const theme = themeForBook(gb)
  const dark = theme.dark
  const showTags = s._showTags !== false

  // v3.9: PHOTO PICKER — every photo in the book is swappable in Edit mode. Pool = the book's
  // own photo set + the listing's live Guesty pictures + fresh uploads. Choices persist via the
  // normal Save (slots write to sections._photoAssign, item photos write in place).
  const [pickPath, setPickPath] = useState<string[] | null>(null)
  const [pickPool, setPickPool] = useState<string[]>([])
  const [pickBusy, setPickBusy] = useState(false)
  const [pickLoaded, setPickLoaded] = useState(false)
  const pickRef = useRef<HTMLInputElement>(null)
  async function openPick(path: string[]) {
    setPickPath(path)
    if (!pickPool.length) {
      const pool: string[] = []
      for (const u of photos) if (pool.indexOf(u) < 0) pool.push(u)
      try {
        const r = await fetch('/api/guidebook?photosFor=' + encodeURIComponent(gb.listing_id || ''))
        const d = await r.json()
        for (const u of ((d && d.photos) || [])) if (pool.indexOf(u) < 0) pool.push(u)
      } catch {}
      setPickPool(pool)
    }
    setPickLoaded(true)
  }
  function applyPick(url: string | null) { if (pickPath) set(pickPath, url); setPickPath(null) }
  async function uploadPick(files: FileList | null) {
    const f = files && files[0]
    if (!f) return
    setPickBusy(true)
    try {
      const fd = new FormData(); fd.append('file', f)
      const r = await fetch('/api/guidebook/upload', { method: 'POST', body: fd })
      const d = await r.json().catch(() => ({}))
      if (d && d.url) { setPickPool(p => [d.url, ...p]); applyPick(d.url) }
    } catch {}
    setPickBusy(false)
    if (pickRef.current) pickRef.current.value = ''
  }
  const pickBtn = (path: string[], abs: boolean = true) => !edit ? null : (
    <button onClick={(e: any) => { e.preventDefault(); e.stopPropagation(); openPick(path) }} className={(abs ? 'absolute right-2 top-2 z-20 ' : 'mt-1 ') + 'rounded bg-white/95 px-2 py-1 text-[10px] font-bold text-neutral-900 shadow ring-1 ring-black/10 print:hidden'}>📷 Swap</button>
  )

  function set(path: string[], value: any) {
    setGb((g: any) => {
      const next = JSON.parse(JSON.stringify(g))
      let o = next.sections
      for (let i = 0; i < path.length - 1; i++) o = o[path[i]] = o[path[i]] ?? {}
      o[path[path.length - 1]] = value
      return next
    })
  }

  // Every local spot should carry a picture. Their photos are sourced once, when the book is
  // generated, from free stock APIs that return nothing for plenty of small businesses and hand
  // back URLs that can disappear months later — so a page built around imagery can end up with
  // blank cards, and nothing ever tries again. When a card has no usable photo the page asks the
  // server for one: the same search the generator runs, name and city first, then a scene that
  // suits the section. The server saves what it finds, so the repair happens once and every
  // later reader — including the printed PDF, which is server-rendered — sees the picture
  // without waiting. One request per card per session, and the result goes through `set` so an
  // operator who is mid-edit keeps it on Save. If the replacement is dead too, `badPhotos` marks
  // it and the card falls back to the text treatment rather than asking forever.
  const askedPhoto = useRef<Record<string, boolean>>({})
  useEffect(() => {
    if (!gb?.id) return
    const need: Array<{ k: string; i: number }> = []
    for (const k of ['localPlaces', 'restaurants']) {
      ;(gb.sections?.[k]?.items || []).slice(0, 6).forEach((p: any, i: number) => {
        if (photoOk(p?.photo) || !String(p?.name || '').trim()) return
        if (askedPhoto.current[k + ':' + i]) return
        askedPhoto.current[k + ':' + i] = true
        need.push({ k, i })
      })
    }
    if (!need.length) return
    // One at a time, not twelve at once. A page can need a dozen replacements, and firing them
    // together makes the free photo API throttle us — which comes back as "no result" and leaves
    // cards blank for no better reason than our own impatience. Nobody is waiting on this: the
    // pictures arrive over a few seconds and are saved, so every later reader gets them at once.
    // The loop is deliberately not cancelled on cleanup: each card is marked asked before the
    // request goes out, so abandoning the queue mid-way would strand the rest of it for good.
    ;(async () => {
      for (const { k, i } of need) {
        try {
          const r = await fetch('/api/public/place-photo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: gb.id, section: k, index: i, token: photoToken }) })
          const d = await r.json()
          if (d?.photo) set([k, 'items', String(i), 'photo'], d.photo)
        } catch { /* leave this card on its text fallback and carry on to the next */ }
      }
    })()
    // Re-runs when a photo fails to load, so a card that dies after first paint gets its one ask.
  }, [gb?.id, badPhotos])

  // A save that never checked the response looked saved even when it 403'd for a below-edit
  // role or 500'd on the server (2026-09-03). Now it says what happened, in words.
  async function save() {
    setBusy(true)
    try {
      const r = await fetch('/api/guidebook', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: gb.id, sections: gb.sections, title: gb.title, theme: gb.theme }) })
      const j = await r.json().catch(() => ({} as any))
      if (!r.ok || j.ok === false || j.error) { alert('Not saved: ' + (j.error || (r.status === 403 ? 'you do not have edit access to guidebooks.' : 'the server refused (' + r.status + '). Try again.'))); return }
      setEdit(false)
    } catch (e: any) { alert('Not saved: ' + String(e?.message || e)) } finally { setBusy(false) }
  }

  async function del() {
    if (!confirm('Delete this guidebook?')) return
    const r = await fetch('/api/guidebook?id=' + gb.id, { method: 'DELETE' })
    const j = await r.json().catch(() => ({} as any))
    if (!r.ok || j.ok === false || j.error) { alert('Not deleted: ' + (j.error || (r.status === 403 ? 'you do not have permission to delete guidebooks.' : 'the server refused (' + r.status + ').'))); return }
    router.push('/guidebooks')
  }

  const _live = useRef<any>({})

  const T = useMemo(() => function T({ path, value, className, rows = 2 }: { path: string[]; value: string; className?: string; rows?: number }) {
    const { edit, set } = _live.current
    const v: any = typeof value === 'string' ? value : ((value && (value as any).body) || '')
    return edit
      ? <textarea rows={rows} value={v || ''} onChange={(e: any) => set(path, e.target.value)} className={'w-full bg-white/70 text-neutral-900 border border-dashed border-neutral-400 rounded p-1 text-[13px] ' + (className || '')} />
      : <span className={className}>{v}</span>
  }, [])

  // v3.4: EVERY fixed label/caption in the book is editable. Overrides live in sections._labels
  // (underscore key — preserved by revise/ingest); falls back to the original wording.
  const lbl = (k: string, def: string) => { const o = (s._labels || {})[k]; return typeof o === 'string' ? o : def }
  _live.current = { edit, set, lbl }
  const L = useMemo(() => function L({ k, def, rows = 1 }: { k: string; def: string; rows?: number }) {
    const { edit, set, lbl } = _live.current
    return edit
      ? <textarea rows={rows} value={lbl(k, def)} onChange={(e: any) => set(['_labels', k], e.target.value)} className="w-full bg-white/70 text-neutral-900 border border-dashed border-neutral-400 rounded p-1 text-[13px]" />
      : <>{lbl(k, def)}</>
  }, [])
  // Keeps tap-to-call on the digital view when an editable text contains the service number.
  const withTel = (txt: string) => { const num = String(s.contact?.customerService || ''); if (edit || !num || !txt.includes(num)) return <>{txt}</>; const i = txt.indexOf(num); return <>{txt.slice(0, i)}<Tel v={num}>{num}</Tel>{txt.slice(i + num.length)}</> }

  // Colour theme (lib/guide-themes). Dark luxe and Coastal editorial keep their original book colours.
  const paper = theme.id === 'editorial' ? '#fbf9f5' : theme.paper
  const ink = theme.ink
  const accentColor = theme.accent
  const has = (key: string, contentOk: boolean) => !omit.includes(key) && contentOk

  // Clickable contact details for the digital/shared view: phones dial, addresses open Maps,
  // email opens mail. Inert while editing; prints as plain text.
  // NOTE (v3.11): every component below is frozen with useMemo([]) and reads live state through
  // _live.current. A component *value* recreated on each render is a NEW type to React, which
  // unmounts and rebuilds the whole subtree on every keystroke — that collapsed the document
  // height and bounced the editor back to the top of the book. Never inline a component here.
  const Tel = useMemo(() => function Tel({ v, children }: { v?: string; children: any }) {
    void v
    return <>{children}</> // the magazine is paper: never a link (2026-11-06)
  }, [])
  const MapLink = useMemo(() => function MapLink({ v, children }: { v?: string; children: any }) {
    void v
    return <>{children}</>
  }, [])
  const Mail = useMemo(() => function Mail({ v, children }: { v?: string; children: any }) {
    void v
    return <>{children}</>
  }, [])
  // Local places & restaurants click through to Google Maps (venue + city) on the digital view.
  const placeCity = String(s.guidelines?.address || '').split(',')[1]?.trim() || ''
  // `cls` lets a caller extend the link box — the place cards pass flex classes so the anchor
  // participates in the card's column and the photo inside it can stretch. In edit mode there is
  // no anchor and the children sit directly in the card, which is already that same column.
  const PlaceLink = useMemo(() => function PlaceLink({ name, addr, cls, children }: { name?: string; addr?: string; cls?: string; children: any }) {
    void name; void addr; void cls
    return <>{children}</>
  }, [])

  // Pages the operator can remove from the book (Edit mode → "Hide page"; restore from the bar).
  const PAGE_LABELS: Record<string, string> = { special: 'What makes it special', houseGuide: 'How-to guide', addons: 'Add-ons', localPlaces: 'Local places', restaurants: 'Where to eat', gettingThere: 'Finding the residence', gettingAround: 'Getting around', retreat: 'Retreat lines', host: 'Meet your host', faq: 'Parking, your unit & the beach' }
  function hidePage(key: string) {
    setGb((g: any) => {
      const next = JSON.parse(JSON.stringify(g))
      const o: string[] = Array.isArray(next.sections.omit) ? next.sections.omit : []
      if (!o.includes(key)) o.push(key)
      next.sections.omit = o
      return next
    })
  }
  function restorePage(key: string) {
    setGb((g: any) => {
      const next = JSON.parse(JSON.stringify(g))
      next.sections.omit = (Array.isArray(next.sections.omit) ? next.sections.omit : []).filter((k: string) => k !== key)
      return next
    })
  }

  // Page numbers are handed down as a prop (num={++pageNo}) rather than counted inside Page, so
  // Page can stay a frozen component type. The counter is evaluated at each call site during this
  // render pass, in source order, so conditional/omitted pages still number correctly.
  let pageNo = 0
  // noFooter: for a page that paints its own full-bleed footer over this one (the wi-fi spread).
  // Without it both footers exist in the DOM — invisible in print, but the book reports one more
  // page number than it has pages, which breaks anything counting them.
  const Page = useMemo(() => function Page({ children, bleed, id, ghost, hideKey, num, noFooter }: { children: any; bleed?: string | null; id?: string; ghost?: string; hideKey?: string; num?: number; noFooter?: boolean }) {
    const { paper, ink, edit, accentColor, s, hidePage, lbl } = _live.current
    const n = num || 1
    return (
      <div className="gb-page relative mx-auto mb-8 w-full max-w-[760px] overflow-hidden shadow-[0_2px_24px_rgba(0,0,0,0.10)] print:mb-0 print:shadow-none"
        style={{ aspectRatio: '210/297', background: paper, color: ink, fontFamily: SANS }}>
        {edit && hideKey && (
          <button onClick={() => hidePage(hideKey)} title="Remove this page from the book (restore from the bar above)"
            className="print:hidden absolute right-3 top-3 z-10 rounded-lg border border-red-300 bg-white/95 px-2.5 py-1 text-[10px] font-semibold text-red-600 shadow-sm hover:bg-red-50">
            <X size={10} className="mr-1 inline" />Hide page
          </button>
        )}
        {bleed && (
          <>
            <img src={bleed} alt="" className="absolute inset-0 h-full w-full object-cover" />
            <div className="absolute inset-0" style={{ background: 'linear-gradient(to bottom, rgba(10,10,12,0.62) 0%, rgba(10,10,12,0.28) 38%, rgba(10,10,12,0.05) 60%, rgba(10,10,12,0.55) 100%)' }} />
            <div className="pointer-events-none absolute inset-4 border border-white/25" />
          </>
        )}
        {!bleed && ghost && (
          <span className="pointer-events-none absolute -top-6 right-6 select-none text-[170px] font-medium leading-none" style={{ fontFamily: SERIF, color: ink, opacity: 0.05 }}>{ghost}</span>
        )}
        <div className={'gb-body relative flex h-full flex-col ' + (bleed ? 'text-white' : '')} style={{ padding: '52px 58px 40px' }}>
          {children}
          {!noFooter && <div className={'mt-auto pt-5 flex items-end justify-between text-[8.5px] tracking-[0.28em] ' + (bleed ? 'text-white/70' : '')} style={bleed ? {} : { color: accentColor }}>
            <span><Tel v={s.contact?.customerService || '954-526-8998'}>{s.contact?.customerService || '954-526-8998'}</Tel></span>
            <span className="tabular-nums">{String(n).padStart(2, '0')}</span>
            <span>{edit ? <L k="footer.site" def="STAY-HOSPITALITY.COM" /> : lbl('footer.site', 'STAY-HOSPITALITY.COM')}</span>
          </div>}
        </div>
      </div>
    )
  }, [])

  // Half-photo header with scrim — text below is always on paper, label over photo is scrimmed white.
  const PhotoBand = useMemo(() => function PhotoBand({ src, label, k, p }: { src: string | null; label?: string; k?: string; p?: string[] }) {
    const { showTags, edit, accentColor, pickBtn, openPick } = _live.current
    return src ? (
    <div className="gb-band relative -mx-[58px] -mt-[52px] mb-9 h-[34%] min-h-[220px] overflow-hidden" style={{ clipPath: 'polygon(0 0, 100% 0, 100% 88%, 0 100%)' }}>
      <img loading="lazy" decoding="async" src={src} alt="" className="h-full w-full object-cover" />
      <div className="absolute inset-0" style={{ background: 'linear-gradient(to top, rgba(10,10,12,0.45), rgba(10,10,12,0.05) 55%)' }} />
      {showTags && <span className="absolute left-[58px] top-[44%] h-px w-16 bg-white/70" style={{ transform: 'rotate(-24deg)' }} />}
      {showTags && <span className="absolute left-[78px] top-[47%] h-px w-10 bg-white/40" style={{ transform: 'rotate(-24deg)' }} />}
      {showTags && label && <p className="absolute bottom-7 left-[58px] right-10 text-[9px] tracking-[0.45em] text-white/90" style={{ fontFamily: SANS }}>{'// '}{k ? <L k={k} def={label} /> : label}</p>}
      {p ? pickBtn(p) : null}
    </div>
  ) : (edit && p ? (
    <div className="gb-band relative -mx-[58px] -mt-[52px] mb-9 flex h-[120px] items-center justify-center border-b border-dashed border-neutral-300 print:hidden">
      <button onClick={() => openPick(p)} className="rounded bg-neutral-100 px-3 py-1.5 text-[11px] font-bold text-neutral-700 ring-1 ring-neutral-300">📷 Add a photo</button>
    </div>
  ) : (label ? <p className="mb-3 text-[9px] tracking-[0.45em]" style={{ color: accentColor }}>{'// '}{k ? <L k={k} def={label} /> : label}</p> : null))
  }, [])

  const H = useMemo(() => function H({ children, size = 'text-[40px]' }: { children: any; size?: string }) {
    return <h2 className={size + ' uppercase tracking-[0.06em] leading-[1.05] font-medium'} style={{ fontFamily: SERIF }}>{children}</h2>
  }, [])
  const Kicker = useMemo(() => function Kicker({ children }: { children: any }) {
    const { accentColor } = _live.current
    return <p className="mb-2 text-[9px] tracking-[0.45em]" style={{ color: accentColor }}>{'// '}{children}</p>
  }, [])

  // One place where every value the frozen components read is refreshed. Must run before the JSX
  // below is returned (children render after the parent body finishes, so this is always current).
  Object.assign(_live.current, { edit, set, lbl, paper, ink, accentColor, s, showTags, pickBtn, openPick, hidePage, placeCity })

  const localSecs = [
    has('localPlaces', (s.localPlaces?.items || []).length > 0) && { title: 'local places', tag: 'TO VISIT', key: 'localPlaces' },
    has('restaurants', (s.restaurants?.items || []).length > 0) && { title: 'where to eat', tag: 'OUR PICKS', key: 'restaurants' },
  ].filter(Boolean) as any[]

  return (
    <div className={asPaper ? 'gb-paper' : ''} style={{ background: dark ? theme.cover : '#eceae6', minHeight: '100vh' }}>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Julius+Sans+One&family=Montserrat:wght@300;400;500;600;700&display=swap" />
      {/* Inner HTML, not a text child: React escapes '>' and quotes in a <style> text child and the
          browser keeps them literally, which breaks the selectors and fails hydration (see ReportView). */}
      <style dangerouslySetInnerHTML={{ __html: `
        .gb-page { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        /* Vertical fill. A page is a fixed Letter box, so every body block has leftover space, and
           the question is only where that leftover goes. It used to be decided per page by
           hard-coded item-count thresholds, which produced two opposite failure modes: content-evenly
           / justify-evenly drifted rows hundreds of px apart on sparse pages, and centring floats
           the body away from the heading that introduces it. One rule instead: content starts under
           its heading and the leftover collects at the foot of the page, where it reads as margin.
           'safe' is load-bearing: it falls back to start when content is taller than the box, so a
           full page can never overflow upward and get clipped by .gb-page's overflow-hidden. */
        .gb-vfill { align-content: safe start; }
        .gb-vfill-col { justify-content: safe start; }
        /* Fill photo. The guidelines page is the one page whose length is set entirely by how many
           house rules a building has, so it can end anywhere from a full sheet to half of one, and
           on a short list the empty tail reads as an unfinished page rather than as margin. The
           slot sits high on the page, under the intro, and takes exactly the space the rules leave
           over — flex: 1 1 0 with min-height: 0, so it collapses to nothing on a full page and can
           never push content off the sheet — while a container query hides the photo unless that
           space is worth filling. Below ~170px an image reads as a stray band instead of a design
           element. Browsers with no container-query support simply never show it, which is exactly
           what shipped before. */
        .gb-fillslot { flex: 1 1 0%; min-height: 0; container-type: size; }
        .gb-fillslot > .gb-fillphoto { display: none; height: 100%; padding-top: 26px; flex-direction: column; }
        @container (min-height: 170px) { .gb-fillslot > .gb-fillphoto { display: flex; } }
        /* Local place cards. Six spots on a fixed Letter sheet left a dead band above the footer,
           because each row took its natural height and the leftover pooled at the foot as margin —
           correct for a page of prose, wrong for a grid of pictures, where the reader reads the gap
           as a page that ran out of content. The rows share the sheet instead: the grid claims the
           body's full height and every row takes an equal fraction of it. Inside a card only the
           photo flexes; the note and address keep their natural size, so what grows is imagery,
           never type, and the cards stay aligned across columns. min-height keeps a photo from
           collapsing to a sliver next to a long note, max-height stops a page holding one or two
           spots from printing a single enormous picture. Adapts to any count from 1 to 6. */
        .gb-placegrid { flex: 1 1 0%; min-height: 0; grid-auto-rows: 1fr; align-content: stretch; }
        .gb-placephoto { flex: 1 1 0%; min-height: 96px; max-height: 420px; }
        /* Enough room for a two-line note plus the address line, which is what the copy is written
           to. Reserving it means a spot with a short note does not get a taller photo than its
           neighbour, so photo edges line up across a row. A longer note simply takes the space it
           needs — the block grows, it never clips. */
        .gb-placetext { min-height: 64px; }
        @media print {
          @page { size: letter; margin: 0; }
          html, body { background: white !important; overflow: visible !important; margin: 0 !important; padding: 0 !important; }
          .gb-chrome, .gb-nav { display: none !important; }
          .gb-pages { position: static !important; display: block !important; overflow: visible !important; height: auto !important; padding: 0 !important; margin: 0 !important; }
          .gb-slide { display: block !important; overflow: visible !important; height: auto !important; }
          .gb-page { transform: none !important; width: 215.9mm !important; height: 279.4mm !important; max-width: none !important; aspect-ratio: auto !important; margin: 0 !important; box-shadow: none !important; border-radius: 0 !important; page-break-after: always; break-inside: avoid; }
          .gb-page:last-of-type { page-break-after: auto; }
        }
        @media screen and (max-width: 820px) {
          html, body { overflow: hidden !important; height: 100% !important; }
          .gb-chrome { position: fixed !important; top: 0; left: 0; right: 0; z-index: 40; }
          .gb-pages { position: fixed !important; top: var(--bkTop,64px) !important; bottom: var(--bkBottom,54px) !important; left: 0 !important; right: 0 !important; display: flex !important; flex-direction: row !important; flex-wrap: nowrap !important; overflow-x: auto !important; overflow-y: hidden !important; scroll-snap-type: x mandatory; -webkit-overflow-scrolling: touch; padding: 0 !important; margin: 0 !important; scrollbar-width: none; }
          .gb-pages::-webkit-scrollbar { display: none; }
          .gb-slide { flex: 0 0 100vw !important; scroll-snap-align: center; display: flex !important; align-items: center !important; justify-content: center !important; overflow: hidden; height: 100% !important; }
          .gb-page { flex: none !important; margin: 0 !important; width: 760px !important; max-width: 760px !important; transform: scale(var(--bkScale,0.5)) !important; transform-origin: center center !important; border-radius: 8px; box-shadow: 0 12px 44px rgba(0,0,0,0.2) !important; }
          .gb-nav { display: flex !important; }
        }
        /* PHONE (<=640px) — THE BOOK STOPS PRETENDING TO BE PAPER.
           Above 640px nothing here applies: 641-820px keeps the scaled page-flip carousel, and
           print still emits exact Letter sheets. But a phone is where a guest actually reads this
           — standing outside the door looking for the entry code — and fitting a 760px sheet into
           a 375px screen means scaling it to 49%, which renders 12.5px body copy at 6px. That is
           why the phone view needed a magnifying-glass overlay to read the wi-fi password: the
           page was never readable, only inspectable. Below 640px the sheets reflow instead —
           full-bleed, real type size, one column, scrolled top to bottom like any other page —
           and the carousel/reader/lens script is skipped (see the mobile=w>640 guard).
           Everything below is geometry that was written against a fixed Letter box and has to be
           let go of once the box is gone. */
        @media screen and (max-width: 767px) {
          html, body { overflow: visible !important; height: auto !important; }
          .gb-nav { display: none !important; }
          /* THE OPERATOR TOOLBAR DOES NOT FOLLOW YOU DOWN THE BOOK (Jon, 2026-08-22: the guidebook
             "looks weird when you click into it"). It is sticky by design on a desktop, where it is
             one 57px row. On a phone those six controls wrap to three rows — about 200px, a THIRD
             of the screen — and pinning that over a 14,000px book means every screenful of the
             guest's guidebook is two-thirds toolbar. Nobody needs Print/PDF pinned while reading.
             It scrolls away with the rest of the page; scroll back up to reach it. A guest never
             sees it at all (it renders only when !guest). */
          .gb-chrome { position: static !important; top: auto !important; }
          /* Same reason for the Ask-AI and hidden-pages bars, which pin at top:57px — a height the
             toolbar only has while it is one row. */
          .gb-chrome ~ .gb-chrome { position: static !important; }
          /* Six controls at 16px do not belong on three rows of a phone: one swipeable row. */
          .gb-chrome .gb-tools {
            flex-wrap: nowrap !important; overflow-x: auto; -webkit-overflow-scrolling: touch;
            margin: 0 -16px; padding: 2px 16px; scrollbar-width: none;
          }
          .gb-chrome .gb-tools::-webkit-scrollbar { display: none; }
          .gb-chrome .gb-tools > * { flex: 0 0 auto; }
          /* The title truncated to "… — Gue…" told you nothing. Let it use two lines instead. */
          .gb-chrome .gb-title { max-width: 100% !important; flex: 1 1 100%; order: -1;
            white-space: normal !important; text-overflow: clip !important;
            display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
            overflow: hidden !important; font-size: 13px; line-height: 1.3; }
          /* Decorative section watermarks are sized for a 760px sheet — at 170px on a 390px screen
             a single word hangs 57px off the left edge looking like a bug. */
          .gb-page [class*="text-[1"][class*="px]"] { max-width: 100%; }
          .gb-page .gb-watermark, .gb-page [class~="text-[170px]"] { font-size: 84px !important; right: 8px !important; }
          .gb-pages { position: static !important; display: block !important; overflow: visible !important;
                      height: auto !important; padding: 0 !important; margin: 0 !important; }
          .gb-slide { display: block !important; height: auto !important; overflow: visible !important; }
          .gb-page { transform: none !important; width: 100% !important; max-width: 100% !important;
                     aspect-ratio: auto !important; height: auto !important; margin: 0 0 12px !important;
                     border-radius: 0 !important; box-shadow: 0 1px 10px rgba(0,0,0,0.10) !important; }
          /* 52/58/40 are print margins. On a 375px screen they are a third of the glass. */
          .gb-page .gb-body { height: auto !important; min-height: 60dvh; padding: 30px 20px 26px !important; }
          .gb-page .gb-wifi-body { margin: -30px -20px -26px !important; padding: 30px 20px 26px !important; }
          /* Blocks that bleed to the sheet edge are written as negative print margins. */
          .gb-page [class~="-mx-[58px]"] { margin-left: -20px !important; margin-right: -20px !important; }
          .gb-page [class~="left-[58px]"] { left: 20px !important; }
          .gb-page .gb-band { margin-top: -30px !important; height: auto !important; min-height: 190px; }
          /* Percentage heights resolved against a sheet that no longer has a fixed height would
             collapse the wi-fi photo band and its spacer to nothing. */
          .gb-page [class~="h-[46%]"] { height: 230px !important; }
          .gb-page [class~="h-[38%]"] { height: 196px !important; }
          /* Nothing stretches to fill a sheet any more — a sheet ends where its content ends, so
             the vertical-fill and equal-row rules have no leftover space to distribute. */
          .gb-page .gb-vfill, .gb-page .gb-placegrid { flex: 0 0 auto !important; grid-auto-rows: auto !important; }
          .gb-page .gb-placephoto { flex: 0 0 auto !important; height: 200px; min-height: 0; max-height: none; }
          .gb-page .gb-placetext { min-height: 0 !important; }
          /* The fill photo exists only to plug the tail of a short sheet. There is no tail now. */
          .gb-page .gb-fillslot { display: none !important; }
          /* The two type sizes the global phone layer does not cover, both of them page furniture
             a guest still has to be able to read: the footer phone number and the retreat lines. */
          /* ONE COLUMN, AND IT HAS TO BE display:block (Jon, 2026-09-11: "the text fits the page").
             The arrival page rendered ONE CHARACTER PER LINE on a phone — a 0px-wide column 1224px
             tall. The cause is subtle: these grids carry items explicitly placed in the second
             column, so forcing grid-template-columns to a single track does NOT help — the item
             still lands in an IMPLICIT second track and the first collapses to 0. Taking the grid
             away entirely is the only thing that reliably unpicks a two-column print layout on a
             narrow screen. min-width:0 is the belt to that braces: a grid or flex child refuses to
             shrink below its content by default, which is the other way a column ends up a sliver. */
          .gb-page .grid { display: block !important; }
          .gb-page .grid > * { width: auto !important; max-width: 100% !important; min-width: 0 !important; grid-column: auto !important; }
          .gb-page .grid > * + * { margin-top: 22px !important; }
          .gb-page .gb-placegrid { display: grid !important; grid-template-columns: 1fr !important; }
          /* Print measures (58ch, 38ch) are narrower than a phone is wide; keeping them wastes the
             glass and makes short lines of a long paragraph. */
          .gb-page [class*="max-w-["] { max-width: 100% !important; }

          /* TYPE: PRINT SIZES ARE NOT SCREEN SIZES. Every body paragraph in the book measured
             11-13.5px on a 390px phone, because those numbers were chosen for ink on Letter paper
             held at reading distance. On glass they are the difference between a guidebook and an
             eye test. Labels and eyebrows stay small — they are meant to be scanned, not read —
             and only the sizes that carry sentences climb to 15-17px. */
          .gb-page [class~="text-[8.5px]"] { font-size: 11px !important; }
          .gb-page [class~="text-[9px]"] { font-size: 11.5px !important; }
          .gb-page [class~="text-[9.5px]"] { font-size: 12px !important; }
          .gb-page [class~="text-[10px]"] { font-size: 12.5px !important; }
          .gb-page [class~="text-[10.5px]"] { font-size: 13px !important; }
          .gb-page [class~="text-[11px]"] { font-size: 15px !important; }
          .gb-page [class~="text-[11.5px]"] { font-size: 15px !important; }
          .gb-page [class~="text-[12px]"] { font-size: 16px !important; }
          .gb-page [class~="text-[12.5px]"] { font-size: 16px !important; }
          .gb-page [class~="text-[13px]"] { font-size: 16.5px !important; }
          .gb-page [class~="text-[13.5px]"] { font-size: 17px !important; }
          .gb-page [class~="text-[14px]"] { font-size: 17px !important; }
          .gb-page [class~="text-[15px]"] { font-size: 17.5px !important; }
          .gb-page [class~="text-[16px]"] { font-size: 18px !important; }
          .gb-page [class~="text-[17px]"] { font-size: 19px !important; }
          /* Wide letterspacing is a display device. On a heading it is elegant; on a SENTENCE set in
             caps at phone size it is the hardest thing on the page to read, and the welcome lines
             are exactly that. Headings keep a trace of it; paragraphs give it up. */
          .gb-page [class~="tracking-[0.3em]"], .gb-page [class~="tracking-[0.35em]"],
          .gb-page [class~="tracking-[0.4em]"], .gb-page [class~="tracking-[0.45em]"],
          .gb-page [class~="tracking-[0.55em]"] { letter-spacing: 0.16em !important; }
          .gb-page p[class~="tracking-[0.3em]"], .gb-page p[class~="tracking-[0.35em]"] { letter-spacing: 0.06em !important; }
          /* A little more air, now that the body is no longer print-margin-bound. */
          .gb-page .gb-body { padding: 34px 22px 30px !important; }
          .gb-page .gb-wifi-body { margin: -34px -22px -30px !important; padding: 34px 22px 30px !important; }
        }
        .gb-nav { display: none; position: fixed; left: 0; right: 0; bottom: 0; height: 58px; flex-direction: row; align-items: center; justify-content: space-between; gap: 6px; padding: 0 12px; z-index: 50; font-family: Montserrat, system-ui, sans-serif; }
        .gb-nav-center { display: flex; flex-direction: column; align-items: center; gap: 6px; flex: 1; }
        .gb-nav-btn { display: flex; align-items: center; gap: 5px; background: none; border: none; cursor: pointer; font: 600 9.5px Montserrat, sans-serif; letter-spacing: .12em; text-transform: uppercase; color: #6b6459; padding: 8px 6px; white-space: nowrap; }
        .gb-nav-btn .ic { font-size: 16px; line-height: 1; }
        .gb-nav.gb-dark .gb-nav-btn { color: rgba(255,255,255,0.75); }
        .gb-dots { display: flex; gap: 6px; align-items: center; }
        .gb-dot { width: 6px; height: 6px; border-radius: 50%; background: #cbc6bc; transition: all .25s; cursor: pointer; }
        .gb-dot.on { background: #0A175F; width: 20px; border-radius: 3px; }
        .gb-nav.gb-dark .gb-dot { background: rgba(255,255,255,0.35); }
        .gb-nav.gb-dark .gb-dot.on { background: #ffffff; }
        .gb-count { font-size: 10px; letter-spacing: .18em; color: #6b6459; text-transform: uppercase; }
        .gb-nav.gb-dark .gb-count { color: rgba(255,255,255,0.7); }
        .gb-reader { position: fixed; inset: 0; z-index: 100; overflow: auto; -webkit-overflow-scrolling: touch; }
        .gb-reader .gb-page { transform: scale(var(--rdScale,1)) !important; transform-origin: top left !important; width: 760px !important; max-width: 760px !important; margin: 0 !important; box-shadow: none !important; border-radius: 0 !important; }
        .gb-reader-wrap { margin: 0 auto; }
        .gb-reader-ctr { position: fixed; top: 12px; right: 12px; z-index: 101; display: flex; gap: 8px; }
        .gb-reader-ctr button { width: 42px; height: 42px; border-radius: 21px; border: none; background: rgba(20,18,15,0.72); color: #fff; font-size: 20px; line-height: 1; cursor: pointer; box-shadow: 0 2px 10px rgba(0,0,0,.25); }
        .gb-reader-hint { position: fixed; bottom: 16px; left: 0; right: 0; text-align: center; color: #6b6459; font: 600 10px Montserrat, sans-serif; letter-spacing: .16em; text-transform: uppercase; z-index: 101; pointer-events: none; }
        .gb-reader-bar { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 12px; background: rgba(20,18,15,0.72); border-radius: 24px; padding: 5px 8px; z-index: 101; box-shadow: 0 4px 16px rgba(0,0,0,.25); }
        .gb-reader-nav { width: 40px; height: 40px; border-radius: 20px; border: none; background: transparent; color: #fff; font-size: 24px; line-height: 1; cursor: pointer; }
        .gb-reader-nav[style*='hidden'] { pointer-events: none; }
        .gb-reader-pos { color: #fff; font: 600 12px Montserrat, sans-serif; letter-spacing: .12em; min-width: 60px; text-align: center; }
        .gb-lens { position: fixed; width: 230px; height: 230px; border-radius: 50%; overflow: hidden; border: 2.5px solid rgba(255,255,255,0.95); box-shadow: 0 12px 44px rgba(0,0,0,0.5), 0 0 0 1px rgba(0,0,0,0.2); z-index: 102; display: none; pointer-events: none; background: #fff; }
        .gb-lens-c { position: absolute; left: 0; top: 0; width: 760px; transform-origin: 0 0; }
        .gb-lens .gb-page { transform: none !important; margin: 0 !important; box-shadow: none !important; }
        @media print { .gb-reader { display: none !important; } }
      ` }} />
      <script dangerouslySetInnerHTML={{ __html: "(function(){var NAV_H=58;function isDark(el){var s=getComputedStyle(el).backgroundColor;var i=s.indexOf('(');if(i<0)return false;var m=s.substring(i+1).split(',');var r=+m[0],g=+m[1],b=+m[2];return (0.299*r+0.587*g+0.114*b)<128;}var built=false,nav,dotsWrap,countEl,wrapper,allPages=[];function bookEl(){return (wrapper&&wrapper.parentElement)||(document.querySelector('.gb-chrome')&&document.querySelector('.gb-chrome').parentElement)||document.body;}var rdOv,rdWrap,rdCount,rdPrev,rdNext,rdPage,rdIdx,rdFit,rdZoom;function rdApplyZoom(){document.documentElement.style.setProperty('--rdScale',rdZoom);rdWrap.style.width=(760*rdZoom)+'px';rdWrap.style.height=(1073*rdZoom)+'px';}function rdBuild(){rdOv=document.createElement('div');rdOv.className='gb-reader';rdOv.style.background=getComputedStyle(bookEl()).backgroundColor;rdWrap=document.createElement('div');rdWrap.className='gb-reader-wrap';rdOv.appendChild(rdWrap);var ctr=document.createElement('div');ctr.className='gb-reader-ctr';function mk(t){var b=document.createElement('button');b.textContent=t;return b;}var cls=mk('✕');cls.onclick=closeReader;ctr.appendChild(cls);rdOv.appendChild(ctr);var bar=document.createElement('div');bar.className='gb-reader-bar';rdPrev=document.createElement('button');rdPrev.className='gb-reader-nav';rdPrev.textContent='‹';rdPrev.onclick=function(){rdShow(rdIdx-1);};rdCount=document.createElement('span');rdCount.className='gb-reader-pos';rdNext=document.createElement('button');rdNext.className='gb-reader-nav';rdNext.textContent='›';rdNext.onclick=function(){rdShow(rdIdx+1);};bar.appendChild(rdPrev);bar.appendChild(rdCount);bar.appendChild(rdNext);rdOv.appendChild(bar);var lens,lensC,LSZ=230,MAG=3;function lensBuild(){lens=document.createElement('div');lens.className='gb-lens';lensC=document.createElement('div');lensC.className='gb-lens-c';lens.appendChild(lensC);rdOv.appendChild(lens);}function lensShow(cx,cy){if(!rdPage)return;if(!lens)lensBuild();if(!lensC.firstChild){var c=rdPage.cloneNode(true);c.style.transform='none';c.style.margin='0';c.style.width='760px';lensC.appendChild(c);}var r=rdWrap.getBoundingClientRect();var px=(cx-r.left)/rdZoom,py=(cy-r.top)/rdZoom;if(px<0||py<0||px>760||py>1073){lensHide();return;}var Sc=rdZoom*MAG;lensC.style.transform='translate('+(LSZ/2-px*Sc)+'px,'+(LSZ/2-py*Sc)+'px) scale('+Sc+')';var lx=Math.max(8,Math.min(window.innerWidth-LSZ-8,cx-LSZ/2));var ly=cy-LSZ-36;if(ly<8)ly=Math.min(window.innerHeight-LSZ-8,cy+36);lens.style.left=lx+'px';lens.style.top=ly+'px';lens.style.display='block';}function lensHide(){if(lens){lens.style.display='none';while(lensC.firstChild)lensC.removeChild(lensC.firstChild);}}rdWrap.addEventListener('touchstart',function(e){if(e.target.closest('a,button'))return;var t=e.touches[0];lensShow(t.clientX,t.clientY);},{passive:true});rdWrap.addEventListener('touchmove',function(e){if(lens&&lens.style.display==='block'){e.preventDefault();var t=e.touches[0];lensShow(t.clientX,t.clientY);}},{passive:false});rdWrap.addEventListener('touchend',function(){lensHide();});rdWrap.addEventListener('touchcancel',function(){lensHide();});var mDown=false;rdWrap.addEventListener('mousedown',function(e){if(e.target.closest('a,button'))return;mDown=true;lensShow(e.clientX,e.clientY);e.preventDefault();});window.addEventListener('mousemove',function(e){if(mDown)lensShow(e.clientX,e.clientY);});window.addEventListener('mouseup',function(){mDown=false;lensHide();});document.body.appendChild(rdOv);}function rdShow(idx){if(idx<0||idx>=allPages.length)return;if(rdPage&&rdPage.__slide){rdPage.__slide.appendChild(rdPage);}rdIdx=idx;rdPage=allPages[idx];rdPage.__slide=rdPage.parentElement;rdWrap.appendChild(rdPage);rdFit=Math.min(window.innerWidth/760,1);rdZoom=rdFit;rdApplyZoom();rdOv.scrollTo(0,0);rdCount.textContent=(idx+1)+' / '+allPages.length;rdPrev.style.visibility=idx>0?'visible':'hidden';rdNext.style.visibility=idx<allPages.length-1?'visible':'hidden';if(wrapper)wrapper.scrollTo({left:idx*window.innerWidth});}function openReader(page){var i=allPages.indexOf(page);if(i<0)i=0;if(!rdOv)rdBuild();rdOv.style.display='block';rdShow(i);}function closeReader(){if(rdPage&&rdPage.__slide){rdPage.__slide.appendChild(rdPage);rdPage=null;}if(rdOv)rdOv.style.display='none';document.documentElement.style.removeProperty('--rdScale');}function build(){wrapper=document.querySelector('.gb-pages')||((document.querySelector('.gb-page')||{}).parentElement);if(!wrapper)return;wrapper.classList.add('gb-pages');var pages=[].slice.call(document.querySelectorAll('.gb-page'));allPages=pages;pages.forEach(function(p){if(!(p.parentElement&&p.parentElement.classList.contains('gb-slide'))){var s=document.createElement('div');s.className='gb-slide';p.parentElement.insertBefore(s,p);s.appendChild(p);}if(!p.__rd){p.__rd=1;p.addEventListener('click',function(e){if(document.querySelector('.gb-paper'))return;if(window.innerWidth>820||window.innerWidth<=767)return;if(e.target.closest('a,button'))return;if(rdOv&&rdOv.style.display!=='none')return;openReader(p);});}});if(!nav){nav=document.createElement('div');nav.className='gb-nav';dotsWrap=document.createElement('div');dotsWrap.className='gb-dots';pages.forEach(function(p,i){var dt=document.createElement('div');dt.className='gb-dot'+(i===0?' on':'');dt.addEventListener('click',function(){wrapper.scrollTo({left:i*window.innerWidth,behavior:'smooth'});});dotsWrap.appendChild(dt);});countEl=document.createElement('div');countEl.className='gb-count';countEl.textContent='01 / '+pages.length;function navBtn(ic,lb,fn){var b=document.createElement('button');b.className='gb-nav-btn';var s=document.createElement('span');s.className='ic';s.textContent=ic;b.appendChild(s);b.appendChild(document.createTextNode(' '+lb));b.addEventListener('click',fn);return b;}var center=document.createElement('div');center.className='gb-nav-center';center.appendChild(dotsWrap);center.appendChild(countEl);nav.appendChild(navBtn('↓','Save',function(){window.print();}));nav.appendChild(center);nav.appendChild(navBtn('🔍','Magnify',function(){var idx=Math.round(wrapper.scrollLeft/window.innerWidth);if(allPages[idx])openReader(allPages[idx]);}));document.body.appendChild(nav);wrapper.addEventListener('scroll',function(){var idx=Math.round(wrapper.scrollLeft/window.innerWidth);var ds=dotsWrap.children;for(var i=0;i<ds.length;i++){ds[i].className='gb-dot'+(i===idx?' on':'');}countEl.textContent=(idx+1<10?'0':'')+(idx+1)+' / '+pages.length;});}built=true;}function fit(){var w=window.innerWidth,mobile=w>767&&w<=820;if(mobile){if(!built)build();if(!wrapper)return;var chrome=document.querySelector('.gb-chrome');var topH=chrome?Math.ceil(chrome.getBoundingClientRect().height):0;var de=document.documentElement;de.style.setProperty('--bkTop',topH+'px');de.style.setProperty('--bkBottom',NAV_H+'px');var availH=window.innerHeight-topH-NAV_H;var scale=Math.min((w-12)/760,(availH-12)/1073);de.style.setProperty('--bkScale',scale);[].slice.call(document.querySelectorAll('.gb-page')).forEach(function(p){if(rdPage===p)return;p.style.transform='';p.style.width='';p.style.maxWidth='';p.style.marginBottom='';p.style.marginLeft='';p.style.marginRight='';p.style.transformOrigin='';});if(nav){var el=bookEl();nav.className='gb-nav'+(isDark(el)?' gb-dark':'');nav.style.background=getComputedStyle(el).backgroundColor;nav.style.display='flex';}}else{if(nav)nav.style.display='none';}}fit();window.addEventListener('resize',fit);window.addEventListener('load',function(){setTimeout(fit,60);});window.addEventListener('beforeprint',function(){if(nav)nav.style.display='none';});window.addEventListener('afterprint',fit);})();" }} />

      {/* Toolbar */}
      {!guest && (
      <div className="gb-chrome sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-black/10 bg-white/95 px-4 py-3 backdrop-blur">
        {guest
          ? <span className="text-xs font-semibold tracking-[0.3em] text-neutral-700">STAY HOSPITALITY</span>
          : <Link href="/guidebooks" className="inline-flex shrink-0 items-center gap-1.5 text-sm text-neutral-600 hover:text-black"><ArrowLeft size={15} /> Guidebooks</Link>}
        {edit
          ? <input value={gb.title || ''} onChange={e => setGb({ ...gb, title: e.target.value })} className="max-w-[40%] flex-1 rounded-lg border border-dashed border-neutral-400 px-2 py-1 text-sm font-semibold text-neutral-800" />
          : <div className="gb-title truncate max-w-[40%] text-sm font-semibold text-neutral-800">{gb.title}</div>}
        <div className="gb-tools flex flex-wrap items-center gap-2">
          {!guest && <select value={gb.theme || 'editorial'} onChange={e => setGb({ ...gb, theme: e.target.value })} title={theme.smart ? 'Smart pick: ' + theme.label + ' — ' + theme.smart.why : theme.vibe} className="rounded-lg border border-neutral-300 px-2 py-1.5 text-xs">
            {THEME_CHOICES.map(o => <option key={o.id} value={o.id}>{o.id === SMART && theme.smart ? 'Smart → ' + theme.label : o.label}</option>)}
          </select>}
          {!guest ? <span className="hidden sm:inline-flex items-center gap-0.5" title={theme.label + ' · ' + (theme.smart ? theme.smart.why : theme.vibe)}>{theme.swatch.map((x, i) => <span key={i} className="h-3.5 w-3.5 rounded-full border border-black/10" style={{ background: x }} />)}</span> : null}
          {!guest && <button onClick={() => matRef.current?.click()} disabled={matBusy} className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold disabled:opacity-60" title="Upload building info, appliance photos, or manuals — the AI folds them into the book">{matBusy ? <Loader2 size={13} className="animate-spin" /> : <Paperclip size={13} />} {matBusy ? 'Reading…' : 'Add materials'}</button>}
          {!guest && <input ref={matRef} type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={e => addMaterials(e.target.files)} />}
          {/* The picker is portalled to <body> (Jon, 2026-11-06: "the edit does not allow me to edit the
              house guide photos"): rendered here, inside the sticky toolbar, its backdrop-blur became the
              containing block for this fixed overlay, so the picker was trapped in the toolbar strip. */}
          {pickPath && typeof document !== 'undefined' ? createPortal(
            <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4 print:hidden" onClick={() => setPickPath(null)}>
              <div className="max-h-[85dvh] w-full max-w-3xl overflow-auto rounded-xl bg-white p-4 text-neutral-900 sm:max-h-[80vh]" onClick={(e: any) => e.stopPropagation()}>
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold">Pick a photo</p>
                  <div className="flex items-center gap-2">
                    <button onClick={() => pickRef.current?.click()} disabled={pickBusy} className="rounded-lg border border-neutral-300 px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50">{pickBusy ? 'Uploading…' : '⬆ Upload new'}</button>
                    <button onClick={() => applyPick(null)} className="rounded-lg border border-neutral-300 px-2.5 py-1.5 text-xs font-semibold">Remove photo</button>
                    <button onClick={() => setPickPath(null)} className="rounded-lg bg-neutral-900 px-2.5 py-1.5 text-xs font-semibold text-white">Cancel</button>
                  </div>
                </div>
                {pickPool.length === 0 ? <p className="py-8 text-center text-sm text-neutral-500">{pickLoaded ? 'No photos yet — use ⬆ Upload new.' : 'Loading photos…'}</p> : (
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {pickPool.map((u, i) => (
                      <button key={i} onClick={() => applyPick(u)} className="group relative overflow-hidden rounded-lg ring-1 ring-neutral-200 focus:ring-2 focus:ring-neutral-900">
                        <img loading="lazy" src={u} alt="" className="h-28 w-full object-cover transition group-hover:scale-105" />
                      </button>
                    ))}
                  </div>
                )}
                <input ref={pickRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e: any) => uploadPick(e.target.files)} />
                <p className="mt-3 text-[11px] text-neutral-500">Maps and diagrams: upload the image as it is — it shows full size on its own page, on the phone and in the printed manual. Remember to Save.</p>
              </div>
            </div>, document.body
          ) : null}
          {!guest && <button onClick={() => setAskOpen(o => !o)} className={'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ' + (askOpen ? 'border-neutral-800 bg-neutral-800 text-white' : 'border-neutral-300')} title="Tell the AI what to change — it rewrites the book for you"><Sparkles size={13} /> Ask AI</button>}
          {!guest && (edit
            ? <button onClick={save} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-black px-3 py-1.5 text-xs font-semibold text-white">{busy ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save</button>
            : <button onClick={() => setEdit(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold"><Pencil size={13} /> Edit</button>)}
          {!guest && <button onClick={() => { const next = JSON.parse(JSON.stringify(gb)); next.sections._showTags = showTags ? false : true; setGb(next); fetch('/api/guidebook', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: next.id, sections: next.sections }) }) }} className={'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ' + (showTags ? 'border-neutral-300' : 'border-neutral-800 bg-neutral-800 text-white')} title="Show/hide the // labels and accent lines on photos">Photo tags {showTags ? 'on' : 'off'}</button>}
          {!guest && <button onClick={() => { navigator.clipboard.writeText(window.location.origin + '/g/' + gb.id).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }).catch(() => {}) }} className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold" title="Copy the public guest link — no login needed to view">{copied ? <Save size={13} /> : <Share2 size={13} />} {copied ? 'Copied!' : 'Share'}</button>}
          {!guest && <a href={'/g/' + gb.id} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold" title="What the guest sees on their phone">Guest view</a>}
          {!guest && <button onClick={() => setPrintOpen(o => !o)} className={'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ' + (printOpen ? 'border-neutral-800 bg-neutral-800 text-white' : 'border-neutral-300')} title="What goes on the printed house manual, colour or black & white"><Printer size={13} /> Print options</button>}
          {!guest && <a href={'/g/' + gb.id + '?flyer=1'} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-semibold" title="The 1-page flyer: Wi-Fi, times, contact, rules, book direct">1-pager</a>}
          <button onClick={() => window.print()} className={'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ' + (guest ? 'border border-neutral-300' : 'bg-neutral-900 text-white')} title="Print the magazine to leave in the unit — Letter, print at 100% with background graphics on"><Printer size={13} /> {guest ? 'Print / PDF' : 'Print magazine'}</button>
          {!guest && <button onClick={del} title="Delete this guidebook" className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-600"><Trash2 size={13} /></button>}
        </div>
      </div>
      )}

      {/* PRINT OPTIONS (Jon, 2026-11-06) — saved on the book in sections._print, read by the printed
          house manual at /g/<id>?print=1 and, for the how-to picks, by the phone guide (lib/guide-print). */}
      {!guest && printOpen && (() => {
        const pp = printPrefs(s)
        const raw = (s._print && typeof s._print === 'object') ? s._print : {}
        const hows: any[] = (Array.isArray(s.houseGuide?.items) ? s.houseGuide.items : []).filter((x: any) => x && x.title)
        const keyOf = (t: any) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
        const savePrint = (next: any) => {
          const g2 = JSON.parse(JSON.stringify(gb)); g2.sections._print = { ...raw, ...next }; setGb(g2); setPrintSaved('Saving…')
          fetch('/api/guidebook', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: gb.id, sections: g2.sections }) })
            .then(r => setPrintSaved(r.ok ? 'Saved' : 'Not saved')).catch(() => setPrintSaved('Not saved'))
        }
        const toggleIn = (arr: string[], k: string, want: boolean) => want ? Array.from(new Set(arr.concat(k))) : arr.filter(x => x !== k)
        // THE 1-PAGER'S WELCOME (2026-11-10): the message and who signs it, per book, in
        // sections._labels['flyer.welcome' | 'flyer.signoff'] (read by components/GuideFlyer). Saved
        // through the same PUT as the options above when the field loses focus; an emptied field is
        // removed, so the 1-pager goes back to the default wording.
        const labs: Record<string, any> = (s._labels && typeof s._labels === 'object') ? s._labels : {}
        const flyerWelcome: string = typeof labs['flyer.welcome'] === 'string' ? labs['flyer.welcome'] : ''
        const flyerSigned: string = typeof labs['flyer.signoff'] === 'string' ? labs['flyer.signoff'] : ''
        const flyerLen = (flyerWelcome.trim() || FLYER_WELCOME_DEFAULT).length
        const typeFlyer = (k: 'flyer.welcome' | 'flyer.signoff', v: string) => { flyerDirty.current = true; setPrintSaved(''); set(['_labels', k], v) }
        const saveFlyer = () => {
          if (!flyerDirty.current) return
          flyerDirty.current = false
          const g2 = JSON.parse(JSON.stringify(gb))
          const l2: Record<string, any> = (g2.sections._labels && typeof g2.sections._labels === 'object') ? g2.sections._labels : {}
          for (const k of ['flyer.welcome', 'flyer.signoff']) { if (typeof l2[k] === 'string' && !l2[k].trim()) delete l2[k] }
          g2.sections._labels = l2
          setGb(g2); setPrintSaved('Saving…')
          fetch('/api/guidebook', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: gb.id, sections: g2.sections }) })
            .then(r => setPrintSaved(r.ok ? 'Saved' : 'Not saved')).catch(() => setPrintSaved('Not saved'))
        }
        return (
          <div className="gb-chrome sticky top-[57px] z-10 max-h-[calc(100vh-57px)] overflow-y-auto border-b border-black/10 bg-white/95 px-4 py-3 text-neutral-800 backdrop-blur">
            <div className="mx-auto grid max-w-[760px] gap-4 sm:grid-cols-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-neutral-500">What prints for this unit</p>
                <label className="mt-2 flex items-center gap-2 text-[13px]"><input type="radio" checked={(raw.format || 'magazine') !== 'flyer'} onChange={() => savePrint({ format: 'magazine' })} /> The magazine <a href={'/g/' + gb.id + '?book=1'} target="_blank" rel="noreferrer" className="text-neutral-500 underline">see it</a></label>
                <label className="mt-1.5 flex items-center gap-2 text-[13px]"><input type="radio" checked={raw.format === 'flyer'} onChange={() => savePrint({ format: 'flyer' })} /> The 1-pager <a href={'/g/' + gb.id + '?flyer=1'} target="_blank" rel="noreferrer" className="text-neutral-500 underline">see it</a></label>
                <label className="mt-3 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={pp.color} onChange={e => savePrint({ color: e.target.checked })} /> In colour <span className="text-neutral-500">— {theme.label}{pp.color ? '' : ' (off: black & white)'}</span></label>
                <p className="mt-2 text-[12px] text-neutral-500">Set it for a whole property from Admin › Guidebooks.</p>
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-neutral-500">House guide how-tos</p>
                <p className="mt-1 text-[12px] text-neutral-500">Standard items (stove, espresso, Smart TV, A/C…) are left out — only induction, remote blinds, smart-home, access, parking and beach how-tos show. Ticks apply to every version.</p>
                {hows.length ? hows.map((h: any, i: number) => {
                  const k = keyOf(h.title), common = isCommonSense(h.title)
                  const shown = pp.drop.indexOf(k) < 0 && (!common || pp.show.indexOf(k) >= 0)
                  return (
                    <label key={i} className="mt-1.5 flex items-center gap-2 text-[13px]">
                      <input type="checkbox" checked={shown} onChange={e => {
                        const want = e.target.checked
                        if (common) savePrint({ show: toggleIn(Array.isArray(raw.show) ? raw.show.map(keyOf) : [], k, want), drop: (Array.isArray(raw.drop) ? raw.drop.map(keyOf) : []).filter((x: string) => x !== k) })
                        else savePrint({ drop: toggleIn(Array.isArray(raw.drop) ? raw.drop.map(keyOf) : [], k, !want) })
                      }} />
                      <span>{h.title}{common ? <span className="ml-1 text-[11px] text-neutral-400">common sense</span> : null}</span>
                    </label>
                  )
                }) : <p className="mt-2 text-[13px] text-neutral-500">No how-tos in this book.</p>}
              </div>
            </div>
            <div className="mx-auto mt-4 max-w-[760px] border-t border-black/10 pt-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-neutral-500">1-pager</p>
                <span className="text-[12px] text-neutral-500">The welcome note on the one-page flyer and who signs it. Leave a field empty to use the default.</span>
                <a href={'/g/' + gb.id + '?flyer=1'} target="_blank" rel="noreferrer" className="ml-auto text-[12px] font-semibold text-neutral-800 underline">Preview 1-pager</a>
              </div>
              <div className="mt-2 grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
                <label className="block text-[12px] font-semibold text-neutral-700">Welcome message
                  <textarea rows={4} value={flyerWelcome} placeholder={FLYER_WELCOME_DEFAULT} onChange={e => typeFlyer('flyer.welcome', e.target.value)} onBlur={saveFlyer}
                    className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white p-2 text-[13px] font-normal leading-snug text-neutral-900" />
                  <span className={'mt-0.5 block text-[11px] font-normal tabular-nums ' + (flyerLen > FLYER_WELCOME_MAX ? 'text-rose-600' : 'text-neutral-500')}>
                    {flyerLen} / {FLYER_WELCOME_MAX} characters{flyerWelcome.trim() ? '' : ' (default message)'}{flyerLen > FLYER_WELCOME_MAX ? ' — too long, it may not fit on the one page' : ''}
                  </span>
                </label>
                <label className="block text-[12px] font-semibold text-neutral-700">Signed
                  <input type="text" value={flyerSigned} maxLength={80} placeholder={flyerSignoffDefault(gb)} onChange={e => typeFlyer('flyer.signoff', e.target.value)} onBlur={saveFlyer}
                    className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white p-2 text-[13px] font-normal text-neutral-900" />
                  <span className="mt-0.5 block text-[11px] font-normal text-neutral-500">Saves when you click out of the field.</span>
                </label>
              </div>
            </div>
            <div className="mx-auto mt-3 flex max-w-[760px] items-center gap-3 text-[12px] text-neutral-500">
              <a href={'/g/' + gb.id + '?book=1&print=1'} target="_blank" rel="noreferrer" className="rounded-lg bg-neutral-900 px-3 py-1.5 font-semibold text-white">Print magazine</a>
              <a href={'/g/' + gb.id + '?flyer=1&print=1'} target="_blank" rel="noreferrer" className="rounded-lg border border-neutral-300 px-3 py-1.5 font-semibold text-neutral-800">Print 1-pager</a>
              <span>Text is edited in the book itself (Edit) — the printout uses the same words.</span>
              {printSaved ? <span className="ml-auto">{printSaved}</span> : null}
            </div>
          </div>
        )
      })()}

      {/* ASK AI — tell it what to change; the book rewrites itself */}
      {!guest && askOpen && (
        <div className="gb-chrome sticky top-[57px] z-10 border-b border-black/10 bg-white/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-[760px] items-start gap-2">
            <textarea rows={2} autoFocus value={askText} onChange={e => setAskText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); askAI() } }}
              placeholder='Tell the AI what to change — e.g. "make the about section shorter", "add the rooftop pool to what makes this special", "change quiet hours to 10 PM", "hide the add-ons page"'
              className="flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-black/20" />
            <button onClick={askAI} disabled={askBusy || !askText.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-black px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
              {askBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} {askBusy ? 'Revising…' : 'Apply'}
            </button>
            <button onClick={() => { setAskOpen(false); setAskErr('') }} title="Close" className="rounded-lg border border-neutral-300 p-2 text-neutral-500"><X size={14} /></button>
          </div>
          {askErr && <p className="mx-auto mt-1.5 max-w-[760px] text-xs text-red-600">{askErr}</p>}
        </div>
      )}

      {/* HIDDEN PAGES — restore while editing */}
      {!guest && edit && omit.length > 0 && (
        <div className="gb-chrome sticky top-[57px] z-10 border-b border-black/10 bg-amber-50/95 px-4 py-2 backdrop-blur">
          <div className="mx-auto flex max-w-[760px] flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-amber-900">Hidden pages:</span>
            {omit.map(k => (
              <button key={k} onClick={() => restorePage(k)} className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white px-2.5 py-0.5 font-medium text-amber-900 hover:bg-amber-100" title="Click to restore">
                {PAGE_LABELS[k] || k} <X size={11} />
              </button>
            ))}
            <span className="text-amber-700/70">— click to restore, then Save</span>
          </div>
        </div>
      )}

      <div className="px-4 py-10 gb-pages">
        {/* COVER — full-bleed, scrimmed, white type */}
        {/* COVER type is opacity-tinted rather than white-tinted: Page already sets text-white when a
            cover photo exists, so inheriting currentColor keeps the kicker/rule/subtitle readable on
            cream paper too. Hard-coded white here made a photoless cover invisible. */}
        {(() => { const coverBleed = pa.cover || photos[0] || null; return (
        <Page num={++pageNo} bleed={coverBleed} id="cover">
          {pickBtn(['_photoAssign', 'cover'])}
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <p className="text-[9px] tracking-[0.55em] opacity-80"><L k="cover.kicker" def="WELCOME" /></p>
            <div className="mt-5 text-[34px] leading-[1.08] font-medium sm:text-[54px]" style={{ fontFamily: SERIF, textShadow: coverBleed ? '0 1px 24px rgba(0,0,0,0.35)' : 'none' }}>
              <T path={['cover', 'line1']} value={s.cover?.line1} /><br />
              <T path={['cover', 'line2']} value={s.cover?.line2} />
            </div>
            <div className="mx-auto mt-7 h-px w-14 opacity-60" style={{ background: 'currentColor' }} />
            <p className="mt-5 text-[10px] tracking-[0.4em] opacity-85"><T path={['cover', 'subtitle']} value={s.cover?.subtitle} /></p>
            {/* "Unit 2004/2 · Miami", as the digital guide says it — never the internal nickname (2026-12-18). */}
            {(() => { const sub = stayHeading(gb).sub; return sub ? <p className="mt-3 inline-block rounded-full bg-white px-4 py-1 text-[12px] font-semibold tracking-[0.12em] uppercase" style={{ color: '#0A175F' }}>{sub}</p> : null })()}
          </div>
          <div className="pb-2"><StayLogo light={!!coverBleed} /></div>
        </Page>
        ) })()}

        {/* ABOUT — adaptive: short copy becomes a centered manifesto page; long copy reads editorial-left */}
        <Page num={++pageNo} id="about">
          <PhotoBand src={pa.about || null} p={['_photoAssign', 'about']} />
          {(s.about?.body || '').length < 240 ? (
            <div className="flex flex-1 flex-col items-center justify-center pb-10 text-center">
              <Kicker><L k="about.kicker" def="THE RESIDENCE" /></Kicker>
              <H><T path={['about', 'heading']} value={s.about?.heading} /></H>
              <div className="mx-auto mt-7 h-px w-12" style={{ background: accentColor + '77' }} />
              <p className="mt-8 max-w-[38ch] text-[17px] font-light leading-[2.05]" style={{ fontFamily: SANS }}><T path={['about', 'body']} value={s.about?.body} rows={5} /></p>
              {has('retreat', (s.retreat?.lines || []).length > 0) && (
                <div className="mt-10 space-y-3 text-[9.5px] tracking-[0.28em] leading-[1.9]" style={{ color: accentColor }}>
                  {(s.retreat.lines).slice(0, 3).map((ln: string, i: number) => (
                    <p key={i}><T path={['retreat', 'lines', String(i)] as any} value={ln} rows={2} /></p>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-1 flex-col justify-center pb-4">
              <Kicker><L k="about.kicker" def="THE RESIDENCE" /></Kicker>
              <H><T path={['about', 'heading']} value={s.about?.heading} /></H>
              <p className="mt-6 max-w-[62ch] text-[13.5px] font-light leading-[1.95]"><T path={['about', 'body']} value={s.about?.body} rows={5} /></p>
              {has('retreat', (s.retreat?.lines || []).length > 0) && (
                <div className="mt-9 space-y-3.5 border-l pl-6 text-[10px] tracking-[0.22em] leading-[1.8]" style={{ borderColor: accentColor + '55' }}>
                  {(s.retreat.lines).slice(0, 3).map((ln: string, i: number) => (
                    <p key={i} style={{ color: accentColor }}><T path={['retreat', 'lines', String(i)] as any} value={ln} rows={2} /></p>
                  ))}
                </div>
              )}
            </div>
          )}
          {/* ESSENTIALS AT A GLANCE — the four things every guest hunts for, on page two. */}
          <div className="mt-auto grid grid-cols-2 gap-5 border-t pt-5 sm:grid-cols-4" style={{ borderColor: accentColor + '33' }}>
            <div><p className="text-[8.5px] tracking-[0.3em]" style={{ color: accentColor }}><L k="ess.wifi" def="WI-FI" /></p><p className="mt-1 text-[11.5px] font-medium leading-snug"><T path={['wifi', 'network']} value={s.wifi?.network} rows={1} /><br /><span className="font-light opacity-80"><T path={['wifi', 'password']} value={s.wifi?.password} rows={1} /></span></p></div>
            <div><p className="text-[8.5px] tracking-[0.3em]" style={{ color: accentColor }}><L k="ess.inout" def="CHECK-IN / OUT" /></p><p className="mt-1 text-[11.5px] font-medium leading-snug"><T path={['arrival', 'checkIn']} value={s.arrival?.checkIn} rows={1} /><br /><span className="font-light opacity-80"><T path={['arrival', 'checkOut']} value={s.arrival?.checkOut} rows={1} /></span></p></div>
            <div><p className="text-[8.5px] tracking-[0.3em]" style={{ color: accentColor }}><L k="ess.address" def="ADDRESS" /></p><p className="mt-1 text-[10.5px] font-light leading-snug"><MapLink v={s.guidelines?.address}><T path={['guidelines', 'address']} value={s.guidelines?.address} rows={2} /></MapLink></p></div>
            <div><p className="text-[8.5px] tracking-[0.3em]" style={{ color: accentColor }}><L k="ess.needus" def="NEED US?" /></p><p className="mt-1 text-[11.5px] font-medium leading-snug"><Tel v={s.contact?.customerService}><T path={['contact', 'customerService']} value={s.contact?.customerService} rows={1} /></Tel><br /><span className="font-light opacity-80"><L k="ess.hours" def="24/7" /></span></p></div>
          </div>
        </Page>

        {/* SPECIAL + QR */}
        {has('special', (s.special?.groups || []).length > 0) && (
          <Page num={++pageNo} id="special" hideKey="special">
            <PhotoBand src={pa.special || null} label="THE EXPERIENCE" k="band.special" p={['_photoAssign', 'special']} />
            <H><T path={['special', 'heading']} value={s.special?.heading} /></H>
            <div className="gb-vfill mt-7 grid flex-1 grid-cols-1 gap-y-7 sm:grid-cols-2 sm:gap-x-10">
              {(s.special.groups).map((g: any, i: number) => (
                <div key={i}>
                  <p className="text-[10px] font-semibold tracking-[0.3em] uppercase" style={{ color: accentColor }}><T path={['special', 'groups', String(i), 'title'] as any} value={g.title} /></p>
                  <ul className="mt-2.5 space-y-1.5 text-[12.5px] font-light leading-[1.6]">
                    {(g.items || []).map((it: string, j: number) => (
                      <li key={j} className="flex gap-2"><span style={{ color: accentColor }}>—</span><T path={['special', 'groups', String(i), 'items', String(j)] as any} value={it} rows={1} /></li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div className="mt-5 flex items-center gap-5 border-t pt-5" style={{ borderColor: accentColor + '33' }}>
              <img loading="lazy" decoding="async" src={QR} alt="stay-hospitality.com" className="h-20 w-20 bg-white p-1" />
              <div className="flex-1 text-[13px] leading-[1.7]" style={{ fontFamily: SANS }}><L k="special.qr" def="Scan to explore our collection and book direct at stay-hospitality.com" rows={2} /></div>
            </div>
          </Page>
        )}

        {/* ARRIVAL — adaptive: sparse copy + photo becomes a full-height split page */}
        {((s.arrival?.entry || '').length + (s.arrival?.parking || '').length) < 340 && !has('gettingAround', !!str2(s.gettingAround?.body)) && false ? (
          <Page num={++pageNo} id="arrival">
            <div className="absolute inset-y-0 left-0 w-[42%] overflow-hidden">
              <img loading="lazy" decoding="async" src={pa.arrival} alt="" className="h-full w-full object-cover" />
              <div className="absolute inset-0" style={{ background: 'linear-gradient(to top, rgba(10,10,12,0.5), rgba(10,10,12,0.06) 50%)' }} />
              <p className="absolute bottom-10 left-6 right-4 text-[9px] tracking-[0.45em] text-white/90"><L k="band.arrival" def="YOUR ARRIVAL" /></p>
            </div>
            <div className="relative ml-[46%] flex h-full flex-col">
              <H size="text-[34px]"><T path={['arrival', 'heading']} value={s.arrival?.heading} /></H>
              <div className="mt-7 space-y-5">
                <div><p className="text-[9px] tracking-[0.35em]" style={{ color: accentColor }}><L k="arrival.inLabel" def="CHECK-IN" /></p><p className="mt-1 text-[26px]" style={{ fontFamily: SERIF }}><T path={['arrival', 'checkIn']} value={s.arrival?.checkIn} rows={1} /></p></div>
                <div className="h-px w-10" style={{ background: accentColor + '55' }} />
                <div><p className="text-[9px] tracking-[0.35em]" style={{ color: accentColor }}><L k="arrival.outLabel" def="CHECK-OUT" /></p><p className="mt-1 text-[26px]" style={{ fontFamily: SERIF }}><T path={['arrival', 'checkOut']} value={s.arrival?.checkOut} rows={1} /></p></div>
              </div>
              <div className="mt-9 space-y-6 text-[12.5px] font-light leading-[1.85]">
                <div>
                  <p className="mb-1.5 text-[10px] font-semibold tracking-[0.3em] uppercase" style={{ color: accentColor }}><L k="arrival.entryLabel" def="Entry" /></p>
                  <p><T path={['arrival', 'entry']} value={s.arrival?.entry} rows={4} /></p>
                </div>
                <div>
                  <p className="mb-1.5 text-[10px] font-semibold tracking-[0.3em] uppercase" style={{ color: accentColor }}><L k="arrival.parkingLabel" def="Parking" /></p>
                  <p><T path={['arrival', 'parking']} value={s.arrival?.parking} rows={3} /></p>
                </div>
              </div>
            </div>
          </Page>
        ) : (
        <Page num={++pageNo} id="arrival">
          <PhotoBand src={pa.arrival || null} label="YOUR ARRIVAL" k="band.arrival" p={['_photoAssign', 'arrival']} />
          <H><T path={['arrival', 'heading']} value={s.arrival?.heading} /></H>
          <div className="mt-6 flex gap-8 sm:gap-14">
            <div><p className="text-[9px] tracking-[0.35em]" style={{ color: accentColor }}><L k="arrival.inLabel" def="CHECK-IN" /></p><p className="mt-1 text-[22px]" style={{ fontFamily: SERIF }}><T path={['arrival', 'checkIn']} value={s.arrival?.checkIn} rows={1} /></p></div>
            <div className="w-px" style={{ background: accentColor + '44' }} />
            <div><p className="text-[9px] tracking-[0.35em]" style={{ color: accentColor }}><L k="arrival.outLabel" def="CHECK-OUT" /></p><p className="mt-1 text-[22px]" style={{ fontFamily: SERIF }}><T path={['arrival', 'checkOut']} value={s.arrival?.checkOut} rows={1} /></p></div>
          </div>
          <div className="gb-vfill mt-8 grid flex-1 grid-cols-1 gap-y-8 text-[12.5px] font-light leading-[1.85] sm:grid-cols-2 sm:gap-x-12">
            <div>
              <p className="mb-1.5 text-[10px] font-semibold tracking-[0.3em] uppercase" style={{ color: accentColor }}><L k="arrival.entryLabel" def="Entry" /></p>
              <p className="max-w-[58ch]"><T path={['arrival', 'entry']} value={s.arrival?.entry} rows={4} /></p>
            </div>
            <div>
              <p className="mb-1.5 text-[10px] font-semibold tracking-[0.3em] uppercase" style={{ color: accentColor }}><L k="arrival.parkingLabel" def="Parking" /></p>
              <p className="max-w-[58ch]"><T path={['arrival', 'parking']} value={s.arrival?.parking} rows={3} /></p>
            </div>
            {has('gettingThere', !!str2(s.gettingThere?.body)) && (
              <div className={has('gettingAround', !!str2(s.gettingAround?.body)) ? '' : 'col-span-2'}>
                <p className="mb-1.5 text-[10px] font-semibold tracking-[0.3em] uppercase" style={{ color: accentColor }}><L k="arrival.findLabel" def="Finding the residence" /></p>
                <p className="max-w-[58ch]"><T path={['gettingThere', 'body']} value={s.gettingThere?.body} rows={3} /></p>
              </div>
            )}
            {has('gettingAround', !!str2(s.gettingAround?.body)) && (
              <div className={has('gettingThere', !!str2(s.gettingThere?.body)) ? '' : 'col-span-2'}>
                <p className="mb-1.5 text-[10px] font-semibold tracking-[0.3em] uppercase" style={{ color: accentColor }}><L k="arrival.aroundLabel" def="Getting around" /></p>
                <p className="max-w-[58ch]"><T path={['gettingAround', 'body']} value={s.gettingAround?.body} rows={3} /></p>
              </div>
            )}
          </div>
        </Page>
        )}

        {/* WI-FI — dark spread with a half-page photo and useful connection notes */}
        {(() => {
          const n = ++pageNo
          const used = new Set(Object.values(pa).filter(Boolean))
          const scene = (s._photoMeta || []).find((x: any) => ['living', 'bedroom', 'view', 'beach', 'pool', 'kitchen', 'dining', 'exterior', 'amenity'].includes(x.category) && rules.clean(x.url) && !used.has(x.url))
          const wifiPhoto = pa.wifi || scene?.url || pa.about || null
          return (
        <Page num={n} id="wifi" noFooter>
          <div className="absolute inset-0" style={{ background: '#080F3B' }} />
          {wifiPhoto ? (
              <div className="absolute inset-x-0 top-0 h-[46%] overflow-hidden">
                <img loading="lazy" decoding="async" src={wifiPhoto} alt="" className="h-full w-full object-cover" />
                <div className="absolute inset-0" style={{ background: 'linear-gradient(to bottom, rgba(19,18,16,0.10), rgba(19,18,16,0.45) 65%, #131210 100%)' }} />
                {pickBtn(['_photoAssign', 'wifi'])}
              </div>
            ) : (edit ? (
              <div className="absolute inset-x-0 top-0 flex h-[46%] items-center justify-center print:hidden">
                <button onClick={() => openPick(['_photoAssign', 'wifi'])} className="rounded bg-white/10 px-3 py-1.5 text-[11px] font-bold text-white ring-1 ring-white/30">📷 Add a photo</button>
              </div>
            ) : null)}
          <div className="gb-wifi-body relative flex h-full flex-col text-[#efeae2]" style={{ margin: '-52px -58px -40px', padding: '52px 58px 40px' }}>
            {/* The spacer only exists to clear the photo. Without one it was pure black void that
                pushed the headline a third of the way down an otherwise empty page. */}
            {wifiPhoto ? <div className="h-[38%] shrink-0" /> : null}
            <div className={wifiPhoto ? '' : 'mt-6'}>
              <p className="text-[9px] tracking-[0.5em]" style={{ color: '#C7C9D7' }}>{'// '}<L k="wifi.kicker" def="CONNECTED" /></p>
              <h2 className="mt-2 text-[40px] uppercase tracking-[0.06em] leading-[1.05] font-medium" style={{ fontFamily: SERIF, textShadow: wifiPhoto ? '0 1px 18px rgba(0,0,0,0.5)' : 'none' }}><L k="wifi.heading" def="wi-fi & the essentials" /></h2>
            </div>
            <div className="mt-7 grid grid-cols-1 gap-6 border-y py-6 sm:grid-cols-2 sm:gap-8" style={{ borderColor: '#C7C9D744' }}>
              <div><p className="text-[9px] tracking-[0.4em]" style={{ color: '#C7C9D7' }}><L k="wifi.netLabel" def="NETWORK" /></p><p className={'mt-2 font-medium ' + (String(s.wifi?.network || '').length > 34 ? 'text-[13px] leading-[1.6]' : 'text-[19px]')} style={{ fontFamily: SANS }}><T path={['wifi', 'network']} value={s.wifi?.network} rows={1} /></p></div>
              <div><p className="text-[9px] tracking-[0.4em]" style={{ color: '#C7C9D7' }}><L k="wifi.passLabel" def="PASSWORD" /></p><p className="mt-2 text-[19px] font-medium" style={{ fontFamily: SANS }}><T path={['wifi', 'password']} value={s.wifi?.password} rows={1} /></p></div>
            </div>
            <div className="gb-vfill mt-7 grid flex-1 grid-cols-1 gap-y-5 text-[11.5px] font-light leading-[1.9] text-[#efeae2]/75 sm:grid-cols-2 sm:gap-x-8 sm:gap-y-0">
              <div><L k="wifi.note1" def="The password is case-sensitive — enter it exactly as printed. Once a device connects, it will remember the network for the rest of your stay." rows={4} /></div>
              <div>{(() => { const d = 'Trouble connecting? Our team is one call away, day or night — ' + (s.contact?.customerService || '954-526-8998') + '. And if you sign into personal accounts on any TV, remember to log out before checkout.'; return edit ? <L k="wifi.note2" def={d} rows={4} /> : withTel(lbl('wifi.note2', d)) })()}</div>
            </div>
            {/* This dark footer paints over Page's own, so it has to carry the page number
                itself — otherwise wi-fi is the one page in the book that prints without one. */}
            <div className="mt-auto flex items-end justify-between pt-5 text-[8.5px] tracking-[0.28em] text-[#efeae2]/50">
              <span><Tel v={s.contact?.customerService}>{s.contact?.customerService}</Tel></span>
              <span className="tabular-nums">{String(n).padStart(2, '0')}</span>
              <span><Mail v={s.contact?.email}><T path={['contact', 'email']} value={s.contact?.email} rows={1} /></Mail></span>
            </div>
          </div>
        </Page>
        ) })()}

        {/* HOW-TO GUIDE — one item per appliance/system, read from uploads + notes */}
        {has('houseGuide', (s.houseGuide?.items || []).length > 0) && (
          <Page num={++pageNo} id="howto" ghost="how" hideKey="houseGuide">
            <Kicker><L k="houseGuide.kicker" def="HOUSE GUIDE" /></Kicker>
            <H><L k="houseGuide.heading" def="how-to guide" /></H>
            <div className="mt-3 max-w-[56ch] text-[11px] font-light leading-[1.55] opacity-80"><L k="houseGuide.intro" def="Everything here is a feature — a minute of reading makes the whole stay effortless." rows={2} /></div>
            {/* CSS columns can't be align-content'd, so the leftover space is absorbed with auto
                margins instead — same optical centring, and auto margins collapse to 0 when the
                content is taller than the box, so a full page still can't overflow. */}
            <div className={'mb-auto mt-6 gap-x-8 ' + ((s.houseGuide.items || []).length > 3 ? 'columns-1 sm:columns-2' : 'columns-1')}>
              {(s.houseGuide.items).map((it: any, i: number) => !hgShow.includes(i) ? null : (
                <div key={i} className="flex gap-3 border-b pb-3 mb-3 break-inside-avoid" style={{ borderColor: accentColor + '22' }}>
                  <span className="text-[24px] leading-none opacity-25" style={{ fontFamily: SERIF }}>{String((edit ? i : (s.houseGuide.items).slice(0, i).filter((x: any) => howtoShown(x && x.title, printPrefs(s))).length) + 1).padStart(2, '0')}</span>
                  <div className="flex-1">
                    <p className="text-[14px] uppercase tracking-[0.06em] font-medium leading-tight" style={{ fontFamily: SERIF }}><T path={['houseGuide', 'items', String(i), 'title'] as any} value={it.title} rows={1} /></p>
                    <div className="mt-1.5 h-px w-8" style={{ background: accentColor + '66' }} />
                    {(!edit && isMapItem(it)) ? (() => { const st = splitSteps(it.body); return (
                      <div className="mt-1 text-[10px] font-light leading-[1.5]">
                        <p>{st.steps.length ? (st.intro || st.steps[0]) : (String(it.body || '').split(/(?<=[.!?])\s+/)[0] || '')}</p>
                        <p className="mt-1.5 text-[9px] font-semibold uppercase tracking-[0.18em]" style={{ color: accentColor }}>Map{st.steps.length ? ' & steps' : ''} on its own page →</p>
                      </div>) })()
                      : <p className="mt-1 text-[10px] font-light leading-[1.5]"><T path={['houseGuide', 'items', String(i), 'body'] as any} value={it.body} rows={3} /></p>}
                    {edit && it.photo ? (
                      <button type="button" onClick={() => set(['houseGuide', 'items', String(i), 'photoFull'], !isMapItem(it))} className="mt-1 rounded border border-dashed border-neutral-400 px-1.5 py-0.5 text-[10px]">{isMapItem(it) ? '✓ Full-page map — click for small photo' : 'Small photo — click to make it a full-page map'}</button>
                    ) : null}
                  </div>
                  {((it.photo && !(isMapItem(it) && !edit)) || edit) ? (
                    <div className="flex shrink-0 flex-col items-end">
                      {it.photo ? <img loading="lazy" decoding="async" src={it.photo} alt="" className={((s.houseGuide.items || []).length > 3 ? 'h-24 w-28' : 'h-28 w-40') + ' shrink-0 rounded-sm object-cover ring-1 ring-black/10'} /> : null}
                      {pickBtn(['houseGuide', 'items', String(i), 'photo'], false)}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </Page>
        )}

        {/* MAP PAGES (Jon, 2026-11-06) — a how-to whose picture is a map (parking, the walk to the beach,
            the drive into town) gets a page of its own: the map as large as the sheet allows, never
            cropped, tap to open it full size, with the steps beside it. lib/guide-print isMapItem. */}
        {has('houseGuide', true) && (s.houseGuide?.items || []).map((it: any, i: number) => {
          if (!hgShow.includes(i)) return null
          if (!isMapItem(it) || !howtoShown(it.title, printPrefs(s))) return null
          const src = purl(it.photo)
          if (!src) return null
          const st = splitSteps(it.body)
          return (
            <Page key={'map' + i} num={++pageNo} id={'map-' + i} ghost="map">
              <Kicker>MAP</Kicker>
              <H size="text-[32px]">{String(it.title || 'map').toLowerCase()}</H>
              <div className="mt-5 block overflow-hidden rounded-md ring-1 ring-black/10" style={{ background: '#fff' }}>
                <img src={src} alt={String(it.title || 'Map')} className="block w-full object-contain" style={{ maxHeight: 'min(640px, 80vw)' }} />
              </div>
              {(st.intro || st.steps.length) ? (
                <div className="mt-4 text-[11px] font-light leading-[1.6]">
                  {st.intro ? <p className="font-normal">{st.intro}</p> : null}
                  {st.steps.length ? <ol className={'mt-1.5 list-decimal space-y-1 pl-5 ' + (st.steps.length > 3 ? 'sm:columns-2 sm:gap-x-8' : '')}>{st.steps.map((x, j) => <li key={j} className="break-inside-avoid">{x}</li>)}</ol> : null}
                </div>
              ) : null}
            </Page>
          )
        })}

        {/* PARKING, YOUR UNIT & THE BEACH — its own page (Jon, 2026-11-06: "the FAQ should have them as a
            standalone page … on all guidebooks"). Same questions as the 1-pager and the digital guide. */}
        {(() => {
          const f = guideFaq(gb)
          if (!f.qa.length || omit.includes('faq')) return null
          return (
            <Page num={++pageNo} id="faq" ghost="faq" hideKey="faq">
              <Kicker>GOOD TO KNOW</Kicker>
              <H size="text-[32px]">parking, your unit &amp; the beach</H>
              <div className="mt-5 space-y-3.5">
                {f.qa.map((x, i) => (
                  <div key={i} className="break-inside-avoid border-l-2 pl-3" style={{ borderColor: accentColor }}>
                    <p className="text-[13px] font-semibold" style={{ fontFamily: SERIF }}>{x.q}</p>
                    {x.map
                      ? <p className="mt-0.5 text-[10.5px] font-light leading-[1.55]">{x.steps.steps.length ? (x.steps.intro || x.steps.steps[0]) : String(x.a).split(/(?<=[.!?])\s+/)[0]} <span className="font-semibold" style={{ color: accentColor }}>See the “{String(x.map).toLowerCase()}” map page.</span></p>
                      : x.steps.steps.length
                      ? <div className="mt-0.5 text-[10.5px] font-light leading-[1.55]">{x.steps.intro ? <p>{x.steps.intro}</p> : null}<ol className="mt-0.5 list-decimal pl-4">{x.steps.steps.map((y, j) => <li key={j}>{y}</li>)}</ol></div>
                      : <p className="mt-0.5 text-[10.5px] font-light leading-[1.55] whitespace-pre-line">{x.a}</p>}
                  </div>
                ))}
              </div>
              {f.buildingQr ? (
                <div className="mt-auto flex gap-8 pt-4">
                  <div className="text-center"><img src={f.buildingQr} alt="" className="h-20 w-20" /><p className="mt-1 text-[8px] uppercase tracking-[0.2em]" style={{ color: accentColor }}>Directions</p></div>
                  {f.beachQr ? <div className="text-center"><img src={f.beachQr} alt="" className="h-20 w-20" /><p className="mt-1 text-[8px] uppercase tracking-[0.2em]" style={{ color: accentColor }}>Map to the beach</p></div> : null}
                </div>
              ) : null}
            </Page>
          )
        })()}

        {/* GUIDELINES + CONTACT — combined, lean */}
        <Page num={++pageNo} id="guidelines" ghost="notes">
          <Kicker><L k="guidelines.kicker" def="HOUSE NOTES" /></Kicker>
          <H><T path={['guidelines', 'heading']} value={s.guidelines?.heading} /></H>
          <p className="mt-4 max-w-[56ch] text-[12px] font-light leading-[1.8] opacity-80"><T path={['guidelines', 'intro']} value={s.guidelines?.intro} rows={2} /></p>
          {/* Fill photo. Sits directly under the intro, above the rules, and bleeds to the sheet
              edges so it reads as a deliberate band rather than an inset picture dropped in to plug
              a hole. Takes only the space the rules leave over, and hides itself on a long list.
              The slot is only emitted when there is actually something to put in it — an empty slot
              at the top of the page would push the rules down and turn the leftover into a gap
              instead of the foot margin it is when the slot is absent. */}
          {photoOk(guidelinesPhoto) ? (
            <div className="gb-fillslot">
              <div className="gb-fillphoto">
                <div className="relative -mx-[58px] min-h-0 flex-1 overflow-hidden">
                  <img loading="lazy" decoding="async" src={guidelinesPhoto as string} alt="" onError={() => photoFailed(guidelinesPhoto)} className="h-full w-full object-cover" />
                  {pickBtn(['_photoAssign', 'guidelines'])}
                </div>
              </div>
            </div>
          ) : edit ? (
            <div className="gb-fillslot print:hidden">
              <div className="gb-fillphoto">
                <div className="flex min-h-0 flex-1 items-center justify-center border border-dashed" style={{ borderColor: accentColor + '55' }}>
                  <button onClick={() => openPick(['_photoAssign', 'guidelines'])} className="rounded bg-neutral-100 px-3 py-1.5 text-[11px] font-bold text-neutral-700 ring-1 ring-neutral-300">📷 Add a photo</button>
                </div>
              </div>
            </div>
          ) : null}
          {/* No flex-1 here any more: the leftover space belongs to the fill photo above, which
              only claims it when there is enough of it to be worth showing. */}
          <div className="mt-7 flex flex-col gap-5">
            {(s.guidelines?.items || []).slice(0, 5).map((it: any, i: number) => (
              <div key={i} className="flex flex-col gap-1 border-b pb-3.5 sm:flex-row sm:gap-4" style={{ borderColor: accentColor + '22' }}>
                <p className="w-full shrink-0 text-[10px] font-semibold tracking-[0.24em] uppercase pt-0.5 sm:w-44" style={{ color: accentColor }}><T path={['guidelines', 'items', String(i), 'title'] as any} value={it.title} rows={1} /></p>
                <p className="text-[12px] font-light leading-[1.7]"><T path={['guidelines', 'items', String(i), 'body'] as any} value={it.body} rows={2} /></p>
              </div>
            ))}
          </div>
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3 sm:gap-6">
            <div><p className="text-[9px] tracking-[0.35em]" style={{ color: accentColor }}><L k="contact.csLabel" def="CUSTOMER SERVICE · 24/7" /></p><p className="mt-1.5 text-[14px]" style={{ fontFamily: SERIF }}><Tel v={s.contact?.customerService}><T path={['contact', 'customerService']} value={s.contact?.customerService} rows={1} /></Tel></p><div className="mt-1 text-[9.5px] font-light opacity-70"><L k="contact.emergency" def="Emergencies: dial 911 first, then call us." rows={2} /></div></div>
            <div><p className="text-[9px] tracking-[0.35em]" style={{ color: accentColor }}><T path={['contact', 'gmLabel']} value={edit ? (s.contact?.gmLabel || guideHostLabel(gb)) : guideHostLabel(gb)} rows={1} /></p><p className="mt-1.5 text-[14px]" style={{ fontFamily: SERIF }}><T path={['contact', 'gmName']} value={edit ? (s.contact?.gmName || guideHostName(gb)) : guideHostName(gb)} rows={1} /> · <Tel v={s.contact?.gmPhone}><T path={['contact', 'gmPhone']} value={s.contact?.gmPhone} rows={1} /></Tel></p></div>
            <div><p className="text-[9px] tracking-[0.35em]" style={{ color: accentColor }}><L k="contact.addressLabel" def="ADDRESS" /></p><p className="mt-1.5 text-[11px] font-light leading-snug"><MapLink v={s.guidelines?.address}><T path={['guidelines', 'address']} value={s.guidelines?.address} rows={2} /></MapLink></p></div>
          </div>

        </Page>

        {/* LOCAL — places / eats. Photo cards when imagery exists; big editorial cards when few items. */}
        {localSecs.map((sec: any) => {
          const items = (s[sec.key].items || []).slice(0, 6)
          // A photo that failed to load does not count, so a section whose imagery is all dead
          // falls back to the editorial layout rather than printing a page of empty frames.
          const anyPhoto = items.some((p: any) => photoOk(p.photo))
          const few = items.length <= 3
          return (
            <Page key={sec.key} num={++pageNo} id={sec.key} ghost={sec.key === 'restaurants' ? 'eat' : 'go'} hideKey={sec.key}>
              <Kicker><L k={sec.key + '.tag'} def={sec.tag} /></Kicker>
              <H><L k={sec.key + '.heading'} def={sec.title} /></H>
              {anyPhoto ? (
                <div className={'gb-placegrid mt-8 grid gap-6 ' + (few ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2')}>
                  {items.map((p: any, i: number) => (
                    <div key={i} className={'flex min-h-0 flex-col ' + (!few && items.length % 2 === 1 && i === items.length - 1 ? 'sm:col-span-2' : '')}>
                      <PlaceLink name={p.name} addr={p.address} cls="flex min-h-0 flex-1 flex-col">
                      {/* When a card has no usable photo but its neighbours do, it stays compact
                          instead of reserving photo height, which used to leave a tall empty box. */}
                      {photoOk(p.photo) ? (
                        <div className="gb-placephoto relative overflow-hidden">
                          <img loading="lazy" decoding="async" src={p.photo} alt="" onError={() => photoFailed(p.photo)} className="h-full w-full object-cover" />
                          <div className="absolute inset-0" style={{ background: 'linear-gradient(to top, rgba(10,10,12,0.62), rgba(10,10,12,0.02) 55%)' }} />
                          <span className="absolute right-3 top-3 h-px w-10 bg-white/70" style={{ transform: 'rotate(-24deg)' }} />
                          <p className="absolute bottom-3 left-4 text-[15px] font-medium tracking-wide text-white" style={{ fontFamily: SERIF }}><T path={[sec.key, 'items', String(i), 'name'] as any} value={p.name} rows={1} /></p>
                          {pickBtn([sec.key, 'items', String(i), 'photo'])}
                        </div>
                      ) : (
                        <div className="relative flex items-end border-l-2 py-1.5 pl-4" style={{ borderColor: accentColor + '66' }}>
                          <p className="text-[15px] font-medium tracking-wide" style={{ fontFamily: SERIF }}><T path={[sec.key, 'items', String(i), 'name'] as any} value={p.name} rows={1} /></p>
                          {pickBtn([sec.key, 'items', String(i), 'photo'])}
                        </div>
                      )}
                      {/* The caption block reserves a fixed height (see .gb-placetext) so that a
                          one-line note and a two-line note leave their photos the same amount of
                          room. Without it the photos in a row end at different heights and the
                          grid reads as ragged rather than as a set. */}
                      <div className="gb-placetext">
                        {p.note ? <p className="mt-2 text-[11px] font-light leading-[1.65] opacity-80"><T path={[sec.key, 'items', String(i), 'note'] as any} value={p.note} rows={2} /></p> : null}
                        {(edit || p.address || p.phone) ? <p className="mt-1 text-[10px] font-light tracking-wide opacity-60"><T path={[sec.key, 'items', String(i), 'address'] as any} value={p.address} rows={1} />{p.address && p.phone ? ' · ' : ''}<Tel v={p.phone}><T path={[sec.key, 'items', String(i), 'phone'] as any} value={p.phone} rows={1} /></Tel></p> : null}
                      </div>
                      </PlaceLink>
                    </div>
                  ))}
                </div>
              ) : (
                // Last resort: no imagery anywhere in the section and nothing found to replace it.
                // The entries still share the whole sheet rather than stacking at the top, so the
                // page reads as a spaced list and not as one that ran out halfway down.
                <div className="gb-placegrid mt-9 grid grid-cols-1 gap-y-7 sm:grid-cols-2 sm:gap-x-10">
                  {items.map((p: any, i: number) => (
                    <div key={i} className="border-l-2 pl-5" style={{ borderColor: accentColor + '66' }}>
                      {pickBtn([sec.key, 'items', String(i), 'photo'], false)}
                      <PlaceLink name={p.name} addr={p.address}>
                      <p className="text-[13px] font-medium tracking-wide" style={{ fontFamily: SERIF }}><T path={[sec.key, 'items', String(i), 'name'] as any} value={p.name} rows={1} /></p>
                      {p.note && <p className="mt-1 text-[11px] font-light leading-[1.6] opacity-75"><T path={[sec.key, 'items', String(i), 'note'] as any} value={p.note} rows={2} /></p>}
                      {(edit || p.address || p.phone) ? <p className="mt-1 text-[10px] font-light tracking-wide opacity-60"><T path={[sec.key, 'items', String(i), 'address'] as any} value={p.address} rows={1} />{p.address && p.phone ? ' · ' : ''}<Tel v={p.phone}><T path={[sec.key, 'items', String(i), 'phone'] as any} value={p.phone} rows={1} /></Tel></p> : null}
                      </PlaceLink>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-5 border-t pt-4 text-center" style={{ borderColor: accentColor + '33' }}>
                <div className="text-[12px] leading-[1.7]" style={{ fontFamily: SANS }}>{(() => { const d = "Looking for a local tip? Call our front desk at " + (s.contact?.customerService || '954-526-8998') + " — we are always happy to help."; return edit ? <L k="local.reservations" def={d} rows={2} /> : withTel(lbl('local.reservations', d)) })()}</div>
              </div>
            </Page>
          )
        })}

        {/* ADD-ONS (only if provided) */}
        {has('addons', (s.addons?.items || []).length > 0) && (
          <Page num={++pageNo} id="addons" ghost="more" hideKey="addons">
            <Kicker><L k="addons.kicker" def="AT YOUR SERVICE" /></Kicker>
            <H><L k="addons.heading" def="exclusive add-ons" /></H>
            <p className="mt-4 max-w-[56ch] text-[12px] font-light leading-[1.8] opacity-80"><T path={['addons', 'intro']} value={s.addons?.intro} rows={2} /></p>
            <div className={'gb-vfill mt-8 grid flex-1 ' + ((s.addons.items || []).length <= 4 ? 'grid-cols-1 gap-y-6' : 'grid-cols-1 gap-y-5 sm:grid-cols-2 sm:gap-x-10')}>
              {(s.addons.items).slice(0, 10).map((p: any, i: number) => (
                <div key={i} className="flex items-baseline gap-5 border-b pb-4" style={{ borderColor: accentColor + '22' }}>
                  <span className={((s.addons.items || []).length <= 4 ? 'text-[24px]' : 'text-[13px]') + ' leading-none opacity-30'} style={{ fontFamily: SERIF }}>{String(i + 1).padStart(2, '0')}</span>
                  <p className={((s.addons.items || []).length <= 4 ? 'text-[16px] uppercase tracking-[0.06em] font-medium' : 'text-[12px] font-medium tracking-[0.14em] uppercase')} style={(s.addons.items || []).length <= 4 ? { fontFamily: SERIF } : undefined}><T path={['addons', 'items', String(i), 'name'] as any} value={p.name} rows={1} /></p>
                </div>
              ))}
            </div>
          </Page>
        )}

        {/* CLOSING — checklist + starred review ask + thank you, on paper for readability */}
        <Page num={++pageNo} id="closing" ghost="bye">
          {/* No label here: PhotoBand's read-mode fallback renders the label as a bare kicker,
              which stacked a second '// UNTIL NEXT TIME' directly above this page's own kicker. */}
          <PhotoBand src={pa.closing || null} p={['_photoAssign', 'closing']} />
          <div className="grid flex-1 grid-cols-1 gap-y-6 sm:grid-cols-[1fr_1px_1.1fr] sm:gap-x-8 sm:gap-y-0">
            <div>
              <p className="text-[9px] tracking-[0.5em]" style={{ color: accentColor }}>{'// '}<L k="closing.beforeLabel" def="BEFORE YOU GO" /></p>
              <ul className="mt-5 space-y-2.5 text-[11.5px] font-light leading-[1.65]">
                {(s.beforeYouGo?.items || []).slice(0, 5).map((it: string, i: number) => (
                  <li key={i} className="flex gap-3"><span className="mt-[8px] h-1 w-1 shrink-0 rounded-full" style={{ background: accentColor }} /><T path={['beforeYouGo', 'items', String(i)] as any} value={it} rows={2} /></li>
                ))}
              </ul>
            </div>
            <div className="h-px sm:h-auto" style={{ background: accentColor + '33' }} />
            <div className="flex flex-col items-center justify-center px-2 text-center">
              <p className="text-[13px] tracking-[0.5em]" style={{ color: accentColor }}><L k="closing.stars" def="★ ★ ★ ★ ★" /></p>
              <h3 className="mt-3 text-[26px] uppercase tracking-[0.06em] font-medium" style={{ fontFamily: SERIF }}><L k="closing.reviewHeading" def="loved your stay?" /></h3>
              <p className="mt-3 max-w-[40ch] text-[12px] font-light leading-[1.8]" style={{ fontFamily: SANS }}><T path={['review', 'body']} value={s.review?.body} rows={4} /></p>
              <p className="mt-4 text-[11.5px]" style={{ fontFamily: SANS }}>— <T path={['contact', 'signoff']} value={edit ? (s.contact?.signoff || guideSignoff(gb)) : guideSignoff(gb)} rows={1} />{edit && s.contact?.signoff && String(s.contact.signoff).trim() !== guideSignoff(gb) ? <span className="mt-1 block text-[10px] opacity-70">Guests see: — {guideSignoff(gb)} (this property signs as its owners)</span> : null}</p>
            </div>
          </div>
          <div className="mt-5 flex flex-col items-center border-t pt-5 text-center" style={{ borderColor: accentColor + '33' }}>
            <h2 className="text-[34px] uppercase tracking-[0.06em] font-medium" style={{ fontFamily: SERIF }}><L k="closing.thanksHeading" def="thank you" /></h2>
            <p className="mt-1.5 text-[9px] tracking-[0.5em]" style={{ color: accentColor }}><T path={['thankyou', 'line']} value={s.thankyou?.line} rows={1} /></p>
            <div className="mt-4"><StayLogo small /></div>
          </div>
        </Page>
        <Page num={++pageNo} id="booknext" ghost="stay">
          <div className="flex flex-1 flex-col items-center justify-center text-center">
            <p className="text-[10px] tracking-[0.5em]" style={{ color: accentColor }}>{'// '}<L k="booknext.kicker" def="COME BACK SOON" /></p>
            <h2 className="mt-4 text-[40px] uppercase tracking-[0.06em] font-medium leading-[1.05]" style={{ fontFamily: SERIF }}><L k="booknext.heading" def="book your next stay" /></h2>
            <p className="mt-4 max-w-[42ch] text-[13px] font-light leading-[1.8]" style={{ fontFamily: SERIF }}><L k="booknext.body" def="We would love to host you again. Scan the code to book your next stay directly with us — the best rate, no booking fees." rows={3} /></p>
            <div className="mt-7 rounded-2xl bg-white p-3 shadow-[0_2px_20px_rgba(0,0,0,0.10)]">
              <img src={'https://api.qrserver.com/v1/create-qr-code/?size=340x340&data=' + encodeURIComponent(lbl('booknext.url', 'https://stay-hospitality.com'))} alt="Book your next stay" className="h-40 w-40" />
            </div>
            {/* No coupon code on any guidebook (Jon, 2026-11-06). */}
            {edit && <input value={lbl('booknext.url', 'https://stay-hospitality.com')} onChange={e => set(['_labels', 'booknext.url'], e.target.value)} placeholder="Booking link the QR points to" className="mt-6 w-[60%] bg-white/70 text-neutral-900 border border-dashed border-neutral-400 rounded p-1.5 text-[12px]" />}
          </div>
        </Page>

        {/* ── IN AN EMERGENCY — THE LAST PAGE ─────────────────────────────────────────────────
            Jon, 2026-09-25: "We need a better section for local hospitals, address, emergency
            contact info, non-emergency local contact, and make the page nicer. Need better
            customization features so I can build my own page. Revamp and place as the last page."

            Last, so it is the page a guest lands on when they flip to the back of the book, and
            the one that prints on the back cover. Three cards a person can read at arm's length —
            911, us, the local non-emergency line — then the hospitals with address and phone, then
            whatever the operator wants to add: more numbers (Poison Control is suggested), and a
            free note. Every card is editable; hospitals and numbers can be added and removed.

            The hospitals and the police line are computed in lib/emergency.ts from the listing's
            own coordinates. Rows the operator adds by hand are flagged `custom` and survive a
            recompute (mergeEmergency); rows from the table are refreshed by it. */}
        {(() => {
          const em = s.emergency || {}
          const hosps: any[] = Array.isArray(em.hospitals) ? em.hospitals : []
          const contacts: any[] = (Array.isArray(em.contacts) ? em.contacts : DEFAULT_EMERGENCY_CONTACTS).filter(keepContact)
          const line = accentColor + '33'
          const card = { borderColor: line, background: accentColor + '0c' }
          const setHosps = (next: any[]) => set(['emergency', 'hospitals'], next)
          const setContacts = (next: any[]) => set(['emergency', 'contacts'], next)
          const removeBtn = (onClick: () => void, title: string) => edit ? (
            <button type="button" title={title} onClick={onClick} className="absolute right-2 top-2 z-10 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-bold text-red-700 shadow ring-1 ring-black/10 print:hidden">× remove</button>
          ) : null
          const addBtn = (label: string, onClick: () => void) => edit ? (
            <button type="button" onClick={onClick} className="print:hidden rounded-full border border-dashed px-3 py-1.5 text-[10.5px] font-semibold tracking-[0.12em] uppercase" style={{ borderColor: accentColor, color: accentColor }}>+ {label}</button>
          ) : null
          const label = (children: any) => <p className="text-[9.5px] font-semibold tracking-[0.3em] uppercase" style={{ color: accentColor }}>{children}</p>
          return (
            <Page num={++pageNo} id="emergency" ghost="help">
              <Kicker><L k="em.tag" def="Emergency" /></Kicker>
              <H><L k="em.heading" def="if you need help" /></H>
              <p className="mt-3 max-w-[58ch] text-[12px] font-light leading-[1.8] opacity-80" style={{ fontFamily: SERIF }}>
                <L k="em.intro" def="Keep this page handy. In an emergency, dial 911 first — then call us. We are one call away, day or night." rows={2} />
              </p>

              {/* The three numbers, as cards. 911 is the biggest thing on the page on purpose. */}
              <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border px-4 py-4" style={card}>
                  {label(<L k="em.911Label" def="Emergency" />)}
                  <p className="mt-2 text-[34px] leading-none tracking-tight" style={{ fontFamily: SERIF }}><Tel v="911">911</Tel></p>
                  <p className="mt-2 text-[10.5px] font-light leading-snug opacity-70"><L k="em.911Note" def="Police · Fire · Ambulance" /></p>
                </div>
                <div className="rounded-xl border px-4 py-4" style={card}>
                  {label(<L k="em.usLabel" def={guideBrand(gb) + ' · 24/7'} />)}
                  <p className="mt-2 text-[19px] leading-tight" style={{ fontFamily: SERIF }}><Tel v={s.contact?.customerService}><T path={['contact', 'customerService']} value={s.contact?.customerService} rows={1} /></Tel></p>
                  <p className="mt-2 text-[10.5px] font-light leading-snug opacity-70"><L k="em.usNote" def="Lockouts, leaks, power, anything in the home" rows={2} /></p>
                </div>
                <div className="rounded-xl border px-4 py-4" style={card}>
                  {label(<L k="em.policeLabel" def="Police · non-emergency" />)}
                  <p className="mt-2 text-[19px] leading-tight" style={{ fontFamily: SERIF }}>
                    {em.police || edit ? <Tel v={em.police}><T path={['emergency', 'police']} value={em.police || ''} rows={1} /></Tel> : <span className="opacity-40">—</span>}
                  </p>
                  <p className="mt-2 text-[10.5px] font-light leading-snug opacity-70">
                    {edit ? <T path={['emergency', 'policeLabel']} value={em.policeLabel || ''} rows={1} /> : (em.policeLabel || <L k="em.policeNote" def="Noise, parking, a report that can wait" />)}
                  </p>
                </div>
              </div>

              {/* Hospitals: name, distance, address (opens Maps), phone (dials). */}
              <div className="mt-7 flex items-baseline justify-between gap-3">
                {label(<L k="em.hospitalLabel" def="Hospitals nearby" />)}
                {addBtn('Add hospital', () => setHosps([...hosps, { name: '', address: '', phone: '', note: '', custom: true }]))}
              </div>
              {hosps.length ? (
                <div className={'mt-3 grid grid-cols-1 gap-3 ' + (hosps.length >= 3 ? 'sm:grid-cols-3' : hosps.length === 2 ? 'sm:grid-cols-2' : '')}>
                  {hosps.map((h: any, i: number) => (
                    <div key={i} className="relative rounded-xl border px-4 py-3.5" style={{ borderColor: line }}>
                      {removeBtn(() => setHosps(hosps.filter((_: any, j: number) => j !== i)), 'Remove this hospital from the page')}
                      <p className="text-[14px] leading-snug pr-2" style={{ fontFamily: SERIF }}>
                        <T path={['emergency', 'hospitals', String(i), 'name'] as any} value={h.name} rows={1} />
                      </p>
                      {(Number.isFinite(Number(h.miles)) && h.miles !== '' && h.miles != null) || h.note || edit ? (
                        <p className="mt-1 text-[10px] font-medium tracking-[0.14em] uppercase" style={{ color: accentColor }}>
                          {Number.isFinite(Number(h.miles)) && h.miles !== '' && h.miles != null ? <span>{Number(h.miles) < 1 ? 'under 1 mile' : 'about ' + Number(h.miles) + ' mi'}</span> : null}
                          {Number.isFinite(Number(h.miles)) && h.miles !== '' && h.miles != null && (h.note || edit) ? <span className="opacity-50"> · </span> : null}
                          {(h.note || edit) ? <T path={['emergency', 'hospitals', String(i), 'note'] as any} value={h.note || ''} rows={1} /> : null}
                        </p>
                      ) : null}
                      <p className="mt-2 text-[11.5px] font-light leading-snug">
                        <MapLink v={h.address}><T path={['emergency', 'hospitals', String(i), 'address'] as any} value={h.address} rows={2} /></MapLink>
                      </p>
                      <p className="mt-1.5 text-[12.5px]" style={{ fontFamily: SERIF }}>
                        <Tel v={h.phone}><T path={['emergency', 'hospitals', String(i), 'phone'] as any} value={h.phone} rows={1} /></Tel>
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-[11.5px] font-light opacity-60">{edit ? 'No hospitals yet — add one above.' : ''}</p>
              )}

              {/* More numbers — the operator's own list. Poison Control is suggested by default. */}
              {(contacts.length || edit) ? (
                <div className="mt-7">
                  <div className="flex items-baseline justify-between gap-3">
                    {label(<L k="em.moreLabel" def="More numbers" />)}
                    {addBtn('Add a number', () => setContacts([...contacts, { label: '', value: '', note: '' }]))}
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-x-8 gap-y-2.5 sm:grid-cols-2">
                    {contacts.map((c: any, i: number) => (
                      <div key={i} className="relative flex flex-col gap-0.5 border-b pb-2.5 sm:flex-row sm:items-baseline sm:gap-4" style={{ borderColor: accentColor + '22' }}>
                        {edit ? <button type="button" title="Remove this number" onClick={() => setContacts(contacts.filter((_: any, j: number) => j !== i))} className="absolute -left-6 top-0 text-[12px] font-bold text-red-700 print:hidden">×</button> : null}
                        <p className="min-w-0 text-[10px] font-semibold tracking-[0.2em] uppercase sm:w-36 sm:shrink-0" style={{ color: accentColor }}>
                          <T path={['emergency', 'contacts', String(i), 'label'] as any} value={c.label} rows={1} />
                        </p>
                        <div className="min-w-0 text-[12.5px] leading-snug">
                          <span style={{ fontFamily: SERIF }}><Tel v={c.value}><T path={['emergency', 'contacts', String(i), 'value'] as any} value={c.value} rows={1} /></Tel></span>
                          {(c.note || edit) ? <span className="block text-[10.5px] font-light opacity-70 sm:inline sm:ml-2"><T path={['emergency', 'contacts', String(i), 'note'] as any} value={c.note || ''} rows={1} /></span> : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Good to know — free text: where the AED is, the building's after-hours desk, … */}
              {(em.notes || edit) ? (
                <div className="mt-7 rounded-xl border px-4 py-3.5" style={card}>
                  {label(<L k="em.notesLabel" def="Good to know" />)}
                  <div className="mt-2 text-[12px] font-light leading-[1.75] whitespace-pre-line">
                    <T path={['emergency', 'notes']} value={em.notes || ''} rows={4} />
                  </div>
                  {edit && !em.notes ? <p className="mt-1 text-[10px] opacity-60 print:hidden">Optional. Where the fire extinguisher and AED are, the building's front desk hours, the nearest 24-hour pharmacy — anything a guest should know at 2am.</p> : null}
                </div>
              ) : null}
            </Page>
          )
        })()}
      </div>
    </div>
  )
}

function str2(v: any): string { return typeof v === 'string' ? v : '' }
