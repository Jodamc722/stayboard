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
import { picUrls } from '@/lib/pic-url'
import { listRecords, readRecord } from '@/lib/owner-onboard-server'
import { unitsOf } from '@/lib/owner-onboard'
import { cleanText } from '@/lib/api-v1-text'
import { priceLabsMark, setPriceLabsMark } from '@/lib/pricelabs-setup'
import sharp from 'sharp'
import { deliveryUrl, imageUrl, fullSizeUrl, bigEnough, MIN_LONG_SIDE, GUESTY_MAX_BYTES, parseImageLinks, isAmenityCaption, cleanCaption, majorChannels, pushBlock, picturesFor, launchChecks, fieldFilled, unitNumberOf, PROGRAM_CODE_FIELD, MAX_IMPORT, MAX_IMAGE_BYTES } from '@/lib/photo-import-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 300
const BASE = process.env.GUESTY_BASE_URL || 'https://open-api.guesty.com/v1'
const BUCKET = 'unit-photos'
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const txt = (v: any, n: number) => String(cleanText(String(v || '').slice(0, n)) || '')

async function liveDateFor(listingId: string): Promise<string | null> {
  const idx = await listRecords().catch(() => [])
  const live = idx.filter(r => !r.archived)
  const hit = live.find(r => r.listingId === listingId)
  if (hit) return (hit as any).liveDate || null
  for (const r of live.slice(0, 80)) {
    const rec = await readRecord(r.code).catch(() => null)
    if (rec && unitsOf(rec as any).some(h => h.listingId === listingId)) return (r as any).liveDate || null
  }
  return null
}

async function unitOf(listingId: string) {
  const sb = supabaseAdmin()
  const { data: row } = await sb.from('guesty_listings').select('id,nickname,building,raw,pictures').eq('id', listingId).maybeSingle()
  if (!row) return null
  const raw: any = row.raw && typeof row.raw === 'object' ? row.raw : {}
  return { row, raw, channels: majorChannels(raw.integrations) }
}

/** Building amenity photos from the sibling with the most of them. Interiors never. */
async function siblingAmenities(listingId: string, building: string | null): Promise<{ from: string; photos: { url: string; caption: string }[] }> {
  if (!building) return { from: '', photos: [] }
  const { data } = await supabaseAdmin().from('guesty_listings').select('id,nickname,pics:raw->pictures').eq('building', building).neq('id', listingId).limit(200)
  let best = { from: '', photos: [] as { url: string; caption: string }[] }
  for (const l of ((data || []) as any[])) {
    const photos = (Array.isArray(l.pics) ? l.pics : []).filter((p: any) => isAmenityCaption(p?.caption) && /^https:\/\//.test(String(p?.original || '')))
      .map((p: any) => ({ url: String(p.original), caption: txt(cleanCaption(p.caption), 120) }))
    if (photos.length > best.photos.length) best = { from: txt(l.nickname, 60), photos: photos.slice(0, 20) }
  }
  return best
}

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
  const block = pushBlock({ channels: u.channels, liveDate, today: todayET() })
  return NextResponse.json({
    ok: true, listing: { id, nickname: txt(u.row.nickname, 60), building: txt(u.row.building, 40), photos: Array.isArray(u.raw.pictures) ? u.raw.pictures.length : 0 },
    liveDate, channels: u.channels, block, amenity: sib, pricelabs: pl ? { at: pl.at, by: pl.by.split('@')[0] } : null,
    checks: launchChecks(u.raw, { breezeway: bz, pricelabs: !!pl, titleTaken: dup, siblingIds: sibs.map(x => String(x.id)), siblingUnits: sibs.map(x => unitNumberOf(x.nickname)).filter(Boolean), siblingHasProgram: sibs.some(x => fieldFilled({ customFields: x.cf }, PROGRAM_CODE_FIELD)) }),
  })
}

async function grab(url: string, ms: number, accept: RegExp, max: number): Promise<{ ok: true; bytes: Buffer; type: string } | { ok: false; error: string }> {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms)
  try {
    const r = await fetch(url, { redirect: 'manual', signal: ctl.signal, cache: 'no-store', headers: { 'User-Agent': 'Lighthouse photo import' } })
    if (r.status >= 300 && r.status < 400) return { ok: false, error: 'the link redirects elsewhere' }
    if (!r.ok) return { ok: false, error: 'answered ' + r.status }
    const type = String(r.headers.get('content-type') || '').toLowerCase()
    if (!accept.test(type)) return { ok: false, error: 'not the expected kind of file' }
    const len = Number(r.headers.get('content-length') || 0)
    if (len > max) return { ok: false, error: 'too large' }
    // Read the stream and stop as soon as it passes the cap (a chunked answer has no length to check first).
    const reader = r.body?.getReader()
    if (!reader) return { ok: false, error: 'empty' }
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > max) { try { await reader.cancel() } catch { /* fine */ } return { ok: false, error: 'too large' } }
      chunks.push(value)
    }
    return { ok: true, bytes: Buffer.concat(chunks.map(c => Buffer.from(c))), type }
  } catch (e: any) { return { ok: false, error: e?.name === 'AbortError' ? 'timed out' : 'could not be read' } } finally { clearTimeout(t) }
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({} as any))
  if (b.op === 'fetch') {
    const g = await requireLevel('photo-library', 'view'); if (!g.ok) return g.res
    const url = deliveryUrl(b.url)
    if (!url) return NextResponse.json({ ok: false, error: 'Paste the https SwiftPix or Aryeo delivery link.' }, { status: 400 })
    const page = await grab(url, 15_000, /text\/html|application\/xhtml/, 3_000_000)
    if (!page.ok) return NextResponse.json({ ok: false, error: 'The delivery page ' + page.error + '.' }, { status: 502 })
    const images = parseImageLinks(page.bytes.toString('utf8'), url)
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
  const block = pushBlock({ channels: u.channels, liveDate: await liveDateFor(listingId), today: todayET() })
  if (block) return NextResponse.json({ ok: false, error: 'Not pushed: ' + block + '.' }, { status: 409 })
  // The page lists previews; the push always fetches the original behind each one (fullSizeUrl).
  const own = (Array.isArray(b.own) ? b.own : []).map(imageUrl).filter(Boolean).map((x: any) => fullSizeUrl(String(x))).slice(0, MAX_IMPORT) as string[]
  if (!own.length) return NextResponse.json({ ok: false, error: 'Pick at least one of the unit’s photos.' }, { status: 400 })
  // Amenity photos only from the server's own sibling list: the page can untick them, never add one.
  const sib = await siblingAmenities(listingId, u.row.building || null)
  const wanted = new Set((Array.isArray(b.amenity) ? b.amenity : []).map((x: any) => String(x)))
  const amenity = sib.photos.filter(p => wanted.has(p.url))

  const sb = supabaseAdmin()
  try { await sb.storage.createBucket(BUCKET, { public: true }) } catch { /* exists */ }
  const hosted: string[] = new Array(own.length).fill('')
  const failed: string[] = []
  const small: number[] = []
  const stamp = Date.now()
  let next = 0
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < own.length) {
      const k = next++
      const f = await grab(own[k], 25_000, /^image\/(jpeg|jpg|png|webp)/, MAX_IMAGE_BYTES)
      if (!f.ok) { failed.push('photo ' + (k + 1) + ': ' + f.error); continue }
      // Never a preview on a listing: measure the file that was actually downloaded.
      let bytes = f.bytes, type = f.type.split(';')[0]
      const meta = await sharp(bytes, { failOn: 'none' }).metadata().catch(() => null)
      if (!meta || !bigEnough(meta.width, meta.height)) { small.push(k + 1); continue }
      // Over Guesty's 4 MB: re-save as JPEG at the same pixel size, stepping quality down until it fits.
      if (bytes.length > GUESTY_MAX_BYTES) {
        for (const q of [92, 86, 80, 72]) {
          const out = await sharp(f.bytes, { failOn: 'none' }).rotate().toColourspace('srgb').withIccProfile('srgb').jpeg({ quality: q, mozjpeg: true }).toBuffer().catch(() => null)
          if (out) { bytes = out; type = 'image/jpeg' }
          if (bytes.length <= GUESTY_MAX_BYTES) break
        }
        if (bytes.length > GUESTY_MAX_BYTES) { failed.push('photo ' + (k + 1) + ': over 4 MB even after re-saving'); continue }
      }
      const ext = /png/.test(type) ? 'png' : /webp/.test(type) ? 'webp' : 'jpg'
      const path = `${listingId}/${stamp}-${String(k + 1).padStart(2, '0')}.${ext}`
      const up = await sb.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: true })
      if (up.error) { failed.push('photo ' + (k + 1) + ': could not be stored'); continue }
      hosted[k] = sb.storage.from(BUCKET).getPublicUrl(path).data?.publicUrl || ''
    }
  }))
  // One preview-sized file stops the whole push: nothing is written to Guesty, and the reason is plain.
  if (small.length) return NextResponse.json({ ok: false, error: `Not pushed: ${small.length} of ${own.length} photos are smaller than ${MIN_LONG_SIDE} pixels on the long side (previews, not the originals). Download the full-size files from the delivery page and add them through the Photo library upload instead.`, small: small.sort((a, b) => a - b), failed }, { status: 422 })
  const kept = hosted.filter(Boolean)
  if (!kept.length) return NextResponse.json({ ok: false, error: 'None of the photos could be read.', failed }, { status: 502 })
  const pictures = picturesFor(kept, amenity)

  const { data: tok } = await sb.from('guesty_tokens').select('access_token, expires_at').eq('id', 'singleton').maybeSingle()
  const valid = tok?.access_token && (!tok.expires_at || new Date(tok.expires_at).getTime() > Date.now() + 30_000)
  if (!valid) return NextResponse.json({ ok: false, error: 'Guesty token unavailable: run a sync, then retry.' }, { status: 503 })
  const r = await fetch(`${BASE}/listings/${encodeURIComponent(listingId)}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${tok!.access_token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ pictures }),
  })
  if (!r.ok) return NextResponse.json({ ok: false, error: `Guesty ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}` }, { status: 502 })
  try {
    const update: any = { raw: { ...u.raw, pictures } }
    if (Array.isArray((u.row as any).pictures)) update.pictures = picUrls(pictures)
    await sb.from('guesty_listings').update(update).eq('id', listingId)
  } catch { /* the next sync mirrors it */ }

  // Hand-off: Revenue optimizes (captions and copy), the Listing Reviewer runs the launch gate.
  const name = txt(u.row.nickname, 60) || 'the new unit'
  const who = String(g.access.email || 'team')
  const { data: task } = await sb.from('agent_desk_tasks').insert({ title: `Optimize ${name}: new photos are in`, agent: 'revenue', area: 'revenue', state: 'next', priority: 'week', source: 'photo_import',
    reviewer: 'listing-reviewer', review_state: 'pending', detail: `${kept.length} unit photos and ${amenity.length} building amenity photos pushed by ${who}. Write captions and copy from these photos; the Listing Reviewer runs the launch gate before any channel is turned on.` }).select('id').single().then((x: any) => x, () => ({ data: null }))
  await sb.from('agent_desk_events').insert({ agent: 'revenue', kind: 'update', area: 'revenue', title: `Photos imported for ${name} (${kept.length} + ${amenity.length} amenity)`, task_id: (task as any)?.id || null }).then(() => null, () => null)
  return NextResponse.json({ ok: true, count: pictures.length, own: kept.length, amenity: amenity.length, failed })
}
