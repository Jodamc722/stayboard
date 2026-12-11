// PHOTO KIT, server half (rules in lib/photo-kit-rules.ts). Reads one listing's pictures from guesty_listings,
// fetches each from Guesty's asset host, applies the light edit with sharp and returns a zip. No Guesty writes.
import sharp from 'sharp'
import { supabaseAdmin } from './supabase-admin'
import { picUrls } from './pic-url'
import { orderOf, isAllowedPhotoUrl, fileNameOf, zipStore, EDIT, MAX_BYTES } from './photo-kit-rules'

const supabaseHost = (() => { try { return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '').hostname } catch { return '' } })()

async function fetchPhoto(url: string): Promise<Buffer | null> {
  if (!isAllowedPhotoUrl(url, supabaseHost ? [supabaseHost] : [])) return null
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 20000)
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: 'error' })
    if (!r.ok) return null
    const len = Number(r.headers.get('content-length') || 0)
    if (len > MAX_BYTES) return null
    const buf = Buffer.from(await r.arrayBuffer())
    return buf.length > MAX_BYTES ? null : buf
  } catch { return null } finally { clearTimeout(timer) }
}

export async function buildPhotoKit(listingId: string, order: string | null, edit = true): Promise<{ ok: true; zip: Uint8Array; name: string; count: number; skipped: number } | { ok: false; status: number; error: string }> {
  const { data: l } = await supabaseAdmin().from('guesty_listings').select('id,nickname,title,pictures').eq('id', listingId).maybeSingle()
  if (!l) return { ok: false, status: 404, error: 'listing not found' }
  const urls = picUrls((l as any).pictures)
  if (!urls.length) return { ok: false, status: 404, error: 'this listing has no photos' }
  const unit = String((l as any).nickname || (l as any).title || 'listing')
  const idx = orderOf(order, urls.length)
  const files: { name: string; data: Uint8Array }[] = []
  let skipped = 0
  // A few at a time: Guesty's CDN is fast, sharp is CPU-bound, the function has 120 s.
  for (let i = 0; i < idx.length; i += 4) {
    const batch = await Promise.all(idx.slice(i, i + 4).map(async (k, j) => {
      const raw = await fetchPhoto(urls[k])
      if (!raw) return null
      try {
        let img = sharp(raw, { failOn: 'none' }).rotate() // EXIF orientation only; never flipped or mirrored
        if (edit) img = img.modulate({ brightness: EDIT.brightness, saturation: EDIT.saturation }).linear(EDIT.linear, [0, 0, 0])
        const out = await img.jpeg({ quality: 90, mozjpeg: true }).toBuffer()
        return { name: fileNameOf(unit, i + j + 1), data: new Uint8Array(out) }
      } catch { return null }
    }))
    for (const b of batch) { if (b) files.push(b); else skipped++ }
  }
  if (!files.length) return { ok: false, status: 502, error: 'no photo could be fetched' }
  return { ok: true, zip: zipStore(files), name: fileNameOf(unit, 0).replace(/-00\.jpg$/, '-photo-kit.zip'), count: files.length, skipped }
}
