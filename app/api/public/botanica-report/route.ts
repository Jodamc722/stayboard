// PUBLIC (share-password gated) Botanica performance report for the hotel's Area GM.
// Daily stay-date rows since opening: inventory (phased), room nights sold, occupancy,
// revenue (ADR INCLUDES cleaning — matches every report already sent), cleaning revenue.
// No PII: numbers only, no guest data.
//
// WHICH STAYS (Jon, 2026-12-21: "Botanica is Airbnb"; lib/garden/botanica-rule): Airbnb bookings only, never
// HotelTonight or another channel. Read through lib/garden/segments loadStays (scope 'botanica'), so this ties to the
// Garden reports: Guesty for Airbnb nights before the Dec 8 2026 Cloudbeds cutover, Cloudbeds from it on, a ported
// stay counted once (matched by confirmation code). Money on one labelled basis (BOTANICA_BASIS); a Cloudbeds stay
// with no rate is counted as nights and left out of ADR (`unpriced`).
// ONE HOTEL (Jon, 2026-12-21 20:40Z: "Botanica is garden. They're the same property"): `inv` is the hotel's rooms, so
// Botanica's occupancy is its SHARE of the hotel; each day also carries the hotel's nights and revenue (hotelRns,
// hotelRev) so the page shows hotel = Botanica + Garden. The separate Botanica unit count (PHASES) is retired.
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { linkGate } from '@/lib/passcode-gate'
import { botanicaCode } from '@/lib/share-links'
import { loadStays, inScope, roomsOn, sellableRooms } from '@/lib/garden/segments'
import { BOTANICA_BASIS, BOTANICA_CUTOVER } from '@/lib/garden/botanica-rule'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const OPEN_DATE = '2026-05-01'
// Phased inventory (units live). A+B = 32 from May 4, Forrest +18 = 50 from Jun 17.
// When another building goes live, add a phase here.
const PHASES = [{ from: '2026-05-04' }]   // opening day, shown on the page
function ymd(d: Date) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d) }
function addDays(iso: string, n: number) { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }
function dow(iso: string) { return new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short' }) }
function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }
function daysBetween(a: string, b: string): number {
  const ms = new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()
  return Math.round(ms / 86400000)
}

export async function GET(req: NextRequest) {
  // ITS OWN PASSWORD (2026-09-18, P0-4). This report carries owner money and used to open on the
  // vendor share password every cleaning crew holds. A signed-in Lighthouse user opens it too.
  // share_links row 'botanica-report' since 2026-09-18 — its own passcode, its own revoke.
  // Every figure here is owner money, so a signed-in teammate opens it on their login only with
  // dollar access; without it they are asked for the link's passcode like any visitor (B-5).
  const gate = await linkGate(botanicaCode(req.nextUrl.searchParams.get('k')), { kinds: ['botanica'], money: true })
  if (!gate.ok) return gate.res
  const debug = new URL(req.url).searchParams.get('debug') === '1'
  try {
    const db = supabaseAdmin()
    const today = ymd(new Date())

    // Botanica unit listings only — no "Full" combo listings, no retired listings.
    const { data: listings } = await db.from('guesty_listings').select('id,nickname,title,building,status,pictures')
    const ids: string[] = []
    const bannerCands: { name: string; url: string; count: number; full: boolean }[] = []
    for (const l of (listings || []) as any[]) {
      const name = str(l.nickname || l.title)
      if (!/botanica/i.test(str(l.building)) && !/botanica/i.test(name)) continue
      if (/inactive|disabled|archived|deleted/i.test(str(l.status))) continue
      const isFull = /\bfull\b/i.test(name)
      if (!isFull) ids.push(String(l.id))
      // Photos live on the mirror as an array of URL strings (see lib/guesty pictures map).
      const pics = Array.isArray(l.pictures) ? l.pictures.filter((p: any) => typeof p === 'string' && p.indexOf('https://') === 0) : []
      if (pics.length) bannerCands.push({ name, url: str(pics[0]), count: pics.length, full: isFull })
    }
    if (!ids.length) return NextResponse.json({ ok: false, error: 'No Botanica listings found' }, { status: 500 })
    // Banner photo: prefer a "Full"/building hero (usually the exterior), then the listing with the most photos.
    bannerCands.sort((a, b) => (a.full === b.full ? 0 : a.full ? -1 : 1) || b.count - a.count || a.name.localeCompare(b.name))
    const autoBanner = bannerCands.length ? bannerCands[0].url : null
    const bannerOptions = bannerCands.slice(0, 10).map(c => ({ name: c.name, url: c.url }))
    // A saved pick (app_settings key 'banner_overrides') wins over the auto-pick, for everyone on the link.
    let bannerOverride: string | null = null
    try {
      const { data: bo } = await db.from('app_settings').select('value').eq('key', 'banner_overrides').limit(1)
      const row: any = Array.isArray(bo) ? bo[0] : null
      if (row && row.value) { const j = JSON.parse(row.value); const u = j && typeof j === 'object' ? j['report:botanica'] : null; if (typeof u === 'string' && u) bannerOverride = u }
    } catch {}
    const bannerImage = bannerOverride || autoBanner

    // Botanica's stays (Airbnb only), the same reader as the Garden reports. Cancelled and no-show stays are not nights.
    const all = await loadStays(OPEN_DATE, addDays(today, 400))
    const live = all.stays.filter(x => x.status !== 'canceled' && x.status !== 'no_show')
    const resv = live.map(st => inScope(st, 'botanica')).filter((x): x is NonNullable<typeof x> => !!x)
    const hotelRooms = sellableRooms(all.rooms)   // 155 less the rooms blocked in Cloudbeds

    const rns: Record<string, number> = {}
    const rev: Record<string, number> = {}
    const cln: Record<string, number> = {}
    const unp: Record<string, number> = {}
    // Arrival-keyed metrics, bucketed by CHECK-IN date: LOS (avg nights per stay) and booking
    // window (avg days between when a stay was booked and its check-in). Standard hotel convention.
    const arrCnt: Record<string, number> = {}
    const arrNts: Record<string, number> = {}
    const arrLead: Record<string, number> = {}
    const arrLeadCnt: Record<string, number> = {}
    // How far forward we show on-the-books nights: the last booked night, capped ~90 days out.
    const FUTURE_CAP = 90
    const capDay = addDays(today, FUTURE_CAP)
    let lastDay = today
    for (const r of resv) { const ln = addDays(r.checkOut, -1); if (ln > lastDay && ln <= capDay) lastDay = ln }

    let rateMissingStays = 0
    for (const r of resv) {
      const ci = r.checkIn, co = r.checkOut
      if (!ci || !co || co <= ci) continue
      const nights = Math.max(1, r.nights || daysBetween(ci, co))
      // Nightly value = (rent + cleaning) / nights: ADR includes cleaning, as on every report already sent.
      const perNight = r.total / nights
      const perNightClean = r.fees / nights
      if (r.rateMissing) rateMissingStays++
      if (ci >= OPEN_DATE && ci <= lastDay) {
        arrCnt[ci] = (arrCnt[ci] || 0) + 1
        arrNts[ci] = (arrNts[ci] || 0) + nights
        const cr = str(r.bookedAt).slice(0, 10)
        if (cr && cr <= ci) { arrLead[ci] = (arrLead[ci] || 0) + daysBetween(cr, ci); arrLeadCnt[ci] = (arrLeadCnt[ci] || 0) + 1 }
      }
      let d = ci < OPEN_DATE ? OPEN_DATE : ci
      const stop = co <= lastDay ? co : addDays(lastDay, 1)
      while (d < stop) {
        const n = roomsOn(r, Date.parse(d + 'T00:00:00Z'))
        rns[d] = (rns[d] || 0) + n
        if (r.rateMissing) unp[d] = (unp[d] || 0) + n
        rev[d] = (rev[d] || 0) + perNight
        cln[d] = (cln[d] || 0) + perNightClean
        d = addDays(d, 1)
      }
    }

    // The hotel's nights and revenue on each date (every channel), for the split.
    const hRns: Record<string, number> = {}, hRev: Record<string, number> = {}
    for (const x of live) {
      const per = x.total / Math.max(1, x.nights)
      for (let d = x.checkIn < OPEN_DATE ? OPEN_DATE : x.checkIn; d < x.checkOut && d <= lastDay; d = addDays(d, 1)) { hRns[d] = (hRns[d] || 0) + roomsOn(x, Date.parse(d + 'T00:00:00Z')); hRev[d] = (hRev[d] || 0) + per }
    }
    const days: { date: string; dow: string; inv: number; rns: number; rev: number; cleaning: number; arr: number; arrNights: number; arrLead: number; arrLeadCnt: number; unpriced: number; hotelRns: number; hotelRev: number }[] = []
    for (let d = OPEN_DATE; d <= lastDay; d = addDays(d, 1)) {
      days.push({ date: d, dow: dow(d), inv: hotelRooms, hotelRns: hRns[d] || 0, hotelRev: Math.round((hRev[d] || 0) * 100) / 100, rns: rns[d] || 0, rev: rev[d] || 0, cleaning: cln[d] || 0, arr: arrCnt[d] || 0, arrNights: arrNts[d] || 0, arrLead: arrLead[d] || 0, arrLeadCnt: arrLeadCnt[d] || 0, unpriced: unp[d] || 0 })
    }

    const { data: syncSt } = await db.from('guesty_sync_status').select('last_sync_at').eq('entity', 'reservations').maybeSingle()
    const lastSync = syncSt && syncSt.last_sync_at ? String(syncSt.last_sync_at) : null

    // ?debug=1: where the nights come from, to check the split (numbers only, still behind the share gate).
    let reconcile: any = undefined
    if (debug) {
      reconcile = { months: {} as Record<string, any>, listingCount: ids.length, stays: resv.length, partial: all.partial }
      for (const r of resv) {
        const mk = r.checkIn.slice(0, 7), mo = reconcile.months[mk] || (reconcile.months[mk] = { guesty: 0, cloudbeds: 0, rateMissing: 0 })
        mo[r.origin] += 1; if (r.rateMissing) mo.rateMissing += 1
      }
    }
    return NextResponse.json({ ok: true, label: 'Botanica', rule: 'Airbnb bookings only (never HotelTonight). Guesty before ' + BOTANICA_CUTOVER + ', Cloudbeds from it.', basis: BOTANICA_BASIS, rateMissingStays, partial: all.partial, openedOn: PHASES[0].from, today, through: lastDay, bannerImage, bannerOverride, bannerOptions, lastSync, hotelRooms, days, reconcile })
  } catch (e: any) {
    console.error('[botanica-report]', e)
    return NextResponse.json({ ok: false, error: 'The report could not be built. Try again.' }, { status: 500 })
  }
}
