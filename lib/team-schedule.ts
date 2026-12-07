import 'server-only'
// THE WEEKLY PLANNER — who works which days, and what is on their day, BY MARKET.
//
// Jon, 2026-08-21: "a team schedule one, by market. So Broward and Miami. This will show the days
// they work and the scheduled cleans" · "this is the weekly planner: the schedule AND the daily
// assignments, should be both and by market" · "no vendor cleans should show, unless a HK is
// assigned" · "have the same tags, like long stay, big arrival, those things so they can see and
// plan their day".
//
// ONE payload, TWO renderings. The planner (person x day grid) and the daily assignments (a day,
// broken down by person) are the same jobs looked at from different angles, so this builds the
// jobs once and lets the UI pivot. A second endpoint would be a second set of numbers to keep in
// agreement, and this codebase has been bitten by that more than once.
//
// THE VENDOR RULE: a vendor building is cleaned by a vendor company, and their work is not our
// team's day. So Vendor-market jobs are dropped — UNLESS one of our people is assigned to it, in
// which case it is that person's job and belongs on their row. Practically: a vendor task with no
// assignee never appears anywhere.
//
// IT JOINS THE ROSTER YOU ALREADY KEEP. `team_schedule` (week_start + market -> doc.members and
// doc.cells['<name>__<date>'] = Working | On Call | OFF | REQ OFF) is maintained on the Turnover
// Schedule, and it is the real answer to "which days do they work". This file does NOT invent a
// second roster — it reads that one and hangs the Breezeway cleans off it. Which means it can also
// show the two things neither screen could see on its own: somebody marked OFF who has cleans
// assigned, and somebody marked Working with nothing on their day.
//
// NAMES DRIFT AND THAT IS NORMAL. The roster is kept in first names ("Dayrene", "Helem") while
// Breezeway assigns full ones ("Dayrene Mayari", "Helem RODRIGUEZ") — and the spellings disagree
// too ("Mileydis" vs "Mileidis gonzalez"). Left alone, every single person appears twice: once
// rostered with no work and once working with no roster. So every assignee is resolved against
// that market's roster through `nameMatchesRoster` — the same matcher the staffing check uses —
// and the ROSTER spelling wins as the row's identity.
//
// THE TAGS come from the SAME numbers as Slack and the ops brief — `getSlackRules()`, editable at
// /users -> Task automation. There is one definition of "long stay" and one of "big booking", and
// this file does not get to invent its own.
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pageRows } from '@/lib/db-page'
import { marketOf } from '@/lib/segments'
import { getSlackRules } from '@/lib/slack-rules'
import { nameMatchesRoster } from '@/lib/homebase'
import { isDepartureCleanName } from '@/lib/breezeway'
import { getOpsPresets } from '@/lib/app-settings'
import { vendorNameOf } from '@/lib/ops-presets'

export type TagKey = 'long-in' | 'long-out' | 'big' | 'walk-in' | 'same-day' | 'vip'
export type Tag = { key: TagKey; label: string; tone: 'amber' | 'violet' | 'emerald' | 'sky' }

export type Job = {
  id: string
  /** Deep link into the Breezeway task, so a maintenance lead can act rather than just read. */
  url: string
  reportUrl: string | null
  date: string
  unit: string
  listingId: string
  market: string
  task: string
  dept: string
  status: 'done' | 'in progress' | 'scheduled'
  isClean: boolean
  /** The vendor company's label when this unit is vendor-serviced, null when it is our own crew. */
  vendor: string | null
  /**
   * The turnover itself, as opposed to a prep, strip or touch-up that also has "clean" in its name.
   * Same predicate the billing and labor maths use, so a board and an invoice count the same jobs.
   */
  departure: boolean
  tags: Tag[]
}

export type RosterStatus = 'Working' | 'On Call' | 'OFF' | 'REQ OFF' | ''
/** '' = fine. Otherwise the roster and the work disagree, and somebody should look. */
export type Clash = 'off-but-assigned' | 'on-but-empty' | ''

export type Person = {
  name: string
  dept: string
  byDay: Record<string, Job[]>
  roster: Record<string, RosterStatus>
  clashes: Record<string, Clash>
  /** Has work assigned but is on nobody's roster for this market. */
  unrostered: boolean
  daysWorked: number
  daysOn: number
  jobs: number
  cleans: number
}

export type MarketBlock = {
  market: string
  people: Person[]
  perDay: Record<string, { jobs: number; cleans: number; people: number }>
  jobs: number
  cleans: number
}

export type Dept = 'cleaning' | 'maintenance' | 'all'

/**
 * WHOSE CREW (Jon, 2026-09-09: "PT, Capri, Lucerne, Amrit and Botanica are all vendor cleans… this
 * should just be inhouse and vendor in another tab").
 *
 * Until now this planner only knew about vendor MARKETS (north), so five vendor-serviced buildings
 * inside Miami and Broward were being drawn as our own crew's work — the board was overstating what
 * our people are carrying, and the labor beside it was pricing cleans we do not pay for. The vendor
 * buildings were already listed in ops presets and used by the labor P&L, the day sheet and the
 * deadline board; this file simply was not reading that list.
 *
 *   inhouse  our crew only. The default, and what every existing caller wants.
 *   vendor   the vendor-serviced buildings, on their own. Vendor crews rarely carry a Breezeway
 *            assignee — and Botanica has no Breezeway tasks at all — so an unassigned clean at one
 *            of these buildings is filed under the VENDOR'S name rather than dropped, which is the
 *            only way the tab shows the work that is actually happening.
 *   all      both, for anyone who wants the whole picture.
 */
export type Crew = 'inhouse' | 'vendor' | 'all'

export type TeamSchedule = {
  from: string
  to: string
  dept: Dept
  days: { date: string; dow: string; weekend: boolean; today: boolean }[]
  markets: MarketBlock[]
  rules: { longStayNights: number; bigBookingUsd: number }
  counts: { tasksRead: number; vendorDropped: number; unassignedDropped: number; rosterWeeks: number; clashes: number }
  /** True when a task or stay read stopped early (logged): jobs or their tags may be missing. */
  partial: boolean
  generatedAt: string
}

// MARKETS WE DO NOT STAFF OURSELVES. A vendor company cleans these, so their work is not our team's
// day — it only reaches this planner when one of OUR rostered people is on the job, and it lands on
// that person's row in their own market rather than opening a block for a market we have no crew in.
// North was on this list (Jon, 2026-08-21: "north is vendor") and came off it on 2026-12-07 ("lucerne,
// capri and Boynton. We do them inhouse now"): North is our crew's market now, and the one building
// there a vendor still cleans (Amrit) is dropped by the vendor-building list like Park Towers is.
const VENDOR_MARKETS = /vendor/i
function isVendorMarket(mk: string): boolean { return VENDOR_MARKETS.test(mk) }

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const num = (v: any): number => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const DEAD_LISTING = /inactive|disabled|archived|deleted/i

export function ymdET(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
}
export function addDays(iso: string, n: number): string {
  const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10)
}
function dowOf(iso: string): string {
  return new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
}
/** The roster is stored per SUNDAY-starting week, matching components/ScheduleBoard. */
export function sunOf(iso: string): string {
  const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - d.getUTCDay()); return d.toISOString().slice(0, 10)
}
function isWeekend(iso: string): boolean {
  const d = new Date(iso + 'T12:00:00Z').getUTCDay(); return d === 0 || d === 6
}

/**
 * PostgREST caps a response at 1000 rows whatever .limit() says. Everything here is paged — through
 * lib/db-page, on an order with an id tiebreaker (a date alone repeats and skips rows between pages).
 * A page that fails no longer passes for the end of the data: it is logged, and the planner comes
 * back marked `partial`.
 */
async function pageAll(build: (from: number, to: number) => any, maxPages = 12): Promise<{ rows: any[]; truncated: boolean }> {
  const read = await pageRows<any>(build, maxPages)
  if (read.truncated) console.error('[team-schedule] a paged read stopped early — the planner may be missing work')
  return read
}

function deptOf(v: any): string {
  const s = str(v).toLowerCase()
  if (/housekeep|clean/.test(s)) return 'Housekeeping'
  if (/maint|repair/.test(s)) return 'Maintenance'
  if (/inspect/.test(s)) return 'Inspections'
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Other'
}
function statusOf(t: any): Job['status'] {
  const s = str(t.status)
  if (/complet|finish|close|approv/i.test(s) || t.finished_at) return 'done'
  if (/progress|start/i.test(s)) return 'in progress'
  return 'scheduled'
}
/** Assignee names off the Breezeway payload, which stores them as objects or bare strings. */
function assigneesOf(t: any): string[] {
  const a = Array.isArray(t.assignees) ? t.assignees : []
  const out: string[] = []
  for (const x of a) {
    const n = str(x && typeof x === 'object' ? (x.name || [x.first_name, x.last_name].filter(Boolean).join(' ')) : x).trim()
    if (n) out.push(n)
  }
  return out
}

export async function buildTeamSchedule(opts: {
  from?: string
  to?: string
  /** Restrict to these markets. Empty/absent = every market we find. */
  markets?: string[]
  /** Restrict to these listing ids (how a share link scopes itself to a building or an owner). */
  listingIds?: string[]
  /**
   * Which trade this planner is for. Jon, 2026-08-21: "maintenance should be separate link for
   * Broward and Miami" — a cleaner opening the rota should not be reading work orders, and a
   * maintenance lead should not be scrolling past forty cleans to find three repairs.
   */
  dept?: Dept
  /** In-house crew, the vendor-serviced buildings, or both. Defaults to in-house. */
  crew?: Crew
} = {}): Promise<TeamSchedule> {
  const db = supabaseAdmin()
  const today = ymdET(new Date())
  const from = opts.from || today
  const to = opts.to || addDays(from, 13)
  const dept: Dept = opts.dept === 'maintenance' || opts.dept === 'all' ? opts.dept : 'cleaning'
  const crew: Crew = opts.crew === 'vendor' || opts.crew === 'all' ? opts.crew : 'inhouse'
  // The same vendor registry the labor P&L, the day sheet and the 4pm deadline read, so "who cleans
  // this building" has one answer across the app.
  const presets = await getOpsPresets().catch(() => null)
  const vendorList = presets?.vendorBuildings || []
  const rules = await getSlackRules().catch(() => ({ longStayNights: 14, bigBookingUsd: 3000 } as any))
  const LONG = num(rules.longStayNights) || 14
  const BIG = num(rules.bigBookingUsd) || 3000

  // ── units → name + market ───────────────────────────────────────────────────────────────────
  const { data: lRows } = await db.from('guesty_listings').select('id,nickname,title,building,address_city,status').limit(1000) // deliberate cap: one row per listing, ~290 in the portfolio
  const want = opts.listingIds && opts.listingIds.length ? new Set(opts.listingIds.map(str)) : null
  const unit: Record<string, { name: string; market: string; vendor: string | null }> = {}
  const ids: string[] = []
  for (const l of (lRows || []) as any[]) {
    const id = str(l.id)
    if (!id || DEAD_LISTING.test(str(l.status))) continue
    if (want && !want.has(id)) continue
    const name = str(l.nickname || l.title) || 'Unit'
    unit[id] = {
      name, market: marketOf(l.building, l.address_city, name),
      // Match the building first and the nickname second: a unit called "409" gives the matcher
      // nothing, but its building does.
      vendor: vendorNameOf(vendorList, str(l.building)) || vendorNameOf(vendorList, name),
    }
    ids.push(id)
  }
  const wantMarkets = opts.markets && opts.markets.length ? new Set(opts.markets.map(m => m.toLowerCase())) : null

  const days: TeamSchedule['days'] = []
  for (let d = from; d <= to; d = addDays(d, 1)) {
    days.push({ date: d, dow: dowOf(d), weekend: isWeekend(d), today: d === today })
  }

  // ── the work in the window ──────────────────────────────────────────────────────────────────
  // .in() is chunked at 300 ids: a portfolio-wide call is 233 today but a truncated id list is a
  // WRONG answer rather than a slow one, and this app has shipped that bug before.
  let tasks: any[] = []
  let partial = false
  for (let i = 0; i < ids.length; i += 300) {
    const chunk = ids.slice(i, i + 300)
    const got = await pageAll((a, b) => db.from('breezeway_tasks_sync')
      .select('id,reference_property_id,name,status,scheduled_date,assignees,type_department,finished_at,report_url')
      .in('reference_property_id', chunk)
      .gte('scheduled_date', from).lte('scheduled_date', to)
      .order('scheduled_date').order('id').range(a, b))
    if (got.truncated) partial = true
    // Ghosts of moved tasks stay out — the replacement row on the new day is the real one.
    tasks = tasks.concat(got.rows.filter((t: any) => String(t.status || '').toLowerCase() !== 'deleted'))
  }

  // ── the stays that give a job its tags ──────────────────────────────────────────────────────
  // money_total is a real column, never `raw->money` over thousands of rows (statement timeout).
  let res: any[] = []
  for (let i = 0; i < ids.length; i += 300) {
    const chunk = ids.slice(i, i + 300)
    const got = await pageAll((a, b) => db.from('guesty_reservations')
      .select('listing_id,guest_name,guest_email,check_in,check_out,nights,status,source,money_total,created_at')
      .in('listing_id', chunk)
      .gte('check_out', addDays(from, -1)).lte('check_in', addDays(to, 1))
      .order('id').range(a, b))
    if (got.truncated) partial = true
    res = res.concat(got.rows)
  }
  res = res.filter(r => !/cancel|inquir|declin|expir/i.test(str(r.status)))

  // ── THE ROSTER you already keep on the Turnover Schedule ───────────────────────────────────
  // One row per (sunday week, market). A 14-day window spans two or three of them.
  const weekStarts: string[] = []
  for (let d = sunOf(from); d <= to; d = addDays(d, 7)) weekStarts.push(d)
  const roster: Record<string, Record<string, RosterStatus>> = {}   // market|name -> date -> status
  const rosterMembers: Record<string, string[]> = {}                // market -> names
  let rosterWeeks = 0
  try {
    const { data: rs } = await db.from('team_schedule').select('week_start, market, doc').in('week_start', weekStarts).limit(60)
    for (const row of (rs || []) as any[]) {
      const mk = str(row.market)
      if (!mk) continue
      const doc = row.doc && typeof row.doc === 'object' ? row.doc : {}
      const members: string[] = Array.isArray(doc.members) ? doc.members.map(str).filter(Boolean) : []
      const cells: Record<string, any> = doc.cells && typeof doc.cells === 'object' ? doc.cells : {}
      rosterWeeks++
      const seen = rosterMembers[mk] = rosterMembers[mk] || []
      for (const m of members) if (seen.indexOf(m) < 0) seen.push(m)
      // cells are keyed '<name>__<YYYY-MM-DD>'
      for (const k of Object.keys(cells)) {
        const cut = k.lastIndexOf('__')
        if (cut < 0) continue
        const name = k.slice(0, cut)
        const date = k.slice(cut + 2)
        if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to) continue
        const v = str(cells[k]).trim() as RosterStatus
        if (!v) continue
        const key = mk + '|' + name
        ;(roster[key] = roster[key] || {})[date] = v
      }
    }
  } catch { /* the roster is optional — the planner still works off assigned work alone */ }

  // Breezeway spelling -> roster spelling, memoised because the same names repeat across hundreds
  // of tasks. `nameMatchesRoster` returns null when a first name is ambiguous, which is the right
  // answer: better two rows than the wrong person credited with someone else's day.
  const matchCache: Record<string, string> = {}
  function toRosterName(mk: string, name: string): string {
    const key = mk + '|' + name
    if (matchCache[key] !== undefined) return matchCache[key]
    const members = rosterMembers[mk] || []
    const hit = members.length ? nameMatchesRoster(name, members) : null
    return (matchCache[key] = hit || name)
  }

  // VIP is our own layer on top of Guesty, keyed on normalised email (see lib/auto-inspections).
  const vipEmails = new Set<string>()
  try {
    const { data: vips } = await db.from('guest_profiles').select('email').eq('vip', true).limit(1000) // deliberate cap: VIP-flagged guest profiles, set by hand on the Guests tab
    for (const v of (vips || []) as any[]) { const e = str(v.email).trim().toLowerCase(); if (e) vipEmails.add(e) }
  } catch { /* the profile layer is optional */ }

  // Index arrivals and departures by unit+date so tagging a job is a lookup, not a scan.
  const arrAt: Record<string, any[]> = {}
  const depAt: Record<string, any[]> = {}
  for (const r of res) {
    const li = str(r.listing_id)
    const ci = str(r.check_in).slice(0, 10)
    const co = str(r.check_out).slice(0, 10)
    if (ci) (arrAt[li + '|' + ci] = arrAt[li + '|' + ci] || []).push(r)
    if (co) (depAt[li + '|' + co] = depAt[li + '|' + co] || []).push(r)
  }

  function tagsFor(listingId: string, date: string): Tag[] {
    const out: Tag[] = []
    const arrivals = arrAt[listingId + '|' + date] || []
    const departures = depAt[listingId + '|' + date] || []
    if (arrivals.length && departures.length) {
      out.push({ key: 'same-day', label: 'Same-day turn', tone: 'amber' })
    }
    for (const d of departures) {
      if (num(d.nights) >= LONG) { out.push({ key: 'long-out', label: 'Long stay out · ' + num(d.nights) + 'n', tone: 'violet' }); break }
    }
    for (const a of arrivals) {
      if (num(a.nights) >= LONG) { out.push({ key: 'long-in', label: 'Long stay in · ' + num(a.nights) + 'n', tone: 'violet' }); break }
    }
    for (const a of arrivals) {
      if (num(a.money_total) >= BIG) { out.push({ key: 'big', label: 'Big arrival', tone: 'emerald' }); break }
    }
    for (const a of arrivals) {
      if (str(a.created_at) && ymdET(new Date(str(a.created_at))) === today) { out.push({ key: 'walk-in', label: 'Booked today', tone: 'amber' }); break }
    }
    for (const a of arrivals) {
      const e = str(a.guest_email).trim().toLowerCase()
      if (e && vipEmails.has(e)) { out.push({ key: 'vip', label: 'VIP', tone: 'sky' }); break }
    }
    return out
  }

  // ── assemble ────────────────────────────────────────────────────────────────────────────────
  const blocks: Record<string, MarketBlock> = {}
  const byPerson: Record<string, Person> = {}
  let vendorDropped = 0
  let unassignedDropped = 0

  for (const t of tasks) {
    const li = str(t.reference_property_id)
    const u = unit[li]
    if (!u) continue
    // A market filter must not hide a person's own day: a Broward cleaner covering a vendor-serviced
    // unit is still working. Vendor units pass through here and get placed on their home-market row;
    // the block filter at the end is what enforces the requested markets.
    if (wantMarkets && !wantMarkets.has(u.market.toLowerCase()) && !isVendorMarket(u.market)) continue
    // WHOSE CREW IS THIS BUILDING'S. A vendor-serviced building is not our crew's day, so it leaves
    // the in-house board entirely rather than inflating what our people appear to be carrying.
    if (crew === 'inhouse' && u.vendor) { vendorDropped++; continue }
    if (crew === 'vendor' && !u.vendor) continue

    const who = assigneesOf(t)
    const vendorUnit = isVendorMarket(u.market)
    // Nobody assigned means there is no row to put it on. The board at /schedule is where unassigned
    // work gets picked up; a planner about people cannot show work that belongs to nobody. The one
    // exception is the vendor tab: the vendor company is the assignee, whatever Breezeway says.
    if (!who.length) {
      if (u.vendor && crew !== 'inhouse') who.push(u.vendor)
      else { if (vendorUnit) vendorDropped++; else unassignedDropped++; continue }
    }

    const date = str(t.scheduled_date).slice(0, 10)
    if (!date) continue
    const name = str(t.name)
    const jobDept = deptOf(t.type_department)
    // Inspections ride with cleaning: whoever turns the unit is the one who gets walked through it.
    // A CLEANING BOARD SHOWS HOUSEKEEPING. Excluding only Maintenance let Inspections and anything
    // Breezeway files as Other onto the rota — measured 2026-09-10, one Tuesday carried 26 of them:
    // pre-arrival inspections, fob deliveries, quality checks. Real work, all of it, and none of it
    // the cleaning schedule. Housekeeping's own non-turnover jobs (strip and walkthrough, touch-ups)
    // stay, because those are the crew's day.
    if (dept === 'cleaning' && jobDept !== 'Housekeeping') continue
    if (dept === 'maintenance' && jobDept !== 'Maintenance') continue
    const job: Job = {
      id: str(t.id),
      url: 'https://app.breezeway.io/task/' + str(t.id),
      reportUrl: str(t.report_url) || null,
      date, unit: u.name, listingId: li, market: u.market, vendor: u.vendor,
      task: name, dept: jobDept, status: statusOf(t),
      isClean: /clean|turnover|departure/i.test(name),
      departure: isDepartureCleanName(name),
      tags: tagsFor(li, date),
    }

    // WHOSE DAY IS THIS? Try the unit's own market first — people mostly work their own patch —
    // then any other roster we keep. `homeMarket` is where the row lives, which is how a Miami
    // cleaner covering a North unit shows up on their Miami row instead of opening a North block.
    const placements: { market: string; person: string }[] = []
    for (const raw of who) {
      let homeMarket = ''
      let person = raw
      if (!vendorUnit) {
        const own = toRosterName(u.market, raw)
        if (own !== raw) { homeMarket = u.market; person = own }
      }
      if (!homeMarket) {
        for (const mk of Object.keys(rosterMembers)) {
          if (isVendorMarket(mk)) continue
          const hit = toRosterName(mk, raw)
          if (hit !== raw) { homeMarket = mk; person = hit; break }
        }
      }
      // THE VENDOR RULE: on a vendor-serviced unit, only OUR rostered people carry the job through.
      if (vendorUnit && !homeMarket) continue
      placements.push({ market: homeMarket || u.market, person })
    }
    if (!placements.length) { vendorDropped++; continue }

    const touched: Record<string, boolean> = {}
    for (const pl of placements) {
      const key = pl.market + '|' + pl.person
      const p = byPerson[key] = byPerson[key] || { name: pl.person, dept: job.dept, byDay: {}, roster: {}, clashes: {}, unrostered: false, daysWorked: 0, daysOn: 0, jobs: 0, cleans: 0 }
      // Someone doing a clean is Housekeeping even if a stray maintenance ticket came first.
      if (dept !== 'maintenance' && job.dept === 'Housekeeping') p.dept = 'Housekeeping'
      if (dept === 'maintenance') p.dept = 'Maintenance'
      ;(p.byDay[date] = p.byDay[date] || []).push(job)
      p.jobs++; if (job.isClean) p.cleans++
      // A job with two people on it counts once against the market, not twice.
      if (!touched[pl.market]) {
        touched[pl.market] = true
        const block = blocks[pl.market] = blocks[pl.market] || { market: pl.market, people: [], perDay: {}, jobs: 0, cleans: 0 }
        const pd = block.perDay[date] = block.perDay[date] || { jobs: 0, cleans: 0, people: 0 }
        block.jobs++; if (job.isClean) block.cleans++
        pd.jobs++; if (job.isClean) pd.cleans++
      }
    }
  }

  // Everyone on the roster gets a row even with nothing assigned — an empty day for someone marked
  // Working is exactly the thing this screen exists to show.
  // The roster on the Turnover Schedule is a HOUSEKEEPING roster, so it only seeds the cleaning
  // planner. A maintenance planner is built purely from who has work assigned.
  for (const mk of dept === 'maintenance' ? [] : Object.keys(rosterMembers)) {
    if (wantMarkets && !wantMarkets.has(mk.toLowerCase())) continue
    // A vendor market's roster is the vendor's business, and seeding it would put an empty block
    // on the page for a market we have no crew in.
    if (isVendorMarket(mk)) continue
    blocks[mk] = blocks[mk] || { market: mk, people: [], perDay: {}, jobs: 0, cleans: 0 }
    for (const name of rosterMembers[mk]) {
      const key = mk + '|' + name
      byPerson[key] = byPerson[key] || { name, dept: 'Housekeeping', byDay: {}, roster: {}, clashes: {}, unrostered: false, daysWorked: 0, daysOn: 0, jobs: 0, cleans: 0 }
    }
  }

  let clashes = 0
  for (const key of Object.keys(byPerson)) {
    const p = byPerson[key]
    const market = key.slice(0, key.indexOf('|'))
    const name = key.slice(key.indexOf('|') + 1)
    p.roster = roster[key] || {}
    p.unrostered = (rosterMembers[market] || []).indexOf(name) < 0
    p.daysWorked = Object.keys(p.byDay).length
    for (const d of days) {
      const st = p.roster[d.date] || ''
      const n = (p.byDay[d.date] || []).length
      if (/work|on.?call/i.test(st)) p.daysOn++
      // The two disagreements worth a supervisor's attention.
      if (n > 0 && /^off|req/i.test(st)) { p.clashes[d.date] = 'off-but-assigned'; clashes++ }
      // "Marked working with nothing on" only means something once the day is here. Breezeway is
      // assigned a day or two out, so flagging it a fortnight ahead rings every future shift amber
      // and teaches everyone to ignore the ring.
      else if (n === 0 && /^working$/i.test(st) && d.date <= today) { p.clashes[d.date] = 'on-but-empty'; clashes++ }
      else p.clashes[d.date] = ''
    }
    const block = blocks[market]
    if (block) block.people.push(p)
  }
  for (const m of Object.keys(blocks)) {
    const b = blocks[m]
    // Housekeeping first — the cleaning schedule is what this is about — then busiest.
    b.people.sort((x, y) =>
      (x.unrostered ? 1 : 0) - (y.unrostered ? 1 : 0) ||
      (x.dept === 'Housekeeping' ? 0 : 1) - (y.dept === 'Housekeeping' ? 0 : 1) ||
      y.cleans - x.cleans || y.jobs - x.jobs || x.name.localeCompare(y.name))
    for (const d of days) {
      const pd = b.perDay[d.date] = b.perDay[d.date] || { jobs: 0, cleans: 0, people: 0 }
      pd.people = b.people.filter(p => (p.byDay[d.date] || []).length > 0).length
    }
  }

  const ORDER = ['miami', 'broward', 'north']
  const markets = Object.keys(blocks).map(m => blocks[m]).filter(b => !isVendorMarket(b.market) && (!wantMarkets || wantMarkets.has(b.market.toLowerCase())) && (b.jobs > 0 || b.people.length > 0)).sort((a, b) => {
    const ia = ORDER.indexOf(a.market.toLowerCase()); const ib = ORDER.indexOf(b.market.toLowerCase())
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.market.localeCompare(b.market)
  })

  return {
    from, to, dept, days, markets,
    rules: { longStayNights: LONG, bigBookingUsd: BIG },
    counts: { tasksRead: tasks.length, vendorDropped, unassignedDropped, rosterWeeks, clashes },
    partial,
    generatedAt: new Date().toISOString(),
  }
}
