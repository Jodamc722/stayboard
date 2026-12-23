// HOW A LINE OF ENGLISH IS CUT INTO PIECES. Shared by the browser layer (engine.mjs) and the check that reads the
// source (scripts/i18n), so both always arrive at the same keys. Pure, no imports.

const SPLIT = /(\s+[·•|]\s+|(?<=[\p{L}\p{N})\]}"”’'%][.!?…]["”’')]?)\s+(?=[\p{Lu}\p{N}“"'(¿¡{$]))/u
const ABBR = /(^|[\s(])(e\.g|i\.e|vs|approx|no|st|ave|dr|mr|mrs|ms|a\.m|p\.m|etc|min|max|est|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.$/i

/** "3 open · Miami. Tap to see." -> [{t:'3 open'},{s:' · '},{t:'Miami.'},{s:' '},{t:'Tap to see.'}] */
export function cut(s) {
  const raw = s.split(SPLIT), out = []
  for (let i = 0; i < raw.length; i += 2) {
    const t = raw[i], sep = raw[i + 1]
    const last = out[out.length - 1]
    if (last && last.glue) { last.t += last.glue + t; last.glue = '' } else out.push({ t, s: '', glue: '' })
    const cur = out[out.length - 1]
    if (sep !== undefined) { if (!/[·•|]/.test(sep) && ABBR.test(cur.t)) cur.glue = sep; else cur.s = sep }
  }
  return out.map(x => ({ t: x.t, s: x.s }))
}

const LEAD = /^[^\p{L}\p{N}{$"“(«¿¡@#*]+/u
const TAIL = /[\s:…,;→↗↘←▾▸▴›»✓✕×+·•—–-]+$/u
/** The words, without the arrows, colons, dots and spaces around them. */
export function core(s) {
  const pre = (s.match(LEAD) || [''])[0]
  let c = s.slice(pre.length)
  let post = (c.match(TAIL) || [''])[0]
  c = c.slice(0, c.length - post.length)
  if (/[^.]\.$/.test(c) && !ABBR.test(c)) { c = c.slice(0, -1); post = '.' + post }
  return { pre, c, post }
}
export const fold = s => s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase()
export const hasWords = s => /\p{L}{2,}/u.test(s.replace(/\{\d+\}/g, ' '))
/** Every key a line needs in the dictionary, holes numbered from 0 inside each piece. */
export function keysFor(line) {
  const out = []
  for (const p of cut(line.replace(/\s+/g, ' ').trim())) {
    const c = core(p.t).c
    if (!c || !hasWords(c)) continue
    let n = 0
    out.push(c.replace(/\{\d+\}/g, () => '{' + (n++) + '}'))
  }
  return out
}
