// REVENUE CENTER — the revenue-manager's cockpit. Per-listing performance (occupancy, ADR,
// RevPAR, struggling flags, vacant units) with a full revenue breakdown: gross accommodation,
// net accommodation (after channel fees), cleaning, parking and other fees — switchable lenses.
// Revenue is PRORATED PER NIGHT into the selected range (owner-report convention, reconciles to
// the cent), so a 10-night stay straddling the range only counts its in-range nights. Includes
// prior-period deltas and forward on-the-books pacing (next 30/60/90 days). Confirmed
// reservations only (lib/basis LIVE_STAY_STATUSES — never `closed`).
//
// OWNER NIGHTS (2026-11-09, owner-approved; the same rule as lib/kpi). An owner or friends-and-family
// stay holds the unit, so its nights count in OCCUPANCY and are shown beside it. It is not a sale,
// so ADR = guest room revenue ÷ guest nights and RevPAR = guest room revenue ÷ sellable nights
// (available − owner nights). Money totals still include whatever an owner stay was charged, so
// the waterfall keeps reconciling to the statements. Data: guesty_reservations (raw->money incl. invoiceItems) + guesty_listings.
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { pageRows } from '@/lib/db-page'
import { unstable_cache } from 'next/cache'
import { Shell } from '@/components/Shell'
import { RevenueCenter } from '@/components/RevenueCenter'
import { rollupBuilding } from '@/lib/optimize-score'
import { marketOf } from '@/lib/segments'
import { isOwnerOrFriendsFamily } from '@/lib/owner-audit'
import { bucketFor, familyFor, otaGroupFor } from '@/lib/marketing'
import { LIVE_STAY_STATUSES, channelFeeOf } from '@/lib/basis'
import { isBotanicaListing, splitCleaning } from '@/lib/garden/botanica-rule'

export const dynamic = 'force-dynamic'
// YTD pulls ~3 ranges of reservations incl. raw money JSON - needs more than the default fn timeout.
export const maxDuration = 60

const CONFIRMED = LIVE_STAY_STATUSES
const DEAD = ['inactive', 'disabled', 'archived', 'deleted']
const EXPEDIA_RE = /expedia|hotels\.com|orbitz|egencia|travelocity/
// Standard invoice lines that are NOT guest add-on fees (accommodation/cleaning/taxes/commissions).
const STD_ITEM_RE = /accommodation|cleaning|markup|revenue|host channel|management|commission|tourism|tax|booking fee|marketing|length of stay|verify|resolution|deposit|damage waiver|vat/i

function num(v: any): number { const n = Number(v); return Number.isFinite(n) ? n : 0 }
function daysBetween(a: string, b: string): number {
  const da = Date.parse(a + 'T00:00:00Z'), db = Date.parse(b + 'T00:00:00Z')
  return Math.round((db - da) / 86_400_000)
}
function overlapNights(checkIn: string, checkOut: string, from: string, toExcl: string): number {
  if (!checkIn || !checkOut) return 0
  const s = checkIn > from ? checkIn : from
  const e = checkOut < toExcl ? checkOut : toExcl
  const n = daysBetween(s, e)
  return n > 0 ? n : 0
}
function addDays(iso: string, d: number): string {
  return new Date(Date.parse(iso + 'T00:00:00Z') + d * 86_400_000).toISOString().slice(0, 10)
}

type RawResv = {
  listing_id: string; check_in: string; check_out: string; nights: number
  source: string; money_total: number; fare: number; grossFare: number; cleaningFee: number; hostFee: number; commission: number; items: any[]
  /** Owner or friends-and-family stay (lib/owner-audit) — in occupancy, out of ADR and RevPAR. */
  ownerish: boolean
}

/** The UTC instant of 00:00 in New York on `ymd` — range edges for timestamp columns. */
function etMidnightUtc(ymd: string): string {
  const guess = Date.parse(ymd + 'T05:00:00Z')            // midnight EST
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false }).format(new Date(guess))) % 24
  return new Date(guess - h * 3_600_000).toISOString()    // 1am EDT → back an hour
}

const sleep = (ms: number) => new Promise(res => setTimeout(res, ms))

// Pull confirmed reservations overlapping [from, toExcl). ROBUST: checks the Supabase error on
// every page, retries transient failures, and THROWS if a page keeps failing - so a bad pull
// can never be silently cached as "$0 revenue". Selects flat money fields + invoiceItems only
// (much lighter than the whole raw->money object).
async function pullRange(sb: any, from: string, toExcl: string): Promise<RawResv[]> {
  let all: any[] = []
  for (let i = 0; i < 30; i++) {
    let data: any[] | null = null
    let lastErr: any = null
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await sb
        .from('guesty_reservations')
        .select('listing_id, check_in, check_out, nights, status, source, guest_name, money_total, fare:raw->money->>fareAccommodation, grossFare:raw->money->>fareAccommodationAdjusted, cleaningFee:raw->money->>fareCleaning, hostFee:raw->money->>hostServiceFeeIncTax, hostFeeEx:raw->money->>hostServiceFee, commission:raw->money->>commission, items:raw->money->invoiceItems, tags:raw->tags')
        .in('status', CONFIRMED)
        .gt('check_out', from)
        .lt('check_in', toExcl)
        // ORDERED (2026-09-03): unordered ranges past 1,000 rows repeat/skip stays — YTD did.
        .order('id')
        .range(i * 1000, i * 1000 + 999)
      if (!res.error) { data = res.data || []; break }
      lastErr = res.error
      await sleep(500 * (attempt + 1))
    }
    if (data === null) throw new Error('revenue pull failed (' + from + '..' + toExcl + ' page ' + i + '): ' + String(lastErr && (lastErr.message || lastErr.code) || 'unknown'))
    if (data.length === 0) break
    all = all.concat(data)
    if (data.length < 1000) break
  }
  return all
    .filter((r: any) => r.check_in && r.check_out && r.listing_id)
    .map((r: any) => ({
      listing_id: String(r.listing_id),
      check_in: String(r.check_in).slice(0, 10),
      check_out: String(r.check_out).slice(0, 10),
      nights: Math.max(1, num(r.nights) || daysBetween(String(r.check_in).slice(0, 10), String(r.check_out).slice(0, 10))),
      source: String(r.source || 'other'),
      money_total: num(r.money_total),
      fare: num(r.fare), grossFare: num(r.grossFare), cleaningFee: num(r.cleaningFee),
      // THE ONE NET (lib/basis): the tax-inclusive channel fee, else the plain one.
      hostFee: channelFeeOf(r.hostFee, r.hostFeeEx), commission: num(r.commission),
      items: Array.isArray(r.items) ? r.items : [],
      ownerish: isOwnerOrFriendsFamily(String(r.source || ''), Array.isArray(r.tags) ? r.tags.map((t: any) => String(t)).join(' ') : '', String(r.guest_name || '')),
    }))
}

// ---- Per-channel cancel rate (Channel mix card) -----------------------------------------------
// Folded in from the killed /channels page 2026-08-11; CORRECTED 2026-08-11 evening after the
// first version shipped two dishonest numbers of exactly the kind this audit series exists to kill:
//
//   1. NO MINIMUM SAMPLE. Booking Engine rendered "80% cancel" off ~5 bookings ($299 of revenue).
//      A percentage on a handful of rows is noise wearing a number's clothes.
//   2. OWNER / F&F HOLDS COUNTED AS LOST BUSINESS. prettyChannel folds source='owner' and
//      'manual' into "Direct / Owner", so every released owner or friends-&-family hold landed in
//      the cancel numerator. Those are inventory decisions, not guests walking away — and the
//      codebase already had the law for this (OWNERISH_RE / FF_RE in lib/owner-audit.ts, "their
//      discounts are by design"), it just wasn't imported here. Same law-not-imported theme the
//      audit flagged nine times over.
//
// Both sides of the ratio now come from THIS one query, so numerator and denominator can never
// drift apart: same rows, same filters, same owner/F&F exclusion. Flat columns + one targeted
// raw->tags extraction only (perf law: never select raw over thousands of rows).
// A failed pull returns [] — a missing cancel % is annotation, never a reason to sink revenue.
type ClassRow = { listing_id: string; source: string; cancelled: boolean; ownerish: boolean }

async function pullChannelStatusMix(sb: any, from: string, toExcl: string): Promise<ClassRow[]> {
  let all: any[] = []
  try {
    for (let i = 0; i < 30; i++) {
      const res = await sb
        .from('guesty_reservations')
        .select('listing_id, status, source, guest_name, tags:raw->tags')
        .in('status', [...CONFIRMED, 'canceled', 'cancelled'])
        .gt('check_out', from)
        .lt('check_in', toExcl)
        .order('id')
        .range(i * 1000, i * 1000 + 999)
      if (res.error) return []
      const data = res.data || []
      all = all.concat(data)
      if (data.length < 1000) break
    }
  } catch { return [] }
  return all
    .filter((r: any) => r.listing_id)
    .map((r: any) => {
      const source = String(r.source || 'other')
      const tagBlob = Array.isArray(r.tags) ? r.tags.map((t: any) => String(t)).join(' ') : ''
      const guest = String(r.guest_name || '')
      return {
        listing_id: String(r.listing_id),
        source,
        cancelled: /cancel/i.test(String(r.status || '')),
        ownerish: isOwnerOrFriendsFamily(source, tagBlob, guest),
      }
    })
}

// Below this many real (non-owner/F&F) bookings on a channel in the range, we show no percentage
// at all rather than a number nobody should act on.
const CANCEL_MIN_SAMPLE = 15

// Per-reservation revenue components. grossAccom = fareAccommodationAdjusted (guest-paid room
// rate, before OTA fees - matches PriceLabs). netAccom = grossAccom - hostServiceFeeIncTax: the
// OWNER-STATEMENT "Rental Income" basis, validated to the penny against Guesty owner statements
// (Jun 2026: Vrbo 770.23-45.53=724.70, Airbnb 221.15-54.34=166.81, direct 170-0=170). Do NOT use
// raw netIncome/ownerRevenue - they double-count the Airbnb fee and carry stale formula snapshots.
// commission = Guesty's per-reservation PMC commission (the owner's actual business-model %).
type Comp = { grossAccom: number; netAccom: number; cleaning: number; parking: number; other: number; commission: number }
function componentsOf(r: RawResv): Comp {
  const grossAccom = r.grossFare || r.fare
  const netAccom = grossAccom - r.hostFee
  const commission = r.commission
  const cleaning = r.cleaningFee
  let parking = 0, other = 0
  for (const it of r.items) {
    const t = String((it && (it.title || it.name)) || '').trim()
    if (!t || STD_ITEM_RE.test(t)) continue
    const amt = num(it && it.amount)
    if (amt === 0) continue
    if (/park/i.test(t)) parking += amt
    else other += amt
  }
  return { grossAccom, netAccom, cleaning, parking, other, commission }
}

// Expedia-family channels bundle cleaning into accommodation (arrives cleaning=0). Rebuild each
// unit's modal cleaning fee from non-Expedia bookings and split it out so Net/Gross line up.
function expediaCleaningFix(list: { r: RawResv; c: Comp }[]) {
  const pool: Record<string, Record<string, number>> = {}
  for (const x of list) {
    if (!EXPEDIA_RE.test(x.r.source.toLowerCase()) && x.c.cleaning > 0) {
      const key = String(Math.round(x.c.cleaning))
      const p = pool[x.r.listing_id] = pool[x.r.listing_id] || {}
      p[key] = (p[key] || 0) + 1
    }
  }
  const modal: Record<string, number> = {}
  for (const id of Object.keys(pool)) {
    let best = 0, bestN = 0
    for (const k of Object.keys(pool[id])) { if (pool[id][k] > bestN) { bestN = pool[id][k]; best = Number(k) } }
    modal[id] = best
  }
  for (const x of list) {
    if (EXPEDIA_RE.test(x.r.source.toLowerCase()) && x.c.cleaning === 0) {
      const cl = modal[x.r.listing_id] || 0
      if (cl > 0 && x.c.grossAccom > cl) {
        x.c.cleaning = cl
        x.c.grossAccom -= cl
        if (x.c.netAccom > cl) x.c.netAccom -= cl
      }
    }
  }
}

// Botanica's cleaning fee is room revenue (lib/garden/botanica-rule): it moves from the cleaning line into accommodation,
// so ADR, RevPAR, gross and net all carry it and the total stays the same. Runs after the Expedia split.
function botanicaCleaningIn(list: { r: RawResv; c: Comp }[], bot: Set<string>) {
  for (const x of list) {
    const fee = splitCleaning(x.c.cleaning, bot.has(x.r.listing_id))
    x.c.grossAccom += fee.rent; x.c.netAccom += fee.rent; x.c.cleaning = fee.cleaning
  }
}

export type UnitRow = {
  id: string; name: string; building: string; market: string; owner: string; bedrooms: number | null
  nightsSold: number; occ: number; bookings: number
  // Owner / F&F nights inside nightsSold, and the room revenue of GUEST stays only — what ADR and
  // RevPAR are built from (guestGross ÷ guest nights, guestGross ÷ sellable nights).
  ownerNights: number; guestGross: number
  grossAccom: number; netAccom: number; cleaning: number; parking: number; other: number; commission: number; total: number
  prevOcc: number; prevTotal: number
  // Room revenue and nights for the prior period, and all three for the SAME WEEKDAYS LAST YEAR
  // (range shifted back 364 days), so ADR / RevPAR deltas compare room revenue with room revenue
  // and every headline can be read against last year, not only against the days just before.
  // prevGross / lyGross are GUEST room revenue; the owner nights of each period ride beside them.
  prevGross: number; prevNights: number; prevOwnerNights: number
  lyTotal: number; lyGross: number; lyNights: number; lyOwnerNights: number
  otb30: number // forward on-the-books occupancy next 30 days (0..1)
  flags: string[] // struggling reasons
}

// A daily check for the rev team: what to look at, why, and the concrete action.
export type Rec = {
  severity: 'red' | 'amber' | 'info'
  title: string
  action: string
  // Estimated $/month left on the table (0 for informational checks). Ranked desc in the UI.
  impact: number
  units: { id: string; name: string; impact: number }[]
}

export type RevenueData = {
  from: string; to: string; days: number; currency: string
  activeUnits: number; inactiveUnits: number
  totals: Comp & { total: number; moneyTotal: number }
  nightsSold: number; occupiedNights: number; availableNights: number; bookings: number
  ownerNights: number
  prev: { from: string; to: string; total: number; nightsSold: number; occupiedNights: number; availableNights: number; grossAccom: number }
  // The same weekdays a year earlier (52 weeks back). `ok` is false when that read failed — the
  // page then shows no last-year comparison rather than a comparison against zero.
  ly: { from: string; to: string; ok: boolean }
  otb: { d30: number; d60: number; d90: number; nights30: number; nights60: number; nights90: number; rev30: number }
  // cancelRate is null when the channel had fewer than CANCEL_MIN_SAMPLE real bookings in range —
  // render nothing rather than a percentage computed off a handful of rows.
  channels: {
    name: string; revenue: number; count: number
    cancelled: number; cancelSample: number; ownerHolds: number; cancelRate: number | null
  }[]
  // occ = guest nights ÷ sellable nights and adr = guest room revenue ÷ guest nights, per building.
  buildingAvg: Record<string, { occ: number; adr: number }>
  units: UnitRow[]
  recs: Rec[]
  // Portfolio trend series: total collected revenue + nights sold per day in the range.
  daily: { d: string; rev: number; nights: number }[]
  // Forward on-the-books nights per day for the next 90 days (portfolio).
  fwdDaily: { d: string; nights: number }[]
  // Revenue leakage — refunds/comps logged on guest-issue cards in this window, by building + cause.
  leakage: {
    total: number; count: number; pctOfGross: number
    byBuilding: { building: string; amount: number; count: number }[]
    byCause: { cause: string; amount: number; count: number }[]
  }
}

// ONE CHANNEL VOCABULARY (2026-11-09): the buckets and OTA groups of lib/marketing, which were
// mapped from the real Guesty source values. This card had its own regexes, and they (a) folded
// owner stays and office-keyed bookings into "Direct / Owner", so the direct share could not be
// read off it, and (b) left Orbitz / Travelocity / Hotels.com as stray rows beside "Expedia" while
// the Direct bookings and Sales pages group them as Expedia Group.
function prettyChannel(s: string): string {
  const fam = familyFor(bucketFor(s))
  if (fam === 'direct') return 'Direct'
  if (fam === 'manual') return 'Manual (office)'
  if (fam === 'owner') return 'Owner stays'
  return otaGroupFor(s)
}

export default async function RevenuePage({ searchParams }: { searchParams?: { from?: string; to?: string } }) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const validDate = (s: string | undefined) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null)
  const to = validDate(searchParams?.to) || todayStr
  // Default view = MONTH TO DATE (first of the current month through today).
  const defFrom = to.slice(0, 8) + '01'
  let from = validDate(searchParams?.from) || defFrom
  if (from > to) from = to
  const toExcl = addDays(to, 1)
  const days = daysBetween(from, to) + 1
  const prevFrom = addDays(from, -days)
  // Same weekdays last year: 364 days back, so weekends line up with weekends.
  const lyFrom = addDays(from, -364)
  const lyToExcl = addDays(toExcl, -364)

  const getData = unstable_cache(async (_f: string, _t: string, _today: string): Promise<RevenueData> => {
    const sb = supabaseAdmin()

    const { data: listingRows } = await sb
      .from('guesty_listings')
      .select('id, title, nickname, building, unit, bedrooms, status, address_city')
      .limit(1000) // deliberate cap: one row per listing (every status), ~290
    const listings = (listingRows || []) as any[]

    // Listing -> owner name, from the synced Guesty owners store (app_settings 'guesty_owners').
    const ownerOf: Record<string, string> = {}
    try {
      const { data: ownRow } = await sb.from('app_settings').select('value').eq('key', 'guesty_owners').limit(1)
      const j = ownRow && ownRow[0] && ownRow[0].value ? JSON.parse(ownRow[0].value) : null
      const owners = j && Array.isArray(j.owners) ? j.owners : []
      for (const o of owners) {
        const nm = String(o.name || '').trim()
        for (const lid of (Array.isArray(o.listingIds) ? o.listingIds : [])) {
          if (nm) ownerOf[String(lid)] = nm
        }
      }
    } catch {}
    const active = listings.filter(l => !DEAD.includes(String(l.status || '').toLowerCase()))
      .filter(l => !/\bfull\b/i.test(String(l.nickname || l.title || '')))
    const inactiveUnits = listings.length - active.length

    const [cur, prevR, fwd, statusMix, lyRead] = await Promise.all([
      pullRange(sb, from, toExcl),
      pullRange(sb, prevFrom, from),
      pullRange(sb, todayStr, addDays(todayStr, 90)),
      pullChannelStatusMix(sb, from, toExcl),
      // Last year is a comparison, never a reason to sink the page: a failed read is reported as
      // "no last-year figure", not thrown.
      pullRange(sb, lyFrom, lyToExcl).then(rows => ({ rows, ok: true }), () => ({ rows: [] as RawResv[], ok: false })),
    ])

    const curX = cur.map(r => ({ r, c: componentsOf(r) }))
    const prevX = prevR.map(r => ({ r, c: componentsOf(r) }))
    const lyX = lyRead.rows.map(r => ({ r, c: componentsOf(r) }))
    expediaCleaningFix(curX)
    expediaCleaningFix(prevX)
    expediaCleaningFix(lyX)
    const bot = new Set(listings.filter(isBotanicaListing).map(l => String(l.id)))
    botanicaCleaningIn(curX, bot); botanicaCleaningIn(prevX, bot); botanicaCleaningIn(lyX, bot)

    const activeIds = new Set(active.map(l => String(l.id)))
    const currency = 'USD'

    // ---- per-listing accumulation (prorated per night into the range) ----
    type Acc = { nightsSold: number; ownerNights: number; guestGross: number; bookings: number; grossAccom: number; netAccom: number; cleaning: number; parking: number; other: number; commission: number; moneyTotal: number }
    const blank = (): Acc => ({ nightsSold: 0, ownerNights: 0, guestGross: 0, bookings: 0, grossAccom: 0, netAccom: 0, cleaning: 0, parking: 0, other: 0, commission: 0, moneyTotal: 0 })
    const per: Record<string, Acc> = {}
    const byChannel: Record<string, { count: number; revenue: number }> = {}
    const dayRev: Record<string, number> = {}
    const dayNights: Record<string, number> = {}
    for (const x of curX) {
      if (!activeIds.has(x.r.listing_id)) continue
      const n = overlapNights(x.r.check_in, x.r.check_out, from, toExcl)
      if (n <= 0) continue
      const share = n / x.r.nights
      // Per-day trend: spread the reservation's total evenly across its in-range nights.
      const nightly = (x.c.grossAccom + x.c.cleaning + x.c.parking + x.c.other) / x.r.nights
      let nd = x.r.check_in > from ? x.r.check_in : from
      const nEnd = x.r.check_out < toExcl ? x.r.check_out : toExcl
      while (nd < nEnd) {
        dayRev[nd] = (dayRev[nd] || 0) + nightly
        dayNights[nd] = (dayNights[nd] || 0) + 1
        nd = addDays(nd, 1)
      }
      const a = per[x.r.listing_id] = per[x.r.listing_id] || blank()
      a.nightsSold += n
      a.bookings += 1
      if (x.r.ownerish) a.ownerNights += n
      else a.guestGross += x.c.grossAccom * share
      a.grossAccom += x.c.grossAccom * share
      a.netAccom += x.c.netAccom * share
      a.cleaning += x.c.cleaning * share
      a.parking += x.c.parking * share
      a.other += x.c.other * share
      a.commission += x.c.commission * share
      a.moneyTotal += x.r.money_total * share
      const ch = prettyChannel(x.r.source)
      if (!byChannel[ch]) byChannel[ch] = { count: 0, revenue: 0 }
      byChannel[ch].count += 1
      byChannel[ch].revenue += (x.c.grossAccom + x.c.cleaning + x.c.parking + x.c.other) * share
    }

    // Prior period per listing (occupancy + total revenue only)
    const prevPer: Record<string, { nights: number; total: number; gross: number; owner: number }> = {}
    let prevTotalAll = 0, prevNights = 0, prevGross = 0
    for (const x of prevX) {
      if (!activeIds.has(x.r.listing_id)) continue
      const n = overlapNights(x.r.check_in, x.r.check_out, prevFrom, from)
      if (n <= 0) continue
      const share = n / x.r.nights
      const tot = (x.c.grossAccom + x.c.cleaning + x.c.parking + x.c.other) * share
      const p = prevPer[x.r.listing_id] = prevPer[x.r.listing_id] || { nights: 0, total: 0, gross: 0, owner: 0 }
      p.nights += n; p.total += tot
      if (x.r.ownerish) p.owner += n
      else p.gross += x.c.grossAccom * share
      prevTotalAll += tot; prevNights += n; prevGross += x.c.grossAccom * share
    }

    // Same weekdays last year per listing — the same proration, over [lyFrom, lyToExcl).
    const lyPer: Record<string, { nights: number; total: number; gross: number; owner: number }> = {}
    for (const x of lyX) {
      if (!activeIds.has(x.r.listing_id)) continue
      const n = overlapNights(x.r.check_in, x.r.check_out, lyFrom, lyToExcl)
      if (n <= 0) continue
      const share = n / x.r.nights
      const p = lyPer[x.r.listing_id] = lyPer[x.r.listing_id] || { nights: 0, total: 0, gross: 0, owner: 0 }
      p.nights += n
      p.total += (x.c.grossAccom + x.c.cleaning + x.c.parking + x.c.other) * share
      if (x.r.ownerish) p.owner += n
      else p.gross += x.c.grossAccom * share
    }

    // Forward on-the-books nights per listing (30/60/90) + per-day booked curve
    const fwd30: Record<string, number> = {}
    const fwdDayN: Record<string, number> = {}
    let n30 = 0, n60 = 0, n90 = 0, rev30 = 0
    const t30 = addDays(todayStr, 30), t60 = addDays(todayStr, 60), t90 = addDays(todayStr, 90)
    for (const r of fwd) {
      if (!activeIds.has(r.listing_id)) continue
      const a = overlapNights(r.check_in, r.check_out, todayStr, t30)
      const b = overlapNights(r.check_in, r.check_out, todayStr, t60)
      const c = overlapNights(r.check_in, r.check_out, todayStr, t90)
      n30 += a; n60 += b; n90 += c
      if (c > 0) {
        let fd = r.check_in > todayStr ? r.check_in : todayStr
        const fEnd = r.check_out < t90 ? r.check_out : t90
        while (fd < fEnd) { fwdDayN[fd] = (fwdDayN[fd] || 0) + 1; fd = addDays(fd, 1) }
      }
      if (a > 0) {
        fwd30[r.listing_id] = (fwd30[r.listing_id] || 0) + a
        const comp = componentsOf(r)
        rev30 += (comp.grossAccom + comp.cleaning + comp.parking + comp.other) * (a / r.nights)
      }
    }

    // ---- unit rows ----
    const units: UnitRow[] = active.map(l => {
      const id = String(l.id)
      const a = per[id] || blank()
      const p = prevPer[id] || { nights: 0, total: 0, gross: 0, owner: 0 }
      const ly = lyPer[id] || { nights: 0, total: 0, gross: 0, owner: 0 }
      const name = String(l.nickname || l.title || id)
      return {
        id, name,
        building: rollupBuilding(String(l.building || '').trim()),
        market: marketOf(l.building, l.address_city, name),
        owner: ownerOf[id] || 'Unassigned',
        bedrooms: l.bedrooms ?? null,
        nightsSold: a.nightsSold,
        ownerNights: a.ownerNights, guestGross: a.guestGross,
        occ: days > 0 ? a.nightsSold / days : 0,
        bookings: a.bookings,
        grossAccom: a.grossAccom, netAccom: a.netAccom, cleaning: a.cleaning, parking: a.parking, other: a.other, commission: a.commission,
        total: a.grossAccom + a.cleaning + a.parking + a.other,
        prevOcc: days > 0 ? p.nights / days : 0,
        prevTotal: p.total,
        prevGross: p.gross, prevNights: p.nights, prevOwnerNights: p.owner,
        lyTotal: ly.total, lyGross: ly.gross, lyNights: ly.nights, lyOwnerNights: ly.owner,
        otb30: (fwd30[id] || 0) / 30,
        flags: [],
      }
    })

    // ---- building averages (peer benchmark) ----
    // GUEST basis: guest nights over sellable nights, guest room revenue over guest nights — a
    // building with an owner in residence is not "outselling" its neighbours.
    const guestNightsOf = (u: UnitRow) => Math.max(0, u.nightsSold - u.ownerNights)
    const sellableOf = (u: UnitRow) => Math.max(0, days - u.ownerNights)
    const guestOccOf = (u: UnitRow) => (sellableOf(u) > 0 ? guestNightsOf(u) / sellableOf(u) : 0)
    const bAgg: Record<string, { nights: number; rev: number; avail: number }> = {}
    for (const u of units) {
      const b = bAgg[u.building] = bAgg[u.building] || { nights: 0, rev: 0, avail: 0 }
      b.nights += guestNightsOf(u); b.rev += u.guestGross; b.avail += sellableOf(u)
    }
    const buildingAvg: Record<string, { occ: number; adr: number }> = {}
    for (const k of Object.keys(bAgg)) {
      buildingAvg[k] = {
        occ: bAgg[k].avail > 0 ? bAgg[k].nights / bAgg[k].avail : 0,
        adr: bAgg[k].nights > 0 ? bAgg[k].rev / bAgg[k].nights : 0,
      }
    }

    // ---- struggling flags ----
    const revparSorted = units.map(u => u.total / days).sort((a, b) => a - b)
    const decileCut = revparSorted[Math.floor(revparSorted.length * 0.1)] ?? 0
    for (const u of units) {
      const bl = buildingAvg[u.building]
      const gN = guestNightsOf(u), gOcc = guestOccOf(u)
      const adr = gN > 0 ? u.guestGross / gN : 0
      if (u.nightsSold === 0) u.flags.push('Vacant — no nights sold in range')
      if (bl && bl.occ > 0.05 && gOcc < bl.occ - 0.10) u.flags.push(`Guest occupancy ${Math.round(gOcc * 100)}% vs building ${Math.round(bl.occ * 100)}%`)
      if (bl && bl.adr > 0 && adr > 0 && adr < bl.adr * 0.85) u.flags.push(`ADR $${Math.round(adr)} vs building $${Math.round(bl.adr)}`)
      if (u.total / days <= decileCut && units.length >= 20) u.flags.push('Bottom 10% RevPAR in portfolio')
      if (u.prevOcc - u.occ >= 0.10) u.flags.push(`Occupancy down ${Math.round((u.prevOcc - u.occ) * 100)}pts vs prior period`)
      if (u.occ < 0.5 && u.nightsSold > 0) u.flags.push('Occupancy under 50%')
      if (u.otb30 === 0) u.flags.push('Zero on-the-books next 30 days')
    }

    // ---- portfolio totals ----
    const totals = { grossAccom: 0, netAccom: 0, cleaning: 0, parking: 0, other: 0, commission: 0, total: 0, moneyTotal: 0 }
    let nightsSold = 0, bookings = 0, ownerNightsAll = 0
    for (const id of Object.keys(per)) {
      const a = per[id]
      ownerNightsAll += a.ownerNights
      totals.grossAccom += a.grossAccom; totals.netAccom += a.netAccom; totals.cleaning += a.cleaning
      totals.parking += a.parking; totals.other += a.other; totals.commission += a.commission; totals.moneyTotal += a.moneyTotal
      nightsSold += a.nightsSold; bookings += a.bookings
    }
    totals.total = totals.grossAccom + totals.cleaning + totals.parking + totals.other
    const availableNights = active.length * days

    // ---- per-channel cancel rate ----
    // Numerator AND denominator both come from statusMix, so they can never drift; owner and
    // friends-&-family bookings are dropped from BOTH sides (a released owner hold is an
    // inventory decision, not a guest walking away — see pullChannelStatusMix). Channels under
    // CANCEL_MIN_SAMPLE real bookings get cancelRate = null and render no percentage at all.
    const mixByChannel: Record<string, { real: number; cancelled: number; ownerish: number }> = {}
    for (const c of statusMix) {
      if (!activeIds.has(c.listing_id)) continue
      const ch = prettyChannel(c.source)
      const m = mixByChannel[ch] = mixByChannel[ch] || { real: 0, cancelled: 0, ownerish: 0 }
      if (c.ownerish) { m.ownerish += 1; continue }
      m.real += 1
      if (c.cancelled) m.cancelled += 1
    }
    const channels = Object.keys(byChannel)
      .map(k => {
        const m = mixByChannel[k]
        const enough = !!m && m.real >= CANCEL_MIN_SAMPLE
        return {
          name: k,
          revenue: byChannel[k].revenue,
          count: byChannel[k].count,
          cancelled: m ? m.cancelled : 0,
          cancelSample: m ? m.real : 0,
          ownerHolds: m ? m.ownerish : 0,
          cancelRate: enough ? m.cancelled / m.real : null,
        }
      })
      .sort((a, b) => b.revenue - a.revenue)

    // ---- daily checks / recommendations, each with an estimated $/month impact ----
    // Impact estimates are deliberately simple and conservative: peer-pace gaps priced at the
    // building's ADR, normalized to a 30-day month. They rank the work; they are not forecasts.
    const recs: Rec[] = []
    const adrOf = (u: UnitRow) => (guestNightsOf(u) > 0 ? u.guestGross / guestNightsOf(u) : 0)
    const monthize = (v: number) => (days > 0 ? (v * 30) / days : 0)
    const rnd = (v: number) => Math.round(v)
    const chips = (list: { u: UnitRow; imp: number }[]) =>
      list.sort((a, b) => b.imp - a.imp).map(x => ({ id: x.u.id, name: x.u.name, impact: rnd(x.imp) }))
    const sum = (list: { imp: number }[]) => rnd(list.reduce((s, x) => s + x.imp, 0))

    const dead = units.filter(u => u.nightsSold === 0 && u.otb30 === 0)
      .map(u => { const bl = buildingAvg[u.building]; return { u, imp: bl && bl.occ > 0 ? bl.occ * 30 * bl.adr : 0 } })
    if (dead.length > 0) recs.push({
      severity: 'red',
      title: dead.length + ' unit' + (dead.length > 1 ? 's' : '') + ' earned $0 in this range and have nothing on the books',
      action: 'Confirm each is live and bookable (calendar blocks, listing status, min-stay). If deliberately offline, ignore. Otherwise restart momentum: intro rate about -15% and a relaxed min-stay for the next 14 days. Impact = a month at the building’s pace.',
      impact: sum(dead), units: chips(dead),
    })
    const noOtb = units.filter(u => u.nightsSold > 0 && u.otb30 === 0)
      .map(u => { const bl = buildingAvg[u.building]; const base = bl && bl.occ > 0 ? bl.occ * 30 * bl.adr : monthize(u.total); return { u, imp: base } })
    if (noOtb.length > 0) recs.push({
      severity: 'red',
      title: noOtb.length + ' selling unit' + (noOtb.length > 1 ? 's have' : ' has') + ' ZERO nights booked for the next 30 days',
      action: 'These sold recently but the forward calendar is empty. Check for new blocks and stale pricing; refresh near-term rates today before they go dark. Impact = next month’s revenue at peer pace, all at risk.',
      impact: sum(noOtb), units: chips(noOtb),
    })
    const tooHigh = units.filter(u => { const bl = buildingAvg[u.building]; const a = adrOf(u); return !!bl && bl.occ > 0.05 && guestOccOf(u) < bl.occ - 0.10 && a > bl.adr * 1.05 })
      .map(u => { const bl = buildingAvg[u.building]; return { u, imp: (bl.occ - guestOccOf(u)) * 30 * bl.adr } })
    if (tooHigh.length > 0) recs.push({
      severity: 'amber',
      title: tooHigh.length + ' unit' + (tooHigh.length > 1 ? 's are' : ' is') + ' priced above building peers but filling less',
      action: 'Same building is outselling them at lower rates. Trim about 10% or add value (parking credit, flexible check-in) and re-check next week. Impact = closing the occupancy gap at the building’s ADR.',
      impact: sum(tooHigh), units: chips(tooHigh),
    })
    const raise = units.filter(u => { const bl = buildingAvg[u.building]; const a = adrOf(u); return !!bl && guestOccOf(u) >= 0.90 && a > 0 && a < bl.adr * 0.95 })
      .map(u => { const bl = buildingAvg[u.building]; return { u, imp: (bl.adr - adrOf(u)) * guestOccOf(u) * 30 } })
    if (raise.length > 0) recs.push({
      severity: 'amber',
      title: raise.length + ' unit' + (raise.length > 1 ? 's' : '') + ' at 90%+ occupancy priced below building peers',
      action: 'Money on the table: raise base rates 5-10% and confirm pacing holds. Impact = closing the ADR gap at current occupancy.',
      impact: sum(raise), units: chips(raise),
    })
    const dropped = units.filter(u => u.prevOcc - u.occ >= 0.15 && u.prevOcc > 0.30)
      .map(u => ({ u, imp: (u.prevOcc - u.occ) * 30 * (adrOf(u) || (buildingAvg[u.building]?.adr || 0)) }))
    if (dropped.length > 0) recs.push({
      severity: 'amber',
      title: dropped.length + ' unit' + (dropped.length > 1 ? 's' : '') + ' dropped 15+ occupancy points vs the prior period',
      action: 'Before touching price: check each for a fresh bad review, a channel delisting or sync issue, or new calendar blocks. Impact = the lost occupancy priced at the unit’s ADR.',
      impact: sum(dropped), units: chips(dropped),
    })
    // Parking upsell: value the gap at the building's average parking take per selling unit.
    const parkAgg: Record<string, { rev: number; sellers: number }> = {}
    for (const u of units) if (u.parking > 0) { const p = parkAgg[u.building] = parkAgg[u.building] || { rev: 0, sellers: 0 }; p.rev += u.parking; p.sellers += 1 }
    const upsell = units.filter(u => parkAgg[u.building] && u.parking === 0 && u.nightsSold > 5)
      .map(u => { const p = parkAgg[u.building]; return { u, imp: monthize(p.rev / p.sellers) } })
    if (upsell.length > 0) recs.push({
      severity: 'info',
      title: upsell.length + ' unit' + (upsell.length > 1 ? 's' : '') + ' collected $0 parking in buildings where parking sells',
      action: 'Upsell miss: add parking to the welcome-call script and listing description for these units. Impact = the building’s average parking take per selling unit.',
      impact: sum(upsell), units: chips(upsell),
    })
    const otb30Pct = active.length > 0 ? n30 / (active.length * 30) : 0
    if (active.length > 0 && otb30Pct < 0.40) recs.push({
      severity: 'info',
      title: 'Portfolio is only ' + Math.round(otb30Pct * 100) + '% booked for the next 30 days',
      action: 'Broad pacing is soft. Review base rates for near-term dates and open up min-stays to catch short-window demand.',
      impact: 0, units: [],
    })
    const topCh = channels[0]
    if (topCh && totals.total > 0 && topCh.revenue / totals.total > 0.80) recs.push({
      severity: 'info',
      title: topCh.name + ' is ' + Math.round((topCh.revenue / totals.total) * 100) + '% of revenue',
      action: 'Heavy single-channel dependence. Keep pushing direct: booking-engine links in guidebooks and repeat-guest offers.',
      impact: 0, units: [],
    })
    recs.sort((a, b) => b.impact - a.impact)

    // ---- trend series ----
    const daily: { d: string; rev: number; nights: number }[] = []
    for (let dd = from; dd <= to; dd = addDays(dd, 1)) daily.push({ d: dd, rev: Math.round(dayRev[dd] || 0), nights: dayNights[dd] || 0 })
    const fwdDaily: { d: string; nights: number }[] = []
    for (let dd = todayStr; dd < t90; dd = addDays(dd, 1)) fwdDaily.push({ d: dd, nights: fwdDayN[dd] || 0 })

    // ---- Revenue leakage: refunds/comps logged on guest-issue cards in this window ----
    // Closes the loop guest-issue → money: what the portfolio gave back, by building and by cause.
    const buildingByListing: Record<string, string> = {}
    for (const l of listings) buildingByListing[String(l.id)] = rollupBuilding(l.building)
    // Leakage is a SUM and a COUNT over the whole range, so every card in it is read, paged by id
    // (2026-09-29) — `.limit(5000)` returned an unordered first 1,000, so a long range summed a
    // random subset of its refunds. A short read is logged; leakage stays annotation, never a throw.
    const glitchPage = await pageRows<any>((a, b) => sb.from('glitches')
      .select('id, listing_id, unit, category, created_at, refund_approved, status')
      // EASTERN days (2026-11-09): the edges were UTC midnights, so a refund logged at 9pm in Miami
      // on the last day of the range fell into the next range, and the first evening was the day before's.
      .gte('created_at', etMidnightUtc(from)).lt('created_at', etMidnightUtc(toExcl))
      .neq('status', 'deleted')
      .order('id')
      .range(a, b))
    if (glitchPage.truncated) console.error('[revenue] guest-issue refund read stopped early — leakage may be low')
    const glitchRows = glitchPage.rows
    let leakTotal = 0, leakCount = 0
    const leakByBuilding: Record<string, { amount: number; count: number }> = {}
    const leakByCause: Record<string, { amount: number; count: number }> = {}
    for (const g of (glitchRows || []) as any[]) {
      const amt = Number(g.refund_approved) || 0
      if (amt <= 0) continue
      leakTotal += amt; leakCount++
      const b = buildingByListing[String(g.listing_id)] || (g.unit ? rollupBuilding(String(g.unit)) : 'Unassigned')
      const bb = (leakByBuilding[b] ||= { amount: 0, count: 0 }); bb.amount += amt; bb.count++
      const cause = String(g.category || '').trim() || 'Uncategorized'
      const cc = (leakByCause[cause] ||= { amount: 0, count: 0 }); cc.amount += amt; cc.count++
    }
    const grossBase = totals.grossAccom || totals.total || 0
    const leakage = {
      total: Math.round(leakTotal), count: leakCount,
      pctOfGross: grossBase > 0 ? Math.round((leakTotal / grossBase) * 1000) / 10 : 0,
      byBuilding: Object.entries(leakByBuilding).map(([building, v]) => ({ building, amount: Math.round(v.amount), count: v.count })).sort((a, b) => b.amount - a.amount).slice(0, 12),
      byCause: Object.entries(leakByCause).map(([cause, v]) => ({ cause, amount: Math.round(v.amount), count: v.count })).sort((a, b) => b.amount - a.amount),
    }

    return {
      from, to, days, currency,
      activeUnits: active.length, inactiveUnits,
      leakage,
      totals, nightsSold, occupiedNights: nightsSold, availableNights, bookings, ownerNights: ownerNightsAll,
      prev: { from: prevFrom, to: addDays(from, -1), total: prevTotalAll, nightsSold: prevNights, occupiedNights: prevNights, availableNights, grossAccom: prevGross },
      // Only for a range that has already happened. For "Next month" this year's side is what is on
      // the books so far and last year's would be the finished month — not a comparison (the Sales
      // report has the like-for-like one: on the books now vs at this point last year).
      ly: { from: lyFrom, to: addDays(lyToExcl, -1), ok: lyRead.ok && to <= todayStr },
      otb: {
        d30: active.length ? n30 / (active.length * 30) : 0,
        d60: active.length ? n60 / (active.length * 60) : 0,
        d90: active.length ? n90 / (active.length * 90) : 0,
        nights30: n30, nights60: n60, nights90: n90, rev30,
      },
      channels, buildingAvg, units, recs, daily, fwdDaily,
    }
  }, ['revenue-center-v10'], { tags: ['revenue'], revalidate: 300 })

  const data = await getData(from, to, todayStr)

  return (
    <Shell>
      <RevenueCenter data={data} />
    </Shell>
  )
}
