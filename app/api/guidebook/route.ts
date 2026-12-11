// Guest Guidebook engine v2 — "30 years of experience" pipeline.
// POST: (1) gathers listing facts, guest-review praise, per-building local recs (welcome-call guide),
// uploaded photos + PDF context docs; (2) VISION pass categorizes every photo (room type, brightness,
// cover-worthiness) so pages get the RIGHT image with readable text; (3) an expert hospitality
// copywriter prompt REWRITES the operator's raw answers into polished editorial prose, keeps the book
// LEAN (only sections that earn their place; appliance how-tos only for non-traditional gear), and
// assigns photos per page. GET/PUT/DELETE unchanged. AI failure falls back to a clean template.
import { guideFactsFor, type GuideFacts } from '@/lib/guidebook-guesty'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { buildingGuideFor } from '@/lib/welcome-call-guide'
import { photoForPlace } from '@/lib/place-photo'
import { requireLevel } from '@/lib/access'
import { modelFor } from '@/lib/ai-models'
import { isStandardHowto, dedupeHowtos } from '@/lib/guide-print'
import { aiFetch } from '@/lib/ai-usage'
import { buildEmergency, mergeEmergency } from '@/lib/emergency'
import { isSurfside, guideSignoff, SURFSIDE_HOSTS } from '@/lib/guide-voice'
import { maskGuideDeep, CODES_NOTE } from '@/lib/guidebook-codes'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

function str(v: any): string { return typeof v === 'string' ? v : (v == null ? '' : String(v)) }

// Guest-friendly local time: "16:00" -> "4 PM", "10:00" -> "10 AM". Never military time.
function fmtTime(v: any): string {
  const m = str(v).trim().match(/^(\d{1,2})(?::(\d{2}))?$/)
  if (!m) return str(v)
  let h = Number(m[1]); const min = m[2] && m[2] !== '00' ? ':' + m[2] : ''
  const ap = h >= 12 ? 'PM' : 'AM'
  h = h % 12; if (h === 0) h = 12
  return h + min + ' ' + ap
}

async function requireUser() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  return user
}

export async function GET(req: NextRequest) {
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const sp = new URL(req.url).searchParams
  const id = sp.get('id')
  const db = supabaseAdmin()
  const photosFor = sp.get('photosFor')
  if (photosFor) {
    // Photo-picker pool: the listing's live Guesty pictures (originals) for swapping book photos.
    const { data } = await db.from('guesty_listings').select('pictures:raw->pictures').eq('id', photosFor).limit(1)
    const pics: any[] = (data && data[0] && Array.isArray((data[0] as any).pictures)) ? (data[0] as any).pictures : []
    const photos = pics.map((p: any) => (p && (p.original || p.large || p.thumbnail)) || null).filter(Boolean).slice(0, 150)
    return NextResponse.json({ ok: true, photos })
  }
  if (id) {
    const { data, error } = await db.from('guidebooks').select('*').eq('id', id).limit(1)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    const gb: any = (data || [])[0] || null
    // ── THE EMERGENCY PAGE HEALS ITSELF ON OPEN ──────────────────────────────────────────────
    // Jon, 2026-09-23: "Could we add local hospitals to the current created guide books? … This is
    // mandatory for all guide books."
    //
    // Mandatory has to mean mandatory. There is a backfill route and a button for it, but a button
    // is a thing somebody has to remember to press, and a book opened by a guest at 2am does not
    // care whose job that was. So a book without an emergency section grows one the first time it
    // is read, from its own listing's coordinates, and the result is written back so it is computed
    // once rather than on every open.
    //
    // Best-effort by construction: any failure here leaves the book exactly as it was and the read
    // still succeeds. A guidebook that will not load because the hospital lookup had a bad day is a
    // far worse outcome than a guidebook missing one page.
    // Rebuilt when the section is MISSING or still the old single-hospital shape — a book healed
    // earlier today carries `hospital`, not `hospitals`, and would print no hospitals at all.
    const emOld = gb && gb.sections && gb.sections.emergency
    // Also rebuilt once when the section predates the 2026-09-25 page (no `contacts` array): the
    // merge keeps anything the operator added and gains distances, ER notes and Poison Control.
    const emNeedsBuild = !emOld || !Array.isArray(emOld.hospitals) || !emOld.hospitals.length || !Array.isArray(emOld.contacts)
    if (gb && gb.listing_id && emNeedsBuild) {
      try {
        const { data: lrows } = await db.from('guesty_listings')
          .select('id, address_full, address_city, lat:raw->address->>lat, lng:raw->address->>lng')
          .eq('id', gb.listing_id).limit(1)
        const l: any = (lrows || [])[0]
        if (l) {
          const em = buildEmergency({ lat: l.lat, lng: l.lng, city: l.address_city, address: l.address_full })
          if (em.hospitals.length) {
            const sections = (gb.sections && typeof gb.sections === 'object') ? { ...gb.sections } : {}
            sections.emergency = mergeEmergency(emOld, em)
            sections.omit = (Array.isArray(sections.omit) ? sections.omit : []).filter((k: string) => k !== 'emergency')
            gb.sections = sections
            await db.from('guidebooks').update({ sections }).eq('id', gb.id)
          }
        }
      } catch (e) { console.error('guidebook: emergency backfill on read failed', e) }
    }
    return NextResponse.json({ ok: true, guidebook: gb })
  }
  const { data, error } = await db.from('guidebooks').select('id, listing_id, listing_name, title, theme, status, created_at, updated_at').order('updated_at', { ascending: false }).limit(200)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, guidebooks: data || [] })
}

export async function PUT(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'guidebooks' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('guidebooks', 'edit')
  if (!__gate.ok) return __gate.res
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => ({} as any))
  // ONE THEME FOR EVERY BOOK (Jon, 2026-11-06: smart themes for every property). { action: 'theme_all',
  // theme: 'smart' } sets the saved theme on every guidebook; 'smart' then resolves per property.
  if (body?.action === 'theme_all') {
    const theme = str(body?.theme || 'smart').slice(0, 40)
    const { data, error } = await supabaseAdmin().from('guidebooks').update({ theme, updated_at: new Date().toISOString() }).neq('theme', theme).select('id')
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ ok: true, changed: (data || []).length })
  }
  const id = str(body?.id)
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const patch: Record<string, any> = { updated_at: new Date().toISOString() }
  // Codes never get saved into a book (the /g link is public): masked here, and the editor is told (Vic 12-11).
  let codesRemoved = 0
  if (body.sections && typeof body.sections === 'object') { const m = maskGuideDeep(body.sections); patch.sections = m.value; codesRemoved = m.changed }
  if (body.title != null) patch.title = str(body.title).slice(0, 160)
  if (body.theme != null) patch.theme = str(body.theme).slice(0, 40)
  if (body.status != null) patch.status = str(body.status).slice(0, 40)
  const { error } = await supabaseAdmin().from('guidebooks').update(patch).eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, ...(codesRemoved ? { codesRemoved, warning: CODES_NOTE } : {}) })
}

export async function DELETE(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-full access on 'guidebooks' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('guidebooks', 'full')
  if (!__gate.ok) return __gate.res
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const id = new URL(req.url).searchParams.get('id') || ''
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 })
  const { error } = await supabaseAdmin().from('guidebooks').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

// MODEL is resolved per request via modelFor('guidebook') — see lib/ai-models (editable on Users & admin).

async function anthropic(key: string, payload: any): Promise<string | null> {
  try {
    const r = await aiFetch('guidebook', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const d: any = await r.json().catch(() => ({}))
    if (!r.ok) return null
    return Array.isArray(d?.content) ? d.content.map((x: any) => x?.text || '').join('').trim() : null
  } catch { return null }
}

export async function POST(req: NextRequest) {
  // Roles+levels write gate (2026-08-04): below-edit access on 'guidebooks' is rejected here,
  // whatever the UI shows. requireLevel also covers the signed-out 401.
  const __gate = await requireLevel('guidebooks', 'edit')
  if (!__gate.ok) return __gate.res
  const user = await requireUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => ({} as any))
  const listingId = str(body?.listingId)
  const selectedRecs = Array.isArray(body?.selectedRecs) ? body.selectedRecs.map((x: any) => String(x).trim()).filter(Boolean) : []
  const selectedAuditHowTos: any[] = Array.isArray(body?.selectedAuditHowTos) ? body.selectedAuditHowTos.slice(0, 10).map((x: any) => ({ title: String(x && x.title || '').slice(0, 120), body: String(x && x.body || '').slice(0, 600) })).filter((x: any) => x.title && x.body) : []
  const force = body?.force === true
  const typed = (body?.answers && typeof body.answers === 'object') ? body.answers : {}
  // New books pick their colours from the property (lib/guide-themes smart); 'editorial' was the old default.
  const theme = str(body?.theme) || 'smart'
  const tone = str(body?.tone) || 'warm'
  const audience = str(body?.audience) || 'all guests'
  const highlights = str(body?.highlights).slice(0, 1500)
  const uploadedPhotos: string[] = Array.isArray(body?.uploadedPhotos) ? body.uploadedPhotos.filter((u: any) => typeof u === 'string').slice(0, 16) : []
  const docUrls: string[] = Array.isArray(body?.docUrls) ? body.docUrls.filter((u: any) => typeof u === 'string').slice(0, 3) : []
  if (!listingId) return NextResponse.json({ error: 'listingId required' }, { status: 400 })

  const db = supabaseAdmin()
  const { data: existingBooks } = await db.from('guidebooks').select('id').eq('listing_id', listingId)
  if (existingBooks && existingBooks.length && !force) {
    return NextResponse.json({ exists: true, existingId: existingBooks[0].id, message: 'Guidebook already created. Would you like to recreate?' })
  }
  if (existingBooks && existingBooks.length && force) {
    await db.from('guidebooks').delete().eq('listing_id', listingId)
  }
  const [{ data: rows }, { data: revRows }] = await Promise.all([
    db.from('guesty_listings')
      .select("id, title, nickname, building, unit, bedrooms, bathrooms, max_occupancy, address_full, address_city, pictures, amenities, pub:raw->publicDescription, wifiName:raw->>wifiName, wifiPassword:raw->>wifiPassword, ci:raw->>defaultCheckInTime, co:raw->>defaultCheckOutTime, lat:raw->address->>lat, lng:raw->address->>lng")
      .eq('id', listingId).limit(1),
    db.from('guesty_reviews').select('rating, content, created_at').eq('listing_id', listingId).not('content', 'is', null).order('created_at', { ascending: false }).limit(60),
  ])
  const l: any = (rows || [])[0]
  if (!l) return NextResponse.json({ error: 'listing not found' }, { status: 404 })

  // GUESTY FILLS THE BLANKS (Jon, 2026-11-06). Whatever the operator typed wins; any section left
  // empty takes this unit's filled-in Guesty custom field (parking, trash, entry instructions…),
  // then Guesty's own access / transit / house-rules text. lib/guidebook-guesty says what is never pulled.
  const gf = (await guideFactsFor(db, [listingId]).catch(() => ({} as Record<string, GuideFacts>)))[listingId]
  const answers: Record<string, any> = { ...typed }
  const fromGuesty: string[] = []
  if (gf) for (const [k, v] of Object.entries(gf.facts)) {
    if (k === 'wifi' || !v) continue
    if (!str(answers[k]).trim()) { answers[k] = v; fromGuesty.push(k) }
  }
  // Wi-Fi from a custom field only when Guesty's own Wi-Fi boxes are empty: "Network: X / Password: Y".
  if (gf?.facts.wifi && !str(l.wifiName) && !str(l.wifiPassword)) {
    const t = gf.facts.wifi
    const net = (t.match(/(?:network|ssid|name)\s*[:\-]\s*([^\n,;|]+)/i) || [])[1]
    const pw = (t.match(/(?:password|pass|pw)\s*[:\-]\s*([^\n,;|]+)/i) || [])[1]
    if (net) l.wifiName = net.trim()
    if (pw) l.wifiPassword = pw.trim()
    if (!net && !pw) answers.wifiNotes = t
    else fromGuesty.push('wifi')
  }

  const name = l.title || l.nickname || 'Your Residence'
  const building = str(l.building)
  const city = str(l.address_city) || ''
  const pub = l.pub || {}
  const summary = [str(pub.summary), str(pub.space), str(pub.neighborhood)].filter(Boolean).join('\n').slice(0, 3500)
  const praise = (revRows || []).filter((r: any) => Number(r.rating) >= 4 && str(r.content).length > 40).slice(0, 6).map((r: any) => str(r.content).replace(/\s+/g, ' ').slice(0, 240))
  const bg = buildingGuideFor(name) || buildingGuideFor(building)

  // Photo pool: operator uploads first (context + appliance shots), but NEVER at the expense of
  // real unit photography — Guesty pictures always get room in the pool (uploads are often
  // informational and text-bearing, which vision excludes from page slots).
  const guestyPics: string[] = (Array.isArray(l.pictures) ? l.pictures : []).filter((u: any) => typeof u === 'string')
  const pool: string[] = [...uploadedPhotos.slice(0, 10), ...guestyPics].slice(0, 20)

  const key = process.env.ANTHROPIC_API_KEY

  // ---- PASS 1: VISION — know what every photo shows before laying out pages. ----
  let photoMeta: { url: string; category: string; brightness: string; quality: number; coverWorthy: boolean; hasText: boolean; collage?: boolean; label?: string }[] =
    pool.map(u => ({ url: u, category: 'other', brightness: 'mid', quality: 3, coverWorthy: false, hasText: false, label: '' }))
  if (key && pool.length) {
    const content: any[] = pool.flatMap((u, i) => [{ type: 'text', text: 'IMAGE ' + i + ':' }, { type: 'image', source: { type: 'url', url: u } }])
    content.push({ type: 'text', text: `You are a photo editor for a luxury rental guidebook. For EACH of the ${pool.length} images above, in order, return a JSON array of objects: {"i":index,"category":"bedroom|living|kitchen|dining|bathroom|pool|beach|view|exterior|amenity|appliance|logo|other","brightness":"dark|mid|bright","quality":1-5,"coverWorthy":true|false,"hasText":true|false,"collage":true|false,"label":""}. collage = several photos combined in one frame (grid, split screen, side-by-side, before/after, montage, picture-in-picture) - when in doubt true; a collage is NEVER used in the guidebook (Jon, 2026-11-06). coverWorthy = striking, well-lit, works full-bleed behind white text. hasText = the image has ANY overlaid text, tags, logos, badges, watermarks, promotional banners, graphic overlays, framed borders with text, captions, labels, map text, signage, menus, instruction sheets, documents, or screenshots. When in ANY doubt set hasText TRUE - a clean text-free cover matters more than one extra usable photo (we overlay type, so text-bearing images are unusable as page art). A photo that is PRIMARILY a document, flyer, service menu, or info sheet is category "other" with hasText true, even if artfully shot. category "appliance" = a close-up of a specific appliance or control (cooktop, oven, thermostat, washer, smart panel) - never coverWorthy; for appliance photos ONLY, set "label" to the appliance with BRAND and MODEL when visible - READ any text printed on the appliance or its badge (e.g. "Keurig K-Elite coffee maker", "Wolf E-series wall oven"). A logo/graphic is category "logo" and never coverWorthy. quality judges EDITORIAL usability: sharp, well-lit, well-framed = 4-5; casual phone snapshots, harsh flash, crooked framing, plain control panels or labels = 3 or lower. STRICT minified JSON array only.` })
    for (let attempt = 0; attempt < 2; attempt++) {
      const text = await anthropic(key, { model: await modelFor('guidebook'), max_tokens: 2500, messages: [{ role: 'user', content }] })
      const parsed = parseJson(text || '')
      if (Array.isArray(parsed) && parsed.length) {
        parsed.forEach((p: any) => {
          const i = Number(p?.i)
          if (Number.isFinite(i) && photoMeta[i]) photoMeta[i] = { url: pool[i], category: str(p.category) || 'other', brightness: str(p.brightness) || 'mid', quality: Number(p.quality) || 3, coverWorthy: p.coverWorthy === true && p.collage !== true, hasText: p.hasText === true, collage: p.collage === true, label: str(p.label).slice(0, 60) }
        })
        break
      }
    }
  }
  // Text-bearing images (captions, map labels, watermarks) are NEVER used behind our type.
  // Appliance close-ups are reserved for the House Guide, never full-bleed pages.
  const usable = photoMeta.filter(p => p.category !== 'logo' && p.category !== 'appliance' && !p.hasText && !p.collage)
  // Every page gets a DIFFERENT photo whenever the pool allows: picks consume a shared used-set,
  // and real scene photography always outranks 'other' (informational uploads) for page slots.
  const SCENE = ['bedroom', 'living', 'kitchen', 'dining', 'bathroom', 'pool', 'beach', 'view', 'exterior', 'amenity']
  const used = new Set<string>()
  const take = (p?: { url: string }) => { if (p) { used.add(p.url); return p.url } return null }
  const pick = (cats: string[], fallbackCover = false): string | null => {
    const avail = usable.filter(p => !used.has(p.url))
    const c = avail.filter(p => cats.includes(p.category)).sort((a, b) => b.quality - a.quality)[0]
    if (c) return take(c)
    if (fallbackCover) return take(avail.filter(p => p.coverWorthy).sort((a, b) => b.quality - a.quality)[0] || avail[0])
    return null
  }
  const photoAssign: Record<string, string | null> = {
    cover: take(usable.filter(p => p.coverWorthy && SCENE.includes(p.category)).sort((a, b) => b.quality - a.quality)[0]) || pick(['living', 'bedroom', 'view', 'exterior'], true),
    about: pick(['living', 'dining', 'kitchen']),
    arrival: pick(['exterior', 'view', 'pool']),
    special: pick(['pool', 'beach', 'amenity', 'view']),
    closing: pick(['bedroom', 'view', 'beach']),
  }
  // GUARANTEE imagery: empty slots get the best unused SCENE photo first, then anything unused;
  // a photo repeats only when the pool is truly exhausted.
  {
    const ranked = usable.slice().sort((a, b) => ((SCENE.includes(b.category) ? 1 : 0) - (SCENE.includes(a.category) ? 1 : 0)) || b.quality - a.quality).map(p => p.url)
    for (const slot of ['cover', 'about', 'arrival', 'special', 'closing']) {
      if (!photoAssign[slot]) {
        const nxt = ranked.find(u => !used.has(u)) || ranked[0] || null
        if (nxt) { photoAssign[slot] = nxt; used.add(nxt) }
      }
    }
  }

  // ---- Context docs (PDFs the operator uploaded). ----
  const docBlocks: any[] = []
  for (const u of docUrls) {
    try {
      const r = await fetch(u)
      if (!r.ok) continue
      const buf = Buffer.from(await r.arrayBuffer())
      if (buf.length > 8 * 1024 * 1024) continue
      docBlocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') } })
    } catch { /* skip doc */ }
  }

  // WHO SPEAKS (lib/guide-voice): the Boynton Beach property ("Surfside") talks to guests as its owners,
  // Vanessa & Taylor — never the company, never the general manager. Everyone else as always.
  const voiceTag = { listing_name: name, title: name, _building: building, _nickname: str(l.nickname), sections: { guidelines: { address: str(l.address_full) } } }
  const surfside = isSurfside(voiceTag)

  const fallback = buildFallback({ name, building, city, l, answers, selectedRecs })
  if (surfside) fallback.contact.signoff = SURFSIDE_HOSTS

  // ---- PASS 2: COMPOSE — the 30-years-of-experience writer. ----
  let sections: any = fallback
  if (key) {
    const SYSTEM = `You are the most experienced luxury-hospitality guidebook designer and copywriter in the world - 30 years of boutique-hotel welcome books. You write for Stay Hospitality (Miami/Broward, FL).
PRINCIPLES:
1. REWRITE, never copy. The operator's answers are raw notes - transform them into polished, ${tone}, editorial prose. Keep every FACT exactly (floors, times, names); elevate every WORD. NEVER write a door, gate, lock, lockbox, keycard or alarm code: say "Your entry code is in your check-in message." instead (the guidebook link is public).
2. LEAN. A great guidebook is short. Omit any section that adds no real value for this specific home by listing its key in "omit". The "houseGuide" section is the HOW-TO GUIDE for appliances AND building access. Build it from the operator's notes, the APPLIANCES PHOTOGRAPHED list (write one item for EACH), and any attached manuals/documents. You KNOW these appliance models - write SPECIFIC step-by-step operation for the exact model named (which button/dial, which mode, in what order), 40-70 words per item, plain language a guest can follow; an attached manual is the source of truth. ALWAYS include a "Your Key Fob" item when the notes mention a fob, keycard, or access device: how to enter the building, use the elevator, and reach amenities - using ONLY facts from the notes. Up to 8 items; titles NAME the equipment or system. Omit only when there is truly nothing to explain.
3. NEVER INVENT. No made-up hours, codes, addresses, amenities, or place names. Only what's provided.
4. FIT THE PAGE. cover lines <= 4 words each; about.body 50-80 words; retreat.lines 3 lines, each <= 20 words; special: 2-4 groups of 2-4 short items; guidelines: <= 5 items, one sentence each; arrival entry/parking 30-60 words each; host.body 50-70 words; gettingThere 40-70 words; gettingAround.body 40-60 words (ONLY from operator notes - omit if none); beforeYouGo <= 5 short items; review.body 40-60 words, warm and PERSONAL - written as the host speaking to this guest, never corporate; thankyou.line = a warm personal send-off of 6-12 words. houseGuide item titles must NAME the equipment (e.g. "Induction Cooktop", not "Kitchen"). NEVER write how-tos for STANDARD items a guest already knows how to use - stove, oven, microwave, kettle, toaster, fridge, coffee maker, espresso / Nespresso / Keurig machines, dishwasher, washer & dryer, TV / Smart TV / streaming, A/C and a plain thermostat, lights, toilet, shower, manual blinds, grill, iron, hair dryer. Write how-tos ONLY for what a guest could get wrong: an induction cooktop, remote or motorised blinds, smart-home controls (hub, smart lock, smart thermostat, smart lights), the door / keypad / fob / gate / elevator / garage, parking, the way to the beach, the pool or hot tub, the safe, trash & recycling rules.
5. Audience: ${audience}. ${highlights ? 'MUST gracefully feature: ' + highlights : ''}
6. localPlaces and restaurants are MANDATORY (never omit): 4-6 REAL spots each with a 6-12 word "note", plus "address" (street address) and "phone" - the book is PRINTED, guests cannot click. Only include an address or phone you are confident is correct for that well-known place; leave the field "" rather than guess. Prefer the provided LOCAL KNOWLEDGE; if absent, use well-known, long-established places near the given city (no inventions, no chains unless iconic).
${surfside ? `7. VOICE FOR THIS HOME: it is hosted by its owners, ${SURFSIDE_HOSTS}. Write every word as them speaking to their guest ("we", "our home"). NEVER write "Stay Hospitality", "the Stay Hospitality team", "our management team" or the general manager's name anywhere in the book; where a host is named or a note is signed, it is "${SURFSIDE_HOSTS}". contact.signoff must be exactly "${SURFSIDE_HOSTS}". Keep the phone numbers and email in contact exactly as given in the EXAMPLE.
` : ''}Return STRICT minified JSON with EXACTLY the same keys/shapes as the EXAMPLE object, plus an "omit" array of section keys to drop (choose from: retreat, special, host, houseGuide, gettingThere, gettingAround, addons). No markdown.`
    const USER_TEXT = `THE HOME:
name: ${name} | building: ${building} | ${city}
${l.bedrooms} BR / ${l.bathrooms} BA / sleeps ${l.max_occupancy}
address: ${str(l.address_full)}
check-in ${fmtTime(l.ci) || '4 PM'} / check-out ${fmtTime(l.co) || '10 AM'} (always show times in this friendly local format, never 24-hour)
amenities: ${(Array.isArray(l.amenities) ? l.amenities : []).slice(0, 40).join(', ')}
${photoMeta.some(p => p.category === 'appliance' && p.label) ? 'APPLIANCES PHOTOGRAPHED BY THE OPERATOR (write a houseGuide how-to item for EACH): ' + photoMeta.filter(p => p.category === 'appliance' && p.label).map(p => p.label).join(', ') : ''}
${selectedAuditHowTos.length ? 'FAQ / HOW-TOS FROM THE PROPERTY AUDIT (authoritative - include EACH as its own houseGuide item; title = the item, body = the steps): ' + selectedAuditHowTos.map((h: any) => h.title + ' :: ' + h.body).join(' | ') : ''}
LISTING DESCRIPTION (context, do not copy):
${summary}
${praise.length ? 'WHAT GUESTS LOVED (weave the themes in naturally, never quote):\n' + praise.map(p => '- ' + p).join('\n') : ''}
${bg ? `LOCAL KNOWLEDGE for ${bg.name} (${bg.area}) - use for localPlaces/restaurants (real names only): eat: ${bg.recs.food.join(', ')} | coffee: ${bg.recs.coffee} | grocery: ${bg.recs.grocery} | beach: ${bg.recs.beach} | insider tip: ${bg.recs.tip} | parking notes: ${bg.parking} | access notes: ${bg.access}` : ''}
OPERATOR'S RAW NOTES (facts are authoritative; the wording is yours to elevate):
${JSON.stringify(answers).slice(0, 4000)}
EXAMPLE OBJECT (schema contract):
${JSON.stringify(fallback)}`
    const content: any[] = [...docBlocks, { type: 'text', text: USER_TEXT }]
    const text = await anthropic(key, { model: await modelFor('guidebook'), max_tokens: 4500, system: SYSTEM, messages: [{ role: 'user', content }] })
    const parsed = parseJson(text || '')
    if (parsed && parsed.cover && parsed.wifi) sections = { ...fallback, ...parsed, wifi: fallback.wifi }
  }
  // The sign-off is the house rule's, not the writer's: a Surfside book is saved signed by its owners.
  if (surfside) sections.contact = { ...(sections.contact && typeof sections.contact === 'object' ? sections.contact : fallback.contact), signoff: guideSignoff({ ...voiceTag, sections: { ...voiceTag.sections, contact: sections.contact } }) }

  if (selectedAuditHowTos.length) {
    const hg: any = (sections && sections.houseGuide && typeof sections.houseGuide === 'object') ? sections.houseGuide : { items: [] }
    const hitems: any[] = Array.isArray(hg.items) ? hg.items.slice() : []
    const nrm = (s: any) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
    const have = hitems.map((x: any) => nrm(x && x.title))
    for (const h of selectedAuditHowTos) { const k = nrm(h.title); if (k && !have.some((e: string) => e === k || e.indexOf(k) >= 0 || k.indexOf(e) >= 0)) { hitems.unshift({ title: h.title, body: h.body }); have.push(k) } }
    sections.houseGuide = { ...hg, items: hitems.slice(0, 8) }
  }

  // LOCAL PAGES ARE MANDATORY: refill from the building guide if the AI came back empty.
  sections.omit = (Array.isArray(sections.omit) ? sections.omit : []).filter((k: string) => k !== 'localPlaces' && k !== 'restaurants')
  if (bg) {
    const rEx = (sections.restaurants?.items || [])
    if (rEx.length < 3) {
      const have = new Set(rEx.map((x: any) => String(x?.name || x).toLowerCase().trim()))
      const add = (bg.recs.food || []).filter((n: string) => !have.has(n.toLowerCase().trim())).map((n: string) => ({ name: n, note: '' }))
      sections.restaurants = { items: [...rEx, ...add].slice(0, 5) }
    }
    const lEx = (sections.localPlaces?.items || [])
    if (lEx.length < 3) {
      const cand = [
        ...(selectedRecs || []).map((s: string) => ({ name: String(s).split(' — ')[0].trim(), note: (String(s).split(' — ')[1] || '').trim() })),
        ...(bg.recs.beach ? [{ name: String(bg.recs.beach).split(/ ~| - /)[0].trim(), note: 'A local favorite — worth the short trip.' }] : []),
        ...(bg.recs.coffee ? [{ name: String(bg.recs.coffee).split(/ \/ | \+ /)[0].trim(), note: 'Great coffee close by.' }] : []),
        ...(bg.recs.grocery ? [{ name: String(bg.recs.grocery).split(/ \+ | \/ /)[0].trim(), note: 'Stock the kitchen for your stay.' }] : []),
        ...(bg.recs.tip ? [{ name: 'Local tip', note: bg.recs.tip }] : []),
      ]
      const have2 = new Set(lEx.map((x: any) => String(x?.name || x).toLowerCase().trim()))
      const add2 = cand.filter((c) => c.name && !have2.has(c.name.toLowerCase().trim()))
      sections.localPlaces = { items: [...lEx, ...add2].slice(0, 5) }
    }
  }

  // Getting Around renders ONLY when the operator supplied notes (audit: never invent transport info).
  if (!str(answers?.gettingAround).trim() && !sections.omit.includes('gettingAround')) sections.omit.push('gettingAround')

  // APPLIANCE HOW-TOS get a photo of the ACTUAL appliance when one was uploaded (vision-labeled).
  {
    const appl = photoMeta.filter(p => p.category === 'appliance' && !p.hasText && Number(p.quality) >= 4 && String(p.url).includes('guidebook-assets'))
    const claimed = new Set<string>()
    for (const it of (sections.houseGuide?.items || [])) {
      const tw = str(it?.title).toLowerCase()
      const hit = appl.find(p => !claimed.has(p.url) && str(p.label).toLowerCase().split(/\s+/).filter(w => w.length > 2 && tw.includes(w)).length >= 2)
      if (hit) { it.photo = hit.url; claimed.add(hit.url) }
    }
  }

  // LOCAL IMAGERY - every spot gets a photo. The search itself lives in lib/place-photo so the
  // render-time backfill route (app/api/public/place-photo) uses exactly the same sources and
  // fallbacks: the place by name and city, then the place alone, then a section-appropriate
  // scene. Each candidate is fetched to confirm it really serves an image before it is saved,
  // because an unchecked URL becomes a broken-image icon on a guest's page months from now.
  for (const k of ['localPlaces', 'restaurants']) {
    const items = Array.isArray(sections[k]?.items) ? sections[k].items : []
    await Promise.all(items.slice(0, 6).map(async (it: any, i: number) => {
      if (!String(it?.name || '').trim()) return
      it.photo = (await photoForPlace({ name: it.name, city, section: k, index: i })) || undefined
    }))
  }

  // Collages never reach a page — not even the guest guide's first-photo fallback.
  sections._photos = pool.filter(u => !photoMeta.some(m => m.url === u && m.collage))
  // Standard items never get a how-to (Jon, 2026-11-06) — even if the writer slipped one in.
  if (sections.houseGuide && Array.isArray(sections.houseGuide.items)) sections.houseGuide.items = dedupeHowtos(sections.houseGuide.items.filter((x: any) => !isStandardHowto(x)))
  sections._photoMeta = photoMeta
  sections._photoAssign = photoAssign
  if (!Array.isArray(sections.omit)) sections.omit = []

  // EMERGENCY INFO IS COMPUTED, NOT WRITTEN (Jon, 2026-09-23: hospitals in every guidebook, "It's
  // important, and it's mandatory" — plus "non emergency number, emergency number and hospital").
  //
  // It is set HERE, after the AI pass, and overwrites whatever the model produced, because these
  // are the only four facts in the book a guest may act on in an emergency and they must come from
  // the verified table in lib/emergency.ts, from this listing's own coordinates. It is also removed
  // from `omit` unconditionally: every other page in this book can be switched off, and this one
  // cannot.
  sections.emergency = buildEmergency({ lat: l.lat, lng: l.lng, city, address: l.address_full })
  sections.omit = sections.omit.filter((k: string) => k !== 'emergency')

    const { data: ins, error } = await db.from('guidebooks').insert({
    listing_id: listingId,
    listing_name: name,
    title: `${name} — Guest Guidebook`,
    theme,
    status: 'draft',
    answers: maskGuideDeep({ ...answers, _tone: tone, _audience: audience, _highlights: highlights, _fromGuesty: fromGuesty }).value,
    sections: maskGuideDeep(sections).value,
    created_by: user.email || null,
  }).select('id').limit(1)
  if (error) return NextResponse.json({ error: error.message + ' (run the guidebooks SQL in Supabase first?)' }, { status: 500 })
  return NextResponse.json({ ok: true, id: (ins || [])[0]?.id })
}

function buildFallback(ctx: { name: string; building: string; city: string; l: any; answers: any; selectedRecs: string[] }) {
  const { name, building, city, l, answers, selectedRecs } = ctx
  const a = (k: string, dflt = '') => str(answers?.[k]) || dflt
  const place = [building || name, city].filter(Boolean).join('  ·  ')
  return {
    omit: [],
    cover: { line1: 'welcome', line2: 'to your stay', subtitle: place.toUpperCase() },
    about: { heading: 'about the space', body: (() => {
      const kind = Number(l.bedrooms) === 0 ? 'studio' : ((l.bedrooms ? l.bedrooms + '-bedroom ' : '') + 'suite')
      const sleeps = l.max_occupancy ? ' comfortably sleeps up to ' + l.max_occupancy + (l.max_occupancy === 1 ? ' guest' : ' guests') : ''
      const baths = l.bathrooms ? ' with ' + l.bathrooms + ' bath' + (l.bathrooms === 1 ? '' : 's') : ''
      const lead = 'Welcome to ' + (building || name) + (city ? ' in ' + city : '') + '. This ' + kind + sleeps + baths + '.'
      const pub = l.pub || {}
      const desc = [pub.space, pub.summary, pub.neighborhood].map((x: any) => (x ? String(x) : '')).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
      const detail = desc ? (' ' + desc.slice(0, 420)) : ' Your residence has been prepared for a seamless, restful stay — settle in, slow down, and make yourself at home.'
      return lead + detail
    })() },
    retreat: { heading: 'your private retreat', lines: [
      `THANK YOU FOR CHOOSING ${(building || name).toUpperCase()}. WE'RE HONORED TO HOST YOU.`,
      'MORE THAN A STAY — A PRIVATE ESCAPE DESIGNED FOR COMFORT AND EASE.',
      'OUR TEAM IS A MESSAGE AWAY FOR ANYTHING YOU NEED.',
    ] },
    special: { heading: 'what makes this stay special', groups: [
      { title: 'The Residence', items: [`${Number(l.bedrooms) === 0 ? 'Studio' : (l.bedrooms ?? '-') + ' bedroom' + (l.bedrooms === 1 ? '' : 's')} · ${l.bathrooms ?? '-'} bath${l.bathrooms === 1 ? '' : 's'}`, `Sleeps ${l.max_occupancy ?? '-'}`] },
      { title: 'Amenities', items: (Array.isArray(l.amenities) ? l.amenities : []).slice(0, 4) },
    ] },
    host: { heading: 'meet your host', body: 'We manage beautiful stays across South Florida with one obsession: the details. Whether you\'re here to relax, explore, or celebrate, our team is close by to make every day effortless.' },
    guidelines: { heading: 'house guidelines', intro: `A few notes that keep ${building || name} exceptional for every guest:`, items: [
      { title: 'No Parties or Events', body: 'Gatherings require prior written approval.' },
      { title: 'Quiet Hours', body: a('quietHours', 'Please keep the peace for neighbors and fellow guests.') },
      { title: 'Registered Guests Only', body: 'Maximum occupancy must be observed at all times.' },
      { title: 'No Smoking', body: 'Strictly non-smoking, including balconies.' },
      { title: 'Pets', body: a('petPolicy', 'Not permitted unless approved in advance.') },
    ], address: str(l.address_full) },
    arrival: { heading: 'arrival & check-in', checkIn: fmtTime(l.ci) || '4 PM', checkOut: fmtTime(l.co) || '10 AM', entry: a('entry', 'Arrival details are provided in your confirmation message.'), parking: a('parking', 'Parking details are provided in your confirmation message.') },
    contact: { customerService: '954-526-8998', gmLabel: 'GENERAL MANAGER', gmName: 'Jon McGill', gmPhone: '954-391-2116', signoff: 'Jon McGill, General Manager', concierge: a('concierge', ''), email: 'support@stay-hospitality.com' },
    houseGuide: { items: [
      { title: 'Thermostat', body: a('thermostat', '') },
      { title: 'Smart Home', body: a('smartHome', '') },
      { title: 'Kitchen', body: a('stove', '') },
      { title: 'Trash & Disposal', body: a('trash', '') },
    ].filter(x => x.body) },
    wifi: { network: str(l.wifiName), password: str(l.wifiPassword) },
    gettingThere: { heading: 'getting to the residence', body: a('entry', 'Follow the check-in instructions in your confirmation message — and if you need a hand, the team is one message away.') },
    gettingAround: { heading: 'getting around', body: a('gettingAround', '') },
    localPlaces: { items: selectedRecs.length ? selectedRecs : splitList(a('localPlaces', '')) },
    restaurants: { items: splitList(a('restaurants', '')) },
    addons: { intro: 'Optional experiences, arranged on request. Advance notice recommended.', items: splitList(a('addons', '')) },
    beforeYouGo: { items: [
      'Gather your belongings — a quick sweep of rooms, drawers, and closets.',
      'Return the thermostat to its arrival setting and close the windows.',
      a('checkoutKey', 'Follow the key/access return note in your confirmation message.'),
      'Start the dishwasher if you\'ve used dishes.',
      'Lights off, doors locked — and travel safe.',
    ] },
    review: { body: 'If we earned it, a review means the world — it supports our team and helps future guests book with confidence. Thank you for staying with us.' },
    thankyou: { line: 'IT WAS AN HONOR TO HOST YOU — COME BACK SOON' },
  }
}

function splitList(s: string): { name: string; note?: string }[] {
  return str(s).split(/[,\n]/).map(x => x.trim()).filter(Boolean).slice(0, 12).map(name => ({ name, note: '', address: '', phone: '' }))
}

function parseJson(raw: string): any | null {
  if (!raw) return null
  const tryParse = (s: string) => { try { return JSON.parse(s) } catch { return null } }
  let o = tryParse(raw)
  if (!o) o = tryParse(raw.replace(/```(?:json)?/gi, '').trim())
  if (!o) { const a = raw.search(/[[{]/); const b = Math.max(raw.lastIndexOf('}'), raw.lastIndexOf(']')); if (a !== -1 && b > a) o = tryParse(raw.slice(a, b + 1)) }
  return o && typeof o === 'object' ? o : null
}
