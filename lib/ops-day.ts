// TODAY IN OPS — the day builder (extracted from app/api/ops-today/route.ts on 2026-09-02 so the
// Command Center engine can read the SAME day the board reads, in-process, instead of a second
// copy of these rules). The route is now a thin wrapper around buildOpsDay().
// live operational picture, organised BY UNIT (a unit can have a strip, a
// departure clean, an inspection and maintenance all on the same day).
// The clock that matters: DEPARTURE CLEANS must be finished by 4pm, because that's when the
// next guest can check in. Strips / PM / inspections don't carry that deadline.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { unstable_cache } from 'next/cache'
import { DAY_TAG, bustDay, freshEnough } from '@/lib/bust'
import { marketOf, MARKETS, unitLabel } from '@/lib/segments'
import { getOpsPresets } from '@/lib/app-settings'
import { vendorRegex, untrackedRegex, noBreezewayRegex } from '@/lib/ops-presets'
import { isLiveStay } from '@/lib/stay-status'
import { summariseBehind, fmt12, type BehindRow } from '@/lib/ops-behind'
import { TASK_CATS_KEY, resolveCats, catOfTaskWith, isTaskDone, isTaskRunning, isTaskGone } from '@/lib/task-categories'
import { getSetting } from '@/lib/app-settings'
import { pageRows } from '@/lib/db-page'
import { buildDayPicture, type DayPicture } from '@/lib/capacity-day'
import { projectLandings, againstDeadline, clockOf as landingClock } from '@/lib/lands-at'

// Botanica is cleaned by a vendor who does NOT close the task in Breezeway, so its cleans sit at
// 'not started' forever. Tracking them against 4pm produced 11 false 'at risk' alerts out of 17.
// They still show on the board, but they carry no deadline and no status alarm.
// Vendor-managed buildings are grouped under 'Vendor', NOT their geographic market — Botanica is
// cleaned by a vendor, so it must not sit inside Broward's numbers (same rule as the scheduler).
const VENDOR_MARKET = 'Vendor'

function ymd(d: Date) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) }
function etMinutes(d: Date) {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
  const p = s.split(':')
  return (Number(p[0]) % 24) * 60 + Number(p[1])
}
function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }
/** Is this the turnover clean a Scheduler staging would be about? One definition, three callers. */
export const isCleanish = (t: { name?: any; dept?: any; type?: any }) =>
  t.type === 'departure_clean' || /clean/i.test(str(t.name)) || /housekeep/i.test(str(t.dept))
/** Minutes-since-midnight as a clock face. The deadline is an operator setting, so it is never typed out. */
function clockOf(min: number): string {
  const m = Math.max(0, Math.round(min)) % (24 * 60)
  const h = Math.floor(m / 60), mi = m % 60
  return (h % 12 === 0 ? 12 : h % 12) + ':' + String(mi).padStart(2, '0') + ' ' + (h >= 12 ? 'PM' : 'AM')
}
function deptOf(v: any): string { const s = str(v).toLowerCase(); if (/housekeep|clean/.test(s)) return 'housekeeping'; if (/maint/.test(s)) return 'maintenance'; if (/inspect/.test(s)) return 'inspection'; return s || 'other' }
// Task TYPE comes from the Breezeway task name — 'Departure Clean Checklist' and
// 'Strip & Walkthrough' are both housekeeping but are completely different jobs.
function typeOf(name: any, dept: string): string {
  const s = str(name).toLowerCase()
  if (/strip|walkthrough/.test(s)) return 'strip'
  if (/departure clean|turnover clean/.test(s)) return 'departure_clean'
  if (/deep clean/.test(s)) return 'deep_clean'
  if (/pool|pest/.test(s)) return 'pool_pest'
  if (/field reported/.test(s)) return 'field'
  if (/preventative|preventive|\bpm\b/.test(s)) return 'pm'
  if (/audit/.test(s)) return 'audit'
  if (/unit check|inspect/.test(s)) return 'inspection'
  if (dept === 'maintenance') return 'maintenance'
  if (dept === 'inspection') return 'inspection'
  return 'other'
}
// Breezeway statuses seen in the wild: created, in_progress/started, completed/finished,
// closed, approved, deleted, cancelled. "Closed"/"approved" ARE done; deleted/cancelled tasks
// must not appear on the board at all (they linger in the mirror and used to show as Not started).
// The shared rules (lib/task-categories). The board's own copies were the loose dialect, so a task
// whose Breezeway status reads "incomplete" counted as finished here and as open to every engine.
const isDone = (s: string) => isTaskDone(s)
const isRunning = (s: string) => isTaskRunning(s)
const isGone = (s: string) => isTaskGone(s)

/** Breezeway files building and common-area work against no listing at all; this is its home. */
export const NO_UNIT = '__no_unit__'
export const NO_UNIT_LABEL = 'Building & common areas'

/**
 * Build the Today-in-Ops picture for a date (YYYY-MM-DD, ET) — today when null/invalid.
 *
 * SHARED FOR 45 SECONDS (2026-09-18). Four readers built the same morning independently — the
 * board (every viewer, on a timer), /api/command/day, the capacity chip and the Focus cron — each
 * a dozen queries. One build now serves them all until the day tag is bumped: the reservations
 * and Breezeway crons, and every write from the board (add task, task action, assign), do that,
 * so a change you make shows on the next read; a change made in Breezeway shows within the
 * mirror's cadence exactly as before.
 *
 * ONE ENTRY PER DAY (2026-09-28 audit). The cache was keyed on the raw ?date= string and the meta
 * flag, so the board ('' without meta), the Command Center ('' with meta) and the Focus cron (an
 * explicit date) each built the same morning — up to three full builds per 45 seconds. The date is
 * resolved first and is the whole key; the listing map always rides along (the board's route strips
 * it), so `includeMeta` is accepted and no longer matters. A cached day older than two minutes is
 * rebuilt in place rather than served as now (lib/bust freshEnough).
 */
export async function buildOpsDay(dateParam: string | null, opts: { includeMeta?: boolean; fresh?: boolean } = {}) {
  const qd = String(dateParam || '')
  const date = /^\d{4}-\d{2}-\d{2}$/.test(qd) ? qd : ymd(new Date())
  if (opts.fresh) return buildOpsDayFresh(date)
  return freshEnough(() => cachedOpsDay(date), () => buildOpsDayFresh(date), d => d.builtAt, OPS_DAY_MAX_AGE_MS)
}
const OPS_DAY_MAX_AGE_MS = 120_000
const cachedOpsDay = unstable_cache(
  async (date: string) => buildOpsDayFresh(date),
  ['ops-day-v2'], { tags: [DAY_TAG], revalidate: 45 },
)
export function bustOpsDay() { bustDay() }

async function buildOpsDayFresh(dateParam: string | null) {
  const db = supabaseAdmin()
  // Vendor buildings + the 4pm deadline are operator-editable (/users -> Ops presets).
  // THE TAXONOMY IS DECIDED HERE, ONCE. The board used to classify tasks in the browser from its
  // own copy of the rules; now the rules are editable, and two copies of an editable rule set is
  // two answers to the same question. The server labels every task and ships the taxonomy with
  // the payload, so the counters, the chips and the filter are reading one decision.
  //
  // BOTH SETTINGS READS TOGETHER (2026-09-14, the tab-by-tab walk). These were two awaits in a
  // row, and then the real query wave — three serial round trips before the board started reading
  // anything, on the app's busiest page. Neither read depends on the other, so they go together.
  const [presets, taskCatsRaw] = await Promise.all([
    getOpsPresets(),
    getSetting<any>(TASK_CATS_KEY, null).catch(() => null),
  ])
  const taskCats = resolveCats(taskCatsRaw)
  const VENDOR_RE = vendorRegex(presets.vendorBuildings)
  const UNTRACKED_RE = untrackedRegex(presets.vendorBuildings)
  const DEADLINE_MIN = presets.timing.deadlineMin
  const AT_RISK_MIN = presets.timing.atRiskMin
  /** When the cleaning crews usually clock in (Jon, 2026-12-09: "around 10am"); no clean is behind before it. */
  const CREW_IN_MIN = 10 * 60
  const now = new Date()
  // Optional ?date=YYYY-MM-DD lets the coordinator plan ahead; defaults to today (ET).
  const qd = String(dateParam || '')
  const today = /^\d{4}-\d{2}-\d{2}$/.test(qd) ? qd : ymd(now)
  const isToday = today === ymd(now)
  const nowMin = etMinutes(now)
  // For a future (or past) date the 4pm countdown is meaningless — treat as a full day left
  // so nothing gets falsely flagged late/at-risk.
  const minsLeft = isToday ? DEADLINE_MIN - nowMin : DEADLINE_MIN
  // A BROKEN READ MUST NOT LOOK LIKE A FINISHED DAY (2026-09-09 audit).
  // supabase-js does not throw on a query error: a statement timeout, a 5xx under load or a renamed
  // column all resolve as { data: null, error }. Every read below used `res.data || []`, so a failed
  // tasks scan rendered "Nothing scheduled today. Check again." — the board saying all-clear at the
  // exact moment it knows least. Now the failure travels: the route 500s and the page shows its own
  // red "Could not load the board" banner, which is the truth.
  const degradedReads: string[] = []
  const need = <T,>(label: string, r: { data: T | null; error: any }): T[] => {
    if (r.error) throw new Error('could not read ' + label + ' — ' + String(r.error.message || r.error).slice(0, 120))
    return (r.data || []) as any
  }
  const [lRes, tRes, qRes, rRes] = await Promise.all([
    db.from('guesty_listings').select('id,nickname,title,building,address_city,address_full,bedrooms,status,lat:raw->address->>lat,lng:raw->address->>lng,city2:raw->address->>city,checkIn:raw->>defaultCheckInTime,checkOut:raw->>defaultCheckOutTime'),
    db.from('breezeway_tasks_sync').select('id,reference_property_id,name,status,scheduled_date,assignees,started_at,finished_at,total_minutes,report_url,type_department,synced_at').eq('scheduled_date', today).limit(1000), // deliberate cap: one day of tasks (~90–300)
    db.from('qc_tasks').select('listing_id,status,issue_type,report_url').neq('status', 'closed').limit(300),
    db.from('guesty_reservations').select('id,listing_id,check_in,check_out,status,guest_name,nights').or('check_out.eq.' + today + ',check_in.eq.' + today).limit(1000), // deliberate cap: one day's arrivals and departures across ~290 listings
  ])
  // NOTE: compare status EXACTLY — /active/i also matches 'inactive', which silently counted all
  // 48 inactive listings (e.g. every Waves unit) as vacant.
  const lmap: Record<string, { name: string; market: string; market2: string | null; active: boolean; city: string | null; address: string | null; bedrooms: number | null; building: string | null; lat: number | null; lng: number | null; checkInTime: string | null; checkOutTime: string | null }> = {}
  // WHICH GEOGRAPHIES CAN STAND ON THEIR OWN.
  //
  // Jon 2026-07-31 put vendor units under BOTH the Vendor tab and their geography, because
  // Capri/Lucerne/Amrit ARE the whole of North — vendor-first left North a dead tab.
  // Jon 2026-08-10: "Botanica should be under vendor tab not Broward." Both are right, and the
  // rule that satisfies both is not a per-building exception: a vendor unit is ALSO listed under
  // its geography only when that geography would otherwise be EMPTY. Broward has plenty of units
  // we clean ourselves, so Botanica leaves Broward and lives only under Vendor. North had none,
  // so North kept its vendor units to stay alive. Capri, Lucerne and Boynton came in house on
  // 2026-12-07 (Jon), so North now has units of its own and Amrit lives only under Vendor: the
  // rule corrected itself with no edit here.
  const geoOf = (l: any, nm: string) => marketOf(l.building, l.address_city, nm)
  const geoHasOwnUnits = new Set<string>()
  const listingRows = need('listings', lRes as any)
  const taskRows = need('tasks', tRes as any)
  const qcRows = need('quality checks', qRes as any)
  const resRows = need("today's reservations", rRes as any)
  for (const l of listingRows as any[]) {
    const nm = l.nickname || l.title || 'Unit'
    if (VENDOR_RE.test(str(l.building)) || VENDOR_RE.test(nm)) continue
    if (str(l.status).trim().toLowerCase() !== 'active') continue
    geoHasOwnUnits.add(geoOf(l, nm))
  }
  for (const l of listingRows as any[]) {
    const name = l.nickname || l.title || 'Unit'
    const isVendor = VENDOR_RE.test(str(l.building)) || VENDOR_RE.test(name)
    const lat = Number(l.lat), lng = Number(l.lng)
    const geo = geoOf(l, name)
    const alsoGeo = isVendor && !geoHasOwnUnits.has(geo)   // only to keep an empty tab alive
    // Building first on every Today/ops row (Jon, 2026-12-17: "Arya 906", never a bare number).
    lmap[String(l.id)] = { name: unitLabel(name, str(l.building)), market: isVendor ? VENDOR_MARKET : geo, market2: alsoGeo ? geo : null, active: str(l.status).trim().toLowerCase() === 'active', city: l.city2 || l.address_city || null, address: l.address_full || null, bedrooms: l.bedrooms != null ? Number(l.bedrooms) : null, building: str(l.building) || null, lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null, checkInTime: fmt12(l.checkIn), checkOutTime: fmt12(l.checkOut) }
  }
  // same-day turns + who is leaving, for unit context
  const outToday: Record<string, string> = {}
  const inToday: Record<string, boolean> = {}
  // LENGTH OF STAY both ways: the stay that just ended (heavier clean) and the one arriving
  // today (bigger booking -> make sure the unit is genuinely ready).
  const outNights: Record<string, number> = {}
  const inNights: Record<string, number> = {}
  const inGuest: Record<string, string> = {}
  // RESERVATION IDS (2026-09-22) so a unit row can open the full picture of the stay (StayPanel).
  const outResId: Record<string, string> = {}
  const inResId: Record<string, string> = {}
  const houseResId: Record<string, string> = {}
  for (const r of resRows as any[]) {
    if (!isLiveStay(r.status)) continue
    const id = String(r.listing_id)
    const n = Number(r.nights)
    if (str(r.check_out).slice(0, 10) === today) { outToday[id] = r.guest_name || 'Guest'; if (r.id) outResId[id] = String(r.id); if (Number.isFinite(n) && n > 0) outNights[id] = n }
    if (str(r.check_in).slice(0, 10) === today) { inToday[id] = true; if (r.id) inResId[id] = String(r.id); if (Number.isFinite(n) && n > 0) inNights[id] = n; inGuest[id] = str(r.guest_name) || 'Guest' }
  }
  const qcByListing: Record<string, any[]> = {}
  for (const q of qcRows as any[]) {
    const id = String(q.listing_id)
    if (!qcByListing[id]) qcByListing[id] = []
    qcByListing[id].push({ issue: q.issue_type || 'Issue', status: str(q.status), reportUrl: q.report_url || null })
  }
  // WHO IS ACTUALLY IN THE UNIT — read BEFORE the tasks are mapped, because it decides whether a
  // departure clean on today is a real turn, a stale one left over an extended stay, or one we
  // moved here ourselves. Deliberately CONSERVATIVE: a unit counts as OCCUPIED if ANY live
  // reservation spans today (check_in <= today < check_out), guests arriving today included —
  // they'd be in the unit by 4pm, so it is not free to work in.
  const backFrom = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(new Date(today + 'T12:00:00Z').getTime() - 21 * 86400000))
  const ahead90 = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(new Date(today + 'T12:00:00Z').getTime() + 90 * 86400000))
  const [occRes, nextRes, pastRes, stagedRes, syncRes] = await Promise.all([
    // PAGED (2026-09-03): .limit(4000) is 1,000 in practice. Future arrivals alone pass that in
    // season, and the board's "next arrival" for a vacant unit was the first 1,000 by date.
    pageRows<any>((a, b) => db.from('guesty_reservations').select('id,listing_id,check_in,check_out,status,guest_name').lte('check_in', today).gt('check_out', today).order('id').range(a, b), 6),
    // BOUNDED (2026-09-09): this read only feeds "next arrival" for a vacant unit, and it was
    // paging every future reservation on the books — up to 8,000 rows, per viewer, every 30s.
    // Ninety days is far past any gap a coordinator acts on.
    pageRows<any>((a, b) => db.from('guesty_reservations').select('id,listing_id,check_in,status').gt('check_in', today).lte('check_in', ahead90).order('check_in', { ascending: true }).order('id').range(a, b), 4),
    // Recent past checkouts — the other half of "why is a departure clean sitting on today?".
    pageRows<any>((a, b) => db.from('guesty_reservations').select('id,listing_id,check_out,status').gte('check_out', backFrom).lt('check_out', today).order('check_out', { ascending: false }).order('id').range(a, b), 6),
    // THE SCHEDULER'S STAGED PICKS (2026-09-09 audit). /schedule stages a cleaner against a unit and
    // a day before anybody pushes it to Breezeway. This board never read that table, so Plan day
    // happily proposed a second person for a clean the Scheduler had already spoken for — two
    // writers, no shared staging. A staged clean is not unowned; it is spoken for.
    db.from('schedule_staged').select('listing_id,cleaner_name').eq('date', today),
    // lastSync (below) — independent of everything else, so it rides this wave instead of adding a
    // serial round trip at the end of the build.
    db.from('guesty_sync_status').select('last_sync_at').eq('entity', 'reservations').maybeSingle(),
  ])
  // A TRUNCATED OCCUPANCY SCAN IS NOT AN EMPTY ONE. pageRows returns truncated:true on a PostgREST
  // error; unread occupancy makes every departure clean look 'moved' and every unit vacant.
  if (occRes.truncated) throw new Error('could not read occupancy — the scan stopped early')
  if (nextRes.truncated || pastRes.truncated) degradedReads.push('arrival history')
  const stagedFor: Record<string, string> = {}
  if (stagedRes && (stagedRes as any).error) degradedReads.push('the Scheduler\'s staged picks')
  else for (const r of (((stagedRes as any)?.data || []) as any[])) {
    const nm = str(r.cleaner_name); if (nm) stagedFor[String(r.listing_id)] = nm
  }
  const occupied: Record<string, string> = {}
  const occupiedUntil: Record<string, string> = {}
  // IN THE UNIT vs ARRIVING TODAY — two different guests (Jon, 2026-09-01: "why is this saying
  // guest is in unit"). The occupancy query spans check_in <= today < check_out, which also
  // matches TODAY'S ARRIVAL — so on a turn day the incoming guest (in at 4pm, out Thursday)
  // marked the unit occupied all morning, and the board stamped the departure clean EXTENDED ·
  // "guest is still in the unit until Thursday" on the exact unit that had to be turned before
  // 4pm. The cleaner who went in anyway was right and the board was wrong.
  //
  // A stay makes the unit "in-house" for the extended check only when it BEGAN BEFORE TODAY —
  // the guest slept there last night and has not left. Today's arrival is the reason to clean,
  // never a reason not to. (The day sheet's insideNow() learned this same lesson earlier;
  // `occupied` keeps the wider tonight-inclusive meaning for the vacant-units list below.)
  const inHouse: Record<string, string> = {}
  const inHouseUntil: Record<string, string> = {}
  for (const r of (occRes.rows || []) as any[]) {
    if (!isLiveStay(r.status)) continue
    const id = String(r.listing_id)
    occupied[id] = r.guest_name || 'Guest'
    if (r.id && str(r.check_in).slice(0, 10) < today) houseResId[id] = String(r.id)
    const out = str(r.check_out).slice(0, 10)
    if (out && (!occupiedUntil[id] || out > occupiedUntil[id])) occupiedUntil[id] = out
    if (str(r.check_in).slice(0, 10) < today) {
      inHouse[id] = r.guest_name || 'Guest'
      if (out && (!inHouseUntil[id] || out > inHouseUntil[id])) inHouseUntil[id] = out
    }
  }
  const nextIn: Record<string, string> = {}
  for (const r of (nextRes.rows || []) as any[]) {
    if (!isLiveStay(r.status)) continue
    const id = String(r.listing_id)
    if (!nextIn[id]) nextIn[id] = str(r.check_in).slice(0, 10)
  }
  const lastOut: Record<string, string> = {}
  for (const r of (pastRes.rows || []) as any[]) {
    if (!isLiveStay(r.status)) continue
    const id = String(r.listing_id)
    const d = str(r.check_out).slice(0, 10)
    if (d && (!lastOut[id] || d > lastOut[id])) lastOut[id] = d
  }
  const tasks = (taskRows as any[]).filter(t => !isGone(str(t.status).toLowerCase())).map(t => {
    // ── WORK THAT BELONGS TO NO UNIT (2026-09-14, after Jon: "Helem has three tasks in Breezeway
    // but only two show") ────────────────────────────────────────────────────────────────────────
    // 20 of today's 101 tasks carry no reference_property_id at all: the pool, the parking floors,
    // the lobby, the exterior drains, pushing laundry between houses. Real work, assigned to real
    // people, and Breezeway simply does not tie it to a listing.
    //
    // `String(null)` is the string "null", so these all landed in one row keyed "null", titled
    // "Unknown unit" and filed under market "Other" — which reads as a data fault rather than a
    // category of work, sorts to the bottom, and (the actual bug) vanishes the moment somebody
    // filters the board to a market, taking a person's task count down with it. Helem's third task
    // is one of these; she is also the SECOND assignee on it, so nothing else surfaced it either.
    //
    // A named key and an honest label. The row is marked noUnit so the board can keep showing it
    // under a market filter: we cannot know which market a laundry run belongs to, and hiding
    // assigned work is a worse answer than showing one row that does not fit the filter.
    const lid = t.reference_property_id ? String(t.reference_property_id) : NO_UNIT
    const li = lmap[lid]
    const dept = deptOf(t.type_department)
    const type = typeOf(t.name, dept)
    const status = str(t.status).toLowerCase()
    // deleted/cancelled rows are filtered out above — not real work.
    // finished_at is set by the field app even when the status label is unusual — trust it
    const done = isDone(status) || !!t.finished_at
    const running = !done && (isRunning(status) || !!t.started_at)
    const ppl = Array.isArray(t.assignees) ? t.assignees : []
    // the 4pm clock applies to DEPARTURE CLEANS only, and only where Breezeway completion is real
    const untracked = UNTRACKED_RE.test(li ? li.name : '')
    // ── A MOVED DEPARTURE CLEAN IS STILL A DEPARTURE CLEAN ──────────────────────────────────
    // Jon, 2026-08-25: "moved departure clean is a departure clean, just mark as extended if
    // extended, or if we moved and blocked the unit for scheduling."
    //
    // So the TYPE never changes — it stays a departure clean and it keeps counting as one. What
    // changes is the STATE, and the state is readable from who is actually in the unit today:
    //
    //   normal    a guest checked out today. The ordinary turn, on the 4pm clock.
    //   extended  nobody left today and somebody is in-house — the stay ran past the clean.
    //             This is the "Extended · do not clean" case the vendor board already flags;
    //             going in would mean walking into an occupied unit.
    //   moved     nobody left today and the unit is empty. The checkout was earlier and the
    //             clean was moved onto today — the BFC (block-for-clean) case, where we hold
    //             the unit off the calendar so the clean has a day of its own.
    //
    // ONLY 'extended' leaves the 4pm clock. A clean nobody should perform cannot be "late", and
    // counting it as late is how the deadline number stops meaning anything. A moved clean is
    // real work on a real day and stays on the clock.
    const moveState: 'normal' | 'extended' | 'moved' =
      type !== 'departure_clean' ? 'normal'
        : outToday[lid] ? 'normal'
          : inHouse[lid] ? 'extended'
            : 'moved'
    const clocked = type === 'departure_clean' && !untracked && moveState !== 'extended'
    const finishedMin = t.finished_at ? etMinutes(new Date(t.finished_at)) : null
    const late = clocked && !done && minsLeft < 0
    const atRisk = clocked && !done && !late && minsLeft <= AT_RISK_MIN && !running
    const missed = clocked && done && finishedMin != null && finishedMin > DEADLINE_MIN
    return {
      id: String(t.id), listingId: lid,
      unit: li ? li.name : (lid === NO_UNIT ? NO_UNIT_LABEL : 'Unknown unit'),
      market: li ? li.market : 'Other', market2: li ? li.market2 : null,
      dept, type, name: t.name || 'Task', status,
      assignees: ppl.map((p: any) => p && p.name).filter(Boolean),
      assigneeIds: ppl.map((p: any) => Number(p && p.id)).filter((n: number) => Number.isFinite(n)),
      startedAt: t.started_at || null, finishedAt: t.finished_at || null,
      minutes: t.total_minutes ?? null, reportUrl: t.report_url || null,
      done, running, clocked, late, atRisk, missed, untracked,
      cat: catOfTaskWith(taskCats, { name: t.name, dept, type }),
      moveState, movedFrom: moveState === 'moved' ? (lastOut[lid] || null) : null,
      extendedTo: moveState === 'extended' ? (inHouseUntil[lid] || null) : null,
    }
  })
  // VACANT UNITS — built from the occupancy read above.
  const taskCount: Record<string, number> = {}
  for (const t of tasks) taskCount[t.listingId] = (taskCount[t.listingId] || 0) + 1
  const vacants = Object.keys(lmap)
    .filter(id => lmap[id].active && !occupied[id])
    .map(id => ({
      listingId: id, unit: lmap[id].name, market: lmap[id].market, market2: lmap[id].market2,
      leftToday: outToday[id] || null,
      needsClean: !!outToday[id] && tasks.some(t => t.listingId === id && t.type === 'departure_clean' && !t.done),
      nextArrival: nextIn[id] || null,
      openTasks: taskCount[id] || 0,
    }))
    .sort((a, b) => (a.nextArrival || '9999').localeCompare(b.nextArrival || '9999') || a.unit.localeCompare(b.unit))
  // group BY UNIT — one card per unit with everything on it today
  const unitMap: Record<string, any> = {}
  for (const t of tasks) {
    if (!unitMap[t.listingId]) {
      unitMap[t.listingId] = {
        listingId: t.listingId, unit: t.unit, market: t.market, market2: t.market2 || null,
        guestOut: outToday[t.listingId] || null,
        city: (lmap[t.listingId] && lmap[t.listingId].city) || null,
        address: (lmap[t.listingId] && (lmap[t.listingId] as any).address) || null,
        bedrooms: (lmap[t.listingId] && (lmap[t.listingId] as any).bedrooms) ?? null,
        building: (lmap[t.listingId] && (lmap[t.listingId] as any).building) || null,
        lat: (lmap[t.listingId] && lmap[t.listingId].lat) || null,
        lng: (lmap[t.listingId] && lmap[t.listingId].lng) || null,
        sameDayTurn: !!(outToday[t.listingId] && inToday[t.listingId]),
        // the two clock facts a coordinator needs: when the guest was due out, when the next one is in
        checkOutTime: (lmap[t.listingId] && lmap[t.listingId].checkOutTime) || null,
        arrivingAt: inToday[t.listingId] ? ((lmap[t.listingId] && lmap[t.listingId].checkInTime) || '4:00 PM') : null,
        nights: outNights[t.listingId] ?? null,
        arrivingNights: inNights[t.listingId] ?? null,
        arrivingGuest: inGuest[t.listingId] || null,
        outReservationId: outResId[t.listingId] || null, inReservationId: inResId[t.listingId] || null, houseReservationId: houseResId[t.listingId] || null,
        qc: qcByListing[t.listingId] || [], tasks: [],
        // Survives the market filter — see the note above the task builder.
        noUnit: t.listingId === NO_UNIT,
      }
    }
    unitMap[t.listingId].tasks.push(t)
  }
  // GUESTY-ONLY BUILDINGS: a vendor building can be gone from Breezeway completely (Botanica).
  // There is no task to read, but the checkout still has to appear on the board - so the unit
  // card is built from the Guesty reservation and carries no Breezeway actions.
  const NOBZ_RE = noBreezewayRegex(presets.vendorBuildings)
  for (const id of Object.keys(outToday)) {
    if (unitMap[id]) continue
    const li = lmap[id]
    const nm = li ? str(li.name) : ''
    if (!nm || !NOBZ_RE.test(nm)) continue
    unitMap[id] = {
      listingId: id, unit: nm, market: li.market, market2: li.market2 || null, guestOut: outToday[id] || null,
      city: li.city || null, address: (li as any).address || null, bedrooms: (li as any).bedrooms ?? null, building: (li as any).building || null, lat: li.lat || null, lng: li.lng || null,
      sameDayTurn: !!(outToday[id] && inToday[id]), nights: outNights[id] ?? null,
      arrivingNights: inNights[id] ?? null, arrivingGuest: inGuest[id] || null,
      outReservationId: outResId[id] || null, inReservationId: inResId[id] || null,
      qc: qcByListing[id] || [], guestyOnly: true,
      tasks: [{
        id: 'guesty:' + id, listingId: id, unit: nm, market: li.market, market2: li.market2 || null, dept: 'housekeeping',
        type: 'departure_clean', name: 'Departure clean (vendor)', status: 'vendor', assignees: [],
        startedAt: null, finishedAt: null, minutes: null, reportUrl: null,
        done: false, running: false, clocked: false, late: false, atRisk: false, missed: false,
        untracked: true, guestyOnly: true,
      }],
    }
  }
  const ORDER: Record<string, number> = { departure_clean: 0, strip: 1, deep_clean: 2, inspection: 3, audit: 4, pm: 5, field: 6, pool_pest: 7, maintenance: 8, other: 9 }
  // ── WILL IT LAND? (2026-09-09) ────────────────────────────────────────────────────────────
  // The capacity model already orders each person's run and prices every stop; with a shift start
  // those minutes become clock times. This turns "AT RISK" from a statement about the hour into a
  // statement about THIS clean: reached at 12:40, finishes 14:25, her fifth stop of seven.
  // Best-effort: a failure here must never take the board down, and a clean the model cannot price
  // keeps the old clock-threshold flag rather than losing its warning.
  const landings: Record<string, any> = {}
  // The picture rides out with the day (2026-09-28 audit): the Command Center's team tile read a
  // second copy of the same computation in the same second.
  let picture: DayPicture | null = null
  if (isToday) {
    try {
      const pic = await buildDayPicture(today)
      picture = pic
      const startedAt: Record<string, string | null> = {}
      // Work that will not happen today costs the day nothing and must not push the rest of the run
      // to the right: anything already finished, and any clean on a stay that ran past it.
      const skip = new Set<string>()
      for (const t of tasks) {
        startedAt[t.id] = (t as any).startedAt || null
        if (t.done || (t as any).moveState === 'extended' || (t as any).untracked) skip.add(t.id)
      }
      const proj = againstDeadline(projectLandings(pic.people as any, { startedAt, skip, nowMin }), DEADLINE_MIN)
      for (const k of Object.keys(proj)) landings[k] = proj[k]
    } catch { /* the board is more important than the projection */ }
  }
  for (const t of tasks) {
    const L = landings[t.id]
    if (!L || !t.clocked || t.done) continue
    ;(t as any).landsAt = { at: landingClock(L.endMin), overMin: L.overMin, confidence: L.confidence, person: L.person, position: L.position, of: L.of }
    // A projection that lands past the deadline IS at risk, whatever the hour says; one that lands
    // comfortably before it is not, even at 3:30pm. Only 'started' and 'ordered' are trusted to
    // clear a flag — a 'loose' guess may raise a concern but must not silence one.
    //
    // NOT BEFORE THE CREW IS IN (Jon, 2026-12-09: "Cleaners don't check in till 10am or so so running
    // late is stupid"). Before CREW_IN_MIN no clean has started anywhere, so a projection past 4pm is a
    // forecast, not a clean falling behind: it must not raise "at risk" on the 7am briefs or the board.
    // A same-day turn is still first on every list as a turn; it just is not called late before 10.
    if (L.overMin > 0) (t as any).atRisk = !t.late && (!isToday || nowMin >= CREW_IN_MIN)
    else if (L.confidence !== 'loose') (t as any).atRisk = false
  }

  const units = Object.keys(unitMap).map(k => {
    const u = unitMap[k]
    u.tasks.sort((a: any, b: any) => (ORDER[a.type] ?? 9) - (ORDER[b.type] ?? 9))
    u.late = u.tasks.some((t: any) => t.late)
    u.atRisk = u.tasks.some((t: any) => t.atRisk)
    // A clean the Scheduler has already staged a cleaner against is NOT unowned — nobody should be
    // sent to it a second time from here, and the row says who it is waiting on. Scoped to CLEANS:
    // a staged cleaner says nothing about an unowned maintenance task in the same unit, and letting
    // it mask one would drop that unit out of the urgency ranking entirely.
    u.stagedFor = stagedFor[u.listingId] || null
    u.unassigned = u.tasks.some((t: any) => t.assignees.length === 0 && !t.done && !(u.stagedFor && isCleanish(t)))
    u.untracked = u.tasks.some((t: any) => t.untracked)
    u.allDone = u.tasks.every((t: any) => t.done)
    u.guestyOnly = !!u.guestyOnly || u.tasks.every((t: any) => t.guestyOnly)
    u.openTasks = u.tasks.filter((t: any) => !t.done).length
    return u
  })
  // most urgent first: late > at risk > same-day turn > unassigned > open QC > has work left
  // lower = more urgent; finished units sink to the bottom
  const rank = (u: any) => -(u.late ? 100 : 0) - (u.atRisk ? 50 : 0) - (u.sameDayTurn ? 20 : 0) - (u.unassigned ? 10 : 0) - (u.qc.length ? 5 : 0) + (u.allDone ? 1000 : 0)
  units.sort((a, b) => rank(a) - rank(b) || a.unit.localeCompare(b.unit))
  // NOT STARTED — the band at the top of the board. Clock-aware: a clean only counts once the
  // guest has genuinely left (checkout + 30 min grace), so a 9am look at an 11am checkout is quiet.
  const behindRows: BehindRow[] = tasks.filter(t => t.clocked && !t.done && !t.running).map(t => ({
    taskId: t.id, unit: t.unit, market: t.market,
    checkOutTime: (lmap[t.listingId] && lmap[t.listingId].checkOutTime) || null,
    arrivingAt: inToday[t.listingId] ? ((lmap[t.listingId] && lmap[t.listingId].checkInTime) || '4:00 PM') : null,
    // Everyone on it (Jon 12-15: several people can share a clean), first names joined.
    assignee: t.assignees.length ? t.assignees.slice(0, 3).join(' + ') : null,
  }))
  const behind = summariseBehind(isToday ? behindRows : [], nowMin)
  const cleans = tasks.filter(t => t.clocked)
  const deadline = {
    dueBy: clockOf(DEADLINE_MIN), minsLeft, passed: minsLeft < 0,
    cleans: cleans.length,
    done: cleans.filter(t => t.done).length,
    running: cleans.filter(t => t.running && !t.done).length,
    remaining: cleans.filter(t => !t.done).length,
    late: cleans.filter(t => t.late).length,
    atRisk: cleans.filter(t => t.atRisk).length,
    missed: cleans.filter(t => t.missed).length,
    untracked: tasks.filter(t => t.type === 'departure_clean' && t.untracked).length,
  }
  const ALL_MARKETS = (MARKETS as string[]).concat([VENDOR_MARKET])
  const byMarket = ALL_MARKETS.map(m => {
    const mt = tasks.filter(t => t.market === m || t.market2 === m)
    const mc = mt.filter(t => t.clocked)
    return {
      market: m, total: mt.length, cleans: mc.length,
      cleansDone: mc.filter(t => t.done).length,
      late: mc.filter(t => t.late).length, atRisk: mc.filter(t => t.atRisk).length,
      strips: mt.filter(t => t.type === 'strip').length,
      maintenance: mt.filter(t => t.dept === 'maintenance').length,
      inspection: mt.filter(t => t.dept === 'inspection').length,
      unassigned: mt.filter(t => t.assignees.length === 0 && !t.done).length,
    }
  })
  const totals = {
    tasks: tasks.length, units: units.length,
    strips: tasks.filter(t => t.type === 'strip').length,
    maintenance: tasks.filter(t => t.dept === 'maintenance').length,
    inspection: tasks.filter(t => t.dept === 'inspection').length,
    unassigned: tasks.filter(t => t.assignees.length === 0 && !t.done).length,
    running: tasks.filter(t => t.running && !t.done).length,
    notStarted: tasks.filter(t => !t.done && !t.running).length,
    done: tasks.filter(t => t.done).length,
    openQc: qcRows.length,
    vacant: vacants.length,
  }
  // THE DAY PULSE — one source of truth for "how does the day look" (Command Center used to
  // recompute arrivals/departures/same-day turns from its own queries and disagreed with this
  // board on the same screen: 2026-09-02 it said "0 same-day turns" beside three SAME-DAY rows).
  const activeIds = Object.keys(lmap).filter(id => lmap[id].active)
  const pulse = {
    active: activeIds.length,
    occupiedTonight: activeIds.filter(id => !!occupied[id]).length,
    arrivals: Object.keys(inToday).length,
    departures: Object.keys(outToday).length,
    sameDayTurns: Object.keys(outToday).filter(id => inToday[id]).length,
    vacant: vacants.length,
  }
  // lastSync tells the coordinator how fresh the vacancy picture is — a stale list is how walk-ins happen
  const syncSt: any = syncRes && !(syncRes as any).error ? (syncRes as any).data : null
  const lastSync = syncSt && syncSt.last_sync_at ? String(syncSt.last_sync_at) : null
  // …and bzSync how fresh the TASKS are (2026-09-28 audit, 06 F-21): the board is the Breezeway
  // mirror, whose age was never shown. The newest refresh of any of today's rows — a webhook or the
  // task sync touching one of them — is what "the board is N minutes old" means.
  let bzSync: string | null = null
  for (const t of taskRows as any[]) { const s = t && t.synced_at ? String(t.synced_at) : ''; if (s && (!bzSync || Date.parse(s) > Date.parse(bzSync))) bzSync = s }
  // The listing map always rides along (the Command Center engine reads it in-process so it does
  // not re-read guesty_listings); the board's route strips it, with the picture, before sending.
  const listingMeta = Object.fromEntries(Object.entries(lmap).map(([id, l]) => [id, { name: l.name, market: l.market, building: l.building, active: l.active }]))
  return { ok: true as const, today, isToday, nowMin, builtAt: now.toISOString(), lastSync, bzSync, degraded: degradedReads, categories: taskCats, deadline, behind, totals, byMarket, units, vacants, longStayNights: presets.timing.longStayNights, areaRadiusKm: presets.timing.areaRadiusKm, pulse, listingMeta, picture }
}
