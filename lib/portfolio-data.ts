// THE PORTFOLIO ROLLUP (moved out of app/buildings/page.tsx in Lighthouse revamp PR 5 so the Properties summary route
// reads the very same numbers as the page). Unchanged apart from: the newest listing sync (syncedAt), how many test
// listings were left out, and each building's rating in the window before the selected one (the trend arrow).
import 'server-only'
import { unstable_cache } from 'next/cache'
import { unitLabel, unitNumber } from '@/lib/unit-label'
import { pageRows } from '@/lib/db-page'
import { isTestListing } from '@/lib/segments'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { listingsRefreshedAt } from '@/lib/guesty'
import { computeScore, rollupBuilding, ratingToStars, scoreGaps, lastOptimizedOf } from '@/lib/optimize-score'
import type { UnitRow } from '@/components/UnitTable'
import type { FixItem } from '@/components/FixNext'

const DEAD = ['inactive', 'disabled', 'archived', 'deleted']

// Heavy: pulls every listing's Guesty `raw` to compute scores. Cache the rollup across requests and
// recompute at most every 2 minutes so the portfolio page loads instantly instead of recomputing each hit.
export const getPortfolioData = unstable_cache(async (periodDays: number | null) => {
  const sb = supabaseAdmin()
  // Start of the selected rating window. null = all time (no cutoff).
  const sinceIso = periodDays == null ? null : new Date(Date.now() - periodDays * 86400_000).toISOString()
  // The window before it, same length: the rating's trend arrow on each building (Lighthouse revamp PR 5).
  const prevIso = periodDays == null ? null : new Date(Date.now() - 2 * periodDays * 86400_000).toISOString()
  // SLIM raw: full `raw` for 285 listings is tens of MB — cold hits (every deploy resets the
  // cache) took 10s+ and the page looked dead. Pull only the sub-fields computeScore reads.
  const [{ data: listingsAll }, workPage, revsPage] = await Promise.all([
    sb.from('guesty_listings')
      .select("id, title, nickname, building, unit, status, bedrooms, max_occupancy, address_city, amenities, pictures, last_optimized, createdAt:raw->>createdAt, pub:raw->publicDescription, pub2:raw->publicDescriptions, terms:raw->terms, integrations:raw->integrations, photoScore:raw->_photoScore, pidx:raw->_photoDigest, lastOptRaw:raw->>_lastOptimized, minN:raw->defaultListingMinNights, ib:raw->instantBookable, ib2:raw->instantBook, ci:raw->>defaultCheckInTime, ci2:raw->>checkInTime, co:raw->>defaultCheckOutTime, co2:raw->>checkOutTime, cancel:raw->>cancellationPolicy, prices:raw->prices, airbnbCancel:raw->airbnb->>cancellationPolicy, bookingCancel:raw->bookingcom->>cancellationPolicy")
      .limit(1000), // deliberate cap: one row per listing, ~290
    // Open work per building is a COUNT, so it reads every open work order, paged by id — not an
    // unordered first 1,000.
    pageRows((a, b) => sb.from('field_requests').select('id, building').in('status', ['open', 'in_progress']).order('id').range(a, b)),
    // PAGED, and ORDERED. `.limit(20000)` returned 1,000 of 3,760 reviews — an arbitrary 27% sample
    // with no ordering at all, averaged into every building's star rating on this page. See
    // lib/db-page.ts. Ordering by id is what makes the page boundaries stable; without it PostgREST
    // repeats and skips rows across pages.
    pageRows((a, b) => sb.from('guesty_reviews').select('id, listing_id, rating, created_at, excluded_from_score').order('id').range(a, b), 20),
  ])
  // TEST LISTINGS STAY OFF (Lighthouse revamp PR 0, 2026-12-10): a Guesty nickname that starts with "!" ("! Jon's Unit",
  // 0 bookings) is a test or placeholder. It led Needs work as building "Jons". Left in Guesty, kept out of the scores here.
  const listings = (listingsAll || []).filter((l: any) => !isTestListing(l.nickname))
  const revs = revsPage.rows
  const work = workPage.rows
  if (workPage.truncated) console.error('[buildings] open work-order read stopped early — building counts may be low')
  // Rebuild the slim raw object computeScore expects.
  const slimRaw = (l: any) => ({
    publicDescription: l.pub, publicDescriptions: l.pub2, terms: l.terms, integrations: l.integrations,
    _photoScore: l.photoScore, _photoDigest: l.pidx, _lastOptimized: l.lastOptRaw, defaultListingMinNights: l.minN, instantBookable: l.ib, instantBook: l.ib2,
    defaultCheckInTime: l.ci, checkInTime: l.ci2, defaultCheckOutTime: l.co, checkOutTime: l.co2,
    cancellationPolicy: l.cancel, prices: l.prices,
    airbnb: { cancellationPolicy: l.airbnbCancel }, bookingcom: { cancellationPolicy: l.bookingCancel },
  })

  const _cnt: Record<string, number> = {}
  const _sum: Record<string, number> = {}
  // Same, but only reviews inside the selected window — drives the period rating on each card.
  const _cntP: Record<string, number> = {}
  const _sumP: Record<string, number> = {}
  const _cntQ: Record<string, number> = {}   // previous window
  const _sumQ: Record<string, number> = {}
  // Normalize every rating to 0-5 stars before averaging - a Booking 9/10 must not average in as 9.
  ;(revs ?? []).forEach((r: any) => {
    if (r.excluded_from_score) return
    const st = ratingToStars(r.rating); if (st == null) return
    const id = String(r.listing_id)
    _sum[id] = (_sum[id] || 0) + st; _cnt[id] = (_cnt[id] || 0) + 1
    // A review with no created_at can't be placed in a window — it still counts all-time.
    if (sinceIso && prevIso && r.created_at && String(r.created_at) >= prevIso && String(r.created_at) < sinceIso) { _sumQ[id] = (_sumQ[id] || 0) + st; _cntQ[id] = (_cntQ[id] || 0) + 1 }
    if (sinceIso && (!r.created_at || String(r.created_at) < sinceIso)) return
    _sumP[id] = (_sumP[id] || 0) + st; _cntP[id] = (_cntP[id] || 0) + 1
  })
  const _sib: Record<string, string[]> = {}
  ;(listings ?? []).forEach((l: any) => { const bb = rollupBuilding(l.building); if (!bb) return; const arr = _sib[bb] || (_sib[bb] = []); const am = Array.isArray(l.amenities) ? l.amenities : []; for (const a of am) if (!arr.includes(a)) arr.push(a) })
  const workByBuilding: Record<string, number> = {}
  ;(work ?? []).forEach((w: any) => {
    const b = rollupBuilding(w.building)
    if (b && b !== 'Unassigned') workByBuilding[b] = (workByBuilding[b] || 0) + 1
  })

  type B = {
    name: string; city?: string; unitCount: number; beds: number; sleeps: number; active: number; scores: number[]
    rSum: number; rCnt: number; rSumP: number; rCntP: number; rSumQ: number; rCntQ: number
    weak: number; mid: number; fresh: number
  }
  // CLEAN-UP (Jon, 2026-11-20): NEW IS NOT WEAK. A unit Guesty created in the last 60 days that has
  // no review yet is still being set up — "Crosby" (added Nov 18, score 38) led the whole list as the
  // second-worst building. Such a unit keeps its score but is not counted as weak.
  const NEW_DAYS = 60
  const newSince = Date.now() - NEW_DAYS * 86400_000
  const map = new Map<string, B>()
  const units: UnitRow[] = []
  const fixes: FixItem[] = []

  ;(listings ?? []).forEach((l: any) => {
    const name = rollupBuilding(l.building)
    if (!map.has(name)) map.set(name, { name, city: l.address_city || undefined, unitCount: 0, beds: 0, sleeps: 0, active: 0, scores: [], rSum: 0, rCnt: 0, rSumP: 0, rCntP: 0, rSumQ: 0, rCntQ: 0, weak: 0, mid: 0, fresh: 0 })
    const b = map.get(name)!
    b.unitCount += 1
    b.beds += Number(l.bedrooms) || 0
    b.sleeps += Number(l.max_occupancy) || 0
    const dead = DEAD.includes(String(l.status || '').toLowerCase())
    const id = String(l.id)
    const isBeach = /beach/i.test(String(l.address_city || ''))
    const listingForScore = { ...l, raw: slimRaw(l) }
    const res = computeScore(listingForScore, {
      isBeach,
      siblingAmenities: _sib[name] || [],
      avgRating: _cnt[id] ? Math.round((_sum[id] / _cnt[id]) * 100) / 100 : null,
      reviewCount: _cnt[id] || 0,
    })
    const createdMs = l.createdAt ? Date.parse(String(l.createdAt)) : NaN
    const isNew = !dead && !_cnt[id] && Number.isFinite(createdMs) && createdMs >= newSince
    if (!dead) {
      b.active += 1
      b.scores.push(res.overall)
      if (isNew) b.fresh += 1
      else if (res.overall < 60) b.weak += 1
      else if (res.overall < 75) b.mid += 1
      // Roll ratings up by REVIEW, not by unit: sum stars / total reviews. Averaging each unit's
      // average would let a 1-review unit swing the building as hard as a 200-review one.
      // Active units only, so the card's rating and score describe the same set of units.
      b.rSum += _sum[id] || 0; b.rCnt += _cnt[id] || 0
      b.rSumP += _sumP[id] || 0; b.rCntP += _cntP[id] || 0
      b.rSumQ += _sumQ[id] || 0; b.rCntQ += _cntQ[id] || 0
    }
    if (!b.city && l.address_city) b.city = l.address_city

    const title = String(l.title || l.nickname || 'Untitled unit')   // marketing title — scored below
    const opsName = unitLabel(l)                                      // what a human reads: "Arya 1704/1"
    const gaps = scoreGaps(res).filter(g => g.kind !== 'recommend')
    const amenities: string[] = Array.isArray(l.amenities) ? l.amenities : []
    units.push({
      id, name: opsName, marketingTitle: title, building: name, unit: unitNumber(l), dead, isNew,
      score: res.overall,
      titleLen: title.length,
      sections: res.description.sections.length,
      photos: res.photos.count,
      photoQuality: res.photos.aiQuality,
      amenities: amenities.length,
      mustFix: res.amenities.mustFix.length,
      rating: _cntP[id] ? Math.round((_sumP[id] / _cntP[id]) * 100) / 100 : null,
      reviews: _cntP[id] || 0,
      occupancy: null, adr: null, revpar: null,   // filled in from lib/unit-revenue at render
      lastOptimized: lastOptimizedOf(listingForScore).at,
      instantBook: res.settings.meta.instantRaw == null ? null : !!res.settings.meta.instant,
      topGap: gaps.length ? { label: gaps[0].label, points: gaps[0].points } : null,
    })
    if (!dead) {
      for (const g of gaps) {
        // A sub-0.5-point gap is noise on a worklist meant to be worked through in order.
        if (g.points < 0.5) continue
        fixes.push({ unitId: id, unitName: opsName, building: name, pillar: g.pillar, label: g.label, note: g.note, points: g.points, severity: g.severity })
      }
    }
  })

  const allScores: number[] = []
  let pSum = 0, pCnt = 0, pSumP = 0, pCntP = 0
  const star = (sum: number, cnt: number) => (cnt ? Math.round((sum / cnt) * 100) / 100 : null)
  const buildings = Array.from(map.values()).map(b => {
    allScores.push(...b.scores)
    pSum += b.rSum; pCnt += b.rCnt; pSumP += b.rSumP; pCntP += b.rCntP
    const avg = b.scores.length ? Math.round(b.scores.reduce((s, n) => s + n, 0) / b.scores.length) : null
    const { scores, rSum, rCnt, rSumP, rCntP, rSumQ, rCntQ, ...rest } = b
    return {
      ...rest, avg,
      rating: star(rSum, rCnt), reviewCount: rCnt,           // all time
      ratingP: star(rSumP, rCntP), reviewCountP: rCntP,      // selected window
      ratingPrev: star(rSumQ, rCntQ), reviewCountPrev: rCntQ, // the window before it (trend)
    }
  }).sort((a, b) => (a.avg ?? 999) - (b.avg ?? 999)) // weakest portfolios first

  // ONE TRUE NUMBER (Jon, 2026-11-20). The header said "318 units" while the tab beside it said
  // "Units 265": 318 is every listing Guesty holds, 265 the active ones, and the 53 between them are
  // inactive listings (18 of them Waves). Every score and rating on this page is active units only,
  // so active is the number the page states; the inactive count rides along in the hover text.
  const totalUnits = (listings ?? []).length
  // "Guesty as of" in the header: when every listing was last re-read. Not the newest row's own time, because one listing
  // pushed from here would make the whole page look fresh.
  const syncedAt = (await listingsRefreshedAt().catch(() => null)) || ''
  const testLeftOut = (listingsAll || []).length - (listings || []).length
  const portfolioAvg = allScores.length ? Math.round(allScores.reduce((s, n) => s + n, 0) / allScores.length) : null
  return {
    buildings, workByBuilding, totalUnits, portfolioAvg, units, fixes, syncedAt, testLeftOut, newDays: NEW_DAYS,
    portfolioRating: star(pSum, pCnt), portfolioReviews: pCnt,
    portfolioRatingP: star(pSumP, pCntP), portfolioReviewsP: pCntP,
  }
  // NOTE: the cache key must vary by period, or every window would serve whichever one warmed
  // the cache first. unstable_cache hashes the callback's ARGUMENTS into the key on top of these
  // keyParts, so passing periodDays in is what keeps the four windows separate. Bumped to v3
  // because the cached shape changed (units + fixes added); v4 for isNew / mid / fresh; v5 for syncedAt, testLeftOut and the previous-window rating.
}, ['portfolio-rollup-v5'], { revalidate: 120, tags: ['portfolio'] })

