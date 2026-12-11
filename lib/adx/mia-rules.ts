// AD STUDIO — THE MIA REVIEW, THE FREE PART (Jon 12-11: Mia embedded in the studio; plan "Mia inside the studio").
// Every piece gets a review before it can be exported: a list of fixes marked MUST (blocks export) or NICE. This file is
// the deterministic half, run on every change at no cost: the measured audit's failures, the approved claims, the navy
// palette, no prices in a guest piece, the logo, the Julius 88 px floor. The look review (a model reading the rendered
// frames) adds its items on top (lib/adx/mia). Pure: the tests and the browser both run it.
import type { Composition, Layer } from './composition'
import { resolveColor } from './composition'
import type { AuditResult } from './audit'
import { NAVY, WHITE, goldLike, badClaims } from './claims'

export type MiaSeverity = 'must' | 'nice'
export type MiaItem = { key: string; scene?: string; layer?: string; severity: MiaSeverity; issue: string; fix: string; source: 'check' | 'look'; autofix?: unknown[] }
export const JULIUS_MIN_PX = 88

const textOf = (l: Layer): string => l.type === 'text' ? l.runs.map(r => ('t' in r ? r.t : ' ')).join('') : l.type === 'button' ? l.label : ''
const PRICE = /[$€£]\s?\d|\b\d+\s?(usd|dollars|bucks)\b|\b\d{1,3}\s?%\s?off\b|\bper night\b|\/\s?night\b|\bnightly rate|\bdiscount|\bpromo code|\bbest rate|\bfree night/i

/** The audit's own wording for each failing check, as a fix a person can act on. */
const AUDIT_FIX: Record<string, string> = {
  'text-fit': 'Shorten the words, or give the box more room.', 'text-lines': 'Shorten the words.', 'text-small': 'Make the words bigger.',
  'safe-area': 'Move it inside the safe area.', contrast: 'Use a colour with more contrast on that ground.', 'contrast-photo': 'Move the words onto a ground, or pick a calmer part of the photograph.',
  'words-overlap': 'Move one line, or give the headline fewer lines.', 'words-on-frame': 'Move the words clear of the frame line.', 'dead-area': 'Carry the photograph or a panel into the empty band.',
  'end-cta': 'End on the right button or line.', price: 'Take the price out.', phone: 'Take the phone number out.', 'no-logo': 'Put the Stay logo in.',
}

/** The free checks. `audit` is the measured audit the editor already runs on every change. */
export function miaChecks(doc: Composition, audit: AuditResult | null): MiaItem[] {
  const out: MiaItem[] = []
  const add = (x: Omit<MiaItem, 'source' | 'key'> & { key?: string }) => out.push({ source: 'check', key: x.key || [x.scene, x.layer, x.issue].join('|'), ...x })
  // 1. the measured audit: every failure is a must
  for (const i of (audit?.issues || [])) if (i.sev === 'fail') add({ key: 'audit:' + i.code + ':' + (i.scene || '') + ':' + (i.layer || ''), scene: i.scene, layer: i.layer, severity: 'must', issue: i.msg, fix: AUDIT_FIX[i.code] || 'Fix it in the editor.' })
  // 2. claims: what is spoken, written on screen and in the caption
  const lines: { scene?: string; where: string; text: string }[] = []
  for (const l of doc.script.lines) lines.push({ scene: l.scene, where: 'the spoken line', text: l.vo })
  for (const s of doc.scenes) for (const l of s.layers) if (l.type === 'text' || l.type === 'button') lines.push({ scene: s.id, where: 'the words on screen', text: textOf(l) })
  lines.push({ where: 'the caption', text: doc.social.caption })
  for (const x of lines) for (const c of badClaims(x.text)) add({ scene: x.scene, severity: 'must', issue: `“${c}” in ${x.where} is not an approved figure.`, fix: 'Use only 15%, 450+ units or 40+ platforms, or take the number out.' })
  // 3. no prices in a guest piece (the audit checks this too; the chat guard needs it on its own)
  if (doc.rules.noPrices) for (const x of lines) if (PRICE.test(x.text)) { add({ key: 'price', scene: x.scene, severity: 'must', issue: `A guest piece never shows a price or a discount (“${x.text.slice(0, 50)}”).`, fix: 'Take the price out.' }); break }
  // 4. the palette: buttons are navy with white, or white with navy; the house look carries no gold
  const hex = (c: string | undefined) => resolveColor(doc, c, '').toUpperCase()
  const navyLook = doc.concept.look === 'stay-navy'
  for (const s of doc.scenes) for (const l of s.layers) {
    if (l.type === 'button') {
      const f = hex(l.fill), c = hex(l.color)
      if (!((f === NAVY && c === WHITE) || (f === WHITE && c === NAVY))) add({ scene: s.id, layer: l.id, severity: 'must', issue: `The “${l.label}” button is ${f || l.fill} with ${c || l.color} words.`, fix: 'Make it navy with white words, or white with navy words.' })
    }
    if (navyLook) {
      const cols = l.type === 'text' ? [l.color, ...l.runs.map(r => ('color' in r ? r.color : undefined))] : l.type === 'shape' ? [l.color] : l.type === 'fill' ? [(l as any).color] : []
      for (const c of cols) if (c && goldLike(hex(c))) { add({ key: 'gold:' + s.id + ':' + l.id, scene: s.id, layer: l.id, severity: 'must', issue: `Gold (${hex(c)}) in the Stay navy look.`, fix: 'Use navy, sand or white.' }); break }
    }
    // 5. Julius Sans One is a thin face: a headline in it is 88 px or more
    if (l.type === 'text' && l.style === 'display' && l.fit && doc.tokens.type.display?.family === 'Julius Sans One' && l.fit.min < JULIUS_MIN_PX * (doc.canvas.w / 1080))
      add({ scene: s.id, layer: l.id, severity: 'nice', issue: `The headline can shrink to ${l.fit.min}px; Julius Sans One reads thin below ${JULIUS_MIN_PX}px.`, fix: 'Shorten the words so it holds 88 px, or give it another line.' })
  }
  // 6. the logo is ours as it is: never tinted gold
  for (const s of doc.scenes) for (const l of s.layers) if (l.type === 'logo' && l.tint && goldLike(hex(l.tint))) add({ scene: s.id, layer: l.id, severity: 'must', issue: 'The logo is tinted gold.', fix: 'Use the white or the black mark as it is.' })
  return dedupe(out)
}

const dedupe = (xs: MiaItem[]) => { const seen = new Set<string>(); return xs.filter(x => (seen.has(x.key) ? false : (seen.add(x.key), true))) }

/** A model's items, cleaned: known scenes only, two severities, short words. */
export function cleanLookItems(doc: Composition, raw: unknown, clean: (s: unknown, n: number) => string): MiaItem[] {
  const xs = Array.isArray(raw) ? raw.slice(0, 12) : []
  return xs.map((x: any, i: number): MiaItem | null => {
    const scene = doc.scenes.some(s => s.id === x?.scene) ? String(x.scene) : undefined
    const issue = clean(x?.issue, 220), fix = clean(x?.fix, 220)
    if (!issue) return null
    return { key: 'look:' + i + ':' + (scene || ''), scene, severity: x?.severity === 'must' ? 'must' : 'nice', issue, fix: fix || 'See the note.', source: 'look', ...(Array.isArray(x?.autofix) && x.autofix.length ? { autofix: x.autofix.slice(0, 6) } : {}) }
  }).filter((x): x is MiaItem => !!x)
}

export const mustCount = (xs: MiaItem[]) => xs.filter(x => x.severity === 'must').length
/** A fingerprint of what the review looked at: a look review stands only for the piece as it was reviewed. */
export function pieceKey(doc: Composition): string {
  const s = JSON.stringify([doc.canvas.w, doc.canvas.h, doc.tokens, doc.scenes, doc.script.lines, doc.social.caption])
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 }
  return h.toString(36) + ':' + s.length
}
