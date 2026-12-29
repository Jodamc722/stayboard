// /ops PIECE 2 (ops desk audit 12-22, brief ops-desk-audit/2026-12-22/piece2-today-needs-vip.md). Pure rules for the
// owner preview's Today: the VIP / big-arrival list, the owner list (stays AND calendar blocks, arriving or already in), and
// Mia's "Multiple issues" -> first item + "and N more". No server imports: tested in lib/__tests__/ops-today.test.mjs.

/** A booking at or above this is a "big arrival" (the auto-inspection rule's value line, Jon 2026-08-22). */
export const BIG_ARRIVAL = 1000

/** "Ana Maria Lopez" -> "Ana L."; one word -> that word; an email, digits or nothing -> "Guest". Never more than this. */
export function guestShort(name: string | null | undefined): string {
  const v = String(name ?? '').trim().replace(/\s+/g, ' ')
  if (!v || /[@\d]/.test(v) || /^n\/?a( n\/?a)?$/i.test(v)) return 'Guest'
  const w = v.split(' ').filter(x => /^[A-Za-z\u00C0-\u024F'.-]+$/.test(x))
  if (!w.length) return 'Guest'
  const f = w[0].slice(0, 20)
  return w.length > 1 ? `${f} ${w[w.length - 1][0].toUpperCase()}.` : f
}

/** Why an arrival is on the list: VIP first (Guesty field/tag or a Guests-tab profile), else a booking of $1k or more. */
export function vipReason(isVip: boolean, value: number): 'VIP' | 'Big booking' | '' {
  if (isVip) return 'VIP'
  return Number.isFinite(value) && value >= BIG_ARRIVAL ? 'Big booking' : ''
}

export type TaskLite = { status: string | null; assignees: number; startedAt: string | null; finishedAt: string | null }
// Same patterns as lib/task-categories (isTaskDone / isTaskRunning / isTaskGone), copied so this file stays pure.
const DONE = /\b(complete|finish|close|approv)/i
const RUNNING = /(^|[^a-z0-9])(progress|started)/i
const GONE = /(^|[^a-z0-9])(delete|cancel|void)/i
const isDone = (t: TaskLite) => !!t.finishedAt || DONE.test(String(t.status || ''))
const isRunning = (t: TaskLite) => !!t.startedAt || RUNNING.test(String(t.status || ''))

export type InspState = 'none' | 'nobody' | 'assigned' | 'in progress' | 'done' | 'passed' | 'misses'
/** The pre-arrival inspection: none on the board, nobody on it, assigned, started, done (no score yet), passed (90%+ and no
 *  misses) or done with misses. A cancelled or deleted task counts as none. */
export function inspStateOf(t: TaskLite | null, result: { pass: number | null; misses: number } | null): InspState {
  if (!t || GONE.test(String(t.status || ''))) return 'none'
  if (isDone(t)) {
    if (!result || result.pass == null) return 'done'
    return result.pass >= 0.9 && !result.misses ? 'passed' : 'misses'
  }
  if (isRunning(t)) return 'in progress'
  return t.assignees ? 'assigned' : 'nobody'
}
export const INSP_WORD: Record<InspState, string> = { none: 'No inspection', nobody: 'Inspection · nobody on it', assigned: 'Inspection assigned', 'in progress': 'Inspecting now', done: 'Inspected', passed: 'Inspection passed', misses: 'Inspected · with misses' }

export type CleanState = 'none' | 'nobody' | 'not started' | 'in progress' | 'done'
export function cleanStateOf(t: TaskLite | null): CleanState {
  if (!t || GONE.test(String(t.status || ''))) return 'none'
  if (isDone(t)) return 'done'
  if (isRunning(t)) return 'in progress'
  return t.assignees ? 'not started' : 'nobody'
}
export const CLEAN_WORD: Record<CleanState, string> = { none: 'No clean on the board', nobody: 'Clean · nobody on it', 'not started': 'Clean not started', 'in progress': 'Cleaning now', done: 'Clean done' }

/** Pick the task that speaks for the arrival: the latest scheduled on or before check-in, a live one over a gone one. */
export function pickFor<T extends { date: string; status: string | null }>(list: T[], checkIn: string): T | null {
  const ok = list.filter(t => t.date <= checkIn).sort((a, b) => Number(GONE.test(String(a.status || ''))) - Number(GONE.test(String(b.status || ''))) || b.date.localeCompare(a.date))
  return ok[0] || null
}

/** Red only for "now" (build rule): a VIP or big arrival TODAY whose clean has nobody, or whose inspection has nobody or is
 *  missing, within 3 hours of the guest. Everything else is navy. */
export function vipAtRisk(day: string, checkIn: string, clean: CleanState, insp: InspState, nowMin: number, arriveMin: number): boolean {
  if (checkIn !== day) return false
  const open = clean === 'nobody' || clean === 'none' || insp === 'nobody' || insp === 'none'
  return open && arriveMin - nowMin <= 180
}

// ---- Owners (piece 2 #3): owner stays (Guesty source 'owner') AND owner blocks on the Guesty calendar, arriving in the
// window or already in the unit on the day. A block and a stay that start the same day on the same unit are one row.
export type OwnerStayIn = { listingId: string; ci: string; co: string; nights: number; owner: boolean }
export type OwnerBlockIn = { listingId: string; from: string; to: string; kind: string }
export type OwnerRow = { listingId: string; from: string; nights: number; kind: 'stay' | 'block'; inHouse: boolean }
const days = (a: string, b: string) => Math.max(1, Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000))
export function ownerRows(stays: OwnerStayIn[], blocks: OwnerBlockIn[], day: string, until: string): OwnerRow[] {
  const out = new Map<string, OwnerRow>()
  for (const s of stays) {
    if (!s.owner || s.ci > until || s.co <= day) continue
    out.set(s.listingId + '|' + s.ci, { listingId: s.listingId, from: s.ci, nights: s.nights || days(s.ci, s.co), kind: 'stay', inHouse: s.ci < day })
  }
  for (const b of blocks) {
    // A block's `to` is its last blocked night, so the owner is in on every night from..to.
    if (b.kind !== 'owner' || b.from > until || b.to < day) continue
    const k = b.listingId + '|' + b.from
    if (out.has(k)) continue
    out.set(k, { listingId: b.listingId, from: b.from, nights: days(b.from, b.to) + (b.from === b.to ? 0 : 1), kind: 'block', inHouse: b.from < day })
  }
  return Array.from(out.values()).sort((a, b) => Number(b.inHouse) - Number(a.inHouse) || a.from.localeCompare(b.from) || a.listingId.localeCompare(b.listingId))
}

// ---- "Multiple issues" (Mia 12-21): a guest task named "... multiple items/issues" shows its first item + "and N more",
// read from the task's own description ("The guest reported towels, sheets, and dish soap."). Nothing found = null.
export const MULTI = /\bmultiple (?:items|issues)\b/i
export function firstItems(description: string | null | undefined): { first: string; more: number } | null {
  const d = String(description ?? '').replace(/\s+/g, ' ')
  const m = d.match(/\b(?:reported|requested|asked for|needs?|is missing|are missing)\b(?: that)?(?: (?:the|some|more|additional|extra|new))*\s+([^.;:!?\n]+)/i)
  if (!m) return null
  let s = m[1].replace(/,? (?:as|because|since|which|so|but|please|we|they)\b.*$/i, '').replace(/ (?:are|is|were|was) (?:missing|broken|not working).*$/i, '').trim()
  const parts = s.split(/\s*,\s*(?:and\s+)?|\s+and\s+/i).map(x => x.replace(/^(?:a|an|the|some|more|additional|extra|new)\s+/i, '').trim()).filter(x => x && x.length <= 40)
  if (!parts.length) return null
  s = parts[0]
  // GUEST DATA GUARD (Vic 591): the description is free text and command-center serves every schedule:view user. No digits
  // (phones, codes), no '@' or links, and no capitalised word after the first (a person's name): else no short name at all.
  if (/[\d@]|http|www\./i.test(s) || s.split(/\s+/).slice(1).some(w => /^[A-Z]/.test(w))) return null
  return { first: s.charAt(0).toUpperCase() + s.slice(1), more: parts.length - 1 }
}
/** "Guest request · Towels and 2 more" (or the name as it was). */
export function multiName(name: string, description: string | null | undefined): string {
  if (!MULTI.test(name)) return name
  const f = firstItems(description)
  if (!f) return name
  const head = /request/i.test(name) ? 'Guest request' : 'Guest issue'
  return `${head} · ${f.first}${f.more ? ` and ${f.more} more` : ''}`
}
