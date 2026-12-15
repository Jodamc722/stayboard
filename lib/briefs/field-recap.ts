// YESTERDAY, WHAT NEEDS FOLLOW-UP — the supervisor recap inside each market's Field Run (Jon, 2026-12-10: "Should be
// added to the brief email for the market", instead of its own email). Spec:
// /mnt/project-files/supervisor-recaps/field-run-recap-spec.md. The row (field_run_recaps) is written nightly by the
// Supervisor Recap agent; this turns it into lines for the 7 AM brief. Pure, so it is tested
// (lib/__tests__/field-recap.test.mjs): esc and the Breezeway statuses are passed in.
//
// At send time an item whose Breezeway task is now finished or closed drops off (it was done overnight).
// The text is checked again here: no door codes, ever.

export type RecapItem = { text: string; unit?: string; bw_task_id?: string | number; source?: string }
export type RecapRow = { followups?: RecapItem[] | null; done?: RecapItem[] | null; coming?: RecapItem[] | null; note?: string | null }
export type RecapLine = { tone?: 'red' | 'amber' | 'green' | 'none'; html: string; sub?: string }

/**
 * Second layer under cleanText (the shared redactor, passed in as `redact`): any 3 to 8 digits (3 since PR 253) within a few words
 * after a door word (code, código, clave, pin, door, lock, lockbox, gate, keypad, combo, entry, access, wifi, alarm,
 * passcode, password), or right before "#",
 * become dots. Overmasks on purpose ("code for 1406 is 4821" hides both); "unit 1406, 3 towels" stays.
 */
export function noCodes(s: string): string {
  let out = String(s || '').replace(/\b(\d{4,8})\s*#/g, '••••#')
  out = out.replace(/(\b(?:door|codes?|c[oó]digos?|clave|pin|lock(?:box)?|gate|keypad|combo|entry|access|wi-?fi|alarm|passcode|password|#)[^.;\n]{0,30})/gi, m => m.replace(/\b\d{3,8}\b/g, '••••'))
  return out
}
/** A checklist answer whose QUESTION names a code ("Door Code:", "Gate PIN", "Lockbox") is itself the code, even as a
 *  bare number, so the whole answer becomes dots (Vic 12-11). Any other answer goes through noCodes. */
const CODE_QUESTION = /\b(door|gate|lock|lockbox|keypad|pass ?code|codes?|c[oó]digos?|clave|pin|combo|entry|wi-?fi|alarm|password)\b/i
export function maskAnswer(question: string, answer: string): string {
  const a = String(answer || '')
  if (!a.trim()) return a
  if (/^\s*(yes|no|si|sí|true|false|n\/?a|ok|done|working|not working|broken|fixed)\s*\.?\s*$/i.test(a)) return a   // a yes/no keeps its meaning (issue detection)
  return CODE_QUESTION.test(String(question || '')) ? '••••' : noCodes(a)
}
/**
 * CAN AN OWNER SEE THIS REPORT? (Vic 12-15). A Breezeway report_url is a public page that shows every checklist
 * answer, and some live templates ask staff to type the door code. So a released inspection keeps its report link
 * only when its checklist answers were read AND none of them would be masked: no answer under a code question
 * ("Door Code:", "Gate PIN", "clave") and no code-looking number in any answer or note. A plain yes/no stays safe.
 * Unreadable (null) = unsafe: fail closed.
 */
export function reportLinkSafe(rows: any[] | null | undefined): boolean {
  if (!Array.isArray(rows)) return false
  for (const q of rows) {
    const question = (Array.isArray(q?.action) ? q.action.join(' ') : String(q?.action ?? q?.name ?? q?.question ?? '')) + ' ' + String(q?.section_name ?? q?.section ?? '')
    const answer = String(q?.response ?? q?.value ?? q?.answer ?? '').trim()
    if (answer && maskAnswer(question, answer) !== answer) return false
    const note = String(q?.note ?? q?.comment ?? '').trim()
    if (note && noCodes(note) !== note) return false
  }
  return true
}
let redactFn: ((s: string) => string | null) | null = null
let keepSet: Set<string> | null = null

/**
 * Cut at a word boundary (Field Run review 2026-12-11: notes ended "He ask", "stain r", "50 Davi"). Under `max`
 * characters, with "…" when cut. A single word longer than the room is cut hard.
 */
export function cutWords(s: string, max: number): string {
  const t = String(s || '').trim()
  if (t.length <= max) return t
  const room = t.slice(0, Math.max(1, max - 1))
  const sp = room.lastIndexOf(' ')
  const cut = sp >= Math.floor(max * 0.5) ? room.slice(0, sp) : room
  return cut.replace(/[\s,;:·—-]+$/, '') + '…'
}

/** A phrase of 2 to 6 words typed twice in a row is said once ("is inside is inside the unit"). */
export function dropRepeats(s: string): string {
  let out = String(s || '')
  for (let i = 0; i < 3; i++) {
    const next = out.replace(/(^|[^A-Za-z\u00C0-\u00FF0-9])((?:[A-Za-z\u00C0-\u00FF0-9'’]+\s+){1,5}[A-Za-z\u00C0-\u00FF0-9'’]+)\s+\2(?![A-Za-z\u00C0-\u00FF0-9])/gi, '$1$2')
    if (next === out) break
    out = next
  }
  return out
}

/** Words that make a nearby number a code (Security review of PR 253: door, gate, lock, entry, access, wifi, alarm added). */
const CODE_WORD = '(?:codes?|c[oó]digos?|clave|pin|combo|keypad|lockbox|lock|passcode|password|door|gate|entry|access|wi-?fi|alarm)'
/** A code word right before the number ("code 1103", "door: 1103", "the code is now 1103"). */
const CODE_RIGHT_BEFORE = new RegExp('\\b' + CODE_WORD + '\\b[^A-Za-z0-9]{0,4}(?:(?:is|es|was|now|:|#|=|-)\\s*){0,3}#?\\s*$', 'i')
/** A code word anywhere in the 30 characters before the number. */
const CODE_NEAR_BEFORE = new RegExp('\\b' + CODE_WORD + '\\b', 'i')

/**
 * THE MARKET'S OWN UNIT NUMBERS STAY (Field Run review 2026-12-11, fix 1B). The shared redactor masks any
 * number near "door", "code" or "lock" unless a building name sits in front of it, so "Eden 1101 and 1103
 * shared one door code" went out as "Eden 1101 and [redacted]". A bare number that is one of this market's
 * unit numbers (from the listing nicknames) is set aside before the redactor and put back after, unless:
 *  - a code word (code, door, gate, lock, entry, access, wifi, alarm, pin, keypad, lockbox …) is anywhere in
 *    the 30 characters before it ("door 1103", "the code is now 1103", "code for 1406 is 4821"), or
 *  - it sits right before "#".
 * No carve-out for lists (Security, PR 253): a list of codes and a list of units look the same. Write the units
 * before the code words ("17 West 402, 408: door codes failed").
 * Every other code-shaped number is still masked. Security reviewed (PR 253).
 */
export function keepUnitNumbers(s: string, units: Set<string> | null, scrub: (s: string) => string): string {
  const t = String(s || '')
  if (!units || !units.size) return scrub(t)
  const kept: string[] = []
  const token = (i: number) => { let n = i, w = ''; do { w = String.fromCharCode(65 + (n % 26)) + w; n = Math.floor(n / 26) - 1 } while (n >= 0); return '\u2063UNIT' + w + '\u2063' }
  const aside = t.replace(/\b\d{3,5}\b/g, (num: string, at: number) => {
    if (!units.has(num)) return num
    const before = t.slice(Math.max(0, at - 30), at)
    if (CODE_RIGHT_BEFORE.test(before)) return num
    if (CODE_NEAR_BEFORE.test(before)) return num
    if (/^\s*#/.test(t.slice(at + num.length, at + num.length + 3))) return num
    if (/^[\/-]\d/.test(t.slice(at + num.length, at + num.length + 2)) || /\d[\/-]$/.test(t.slice(Math.max(0, at - 2), at))) return num
    kept.push(num); return token(kept.length - 1)
  })
  const scrubbed = scrub(aside)
  return scrubbed.replace(/\u2063UNIT([A-Z]+)\u2063/g, (_m: string, w: string) => { let n = 0; for (const ch of w) n = n * 26 + (ch.charCodeAt(0) - 65) + 1; return kept[n - 1] ?? '••••' })
}

/** This market's unit numbers from its listing nicknames ("17WEST - 402 - 2BR", "Eden 1101 - Suite" → 402, 1101). */
export function unitNumbersOf(nicknames: string[]): Set<string> {
  const out = new Set<string>()
  for (const n of nicknames) for (const m of String(n || '').match(/\b\d{3,5}\b/g) || []) out.add(m)
  return out
}

/**
 * NEVER A MASK IN THE EMAIL (Mia, PR 253): a sentence that still carries a masked value after the redactor is
 * dropped, not printed as "[redacted]". An item with nothing left is counted as "+N more on the board".
 */
export function dropMasked(s: string): string {
  const parts = String(s || '').match(/[^.;!?]+[.;!?]*/g) || []
  return parts.filter(p => !/\[redacted\]|•{2,}/i.test(p)).join('').replace(/\s+/g, ' ').trim()
}
const clean = (s: any, max = 280) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
  const scrub = (x: string) => noCodes(redactFn ? String(redactFn(x) ?? '') : x)
  return cutWords(dropRepeats(dropMasked(keepUnitNumbers(t, keepSet, scrub))), max)
}
const isClosed = (status: string) => /finish|complet|closed|cancel|done/i.test(String(status || ''))
const items = (v: any): RecapItem[] => (Array.isArray(v) ? v : []).filter((x: any) => x && typeof x.text === 'string' && x.text.trim())

/** The Breezeway task ids the row names, to look up before rendering. */
export function recapTaskIds(row: RecapRow | null): string[] {
  if (!row) return []
  const out = new Set<string>()
  for (const x of [...items(row.followups), ...items(row.done), ...items(row.coming)]) if (x.bw_task_id != null && String(x.bw_task_id).trim()) out.add(String(x.bw_task_id).trim())
  return Array.from(out)
}

export type RecapSection = { lines: RecapLine[]; extra: number; closedOvernight: number; doneLine: string; comingLine: string; note: string }
/**
 * The section's content. `status` maps a Breezeway task id to its status now. Follow-ups whose task is now closed
 * drop off; at most `cap` follow-ups show, the rest is a count. Done and Coming up are one line each. `redact` is
 * lib/api-v1-text cleanText in the app (not importable from node tests), run before noCodes. `keepUnits` is the
 * market's unit numbers (unitNumbersOf), kept through both (keepUnitNumbers).
 */
export function recapSection(row: RecapRow | null, status: Record<string, string>, esc: (s: string) => string, cap = 6, redact?: (s: string) => string | null, keepUnits?: Set<string> | null): RecapSection | null {
  if (!row) return null
  redactFn = redact || null
  keepSet = keepUnits || null
  const open: RecapItem[] = []
  let closedOvernight = 0
  for (const x of items(row.followups)) {
    const st = x.bw_task_id != null ? status[String(x.bw_task_id).trim()] : undefined
    if (st && isClosed(st)) { closedOvernight++; continue }
    open.push(x)
  }
  // An item whose text is all masked drops into the "+N more on the board" count.
  const shown = open.map(x => ({ u: x.unit ? clean(x.unit, 40) : '', t: clean(x.text) })).filter(x => x.t)
  const hidden = open.length - shown.length
  const lines: RecapLine[] = shown.slice(0, cap).map(x => ({ tone: 'amber' as const, html: (x.u ? `<b>${esc(x.u)}</b> — ` : '') + esc(x.t) }))
  const join = (xs: RecapItem[]) => xs.map(x => ({ u: x.unit ? clean(x.unit, 40) : '', t: clean(x.text, 160) })).filter(x => x.t).map(x => (x.u ? x.u + ': ' : '') + x.t).join(' · ')
  const doneLine = join(items(row.done).slice(0, 6))
  const comingLine = join(items(row.coming).slice(0, 4))
  const note = clean(row.note || '', 200)
  if (!lines.length && !hidden && !doneLine && !comingLine && !note) return null
  return { lines, extra: Math.max(0, shown.length - cap) + hidden, closedOvernight, doneLine: doneLine ? esc(doneLine) : '', comingLine: comingLine ? esc(comingLine) : '', note: note ? esc(note) : '' }
}

/** The day before an ET date: "2026-12-11" → "2026-12-10". */
export function dayBefore(day: string): string {
  const t = new Date(day + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - 1)
  return t.toISOString().slice(0, 10)
}
