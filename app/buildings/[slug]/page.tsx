// Building drill-in — every unit in one building, each with its own Optimize Score.
// Reached from the Portfolio page (/buildings). Click a unit to open its full detail +
// AI optimizer at /listings/[id].
import { redirect, notFound } from 'next/navigation'
import { unitLabel, unitSubLabel } from '@/lib/unit-label'
import Link from 'next/link'
import { createClient } from '@/lib/supabase-server'
import { computeScore, rollupBuilding, slugToBuilding, band, bandUi } from '@/lib/optimize-score'
import { Shell } from '@/components/Shell'
import { BulkAmenityPanel } from '@/components/BulkAmenityPanel'
import { BulkPolicyPanel } from '@/components/BulkPolicyPanel'
import { BasePricePanel } from '@/components/BasePricePanel'
import { bookedNightly, unitStrategy, buildingStrategy, typeKey, typeLabel } from '@/lib/listing-strategy'
import { BulkPhotoPanel } from '@/components/BulkPhotoPanel'
import { BulkListingCopy } from '@/components/BulkListingCopy'
import { BulkRegenerate } from '@/components/BulkRegenerate'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { Building2, BedDouble, Bath, Users, MapPin, ArrowLeft, ArrowRight, Image as ImageIcon, Sparkles, MessageSquare, ExternalLink } from 'lucide-react'
import { ratingToStars } from '@/lib/optimize-score'
import { pageRows } from '@/lib/db-page'
import { resolveAmenity } from '@/lib/guesty-amenities'
import { otaLinksFrom } from '@/lib/ota-links'
import { isCurrentChannelReview } from '@/lib/channel-current-review'
import { licenseBadge, BADGE_LABEL, type Badge } from '@/lib/building-licenses-rules'

export const dynamic = 'force-dynamic'

const DEAD = ['inactive', 'disabled', 'archived', 'deleted']

// True if the host has publicly replied to this review (mirrors the listing page logic).
function hasHostReply(raw: any, reply: any): boolean {
  if (typeof reply === 'string' && reply.trim()) return true
  if (!raw || typeof raw !== 'object') return false
  const rr = raw.rawReview || raw.raw || {}
  const arrays = [raw.reviewReplies, rr.reviewReplies].filter(Array.isArray)
  for (const arr of arrays) for (const x of arr) { const t = x?.reply ?? x?.text ?? x?.body ?? x?.response; if (t && String(t).trim()) return true }
  const hr = rr.host_response ?? rr.hostResponse ?? raw.hostResponse ?? null
  return !!(hr && String(hr).trim())
}

export default async function BuildingPage({ params }: { params: { slug: string } }) {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const target = slugToBuilding(params.slug)

  // THIS BUILDING'S ROWS ONLY (2026-09-29). This read pulled every listing's full Guesty `raw` —
  // tens of MB across the portfolio — to keep one building's units, from an unordered first 1,000.
  // The building is now picked from a slim id + building index (paged, by id), and the full row,
  // raw included (computeScore reads a dozen raw paths), is read for this building's units alone.
  const index = await pageRows<any>((a, b) => supabase.from('guesty_listings').select('id, building').order('id').range(a, b))
  if (index.truncated) console.error('[buildings/' + params.slug + '] listing index read stopped early — units may be missing')
  const ids = index.rows.filter((l: any) => rollupBuilding(l.building).toLowerCase() === target).map((l: any) => String(l.id))
  const all: any[] = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase
      .from('guesty_listings')
      .select('id, title, nickname, building, unit, room_type, status, bedrooms, bathrooms, max_occupancy, address_city, address_state, amenities, pictures, raw, last_optimized, photo_score')
      .in('id', ids.slice(i, i + 100))
      .order('id')
    if (error) console.error('[buildings/' + params.slug + '] unit read failed', error.message)
    all.push(...(data ?? []))
  }

  const units = all.filter((l: any) => rollupBuilding(l.building).toLowerCase() === target)
  if (units.length === 0) notFound()

  const buildingName = rollupBuilding(units[0].building)

  // SPEED (Jon, 2026-11-20): the booked-rate read needs only the unit ids, so it starts here and
  // runs alongside the review read instead of after it. Same call, same result, one wait less.
  const live = units.filter((u: any) => !DEAD.includes(String(u.status || '').toLowerCase()))
  const bookedP = bookedNightly(supabaseAdmin(), live.map((u: any) => String(u.id))).catch(() => new Map())

  // Per-unit "reviews to respond" count (real reviews with no host reply), for quick auditing.
  const unitIds = units.map((u: any) => u.id)
  const notResponded: Record<string, number> = {}
  const _sum: Record<string, number> = {}
  const _cnt: Record<string, number> = {}
  // Average review score PER CHANNEL (Jon, 2026-11-09: "need to see average score of the active units per
  // channel too, super important"): per unit and for the building's active units. Ratings are stored on the
  // 5-star scale; Booking.com is shown back on its own /10 (lib/review-scale).
  const chOf = (c: any): string => { const x = String(c || ''); return /airbnb/i.test(x) ? 'Airbnb' : /homeaway|vrbo/i.test(x) ? 'Vrbo' : /booking/i.test(x) ? 'Booking.com' : /expedia/i.test(x) ? 'Expedia' : '' }
  const chU: Record<string, Record<string, { sum: number; n: number }>> = {}
  const _retired: Record<string, number> = {}
  const unitById: Record<string, any> = {}
  for (const u of units) unitById[String((u as any).id)] = u
  try {
    const sb = supabaseAdmin()
    // PAGED + ORDERED + STAR-NORMALISED (2026-09-03). This read was `.limit(5000)` with no order —
    // an arbitrary 1,000-review sample — and averaged raw ratings, so a Booking.com 9/10 counted
    // as nine stars. The same unit scored differently here than on /buildings and /listings/[id].
    const { rows: revs } = await pageRows<any>((a, b) => sb.from('guesty_reviews').select('id, listing_id, rating, reply, raw, excluded_from_score, channel').in('listing_id', unitIds).order('id').range(a, b), 12)
    for (const r of (revs ?? [])) {
      if ((r as any).excluded_from_score) continue
      const stars = ratingToStars((r as any).rating)
      if (stars == null) continue
      // Only reviews left on the listing that is live now (a recreated Airbnb room starts over).
      const _ch0 = chOf((r as any).channel || (r as any).raw?.channel || (r as any).raw?.channelId)
      const _l = unitById[String((r as any).listing_id)]
      if (_l && !isCurrentChannelReview((r as any).raw, _l.raw, _ch0)) { _retired[_ch0] = (_retired[_ch0] || 0) + 1; continue }
      const _rid = String((r as any).listing_id); _sum[_rid] = (_sum[_rid] || 0) + stars; _cnt[_rid] = (_cnt[_rid] || 0) + 1
      const _ch = chOf((r as any).channel || (r as any).raw?.channel || (r as any).raw?.channelId)
      if (_ch) { const m = (chU[_rid] = chU[_rid] || {}); const g = (m[_ch] = m[_ch] || { sum: 0, n: 0 }); g.sum += stars; g.n++ }
      if (hasHostReply((r as any).raw, (r as any).reply)) continue
      const id = (r as any).listing_id
      notResponded[id] = (notResponded[id] || 0) + 1
    }
  } catch { /* reviews are best-effort */ }
  const city = units.find((u: any) => u.address_city)?.address_city || ''
  const isBeach = /beach/i.test(String(city))

  // Sibling amenities across the building → powers "other units have it, add it" suggestions.
  const siblingAmenities: string[] = Array.from(new Set(
    units.flatMap((u: any) => Array.isArray(u.amenities) ? u.amenities : (Array.isArray(u.raw?.amenities) ? u.raw.amenities : []))
  ))

  // Bulk tools act on live units only — a retired listing never needs amenities, fees or photos.
  const bulkUnits = units.filter((u: any) => !DEAD.includes(String(u.status || '').toLowerCase())).map((u: any) => { const amenities = (Array.isArray(u.amenities) ? u.amenities : (Array.isArray(u.raw?.amenities) ? u.raw.amenities : [])) as string[]; const cf = Number(u.raw?.prices?.cleaningFee); return { id: u.id, name: unitLabel(u), amenityCount: amenities.length, amenities, cleaningFee: Number.isFinite(cf) ? cf : null } })
  // Offer only names Guesty will keep — a sibling's legacy spelling ("Smart TV") would be dropped on save.
  const bulkAddable = Array.from(new Set(siblingAmenities.map(a => resolveAmenity(a)).filter((x): x is string => !!x))).sort((a, b) => a.localeCompare(b))

  // STRATEGY (2026-11-18): what copy cannot fix — rating, thin reviews, a base price far from what
  // nights sell for, units that are the same on paper. Shown beside the score, never inside it.
  const booked = await bookedP
  const typeCount: Record<string, number> = {}
  for (const u of live) typeCount[typeKey(u)] = (typeCount[typeKey(u)] || 0) + 1
  const stratOf = (l: any) => {
    const id = String(l.id), b = booked.get(id)
    const baseN = Number(l.raw?.prices?.basePrice)
    return {
      avgRating: _cnt[id] ? Math.round((_sum[id] / _cnt[id]) * 100) / 100 : null, reviewCount: _cnt[id] || 0,
      base: Number.isFinite(baseN) && baseN > 0 ? baseN : null, booked: b?.rate ?? null, bookedNights: b?.nights || 0,
      bedrooms: l.bedrooms, bathrooms: l.bathrooms, max_occupancy: l.max_occupancy,
    }
  }
  const bStrategy = buildingStrategy(live.map(stratOf))

  const scored = units.map((l: any) => {
    const dead = DEAD.includes(String(l.status || '').toLowerCase())
    const st = stratOf(l)
    const res = computeScore(l, { isBeach, siblingAmenities, avgRating: st.avgRating, reviewCount: st.reviewCount })
    const flags = dead ? [] : unitStrategy({ ...st, sisters: (typeCount[typeKey(l)] || 1) - 1, typeWords: typeLabel(l, true), buildingHref: '' })
    return { l, dead, score: res.overall, suggestions: res.amenities.suggestions, mustFix: res.amenities.mustFix, flags }
  }).sort((a, b) => {
    if (a.dead !== b.dead) return a.dead ? 1 : -1
    return a.score - b.score // weakest units first
  })

  const activeScores = scored.filter(s => !s.dead).map(s => s.score)
  const CH_ORDER = ['Airbnb', 'Vrbo', 'Booking.com', 'Expedia']
  const showRating = (avg5: number, ch: string) => ch === 'Booking.com' || ch === 'Expedia' ? (Math.round(avg5 * 2 * 10) / 10) + '/10' : (Math.round(avg5 * 100) / 100).toFixed(2)
  const bChan = CH_ORDER.map(ch => {
    let sum = 0, n = 0, units = 0
    for (const sc of scored) { if (sc.dead) continue; const g = chU[String(sc.l.id)]?.[ch]; if (g && g.n) { sum += g.sum; n += g.n; units++ } }
    return { ch, avg: n ? sum / n : null, n, units }
  }).filter(x => x.n > 0)
  const avg = activeScores.length ? Math.round(activeScores.reduce((s, n) => s + n, 0) / activeScores.length) : null
  const ui = avg != null ? bandUi(band(avg)) : null

  // LICENSES (Jon, 2026-12-16: "Attach licensing somehow in a tab and organize it somewhere in Lighthouse that's easily
  // accessible."): this building's licenses, worst status first, as a link to /licenses?building=. Fail-quiet.
  let licTag: { n: number; worst: Badge | null } = { n: 0, worst: null }
  try {
    const { data: lic } = await supabaseAdmin().from('building_licenses').select('*').eq('active', true).ilike('building', buildingName)
    const todayET = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    const order: Badge[] = ['expired', 'expiring', 'unverified', 'current']
    const badges = ((lic || []) as any[]).map(l => licenseBadge(l, todayET).badge)
    licTag = { n: badges.length, worst: order.find(b => badges.includes(b)) || null }
  } catch { /* the link still shows */ }

  return (
    <Shell>
      <Link href="/buildings" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink mb-4"><ArrowLeft size={15} /> Back to Properties</Link>

      <header className="mb-6 flex items-start justify-between gap-4 flex-wrap">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted font-semibold flex items-center gap-1.5"><Building2 size={13} /> Building</p>
          <h1 className="text-3xl font-bold text-ink mt-1 tracking-tight">{buildingName}</h1>
          <p className="text-sm text-muted mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {city && <span className="inline-flex items-center gap-1"><MapPin size={12} /> {city}</span>}
            {/* CLEAN-UP (Jon, 2026-11-20): "1 units"; and the count is the live units, with the retired ones named. */}
            <span>{live.length} {live.length === 1 ? 'unit' : 'units'}{units.length > live.length ? ` · ${units.length - live.length} inactive` : ''}</span>
            <Link href={'/licenses?building=' + encodeURIComponent(buildingName)} title="This building's licenses: status, units, inspections, what is due"
              className={'font-semibold hover:underline ' + (licTag.worst === 'expired' ? 'text-rose-700' : licTag.worst === 'expiring' ? 'text-amber-800' : 'text-brand-700')}>
              {licTag.n ? `Licenses (${licTag.n}) · ${BADGE_LABEL[licTag.worst as Badge]}` : 'Licenses · none on file'} →
            </Link>
          </p>
          {bChan.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {bChan.map(x => (
                <span key={x.ch} className="inline-flex items-baseline gap-1.5 rounded-xl border border-line bg-white px-3 py-1.5" title={'Average review score on ' + x.ch + ' across ' + x.units + ' active unit' + (x.units === 1 ? '' : 's') + ' (' + x.n + ' reviews)'}>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{x.ch}</span>
                  <span className="text-[15px] font-bold tabular-nums text-ink">★ {showRating(x.avg as number, x.ch)}</span>
                  <span className="text-[11px] text-muted tabular-nums">{x.n} reviews</span>
                </span>
              ))}
              {Object.keys(_retired).length ? <span className="text-[11px] text-muted" title="Reviews left on channel listings that have since been recreated — the guest-facing score no longer includes them">Current listings only · {Object.entries(_retired).map(([c, n]) => n + ' old ' + c + ' review' + (n === 1 ? '' : 's') + ' left out').join(' · ')}</span> : null}
            </div>
          ) : null}
        </div>
        {avg != null && ui && (
          <div className={`flex flex-col items-center justify-center w-20 h-20 rounded-2xl ring-1 flex-shrink-0 ${ui.ring}`} title="Building Optimize Score">
            <span className="text-2xl font-bold tabular-nums leading-none">{avg}</span>
            <span className="text-[9px] uppercase tracking-wider font-semibold mt-0.5">Optimize</span>
          </div>
        )}
      </header>

      {bStrategy.length > 0 ? (
        <section className="mb-5 rounded-2xl border border-line bg-white px-4 py-3">
          <h2 className="text-[11px] uppercase tracking-wider text-muted font-semibold mb-1.5">Before the copy</h2>
          <ul className="space-y-1">
            {bStrategy.map(x => (
              <li key={x.key} className="text-[13px] leading-snug"><span className="font-semibold text-ink">{x.label}.</span> <span className="text-muted">{x.note}</span></li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="mb-5 flex flex-wrap gap-2"><BulkAmenityPanel units={bulkUnits} addable={bulkAddable} /><BulkPolicyPanel units={bulkUnits} /><BasePricePanel building={buildingName} ids={bulkUnits.map((u: any) => String(u.id))} /><BulkPhotoPanel units={bulkUnits} /><BulkListingCopy scope="property" building={buildingName} /><BulkRegenerate units={bulkUnits.map((u: any) => ({ id: u.id, name: u.name }))} /></div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {scored.map(({ l, dead, score, suggestions, mustFix, flags }) => {
          const u = bandUi(band(score))
          // Lead with the unit's own name ("Arya 1704/1"), not the marketing title — 23 Arya
          // units share near-identical titles, so the title alone cannot tell you which unit this is.
          const name = unitLabel(l)
          const subName = unitSubLabel(l)
          const photoCount = Array.isArray(l.pictures) ? l.pictures.length : (Array.isArray(l.raw?.pictures) ? l.raw.pictures.length : 0)
          const topFix = [...mustFix.map((m: string) => m), ...suggestions.slice(0, 3).map((s: any) => s.name)].slice(0, 3)
          return (
            // The whole card opens the unit (a stretched link underneath); the channel chips sit above it
            // and open the live listing on that channel in a new tab (Jon, 2026-11-09).
            <div key={l.id}
              className={`group relative rounded-2xl border border-line bg-white overflow-hidden [&>div:not(.ota)]:pointer-events-none hover:border-brand-300 hover:shadow-soft transition-all ${dead ? 'opacity-70' : ''}`}>
              <Link href={`/listings/${l.id}`} prefetch={false} className="absolute inset-0 z-0" aria-label={'Open ' + name} />
              <div className="px-4 py-3 border-b border-line">
                <div className="flex items-start justify-between gap-2">
                  <h2 className={`font-semibold text-ink text-sm leading-snug ${dead ? 'line-through text-muted' : ''}`}>{name}</h2>
                  {!dead && <span className={`inline-flex items-center justify-center min-w-[2.5rem] px-2 py-0.5 rounded-lg text-sm font-bold tabular-nums ring-1 shrink-0 ${u.ring}`} title="Optimize Score">{score}</span>}
                  {dead && <span className="text-[10px] font-semibold text-muted bg-app px-1.5 py-0.5 rounded shrink-0 uppercase tracking-wide">{String(l.status || 'inactive')}</span>}
                </div>
                {subName && <p className="text-[11px] text-muted mt-0.5 line-clamp-1" title={subName}>{subName}</p>}
              </div>

              <div className="grid grid-cols-2 divide-x divide-line border-b border-line text-center [&>*:nth-child(n+3)]:border-t [&>*:nth-child(n+3)]:border-line sm:grid-cols-4 sm:[&>*:nth-child(n+3)]:border-t-0">
                <Spec label="Beds" value={Number(l.bedrooms) || 0} Icon={BedDouble} />
                <Spec label="Baths" value={Number(l.bathrooms) || 0} Icon={Bath} />
                <Spec label="Sleeps" value={Number(l.max_occupancy) || 0} Icon={Users} />
                <Spec label="Photos" value={photoCount} Icon={ImageIcon} />
              </div>

              <div className="px-4 py-2.5">
                {topFix.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] uppercase tracking-wider text-muted font-semibold">Add:</span>
                    {topFix.map((t, i) => (
                      <span key={i} className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">{t}</span>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] text-muted">{u.label}</div>
                )}
                {flags.length > 0 ? <p className="mt-1.5 text-[11px] text-muted leading-snug">{flags.map(f => f.label).join(' · ')}</p> : null}
              </div>

              {(() => { const links = otaLinksFrom(l.raw); return links.length ? (
                <div className="ota relative z-10 px-4 py-2 border-t border-line flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] uppercase tracking-wider text-muted font-semibold mr-0.5">Live on</span>
                  {links.map(o => { const g = chU[String(l.id)]?.[o.name]; return <a key={o.name} href={o.url} target="_blank" rel="noopener noreferrer" title={'Open the live ' + o.name + ' listing in a new tab' + (g ? ' · average ' + showRating(g.sum / g.n, o.name) + ' from ' + g.n + ' reviews' : ' · no reviews yet on ' + o.name)} className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-1.5 py-0.5 text-[11px] font-semibold text-ink hover:border-brand-300 hover:text-brand-700">{o.name}{g ? <span className="font-bold tabular-nums text-amber-700">★{showRating(g.sum / g.n, o.name)}<span className="font-medium text-muted"> ·{g.n}</span></span> : null}<ExternalLink size={10} /></a> })}
                </div>
              ) : <div className="px-4 py-2 border-t border-line text-[11px] text-muted">Not live on any channel</div> })()}

              <div className="px-4 py-2 border-t border-line flex items-center justify-between gap-2 text-[11px] font-medium flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`inline-flex items-center gap-1 ${(l.last_optimized || l.raw?._lastOptimized) ? 'text-emerald-700' : 'text-muted'}`} title="Last time content or photos were pushed">
                    <Sparkles size={11} /> {(l.last_optimized || l.raw?._lastOptimized) ? `Optimized ${new Date(l.last_optimized || l.raw._lastOptimized).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : 'Not optimized'}
                  </span>
                  {(notResponded[l.id] || 0) > 0 && (
                    <span className="inline-flex items-center gap-1 text-amber-700" title="Reviews with no host reply">
                      <MessageSquare size={11} /> {notResponded[l.id]} to reply
                    </span>
                  )}
                </div>
                <ArrowRight size={13} className="text-muted group-hover:text-brand-700 group-hover:translate-x-0.5 transition-all" />
              </div>
            </div>
          )
        })}
      </div>
    </Shell>
  )
}

function Spec({ label, value, Icon }: { label: string; value: number; Icon?: any }) {
  return (
    <div className="py-2.5">
      <div className="text-sm font-bold text-ink tabular-nums inline-flex items-center gap-1 justify-center">
        {Icon && <Icon size={11} className="text-muted" />} {value}
      </div>
      <div className="text-[9px] uppercase tracking-wider text-muted font-semibold mt-0.5">{label}</div>
    </div>
  )
}
