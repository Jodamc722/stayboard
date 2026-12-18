// GUESTY RESERVATIONS V3 — THE NETWORK PART. Built BESIDE the legacy connection (Jon, 2026-12-16:
// "don't get rid of the other API connection yet, but start to build a new one").
//
// Nothing here runs unless its switch is on (app_settings `guesty_v3`, all OFF by default; see
// lib/guesty-v3-rules.ts). The legacy calls in lib/guesty.ts, lib/guesty-custom-fields.ts and
// lib/guesty-payments.ts are untouched while a switch is off.
//
// RATE BUDGET. Guesty allows 15 requests/second, 120/minute, 5,000/hour across the whole account,
// and every Lighthouse screen shares it. /payments answers ONE booking per call, so money-in is read
// only where it matters now (in house, arriving within 14 days, departed within 3) or when a caller
// names the booking; every other row keeps the payment figures it already had.
import 'server-only'
import { guestyGetV3 as guestyGet, guestyWriteV3 as guestyWrite, getToken } from './guesty'
import { supabaseAdmin } from './supabase-admin'
import { guestyFetch, isRateLimited } from './guesty-retry'
import {
  V3_SWITCHES_KEY, V3_SHADOW_KEY, readSwitches, searchQs, chunk, listOf, customFieldsOf, legacyReservation,
  FOLIO_FIELDS, INVOICE_FIELDS, diffReservation, summarize, chargeOutcome, recordedMethod, paymentOf, sameChargeOnFile, v3WriteError,
  type V3Switches, type SearchOpts, type FieldDiff,
  commissionBase, usualRate, commissionOrigin, type CommissionFacts,
  foldCompleteness, missesDue, settleMisses, MATERIAL_COLS, materialChange,
  V3_REHEARSAL_KEY, rehearsalAggregates, type RehearsalPair, ownerRateOf, rateSampleOk,
} from './guesty-v3-rules'

const BASE = process.env.GUESTY_BASE_URL || 'https://open-api.guesty.com/v1'

// PACING. The per-booking reads (/payments, /guests) go one at a time, at most ~1.6 a second from this
// instance, so a big run never bursts into Guesty's 15-concurrent / 120-a-minute limit that the CCS
// buttons share. PAY_CAP bounds the /payments reads in any one run; the rest keep what they had.
const GAP_MS = 600
const PAY_CAP = 40
// A real queue: concurrent callers on one instance line up behind each other instead of firing together.
let gate: Promise<void> = Promise.resolve()
function pace(): Promise<void> {
  const mine = gate.then(() => new Promise<void>(r => setTimeout(r, GAP_MS)))
  gate = mine.catch(() => undefined)
  return gate
}
/** An error message with any query string removed first, so the status code survives truncation (the breaker reads it). */
const errMsg = (e: any) => String(e?.message || e).replace(/(Guesty \S+?)\?\S*/, '$1')
/** Past the caller's deadline? Every per-booking read checks this first, so a budget really bounds the work. */
const late = (deadline?: number) => !!deadline && Date.now() > deadline

export async function v3Switches(fresh = false): Promise<V3Switches> {
  const { getSetting, getSettingFresh } = await import('./app-settings')
  const v = fresh ? await getSettingFresh<any>(V3_SWITCHES_KEY, null) : await getSetting<any>(V3_SWITCHES_KEY, null)
  return readSwitches(v)
}

// ─── READS ──────────────────────────────────────────────────────────────────────────────────────

/** One page of /reservations-v3/search. */
export async function searchPage(o: SearchOpts): Promise<{ results: any[]; hasMore: boolean }> {
  const p = await guestyGet<any>('/reservations-v3/search?' + searchQs(o))
  const results = listOf(p, 'reservations')
  const hasMore = typeof p?.pagination?.hasMore === 'boolean' ? p.pagination.hasMore : results.length >= Math.min(100, o.limit || 100)
  return { results, hasMore }
}

/** Folio totals by booking id (200 a call). A batch that fails is reported, not fatal. */
export async function folioOverview(ids: string[], errors: string[] = []): Promise<Map<string, any>> {
  const out = new Map<string, any>()
  for (const ch of chunk(ids, 200)) {
    try {
      const p = await guestyGet<any>(`/guest-folio/overview?reservationIds=${ch.map(encodeURIComponent).join(',')}&fields=${FOLIO_FIELDS.join(',')}`)
      for (const r of listOf(p, 'reservations')) { const id = String(r?.reservationId || ''); if (id) out.set(id, r) }
    } catch (e: any) { errors.push('folio overview: ' + errMsg(e).slice(0, 160)) }
  }
  return out
}

/** Folio lines by booking id (200 a call), in the NEW shape (legacyMoney converts them). */
export async function folioItems(ids: string[], errors: string[] = []): Promise<Map<string, { currency: string | null; items: any[] }>> {
  const out = new Map<string, { currency: string | null; items: any[] }>()
  for (const ch of chunk(ids, 200)) {
    try {
      const p = await guestyGet<any>(`/guest-folio/invoice-items?reservationIds=${ch.map(encodeURIComponent).join(',')}&fields=${INVOICE_FIELDS.join(',')}`)
      for (const r of listOf(p, 'reservations')) {
        const id = String(r?.reservationId || ''); if (!id) continue
        out.set(id, { currency: r?.currency ? String(r.currency) : null, items: Array.isArray(r?.invoiceItems) ? r.invoiceItems : [] })
      }
    } catch (e: any) { errors.push('folio lines: ' + errMsg(e).slice(0, 160)) }
  }
  return out
}

/** Payments + totalPaid / balanceDue for ONE booking. */
export async function paymentsFor(reservationId: string): Promise<any> {
  await pace()
  const p = await guestyGet<any>('/payments?reservationId=' + encodeURIComponent(reservationId))
  return p && typeof p === 'object' && !Array.isArray(p) && p.data && typeof p.data === 'object' && !Array.isArray(p.data) && p.totalPaid === undefined ? p.data : p
}

/** Guests: reuse what our table already holds for the same guest id; only unknown guests are read from Guesty. */
async function guestsFor(guestIds: string[], errors: string[], deadline?: number, remote = true): Promise<Map<string, any>> {
  const out = new Map<string, any>()
  const want = Array.from(new Set(guestIds.filter(Boolean)))
  if (!want.length) return out
  for (const ch of chunk(want, 200)) {
    const { data } = await supabaseAdmin().from('guesty_reservations').select('guest_id, g:raw->guest').in('guest_id', ch).not('guest_name', 'is', null).limit(1000)
    // Prefer the most complete stored copy (one with a phone and an email) when a guest has several rows.
    for (const r of (data || []) as any[]) {
      const id = String(r.guest_id), cur = out.get(id), score = (g: any) => (g?.phone ? 1 : 0) + (g?.email ? 1 : 0)
      if (r.g && (!cur || score(r.g) > score(cur))) out.set(id, r.g)
    }
  }
  // Read from Guesty when we have never seen the guest, or our copy lacks a phone or email (an inquiry's guest
  // gains them when the booking confirms — a cached inquiry copy would otherwise stay contact-less for good).
  for (const id of want.filter(id => !out.get(id)?.phone || !out.get(id)?.email)) {
    if (!remote || late(deadline)) break
    try { await pace(); const g = await guestyGet<any>('/guests/' + encodeURIComponent(id)); const v = g?.data ?? g; if (v && typeof v === 'object') out.set(id, { ...(out.get(id) || {}), ...v }) }
    catch (e: any) { errors.push('guest ' + id + ': ' + errMsg(e).slice(0, 120)) }
  }
  return out
}

async function listingsFor(ids: string[]): Promise<Map<string, any>> {
  const out = new Map<string, any>()
  for (const ch of chunk(Array.from(new Set(ids.filter(Boolean))), 200)) {
    const { data } = await supabaseAdmin().from('guesty_listings').select('id, nickname, title, tz:raw->>timezone, address:raw->address').in('id', ch)
    for (const l of (data || []) as any[]) out.set(String(l.id), { nickname: l.nickname, title: l.title, timezone: l.tz, address: l.address })
  }
  return out
}

/** Does this booking need a fresh money-in read now? In house, arriving in 14 days, or left in the last 3. */
export function moneyMatters(res: any, nowMs = Date.now()): boolean {
  const st = String(res?.status || '').toLowerCase()
  if (/cancel|declin|expired|inquiry|closed/.test(st)) return false
  const ci = Date.parse(String(res?.checkInDateLocalized || res?.checkIn || '')), co = Date.parse(String(res?.checkOutDateLocalized || res?.checkOut || ''))
  if (!Number.isFinite(ci) || !Number.isFinite(co)) return true
  return ci <= nowMs + 14 * 86_400_000 && co >= nowMs - 3 * 86_400_000
}

export type AssembleOpts = { payments?: 'matters' | 'all' | 'none'; errors?: string[]; payCap?: number; deadline?: number; guestReads?: boolean }
/**
 * v3 search results → legacy-shaped bookings (what lib/guesty.ts mapReservation reads).
 * Where /payments was not read, the money-in fields are carried over from the row we already hold,
 * so a quiet booking's balance is never blanked by a sync that did not look at it.
 */
/**
 * What we need to give each booking Stay's real PM commission (see pmCommission in the rules):
 *  - the owner statements' CMS total per confirmation code + listing, only for stays whose every month
 *    the mirror has finished (guesty_ledger_months status 'done'). ALL lines, recognized or not: a stay in
 *    progress has its later nights posted as not-yet-recognized, and the booking's commission is the whole
 *    total (parallel run Dec 17: recognized-only read 30.35 where the statement and old feed say 58.57). Exact repeat
 *    lines (the mirror can hold old copies of one Guesty transaction until a sweep retires them) counted once;
 *  - each listing's CURRENT rate: the 10 most recently created bookings of the last year, any stay date,
 *    leaving out rows whose commission was Guesty's formula or a stale hold. Owners' rates change for new
 *    bookings (one listing went 14% -> 13% from late Oct), so the newest bookings decide, not old stays.
 *    Checked on 412 upcoming bookings: 392 get a rate, 361 exact, total within 0.2% of Guesty's.
 *  - for a unit with no clear rate, its owner's rate, only when every other unit of that owner with a clear rate agrees.
 * Read-only and database-only (no Guesty calls), so no deadline cuts it. A failed read is recorded in `errors`
 * and leaves that fact out; the booking then falls to the next source.
 */
async function commissionFactsFor(results: any[], errors: string[]): Promise<{ ledger: Map<string, number>; rate: Map<string, number>; ownerRate: Map<string, number> }> {
  const ledger = new Map<string, number>(), rate = new Map<string, number>(), ownerRate = new Map<string, number>()
  const sb = supabaseAdmin()
  const lidOf = (r: any) => String((Array.isArray(r?.stay) && r.stay[0]?.listingId) || r?.listingId || '')
  try {
    const { data: months, error: mErr } = await sb.from('guesty_ledger_months').select('month, status')
    if (mErr) throw new Error(String(mErr.message))
    const done = new Set(((months || []) as any[]).filter(x => x.status === 'done').map(x => String(x.month)))
    const monthsOf = (a: string, b: string): string[] => {   // the nights' months: check-in to the night before check-out
      const out: string[] = []
      const end = new Date(Date.parse(b + 'T12:00:00Z') - 86_400_000).toISOString().slice(0, 7)
      let y = +a.slice(0, 4), m = +a.slice(5, 7)
      for (let i = 0; i < 40; i++) { const k = `${y}-${String(m).padStart(2, '0')}`; out.push(k); if (k >= end) break; m++; if (m > 12) { m = 1; y++ } }
      return out
    }
    const want = new Set<string>()
    for (const r of results) {
      const code = String(r?.confirmationCode || '').trim()
      const s0 = Array.isArray(r?.stay) ? r.stay[0] : null
      const a = String(r?.checkInDateLocalized || s0?.checkInDateLocalized || '').slice(0, 10), b = String(r?.checkOutDateLocalized || s0?.checkOutDateLocalized || '').slice(0, 10)
      if (!code || !/^\d{4}-\d\d-\d\d$/.test(a) || !/^\d{4}-\d\d-\d\d$/.test(b) || b <= a) continue
      if (monthsOf(a, b).every(k => done.has(k))) want.add(code)
    }
    for (const ch of chunk(Array.from(want), 10)) {
      const seen = new Set<string>(), sum = new Map<string, number>()
      let ok = true
      for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from('guesty_owner_ledger').select('id, tx:raw->>transactionId, res_code, listing_id, entry_date, amount')
          .eq('charge_code', 'CMS').in('res_code', ch).order('id').range(from, from + 999)
        if (error) { errors.push('ledger read: ' + String(error.message).slice(0, 120)); ok = false; break }
        for (const x of (data || []) as any[]) {
          const dup = [x.tx || x.id, x.entry_date, x.amount].join('|')   // one Guesty transaction, however many mirror copies
          if (seen.has(dup)) continue
          seen.add(dup)
          const k = String(x.res_code) + '|' + String(x.listing_id || '')
          sum.set(k, (sum.get(k) || 0) + Number(x.amount || 0))
        }
        if ((data || []).length < 1000) break
        if (from >= 9000) { errors.push('ledger read: too many lines, skipped'); ok = false; break }
      }
      if (ok) sum.forEach((v, k) => ledger.set(k, Math.round(v * 100) / 100))
    }
  } catch (e: any) { errors.push('ledger read: ' + errMsg(e).slice(0, 120)) }
  try {
    const lids = Array.from(new Set(results.map(lidOf).filter(Boolean)))
    const self = new Set(results.map(r => String(r?.reservationId || r?._id || '')).filter(Boolean))
    unitRates(lids, self, errors, await rateSamples(lids, self, errors)).forEach((r, k) => rate.set(k, r))
  } catch (e: any) { errors.push('rate read: ' + errMsg(e).slice(0, 120)) }
  // A unit with no clear rate of its own (new, or mixed): its owner's rate, only when every other unit of that
  // owner with a clear rate agrees, and the unit belongs to exactly one owner.
  try {
    const need = Array.from(new Set(results.map(lidOf).filter(l => l && !rate.has(l))))
    if (need.length) {
      const owners = await ownersCached()
      const self = new Set(results.map(r => String(r?.reservationId || r?._id || '')).filter(Boolean))
      const siblingsOf = new Map<string, string[]>()
      for (const lid of need) {
        const mine = owners.filter(o => o.listings.includes(lid))
        if (mine.length !== 1) continue
        const others = mine[0].listings.filter(x => x !== lid).slice(0, 30)
        if (others.length) siblingsOf.set(lid, others)
      }
      const all = Array.from(new Set(Array.from(siblingsOf.values()).flat()))
      const sib = all.length ? unitRates(all, self, errors, await rateSamples(all, self, errors)) : new Map<string, number>()
      siblingsOf.forEach((others, lid) => {
        const r = ownerRateOf(others.map(x => sib.get(x) ?? null))
        if (r !== null) ownerRate.set(lid, r)
      })
    }
  } catch (e: any) { errors.push('owner rate read: ' + errMsg(e).slice(0, 120)) }
  return { ledger, rate, ownerRate }
}
type RateSample = { lid: string; commission: any; base: number | null }
/** The newest stored bookings (last year) of these units that may teach a rate (rateSampleOk), newest first. */
async function rateSamples(lids: string[], self: Set<string>, errors: string[]): Promise<RateSample[]> {
  const out: RateSample[] = []
  const since = new Date(Date.now() - 365 * 86_400_000).toISOString()
  const n = (v: any) => (v === null || v === undefined || v === '' ? null : Number(v))
  for (const ch of chunk(lids, 5)) {
    const { data, error } = await supabaseAdmin().from('guesty_reservations')
      .select('id, listing_id, c:raw->money->>commission, faa:raw->money->>fareAccommodationAdjusted, fi:raw->money->>hostServiceFeeIncTax, f:raw->money->>hostServiceFee, src:raw->money->_v3->from->>commission, hf:raw->money->_v3->>commissionHeldFrom')
      .in('listing_id', ch).in('status', ['confirmed', 'checked_in', 'checked_out']).gte('created_at', since)
      .order('created_at', { ascending: false }).limit(1000)
    if (error) { errors.push('rate read: ' + String(error.message).slice(0, 120)); continue }
    for (const x of (data || []) as any[]) {
      if (self.has(String(x.id))) continue                 // a booking never sets its own rate
      if (!rateSampleOk(x.src, x.hf)) continue             // never learn from a guess or the formula
      out.push({ lid: String(x.listing_id), commission: x.c, base: commissionBase({ fareAccommodationAdjusted: n(x.faa), hostServiceFeeIncTax: n(x.fi), hostServiceFee: n(x.f) }) })
    }
  }
  return out
}
function unitRates(lids: string[], _self: Set<string>, _errors: string[], samples: RateSample[]): Map<string, number> {
  const by = new Map<string, { commission: any; base: any }[]>()
  for (const x of samples) {
    if (x.base === null || x.base < 50 || x.commission === null || x.commission === undefined || x.commission === '') continue
    if (!by.has(x.lid)) by.set(x.lid, [])
    if (by.get(x.lid)!.length < 10) by.get(x.lid)!.push({ commission: x.commission, base: x.base })
  }
  const out = new Map<string, number>()
  for (const lid of lids) { const r = usualRate(by.get(lid) || []); if (r !== null) out.set(lid, r) }
  return out
}
let ownersCache: { at: number; rows: { id: string; listings: string[] }[] } | null = null
async function ownersCached(): Promise<{ id: string; listings: string[] }[]> {
  if (ownersCache && Date.now() - ownersCache.at < 10 * 60_000) return ownersCache.rows
  const { data, error } = await supabaseAdmin().from('guesty_owners').select('id, listing_ids')
  if (error) throw new Error(String(error.message))
  const rows = ((data || []) as any[]).map(o => ({ id: String(o.id), listings: Array.isArray(o.listing_ids) ? o.listing_ids.map(String).filter(Boolean) : [] }))
  ownersCache = { at: Date.now(), rows }
  return rows
}

export async function assemble(results: any[], o: AssembleOpts = {}): Promise<any[]> {
  const errors = o.errors || []
  const ids = results.map(r => String(r?.reservationId || r?._id || '')).filter(Boolean)
  if (!ids.length) return []
  // Stay's commission facts come from our own tables only, so they start at once, beside the Guesty reads, and
  // are never cut short by a run's deadline (Dec 17: skipping them late sent 69 of 626 compares to the formula).
  const cfP = commissionFactsFor(results, errors).catch((e: any) => { errors.push('commission facts: ' + errMsg(e).slice(0, 120)); return { ledger: new Map<string, number>(), rate: new Map<string, number>(), ownerRate: new Map<string, number>() } })
  const [folio, lines, guests, listings] = await Promise.all([
    folioOverview(ids, errors),
    folioItems(ids, errors),
    guestsFor(results.map(r => String(r?.guestId || r?.bookerId || '')), errors, o.deadline, o.guestReads !== false),
    listingsFor(results.map(r => String((Array.isArray(r?.stay) && r.stay[0]?.listingId) || r?.listingId || ''))),
  ])
  const mode = o.payments || 'matters'
  const cap = Math.max(0, o.payCap ?? PAY_CAP)
  const pays = new Map<string, any>()
  for (const r of results) {
    const id = String(r?.reservationId || r?._id || '')
    if (mode === 'none' || (mode === 'matters' && !moneyMatters(r))) continue
    if (pays.size >= cap || late(o.deadline)) break
    try { pays.set(id, await paymentsFor(id)) } catch (e: any) { errors.push('payments ' + id + ': ' + errMsg(e).slice(0, 120)) }
  }
  // What we already hold for these bookings: the fallback for anything v3 did not give us this time.
  const prior = new Map<string, { m: any; tags: any; g: any; L: any; cf: any }>()
  for (const ch of chunk(ids, 200)) {
    const { data } = await supabaseAdmin().from('guesty_reservations').select('id, m:raw->money, tags:raw->tags, g:raw->guest, L:raw->listing, cf:raw->customFields').in('id', ch)
    for (const r of (data || []) as any[]) prior.set(String(r.id), { m: r.m, tags: r.tags, g: r.g, L: r.L, cf: r.cf })
  }
  const cf = await cfP
  const out: any[] = []
  let skipped = 0, carriedLive = 0
  for (const r of results) {
    const id = String(r?.reservationId || r?._id || '')
    const li = lines.get(id), fo = folio.get(id), p = prior.get(id)
    const gid = String(r?.guestId || r?.bookerId || '')
    const L = legacyReservation({
      res: r,
      folio: fo || null,
      items: li ? li.items : null,
      currency: li?.currency || null,
      pay: pays.get(id) || null,
      guest: guests.get(gid) || (p?.g && String(p.g?._id || '') === gid ? p.g : null),
      listing: listings.get(String((Array.isArray(r?.stay) && r.stay[0]?.listingId) || r?.listingId || '')) || p?.L || null,
      commission: {
        ledger: cf.ledger.get(String(r?.confirmationCode || '').trim() + '|' + String((Array.isArray(r?.stay) && r.stay[0]?.listingId) || r?.listingId || '')) ?? null,
        rate: cf.rate.get(String((Array.isArray(r?.stay) && r.stay[0]?.listingId) || r?.listingId || '')) ?? null,
        ownerRate: cf.ownerRate.get(String((Array.isArray(r?.stay) && r.stay[0]?.listingId) || r?.listingId || '')) ?? null,
        prior: p?.m ? { commission: p.m.commission, base: commissionBase(p.m), from: commissionOrigin(p.m) } : null,
      } as CommissionFacts,
    })
    // A FOLIO READ THAT FAILED MUST NOT ERASE MONEY. Without both the folio totals and the lines, the
    // money we already hold is kept whole; a booking we have never stored is left out of this run
    // (and the caller marks the run unclean so the next one looks again).
    if (!fo || !li) {
      // Inquiries and bookings that never went ahead may have no folio at all: they are stored with money
      // unknown (null), never skipped, so they cannot hold the feed in "incomplete" for ever.
      const needsFolio = /^(confirmed|checked_?in|checked_?out)$/i.test(String(r?.status || ''))
      if (p?.m) {
        L.money = { ...p.m, _v3: { carried: true, haveFolio: !!fo, haveItems: !!li, from: { commission: 'held' }, commissionHeldFrom: commissionOrigin(p.m) } }
        if (needsFolio) carriedLive++
      } else if (needsFolio) { skipped++; errors.push('folio not read for ' + id + ', booking left for the next run'); continue }
    } else if (!pays.has(id) && p?.m) {
      // Money-in not read this time: carry it over, so a quiet booking's balance is never blanked.
      for (const k of ['totalPaid', 'balanceDue', 'isFullyPaid', 'payments', 'paymentsDue', 'totalRefunded', 'totalPaymentFees', 'isTouchedPayments']) if (p.m[k] !== undefined) L.money[k] = p.m[k]
      L.money._v3.from = { ...L.money._v3.from, totalPaid: 'carried', balanceDue: 'carried', isFullyPaid: 'carried' }
    }
    // v3 search carries no tags; Lighthouse's own reports read raw.tags, so the stored ones stay.
    const carried: string[] = []
    if (L.money?._v3?.carried) carried.push('money')
    if (!Array.isArray(L.tags) && Array.isArray(p?.tags)) { L.tags = p.tags; carried.push('tags') }
    if (!guests.has(gid) && p?.g) carried.push('guest')
    // A search answer WITHOUT customFields is "not given", never "none": keep what we hold (door codes,
    // welcome-call flags, ID checks live there). An empty list Guesty did send is respected.
    if (L.customFields === undefined) { L.customFields = Array.isArray(p?.cf) ? p.cf : []; carried.push('customFields') }
    if (carried.length) L._v3 = { ...(L._v3 || {}), carried }
    out.push(L)
  }
  if (skipped || carriedLive) errors.push(`INCOMPLETE: ${skipped} booking(s) skipped, ${carriedLive} kept old money because the folio was not read`)
  return out
}

/** Bookings by id through v3 (search takes up to 100 ids a call). */
export async function v3ByIds(ids: string[], o: AssembleOpts = {}): Promise<any[]> {
  const all: any[] = []
  for (const ch of chunk(Array.from(new Set(ids.filter(Boolean))), 100)) {
    const { results } = await searchPage({ ids: ch, limit: 100 })
    all.push(...results)
  }
  return assemble(all, o)
}

// ─── THE AUDIT: same bookings, read both ways, field by field (reads only) ──────────────────────

const LEGACY_FIELDS = encodeURIComponent('status guest listing listingId guestId checkIn checkOut checkInDateLocalized checkOutDateLocalized nightsCount guestsCount numberOfGuests money source customFields confirmationCode createdAt lastUpdatedAt note tags plannedArrival integration')

function guestCallsEstimate(raw: any[]): number { return new Set(raw.map(r => String(r?.guestId || ''))).size }
export type AuditReport = {
  at: string; n: number; errors: string[]
  summary: ReturnType<typeof summarize>
  bookings: { id: string; code: string | null; diffs: FieldDiff[] }[]
  v3KeysSeen: string[]
  calls: number
}
/**
 * The side-by-side check. Reads `ids` (or the n most recently changed bookings in our table) from the
 * LEGACY API and from v3, rebuilds the legacy shape from v3, and lists every field that differs.
 * Writes nothing anywhere. `payments: 'all'` so balances are compared on every booking.
 */
export async function auditV3(o: { ids?: string[]; n?: number } = {}): Promise<AuditReport> {
  const errors: string[] = []
  let ids = (o.ids || []).map(String).filter(Boolean).slice(0, 20)
  if (!ids.length) {
    const n = Math.min(20, Math.max(1, Math.floor(o.n || 10)))
    const { data } = await supabaseAdmin().from('guesty_reservations').select('id').gte('check_out', new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)).order('synced_at', { ascending: false }).limit(n)
    ids = ((data || []) as any[]).map(r => String(r.id))
  }
  const legacy = new Map<string, any>()
  for (const ch of chunk(ids, 50)) {
    const filter = encodeURIComponent(JSON.stringify([{ field: '_id', operator: '$in', value: ch }]))
    try {
      const p = await guestyGet<{ results: any[] }>(`/reservations?limit=100&skip=0&fields=${LEGACY_FIELDS}&filters=${filter}`)
      for (const r of p.results || []) legacy.set(String(r._id), r)
    } catch (e: any) { errors.push('legacy read: ' + errMsg(e).slice(0, 160)) }
  }
  const raw: any[] = []
  for (const ch of chunk(ids, 100)) {
    try { raw.push(...(await searchPage({ ids: ch, limit: 100 })).results) } catch (e: any) { errors.push('v3 search: ' + errMsg(e).slice(0, 160)) }
  }
  const keys = new Set<string>()
  for (const r of raw) for (const k of Object.keys(r || {})) keys.add(k)
  const rebuilt = await assemble(raw, { payments: 'all', errors, payCap: 20 })
  const byId = new Map(rebuilt.map(r => [String(r._id), r]))
  const bookings = ids.map(id => {
    const a = legacy.get(id), b = byId.get(id)
    const diffs: FieldDiff[] = !a ? [{ field: '(legacy read)', legacy: 'missing', v3: b ? 'present' : 'missing' }]
      : !b ? [{ field: '(v3 read)', legacy: 'present', v3: 'missing' }]
      : diffReservation(a, b)
    return { id, code: a?.confirmationCode || b?.confirmationCode || null, diffs }
  })
  return {
    at: new Date().toISOString(), n: ids.length, errors,
    summary: summarize(bookings.filter(b => !b.diffs.some(d => d.field.startsWith('('))).map(b => ({ id: b.id, diffs: b.diffs }))),
    bookings, v3KeysSeen: Array.from(keys).sort(),
    calls: Math.ceil(ids.length / 50) + Math.ceil(ids.length / 100) * 3 + ids.length + guestCallsEstimate(raw),
  }
}

/**
 * SHADOW (switch sync = 'shadow'): after the legacy sync wrote its rows, rebuild up to `max` of them
 * from v3 and keep a rolling tally of which fields disagree. Never touches guesty_reservations; any
 * failure is recorded and swallowed so the legacy sync is never affected.
 */
export async function shadowCompare(ids: string[], max = 10, budgetMs = 10_000): Promise<void> {
  // A time budget: the sync that called this has already written its rows and must not be held past
  // its own limit. The deadline is checked before every per-booking read (so the work itself stops,
  // not only the wait), and a run that finishes late does not write its tally.
  const deadline = Date.now() + budgetMs
  let t: any
  await Promise.race([shadowCompareInner(ids, max, deadline), new Promise<void>(r => { t = setTimeout(r, budgetMs + 2000) })])
  clearTimeout(t)
}
const SHADOW_VERSION = 2
const REDACT = new Set(['guest.email', 'guest.phone', 'guest.fullName', 'guest.firstName', 'guest.lastName', 'customFields'])
async function shadowCompareInner(ids: string[], max: number, deadline: number): Promise<void> {
  try {
    const pick = Array.from(new Set(ids.filter(Boolean))).slice(0, max)
    if (!pick.length) return
    const { getSettingFresh, setSetting } = await import('./app-settings')
    const stored: any = await getSettingFresh<any>(V3_SHADOW_KEY, null)
    // FRESH TALLY (12-17, Dana): the counts before the time-zone fix were mixed with later ones. Version 2 starts
    // clean, keeps the old totals under `prior`, and keeps up to 3 examples per field.
    const cur: any = stored && stored.version === SHADOW_VERSION ? stored
      : { version: SHADOW_VERSION, prior: stored ? { since: stored.since, lastAt: stored.lastAt, compared: stored.compared, tally: stored.tally } : null, errors: stored?.errors || [], completeness: stored?.completeness }
    // BREAKER: if a v3 read was refused for our token (401/403) in the last 30 minutes, stand down — an
    // access problem is for a person to fix, not for every 5-minute run to keep hitting.
    const refused = (cur?.errors || []).find((e: any) => typeof e === 'object' && / 40[13]\b/.test(String(e.msg || '')) && Date.now() - Date.parse(String(e.at || '')) < 30 * 60_000)
    if (refused) return
    const errors: string[] = []
    const { data } = await supabaseAdmin().from('guesty_reservations').select('id, raw').in('id', pick)
    const legacy = new Map(((data || []) as any[]).map(r => [String(r.id), r.raw]))
    // At most 3 balance reads a run: the money comparison mostly rides on the folio totals.
    const rebuilt = await v3ByIds(pick, { payments: 'matters', payCap: 3, errors, deadline })
    const got = new Set(rebuilt.map(b => String(b._id)))
    const per = rebuilt.filter(b => legacy.has(String(b._id))).map(b => {
      // A value filled in from our own stored row is not something v3 gave us: it would make v3 look better
      // than it is, so each one counts as a difference of its own.
      const diffs: FieldDiff[] = [...diffReservation(legacy.get(String(b._id)), b), ...((b._v3?.carried || []) as string[]).map(f => ({ field: '(not from v3) ' + f, legacy: 'present', v3: 'carried' }))]
      // The commission a brand-new booking would get (no held value), against what the old feed says.
      const fr = b.money?._v3?.commissionFresh, lc = legacy.get(String(b._id))?.money?.commission
      if (fr && lc !== undefined && lc !== null && (fr.value === null || Math.abs(Number(fr.value) - Number(lc)) >= 0.02)) diffs.push({ field: 'money.commission (fresh)', legacy: lc, v3: fr.value, source: fr.source } as FieldDiff)
      // A balance carried over from our own row is not a v3 read; leave it out of the tally.
      // Guest contact details and note values are never copied into the settings row, only that they differ.
      return { id: String(b._id), diffs: diffs.filter(d => d.source !== 'carried').map(d => REDACT.has(d.field) || d.field.startsWith('guest.') ? { field: d.field, legacy: '(differs)', v3: '(differs)' } : d) }
    })
    // A booking we hold that v3 did not return at all is the worst kind of difference: count it.
    for (const id of pick) if (legacy.has(id) && !got.has(id)) per.push({ id, diffs: [{ field: '(missing in v3)', legacy: 'present', v3: 'missing' }] })
    if (Date.now() > deadline + 1500) {
      // Too late to count this run, but its errors still go on record (a 401 there must reach the breaker).
      if (errors.length) await setSetting(V3_SHADOW_KEY, { ...(cur || {}), lateAt: new Date().toISOString(), errors: [...errors.map(msg => ({ at: new Date().toISOString(), msg: msg.slice(0, 200) })), ...(cur?.errors || [])].slice(0, 20) }, 'guesty-v3-shadow')
      return
    }
    const tally: Record<string, number> = { ...(cur?.tally || {}) }
    // Where each compared booking's commission came from, held and fresh: shows which path is being tested.
    const commissionSources: Record<string, number> = { ...(cur?.commissionSources || {}) }
    for (const b of rebuilt) {
      const h = String(b.money?._v3?.from?.commission || 'unknown'), fsrc = String(b.money?._v3?.commissionFresh?.source || 'unknown')
      commissionSources['used:' + h] = (commissionSources['used:' + h] || 0) + 1
      commissionSources['fresh:' + fsrc] = (commissionSources['fresh:' + fsrc] || 0) + 1
    }
    for (const b of per) for (const d of b.diffs) tally[d.field] = (tally[d.field] || 0) + 1
    const examples: Record<string, any[]> = { ...(cur?.examples || {}) }
    for (const b of per) for (const d of b.diffs) {
      if (d.field === 'lastUpdatedAt') continue
      const xs = examples[d.field] || []
      if (xs.length < 3 && !xs.some((x: any) => x.id === b.id)) examples[d.field] = [...xs, { id: b.id, legacy: d.legacy, v3: d.v3, ...(d.source ? { source: d.source } : {}) }]
    }
    const recent = [...per.filter(b => b.diffs.length).map(b => ({ id: b.id, at: new Date().toISOString(), diffs: b.diffs.slice(0, 12) })), ...(cur?.recent || [])].slice(0, 40)
    // completeness has its own writer (shadowCompleteness): take it from a fresh read, never from this run's older copy.
    const latest: any = await getSettingFresh<any>(V3_SHADOW_KEY, null).catch(() => null)
    await setSetting(V3_SHADOW_KEY, {
      ...cur, version: SHADOW_VERSION, completeness: latest?.completeness ?? cur?.completeness,
      since: cur?.since || new Date().toISOString(), lastAt: new Date().toISOString(),
      compared: (cur?.compared || 0) + per.length, matched: (cur?.matched || 0) + per.filter(b => !b.diffs.length).length,
      // lastUpdatedAt differs on every booking (v3's stamp lags); the completeness check covers what that risks.
      matchedButStamp: (cur?.matchedButStamp || 0) + per.filter(b => !b.diffs.some(d => d.field !== 'lastUpdatedAt')).length,
      tally, examples, commissionSources, recent, errors: [...errors.map(msg => ({ at: new Date().toISOString(), msg: msg.slice(0, 200) })), ...(cur?.errors || [])].slice(0, 20),
    }, 'guesty-v3-shadow')
  } catch (e: any) {
    const msg = errMsg(e).slice(0, 200)
    console.error('[guesty-v3] shadow compare failed', msg)
    // Recorded, so the breaker above sees a refused token and the owner sees why the tally stopped.
    try {
      const { getSettingFresh, setSetting } = await import('./app-settings')
      const cur: any = await getSettingFresh<any>(V3_SHADOW_KEY, null)
      await setSetting(V3_SHADOW_KEY, { ...(cur || {}), lastFailAt: new Date().toISOString(), errors: [{ at: new Date().toISOString(), msg }, ...(cur?.errors || [])].slice(0, 20) }, 'guesty-v3-shadow')
    } catch { /* nothing more to do */ }
  }
}

/** v3 sync, same contract as lib/guesty.ts syncReservations. Only runs when the switch says 'on'. */
export async function syncReservationsV3(
  maxPages: number, since: string | null, windowDays: number,
  upsert: (rows: any[]) => Promise<void>,
): Promise<{ total: number; errors: string[] }> {
  const errors: string[] = []
  let total = 0
  const windowFrom = new Date(Date.now() - windowDays * 86_400_000).toISOString().slice(0, 10)
  for (let page = 0; page < maxPages; page++) {
    const { results, hasMore } = await searchPage(since ? { since, skip: page * 100, limit: 100 } : { checkOutFrom: windowFrom, skip: page * 100, limit: 100 })
    if (!results.length) break
    // The incremental feed reads money-in for bookings near their stay; the wide window run carries it over.
    const rows = await assemble(results, { payments: since ? 'matters' : 'none', errors })
    await upsert(rows)
    total += rows.length
    if (!hasMore || results.length < 100) break
  }
  return { total, errors }
}

// ─── CUSTOM FIELDS ──────────────────────────────────────────────────────────────────────────────

/** GET /reservations-v3/{id}/custom-fields → [{fieldId, value}], or null when it could not be read. */
export async function readCustomFieldsV3(reservationId: string, token: string): Promise<{ ok: true; fields: any[] } | { ok: false; status: number; text: string }> {
  const r = await guestyFetch(BASE + '/reservations-v3/' + encodeURIComponent(reservationId) + '/custom-fields', { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } })
  if (!r.ok) return { ok: false, status: r.status, text: (await r.text().catch(() => '')).slice(0, 200) }
  const j: any = await r.json().catch(() => null)
  const fields = customFieldsOf(j)
  // Unreadable is not empty: no list in the answer means no write (lib/guesty-custom-fields).
  if (!fields) return { ok: false, status: 502, text: 'Guesty answered without a custom-field list' }
  return { ok: true, fields }
}
/** PUT /reservations-v3/{id}/custom-fields — PARTIAL: only the fields sent change (unlike the legacy PUT). */
export async function putCustomFieldsV3(reservationId: string, token: string, fields: { fieldId: string; value: any }[]): Promise<{ ok: boolean; status: number; text: string }> {
  const r = await guestyFetch(BASE + '/reservations-v3/' + encodeURIComponent(reservationId) + '/custom-fields', {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ customFields: fields }),
  })
  return { ok: r.ok, status: r.status, text: r.ok ? '' : (await r.text().catch(() => '')).slice(0, 200) }
}
export { isRateLimited }

// ─── PAYMENTS ───────────────────────────────────────────────────────────────────────────────────

/** GET /payment-methods?reservationId= (or guestId) — the cards Guesty may charge for this stay. */
export async function listPaymentMethodsV3(guestId: string, reservationId?: string | null): Promise<{ ok: boolean; data: any[]; error?: string }> {
  const qs = reservationId ? 'reservationId=' + encodeURIComponent(reservationId) : 'guestId=' + encodeURIComponent(guestId)
  try {
    const p = await guestyGet<any>('/payment-methods?' + qs)
    return { ok: true, data: listOf(p, 'paymentMethods') }
  } catch (e: any) { return { ok: false, data: [], error: errMsg(e).slice(0, 200) } }
}

export type V3Charge = { ok: boolean; paymentId?: string; status?: string; error?: string; raw?: any }
/**
 * POST /payments with no shouldBePaidAt = charge now. Only SUCCEEDED counts as money in.
 *
 * NEVER TWICE. Before charging, the booking's payments are read; a charge with the same amount and
 * note that Guesty did not refuse means this order was already charged (or is still being charged),
 * so nothing is sent. Anything we cannot read back — a timeout, an unreadable answer — is reported as
 * UNKNOWN with "check Guesty", never as failed.
 */
export async function chargeV3(reservationId: string, paymentMethodId: string, amount: number, note: string): Promise<V3Charge> {
  const amt = Math.round(Number(amount) * 100) / 100
  if (!(amt >= 1)) return { ok: false, status: 'FAILED', error: 'Guesty takes card charges of $1 or more; nothing was charged.' }
  let pay: any
  try { pay = await paymentsFor(reservationId) }
  catch (e: any) { return { ok: false, status: 'FAILED', error: 'Could not read the booking\'s payments first, so nothing was charged (' + errMsg(e).slice(0, 120) + '). Try again in a minute.' } }
  const onFile = listOf(pay, 'payments')
  const dup = sameChargeOnFile(onFile, amt, note)
  if (dup) {
    const st = String(dup.status || '').toUpperCase()
    if (chargeOutcome(st) === 'paid') return { ok: true, paymentId: String(dup._id || '') || undefined, status: st, raw: dup }
    return { ok: false, paymentId: String(dup._id || '') || undefined, status: st || 'UNKNOWN', error: 'This charge is already on the booking (' + (st || 'status unknown') + '). Check the reservation in Guesty before charging again.', raw: dup }
  }
  // Guesty refuses a charge above the booking's balance; say so plainly instead of sending it.
  const bal = Number(pay?.balanceDue)
  if (Number.isFinite(bal) && amt > bal + 0.005) return { ok: false, status: 'FAILED', error: `Guesty shows a balance of $${bal.toFixed(2)}, below this $${amt.toFixed(2)} charge, so nothing was charged. Wait a minute for the folio lines to land, then approve again.` }
  let p: any
  try { p = paymentOf(await guestyWrite<any>('/payments', { reservationId, paymentMethodId, amount: amt, note: note.slice(0, 500) })) }
  catch (e: any) { return v3WriteError(errMsg(e), 'charge') }
  const status = String(p?.status || '').toUpperCase(), paymentId = String(p?._id || '') || undefined
  const out = chargeOutcome(status)
  if (out === 'paid') return { ok: true, paymentId, status, raw: p }
  if (out === 'failed') return { ok: false, paymentId, status, error: 'Guesty reported the charge as ' + status + (p?.processorError ? ' — ' + String(p.processorError?.message || p.processorError).slice(0, 160) : ''), raw: p }
  return { ok: false, paymentId, status: status || 'UNKNOWN', error: 'Guesty has not confirmed the charge yet (' + (status || 'no status') + '). Check the reservation in Guesty before charging again.', raw: p }
}

/** POST /payments/record — money that came in outside Guesty. Never twice: the same amount + note already on file is reused. */
export async function recordV3(reservationId: string, amount: number, note: string, method = 'OTHER'): Promise<V3Charge> {
  const amt = Math.round(Number(amount) * 100) / 100
  if (!(amt >= 1)) return { ok: false, status: 'FAILED', error: 'Guesty records payments of $1 or more; nothing was recorded.' }
  try {
    // Only a note carrying the order's own token can prove "already recorded"; without one, two genuine
    // identical payments must not be merged into one.
    const dup = /Lighthouse order [0-9a-f]{6,}/i.test(note) ? sameChargeOnFile(listOf(await paymentsFor(reservationId), 'payments'), amt, note) : null
    if (dup) return { ok: true, paymentId: String(dup._id || '') || undefined, status: String(dup.status || 'RECORDED'), raw: dup }
  } catch (e: any) { return { ok: false, status: 'FAILED', error: 'Could not read the booking\'s payments first, so nothing was recorded (' + errMsg(e).slice(0, 120) + ').' } }
  try {
    const p = paymentOf(await guestyWrite<any>('/payments/record', { reservationId, amount: amt, paymentMethod: { method: recordedMethod(method) }, note: note.slice(0, 500) }))
    return { ok: true, paymentId: String(p?._id || '') || undefined, status: String(p?.status || 'RECORDED'), raw: p }
  } catch (e: any) { return v3WriteError(errMsg(e), 'record') }
}

export { getToken }

// ─── COMPLETENESS (12-17): does v3's incremental search return every booking the legacy feed just saw change? ─────
/**
 * Called by the legacy incremental sync in shadow mode with the window it read and what changed. Asks v3 for the
 * same window (ids only, no money reads), folds misses into guesty_v3_shadow.completeness, and re-asks v3 about
 * misses older than 30 minutes to tell "late" (v3 caught up) from "never". Read-only on Guesty; swallows its errors.
 */
export async function shadowCompleteness(since: string, changed: Map<string, string[]>, budgetMs = 8_000): Promise<void> {
  const deadline = Date.now() + budgetMs
  try {
    if (!since || !changed.size) return
    const v3Ids = new Set<string>()
    for (let page = 0; page < 5 && Date.now() < deadline; page++) {
      const { results, hasMore } = await searchPage({ since, skip: page * 100, limit: 100 })
      for (const r of results) { const id = String(r?.reservationId || r?._id || r?.id || ''); if (id) v3Ids.add(id) }
      if (!hasMore || results.length < 100) break
    }
    if (Date.now() > deadline) return
    const { getSettingFresh, setSetting } = await import('./app-settings')
    const stored: any = await getSettingFresh<any>(V3_SHADOW_KEY, null)
    let c = foldCompleteness(stored?.completeness, { at: new Date().toISOString(), since, changed, v3Ids })
    const due = missesDue(c, Date.now())
    if (due.length && Date.now() < deadline) {
      const ids = due.map(m => m.id)
      const { results } = await searchPage({ ids, limit: 100 })
      const stamp = new Map<string, string | null>(ids.map(id => [id, null]))
      for (const r of results) { const id = String(r?.reservationId || r?._id || r?.id || ''); if (id) stamp.set(id, r?.lastUpdatedAt ? String(r.lastUpdatedAt) : null) }
      c = settleMisses(c, stamp, ids)
    }
    const fresh: any = await getSettingFresh<any>(V3_SHADOW_KEY, null)
    await setSetting(V3_SHADOW_KEY, { ...(fresh || {}), completeness: c }, 'guesty-v3-shadow')
  } catch (e: any) {
    console.error('[guesty-v3] completeness check failed', errMsg(e).slice(0, 200))
  }
}

// ─── THE NIGHTLY REHEARSAL (Jon, 12-18: "Fix it") ───────────────────────────────────────────────────────────────
/**
 * Every booking checking out from 30 days ago on, read through v3, rebuilt, and set beside the legacy row we
 * hold: field by field, by channel, and the totals the screens show (rehearsalAggregates). Also: bookings we
 * hold that v3 never returned, and the other way round. Reads Guesty (about 3 calls per 100 bookings plus a
 * few balance reads), writes only the summary row `guesty_v3_rehearsal`. Guest contact values never stored.
 */
export async function rehearsalV3(o: { budgetMs?: number; windowDays?: number; payCapPerPage?: number } = {}): Promise<any> {
  const started = Date.now()
  const deadline = started + (o.budgetMs ?? 250_000)
  const windowDays = o.windowDays ?? 30
  const errors: string[] = []
  const today = new Date().toISOString().slice(0, 10)
  const windowFrom = new Date(Date.now() - windowDays * 86_400_000).toISOString().slice(0, 10)
  // 1. What we hold (the legacy feed's rows) for the same window.
  const legacy = new Map<string, any>()
  let legacyPartial = false
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await supabaseAdmin().from('guesty_reservations').select('id, raw').gte('check_out', windowFrom).order('id').range(from, from + 999)
    if (error) { errors.push('legacy read: ' + String(error.message).slice(0, 120)); legacyPartial = true; break }
    for (const r of (data || []) as any[]) legacy.set(String(r.id), r.raw)
    if ((data || []).length < 1000) break
    if (from + 1000 >= 20_000) legacyPartial = true
  }
  // 2. The same window through v3. Each page waits at least 3 s (about 60 Guesty calls a minute at most from
  // here, leaving room for the 5-minute sync and the screens, which share the 120-a-minute budget).
  const byId = new Map<string, any>()
  let pages = 0, partial = false, carriedPages = 0
  for (let page = 0; ; page++) {
    if (page >= 60) { partial = true; errors.push('stopped at 60 pages with more to read'); break }
    if (late(deadline)) { partial = true; break }
    const t0 = Date.now()
    try {
      const res = await searchPage({ checkOutFrom: windowFrom, skip: page * 100, limit: 100 })
      pages++
      if (!res.results.length) break
      if (late(deadline)) { partial = true; break }
      const rows = await assemble(res.results, { payments: 'matters', payCap: o.payCapPerPage ?? 5, errors, deadline, guestReads: false })
      if (rows.some(r => r?.money?._v3?.carried)) carriedPages++
      for (const r of rows) byId.set(String(r._id), r)          // pages can overlap on equal check-out times
      if (!res.hasMore || res.results.length < 100) break
    } catch (e: any) { errors.push('page ' + page + ': ' + errMsg(e).slice(0, 120)); partial = true; break }
    const wait = 3000 - (Date.now() - t0)
    if (wait > 0) await new Promise(r => setTimeout(r, wait))
  }
  // Anything we hold that the paging did not return is asked for by id before it is called missing
  // (offset paging on a sort with ties can skip a booking between pages).
  if (!partial && !legacyPartial) {
    const unseen = Array.from(legacy.keys()).filter(id => !byId.has(id))
    for (const ch of chunk(unseen, 100)) {
      if (late(deadline)) { partial = true; break }
      try {
        const { results } = await searchPage({ ids: ch, limit: 100 })
        if (results.length) for (const r of await assemble(results, { payments: 'none', errors, deadline, guestReads: false })) byId.set(String(r._id), r)
      } catch (e: any) { errors.push('missing re-check: ' + errMsg(e).slice(0, 120)); partial = true; break }
      await new Promise(r => setTimeout(r, 1500))
    }
  }
  const rebuilt = Array.from(byId.values())
  // 3. Booking by booking.
  const pairs: RehearsalPair[] = []
  const per: { id: string; channel: string; status: string; diffs: FieldDiff[] }[] = []
  const hide = (f: string) => REDACT.has(f) || f.startsWith('guest.')
  for (const b of rebuilt) {
    const id = String(b._id), a = legacy.get(id)
    if (!a) continue
    pairs.push({ id, legacy: a, v3: b })
    const diffs: FieldDiff[] = [...diffReservation(a, b), ...((b._v3?.carried || []) as string[]).map(f => ({ field: '(not from v3) ' + f, legacy: 'present', v3: 'carried' }) as FieldDiff)].filter(d => d.source !== 'carried')
    const fr = b.money?._v3?.commissionFresh, lc = a?.money?.commission
    if (fr && lc !== undefined && lc !== null && (fr.value === null || Math.abs(Number(fr.value) - Number(lc)) >= 0.02)) diffs.push({ field: 'money.commission (fresh)', legacy: lc, v3: fr.value, source: fr.source } as FieldDiff)
    per.push({ id, channel: String(a?.source || b?.source || '?').toLowerCase(), status: String(a?.status || ''), diffs: diffs.map(d => hide(d.field) ? { field: d.field, legacy: '(differs)', v3: '(differs)' } : d) })
  }
  const got = new Set(rebuilt.map(b => String(b._id)))
  const missingInV3 = partial || legacyPartial ? [] : Array.from(legacy.keys()).filter(id => !got.has(id) && String(legacy.get(id)?.checkOutDateLocalized || legacy.get(id)?.checkOut || '').slice(0, 10) >= windowFrom)
  const extraInV3 = rebuilt.map(b => String(b._id)).filter(id => !legacy.has(id))
  const tally: Record<string, number> = {}, examples: Record<string, any[]> = {}
  const byChannel: Record<string, { compared: number; clean: number; fields: Record<string, number> }> = {}
  const commissionSources: Record<string, number> = {}
  for (const b of per) {
    const ch = (byChannel[b.channel] ||= { compared: 0, clean: 0, fields: {} })
    ch.compared++
    const material = b.diffs.filter(d => d.field !== 'lastUpdatedAt')
    if (!material.length) ch.clean++
    for (const d of material) {
      tally[d.field] = (tally[d.field] || 0) + 1
      ch.fields[d.field] = (ch.fields[d.field] || 0) + 1
      const xs = examples[d.field] || []
      if (xs.length < 5) examples[d.field] = [...xs, { id: b.id, channel: b.channel, status: b.status, legacy: d.legacy, v3: d.v3, ...(d.source ? { source: d.source } : {}) }]
    }
  }
  for (const b of rebuilt) {
    if (!legacy.has(String(b._id))) continue
    const h = String(b.money?._v3?.from?.commission || 'unknown'), f = String(b.money?._v3?.commissionFresh?.source || 'unknown')
    commissionSources['used:' + h] = (commissionSources['used:' + h] || 0) + 1
    commissionSources['fresh:' + f] = (commissionSources['fresh:' + f] || 0) + 1
  }
  const agg = rehearsalAggregates(pairs, today)
  const summary = {
    at: new Date().toISOString(), ms: Date.now() - started, windowFrom, partial, legacyPartial, pages, carriedPages,
    legacyRows: legacy.size, v3Rows: rebuilt.length, compared: per.length,
    clean: per.filter(b => !b.diffs.some(d => d.field !== 'lastUpdatedAt')).length,
    missingInV3: { count: partial || legacyPartial ? null : missingInV3.length, byStatus: missingInV3.reduce((m: Record<string, number>, id) => { const k = String(legacy.get(id)?.status || '?'); m[k] = (m[k] || 0) + 1; return m }, {}), ids: missingInV3.slice(0, 25) },
    extraInV3: { count: extraInV3.length, ids: extraInV3.slice(0, 25) },
    tally, byChannel, commissionSources, examples,
    months: agg.months, monthsDiffering: Object.entries(agg.months).filter(([, m]: any) => m.differs.length).map(([k, m]: any) => ({ month: k, fields: m.differs })),
    days: agg.days, daysDiffering: Object.entries(agg.days).filter(([, d]: any) => d.arrLegacy !== d.arrV3 || d.depLegacy !== d.depV3 || d.unitMoved).map(([k]) => k),
    customFields: agg.customFields,
    errors: errors.slice(0, 30),
  }
  try {
    const { getSettingFresh, setSetting } = await import('./app-settings')
    const prev: any = await getSettingFresh<any>(V3_REHEARSAL_KEY, null)
    // The last 14 nights' headline numbers, so a trend can be read without re-running anything.
    const history = [{ at: summary.at, compared: summary.compared, clean: summary.clean, missingInV3: summary.missingInV3.count, extraInV3: summary.extraInV3.count, partial: partial || legacyPartial, errors: errors.length }, ...((prev?.history as any[]) || [])].slice(0, 14)
    const w = await setSetting(V3_REHEARSAL_KEY, { ...summary, history }, 'guesty-v3-rehearsal')
    if (!w.ok) { (summary as any).saveError = String(w.error || 'not saved').slice(0, 200); console.error('[guesty-v3] rehearsal save failed', w.error) }
  } catch (e: any) { (summary as any).saveError = errMsg(e).slice(0, 200); console.error('[guesty-v3] rehearsal save failed', errMsg(e).slice(0, 200)) }
  return summary
}
