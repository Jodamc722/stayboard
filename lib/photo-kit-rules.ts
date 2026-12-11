// PHOTO KIT (Jon 12-11, relist of three units): a listing's own Guesty photos, in the order Revenue
// supplies, with a light honest edit (exposure + warmth), as one zip. NEVER mirrored or otherwise
// disguised: Airbnb matches photos across listings, and a flipped set reads as evading that.
// Pure (no imports) so node-run tests can load it; the server half is lib/photo-kit.ts.

export const MAX_PHOTOS = 60
export const MAX_BYTES = 25 * 1024 * 1024

/** "3,1,2" (1-based) → 0-based indices: the listed photos first, then every other photo in Guesty order. Bad or repeated numbers are ignored. */
export function orderOf(order: string | null | undefined, count: number): number[] {
  const n = Math.max(0, Math.min(MAX_PHOTOS, Math.floor(count) || 0))
  const out: number[] = []
  const seen = new Set<number>()
  for (const part of String(order || '').split(/[\s,;]+/)) {
    if (!/^\d+$/.test(part)) continue
    const i = Number(part) - 1
    if (i >= 0 && i < n && !seen.has(i)) { seen.add(i); out.push(i) }
  }
  for (let i = 0; i < n; i++) if (!seen.has(i)) out.push(i)
  return out
}

/** Only https URLs on Guesty's asset host or this project's own Supabase storage are fetched (no open fetcher). */
export function isAllowedPhotoUrl(url: string, extraHosts: string[] = []): boolean {
  let u: URL
  try { u = new URL(url) } catch { return false }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false
  const host = u.hostname.toLowerCase()
  return host === 'assets.guesty.com' || extraHosts.map(h => h.toLowerCase()).includes(host)
}

/** "Eden 1107" + position 3 → "eden-1107-03.jpg". */
export function fileNameOf(unit: string, pos: number): string {
  const slug = String(unit || 'listing').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'listing'
  return `${slug}-${String(pos).padStart(2, '0')}.jpg`
}

// The light edit: a touch brighter, a touch warmer. Per-channel multipliers for sharp.linear (R, G, B).
export const EDIT = { brightness: 1.04, saturation: 1.03, linear: [1.03, 1.0, 0.97] as [number, number, number] }

// ---- a store-only zip writer (JPEGs don't compress further; no new dependency) ----
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })()
export function crc32(b: Uint8Array): number { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0 }

export function zipStore(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length
    const lh = new DataView(new ArrayBuffer(30))
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true)
    lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true); lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true)
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true)
    parts.push(new Uint8Array(lh.buffer), name, f.data)
    const ch = new DataView(new ArrayBuffer(46))
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true)
    ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true); ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true)
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true)
    central.push(new Uint8Array(ch.buffer), name)
    offset += 30 + name.length + size
  }
  const cdSize = central.reduce((a, p) => a + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true)
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true)
  const all = [...parts, ...central, new Uint8Array(end.buffer)]
  const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0))
  let o = 0
  for (const p of all) { out.set(p, o); o += p.length }
  return out
}
