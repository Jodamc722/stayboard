// NEW-UNIT PHOTO IMPORT, v1 (Jon, 2026-12-10, after the Listing Reviewer's proposal: "Build v1 page + launch checks").
// Proposal: /mnt/project-files/listing-review/new-unit-photo-import-proposal.md (project files).
// Pure rules, no server imports, so lib/__tests__/photo-import.test.mjs loads them with plain node.
//   - The delivery link must be a SwiftPix or Aryeo page; images are taken only from those hosts and their CDNs.
//   - Building amenity photos may come only from sibling listings in the same building, and never their interiors.
//   - The push is allowed only while no major OTA channel is connected AND the live date has not come yet.
//   - Launch checks are yes/no only: never a door code or a Wi-Fi value.

const DELIVERY_HOST = /(^|\.)(aryeo\.com|swiftpix\.com|swiftpix\.media|swiftpixphotography\.com)$/i
const IMAGE_HOST = /(^|\.)(aryeo\.com|swiftpix\.com|swiftpix\.media|swiftpixphotography\.com|cloudfront\.net|amazonaws\.com|imgix\.net|aryeocdn\.com)$/i
export const MAX_IMPORT = 60
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024
export const MAJOR_CHANNELS = ['airbnb2', 'bookingCom', 'homeaway2', 'expedia']

function url(u: unknown): URL | null { try { const x = new URL(String(u || '').trim()); return x.protocol === 'https:' && !x.username && !x.password && !x.port ? x : null } catch { return null } }
/** The pasted delivery link, or null when it is not an https SwiftPix or Aryeo page. */
export function deliveryUrl(u: unknown): string | null { const x = url(u); return x && DELIVERY_HOST.test(x.hostname) ? x.toString() : null }
/** An image we may fetch: https, an allowed host, a photo extension or an image path. */
export function imageUrl(u: unknown): string | null {
  const x = url(u)
  if (!x || !IMAGE_HOST.test(x.hostname)) return null
  return /\.(jpe?g|png|webp)(\?|$)/i.test(x.pathname + (x.search ? '?' : '')) ? x.toString() : null
}

/** The photos on a delivery page: img src/srcset, links and og:image, in page order, deduped, full size preferred. */
export function parseImageLinks(html: string, base: string): string[] {
  const found: string[] = []
  const add = (raw: string) => {
    let s = String(raw || '').trim().replace(/&amp;/g, '&')
    if (!s || s.startsWith('data:')) return
    try { s = new URL(s, base).toString() } catch { return }
    const ok = imageUrl(s)
    if (ok && !found.includes(ok)) found.push(ok)
  }
  const h = String(html || '')
  for (const m of Array.from(h.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["']/gi))) add(m[1])
  for (const m of Array.from(h.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi))) add(m[1])
  for (const m of Array.from(h.matchAll(/\bsrcset\s*=\s*["']([^"']+)["']/gi))) { const parts = m[1].split(',').map(p => p.trim().split(/\s+/)[0]); add(parts[parts.length - 1]) }
  for (const m of Array.from(h.matchAll(/<meta\b[^>]*property\s*=\s*["']og:image["'][^>]*content\s*=\s*["']([^"']+)["']/gi))) add(m[1])
  // A thumbnail and its full-size twin: keep the one without a size hint.
  const key = (u: string) => u.replace(/([?&])(w|h|width|height|size|fit|q)=[^&]*/gi, '$1').replace(/[-_](thumb|small|medium|\d{2,4}x\d{2,4})(?=\.)/i, '')
  const seen = new Map<string, string>()
  for (const u of found) { const k = key(u); const had = seen.get(k); if (!had || had.length > u.length) seen.set(k, u) }
  return Array.from(seen.values()).slice(0, MAX_IMPORT)
}

const AMENITY = /\b(pool|swimming|hot tub|jacuzzi|gym|fitness|lobby|exterior|fa[cç]ade|building|rooftop|roof ?top|bar|lounge|amenit\w*|beach|garden|courtyard|spa|sauna|clubhouse|club house|entrance|grounds|tennis|pickleball|bbq|grill area|playground|marina|dock|cabana|front desk|reception)\b/i
const INTERIOR = /\b(bed(room)?|kitchen|living|dining|bath(room)?|shower|toilet|closet|balcony|terrace|patio|unit|apartment|suite|sofa|couch|tv|desk|workspace|laundry|washer|dryer|view from)\b/i
/** A building amenity photo by its caption: names an amenity and nothing inside a unit. No caption = not taken. */
export function isAmenityCaption(caption: unknown): boolean {
  const c = String(caption || '').trim()
  return !!c && AMENITY.test(c) && !INTERIOR.test(c)
}

/** Major OTA channels on the listing (Google VR attaches itself and does not count). */
export function majorChannels(integrations: unknown): string[] {
  const list = Array.isArray(integrations) ? integrations : []
  const out: string[] = []
  for (const i of list) { const p = String((i as any)?.platform || Object.keys(i || {}).find(k => MAJOR_CHANNELS.includes(k)) || ''); if (MAJOR_CHANNELS.includes(p) && !out.includes(p)) out.push(p) }
  return out
}

/** Why the push is refused, or '' when it may go. Unknown live date = refused (we only import before go-live). */
export function pushBlock(x: { channels: string[]; liveDate: string | null | undefined; today: string }): string {
  if (x.channels.length) return `connected to ${x.channels.join(', ')}: change photos through Properties instead`
  if (!x.liveDate || !/^\d{4}-\d{2}-\d{2}$/.test(x.liveDate)) return 'no live date on the onboarding record'
  if (x.liveDate <= x.today) return `the live date (${x.liveDate}) has come: change photos through Properties instead`
  return ''
}

/** The pictures array to write: the unit's own photos first, then the building amenity photos. */
export function picturesFor(own: string[], amenity: { url: string; caption: string }[]): { original: string; caption: string }[] {
  const out: { original: string; caption: string }[] = []
  const seen = new Set<string>()
  for (const u of own) if (u && !seen.has(u)) { seen.add(u); out.push({ original: u, caption: '' }) }
  for (const a of amenity) if (a.url && !seen.has(a.url) && isAmenityCaption(a.caption)) { seen.add(a.url); out.push({ original: a.url, caption: String(a.caption).slice(0, 120) }) }
  return out
}

export type LaunchCheck = { key: string; label: string; ok: boolean }
const has = (v: unknown) => typeof v === 'string' ? v.trim().length > 0 : v != null && v !== false
/** The launch checks a page can read from the Guesty listing: yes or no only. */
export function launchChecks(raw: any, extra: { breezeway: boolean }): LaunchCheck[] {
  const r = raw && typeof raw === 'object' ? raw : {}
  const pics: any[] = Array.isArray(r.pictures) ? r.pictures : []
  const captioned = pics.filter(p => has(p?.caption)).length
  const rules = String(r.publicDescription?.houseRules || '')
  const taxes = (Array.isArray(r.taxes) && r.taxes.length > 0) || r.useAccountTaxes === true
  return [
    { key: 'cleaning', label: 'Cleaning fee set', ok: Number(r.prices?.cleaningFee) > 0 },
    { key: 'base', label: 'Base price set', ok: Number(r.prices?.basePrice) > 0 },
    { key: 'taxes', label: 'Taxes set', ok: taxes },
    { key: 'wifi', label: 'Wi-Fi name and password in Guesty', ok: has(r.wifiName) && has(r.wifiPassword) },
    { key: 'checkin', label: 'Check-in instructions filled', ok: has(r.checkInInstructions) },
    { key: 'manual', label: 'House manual filled', ok: has(r.houseManual) },
    { key: 'rules', label: 'House rules filled, 600 characters or fewer', ok: rules.trim().length > 0 && rules.length <= 600 },
    { key: 'photos', label: '25 to 35 photos', ok: pics.length >= 25 && pics.length <= 35 },
    { key: 'captions', label: 'Every photo captioned', ok: pics.length > 0 && captioned === pics.length },
    { key: 'owner', label: 'Owner assigned in Guesty', ok: Array.isArray(r.owners) && r.owners.length > 0 },
    { key: 'breezeway', label: 'Breezeway property linked', ok: extra.breezeway },
    { key: 'channels', label: 'OTA channels still off', ok: majorChannels(r.integrations).length === 0 },
  ]
}
