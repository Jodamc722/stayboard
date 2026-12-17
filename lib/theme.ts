// THE THEME (Jon, 2026-10-02): Lighthouse is the new look; Legacy is the app as it was before
// October, kept so anyone can switch back from Settings. Stored per person in app_users.prefs.theme
// and mirrored in localStorage so the first paint is already right (app/layout.tsx).
export type ThemeKey = 'lighthouse' | 'paper' | 'legacy'
export const THEMES: { key: ThemeKey; label: string; blurb: string }[] = [
  { key: 'lighthouse', label: 'Stay', blurb: 'The Stay brand: navy rail, sand ground, Montserrat. December 2026 (Jon approved 12-17).' },
  { key: 'paper', label: 'Paper', blurb: 'Ink on paper, serif titles. The October 2026 look, kept to switch back.' },
  { key: 'legacy', label: 'Legacy', blurb: 'The app as it looked before October: Inter, indigo, grey canvas.' },
]
export const THEME_LS_KEY = 'lh:theme'

export function isThemeKey(v: unknown): v is ThemeKey {
  return v === 'lighthouse' || v === 'paper' || v === 'legacy'
}

/** Apply a theme to the document and remember it on this device. Safe to call during render guards. */
export function applyTheme(t: ThemeKey) {
  if (typeof document === 'undefined') return
  if (t === 'legacy' || t === 'paper') document.documentElement.setAttribute('data-theme', t)
  else document.documentElement.removeAttribute('data-theme')
  try { localStorage.setItem(THEME_LS_KEY, t) } catch { /* private mode */ }
}

export function readDeviceTheme(): ThemeKey {
  try { const v = localStorage.getItem(THEME_LS_KEY); return isThemeKey(v) ? v : 'lighthouse' } catch { return 'lighthouse' }
}
