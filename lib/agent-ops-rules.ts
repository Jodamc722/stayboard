// AGENT OPS QUEUE: the rules only (no imports, so the tests run them directly). lib/agent-ops.ts reads the rows,
// runs these checks, and calls the same server functions the Lighthouse buttons call.
// Jon 2026-12-11: "Why can't you just do it? Stop making me do stuff." Approved one-off actions go in a queue
// instead of a list of clicks for Jon. Table: agent_ops (migration 208), written by Eve with the service role.

export const OPS = ['review_reply', 'agreement_import', 'garden_port', 'garden_reconcile', 'slack_join', 'garden_status', 'garden_member', 'guidebook_retag', 'bz_task', 'guesty_listing_create', 'guesty_listing_set', 'onboard_link_listing'] as const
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
  | { op: 'garden_status'; room: string; from: string; to: string }
  | { op: 'garden_member'; email: string; gardenRole: string; name: string }
  | { op: 'guidebook_retag'; bookId: string }
  | { op: 'bz_task'; homeId: number; department: BzDept; name: string; description: string; scheduledDate: string; priority: BzPriority; assigneeIds: number[]; dueDate?: string }
  | { op: 'guesty_listing_create' } & GlArgs
  | { op: 'guesty_listing_set'; listingId: string; patch: GlPatch }
  | { op: 'onboard_link_listing'; code: string; listingId: string; unit: string; replace: boolean }

/** guesty_listing_create (Jon 2026-12-12, Bunkhouse): one new Guesty listing for a unit being onboarded. ACTIVE so
 *  Breezeway imports it, no channels, no price, and the calendar is closed from today to blockUntil so nothing can
 *  be booked before launch. The combo link between listings (Capri 115/116 style) is not set here: Guesty's API
 *  does not show it, so it stays a person's one setting until the API is confirmed. */
export type GlArgs = { nickname: string; title: string; street: string; unit: string; city: string; state: string; zipcode: string; country: string
  accommodates: number; bedrooms: number; bathrooms: number; propertyType: string; tags: string[]; blockUntil: string; basePrice?: number }
export const GL_PROPERTY_TYPES = ['Apartment', 'House', 'Condominium', 'Townhouse', 'Loft', 'Villa', 'Bungalow', 'Cottage', 'Guesthouse', 'Other']
export const GL_MAX_BLOCK_DAYS = 400
/** Optional starting nightly base rate in USD (Jon 2026-12-12: "set base rate at 1000 for now"). Whole dollars, 25-5000. */
export const GL_MIN_BASE = 25, GL_MAX_BASE = 5000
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
/** The fields guesty_listing_set may change on an onboarding listing. Never channels, prices, photos or the calendar. */
export type GlPatch = { isListed?: boolean; bedrooms?: number; bathrooms?: number; accommodates?: number
  rooms?: GlRoom[]
  address?: { full: string; street: string; apt?: string; city: string; state: string; zipcode: string; country: string } }
/** Guesty bed types (the ones our listings use). Owner form names map: King, Queen, Full=DOUBLE_BED, Twin=SINGLE_BED, Bunk, sofa sleeper. */
export const GL_BED_TYPES = ['KING_BED', 'QUEEN_BED', 'DOUBLE_BED', 'SINGLE_BED', 'BUNK_BED', 'SOFA_BED'] as const
export type GlRoom = { roomNumber: number; beds: { type: (typeof GL_BED_TYPES)[number]; quantity: number }[] }
/** Rooms as a stable string (room number, then bed type) so Guesty's copy can be compared with ours. */
export function glRoomsKey(rooms: any): string {
  const list = Array.isArray(rooms) ? rooms : []
  return list.map((r: any) => ({ n: Number(r?.roomNumber), beds: (Array.isArray(r?.beds) ? r.beds : []).filter((b: any) => Number(b?.quantity) > 0).map((b: any) => `${b.type}x${Number(b.quantity)}`).sort() }))
    .filter((r: any) => r.beds.length).sort((a: any, b: any) => a.n - b.n).map((r: any) => `${r.n}:${r.beds.join('+')}`).join('|')
}
/** Validate rooms: [{roomNumber, beds:[{type, quantity}]}]. Room 0 = common area (sofa bed); bedrooms are 1..n. */
export function glRooms(x: any): { ok: true; rooms: GlRoom[] } | { ok: false; error: string } {
  if (!Array.isArray(x) || !x.length || x.length > 12) return { ok: false, error: 'rooms must be a list of 1-12 rooms' }
  const seen = new Set<number>(); const rooms: GlRoom[] = []
  for (const r of x) {
    const n = Number(r?.roomNumber)
    if (!Number.isInteger(n) || n < 0 || n > 20 || seen.has(n)) return { ok: false, error: 'each room needs a unique roomNumber 0-20 (0 = common area)' }
    seen.add(n)
    if (!Array.isArray(r?.beds) || !r.beds.length || r.beds.length > 6) return { ok: false, error: `room ${n} needs 1-6 bed entries` }
    const beds: GlRoom['beds'] = []
    for (const b of r.beds) {
      const q = Number(b?.quantity)
      if (!(GL_BED_TYPES as readonly string[]).includes(String(b?.type))) return { ok: false, error: `room ${n}: bed type must be one of ${GL_BED_TYPES.join(', ')}` }
      if (!Number.isInteger(q) || q < 1 || q > 6) return { ok: false, error: `room ${n}: bed quantity must be 1-6` }
      beds.push({ type: b.type, quantity: q })
    }
    rooms.push({ roomNumber: n, beds })
  }
  return { ok: true, rooms: rooms.sort((a, b) => a.roomNumber - b.roomNumber) }
}
/** Does Guesty's copy now show every patched field? Returns the fields that still differ. */
export function glPatchMismatch(p: GlPatch, l: any): string[] {
  const out: string[] = []
  for (const k of ['isListed', 'bedrooms', 'bathrooms', 'accommodates'] as const) if (p[k] !== undefined && l?.[k] !== p[k]) out.push(k)
  if (p.address && String(l?.address?.street || '') !== p.address.street) out.push('address')
  if (p.rooms && glRoomsKey(l?.listingRooms) !== glRoomsKey(p.rooms)) out.push('rooms')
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
const s = (x: any) => (typeof x === 'string' ? x.trim() : '')

/** The arguments a row may carry, checked and trimmed. Anything else is refused, never guessed. */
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
      const homeId = Number(o.homeId ?? o.home_id), name = s(o.name), description = s(o.description)
      const department = s(o.department || 'maintenance').toLowerCase() as BzDept
      const priority = s(o.priority || 'normal').toLowerCase() as BzPriority
      const scheduledDate = s(o.scheduledDate ?? o.scheduled_date), dueDate = s(o.dueDate ?? o.due_date) || undefined
      const ids = Array.isArray(o.assigneeIds ?? o.assignees) ? (o.assigneeIds ?? o.assignees) : (o.assigneeId != null ? [o.assigneeId] : [])
      if (!Number.isInteger(homeId) || homeId <= 0) return { ok: false, error: 'homeId (a Breezeway home id) is missing or malformed' }
      if ((BZ_DEPTS as readonly string[]).indexOf(department) < 0) return { ok: false, error: `department must be one of ${BZ_DEPTS.join(', ')}` }
      if ((BZ_PRIORITIES as readonly string[]).indexOf(priority) < 0) return { ok: false, error: `priority must be one of ${BZ_PRIORITIES.join(', ')}` }
      if (!name || name.length > 120 || /[<>]/.test(name)) return { ok: false, error: 'name is empty, over 120 characters, or has < >' }
      if (description.length > BZ_MAX_DESC || /[<>]/.test(description)) return { ok: false, error: `description is over ${BZ_MAX_DESC} characters or has < >` }
      if (!YMD.test(scheduledDate)) return { ok: false, error: 'scheduledDate must be YYYY-MM-DD' }
      if (dueDate && (!YMD.test(dueDate) || dueDate < scheduledDate)) return { ok: false, error: 'dueDate must be YYYY-MM-DD on or after scheduledDate' }
      const assigneeIds = ids.map((x: any) => Number(x))
      if (assigneeIds.length > 3 || assigneeIds.some((x: number) => !Number.isInteger(x) || x <= 0)) return { ok: false, error: 'assigneeIds must be up to 3 Breezeway person ids' }
      return { ok: true, args: { op, homeId, department, name, description, scheduledDate, priority, assigneeIds, ...(dueDate ? { dueDate } : {}) } }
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
      if (o.address !== undefined) {
        const ad = o.address && typeof o.address === 'object' ? o.address : {}
        const street = s(ad.street), apt = s(ad.unit ?? ad.apt), city = s(ad.city), state = s(ad.state), zipcode = s(ad.zipcode ?? ad.zip), country = s(ad.country) || 'United States'
        for (const [k, v, max] of [['street', street, 100], ['city', city, 60], ['state', state, 40], ['country', country, 60]] as const) if (!v || v.length > max || !GL_TEXT.test(v)) return { ok: false, error: `address ${k} is missing, too long, or has unusual characters` }
        if (apt && (apt.length > 30 || !GL_TEXT.test(apt))) return { ok: false, error: 'address unit is too long or has unusual characters' }
        if (!/^\d{5}(-\d{4})?$/.test(zipcode)) return { ok: false, error: 'address zipcode must be a US zip' }
        patch.address = { full: `${street}${apt ? ' ' + apt : ''}, ${city}, ${state} ${zipcode}, ${country}`, street, ...(apt ? { apt } : {}), city, state, zipcode, country }
      }
      if (o.rooms !== undefined) {
        // Jon 12-12: bed sizes from the owner's onboarding answers. Replaces the listing's whole room/bed list.
        const r = glRooms(o.rooms); if (!r.ok) return r
        const bedroomsNow = patch.bedrooms
        if (bedroomsNow !== undefined && r.rooms.some(x => x.roomNumber > bedroomsNow)) return { ok: false, error: 'a room number is higher than the bedroom count' }
        patch.rooms = r.rooms
      }
      if (!Object.keys(patch).length) return { ok: false, error: 'nothing to change: give isListed, bedrooms, bathrooms, accommodates, address or rooms' }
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
      return { ok: true, args: { op, nickname, title, street, unit, city, state, zipcode, country, accommodates, bedrooms, bathrooms, propertyType, tags, blockUntil, ...(hasBase ? { basePrice } : {}) } }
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

/** A Jon-approval reference: the id of the message or card where he said yes. */
export const APPROVAL_REF = /^cmsg_[A-Za-z0-9]{10,}$/

/** May this row run now? Dry rows always may. A live row needs an approver who passes `isApprover` (the superadmin
 *  list, lib/access isSuperadmin), a cmsg_ reference to that yes, and room in this run's live budget.
 *  Security 2026-12-11: approved_by is free text, so it is checked, never trusted. A failed check BLOCKS the row. */
export function mayRun(row: OpRow, liveSoFar: number, isApprover: (who: string) => boolean = () => false):
  { run: true } | { run: false; status: 'refused' | 'blocked' | null; reason: string } {
  if (row.status && row.status !== 'queued') return { run: false, status: null, reason: `status is ${row.status}` }
  if (!(OPS as readonly string[]).includes(row.op)) return { run: false, status: 'refused', reason: `unknown op "${row.op}"` }
  if (row.dry) return { run: true }
  const who = s(row.approved_by)
  if (!who) return { run: false, status: 'blocked', reason: 'live row with no approved_by' }
  if (!isApprover(who)) return { run: false, status: 'blocked', reason: `approved_by "${who.slice(0, 80)}" is not an approver` }
  if (!APPROVAL_REF.test(s(row.approval_ref))) return { run: false, status: 'blocked', reason: 'live row needs approval_ref = the cmsg_ id of the yes' }
  if (liveSoFar >= MAX_LIVE_PER_RUN) return { run: false, status: null, reason: 'live budget for this run is used; next run' }
  return { run: true }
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
