// ENGLISH IN, SPANISH OUT, WITH NO SCREEN CHANGED. The English in the source IS the key. Given the dictionary
// (public/i18n/*.json, "English": "Español"), translate() finds the Spanish for a line the way the screen shows it:
//   1. the whole line, whatever the arrows, dots or capitals around it
//   2. a pattern with values in it: "{0} open tasks" for "3 open tasks"; the values are looked up too
//   3. dates and times: "Wed, Dec 23" -> "mié, 23 dic"
//   4. cut at " · " and between sentences, each piece on its own
// A line it does not know comes back null and stays exactly as it was: names, units and typed text are never guessed.
// Pure (no DOM, no imports but text.mjs), tested in lib/__tests__/i18n-engine.test.mjs.
import { cut, core, fold, hasWords } from './text.mjs'

const MON = { january: 'enero', february: 'febrero', march: 'marzo', april: 'abril', may: 'mayo', june: 'junio', july: 'julio', august: 'agosto', september: 'septiembre', october: 'octubre', november: 'noviembre', december: 'diciembre', jan: 'ene', feb: 'feb', mar: 'mar', apr: 'abr', jun: 'jun', jul: 'jul', aug: 'ago', sep: 'sep', sept: 'sep', oct: 'oct', nov: 'nov', dec: 'dic' }
const DAY = { sunday: 'domingo', monday: 'lunes', tuesday: 'martes', wednesday: 'miércoles', thursday: 'jueves', friday: 'viernes', saturday: 'sábado', sun: 'dom', mon: 'lun', tue: 'mar', tues: 'mar', wed: 'mié', thu: 'jue', thur: 'jue', thurs: 'jue', fri: 'vie', sat: 'sáb' }
const MONRE = Object.keys(MON).sort((a, b) => b.length - a.length).join('|')
const DAYRE = Object.keys(DAY).sort((a, b) => b.length - a.length).join('|')
const DATE_ONLY = new RegExp(`^(?:(?:${MONRE}|${DAYRE})\\b\\.?|\\d{1,4}(?:st|nd|rd|th)?\\b|\\d{1,2}:\\d{2}|(?:am|pm|a\\.m\\.|p\\.m\\.|et|est|edt)(?![a-z])|\\d{1,2}(?::\\d{2})?(?:am|pm|a|p)\\b|at\\b|to\\b|and\\b|through\\b|[\\s,–—→/()\\-·'’])+$`, 'i')
const HAS_NAME = new RegExp(`\\b(?:${MONRE}|${DAYRE})\\b`, 'i')

/** "Wed, Dec 23, 4:05 PM" -> "mié, 23 dic, 4:05 PM"; null when the text is not only a date. */
export function date(s) {
  if (s.length > 60 || !HAS_NAME.test(s) || !DATE_ONLY.test(s)) return null
  if (/^(may|mar|sun|sat|dec|march)$/.test(s)) return null       // a lower-case word on its own is a word, not a date
  let o = s
  // Dec 20 – 26 -> 20 – 26 dic · Dec 23, 2026 -> 23 dic 2026 · December 23 -> 23 de diciembre
  o = o.replace(new RegExp(`\\b(${MONRE})\\.?\\s+(\\d{1,2})(?!\\d)(?:st|nd|rd|th)?(\\s*[–—-]\\s*\\d{1,2}\\b(?!:))?(?:,?\\s+(\\d{4})\\b)?`, 'gi'), (_, m, d, to, y) => {
    const long = m.length > 4 || /^(june|july)$/i.test(m)
    return d + (to || '') + (long ? ' de ' : ' ') + MON[m.toLowerCase()] + (y ? (long ? ' de ' : ' ') + y : '')
  })
  o = o.replace(new RegExp(`\\b(${MONRE})\\b\\.?(?=\\s+(\\d{4})\\b)`, 'gi'), (_, m) => cap(MON[m.toLowerCase()] || m, m))
  o = o.replace(new RegExp(`\\b(${DAYRE})\\b\\.?`, 'gi'), (_, d) => DAY[d.toLowerCase()] || d)
  o = o.replace(/\b[A-Za-z]{3,9}\b/g, w => MON[w.toLowerCase()] || w)
  o = o.replace(/\bat\b/gi, 'a las').replace(/\b(to|through)\b/gi, 'a').replace(/\band\b/gi, 'y')
  return /^[A-Z]/.test(s) && new RegExp(`^(${DAYRE}|${MONRE})\\.?$`, 'i').test(s.trim()) ? cap(o, s) : o
}
const cap = (o, like) => (/^\P{L}*\p{Lu}/u.test(like) ? o.replace(/\p{L}/u, c => c.toUpperCase()) : o)

/** "Eden 2105", "Maria J.", "#4", "$120": a name or a value, safe to leave as it is inside a Spanish line. */
export const nameLike = s => wordsIn(s).every(w => /^\p{Lu}/u.test(w) || /^(de|del|la|van|von|x|h|min|d|km|am|pm|nt|br|ba)$/i.test(w) || w.length < 2)
const esc = s => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
const wordsIn = s => (s.replace(/\{\d+\}/g, ' ').match(/\p{L}[\p{L}'’]*/gu) || [])

/**
 * @param {Record<string, any> | Record<string, any>[]} dicts English -> Spanish; in a list, the first one that has a line wins. A value may be { _: 'Abierto', button: 'Abrir', '/schedule': '…' }:
 *   the word for a tag or for one screen, `_` for everywhere else.
 */
export function makeTranslator(dicts) {
  const exact = new Map(), byWord = new Map(), freq = new Map(), tpl = []
  const inTpl = new Set()
  for (const dict of Array.isArray(dicts) ? dicts : [dicts]) for (const k in dict) {
    if (!/\{\d+\}/.test(k)) { const f = fold(k); if (!exact.has(f)) exact.set(f, { v: dict[k], k }); continue }
    const ws = wordsIn(k).map(w => fold(w))
    if (!ws.length || inTpl.has(fold(k))) continue
    inTpl.add(fold(k))
    const re = new RegExp('^' + fold(k).split(/\{\d+\}/).map(x => esc(x)).join('(.+?)') + '$', 'iu')
    const raw = new RegExp('^' + k.replace(/\s+/g, ' ').split(/\{\d+\}/).map(x => esc(x).replace(/['’‘]/g, "['’‘]").replace(/["“”]/g, '["“”]')).join('(.+?)') + '$', 'iu')
    const t = { re, raw, v: dict[k], k, ws, lit: ws.join('').length, n: ws.length }
    tpl.push(t); for (const w of new Set(ws)) freq.set(w, (freq.get(w) || 0) + 1)
  }
  for (const t of tpl) { let b = t.ws[0]; for (const w of t.ws) if (freq.get(w) < freq.get(b)) b = w; if (!byWord.has(b)) byWord.set(b, []); byWord.get(b).push(t) }
  for (const l of byWord.values()) l.sort((a, b) => b.lit - a.lit)
  const cache = new Map()

  const pick = (v, ctx) => {
    if (typeof v === 'string') return v
    if (!v) return null
    if (ctx) { if (ctx.path) for (const k in v) if (k[0] === '/' && (ctx.path === k || ctx.path.startsWith(k + '/'))) return v[k]; if (ctx.tag && v[ctx.tag]) return v[ctx.tag] }
    return v._ ?? null
  }
  const dress = (out, src, key) => {
    const letters = src.replace(/[^\p{L}]/gu, '')
    if (letters.length > 2 && src === src.toUpperCase() && key !== key.toUpperCase()) return out.toUpperCase()
    const s1 = (src.match(/\p{L}/u) || [''])[0], k1 = (key.replace(/\{\d+\}/g, '').match(/\p{L}/u) || [''])[0]
    if (/^\{/.test(key) || s1 === k1) return out
    return out.replace(/^([¿¡"“(]*)(\p{L})/u, (_, a, c) => a + (s1 === s1.toUpperCase() ? c.toUpperCase() : c.toLowerCase()))
  }
  /** May this value sit in a short pattern: a number, a name, a date or something we can say in Spanish. */
  function fits(h, ctx, depth, n) {
    if (!hasWords(h) || nameLike(h) || date(h)) return true
    if (depth > 2 || (n === 1 && /^\p{Ll}+$/u.test(h.trim()))) return false
    return line(h, ctx, depth + 1) != null
  }
  function one(s, ctx, depth) {
    const { pre, c, post } = core(s)
    if (!hasWords(c)) return null
    const f = fold(c)
    const hit = exact.get(f)
    if (hit) { const v = pick(hit.v, ctx); if (v != null) return pre + dress(v, c, hit.k) + post }
    const d = date(c)
    if (d) return pre + d + post
    let best = null
    const seen = new Set()
    for (const w of wordsIn(c)) {
      const l = byWord.get(fold(w))
      if (!l || seen.has(l)) continue
      seen.add(l)
      for (const t of l) {
        if (best && t.lit <= best.t.lit) break
        if (!t.re.test(f)) continue
        const m = c.replace(/\s+/g, ' ').match(t.raw)
        if (!m) continue
        // One loose word must not claim a whole typed sentence: "{0} open" is not "the door was left open".
        const max = t.n === 1 ? 4 : t.n === 2 ? 7 : 30
        if (m.slice(1).some(h => wordsIn(h).length > max || (t.n < 4 && /[.!?]\s/.test(h)))) continue
        // …nor may it leave the words around it in English: "{0} cleans" is not "2 departure cleans".
        if (t.n < 3 && m.slice(1).some(h => !fits(h, ctx, depth, t.n))) continue
        best = { t }; break
      }
    }
    if (best) {
      const v = pick(best.t.v, ctx)
      if (v != null) {
        const m = c.replace(/\s+/g, ' ').match(best.t.raw)
        if (m) return pre + dress(v.replace(/\{(\d+)\}/g, (_, i) => { const h = m[+i + 1]; return h == null ? '' : (depth < 3 ? line(h, ctx, depth + 1) ?? h : h) }), c, best.t.k) + post
      }
    }
    return null
  }
  function line(s, ctx, depth) {
    const whole = one(s, ctx, depth)
    if (whole != null) return whole
    const parts = cut(s)
    if (parts.length > 1) {
      let any = false
      const o = parts.map(p => { const t = one(p.t, ctx, depth) ?? loose(p.t, ctx, depth); if (t != null) any = true; return (t ?? p.t) + p.s })
      // Sentences: all or nothing past a point, so a typed paragraph never comes out half and half.
      const missed = parts.filter(p => /[.!?]$/.test(p.t) && hasWords(p.t) && one(p.t, ctx, depth) == null).length
      return any && missed * 2 <= parts.length ? o.join('') : null
    }
    return loose(s, ctx, depth)
  }
  /** "Eden 2105 — Checkout", "Checkout: Dec 24", "Cleaning, Miami": short labels around a known one. */
  function loose(s, ctx, depth) {
    if (depth > 2 || s.length > 140) return null
    for (const sep of [/(\s+[—–]\s+|\s+-\s+|\s*→\s*)/, /(:\s+)/, /(\s*\/\s*|\s+\+\s+|,\s+)/]) {
      const p = s.split(sep)
      if (p.length < 3) continue
      let hit = 0, bad = false
      const o = p.map((x, i) => { if (i % 2 || !hasWords(x)) return x; const t = one(x, ctx, depth + 1); if (t != null) { hit++; return t } if (wordsIn(x).length > 5) bad = true; return x })
      if (hit && !bad) return o.join('')
    }
    return null
  }
  /** The Spanish for one line, or null when there is none. Spaces at the ends are kept. */
  return function translate(s, ctx) {
    if (!s || s.length > 1500 || !hasWords(s)) return null
    const key = ctx ? s + '\u0000' + (ctx.tag || '') + '\u0000' + (ctx.path || '') : s
    if (cache.has(key)) return cache.get(key)
    const a = s.match(/^\s*/)[0], b = s.slice(a.length).match(/\s*$/)[0]
    const mid = s.slice(a.length, s.length - b.length)
    const t = line(mid, ctx, 0)
    const out = t == null || t === mid ? null : a + t + b
    if (cache.size > 20000) cache.clear()
    cache.set(key, out)
    return out
  }
}
