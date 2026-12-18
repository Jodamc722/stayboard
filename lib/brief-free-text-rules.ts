// FREE TEXT IN A SPANISH BRIEF (Bree, 2026-12-18). lib/brief-lang translates the furniture; the free text an agent
// or a rule writes in English (the recap, the reason on an inspection, the "why" on a DECIDE line, a guest issue)
// stayed English in the Spanish Field Run. Those strings are collected while the brief is built, each replaced by a
// token, translated in ONE model call at the end, and put back. Anything that fails stays in English: a half-
// translated brief is still a readable brief (same rule as brief-lang).
//
// Pure, so a test can import it. The model call is in lib/brief-free-text.ts.

const OPEN = '\u27E6', CLOSE = '\u27E7'
const TOKEN_RE = /\u27E6(\d+)\u27E7/g

export type FreeText = { tx: (s: string) => string; list: string[] }

/** In English `tx` is the identity; in Spanish it swaps a string for a token and remembers it (one entry per string). */
export function freeText(lang: 'en' | 'es'): FreeText {
  const list: string[] = []
  const tx = (s: string) => {
    if (lang !== 'es') return s
    const v = String(s ?? '')
    if (!/[a-z]{2}/i.test(v)) return v // nothing to translate (numbers, a unit, empty)
    let i = list.indexOf(v)
    if (i < 0) { i = list.length; list.push(v) }
    return OPEN + i + CLOSE
  }
  return { tx, list }
}

/** Put each token back: the translation when there is one, else the original English. */
export function fillTokens(html: string, list: string[], out: (string | null)[] | null): string {
  return String(html || '').replace(TOKEN_RE, (_m, n) => {
    const i = Number(n)
    const t = out && typeof out[i] === 'string' && out[i]!.trim() ? out[i]! : null
    return t ?? (list[i] ?? '')
  })
}

/** The model's reply → one string per input, or null when it is not a JSON array of the same length. */
export function parseTranslations(text: string, n: number): string[] | null {
  const m = /\[[\s\S]*\]/.exec(String(text || ''))
  if (!m) return null
  try {
    const a = JSON.parse(m[0])
    if (!Array.isArray(a) || a.length !== n) return null
    return a.map(x => (typeof x === 'string' ? x : ''))
  } catch { return null }
}

/** A translation that dropped or invented a tag, or lost a number (a unit, a time), is not used. */
export function sameShape(src: string, out: string): boolean {
  const tags = (s: string) => (s.match(/<\/?[a-z][^>]*>/gi) || []).map(t => t.replace(/\s+/g, ' ')).join('|')
  const nums = (s: string) => (s.replace(/<[^>]*>/g, '').match(/\d+/g) || []).sort().join(',')
  return tags(src) === tags(out) && nums(src) === nums(out)
}

/** Plain text back to escaped HTML (the five characters esc() handles). */
const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const unescText = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&')
const count = (s: string, ch: string) => s.split(ch).length - 1

/**
 * The translation as it may go into the HTML, or null (Vic, PR 487: the output is put in raw and some sources are
 * guest-written). A source with no tag is plain escaped text: the output is decoded and escaped again, so nothing in it
 * can become markup. A source with tags must keep the same tags, the same numbers and the same count of '<', '>' and '&'.
 */
export function safeTranslation(src: string, out: string): string | null {
  const o = String(out ?? '')
  if (!o.trim()) return null
  if (!src.includes('<')) {
    const plain = escText(unescText(o))
    return sameShape(src, plain) ? plain : null
  }
  if (count(o, '<') !== count(src, '<') || count(o, '>') !== count(src, '>') || count(o, '&') !== count(src, '&')) return null
  return sameShape(src, o) ? o : null
}

/** Spanish short days for the brief: "sáb, 19 dic" and "19 dic". */
export function esDay(ymd: string, weekday = true): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || ''))
  if (!m) return String(ymd || '')
  const M = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic']
  const D = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
  const dow = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12)).getUTCDay()
  const d = `${Number(m[3])} ${M[Number(m[2]) - 1]}`
  return weekday ? `${D[dow]}, ${d}` : d
}

export const TRANSLATE_SYSTEM = 'You translate short lines from a morning work brief for a vacation-rental housekeeping and maintenance crew in Miami into simple Latin American Spanish. '
  + 'You get a JSON array of strings. Reply with ONLY a JSON array of the same length, each item the Spanish of the item at the same place. '
  + 'Keep exactly as written: HTML tags, unit and building names, people\'s names, numbers, times, dates and the text inside quotes. '
  + 'Do not add, explain or drop anything.'
