// NO DOOR, GATE OR LOCK CODES ON A GUIDEBOOK (Vic + Lucy 12-11). /g/<id> is a permanent public link (pushed into Guesty),
// so every past guest can open it: a code written into any answer or section stays readable forever. Codes go in the
// check-in message only. This masks them on every rendered text field (answers AND sections) and on every save.
// Wi-Fi is left visible on purpose (guests need it; Jon's call), so Wi-Fi/password words do not trigger a mask, and
// fields named for Wi-Fi are skipped. Pure: test lib/__tests__/guidebook-codes.test.mjs.

export const MASK = '••••'
/** Words that make a nearby 4–8 digit number a code. No Wi-Fi/password words (see above). */
const TRIGGER = /(\b(?:door|doors|codes?|c[oó]digos?|clave|pin|pins|lock|locks|lockbox|lock box|key ?box|gate|keypad|key ?card|keyfob|fob|combo|combination|entry|enter|access|alarm|pass ?code|suite|garage)\b[^.;\n]{0,30})/gi
/** Keys whose value is never masked: Wi-Fi details, links and photo lists. */
const SKIP_KEY = /wifi|wi_fi|network|ssid|password|url|href|photo|image|img|^_print$|^omit$/i

/** One string: "1234#" anywhere, and any 4–8 digit run within 30 characters after a trigger word, become ••••. */
export function maskGuideText(s: string): string {
  const t = String(s ?? '')
  if (!t || /^https?:\/\//i.test(t.trim())) return t
  let out = t.replace(/\b\d{4,8}\s*#/g, MASK + '#')
  // Run twice so "codes 1234 and 5678" masks both numbers (the second sits in the first window's tail).
  for (let i = 0; i < 2; i++) out = out.replace(TRIGGER, m => m.replace(/\b\d{4,8}\b/g, MASK))
  return out
}

/** Every string inside answers/sections, masked. Returns the new value and how many strings changed. */
export function maskGuideDeep<T>(v: T, key = ''): { value: T; changed: number } {
  let changed = 0
  const walk = (x: any, k: string): any => {
    if (typeof x === 'string') { if (SKIP_KEY.test(k)) return x; const m = maskGuideText(x); if (m !== x) changed++; return m }
    if (Array.isArray(x)) return x.map(y => walk(y, k))
    if (x && typeof x === 'object') { const o: any = {}; for (const [kk, vv] of Object.entries(x)) o[kk] = SKIP_KEY.test(kk) ? vv : walk(vv, kk); return o }
    return x
  }
  const value = walk(v, key)
  return { value, changed }
}

/** The book as the guest page should render it: answers and sections masked; nothing else touched. */
export function guestSafeBook<T extends { answers?: any; sections?: any }>(gb: T): T {
  if (!gb) return gb
  return { ...gb, ...(gb.answers ? { answers: maskGuideDeep(gb.answers).value } : {}), ...(gb.sections ? { sections: maskGuideDeep(gb.sections).value } : {}) }
}

export const CODES_NOTE = 'Door, gate and lock codes were removed: they go in the check-in message, never the guidebook (the guidebook link is public).'
