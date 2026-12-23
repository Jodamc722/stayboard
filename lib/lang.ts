'use client'
// ONE LANGUAGE PER PERSON, ON EVERY SCREEN (Jon, 2026-12-23: "implement a full translation of everything in lighthouse
// to Spanish for Spanish-speaking team members that want to use it"). A choice, like the theme: saved in
// app_users.prefs.lang for people who sign in, and on the device for the phone links (walks, boards, counts).
// English stays the default and nothing changes for anyone who does not pick Spanish.
//
// Spanish is drawn by components/SpanishLayer (public/i18n/*.json, lib/i18n). Screens that carry their own Spanish read
// this same choice through useLang(), so there is one switch and not one per screen.
import { useEffect, useState } from 'react'

import { asLang, type Lang } from '@/lib/lang-key'

export { asLang, type Lang }
export const LANG_KEY = 'lh:lang'
export const LANG_EVENT = 'lh:lang'
// The keys older screens kept their own choice under. Written with the shared one, so they open in the same language.
const OLD_KEYS = ['lh_lang', 'cc-lang', 'training-lang', 'eve.learn.lang', 'lh.bulletin.lang', 'lh.weekly.lang']

export function readLang(): Lang {
  try { return asLang(localStorage.getItem(LANG_KEY)) || 'en' } catch { return 'en' }
}
/** Put a language on this device and on the screen now. Does not touch the person's saved profile. */
export function applyLang(l: Lang) {
  if (typeof document === 'undefined') return
  const was = readLang()
  try { localStorage.setItem(LANG_KEY, l); OLD_KEYS.forEach(k => localStorage.setItem(k, l)) } catch { /* private window */ }
  document.documentElement.lang = l
  if (was !== l || l === 'es') window.dispatchEvent(new CustomEvent(LANG_EVENT, { detail: l }))
}
/** Pick a language: this device now, and the person's profile when they are signed in. */
export async function chooseLang(l: Lang): Promise<boolean> {
  applyLang(l)
  try { sessionStorage.removeItem('shell:/api/access/prefs') } catch { /* fine */ }
  try {
    const r = await fetch('/api/access/prefs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: l }) })
    const j = await r.json().catch(() => null)
    return !!(j && j.saved)
  } catch { return false }
}
/** For a screen with its own English and Spanish: the shared choice, and a setter that changes it everywhere. */
export function useLang(start: Lang = 'en'): [Lang, (l: Lang) => void] {
  const [lang, set] = useState<Lang>(start)
  useEffect(() => {
    try { const v = asLang(localStorage.getItem(LANG_KEY)); if (v) set(v) } catch { /* keep the start */ }
    const on = (e: Event) => { const v = asLang((e as CustomEvent).detail); if (v) set(v) }
    window.addEventListener(LANG_EVENT, on)
    return () => window.removeEventListener(LANG_EVENT, on)
  }, [])
  return [lang, (l: Lang) => { set(l); void chooseLang(l) }]
}
/** An element's own English, whatever language is on the screen: for code that matches on a heading's words. */
export function englishText(el: Element | null | undefined): string {
  if (!el) return ''
  const f = (window as any).__lhEnglish
  return f ? String(f(el)) : el.textContent || ''
}
/** The Spanish for a label when Spanish is on, else ''. For search boxes, so "horario" finds the Schedule. */
export function spanishOf(label: string): string {
  const f = typeof window === 'undefined' ? null : (window as any).__lhSpanish
  return f ? String(f(label) || '') : ''
}
