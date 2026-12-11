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

// Vercel caps a function response near 4.5 MB, so the zip goes to the PRIVATE agent-files bucket and the
// route hands back a signed URL that lives 10 minutes (Security 12-11). Older kits for the listing are removed first.
const BUCKET = 'agent-files'
const SIGNED_SECONDS = 600

export async function buildPhotoKit(listingId: string, order: string | null, edit = true): Promise<{ ok: true; url: string; name: string; count: number; skipped: number; bytes: number } | { ok: false; status: number; error: string }> {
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
        // EXIF orientation only (never flipped or mirrored); Airbnb's size: long edge at most 2400 px, never enlarged.
        let img = sharp(raw, { failOn: 'none' }).rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
        if (edit) img = img.modulate({ brightness: EDIT.brightness, saturation: EDIT.saturation }).linear(EDIT.linear, [0, 0, 0])
        const out = await img.jpeg({ quality: 82, mozjpeg: true }).toBuffer()
        return { name: fileNameOf(unit, i + j + 1), data: new Uint8Array(out) }
      } catch { return null }
    }))
    for (const b of batch) { if (b) files.push(b); else skipped++ }
  }
  if (!files.length) return { ok: false, status: 502, error: 'no photo could be fetched' }
  const zip = zipStore(files)
  const name = fileNameOf(unit, 0).replace(/-00\.jpg$/, '-photo-kit.zip')
  const store = supabaseAdmin().storage.from(BUCKET)
  const dir = `photo-kits/${listingId}`
  const { data: old } = await store.list(dir, { limit: 100 })
  if (old?.length) await store.remove(old.map(f => `${dir}/${f.name}`)).catch(() => null)
  const path = `${dir}/${Date.now()}-${name}`
  const up = await store.upload(path, Buffer.from(zip), { contentType: 'application/zip', upsert: false })
  if (up.error) return { ok: false, status: 500, error: 'could not store the zip' }
  const { data: signed } = await store.createSignedUrl(path, SIGNED_SECONDS, { download: name })
  if (!signed?.signedUrl) return { ok: false, status: 500, error: 'could not sign the download' }
  return { ok: true, url: signed.signedUrl, name, count: files.length, skipped, bytes: zip.length }
}
