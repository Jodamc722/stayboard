// NEW-UNIT PHOTO IMPORT, v1 (Jon, 2026-12-10: "Build v1 page + launch checks"). Rules: lib/photo-import-rules.ts.
//   GET                         → new units: listings with no major OTA channel, newest first
//   GET ?listingId=…            → that unit: live date, the guard, launch checks (yes/no), sibling amenity photos
//   POST { op:'fetch', url }    → the photos on a SwiftPix/Aryeo delivery page (nothing is stored)
//   POST { op:'pricelabs', listingId, done } → mark (or unmark) the unit's pricing as set up in PriceLabs (launch check)
//   POST { op:'push', listingId, own:[url], amenity:[url] } → host the unit's photos, write Guesty's pictures
//        (own first, then building amenity photos from a sibling), put "optimize" on Revenue's desk lane.
// Reading needs Photo library view. The push too (Jon, 2026-12-16: "anyone"): any teammate with the Photo library can push
// a new unit's photos. The guard still refuses a unit that is live or on an OTA, so this never touches a selling listing.
import { NextRequest, NextResponse } from 'next/server'
import { requireLevel, requireAnyLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { unitOf, liveDateFor, siblingAmenities, deliveryImages, blockFor, pushUnitPhotos, todayET, txt } from '@/lib/photo-import-server'
import { priceLabsMark, setPriceLabsMark } from '@/lib/pricelabs-setup'
import { deliveryUrl, majorChannels, pushBlock, launchChecks, fieldFilled, unitNumberOf, PROGRAM_CODE_FIELD } from '@/lib/photo-import-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(req: NextRequest) {
  const g = await requireLevel('photo-library', 'view'); if (!g.ok) return g.res
  const id = req.nextUrl.searchParams.get('listingId')
  const sb = supabaseAdmin()
  if (!id) {
    const { data } = await sb.from('guesty_listings').select('id,nickname,building,ints:raw->integrations,created:raw->>createdAt').limit(3000)
    const rows = ((data || []) as any[]).filter(l => majorChannels(l.ints).length === 0)
      .sort((a, b) => String(b.created || '').localeCompare(String(a.created || ''))).slice(0, 80)
      .map(l => ({ id: String(l.id), nickname: txt(l.nickname, 60), building: txt(l.building, 40) }))
    return NextResponse.json({ ok: true, units: rows })
  }
  const u = await unitOf(id)
  if (!u) return NextResponse.json({ ok: false, error: 'Listing not found.' }, { status: 404 })
  const title = String(u.raw.title || '').trim()
  const [liveDate, sib, bz, sibs, dup, pl] = await Promise.all([
    liveDateFor(id),
    siblingAmenities(id, u.row.building || null),
    sb.from('breezeway_properties').select('reference_property_id').eq('reference_property_id', id).limit(1).then((r: any) => !!(r.data || []).length, () => false),
    // Siblings in the building: their ids (copied photos), unit numbers (address) and whether any uses a program code.
    u.row.building ? sb.from('guesty_listings').select('id,nickname,cf:raw->customFields').eq('building', u.row.building).neq('id', id).limit(300).then((r: any) => (r.data || []) as any[], () => [] as any[]) : Promise.resolve([] as any[]),
    title ? sb.from('guesty_listings').select('id').eq('title', title).neq('id', id).limit(1).then((r: any) => !!(r.data || []).length, () => false) : Promise.resolve(false),
    priceLabsMark(id).catch(() => null),
  ])
  const block = pushBlock({ channels: u.channels, liveDate, today: todayET(), listed: typeof u.raw.isListed === 'boolean' ? u.raw.isListed : null })
  return NextResponse.json({
    ok: true, listing: { id, nickname: txt(u.row.nickname, 60), building: txt(u.row.building, 40), photos: Array.isArray(u.raw.pictures) ? u.raw.pictures.length : 0 },
    liveDate, channels: u.channels, block, amenity: sib, pricelabs: pl ? { at: pl.at, by: pl.by.split('@')[0] } : null,
    checks: launchChecks(u.raw, { breezeway: bz, pricelabs: !!pl, titleTaken: dup, siblingIds: sibs.map(x => String(x.id)), siblingUnits: sibs.map(x => unitNumberOf(x.nickname)).filter(Boolean), siblingHasProgram: sibs.some(x => fieldFilled({ customFields: x.cf }, PROGRAM_CODE_FIELD)) }),
  })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({} as any))
  if (b.op === 'fetch') {
    const g = await requireLevel('photo-library', 'view'); if (!g.ok) return g.res
    if (!deliveryUrl(b.url)) return NextResponse.json({ ok: false, error: 'Paste the https SwiftPix or Aryeo delivery link.' }, { status: 400 })
    const d = await deliveryImages(String(b.url))
    if (!d.ok) return NextResponse.json({ ok: false, error: d.error.charAt(0).toUpperCase() + d.error.slice(1) + '.' }, { status: 502 })
    const images = d.images
    return NextResponse.json({ ok: true, images, note: images.length ? '' : 'No photos found on that page. If the delivery needs a sign-in, download the photos and use the Photo library upload instead.' })
  }
  if (b.op === 'pricelabs') {
    const g = await requireAnyLevel(['optimize', 'listings'], 'edit'); if (!g.ok) return g.res
    const listingId = String(b.listingId || '')
    const r = await setPriceLabsMark(listingId, b.done !== false, String(g.access.email || 'team'))
    return NextResponse.json(r, { status: r.ok ? 200 : 400 })
  }
  if (b.op !== 'push') return NextResponse.json({ ok: false, error: 'Nothing to do.' }, { status: 400 })
  const g = await requireAnyLevel(['photo-library', 'optimize', 'listings'], 'view'); if (!g.ok) return g.res
  const listingId = String(b.listingId || '')
  const u = listingId ? await unitOf(listingId) : null
  if (!u) return NextResponse.json({ ok: false, error: 'Listing not found.' }, { status: 404 })
  const block = await blockFor(listingId, u)
  if (block) return NextResponse.json({ ok: false, error: 'Not pushed: ' + block + '.' }, { status: 409 })
  const out = await pushUnitPhotos({ listingId, u, own: Array.isArray(b.own) ? b.own : [], amenity: (Array.isArray(b.amenity) ? b.amenity : []).map((v: any) => String(v)), who: String(g.access.email || 'team') })
  if (!out.ok) return NextResponse.json({ ok: false, error: out.error, ...(out.failed ? { failed: out.failed } : {}) }, { status: out.status })
  return NextResponse.json(out)
}
