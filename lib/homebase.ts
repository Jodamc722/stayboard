// lib/homebase.ts
// Homebase public API client for the Morning Ops Brief.
//
// Setup (Vercel → Settings → Environment Variables):
//   HOMEBASE_API_KEY        - from Homebase Settings → API (never commit this)
//   HOMEBASE_LOCATION_UUID  - optional; if unset we resolve the first location
//
// The public API lives under app.joinhomebase.com/api/public and expects:
//   Authorization: Bearer <key>
//   Accept: application/vnd.homebase-v1+json
// Field names in responses vary slightly between accounts, so every accessor
// below is tolerant — it probes multiple key spellings and degrades to null
// rather than throwing.

import { fetchWithTimeout } from './fetch-timeout'
import { getSetting } from './app-settings'
import { hbSlot, backoffMs } from './homebase-gate'

// THE GARDEN HOTEL'S LOCATIONS ARE NOT STAY'S (2026-09-29). When the hotel is a location inside
// Stay's Homebase account (no GARDEN_HOMEBASE_API_KEY), the locations picked for it in Garden →
// Users & admin → Settings → Homebase are left out here, so hotel punches never reach VR labor,
// cost per clean or the briefs. Nothing is excluded until someone picks them.
let _gx: { at: number; ids: string[] } | null = null
async function gardenExcluded(): Promise<string[]> {
  if (process.env.GARDEN_HOMEBASE_API_KEY) return []
  if (_gx && Date.now() - _gx.at < 5 * 60 * 1000) return _gx.ids
  const s = await getSetting<any>('garden_homebase', null).catch(() => null)
  const ids = Array.isArray(s?.locationUuids) ? s.locationUuids.map(String) : []
  _gx = { at: Date.now(), ids }
  return ids
}

const BASE = process.env.HOMEBASE_BASE_URL || 'https://app.joinhomebase.com/api/public'

type Json = any

async function hb(path: string): Promise<Json> {
  const key = process.env.HOMEBASE_API_KEY || process.env['Homebase_Secret_id']
  if (!key) throw new Error('HOMEBASE_API_KEY is not set')
  // 20s; a timed-out read is retried once, then thrown (lib/fetch-timeout).
  const once = () => hbSlot(() => fetchWithTimeout(`${BASE}${path}`, {
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/vnd.homebase-v1+json',
    },
    cache: 'no-store',
  }, { label: `Homebase ${path.split('?')[0]}` }))
  // Two parallel calls at most (lib/homebase-gate), and a 429 backs off and tries again up to twice.
  let r = await once()
  for (let i = 0; r.status === 429 && i < 2; i++) { await new Promise(res => setTimeout(res, backoffMs(i, r.headers.get('retry-after')))); r = await once() }
  if (!r.ok) {
    const body = await r.text().catch(() => '')
    throw new Error(`Homebase ${r.status} on ${path}: ${body.slice(0, 200)}`)
  }
  return r.json()
}

function arr(d: Json): Json[] {
  if (Array.isArray(d)) return d
  for (const k of ['data', 'shifts', 'employees', 'locations', 'results', 'timecards'])
    if (Array.isArray(d?.[k])) return d[k]
  return []
}

const pick = (o: Json, ...keys: string[]) => {
  for (const k of keys) if (o?.[k] != null && o[k] !== '') return o[k]
  return null
}

export async function getLocationUuid(): Promise<string> {
  const fixed = process.env.HOMEBASE_LOCATION_UUID
  if (fixed) return fixed
  const ex = await gardenExcluded()
  const locs = arr(await hb('/locations')).filter((l: Json) => !ex.includes(String(pick(l, 'uuid', 'id', 'location_uuid'))))
  const uuid = pick(locs[0] || {}, 'uuid', 'id', 'location_uuid')
  if (!uuid) throw new Error('No Homebase locations visible to this API key')
  return String(uuid)
}

// Employee names for the location - used to tell in-house staff from outside vendors
// (billing crew split) and anywhere else we need the roster.
export async function getEmployeeNames(): Promise<string[]> {
  const loc = await getLocationUuid()
  const raw = arr(await hb('/locations/' + loc + '/employees'))
  const out: string[] = []
  for (const e of raw) {
    const first = pick(e, 'first_name', 'firstName')
    const last = pick(e, 'last_name', 'lastName')
    const n = (String(first || '') + ' ' + String(last || '')).trim()
    if (n) out.push(n)
  }
  return out
}

// FULL employee record — the roster spine (Jon 2026-08-08: "pull the employee, rate and agency
// from Homebase"). getEmployeeNames above throws away everything but the name, which meant the
// Staffing table could only ever show people who had punched recently. This returns everyone
// Homebase knows, with the wage that lives on the employee record rather than on a timecard.
//
// `extra` is the important part. Homebase has no standard "agency" field, and field names differ
// between accounts, so instead of guessing we carry every unrecognised scalar Homebase returned.
// If the agency is written into a custom field, a group, or a job title, it shows up in here and
// can be matched — see agencyFromText in lib/staffing.ts.
export type Employee = {
  id: string | null
  name: string
  email: string | null
  role: string | null          // job title / position
  department: string | null
  wageRate: number | null      // $/hr on the employee record (not a punch)
  phone?: string | null
  hiredOn?: string | null      // YYYY-MM-DD when Homebase carries a hire date
  active: boolean
  extra: Record<string, string>
}

const KNOWN_EMPLOYEE_KEYS = new Set([
  'id', 'uuid', 'employee_id', 'user_id', 'first_name', 'firstName', 'last_name', 'lastName',
  'name', 'full_name', 'display_name', 'email', 'email_address', 'phone', 'phone_number',
  'role', 'position', 'job_title', 'title', 'department', 'dept', 'wage_rate', 'default_wage_rate',
  'hourly_rate', 'wage', 'rate', 'active', 'archived', 'deleted', 'status', 'employment_status',
  'created_at', 'updated_at', 'hired_at', 'hire_date', 'avatar', 'avatar_url', 'photo_url',
  'location_uuid', 'location_id', 'pin', 'level', 'permission_level',
])

// EVERY location, not just the first (Jon 2026-08-08: "make sure you pull all employees, Aljenador
// is someone I don't see"). getLocationUuid returns locations[0], so on a multi-location Homebase
// account every employee at the other locations was invisible. Falls back to the single fixed
// location when HOMEBASE_LOCATION_UUID pins one.
// Locations change about never; every roster, shift and timecard call used to start with this
// round trip. Memoised for ten minutes per instance.
let _locs: { at: number; ids: string[] } | null = null
export async function getLocationUuids(): Promise<string[]> {
  const fixed = process.env.HOMEBASE_LOCATION_UUID
  if (fixed) return [fixed]
  if (_locs && Date.now() - _locs.at < 10 * 60 * 1000) return _locs.ids
  const locs = arr(await hb('/locations'))
  const ex = await gardenExcluded()
  const out: string[] = []
  for (const l of locs) {
    const u = pick(l, 'uuid', 'id', 'location_uuid')
    if (u && !ex.includes(String(u))) out.push(String(u))
  }
  if (!out.length) throw new Error('No Homebase locations visible to this API key')
  _locs = { at: Date.now(), ids: out }
  return out
}

// Walk a paginated Homebase collection. The public API returns a bare array and caps the page at
// 100ish; without this we silently saw only the first page of a long roster.
async function hbPaged(path: string, cap = 20): Promise<Json[]> {
  const join = path.includes('?') ? '&' : '?'
  const out: Json[] = []
  for (let page = 1; page <= cap; page++) {
    const batch = arr(await hb(`${path}${join}page=${page}&per_page=100`))
    out.push(...batch)
    if (batch.length < 100) break
  }
  return out
}

export async function getEmployees(): Promise<Employee[]> {
  const locs = await getLocationUuids()
  const raw: Json[] = []
  const seenId = new Set<string>()
  for (const loc of locs) {
    // One bad location must not blank the whole roster.
    let batch: Json[] = []
    // Ask for archived people too — some accounts hide anyone not currently active, which is how
    // a real person goes missing from this list. If the account rejects the flag, retry plain.
    try { batch = await hbPaged('/locations/' + loc + '/employees?with_archived=true') }
    catch {
      try { batch = await hbPaged('/locations/' + loc + '/employees') } catch { continue }
    }
    for (const e of batch) {
      // The same person can be staffed at two locations; keep one row.
      const id = String(pick(e, 'uuid', 'id', 'employee_id') ?? '')
      if (id && seenId.has(id)) continue
      if (id) seenId.add(id)
      raw.push(e)
    }
  }
  const out: Employee[] = []
  for (const e of raw) {
    const name = (
      String(pick(e, 'name', 'full_name', 'display_name') || '') ||
      [pick(e, 'first_name', 'firstName'), pick(e, 'last_name', 'lastName')].filter(Boolean).join(' ')
    ).trim()
    if (!name) continue

    // Wage can sit flat on the record, or inside a per-role array (Homebase lets one person hold
    // several roles at different rates). Take the highest — under-quoting a rate is the costlier
    // error on an invoice than over-quoting one, and it is visible either way.
    let wageRate = num(pick(e, 'wage_rate', 'default_wage_rate', 'hourly_rate', 'wage', 'rate'))
    let role = pick(e, 'role', 'position', 'job_title', 'title')
    for (const k of ['roles', 'job_roles', 'wages', 'positions']) {
      for (const r of (Array.isArray(e?.[k]) ? e[k] : [])) {
        const w = num(pick(r, 'wage_rate', 'wage', 'rate', 'hourly_rate'))
        if (w != null && (wageRate == null || w > wageRate)) { wageRate = w; role = pick(r, 'name', 'role', 'title') || role }
        else if (!role) role = pick(r, 'name', 'role', 'title')
      }
    }

    // Anything Homebase sent that we do not model — this is where an account-specific agency
    // tag will be, if there is one. Scalars only; nested objects are not worth guessing at.
    const extra: Record<string, string> = {}
    for (const k of Object.keys(e || {})) {
      if (KNOWN_EMPLOYEE_KEYS.has(k)) continue
      const v = e[k]
      if (v == null || v === '') continue
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') extra[k] = String(v)
    }

    const st = String(pick(e, 'status', 'employment_status') || '').toLowerCase()
    out.push({
      id: pick(e, 'uuid', 'id', 'employee_id') != null ? String(pick(e, 'uuid', 'id', 'employee_id')) : null,
      name,
      email: pick(e, 'email', 'email_address') != null ? String(pick(e, 'email', 'email_address')) : null,
      role: role != null ? String(role) : null,
      department: pick(e, 'department', 'dept') != null ? String(pick(e, 'department', 'dept')) : null,
      wageRate,
      phone: pick(e, 'phone', 'phone_number') != null ? String(pick(e, 'phone', 'phone_number')) : null,
      hiredOn: /^\d{4}-\d{2}-\d{2}/.test(String(pick(e, 'hired_at', 'hire_date') || '')) ? String(pick(e, 'hired_at', 'hire_date')).slice(0, 10) : null,
      active: !(e?.archived === true || e?.deleted === true || e?.active === false || /terminat|inactive|archiv/.test(st)),
      extra,
    })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

const num = (v: Json): number | null => {
  if (v == null || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.\-]/g, ''))
  return Number.isFinite(n) ? n : null
}

export type Shift = {
  name: string
  role: string | null
  department: string | null
  startAt: string | null   // ISO
  endAt: string | null
  label: string            // "8:00 AM – 5:30 PM"
  open: boolean            // unfilled/open shift
  wageRate?: number | null
  scheduledCost?: number | null   // Homebase labor.scheduled_costs — forecast payroll for this shift
}

function fmt(t: string | null, tz: string): string {
  if (!t) return '?'
  try {
    return new Date(t).toLocaleTimeString('en-US', {
      hour: 'numeric', minute: '2-digit', timeZone: tz,
    })
  } catch { return '?' }
}

/** All shifts for one calendar day (YYYY-MM-DD), sorted by start time.
 * Memoised for 4 minutes: one morning run asks for the same day's shifts from four briefs,
 * the planner and the cleaner projection — refetching each time wasted the cron's time budget. */
const shiftCache: Map<string, { at: number; shifts: Shift[] }> = new Map()
export async function getShifts(date: string, tz = 'America/New_York'): Promise<Shift[]> {
  const cHit = shiftCache.get(date + '|' + tz)
  if (cHit && Date.now() - cHit.at < 4 * 60 * 1000) return cHit.shifts
  // Every location and every page — the same two holes the roster and the timecards had.
  // One location's day of shifts usually fits a page, but "usually" is how punches went missing.
  const locs = await getLocationUuids()
  const raw: Json[] = []
  const seenShift = new Set<string>()
  for (const loc of locs) {
    for (const s of await hbPaged(`/locations/${loc}/shifts?start_date=${date}&end_date=${date}&with_note=true`)) {
      const id = s?.id != null ? String(s.id) : JSON.stringify([s?.first_name, s?.last_name, s?.start_at, s?.end_at])
      if (seenShift.has(id)) continue
      seenShift.add(id)
      raw.push(s)
    }
  }
  const shifts = raw.map((s: Json): Shift => {
    const first = pick(s, 'first_name', 'firstName')
    const last = pick(s, 'last_name', 'lastName')
    const nested = pick(s, 'employee', 'user') || {}
    const name =
      [first, last].filter(Boolean).join(' ') ||
      pick(nested, 'name', 'full_name') ||
      [pick(nested, 'first_name'), pick(nested, 'last_name')].filter(Boolean).join(' ') ||
      ''
    const startAt = pick(s, 'start_at', 'starts_at', 'start_time', 'startAt')
    const endAt = pick(s, 'end_at', 'ends_at', 'end_time', 'endAt')
    return {
      name: name || 'Open shift',
      role: pick(s, 'role', 'position', 'job_role'),
      department: pick(s, 'department', 'team'),
      startAt, endAt,
      label: `${fmt(startAt, tz)} – ${fmt(endAt, tz)}`,
      open: !name,
      wageRate: Number.isFinite(Number(s.wage_rate)) ? Number(s.wage_rate) : null,
      scheduledCost: s.labor && Number.isFinite(Number((s.labor as any).scheduled_costs)) ? Number((s.labor as any).scheduled_costs) : null,
    }
  })
  const sorted = shifts.sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)))
  shiftCache.set(date + '|' + tz, { at: Date.now(), shifts: sorted })
  return sorted
}

// ---------------------------------------------------------------------------
// Cross-check: cleaning board vs who is actually scheduled.
// Names come from two systems typed by two sets of humans, so match loosely:
// case-insensitive, first name + first letter of last name when present.
// ---------------------------------------------------------------------------

// NAME MATCHING MOVED TO lib/person-name.ts (2026-09-02).
// It was only ever here by accident of where it was first needed, and being here meant the browser
// could not use it — which is how the People board grew its own weaker copy and showed a man with
// nineteen jobs as Free. Re-exported so every existing import keeps working.
export { personKey, nameTokens, bestSpelling } from './person-name'
import { norm, nameMatches, nameMatchesRoster } from './person-name'
export { nameMatches, nameMatchesRoster, norm }

export type StaffingCheck = {
  onShift: Shift[]
  /** Cleaners with a clean on the board today but no Homebase shift. */
  assignedNotScheduled: { cleaner: string; units: string[] }[]
  /** People on shift (role ~ cleaner) with no clean assigned — free capacity. */
  scheduledNoAssignment: Shift[]
}

export function crossCheck(
  shifts: Shift[],
  cleans: { unit: string; cleaner: string | null }[],
): StaffingCheck {
  const cleanersOnBoard = new Map<string, string[]>()
  for (const c of cleans) {
    if (!c.cleaner) continue
    const key = c.cleaner
    cleanersOnBoard.set(key, [...(cleanersOnBoard.get(key) || []), c.unit])
  }

  const assignedNotScheduled = Array.from(cleanersOnBoard.entries())
    .filter(([cleaner]) => !shifts.some(s => !s.open && nameMatches(s.name, cleaner)))
    .map(([cleaner, units]) => ({ cleaner, units }))

  const looksLikeCleaner = (s: Shift) =>
    !s.role || /clean|housekeep|turn/i.test(`${s.role} ${s.department}`)

  const scheduledNoAssignment = shifts.filter(s =>
    !s.open &&
    looksLikeCleaner(s) &&
    !Array.from(cleanersOnBoard.keys()).some(c => nameMatches(s.name, c))
  )

  return { onShift: shifts, assignedNotScheduled, scheduledNoAssignment }
}
