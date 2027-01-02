// Photo ENHANCE + MIRROR. POST { listingId, photoIds?, preset?, presets?, mirrorOnly? }
// For each listing photo: (1) MIRRORS the untouched original into Supabase Storage (our own copy,
// independent of Guesty/OTA CDNs), (2) creates an ENHANCED version using a NAMED PRESET.
// Generate-only: returns { photos: [{ _id, enhancedUrl, mirroredUrl, preset, ... }] } — nothing
// touches Guesty here. The human approves in the UI; /api/photo-order swaps the URLs on push.
// Mirror bookkeeping lives in guesty_listings.raw._photoMirror = { [photoId]: { orig, enhanced, at } }.
//
// WHAT "ENHANCE" MEANS (2026-08-21). It is a photographic CORRECTION, never a repaint: exposure,
// contrast, colour balance and sharpness only. No generative fill, no sky replacement, no
// straightening a room that is not straight. Until this date one fixed recipe ran on every photo
// (brightness 1.04, saturation 1.08, linear 1.06/-6, sharpen 0.9) — good numbers, but invisible,
// unnamed, and identical for a dark bathroom and a sunlit balcony. Now:
//   • the recipe is a named preset, editable at /users -> App settings, and
//   • lib/listing-ai clamps every preset to hard caps (brightness 1.15 / saturation 1.20 /
//     contrast 1.15 / sharpen 1.5) that no amount of editing can exceed, and
//   • the analyst in /api/optimize-photos picks the preset PER PHOTO and stores it on
//     raw._photoIndex[id].enhance, so a dim bathroom gets Bright and a good shot gets None.
// The preset "classic" is the exact pre-2026-08-21 recipe, so an untouched install behaves the same.
//
// 2026-11-09 (Jon: "improve the enhance photo mode"):
//   • STRENGTH — { strength: 0.4–1.4 } scales how far a look moves the photo from the original
//     (Subtle 0.6 · Standard 1 · Stronger 1.3 in the UI). Still clamped by the same hard caps.
//   • AUTO now really corrects exposure. sharp runs its level stretch AFTER the brightness multiply
//     whatever order they are called in, so the old "brighten toward mid-grey" was stretched straight
//     back out. Auto now measures the photo's own histogram and applies a TONE CURVE after the
//     stretch: a mid-tone lift toward a natural median, and a gentle shadow lift only when the
//     shadows measure heavy. One curve on all three channels — no local contrast, no halo, no "HDR".
//   • WHAT COMES OUT (unchanged, stated once): long edge 2048 px at most (never enlarged, aspect
//     ratio kept), sRGB with the profile embedded, JPEG quality 88 — above the 1920 px / sRGB the
//     booking sites ask for. The untouched original is mirrored to Stay storage first, every time.
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { requireLevel } from '@/lib/access'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { loadListingAi } from '@/lib/listing-ai-server'
import { presetByKey, NONE_PRESET, clampPreset, type EnhancePreset } from '@/lib/listing-ai'
import sharp, { type Metadata, type Sharp } from 'sharp'
import { autoEnhance, clamp } from '@/lib/photo-auto'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const BUCKET = 'listing-photos'
const CONCURRENCY = 4
const MAX_PER_CALL = 40 // matches the analyst's photo cap; the UI can page if a listing has more

function str(v: any): string { return typeof v === 'string' ? v : '' }

async function ensureBucket(sb: ReturnType<typeof supabaseAdmin>) {
  const { data } = await sb.storage.getBucket(BUCKET)
  if (data) return
  // public: photo URLs must be fetchable by Guesty + OTAs
  const { error } = await sb.storage.createBucket(BUCKET, { public: true })
  if (error && !/already exists/i.test(error.message || '')) throw new Error(`storage bucket: ${error.message}`)
}

// Turn a preset into a sharp pipeline. Everything here is a correction with a dial — nothing
// invents pixels. Contrast uses sharp's linear(a, b) with the offset derived from the multiplier
// so mid-tones hold (this reproduces the old 1.06 / -6 exactly). Warmth is a mild white-balance
// shift: red up, blue down by the same fraction, which is why it never tints toward monochrome.
function applyPreset(pipe: Sharp, p: EnhancePreset): Sharp {
  let out = pipe
  if (p.brightness !== 1 || p.saturation !== 1) out = out.modulate({ brightness: p.brightness, saturation: p.saturation })
  // Contrast pivots on mid-grey (128): y = a·x + 128·(1 − a). The old offset −(a − 1)·100 pivoted at
  // 100, so every "contrast" also brightened the mid-tones a little (audit 2026-10-26).
  if (p.contrast !== 1) out = out.linear(p.contrast, Math.round(128 * (1 - p.contrast)))
  if (p.warmth !== 0) {
    // Positive = warmer (red up, blue down); negative = cooler (the custom editor only).
    const w = p.warmth / 200
    out = out.recomb([[1 + w, 0, 0], [0, 1, 0], [0, 0, 1 - w]])
  }
  if (p.sharpen > 0) out = out.sharpen({ sigma: p.sharpen })
  return out
}


/** How far a look moves the photo: 1 = as designed, below = gentler, above = a little more. */
const cleanStrength = (v: any): number => { const n = Number(v); return Number.isFinite(n) && n > 0 ? clamp(n, 0.4, 1.4) : 1 }
function scalePreset(p: EnhancePreset, s: number): EnhancePreset {
  if (s === 1 || p.key === 'none') return p
  return clampPreset({
    ...p,
    brightness: 1 + (p.brightness - 1) * s,
    saturation: 1 + (p.saturation - 1) * s,
    contrast: 1 + (p.contrast - 1) * s,
    sharpen: p.sharpen * (0.6 + 0.4 * s),
    warmth: p.warmth * s,
  })
}

// AUTO lives in lib/photo-auto (rebuilt 2026-12-18, Jon: "the current enhance feels like it does nothing"): stronger
// white balance, a real exposure curve with a window roll-off, clarity, colour, and an upscale for small sources.

/** One finished version: the pipeline → sRGB-tagged JPEG → uploaded; returns its public URL. */
async function renderVersion(sb: ReturnType<typeof supabaseAdmin>, listingId: string, id: string, buf: Buffer, preset: EnhancePreset, tag: string, flip = false, turn = 0, strength = 1): Promise<{ url: string; why: string; bytes: number } | { error: string }> {
  let base = sharp(buf, { failOn: 'none' }).rotate()
  // Turn after the EXIF auto-orient, as its own step (sharp applies one rotate per pipeline).
  if (turn) base = sharp(await base.toBuffer(), { failOn: 'none' }).rotate(turn)
  if (flip) base = base.flop()
  let piped: Sharp, why = ''
  if (preset.key === 'auto') {
    try { const a = await autoEnhance(buf, base.clone(), strength); piped = a.pipe; why = a.why }
    catch { piped = applyPreset(base.resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }), preset) }
  } else {
    base = base.resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
    piped = preset.key === 'none' ? base : applyPreset(base, preset)
  }
  const out = await piped.toColourspace('srgb').withIccProfile('srgb').jpeg({ quality: preset.key === 'none' ? 92 : 88, mozjpeg: true }).toBuffer()
  const path = `${listingId}/${id}/${tag}-${Date.now()}.jpg`
  const up = await sb.storage.from(BUCKET).upload(path, out, { contentType: 'image/jpeg', upsert: true })
  if (up.error) return { error: `${tag} upload: ${up.error.message}` }
  return { url: sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl, why, bytes: out.length }
}

async function processOne(
  sb: ReturnType<typeof supabaseAdmin>,
  listingId: string,
  pic: any,
  preset: EnhancePreset,
  mirrorOnly = false,
  extra: { flip?: boolean; flipPreset?: EnhancePreset; variants?: EnhancePreset[]; custom?: { preset: EnhancePreset; turn: number; flip: boolean }; strength?: number } = {},
) {
  const strength = extra.strength ?? 1
  const id = String(pic?._id || '')
  const src = str(pic?.original) || str(pic?.large) || str(pic?.thumbnail)
  if (!id || !src) return { _id: id, error: 'no source url' }

  const ir = await fetch(src, { cache: 'no-store' })
  if (!ir.ok) return { _id: id, error: `download ${ir.status}` }
  const buf = Buffer.from(await ir.arrayBuffer())
  if (buf.length < 1024) return { _id: id, error: 'source too small' }

  // 1) MIRROR the untouched original (jpeg-normalized so the copy is always web-servable).
  // This happens FIRST and ALWAYS, which is what makes "revert to original" possible later.
  const origOut = await sharp(buf, { failOn: 'none' }).rotate().jpeg({ quality: 95, mozjpeg: true }).toBuffer()
  const origPath = `${listingId}/${id}/original.jpg`
  const up1 = await sb.storage.from(BUCKET).upload(origPath, origOut, { contentType: 'image/jpeg', upsert: true })
  if (up1.error) return { _id: id, error: `mirror upload: ${up1.error.message}` }
  const mirroredUrl = sb.storage.from(BUCKET).getPublicUrl(origPath).data.publicUrl
  if (mirrorOnly) return { _id: id, mirroredUrl, preset: 'none', presetName: 'None', bytesBefore: buf.length }

  // CUSTOM (Jon, 2026-10-31: "it should give real customization options"). The photo editor's own
  // dials — brightness, contrast, colour, warmth (warmer or cooler), sharpness — plus a quarter turn
  // and a mirror, rendered as one version to approve. The dials stay inside the same honesty caps the
  // presets obey: a correction, never a repaint.
  if (extra.custom) {
    const v = await renderVersion(sb, listingId, id, buf, extra.custom.preset, 'custom', extra.custom.flip, extra.custom.turn)
    if ('error' in v) return { _id: id, error: v.error }
    return { _id: id, mirroredUrl, customUrl: v.url, preset: 'custom', presetName: 'Custom', bytesBefore: buf.length }
  }
  // FLIP (Jon, 2026-10-30: "when you click it, it mirrors the photo"): the photo turned left-to-right,
  // nothing else changed — for a shot that reads better facing the other way. A version to approve.
  if (extra.flip) {
    // FLIP + ENHANCE in one pass (Jon, 2026-11-05: "mirror … and enhance … as a combo option"):
    // the chosen preset is applied to the flipped image, one version, one upload.
    const fp = extra.flipPreset || NONE_PRESET
    const v = await renderVersion(sb, listingId, id, buf, fp, fp.key === 'none' ? 'flipped' : 'flipped-' + fp.key, true, 0, strength)
    if ('error' in v) return { _id: id, error: v.error }
    return { _id: id, mirroredUrl, flippedUrl: v.url, preset: fp.key, presetName: fp.key === 'none' ? 'Flipped' : 'Flipped + ' + fp.name, bytesBefore: buf.length }
  }
  // OPTIONS (Jon, 2026-10-30: "have multiple enhancement options when you enhance"): the same photo
  // through several presets at once, so the host picks the one that looks right instead of trusting
  // one recipe.
  if (extra.variants && extra.variants.length) {
    const variants: { preset: string; name: string; url: string; why: string }[] = []
    for (const vp of extra.variants) {
      const v = await renderVersion(sb, listingId, id, buf, vp, 'opt-' + vp.key, false, 0, strength)
      if (!('error' in v)) variants.push({ preset: vp.key, name: vp.name, url: v.url, why: v.why || vp.when })
    }
    if (!variants.length) return { _id: id, error: 'no option could be made' }
    return { _id: id, mirroredUrl, variants, preset: variants[0].preset, presetName: variants[0].name, bytesBefore: buf.length }
  }

  // "None" means the photo is already good — back it up and leave it alone. There is nothing to
  // approve, so no enhanced version is created.
  if (preset.key === 'none') return { _id: id, mirroredUrl, preset: 'none', presetName: 'None', bytesBefore: buf.length }

  // 2) ENHANCE with the chosen preset — deliberately gentle: real-estate honest, never fake-looking.
  const meta = await sharp(buf, { failOn: 'none' }).metadata().catch(() => ({} as Metadata))
  const raw0 = sharp(buf, { failOn: 'none' }).rotate()
  const base = raw0.clone().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
  let piped: Sharp, autoWhy = ''
  if (preset.key === 'auto') {
    try { const a = await autoEnhance(buf, raw0, strength); piped = a.pipe; autoWhy = a.why } catch { piped = applyPreset(base, preset) }
  } else piped = applyPreset(base, preset)
  // sRGB out (audit 2026-10-26): iPhone shots are Display P3; an untagged P3 file reads dull and
  // flat on every OTA. Convert and tag, so the colour the photographer saw is the colour guests see.
  const enhOut = await piped.toColourspace('srgb').withIccProfile('srgb').jpeg({ quality: 88, mozjpeg: true }).toBuffer()
  // Airbnb wants 1024px+ on the long side; a smaller source cannot be enhanced into a sharp one.
  const longSide = Math.max(Number(meta.width) || 0, Number(meta.height) || 0)
  const lowRes = longSide > 0 && longSide < 1024
  const enhPath = `${listingId}/${id}/enhanced-${Date.now()}.jpg` // timestamped so CDNs never serve a stale edit
  const up2 = await sb.storage.from(BUCKET).upload(enhPath, enhOut, { contentType: 'image/jpeg', upsert: true })
  if (up2.error) return { _id: id, error: `enhanced upload: ${up2.error.message}` }
  const enhancedUrl = sb.storage.from(BUCKET).getPublicUrl(enhPath).data.publicUrl

  return { _id: id, mirroredUrl, enhancedUrl, preset: preset.key, presetName: preset.name, bytesBefore: buf.length, bytesAfter: enhOut.length, autoWhy, lowRes, longSide }
}

export async function POST(req: NextRequest) {
  // 2026-08-21: these routes write to LIVE OTA listings (photo-order PUTs the picture array to
  // Guesty and honours a remove[] that permanently drops photos) yet only checked "is signed in",
  // while the copy route next door required optimize/edit. Same gate on both now.
  const gate = await requireLevel('optimize', 'edit')
  if (!gate.ok) return gate.res
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => ({} as any))
  const listingId = body?.listingId
  if (!listingId) return NextResponse.json({ error: 'listingId required' }, { status: 400 })
  const wanted: Set<string> | null = Array.isArray(body?.photoIds) && body.photoIds.length > 0
    ? new Set(body.photoIds.filter((x: any) => typeof x === 'string')) : null
  // mirrorOnly: back up originals to Stay storage WITHOUT creating enhanced versions.
  const mirrorOnly = body?.mirrorOnly === true
  // One preset for the whole run (the "apply Bright to everything" button).
  const globalPreset: string = str(body?.preset).trim()
  // Per-photo overrides from the UI: { photoId: presetKey }.
  const perPhoto: Record<string, string> = (body?.presets && typeof body.presets === 'object') ? body.presets : {}
  const flip = body?.flip === true
  // force: every photo gets an enhanced version — "already good" (None) becomes Auto (Jon,
  // 2026-11-05: "enhance actually enhances all images"). flipEnhance: the flip also gets enhanced.
  const force = body?.force === true
  const flipEnhance = body?.flipEnhance === true
  // How far the looks move the photo (Subtle / Standard / Stronger). The custom dials are exact and not scaled.
  const strength = cleanStrength(body?.strength)
  const c0 = body?.custom && typeof body.custom === 'object' ? body.custom : null
  const custom = c0 ? (() => {
    const p = clampPreset({ key: 'custom', name: 'Custom', brightness: c0.brightness, saturation: c0.saturation, contrast: c0.contrast, sharpen: c0.sharpen, warmth: Math.max(0, Number(c0.warmth) || 0) })
    const w = Number(c0.warmth) || 0
    if (w < 0) p.warmth = Math.max(-8, w)
    const t = Number(c0.rotate) || 0
    return { preset: p, turn: [90, 180, 270].indexOf(((t % 360) + 360) % 360) >= 0 ? ((t % 360) + 360) % 360 : 0, flip: c0.flip === true }
  })() : null
  const wantVariants: string[] = Array.isArray(body?.variants) ? body.variants.filter((x: any) => typeof x === 'string').slice(0, 6) : []

  const cfg = await loadListingAi()

  const sb = supabaseAdmin()
  const { data: row, error } = await sb.from('guesty_listings').select('raw, pictures').eq('id', listingId).single()
  if (error || !row) return NextResponse.json({ error: 'listing not found' }, { status: 404 })
  const raw: any = (row.raw && typeof row.raw === 'object') ? row.raw : {}
  const all: any[] = Array.isArray(raw.pictures) ? raw.pictures
    : (Array.isArray((row as any).pictures) ? (row as any).pictures : [])
  if (all.length === 0) return NextResponse.json({ error: 'listing has no pictures' }, { status: 400 })

  // What the analyst decided for each photo, if it has been run. This is the whole point of
  // persisting _photoIndex — the dim bathroom gets Bright without anyone picking it by hand.
  const photoIndex: Record<string, any> = (raw._photoIndex && typeof raw._photoIndex === 'object') ? raw._photoIndex : {}
  const presetFor = (id: string): EnhancePreset => {
    const p0 = presetFor0(id)
    return scalePreset(force && p0.key === 'none' ? presetByKey(cfg, 'auto') : p0, strength)
  }
  const presetFor0 = (id: string): EnhancePreset => {
    if (perPhoto[id]) return presetByKey(cfg, perPhoto[id])
    if (globalPreset) return presetByKey(cfg, globalPreset)
    if (cfg.enhance.autoPick && photoIndex[id]?.enhance) return presetByKey(cfg, photoIndex[id].enhance)
    // Nothing chose for this photo: measure it (Auto) rather than apply one fixed recipe blind.
    return presetByKey(cfg, cfg.enhance.autoPick ? 'auto' : cfg.enhance.fallbackPreset)
  }

  // Options and flips are made for a few chosen photos at a time, not the whole set.
  const targets = all
    .filter(p => !wanted || wanted.has(String(p?._id || '')))
    .slice(0, custom ? 1 : wantVariants.length ? 3 : flip ? 12 : MAX_PER_CALL)
  const variantPresets: EnhancePreset[] = wantVariants.map(k => presetByKey(cfg, k)).filter((p, i, a) => a.findIndex(x => x.key === p.key) === i).map(p => scalePreset(p, strength))
  if (targets.length === 0) return NextResponse.json({ error: 'no matching photos' }, { status: 400 })

  try { await ensureBucket(sb) } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'storage bucket unavailable' }, { status: 500 })
  }

  // Small-batch concurrency so 40 downloads + sharp passes stay well inside maxDuration.
  const results: any[] = []
  for (let i = 0; i < targets.length; i += CONCURRENCY) {
    const chunk = targets.slice(i, i + CONCURRENCY)
    const settled = await Promise.all(chunk.map(p => {
      const id = String(p?._id || '')
      return processOne(sb, listingId, p, mirrorOnly ? NONE_PRESET : presetFor(id), mirrorOnly, { flip, ...(flip && flipEnhance ? { flipPreset: presetFor(id) } : {}), variants: variantPresets, strength, ...(custom ? { custom } : {}) })
        .catch((e: any) => ({ _id: id, error: e?.message || String(e) }))
    }))
    results.push(...settled)
  }

  const ok = results.filter(r => (r as any).mirroredUrl)
  const failed = results.filter(r => !(r as any).mirroredUrl)

  // Best-effort mirror bookkeeping in raw (sync preserves _-prefixed keys).
  if (ok.length > 0) {
    try {
      const mirror: any = (raw._photoMirror && typeof raw._photoMirror === 'object') ? { ...raw._photoMirror } : {}
      const at = new Date().toISOString()
      for (const r of ok) mirror[r._id] = { ...(mirror[r._id] || {}), orig: r.mirroredUrl, ...(r.enhancedUrl ? { enhanced: r.enhancedUrl, preset: r.preset } : {}), at }
      await sb.from('guesty_listings').update({ raw: { ...raw, _photoMirror: mirror } }).eq('id', listingId)
    } catch { /* bookkeeping is best-effort */ }
  }

  return NextResponse.json({
    ok: true,
    count: ok.length,
    failedCount: failed.length,
    mirrorOnly,
    // Photos the model judged already good — reported so "nothing happened" is explained, not silent.
    skippedNone: flip || wantVariants.length ? 0 : ok.filter(r => !r.enhancedUrl && !mirrorOnly).length,
    // Below Airbnb's 1024px: enhancing cannot fix these — reshoot or replace them.
    lowRes: ok.filter(r => (r as any).lowRes).map(r => ({ _id: r._id, longSide: (r as any).longSide })),
    photos: ok.map(r => ({
      _id: r._id,
      ...(r.enhancedUrl ? { enhancedUrl: r.enhancedUrl } : {}),
      ...((r as any).flippedUrl ? { flippedUrl: (r as any).flippedUrl } : {}),
      ...((r as any).customUrl ? { customUrl: (r as any).customUrl } : {}),
      ...((r as any).variants ? { variants: (r as any).variants } : {}),
      mirroredUrl: r.mirroredUrl,
      preset: r.preset, presetName: r.presetName,
      enhanceWhy: str((r as any).autoWhy) || str(photoIndex[r._id]?.enhanceWhy),
      ...((r as any).lowRes ? { lowRes: true, longSide: (r as any).longSide } : {}),
    })),
    presets: cfg.enhance.presets,
    strength,
    errors: failed.map(r => ({ _id: r._id, error: r.error })),
  })
}
