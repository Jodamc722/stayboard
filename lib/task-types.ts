// MAINTENANCE TASK TYPES AND DEADLINES (Jon, 2026-12-11 2:25 PM ET: "Yes, all of it" — Gus's task-process audit,
// /mnt/project-files/maintenance/2026-12-11-task-process-audit.md). Every reactive maintenance task is one of four
// types, each with a deadline and a Breezeway priority:
//   safety    lock, door, leak, water, gas, electrical, smoke/CO, mold, AC down with a guest in  same day   urgent
//   guest     "Guest Reported…", or a check-in within 48 h, or a guest in house                  24 h        high
//   repair    everything else reactive (incl. "Field Reported Priority")                        7 days      normal
//   cosmetic  "Unit Review", paint, touch-up, upgrade, shelf, decor                             30 days     low
// Planned work (PM, filters, inspections, deep cleans — PLANNED below, shared with lib/troubleshoot) has no type and
// keeps its own cadence. Pure: the webhook, createBreezewayTask, the trip sweep, /maintenance and the tests all read it.

export type TaskType = 'safety' | 'guest' | 'repair' | 'cosmetic'
export type Priority = 'urgent' | 'high' | 'normal' | 'low'
export const TYPES: TaskType[] = ['safety', 'guest', 'repair', 'cosmetic']
export const TYPE_RANK: Record<TaskType, number> = { safety: 0, guest: 1, repair: 2, cosmetic: 3 }
export const TYPE_LABEL: Record<TaskType, string> = { safety: 'Safety', guest: 'Guest', repair: 'Repair', cosmetic: 'Cosmetic' }
export const TYPE_PRIORITY: Record<TaskType, Priority> = { safety: 'urgent', guest: 'high', repair: 'normal', cosmetic: 'low' }
/** Days to the deadline (0 = the same day). */
export const TYPE_DAYS: Record<TaskType, number> = { safety: 0, guest: 1, repair: 7, cosmetic: 30 }
/** The line stamped on the task's description, once. */
export const TYPE_MARK = 'Type: '

/** Programme and preventive work: no type, its own cadence (was lib/troubleshoot's PLANNED). */
export const PLANNED = /\b(filter (change|replace)|preventa?tive|\bpm\b|inspections?|walk[- ]?through|exterior (clean|walk)|pressure wash|deep[ -]?clean|coil clean|monthly|quarterly|annual|program|checklist|turnover|departure|owner (visit|stay)|install(ation)? of new|punch ?list)\b/i

const SAFETY = /\b(lock(ed)? ?out|locks?|door (won'?t|will not|does ?n[o']t|not) (lock|close|open)|door lock|(entry|front|exterior|main|unit) door|keypad|deadbolt|leak(s|ing)?|flood(ed|ing)?|water (on the floor|everywhere|damage|coming)|burst|overflow(ing)?|no (hot )?water|gas|smell of gas|electric(al)?|sparks?|shock|outlet (is )?(burn|smok|spark)|breaker|power out|no power|smoke (detector|alarm)|co detector|co alarm|carbon monoxide|fire(?! ?(pit|place|stick|wood))|mold|mould)\b/i
const AC = /\b(a\/?c|air ?con(ditioning|ditioner)?|hvac|no (cold )?air|not cooling)\b/i
const AC_DOWN = /\b(not (working|cooling|turning on)|down|broken|out|no (cold )?air|blowing (warm|hot)|won'?t (turn on|cool)|stopped)\b/i
const GUEST = /^\s*(\[[^\]]*\]\s*)*guest[- ]reported/i
/** A guest's complaint named anywhere in the task name (Gus 12-12, Pelican 1: "…bed frame needs fixing the guest
 *  complains…" read as cosmetic). Not "guest room"/"guest bath": only a guest who says, reports or complains. */
const GUEST_SAYS = /\bguests?\b[^.]{0,20}?\b(complain(s|ed|ing)?|complaint|says?|said|report(s|ed)?|mention(s|ed)?|notic(es|ed)|asked|asks|unhappy|upset)\b|\bguest complaint\b/i
const COSMETIC = /\b(unit review|paint(ing)?|touch[- ]?ups?|upgrade|shel(f|ves)|decor(ation)?|art ?work|picture|(?:picture|art|photo|mirror) frame|scuff|caulk(ing)?|cosmetic|wall ?paper|grout)\b/i

export type TaskLike = { name?: unknown; description?: unknown; type_department?: unknown; template_id?: unknown }
export type GuestCtx = { guestInHouse?: boolean; checkInWithin48h?: boolean; /** Eastern YYYY-MM-DD the in-house guest leaves. */ checkOut?: string }

const s = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))
/** Names that say only where the task came from ("Field Reported Priority", "Guest Reported / Glitch"). */
const GENERIC = /^\s*(\[[^\]]*\]\s*)*(field|guest)[- ]reported( priority)?\s*[\/:|-]*\s*(glitch)?\s*$/i
/**
 * The text the type is read from: the NAME. Descriptions carry checklists and templates ("check for leaks …") that
 * would make most tasks look like safety work (the 90-day dry run: 597 "safety" from descriptions, 163 from names),
 * so the description's first 160 characters are read only when the name says nothing but where it came from.
 */
function textOf(t: TaskLike): string {
  const name = s(t.name).replace(/^\s*\[Moved to [^\]]+\]\s*/i, '')
  return GENERIC.test(name) ? name + '\n' + s(t.description).split(/\n\s*(🔧|— Lighthouse|Type: )/)[0].slice(0, 160) : name
}
export function isMaintenanceDept(dept: unknown): boolean {
  const d = typeof dept === 'object' && dept ? ((dept as any).name || (dept as any).code) : dept
  return /maint/i.test(s(d))
}
export const isPlanned = (t: TaskLike) => PLANNED.test(s(t.name).replace(/^\s*\[Moved to [^\]]+\]\s*/i, ''))

/**
 * GUEST REQUESTS IN ANY DEPARTMENT (Gus + Hazel, 2026-12-12; Arya 1705: a supply request at 10:46 PM mid-stay was
 * scheduled for the day after checkout and the stay ended at 3 stars). A request or glitch task on a home with a guest
 * in it is type "guest", whatever its department: due the same day if it came in before 4 PM ET, else 10 AM the next
 * day, and never scheduled after that guest's checkout.
 */
const REQUEST = /\b(guest[- ]?(request(ed|s)?|reported)|requests?|requested|glitch(es)?)\b/i
const nameOf = (t: TaskLike) => s(t.name).replace(/^\s*\[Moved to [^\]]+\]\s*/i, '')
export const isGuestRequest = (t: TaskLike) => !isPlanned(t) && REQUEST.test(nameOf(t))
/** 4 PM ET cut-off: before it, due the same day; from it, due 10 AM the next day. */
export const GUEST_CUTOFF_HOUR = 16
const hourET = (ms: number) => Number(new Date(ms).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false })) % 24
/** The deadline for a guest-in-house request made at `createdAt`, never later than the guest's checkout. */
export function guestDue(createdAt: string | number | Date, checkOut?: string): string {
  const t = typeof createdAt === 'number' ? createdAt : Date.parse(String(createdAt instanceof Date ? createdAt.toISOString() : createdAt))
  const base = Number.isFinite(t) ? t : Date.now()
  const due = hourET(base) < GUEST_CUTOFF_HOUR ? ymd(base) : ymd(base + 86400_000)
  return checkOut && /^\d{4}-\d{2}-\d{2}$/.test(checkOut) && checkOut < due ? checkOut : due
}
/** The deadline for any type: a guest in house uses the request clock; everything else the type's days. */
export function dueFor(type: TaskType, createdAt: string | number | Date, ctx: GuestCtx = {}): string {
  return type === 'guest' && ctx.guestInHouse ? guestDue(createdAt, ctx.checkOut) : dueBy(type, createdAt)
}
/**
 * The date to move a task to when it is scheduled after the in-house guest's checkout (null = leave it). It goes to its
 * deadline, which guestDue already caps at the checkout.
 */
export function scheduleFix(scheduled: unknown, due: string, ctx: GuestCtx = {}): string | null {
  const d = s(scheduled).slice(0, 10)
  if (!ctx.guestInHouse || !ctx.checkOut || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null
  return d > ctx.checkOut ? due : null
}
/** The note stamped when a guest is in house: carries the checkout so the lists can escalate at checkout. */
export const GUEST_UNTIL = 'Guest in house until '
export const guestUntilLine = (checkOut: string) => `${GUEST_UNTIL}${checkOut} (Lighthouse): do not schedule after checkout.`
export function guestUntil(description: unknown): string | null {
  const m = /(^|\n)Guest in house until (\d{4}-\d{2}-\d{2}) \(Lighthouse\)/.exec(s(description))
  return m ? m[2] : null
}

/** The type of a reactive maintenance task, or of a guest request in any department; null otherwise. */
export function typeOf(t: TaskLike, ctx: GuestCtx = {}): TaskType | null {
  if (t.type_department != null && !isMaintenanceDept(t.type_department)) return isGuestRequest(t) && ctx.guestInHouse ? 'guest' : null
  if (isPlanned(t)) return null
  const x = textOf(t)
  const occupied = !!ctx.guestInHouse
  if (SAFETY.test(x)) return 'safety'
  if (AC.test(x) && AC_DOWN.test(x) && occupied) return 'safety'
  if (GUEST.test(s(t.name).replace(/^\s*\[Moved to [^\]]+\]\s*/i, '')) || GUEST_SAYS.test(s(t.name)) || occupied || ctx.checkInWithin48h) return 'guest'
  if (COSMETIC.test(x)) return 'cosmetic'
  return 'repair'
}

const ymd = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
/** The deadline (Eastern date) for a task of this type created at `createdAt`. */
export function dueBy(type: TaskType, createdAt: string | number | Date): string {
  const t = typeof createdAt === 'number' ? createdAt : Date.parse(String(createdAt instanceof Date ? createdAt.toISOString() : createdAt))
  const base = Number.isFinite(t) ? t : Date.now()
  return ymd(base + TYPE_DAYS[type] * 86400_000)
}
/** Past its deadline on `today` (Eastern YYYY-MM-DD)? */
export const isOverdue = (type: TaskType, createdAt: string, today: string) => dueBy(type, createdAt) < today

/**
 * The priority to set: the type's, but only over Breezeway's default ("normal" or empty). A priority a person chose
 * (urgent, high, low) is never changed.
 */
export function priorityFor(type: TaskType, current: unknown): Priority | null {
  const c = s(current).toLowerCase().trim()
  if (c && c !== 'normal') return null
  const want = TYPE_PRIORITY[type]
  return want === (c || 'normal') ? null : want
}

const SHORT = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd, 12)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) }
/** "Type: Repair · due Dec 18". */
export const typeLine = (type: TaskType, due: string) => `${TYPE_MARK}${TYPE_LABEL[type]} · due ${SHORT(due)}`
export const hasTypeLine = (description: unknown) => /(^|\n)Type: (Safety|Guest|Repair|Cosmetic) · due /.test(s(description))
/** The description with the type line appended once. */
export function withTypeLine(description: unknown, type: TaskType, due: string): string {
  const d = s(description)
  if (hasTypeLine(d)) return d
  return (d.trim() ? d.replace(/\s+$/, '') + '\n\n' : '') + typeLine(type, due)
}
/** The type a task was stamped with, if any. */
export function stampedType(description: unknown): TaskType | null {
  const m = /(^|\n)Type: (Safety|Guest|Repair|Cosmetic) · due /.exec(s(description))
  return m ? (m[2].toLowerCase() as TaskType) : null
}

/** How many times Lighthouse moved this task (the trip sweep's "moved this from" stamps; it keeps the last 3). */
export function moveCount(description: unknown, name?: unknown): number {
  const n = (s(description).match(/^— Lighthouse [^:]*: moved this from /gm) || []).length
  return n || (/^\s*\[Moved to /i.test(s(name)) ? 1 : 0)
}
/** The trip sweep stops moving a task on its 2nd move or once it is past its deadline; it is escalated instead. */
export function shouldEscalate(t: TaskLike & { created_at?: unknown }, today: string, ctx: GuestCtx = {}): { escalate: boolean; why: string; type: TaskType | null } {
  const type = stampedType(t.description) || typeOf(t, ctx)
  const moves = moveCount(t.description, t.name)
  const until = guestUntil(t.description)
  if (until && today >= until) return { escalate: true, why: `still open at the guest's checkout (${SHORT(until)})`, type }
  if (moves >= 2) return { escalate: true, why: `moved ${moves} times`, type }
  if (type && t.created_at && isOverdue(type, s(t.created_at), today)) return { escalate: true, why: `past its ${TYPE_LABEL[type].toLowerCase()} deadline (${SHORT(dueBy(type, s(t.created_at)))})`, type }
  return { escalate: false, why: '', type }
}

// ── after the fact: the close-out gate ─────────────────────────────────────────────────────────────
export type CloseOut = { photo: boolean; time: boolean; cost: boolean; ok: boolean; missing: string[] }
const NO_COST = /\bno[- ]?cost\b|\$0\b|no charge|no parts/i
/** A finished reactive task needs a photo, logged time, and a cost line (or a "no cost" note). */
export function closeOutOf(raw: any, totalMinutes?: unknown): CloseOut {
  const r = raw && typeof raw === 'object' ? raw : {}
  const photo = Array.isArray(r.photos) && r.photos.length > 0
  const mins = Number(totalMinutes)
  const time = (Number.isFinite(mins) && mins > 0) || (!!r.total_time && !/^0+(:0+)*$/.test(String(r.total_time)))
  const lines = [...(Array.isArray(r.costs) ? r.costs : []), ...(Array.isArray(r.supplies) ? r.supplies : [])]
  const cost = lines.length > 0 || NO_COST.test(s(r.summary) + ' ' + s(r.description) + ' ' + s(r.reported_issue))
  const missing = [!photo && 'photo', !time && 'time', !cost && 'cost'].filter(Boolean) as string[]
  return { photo, time, cost, ok: !missing.length, missing }
}
