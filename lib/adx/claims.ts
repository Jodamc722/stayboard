// AD STUDIO — WHAT WE MAY SAY AND WHAT OUR COLOURS ARE (brand guide 2026-12-09; navy, Jon 12-11). Pure, no imports:
// the brand-parity test, the Mia review and the chat guard all read the same rules.

export const NAVY = '#0A175F'
export const WHITE = '#FFFFFF'
/** Is this hex a gold (hue 30–50°, mid saturation, light)? Gold is not the brand colour. */
export function goldLike(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || '')); if (!m) return false
  const n = parseInt(m[1], 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn
  if (!d || mx !== r) return false
  const hue = ((((g - b) / d) % 6) + 6) % 6 * 60, sat = d / (1 - Math.abs(2 * l - 1))
  return hue >= 30 && hue <= 50 && sat >= 0.3 && sat <= 0.8 && l >= 0.5 && l <= 0.85
}

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }
export type Spoken = { v: number; pct: boolean; after: string }
/** Every number in a line with the words after it: "four hundred and fifty units" → 450 "units". "24/7" is skipped. */
export function spokenNumbers(text: string): Spoken[] {
  const toks = String(text || '').toLowerCase().replace(/[–—-]/g, ' ').match(/24\/7|\d[\d,.]*%?\+?|[a-z]+|%/g) || []
  const out: Spoken[] = []
  for (let i = 0; i < toks.length; i++) {
    let v: number | null = null, j = i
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
    out.push({ v: v as number, pct, after: toks.slice(j, j + 4).join(' ') })
    i = j - 1
  }
  return out
}
export const CLAIM = /^(?:percent|%)|\b(units?|platforms?|channels?|listings?|homes?|properties|guests?|reviews?|years?|staff|employees|cities|buildings)\b/
/** The approved figures: 15%, 450+ units, 40+ platforms (24/7 is not a count). */
export const APPROVED = (n: Spoken) => (n.pct ? n.v === 15 : n.v === 450 || n.v === 40)
/** The claims in a line that are not approved, as "500 units". */
export function badClaims(line: string): string[] {
  return spokenNumbers(line).filter(n => (n.pct || CLAIM.test(n.after)) && !APPROVED(n)).map(n => `${n.v}${n.pct ? '%' : ''} ${n.after}`.trim())
}
