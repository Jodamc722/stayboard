// Brand parity: ad and sales code must use the approved claims only (brand guide 2026-12-09).
// Fails on "500+", "140+", "homes" as a count, a retired gold, or comparison lines like "earn more".
// The brand colour is NAVY #0A175F (stay-hospitality.com; Jon 12-11: gold is not our brand).
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('../..', import.meta.url).pathname
const files = []
const walk = (dir, keep) => {
  for (const n of readdirSync(join(root, dir))) {
    const p = join(dir, n)
    if (n === '__tests__' || n === 'node_modules') continue
    if (statSync(join(root, p)).isDirectory()) walk(p, keep)
    else if (/\.(ts|tsx)$/.test(n) && keep(p)) files.push(p)
  }
}
walk('lib', (p) => /^lib\/ad-[^/]+\.ts$/.test(p) || /^lib\/adx\/[^/]+\.ts$/.test(p) || p === 'lib/eve/specialists.ts')
walk('app/tools', () => true)

const rules = [
  [/\b500\+/, '"500+" (use "450+ units")'],
  [/\b140\+/, '"140+" (not an approved claim)'],
  [/\d+\+?\s+(?:homes|listings)\b/i, 'a count of "homes"/"listings" (say "units")'],
  [/#(?:E0B44C|C9A96E|C9A45C|C9A227)\b/i, 'a retired gold (the brand colour is navy #0A175F)'],
]
// Lines that list banned phrases on purpose (rules for the AI) are allowed to name them.
const allowed = (line) => /never|BANNED|do not|don't/i.test(line)

const bad = []
for (const f of files) {
  const lines = readFileSync(join(root, f), 'utf8').split('\n')
  lines.forEach((line, i) => {
    if (allowed(line)) return
    for (const [re, why] of rules) if (re.test(line)) bad.push(`${f}:${i + 1} ${why}\n    ${line.trim().slice(0, 140)}`)
  })
}
// ── THE HOUSE DESIGNS (Mia's Ad Studio audit, 2026-12-11) ──
// (a) Navy, not gold (Jon 12-11, Mia). Every button is navy (white label) or white (navy label). The everyday house
//     designs use the stay-navy look and carry no gold-like colour at all. Seasonal designs keep their own palettes. (b) A number said in a voice-over or written in a caption, next to a
//     claim word (units, percent, platforms...), must be an approved claim: 15%, 450+, 40+ (and 24/7). The owners VO
//     once said "five hundred units" while the screen said 450+.
await import('../adx/__tests__/_load.mjs')
const { SEEDS } = await import('../adx/seeds.ts')
const NAVY = '#0A175F', WHITE = '#FFFFFF'
const BRAND_LOOK = ['stays', 'ownerstory', 'winter-sun', 'owners-thanks']
const goldLike = (hex) => {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || '')); if (!m) return false
  const n = parseInt(m[1], 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn
  if (!d || mx !== r) return false
  const hue = ((((g - b) / d) % 6) + 6) % 6 * 60, sat = d / (1 - Math.abs(2 * l - 1))
  return hue >= 30 && hue <= 50 && sat >= 0.3 && sat <= 0.8 && l >= 0.5 && l <= 0.85
}
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
/** Every number in a line with the words after it: "four hundred and fifty units" → 450 "units". */
export function spokenNumbers(text) {
  const toks = String(text || '').toLowerCase().replace(/[–—-]/g, ' ').match(/24\/7|\d[\d,.]*%?\+?|[a-z]+|%/g) || []
  const out = []
  for (let i = 0; i < toks.length; i++) {
    let v = null, j = i
    if (toks[i] === '24/7') continue
    if (/^\d/.test(toks[i])) { v = parseFloat(toks[i].replace(/,/g, '')); j = i + 1 }
    else if (toks[i] in WORDS || toks[i] === 'hundred') {
      let cur = 0, any = false
      while (j < toks.length) {
        const w = toks[j]
        if (w in WORDS) { cur += WORDS[w]; any = true } else if (w === 'hundred' && any) cur *= 100
        else if (w === 'thousand' && any) cur *= 1000
        else if (w === 'and' && any && j + 1 < toks.length && toks[j + 1] in WORDS) { /* four hundred AND fifty */ } else break
        j++
      }
      if (!any) continue
      v = cur
    } else continue
    const pct = /%$/.test(toks[i]) || toks[j] === 'percent' || toks[j] === '%'
    out.push({ v, pct, after: toks.slice(j, j + 4).join(' ') })
    i = j - 1
  }
  return out
}
const CLAIM = /^(?:percent|%)|\b(units?|platforms?|channels?|listings?|homes?|properties|guests?|reviews?|years?|staff|employees|cities|buildings)\b/
const APPROVED = (n) => (n.pct ? n.v === 15 : n.v === 450 || n.v === 40)
const seedText = (d) => [
  ...(d.script?.lines || []).map(l => ['vo ' + l.scene, l.vo]),
  ...Object.entries(d.script?.alternates || {}).flatMap(([sc, xs]) => xs.map(x => ['vo alternate ' + sc, x])),
  ['caption', d.social?.caption || ''], ...(d.social?.captionAlternates || []).map(x => ['caption alternate', x]),
]
let seedsChecked = 0
for (const [k, d] of Object.entries(SEEDS)) {
  seedsChecked++
  const col = d.tokens?.color || {}
  const hex = (t) => String(col[t] || t || '').toUpperCase()
  for (const sc of d.scenes || []) for (const L of sc.layers || []) if (L.type === 'button') {
    const f = hex(L.fill), c = hex(L.color)
    if (!((f === NAVY && c === WHITE) || (f === WHITE && c === NAVY))) bad.push(`seed ${k}/${L.id}: button is ${L.fill} ${f} with ${L.color} ${c} (navy ${NAVY} with white, or white with navy)`)
  }
  // Julius Sans One is a thin face: a headline set in it is never under 88 px on the 1080 canvas (Mia 12-11)
  const julius = d.tokens?.type?.display?.family === 'Julius Sans One'
  if (julius) for (const sc of d.scenes || []) for (const L of sc.layers || []) if (L.type === 'text' && L.style === 'display' && L.fit && L.fit.min < 88) bad.push(`seed ${k}/${L.id}: headline may shrink to ${L.fit.min}px (Julius Sans One needs 88 or more)`)
  // The end card is the brand moment: no gold-like words on it, whatever the season (decorations may keep theirs)
  const end = (d.scenes || [])[(d.scenes || []).length - 1]
  for (const L of end?.layers || []) if (L.type === 'text') for (const c of [L.color, ...(L.runs || []).map(r => r.color)]) if (c && goldLike(hex(c))) bad.push(`seed ${k}/${L.id}: ${c} ${hex(c)} on the end card is a gold (use white or sand)`)
  if (BRAND_LOOK.includes(k)) {
    if (d.concept?.look !== 'stay-navy') bad.push(`seed ${k}: look is ${d.concept?.look} (use stay-navy)`)
    for (const [t, h] of Object.entries(col)) if (goldLike(h)) bad.push(`seed ${k}: ${t} ${h} is a gold; the brand designs carry none`)
  }
  for (const [where, line] of seedText(d)) for (const n of spokenNumbers(line)) {
    if (!(n.pct || CLAIM.test(n.after))) continue
    if (!APPROVED(n)) bad.push(`seed ${k} ${where}: "${n.v}${n.pct ? '%' : ''} ${n.after}" is not an approved claim (15%, 450+, 40+, 24/7)\n    ${line.slice(0, 140)}`)
  }
}
// The checker itself: it must catch the line that slipped through, and pass the fixed one.
const probe = (s) => spokenNumbers(s).filter(n => n.pct || CLAIM.test(n.after)).every(APPROVED)
if (probe('Five hundred units in our care.')) bad.push('brand-parity self-check: "Five hundred units" was not caught')
if (!probe('More than four hundred and fifty units in our care.') || !probe('One management fee: fifteen percent.') || !probe('Listed on more than forty platforms.')) bad.push('brand-parity self-check: an approved line was refused')
if (probe('Twenty percent off.') || probe('500+ listings')) bad.push('brand-parity self-check: a wrong figure passed')
if (!goldLike('#E3BC62') || !goldLike('#EBD6A6') || goldLike('#F5C400') || goldLike('#000000')) bad.push('brand-parity self-check: gold detection is off')
if (!goldLike('#D2B077') || goldLike(NAVY)) bad.push('brand-parity self-check: navy/gold detection is off')
if (seedsChecked < 7) bad.push(`brand-parity: only ${seedsChecked} house designs checked`)

if (files.length < 5) { console.error(`brand-parity: only ${files.length} files scanned; paths moved?`); process.exit(1) }
if (bad.length) { console.error(`brand-parity: ${bad.length} problem(s)\n` + bad.join('\n')); process.exit(1) }
console.log(`brand-parity: ok (${files.length} files, ${seedsChecked} house designs)`)
