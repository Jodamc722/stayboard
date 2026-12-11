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
const clean = (s: any, max = 280) => {
  let t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
  if (redactFn) t = String(redactFn(t) ?? '')
  return noCodes(t).slice(0, max)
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
 * lib/api-v1-text cleanText in the app (not importable from node tests), run before noCodes.
 */
export function recapSection(row: RecapRow | null, status: Record<string, string>, esc: (s: string) => string, cap = 6, redact?: (s: string) => string | null): RecapSection | null {
  if (!row) return null
  redactFn = redact || null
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
