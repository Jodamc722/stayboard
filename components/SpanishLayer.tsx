'use client'
// SPANISH ON EVERY SCREEN (Jon, 2026-12-23). Mounted once in app/layout.tsx. In English it does nothing and downloads
// nothing. In Spanish it loads the dictionary (public/i18n) and starts the layer (lib/i18n/dom.mjs), which shows the
// Spanish for every known line on every screen. lib/lang.ts holds the choice.
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { LangSwitch } from '@/components/LangSwitch'
import { LANG_EVENT, readLang } from '@/lib/lang'
import { PARTS } from '@/lib/i18n/parts.mjs'

type Layer = { stop: () => void; refresh: () => void }
type Tr = (s: string, ctx?: { tag?: string; path?: string }) => string | null
let layer: Layer | null = null
let current: Tr | null = null
let loading: Promise<void> | null = null

// What owners, guests and vendors open is read in the language it was written in, whoever is looking.
const OUTSIDE = /^\/(book|catalog|delivery|g|guide|job|join|m|new-order|order|owner-orders|parking|permit|portal|r|report|salato\/(share|verify)|share|vendor|verify|tools)(\/|$)/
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
const translate: Tr = (s, ctx) => (current ? current(s, ctx) : null)
const show = () => document.documentElement.removeAttribute('data-es-wait')
const wanted = () => readLang() === 'es' && !OUTSIDE.test(window.location.pathname)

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
    if (!wanted() || layer) return
    layer = startLayer({ translate }) as Layer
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
