// NO DOOR, GATE OR LOCK CODES ON A GUIDEBOOK (Vic + Lucy 12-11). /g/<id> is a permanent public link (pushed into Guesty),
// so every past guest can open it: a code written into any answer or section stays readable forever. Codes go in the
// check-in message only. This masks them on every rendered text field (answers AND sections) and on every save.
// Wi-Fi is left visible on purpose (guests need it; Jon's call), so Wi-Fi/password words do not trigger a mask, and
// fields named for Wi-Fi are skipped. Pure: test lib/__tests__/guidebook-codes.test.mjs.

export const MASK = '••••'
/** Words that make a following 4–8 digit number a code, within 60 characters (no digits or full stop between). No
 *  Wi-Fi/password words (see above), and no "suite": addresses read "… Suite, Fort Lauderdale, Florida 33312". */
const TRIGGER = /(\b(?:door|doors|codes?|c[oó]digos?|clave|pin|pins|lock|locks|lockbox|lock box|key ?box|gate|keypad|key ?card|keyfob|fob|combo|combination|entry|enter|access|alarm|pass ?code|garage|use|press|dial|punch)\b[^0-9.\n]{0,60})#?\d{4,8}\b[#*]?/gi
/** The words just before a number that make it a unit, room or floor number, not a code. */
const UNIT_BEFORE = /\b(?:units?|apt|apartment|room|rooms|floor|suite)\s*#?\s*$/i
/** A code joined to one already masked: "•••• and 5678", "••••, 5678", "•••• / 5678", "•••• or 5678". */
const LIST_TAIL = /(••••[#*]?\s*(?:,|\/|&|and|or)\s*)#?\d{4,8}\b[#*]?/gi
/** Keys whose value is never masked: Wi-Fi details, links and photo lists. */
const SKIP_KEY = /wifi|wi_fi|network|ssid|password|url|href|photo|image|img|^_print$|^omit$/i

/** One string: "1234#", "#1234" and "1234*" anywhere, any 4–8 digit run after a trigger word, and any code listed
 *  after a masked one, become ••••. Repeats until nothing changes. */
export function maskGuideText(s: string): string {
  const t = String(s ?? '')
  if (!t || /^https?:\/\//i.test(t.trim())) return t
  let out = t, prev = ''
  for (let i = 0; i < 8 && out !== prev; i++) {
    prev = out
    out = out.replace(/(^|[^\w&])#\d{4,8}\b/g, '$1#' + MASK).replace(/\b\d{4,8}\s*#/g, MASK + '#').replace(/\b\d{4,8}\*/g, MASK + '*')
    // A unit number is not a code: "Your keycard opens units 1204 and 1205" stays (Hank + Vic 12-11, Arya).
    out = out.replace(TRIGGER, (m, head: string) => (UNIT_BEFORE.test(head) ? m : head + MASK))
    out = out.replace(LIST_TAIL, (m, head: string) => head + MASK)
  }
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
