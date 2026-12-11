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
 * Second layer under cleanText (the shared redactor, passed in as `redact`): any 4 to 8 digits within a few words
 * after a door word (code, código, clave, pin, door, lock, lockbox, gate, keypad, combo), or right before "#",
 * become dots. Overmasks on purpose ("code for 1406 is 4821" hides both); "unit 1406, 3 towels" stays.
 */
export function noCodes(s: string): string {
  let out = String(s || '').replace(/\b(\d{4,8})\s*#/g, '••••#')
  out = out.replace(/(\b(?:door|codes?|c[oó]digos?|clave|pin|lock(?:box)?|gate|keypad|combo|#)[^.;\n]{0,30})/gi, m => m.replace(/\b\d{4,8}\b/g, '••••'))
  return out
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

/** Words after which a number is a code, never a unit, whatever its digits. */
const CODE_BEFORE = /(?:\b(?:codes?|c[oó]digos?|clave|pin|combo|keypad|lockbox|passcode|password)\b\s*(?:is|es|was|:|#|=|-)?\s*(?:is|es)?\s*#?\s*)$/i

/**
 * THE MARKET'S OWN UNIT NUMBERS STAY (Field Run review 2026-12-11, fix 1B). The shared redactor masks any
 * number near "door", "code" or "lock" unless a building name sits in front of it, so "Eden 1101 and 1103
 * shared one door code" went out as "Eden 1101 and [redacted]". A bare number that is one of this market's
 * unit numbers (from the listing nicknames) is set aside before the redactor and put back after, unless it
 * sits right after a code word ("code 1103", "pin: 1103") or right before "#": there it is masked like any
 * other code. Every other code-shaped number is still masked.
 */
export function keepUnitNumbers(s: string, units: Set<string> | null, scrub: (s: string) => string): string {
  const t = String(s || '')
  if (!units || !units.size) return scrub(t)
  const kept: string[] = []
  const token = (i: number) => { let n = i, w = ''; do { w = String.fromCharCode(65 + (n % 26)) + w; n = Math.floor(n / 26) - 1 } while (n >= 0); return '\u2063UNIT' + w + '\u2063' }
  const aside = t.replace(/\b\d{3,5}\b/g, (m: string, at: number) => {
    if (!units.has(m)) return m
    if (CODE_BEFORE.test(t.slice(Math.max(0, at - 30), at))) return m
    if (/^\s*#/.test(t.slice(at + m.length, at + m.length + 3))) return m
    if (/^[\/-]\d/.test(t.slice(at + m.length, at + m.length + 2)) || /\d[\/-]$/.test(t.slice(Math.max(0, at - 2), at))) return m
    kept.push(m); return token(kept.length - 1)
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

const clean = (s: any, max = 280) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
  const scrub = (x: string) => noCodes(redactFn ? String(redactFn(x) ?? '') : x)
  return cutWords(dropRepeats(keepUnitNumbers(t, keepSet, scrub)), max)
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
  const lines: RecapLine[] = open.slice(0, cap).map(x => { const u = x.unit ? clean(x.unit, 40) : ''; return { tone: 'amber' as const, html: (u ? `<b>${esc(u)}</b> — ` : '') + esc(clean(x.text)) } })
  const join = (xs: RecapItem[]) => xs.map(x => (x.unit ? clean(x.unit, 40) + ': ' : '') + clean(x.text, 160)).join(' · ')
  const doneLine = join(items(row.done).slice(0, 6))
  const comingLine = join(items(row.coming).slice(0, 4))
  const note = clean(row.note || '', 200)
  if (!lines.length && !doneLine && !comingLine && !note) return null
  return { lines, extra: Math.max(0, open.length - cap), closedOvernight, doneLine: doneLine ? esc(doneLine) : '', comingLine: comingLine ? esc(comingLine) : '', note: note ? esc(note) : '' }
}

/** The day before an ET date: "2026-12-11" → "2026-12-10". */
export function dayBefore(day: string): string {
  const t = new Date(day + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - 1)
  return t.toISOString().slice(0, 10)
}
