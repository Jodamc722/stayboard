// THE SCHEDULE BUILDER — moved out of app/api/schedule/route.ts on 2026-09-03 so the public team
// scheduler link (/team-schedule/<code>) can build the same week the signed-in board sees. The
// route is now a thin auth wrapper around buildSchedule(); nothing about the computation changed.
// Turnover schedule — cleaning plan from CONFIRMED Guesty checkouts (each checkout = the departure
// clean Breezeway auto-creates). Day view (rich table) + weekly view (Sun-Saturday), grouped by
// market (Miami / Broward / North). Adds per clean: hub/building, bedrooms, check-in/out times,
// nights, same-day-turn, current DOOR CODE, and cleaning time. Read-only; assignment via /api/schedule/assign.
import { getListingCalendar } from '@/lib/guesty'
import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pageRows } from '@/lib/db-page'
import { marketKnown, MARKETS, unitLabel, type Market } from '@/lib/segments'
import { getOpsPresets, getSetting } from '@/lib/app-settings'
import { MULTI_ASSIGN_KEY, readMultiAssign } from '@/lib/crew-share'
import { vendorNameOf, noBreezewayRegex } from '@/lib/ops-presets'
import { sameGuest } from '@/lib/same-guest'
import { breezewayConfigured, listBreezewayPeople, listPropertyHousekeeping, pickDepartureClean, isDepartureCleanName} from '@/lib/breezeway'


// Guesty custom-field IDs (customFields are {fieldId,value}; definitions aren't synced, so match by id).
const DOOR_CODE_FIELD = '695af1454ebbdc00137c3f41'
const CLEANING_TIME_FIELD = '69977f98e346440013af2462'

const LIVE = /confirm|checked/i // ONLY confirmed/checked stays make cleans. NOT inquiry/reserved (holds) and NOT 'closed' (Guesty closed = released/replaced - verified with the Cindy/Rustic-18 phantom)
const IS_17WEST = (s: string) => /17\s*west/i.test(s)
// Vendor-cleaned buildings (hotel/vendor staff, not our team) now come from ops presets
// (/users -> Ops presets), so a building can be brought in house without a code change.
function ymd(d: Date) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) }
function addDays(iso: string, n: number) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }
const DAYLABEL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }
function cfValue(raw: any, fieldId: string): string | null {
const arr = Array.isArray(raw?.customFields) ? raw.customFields : []
for (const c of arr) { const fid = typeof c?.fieldId === 'object' ? c?.fieldId?._id : c?.fieldId; if (String(fid) === fieldId) return c?.value != null ? String(c.value) : null }
return null
}
// Roll a building name up to a hub label (Botanica 6102 -> Botanica, etc.).
function hubOf(building: string): string {
const s = String(building || '').trim()
if (!s) return 'Other'
const first = s.split(/\s+/)[0]
if (/^\d/.test(first)) return s
return first
}

// `timing` (optional) collects how long each step took, in ms, for the route's Server-Timing header
// (Lighthouse revamp PR 3: the first row has to appear in under 2 s, so the slow step must be visible).
export async function buildSchedule(viewParam: string | null, dateParam: string | null, timing?: Record<string, number>): Promise<any> {
const _t0 = Date.now()
const mark = (k: string, since: number) => { if (timing) timing[k] = Date.now() - since }
const presets = await getOpsPresets()
mark('presets', _t0)
const VENDOR_OF = (s: string) => vendorNameOf(presets.vendorBuildings, s)
// Buildings that are not in Breezeway AT ALL (Botanica): their cleans live only in Guesty, so the
// board must not chase them for a missing Breezeway task or offer to create one.
const NOBZ_RE = noBreezewayRegex(presets.vendorBuildings)
// A long stay leaves more behind (deeper clean) and, on the way in, is a booking worth double
// checking. Threshold is operator-editable in /users -> Ops presets.
const LONG_STAY = presets.timing.longStayNights
// The computed schedule is cached for a day, so the vendor config has to be part of the cache key —
// otherwise bringing a building in house wouldn't show up here until the cache expired.
const vendorKey = JSON.stringify(presets.vendorBuildings)

const view = viewParam === 'week' ? 'week' : 'day'
const today = ymd(new Date())
const anchor = /^\d{4}-\d{2}-\d{2}$/.test(dateParam || '') ? dateParam! : today
const start = anchor // week = rolling next-7-days from the anchor (today on load)
const end = view === 'day' ? anchor : addDays(start, 6)

// The long-stay threshold is in the snapshot too (longStayNights), so it is part of the key — an
// edit to it used to reach the board only when the five minutes ran out.
const compute = unstable_cache(async (view: string, start: string, end: string, today: string, _vendorKey: string, _longStay: number) => {
const db = supabaseAdmin()
// PAGED AND ORDERED (2026-09-28 audit). `.limit(4000)` and `.limit(8000)` are 1,000 rows in practice
// and neither read had an order, so in season the arrivals behind every same-day turn were an
// arbitrary, truncated set — cached for five minutes for every viewer. A read that stops early now
// throws, exactly like the listings guard below: an error beats a schedule that quietly misses a turn.
const [outsRes, insRes, { data: listings }] = await Promise.all([
pageRows<any>((a, b) => db.from('guesty_reservations').select('id,listing_id,listing_name,guest_name,guest_id,guest_phone,check_out,check_in,status,nights,source,created_at,fee:raw->money->>fareCleaning').gte('check_out', start).lte('check_out', end).order('check_out').order('id').range(a, b), 8),
pageRows<any>((a, b) => db.from('guesty_reservations').select('id,listing_id,check_in,status,nights,guest_name,guest_id,guest_phone,created_at').gte('check_in', start).lte('check_in', addDays(end, 30)).order('check_in').order('id').range(a, b), 12),
// PERF: pull ONLY the raw sub-fields this route uses (customFields for door/cleaning codes +
// check-in/out times) instead of the full multi-MB raw blob for every listing.
db.from('guesty_listings').select('id,nickname,title,building,address_city,status,bedrooms,cfRaw:raw->customFields,ciRaw:raw->>defaultCheckInTime,coRaw:raw->>defaultCheckOutTime,lat:raw->address->>lat,lng:raw->address->>lng,listFee:raw->prices->>cleaningFee'),
])

// HARD GUARD: if the listings query hiccups, ABORT instead of caching a garbage snapshot
// (rows would render with hub 'Other', no bedrooms/door codes - worse than an error).
if (!listings || !listings.length) throw new Error('Listing data unavailable - hit Sync to retry.')
if (outsRes.truncated || insRes.truncated) throw new Error('Could not read every reservation - hit Sync to retry.')
const outs = outsRes.rows
const ins = insRes.rows
// A snapshot that must not be shared: shown to this viewer, never cached (see the end of compute).
let partial = false

type Meta = { name: string; market: Market; unplaced: boolean; hub: string; bedrooms: number | null; doorCode: string | null; cleaningTime: string | null; checkIn: string | null; checkOut: string | null; is17: boolean; vendor: string | null; guestyOnly: boolean; city: string | null; lat: number | null; lng: number | null ; listFee: number | null }
const meta: Record<string, Meta> = {}
// `units` (every active listing, for the Add clean picker) left the payload on 2026-11-09: it rode
// on every day step and no other reader of this builder used it. The board loads the list when
// Add clean is opened.
for (const l of (listings || [])) {
const id = String((l as any).id)
const raw = { customFields: (l as any).cfRaw, defaultCheckInTime: (l as any).ciRaw, defaultCheckOutTime: (l as any).coRaw }
const building = str((l as any).building)
const name = (l as any).nickname || (l as any).title || 'Unit'
meta[id] = {
// Building first (Jon, 2026-12-17): "Pompano 906 · 3 - Studio", "Arya 906/1 - Studio". The sheet,
// the board, the CSV and the Breezeway notes all read this.
name: unitLabel(name, building),
market: marketKnown(building, (l as any).address_city, name) || 'Miami',
// Nothing names this unit's market (no known building, no city): it still shows on the board, but
// a per-market sheet never carries it (lib/schedule-sheet), so it cannot reach the wrong team.
unplaced: !marketKnown(building, (l as any).address_city, name),
hub: hubOf(building) || 'Other',
bedrooms: (l as any).bedrooms ?? null,
doorCode: cfValue(raw, DOOR_CODE_FIELD),
cleaningTime: cfValue(raw, CLEANING_TIME_FIELD),
checkIn: raw?.defaultCheckInTime || null,
checkOut: raw?.defaultCheckOutTime || null,
is17: IS_17WEST(building) || IS_17WEST(name),
vendor: VENDOR_OF(building) || VENDOR_OF(name),
guestyOnly: NOBZ_RE.test(building) || NOBZ_RE.test(name),
city: (l as any).address_city || null,
lat: Number.isFinite(Number((l as any).lat)) ? Number((l as any).lat) : null,
lng: Number.isFinite(Number((l as any).lng)) ? Number((l as any).lng) : null,
listFee: Number((l as any).listFee) > 0 ? Number((l as any).listFee) : null,
}
}

// WHERE A CLEAN BELONGS. The listing's own market when we have the listing; otherwise only what the
// reservation's listing name says. No more silent Miami default (Jon, 2026-12-17: 906 on the Miami
// push): a clean nothing places is marked unplaced and kept off every per-market sheet.
const placeOf = (m: Meta | undefined, listingName: string | null | undefined): { market: Market; unplaced: boolean } => {
  if (m) return { market: m.market, unplaced: m.unplaced }
  const k = marketKnown(null, null, listingName || null)
  return { market: k || 'Miami', unplaced: !k }
}

const arrivalsByListing: Record<string, string[]> = {}
// How long the INCOMING stay is, keyed listing+date: a 14-night booking needs the unit properly
// ready, not just turned over.
const arrivalInfo: Record<string, { nights: number | null; guest: string | null; guestId: string | null; phone: string | null; id: string | null; bookedAt: string | null }> = {}
// NEW LAST-MINUTE BOOKINGS (Jon, 2026-11-09: "scheduler should show new booking if made last minute
// and not been seen"). guesty_reservations.created_at is Guesty's own createdAt — when the
// reservation record was made. A booking made in the last 36 hours for a date inside the next two
// days is "new": either the checkout behind a clean, or an ARRIVAL into the unit on the clean's day
// or the day after (which moves the clean's deadline). Whether a person has SEEN it is per user and
// lives in the browser (see ScheduleBoard) — this only says the booking is fresh.
const NEW_BOOKING_HOURS = 36
const _nowMs = Date.now()
const _newEnd = addDays(today, 2)
const isFresh = (iso: any): boolean => { const t = Date.parse(String(iso || '')); return Number.isFinite(t) && _nowMs - t <= NEW_BOOKING_HOURS * 3600_000 }
const inNewWindow = (d: string): boolean => !!d && d >= today && d <= _newEnd
for (const r of (ins || [])) {
if (!LIVE.test(str((r as any).status))) continue
const id = String((r as any).listing_id); const ci = str((r as any).check_in).slice(0, 10)
if (!ci) continue; (arrivalsByListing[id] ||= []).push(ci)
const n = Number((r as any).nights)
arrivalInfo[id + '__' + ci] = { nights: Number.isFinite(n) ? n : null, guest: str((r as any).guest_name) || null, guestId: str((r as any).guest_id) || null, phone: str((r as any).guest_phone) || null, id: str((r as any).id) || null, bookedAt: str((r as any).created_at) || null }
}
for (const k of Object.keys(arrivalsByListing)) arrivalsByListing[k].sort()

type NewBooking = { id: string; bookedAt: string; kind: 'checkout' | 'arrival'; arrival: string | null; arrivalTime: string | null; guest: string | null }
type Clean = { listingId: string; unit: string; market: Market; hub: string; date: string; guestOut: string | null; nights: number | null; bedrooms: number | null; checkInTime: string | null; checkOutTime: string | null; sameDayTurn: boolean; nextArrival: string | null; nextNights?: number | null; nextGuest?: string | null; rebook?: boolean; doorCode: string | null; cleaningTime: string | null; vendor: string | null; assignedIds: number[]; assignedNames: string[] ; reservationId?: string | null; syncStatus?: 'synced' | 'guesty-only'; breezewayTaskId?: string | null; breezewayReportUrl?: string | null; taskStatus?: 'created' | 'in_progress' | 'completed'; manual?: boolean; bzOnly?: boolean; taskDate?: string | null; movedTo?: string | null; movedFrom?: string | null; extended?: boolean; extendedFrom?: string | null; ghost?: boolean; blocked?: boolean; blockedFrom?: string | null; blockedUntil?: string | null; missing?: boolean; walkInRisk?: boolean; guestyOnly?: boolean; calNote?: 'blocked' | 'booked' | 'open' | null; cleanMinutes?: number | null; cleaningFee?: number | null; feeSource?: 'guest' | 'listing' | null; city?: string | null; lat?: number | null; lng?: number | null; newBooking?: NewBooking | null; unplaced?: boolean }
const cleans: Clean[] = []
const seenClean = new Set<string>()
for (const r of (outs || [])) {
if (!LIVE.test(str((r as any).status))) continue
const id = String((r as any).listing_id)
const date = str((r as any).check_out).slice(0, 10)
if (!date) continue
const dedupKey = `${id}__${date}`
if (seenClean.has(dedupKey)) continue
seenClean.add(dedupKey)
const m = meta[id]
const arrivals = arrivalsByListing[id] || []
const sameDayTurn = arrivals.includes(date)
const nextArrival = arrivals.find(a => a >= date) || null
// A fresh ARRIVAL into this unit today/tomorrow outranks a fresh checkout: it is the one that
// changes what the cleaner has to hit.
const _arr = nextArrival ? arrivalInfo[id + '__' + nextArrival] : undefined
let newBooking: NewBooking | null = null
if (_arr && _arr.id && _arr.bookedAt && isFresh(_arr.bookedAt) && inNewWindow(nextArrival!) && nextArrival! <= addDays(date, 1)) {
  newBooking = { id: _arr.id, bookedAt: _arr.bookedAt, kind: 'arrival', arrival: nextArrival, arrivalTime: m?.checkIn || null, guest: _arr.guest }
} else if ((r as any).id && (r as any).created_at && isFresh((r as any).created_at) && inNewWindow(date)) {
  newBooking = { id: String((r as any).id), bookedAt: String((r as any).created_at), kind: 'checkout', arrival: null, arrivalTime: null, guest: (r as any).guest_name || null }
}
cleans.push({
newBooking,
listingId: id,
unit: m?.name || (r as any).listing_name || 'Unit',
...placeOf(m, (r as any).listing_name),
hub: m?.hub || 'Other',
city: m?.city || null, lat: m?.lat ?? null, lng: m?.lng ?? null,
date,
guestOut: (r as any).guest_name || null, reservationId: String((r as any).id || '') || null,
nights: (r as any).nights ?? null,
// THE VALUE OF THE CLEAN (Jon, 2026-10-01: "track and see cleaning value or amount on the clean").
// The guest's cleaning fee on this checkout; when the channel bundled it into the fare (Expedia-family
// arrive with fareCleaning = 0) or it is missing, the listing's own cleaning fee stands in, marked.
cleaningFee: Number((r as any).fee) > 0 ? Number((r as any).fee) : (m?.listFee ?? null),
feeSource: Number((r as any).fee) > 0 ? 'guest' : m?.listFee ? 'listing' : null,
bedrooms: m?.bedrooms ?? null,
checkInTime: m?.checkIn || null,
checkOutTime: m?.checkOut || null,
sameDayTurn,
nextArrival,
nextNights: nextArrival ? ((arrivalInfo[id + '__' + nextArrival] || {}).nights ?? null) : null,
nextGuest: nextArrival ? ((arrivalInfo[id + '__' + nextArrival] || {}).guest ?? null) : null,
// RE-BOOK, NOT A TURNOVER. Same person, same unit, checking out and back in on the same day: they
// re-booked instead of extending, so nobody actually leaves and there is nothing to strip.
rebook: sameDayTurn && sameGuest(
  { guestId: str((r as any).guest_id) || null, phone: str((r as any).guest_phone) || null, name: str((r as any).guest_name) || null },
  { guestId: (arrivalInfo[id + '__' + date] || {}).guestId ?? null, phone: (arrivalInfo[id + '__' + date] || {}).phone ?? null, name: (arrivalInfo[id + '__' + date] || {}).guest ?? null },
),
doorCode: m?.doorCode || null,
cleaningTime: m?.cleaningTime || null,
vendor: m?.vendor || null,
guestyOnly: !!m?.guestyOnly,
assignedIds: [],
assignedNames: [],
})
}

// PERF: fetch the webhook-live Breezeway mirror ONCE up front. Same-day matches enrich the board
// with zero live API calls; the live API is only consulted for day-view rows the mirror misses.
let mirror: any[] = []
try {
// PAGED AND ORDERED like the reservations (2026-09-28 audit): `.limit(3000)` was 1,000 arbitrary rows,
// so assignees and sync badges went missing and day view paid a live Breezeway lookup for each gap.
// A mirror that stopped early still renders (day view falls back to live lookups, as it always did
// on a failed pull) but the snapshot is not cached.
const { rows: bzTasks, truncated: mirrorShort } = await pageRows<any>((a, b) => db.from('breezeway_tasks_sync').select('id,reference_property_id,name,status,scheduled_date,assignees,started_at,finished_at,total_minutes,report_url,linked_reservation_id').eq('type_department', 'housekeeping').gte('scheduled_date', addDays(start, -14)).lte('scheduled_date', addDays(end, 3)).order('scheduled_date').order('id').range(a, b), 8)
if (mirrorShort) { partial = true; console.error('schedule: mirror read stopped early') }
// The board is departure cleans ONLY. isDepartureCleanName is the single shared rule — see
// lib/breezeway.ts for why the old /depart|clean|turn/ let an oven clean onto the scheduler.
mirror = (bzTasks || []).filter((t: any) => isDepartureCleanName(t.name) && !/cancel|delet/i.test(String(t.status || '')))
} catch (e) { partial = true; console.error('schedule: mirror pull failed', e) }

let enrichedOk = 0
// MIRROR-FIRST (both views): same-day task match from breezeway_tasks_sync — instant, no API.
if (mirror.length && cleans.length) {
for (const c of cleans) {
const mt = mirror.find((t: any) => String(t.reference_property_id) === c.listingId && String(t.scheduled_date).slice(0, 10) === c.date)
if (!mt) continue
c.syncStatus = 'synced'
c.breezewayTaskId = String(mt.id)
c.breezewayReportUrl = mt.report_url ? String(mt.report_url) : null
c.taskStatus = mt.finished_at ? 'completed' : mt.started_at ? 'in_progress' : 'created'
        c.cleanMinutes = (mt.total_minutes != null && Number.isFinite(Number(mt.total_minutes)) && Number(mt.total_minutes) > 0) ? Number(mt.total_minutes) : null
const ppl = Array.isArray(mt.assignees) ? mt.assignees : []
if (ppl.length) { c.assignedIds = ppl.map((p: any) => Number(p.id)).filter((n: number) => Number.isFinite(n)); c.assignedNames = ppl.map((p: any) => String(p.name || '')).filter(Boolean) }
enrichedOk++
}
}
// DAY view: live-API lookup ONLY for cleans the mirror didn't cover (usually a handful, not all 30+).
if (view === 'day' && breezewayConfigured() && cleans.length) {
const pending = cleans.filter(c => c.syncStatus === undefined && c.date === anchor && !c.guestyOnly)
const CONC = 8
for (let i = 0; i < pending.length; i += CONC) {
await Promise.all(pending.slice(i, i + CONC).map(async c => {
try {
// One retry per row - a transient API/token blip must never blank an assignee on the board.
let tasks: Awaited<ReturnType<typeof listPropertyHousekeeping>> = []
try { tasks = await listPropertyHousekeeping(c.listingId, c.date, c.date) } catch { await new Promise(res => setTimeout(res, 600)); tasks = await listPropertyHousekeeping(c.listingId, c.date, c.date) }
const clean = pickDepartureClean(tasks, c.date)
              c.syncStatus = clean ? 'synced' : 'guesty-only'
c.breezewayTaskId = clean && clean.id ? String(clean.id) : null
c.breezewayReportUrl = clean && (clean as any).report_url ? String((clean as any).report_url) : null
if (clean) c.taskStatus = (clean as any).finished_at ? 'completed' : (clean as any).started_at ? 'in_progress' : 'created'
if (clean) { const _tm = Number((clean as any).total_minutes); c.cleanMinutes = (Number.isFinite(_tm) && _tm > 0) ? _tm : null }
enrichedOk++
const ppl = (clean as any)?.assignees as { id: number | null; name: string | null }[] | undefined
if (ppl && ppl.length) {
c.assignedIds = ppl.map(p => Number(p.id)).filter(n => Number.isFinite(n))
c.assignedNames = ppl.map(p => String(p.name || '')).filter(Boolean)
}
} catch (e) { console.error('schedule: live task lookup failed', e) }
}))
}
}

// If EVERY Breezeway lookup failed (token rate-limited on a cold lambda), this snapshot has no
// assignees/sync badges - so it is not cached, and the very next load recomputes enriched. (This
// used to call revalidateTag here, which Next refuses inside a cached function — it never ran.)
if (view === 'day' && breezewayConfigured() && cleans.length && enrichedOk === 0) partial = true

// Block-aware: reflect cleans a user moved to the next day (schedule_blocks: listing_id, orig_date, blocked_until).
    try {
      const { data: blocks } = await db.from('schedule_blocks').select('listing_id,orig_date,blocked_until').lte('orig_date', end).gte('blocked_until', start)
      const blk = (blocks || []) as any[]
      // BREEZEWAY IS SOURCE OF TRUTH: if the actual task is back on the ORIGINAL day (moved back in
      // Breezeway, cleaned there, or the app-move was reversed), the local block is STALE — drop it so
      // the clean follows Breezeway instead of showing a phantom on the moved-to day.
      const _blk = blk.filter((b: any) => !mirror.some((t: any) => String(t.reference_property_id) === String(b.listing_id) && String(t.scheduled_date).slice(0, 10) === String(b.orig_date)))
      if (_blk.length) {
        for (let i = cleans.length - 1; i >= 0; i--) {
          const c = cleans[i]
          const b = _blk.find(x => String(x.listing_id) === c.listingId && String(x.orig_date) === c.date)
          if (b) {
            const bu = String(b.blocked_until)
            if (bu >= start && bu <= end) { c.blockedFrom = c.date; c.date = bu; c.blocked = true; c.sameDayTurn = false }
            else { cleans.splice(i, 1) }
          }
        }
        const incoming = _blk.filter(b => { const bu = String(b.blocked_until); return bu >= start && bu <= end && !cleans.some(c => c.blocked && c.listingId === String(b.listing_id) && c.date === bu) })
        if (incoming.length) {
          const ids = Array.from(new Set(incoming.map(b => String(b.listing_id))))
          let minD = incoming[0].orig_date, maxD = incoming[0].orig_date
          for (const b of incoming) { if (b.orig_date < minD) minD = b.orig_date; if (b.orig_date > maxD) maxD = b.orig_date }
          const { data: srcRes } = await db.from('guesty_reservations').select('listing_id,listing_name,guest_name,check_out,nights,status').in('listing_id', ids).gte('check_out', minD).lt('check_out', addDays(String(maxD), 1))
          for (const b of incoming) {
            const oid = String(b.orig_date)
            const r: any = (srcRes || []).find((x: any) => String(x.listing_id) === String(b.listing_id) && String(x.check_out).slice(0, 10) === oid)
            const id = String(b.listing_id); const m = meta[id]
            cleans.push({
              listingId: id, unit: m?.name || r?.listing_name || 'Unit', ...placeOf(m, r?.listing_name), hub: m?.hub || 'Other',
              city: m?.city || null, lat: m?.lat ?? null, lng: m?.lng ?? null,
              date: String(b.blocked_until), guestOut: r?.guest_name || null, nights: r?.nights ?? null, bedrooms: m?.bedrooms ?? null,
              checkInTime: m?.checkIn || null, checkOutTime: m?.checkOut || null, sameDayTurn: false, nextArrival: null,
              doorCode: m?.doorCode || null, cleaningTime: m?.cleaningTime || null,
              vendor: m?.vendor || null, assignedIds: [], assignedNames: [], blocked: true, blockedFrom: oid, cleaningFee: m?.listFee ?? null, feeSource: m?.listFee ? 'listing' : null,
            })
          }
        }
      }
    } catch (e) { console.error('schedule: blocks pass failed', e) }

    // BLOCKED/MOVED rows are built AFTER the mirror pass above, so they always rendered with empty
    // assignees even when the Breezeway task (moved to the new date) was assigned. Re-match them
    // against the mirror on their NEW date so the clean keeps its task + cleaner.
    if (mirror.length) {
      for (const c of cleans) {
        if (!c.blocked || c.breezewayTaskId) continue
        const mt = mirror.find((t: any) => String(t.reference_property_id) === c.listingId && String(t.scheduled_date).slice(0, 10) === c.date)
        if (!mt) continue
        c.syncStatus = 'synced'
        c.breezewayTaskId = String(mt.id)
        c.breezewayReportUrl = mt.report_url ? String(mt.report_url) : null
        c.taskStatus = mt.finished_at ? 'completed' : mt.started_at ? 'in_progress' : 'created'
        c.cleanMinutes = (mt.total_minutes != null && Number.isFinite(Number(mt.total_minutes)) && Number(mt.total_minutes) > 0) ? Number(mt.total_minutes) : null
        const ppl = Array.isArray(mt.assignees) ? mt.assignees : []
        if (ppl.length) { c.assignedIds = ppl.map((p: any) => Number(p.id)).filter((n: number) => Number.isFinite(n)); c.assignedNames = ppl.map((p: any) => String(p.name || '')).filter(Boolean) }
      }
    }

    // MOVED CLEANS (Jon's rule): departure cleans get moved between days (Block button or edits in
// Breezeway), so a day's real workload = what Breezeway actually has scheduled. Reconcile BOTH ways
// against the breezeway_tasks_sync mirror (kept live by webhooks):
// (a) a 'guesty-only' row whose task lives on ANOTHER day -> mark synced + taskDate + assignee;
// (b) a task scheduled on a day with no matching checkout -> add it as a row on its real day.
try {
const extendedTaskIds = new Set<string>()
      const movedIns: Clean[] = []
for (const c of cleans) {
if (c.syncStatus !== 'guesty-only') continue
const _all = mirror.filter((t: any) => String(t.reference_property_id) === c.listingId && String(t.scheduled_date).slice(0, 10) !== c.date)
const _cands = _all.filter((t: any) => !t.finished_at)
// Reservation link is TRUTH: prefer the task tied to THIS reservation; then unlinked tasks; a task
// linked to a DIFFERENT reservation is someone else's clean and must never be borrowed.
const _rid = c.reservationId ? String(c.reservationId) : ''
const _pick = (list: any[]) => list.length ? list.reduce((a: any, b: any) => Math.abs(+new Date(String(b.scheduled_date).slice(0, 10)) - +new Date(c.date)) < Math.abs(+new Date(String(a.scheduled_date).slice(0, 10)) - +new Date(c.date)) ? b : a) : null
const _byRes = _rid ? _cands.find((t: any) => String(t.linked_reservation_id || '') === _rid) : null
const mv = _byRes || _pick(_cands.filter((t: any) => !t.linked_reservation_id)) || (_rid ? null : _pick(_cands))
if (!mv) {
          // EXTENSION even when the old clean was already COMPLETED (mid-stay clean or closed by
          // mistake): the reservation extended past a finished task -> tag it, keep Push available.
          const doneRes = _rid ? _all.find((t: any) => t.finished_at && String(t.linked_reservation_id || '') === _rid && String(t.scheduled_date).slice(0, 10) < c.date) : null
          if (doneRes) { c.extended = true; c.extendedFrom = String(doneRes.scheduled_date).slice(0, 10) }
          continue
        }
const mvDate = String(mv.scheduled_date).slice(0, 10)
const ppl = Array.isArray(mv.assignees) ? mv.assignees : []
const mvIds = ppl.map((p: any) => Number(p.id)).filter((n: number) => Number.isFinite(n))
const mvNames = ppl.map((p: any) => String(p.name || '')).filter(Boolean)
if (mvDate < c.date) {
          c.extended = true
          c.extendedFrom = mvDate
          c.syncStatus = 'synced'
          c.breezewayTaskId = String(mv.id)
          c.breezewayReportUrl = mv.report_url ? String(mv.report_url) : null
          c.cleanMinutes = (mv.total_minutes != null && Number(mv.total_minutes) > 0) ? Number(mv.total_minutes) : null
          if (mvIds.length) c.assignedIds = mvIds
          if (mvNames.length) c.assignedNames = mvNames
          extendedTaskIds.add(String(mv.id))
          continue
        }
        const mvStatus: any = mv.finished_at ? 'completed' : mv.started_at ? 'in_progress' : 'created'
const mvReport = mv.report_url ? String(mv.report_url) : null
const mvTaskId = String(mv.id)
c.syncStatus = 'synced'
c.taskDate = mvDate
c.breezewayTaskId = mvTaskId
c.taskStatus = mvStatus
c.breezewayReportUrl = mvReport
c.movedTo = mvDate
c.cleanMinutes = (mv.total_minutes != null && Number(mv.total_minutes) > 0) ? Number(mv.total_minutes) : null
movedIns.push({ ...c, date: mvDate, movedTo: null, movedFrom: c.date, ghost: false, syncStatus: 'synced', breezewayTaskId: mvTaskId, taskStatus: mvStatus, breezewayReportUrl: mvReport, assignedIds: mvIds.length ? mvIds : c.assignedIds, assignedNames: mvNames.length ? mvNames : c.assignedNames })
}
cleans.push(...movedIns)
let _resById: Record<string, { guest: string | null; checkout: string }> = {}
try {
const _rids = Array.from(new Set(mirror.map((t: any) => t.linked_reservation_id).filter(Boolean).map((x: any) => String(x))))
if (_rids.length) {
const { data: _rr } = await db.from('guesty_reservations').select('id,guest_name,check_out').in('id', _rids)
for (const _r of (_rr || []) as any[]) _resById[String(_r.id)] = { guest: _r.guest_name || null, checkout: String(_r.check_out || '').slice(0, 10) }
}
} catch (e) { console.error('schedule: reservation hydrate failed', e) }
for (const t of mirror) {
      if (extendedTaskIds.has(String(t.id))) continue
const d = String(t.scheduled_date).slice(0, 10)
if (d < start || d > end) continue
if (t.finished_at && d > today) continue
const id = String(t.reference_property_id || '')
if (!id || cleans.some(c => c.listingId === id && (c.date === d || c.taskDate === d))) continue
const m2 = meta[id]
if (!m2) continue
const ppl = Array.isArray(t.assignees) ? t.assignees : []
const _lr: any = t.linked_reservation_id ? _resById[String(t.linked_reservation_id)] : null
const _co = (_lr && _lr.checkout) ? String(_lr.checkout) : null
const _extTo = (_co && _co > d) ? _co : null // guest's CURRENT checkout is AFTER this clean's day = they EXTENDED past it (tag Extended, not Moved-to-today)
cleans.push({ listingId: id, unit: m2.name, market: m2.market, unplaced: m2.unplaced, hub: m2.hub, date: d, guestOut: _lr ? _lr.guest : null, movedFrom: (_co && _co < d) ? _co : null, extended: !!_extTo, extendedFrom: _extTo, nights: null, bedrooms: m2.bedrooms ?? null, checkInTime: m2.checkIn || null, checkOutTime: m2.checkOut || null, sameDayTurn: false, nextArrival: null, doorCode: m2.doorCode || null, cleaningTime: m2.cleaningTime || null, vendor: m2.vendor || null, assignedIds: ppl.map((p: any) => Number(p.id)).filter((n: number) => Number.isFinite(n)), assignedNames: ppl.map((p: any) => String(p.name || '')).filter(Boolean), syncStatus: 'synced', breezewayTaskId: String(t.id), breezewayReportUrl: t.report_url ? String(t.report_url) : null, taskStatus: t.finished_at ? 'completed' : t.started_at ? 'in_progress' : 'created', cleanMinutes: (t.total_minutes != null && Number(t.total_minutes) > 0) ? Number(t.total_minutes) : null, bzOnly: !_lr, cleaningFee: m2.listFee ?? null, feeSource: m2.listFee ? 'listing' : null })
}
} catch (e) { console.error('schedule: moved-reconcile failed', e) }

// CALENDAR TRUTH (day view): when a clean was MOVED or tagged EXTENDED, ask the Guesty calendar
// what actually covers the gap \u2014 a reservation (guest still in-house / extended) or a BLOCK
// (owner hold / maintenance). Distinguishes "guest extended" from "unit blocked" at a glance.
if (view === 'day') {
  try {
    const wants = cleans.filter(c => (c.movedTo || c.extended) && c.listingId).slice(0, 8)
    const byListing = Array.from(new Set(wants.map(c => c.listingId)))
    const calCache: Record<string, any[]> = {}
    await Promise.allSettled(byListing.map(async id => {
      const lo = addDays(start, -14), hi = addDays(end, 3)
      try { calCache[id] = await getListingCalendar(id, lo, hi) } catch { calCache[id] = [] }
    }))
    for (const c of wants) {
      const days = calCache[c.listingId] || []
      if (!days.length) continue
      const from = c.movedTo ? c.date : (c.extendedFrom && c.extendedFrom < c.date ? c.extendedFrom : c.date)
      const to = c.movedTo ? c.movedTo : c.date
      if (!(from < to)) continue
      let blocked = 0, booked = 0
      for (const dY of days) {
        const dd = String((dY as any).date || '').slice(0, 10)
        if (!dd || dd < from || dd >= to) continue
        const bl = (dY as any).blocks || {}
        if (bl.r || /booked|reserved/i.test(String((dY as any).status || ''))) booked++
        else if (bl.m || bl.o || bl.b || bl.bd || /unavailable|blocked/i.test(String((dY as any).status || ''))) blocked++
      }
      ;(c as any).calNote = blocked > 0 && booked === 0 ? 'blocked' : booked > 0 ? 'booked' : 'open'
    }
  } catch (e) { console.error('schedule: calendar-truth failed', e) }
}

// MANUAL CLEANS: tasks added from the board (create-clean logs them). Breezeway is a co-source
// of truth, so board-added tasks show on the calendar even without a Guesty checkout.
try {
const { data: manual } = await db.from('schedule_manual_cleans').select('listing_id,date,breezeway_task_id').gte('date', start).lte('date', end)
// A LOGGED MANUAL CLEAN FOLLOWS ITS TASK (Jon, 2026-12-23: "the team deleted it and it still showing"). The log row
// keeps the day it was added; when its Breezeway task is deleted, or moved to another day, the row is a ghost.
const _mIds = ((manual || []) as any[]).map(r => String(r.breezeway_task_id || '')).filter(Boolean)
const _mTask = new Map<string, { status: string; date: string }>()
if (_mIds.length) {
  const { data: _mt } = await db.from('breezeway_tasks_sync').select('id,status,scheduled_date').in('id', _mIds)
  for (const t of (_mt || []) as any[]) _mTask.set(String(t.id), { status: String(t.status || ''), date: String(t.scheduled_date || '').slice(0, 10) })
}
for (const mr of (manual || []) as any[]) {
const id = String(mr.listing_id); const d = String(mr.date).slice(0, 10)
const _t = mr.breezeway_task_id ? _mTask.get(String(mr.breezeway_task_id)) : null
if (_t && (/delet|cancel/i.test(_t.status) || (_t.date && _t.date !== d))) continue
if (cleans.some(c => c.listingId === id && c.date === d)) continue
const m = meta[id]
cleans.push({ listingId: id, unit: m?.name || 'Unit', ...placeOf(m, null), hub: m?.hub || 'Other', date: d, guestOut: null, nights: null, bedrooms: m?.bedrooms ?? null, checkInTime: m?.checkIn || null, checkOutTime: m?.checkOut || null, sameDayTurn: false, nextArrival: null, doorCode: m?.doorCode || null, cleaningTime: m?.cleaningTime || null, vendor: m?.vendor || null, assignedIds: [], assignedNames: [], syncStatus: 'synced', breezewayTaskId: mr.breezeway_task_id ? String(mr.breezeway_task_id) : null, manual: true, cleaningFee: m?.listFee ?? null, feeSource: m?.listFee ? 'listing' : null })
}
} catch (e) { console.error('schedule: manual cleans pass failed', e) }
// MISSING CLEAN: a confirmed Guesty checkout with NO Breezeway departure task on any
// day (same-day + cross-day matching both failed) = the clean was never scheduled.
for (const c of cleans) { if (c.syncStatus === 'guesty-only' && c.guestOut && !c.vendor && c.date >= today && c.date <= addDays(today, 14)) c.missing = true }
// WALK-IN RISK: departure clean scheduled while a confirmed guest is still in-house
// through that day (arrived before, checks out after) = cleaning an occupied unit.
for (const c of cleans) { if (!c.date || c.vendor) continue; const occ = (outs || []).some((r: any) => { const st = String(r.status || '').toLowerCase(); if (!(st.includes('confirm') || st.includes('check'))) return false; if (String(r.listing_id) !== c.listingId) return false; const ci = String(r.check_in || '').slice(0, 10); const co = String(r.check_out || '').slice(0, 10); return !!ci && !!co && ci < c.date && co > c.date; }); if (occ) c.walkInRisk = true }

const dayList: string[] = []
for (let d = start; d <= end; d = addDays(d, 1)) dayList.push(d)
// DEDUPE by listingId+date: the moved/orphan/manual passes can re-add a clean already present from
// the checkout loop, producing duplicate rows that COLLIDE React keys on the board (ghost rows that
// leak across market tabs). Keep the richest copy (a row with a Breezeway task + assignee wins).
{
  const _byKey = new Map<string, Clean>()
  const _score = (x: Clean) => (x.breezewayTaskId ? 2 : 0) + ((x.assignedNames && x.assignedNames.length) ? 1 : 0)
  for (const c of cleans) { const kk = c.listingId + '__' + c.date; const ex = _byKey.get(kk); if (!ex || _score(c) > _score(ex)) _byKey.set(kk, c) }
  const _dedup = Array.from(_byKey.values())
  cleans.length = 0
  for (const c of _dedup) cleans.push(c)
}
const days = dayList.map(date => {
const dayCleans = cleans.filter(c => c.date === date).sort((a, b) => (b.sameDayTurn ? 1 : 0) - (a.sameDayTurn ? 1 : 0) || a.hub.localeCompare(b.hub) || a.unit.localeCompare(b.unit))
const markets: Record<string, Clean[]> = {}
for (const m of MARKETS) markets[m] = dayCleans.filter(c => c.market === m)
const d = new Date(date + 'T12:00:00')
return { date, dow: DAYLABEL[d.getDay()], count: dayCleans.filter((c) => !c.movedTo).length, additional: mirror.filter((t: any) => String(t.scheduled_date || '').slice(0, 10) === date && !String(t.name || '').toLowerCase().includes('departure')).length, markets }
})

// NEW ARRIVALS WITH NO CLEAN ROW: a unit that was sitting empty and got booked for tonight has no
// departure clean, so no row to hang a badge on — but it is exactly the booking nobody has seen.
const newArrivals: { id: string; listingId: string; unit: string; market: string; date: string; guest: string | null; nights: number | null; bookedAt: string; arrivalTime: string | null; vendor: string | null }[] = []
{
  const _onRows = new Set<string>()
  for (const c of cleans) if (c.newBooking) _onRows.add(c.newBooking.id)
  // Only the day(s) on the board: for a later day there is no row here to say whether a clean covers it.
  const _hi = end
  const _seenArr = new Set<string>()
  for (const r of (ins || [])) {
    if (!LIVE.test(str((r as any).status))) continue
    const ci = str((r as any).check_in).slice(0, 10)
    if (!ci || ci < start || ci > _hi || !inNewWindow(ci)) continue
    const rid = str((r as any).id); const bookedAt = str((r as any).created_at)
    if (!rid || !bookedAt || !isFresh(bookedAt) || _onRows.has(rid) || _seenArr.has(rid)) continue
    _seenArr.add(rid)
    const lid = String((r as any).listing_id); const m = meta[lid]
    const n = Number((r as any).nights)
    newArrivals.push({ id: rid, listingId: lid, unit: m?.name || 'Unit', market: placeOf(m, null).market, date: ci, guest: str((r as any).guest_name) || null, nights: Number.isFinite(n) ? n : null, bookedAt, arrivalTime: m?.checkIn || null, vendor: m?.vendor || null })
  }
  newArrivals.sort((a, b) => a.date.localeCompare(b.date) || a.unit.localeCompare(b.unit))
}

let housekeepers: { id: number; name: string; region: string | null }[] = []
if (breezewayConfigured()) {
try {
const people = await listBreezewayPeople()
housekeepers = people.filter(p => p.departments.length === 0 || p.departments.includes('housekeeping')).map(p => ({ id: p.id, name: p.name, region: p.region })).sort((a, b) => a.name.localeCompare(b.name))
} catch (e) { console.error('schedule: people list failed', e) }
}

const snapshot = {
ok: true, view, today, weekStart: start, weekEnd: end, longStayNights: LONG_STAY,
prev: view === 'day' ? addDays(start, -1) : addDays(start, -7),
next: view === 'day' ? addDays(start, 1) : addDays(start, 7),
totals: { cleans: cleans.filter((c) => !c.movedTo).length, feeTotal: cleans.filter(c => !c.movedTo && !c.vendor).reduce((s, c) => s + (c.cleaningFee || 0), 0), byMarket: MARKETS.map(m => ({ market: m, count: cleans.filter(c => c.market === m && !c.movedTo && !c.vendor).length, fee: cleans.filter(c => c.market === m && !c.movedTo && !c.vendor).reduce((s, c) => s + (c.cleaningFee || 0), 0) })) },
days, housekeepers, newArrivals, breezeway: breezewayConfigured(),
syncedAt: new Date().toISOString(),
}
// A PARTIAL SNAPSHOT IS SHOWN, NEVER SHARED. Throwing is how a value is kept out of unstable_cache;
// the caller below catches it and serves this one viewer the snapshot all the same.
if (partial) { const e: any = new Error('schedule snapshot not cached: partial read'); e.uncachedSchedule = snapshot; throw e }
return snapshot
}, ['schedule-v3'], { tags: ['schedule'], revalidate: 300 })

// The two uncached reads (saved picks, never-assign list) do not depend on the build: they start
// now and run alongside it instead of one after the other once it is done.
const stagedRead = Promise.resolve(supabaseAdmin().from('schedule_staged').select('*').gte('date', start).lte('date', end)).catch((e: any) => ({ data: null, error: e }))
const guardRead = import('@/lib/never-assign').then(m => m.neverAssignGuard()).catch((e: any) => { console.error('schedule: never-assign filter failed', e); return null })
let payload: any
const _tc = Date.now()
try { payload = await compute(view, start, end, today, vendorKey, LONG_STAY) }
catch (e: any) { if (e && e.uncachedSchedule) payload = e.uncachedSchedule; else throw e }
mark('build', _tc)
const _to = Date.now()
// LIVE staged-assignment overlay (uncached): server-saved cleaner picks survive refresh/tab-switch
  try {
    const { data: staged, error: stagedErr } = await stagedRead as any
    if (stagedErr) throw stagedErr
    if (staged && staged.length && payload && Array.isArray((payload as any).days)) {
      const smap = new Map<string, any>()
      for (const r of staged) { if (r && r.cleaner_id != null) smap.set(String(r.listing_id) + '|' + String(r.date).slice(0, 10), r) }
      if (smap.size) {
        for (const day of (payload as any).days) {
          const mk = day && day.markets
          if (!mk) continue
          for (const key of Object.keys(mk)) {
            for (const c of ((mk[key] || []) as any[])) {
              const hit = smap.get(String(c.listingId) + '|' + String(c.date).slice(0, 10))
              // A pick staged before the clean was moved to another day belongs to no one now (2026-12-23).
              if (hit && !c.movedTo) {
                // The main pick, then its helpers (migration 239; absent columns read as none).
                const hIds = Array.isArray(hit.helper_ids) ? hit.helper_ids.map(Number).filter((n: number) => Number.isFinite(n) && n > 0) : []
                const hNames = Array.isArray(hit.helper_names) ? hit.helper_names.map(String) : []
                c.assignedIds = [Number(hit.cleaner_id), ...hIds]
                c.assignedNames = hit.cleaner_name ? [String(hit.cleaner_name), ...hIds.map((_: number, i: number) => hNames[i] || '')] : c.assignedNames
                c.staged = true
              }
            }
          }
        }
      }
    }
  } catch (e) { console.error('schedule: staged overlay failed', e) }
  // NEVER ASSIGN (lib/never-assign, Jon 2026-09-30): `housekeepers` is the Scheduler's assign picker,
  // the suggester's crew, the week planner's team and Eve's shadow scheduler — anyone on the list is
  // taken out here, after the cache, so a change to the list applies on the next load. The cleans
  // themselves keep whoever Breezeway says is on them (assignedNames): history is not rewritten.
  try {
    const g = await guardRead
    if (g && g.active && payload && Array.isArray((payload as any).housekeepers)) (payload as any).housekeepers = g.keepPeople((payload as any).housekeepers)
  } catch (e) { console.error('schedule: never-assign filter failed', e) }
  // MORE THAN ONE PERSON PER CLEAN (lib/crew-share, Jon 12-15): the board shows "+ helper" only while this is on.
  try { if (payload) (payload as any).multiAssign = readMultiAssign(await getSetting<any>(MULTI_ASSIGN_KEY, null)).enabled } catch { /* off */ }
  mark('overlay', _to)
  return payload
}
