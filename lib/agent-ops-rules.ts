// AGENT OPS QUEUE: the rules only (no imports, so the tests run them directly). lib/agent-ops.ts reads the rows,
// runs these checks, and calls the same server functions the Lighthouse buttons call.
// Jon 2026-12-11: "Why can't you just do it? Stop making me do stuff." Approved one-off actions go in a queue
// instead of a list of clicks for Jon. Table: agent_ops (migration 208), written by Eve with the service role.

export const OPS = ['review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member', 'guidebook_retag', 'bz_task', 'guesty_listing_create', 'guesty_listing_set', 'onboard_link_listing', 'guesty_listing_update', 'guesty_listing_photos_reorder', 'training_sync', 'guesty_block_nights', 'bz_task_close', 'onboard_record_create', 'slack_post', 'guesty_reservation_create', 'slack_update', 'slack_delete', 'guesty_price_adjust', 'training_seed', 'bz_task_delete', 'bz_task_comment', 'guesty_rooms_set', 'photo_import_push', 'owner_invite', 'billing_adjust', 'billing_translate', 'staff_invite'] as const
export type AgentOp = typeof OPS[number]
export const MAX_PER_RUN = 10          // rows taken per cron run
export const MAX_LIVE_PER_RUN = 10     // live (non-dry) rows per run
export const MAX_REPLY_CHARS = 2000

export type OpRow = { id: number; op: string; args: any; dry: boolean; approved_by?: string | null; approval_ref?: string | null; status?: string; ran_at?: string | null }
export type CleanArgs =
  | { op: 'review_reply'; reviewId: string; text: string }
  | { op: 'agreement_import'; code: string; fileId: string; replace: boolean }
  | { op: 'garden_port'; guestyId: string; baseFallback: boolean; fromToday: boolean; paymentType?: string }
  | { op: 'garden_reconcile'; room: string; from: string; to: string }
  | { op: 'slack_join'; channel: string }
  | { op: 'slack_post'; channel: string; text: string; threadTs: string | null; agent: string; now: boolean; /** the work it asks about, checked live at send time (lib/slack-done-check, Jon 12-15) */ refs: unknown }
  | { op: 'slack_update'; channel: string; ts: string; threadTs: string | null; text: string; agent: string }
  | { op: 'slack_delete'; channel: string; ts: string; threadTs: string | null; agent: string | null }
  | { op: 'garden_status'; room: string; from: string; to: string }
  | { op: 'garden_member'; email: string; gardenRole: string; name: string }
  | { op: 'guidebook_retag'; bookId: string }
  | { op: 'bz_task'; homeId: number; department: BzDept; name: string; description: string; scheduledDate: string; priority: BzPriority; assigneeIds: number[]; dueDate?: string; /** the Guesty listing, when the Breezeway home is not known yet (homeId 0): the runner finds it, live if the mirror lacks it */ listingId?: string }
  | { op: 'guesty_listing_create' } & GlArgs
  | { op: 'guesty_listing_set'; listingId: string; patch: GlPatch }
  | { op: 'onboard_link_listing'; code: string; listingId: string; unit: string; replace: boolean }
  | { op: 'owner_invite'; code: string; owner: string; expectEmail: string }
  | { op: 'guesty_listing_update' } & LuArgs
  | { op: 'guesty_listing_photos_reorder' } & PrArgs
  | { op: 'training_sync' } & TsArgs
  | { op: 'guesty_block_nights'; listingId: string; from: string; to: string; note: string }
  | { op: 'training_seed' }
  | { op: 'guesty_price_adjust'; reservationId: string; adjustments: PaAdj[]; expectSubTotal: number; expectTaxes: number | null }
  | { op: 'guesty_reservation_create'; listingId: string; checkIn: string; checkOut: string; guestId: string | null; guestFromCode: string | null; fareAccommodation: number; fareCleaning: number; source: string }
  | { op: 'bz_task_close'; tasks: BzCloseItem[] }
  | { op: 'bz_task_delete'; tasks: BzCloseItem[] }
  | { op: 'bz_task_comment'; taskId: number; body: string; authorId: number }
  | { op: 'photo_import_push'; listingId: string; deliveryUrl: string; max: number
      /** replace (Ray 12-23, Gale 2008): swap a set an earlier import loaded for these Aryeo originals, in this order */
      replace: boolean; photos: { url: string; caption: string; mirror?: true; enhance?: true }[]
      /** the dry run's liveSet; a live replace refuses without it or when the live set changed */ expectSet: string
      /** replace whatever is live, not only an earlier import's set (Jon 12-24, Bunkhouse); still pinned by expectSet */ replaceAny?: boolean }
  | { op: 'guesty_rooms_set'; listingId: string; bedrooms: GrBeds[]; accommodates: number | null; allowRemove: boolean; baths: { full: number; half: number } | null }
  | { op: 'onboard_record_create' } & OcArgs
  | { op: 'billing_adjust'; taskId: string; billedHours?: number | null; excluded?: boolean; note?: string | null }
  | { op: 'billing_translate'; month: string; ids: string[] | null }
  | { op: 'staff_invite'; email: string; accessRole: string }

function httpsUrl(u: unknown): URL | null { try { const x = new URL(String(u || '').trim()); return x.protocol === 'https:' && !x.username && !x.password && !x.port ? x : null } catch { return null } }
/** An Aryeo CDN original (https://cdn.aryeo.com/listings/<slug>/<uuid>.jpeg): the full-size file a "large-" or
 *  "thumbnail-" copy was made from (Ray 12-23: the download center served 525px copies). null for anything else. */
export function aryeoOriginal(u: unknown): string | null {
  const x = httpsUrl(u)
  if (!x || x.hostname.toLowerCase() !== 'cdn.aryeo.com' || x.search) return null
  const m = x.pathname.match(/^\/listings\/([a-z0-9-]{1,200})\/(?:(?:large|medium|small|thumbnail|thumb)-)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(jpe?g)$/i)
  return m ? `https://cdn.aryeo.com/listings/${m[1]}/${m[2]}.${m[3]}` : null
}
/** A building shared-area photo already live on a sibling listing (Jon 12-23, Salato 306: "take some of the amenity
 *  photos from the other listings"): Guesty's own asset URL, exactly https://assets.guesty.com/f/<id>/v1. The runner
 *  only takes one that is a picture of another listing at the same street address. */
export function guestyAsset(u: unknown): string | null {
  const x = httpsUrl(u)
  if (!x || x.hostname.toLowerCase() !== 'assets.guesty.com' || x.search || x.hash) return null
  const m = x.pathname.match(/^\/f\/([A-Z0-9]{20,40})\/v1$/)
  return m ? `https://assets.guesty.com/f/${m[1]}/v1` : null
}
/** A photo the owner or Jon sent that was saved to Jon's Google Drive (Jon 12-29, W 1406: "Nick just emailed me some
 *  photos ... get those uploaded immediately"). The canonical form is https://drive.google.com/file/d/<id>. The server
 *  reads it with the Google read grant, and it must be a JPEG, PNG or WebP. Never mirrored or enhanced: it is the unit's own photo. */
export function driveFile(u: unknown): string | null {
  const x = httpsUrl(u)
  if (!x || x.hostname.toLowerCase() !== 'drive.google.com') return null
  const m = x.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]{20,80})(?:\/(?:view|edit))?\/?$/)
  return m ? `https://drive.google.com/file/d/${m[1]}` : null
}
export const driveFileId = (u: string): string => u.replace(/^https:\/\/drive\.google\.com\/file\/d\//, '')
/** True when every picture on the listing is one Lighthouse hosted for THIS listing (unit-photos/<listingId>/...), so a
 *  replace can only take out photos an earlier import put there. An empty list is false (nothing to replace). */
export function onlyOurPhotos(pictures: unknown, listingId: string): boolean {
  if (!Array.isArray(pictures) || !pictures.length) return false
  const mark = `/storage/v1/object/public/unit-photos/${listingId}/`
  return pictures.every((p: any) => { const o = String(p?.original || p?.thumbnail || ''); const x = httpsUrl(o); return !!x && x.pathname.includes(mark) })
}
/** A short fingerprint of a listing's live picture set (Guesty picture ids, order-free). The dry run shows it and the live
 *  row must carry it as expectSet, so a replace removes exactly the set the dry run saw (Vic 12-23: Guesty re-hosts
 *  photos on assets.guesty.com, so the live URLs alone can't show they are ours). */
export async function pictureSetKey(pictures: unknown): Promise<string> {
  const ids = (Array.isArray(pictures) ? pictures : []).map((p: any) => String(p?._id || p?.original || '')).sort().join('|')
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ids))
  return Array.from(new Uint8Array(d)).slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('')
}
/** A replace may also swap a set that an earlier Lighthouse import loaded but a Guesty sync has since re-hosted (Salato
 *  306, 12-23: the mirror then shows assets.guesty.com URLs, so onlyOurPhotos can't see they are ours). That set is
 *  recognised by its captions: every live picture carries, in order, the non-empty caption that import wrote. A set
 *  someone reordered, re-captioned, added to or trimmed by hand does not match, so it is left for a person. */
export function sameAsImport(pictures: unknown, captions: string[]): boolean {
  if (!Array.isArray(pictures) || !pictures.length || pictures.length !== captions.length) return false
  if (captions.some(c => !String(c || '').trim())) return false
  return pictures.every((p: any, i: number) => String(p?.caption || '').trim() === String(captions[i]).trim())
}
/** Long edge for a replace upload: big originals are scaled down to this (Guesty's per-file limit). */
export const REPLACE_LONG_EDGE = 3000

/** guesty_listing_create (Jon 2026-12-12, Bunkhouse): one new Guesty listing for a unit being onboarded. ACTIVE so
 *  Breezeway imports it, no channels, no price, and the calendar is closed from today to blockUntil so nothing can
 *  be booked before launch. The combo link between listings (Capri 115/116 style) is not set here: Guesty's API
 *  does not show it, so it stays a person's one setting until the API is confirmed. */
export type GlArgs = { nickname: string; title: string; street: string; unit: string; city: string; state: string; zipcode: string; country: string
  accommodates: number; bedrooms: number; bathrooms: number; propertyType: string; tags: string[]; blockUntil: string; basePrice?: number
  /** the onboarding record this unit belongs to: the new listing is linked to it and marked as a Guesty skeleton (Jon 12-17) */
  onboardCode?: string; onboardUnit?: string }
export const GL_PROPERTY_TYPES = ['Apartment', 'House', 'Condominium', 'Townhouse', 'Loft', 'Villa', 'Bungalow', 'Cottage', 'Guesthouse', 'Other']
export const GL_MAX_BLOCK_DAYS = 400
/** Optional starting nightly base rate in USD (Jon 2026-12-12: "set base rate at 1000 for now"). Whole dollars, 25-5000. */
export const GL_MIN_BASE = 25, GL_MAX_BASE = 5000, GL_MAX_CLEANING = 1000
/** A price row only runs on a listing whose calendar stays shut until the team opens it (Jon 12-17). */
export function glPriceRefusal(p: { basePrice?: number; cleaningFee?: number; calendarBlocked?: true }, l: any): string | null {
  if (p.basePrice === undefined && p.cleaningFee === undefined) return null
  if (p.calendarBlocked || l?.calendarRules?.defaultAvailability === 'BLOCKED') return null
  return 'prices only change on a listing whose calendar default is BLOCKED; add calendarBlocked:true to this row'
}
/** The PUT /listings body for the price fields. Guesty may replace `prices` whole on PUT (Vic), so every other
 *  price field the listing already has is sent back unchanged (stamps left out); only the two named fields move. */
export function glPriceBody(p: { basePrice?: number; cleaningFee?: number }, l: any) {
  const keep: Record<string, any> = {}
  for (const [k, v] of Object.entries(l?.prices || {})) if (!/^(updatedAt|updatedBy|createdAt|_id)$/.test(k) && v !== undefined) keep[k] = v
  return { prices: { ...keep, currency: l?.prices?.currency || 'USD', ...(p.basePrice !== undefined ? { basePrice: p.basePrice } : {}), ...(p.cleaningFee !== undefined ? { cleaningFee: p.cleaningFee } : {}) } }
}
/** The listing's price fields other than basePrice / cleaningFee, minus stamps: compared before and after a price write. */
export function glPricesPrint(l: any): string {
  const strip = (v: any): any => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().filter(k => !/^(updatedAt|updatedBy|createdAt|basePrice|cleaningFee)$/.test(k)).map(k => [k, strip(v[k])])) : v
  return JSON.stringify(strip(l?.prices || {}))
}
/** Non-zero price extras on a listing (deposit, extra-person fee, ...), for the dry run and Jon's card. */
export function glPriceExtras(l: any): Record<string, any> {
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(l?.prices || {})) if (!/^(updatedAt|updatedBy|createdAt|_id|currency|basePrice|cleaningFee)$/.test(k) && v !== null && v !== 0 && v !== false && !(typeof v === 'object' && !Object.keys(v as any).length)) out[k] = v
  return out
}
const GL_TEXT = /^[A-Za-z0-9 .,#'&+\/-]+$/
/** Same nickname, ignoring case and spacing: the duplicate check. */
export const glNickKey = (n: string) => String(n || '').toLowerCase().replace(/\s+/g, ' ').trim()
/** The Guesty POST /listings body. Always tagged onboarding; never channels or photos, and a price only when basePrice is given. Active (Breezeway imports it) but
 *  isListed false, so no booking site lists it while the calendar is still being closed (Vic); listing it is part of launch. */
export function glBody(a: GlArgs) {
  const full = `${a.street}${a.unit ? ' ' + a.unit : ''}, ${a.city}, ${a.state} ${a.zipcode}, ${a.country}`
  return { nickname: a.nickname, title: a.title, propertyType: a.propertyType, roomType: 'Entire home/apt', accommodates: a.accommodates, bedrooms: a.bedrooms, bathrooms: a.bathrooms,
    address: { full, street: a.street, ...(a.unit ? { apt: a.unit } : {}), city: a.city, state: a.state, zipcode: a.zipcode, country: a.country },
    ...(a.basePrice ? { prices: { basePrice: a.basePrice, currency: 'USD' } } : {}),
    timezone: 'America/New_York', tags: Array.from(new Set(['onboarding', ...a.tags])), active: true, isListed: false }
}
/** The fields guesty_listing_set may change on an onboarding listing. Never channels, prices or photos; the calendar only
 *  toward closed (calendarBlocked). */
export type GlPatch = { isListed?: boolean; bedrooms?: number; bathrooms?: number; accommodates?: number; active?: false
  /** Jon 12-29 ("change the internal name/nickname to W 1406"): Guesty's internal nickname only, never the public title. */
  nickname?: string
  /** Jon 12-14: a new listing stays closed until the team opens it by hand. true = Guesty's calendar default becomes
   *  BLOCKED (nights nobody opened stay shut). Only ever true: opening the default is a person's call, never an op. */
  calendarBlocked?: true
  /** Jon 12-17 (onboarding launch): a starting nightly base rate and the guest cleaning fee, whole dollars. Real prices
   *  come from PriceLabs later. The runner refuses unless the calendar default is BLOCKED (already, or in this row). */
  basePrice?: number; cleaningFee?: number
  /** Jon 12-31 ("if there's some things that we can get done, let's just do it", the ops by-hand list): the unit's size in
   *  square feet, the default check-in time ("16:00") and the Wi-Fi NETWORK NAME. Never the Wi-Fi password: a secret is
   *  never written by an op, so a password stays a person's job in Guesty. */
  areaSquareFeet?: number; defaultCheckInTime?: string; wifiName?: string
  address?: { full: string; street: string; apt?: string; city: string; state: string; zipcode: string; country: string } }
/** Does Guesty's copy now show every patched field? Returns the fields that still differ. */
export function glPatchMismatch(p: GlPatch, l: any): string[] {
  const out: string[] = []
  for (const k of ['isListed', 'bedrooms', 'bathrooms', 'accommodates', 'active', 'nickname'] as const) if (p[k] !== undefined && l?.[k] !== p[k]) out.push(k)
  if (p.address && String(l?.address?.street || '') !== p.address.street) out.push('address')
  if (p.calendarBlocked && l?.calendarRules?.defaultAvailability !== 'BLOCKED') out.push('calendarBlocked')
  if (p.basePrice !== undefined && Number(l?.prices?.basePrice) !== p.basePrice) out.push('basePrice')
  if (p.cleaningFee !== undefined && Number(l?.prices?.cleaningFee) !== p.cleaningFee) out.push('cleaningFee')
  if (p.areaSquareFeet !== undefined && Number(l?.areaSquareFeet) !== p.areaSquareFeet) out.push('areaSquareFeet')
  if (p.defaultCheckInTime !== undefined && String(l?.defaultCheckInTime || '').slice(0, 5) !== p.defaultCheckInTime) out.push('defaultCheckInTime')
  if (p.wifiName !== undefined && String(l?.wifiName || '') !== p.wifiName) out.push('wifiName')
  return out
}
/** Guesty PUT /listings/{id}/availability-settings body that makes nights nobody opened stay closed. Only this one key
 *  is sent; glRulesPrint is compared before and after so a full-replace reading of the endpoint can't pass silently. */
export const GL_BLOCKED_BODY = { calendarRules: { defaultAvailability: 'BLOCKED' } } as const
/** The calendar rules other than default availability, minus Guesty's updatedAt/updatedBy stamps. */
export function glRulesPrint(l: any): string {
  const strip = (v: any): any => Array.isArray(v) ? v.map(strip) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().filter(k => !/^(updatedAt|updatedBy|defaultAvailability.*)$/.test(k)).map(k => [k, strip(v[k])])) : v
  return JSON.stringify(strip(l?.calendarRules || {}))
}
/** ARCHIVE A MISTAKEN LISTING (Jon 2026-12-14, "delete them": two intake-made duplicates). guesty_listing_set
 *  { active: false } and nothing else. Guesty's open API has no listing delete, so this deactivates. Refused unless the
 *  listing is new (created in the last GL_ARCHIVE_MAX_DAYS days), unlisted, on no channel, has never had a reservation,
 *  and no onboarding record links it (the real units stay untouched). */
export const GL_ARCHIVE_MAX_DAYS = 30
// Guesty ignores a bare {active:false} on PUT /listings (Dec 14: rows 221/222 read back active). Its documented
// deactivate body switches the PMS side and automations off in the same PUT; sending it whole is what makes it take.
export function glArchiveBody() {
  const off = { active: false }
  return {
    active: false,
    pms: {
      active: false,
      automation: { hooks: off, answeringMachine: off, calendarSmartRules: off, autoReviews: off, autoList: off, autoPricing: off, homeAutomation: { buzzer: off } },
      cleaningStatus: off,
    },
    receptionistsService: off,
    postBookingService: { monitorReservations: false, manualWork: false, findServiceProvider: false, handleEmergencies: false, reservationTask: false },
  }
}

export function glArchiveRefusal(l: any, reservations: number | null, linkedBy: string[], nowMs: number): string | null {
  const made = Date.parse(String(l?.createdAt || ''))
  if (!Number.isFinite(made) || (nowMs - made) / 86400000 > GL_ARCHIVE_MAX_DAYS) return `only listings created in the last ${GL_ARCHIVE_MAX_DAYS} days can be archived here`
  if (l?.isListed === true) return 'listing is listed; it must be unlisted first'
  const ch = (Array.isArray(l?.integrations) ? l.integrations : []).filter((x: any) => x && (x.platform || x._id))
  if (ch.length) return `listing is connected to ${ch.length} channel(s); archive refused`
  if (reservations === null) return 'could not confirm the listing has no reservations; archive refused'
  if (reservations > 0) return `listing has ${reservations} reservation(s); archive refused`
  if (linkedBy.length) return 'an onboarding record links this listing; archive refused'
  return null
}
/** guesty_listing_update (Jon 2026-12-13: "optimize it in lighthouse and it should push to Guesty"). A Jon-approved
 *  copy fix on a LIVE listing: title and description sections (set, or find/replace inside them), amenities add or
 *  remove, accommodates, and the unit number in the address (Eve/Lola 12-13: Elser 4102's address said 2403, so guests
 *  go to the wrong door), and the house rules text (Ray/Jon 12-18: short rules, at most 600 characters, no 4+ digit runs
 *  so no door codes). Never prices, channels, photos, the calendar, or any other part of the address. The dry run
 *  returns the before/after diff; a live run refuses when a find is no longer in Guesty's text (the copy changed
 *  since review), writes, then reads Guesty back. */
export const LU_SECTIONS = ['summary', 'space', 'access', 'neighborhood', 'transit', 'notes', 'houseRules'] as const
export type LuSection = typeof LU_SECTIONS[number]
export type LuField = 'title' | LuSection
export const LU_FIELDS: readonly LuField[] = ['title', ...LU_SECTIONS]
export const LU_MAX_TITLE = 100, LU_MAX_SECTION = 5000, LU_MAX_RULES = 600, LU_MAX_REPLACE = 20, LU_MAX_AMENITY_CHANGES = 30
export type LuReplace = { field: LuField; find: string; with: string; all: boolean }
export type LuArgs = { listingId: string; set: Partial<Record<LuField, string>>; replace: LuReplace[]; amenitiesAdd: string[]; amenitiesRemove: string[]; accommodates?: number; unit?: string; minNights?: number }
/** Minimum stay (Jon 12-27, Amrit 1101: "bring it down to a one week minimum"): Guesty terms.minNights, 1-90 nights. */
export const LU_MAX_MIN_NIGHTS = 90
export type LuLive = { title: string; sections: Partial<Record<LuSection, string>>; amenities: string[]; accommodates: number | null; address?: Record<string, any> | null; terms?: Record<string, any> | null }
export type LuChange = { field: string; before: string; after: string }

function cleanLu(o: any): { ok: true; args: LuArgs } | { ok: false; error: string } {
  const listingId = s(o.listingId)
  if (!/^[a-f0-9]{24}$/.test(listingId)) return { ok: false, error: 'listingId must be a 24-character Guesty id' }
  for (const k of ['price', 'prices', 'basePrice', 'cleaningFee', 'pictures', 'photos', 'address', 'houseRules', 'calendar', 'channels', 'isListed', 'active']) if (o[k] !== undefined) return { ok: false, error: `${k} cannot be changed by this op` }
  const set: Partial<Record<LuField, string>> = {}
  const inSet = o.set && typeof o.set === 'object' && !Array.isArray(o.set) ? o.set : {}
  for (const k of Object.keys(inSet)) {
    if (!(LU_FIELDS as readonly string[]).includes(k)) return { ok: false, error: `set.${k}: only ${LU_FIELDS.join(', ')}` }
    const v = s(inSet[k])
    if (!v) return { ok: false, error: `set.${k} is empty` }
    if (v.length > (k === 'title' ? LU_MAX_TITLE : k === 'houseRules' ? LU_MAX_RULES : LU_MAX_SECTION) || /[<>]/.test(v)) return { ok: false, error: `set.${k} is too long or has < >` }
    if (k === 'houseRules' && /\d{4,}/.test(v)) return { ok: false, error: 'set.houseRules: no runs of 4+ digits (codes never go in house rules)' }
    set[k as LuField] = v
  }
  const inRep = Array.isArray(o.replace) ? o.replace : []
  if (inRep.length > LU_MAX_REPLACE) return { ok: false, error: `up to ${LU_MAX_REPLACE} replacements per row` }
  const replace: LuReplace[] = []
  for (const r of inRep) {
    const field = s(r?.field) as LuField, find = typeof r?.find === 'string' ? r.find : '', w = typeof r?.with === 'string' ? r.with : null
    if (!(LU_FIELDS as readonly string[]).includes(field)) return { ok: false, error: `replace.field must be one of ${LU_FIELDS.join(', ')}` }
    if (set[field] !== undefined) return { ok: false, error: `${field} is both set and replaced; pick one` }
    if (!find.trim() || find.length > 1000) return { ok: false, error: 'replace.find is empty or over 1000 characters' }
    if (w === null || w.length > 2000 || /[<>]/.test(w)) return { ok: false, error: 'replace.with is missing, over 2000 characters, or has < >' }
    if (field === 'houseRules' && /\d{4,}/.test(w)) return { ok: false, error: 'replace.with: no runs of 4+ digits in house rules' }
    replace.push({ field, find, with: w, all: r?.all === true })
  }
  const list = (x: any) => (Array.isArray(x) ? x.map((y: any) => s(y)).filter(Boolean) : [])
  const amenitiesAdd = list(o.amenitiesAdd), amenitiesRemove = list(o.amenitiesRemove)
  if (amenitiesAdd.length + amenitiesRemove.length > LU_MAX_AMENITY_CHANGES) return { ok: false, error: `up to ${LU_MAX_AMENITY_CHANGES} amenity changes per row` }
  if ([...amenitiesAdd, ...amenitiesRemove].some(x => x.length > 60 || /[<>]/.test(x))) return { ok: false, error: 'amenity names: short plain text' }
  const lower = new Set(amenitiesAdd.map(x => x.toLowerCase()))
  if (amenitiesRemove.some(x => lower.has(x.toLowerCase()))) return { ok: false, error: 'an amenity is both added and removed' }
  let accommodates: number | undefined
  if (o.accommodates !== undefined) { const v = typeof o.accommodates === 'number' ? o.accommodates : Number(s(o.accommodates) || NaN); if (!Number.isInteger(v) || v < 1 || v > 30) return { ok: false, error: 'accommodates must be a whole number 1-30' }; accommodates = v }
  let unit: string | undefined
  // unit '' removes the unit number and keeps the building address (Jon 12-13: "just remove it and keep the building address").
  if (o.unit !== undefined) { const v = s(o.unit); if (v !== '' && !/^[A-Za-z0-9][A-Za-z0-9-]{0,9}$/.test(v)) return { ok: false, error: 'unit must be 1-10 letters, digits or dashes (the apartment number only), or empty to remove it' }; unit = v }
  let minNights: number | undefined
  if (o.minNights !== undefined) { const v = typeof o.minNights === 'number' ? o.minNights : Number(s(o.minNights) || NaN); if (!Number.isInteger(v) || v < 1 || v > LU_MAX_MIN_NIGHTS) return { ok: false, error: `minNights must be a whole number 1-${LU_MAX_MIN_NIGHTS}` }; minNights = v }
  if (!Object.keys(set).length && !replace.length && !amenitiesAdd.length && !amenitiesRemove.length && accommodates === undefined && unit === undefined && minNights === undefined) return { ok: false, error: 'nothing to change: give set, replace, amenitiesAdd, amenitiesRemove, accommodates, unit or minNights' }
  return { ok: true, args: { listingId, set, replace, amenitiesAdd, amenitiesRemove, ...(accommodates !== undefined ? { accommodates } : {}), ...(unit !== undefined ? { unit } : {}), ...(minNights !== undefined ? { minNights } : {}) } }
}

/** guesty_listing_photos_reorder (Ray/Jon 2026-12-13: every Elser listing shows the pool, or a building shot with the
 *  pool, in its first 5 photos). Moves a few of a LIVE listing's own photos to new places. It never
 *  deletes, uploads or swaps a photo (captions: by picture id only, below), and the count must be the same after. A move names its photo by
 *  Guesty picture id or by a caption match (case ignored, must hit exactly one photo). toIndex is 1-based (#1 = cover).
 *  The dry run returns the first 10 before and after; a live run PUTs the listing's own picture objects, reordered
 *  (the write the Lighthouse photo-order route uses), and reads the listing back. */
export const PR_MAX_MOVES = 10, PR_MAX_INDEX = 100, PR_SHOW = 10
export type PrMove = { pictureId?: string; caption?: string; toIndex: number }
export type PrCaption = { pictureId: string; caption: string }
export type PrArgs = { listingId: string; moves: PrMove[]; captions?: PrCaption[]; remove?: string[]; expectCount?: number }
/** REMOVE (Jon 12-27, Amrit 1101: an owner's closet shown, plus near-duplicate angles). A row may take off up to
 *  PR_MAX_REMOVE of a LIVE listing's own photos, by picture id only. It must carry expectCount = the photo count its
 *  dry run saw (a live row refuses without it, or when the count changed), and at least PR_MIN_LEFT photos stay. */
export const PR_MAX_REMOVE = 25, PR_MIN_LEFT = 15
export const PR_MAX_CAPTION = 250
export type PrPic = { id: string; caption: string }
export type PrRow = { n: number; id: string; caption: string }

function cleanPr(o: any): { ok: true; args: PrArgs } | { ok: false; error: string } {
  const listingId = s(o.listingId)
  if (!/^[a-f0-9]{24}$/.test(listingId)) return { ok: false, error: 'listingId must be a 24-character Guesty id' }
  for (const k of ['pictures', 'photos', 'delete', 'upload', 'add', 'url', 'original', 'order']) if (o[k] !== undefined) return { ok: false, error: `${k}: this op only moves, re-captions or removes photos already on the listing` }
  const inRemove = o.remove === undefined ? [] : o.remove
  if (!Array.isArray(inRemove) || inRemove.length > PR_MAX_REMOVE) return { ok: false, error: `remove: a list of up to ${PR_MAX_REMOVE} picture ids` }
  const remove: string[] = []
  for (const x of inRemove) {
    const id = s(x)
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) return { ok: false, error: 'remove names each photo by its Guesty picture id' }
    if (remove.includes(id)) return { ok: false, error: `photo ${id} is removed twice` }
    remove.push(id)
  }
  let expectCount: number | undefined
  if (o.expectCount !== undefined) { const v = Number(o.expectCount); if (!Number.isInteger(v) || v < 1 || v > 500) return { ok: false, error: 'expectCount is the photo count the dry run saw' }; expectCount = v }
  const inMoves = Array.isArray(o.moves) ? o.moves : []
  // CAPTIONS (Ray/Jon 12-18, Amrit 1101: three captions said "two twin beds" after the beds were fixed). A row may
  // re-caption up to 10 of the listing's own photos, by picture id only, with or without moves. Plain text: no < >,
  // no 4+ digit runs (a caption is guest-facing; never a code).
  const inCaps = Array.isArray(o.captions) ? o.captions : []
  if (inCaps.length > PR_MAX_MOVES) return { ok: false, error: `captions: at most ${PR_MAX_MOVES} per row` }
  const captions: PrCaption[] = []
  for (const c of inCaps) {
    const pictureId = s(c?.pictureId), caption = s(c?.caption).trim()
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(pictureId)) return { ok: false, error: 'each caption names its photo by pictureId' }
    if (!caption || caption.length > PR_MAX_CAPTION) return { ok: false, error: `caption: 1-${PR_MAX_CAPTION} characters` }
    if (/[<>]/.test(caption) || /\d{4,}/.test(caption)) return { ok: false, error: 'caption: plain words only (no < >, no 4+ digit numbers)' }
    if (captions.some(x => x.pictureId === pictureId)) return { ok: false, error: `photo ${pictureId} is captioned twice` }
    captions.push({ pictureId, caption })
  }
  if ((!inMoves.length && !captions.length && !remove.length) || inMoves.length > PR_MAX_MOVES) return { ok: false, error: `moves: 0-${PR_MAX_MOVES} per row, and a row needs moves, captions or remove` }
  if (captions.some(c => remove.includes(c.pictureId))) return { ok: false, error: 'a removed photo cannot also be re-captioned' }
  if (inMoves.some((m: any) => m && remove.includes(s(m.pictureId)))) return { ok: false, error: 'a removed photo cannot also be moved' }
  const moves: PrMove[] = []
  for (const m of inMoves) {
    if (!m || typeof m !== 'object') return { ok: false, error: 'each move is { pictureId or caption, toIndex }' }
    const pictureId = s(m.pictureId), caption = s(m.caption)
    if (!!pictureId === !!caption) return { ok: false, error: 'each move names its photo by pictureId OR caption (one of them)' }
    if (pictureId && !/^[A-Za-z0-9_-]{6,64}$/.test(pictureId)) return { ok: false, error: 'pictureId must be a Guesty picture id' }
    if (caption && (caption.length > 200 || /[<>]/.test(caption))) return { ok: false, error: 'caption match is over 200 characters or has < >' }
    const toIndex = typeof m.toIndex === 'number' ? m.toIndex : Number(s(m.toIndex) || NaN)
    if (!Number.isInteger(toIndex) || toIndex < 1 || toIndex > PR_MAX_INDEX) return { ok: false, error: `toIndex is the new place, 1 (cover) to ${PR_MAX_INDEX}` }
    moves.push({ ...(pictureId ? { pictureId } : { caption }), toIndex })
  }
  if (new Set(moves.map(m => m.toIndex)).size !== moves.length) return { ok: false, error: 'two moves go to the same place' }
  return { ok: true, args: { listingId, moves, ...(captions.length ? { captions } : {}), ...(remove.length ? { remove } : {}), ...(expectCount !== undefined ? { expectCount } : {}) } }
}

/** The photos left after a remove. Refuses (never guesses) an id not on the listing, a live row without expectCount
 *  or whose count changed since the dry run, and a result under PR_MIN_LEFT. Pure. */
export function prRemovePlan(remove: string[] | undefined, pics: PrPic[], expectCount: number | undefined, dry: boolean):
  { ok: true; left: PrPic[]; removed: PrRow[] } | { ok: false; error: string } {
  const ids = remove || []
  if (!ids.length) return { ok: true, left: pics, removed: [] }
  if (new Set(pics.map(p => p.id)).size !== pics.length || pics.some(p => !p.id)) return { ok: false, error: 'Guesty returned photos without unique ids; fix by hand' }
  if (!dry && expectCount === undefined) return { ok: false, error: `a live remove needs expectCount = the photo count its dry run saw (${pics.length} now)` }
  if (expectCount !== undefined && expectCount !== pics.length) return { ok: false, error: `the listing has ${pics.length} photos, not the ${expectCount} the dry run saw; dry-run again and check it` }
  const missing = ids.filter(id => !pics.some(p => p.id === id))
  if (missing.length) return { ok: false, error: 'not on this listing: ' + missing.join(', ') }
  const drop = new Set(ids)
  const left = pics.filter(p => !drop.has(p.id))
  if (left.length < PR_MIN_LEFT) return { ok: false, error: `only ${left.length} photos would be left; at least ${PR_MIN_LEFT} stay` }
  const removed = pics.map((p, i) => ({ n: i + 1, id: p.id, caption: p.caption.slice(0, 80) })).filter(r => drop.has(r.id))
  return { ok: true, left, removed }
}

/** The new order of every photo id. Refuses (never guesses) when a photo is not found, a caption matches more than
 *  one photo, the same photo is moved twice, or a place is past the end. Moved photos land exactly at their
 *  toIndex; the rest keep their order around them. Pure. */
export function prPlan(moves: PrMove[], pics: PrPic[]): { ok: true; order: string[]; changed: boolean; before: PrRow[]; after: PrRow[] } | { ok: false; error: string } {
  if (!pics.length) return { ok: false, error: 'the listing has no photos' }
  if (new Set(pics.map(p => p.id)).size !== pics.length || pics.some(p => !p.id)) return { ok: false, error: 'Guesty returned photos without unique ids; fix by hand' }
  // Captions-only rows (no moves) pass through after the unique-id check, so the PUT can never send one photo twice (Vic).
  if (!moves.length) { const rows = pics.slice(0, PR_SHOW).map((p, i) => ({ n: i + 1, id: p.id, caption: p.caption.slice(0, 80) })); return { ok: true, order: pics.map(p => p.id), changed: false, before: rows, after: rows } }
  const at = new Map<number, string>()
  const picked = new Set<string>()
  for (const m of moves) {
    let id = ''
    if (m.pictureId) {
      if (!pics.some(p => p.id === m.pictureId)) return { ok: false, error: `photo ${m.pictureId} is not on this listing` }
      id = m.pictureId
    } else {
      const q = String(m.caption).toLowerCase()
      const hits = pics.filter(p => p.caption.toLowerCase().includes(q))
      if (hits.length !== 1) return { ok: false, error: `caption "${String(m.caption).slice(0, 60)}" matches ${hits.length} photos; use a longer caption or the pictureId` }
      id = hits[0].id
    }
    if (picked.has(id)) return { ok: false, error: `the same photo is moved twice (${id})` }
    if (m.toIndex > pics.length) return { ok: false, error: `toIndex ${m.toIndex} is past the last photo (#${pics.length})` }
    picked.add(id); at.set(m.toIndex, id)
  }
  const rest = pics.map(p => p.id).filter(id => !picked.has(id))
  const order: string[] = []
  for (let n = 1; n <= pics.length; n++) order.push(at.get(n) ?? (rest.shift() as string))
  const cap = new Map(pics.map(p => [p.id, p.caption]))
  const rows = (ids: string[]) => ids.slice(0, PR_SHOW).map((id, i) => ({ n: i + 1, id, caption: String(cap.get(id) || '').slice(0, 80) }))
  const was = pics.map(p => p.id)
  return { ok: true, order, changed: order.some((id, i) => id !== was[i]), before: rows(was), after: rows(order) }
}

/** The caption changes against the live photos: refuses an id not on the listing; drops ones already equal. Pure. */
export function prCaptionPlan(captions: PrCaption[] | undefined, pics: PrPic[]): { ok: true; changes: { id: string; n: number; before: string; after: string }[] } | { ok: false; error: string } {
  const changes: { id: string; n: number; before: string; after: string }[] = []
  for (const c of captions || []) {
    const i = pics.findIndex(p => p.id === c.pictureId)
    if (i < 0) return { ok: false, error: `photo ${c.pictureId} is not on this listing` }
    if (pics[i].caption !== c.caption) changes.push({ id: c.pictureId, n: i + 1, before: pics[i].caption, after: c.caption })
  }
  return { ok: true, changes }
}

/** Read-back: the listing's photo ids now, against the wanted order. Same count, same photos, same order. */
export function prMismatch(want: string[], got: string[]): string | null {
  if (got.length !== want.length) return `photo count changed: ${want.length} wanted, ${got.length} now`
  const w = new Set(want)
  if (got.some(id => !w.has(id))) return 'the photos on the listing are not the same set'
  const i = got.findIndex((id, k) => id !== want[k])
  return i < 0 ? null : `order differs from #${i + 1}`
}

/** The text after the change, from Guesty's live copy. Refuses (never guesses) when a find is not in the live text,
 *  or is there more than once without all:true. Amenities: names are matched without case; the caller translates
 *  adds into Guesty's spelling first (resolveAmenity). Pure. */
/** The address with only the unit changed: apt, and the same number inside `full` right after the street. Every other
 *  key (street, city, zip, lat/lng…) is sent back as Guesty has it. Refuses when `full` is not "<street> <apt>, …". */
export function luUnitAddress(addr: Record<string, any> | null | undefined, unit: string): { ok: true; address: Record<string, any> | null; before: string; after: string } | { ok: false; error: string } {
  if (!addr || typeof addr !== 'object') return { ok: false, error: 'the listing has no address in Guesty to fix' }
  const street = String(addr.street || '').trim(), full = String(addr.full || ''), old = String(addr.apt || '').trim()
  if (!street || !full) return { ok: false, error: 'the Guesty address has no street or full line; fix it by hand' }
  const at = (u: string) => street + (u ? ' ' + u : '') + ','
  if (old === unit && full.includes(at(unit))) return { ok: true, address: null, before: full, after: full }
  const find = at(old)
  const n = full.split(find).length - 1
  // REMOVE when apt and full disagree (Eve/Lola 12-14, Capri 101/102: apt "Capri 102", full "… Capri 115, …"): the
  // copied unit sits between the street and the first comma. Only for removal, and only a short unit-like piece.
  if (n !== 1 && unit === '' && full.startsWith(street + ' ')) {
    const rest = full.slice(street.length + 1), c = rest.indexOf(',')
    const piece = c > 0 ? rest.slice(0, c).trim() : ''
    if (piece && piece.length <= 24 && /^[A-Za-z0-9#][A-Za-z0-9 #-]*$/.test(piece) && /\d/.test(piece)
      && ![addr.city, addr.zipcode].some(v => v && piece.toLowerCase().includes(String(v).toLowerCase()))) {  // never cut a city or zip (Vic)
      const next = street + rest.slice(c)
      return { ok: true, address: { ...addr, apt: '', full: next }, before: full, after: next }
    }
  }
  // REMOVE when Guesty wrote the street short and the unit with a marker (Salato 303 12-14: street "305 Briny Avenue",
  // full "305 Briny Ave #303, …", apt "Unit 303"): strip only an explicit "#303" / "Unit 303" / "Apt 3B" ending of
  // the first part of `full`. Nothing else in the line moves.
  if (n !== 1 && unit === '') {
    const c = full.indexOf(','), head = c > 0 ? full.slice(0, c) : ''
    // the street as Guesty shortened it: same words in order, each one the start of the street's word ("Ave" for "Avenue")
    const sw = street.toLowerCase().split(/\s+/)
    const isStreet = (t: string) => { const w = t.toLowerCase().replace(/\./g, '').split(/\s+/); return w.length === sw.length && w.every((x, i) => !!x && (/\d/.test(x) || /\d/.test(sw[i]) ? x === sw[i] : sw[i].startsWith(x))) }  // numbers match whole (Vic)
    const m = /^(.*\S)\s+(?:#\s?|(?:unit|apt|apartment|suite|ste)\.?\s+#?)[A-Za-z0-9-]{1,10}$/i.exec(head)
    if (m && isStreet(m[1])) { const next = m[1] + full.slice(c); return { ok: true, address: { ...addr, apt: '', full: next }, before: full, after: next } }
    if (old && isStreet(head)) return { ok: true, address: { ...addr, apt: '' }, before: full, after: full }
  }
  if (n !== 1) return { ok: false, error: `the full address is not "${street}${old ? ' ' + old : ''}, …" exactly once; fix it by hand` }
  const next = full.replace(find, at(unit))
  return { ok: true, address: { ...addr, apt: unit, full: next }, before: full, after: next }
}

export function luPlan(a: LuArgs, live: LuLive): { ok: true; text: Partial<Record<LuField, string>>; amenities: string[] | null; accommodates: number | null; address: Record<string, any> | null; terms: Record<string, any> | null; changes: LuChange[] } | { ok: false; error: string } {
  const now = (f: LuField) => String((f === 'title' ? live.title : live.sections[f as LuSection]) || '')
  const text: Partial<Record<LuField, string>> = { ...a.set }
  for (const r of a.replace) {
    const cur = text[r.field] ?? now(r.field)
    const n = cur.split(r.find).length - 1
    if (n === 0) return { ok: false, error: `"${r.find.slice(0, 60)}" is not in the live ${r.field}; the copy changed since review` }
    if (n > 1 && !r.all) return { ok: false, error: `"${r.find.slice(0, 60)}" is in the live ${r.field} ${n} times; queue with all:true or a longer find` }
    text[r.field] = cur.split(r.find).join(r.with)
  }
  const changes: LuChange[] = []
  for (const f of LU_FIELDS) {
    const v = text[f]
    if (v === undefined) continue
    const cap = f === 'title' ? LU_MAX_TITLE : f === 'houseRules' ? LU_MAX_RULES : LU_MAX_SECTION
    if (v.length > cap) return { ok: false, error: `${f} would be over ${cap} characters` }
    if (f === 'houseRules' && /\d{4,}/.test(v)) return { ok: false, error: 'houseRules would hold a run of 4+ digits; set the whole text instead' }
    if (v.trim() === now(f).trim()) { delete text[f]; continue }
    changes.push({ field: f, before: now(f), after: v })
  }
  let amenities: string[] | null = null
  if (a.amenitiesAdd.length || a.amenitiesRemove.length) {
    const missing = a.amenitiesRemove.filter(x => !live.amenities.some(y => y.toLowerCase() === x.toLowerCase()))
    if (missing.length) return { ok: false, error: 'not on the listing, so cannot be removed (check Guesty\'s spelling): ' + missing.join(', ') }
    const drop = new Set(a.amenitiesRemove.map(x => x.toLowerCase()))
    const next = live.amenities.filter(x => !drop.has(x.toLowerCase()))
    for (const x of a.amenitiesAdd) if (!next.some(y => y.toLowerCase() === x.toLowerCase())) next.push(x)
    const added = next.filter(x => !live.amenities.some(y => y.toLowerCase() === x.toLowerCase()))
    const removed = live.amenities.filter(x => !next.some(y => y.toLowerCase() === x.toLowerCase()))
    if (added.length || removed.length) { amenities = next; changes.push({ field: 'amenities', before: removed.length ? 'remove: ' + removed.join(', ') : '', after: added.length ? 'add: ' + added.join(', ') : '' }) }
  }
  let accommodates: number | null = null
  if (a.accommodates !== undefined && a.accommodates !== live.accommodates) { accommodates = a.accommodates; changes.push({ field: 'accommodates', before: String(live.accommodates ?? ''), after: String(a.accommodates) }) }
  let address: Record<string, any> | null = null
  if (a.unit !== undefined) {
    const u = luUnitAddress(live.address, a.unit)
    if (!u.ok) return u
    if (u.address) { address = u.address; changes.push({ field: 'unit', before: u.before, after: u.after }) }
  }
  // The whole terms object as Guesty has it, with only minNights changed (a PUT may replace terms whole). Unreadable
  // terms refuse, so maxNights is never wiped. A minimum above the live maximum refuses too.
  let terms: Record<string, any> | null = null
  if (a.minNights !== undefined) {
    const lt = live.terms
    if (!lt || typeof lt !== 'object' || Array.isArray(lt)) return { ok: false, error: 'the listing\'s stay terms could not be read from Guesty; minNights not changed' }
    const max = Number(lt.maxNights)
    if (Number.isFinite(max) && max > 0 && a.minNights > max) return { ok: false, error: `minNights ${a.minNights} is above the listing's maximum stay (${max})` }
    if (Number(lt.minNights) !== a.minNights) { terms = { ...lt, minNights: a.minNights }; changes.push({ field: 'minNights', before: String(lt.minNights ?? ''), after: String(a.minNights) }) }
  }
  return { ok: true, text, amenities, accommodates, address, terms, changes }
}

/** A short readable diff for the result row (kept under 8 KB): the common start and end are cut to CTX characters
 *  of context around the part that changed. */
export function luSnippet(before: string, after: string, CTX = 60): { before: string; after: string } {
  let i = 0
  while (i < before.length && i < after.length && before[i] === after[i]) i++
  let j = 0
  while (j < before.length - i && j < after.length - i && before[before.length - 1 - j] === after[after.length - 1 - j]) j++
  const head = i > CTX ? '…' + before.slice(i - CTX, i) : before.slice(0, i)
  const cut = (x: string) => { const mid = x.slice(i, x.length - j); const tail = j > CTX ? x.slice(x.length - j, x.length - j + CTX) + '…' : x.slice(x.length - j); return head + (mid.length > 1200 ? mid.slice(0, 1200) + '…' : mid) + tail }
  return { before: cut(before), after: cut(after) }
}
/** Guesty may replace publicDescription whole on PUT, so the write sends every live key with the changes on top
 *  (Vic 12-13: never wipe house rules). After the write, any key this row did not change must read back the same. */
export function luFullPub(livePub: Record<string, any>, changed: Record<string, string>): Record<string, any> {
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(livePub || {})) if (v !== undefined && v !== null) out[k] = v
  return { ...out, ...changed }
}
export function luUntouchedChanged(before: Record<string, any>, after: Record<string, any>, changed: string[]): string[] {
  const keys = Array.from(new Set([...Object.keys(before || {}), ...Object.keys(after || {})])).filter(k => !changed.includes(k))
  return keys.filter(k => String(before?.[k] ?? '').trim() !== String(after?.[k] ?? '').trim()).map(k => 'untouched ' + k)
}
/** After the write: the fields Guesty's copy still does not show. */
/** UNIT READ-BACK (Vic 12-14 audit, ops 240-250): Guesty rewrites `full` into its own short form ("398 NE 5th St, Miami,
 *  FL 33132, USA"), so an exact match of `full` reads every unit change as not taken. The unit counts as taken when
 *  apt matches, the street key is unchanged, and either `full` matches exactly or, in the first part of `full`: for a
 *  removal, the old unit piece (between the street and the first comma of the old line) is gone; for a new unit, the
 *  unit is there. */
export function luUnitTaken(want: Record<string, any>, live: Record<string, any> | null | undefined, beforeFull: string | null): boolean {
  if (!live) return false
  if (String(live.apt ?? '') !== String(want.apt ?? '')) return false
  if (String(live.full ?? '') === String(want.full ?? '')) return true
  // Guesty keeps `street` as sent but shortens `full` ("398 Northeast 5th Street" → "398 NE 5th St"), so the street
  // is checked on its own key and the unit is looked for in the first part of `full` (before the first comma).
  const norm = (x: any) => String(x ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
  if (want.street != null && norm(live.street) !== norm(want.street)) return false
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const has = (hay: string, needle: string) => !!needle && new RegExp('(^|[^a-z0-9])' + esc(needle) + '(?![a-z0-9])').test(hay)
  const head = norm(live.full).split(',')[0]
  if (!head) return false
  const apt = norm(want.apt)
  if (apt) return has(head, apt)
  const before = norm(beforeFull), street = norm(want.street || live.street)
  if (!street || !before.startsWith(street)) return false
  const comma = before.indexOf(',', street.length)
  const piece = before.slice(street.length, comma < 0 ? undefined : comma).trim()
  return !!piece && !has(head, piece)
}

export function luMismatch(plan: { text: Partial<Record<LuField, string>>; amenities: string[] | null; accommodates: number | null; address?: Record<string, any> | null; terms?: Record<string, any> | null; changes?: LuChange[] }, live: LuLive): string[] {
  const out: string[] = []
  for (const f of Object.keys(plan.text) as LuField[]) { const got = String((f === 'title' ? live.title : live.sections[f as LuSection]) || ''); if (got.trim() !== String(plan.text[f]).trim()) out.push(f) }
  if (plan.amenities) { const want = plan.amenities.map(x => x.toLowerCase()).sort().join('|'), got = live.amenities.map(x => x.toLowerCase()).sort().join('|'); if (want !== got) out.push('amenities') }
  if (plan.accommodates !== null && live.accommodates !== plan.accommodates) out.push('accommodates')
  if (plan.terms) { if (Number(live.terms?.minNights) !== Number(plan.terms.minNights)) out.push('minNights'); else if (String(live.terms?.maxNights ?? '') !== String(plan.terms.maxNights ?? '')) out.push('untouched maxNights') }
  if (plan.address) {
    if (!luUnitTaken(plan.address, live.address, plan.changes?.find(c => c.field === 'unit')?.before ?? null)) out.push('unit')
    else out.push(...luUntouchedChanged(plan.address, live.address || {}, ['apt', 'full']).map(x => x.replace('untouched ', 'untouched address.')))
  }
  return out
}
/** Which unit of an onboarding record gets the listing, and what was there before. Pure: the runner saves. */
export function linkUnit(r: { attach?: { listingId?: string }; home?: { listingId?: string } | null; more?: { uid?: string; listingId?: string }[] }, unit: string, listingId: string, replace: boolean):
  { ok: true; was: string } | { ok: false; error: string } {
  // A record whose owner hasn't filled in the home yet has no first unit: the link's own listing (attach) is enough.
  const target: any = unit === 'main' ? (r.home || (r.attach ? {} : null)) : (r.more || []).find(h => h.uid === unit)
  if (!target) return { ok: false, error: unit === 'main' ? 'record has no first unit' : 'no unit with that uid' }
  const was = String((unit === 'main' ? (target.listingId || r.attach?.listingId) : target.listingId) || '')
  if (was && was !== listingId && !replace) return { ok: false, error: 'unit already has a different listing; queue with replace to change it' }
  target.listingId = listingId
  if (unit === 'main' && r.attach) r.attach.listingId = listingId
  return { ok: true, was }
}
/** blockUntil must be after today and at most GL_MAX_BLOCK_DAYS out (`today` in Eastern). */
export function glBlockRefusal(blockUntil: string, today: string): string | null {
  if (blockUntil <= today) return 'blockUntil must be after today'
  if ((Date.parse(blockUntil) - Date.parse(today)) / 86400000 > GL_MAX_BLOCK_DAYS) return `blockUntil is over ${GL_MAX_BLOCK_DAYS} days out`
  return null
}

/** bz_task (Jon 2026-12-12: an approved Breezeway task made by the server, not by a person's clicks). */
export const BZ_DEPTS = ['maintenance', 'housekeeping', 'inspection'] as const
export type BzDept = typeof BZ_DEPTS[number]
export const BZ_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
export type BzPriority = typeof BZ_PRIORITIES[number]
export const BZ_MAX_DESC = 2000
export const BZ_MAX_DAYS_OUT = 60

const ID = /^[A-Za-z0-9_-]{6,64}$/
/** garden_roles keys (lib/garden people). */
export const GARDEN_ROLES = ['front_desk', 'gm', 'housekeeping', 'maintenance', 'manager', 'owner']
/** What this op may grant: never the hotel owner role, which is only ever set by hand on the Garden team page (Vic). */
export const AGENT_GARDEN_ROLES = GARDEN_ROLES.filter(r => r !== 'owner')
const YMD = /^\d{4}-\d{2}-\d{2}$/
const SLACK_TS = /^\d{9,11}\.\d{6}$/
const s = (x: any) => (typeof x === 'string' ? x.trim() : '')

/** The arguments a row may carry, checked and trimmed. Anything else is refused, never guessed. */
/** Staff roles staff_invite may give (app_roles keys). Never admin, manager or the money/data roles. */
export const SI_ROLES: readonly string[] = ['maintenance', 'ops', 'cs']

export function cleanArgs(op: string, a: any): { ok: true; args: CleanArgs } | { ok: false; error: string } {
  const o = a && typeof a === 'object' && !Array.isArray(a) ? a : {}
  switch (op) {
    case 'review_reply': {
      const reviewId = s(o.reviewId), text = s(o.text)
      if (!ID.test(reviewId)) return { ok: false, error: 'reviewId is missing or malformed' }
      if (!text) return { ok: false, error: 'text is empty' }
      if (text.length > MAX_REPLY_CHARS) return { ok: false, error: `text is over ${MAX_REPLY_CHARS} characters` }
      return { ok: true, args: { op, reviewId, text } }
    }
    case 'agreement_import': {
      const code = s(o.code), fileId = s(o.fileId)
      if (!/^[a-z0-9]{8,40}$/i.test(code)) return { ok: false, error: 'code is missing or malformed' }
      if (!/^[A-Za-z0-9_-]{10,100}$/.test(fileId)) return { ok: false, error: 'fileId (a Drive file id) is missing or malformed' }
      return { ok: true, args: { op, code, fileId, replace: o.replace === true } }
    }
    case 'garden_port': {
      const guestyId = s(o.guestyId)
      if (!/^[a-f0-9]{24}$/i.test(guestyId)) return { ok: false, error: 'guestyId must be a 24-character Guesty id' }
      const paymentType = s(o.paymentType) || undefined
      return { ok: true, args: { op, guestyId, baseFallback: o.baseFallback === true, fromToday: o.fromToday === true, paymentType } }
    }
    case 'garden_reconcile': {
      const room = s(o.room), from = s(o.from), to = s(o.to)
      if (!room || room.length > 40) return { ok: false, error: 'room is missing' }
      if (!YMD.test(from) || !YMD.test(to) || from > to) return { ok: false, error: 'from/to must be YYYY-MM-DD with from <= to' }
      if ((Date.parse(to) - Date.parse(from)) / 86400000 > 60) return { ok: false, error: 'window is over 60 days' }
      return { ok: true, args: { op, room, from, to } }
    }
    case 'garden_status': {
      // Read-only: what Cloudbeds and Guesty show on one room's nights. Changes nothing, dry or not.
      const room = s(o.room), from = s(o.from), to = s(o.to)
      if (!room || room.length > 40) return { ok: false, error: 'room is missing' }
      if (!YMD.test(from) || !YMD.test(to) || from > to) return { ok: false, error: 'from/to must be YYYY-MM-DD with from <= to' }
      if ((Date.parse(to) - Date.parse(from)) / 86400000 > 60) return { ok: false, error: 'window is over 60 days' }
      return { ok: true, args: { op, room, from, to } }
    }
    case 'slack_post': {
      // AN AGENT'S POST FROM THE EVE BOT (Jon 2026-12-14, quiet plan: agents stop posting from his Slack account).
      const channel = s(o.channel), threadTs = s(o.thread_ts || o.threadTs) || null
      if (!/^[CG][A-Z0-9]{8,12}$/.test(channel)) return { ok: false, error: 'channel must be a channel id (C… or G…); no DMs' }
      if (threadTs && !/^\d{9,11}\.\d{6}$/.test(threadTs)) return { ok: false, error: 'thread_ts must look like 1700000000.000100' }
      const l = spLint(String(o.text ?? ''))
      if (!l.ok) return { ok: false, error: l.error }
      return { ok: true, args: { op, channel, text: l.text, threadTs, agent: l.agent, now: o.now === true, refs: o.refs } }
    }
    case 'slack_update':
    case 'slack_delete': {
      // ONE CURRENT VERSION (Jon 2026-12-14: "if you are resending a message with updates, you should delete the old
      // message"). The bot's OWN messages only (checked live in the runner).
      const channel = s(o.channel), ts = s(o.ts), threadTs = s(o.thread_ts || o.threadTs) || null
      if (!/^[CG][A-Z0-9]{8,12}$/.test(channel)) return { ok: false, error: 'channel must be a channel id (C… or G…)' }
      if (!SLACK_TS.test(ts)) return { ok: false, error: 'ts must look like 1700000000.000100' }
      if (threadTs && !SLACK_TS.test(threadTs)) return { ok: false, error: 'thread_ts must look like 1700000000.000100' }
      if (op === 'slack_delete') {
        // agent = the name in the original post's opener ("Carmen"); required under a standing yes (Vic 12-14).
        const agent = s(o.agent).slice(0, 40) || null
        return { ok: true, args: { op, channel, ts, threadTs, agent } }
      }
      const l = spLint(String(o.text ?? ''))
      if (!l.ok) return { ok: false, error: l.error }
      return { ok: true, args: { op: 'slack_update', channel, ts, threadTs, text: l.text, agent: l.agent } }
    }
    case 'slack_join': {
      // The bot adds itself to a PUBLIC channel (scope channels:join). Private channels need a person's /invite.
      const channel = s(o.channel)
      if (!/^C[A-Z0-9]{8,12}$/.test(channel)) return { ok: false, error: 'channel must be a public channel id (C…)' }
      return { ok: true, args: { op, channel } }
    }
    case 'garden_member': {
      // A Garden Hotel login (Jon 2026-12-11: "send Margaux a login to the garden Hotel lighthouse app"). Hotel side only:
      // never a VR role, never the owner's email. The one-time sign-in link is emailed to the person and never stored.
      const email = s(o.email).toLowerCase(), gardenRole = s(o.gardenRole || o.garden_role), name = s(o.name)
      if (!/^[^@\s]{1,64}@[^@\s]{1,100}\.[a-z]{2,}$/i.test(email)) return { ok: false, error: 'email is missing or malformed' }
      if (AGENT_GARDEN_ROLES.indexOf(gardenRole) < 0) return { ok: false, error: `gardenRole must be one of ${AGENT_GARDEN_ROLES.join(', ')}` }
      if (name.length > 80 || /[<>]/.test(name)) return { ok: false, error: 'name is over 80 characters or has < >' }
      return { ok: true, args: { op, email, gardenRole, name } }
    }
    case 'guidebook_retag': {
      // Re-tag one book's photos with the split text tags (Lucy 12-11). Only sections._photoMeta changes; the words never do.
      const bookId = s(o.bookId).toLowerCase()
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(bookId)) return { ok: false, error: 'bookId must be a guidebook uuid' }
      return { ok: true, args: { op, bookId } }
    }
    case 'bz_task': {
      // One Breezeway task on one home. Text only, no HTML; dates within 60 days; at most 3 assignees by Breezeway id.
      // The runner masks door codes in the name and description before the create (lib/briefs/field-recap noCodes).
      // A NEW UNIT BY ITS GUESTY ID (Jon 12-14, Salato 303 onboarding job): Breezeway imports new Guesty listings on its own
      // clock and the homes mirror can lag, so a task may name the Guesty listing instead; the runner finds the home.
      const listingId = s(o.listingId ?? o.guestyListingId)
      if (listingId && !/^[a-f0-9]{24}$/.test(listingId)) return { ok: false, error: 'listingId must be a 24-character Guesty id' }
      const homeId = o.homeId == null && o.home_id == null && listingId ? 0 : Number(o.homeId ?? o.home_id), name = s(o.name), description = s(o.description)
      const department = s(o.department || 'maintenance').toLowerCase() as BzDept
      const priority = s(o.priority || 'normal').toLowerCase() as BzPriority
      const scheduledDate = s(o.scheduledDate ?? o.scheduled_date), dueDate = s(o.dueDate ?? o.due_date) || undefined
      const ids = Array.isArray(o.assigneeIds ?? o.assignees) ? (o.assigneeIds ?? o.assignees) : (o.assigneeId != null ? [o.assigneeId] : [])
      if (!Number.isInteger(homeId) || homeId < 0 || (homeId === 0 && !listingId)) return { ok: false, error: 'homeId (a Breezeway home id) or listingId (a Guesty id) is missing or malformed' }
      if ((BZ_DEPTS as readonly string[]).indexOf(department) < 0) return { ok: false, error: `department must be one of ${BZ_DEPTS.join(', ')}` }
      if ((BZ_PRIORITIES as readonly string[]).indexOf(priority) < 0) return { ok: false, error: `priority must be one of ${BZ_PRIORITIES.join(', ')}` }
      if (!name || name.length > 120 || /[<>]/.test(name)) return { ok: false, error: 'name is empty, over 120 characters, or has < >' }
      if (description.length > BZ_MAX_DESC || /[<>]/.test(description)) return { ok: false, error: `description is over ${BZ_MAX_DESC} characters or has < >` }
      if (!YMD.test(scheduledDate)) return { ok: false, error: 'scheduledDate must be YYYY-MM-DD' }
      if (dueDate && (!YMD.test(dueDate) || dueDate < scheduledDate)) return { ok: false, error: 'dueDate must be YYYY-MM-DD on or after scheduledDate' }
      const assigneeIds = ids.map((x: any) => Number(x))
      if (assigneeIds.length > 3 || assigneeIds.some((x: number) => !Number.isInteger(x) || x <= 0)) return { ok: false, error: 'assigneeIds must be up to 3 Breezeway person ids' }
      return { ok: true, args: { op, homeId, department, name, description, scheduledDate, priority, assigneeIds, ...(dueDate ? { dueDate } : {}), ...(listingId ? { listingId } : {}) } }
    }
    case 'guesty_listing_set': {
      // Jon 2026-12-12: list an onboarding listing (on his calendar), and fix its size/address. Guesty ignored bedrooms
      // and bathrooms on create (Lola's gate scan), so they are set here. The runner refuses any listing not tagged
      // onboarding and never touches channels, prices, photos or the calendar.
      const listingId = s(o.listingId)
      if (!/^[a-f0-9]{24}$/.test(listingId)) return { ok: false, error: 'listingId must be a 24-character Guesty id' }
      const num = (x: any) => (typeof x === 'number' ? x : Number(s(x) || NaN))
      const patch: GlPatch = {}
      if (o.isListed !== undefined) { if (typeof o.isListed !== 'boolean') return { ok: false, error: 'isListed must be true or false' }; patch.isListed = o.isListed }
      if (o.bedrooms !== undefined) { const v = num(o.bedrooms); if (!Number.isInteger(v) || v < 0 || v > 20) return { ok: false, error: 'bedrooms must be a whole number 0-20' }; patch.bedrooms = v }
      if (o.bathrooms !== undefined) { const v = num(o.bathrooms); if (!Number.isFinite(v) || v < 0 || v > 20 || (v * 2) % 1 !== 0) return { ok: false, error: 'bathrooms must be 0-20 in halves' }; patch.bathrooms = v }
      if (o.accommodates !== undefined) { const v = num(o.accommodates); if (!Number.isInteger(v) || v < 1 || v > 30) return { ok: false, error: 'accommodates must be a whole number 1-30' }; patch.accommodates = v }
      if (o.nickname !== undefined) { const v = s(o.nickname).replace(/\s+/g, ' '); if (!v || v.length > 60 || !GL_TEXT.test(v)) return { ok: false, error: 'nickname is empty, over 60 characters, or has unusual characters' }; patch.nickname = v }
      if (o.address !== undefined) {
        const ad = o.address && typeof o.address === 'object' ? o.address : {}
        const street = s(ad.street), apt = s(ad.unit ?? ad.apt), city = s(ad.city), state = s(ad.state), zipcode = s(ad.zipcode ?? ad.zip), country = s(ad.country) || 'United States'
        for (const [k, v, max] of [['street', street, 100], ['city', city, 60], ['state', state, 40], ['country', country, 60]] as const) if (!v || v.length > max || !GL_TEXT.test(v)) return { ok: false, error: `address ${k} is missing, too long, or has unusual characters` }
        if (apt && (apt.length > 30 || !GL_TEXT.test(apt))) return { ok: false, error: 'address unit is too long or has unusual characters' }
        if (!/^\d{5}(-\d{4})?$/.test(zipcode)) return { ok: false, error: 'address zipcode must be a US zip' }
        patch.address = { full: `${street}${apt ? ' ' + apt : ''}, ${city}, ${state} ${zipcode}, ${country}`, street, ...(apt ? { apt } : {}), city, state, zipcode, country }
      }
      if (o.calendarBlocked !== undefined) {
        if (o.calendarBlocked !== true) return { ok: false, error: 'calendarBlocked may only be true; opening the calendar is done by a person' }
        patch.calendarBlocked = true
      }
      if (o.basePrice !== undefined) { const v = num(o.basePrice); if (!Number.isInteger(v) || v < GL_MIN_BASE || v > GL_MAX_BASE) return { ok: false, error: `basePrice must be whole dollars ${GL_MIN_BASE}-${GL_MAX_BASE}` }; patch.basePrice = v }
      if (o.cleaningFee !== undefined) { const v = num(o.cleaningFee); if (!Number.isInteger(v) || v < 0 || v > GL_MAX_CLEANING) return { ok: false, error: `cleaningFee must be whole dollars 0-${GL_MAX_CLEANING}` }; patch.cleaningFee = v }
      if (o.areaSquareFeet !== undefined) { const v = num(o.areaSquareFeet); if (!Number.isInteger(v) || v < 100 || v > 20000) return { ok: false, error: 'areaSquareFeet must be a whole number 100-20000' }; patch.areaSquareFeet = v }
      if (o.defaultCheckInTime !== undefined) {
        const v = s(o.defaultCheckInTime)
        const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v)
        if (!m || Number(m[1]) < 12 || Number(m[1]) > 22) return { ok: false, error: 'defaultCheckInTime must be HH:MM between 12:00 and 22:59 (24-hour, e.g. 16:00)' }
        patch.defaultCheckInTime = v
      }
      if (o.wifiPassword !== undefined) return { ok: false, error: 'wifiPassword is never set by an op; a person enters it in Guesty' }
      if (o.wifiName !== undefined) { const v = s(o.wifiName).replace(/\s+/g, ' '); if (!v || v.length > 60 || !GL_TEXT.test(v)) return { ok: false, error: 'wifiName is empty, over 60 characters, or has unusual characters' }; patch.wifiName = v }
      if (o.active !== undefined) {
        if (o.active !== false) return { ok: false, error: 'active may only be false (archive); turning a listing on is done by a person' }
        if (Object.keys(patch).length) return { ok: false, error: 'an archive row changes nothing else; send active:false alone' }
        patch.active = false
      }
      if (!Object.keys(patch).length) return { ok: false, error: 'nothing to change: give isListed, nickname, bedrooms, bathrooms, accommodates, address, calendarBlocked:true, basePrice, cleaningFee, areaSquareFeet, defaultCheckInTime, wifiName or active:false' }
      return { ok: true, args: { op, listingId, patch } }
    }
    case 'onboard_link_listing': {
      // Jon 2026-12-12 "connect to lighthouse": put a Guesty listing id on an onboarding record's unit.
      // unit = 'main' (the first unit + attach.listingId) or the uid of one of the owner's other units.
      const code = s(o.code), listingId = s(o.listingId), unit = s(o.unit) || 'main'
      if (!/^[a-f0-9]{14}$/.test(code)) return { ok: false, error: 'code must be an onboarding code' }
      if (!/^[a-f0-9]{24}$/.test(listingId)) return { ok: false, error: 'listingId must be a 24-character Guesty id' }
      if (unit !== 'main' && !/^[a-z0-9]{4,12}$/.test(unit)) return { ok: false, error: "unit must be 'main' or a unit uid" }
      return { ok: true, args: { op, code, listingId, unit, replace: o.replace === true } }
    }
    case 'owner_invite': {
      // THE OWNER PORTAL INVITE FROM THE SERVER (Jon 2026-12-27: "update it when my Mac doesn't need to be online"). The
      // same send as the Invite button on the onboarding page (emailMagicLink 'invite'), to one owner account on one
      // record. Never standing: each row needs its own approval. expectEmail pins the address the approver saw.
      const code = s(o.code), owner = s(o.owner) || 'p', expectEmail = s(o.expectEmail).toLowerCase()
      if (!/^[a-f0-9]{14}$/.test(code)) return { ok: false, error: 'code must be an onboarding code' }
      if (owner !== 'p' && !/^[a-z0-9]{4,12}$/.test(owner)) return { ok: false, error: "owner must be 'p' (the first owner) or a co-owner id" }
      if (!/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/.test(expectEmail)) return { ok: false, error: 'expectEmail must be the owner email the approver saw' }
      return { ok: true, args: { op, code, owner, expectEmail } }
    }
    case 'training_seed':
      // Load the role course (Jon 12-14, card "load the courses as drafts"): the idempotent seedStarter, nothing else.
      return { ok: true, args: { op } }
    case 'guesty_price_adjust': {
      // FIX A BOOKING'S LINES (Jon 12-14, David's booking: Guesty added a Monthly Discount to the agreed rate). Moves
      // existing folio lines by set amounts; the runner refuses unless the resulting subtotal is exactly expectSubTotal.
      const reservationId = s(o.reservationId)
      if (!/^[a-f0-9]{24}$/.test(reservationId)) return { ok: false, error: 'reservationId must be a Guesty reservation id' }
      const list = Array.isArray(o.adjustments) ? o.adjustments : []
      if (!list.length || list.length > PA_MAX) return { ok: false, error: `give 1 to ${PA_MAX} adjustments` }
      const adjustments: PaAdj[] = []
      for (const x of list) {
        const normalType = s(x?.normalType).toUpperCase()
        if (PA_TYPES.indexOf(normalType) < 0) return { ok: false, error: 'normalType must be one of ' + PA_TYPES.join(', ') }
        const secondIdentifier = s(x?.secondIdentifier).toUpperCase() || null
        if (normalType === 'AFE' && !secondIdentifier) return { ok: false, error: 'an AFE (fee) adjustment needs secondIdentifier (the fee type)' }
        if (normalType !== 'AFE' && secondIdentifier) return { ok: false, error: 'secondIdentifier only goes with AFE' }
        const amount = Number(x?.amount)
        if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > PA_MAX_AMOUNT || Math.round(amount * 100) !== amount * 100) return { ok: false, error: `each amount must be non-zero, at most ${PA_MAX_AMOUNT} either way, in cents` }
        adjustments.push({ normalType, secondIdentifier, amount, description: s(x?.description).slice(0, 120) || null })
      }
      const expectSubTotal = Number(o.expectSubTotal)
      if (!Number.isFinite(expectSubTotal) || expectSubTotal <= 0) return { ok: false, error: 'expectSubTotal (the stay subtotal after the change) is required' }
      const et = o.expectTaxes == null ? null : Number(o.expectTaxes)
      if (et !== null && !(Number.isFinite(et) && et >= 0)) return { ok: false, error: 'expectTaxes must be a number' }
      return { ok: true, args: { op, reservationId, adjustments, expectSubTotal, expectTaxes: et } }
    }
    case 'guesty_reservation_create': {
      // A NEW CONFIRMED BOOKING (Jon 2026-12-14 via Carmen: "if you can create the booking yourself, new booking").
      const listingId = s(o.listingId), checkIn = s(o.checkIn), checkOut = s(o.checkOut)
      if (!/^[a-f0-9]{24}$/.test(listingId)) return { ok: false, error: 'listingId must be a 24-character Guesty id' }
      if (!YMD.test(checkIn) || !YMD.test(checkOut)) return { ok: false, error: 'checkIn and checkOut must be YYYY-MM-DD' }
      const nights = rcNights(checkIn, checkOut)
      if (nights < 1) return { ok: false, error: 'checkOut must be after checkIn' }
      if (nights > RC_MAX_NIGHTS) return { ok: false, error: `over ${RC_MAX_NIGHTS} nights` }
      const guestId = s(o.guestId) || null, guestFromCode = s(o.guestFromCode) || null
      if (!!guestId === !!guestFromCode) return { ok: false, error: 'give exactly one of guestId (24-character Guesty guest id) or guestFromCode (a confirmation code whose guest is reused)' }
      if (guestId && !/^[a-f0-9]{24}$/.test(guestId)) return { ok: false, error: 'guestId must be a 24-character Guesty id' }
      if (guestFromCode && !/^[A-Za-z0-9-]{6,30}$/.test(guestFromCode)) return { ok: false, error: 'guestFromCode looks malformed' }
      const fa = Number(o.fareAccommodation), fc = Number(o.fareCleaning)
      if (!Number.isFinite(fa) || fa <= 0) return { ok: false, error: 'fareAccommodation (the total for the stay) is required' }
      if (o.fareCleaning === undefined || o.fareCleaning === null || !Number.isFinite(fc) || fc < 0 || fc > 2000) return { ok: false, error: 'fareCleaning is required (0 for none), at most 2000' }
      const nightly = fa / nights
      if (nightly < RC_MIN_NIGHTLY || nightly > RC_MAX_NIGHTLY) return { ok: false, error: `fareAccommodation works out to ${Math.round(nightly)} a night; outside ${RC_MIN_NIGHTLY}-${RC_MAX_NIGHTLY}, check the total` }
      const source = s(o.source) || 'manual'
      if (!RC_SOURCES.includes(source)) return { ok: false, error: 'source must be one of ' + RC_SOURCES.join(', ') }
      return { ok: true, args: { op, listingId, checkIn, checkOut, guestId, guestFromCode, fareAccommodation: Math.round(fa * 100) / 100, fareCleaning: Math.round(fc * 100) / 100, source } }
    }
    case 'guesty_block_nights': {
      const listingId = s(o.listingId), from = s(o.from), to = s(o.to), note = s(o.note)
      if (!/^[a-f0-9]{24}$/.test(listingId)) return { ok: false, error: 'listingId must be a 24-character Guesty id' }
      if (!YMD.test(from) || !YMD.test(to)) return { ok: false, error: 'from and to must be YYYY-MM-DD (the first and last night blocked)' }
      if (!note || note.length > 200 || /[<>]/.test(note)) return { ok: false, error: 'note is required, at most 200 characters, no < >' }
      if (tsTextRefusal(note)) return { ok: false, error: 'note ' + tsTextRefusal(note) }
      return { ok: true, args: { op, listingId, from, to, note } }
    }
    case 'onboard_record_create': {
      const r = cleanOnboardCreate(o)
      return r.ok ? { ok: true, args: { op, ...r.args } } : r
    }
    case 'bz_task_close': {
      const r = cleanBzClose(o)
      return r.ok ? { ok: true, args: { op, tasks: r.tasks } } : r
    }
    case 'bz_task_delete': {
      // DELETE (Jon 12-15, on his card "Delete the 58 clear matches"): the same list shape and the same live guard as
      // bz_task_close; never on a standing yes (it is not in STANDING_OPS), always a per-row approval.
      const r = cleanBzClose(o)
      return r.ok ? { ok: true, args: { op, tasks: r.tasks } } : r
    }
    case 'billing_adjust': {
      // JON'S BILLABLES AUDIT FIXES (Penny 12-31): the Billing desk's own overlay (billing_adjustments), the same partial
      // upsert as /api/billing/task action 'adjust'. Only hours, leave-off and the note: never a typed amount, line items or
      // a review state. A final-approved line is refused (send it back on the desk first).
      const r = cleanBillingAdjust(o)
      return r.ok ? { ok: true, args: { op, ...r.args } } : r
    }
    case 'staff_invite': {
      // A NEW TEAM LOGIN (Jon 1-1, card "Yes, maintenance role"): the Users page's invite for one NEW teammate, always a
      // plain member with a staff role from SI_ROLES, never admin. Refused if the email already has a row (re-invites and
      // role changes stay on the Users page). Never standing: each row needs Jon's own approval.
      const email = s(o.email).toLowerCase(), accessRole = s(o.accessRole)
      if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/.test(email) || email.length > 120) return { ok: false, error: 'email must be one address' }
      if (SI_ROLES.indexOf(accessRole) < 0) return { ok: false, error: 'accessRole must be one of ' + SI_ROLES.join(', ') }
      return { ok: true, args: { op, email, accessRole } }
    }
    case 'billing_translate': {
      // THE ES → EN PASS (Penny 12-31): the Billing desk's button, for one month. It renames Breezeway tasks (crew-visible),
      // so it is never on a standing yes. ids narrows it to listed tasks.
      const month = s(o.month)
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false, error: 'month must be YYYY-MM' }
      let ids: string[] | null = null
      if (o.ids != null) {
        if (!Array.isArray(o.ids) || !o.ids.length || o.ids.length > 200) return { ok: false, error: 'ids must be a list of 1-200 Breezeway task ids' }
        ids = o.ids.map((x: any) => String(x).trim())
        if (ids!.some(x => !/^\d{1,15}$/.test(x))) return { ok: false, error: 'ids must be Breezeway task ids (digits)' }
      }
      return { ok: true, args: { op, month, ids } }
    }
    case 'bz_task_comment': {
      // ONE COMMENT ON ONE BREEZEWAY TASK (Jon 2026-12-18, Salato pre-walk: "add inventory links ... attach to breezeway
      // tasks ... also add keys duplicate"). Plain text, the crew sees it in the app. Rules: bzCommentRefusal.
      const taskId = Number(o.taskId ?? o.task_id), body = String(o.body ?? o.text ?? '').replace(/\r/g, '').trim()
      if (!Number.isInteger(taskId) || taskId <= 0 || String(taskId).length > 15) return { ok: false, error: 'taskId must be a Breezeway task id' }
      // No Lighthouse links (Vic, PR 496): a crew-wide comment must never carry an owner's onboarding code or any
      // open-page link (/join, /onboard, ...); Breezeway report pages can be public.
      if (o.walkCodes != null) return { ok: false, error: 'walkCodes is not supported: walk sheet links carry the owner code; send them through the desk' }
      const why = bzCommentRefusal(body)
      if (why) return { ok: false, error: why }
      // The crew app shows who posted it, so the author is named exactly (Vic, PR 499): a Breezeway person id, never a guess.
      const authorId = Number(o.authorId ?? o.author_id)
      if (!Number.isInteger(authorId) || authorId <= 0) return { ok: false, error: 'authorId must be the Breezeway person id the comment posts as (Breezeway needs an author)' }
      return { ok: true, args: { op, taskId, body, authorId } }
    }
    case 'photo_import_push': {
      // NEW-UNIT PHOTOS FROM A SWIFTPIX / ARYEO DELIVERY (Jon 2026-12-23 "download the photos from Swift Pix ... and upload
      // them via guesty or lighthouse"). Same push as the Photo import page, run on the server. Delivery order, no captions.
      const listingId = s(o.listingId)
      if (!/^[a-f0-9]{24}$/.test(listingId)) return { ok: false, error: 'listingId must be a 24-character Guesty id' }
      const deliveryUrl = s(o.deliveryUrl)
      // An explicit photo list made only of a sibling's Guesty photos (Jon 12-28, Elser 4313) has no delivery behind it.
      const listOnly = !deliveryUrl && Array.isArray(o.photos) && o.photos.length > 0 && o.photos.every((p: any) => !!guestyAsset(p?.url) || !!driveFile(p?.url))
      if (!listOnly && (!/^https:\/\/([a-z0-9-]+\.)*(swift-pix\.com|aryeo\.com)\//i.test(deliveryUrl) || deliveryUrl.length > 600)) return { ok: false, error: 'deliveryUrl must be an https SwiftPix or Aryeo delivery link (it may be left out only when every photo is a sibling listing\'s Guesty photo or a Drive photo)' }
      let max = 100
      if (o.max !== undefined && o.max !== null) { const v = Number(o.max); if (!Number.isInteger(v) || v < 1 || v > 100) return { ok: false, error: 'max must be a whole number 1-100' }; max = v }
      // REPLACE (Ray 12-23: the download center served 525px copies): an explicit list of Aryeo CDN originals, in order,
      // with captions. Only with replace:true, and the runner only swaps a set that an earlier import put there.
      const replace = o.replace === true
      const photos: { url: string; caption: string; mirror?: true; enhance?: true }[] = []
      if (o.photos !== undefined && o.photos !== null) {
        // Without replace, photos fill an EMPTY listing from the originals (Ray 12-23, Salato 306: 74 photos).
        if (!Array.isArray(o.photos) || o.photos.length < 1 || o.photos.length > 100) return { ok: false, error: 'photos must list 1-100 { url, caption }' }
        for (const [i, p] of o.photos.entries()) {
          const u = aryeoOriginal(p?.url) || guestyAsset(p?.url) || driveFile(p?.url)
          if (!u) return { ok: false, error: `photos[${i}].url must be an https://cdn.aryeo.com/listings/<slug>/<uuid>.jpeg original, a sibling's https://assets.guesty.com/f/<id>/v1 building photo, or an https://drive.google.com/file/d/<id> photo` }
          if (photos.some(x => x.url === u)) return { ok: false, error: `photos[${i}] repeats a photo` }
          const caption = s(p?.caption)
          if (caption.length > 200) return { ok: false, error: `photos[${i}].caption is over 200 characters` }
          // MIRROR / ENHANCE (Jon 12-28, Elser 4313: "use 4306's photos ... enhance them ... mirror them"): a sibling's
          // photo is flipped left-right and/or given a light brightness/colour lift when Lighthouse re-hosts it, so a
          // same-model unit does not show the exact same picture. Only on a sibling's Guesty photo; never on a delivery.
          for (const k of ['mirror', 'enhance'] as const) if (p?.[k] !== undefined && typeof p[k] !== 'boolean') return { ok: false, error: `photos[${i}].${k} must be true or false` }
          const edit = { ...(p?.mirror === true ? { mirror: true as const } : {}), ...(p?.enhance === true ? { enhance: true as const } : {}) }
          if (Object.keys(edit).length && !guestyAsset(u)) return { ok: false, error: `photos[${i}]: mirror and enhance are only for a sibling listing's Guesty photo` }
          photos.push({ url: u, caption, ...edit })
        }
      }
      if (replace && !photos.length) return { ok: false, error: 'replace:true needs photos (the Aryeo originals, in order)' }
      // REPLACE ANY (Ray/Jon 12-24, Bunkhouse: the live photos were added by hand in Guesty, so no import "owns" them).
      // Swaps whatever is live; the dry run's liveSet hash (expectSet) is what pins exactly which set goes.
      if (o.replaceAny !== undefined && typeof o.replaceAny !== 'boolean') return { ok: false, error: 'replaceAny must be true or false' }
      const replaceAny = o.replaceAny === true
      if (replaceAny && !replace) return { ok: false, error: 'replaceAny needs replace:true' }
      const expectSet = o.expectSet === undefined || o.expectSet === null ? '' : s(o.expectSet)
      if (expectSet && (!replace || !/^[0-9a-f]{16}$/.test(expectSet))) return { ok: false, error: 'expectSet is the 16-hex liveSet from the replace dry run' }
      return { ok: true, args: { op, listingId, deliveryUrl, max, replace, photos, expectSet, ...(replaceAny ? { replaceAny } : {}) } }
    }
    case 'guesty_rooms_set': {
      // BEDS PER BEDROOM ON ONE LISTING (Jon 2026-12-18, Amrit 1101 "master looks like a king ... second bedroom has two
      // full beds and a twin ... sleep seven"). Guesty Spaces API; shared spaces and bathrooms are never touched.
      const listingId = s(o.listingId)
      if (!/^[a-f0-9]{24}$/.test(listingId)) return { ok: false, error: 'listingId must be a 24-character Guesty id' }
      const rooms = Array.isArray(o.bedrooms) ? o.bedrooms : null
      if (!rooms || rooms.length < 1 || rooms.length > 8) return { ok: false, error: 'bedrooms must list 1-8 rooms, each { BED_TYPE: count }' }
      const bedrooms: GrBeds[] = []
      for (const [i, r] of rooms.entries()) {
        if (!r || typeof r !== 'object' || Array.isArray(r)) return { ok: false, error: `bedrooms[${i}] must be { BED_TYPE: count }` }
        const b: GrBeds = {}
        for (const [t, n] of Object.entries(r)) {
          if (!(GR_BED_TYPES as readonly string[]).includes(t)) return { ok: false, error: `bedrooms[${i}]: ${t} is not a Guesty bed type (${GR_BED_TYPES.join(', ')})` }
          const v = Number(n); if (!Number.isInteger(v) || v < 0 || v > 6) return { ok: false, error: `bedrooms[${i}].${t} must be 0-6` }
          if (v) b[t as GrBedType] = v
        }
        if (!Object.keys(b).length) return { ok: false, error: `bedrooms[${i}] has no beds` }
        bedrooms.push(b)
      }
      let accommodates: number | null = null
      if (o.accommodates !== undefined && o.accommodates !== null) { const v = Number(o.accommodates); if (!Number.isInteger(v) || v < 1 || v > 30) return { ok: false, error: 'accommodates must be a whole number 1-30' }; accommodates = v }
      if (o.allowRemove !== undefined && typeof o.allowRemove !== 'boolean') return { ok: false, error: 'allowRemove must be true or false' }
      // Bathrooms are spaces too: Guesty does not take bathrooms on PUT /listings (12-18, Salato 603 read back 2 for 3.5).
      let baths: { full: number; half: number } | null = null
      if (o.bathrooms !== undefined && o.bathrooms !== null) {
        const v = Number(o.bathrooms)
        if (!Number.isFinite(v) || v < 0.5 || v > 10 || (v * 2) % 1 !== 0) return { ok: false, error: 'bathrooms must be 0.5-10 in halves (3.5 = 3 full + 1 half)' }
        baths = { full: Math.floor(v), half: v % 1 ? 1 : 0 }
      }
      return { ok: true, args: { op, listingId, bedrooms, accommodates, allowRemove: o.allowRemove === true, baths } }
    }
    case 'guesty_listing_update': {
      const r = cleanLu(o)
      return r.ok ? { ok: true, args: { op, ...r.args } } : r
    }
    case 'training_sync': {
      const r = cleanTs(o)
      return r.ok ? { ok: true, args: { op, ...r.args } } : r
    }
    case 'guesty_listing_photos_reorder': {
      const r = cleanPr(o)
      return r.ok ? { ok: true, args: { op, ...r.args } } : r
    }
    case 'guesty_listing_create': {
      const nickname = s(o.nickname), title = s(o.title) || nickname, street = s(o.street), unit = s(o.unit), city = s(o.city)
      const state = s(o.state), zipcode = s(o.zipcode ?? o.zip), country = s(o.country) || 'United States', blockUntil = s(o.blockUntil)
      const propertyType = s(o.propertyType) || 'Apartment'
      const num = (x: any) => (typeof x === 'number' ? x : Number(s(x) || NaN))
      const accommodates = num(o.accommodates), bedrooms = num(o.bedrooms), bathrooms = num(o.bathrooms)
      const tags = Array.isArray(o.tags) ? o.tags.map((x: any) => s(x)).filter(Boolean) : []
      if (!nickname || nickname.length > 60 || !GL_TEXT.test(nickname)) return { ok: false, error: 'nickname is empty, over 60 characters, or has unusual characters' }
      if (title.length > 100 || /[<>]/.test(title)) return { ok: false, error: 'title is over 100 characters or has < >' }
      for (const [k, v, max] of [['street', street, 100], ['city', city, 60], ['state', state, 40], ['country', country, 60]] as const) if (!v || v.length > max || !GL_TEXT.test(v)) return { ok: false, error: `${k} is missing, too long, or has unusual characters` }
      if (unit && (unit.length > 30 || !GL_TEXT.test(unit))) return { ok: false, error: 'unit is too long or has unusual characters' }
      if (!/^\d{5}(-\d{4})?$/.test(zipcode)) return { ok: false, error: 'zipcode must be a US zip' }
      if (!Number.isInteger(accommodates) || accommodates < 1 || accommodates > 30) return { ok: false, error: 'accommodates must be a whole number 1-30' }
      if (!Number.isInteger(bedrooms) || bedrooms < 0 || bedrooms > 20) return { ok: false, error: 'bedrooms must be a whole number 0-20' }
      if (!Number.isFinite(bathrooms) || bathrooms < 0 || bathrooms > 20 || (bathrooms * 2) % 1 !== 0) return { ok: false, error: 'bathrooms must be 0-20 in halves' }
      if (GL_PROPERTY_TYPES.indexOf(propertyType) < 0) return { ok: false, error: `propertyType must be one of ${GL_PROPERTY_TYPES.join(', ')}` }
      if (tags.length > 5 || tags.some((x: string) => x.length > 30 || !GL_TEXT.test(x))) return { ok: false, error: 'tags: up to 5 short plain words' }
      if (!YMD.test(blockUntil)) return { ok: false, error: 'blockUntil (last night closed, YYYY-MM-DD) is required' }
      const hasBase = o.basePrice !== undefined && o.basePrice !== null && o.basePrice !== ''
      const basePrice = hasBase ? num(o.basePrice) : undefined
      if (hasBase && (!Number.isInteger(basePrice) || (basePrice as number) < GL_MIN_BASE || (basePrice as number) > GL_MAX_BASE)) return { ok: false, error: `basePrice must be whole dollars ${GL_MIN_BASE}-${GL_MAX_BASE}` }
      const onboardCode = s(o.onboardCode), onboardUnit = s(o.onboardUnit) || 'main'
      if (onboardCode && !/^[a-f0-9]{14}$/.test(onboardCode)) return { ok: false, error: 'onboardCode must be an onboarding code' }
      if (onboardCode && onboardUnit !== 'main' && !/^[a-z0-9]{4,12}$/.test(onboardUnit)) return { ok: false, error: "onboardUnit must be 'main' or a unit uid" }
      return { ok: true, args: { op, nickname, title, street, unit, city, state, zipcode, country, accommodates, bedrooms, bathrooms, propertyType, tags, blockUntil, ...(hasBase ? { basePrice } : {}), ...(onboardCode ? { onboardCode, onboardUnit } : {}) } }
    }
  }
  return { ok: false, error: `unknown op "${op}"` }
}

/** The scheduled date must be today or later and within BZ_MAX_DAYS_OUT (checked at run time, `today` in Eastern). */
export function bzDateRefusal(scheduledDate: string, today: string): string | null {
  if (scheduledDate < today) return 'scheduledDate is in the past'
  if ((Date.parse(scheduledDate) - Date.parse(today)) / 86400000 > BZ_MAX_DAYS_OUT) return `scheduledDate is over ${BZ_MAX_DAYS_OUT} days out`
  return null
}
/** "Due by Dec 15" line for the description when a due date is given (Breezeway has no due field on create). */
export const dueLine = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return 'Due by ' + new Date(Date.UTC(y, m - 1, dd, 12)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) }

// TRAINING SYNC (Tess, the trainer; Jon 2026-12-14: agent training "should live in Lighthouse" instead of an email).
// Tess's thread is SELECT-only and holds no keys, so her weekly tests, playbooks, misses, rules, daily log line and
// weekly report reach Lighthouse as one agent_ops row that upserts into six tables (migration 225). Internal text
// only: no deletes (a miss is closed with resolved_at, a rule with active false), and the text may carry no codes,
// money, phone numbers, emails or links (refused, never masked, so nothing half-cleaned is stored).
export type TsPlaybook = { agent: string; name: string; job: string; thread_id: string | null; body_md: string }
export type TsResult = { week: string; agent: string; q_no: number; question: string; grade: 'pass' | 'partial' | 'miss'; note: string }
export type TsMiss = { key: string; agent: string; at: string; what: string; instead: string; source: 'test' | 'jon' | 'peer' | 'self'; resolved_at: string | null }
export type TsRule = { key: string; at: string; rule: string; test_no: number | null; source_text: string; active: boolean }
export type TsLog = { day: string; line: string; numbers: Record<string, number> }
export type TsReport = { week: string; summary: string; body_md: string }
export type TsWork = { key: string; agent: string; kind: WorkKind; what: string; link: string | null; at: string; points: number }
export type TsArgs = { playbooks: TsPlaybook[]; results: TsResult[]; misses: TsMiss[]; rules: TsRule[]; log: TsLog[]; report: TsReport | null; work: TsWork[] }
export const TS_LIMITS = { playbooks: 40, results: 400, misses: 150, rules: 150, log: 31, work: 400, body: 20000, short: 500 }

// AGENT WORK LOG (Jon 2026-12-14 scoreboard v2: "track all work completed"; audits, approvals and catches count).
// Points come from the kind, set here (never from the payload). No allowed link = 0 points ("no link, no points").
export const WORK_POINTS = {
  pr: 5, ask_closed: 5, listing: 3, review_reply: 3, bz_task: 3, onboarding: 3, catch: 3,
  email: 2, audit: 2, peer_review: 2, approved_draft: 2, slack: 1, report: 1, test: 1, other: 1,
} as const
export type WorkKind = keyof typeof WORK_POINTS
export const WORK_KINDS = Object.keys(WORK_POINTS) as WorkKind[]
export const WORK_WEEK_CAP = 30
/** The link as stored, or null when it isn't one the board may show. Links that can carry tokens are never kept:
 *  only these shapes, with any query string dropped. */
export function workLink(raw: any): string | null {
  const v = s(raw).replace(/[).,;]+$/, '')
  if (!v) return null
  let m: RegExpMatchArray | null
  if ((m = v.match(/^https:\/\/github\.com\/jodamc722\/stayboard\/(pull|commit|issues)\/([0-9a-f]{1,40})(?:[/?#].*)?$/i))) return `https://github.com/Jodamc722/stayboard/${m[1]}/${m[2]}`
  if ((m = v.match(/^https:\/\/claude\.ai\/artifact\/([A-Za-z0-9_-]{6,60})(?:[/?#].*)?$/))) return `https://claude.ai/artifact/${m[1]}`
  if ((m = v.match(/^https:\/\/(?:www\.)?airbnb\.com\/rooms\/(\d{3,25})(?:[/?#].*)?$/))) return `https://www.airbnb.com/rooms/${m[1]}`
  if ((m = v.match(/^https:\/\/stayhospitality\.slack\.com\/archives\/([CG][A-Z0-9]{6,20})\/(p\d{10,20})(?:[?#].*)?$/))) return `https://stayhospitality.slack.com/archives/${m[1]}/${m[2]}`
  if ((m = v.match(/^https:\/\/lighthouse-stay\.vercel\.app(\/[A-Za-z0-9/_-]{0,120})?(?:[?#].*)?$/))) return `https://lighthouse-stay.vercel.app${m[1] || '/'}`
  if (/^\/mnt\/project-files\/[A-Za-z0-9 ._/-]{1,200}$/.test(v) && !v.includes('..')) return v
  if ((m = v.match(/^agent_ops (\d{1,7}(?:-\d{1,7})?)$/i))) return `agent_ops ${m[1]}`
  if (/^cmsg_[A-Za-z0-9]{10,80}$/.test(v)) return v
  return null
}
/** FNV-1a of agent|at|what|link: the same logged line always gets the same key, so a re-sync is a no-op. */
export function workKey(agent: string, at: string, what: string, link: string | null): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193
  const t = [agent, at, what.toLowerCase().replace(/\s+/g, ' '), link || ''].join('|')
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0 }
  return `w:${agent}:${at}:${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}
/** One "Agent | kind | what | link" line from a work-log file, or why it can't be used. Unknown kinds count as other. */
export function parseWorkLine(line: string, at: string): { ok: true; row: { agent: string; kind: WorkKind; what: string; link: string | null } } | { ok: false; error: string } | null {
  const raw = String(line || '').trim()
  if (!raw || raw.startsWith('#')) return null
  const parts = raw.split('|').map(x => x.trim())
  if (parts.length < 3) return { ok: false, error: 'not "Agent | kind | what | link"' }
  const agent = parts[0].toLowerCase().replace(/[^a-z0-9_-]/g, '')
  const k = parts[1].toLowerCase().replace(/[\s-]+/g, '_')
  const kind: WorkKind = (WORK_KINDS as string[]).includes(k) ? (k as WorkKind) : 'other'
  const linkRaw = parts.length >= 4 ? parts[parts.length - 1] : ''
  const what = (parts.length >= 4 ? parts.slice(2, -1) : parts.slice(2)).join(' | ').trim()
  if (!TS_AGENT.test(agent)) return { ok: false, error: 'agent name' }
  if (!what) return { ok: false, error: 'empty' }
  if (!YMD.test(at)) return { ok: false, error: 'date' }
  return { ok: true, row: { agent, kind, what: what.slice(0, 300), link: workLink(linkRaw) } }
}
const TS_AGENT = /^[a-z][a-z0-9_-]{1,30}$/
const TS_KEY = /^[A-Za-z0-9_.:-]{1,80}$/
/** Why this text may not be stored, or null. Refuses anything code-like near a door word, money, phone numbers,
 *  emails and links (links carry tokens; playbooks name files by path instead). */
export function tsTextRefusal(t: string): string | null {
  if (/\b\d{4,8}\s*#/.test(t) || /\b(?:door|codes?|c[oó]digos?|clave|pin|lock(?:box)?|gate|keypad|combo|entry|wi-?fi|alarm|passcode|password)\b[^.;\n]{0,30}\b\d{3,8}\b/i.test(t)) return 'looks like a door or Wi-Fi code'
  if (/[$€£]\s?\d|\b\d[\d,.]*\s?(?:usd|dollars)\b/i.test(t)) return 'contains a money amount'
  if (/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/.test(t)) return 'contains a phone number'
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(t)) return 'contains an email address'
  if (/https?:\/\//i.test(t)) return 'contains a link'
  return null
}
export function cleanTs(o: any): { ok: true; args: TsArgs } | { ok: false; error: string } {
  const arr = (x: any) => (Array.isArray(x) ? x : x == null ? [] : null)
  const txt = (x: any, max: number, what: string, req = true): string | { error: string } => {
    const v = s(x)
    if (!v && req) return { error: `${what} is empty` }
    if (v.length > max) return { error: `${what} is over ${max} characters` }
    const r = v ? tsTextRefusal(v) : null
    return r ? { error: `${what} ${r}` } : v
  }
  const E = (x: any): x is { error: string } => typeof x === 'object' && x && 'error' in x
  const parts: Record<string, any[] | null> = { playbooks: arr(o?.playbooks), results: arr(o?.results), misses: arr(o?.misses), rules: arr(o?.rules), log: arr(o?.log), work: arr(o?.work) }
  for (const [k, v] of Object.entries(parts)) {
    if (v === null) return { ok: false, error: `${k} must be a list` }
    if (v.length > (TS_LIMITS as any)[k]) return { ok: false, error: `${k}: at most ${(TS_LIMITS as any)[k]} per row` }
  }
  const out: TsArgs = { playbooks: [], results: [], misses: [], rules: [], log: [], report: null, work: [] }
  for (let i = 0; i < (parts.playbooks as any[]).length; i++) {
    const x = (parts.playbooks as any[])[i]
    const agent = s(x?.agent).toLowerCase(), name = txt(x?.name, 40, `playbooks[${i}].name`), job = txt(x?.job, 80, `playbooks[${i}].job`), body = txt(x?.body_md, TS_LIMITS.body, `playbooks[${i}].body_md`)
    if (!TS_AGENT.test(agent)) return { ok: false, error: `playbooks[${i}].agent must be a short lowercase key` }
    for (const v of [name, job, body]) if (E(v)) return { ok: false, error: v.error }
    const tid = s(x?.thread_id)
    if (tid && !APPROVAL_REF.test(tid)) return { ok: false, error: `playbooks[${i}].thread_id must be a cmsg_ id` }
    out.playbooks.push({ agent, name: name as string, job: job as string, thread_id: tid || null, body_md: body as string })
  }
  for (let i = 0; i < (parts.results as any[]).length; i++) {
    const x = (parts.results as any[])[i]
    const agent = s(x?.agent).toLowerCase(), week = s(x?.week), q = Number(x?.q_no), grade = s(x?.grade)
    const question = txt(x?.question, TS_LIMITS.short, `results[${i}].question`), note = txt(x?.note, 300, `results[${i}].note`, false)
    if (!TS_AGENT.test(agent) || !YMD.test(week) || !Number.isInteger(q) || q < 1 || q > 50) return { ok: false, error: `results[${i}] needs agent, week (YYYY-MM-DD) and q_no 1-50` }
    if (!['pass', 'partial', 'miss'].includes(grade)) return { ok: false, error: `results[${i}].grade must be pass, partial or miss` }
    for (const v of [question, note]) if (E(v)) return { ok: false, error: v.error }
    out.results.push({ week, agent, q_no: q, question: question as string, grade: grade as TsResult['grade'], note: note as string })
  }
  for (let i = 0; i < (parts.misses as any[]).length; i++) {
    const x = (parts.misses as any[])[i]
    const key = s(x?.key), agent = s(x?.agent).toLowerCase(), at = s(x?.at), src = s(x?.source) || 'test', res = s(x?.resolved_at)
    const what = txt(x?.what, 400, `misses[${i}].what`), instead = txt(x?.instead, 400, `misses[${i}].instead`, false)
    if (!TS_KEY.test(key) || !TS_AGENT.test(agent) || !YMD.test(at)) return { ok: false, error: `misses[${i}] needs key, agent and at (YYYY-MM-DD)` }
    if (!['test', 'jon', 'peer', 'self'].includes(src)) return { ok: false, error: `misses[${i}].source must be test, jon, peer or self` }
    if (res && !YMD.test(res)) return { ok: false, error: `misses[${i}].resolved_at must be YYYY-MM-DD` }
    for (const v of [what, instead]) if (E(v)) return { ok: false, error: v.error }
    out.misses.push({ key, agent, at, what: what as string, instead: instead as string, source: src as TsMiss['source'], resolved_at: res || null })
  }
  for (let i = 0; i < (parts.rules as any[]).length; i++) {
    const x = (parts.rules as any[])[i]
    const key = s(x?.key), at = s(x?.at), tn = x?.test_no == null || x?.test_no === '' ? null : Number(x.test_no)
    const rule = txt(x?.rule, 400, `rules[${i}].rule`), src = txt(x?.source_text, 400, `rules[${i}].source_text`, false)
    if (!TS_KEY.test(key) || !YMD.test(at)) return { ok: false, error: `rules[${i}] needs key and at (YYYY-MM-DD)` }
    if (tn !== null && (!Number.isInteger(tn) || tn < 1 || tn > 500)) return { ok: false, error: `rules[${i}].test_no must be a whole number` }
    for (const v of [rule, src]) if (E(v)) return { ok: false, error: v.error }
    out.rules.push({ key, at, rule: rule as string, test_no: tn, source_text: src as string, active: x?.active !== false })
  }
  for (let i = 0; i < (parts.log as any[]).length; i++) {
    const x = (parts.log as any[])[i]
    const day = s(x?.day), line = txt(x?.line, 600, `log[${i}].line`)
    if (!YMD.test(day)) return { ok: false, error: `log[${i}].day must be YYYY-MM-DD` }
    if (E(line)) return { ok: false, error: line.error }
    const nums: Record<string, number> = {}
    const n0 = x?.numbers && typeof x.numbers === 'object' && !Array.isArray(x.numbers) ? x.numbers : {}
    const keys = Object.keys(n0)
    if (keys.length > 30) return { ok: false, error: `log[${i}].numbers: at most 30` }
    for (const k of keys) { const v = Number(n0[k]); if (!/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/.test(k) || !Number.isFinite(v)) return { ok: false, error: `log[${i}].numbers.${k.slice(0, 30)} must be a number with a plain name` }; nums[k] = v }
    out.log.push({ day, line: line as string, numbers: nums })
  }
  if (o?.report != null) {
    const week = s(o.report.week), summary = txt(o.report.summary, 600, 'report.summary'), body = txt(o.report.body_md, TS_LIMITS.body, 'report.body_md', false)
    if (!YMD.test(week)) return { ok: false, error: 'report.week must be YYYY-MM-DD (the Monday)' }
    for (const v of [summary, body]) if (E(v)) return { ok: false, error: v.error }
    if ((summary as string).split(/\s+/).length > 80) return { ok: false, error: 'report.summary is over 80 words' }
    out.report = { week, summary: summary as string, body_md: body as string }
  }
  // WORK: kind and points are the server's; a link outside workLink's shapes is refused (the loader script drops it first).
  const seenWork = new Set<string>()
  for (let i = 0; i < (parts.work as any[]).length; i++) {
    const x = (parts.work as any[])[i]
    const agent = s(x?.agent).toLowerCase(), at = s(x?.at), kind = s(x?.kind).toLowerCase()
    const what = txt(x?.what, 300, `work[${i}].what`)
    if (!TS_AGENT.test(agent) || !YMD.test(at)) return { ok: false, error: `work[${i}] needs agent and at (YYYY-MM-DD)` }
    if (!(WORK_KINDS as string[]).includes(kind)) return { ok: false, error: `work[${i}].kind must be one of ${WORK_KINDS.join(', ')}` }
    if (E(what)) return { ok: false, error: what.error }
    const rawLink = s(x?.link)
    const link = rawLink ? workLink(rawLink) : null
    if (rawLink && !link) return { ok: false, error: `work[${i}].link is not a kind of link the board may show` }
    const key = workKey(agent, at, what as string, link)
    if (seenWork.has(key)) continue
    seenWork.add(key)
    out.work.push({ key, agent, kind: kind as WorkKind, what: what as string, link, at, points: link ? WORK_POINTS[kind as WorkKind] : 0 })
  }
  if (!out.playbooks.length && !out.results.length && !out.misses.length && !out.rules.length && !out.log.length && !out.report && !out.work.length) return { ok: false, error: 'nothing to sync' }
  return { ok: true, args: out }
}

/** What a STANDING yes may not do (Vic 2026-12-14): it covers results, misses, the log, the report and NEW rule keys.
 *  A playbook (an agent's instructions), an edit to an existing rule, or switching a rule off needs a per-row yes. */
export function tsStandingRefusal(a: TsArgs, existingRuleKeys: Iterable<string>): string | null {
  if (a.playbooks.length) return 'playbook changes need a per-row approval (approved_by + approval_ref), not the standing yes'
  const have = new Set(existingRuleKeys)
  const edited = a.rules.find(r => have.has(r.key))
  if (edited) return `rule "${edited.key}" already exists; editing a rule needs a per-row approval`
  if (a.rules.some(r => !r.active)) return 'switching a rule off needs a per-row approval'
  return null
}
/** Private words the learning board may never hold (Vic 2026-12-14: /learning is readable by read_all users).
 *  Built from app_settings brief_hide_people names (each full name and each part of 3+ letters) plus
 *  app_settings training_private_terms { terms: [...] }. The words live only in the DB, never in code (public repo). */
export function tsPrivateTerms(hideNames: string[], extra: string[]): string[] {
  const out = new Set<string>()
  for (const n of hideNames) {
    const full = s(n).toLowerCase().replace(/\s+/g, ' ')
    if (!full) continue
    out.add(full)
    for (const part of full.split(' ')) if (part.length >= 3) out.add(part)
  }
  for (const t of extra) { const v = s(t).toLowerCase(); if (v.length >= 3) out.add(v) }
  return Array.from(out)
}
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Refusal when any text mentions a private term (whole word; "earn-out" also matches "earn out" and "earnout").
 *  The message never repeats the term. */
export function tsPrivateRefusal(texts: string[], terms: string[]): string | null {
  if (!terms.length) return null
  const res = terms.map(t => new RegExp('(?<![A-Za-z0-9])' + t.split(/[\s-]+/).map(esc).join('[\\s-]?') + '(?![A-Za-z0-9])', 'i'))
  const i = texts.findIndex(x => res.some(re => re.test(String(x || ''))))
  return i < 0 ? null : `line ${i + 1} mentions a private name or term; rewrite it without that and queue again`
}

// BLOCK NIGHTS ON A LIVE LISTING (Eve/Jon 2026-12-14: Eden unit held until a mold check clears it). Block only:
// nothing in Lighthouse ever opens nights. `from`..`to` are the NIGHTS blocked, inclusive (Guesty's endDate is the
// last blocked night). Refused when any night in the range holds a reservation (Guesty's calendar or our mirror).
export const BN_MAX_NIGHTS = 120
export const nightsBetween = (from: string, to: string) => Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86400000) + 1
export function bnDateRefusal(from: string, to: string, today: string): string | null {
  if (from < today) return 'from is in the past'
  if (to < from) return 'to is before from'
  if (nightsBetween(from, to) > BN_MAX_NIGHTS) return `over ${BN_MAX_NIGHTS} nights; queue a second row later`
  return null
}
/** Statuses that hold nights (inquiries, cancellations and declines don't). */
export const bnHolds = (status: string) => !['canceled', 'cancelled', 'declined', 'inquiry', 'closed', 'expired'].includes(String(status || '').toLowerCase())
const BN_RES_KEYS = ['r', 'reserved', 'reservation', 'booked', 'b']
/** The calendar must answer for every night, and none may be a reservation. Returns the refusal or null. */
export function bnCalendarRefusal(days: { date: string; reservationId?: string | null; blocks?: Record<string, any> | null }[], from: string, to: string): string | null {
  const want = nightsBetween(from, to)
  const seen = new Map<string, any>()
  for (const d of days) { const k = String(d?.date || '').slice(0, 10); if (k >= from && k <= to) seen.set(k, d) }
  if (seen.size < want) return `Guesty's calendar answered for ${seen.size} of ${want} nights; not blocked`
  const booked = Array.from(seen.values()).filter(d => d.reservationId || Object.keys(d.blocks || {}).some(k => { const v = (d.blocks as any)[k]; return (v === true || (v && typeof v === 'object')) && BN_RES_KEYS.includes(k.toLowerCase()) })).map(d => String(d.date).slice(0, 10)).sort()
  return booked.length ? `${booked.length} night(s) are booked (first ${booked[0]}); nothing blocked` : null
}

/** BOOKING LINE FIXES (guesty_price_adjust). Only lines a stay is priced with; taxes are left to Guesty. */
export type PaAdj = { normalType: string; secondIdentifier: string | null; amount: number; description: string | null }
export const PA_TYPES = ['AF', 'PRO', 'AFE', 'CF']
export const PA_MAX = 6
export const PA_MAX_AMOUNT = 10000
const cents = (x: number) => Math.round(x * 100) / 100
/** Plan the change against the live folio: every adjustment must hit exactly one existing line, and the subtotal after
 *  (current subtotal + the adjustments) must equal expectSubTotal to the cent. Returns the lines before and after. */
export function paPlan(items: any[], subTotal: number, adj: PaAdj[], expectSubTotal: number):
  { ok: true; lines: { title: string; normalType: string; secondIdentifier: string | null; before: number; after: number }[]; subTotalAfter: number } | { ok: false; error: string } {
  const base = (Array.isArray(items) ? items : []).filter(i => !i?.isTax && String(i?.type || '') !== 'TAX')
  const lines: { title: string; normalType: string; secondIdentifier: string | null; before: number; after: number }[] = []
  for (const a of adj) {
    const hits = base.filter(i => String(i?.normalType || '') === a.normalType && (a.normalType !== 'AFE' || String(i?.secondIdentifier || '') === a.secondIdentifier))
    if (hits.length !== 1) return { ok: false, error: `${a.normalType}${a.secondIdentifier ? ' ' + a.secondIdentifier : ''}: ${hits.length ? 'more than one line' : 'no such line'} on this booking` }
    if (lines.some(l => l.normalType === a.normalType && l.secondIdentifier === a.secondIdentifier)) return { ok: false, error: 'the same line is adjusted twice' }
    const before = Number(hits[0].amount) || 0
    lines.push({ title: String(hits[0].title || a.normalType), normalType: a.normalType, secondIdentifier: a.secondIdentifier, before, after: cents(before + a.amount) })
  }
  const subTotalAfter = cents(subTotal + adj.reduce((t, a) => t + a.amount, 0))
  if (Math.abs(subTotalAfter - expectSubTotal) > 0.005) return { ok: false, error: `the subtotal would be ${subTotalAfter.toFixed(2)}, not the expected ${expectSubTotal.toFixed(2)}; nothing changed` }
  return { ok: true, lines, subTotalAfter }
}

/** NEW BOOKINGS (guesty_reservation_create). Nights are checkIn..checkOut-1. */
export const RC_MAX_NIGHTS = 120
export const RC_MIN_NIGHTLY = 30
export const RC_MAX_NIGHTLY = 5000
export const RC_SOURCES: readonly string[] = ['manual', 'direct']
export const rcNights = (checkIn: string, checkOut: string) => Math.round((Date.parse(checkOut + 'T00:00:00Z') - Date.parse(checkIn + 'T00:00:00Z')) / 86400000)
/** Every night of the stay must be on Guesty's live calendar and 'available' (not booked, not blocked). */
export function rcCalendarRefusal(days: { date: string; status: string; reservationId?: string | null }[], checkIn: string, checkOut: string): string | null {
  const last = new Date(Date.parse(checkOut + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10)
  const seen = new Map<string, { date: string; status: string; reservationId?: string | null }>()
  for (const d of days) { const k = String(d?.date || '').slice(0, 10); if (k >= checkIn && k <= last) seen.set(k, d) }
  const want = rcNights(checkIn, checkOut)
  if (seen.size < want) return `Guesty's calendar answered for ${seen.size} of ${want} nights; nothing created`
  const taken = Array.from(seen.values()).filter(d => d.reservationId || String(d.status || '').toLowerCase() !== 'available').map(d => d.date.slice(0, 10)).sort()
  return taken.length ? `${taken.length} night(s) are not available (first ${taken[0]}); nothing created` : null
}
/** The Guesty body: a confirmed booking on an existing guest. Taxes come from the listing's own tax setup (none added here). */
export function rcBody(a: { listingId: string; checkIn: string; checkOut: string; fareAccommodation: number; fareCleaning: number; source: string }, guestId: string) {
  return { listingId: a.listingId, checkInDateLocalized: a.checkIn, checkOutDateLocalized: a.checkOut, status: 'confirmed', guestId, source: a.source, money: { fareAccommodation: a.fareAccommodation, fareCleaning: a.fareCleaning } }
}

/** THE QUIET PLAN'S POSTING RULES, checked on every agent post (Jon 2026-12-14, noise audit). Returns the text to post
 *  (the old translator tag taken out: the post is already in both languages) and the agent named in the opener. */
export const SP_MAX_CHARS = 3500
export const SP_MAX_ITEMS = 5
export const SP_MAX_TAGS = 2
const SP_OPENER = /^\s*Jon['’]s AI assistant \(([^()\n]{2,60})\):/
const SP_TRANSLATOR = /\s*<@U0BR6RFTX8R>\s*/g
const SP_JON = 'U04G9B24ECT'
export function spLint(raw: string): { ok: true; text: string; agent: string } | { ok: false; error: string } {
  const text = String(raw || '').replace(SP_TRANSLATOR, ' ').replace(/[ \t]+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim()
  if (!text) return { ok: false, error: 'text is empty' }
  if (text.length > SP_MAX_CHARS) return { ok: false, error: `text is over ${SP_MAX_CHARS} characters; put the details in the thread or Lighthouse` }
  const m = SP_OPENER.exec(text)
  if (!m) return { ok: false, error: 'text must open with "Jon\'s AI assistant (Name, job):"' }
  if (/<!(channel|here|everyone)\b/i.test(text)) return { ok: false, error: '@channel / @here / @everyone are not allowed; tag one owner' }
  const tags = Array.from(new Set(Array.from(text.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g)).map(x => x[1]).filter(u => u !== SP_JON)))
  if (tags.length > SP_MAX_TAGS) return { ok: false, error: `${tags.length} people tagged; tag one owner (at most ${SP_MAX_TAGS})` }
  // Items = list lines. English and Spanish in one message list each item twice, so the cap is per language half.
  const items = text.split('\n').filter(l => /^\s*(?:[-•*▪◦]|\d{1,2}[.)])\s+\S/.test(l)).length
  if (items > SP_MAX_ITEMS * 2) return { ok: false, error: `${items} list lines; at most ${SP_MAX_ITEMS} items per post (one line each), details in the thread or Lighthouse` }
  return { ok: true, text, agent: m[1].trim() }
}

/** Was this message posted by the bot itself? (bot_id on it, or its user is the bot's user.) */
export function isBotOwn(msg: { user?: string; bot_id?: string; subtype?: string } | null, bot: { userId: string; botId?: string | null }): boolean {
  if (!msg) return false
  if (bot.botId && s(msg.bot_id) === bot.botId) return true
  return !!bot.userId && s(msg.user) === bot.userId
}

/** STANDING-YES EDIT/DELETE GUARD (Vic 2026-12-14). Under the standing yes an agent may only edit or delete a message
 *  that came from a done slack_post row in agent_ops (the ts never changes on edit, so that row covers later edits too),
 *  and only the same agent that posted it. Anything else needs Jon's own cmsg_ yes on the row. */
export function spOwnRefusal(orig: { agent?: string | null } | null, agent: string | null | undefined): string | null {
  if (!orig) return 'not a message an agent posted through slack_post; editing or deleting it needs Jon\'s own yes on the row'
  const was = s(orig.agent).toLowerCase(), now = s(agent).toLowerCase()
  if (!now) return 'say which agent posted it (agent, the name in the opener)'
  if (!was || was !== now) return `this message was posted by ${s(orig.agent) || 'another agent'}; only that agent may edit or delete it without Jon's own yes`
  return null
}
/** A message with thread replies is never deleted under the standing yes (the replies would lose their parent): edit it. */
export function spDeleteRepliesRefusal(msg: { reply_count?: number } | null): string | null {
  return Number(msg?.reply_count || 0) > 0 ? 'this message has thread replies; edit it (slack_update) instead of deleting it' : null
}

/** WHERE A STANDING-YES POST MAY GO (Vic 2026-12-14). Never #vr-gm. Shared or Slack Connect channels and #everybody
 *  need a row with Jon's own cmsg_ yes. */
export const SP_EVERYBODY = 'C01MURXK2QL'
export const SP_NEVER_NAMES: readonly string[] = ['vr-gm']
export const SP_NEVER_IDS: readonly string[] = ['C04JB4FG6JD']
export function spWhereRefusal(ch: { id?: string; name?: string; is_ext_shared?: boolean; is_shared?: boolean; is_org_shared?: boolean; is_pending_ext_shared?: boolean }, viaStanding: boolean): string | null {
  if (SP_NEVER_NAMES.includes(s(ch.name).toLowerCase()) || SP_NEVER_IDS.includes(s(ch.id))) return `#${s(ch.name)} is never posted to by agents`
  if (!viaStanding) return null
  if (ch.is_ext_shared || ch.is_shared || ch.is_org_shared || ch.is_pending_ext_shared) return 'a shared or Slack Connect channel needs a row with Jon\'s own yes (approved_by + cmsg_ ref)'
  if (s(ch.id) === SP_EVERYBODY) return '#everybody needs a row with Jon\'s own yes (approved_by + cmsg_ ref)'
  return null
}
/** At most this many top-level agent posts per channel per ET day under the standing yes; thread replies don't count. */
export const SP_DAILY_CAP = 4
/** Quiet hours for top-level posts under the standing yes: 8 PM to 7 AM ET, unless the row is marked now:true
 *  (a Now item: lockout, leak, guest arriving and the clean not started). Thread replies are fine. */
export function spQuietRefusal(etHour: number, threadTs: string | null, now: boolean, viaStanding: boolean): string | null {
  if (!viaStanding || threadTs || now) return null
  if (etHour >= 20 || etHour < 7) return 'quiet hours (8 PM to 7 AM ET): queue it again after 7 AM, or set now:true for a Now item'
  return null
}

/** OPS THAT MAY RUN ON A STANDING YES (Jon, once, on a card; app_settings agent_ops_standing {op: {by, ref}}).
 *  Hard-coded here so a settings edit can never give a Guesty, Slack or Breezeway op a standing approval. */
// slack_post (Jon 2026-12-14, quiet plan): agents already post without a per-post yes; this moves the same posts
// from his account to the Eve bot, with the posting rules checked on every row (spLint) and the code check in the runner.
// slack_update / slack_delete (Jon 12-14, one current version of a message): the bot's own messages only.
// slack_join: public channels only, adds the bot and nothing else (every agent's first post needs it).
export const STANDING_OPS: readonly string[] = ['training_sync', 'slack_post', 'slack_update', 'slack_delete', 'slack_join']
export type Standing = Record<string, { by?: string; ref?: string } | undefined>

/** OPS THE TEAM APPROVES (Jon 2026-12-14: "Blocks should be approved by team", "I can override but they need to check
 *  before blocking"). For these, approved_by may also be a team member listed in app_settings agent_ops_team
 *  { op: [emails] } (names live in the DB only), and the reference may be the Slack message where they said yes
 *  (slack:<channel>:<ts>). Jon's own yes (superadmin + cmsg_) still works on its own. Hard-coded like STANDING_OPS. */
export const TEAM_OPS: readonly string[] = ['guesty_block_nights']
export type TeamEntry = string | { email?: string; slack?: string }
export type Team = Record<string, TeamEntry[] | undefined>
export const teamEmail = (e: TeamEntry) => s(typeof e === 'string' ? e : e?.email).toLowerCase()
/** The team entry for an approver email, or null. */
export function teamEntryFor(team: Team, op: string, who: string): { email: string; slack: string } | null {
  const e = (Array.isArray(team[op]) ? team[op]! : []).find(x => teamEmail(x) && teamEmail(x) === s(who).toLowerCase())
  return e ? { email: teamEmail(e), slack: typeof e === 'string' ? '' : s(e?.slack) } : null
}
export const TEAM_REF_MAX_HOURS = 48
/** A Slack yes must be by the named team member and recent (Vic 12-14). `authorEmail` is the Slack profile email,
 *  used only when the entry carries no Slack id. Returns the refusal or null. */
export function teamYesRefusal(entry: { email: string; slack: string }, msg: { user?: string; ts?: string; text?: string } | null, authorEmail: string | null, nowMs: number): string | null {
  if (!msg) return 'the Slack yes could not be read; nothing blocked'
  const ok = entry.slack ? s(msg.user) === entry.slack : !!authorEmail && authorEmail.toLowerCase() === entry.email
  if (!ok) return 'the Slack yes was not written by the named approver; nothing blocked'
  const t = Number(s(msg.ts)) * 1000
  if (!Number.isFinite(t) || nowMs - t > TEAM_REF_MAX_HOURS * 3600_000 || t - nowMs > 300_000) return `the Slack yes is over ${TEAM_REF_MAX_HOURS} hours old; ask again`
  if (!s(msg.text)) return 'the Slack yes is empty; nothing blocked'
  return null
}
export const SLACK_REF = /^slack:[CDG][A-Z0-9]{6,}:\d{9,11}\.\d{6}$/

/** A Jon-approval reference: the id of the message or card where he said yes. */
export const APPROVAL_REF = /^cmsg_[A-Za-z0-9]{10,}$/
/** LISTING CHANGES ARE MADE IN THIS PROJECT ONLY (Jon 12-23 "Yes, that works fine for me"): another chat queued a
 *  second Salato 306 title, copy and photo set under its own approval, so a live listing write must cite a yes given in
 *  the Agents project, whose message ids all start with this prefix. A speed bump against a parallel chat, not a
 *  security control: the runner still needs an approver and a cmsg_ ref like any live row. */
export const LISTING_OPS: readonly string[] = ['guesty_listing_create', 'guesty_listing_set', 'guesty_listing_update', 'guesty_listing_photos_reorder', 'guesty_rooms_set', 'photo_import_push']
export const PROJECT_REF_PREFIX = 'cmsg_01TLkxVSaMyT8E9pjAAXLsWq'
export const LISTING_REF_REASON = 'listing changes are handled in the Agents project only (Jon 12-23): this approval_ref is not a yes given there, so ask Jon in that project and cite his message'

/** May this row run now? Dry rows always may. A live row needs an approver who passes `isApprover` (the superadmin
 *  list, lib/access isSuperadmin), a cmsg_ reference to that yes, and room in this run's live budget.
 *  Security 2026-12-11: approved_by is free text, so it is checked, never trusted. A failed check BLOCKS the row. */
export function mayRun(row: OpRow, liveSoFar: number, isApprover: (who: string) => boolean = () => false, standing: Standing = {}, team: Team = {}):
  { run: true; standing?: { by: string; ref: string } } | { run: false; status: 'refused' | 'blocked' | null; reason: string } {
  if (row.status && row.status !== 'queued') return { run: false, status: null, reason: `status is ${row.status}` }
  if (!(OPS as readonly string[]).includes(row.op)) return { run: false, status: 'refused', reason: `unknown op "${row.op}"` }
  if (row.dry) return { run: true }
  // A standing yes fills in an empty approval for the allow-listed ops only, and is checked exactly like a per-row one.
  const st = STANDING_OPS.includes(row.op) && !s(row.approved_by) ? standing[row.op] : undefined
  if (st) row = { ...row, approved_by: s(st.by), approval_ref: s(st.ref) }
  const who = s(row.approved_by)
  if (!who) return { run: false, status: 'blocked', reason: 'live row with no approved_by' }
  const owner = isApprover(who)
  const teamMate = !owner && TEAM_OPS.includes(row.op) && !!teamEntryFor(team, row.op, who)
  if (!owner && !teamMate) return { run: false, status: 'blocked', reason: `approved_by "${who.slice(0, 80)}" is not an approver` }
  const ref = s(row.approval_ref)
  if (!(APPROVAL_REF.test(ref) || (teamMate && SLACK_REF.test(ref)))) return { run: false, status: 'blocked', reason: teamMate ? 'team approval needs approval_ref = slack:<channel>:<ts> of their yes, or a cmsg_ id' : 'live row needs approval_ref = the cmsg_ id of the yes' }
  if (LISTING_OPS.includes(row.op) && !ref.startsWith(PROJECT_REF_PREFIX)) return { run: false, status: 'blocked', reason: LISTING_REF_REASON }
  if (liveSoFar >= MAX_LIVE_PER_RUN) return { run: false, status: null, reason: 'live budget for this run is used; next run' }
  return st ? { run: true, standing: { by: who, ref: s(row.approval_ref) } } : { run: true }
}

// SLACK JOIN LIMITS (Security 2026-12-11): never Slack Connect channels, never the GM channel, never channels
// created by these people.
export const SLACK_NEVER_CHANNELS = ['C04JB4FG6JD']
export const SLACK_NEVER_CREATORS = ['U01M7TQ8ACF', 'U01N1ABRFG9']
// The one channel exempt from the creator check only (Jon chose #everybody IN on 2026-12-10; Security OK 2026-12-11).
export const SLACK_CREATOR_EXCEPTIONS = ['C01MURXK2QL']
export function slackJoinRefusal(ch: any): string | null {
  if (!ch || typeof ch !== 'object') return 'no channel info'
  if (ch.is_private) return 'private channel: a person must /invite the bot'
  if (ch.is_ext_shared || ch.is_shared || ch.is_org_shared || ch.is_pending_ext_shared) return 'shared (Slack Connect) channel'
  if (SLACK_NEVER_CHANNELS.includes(String(ch.id || ''))) return 'this channel is excluded'
  if (SLACK_NEVER_CREATORS.includes(String(ch.creator || '')) && !SLACK_CREATOR_EXCEPTIONS.includes(String(ch.id || ''))) return 'channel creator is excluded'
  return null
}

/** Reply text must come through the redactors unchanged: a masked code in a public reply is refused, not posted. */
export function replyTextOk(text: string, cleaned: string): boolean {
  return String(cleaned || '').trim() === String(text || '').trim()
}

/** Rows left 'running' longer than this are marked 'unknown' (the function was cut off). */
export const STUCK_MINUTES = 15
export const isStuck = (ranAt: string | null | undefined, now: number) => { const t = Date.parse(String(ranAt || '')); return Number.isFinite(t) && now - t > STUCK_MINUTES * 60_000 }

/** The actor written on every audit trail. */
export const actorOf = (row: OpRow) => `agent-ops#${row.id}` + (row.approved_by ? ` (approved ${s(row.approved_by)})` : ' (dry)')

/** bz_task_close (Jon via Gus 2026-12-14, "Close 108"): close stale Breezeway tasks whose work was already done under a
 *  LATER task. Finished, never deleted, so the work stays visible. Each item names the later task; the runner closes
 *  only when this task is still open (created / in progress) and the later task is itself done, and leaves a comment
 *  "Duplicate: done in task <later> on <date>." At most BZ_CLOSE_MAX per row so one run stays inside the time limit. */
export type BzCloseItem = { taskId: number; laterTaskId: number; laterDone: string }
export const BZ_CLOSE_MAX = 10
export const BZ_CLOSE_ROW_MS = 25_000
export function cleanBzClose(o: any): { ok: true; tasks: BzCloseItem[] } | { ok: false; error: string } {
  const list = Array.isArray(o?.tasks) ? o.tasks : null
  if (!list || !list.length) return { ok: false, error: 'tasks must be a non-empty list of {taskId, laterTaskId, laterDone}' }
  if (list.length > BZ_CLOSE_MAX) return { ok: false, error: `at most ${BZ_CLOSE_MAX} tasks per row; split the list` }
  const seen = new Set<number>(), out: BzCloseItem[] = []
  for (const x of list) {
    const taskId = Number(x?.taskId ?? x?.breezeway_task_id), laterTaskId = Number(x?.laterTaskId ?? x?.later_task_id)
    const laterDone = String(x?.laterDone ?? x?.later_done ?? '').trim()
    if (!Number.isInteger(taskId) || taskId <= 0 || !Number.isInteger(laterTaskId) || laterTaskId <= 0) return { ok: false, error: 'taskId and laterTaskId must be Breezeway task ids' }
    if (taskId === laterTaskId) return { ok: false, error: `task ${taskId} cannot be its own later task` }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(laterDone)) return { ok: false, error: `laterDone for task ${taskId} must be YYYY-MM-DD` }
    if (seen.has(taskId)) return { ok: false, error: `task ${taskId} is listed twice` }
    seen.add(taskId); out.push({ taskId, laterTaskId, laterDone })
  }
  return { ok: true, tasks: out }
}
/** The comment left on each closed task (plain text; the crew reads it in the Breezeway app). */
export function bzCloseNote(it: BzCloseItem): string {
  return `Duplicate: done in task ${it.laterTaskId} on ${it.laterDone}. Closed by Lighthouse.`
}
/** One task as the close check sees it (the runner fills this from a live Breezeway read). */
export type BzCloseTask = { status: string; homeId: number | null; dept: string | null; name: string | null; createdAt: string | null
  finishedAt: string | null; minutes: number; costLines: number; ratePaid: number }
/** Close only a real duplicate (Vic 12-14): this task still open; the later one done, on the SAME home and department,
 *  created after this one, finished within a day of laterDone; and this task carries no time, cost or supply lines,
 *  so finishing it can never put anything on an owner's bill. Anything else is skipped with the reason. */
export function bzCloseDecision(it: BzCloseItem, me: BzCloseTask | null, later: BzCloseTask | null): { close: true } | { close: false; why: string } {
  if (!me) return { close: false, why: 'task not found' }
  if (me.status !== 'created' && me.status !== 'in_progress') return { close: false, why: 'already ' + me.status }
  if (!later) return { close: false, why: 'later task not found' }
  if (later.status !== 'completed' && later.status !== 'approved') return { close: false, why: 'later task is ' + later.status + ', not done' }
  if (me.homeId == null || later.homeId == null || Number(me.homeId) !== Number(later.homeId)) return { close: false, why: 'different home' }
  if (!me.dept || !later.dept || me.dept !== later.dept) return { close: false, why: 'different department' }
  const c1 = Date.parse(me.createdAt || ''), c2 = Date.parse(later.createdAt || '')
  if (!Number.isFinite(c1) || !Number.isFinite(c2) || c2 <= c1) return { close: false, why: 'later task was not created after this one' }
  const f = Date.parse(later.finishedAt || ''), want = Date.parse(it.laterDone + 'T12:00:00Z')
  if (!Number.isFinite(f) || Math.abs(f - want) > 36 * 3600 * 1000) return { close: false, why: 'later task finish date does not match ' + it.laterDone }
  if (me.minutes > 0 || me.costLines > 0 || me.ratePaid > 0) return { close: false, why: 'task has time, cost or supply lines; check by hand' }
  return { close: true }
}
/** A comment from an earlier attempt, so a re-run does not post it twice. */
export function bzHasCloseNote(comments: { body: string }[]): boolean {
  return comments.some(c => /^Duplicate: done in task \d+/.test(String(c.body || '').trim()))
}

/** onboard_record_create (Jon 2026-12-14, Arya: "add the owner of all the new Arya units to Lighthouse… send it all filled
 *  out and completed, units based on data in Guesty. Everything already been ordered, just need his ach and w9"). One
 *  owner-onboarding record for units that are already in Guesty: every unit carries its listing, the steps named in
 *  stepsDone are marked done, and paperworkOnly keeps the owner's page and emails to the W-9 and ACH alone. The
 *  owner's portal email is put in the sending mailbox's Gmail DRAFTS when draftInvite is set; it is never sent here. */
export const OC_STEPS = ['details', 'supplies', 'paperwork', 'photos', 'listing', 'guesty', 'call', 'live'] as const
export const OC_MAX_UNITS = 30
export type OcUnit = { unit: string; listingId: string; bedrooms: number; bathrooms: number; guests: number; sqft: number }
export type OcArgs = { ownerName: string; ownerEmail: string; ownerPhone: string; property: string; llc: string; address: string; fee: number; liveDate: string; terms: string
  paperworkOnly: boolean; stepsDone: string[]; units: OcUnit[]; teamNotes: string; draftInvite: boolean }
export function cleanOnboardCreate(o: any): { ok: true; args: OcArgs } | { ok: false; error: string } {
  const t = (x: any, n: number) => (typeof x === 'string' ? x.replace(/[\r<>]/g, '').trim() : '').slice(0, n)
  const ownerName = t(o?.ownerName, 120), ownerEmail = t(o?.ownerEmail, 160).toLowerCase(), ownerPhone = t(o?.ownerPhone, 30)
  if (!ownerName) return { ok: false, error: 'ownerName is missing' }
  if (!/^[^@\s,]{1,64}@[^@\s,]{1,100}\.[a-z]{2,}$/i.test(ownerEmail)) return { ok: false, error: 'ownerEmail is missing or malformed' }
  if (ownerPhone && !/^[\d\s()+.\-]{7,30}$/.test(ownerPhone)) return { ok: false, error: 'ownerPhone may hold only digits, spaces and ( ) + . -' }
  const property = t(o?.property, 120), address = t(o?.address, 200), llc = t(o?.llc, 160), terms = t(o?.terms, 1500), teamNotes = t(o?.teamNotes, 4000)
  if (!property) return { ok: false, error: 'property is missing' }
  if (!address) return { ok: false, error: 'address is missing' }
  const fee = Number(o?.fee)
  if (!Number.isFinite(fee) || fee <= 0 || fee > 50) return { ok: false, error: 'fee must be a percent above 0 and at most 50' }
  const liveDate = t(o?.liveDate, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(liveDate) || Number.isNaN(Date.parse(liveDate))) return { ok: false, error: 'liveDate must be YYYY-MM-DD' }
  const stepsDone: string[] = Array.from(new Set<string>((Array.isArray(o?.stepsDone) ? o.stepsDone : []).map((x: any) => String(x || '').trim())))
  const bad = stepsDone.filter(k => !(OC_STEPS as readonly string[]).includes(k))
  if (bad.length) return { ok: false, error: 'unknown step: ' + bad.join(', ') }
  const raw = Array.isArray(o?.units) ? o.units : []
  if (!raw.length || raw.length > OC_MAX_UNITS) return { ok: false, error: `units must hold 1 to ${OC_MAX_UNITS} units` }
  const units: OcUnit[] = []
  for (const u of raw) {
    const unit = t(u?.unit, 40), listingId = t(u?.listingId, 24)
    if (!unit) return { ok: false, error: 'a unit has no unit label' }
    if (!/^[a-f0-9]{24}$/.test(listingId)) return { ok: false, error: `unit ${unit}: listingId must be a 24-character Guesty id` }
    const n = (x: any, lo: number, hi: number, d: number) => { const v = Number(x); return Number.isFinite(v) && v >= lo && v <= hi ? v : d }
    units.push({ unit, listingId, bedrooms: Math.round(n(u?.bedrooms, 0, 12, 0)), bathrooms: n(u?.bathrooms, 0, 12, 1), guests: Math.round(n(u?.guests, 1, 30, 2)), sqft: Math.round(n(u?.sqft, 0, 20000, 0)) })
  }
  const ids = units.map(u => u.listingId), labels = units.map(u => u.unit.toLowerCase())
  if (new Set(ids).size !== ids.length) return { ok: false, error: 'the same listing is on two units' }
  if (new Set(labels).size !== labels.length) return { ok: false, error: 'the same unit label is used twice' }
  return { ok: true, args: { ownerName, ownerEmail, ownerPhone, property, llc, address, fee: Math.round(fee * 100) / 100, liveDate, terms, paperworkOnly: o?.paperworkOnly === true, stepsDone, units, teamNotes, draftInvite: o?.draftInvite === true } }
}
/** The record's steps: the named ones done (dated today), the rest left to do; the first not-done one is under way. */
export function ocSteps(done: string[], today: string): { key: string; status: 'todo' | 'doing' | 'done'; date: string; note: string }[] {
  const out = OC_STEPS.map(k => ({ key: k as string, status: (done.includes(k) ? 'done' : 'todo') as 'todo' | 'doing' | 'done', date: done.includes(k) ? today : '', note: done.includes(k) ? 'Set when the record was made from Guesty' : '' }))
  const next = out.find(x => x.status !== 'done'); if (next) next.status = 'doing'
  return out
}

/** bz_task_comment text: 1-1500 characters, no HTML, nothing that looks like a door or Wi-Fi code, money, a phone number
 *  or an email address (the crew's app is shared), and links only to Google Docs / Sheets / Drive (never Lighthouse:
 *  its open pages carry owner codes and keys, Vic PR 496). */
export const BZ_COMMENT_MAX = 1500
export const BZ_COMMENT_HOSTS = ['docs.google.com', 'drive.google.com']
export function bzCommentRefusal(body: string): string | null {
  if (!body) return 'body is empty'
  if (body.length > BZ_COMMENT_MAX) return `body is over ${BZ_COMMENT_MAX} characters`
  if (/[<>]/.test(body)) return 'body has < >'
  const links = body.match(/https?:\/\/[^\s)]+/gi) || []
  for (const l of links) {
    let host = ''
    try { const u = new URL(l); if (u.protocol !== 'https:') return 'links must be https'; host = u.hostname.toLowerCase() } catch { return 'a link is malformed' }
    if (BZ_COMMENT_HOSTS.indexOf(host) < 0) return 'links may only point to Google Docs, Sheets or Drive'
  }
  const why = tsTextRefusal(body.replace(/https?:\/\/[^\s)]+/gi, ' '))
  return why && why !== 'contains a link' ? 'body ' + why : null
}

/** guesty_rooms_set (Jon 2026-12-18): Guesty bed types (Spaces API) and the plan that brings a listing's BEDROOM spaces to
 *  the wanted beds. Bedrooms are matched in roomNumber order; the first N are edited (every other bed type on them set
 *  to 0), missing ones are added as "Bedroom n", and extra bedrooms are removed. Shared spaces and bathrooms stay. */
export const GR_BED_TYPES = ['KING_BED', 'QUEEN_BED', 'DOUBLE_BED', 'SINGLE_BED', 'SOFA_BED', 'AIR_MATTRESS', 'BUNK_BED'] as const
export type GrBedType = typeof GR_BED_TYPES[number]
export type GrBeds = Partial<Record<GrBedType, number>>
export type GrSpace = { _id: string; type: string; roomNumber?: number; name?: string; beds?: Record<string, number> }
export type GrStep = { kind: 'edit'; spaceId: string; beds: Record<string, number> } | { kind: 'add'; name: string; beds: GrBeds } | { kind: 'remove'; spaceId: string; name: string; hasBeds: boolean } | { kind: 'addBath'; name: string; type: 'FULL_BATHROOM' | 'HALF_BATHROOM' }
const bedsOf = (sp: GrSpace) => Object.fromEntries(Object.entries(sp.beds || {}).filter(([, n]) => Number(n) > 0).map(([t, n]) => [t, Number(n)]))
const sameBeds = (a: Record<string, number>, b: Record<string, number>) => { const ka = Object.keys(a).sort(), kb = Object.keys(b).sort(); return ka.join() === kb.join() && ka.every(k => a[k] === b[k]) }
export function grPlan(spaces: GrSpace[], want: GrBeds[]): GrStep[] {
  const beds = spaces.filter(x => x && x.type === 'BEDROOM').sort((a, b) => (a.roomNumber ?? 999) - (b.roomNumber ?? 999))
  const steps: GrStep[] = []
  want.forEach((w, i) => {
    const sp = beds[i]
    if (!sp) { steps.push({ kind: 'add', name: 'Bedroom ' + (i + 1), beds: w }); return }
    const have = bedsOf(sp)
    if (sameBeds(have, w as Record<string, number>)) return
    const body: Record<string, number> = { ...(w as Record<string, number>) }
    for (const t of Object.keys(have)) if (!(t in body)) body[t] = 0
    steps.push({ kind: 'edit', spaceId: sp._id, beds: body })
  })
  for (const sp of beds.slice(want.length)) steps.push({ kind: 'remove', spaceId: sp._id, name: sp.name || 'room ' + (sp.roomNumber ?? '?'), hasBeds: Object.keys(bedsOf(sp)).length > 0 })
  return steps
}
/** Bathroom spaces to add or remove so the listing has `full` full and `half` half bathrooms (extras go last-first). */
export function grBathPlan(spaces: GrSpace[], want: { full: number; half: number } | null): GrStep[] {
  if (!want) return []
  const steps: GrStep[] = []
  for (const [type, n, label] of [['FULL_BATHROOM', want.full, 'Bathroom'], ['HALF_BATHROOM', want.half, 'Half bath']] as const) {
    const have = spaces.filter(x => x && x.type === type).sort((a, b) => (a.roomNumber ?? 999) - (b.roomNumber ?? 999))
    for (let i = have.length; i < n; i++) steps.push({ kind: 'addBath', name: label + ' ' + (i + 1), type })
    for (const sp of have.slice(n)) steps.push({ kind: 'remove', spaceId: sp._id, name: sp.name || type, hasBeds: false })
  }
  return steps
}
/** True when the listing's bedrooms (roomNumber order) hold exactly the wanted beds. */
export function grMatches(spaces: GrSpace[], want: GrBeds[]): boolean { return grPlan(spaces, want).length === 0 }

/** CONTACT DETAILS AND AMOUNTS IN A BOT POST (Tess audit 12-21). The code scrubber in spContentRefusal masks door codes
 *  only: phones, emails and dollar figures passed it (rows 376-378 posted "$134.81"-style lines on Jon's own yes).
 *  Phones and emails are refused on every post. Amounts are refused under the standing yes (no person read the text);
 *  a row Jon approved himself may carry them, since he saw the figures. */
const SP_PHONE_RE = /(?<![\w.\/-])(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![\w-])/  // not inside ids like EXP-1234567890-1AB
const SP_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/
const SP_MONEY_RE = /(?:US)?\$\s?\d|\b\d[\d,]*(?:\.\d+)?\s?(?:dollars|usd|bucks)\b|\bUSD\s?\d/i
export function spDetailsRefusal(text: string, viaStanding: boolean): string | null {
  const t = String(text || '')
  if (SP_PHONE_RE.test(t)) return 'the text contains a phone number; take it out and queue again'
  if (SP_EMAIL_RE.test(t)) return 'the text contains an email address; take it out and queue again'
  if (viaStanding && SP_MONEY_RE.test(t)) return 'the text contains a dollar amount; under the standing yes amounts need Jon\'s own yes on the row'
  return null
}

/** billing_adjust args: a Breezeway task id and at least one of billedHours (0-24, null clears), excluded, note. */
export const BA_MAX_HOURS = 24
export const BA_MAX_NOTE = 300
export function cleanBillingAdjust(o: any): { ok: true; args: { taskId: string; billedHours?: number | null; excluded?: boolean; note?: string | null } } | { ok: false; error: string } {
  const taskId = String(o?.taskId ?? o?.task_id ?? '').trim()
  if (!/^\d{1,15}$/.test(taskId)) return { ok: false, error: 'taskId must be a Breezeway task id (digits)' }
  for (const k of ['overrideAmount', 'override_amount', 'extraItems', 'extra_items', 'itemOverrides', 'item_overrides', 'reviewed', 'reviewState', 'review_state', 'amount'])
    if (o && o[k] !== undefined) return { ok: false, error: k + ' is not supported: this op sets hours, leave-off and the note only' }
  const args: { taskId: string; billedHours?: number | null; excluded?: boolean; note?: string | null } = { taskId }
  if (o && o.billedHours !== undefined) {
    if (o.billedHours === null) args.billedHours = null
    else {
      const h = Number(o.billedHours)
      if (typeof o.billedHours !== 'number' || !Number.isFinite(h) || h <= 0 || h > BA_MAX_HOURS) return { ok: false, error: 'billedHours must be a number over 0 and up to ' + BA_MAX_HOURS + ', or null to clear' }
      args.billedHours = Math.ceil(h * 4 - 1e-9) / 4
    }
  }
  if (o && o.excluded !== undefined) {
    if (typeof o.excluded !== 'boolean') return { ok: false, error: 'excluded must be true or false' }
    args.excluded = o.excluded
  }
  if (o && o.note !== undefined) {
    if (o.note === null || o.note === '') args.note = null
    else {
      const n = String(o.note).replace(/\r/g, '').trim()
      if (typeof o.note !== 'string' || n.length > BA_MAX_NOTE) return { ok: false, error: 'note must be text up to ' + BA_MAX_NOTE + ' characters' }
      if (/[<>\n]/.test(n)) return { ok: false, error: 'note must be one plain line (no HTML, no line breaks)' }
      if (/@|https?:|\b\d{3}[\s.-]?\d{3}[\s.-]?\d{4}\b|\b(code|clave|c[oó]digo|pin|password|wifi)\b/i.test(n)) return { ok: false, error: 'note must not carry emails, links, phone numbers or codes' }
      args.note = n
    }
  }
  if (args.billedHours === undefined && args.excluded === undefined && args.note === undefined) return { ok: false, error: 'nothing to change: give billedHours, excluded or note' }
  return { ok: true, args }
}
