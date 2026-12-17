// NEW-UNIT PHOTO IMPORT, v1 (Jon, 2026-12-10, after the Listing Reviewer's proposal: "Build v1 page + launch checks").
// Proposal: /mnt/project-files/listing-review/new-unit-photo-import-proposal.md (project files).
// Pure rules, no server imports, so lib/__tests__/photo-import.test.mjs loads them with plain node.
//   - The delivery link must be a SwiftPix or Aryeo page; images are taken only from those hosts and their CDNs.
//   - Building amenity photos may come only from sibling listings in the same building, and never their interiors.
//   - The push is allowed only while no major OTA channel is connected AND the live date has not come yet.
//   - Launch checks are yes/no only: never a door code or a Wi-Fi value.

const DELIVERY_HOST = /(^|\.)(aryeo\.com|swift-pix\.com|swiftpix\.com|swiftpix\.media|swiftpixphotography\.com)$/i
const IMAGE_HOST = /(^|\.)(aryeo\.com|swiftpix\.com|swiftpix\.media|swiftpixphotography\.com|cloudfront\.net|amazonaws\.com|imgix\.net|aryeocdn\.com)$/i
export const MAX_IMPORT = 60
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024
// A listing photo's long side must be at least this many pixels, or the push is refused (Jon, 2026-12-17: Amrit 1101
// went to Guesty as 300x200 previews). Airbnb's own floor is 1024x683.
export const MIN_LONG_SIDE = 1024
// Guesty's Airbnb connection refuses a file over 4 MB; a larger original is re-saved under this before it is stored.
export const GUESTY_MAX_BYTES = 4 * 1024 * 1024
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

/**
 * The camera original behind a delivery-page preview. An Aryeo/SwiftPix page shows each photo as a resized preview
 * (an image-resizer link wrapping .../resized/large/large-<id>.jpeg); the original the Download button gives is
 * .../<id>.jpeg in the same folder. Anything that is not that shape comes back unchanged.
 */
export function fullSizeUrl(u: string): string {
  let s = String(u || '')
  // https://aryeo.com/cdn-cgi/image/width=600,height=350,.../https://cdn.aryeo.com/... -> the inner link
  const wrapped = s.match(/^https:\/\/[^/]+\/cdn-cgi\/image\/[^/]+\/(https:\/\/.+)$/i)
  if (wrapped) s = wrapped[1]
  // .../resized/large/large-<id>.jpeg -> .../<id>.jpeg
  s = s.replace(/\/resized\/([a-z0-9]+)\/\1-([^/?#]+\.(?:jpe?g|png|webp))(?=$|[?#])/i, '/$2')
  return imageUrl(s) || String(u || '')
}

/** True when a photo this size may go on a listing. */
export function bigEnough(width: unknown, height: unknown): boolean {
  return Math.max(Number(width) || 0, Number(height) || 0) >= MIN_LONG_SIDE
}

/** The photos on a delivery page: img src/srcset, links and og:image, in page order, deduped, full size preferred. */
export function parseImageLinks(html: string, base: string): string[] {
  const found: string[] = []
  const add = (raw: string) => {
    let s = String(raw || '').trim().replace(/&amp;/g, '&')
    if (!s || s.startsWith('data:')) return
    try { s = new URL(s, base).toString() } catch { return }
    const ok = imageUrl(s)
    // The photographer's own logo (the page's share image) is not a photo of the unit.
    if (ok && /\/company_media\//i.test(ok)) return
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

// Shared spaces only. Garden, courtyard, grounds and entrance are NOT here (Listing Reviewer, 2026-12-10): at Capri a
// "garden courtyard" caption is a unit's private garden.
const AMENITY = /\b(pool|swimming|hot tub|jacuzzi|gym|fitness|lobby|exterior|fa[cç]ade|building|rooftop|roof ?top|bar|lounge|amenit\w*|beach|spa|sauna|clubhouse|club house|tennis|pickleball|bbq|grill area|playground|marina|dock|cabana|front desk|reception|street)\b/i
const INTERIOR = /\b(bed(room)?|kitchen|living|dining|bath(room)?|shower|toilet|closet|balcony|terrace|patio|unit|apartment|suite|sofa|couch|tv|desk|workspace|laundry|washer|dryer|view from|private|seating area|hedges?)\b/i
/** A building amenity photo by its caption: names an amenity and nothing inside a unit. No caption = not taken. */
export function isAmenityCaption(caption: unknown): boolean {
  const c = String(caption || '').trim()
  return !!c && AMENITY.test(c) && !INTERIOR.test(c)
}

/** A copied amenity caption, without unit numbers ("Pool at Capri 115" -> "Pool at Capri"). */
export function cleanCaption(caption: unknown): string {
  return String(caption || '').replace(/\b(unit|apt\.?|#)\s*\d{2,4}\b/gi, '').replace(/\b\d{3,4}\b/g, '').replace(/\s{2,}/g, ' ').replace(/\s+([,.;:])/g, '$1').trim().slice(0, 120)
}

/** "Capri 102 - 1BR" -> 1, "- Studio" or "- Suite" -> 0, unknown -> null. */
export function nicknameBedrooms(nickname: unknown): number | null {
  const t = String(nickname || '').split(/\s+-\s+/).pop() || ''
  if (/\b(studio|suite)\b/i.test(t)) return 0
  const m = t.match(/\b(\d)\s*-?\s*BR\b/i)
  return m ? Number(m[1]) : null
}
/** The unit number in a nickname, "Capri 101 - 1BR" -> "101". */
export const unitNumberOf = (nickname: unknown): string => (String(nickname || '').split(/\s+-\s+/)[0].match(/\b(\d{2,4}(?:\/\d)?)\b/) || [])[1] || ''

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
  for (const a of amenity) if (a.url && !seen.has(a.url) && isAmenityCaption(a.caption)) { seen.add(a.url); out.push({ original: a.url, caption: cleanCaption(a.caption) }) }
  return out
}

export type LaunchCheck = { key: string; label: string; ok: boolean; note?: string }
export const DOOR_CODE_FIELD = '695af1454ebbdc00137c3f41'
export const PROGRAM_CODE_FIELD = '695af4f442aca0001587cff8'
const has = (v: unknown) => typeof v === 'string' ? v.trim().length > 0 : v != null && v !== false
/** A custom field is filled (the value itself is never returned). */
export function fieldFilled(raw: any, fieldId: string): boolean {
  const list: any[] = Array.isArray(raw?.customFields) ? raw.customFields : []
  return list.some(f => String(f?.fieldId) === fieldId && has(typeof f?.value === 'number' ? String(f.value) : f?.value))
}
/** Beds from Guesty's listingRooms. */
export function bedCount(raw: any): number {
  const rooms: any[] = Array.isArray(raw?.listingRooms) ? raw.listingRooms : []
  return rooms.reduce((a, r) => a + (Array.isArray(r?.beds) ? r.beds.reduce((b: number, x: any) => b + (Number(x?.quantity) || 0), 0) : 0), 0)
}
export type LaunchExtra = { breezeway: boolean; /** a person marked the unit's pricing set up in PriceLabs (lib/pricelabs-setup) */ pricelabs?: boolean; siblingIds?: string[]; siblingUnits?: string[]; siblingHasProgram?: boolean; titleTaken?: boolean }
/** The launch checks a page can read from the Guesty listing: yes or no only (Listing Reviewer's gate). */
export function launchChecks(raw: any, extra: LaunchExtra): LaunchCheck[] {
  const r = raw && typeof raw === 'object' ? raw : {}
  const pics: any[] = Array.isArray(r.pictures) ? r.pictures : []
  const captioned = pics.filter(p => has(p?.caption)).length
  const rules = String(r.publicDescription?.houseRules || '')
  const ownTaxes = Array.isArray(r.taxes) && r.taxes.length > 0
  const taxes = ownTaxes || r.useAccountTaxes === true
  const nickBeds = nicknameBedrooms(r.nickname)
  const mine = unitNumberOf(r.nickname)
  const addr = String(r.address?.full || '') + ' ' + String(r.address?.apt || '')
  const others = (extra.siblingUnits || []).filter(u => u && u !== mine)
  const addrOther = others.some(u => new RegExp('(^|[^\\d/])' + u.replace('/', '\\/') + '($|[^\\d/])').test(addr)) && !(mine && new RegExp('(^|[^\\d])' + mine + '($|[^\\d])').test(addr))
  const sib = new Set((extra.siblingIds || []).filter(Boolean))
  const copied = pics.filter(p => { const ids = String(p?.original || '').match(/[0-9a-f]{24}/gi) || []; return ids.some(id => sib.has(id) && id !== String(r._id || '')) && !isAmenityCaption(p?.caption) }).length
  const beds = bedCount(r)
  const checks: LaunchCheck[] = [
    { key: 'cleaning', label: 'Cleaning fee set', ok: Number(r.prices?.cleaningFee) > 0 },
    { key: 'base', label: 'Base price set', ok: Number(r.prices?.basePrice) > 0 },
    // PRICELABS BEFORE LIVE (Jon, 2026-12-16: "before live, we get pricing setup in pricelabs"). PriceLabs has no API here,
    // so a person marks it on the launch checks; the mark is stored in app_settings 'pricelabs_setup'.
    { key: 'pricelabs', label: 'Pricing set up in PriceLabs', ok: extra.pricelabs === true },
    { key: 'taxes', label: 'Taxes set', ok: taxes, note: taxes ? (ownTaxes ? 'listing-specific' : 'account default') : undefined },
    { key: 'wifi', label: 'Wi-Fi name and password in Guesty', ok: has(r.wifiName) && has(r.wifiPassword) },
    { key: 'door', label: 'Door code in Guesty', ok: fieldFilled(r, DOOR_CODE_FIELD) },
    ...(extra.siblingHasProgram ? [{ key: 'program', label: 'Program code in Guesty (the building uses one)', ok: fieldFilled(r, PROGRAM_CODE_FIELD) }] : []),
    { key: 'checkin', label: 'Check-in instructions filled', ok: has(r.checkInInstructions) },
    { key: 'manual', label: 'House manual filled', ok: has(r.houseManual) },
    // 600 CHARACTERS (Jon, 2026-12-09): house rules must be 600 characters or fewer. Expect most live units to fail until
    // the short rules roll out.
    { key: 'rules', label: 'House rules filled, 600 characters or fewer', ok: rules.trim().length > 0 && rules.trim().length <= 600, note: rules.trim().length > 600 ? rules.trim().length + ' characters' : undefined },
    { key: 'nickname', label: 'Nickname type matches bedrooms', ok: nickBeds != null && Number(r.bedrooms) === nickBeds },
    { key: 'address', label: 'Address names this unit, not a sibling', ok: !addrOther },
    { key: 'title', label: 'Title not used by another listing', ok: has(r.title) && !extra.titleTaken },
    { key: 'photos', label: '25 to 35 photos', ok: pics.length >= 25 && pics.length <= 35 },
    { key: 'copied', label: 'No interior photos from another listing', ok: copied === 0, note: copied ? copied + ' copied' : undefined },
    { key: 'captions', label: 'Every photo captioned', ok: pics.length > 0 && captioned === pics.length },
    { key: 'guests', label: 'Max guests no more than 2 per bed', ok: beds > 0 && Number(r.accommodates) > 0 && Number(r.accommodates) <= 2 * beds },
    { key: 'owner', label: 'Owner assigned in Guesty', ok: Array.isArray(r.owners) && r.owners.length > 0 },
    { key: 'breezeway', label: 'Breezeway property linked', ok: extra.breezeway },
    { key: 'channels', label: 'OTA channels still off', ok: majorChannels(r.integrations).length === 0 },
  ]
  return checks
}
