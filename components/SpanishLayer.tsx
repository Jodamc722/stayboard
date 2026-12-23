'use client'
// SPANISH ON EVERY SCREEN (Jon, 2026-12-23). Mounted once in app/layout.tsx. In English it does nothing and downloads
// nothing. In Spanish it loads the dictionary (public/i18n) and starts the layer (lib/i18n/dom.mjs), which shows the
// Spanish for every known line on every screen. lib/lang.ts holds the choice.
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { LangSwitch } from '@/components/LangSwitch'
import { LANG_EVENT, readLang } from '@/lib/lang'
import { PARTS } from '@/lib/i18n/parts.mjs'
import { makeTyped } from '@/lib/i18n/typed.mjs'

type Layer = { stop: () => void; refresh: () => void }
type Tr = (s: string, ctx?: { tag?: string; path?: string }) => string | null
let layer: Layer | null = null
let current: Tr | null = null
let loading: Promise<void> | null = null

// What owners, guests and vendors open is read in the language it was written in, whoever is looking.
const OUTSIDE = /^\/(book|catalog|g|guide|job|join|m|new-order|order|owner-orders|parking|permit|portal|r|report|salato\/(share|verify)|share|vendor|verify|tools)(\/|$)/
const FIRST = 3    // words, core, field: what a phone in a unit needs. The office's words follow a moment later.

async function load(): Promise<void> {
  const { makeTranslator } = await import('@/lib/i18n/engine.mjs')
  // A part that does not load leaves its words in English; it never takes the screen down.
  const get = (p: string) => fetch('/i18n/' + p + '.json').then(r => (r.ok ? r.json() : {})).catch(() => ({}))
  const late = Promise.all(PARTS.slice(FIRST).map(get))
  const first = await Promise.all(PARTS.slice(0, FIRST).map(get))
  if (first.every(p => !Object.keys(p).length)) throw new Error('no dictionary')
  current = makeTranslator(first) as Tr
  void late.then(rest => { current = makeTranslator(first.concat(rest)) as Tr; layer?.refresh() }).catch(() => { /* the first part stands */ })
}
// Notes, comments and messages people typed: asked for once per page load, and only when the setting is on (the first
// answer says so). Without a login there is no answer and they stay as typed.
const typed = makeTyped({
  ask: async (texts: string[]) => {
    const r = await fetch('/api/i18n/text', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texts }) })
    const d = await r.json().catch(() => null)
    return d && d.on ? d.es || null : false
  },
  onReady: () => layer?.refresh(),
})
const translate: Tr = (s, ctx) => (current ? current(s, ctx) ?? typed.get(s) : null)
const show = () => document.documentElement.removeAttribute('data-es-wait')
const wanted = () => readLang() === 'es' && !OUTSIDE.test(window.location.pathname)

// React has to take over the server's HTML before any word on it changes, or it reports a mismatch and draws that part
// again. Parts behind <Suspense> are taken over late: each starts at a "$" comment, and its first element carries
// React's own mark once it is done.
function taken(): boolean {
  const own = (e: Element | null) => !e || Object.keys(e).some(k => k.startsWith('__reactFiber$'))
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT)
  for (let n = walk.nextNode() as Comment | null; n; n = walk.nextNode() as Comment | null) if (/^\$[?!]?$/.test(n.data) && !own(n.nextElementSibling)) return false
  return true
}
async function pageReady() { for (let i = 0; i < 60 && !taken(); i++) await new Promise(r => setTimeout(r, 25)) }

async function sync() {
  if (!wanted()) {
    layer?.stop(); layer = null
    document.documentElement.lang = 'en'
    delete (window as any).__lhSpanish
    show(); return
  }
  try {
    if (!loading) loading = load()
    await loading
    const { startLayer } = await import('@/lib/i18n/dom.mjs')
    await pageReady()
    if (!wanted() || layer) return
    layer = startLayer({ translate, onMiss: (s: string) => typed.miss(s) }) as Layer
    ;(window as any).__lhSpanish = translate
    document.documentElement.lang = 'es'
  } catch { loading = null } finally { show() }
}

// The phone links the field team opens without a login have no menu to hold the switch, so it sits on top of the page.
// Links with their own EN / ES button (walks, project, audit, portal, inspection report, live orders) are not listed.
const PHONE_LINKS = /^\/(login|board|count|lot|field|inv|scheduler|facts|doorcode|onboard|approve|day|delivery)(\/|$)/
export function PhoneLangBar() {
  const path = usePathname() || ''
  if (!PHONE_LINKS.test(path)) return null
  return <div className="flex justify-end px-3 pt-2 pb-1 print:hidden"><LangSwitch /></div>
}

export function SpanishLayer() {
  const path = usePathname()
  useEffect(() => { void sync() }, [path])
  useEffect(() => {
    const on = () => { void sync() }
    // Changed in another tab of the same browser.
    const other = (e: StorageEvent) => { if (e.key === 'lh:lang') void sync() }
    window.addEventListener(LANG_EVENT, on); window.addEventListener('storage', other)
    return () => { window.removeEventListener(LANG_EVENT, on); window.removeEventListener('storage', other) }
  }, [])
  return null
}
