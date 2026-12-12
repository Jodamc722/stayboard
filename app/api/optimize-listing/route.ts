// AI listing optimizer -> Guesty master content. Generates an optimized title + all six Guesty
// publicDescription sections, grounded ONLY in the listing's verified data, its real address/area,
// its current content, its guest-review signal, its booking settings, and — since 2026-08-21 — the
// LABELLED photo index the analyst in /api/optimize-photos already built. MASTER content syncs to
// every channel; written to Airbnb's stricter, highest-converting standard. Generate-only; push via
// /api/listing-content.
//
// TWO CHANGES ON 2026-08-21
// 1. PHOTOS. This route used to send `rawPics.slice(0, 8)` — the first eight photos in stored order,
//    as bare image URLs with no captions and no room labels — and then ask the model to work out
//    for itself which of them were stock. Meanwhile /api/optimize-photos had ALREADY decided, per
//    photo, what room it is, whether it is real or stock, and what it shows, and thrown all of it
//    away. It now reads raw._photoIndex and sends a labelled, property-only, one-per-room selection
//    plus the coverage note. That is where the extra colour in the copy comes from.
// 2. PROMPTS. The per-section writing rules were a hardcoded SECTION_DEFS array. They now come from
//    app_settings 'listing_ai' (lib/listing-ai), editable at /users -> App settings. The defaults
//    are the same text, so an unset key behaves exactly as before. The HONESTY BLOCK below is NOT
//    editable and is assembled here on every call.
import { sisterUnits, buildingStyle } from '@/lib/listing-strategy'
import { NextRequest, NextResponse } from 'next/server'
import { fitToCap, factIssues } from '@/lib/listing-fit'
import { lintField } from '@/lib/channel-lint'
import { buildingFactsFor, factsPrompt } from '@/lib/building-facts'
import { areaFactsFor, areaPrompt, listingLatLng } from '@/lib/local-area'
import { ratingToStars } from '@/lib/optimize-score'
import { HONESTY, PHOTO_RULES_LABELLED, PHOTO_RULES_RAW } from '@/lib/listing-rules'
import { createClient } from '@/lib/supabase-server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { requireLevel } from '@/lib/access'
import { loadListingAiWithPreview } from '@/lib/listing-ai-server'
import { parseJson, salvageKeys } from '@/lib/json-repair'
import { SECTION_KEYS, TITLE_MAX, sectionRules, type SectionKey, type ListingAi, bannedRule, examplesRule } from '@/lib/listing-ai'
import { modelFor } from '@/lib/ai-models'
import { aiFetch } from '@/lib/ai-usage'

export const dynamic = 'force-dynamic'
// Was 45. Opus with ~10 vision images does comparable work to the photo analyst, which needs 120
// with a 110s abort (a verified run took 57.9s). At 45 a slow full run 504s with no message.
// 300 (2026-10-30): a well-photographed unit plus an 8000-token answer ran past 120 s and Vercel
// returned its HTML timeout page, which the panel showed as "Unexpected token '<'".
/** New-generation models think before answering; cap it so the answer is not starved. Older ones ignore it. */
const effortFor = (model: string, effort: 'low' | 'medium' | 'high') =>
  /(sonnet|opus|haiku)-5|fable|mythos/.test(model) ? { output_config: { effort } } : {}

export const maxDuration = 300

/**
 * The bed layout room by room, as Guesty holds it (raw.listingRooms). The writer was working bed
 * sizes out from photos and the old copy; the channels and AI search match on exactly these words.
 */
function bedLayout(rooms: any): string[] | null {
  if (!Array.isArray(rooms) || !rooms.length) return null
  const word = (t: string) => String(t || '').toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ').trim().replace(/^single( bed)?$/, 'twin bed').replace(/^double( bed)?$/, 'full (double) bed')
  const out: string[] = []
  rooms.slice(0, 12).forEach((r: any, i: number) => {
    const beds = (Array.isArray(r?.beds) ? r.beds : []).filter((b: any) => b && b.type && Number(b.quantity ?? 1) > 0)
      .map((b: any) => `${Math.round(Number(b.quantity ?? 1))} ${word(b.type)}`)
    if (!beds.length) return
    const n = Number(r?.roomNumber)
    out.push(`${n === 0 ? 'Shared space' : 'Bedroom ' + (Number.isFinite(n) && n > 0 ? n : i + 1)}: ${beds.join(', ')}`)
  })
  return out.length ? out : null
}

function str(v: any): string { return typeof v === 'string' ? v : '' }

/* ------------------------------------------------------------------ *
 * NOT EDITABLE. The safety floor under every prompt in this route.
 * ------------------------------------------------------------------ */



// Cancellation policy: read across the fields Guesty / channels use.
function integrationField(raw: any, key: string): any {
  const ints = Array.isArray(raw?.integrations) ? raw.integrations : []
  for (const name of ['airbnb2', 'airbnb']) for (const it of ints) { const c = it?.[name]; if (c && c[key] != null) return c[key] }
  for (const it of ints) for (const ck of Object.keys(it || {})) { const c = (it as any)[ck]; if (c && typeof c === 'object' && c[key] != null) return c[key] }
  return null
}

function cancellationPolicy(raw: any): string | null {
  const candidates = [
    integrationField(raw, 'cancellationPolicy'),
    raw?.terms?.cancellation, raw?.prices?.guestyCancellationPolicy, raw?.cancellationPolicy,
    raw?.airbnb?.cancellationPolicy, raw?.bookingcom?.cancellationPolicy, raw?.cancellation,
  ].map(str).filter(Boolean)
  const v = candidates[0]
  return v ? v.replace(/_/g, ' ') : null
}

/* ------------------------------------------------------------------ *
 * Photo selection for the copywriter.
 *
 * With a photo index: property photos only, ONE PER ROOM first (so ten
 * photos cover ten different spaces instead of ten shots of the same
 * living room), then the best of the rest, each labelled with its room
 * and caption. Without one: the old unlabelled first-N behaviour, so a
 * listing whose photos have never been analysed still works.
 * ------------------------------------------------------------------ */
type CopyPhoto = { url: string; label: string | null }

function pickPhotosForCopy(raw: any, listing: any, cfg: ListingAi): { photos: CopyPhoto[]; labelled: boolean; rooms: string[] } {
  const rawPics: any[] = Array.isArray(raw.pictures) ? raw.pictures
    : (Array.isArray(listing?.pictures) ? listing.pictures : [])
  const pics = rawPics
    .map((pic: any, i: number) => {
      const p = typeof pic === 'string' ? (() => { try { return JSON.parse(pic) } catch { return null } })() : pic
      if (!p) return null
      const url = str(p?.original || p?.large || p?.regular || p?.url || p?.thumbnail)
      if (!/^https?:\/\//.test(url)) return null
      return { _id: str(p?._id) || `idx-${i}`, url }
    })
    .filter(Boolean) as { _id: string; url: string }[]

  const index = (raw._photoIndex && typeof raw._photoIndex === 'object') ? raw._photoIndex : null
  const limit = cfg.photos.photosToCopywriter

  if (index && Object.keys(index).length) {
    const rows = pics.map(p => ({ p, m: index[p._id] })).filter(x => x.m && typeof x.m === 'object')
    const property = rows.filter(x => x.m.kind !== 'stock')
    if (property.length) {
      const seen = new Set<string>()
      const firstPerRoom: typeof property = []
      const extras: typeof property = []
      for (const x of property) {
        const room = str(x.m.room) || str(x.m.category) || 'other'
        if (seen.has(room)) extras.push(x)
        else { seen.add(room); firstPerRoom.push(x) }
      }
      const chosen = [...firstPerRoom, ...extras].slice(0, limit)
      return {
        photos: chosen.map((x, i) => {
          const room = (str(x.m.room) || str(x.m.category) || 'space').replace(/-/g, ' ')
          const cap = str(x.m.caption)
          return { url: x.p.url, label: `Photo ${i + 1} — ${room}${cap ? ` — ${cap}` : ''}` }
        }),
        labelled: true,
        rooms: Array.from(seen).map(r => r.replace(/-/g, ' ')),
      }
    }
  }
  return { photos: pics.slice(0, 8).map(p => ({ url: p.url, label: null })), labelled: false, rooms: [] }
}

// A 1024px rendition for the copywriter (2026-09-18), the same Cloudinary transform the Hero Studio
// focus call uses. The `original` was being sent at full size, which the API downsizes to ~1.15MP
// and bills at ~1,600 tokens a photo; 1024 wide is ~1,050 and reads a room just as well. Ten
// photos on Opus is the single biggest input in this route.
function copyUrl(u: string): string {
  if (u.includes('/image/upload/') && !/\/image\/upload\/[a-z]_/.test(u)) return u.replace('/image/upload/', '/image/upload/w_1024,q_auto/')
  return u
}
function photoBlocksFor(sel: { photos: CopyPhoto[] }): any[] {
  const out: any[] = []
  for (const p of sel.photos) {
    if (p.label) out.push({ type: 'text', text: `${p.label}:` })
    out.push({ type: 'image', source: { type: 'url', url: copyUrl(p.url) } })
  }
  return out
}

export async function POST(req: NextRequest) {
  // Generates listing copy with the Anthropic API (real spend) and feeds the write-back flow —
  // gated to optimizer edit access, not just "signed in" (2026-08-10).
  const gate = await requireLevel('optimize', 'edit')
  if (!gate.ok) return gate.res
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return NextResponse.json({ error: 'AI not configured - add ANTHROPIC_API_KEY in Vercel env.' }, { status: 503 })

  const body = await req.json().catch(() => ({} as any))
  const listingId = body?.listingId
  if (!listingId) return NextResponse.json({ error: 'listingId required' }, { status: 400 })

  // promptPreview = the settings playground testing UNSAVED prompt text. Otherwise the saved
  // config, otherwise the Stay defaults (which are the old hardcoded text verbatim).
  const cfg = await loadListingAiWithPreview(body?.promptPreview)
  const SECTION_DEFS = SECTION_KEYS.filter(k => k !== 'title').map(k => ({ key: k, label: cfg.sections[k].label }))

  const sb = supabaseAdmin()
  const [{ data: listing, error }, { data: reviewRows }] = await Promise.all([
    sb.from('guesty_listings')
      .select('id, title, nickname, building, unit, room_type, tags, address_full, address_city, address_state, bedrooms, bathrooms, max_occupancy, amenities, status, pictures, raw')
      .eq('id', listingId).single(),
    sb.from('guesty_reviews').select('rating, content').eq('listing_id', listingId).is('removed_at', null).eq('excluded_from_score', false).order('created_at', { ascending: false }).limit(40),
  ])
  if (error || !listing) return NextResponse.json({ error: 'listing not found' }, { status: 404 })

  const raw: any = (listing as any).raw || {}
  const pub: any = raw.publicDescription || raw.publicDescriptions || {}
  const get = (k: string) => str(pub?.[k])

  const current = {
    title: listing.title || raw.title || listing.nickname || '',
    summary: get('summary'), space: get('space'), access: get('access'),
    neighborhood: get('neighborhood'), transit: get('transit'), notes: get('notes'),
  }

  // Current-only mode: return the listing's EXISTING content (no AI) so the UI can show each section
  // as an editable field immediately, without running optimization.
  if (body?.currentOnly === true) {
    return NextResponse.json({
      listingId, titleMax: cfg.sections.title.hardCap || TITLE_MAX,
      sections: SECTION_DEFS,
      current, proposed: current, rationale: '', warnings: [],
    })
  }

  // Real location (used to identify the area + name real nearby places — NOT to print verbatim).
  const addr = raw?.address || {}
  const location = {
    streetAddress: listing.address_full || str(addr.full) || null,
    city: listing.address_city || str(addr.city) || null,
    state: listing.address_state || str(addr.state) || null,
    neighborhood: str(addr.neighborhood) || null,
    lat: addr.lat ?? null, lng: addr.lng ?? null,
  }

  // Booking settings — also the inputs behind the property page's Optimize Score.
  const terms = raw.terms || {}
  const ibCategory = integrationField(raw, 'instantBookingAllowedCategory')
  const instantRaw = raw?.instantBookable ?? raw?.instantBook ?? (typeof ibCategory === 'string' && ibCategory && ibCategory.toLowerCase() !== 'off' ? true : (ibCategory != null ? ibCategory : null))
  const settings = {
    cancellationPolicy: cancellationPolicy(raw),
    instantBook: instantRaw === true || instantRaw === 'true' ? true : (instantRaw == null ? null : false),
    minNights: terms.minNights ?? raw?.defaultListingMinNights ?? null,
    maxNights: terms.maxNights ?? null,
    checkInTime: raw?.defaultCheckInTime ?? null,
    checkOutTime: raw?.defaultCheckOutTime ?? null,
  }

  // Guest-review signal: what guests genuinely praise (lean in) + average rating.
  const reviews = Array.isArray(reviewRows) ? reviewRows : []
  // Stars, whatever the channel's scale (audit 2026-10-05): a Booking.com 9.2 or an Expedia 10 was
  // being averaged with Airbnb 5s, which is how a 4.8 unit read as 6.1 to the copywriter.
  const rated = reviews.map(r => ratingToStars(r.rating)).filter((n): n is number => n != null && Number.isFinite(n))
  const avgRating = rated.length ? Math.round((rated.reduce((a, b) => a + b, 0) / rated.length) * 10) / 10 : null
  const praise = reviews
    .filter(r => ((ratingToStars(r.rating) ?? 5) >= 4) && str(r.content).trim().length > 12)
    .map(r => str(r.content).replace(/\s+/g, ' ').trim().slice(0, 220)).slice(0, 8)
  const reviewSignal = { count: reviews.length, avgRating, guestPraiseSamples: praise }

  // THE FACTS WE ALREADY HAD (see lib/building-facts). Without this the honesty rules leave the
  // model nothing specific to say about the neighbourhood, and it falls back to "moments from
  // world-class dining" on every unit in the portfolio.
  const bFacts = await buildingFactsFor({
    building: (listing as any).building, nickname: (listing as any).nickname, title: (listing as any).title,
  }).catch(() => null)
  // THE MEASURED AREA (2026-10-05, lib/local-area): walk and drive times from this unit's coordinates
  // to the places guests book South Florida for, with the staff layer. This is what lets the
  // Neighborhood and Getting-around sections name real places and real minutes honestly — for every
  // unit, not only the 13 buildings with a hand-written pack.
  const pt = listingLatLng(listing)
  const area = pt ? await areaFactsFor(pt.lat, pt.lng).catch(() => null) : null
  // THE STAFF BEACH LINE WINS (Jon, 2026-12-12: "Eden is not a seven minute walk to Fort Lauderdale
  // beach. It's like a 1 to 2 minute walk."). The measured list times the beach to one map point for the
  // whole beach, which can sit blocks from the nearest sand; when staff have written how far the beach
  // really is, the measured beach lines are left out so the copy cannot quote the longer time.
  const areaForCopy = area && bFacts?.beach ? { ...area, items: area.items.filter(i => i.kind !== 'beach') } : area
  const areaBlock = areaPrompt(areaForCopy)
  const factsBlock = [factsPrompt(bFacts), areaBlock].filter(Boolean).join('\n\n')

  const [sisters, bStyle] = await Promise.all([sisterUnits(supabaseAdmin(), listing), buildingStyle(supabaseAdmin(), listing)])
  const facts = {
    currentTitle: current.title || null,
    nickname: listing.nickname || null,
    building: listing.building || null,
    unit: listing.unit || null,
    roomType: listing.room_type || null,
    bedrooms: listing.bedrooms ?? null,
    bathrooms: listing.bathrooms ?? null,
    sleeps: listing.max_occupancy ?? null,
    // The Guesty "Garage" tick is often wrong (Boynton, 2026-10-30: "does not have garage so stop
    // saying that"). It reaches the model only when the verified building facts say garage too.
    amenities: Array.isArray(listing.amenities)
      ? listing.amenities.filter((a: any) => !/^garage$/i.test(String(a || '').trim()) || /garage/i.test(String(bFacts?.parking || '')) && !/no garage/i.test(String(bFacts?.parking || ''))).slice(0, 80)
      : (listing.amenities ?? null),
    tags: Array.isArray(listing.tags) ? listing.tags.slice(0, 30) : (listing.tags ?? null),
    beds: bedLayout(raw?.listingRooms),
    // Units in this building that match on bedrooms, baths and sleeps, with their titles, so the
    // writer keeps one pattern across the building and still makes this one different.
    sisterUnits: sisters.count ? { count: sisters.count, theirTitles: sisters.titles } : null,
    // The building's house style: how its other units are titled, and the latest optimized unit's copy.
    buildingStyle: bStyle,
    location, bookingSettings: settings,
    minAge21: /arya|amrit|district\s*225/i.test(str(listing.building)),
  }

  // ── Photos for VISION ────────────────────────────────────────────────────────────────────────
  const sel = pickPhotosForCopy(raw, listing, cfg)
  const photoBlocks = photoBlocksFor(sel)
  const photoRules = sel.labelled ? PHOTO_RULES_LABELLED : PHOTO_RULES_RAW
  const coverageNote = str(raw?._photoScore?.coverageNote)
  // 2026-09-08: the photo analyst aggregates the features the photos PROVE (pool, bay view, king
  // bed…). The title should promise those and nothing the photos cannot back up.
  const photoHooks: string[] = Array.isArray(raw?._photoScore?.hooks) ? raw._photoScore.hooks.map((h: any) => str(h).replace(/-/g, ' ')).filter(Boolean).slice(0, 5) : []
  const photoBrief = sel.labelled
    ? `PHOTO INDEX: ${sel.photos.length} real photos of this home are attached, covering: ${sel.rooms.join(', ')}.${coverageNote ? ` Coverage note from the photo review: "${coverageNote}".` : ''}${photoHooks.length ? ` The photos PROVE these features (strongest first): ${photoHooks.join(', ')} — lead the TITLE with the strongest of them.` : ''}`
    : (photoHooks.length ? `The photos prove these features (strongest first): ${photoHooks.join(', ')} — lead the TITLE with the strongest of them.` : '')

  // The house-style exemplar for 'space'. Pinned to one listing if set, otherwise matched by
  // building name (default "17 west", the in-house gold standard).
  let spaceExemplar = ''
  try {
    if (cfg.exemplarListingId) {
      const { data: ex } = await sb.from('guesty_listings').select('raw').eq('id', cfg.exemplarListingId).maybeSingle()
      spaceExemplar = str((ex as any)?.raw?.publicDescription?.space).slice(0, 1400)
    }
    if (!spaceExemplar && cfg.exemplarMatch.trim()) {
      const m = cfg.exemplarMatch.trim().replace(/[%_]/g, '')
      const { data: ex } = await sb.from('guesty_listings').select('building, raw')
        .or(`building.ilike.%${m}%,building.ilike.%${m.replace(/\s+/g, '')}%`).limit(20)
      const cands = (ex ?? []).map((rr: any) => str(rr?.raw?.publicDescription?.space)).filter(Boolean).sort((a: string, b: string) => b.length - a.length)
      if (cands[0]) spaceExemplar = cands[0].slice(0, 1400)
    }
  } catch { /* exemplar is best-effort */ }

  const guideFor = (k: SectionKey) => {
    const c = cfg.sections[k]
    const rules = sectionRules(c)
    return `${c.guide}${rules ? ` ${rules}` : ''}`
  }

  // ── Single-section mode ──────────────────────────────────────────────────────
  // When the UI asks to regenerate ONE field (optionally with a custom instruction),
  // rewrite just that field and return { section, text, rationale, warnings }.
  const singleSection: string | null = typeof body?.section === 'string' && body.section ? body.section : null
  const instruction = str(body?.instruction).trim().slice(0, 600)
  const currentDraft = str(body?.currentText)
  if (singleSection) {
    if (!(SECTION_KEYS as string[]).includes(singleSection)) return NextResponse.json({ error: 'unknown section' }, { status: 400 })
    const sk = singleSection as SectionKey
    const isTitle = sk === 'title'
    const guide = isTitle ? `Title: ${guideFor('title')}` : `${cfg.sections[sk].label}: ${guideFor(sk)}`
    // ── THE HOUSE VOICE BELONGS ON BOTH PATHS ────────────────────────────────────────────────
    // This prompt used to open with a hardcoded paragraph and substitute a one-line "HOUSE STYLE:"
    // for cfg.voice, so everything the operator wrote in the voice box was silently dropped here.
    // That matters more than it sounds: this is the path behind every per-section Regenerate AND
    // behind the "Test on a unit" playground in settings — which always sends a section. So every
    // voice experiment anyone has ever run was judged on a prompt that ignored the voice they were
    // editing. Tuning the voice appeared to do nothing, because on the path being tested it did.
    // TWO SYSTEM BLOCKS (2026-09-18): the house voice, honesty floor, photo rules and banned list
    // are the same bytes for every field of every listing, so they carry a cache breakpoint — a
    // person regenerating three fields in a row on Opus reads them at a tenth of list price. The
    // field-specific tail rides after it, uncached. Same text the model always saw, in two pieces.
    const SYS_STATIC = `${cfg.voice}

You are rewriting ONE field of the Guesty MASTER listing content, which syncs to Airbnb, Vrbo, Expedia and Booking.com.

${HONESTY}

${photoRules}
${bannedRule(cfg) ? '\n' + bannedRule(cfg) + '\n' : ''}`
    const SYS_FIELD = `You are writing ONLY this field:
${guide}${examplesRule(cfg.sections[sk])}
${instruction ? `\nTHE USER WANTS THIS SPECIFIC CHANGE (apply it, within the honesty rules above): "${instruction}"` : ''}

OUTPUT: STRICT minified JSON only, nothing else, exactly: {"text":"...","rationale":"..."}
- "text" = the new field content as a single non-empty string (for the title, obey the character limit).
- "rationale" = one short sentence on why it is stronger.`
    const SYS = [
      { type: 'text', text: SYS_STATIC, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: SYS_FIELD },
    ]
    // The building facts used to appear twice in this message (once here, once above VERIFIED
    // FACTS); the second copy is the one that stays.
    const USR = `Field to rewrite: "${sk}".
${sk === 'space' && spaceExemplar ? `\nHOUSE VOICE EXEMPLAR (match its warmth and voice only — the FORMAT is the section guide: pitch paragraphs, then Highlights; do NOT copy its facts or its room-by-room layout):\n"""${spaceExemplar}"""\n` : ''}
${photoBrief}

${factsBlock ? factsBlock + '\n\n' : ''}VERIFIED FACTS (use ONLY these; never invent beyond them):
${JSON.stringify(facts)}

GUEST REVIEW SIGNAL - you MAY share what guests genuinely PRAISE, in your own words (e.g. "guests love the natural light and the walkable location"). NEVER state a star rating, a numeric score, or "X-star"; never quote a review verbatim:
${JSON.stringify(reviewSignal)}

CURRENT TEXT for this field (improve on it):
${JSON.stringify(currentDraft || (current as any)[sk] || '')}`
    try {
      const r = await aiFetch('listing-copy', {
        method: 'POST',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: await modelFor('listing-copy'), max_tokens: 6000, ...effortFor(await modelFor('listing-copy'), 'low'), system: SYS, messages: [{ role: 'user', content: [{ type: 'text', text: USR }, ...photoBlocks] }] }),
      })
      const d: any = await r.json()
      if (!r.ok) return NextResponse.json({ error: `Anthropic ${r.status}: ${(d?.error?.message || JSON.stringify(d)).slice(0, 200)}` }, { status: 502 })
      const text = Array.isArray(d?.content) ? d.content.map((c: any) => c?.text || '').join('').trim() : ''
      const parsed = parseJson(text) || salvageKeys(text, ['text', 'rationale'])
      if (!parsed || typeof parsed.text !== 'string' || !parsed.text.trim()) {
        return NextResponse.json({
          error: d?.stop_reason === 'max_tokens'
            ? 'The model ran out of room on this section — try it again.'
            : 'Model returned an unparseable response.',
          truncated: d?.stop_reason === 'max_tokens',
        }, { status: 502 })
      }
      // Fitted to the field's limit before anyone sees it, and checked against the unit's own numbers.
      const capOf = sk === 'title' ? (cfg.sections.title.hardCap || TITLE_MAX) : cfg.sections[sk].hardCap
      const fit = fitToCap(String(parsed.text).trim(), capOf, sk === 'title' ? 'title' : 'prose')
      const value = fit.text
      const factsWrong = factIssues(value, { bedrooms: facts.bedrooms, bathrooms: facts.bathrooms, sleeps: facts.sleeps, roomType: [facts.roomType, facts.nickname].filter(Boolean).join(' ') })
      const warnings = [...(fit.cut ? [`Shortened to ${value.length} characters to fit the ${capOf}-character limit.`] : []), ...factsWrong, ...warnFor(sk, value, cfg, location.streetAddress)]
      return NextResponse.json({ listingId, section: sk, text: value, titleMax: cfg.sections.title.hardCap || TITLE_MAX, rationale: String(parsed.rationale || '').trim(), warnings, factIssues: factsWrong, photosUsed: sel.photos.length, photosLabelled: sel.labelled })
    } catch (e: any) {
      return NextResponse.json({ error: e?.message || String(e) }, { status: 500 })
    }
  }

  // ── Full run ─────────────────────────────────────────────────────────────────
  const activeSections = SECTION_KEYS.filter(k => k !== 'title' && cfg.sections[k].enabled)
  const sectionSpec = activeSections
    .map(k => `- "${k}" (${cfg.sections[k].label}): ${guideFor(k)}${examplesRule(cfg.sections[k])}`).join('\n')
  const outShape = ['title', ...activeSections].map(k => `"${k}":"..."`).join(',')

  const SYSTEM = `${cfg.voice}

${HONESTY}

${photoRules}

${bannedRule(cfg) ? bannedRule(cfg) + '\n' : ''}
TITLE RULES
- ${guideFor('title')}${examplesRule(cfg.sections.title)}

SECTION RULES (Guesty publicDescription fields)
${sectionSpec}

OUTPUT FORMAT
Return STRICT, minified JSON and nothing else (no markdown, no code fences, no commentary). Exactly this shape:
{${outShape},"rationale":"..."}
- Every section is a non-empty string. "rationale": 1-2 sentences on why this wins on visibility + honest expectation-setting.`

  const USER = `Rewrite the master content for this listing.
${instruction ? `\nMUST-INCLUDE FROM JON (work this in naturally, within the honesty rules - never invent facts to satisfy it): "${instruction}"\n` : ''}${spaceExemplar ? `\nHOUSE VOICE EXEMPLAR for the 'space' field - match its warmth and VOICE only. The FORMAT is the section guide (a sales pitch in short paragraphs, then a short Highlights list) — do NOT copy its room-by-room layout or its specific facts:\n"""${spaceExemplar}"""\n` : ''}
${photoBrief}

${factsBlock ? factsBlock + '\n\n' : ''}VERIFIED FACTS (use ONLY these; never invent beyond them):
${JSON.stringify(facts)}

GUEST REVIEW SIGNAL - you MAY share what guests genuinely PRAISE, in your own words (e.g. "guests love the natural light and the walkable location"). NEVER state a star rating, a numeric score, or "X-star"; never quote a review verbatim:
${JSON.stringify(reviewSignal)}

CURRENT GUESTY CONTENT (improve on this; it may be thin or empty):
${JSON.stringify(current)}`

  const ac = new AbortController()
  const acTimer = setTimeout(() => ac.abort(), 270_000)
  try {
    const r = await aiFetch('listing-copy', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      signal: ac.signal,
      // The whole system prompt is listing-independent (voice, rules, section spec), so it is one
      // cached block: a run over several units in a sitting pays list price for it once.
      // 8000, not 3200 (2026-10-19). Six sections plus a title on a well-photographed unit ran past the
      // old cap and the reply was cut mid-sentence, which is what "unparseable" actually meant.
      // Output tokens bill for what is used, so a cap nobody reaches costs nothing.
      // 16000 + effort medium (2026-10-30). On Sonnet 5 the model thinks first, and that thinking
      // spent the whole 8000 — every run came back "ran out of room" with no text at all. Effort caps
      // the thinking; the larger ceiling leaves the six sections room whatever the model.
      body: JSON.stringify({ model: await modelFor('listing-copy'), max_tokens: 16000, ...effortFor(await modelFor('listing-copy'), 'medium'), system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }], messages: [{ role: 'user', content: [{ type: 'text', text: USER }, ...photoBlocks] }] }),
    })
    const d: any = await r.json()
    if (!r.ok) return NextResponse.json({ error: `Anthropic ${r.status}: ${(d?.error?.message || JSON.stringify(d)).slice(0, 200)}` }, { status: 502 })

    const text = Array.isArray(d?.content) ? d.content.map((c: any) => c?.text || '').join('').trim() : ''
    const cut = d?.stop_reason === 'max_tokens'
    let parsed = parseJson(text)
    // Even a reply that cannot be made into valid JSON usually contains finished sections. Five
    // good ones you can approve beat an error message, and the per-section Regenerate button
    // already covers the one that was cut.
    if (!parsed) {
      const salvaged = salvageKeys(text, ['title', ...SECTION_KEYS.filter(k => k !== 'title')])
      if (Object.keys(salvaged).length) parsed = salvaged
    }
    if (!parsed) {
      return NextResponse.json({
        error: cut
          ? 'The model ran out of room before it finished — nothing usable came back. Try again, or generate the long sections one at a time.'
          : 'Model returned an unparseable response.',
        truncated: cut, raw: text.slice(0, 400), blocks: Array.isArray(d?.content) ? d.content.map((c: any) => c?.type) : [], usage: d?.usage || null, model: d?.model || null,
      }, { status: 502 })
    }

    // A disabled section is left exactly as it is today rather than blanked.
    const proposed: Record<string, string> = { title: String(parsed.title || '').trim() }
    for (const k of SECTION_KEYS) {
      if (k === 'title') continue
      proposed[k] = cfg.sections[k].enabled ? String(parsed[k] || '').trim() : (current as any)[k]
    }

    // Every capped field fitted to its limit (the summary's 500 above all), and every field checked
    // against the unit's bedrooms, bathrooms and guest count before anyone can push it.
    const warnings: string[] = []
    const factsWrong: string[] = []
    for (const k of SECTION_KEYS) {
      const cap = k === 'title' ? (cfg.sections.title.hardCap || TITLE_MAX) : cfg.sections[k].hardCap
      const fit = fitToCap(proposed[k] || '', cap, k === 'title' ? 'title' : 'prose')
      if (fit.cut) { proposed[k] = fit.text; warnings.push(`${k === 'title' ? 'Title' : 'The ' + cfg.sections[k].label.toLowerCase() + ' section'} was shortened to ${fit.text.length} characters to fit the ${cap}-character limit.`) }
      factsWrong.push(...factIssues(proposed[k] || '', { bedrooms: facts.bedrooms, bathrooms: facts.bathrooms, sleeps: facts.sleeps, roomType: [facts.roomType, facts.nickname].filter(Boolean).join(' ') }, k === 'title' ? 'The title' : 'The ' + cfg.sections[k].label.toLowerCase() + ' section'))
    }
    warnings.push(...factsWrong)
    for (const k of SECTION_KEYS) warnings.push(...warnFor(k, proposed[k] || '', cfg, location.streetAddress))

    return NextResponse.json({
      listingId,
      titleMax: cfg.sections.title.hardCap || TITLE_MAX,
      sections: SECTION_DEFS,
      current, proposed, reviewSignal,
      bookingSettings: settings,
      location: { city: location.city, state: location.state, neighborhood: location.neighborhood },
      rationale: String(parsed.rationale || '').trim(),
      warnings, factIssues: factsWrong,
      // Shown in the UI so it is obvious WHY the copy improved — and obvious when it can't.
      photosUsed: sel.photos.length,
      photosLabelled: sel.labelled,
      photoCoverage: coverageNote || null,
    })
  } catch (e: any) {
    if (e?.name === 'AbortError') return NextResponse.json({ error: 'The optimizer timed out writing this listing. Try again — if it keeps happening, regenerate one section at a time.' }, { status: 504 })
    return NextResponse.json({ error: e?.message || String(e) }, { status: 500 })
  } finally { clearTimeout(acTimer) }
}

// Per-field guardrails, applied identically to a full run and a single rewrite.
// A RULE THE PROMPT ASKS FOR AND NOTHING CHECKS IS A RULE THE MODEL LEARNS IT CAN IGNORE.
// The banned list is stated in both system prompts; this is what makes it real. Matched on word
// boundaries so "Oasis" the building never trips the ban on "oasis" the cliché is not the goal —
// case matters there, so the check is deliberately case-SENSITIVE for single capitalised words and
// case-insensitive for multi-word phrases, which is the shape clichés actually take.
function bannedHits(value: string, list: string): string[] {
  const phrases = String(list || '').split(',').map(x => x.trim()).filter(Boolean)
  const hits: string[] = []
  for (const p of phrases) {
    const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const multi = /\s/.test(p)
    const re = new RegExp('\\b' + esc + '\\b', multi ? 'i' : '')
    if (re.test(value)) hits.push(p)
  }
  return hits
}

function warnFor(k: SectionKey, value: string, cfg: ListingAi, streetAddress: string | null): string[] {
  const out: string[] = []
  if (!value) return out
  // THE CHANNEL LINT (lib/channel-lint, 2026-11-02) — the rules Guesty, Airbnb and Vrbo actually enforce,
  // the same ones the push routes block on. Older checks below stay for what they add (banned phrases, address).
  for (const h of lintField(k as any, value)) out.push(h.message)
  const c = cfg.sections[k]
  const banned = bannedHits(value, cfg.bannedPhrases)
  if (banned.length) {
    out.push(`${k === 'title' ? 'Title' : 'The ' + c.label.toLowerCase() + ' section'} uses ${banned.map(b => `"${b}"`).join(', ')} - on the never-write list.`)
  }
  const label = k === 'title' ? 'Title' : `The ${c.label.toLowerCase()} section`
  if (k === 'title') {
    const cap = c.hardCap || TITLE_MAX
    if (value.length > cap) out.push(`Title is ${value.length} chars - over the ${cap}-char limit. Trim before pushing.`)
    return out
  }
  if (c.hardCap && value.length > c.hardCap) out.push(`${label} is ${value.length} chars - over the ${c.hardCap}-char limit. Trim before pushing.`)
  const streetNum = streetAddress ? String(streetAddress).match(/\d{2,}/)?.[0] : null
  if (streetNum && value.includes(streetNum)) out.push(`${label} may contain the street address - remove it before pushing.`)
  return out
}



