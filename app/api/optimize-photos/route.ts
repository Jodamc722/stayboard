// THE PHOTO ANALYST — v2 (Jon, 2026-09-08: "full deep audit and improvement… photo order matters
// big time").
//
// What changed and why (the audit ran on Arya 1704/1, 55 photos):
//   1. EVERY photo is analysed, the cover included. v1 skipped the cover and capped the rest at 40,
//      so 15 photos came back unseen, unordered and captioned "Property photo".
//   2. The model returns FACTS, not an order. It is asked, per photo: which room, what it shows,
//      wide / medium / detail, a 0–100 quality, faults, selling points, whether it is a near-
//      duplicate of another photo, and a caption. The ORDER is built by lib/photo-order from those
//      facts — deterministic, unit-type aware, and every position carries a reason. v1 asked the
//      model for an order and then re-sorted it by category, so a room's wide shots and its detail
//      shots ended up 20 positions apart.
//   3. Vision runs in PARALLEL BATCHES of 18 photos. 55 photos = 4 calls at once ≈ 25s instead of
//      one 90s call that hit the timeout on photo-heavy listings.
//   4. Junk captions ("DSC03072", "IMG_4412") no longer beat the AI caption. They are the reason
//      live listings were showing camera filenames under photos.
//   5. Title ideas: the strongest photographed features (pool, bay view, king bed…) are aggregated
//      into `titleHooks`, and three title options are written from them — so what the title
//      promises is what the photos show.
//
// Generate-only. Nothing goes to Guesty until the human pushes via /api/photo-order.
import { digestOf } from '@/lib/amenity-audit'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { requireAnyLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { loadListingAiWithPreview } from '@/lib/listing-ai-server'
import { captionSpec, AUTO_PRESET } from '@/lib/listing-ai'
import { captionTagFor } from '@/lib/caption-tags'
import { VISUAL_AMENITIES, amenityListed } from '@/lib/amenity-catalog'
import { blurFault, buildOrder, normalizeRooms, rankHeroes, heroScore, marketingChecks, titleHooks, isJunkCaption, sceneOf, sceneWords, ORDER_RULE, PLAYBOOK, type PhotoFacts, type ShotType, type SiblingOpening, type SiblingShot } from '@/lib/photo-order'
import { rollupBuilding } from '@/lib/optimize-score'
import sharp from 'sharp'
import { modelFor } from '@/lib/ai-models'
import { aiFetch } from '@/lib/ai-usage'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const BATCH = 18
// MODEL is resolved per request via modelFor('photos') — see lib/ai-models (editable on Users & admin).
function str(v: any): string { return typeof v === 'string' ? v : '' }
const CAT_CAPTION: Record<string, string> = { living: 'Living area', kitchen: 'Kitchen', dining: 'Dining area', bedroom: 'Bedroom', bathroom: 'Bathroom', outdoor: 'Outdoor space', view: 'View from the property', amenity: 'Building amenity', exterior: 'Building exterior', detail: 'Property detail', other: 'Property photo' }
const CATS = new Set(Object.keys(CAT_CAPTION))
const isPlaceholderCaption = (c: string) => Object.values(CAT_CAPTION).indexOf(String(c || '').trim()) >= 0

// ── tolerant JSON (the model occasionally truncates a long array) ──────────────────────────────
function closeOpenBrackets(s: string): string {
  let inStr = false, esc = false
  const st: string[] = []
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (esc) { esc = false; continue }
    if (c === '\\') { if (inStr) esc = true; continue }
    if (c === '"') { inStr = !inStr; continue }
    if (inStr) continue
    if (c === '{') st.push('}')
    else if (c === '[') st.push(']')
    else if (c === '}' || c === ']') st.pop()
  }
  let out = s
  if (inStr) out += '"'
  for (let i = st.length - 1; i >= 0; i--) out += st[i]
  return out
}
function safeParseModelJson(text: string): any {
  const start = text.indexOf('{')
  if (start < 0) return null
  const s = text.slice(start).trim()
  try { return JSON.parse(s) } catch { /* repair */ }
  let inStr = false, esc = false, lastSafe = -1
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (esc) { esc = false; continue }
    if (c === '\\') { if (inStr) esc = true; continue }
    if (c === '"') { inStr = !inStr; if (!inStr) lastSafe = i + 1; continue }
    if (inStr) continue
    if (c === '}' || c === ']') lastSafe = i + 1
    else if (c === ',') lastSafe = i
  }
  if (lastSafe > 0) { try { return JSON.parse(closeOpenBrackets(s.slice(0, lastSafe).replace(/,\s*$/, ''))) } catch { /* whole */ } }
  try { return JSON.parse(closeOpenBrackets(s)) } catch { return null }
}

function smallUrl(u: string): string {
  if (u.includes('/image/upload/') && !/\/image\/upload\/[a-z]_/.test(u)) return u.replace('/image/upload/', '/image/upload/w_360,h_360,c_limit,q_auto,f_jpg/')
  return u
}
type Pic = { _id: string; url: string; caption: string }
function readPics(raw: any, listing: any): Pic[] {
  const arr0: any[] = Array.isArray(raw?.pictures) ? raw.pictures : (Array.isArray(listing?.pictures) ? listing.pictures : [])
  const arr = arr0.map((p: any) => { if (typeof p === 'string') { try { return JSON.parse(p) } catch { return null } } return p }).filter(Boolean)
  return arr.map((p: any, i: number) => ({ _id: str(p?._id) || `idx-${i}`, url: str(p?.thumbnail) || str(p?.original) || '', caption: str(p?.caption) })).filter(p => p.url)
}
function roomKey(room: string, category: string): string {
  const r = String(room || '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')
  return r || String(category || 'other').toLowerCase()
}
async function fetchImage(url: string): Promise<{ data: string; media: string } | null> {
  try {
    const ir = await fetch(smallUrl(url))
    if (!ir.ok) return null
    const ct = (ir.headers.get('content-type') || '').toLowerCase()
    const media = ct.includes('png') ? 'image/png' : ct.includes('webp') ? 'image/webp' : ct.includes('gif') ? 'image/gif' : 'image/jpeg'
    return { data: Buffer.from(await ir.arrayBuffer()).toString('base64'), media }
  } catch { return null }
}
// ── THE SAME PHOTO, RECOGNISED (Jon, 2026-11-25: sister units "need to be distinct"). A 64-bit
// difference hash: the image as 9×8 grey pixels, one bit per neighbouring pair. A re-upload, a resize
// or a light edit of one photograph lands within a few bits; two different photographs do not. It is
// what lets the engine see that two units lead with the SAME pool shot even though each has its own file.
// Focus, measured: variance of the Laplacian on the photo at 1000px (see blurFault in lib/photo-order).
function focusUrl(u: string): string {
  if (u.includes('/image/upload/') && !/\/image\/upload\/[a-z]_/.test(u)) return u.replace('/image/upload/', '/image/upload/w_1000,h_1000,c_limit,q_auto,f_jpg/')
  return u
}
async function measureFocus(url: string): Promise<number | null> {
  try {
    const ir = await fetch(focusUrl(url), { signal: AbortSignal.timeout(15000) })
    if (!ir.ok) return null
    const { data, info } = await sharp(Buffer.from(await ir.arrayBuffer())).greyscale().resize({ width: 1000, height: 1000, fit: 'inside' }).raw().toBuffer({ resolveWithObject: true })
    const w = info.width, h = info.height
    if (w < 3 || h < 3) return null
    let s = 0, s2 = 0, n = 0
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; const v = data[i - 1] + data[i + 1] + data[i - w] + data[i + w] - 4 * data[i]; s += v; s2 += v * v; n++ }
    const m = s / n
    return Math.round(s2 / n - m * m)
  } catch { return null }
}
async function dhash(buf: Buffer): Promise<string | undefined> {
  try {
    const px = await sharp(buf).greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer()
    let hex = ''
    for (let y = 0; y < 8; y++) { let byte = 0; for (let x = 0; x < 8; x++) byte = (byte << 1) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1 : 0); hex += byte.toString(16).padStart(2, '0') }
    return hex
  } catch { return undefined }
}
function tinyUrl(u: string): string {
  if (u.includes('/image/upload/') && !/\/image\/upload\/[a-z]_/.test(u)) return u.replace('/image/upload/', '/image/upload/w_96,h_96,c_limit,q_auto,f_jpg/')
  return u
}
const PROPOSAL_FRESH_MS = 12 * 3600_000
const MAX_SIBLINGS = 30
/**
 * The sister units' openings: every other active listing in the same building, each with the hash and
 * scene of its first five. A unit analysed in the last 12 hours and not yet pushed counts by what was
 * PROPOSED for it, so a building run one unit after another does not hand every unit the same new cover.
 */
async function loadSiblings(sb: ReturnType<typeof supabaseAdmin>, listing: any): Promise<{ building: string; openings: SiblingOpening[] }> {
  const nameOf = (l: any) => str(l?.nickname) || str(l?.title) || str(l?.id)
  const building = rollupBuilding(str(listing.building), nameOf(listing))
  if (!building || building === 'Unassigned') return { building: '', openings: [] }
  try {
    const { data: all } = await sb.from('guesty_listings').select('id,nickname,title,building,status').limit(1000) // deliberate cap: one row per listing
    const ids = ((all || []) as any[]).filter(l => String(l.id) !== String(listing.id) && str(l.status).trim().toLowerCase() === 'active' && !/^\s*!/.test(nameOf(l)) && rollupBuilding(str(l.building), nameOf(l)) === building)
      .sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true })).slice(0, MAX_SIBLINGS).map(l => String(l.id))
    if (!ids.length) return { building, openings: [] }
    const { data: rows } = await sb.from('guesty_listings').select('id,nickname,title,p0:raw->pictures->0,p1:raw->pictures->1,p2:raw->pictures->2,p3:raw->pictures->3,p4:raw->pictures->4,idx:raw->_photoIndex,opening:raw->_photoOpening').in('id', ids)
    const openings = await Promise.all(((rows || []) as any[]).map(async (r): Promise<SiblingOpening> => {
      const name = nameOf(r)
      const prop = r.opening && typeof r.opening === 'object' ? r.opening : null
      if (prop && Array.isArray(prop.five) && prop.five.length && Date.now() - Date.parse(str(prop.at)) < PROPOSAL_FRESH_MS)
        return { name, five: prop.five.slice(0, 5).map((x: any): SiblingShot => ({ hash: str(x?.hash) || undefined, scene: str(x?.scene) })) }
      const idx: Record<string, any> = r.idx && typeof r.idx === 'object' ? r.idx : {}
      const pics = [r.p0, r.p1, r.p2, r.p3, r.p4].map((x: any) => { if (typeof x === 'string') { try { return JSON.parse(x) } catch { return null } } return x }).filter(Boolean)
      const five = await Promise.all(pics.map(async (pic: any): Promise<SiblingShot> => {
        const it = idx[str(pic?._id)] || {}
        let hash: string | undefined = str(it.ph) || undefined
        if (!hash) { const u = str(pic?.thumbnail) || str(pic?.original); if (u) { try { const ir = await fetch(tinyUrl(u), { signal: AbortSignal.timeout(8000) }); if (ir.ok) hash = await dhash(Buffer.from(await ir.arrayBuffer())) } catch { /* scene only */ } } }
        return { hash, scene: it.room ? sceneOf({ room: str(it.room), category: str(it.category) }) : '' }
      }))
      return { name, five }
    }))
    return { building, openings: openings.filter(o => o.five.length) }
  } catch { return { building, openings: [] } }
}

async function callModel(key: string, system: string, content: any[], maxTokens: number, signal: AbortSignal): Promise<{ json: any; err: string | null }> {
  try {
    const r = await aiFetch('photos', {
      method: 'POST', signal,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      // The analyst's rulebook (~1.2k tokens) is identical for every batch and for the re-run a
      // host makes with a correction a minute later, so it carries a cache breakpoint.
      body: JSON.stringify({ model: await modelFor('photos'), max_tokens: maxTokens, system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content }] }),
    })
    const j = await r.json().catch(() => null)
    if (!r.ok) return { json: null, err: `AI ${r.status}: ${str(j?.error?.message).slice(0, 180)}` }
    const text = Array.isArray(j?.content) ? j.content.map((x: any) => str(x?.text)).join('') : ''
    const json = safeParseModelJson(text)
    return json ? { json, err: null } : { json: null, err: 'AI returned unparseable output.' }
  } catch (e: any) { return { json: null, err: e?.name === 'AbortError' ? 'Timed out analysing photos. Try again.' : String(e).slice(0, 180) } }
}

export async function POST(req: NextRequest) {
  // Reached from the Property page's bulk panels too, so a buildings-edit holder may use it (gate alignment, 2026-11-02).
  const gate = await requireAnyLevel(['optimize', 'buildings'], 'edit')
  if (!gate.ok) return gate.res
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return NextResponse.json({ error: 'AI not configured - add ANTHROPIC_API_KEY in Vercel env.' }, { status: 503 })

  const body = await req.json().catch(() => ({} as any))
  const listingId = body?.listingId
  if (!listingId) return NextResponse.json({ error: 'listingId required' }, { status: 400 })
  const lockedHeroId: string | null = typeof body?.heroId === 'string' && body.heroId ? body.heroId : null
  const guidance: string = typeof body?.guidance === 'string' ? body.guidance.trim().slice(0, 600) : ''
  const regenerate: boolean = body?.regenerateCaptions === true
  // Let the engine choose the cover (Jon can ask for it explicitly; default keeps the current one).
  const autoHero: boolean = body?.autoHero === true
  const cfg = await loadListingAiWithPreview(body?.promptPreview)
  // The listing's caption tag (lib/caption-tags) rides into every caption; the AI-search rules too.
  const captionTag: string = typeof body?.captionTag === 'string' ? body.captionTag : await captionTagFor(String(listingId))

  const sb = supabaseAdmin()
  const { data: listing, error } = await sb.from('guesty_listings').select('id, title, nickname, building, bedrooms, bathrooms, room_type, max_occupancy, address_city, amenities, pictures, raw').eq('id', listingId).single()
  if (error || !listing) return NextResponse.json({ error: 'listing not found' }, { status: 404 })
  const raw = (listing as any).raw || {}
  const allPics = readPics(raw, listing)
  if (allPics.length < 2) return NextResponse.json({ error: 'Listing has fewer than 2 photos to order.' }, { status: 400 })
  const prevIndex: Record<string, any> = (raw?._photoIndex && typeof raw._photoIndex === 'object') ? raw._photoIndex : {}

  const bedrooms = Number((listing as any).bedrooms)
  const bathrooms = Number((listing as any).bathrooms)
  const profile = { bedrooms: Number.isFinite(bedrooms) ? bedrooms : null, bathrooms: Number.isFinite(bathrooms) ? bathrooms : null, isStudio: bedrooms === 0 || /studio/i.test(str((listing as any).nickname) + ' ' + str((listing as any).title) + ' ' + str((listing as any).room_type)) }
  const beds = profile.isStudio ? 1 : Math.max(1, profile.bedrooms ?? 1)
  const baths = Math.max(1, Math.ceil(profile.bathrooms ?? 1))
  // The room vocabulary the model may use for THIS unit — so batch 1 and batch 3 name the same
  // bedroom the same way, and nobody invents a bedroom-3 in a 1-bedroom.
  const roomVocab = ['living', 'dining', 'kitchen', 'entry', 'workspace', ...Array.from({ length: beds }, (_, i) => 'bedroom-' + (i + 1)), ...(baths > 1 ? ['bath-primary', 'bath-guest'] : ['bath-primary']), 'balcony', 'view', 'pool', 'rooftop', 'gym', 'lobby', 'lounge', 'parking', 'exterior', 'other']
  const unitLine = `${str((listing as any).nickname) || str((listing as any).title) || 'listing'} — ${profile.isStudio ? 'STUDIO' : (profile.bedrooms != null ? profile.bedrooms + '-bedroom' : 'unit')}, ${baths} bath${baths === 1 ? '' : 's'}${(listing as any).max_occupancy ? `, sleeps ${(listing as any).max_occupancy}` : ''}, ${str((listing as any).building) || 'building'}, ${str((listing as any).address_city) || ''}`

  // ── PASS 1: facts per photo, in parallel batches. Photo numbers are GLOBAL (1..N) so the model can
  // point at a duplicate in the same batch by number.
  const [images, sis, focus] = await Promise.all([Promise.all(allPics.map(p => fetchImage(p.url))), loadSiblings(sb, listing), Promise.all(allPics.map(p => measureFocus(p.url)))])
  const hashes = await Promise.all(images.map(f => (f ? dhash(Buffer.from(f.data, 'base64')) : Promise.resolve(undefined))))
  const siblings = sis.openings
  // What the sister units open with now, in words, for the analyst.
  const coverTally: Record<string, number> = {}
  for (const o of siblings) { const sc = o.five[0]?.scene; if (sc && sc !== 'other') coverTally[sc] = (coverTally[sc] || 0) + 1 }
  const coverSpread = Object.keys(coverTally).sort((a, b) => coverTally[b] - coverTally[a]).map(k => ({ scene: k, label: sceneWords(k), n: coverTally[k] }))
  const buildingLine = siblings.length ? `\nBUILDING: ${sis.building} has ${siblings.length} other listing${siblings.length === 1 ? '' : 's'} of ours, each sold on its own.${coverSpread.length ? ' Their covers now: ' + coverSpread.slice(0, 5).map(c => `${c.label} ×${c.n}`).join(', ') + '.' : ''} This listing must not open like them: score "distinct" carefully, and treat a strong photo of THIS unit's own room or view as cover-worthy ahead of a shared space the sister units already lead with.` : ''
  const presetMenu = [AUTO_PRESET, ...cfg.enhance.presets.filter(p => p.key !== 'auto'), { key: 'none', name: 'None', when: 'Already good — leave it exactly as shot.' }].map(p => `  "${p.key}" (${p.name}) — ${p.when}`).join('\n')
  const SYS = `You are a short-term-rental photo analyst for Stay Hospitality. You are shown a batch of photos from ONE listing. Report FACTS about each photo — you are NOT choosing the order; a separate engine orders them from your facts, so accuracy per photo is what matters.

For EVERY photo return:
- "room": the SPECIFIC physical space, using ONLY these ids for this unit: ${roomVocab.map(r => '"' + r + '"').join(', ')}. Two photos of the same bedroom share the id; different bedrooms do not. In a STUDIO the sleeping/living space is "bedroom-1". A rooftop pool deck is "pool" or "rooftop", never "balcony" (balcony = the unit's own). Never invent an id outside this list.
- "category": one of living|kitchen|dining|bedroom|bathroom|outdoor|view|amenity|exterior|detail|other. Use "detail" ONLY for tight close-ups of an object (a towel, a coffee maker, a plant) — a wide shot of a kitchen is "kitchen".
- "subject": ≤ 8 words, what the photo literally shows ("king bed facing balcony with bay view").
- "shotType": "wide" (shows most of a space), "medium" (part of a space), "detail" (an object).
- "quality": 0–100 for CONVERTING BOOKINGS, judged the way a guest scanning Airbnb does: natural daylight, sharp, straight verticals, staged and clutter-free, a real sense of space, landscape framing. Be strict: a dark or tilted phone shot is 30–45; a clean bright wide interior 70–85; a professional hero-grade shot 85+. A collage, text overlay or watermark caps at 40.
- "faults": any of ["dark","blurry","clutter","people","watermark","signage","vertical","tight","mirror-selfie","text","collage","edge-subject"], else []. "edge-subject" = the thing the photo is about (the bed, the view, the pool) sits at the left or right edge, so a square cut from the CENTRE of the frame (how Airbnb crops the search card) would lose it. "vertical" = portrait orientation (taller than wide) — grids crop it. "text" = any words/logos/price overlaid on the image. "collage" = several photos stitched into one frame. Be strict on these three: OTAs suppress or crop them.
- "sellingPoints": 0–4 tags a guest books for that this photo PROVES: e.g. "pool","infinity-pool","rooftop","ocean-view","bay-view","city-view","balcony","king-bed","workspace","full-kitchen","kitchenette","walk-in-shower","soaking-tub","gym","washer-dryer","natural-light","smart-tv","dining-for-4". Only what is visible.
- "duplicateOf": the photo NUMBER of a near-identical photo in this batch that is the STRONGER of the two, or null. Two angles of the same room are NOT duplicates; the same angle twice is.
- "heroWorthy": true only if this photo could be the listing's cover — wide, bright, a space or view a guest would stop scrolling for.
- "distinct": 0–100, how specific this photo is to THIS unit rather than to the building. 85–100 = this unit's own room with its own layout, furniture or art, or the view from its own windows or balcony. 45–65 = a room that could be any unit in the building (standard staging, no window, nothing that marks it). 10–30 = a shared space every unit in the building also shows (pool, rooftop, gym, lobby, exterior) or a generic skyline/beach. Several listings in one building are sold side by side in search; they must not open with the same frame, so this number decides which photos may lead.
- "kind": "property" for a real photo of this home/building; "stock" for generic imagery (skyline, map, generic beach, attraction, promo graphic).
- "caption": ${cfg.photos.captionMaxWords} words / ${cfg.photos.captionMaxChars} characters max. ${captionSpec(cfg, captionTag)}
- "amenitiesSeen": the amenities from THIS list that the photo plainly shows — an object you can point at, not one you assume (a toaster on the counter, a crib, a BBQ grill, a desk with a chair, a smart TV, a bathtub). Use the exact spelling from the list; [] when none: ${VISUAL_AMENITIES.join(' | ')}
- "enhance": one preset key from the menu below; "enhanceWhy": ≤ 10 words grounded in what you see.
${presetMenu}

Return ONLY JSON: {"items":[{"n":<photo number>,"room":"…","category":"…","subject":"…","shotType":"…","quality":<0-100>,"faults":[…],"sellingPoints":[…],"duplicateOf":<number|null>,"heroWorthy":<bool>,"distinct":<0-100>,"kind":"…","caption":"…","amenitiesSeen":[…],"enhance":"…","enhanceWhy":"…"}, …]} with ONE entry for EVERY photo number you were given.`

  const batches: { start: number; pics: Pic[] }[] = []
  for (let i = 0; i < allPics.length; i += BATCH) batches.push({ start: i, pics: allPics.slice(i, i + BATCH) })
  const ac = new AbortController()
  const acTimer = setTimeout(() => ac.abort(), 105_000)
  const results = await Promise.all(batches.map(async (b) => {
    const content: any[] = [{ type: 'text', text: `Listing: ${unitLine}. Photos ${b.start + 1}–${b.start + b.pics.length} of ${allPics.length}.${buildingLine}${guidance ? `\nHOST CORRECTION — apply exactly: ${guidance}` : ''}` }]
    b.pics.forEach((p, i) => {
      const n = b.start + i + 1
      content.push({ type: 'text', text: `Photo ${n}${p.caption && !isJunkCaption(p.caption) ? ` (current caption: ${p.caption})` : ''}:` })
      const f = images[b.start + i]
      content.push(f ? { type: 'image', source: { type: 'base64', media_type: f.media, data: f.data } } : { type: 'text', text: '(photo unavailable)' })
    })
    return callModel(key, SYS, content, 6000, ac.signal)
  }))
  clearTimeout(acTimer)
  const errs = results.map(r => r.err).filter(Boolean) as string[]
  const gotAny = results.some(r => r.json && Array.isArray(r.json.items))
  if (!gotAny) return NextResponse.json({ error: errs[0] || 'AI did not return photo facts.' }, { status: 502 })

  // ── Assemble facts. Anything the model skipped gets safe defaults (never dropped).
  const VISUAL_SET = new Set(VISUAL_AMENITIES.map(a => a.toLowerCase()))
  const VISUAL_CANON: Record<string, string> = {}; for (const a of VISUAL_AMENITIES) VISUAL_CANON[a.toLowerCase()] = a
  const presetKeys = new Set([...cfg.enhance.presets.map(p => p.key.toLowerCase()), 'none', 'auto'])
  const facts: PhotoFacts[] = []
  const byN: Record<number, any> = {}
  for (const r of results) if (r.json && Array.isArray(r.json.items)) for (const it of r.json.items) { const n = Number(it?.n); if (Number.isInteger(n) && n >= 1 && n <= allPics.length) byN[n] = it }
  allPics.forEach((p, i) => {
    const it = byN[i + 1] || {}
    const category0 = str(it.category).toLowerCase()
    const category = CATS.has(category0) ? category0 : 'other'
    const shot0 = str(it.shotType).toLowerCase()
    const shotType: ShotType = shot0 === 'wide' || shot0 === 'medium' || shot0 === 'detail' ? shot0 : (category === 'detail' ? 'detail' : 'medium')
    const q = Number(it.quality)
    const dupN = Number(it.duplicateOf)
    const human = prevIndex[p._id] && prevIndex[p._id].by === 'human' ? prevIndex[p._id] : null
    const aiCaption = str(it.caption).trim().slice(0, cfg.photos.captionMaxChars)
    const existing = isJunkCaption(p.caption) ? '' : p.caption.trim()
    // Human > existing real caption (unless regenerating) > AI > category placeholder.
    const caption = (human?.caption as string) || (!regenerate && existing) || aiCaption || CAT_CAPTION[category]
    const rawPreset = str(it.enhance).trim().toLowerCase()
    facts.push({
      _id: p._id, url: p.url,
      room: (human?.room as string) || roomKey(str(it.room), category),
      category: (human?.category as string) || category,
      subject: str(it.subject).slice(0, 80),
      shotType,
      quality: Number.isFinite(q) ? Math.max(0, Math.min(100, Math.round(q))) : 50,
      kind: str(it.kind) === 'stock' ? 'stock' : 'property',
      // The analyst's faults plus the measured one: a photo that measures blurry is blurry, whatever it looked like at 360px.
      faults: Array.from(new Set([...(Array.isArray(it.faults) ? it.faults.map((f: any) => str(f).toLowerCase()).filter(Boolean).slice(0, 6) : []), ...(blurFault(focus[i]) ? ['blurry'] : [])])),
      focus: focus[i] ?? undefined,
      sellingPoints: Array.isArray(it.sellingPoints) ? it.sellingPoints.map((f: any) => str(f).toLowerCase().replace(/\s+/g, '-')).filter(Boolean).slice(0, 4) : [],
      duplicateOf: Number.isInteger(dupN) && dupN >= 1 && dupN <= allPics.length && dupN !== i + 1 ? allPics[dupN - 1]._id : null,
      heroWorthy: it.heroWorthy === true,
      caption,
      captionSource: human?.caption ? 'human' : (caption === aiCaption && aiCaption) ? 'ai' : (existing && caption === existing) ? 'human' : 'placeholder',
      enhance: presetKeys.has(rawPreset) ? rawPreset : cfg.enhance.fallbackPreset,
      enhanceWhy: str(it.enhanceWhy).slice(0, 90),
      amenitiesSeen: Array.isArray(it.amenitiesSeen) ? it.amenitiesSeen.map((x: any) => str(x).trim()).filter((x: string) => VISUAL_SET.has(x.toLowerCase())).map((x: string) => VISUAL_CANON[x.toLowerCase()]).slice(0, 8) : [],
      hash: hashes[i],
      distinct: Number.isFinite(Number(it.distinct)) && it.distinct != null ? Math.max(0, Math.min(100, Math.round(Number(it.distinct)))) : undefined,
    })
  })

  // ── SEEN BUT NOT MARKED (Jon, 2026-10-26). Every amenity a photo proves that the listing does not
  // list, with the photos that prove it — the desk offers to mark each one. Stock photos never count.
  const listedAmenities: string[] = Array.isArray((listing as any).amenities) ? (listing as any).amenities.map(str) : (Array.isArray(raw?.amenities) ? raw.amenities.map(str) : [])
  const seenBy: Record<string, string[]> = {}
  for (const f of facts) if (f.kind === 'property') for (const a of f.amenitiesSeen || []) (seenBy[a] = seenBy[a] || []).push(f._id)
  const ruledOut = new Set((Array.isArray(raw?._amenityDismissed) ? raw._amenityDismissed : []).map((x: any) => str(x).toLowerCase()))
  const amenityGaps = Object.entries(seenBy).filter(([name]) => !amenityListed(name, listedAmenities) && !ruledOut.has(name.toLowerCase()))
    .map(([name, photos]) => ({ name, photos: photos.slice(0, 4), count: photos.length }))
    .sort((a, b) => b.count - a.count)

  // ── PASS 2: the order, from the facts.
  // THE COVER (Jon, 2026-10-26: "you should also pick best first photo"). A cover the host locked
  // stands. Otherwise the current #1 stays only while it is about as good as the best candidate —
  // when the engine's top pick out-scores it by 8+ points (a wider, brighter shot, a view, no cover
  // killer), the engine's pick becomes the cover and the response says so, with a one-tap undo.
  const normalized = normalizeRooms(facts, profile)
  let heroId: string | null = lockedHeroId || (autoHero ? null : allPics[0]._id)
  let coverChange: { from: string; to: string; fromScore: number; toScore: number; why: string } | null = null
  if (!lockedHeroId && !autoHero) {
    const ranked = rankHeroes(normalized, 4, siblings)
    const cur = normalized.find(f => f._id === allPics[0]._id)
    const curScore = cur ? heroScore(cur, siblings) : 0
    if (ranked[0] && ranked[0]._id !== allPics[0]._id && ranked[0].score >= curScore + 8) {
      heroId = ranked[0]._id
      coverChange = { from: allPics[0]._id, to: ranked[0]._id, fromScore: curScore, toScore: ranked[0].score, why: ranked[0].why }
    }
  }
  const { placed, heroCandidates, sections } = buildOrder(normalized, heroId, profile, { siblings, enginePicked: !!coverChange || autoHero })
  // When the sister units are why the cover changed, the change says so.
  if (coverChange && placed[0] && / · distinct from the building: /.test(placed[0].placement.why)) coverChange.why += ' · ' + placed[0].placement.why.split(' · distinct from the building: ')[1]
  const proposedOrder = placed.map(p => p._id)
  const hooks = titleHooks(normalized)
  const recommendRemove = placed.filter(p => p.placement.slot === 'demoted').map(p => ({ _id: p._id, reason: p.placement.why }))
  const checks = marketingChecks(placed, profile, siblings)

  // Whole-set assessment from the facts — no second model call needed for the number.
  const property = normalized.filter(f => f.kind === 'property')
  const wide = property.filter(f => f.shotType === 'wide')
  const avgQ = property.length ? Math.round(property.reduce((s, f) => s + f.quality, 0) / property.length) : 0
  const rooms = new Set(property.map(f => f.room))
  const has = (re: RegExp) => property.some(f => re.test(f.room) || re.test(f.category))
  const missing: string[] = []
  if (!profile.isStudio && !has(/living/)) missing.push('living area')
  if (!has(/kitchen/)) missing.push('kitchen')
  if (!has(/bed/)) missing.push('bedroom')
  if (!has(/bath/)) missing.push('bathroom')
  if (!has(/balcony|outdoor|view/)) missing.push('view / outdoor')
  const notes: string[] = []
  const dupCount = placed.filter(p => p.placement.flag === 'duplicate').length
  const faultCount = placed.filter(p => p.placement.flag === 'fault').length
  const stockCount = placed.filter(p => p.placement.flag === 'stock').length
  if (dupCount) notes.push(`${dupCount} near-duplicate${dupCount === 1 ? '' : 's'} — remove them; repeats make the set look padded.`)
  if (faultCount) notes.push(`${faultCount} weak shot${faultCount === 1 ? '' : 's'} (dark, blurry, signage or clutter) demoted to the end.`)
  if (stockCount) notes.push(`${stockCount} stock/location image${stockCount === 1 ? '' : 's'} — Airbnb ranks listings on real photos; keep at most one, last.`)
  if (missing.length) notes.push(`Not shown: ${missing.join(', ')}. Guests skip listings that hide a room.`)
  const keptN = placed.filter(p => p.placement.slot !== 'demoted').length
  if (keptN > PLAYBOOK.targetCount.max) notes.push(`${keptN} photos would remain after cuts — aim for ${PLAYBOOK.targetCount.min}–${PLAYBOOK.targetCount.max}; attention drops off after ~30.`)
  const coverage = `${rooms.size} spaces shown across ${property.length} real photos (${wide.length} wide)${missing.length ? '; missing ' + missing.join(', ') : ''}.`
  // The set score is the average photo quality, docked for what costs clicks and bookings.
  const failed = checks.filter(c => c.ok === false).length
  // Failed checks are capped: duplicates and missing rooms are already docked above and also fail
  // their own checks, which used to count them twice (audit 2026-10-26).
  const quality = Math.max(0, Math.min(100, Math.round(avgQ - Math.min(15, dupCount * 2) - Math.min(10, stockCount * 3) - missing.length * 4 - Math.min(6, failed * 2))))
  const assessment = { quality, coverage, notes: notes.slice(0, 5) }

  // ── Title ideas from what the photos prove. Small, fast text call; failure is silent.
  let titleIdeas: string[] = []
  if (hooks.length) {
    const tcfg = cfg.sections.title
    const TSYS = `You write Airbnb/Vrbo listing TITLES for Stay Hospitality. ${tcfg.guide} Never use these phrases: ${cfg.bannedPhrases}. Reply ONLY with JSON {"titles":["…","…","…"]} — three distinct options, each ≤ ${tcfg.hardCap} characters, each leading with a DIFFERENT hook.`
    const TUSR = `Listing: ${unitLine}. Current title: "${str((listing as any).title)}". The photos PROVE these features (strongest first): ${hooks.map(h => h.hook.replace(/-/g, ' ')).join(', ')}. Spaces photographed: ${Array.from(rooms).join(', ')}. Write three titles that promise only what the photos show.`
    const tac = new AbortController(); const tt = setTimeout(() => tac.abort(), 20_000)
    const t = await callModel(key, TSYS, [{ type: 'text', text: TUSR }], 400, tac.signal)
    clearTimeout(tt)
    if (t.json && Array.isArray(t.json.titles)) titleIdeas = t.json.titles.map((x: any) => str(x).trim()).filter(Boolean).map((x: string) => x.slice(0, tcfg.hardCap || 50)).slice(0, 3)
  }

  // ── PERSIST the index (human corrections outrank the model, as before) + the score + the hooks.
  const at = new Date().toISOString()
  try {
    const photoIndex: Record<string, any> = {}
    for (const f of normalized) {
      const human = prevIndex[f._id] && prevIndex[f._id].by === 'human' ? prevIndex[f._id] : null
      photoIndex[f._id] = { room: f.room, category: f.category, kind: f.kind, subject: f.subject, shotType: f.shotType, quality: f.quality, sellingPoints: f.sellingPoints, amenitiesSeen: (f as any).amenitiesSeen || [], caption: f.caption, enhance: f.enhance, enhanceWhy: f.enhanceWhy, at, ...(f.hash ? { ph: f.hash } : {}), ...(typeof f.distinct === 'number' ? { distinct: f.distinct } : {}), ...(human ? { by: 'human' } : {}) }
    }
    const ps = { score: assessment.quality, coverageNote: assessment.coverage, notes: assessment.notes, count: allPics.length, hooks: hooks.map(h => h.hook), at }
    await sb.from('guesty_listings').update({ raw: { ...raw, _photoIndex: photoIndex, _photoDigest: digestOf(photoIndex), _photoScore: ps, _photoAmenities: { gaps: amenityGaps, at }, _photoOpening: { at, five: placed.slice(0, 5).map(x => ({ hash: x.hash || '', scene: sceneOf(x) })) } }, photo_score: ps }).eq('id', listingId)
  } catch { /* best-effort */ }

  const mirror: Record<string, any> = (raw._photoMirror && typeof raw._photoMirror === 'object') ? raw._photoMirror : {}
  const photos = placed.map(p => ({
    _id: p._id, url: p.url, caption: p.caption, captionIsPlaceholder: isPlaceholderCaption(p.caption) || p.captionSource === 'placeholder',
    category: p.category, room: p.room, kind: p.kind, subject: p.subject, shotType: p.shotType, quality: p.quality, faults: p.faults, focus: (p as any).focus ?? null, sellingPoints: p.sellingPoints, duplicateOf: p.duplicateOf, heroWorthy: p.heroWorthy,
    reason: p.placement.why, placement: p.placement, enhance: p.enhance, enhanceWhy: p.enhanceWhy, hash: p.hash, distinct: p.distinct,
    mirrorUrl: str(mirror[p._id]?.orig) || null,
  }))

  return NextResponse.json({
    ok: true, listingId,
    heroId: proposedOrder[0],
    currentOrder: allPics.map(p => p._id),
    proposedOrder, photos, sections,
    heroCandidates,
    coverChange,
    amenityGaps, listedAmenities,
    // The sister units this opening was kept distinct from (and the browser re-groups against).
    siblings, building: siblings.length ? { name: sis.building, units: siblings.length, covers: coverSpread } : null,
    heroSuggestion: heroCandidates[0] && heroCandidates[0]._id !== proposedOrder[0] ? { _id: heroCandidates[0]._id, why: heroCandidates[0].why } : null,
    assessment, recommendRemove,
    titleHooks: hooks, titleIdeas, checks, playbook: PLAYBOOK, profile, rooms: Array.from(new Set(normalized.map(f => f.room))).sort(), roomVocab,
    overflow: 0,
    presets: cfg.enhance.presets, autoPickEnhance: cfg.enhance.autoPick,
    orderRule: ORDER_RULE,
    partial: errs.length ? `${errs.length} of ${batches.length} photo batches failed (${errs[0]}) — those photos kept safe defaults; re-run for a full pass.` : null,
  })
}
