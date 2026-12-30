// GUEST SAFETY ON THE TO-DO (GM desk thread 12-30: "This morning's real number 1 was scald-hot water with a family in
// the unit. It was an open Breezeway task with no desk row, so this ranking would have missed it.")
//
// A read model, no new table and no model call. An open Breezeway task shows at the head of Jon's To-do when ALL hold:
//   1. it was reported: the name starts "Guest Reported" (the CCS glitch template), or Breezeway marks it a reported
//      issue, or it is "Field Reported" AND marked urgent or high;
//   2. its name says safety: hot water or scalding, gas, smoke or fire, electrical, a lock or door, a water leak;
//   3. a guest is in the unit today, or lands in it today;
//   4. it is open (created, in progress or paused), filed in the last REPORT_DAYS days, and the mirror saw it lately.
// It leaves the list by itself when the Breezeway task finishes, closes or is deleted: nothing here writes anywhere.
// Routine work that names a lock or a smoke alarm (battery swaps, a lock delivery) is never "reported", so rule 1 keeps
// it out. Pure, so plain node (lib/__tests__/gm-safety-rules.test.mjs) reads the same copy as the server.

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))

export const OPEN_STATUSES = ['created', 'in_progress', 'paused'] as const
/** A report older than this is backlog. Long on purpose: a guest in the unit with an 18-day-old no-hot-water report counts. */
export const REPORT_DAYS = 21
/** The mirror refreshes open tasks every few minutes; a row it has not seen for this long may be gone in Breezeway. */
export const STALE_HOURS = 36
export const SAFETY_MAX = 12

export type SafetyKind = 'Gas' | 'Smoke or fire' | 'Scald risk' | 'Electrical' | 'Hot water' | 'Water leak' | 'Lock or door'
/** Harm first: these can hurt someone in the unit now. The rest are urgent but not injuries. */
export const HARM: SafetyKind[] = ['Gas', 'Smoke or fire', 'Scald risk', 'Electrical']

// The first match names the row. "No cold water" is the scald case (only hot comes out); "no hot water" is not.
const KINDS: [SafetyKind, RegExp][] = [
  ['Gas', /\b(gas|propane)\b/i],
  ['Smoke or fire', /\b(smoke|fire|flames?|burning smell|smell(s|ing)? (of )?burning|carbon monoxide|co (alarm|detector))\b/i],
  ['Scald risk', /\b(scald\w*|too hot|very hot|extremely hot|boiling|burn(ed|t|s)? (him|her|them|their|my|the)|no cold water|not? (have |get )?cold water|only hot water)\b/i],
  ['Electrical', /\b(electric\w*|sparks?|sparking|outlets?|breakers?|power (is )?out|no power|no electricity|shock(ed)?|wiring|exposed wires?|light switch)\b/i],
  ['Hot water', /\b(hot ?water|water heater)\b/i],
  ['Water leak', /\b(leak\w*|flood\w*|overflow\w*|water (is )?(coming|dripping|pouring)|burst pipe|water on the floor)\b/i],
  ['Lock or door', /\b(lock(s|ed)?|unlock\w*|deadbolt|keypad|locked out|lock ?out|door (won.?t|will not|does not|doesn.?t) (open|close|lock)|can.?t (get|go) in)\b/i],
]
// A safety word in these phrases is not a hazard ("washer keeps locking", "low water pressure" is not a leak).
const NOT_HAZARD = /\b(washer|washing machine|dryer|dishwasher)\b[^.]*\block/i

const ORDER = KINDS.map(k => k[0])
/** The more harmful of two kinds (list order: gas first, lock last). */
export function worse(a: SafetyKind | null, b: SafetyKind | null): SafetyKind | null {
  if (!a || !b) return a || b
  return ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b
}

export function safetyKind(name: unknown): SafetyKind | null {
  const t = str(name)
  if (!t.trim()) return null
  for (const [k, re] of KINDS) {
    if (!re.test(t)) continue
    if (k === 'Lock or door' && NOT_HAZARD.test(t)) continue
    return k
  }
  return null
}

/**
 * The guest's own words from the CCS glitch template: only the text after "WHAT THE GUEST SAID", up to the first of
 * "TROUBLESHOOT FIRST", "UNIT HISTORY", "STAY INTEL", "ACCESS:" or "HISTORY:". The header above holds the guest's name and phone, and the tips below mention breakers and valves (false
 * matches), so neither is kept. No markers = ''.
 */
const SAID_ENDS = ['TROUBLESHOOT FIRST', 'UNIT HISTORY', 'STAY INTEL', 'ACCESS:', 'HISTORY:']
export function guestSaid(description: unknown): string {
  const d = str(description)
  const a = d.indexOf('WHAT THE GUEST SAID')
  if (a < 0) return ''
  // It ends at the FIRST next block: the tips, or the unit history and access block (which names the guest and can
  // hold access notes). No end marker at all = nothing kept, rather than the rest of the description.
  const start = a + 'WHAT THE GUEST SAID'.length
  const ends = SAID_ENDS.map(m => d.indexOf(m, start)).filter(i => i >= 0)
  if (!ends.length) return ''
  const b = Math.min(...ends)
  return d.slice(start, b).replace(/[─━—_=\-]{3,}/g, ' ').replace(/[^\S\n]+/g, ' ').replace(/\s*\n\s*/g, ' ').replace(/[\s?]+$/, '').trim().slice(0, 600)
}
/** A task name the template cut short ("…", or "..."), or one that is only the lead-in. */
export const nameCut = (name: unknown) => /(…|\.\.\.)\s*$/.test(str(name).trim()) || cleanName(name) === 'Reported issue'

const GUEST = /^\s*guest\s+reported\b/i
const FIELD = /^\s*field\s+reported\b/i
/** Was this reported (a guest or the field team telling us), rather than planned work? */
export function isReported(t: { name: unknown; reported?: unknown; priority?: unknown }): boolean {
  if (GUEST.test(str(t.name))) return true
  if (t.reported === true || str(t.reported) === 'true') return true
  return FIELD.test(str(t.name)) && /^(urgent|high)$/i.test(str(t.priority))
}

/** The task name without the CCS template's lead-in ("Guest Reported / Glitch - "), first letter up. */
export function cleanName(name: unknown): string {
  let t = str(name).replace(/\s+/g, ' ').trim()
  t = t.replace(/^(guest|field)\s+reported\s*(priority)?\s*(\/\s*glitch)?\s*[-/:–—]*\s*/i, '')
  t = t.replace(/^(team,?\s*)?(the\s+)?guest\s+(has\s+)?reports?(ed)?\s+(that\s+)?/i, '')
  t = t.replace(/[\s…]+$/, '').replace(/\.{3}$/, '')
  if (!t) return 'Reported issue'
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export type BzTask = { id: string; name: string; said?: string; status: string; priority?: string | null; reported?: unknown; created?: string | null; synced_at?: string | null; listing_id?: string | null; home_id?: string | number | null; department?: string | null }
export type Stay = { listing_id: string; check_in: string; check_out: string; status: string }
/** Phone numbers (7+ digits with separators) and email addresses out of a guest's words (Vic: maskSecrets keeps them). */
export function stripContacts(text: unknown): string {
  return str(text)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\+?\(?\d[\d\s().-]{5,}\d/g, m => (m.replace(/\D/g, '').length >= 7 ? '[phone]' : m))
}
/** A short extract: the first sentence, at most 120 characters, cut on a word. Phones and emails are taken out first. */
export function extract(text: unknown, max = 120): string {
  const t = stripContacts(text).replace(/\s+/g, ' ').trim()
  const first = (t.match(/^.+?[.!?](\s|$)/) || [t])[0].trim()
  if (first.length <= max) return first.replace(/[.!?]$/, '')
  const cut = first.slice(0, max)
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 40)).replace(/[,;:\s]+$/, '') + '…'
}

/**
 * The row's title: the cleaned name, unless the template cut it short ("…", or the name is just the start of what the
 * guest said, as Breezeway caps names at about 70 characters). Then a short extract of the guest's own words.
 */
export function titleOf(name: unknown, said: unknown): string {
  const n = cleanName(name), w = str(said).trim() ? cleanName(said) : ''
  if (!w) return n
  const head = (x: string) => x.toLowerCase().replace(/[^a-z0-9 ]/g, '').slice(0, 24)
  if (nameCut(name) || (w.length > n.length && head(w) === head(n))) return extract(w)
  return n
}

export type SafetyRow = {
  key: string                 // 'bz:<task id>'
  taskId: string
  kind: SafetyKind
  title: string               // cleaned task name (the server masks codes in it)
  unit: string
  status: 'created' | 'in_progress' | 'paused'
  urgent: boolean
  guest: 'in_house' | 'arriving'
  leaves: string | null       // YYYY-MM-DD the guest in the unit checks out
  openDays: number
  created: string
  link: string
}

const day = (v: unknown) => str(v).slice(0, 10)
const hoursBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 3600000
const dayDiff = (from: string, to: string) => Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86400000)
export const bzLink = (id: string) => 'https://app.breezeway.io/task/' + encodeURIComponent(id)

/** Breezeway's created_at has no zone; it reads as UTC. */
const asIso = (v: unknown) => { const s = str(v); return /[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s ? s + 'Z' : '' }

/**
 * The safety rows in order: harm kinds first, in that order (gas, smoke or fire, scald risk, electrical), then marked urgent, then a guest
 * in the unit before one checking in, then the oldest report.
 * `live(status)` is lib/stay-status isLiveStay (passed in to keep this file pure). `unitOf` names the unit.
 */
export function safetyRows(input: {
  tasks: BzTask[]
  stays: Stay[]
  today: string               // YYYY-MM-DD, Eastern
  now: string                 // ISO
  live: (status: string) => boolean
  unitOf: (t: BzTask) => string
}): SafetyRow[] {
  const { today, now } = input
  const byUnit = new Map<string, Stay[]>()
  for (const s of input.stays) {
    if (!input.live(s.status)) continue
    const k = str(s.listing_id); if (!k) continue
    const a = byUnit.get(k) || []; a.push(s); byUnit.set(k, a)
  }
  const out: SafetyRow[] = []
  const seen = new Set<string>()
  for (const t of input.tasks) {
    const id = str(t.id).trim()
    if (!/^\d{1,12}$/.test(id) || seen.has(id)) continue
    const status = str(t.status) as SafetyRow['status']
    if (!(OPEN_STATUSES as readonly string[]).includes(status)) continue
    if (!isReported(t)) continue
    // The name and the guest's own words (the template cuts names short); the more harmful kind of the two wins.
    const kind = worse(safetyKind(t.name), safetyKind(t.said))
    if (!kind) continue
    const created = asIso(t.created)
    if (!created || hoursBetween(created, now) > REPORT_DAYS * 24) continue
    if (t.synced_at && hoursBetween(asIso(t.synced_at), now) > STALE_HOURS) continue
    const stays = byUnit.get(str(t.listing_id)) || []
    // Checked in before today = in the unit now; checking in today = lands today (could be in already, after 4 PM).
    const inNow = stays.find(s => day(s.check_in) < today && today < day(s.check_out))
    const lands = inNow ? null : stays.find(s => day(s.check_in) === today && today < day(s.check_out))
    if (!inNow && !lands) continue
    seen.add(id)
    out.push({
      key: 'bz:' + id, taskId: id, kind,
      title: titleOf(t.name, t.said),
      unit: str(input.unitOf(t)).trim() || 'Unit',
      status, urgent: /^urgent$/i.test(str(t.priority)),
      guest: inNow ? 'in_house' : 'arriving',
      leaves: inNow ? day(inNow.check_out) : lands ? day(lands.check_out) : null,
      openDays: Math.max(0, dayDiff(day(created), today)),
      created, link: bzLink(id),
    })
  }
  // Harm kinds in their own order (gas, smoke or fire, scald risk, electrical); the rest share one rank.
  const harm = (r: SafetyRow) => { const i = HARM.indexOf(r.kind); return i < 0 ? HARM.length : i }
  const pri = (r: SafetyRow) => (r.urgent ? 0 : 1)
  out.sort((a, b) => harm(a) - harm(b) || pri(a) - pri(b) || (a.guest === b.guest ? 0 : a.guest === 'in_house' ? -1 : 1) || a.created.localeCompare(b.created))
  return out
}

/** What the page gets: the first SAFETY_MAX rows, how many more there are, and whether the check itself worked. */
export type SafetyFeed = { rows: SafetyRow[]; more: number; problem: null | 'read' | 'stale' }
export function safetyFeed(all: SafetyRow[]): SafetyFeed {
  return { rows: all.slice(0, SAFETY_MAX), more: Math.max(0, all.length - SAFETY_MAX), problem: null }
}
/** The mirror is stale when its newest open-task sync is older than STALE_HOURS (or there is none at all). */
export function mirrorStale(newestSync: unknown, now: string): boolean {
  const s = str(newestSync)
  if (!s) return true
  return hoursBetween(asIso(s), now) > STALE_HOURS
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const short = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? MONTHS[Number(d.slice(5, 7)) - 1] + ' ' + Number(d.slice(8, 10)) : d)

/** The line under the title: "Guest in the unit until Jan 2 · Open 2 days · In progress". */
export function safetyLine(r: SafetyRow, today: string): string {
  const who = r.guest === 'in_house'
    ? (r.leaves && r.leaves > today ? 'Guest in the unit until ' + short(r.leaves) : 'Guest in the unit')
    : 'Guest checks in today'
  const age = r.openDays <= 0 ? 'Reported today' : r.openDays === 1 ? 'Open 1 day' : 'Open ' + r.openDays + ' days'
  const st = r.status === 'in_progress' ? 'In progress' : r.status === 'paused' ? 'Paused' : 'Not started'
  return [who, age, st].join(' · ')
}
