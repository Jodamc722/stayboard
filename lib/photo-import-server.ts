// NEW-UNIT PHOTO IMPORT, server side (moved out of app/api/photo-import/route.ts so the agent op photo_import_push can run
// the same push with no browser; Jon 2026-12-23 "download the photos from Swift Pix ... and upload them via guesty or lighthouse").
// Rules: lib/photo-import-rules.ts. Nothing here checks access: the route and the agent-ops runner do.
import 'server-only'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { picUrls } from '@/lib/pic-url'
import { listRecords, readRecord } from '@/lib/owner-onboard-server'
import { unitsOf } from '@/lib/owner-onboard'
import { cleanText } from '@/lib/api-v1-text'
import { imageUrl, isAmenityCaption, cleanCaption, majorChannels, picturesFor, deliveryUrl, parseImageLinks, pushBlock, MAX_IMPORT, MAX_IMAGE_BYTES } from '@/lib/photo-import-rules'

const BASE = process.env.GUESTY_BASE_URL || 'https://open-api.guesty.com/v1'
const BUCKET = 'unit-photos'
export const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
export const txt = (v: any, n: number) => String(cleanText(String(v || '').slice(0, n)) || '')

export async function liveDateFor(listingId: string): Promise<string | null> {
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

export async function unitOf(listingId: string) {
  const sb = supabaseAdmin()
  const { data: row } = await sb.from('guesty_listings').select('id,nickname,building,raw,pictures').eq('id', listingId).maybeSingle()
  if (!row) return null
  const raw: any = row.raw && typeof row.raw === 'object' ? row.raw : {}
  return { row, raw, channels: majorChannels(raw.integrations) }
}

/** Building amenity photos from the sibling with the most of them. Interiors never. */
export async function siblingAmenities(listingId: string, building: string | null): Promise<{ from: string; photos: { url: string; caption: string }[] }> {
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


export async function grab(url: string, ms: number, accept: RegExp, max: number): Promise<{ ok: true; bytes: Buffer; type: string } | { ok: false; error: string }> {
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


/** The push guard for one unit (pushBlock with the listing's own listed flag). '' = allowed. */
export async function blockFor(listingId: string, u: NonNullable<Awaited<ReturnType<typeof unitOf>>>): Promise<string> {
  const listed = typeof u.raw.isListed === 'boolean' ? u.raw.isListed : null
  const s = listed === true && !u.channels.length ? await sellState(listingId, u) : { calendarBlocked: null, upcoming: null }
  return pushBlock({ channels: u.channels, liveDate: await liveDateFor(listingId), today: todayET(), listed, ...s })
}

/** Can anything book this listing? Its default calendar (mirror) and its upcoming stays that still count. Any read
 *  that fails gives null, which pushBlock treats as "can sell". */
export async function sellState(listingId: string, u: NonNullable<Awaited<ReturnType<typeof unitOf>>>): Promise<{ calendarBlocked: boolean | null; upcoming: number | null }> {
  const d = u.raw?.calendarRules?.defaultAvailability
  const calendarBlocked = d === 'BLOCKED' ? true : typeof d === 'string' && d ? false : null
  const { count, error } = await supabaseAdmin().from('guesty_reservations').select('id', { count: 'exact', head: true })
    .eq('listing_id', listingId).gte('check_out', todayET()).not('status', 'in', '(canceled,cancelled,declined,closed)')
  return { calendarBlocked, upcoming: error || typeof count !== 'number' ? null : count }
}

/** The photos on a SwiftPix / Aryeo delivery page, in page order (nothing stored). */
export async function deliveryImages(link: string): Promise<{ ok: true; images: string[] } | { ok: false; error: string }> {
  const url = deliveryUrl(link)
  if (!url) return { ok: false, error: 'not an https SwiftPix or Aryeo delivery link' }
  const page = await grab(url, 15_000, /text\/html|application\/xhtml/, 3_000_000)
  if (!page.ok) return { ok: false, error: 'the delivery page ' + page.error }
  return { ok: true, images: parseImageLinks(page.bytes.toString('utf8'), url) }
}

export type PushOut = { ok: true; count: number; own: number; amenity: number; failed: string[] } | { ok: false; status: number; error: string; failed?: string[] }
/** Host the unit's photos (own first, then the picked building amenity photos from a sibling), write Guesty's pictures,
 *  mirror them, and put "optimize" on Revenue's desk lane. The caller has already passed the push guard. */
export async function pushUnitPhotos(x: { listingId: string; u: NonNullable<Awaited<ReturnType<typeof unitOf>>>; own: string[]; amenity: string[]; who: string
  /** captions in the same order as own (agent op replace, Ray 12-23); default none */ captions?: string[]
  /** scale any photo whose long edge is bigger down to this many px, as JPEG (full-size originals) */ longEdge?: number
  /** every photo must load, or nothing is written (a replace never leaves a short set) */ strict?: boolean
  /** per photo, same order as own (agent op, Jon 12-28): flip left-right and/or a light lift; needs longEdge */ edits?: ({ mirror?: boolean; enhance?: boolean } | undefined)[] }): Promise<PushOut> {
  const { listingId, u } = x
  // A sibling's building photo (agent op, checked by the runner) is Guesty's own asset URL, which has no file extension.
  const { guestyAsset, driveFile, driveFileId } = await import('@/lib/agent-ops-rules')
  const pairs = x.own.map((v, i) => ({ url: imageUrl(v) || guestyAsset(v) || driveFile(v), caption: String(x.captions?.[i] || ''), edit: x.edits?.[i] })).filter(p => p.url).slice(0, MAX_IMPORT) as { url: string; caption: string; edit?: { mirror?: boolean; enhance?: boolean } }[]
  const own = pairs.map(p => p.url)
  if (!own.length) return { ok: false, status: 400, error: 'Pick at least one of the unit’s photos.' }
  const b = { amenity: x.amenity }
  const sib = await siblingAmenities(listingId, u.row.building || null)
  const wanted = new Set((Array.isArray(b.amenity) ? b.amenity : []).map((x: any) => String(x)))
  const amenity = sib.photos.filter(p => wanted.has(p.url))

  const sb = supabaseAdmin()
  try { await sb.storage.createBucket(BUCKET, { public: true }) } catch { /* exists */ }
  const hosted: string[] = new Array(own.length).fill('')
  const failed: string[] = []
  const stamp = Date.now()
  let next = 0
  const edge = x.longEdge && x.longEdge > 0 ? x.longEdge : 0
  await Promise.all(Array.from({ length: edge ? 4 : 6 }, async () => {
    while (next < own.length) {
      const k = next++
      // A Drive photo (Jon 12-29, W 1406) is read with the Google read grant; everything else is fetched by URL.
      const f = driveFile(own[k])
        ? await (await import('@/lib/agreement-import')).fetchDriveImage(driveFileId(own[k]), edge ? 2 * MAX_IMAGE_BYTES : MAX_IMAGE_BYTES)
        : await grab(own[k], edge ? 60_000 : 25_000, /^image\/(jpeg|jpg|png|webp)/, edge ? 2 * MAX_IMAGE_BYTES : MAX_IMAGE_BYTES)
      if (!f.ok) { failed.push('photo ' + (k + 1) + ': ' + f.error); continue }
      let bytes = f.bytes, type = f.type
      if (edge) {
        try {
          const sharp = (await import('sharp')).default
          let img = sharp(bytes, { limitInputPixels: 80_000_000 }).rotate()
          const ed = pairs[k].edit
          if (ed?.mirror) img = img.flop()
          // A light lift only (no colour shift, no HDR look): a touch brighter and richer, gently sharpened.
          if (ed?.enhance) img = img.modulate({ brightness: 1.04, saturation: 1.06 }).sharpen({ sigma: 0.6 })
          const m = await img.metadata()
          // Always re-encode (Vic 12-23): sharp drops EXIF, so no GPS from the photographer's camera reaches a public listing.
          const big = Math.max(m.width || 0, m.height || 0) > edge
          bytes = await (big ? img.resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true }) : img).jpeg({ quality: 85, mozjpeg: true }).toBuffer()
          type = 'image/jpeg'
        } catch { failed.push('photo ' + (k + 1) + ': could not be resized'); continue }
      }
      const ext = /png/.test(type) ? 'png' : /webp/.test(type) ? 'webp' : 'jpg'
      const path = `${listingId}/${stamp}-${String(k + 1).padStart(2, '0')}.${ext}`
      const up = await sb.storage.from(BUCKET).upload(path, bytes, { contentType: type.split(';')[0], upsert: true })
      if (up.error) { failed.push('photo ' + (k + 1) + ': could not be stored'); continue }
      hosted[k] = sb.storage.from(BUCKET).getPublicUrl(path).data?.publicUrl || ''
    }
  }))
  const kept = hosted.filter(Boolean)
  if (!kept.length) return { ok: false, status: 502, error: 'None of the photos could be read.', failed }
  if (x.strict && failed.length) return { ok: false, status: 502, error: `${failed.length} of ${own.length} photos could not be loaded; nothing was changed on Guesty`, failed }
  const keptCaps = hosted.map((h, i) => (h ? pairs[i].caption : null)).filter((c): c is string => c !== null)
  const pictures = picturesFor(kept, amenity, keptCaps)

  const { data: tok } = await sb.from('guesty_tokens').select('access_token, expires_at').eq('id', 'singleton').maybeSingle()
  const valid = tok?.access_token && (!tok.expires_at || new Date(tok.expires_at).getTime() > Date.now() + 30_000)
  if (!valid) return { ok: false, status: 503, error: 'Guesty token unavailable: run a sync, then retry.' }
  const r = await fetch(`${BASE}/listings/${encodeURIComponent(listingId)}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${tok!.access_token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ pictures }),
  })
  if (!r.ok) return { ok: false, status: 502, error: `Guesty ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}` }
  try {
    const update: any = { raw: { ...u.raw, pictures } }
    if (Array.isArray((u.row as any).pictures)) update.pictures = picUrls(pictures)
    await sb.from('guesty_listings').update(update).eq('id', listingId)
  } catch { /* the next sync mirrors it */ }

  // Hand-off: Revenue optimizes (captions and copy), the Listing Reviewer runs the launch gate.
  const name = txt(u.row.nickname, 60) || 'the new unit'
  const who = x.who
  const { data: task } = await sb.from('agent_desk_tasks').insert({ title: `Optimize ${name}: new photos are in`, agent: 'revenue', area: 'revenue', state: 'next', priority: 'week', source: 'photo_import',
    reviewer: 'listing-reviewer', review_state: 'pending', detail: `${kept.length} unit photos and ${amenity.length} building amenity photos pushed by ${who}. Write captions and copy from these photos; the Listing Reviewer runs the launch gate before any channel is turned on.` }).select('id').single().then((x: any) => x, () => ({ data: null }))
  await sb.from('agent_desk_events').insert({ agent: 'revenue', kind: 'update', area: 'revenue', title: `Photos imported for ${name} (${kept.length} + ${amenity.length} amenity)`, task_id: (task as any)?.id || null }).then(() => null, () => null)
  return { ok: true, count: pictures.length, own: kept.length, amenity: amenity.length, failed }
}
