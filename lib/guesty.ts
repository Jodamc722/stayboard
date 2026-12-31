// Guesty Open API client - token persisted in Supabase + sync helpers.
//
// Architecture:
//   token()       -> reads cached OAuth token from Supabase, refreshes if expired
//   api()         -> authed fetch helper; surfaces 429/4xx as readable errors
//   sync*()       -> pull paginated data from Guesty and upsert into Supabase
//   listings/reservations/etc helpers below are LOCAL reads from Supabase, not Guesty.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { parseListing } from './parse-listing'
import { CHANNELS_MOVED_KEY, HOLD_MINUTES, channelsMoved, readQuota, shouldYield, type GuestyQuota } from './listing-refresh-rules'
import { setSetting } from './app-settings'
import { fetchWithTimeout } from './fetch-timeout'
import { cleanGuestName } from './guest-name'

const BASE      = process.env.GUESTY_BASE_URL  || 'https://open-api.guesty.com/v1'
const TOKEN_URL = process.env.GUESTY_TOKEN_URL || 'https://open-api.guesty.com/oauth2/token'
const CID       = process.env.GUESTY_CLIENT_ID
const CSEC      = process.env.GUESTY_CLIENT_SECRET
const ACCOUNT_ID = process.env.GUESTY_ACCOUNT_ID || '68af6c6fc3307ffd38a1c2b6'

// ------------------------------------------------------------
// Token cache (Supabase-backed so all serverless instances share one)
// ------------------------------------------------------------
type CachedToken = { access_token: string; expires_at: string }

async function readCachedToken(): Promise<CachedToken | null> {
  const sb = supabaseAdmin()
  const { data, error } = await sb
    .from('guesty_tokens')
    .select('access_token, expires_at')
    .eq('id', 'singleton')
    .maybeSingle()
  if (error) {
    console.error('[guesty] read token error', error.message)
    return null
  }
  return data as CachedToken | null
}

async function writeCachedToken(access_token: string, expires_in_sec: number) {
  const expires_at = new Date(Date.now() + expires_in_sec * 1000).toISOString()
  const sb = supabaseAdmin()
  const { error } = await sb
    .from('guesty_tokens')
    .upsert({ id: 'singleton', access_token, expires_at, updated_at: new Date().toISOString() })
  if (error) console.error('[guesty] write token error', error.message)
}

export async function getToken(force = false): Promise<string> {
  if (!CID || !CSEC) throw new Error('GUESTY_CLIENT_ID / GUESTY_CLIENT_SECRET not set')
  if (!force) {
    const cached = await readCachedToken()
    if (cached) {
      const expiresAt = new Date(cached.expires_at).getTime()
      // Refresh 5 minutes before expiry
      if (expiresAt > Date.now() + 5 * 60_000) return cached.access_token
    }
  }
  // 20s, never retried on a timeout: Guesty rations new tokens, so a second mint is not free.
  const r = await fetchWithTimeout(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      scope: 'open-api',
      client_id: CID,
      client_secret: CSEC
    })
  }, { label: 'Guesty auth' })
  if (!r.ok) {
    const body = await r.text().catch(() => '')
    throw new Error(`Guesty auth ${r.status}: ${body.slice(0, 300)}`)
  }
  const d = await r.json() as { access_token: string; expires_in: number }
  await writeCachedToken(d.access_token, d.expires_in)
  return d.access_token
}

/** Guesty asked us to slow down, or is close to it, and the caller chose to come back later. */
export class GuestyBusy extends Error { constructor(why = 'Guesty 429') { super('Guesty is busy (' + why + '); trying again on the next run'); this.name = 'GuestyBusy' } }

// ------------------------------------------------------------
// Authed fetch with retry on 401 (token rotation) and pause on 429
// ------------------------------------------------------------
async function api<T>(path: string, init?: RequestInit, opts?: { noRefresh?: boolean; yieldOn429?: boolean; onHeaders?: (h: Headers) => void }): Promise<T> {
  let attempt = 0
  let forceRefresh = false
  while (true) {
    attempt++
    const token = await getToken(forceRefresh)
    forceRefresh = false
    // 20s per call; a timed-out read is retried once, then thrown (lib/fetch-timeout).
    const r = await fetchWithTimeout(`${BASE}${path}`, {
      ...init,
      headers: {
        ...(init?.headers || {}),
        Authorization: `Bearer ${token}`,
        Accept: 'application/json'
      },
      cache: 'no-store'
    }, { label: `Guesty ${path.split('?')[0]}` })
    // refresh token once on real auth failure — except for the Guesty v3 reads (lib/guesty-v3): a v3 endpoint
    // refusing our token must never mint new tokens (Guesty rations them) and starve the legacy connection.
    if (r.status === 401 && attempt === 1 && !opts?.noRefresh) { forceRefresh = true; continue }
    opts?.onHeaders?.(r.headers)
    // A caller that can wait for its next turn (the ten-minute listings pull) stops here instead of competing for the
    // account's shared limit with the booking and message feeds.
    if (r.status === 429 && opts?.yieldOn429) throw new GuestyBusy()
    if (r.status === 429 && attempt < 6) {                            // back off + retry, REUSING the same token (don't hammer the token endpoint)
      const wait = Math.min(1000 * attempt, 8000)
      await new Promise(res => setTimeout(res, wait))
      continue
    }
    if (!r.ok) {
      const body = await r.text().catch(() => '')
      throw new Error(`Guesty ${path} ${r.status}: ${body.slice(0, 300)}`)
    }
    // Some writes (a webhook subscription's PUT) answer 200 with nothing in the body: that is a success, not a parse error.
    const text = await r.text()
    return (text.trim() ? JSON.parse(text) : {}) as T
  }
}

// ------------------------------------------------------------
// Availability calendar (read-only) — how far out a listing is bookable
// ------------------------------------------------------------
export type CalDay = { date?: string; status?: string; allotment?: number | null; blocks?: Record<string, any> | null }

// Retrieve the optimized/minified calendar for one listing over a date range. The Guesty minified
// response nests the day array at data.days.calendar; each day carries a `blocks` object (e.g. { b },
// and { bw } when the date is beyond the listing's BOOKING WINDOW). We read the path defensively.
export async function getListingCalendar(listingId: string, startDate: string, endDate: string): Promise<CalDay[]> {
  const payload = await api<any>(`/availability-pricing/api/calendar/listings/minified/${listingId}?startDate=${startDate}&endDate=${endDate}&includeAllotment=true&view=compact`)
  const days = payload?.data?.days?.calendar
    ?? payload?.data?.calendar
    ?? (Array.isArray(payload?.data) ? payload.data : null)
    ?? (Array.isArray(payload) ? payload : [])
  return Array.isArray(days) ? (days as CalDay[]) : []
}

// ── MULTI-CALENDAR (Jon, 2026-08-10: "pull that data from Guesty multi cal") ────────────────
// One call covers many listings, which is the only practical way to ask "what is blocked across
// the whole portfolio this month" — 233 single-listing calls would time out long before it
// finished. Guesty caps the listingIds per request, so this chunks and stitches.
//
// The response shape has moved around between Guesty API versions, so every path is read
// defensively and a day is normalised to { listingId, date, status, blocks, note }. A chunk that
// fails is skipped rather than taking the whole pull down — a partial blocked list still beats no
// blocked list on a morning brief.
// THE BLOCK AS GUESTY HAS IT (Jon, 2026-10-06: "see how the block is labeled in Guesty"). A manual
// block in Guesty carries a reason picked from their list ("Offboarded", "Owner stay", "Maintenance"),
// a free note, who made it, when, and its REAL start and end — which can run far past any window
// we happen to look at. All of that is on the day as `blockRefs`; we keep it rather than our
// label for the flag.
export type BlockRef = {
  id: string
  type: string          // Guesty's flag: m, o, bd, sr …
  reason: string | null // Guesty's "block reason" label, exactly as the team sees it there
  note: string | null
  createdBy: string | null
  createdAt: string | null
  start: string | null  // YYYY-MM-DD
  end: string | null    // YYYY-MM-DD (Guesty's endDate is the last blocked night)
}
export type MultiCalDay = {
  listingId: string
  date: string
  status: string
  blocks: Record<string, any>
  note: string | null
  reservationId: string | null
  refs: BlockRef[]
  raw?: any
}
const CAL_CHUNK = 20

export async function getMultiCalendar(listingIds: string[], startDate: string, endDate: string): Promise<MultiCalDay[]> {
  const ids = Array.from(new Set(listingIds.map(x => String(x || '')).filter(Boolean)))
  const out: MultiCalDay[] = []
  for (let i = 0; i < ids.length; i += CAL_CHUNK) {
    const chunk = ids.slice(i, i + CAL_CHUNK)
    try {
      const qs = new URLSearchParams({ listingIds: chunk.join(','), startDate, endDate })
      const payload = await api<any>(`/availability-pricing/api/calendar/listings?${qs.toString()}`)
      const rows: any[] =
        (Array.isArray(payload?.data?.days) ? payload.data.days : null)
        ?? (Array.isArray(payload?.data?.days?.calendar) ? payload.data.days.calendar : null)
        ?? (Array.isArray(payload?.data?.calendar) ? payload.data.calendar : null)
        ?? (Array.isArray(payload?.data) ? payload.data : null)
        ?? (Array.isArray(payload) ? payload : [])
      for (const d of rows) {
        const lid = String(d?.listingId || d?.listing?._id || d?.listing_id || '')
        const date = String(d?.date || d?.day || '').slice(0, 10)
        if (!lid || !date) continue
        const blocks = (d?.blocks && typeof d.blocks === 'object') ? d.blocks : {}
        out.push({
          listingId: lid,
          date,
          status: String(d?.status || '').toLowerCase(),
          blocks,
          note: d?.note ? String(d.note) : (d?.blockRef?.note ? String(d.blockRef.note) : null),
          reservationId: d?.reservationId || d?.reservation?._id || d?.blockRef?.reservationId || null,
          refs: (Array.isArray(d?.blockRefs) ? d.blockRefs : d?.blockRef ? [d.blockRef] : []).map((b: any): BlockRef => ({
            id: String(b?._id || ''), type: String(b?.type || ''),
            reason: b?.blockReason ? String(b.blockReason) : null, note: b?.note ? String(b.note) : null,
            createdBy: b?.createdBy ? String(b.createdBy) : null, createdAt: b?.createdAt ? String(b.createdAt) : null,
            start: b?.startDate ? String(b.startDate).slice(0, 10) : null, end: b?.endDate ? String(b.endDate).slice(0, 10) : null,
          })),
          raw: d,
        })
      }
    } catch { /* this chunk is missing; the rest of the portfolio still reports */ }
    await new Promise(r => setTimeout(r, 120))
  }
  return out
}

/**
 * Block nights in Guesty so nothing can be booked over upkeep work (Jon, 2026-10-16: "if PM task,
 * recommend blocking the unit if no arrival"). `startDate`..`endDate` are the NIGHTS blocked,
 * inclusive (Guesty's endDate is the last blocked night). Reason "Maintenance", with a note saying
 * what and who, so anyone in Guesty sees why. Only ever called on a person's click.
 * Docs: PUT /availability-pricing/api/calendar/listings/{id} { startDate, endDate, status, blockReason, note }.
 */
export async function blockListingNights(listingId: string, startDate: string, endDate: string, note: string, blockReason: 'Maintenance' | 'Owner block' | 'Other' = 'Maintenance'): Promise<void> {
  await api<any>(`/availability-pricing/api/calendar/listings/${encodeURIComponent(listingId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ startDate, endDate, status: 'unavailable', blockReason, note: note.slice(0, 300) }),
  })
}

// A day the OPS team needs to know about: the unit cannot be sold and it is not because a guest
// booked it. Guesty flags reservation days on the same `unavailable` status as an owner block or a
// maintenance hold, so the reservation markers have to be excluded explicitly or every occupied
// night reads as "blocked".
const RESERVATION_KEYS = ['r', 'reserved', 'reservation', 'booked', 'b']
// Blocks that are a pricing/policy artifact rather than someone taking the unit out of service.
const NON_OPS_KEYS = ['bw', 'bookingwindow', 'a', 'advancenotice', 'an', 'lm', 'lead']
export function isOpsBlock(d: MultiCalDay): boolean {
  const st = d.status
  const unavailable = st === 'unavailable' || st === 'blocked' || st === 'booked'
  if (!unavailable) return false
  if (d.reservationId) return false
  const on = Object.keys(d.blocks || {}).filter(k => {
    const v = (d.blocks as any)[k]
    return v === true || (v && typeof v === 'object')
  }).map(k => k.toLowerCase())
  if (on.some(k => RESERVATION_KEYS.includes(k))) return false
  // Nothing but booking-window / advance-notice flags is not an ops problem.
  const meaningful = on.filter(k => !NON_OPS_KEYS.includes(k))
  if (on.length && !meaningful.length) return false
  return true
}

// "Bookable" for our horizon = the date is within the listing's booking window. Guesty marks dates
// beyond the booking window with a `bw` block; other blocks (b/reservations/manual) still sit INSIDE
// the window, so we ignore them here - we only care how far ahead a guest could place a booking.
export function dayIsAvailable(d: CalDay): boolean {
  const bl = d.blocks || {}
  return !bl.bw
}

// ------------------------------------------------------------
// Field mappers (Guesty raw -> Supabase schema)
// ------------------------------------------------------------
function nightsBetween(ci?: string, co?: string): number | null {
  if (!ci || !co) return null
  const a = new Date(ci).getTime(); const b = new Date(co).getTime()
  if (isNaN(a) || isNaN(b)) return null
  return Math.round((b - a) / 86_400_000)
}

function num(v: any): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v); return isNaN(n) ? null : n
}

function mapReservation(r: any) {
  const m = r.money || {}
  return {
    id:                r._id || r.id,
    listing_id:        r.listingId || r.listing?._id || r.listing?.id || null,
    listing_name:      r.listing?.nickname || r.listing?.title || null,
    guest_id:          r.guest?._id || r.guest?.id || r.guestId || null,
    // REPAIRED AT THE SOURCE (2026-11-10, lib/guest-name): Expedia hands Guesty "MAR??A GABRIELA" — stored as
    // "María Gabriela", so every page, Slack post and Eve read gets the name a person would write. `raw` keeps Guesty's own.
    guest_name:        cleanGuestName(r.guest?.fullName || [r.guest?.firstName, r.guest?.lastName].filter(Boolean).join(' '), [r.guest?.firstName, r.guest?.lastName].filter(Boolean).join(' ')) || null,
    guest_email:       r.guest?.email || null,
    guest_phone:       r.guest?.phone || null,
    // Use Guesty's authoritative LOCAL calendar dates (timezone-proof). Fall back to the
    // date prefix of the timestamp (no UTC conversion) only if the localized field is absent.
    check_in:          r.checkInDateLocalized  || (r.checkIn  ? String(r.checkIn).slice(0, 10)  : null),
    check_out:         r.checkOutDateLocalized || (r.checkOut ? String(r.checkOut).slice(0, 10) : null),
    nights:            r.nightsCount ?? r.nights ?? nightsBetween(r.checkIn, r.checkOut),
    status:            (r.status || '').toLowerCase() || null,
    source:            (r.source || r.channel || '').toLowerCase() || null,
    confirmation_code: r.confirmationCode || r.confirmation_code || null,
    money_total:       num(m.hostPayout ?? m.totalPaid ?? m.fareAccommodation ?? m.netIncome),
    money_paid:        num(m.totalPaid),
    money_balance:     num(m.balanceDue),
    money_currency:    m.currency || 'USD',
    notes:             r.note || r.notes || null,
    custom_fields:     Array.isArray(r.customFields) ? r.customFields : null,
    conversation_id:   r.conversation?._id || r.conversationId || null,
    created_at:        r.createdAt || null,
    // Stamped on every upsert (2026-12-09): the column default only fired on first insert, so row
    // freshness read as June for bookings synced this morning.
    synced_at:         new Date().toISOString(),
    raw:               r
  }
}

// (parseListing moved to lib/parse-listing.ts so the Listings page can re-parse client-side)

export function mapListing(l: any) {
  const addr = l.address || {}
  const tags = Array.isArray(l.tags) ? l.tags : []
  const { building, unit, room_type } = parseListing(l.nickname, l.title)
  return {
    id:            l._id || l.id,
    title:         l.title || null,
    nickname:      l.nickname || null,
    building, unit, room_type,
    tags,
    address_full:  addr.full || null,
    address_city:  addr.city || null,
    address_state: addr.state || null,
    bedrooms:      l.bedrooms ?? null,
    bathrooms:     l.bathrooms ?? null,
    beds:          l.beds ?? null,
    max_occupancy: l.accommodates ?? l.personCapacity ?? null,
    status:        l.active === false ? 'inactive' : 'active',
    pictures:      Array.isArray(l.pictures) ? l.pictures.map((p: any) => p.original || p.regular || p.thumbnail || p).filter(Boolean) : [],
    amenities:     Array.isArray(l.amenities) ? l.amenities : [],
    synced_at:     new Date().toISOString(),
    raw:           l
  }
}

function mapConversation(c: any) {
  // Guesty embeds the guest + reservation(s) + listing under raw.meta (NOT at top level).
  const meta: any = c.meta || {}
  const res0: any = Array.isArray(meta.reservations) && meta.reservations.length ? meta.reservations[0] : null
  const lst: any = res0?.listing
  return {
    id:                   c._id || c.id,
    reservation_id:       res0?._id || c.reservationId || c.reservation?._id || null,
    listing_id:           (lst && (lst._id || lst.id)) || c.listingId || c.listing?._id || null,
    guest_name:           cleanGuestName(meta.guest?.fullName || c.guest?.fullName || c.lastMessage?.from?.fullName, c.guest?.fullName, [meta.guest?.firstName, meta.guest?.lastName].filter(Boolean).join(' ')) || null,
    channel:              (c.channel || c.lastMessage?.module || res0?.source || 'other').toLowerCase(),
    last_message_at:      c.lastMessageAt || c.lastMessageReceivedAt || c.updatedAt || c.createdAt || null,
    last_message_preview: (c.lastMessage?.body || '').slice(0, 200) || null,
    unread_count:         c.unreadCount ?? 0,
    raw:                  c
  }
}

// WHO IS "US" IN A GUESTY THREAD. Guesty types its own side of a conversation — an employee, a
// logged-in user, or the account itself. It does NOT type the guest: a guest message simply has no
// `from.type` at all.
const GUESTY_HOST_TYPES = new Set(['employee', 'user', 'account', 'agent', 'staff', 'admin'])
// Guesty's own activity entries, filed into the same thread. Never sent to anybody.
const GUESTY_LOG_KINDS = new Set(['log', 'note'])

function mapMessage(conversationId: string, m: any) {
  const fromType = (m.from?.type || m.author?.type || '').toLowerCase()
  const moduleObj: any = (m.module && typeof m.module === 'object') ? m.module : null
  const moduleStr = String(moduleObj ? (moduleObj.type ?? moduleObj.name ?? '') : (m.module ?? m.type ?? '')).toLowerCase() || null

  // 🔴 2026-08-26 — THIS WAS WRONG FOR THE LIFE OF THE APP, AND SILENTLY.
  // The old test was `fromType === 'guest' || m.isIncoming === true`. Guesty sends NEITHER: there
  // is no 'guest' type in the payload and `isIncoming` is absent from all 25,074 messages we hold.
  // So every single message — including "Thanks for the quick reply." — was filed as `host`.
  // Nothing crashed; the data just quietly said the guests had never spoken. That broke the
  // messages page's response KPIs, the sentiment scan's HOST/GUEST transcript, every
  // awaiting-reply count, and Eve reading a thread back as if we had talked to ourselves.
  //
  // The real signal is the reverse of what was being looked for: Guesty types OUR side
  // (employee | user | account) and leaves the guest's side untyped.
  // AN UNTYPED POST THAT NAMES OUR OWN ACCOUNT AS ITS AUTHOR IS OURS (2026-11-10). A reply typed
  // straight into the Airbnb / Vrbo app may reach Guesty without a `from.type`; filed as "guest" it
  // would keep the thread in Needs reply after we had answered. The one signal that cannot be a
  // guest is the author id being this Guesty account's own id — only that flips an untyped post to
  // host. No id, or any other id, and the classification is exactly as before.
  const fromId = String(m.from?._id ?? m.from?.id ?? m.author?._id ?? m.author?.id ?? '')
  const fromIsAccount = !!fromId && !!ACCOUNT_ID && fromId === ACCOUNT_ID
  const sender =
    (GUESTY_LOG_KINDS.has(moduleStr || '') || fromType === 'system') ? 'system'
    : (fromType && GUESTY_HOST_TYPES.has(fromType)) ? 'host'
    : fromIsAccount ? 'host'
    : 'guest'
  const body = m.body ?? m.text ?? m.message ?? m.content ?? m.rawMessage?.text ?? ''
  const sentAt = m.createdAt ?? m.sentAt ?? m.timestamp ?? m.date ?? null
  const id = m._id ?? m.id ?? `${conversationId}:${sentAt ?? ''}:${String(body || '').slice(0, 40)}`
  const authorName = m.from?.fullName ?? m.author?.fullName ?? null

  // WAS THIS A PERSON OR A TEMPLATE? (2026-08-26)
  // Guesty sends its automated messages AS the host, so for years a template firing at 3pm and
  // Karla typing a reply landed in this table identically. Every response-time number counted the
  // robot as us, and the sentiment scan read both as "HOST". The evidence is in the payload we
  // already store; nobody ever read it back out.
  //
  // THREE-VALUED ON PURPOSE. true = we can point at an automation marker. false = a named human
  // authored it. null = we genuinely cannot tell, which is the honest answer for a payload that
  // carries neither. Everything downstream treats null as unknown rather than as human, because a
  // flattering guess about response time is worse than a visible gap.
  const automationMarker = !!(
    m.automationId || m.autoMessageId || m.automationRuleId || m.ruleId || m.templateId ||
    (Array.isArray(moduleObj?.templateValues) && moduleObj.templateValues.length > 0) ||
    /auto/i.test(moduleStr || '') ||
    /auto/i.test(String(m.sentBy?.type ?? '')) ||
    /auto/i.test(String(m.from?.type ?? ''))
  )
  const isAutomated: boolean | null =
    sender !== 'host' ? null
    : automationMarker ? true
    : authorName ? false
    : null

  return {
    id,
    conversation_id: conversationId,
    sender,
    sender_name:     authorName ?? (sender === 'system' ? 'System' : null),
    body:            body || null,
    sent_at:         sentAt,
    attachments:     Array.isArray(m.attachments) ? m.attachments : null,
    module:          moduleStr,
    is_automated:    isAutomated,
    raw:             m
  }
}

function mapCustomField(c: any) {
  // THE SHAPE, CONFIRMED LIVE 2026-08-25 against the account endpoint:
  //   { fieldId, key, displayName, object, type, options, isPublic }
  //   e.g. { fieldId:'695af1454ebbdc00137c3f41', key:'Door code', displayName:'door_code',
  //          object:'listing', type:'text' }
  //
  // 🔴 THE ID IS `fieldId`. It is not `_id` and not `id` — both are absent. This mapper read
  // `c._id || c.id`, so EVERY row mapped to a null id and was dropped by the `r.id && r.name`
  // filter downstream. Guesty served 35 definitions and the table stayed empty, which is why
  // resolving the order-form field by name failed while the field existed the whole time.
  //
  // And `key`/`displayName` are the other way round from what the 2026-08-19 note claimed: `key`
  // is the HUMAN LABEL ("Door code") and `displayName` is the MERGE-TAG SLUG ("door_code", used in
  // Guesty templates as {{door_code}}). Both are stored so either resolves a field by name.
  return {
    id:      c.fieldId || c._id || c.id,
    name:    c.key || c.displayName || c.fieldName || c.name || '',
    slug:    c.displayName || c.key || c.slug || null,
    type:    (c.type || 'text').toLowerCase(),
    target:  String(c.object || c.objectType || c.target || 'reservation').toLowerCase().replace(/s$/, ''),
    options: c.options || c.values || null
  }
}

// ------------------------------------------------------------
// Sync - paginated pulls + upsert to Supabase
// ------------------------------------------------------------
async function recordSync(entity: string, items_synced: number, last_error: string | null = null) {
  const sb = supabaseAdmin()
  await sb.from('guesty_sync_status').upsert({
    entity,
    last_sync_at: new Date().toISOString(),
    last_error,
    items_synced,
    updated_at: new Date().toISOString()
  })
}

/** Mark a feed unclean without touching last_sync_at (the watermark). */
async function recordSyncError(entity: string, last_error: string) {
  await supabaseAdmin().from('guesty_sync_status').upsert({ entity, last_error, updated_at: new Date().toISOString() })
}

async function getSince(entity: string): Promise<string | null> {
  const sb = supabaseAdmin()
  const { data, error } = await sb.from('guesty_sync_status').select('last_sync_at, last_error').eq('entity', entity).maybeSingle()
  if (error || !data || data.last_error || !data.last_sync_at) return null
  return new Date(new Date(data.last_sync_at).getTime() - 5 * 60_000).toISOString()
}
function sinceFilter(iso: string): string {
  const f = [{ field: 'lastUpdatedAt', operator: '$gte', value: iso }]
  return `&filters=${encodeURIComponent(JSON.stringify(f))}`
}

// lastUpdatedAt (2026-09-28 audit #3): without it raw.lastUpdatedAt was always empty, so the owner
// audit's "changed / canceled after its statement was built" check could never fire and the
// incremental early-stop below was dead code. Rows pick it up on their next pull.
// guestsCount + numberOfGuests (2026-10-27, Botanica → Cloudbeds export): every reader of
// raw.guestsCount / raw.numberOfGuests (guestSplit, the registration notices, the Salato verify
// board, the occupancy export) was reading a field the pull never asked for, so adults and children
// were blank on every row. Rows pick them up on their next pull; the bookings export can backfill.
// plannedArrival + plannedDeparture (2026-12-22, ops desk audit): the guest's expected check-in/out times, read-only, so
// we can measure how often they are filled before the desk uses them. Nothing reads them yet.
const FIELDS = encodeURIComponent('status guest listing checkIn checkOut checkInDateLocalized checkOutDateLocalized nightsCount guestsCount numberOfGuests money source customFields confirmationCode createdAt lastUpdatedAt note tags plannedArrival plannedDeparture')

/**
 * Targeted re-pull: refresh specific reservations from Guesty RIGHT NOW (folio edits, fee
 * breakouts, tag changes) instead of waiting for the incremental cron to notice them. Used
 * by the owner-audit Prep tab's "Re-check Guesty" so a folio edit maps straight back to
 * the app.
 */
export async function pullReservationsByIds(ids: string[], opts: { shadow?: boolean } = {}): Promise<number> {
  const clean = Array.from(new Set(ids.map(x => String(x || '')).filter(Boolean))).slice(0, 200)
  if (!clean.length) return 0
  const sb = supabaseAdmin()
  let total = 0
  // GUESTY V3 (2026-12-16, lib/guesty-v3): 'on' reads these through the new API (money-in included,
  // since a targeted re-pull is always about money); 'shadow' re-reads them there afterwards and compares.
  const v3 = await import('./guesty-v3').then(m => m.v3Switches()).catch(() => null)
  if (v3?.sync === 'on') {
    const { v3ByIds } = await import('./guesty-v3')
    // Money-in read fresh for a short list; a long one (folio refresh, owner audit) reads it near the stay only.
    const rows = (await v3ByIds(clean, { payments: clean.length <= 20 ? 'all' : 'matters' })).map(mapReservation)
    if (rows.length) {
      const { error } = await sb.from('guesty_reservations').upsert(rows, { onConflict: 'id' })
      if (error) throw new Error(`upsert reservations: ${error.message}`)
    }
    return rows.length
  }
  for (let i = 0; i < clean.length; i += 50) {
    const chunk = clean.slice(i, i + 50)
    const filter = `&filters=${encodeURIComponent(JSON.stringify([{ field: '_id', operator: '$in', value: chunk }]))}`
    const data = await api<{ results: any[] }>(`/reservations?limit=100&skip=0&fields=${FIELDS}${filter}`)
    const rows = (data.results || []).map(mapReservation)
    if (rows.length) {
      const { error } = await sb.from('guesty_reservations').upsert(rows, { onConflict: 'id' })
      if (error) throw new Error(`upsert reservations: ${error.message}`)
      total += rows.length
    }
  }
  if (v3?.sync === 'shadow' && opts.shadow) { const { shadowCompare } = await import('./guesty-v3'); await shadowCompare(clean, 10) }
  return total
}

export async function syncReservations(
  maxPages = 40,
  since: string | null = null,
  opts: { windowDays?: number; stamp?: boolean; shadow?: boolean } = {},
): Promise<number> {
  const sb = supabaseAdmin()
  let total = 0
  // FULL sync (since=null) pulls the complete CURRENT window — every reservation checking out from
  // `windowDays` ago onward (3 by default, for the Sync buttons; 45 for the daily full resync, so
  // money edits to stays that ended weeks ago are repaired) — sorted by check-out, so current and
  // upcoming bookings are ALWAYS captured regardless of when they were last updated. Incremental
  // (since set) keeps using lastUpdatedAt.
  const windowDays = Math.max(1, Math.min(120, Math.round(Number(opts.windowDays) || 3)))
  const windowIso = new Date(Date.now() - windowDays * 86_400_000).toISOString()
  // ONLY A RUN THAT READ EVERYTHING CHANGED SINCE THE WATERMARK MAY MOVE IT (audit #20). A
  // full-window pull stamping `reservations` told the 5-minute feed "all caught up" when it had
  // never looked at edits to stays outside its window — so pressing Sync during an incremental
  // outage silently skipped every past-stay edit made during it. Default: incremental runs stamp,
  // full-window runs do not; the 5-minute cron passes stamp:true for its one bootstrap run.
  const stamp = opts.stamp ?? !!since
  // GUESTY V3 (2026-12-16, lib/guesty-v3; switch `guesty_v3.sync`, 'off' by default). 'on' = the new
  // API writes this table in the legacy shape; 'shadow' = legacy writes it and v3 is compared beside it.
  const v3 = await import('./guesty-v3').then(m => m.v3Switches()).catch(() => null)
  if (v3?.sync === 'on') {
    const { syncReservationsV3 } = await import('./guesty-v3')
    const r = await syncReservationsV3(maxPages, since, windowDays, async (raws) => {
      const rows = raws.map(mapReservation)
      if (!rows.length) return
      const { error } = await sb.from('guesty_reservations').upsert(rows, { onConflict: 'id' })
      if (error) throw new Error(`upsert reservations: ${error.message}`)
    })
    if (r.errors.length) console.error('[guesty-v3] sync notes', r.errors.slice(0, 5))
    // A run that did not read everything is not clean. It records the error WITHOUT moving the watermark
    // (getSince then looks wider next time); only a complete stamping run moves it.
    const incomplete = r.errors.find(e => e.startsWith('INCOMPLETE'))
    if (incomplete) await recordSyncError('reservations', 'v3: ' + incomplete)
    else if (stamp) await recordSync('reservations', r.total)
    return r.total
  }
  const seen: string[] = []
  // Completeness (12-17): in shadow mode an incremental run notes every booking it saw change, and whether a
  // material field moved, so lib/guesty-v3 can ask v3 for the same window and count what v3 would have missed.
  const watch = v3?.sync === 'shadow' && opts.shadow && !!since
  const changed = new Map<string, string[]>()
  const filter = since ? sinceFilter(since) : `&filters=${encodeURIComponent(JSON.stringify([{ field: 'checkOut', operator: '$gte', value: windowIso }]))}`
  const sort = since ? '-lastUpdatedAt' : 'checkOut'
  for (let page = 0; page < maxPages; page++) {
    const skip = page * 100
    const data = await api<{ results: any[]; count?: number }>(
      `/reservations?limit=100&skip=${skip}&fields=${FIELDS}&sort=${sort}${filter}`
    )
    const results = data.results || []
    const rows = results.map(mapReservation)
    if (rows.length === 0) break
    if (watch) {
      try {
        const { materialChange, MATERIAL_COLS } = await import('./guesty-v3-rules')
        const ids = rows.map((r: any) => String(r.id)).filter(Boolean)
        const { data: held } = await sb.from('guesty_reservations').select('id, listing_id, check_in, check_out, nights, status, money_total, raw->guestsCount').in('id', ids)
        const before = new Map(((held || []) as any[]).map(h => [String(h.id), { ...h, guests: h.guestsCount ?? null }]))
        for (const r of rows as any[]) {
          const lu = Date.parse(String(r.raw?.lastUpdatedAt || ''))
          if (!(Number.isFinite(lu) && lu >= Date.parse(since as string))) continue
          const neu: any = {}; for (const k of MATERIAL_COLS) neu[k] = k === 'guests' ? (r.raw?.guestsCount ?? null) : r[k]
          changed.set(String(r.id), materialChange(before.get(String(r.id)) || null, neu))
        }
      } catch { /* the check never stops the sync */ }
    }
    const { error } = await sb.from('guesty_reservations').upsert(rows, { onConflict: 'id' })
    if (error) throw new Error(`upsert reservations: ${error.message}`)
    total += rows.length
    for (const r of rows) if (r.id && seen.length < 50) seen.push(String(r.id))
    if (since && results.some((r: any) => (r.lastUpdatedAt || r.updatedAt) && new Date(r.lastUpdatedAt || r.updatedAt).getTime() < new Date(since).getTime())) break
    if (rows.length < 100) break
  }
  if (stamp) await recordSync('reservations', total)
  // Shadow compare runs AFTER the legacy rows are safely written, on at most 10 of them, and swallows
  // its own failures — the legacy sync's result never depends on it.
  // Only callers that pass shadow:true (the reservation crons) run it, so no button or partner route waits on it.
  if (v3?.sync === 'shadow' && opts.shadow && seen.length) { const { shadowCompare } = await import('./guesty-v3'); await shadowCompare(seen, 10) }
  if (watch && since && changed.size) { const { shadowCompleteness } = await import('./guesty-v3'); await shadowCompleteness(since, changed) }
  return total
}

export type ListingSync = {
  total: number
  fresh: string[]                                   // new to Lighthouse
  changed: { id: string; keys: string[] }[]         // which of Guesty's fields moved
  held: string[]                                    // changed here minutes ago; the next pull takes them
  requests: number
  quota: GuestyQuota                                // what Guesty said was left after the last page
}

/**
 * Every listing, in one pass (4 requests for ~340 listings, newest edits first), merged by the database
 * (migration 265, guesty_listings_apply): only rows that differ are rewritten, and Lighthouse's own notes in `raw`
 * (underscore keys: _lastOptimized, _photoIndex…) are kept.
 *
 * `gentle` is the ten-minute run: it gives way the moment Guesty is short on requests, and leaves alone a listing
 * Lighthouse itself changed in the last few minutes, because Guesty's list can still answer with the old value.
 */
export async function syncListingsDetailed(opts: { maxPages?: number; gentle?: boolean } = {}): Promise<ListingSync> {
  const sb = supabaseAdmin()
  const out: ListingSync = { total: 0, fresh: [], changed: [], held: [], requests: 0, quota: { minute: null, hour: null } }
  const maxPages = opts.maxPages ?? 20
  for (let page = 0; page < maxPages; page++) {
    if (opts.gentle && page > 0 && shouldYield(out.quota)) throw new GuestyBusy(`${out.quota.minute} requests left this minute`)
    const data = await api<{ results: any[] }>(`/listings?limit=100&skip=${page * 100}&sort=-lastUpdatedAt`, undefined,
      { yieldOn429: opts.gentle, onHeaders: h => { out.requests++; out.quota = readQuota(h) } })
    const rows = (data.results || []).map(mapListing).filter(r => r.id)
    if (rows.length === 0) break
    const had = { fresh: out.fresh.length, changed: out.changed.length }
    // Half a page at a time keeps each write far inside the database's 8-second limit.
    for (let i = 0; i < rows.length; i += 50) {
      const { data: did, error } = await sb.rpc('guesty_listings_apply', { p_rows: rows.slice(i, i + 50), p_hold_minutes: opts.gentle ? HOLD_MINUTES : 0 })
      if (error) throw new Error(`save listings: ${error.message}`)
      for (const d of (did || []) as { listing_id: string; outcome: string; changed_keys: string[] | null }[]) {
        if (d.outcome === 'new') out.fresh.push(d.listing_id)
        else if (d.outcome === 'changed') out.changed.push({ id: d.listing_id, keys: d.changed_keys || [] })
        else if (d.outcome === 'held') out.held.push(d.listing_id)
      }
    }
    // Noted page by page, whoever asked for the pull: the channel check stays owed even if a later page fails.
    if (channelsMoved({ fresh: out.fresh.slice(had.fresh), changed: out.changed.slice(had.changed) })) await setSetting(CHANNELS_MOVED_KEY, { at: new Date().toISOString() })
    out.total += rows.length
    if (rows.length < 100) break
  }
  // An empty answer is not a refresh: stamping it would tell every page the copy is current.
  if (!out.total) throw new Error('Guesty returned no listings')
  await recordSync('listings', out.total)
  return out
}

export async function syncListings(maxPages = 20): Promise<number> {
  return (await syncListingsDetailed({ maxPages })).total
}

/** When every listing was last re-read from Guesty, for the "Guesty as of" line on the pages. */
export async function listingsRefreshedAt(): Promise<string | null> {
  const { data } = await supabaseAdmin().from('guesty_sync_status').select('last_sync_at').eq('entity', 'listings').maybeSingle()
  return data?.last_sync_at ? String(data.last_sync_at) : null
}

/** A failed listings pull. last_sync_at stays where it was, because the pages print it as the time of the copy. */
export async function noteListingsError(msg: string): Promise<void> { await recordSyncError('listings', msg) }

export async function syncCustomFields(): Promise<number> {
  const sb = supabaseAdmin()
  // Correct Open API path is account-scoped: /accounts/{id}/custom-fields (NOT /custom-fields).
  // The id-scoped path returns nothing parseable (likely because GUESTY_ACCOUNT_ID is unset or that
  // route behaves differently); the UN-scoped `accounts/custom-fields` demonstrably returns the
  // account object with all 28 definitions under `customFields`. Try the scoped path first for
  // accounts where it works, then fall back to the one that is proven.
  let data: any = null
  try { data = ACCOUNT_ID ? await api<any>(`/accounts/${ACCOUNT_ID}/custom-fields`) : null } catch { data = null }
  const looksEmpty = (d: any) => {
    if (!d) return true
    const a = Array.isArray(d) ? d : (d.customFields || d.results || d.data || d.fields || d?.account?.customFields)
    return !Array.isArray(a) || a.length === 0
  }
  if (looksEmpty(data)) {
    try { data = await api<any>(`/accounts/custom-fields`) } catch { /* keep whatever we had */ }
  }
  // 2026-08-19: this endpoint returns the ACCOUNT OBJECT with the definitions nested under
  // `customFields` — not a bare list. The extraction below only looked for results/data/fields, so
  // it silently found zero, skipped the write, and stamped the feed as a clean sync. The table sat
  // EMPTY for months while every caller that resolves a field BY NAME (door code, welcome_call,
  // sensitive) quietly fell back to id-matching or gave up. Guesty had 27 definitions the whole time.
  const arr: any[] = Array.isArray(data) ? data
    : ((data as any).customFields || (data as any).results || (data as any).data || (data as any).fields
      || (data as any)?.account?.customFields || [])
  const rows = arr.map(mapCustomField).filter((r: any) => r.id && r.name)
  if (rows.length) {
    const { error } = await sb.from('guesty_custom_fields').upsert(rows, { onConflict: 'id' })
    if (error) throw new Error(`upsert custom_fields: ${error.message}`)
  }
  // Finding NOTHING on an account that has custom fields is a bug, not a quiet success. Record it as
  // an error so the feed shows red instead of a reassuring timestamp.
  // 2026-08-25: every one of these endpoints answered 429 for an extended period, and the message
  // below claimed the SHAPE had changed — sending the next reader hunting through the payload for a
  // parser bug that was not there. Say which it is.
  await recordSync('custom_fields', rows.length,
    rows.length ? null
      : data === null
        ? 'Guesty returned nothing for the account custom-fields endpoints (rate limit or auth) — the mirror was left as it was'
        : 'parsed 0 field definitions from the account payload — shape may have changed again')
  return rows.length
}

export async function syncConversations(): Promise<number> {
  const sb = supabaseAdmin()
  // Guesty's inbox endpoint does NOT accept `skip`; pull the most-recently-active conversations.
  //
  // 2026-08-19: this was 500ing on EVERY sync at limit=100 while the same endpoint returns 200 at a
  // small limit — Guesty chokes on the wide page, not on the request. The feed recorded the error
  // and moved on, so conversations quietly stopped refreshing. Step down through smaller pages
  // rather than failing the whole entity.
  let data: any = null
  let lastErr: any = null
  const LIMITS = [100, 50, 25]
  for (const lim of LIMITS) {
    try { data = await api<any>(`/communication/conversations?limit=${lim}&sort=-lastMessageAt`); lastErr = null; break }
    catch (e: any) { lastErr = e }
  }
  if (lastErr) throw lastErr
  // Response shape varies; find the first array anywhere in the payload.
  const list: any[] =
    Array.isArray(data) ? data
    : Array.isArray(data?.results) ? data.results
    : Array.isArray(data?.data) ? data.data
    : Array.isArray(data?.data?.conversations) ? data.data.conversations
    : Array.isArray(data?.conversations) ? data.conversations
    : Array.isArray(data?.data?.results) ? data.data.results
    : []
  const rows = list.map(mapConversation)
  if (rows.length) {
    const { error } = await sb.from('guesty_conversations').upsert(rows, { onConflict: 'id' })
    if (error) throw new Error(`upsert conversations: ${error.message}`)
  }
  await recordSync('conversations', rows.length)
  return rows.length
}

/** THE INBOX LIST, LIVE (lib/inbox-live): Guesty's newest threads mapped to our rows, not stored. */
export async function pullConversationsLive(limit = 50): Promise<ReturnType<typeof mapConversation>[]> {
  let data: any = null, lastErr: any = null
  for (const lim of [limit, 25]) {
    try { data = await api<any>(`/communication/conversations?limit=${lim}&sort=-lastMessageAt`); lastErr = null; break }
    catch (e: any) { lastErr = e }
  }
  if (lastErr) throw lastErr
  const list: any[] =
    Array.isArray(data) ? data
    : Array.isArray(data?.results) ? data.results
    : Array.isArray(data?.data) ? data.data
    : Array.isArray(data?.data?.conversations) ? data.data.conversations
    : Array.isArray(data?.conversations) ? data.conversations
    : Array.isArray(data?.data?.results) ? data.data.results
    : []
  return list.map(mapConversation).filter(r => r.id)
}

export async function syncMessages(conversationId: string): Promise<number> {
  const sb = supabaseAdmin()
  const data = await api<any>(
    `/communication/conversations/${encodeURIComponent(conversationId)}/posts?limit=200`
  )
  const dd = data?.data ?? data
  const arr: any[] = Array.isArray(dd) ? dd : (dd?.results ?? dd?.posts ?? data?.results ?? data?.posts ?? [])
  const rows = arr.map((m: any) => mapMessage(conversationId, m))
  if (rows.length) {
    const { error } = await sb.from('guesty_messages').upsert(rows, { onConflict: 'id' })
    if (error) throw new Error(`upsert messages (${conversationId}): ${error.message}`)
  }
  // Backfill the conversation preview from the newest actual message body (Guesty's inbox list omits it).
  const dated = rows.filter((r: any) => r.sent_at && r.body)
  if (dated.length) {
    const latest = dated.reduce((a: any, b: any) => (String(a.sent_at) >= String(b.sent_at) ? a : b))
    const preview = String(latest.body).replace(/\s+/g, ' ').trim().slice(0, 200)
    if (preview) await sb.from('guesty_conversations').update({ last_message_preview: preview }).eq('id', conversationId)
  }
  return rows.length
}

// ------------------------------------------------------------
// SEND A MESSAGE TO A GUEST (2026-09-21, Eve's hands). The one write this file makes into a guest's
// inbox. Guesty Open API: POST /communication/conversations/{conversationId}/send-message with
// { module: { type }, body }. The module type is the channel the thread lives on — Guesty's docs list
// 'email', 'sms', 'whatsapp' and the OTA modules (airbnb2, bookingCom, homeaway2…); the exact
// enum for OTA threads is NOT verified against a live call, so this is defensive on purpose:
//   • the caller may pass a module; otherwise the module that last WORKED for this channel goes
//     first (app_settings guesty_send_modules, written on every success), then the one derived
//     from the conversation's channel;
//   • a 4xx that mentions the module is retried with the thread's last inbound module — never a
//     third time;
//   • 'email' is a last resort ONLY for a thread that is not on an OTA (2026-09-28, 09 D2): on an
//     Airbnb / Booking.com / Vrbo / Expedia thread an email fallback delivers the message
//     off-platform, which the channel treats as moving the guest off it;
//   • the FULL error text is logged and returned; nothing here ever throws past the caller.
// This is welded to rung 2 in agent mode: it only ever runs after a person said yes.
// ------------------------------------------------------------
export type SendGuestResult = { ok: boolean; id?: string | null; module?: string; channel?: string; error?: string; status?: number; attempts?: string[] }

const OTA_RE = /airbnb|booking|vrbo|homeaway|expedia/i
const SEND_MODULES_KEY = 'guesty_send_modules'

/** One stable key per channel for the remembered-module map. */
function sendChannelKey(channel: string): string {
  const c = String(channel || '').toLowerCase()
  if (/airbnb/.test(c)) return 'airbnb'
  if (/booking/.test(c)) return 'bookingcom'
  if (/vrbo|homeaway/.test(c)) return 'vrbo'
  if (/expedia/.test(c)) return 'expedia'
  if (/whatsapp/.test(c)) return 'whatsapp'
  if (/sms/.test(c)) return 'sms'
  return c.replace(/[^a-z0-9]+/g, '').slice(0, 30)
}

function moduleForChannel(channel: string): string {
  const c = String(channel || '').toLowerCase()
  if (/airbnb/.test(c)) return 'airbnb2'
  if (/booking/.test(c)) return 'bookingCom'
  if (/vrbo|homeaway/.test(c)) return 'homeaway2'
  if (/expedia/.test(c)) return 'expedia'
  if (/sms/.test(c)) return 'sms'
  if (/whatsapp/.test(c)) return 'whatsapp'
  return 'email'
}

export async function sendGuestMessage(conversationId: string, body: string, opts: { module?: string } = {}): Promise<SendGuestResult> {
  const id = String(conversationId || '').trim()
  const text = String(body || '').trim()
  if (!id) return { ok: false, error: 'no conversation id' }
  if (!text) return { ok: false, error: 'empty message' }
  if (!CID || !CSEC) return { ok: false, error: 'Guesty is not configured' }

  // Which module? Caller's choice first; else the module that last worked on this channel; else
  // the thread's channel from the mirror; else the module of the guest's own last message (the
  // surest sign of where they are reading).
  const candidates: string[] = []
  if (opts.module) candidates.push(String(opts.module))
  let chan = ''
  let remembered = ''
  try {
    const sb = supabaseAdmin()
    const { data: conv } = await sb.from('guesty_conversations').select('channel,raw').eq('id', id).maybeSingle()
    const rawMod = String((conv as any)?.raw?.lastMessage?.module || '')
    chan = String((conv as any)?.channel || '')
    if (chan) {
      try {
        const { getSetting } = await import('./app-settings')
        const map = await getSetting<Record<string, string>>(SEND_MODULES_KEY, {})
        remembered = String((map && map[sendChannelKey(chan)]) || '')
      } catch { /* a hint, not a requirement */ }
      if (remembered) candidates.push(remembered)
      candidates.push(moduleForChannel(chan))
    }
    if (rawMod) candidates.push(rawMod)
    const { data: last } = await sb.from('guesty_messages').select('raw').eq('conversation_id', id).eq('sender', 'guest').order('sent_at', { ascending: false }).limit(1)
    const lm = String(((last as any[]) || [])[0]?.raw?.module || '')
    if (lm) candidates.push(lm)
  } catch { /* the mirror is a hint, not a requirement */ }
  // An OTA thread — by its channel or by any module it has used — never falls back to email.
  const ota = OTA_RE.test(chan) || candidates.some(c => OTA_RE.test(c))
  if (!ota) candidates.push('email')
  const tried: string[] = []
  const order: string[] = []
  for (const c of candidates) if (c && order.indexOf(c) < 0) order.push(c)

  let lastErr = ''
  let lastStatus = 0
  for (const mod of order.slice(0, 3)) {
    tried.push(mod)
    try {
      const token = await getToken()
      // A POST is never retried on a timeout — it may have been delivered (lib/fetch-timeout).
      const r = await fetchWithTimeout(`${BASE}/communication/conversations/${encodeURIComponent(id)}/send-message`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ module: { type: mod }, body: text }),
        cache: 'no-store',
      }, { label: 'Guesty send-message (it may still have been delivered — check the thread before sending again)' })
      const txt = await r.text().catch(() => '')
      if (r.ok) {
        let j: any = null
        try { j = JSON.parse(txt) } catch { j = null }
        const mid = j?._id || j?.id || j?.data?._id || null
        try { await recordSync('guest_message_sent', 1) } catch { /* cosmetic */ }
        // Remember what worked for this channel, so the next send goes straight to it.
        const ck = chan ? sendChannelKey(chan) : ''
        if (ck && mod !== remembered) {
          try {
            const { getSetting, setSetting } = await import('./app-settings')
            const map = await getSetting<Record<string, string>>(SEND_MODULES_KEY, {})
            await setSetting(SEND_MODULES_KEY, { ...(map || {}), [ck]: mod }, 'guesty-send')
          } catch { /* the send happened; remembering it is a nicety */ }
        }
        return { ok: true, id: mid ? String(mid) : null, module: mod, channel: chan || undefined, attempts: tried }
      }
      lastStatus = r.status
      lastErr = `Guesty send-message ${r.status} (module ${mod}): ${txt.slice(0, 400)}`
      console.error('[guesty] sendGuestMessage failed', { conversationId: id, module: mod, status: r.status, body: txt.slice(0, 1000) })
      // Only a complaint about the module is worth another module. Auth, rate limit and a
      // missing conversation are not.
      const moduleProblem = (r.status === 400 || r.status === 422) && /module/i.test(txt)
      if (!moduleProblem) break
    } catch (e: any) {
      lastErr = `Guesty send-message threw (module ${mod}): ${String(e?.message || e).slice(0, 300)}`
      console.error('[guesty] sendGuestMessage threw', { conversationId: id, module: mod, error: String(e?.message || e) })
      break
    }
  }
  return {
    ok: false,
    error: (lastErr || 'Guesty refused the message') + (ota ? ' — not retried by email: this is a ' + (chan || 'channel') + ' thread, and email would take the guest off-platform.' : ''),
    status: lastStatus || undefined, channel: chan || undefined, attempts: tried,
  }
}

// Clean a raw Guesty channel id/name into a human-friendly label.
function cleanChannel(rawChannel: string): string {
  const c = String(rawChannel || '').toLowerCase()
  if (/airbnb/.test(c))            return 'Airbnb'
  if (/booking/.test(c))           return 'Booking.com'
  if (/vrbo|homeaway/.test(c))     return 'Vrbo'
  if (/expedia/.test(c))           return 'Expedia'
  if (/direct|manual|owner/.test(c)) return 'Direct'
  const trimmed = String(rawChannel || '').trim()
  if (!trimmed) return 'Other'
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
}

function mapReview(v: any) {
  const rr = v.rawReview || v.raw || {}
  const rating =
    v.rating ?? v.overallRating ??
    rr.overall_rating ?? rr.overallRating ?? rr.rating ?? rr.score ?? rr.average_score ??
    v.publicReview?.rating ?? null
  const content =
    rr.public_review ?? rr.publicReview ?? rr.comments ?? rr.review ?? rr.text ??
    rr.positive ?? rr.review_text ?? rr.content ??
    v.publicReview?.text ?? v.content ?? v.text ?? v.comments ?? ''
  // Host PUBLIC response ONLY — never the guest's private feedback or ambiguous guest fields.
  const replyText =
    rr.host_response ?? rr.hostResponse ?? rr.owner_response ?? rr.ownerResponse ?? rr.response ?? rr.management_response ??
    v.hostResponse ?? v.ownerResponse ?? null
  const listingId = v.listingId ?? v.listing?._id ?? rr.listing_id ?? v.listing?.id ?? null
  const guestRaw = v.guest?.fullName ?? v.reviewer?.name ?? v.guestName ?? rr.reviewer_name ?? rr.reviewer?.name ?? v.from?.fullName ?? null
  const guest = guestRaw == null ? null : (cleanGuestName(String(guestRaw)) || null)
  const rawChannel = String(v.channelId ?? v.channel ?? rr.channel ?? v.platform ?? v.source ?? v.integration ?? v.module ?? '')
  const replies = Array.isArray(v.reviewReplies) ? v.reviewReplies : (Array.isArray(rr.reviewReplies) ? rr.reviewReplies : (Array.isArray(rr.review_replies) ? rr.review_replies : []))
  const replyFromArray = replies.length
    ? (replies[0]?.reply ?? replies[0]?.text ?? replies[0]?.reviewReply ?? replies[0]?.body ?? replies[0]?.response ?? null)
    : null
  const finalReply = (replyFromArray && String(replyFromArray).trim()) ? replyFromArray : replyText
  const hasReply = !!(finalReply && String(finalReply).trim())
  // Channel-specific extraction: Booking.com nests content under content.{headline,positive,negative}
  // and rating under scoring.review_score (1-10). Vrbo uses body.value + starRatingOverall (1-5).
  let contentStr: string = (typeof content === 'string' && content.trim()) ? content : ''
  if (!contentStr && rr.content && typeof rr.content === 'object') {
    contentStr = [rr.content.headline, rr.content.positive, rr.content.negative].filter((x: any) => x && String(x).trim()).join(' - ')
  }
  if (!contentStr) {
    const vBody = rr.body && typeof rr.body === 'object' ? rr.body.value : rr.body
    const vTitle = rr.title && typeof rr.title === 'object' ? rr.title.value : rr.title
    contentStr = [typeof vTitle === 'string' ? vTitle : '', typeof vBody === 'string' ? vBody : ''].filter((x: any) => x && String(x).trim()).join(': ')
  }
  let ratingNum: number | null = typeof rating === 'number' ? rating : (rating != null ? Number(rating) : null)
  if (ratingNum == null) {
    if (rr.scoring?.review_score != null) ratingNum = Number(rr.scoring.review_score) / 2
    else { const alt = rr.starRatingOverall ?? rr.starRating ?? rr.overallSatisfaction ?? null; ratingNum = alt != null ? Number(alt) : null }
  }
  if (ratingNum != null && Number.isNaN(ratingNum)) ratingNum = null
  // SAFETY NET: Booking publishes 0-10. The scoring.review_score/2 above normalizes the usual
  // shape, but if a raw 10-scale value slips through the primary field chain (score/average_score),
  // halve it here — the stored column is ALWAYS the 5-star scale (combined stats depend on it).
  if (ratingNum != null && ratingNum > 5 && /booking/i.test(String(rawChannel || ''))) ratingNum = ratingNum / 2
  if (ratingNum != null) ratingNum = Math.round(ratingNum * 10) / 10

  return {
    id:          v._id ?? v.id ?? v.externalReviewId ?? null,
    listing_id:  listingId,
    rating:      ratingNum,
    content:     String(contentStr || '').slice(0, 600),
    channel:     cleanChannel(rawChannel),
    channel_raw: rawChannel || null,
    guest_name:  guest,
    created_at:  v.createdAt ?? rr.created_at ?? v.date ?? v.submittedAt ?? null,
    has_reply:   hasReply,
    reply:       finalReply ? String(finalReply) : null,
    raw:         v
  }
}

// Reviews — paginate /reviews and upsert into the dedicated guesty_reviews table.
//
// DO NOT add a `sort` param here. Guesty's /reviews endpoint does not accept one and rejects the
// whole request with 400 VALIDATION_FAILED ('"sort" is not allowed'), which kills the entire review
// sync silently. (That regression shipped 2026-07-31 and stalled reviews for days.)
//
// ── WHY THIS PAGES TO EXHAUSTION (2026-08-26) ───────────────────────────────────────────────────
// The previous version capped at 60 pages / 6,000 reviews and justified it with a comment claiming
// "/reviews already returns results sorted DESCENDING BY LAST UPDATE TIME, so page 0 always carries
// the freshest reviews." Nothing verified that. It was written to replace the `sort=-createdAt`
// that had just been removed for being invalid — an assumption standing in for the thing it lost.
//
// If Guesty actually returns ASCENDING order, that cap does exactly the opposite of what the
// comment promises: once the account passes 6,000 reviews, every new review lives on a page the
// loop never reaches, and the feed goes quiet while the job reports success every two hours. Jon
// confirmed on 2026-08-26 that Airbnb reviews HAVE been arriving and are not in the app, which is
// that failure, not the upstream outage the code comments had concluded.
//
// So the fix does not depend on knowing the sort order: page until the API runs out. The ceiling is
// now a runaway guard rather than a policy, and an elapsed-time budget stops the caller being
// killed mid-loop with no record of why. Upsert is idempotent (onConflict id) and never deletes.
/** Are Guesty credentials present at all? Used by the health screen before it tries to call out. */
/** A plain authenticated GET against the Open API, for admin diagnostics (e.g. what a booking's guest
 *  verification looks like on the live record). Throws on a non-2xx like every other call here. */
export async function guestyGet<T = any>(path: string): Promise<T> { return api<T>(path) }
/** guestyGet / guestyWrite for the Guesty v3 connection: identical, but a 401 is returned as an error
 *  instead of forcing a token refresh (see api()). */
export async function guestyGetV3<T = any>(path: string): Promise<T> { return api<T>(path, undefined, { noRefresh: true }) }
export async function guestyWriteV3<T = any>(path: string, body?: any, method: 'POST' | 'PUT' | 'DELETE' = 'POST'): Promise<T> {
  return api<T>(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }, { noRefresh: true })
}
/** A write to Guesty with a JSON body (POST unless told otherwise). Throws "Guesty <path> <status>: <body>" on a refusal. */
export async function guestyWrite<T = any>(path: string, body?: any, method: 'POST' | 'PUT' | 'DELETE' = 'POST'): Promise<T> {
  return api<T>(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
}

/** One conversation, re-read from Guesty and stored — what an instant message event refreshes. */
export async function syncConversationById(conversationId: string): Promise<boolean> {
  const data = await api<any>(`/communication/conversations/${encodeURIComponent(conversationId)}`)
  const c = data?.data ?? data
  if (!c || typeof c !== 'object') return false
  const row = mapConversation(c)
  if (!row.id) return false
  const { error } = await supabaseAdmin().from('guesty_conversations').upsert([row], { onConflict: 'id' })
  if (error) throw new Error(`upsert conversation ${conversationId}: ${error.message}`)
  return true
}

export function guestyConfigured(): boolean {
  return !!(process.env.GUESTY_CLIENT_ID && process.env.GUESTY_CLIENT_SECRET)
}

/**
 * The newest reviews AS GUESTY SEES THEM — read-only, never written to our tables.
 *
 * This exists so the health screen can answer the only question that matters when reviews go
 * missing: did the channel stop sending them, or did we stop storing them? Our own table cannot
 * tell those apart. One page of Guesty's feed can.
 */
export async function listRecentReviews(limit = 200): Promise<{ id: string; channel: string; createdAt: string | null; rating: number | null }[]> {
  const out: { id: string; channel: string; createdAt: string | null; rating: number | null }[] = []
  const per = Math.min(100, Math.max(1, limit))
  for (let page = 0; page * per < limit; page++) {
    const data = await api<any>(`/reviews?limit=${per}&skip=${page * per}`)
    const dd: any = data?.data ?? data
    const arr: any[] = Array.isArray(dd) ? dd
      : Array.isArray(dd?.results) ? dd.results
      : Array.isArray(dd?.reviews) ? dd.reviews
      : []
    if (!arr.length) break
    for (const v of arr) {
      const m: any = mapReview(v)
      out.push({ id: String(m.id || ''), channel: String(m.channel || 'Other'), createdAt: m.created_at || null, rating: m.rating ?? null })
    }
    if (arr.length < per) break
  }
  return out
}

export type ReviewSyncStats = {
  fetched: number      // rows Guesty returned
  kept: number         // rows written
  skipped: number      // rows dropped for having neither text nor a rating
  pages: number
  exhausted: boolean   // true = we reached the end of the feed; false = we ran out of budget
  newest: string | null
  oldest: string | null
}

// INCREMENTAL (2026-09-18). This paged the ENTIRE review history — ~38 Guesty calls and ~3,800
// upserts — on every run, and it ran 24 times a day from two different crons. With `incremental`
// it reads the newest review we hold and stops as soon as a whole page is older than that minus
// two days (reviews can be edited or arrive late). The stop only fires when the page is visibly
// newest-first (first row ≥ last row); if Guesty ever returns pages unsorted, the loop falls
// through to the full pass exactly as before — no regression, just no saving.
export async function syncReviewsDetailed(opts?: { maxPages?: number; budgetMs?: number; incremental?: boolean }): Promise<ReviewSyncStats> {
  const sb = supabaseAdmin()
  const maxPages = opts?.maxPages ?? 400          // 40,000 reviews — a runaway guard, not a policy
  const budgetMs = opts?.budgetMs ?? 240_000
  const startedAt = Date.now()
  const st: ReviewSyncStats = { fetched: 0, kept: 0, skipped: 0, pages: 0, exhausted: false, newest: null, oldest: null }
  let stopBefore: string | null = null
  if (opts?.incremental) {
    try {
      const { data } = await sb.from('guesty_reviews').select('created_at').order('created_at', { ascending: false }).limit(1).maybeSingle()
      // Clamped to now: one row with a bogus future created_at must not park the watermark ahead
      // of every real review and stop every incremental run at page 0.
      if (data?.created_at) stopBefore = new Date(Math.min(Date.now(), new Date(data.created_at).getTime()) - 2 * 86400_000).toISOString()
    } catch { /* no watermark → full pass */ }
  }

  for (let page = 0; page < maxPages; page++) {
    if (Date.now() - startedAt > budgetMs) break     // out of time, not out of data — say so below
    const data = await api<{ results?: any[]; data?: any[]; reviews?: any[] } | any[]>(
      `/reviews?limit=100&skip=${page * 100}`
    )
    const dd: any = (data as any)?.data ?? data
    const arr: any[] = Array.isArray(dd) ? dd
      : Array.isArray(dd?.results) ? dd.results
      : Array.isArray(dd?.reviews) ? dd.reviews
      : Array.isArray((data as any)?.results) ? (data as any).results
      : Array.isArray((data as any)?.reviews) ? (data as any).reviews
      : []
    st.pages++
    st.fetched += arr.length
    if (arr.length === 0) { st.exhausted = true; break }

    const mapped = arr.map(mapReview).filter((r: any) => !!r.id)
    // A review with neither text nor a rating carries nothing to show, so it is not written — but
    // it IS counted. Silently dropping rows is how a channel goes quiet without anyone noticing;
    // a number somebody can look at is the difference between a bug and a mystery.
    const rows = mapped.filter((r: any) => r.content || r.rating != null)
    st.skipped += mapped.length - rows.length

    for (const r of mapped) {
      const at = String(r.created_at || '')
      if (!at) continue
      if (!st.newest || at > st.newest) st.newest = at
      if (!st.oldest || at < st.oldest) st.oldest = at
    }

    if (rows.length) {
      const { error } = await sb.from('guesty_reviews').upsert(rows, { onConflict: 'id' })
      if (error) throw new Error(`upsert reviews: ${error.message}`)
      st.kept += rows.length
    }
    if (arr.length < 100) { st.exhausted = true; break }
    if (stopBefore && mapped.length >= 2) {
      // The whole page must be non-increasing, not just its ends — a feed ordered by something
      // other than created_at can pass a first-vs-last check by chance.
      let newestFirst = true
      for (let k = 1; k < mapped.length; k++) {
        if (String(mapped[k]?.created_at || '') > String(mapped[k - 1]?.created_at || '')) { newestFirst = false; break }
      }
      const first = String(mapped[0]?.created_at || '')
      if (newestFirst && first && first < stopBefore) { st.exhausted = true; break }
    }
  }

  await recordSync('reviews', st.kept)
  return st
}

/** Back-compat wrapper: the old signature, still returning the number of rows written. */
export async function syncReviews(_maxPages = 400, _since: string | null = null): Promise<number> {
  return (await syncReviewsDetailed()).kept
}

export const GUEST_COMMS_WATERMARK = 'guest_comms_watermark'

/**
 * Fetch message bodies for conversations that have actually moved since we last looked.
 *
 * WHY THIS WAS REWRITTEN (2026-08-19). The old version pulled the 150 most-recent conversations and
 * synced every one, unconditionally, as the LAST step of runFullSync on a 60-second function. 150
 * sequential Guesty calls cannot finish in the seconds left after listings/reservations/reviews have
 * run, so the process was killed mid-loop every single time. Because it died rather than threw,
 * recordSync() never ran and no error was recorded either — the feed just showed "no error" and a
 * timestamp drifting further into the past. It had been stale for 2.5 days before anyone noticed,
 * while Eve was answering guest questions off it.
 *
 * Three changes make that impossible to repeat:
 *   1. INCREMENTAL — only conversations with activity since the last successful pass.
 *   2. OLDEST FIRST — so a partial run always moves the watermark forward instead of redoing the
 *      same newest conversations and never reaching the backlog.
 *   3. TIME-BOXED — stops cleanly inside its budget and records what it got, so a partial run is
 *      visible as a partial run rather than as silence.
 */
export async function syncRecentMessages(maxConversations = 150, opts?: { budgetMs?: number }): Promise<number> {
  const sb = supabaseAdmin()
  const startedAt = Date.now()
  const budgetMs = Math.max(5000, opts?.budgetMs ?? 30000)

  // Where did we get to last time? Fall back to a 3-day lookback on first run.
  let watermark: string | null = null
  try {
    const { data } = await sb.from('app_settings').select('value').eq('key', GUEST_COMMS_WATERMARK).maybeSingle()
    const raw = (data as any)?.value
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (parsed && typeof parsed === 'object' && parsed.at) watermark = String(parsed.at)
  } catch { /* first run */ }
  if (!watermark) watermark = new Date(Date.now() - 3 * 86400000).toISOString()

  // A small overlap absorbs clock skew and messages that land during a run.
  const since = new Date(new Date(watermark).getTime() - 60 * 60 * 1000).toISOString()

  const { data, error } = await sb
    .from('guesty_conversations')
    .select('id, last_message_at')
    .gte('last_message_at', since)
    .order('last_message_at', { ascending: true, nullsFirst: false })
    .limit(maxConversations)
  if (error) throw new Error(`read conversations for messages: ${error.message}`)
  const convos = (data || []) as { id: string; last_message_at: string | null }[]

  let total = 0
  let done = 0
  let cursor: string | null = null
  let ranOut = false
  for (const c of convos) {
    if (!c.id) continue
    if (Date.now() - startedAt > budgetMs) { ranOut = true; break }
    try {
      total += await syncMessages(c.id)
      done++
      if (c.last_message_at) cursor = c.last_message_at
    } catch (e: any) {
      // One bad conversation must not cost us the whole batch — note it and keep going.
      if (!/rate|429/i.test(String(e?.message || e))) continue
      ranOut = true
      break
    }
  }

  // Advance the watermark to the last conversation we actually finished.
  if (cursor) {
    try {
      await sb.from('app_settings').upsert({
        key: GUEST_COMMS_WATERMARK,
        value: JSON.stringify({ at: cursor, done, total, partial: ranOut, ranAt: new Date().toISOString() }),
        updated_at: new Date().toISOString(), updated_by: 'guest-comms-sync',
      }, { onConflict: 'key' })
    } catch { /* watermark is an optimisation, not a correctness requirement */ }
  }

  await recordSync('messages', total, ranOut ? `partial: ${done}/${convos.length} conversations in budget — will resume from ${cursor || 'start'}` : null)
  return total
}


export async function runFullSync(full = false, opts?: { catalogOnly?: boolean }): Promise<{ reservations: number; listings: number; custom_fields: number; conversations: number; reviews: number; messages: number; errors: string[] }> {
  const errors: string[] = []
  const result = { reservations: 0, listings: 0, custom_fields: 0, conversations: 0, reviews: 0, messages: 0, errors }
  // Warm the shared token ONCE up front. If Guesty's auth endpoint is throttled (429),
  // abort the whole sync instead of letting each entity hammer the token endpoint.
  try {
    await getToken()
  } catch (e: any) {
    const msg = `auth: ${e.message || e}`
    errors.push(msg)
    await recordSync('auth', 0, msg).catch(() => {})
    return result
  }
  async function safe<T>(label: string, fn: () => Promise<T>, set: (v: T) => void) {
    try { set(await fn()) } catch (e: any) {
      const msg = `${label}: ${e.message || e}`
      errors.push(msg)
      await (label === 'listings' ? noteListingsError(msg) : recordSync(label, 0, msg)).catch(() => {})
    }
  }
  const resSince = full ? null : await getSince('reservations')
  // Listings are always pulled in FULL (2026-10-30, Jon: "make sure Guesty sends Boynton Beach listing
  // properly to Lighthouse. We made changes"). The incremental filter keys on lastUpdatedAt, which
  // Guesty does not move for every edit (fees, financials, some content), so edits were being missed.
  // The whole catalog is 4 pages of 100 — cheap enough to take every time.
  await safe('custom_fields', syncCustomFields,  v => result.custom_fields = v)
  await safe('listings',      () => syncListings(20), v => result.listings      = v)
  if (opts?.catalogOnly) return result
  await safe('reservations',  () => syncReservations(40, resSince),  v => result.reservations  = v)
  await safe('conversations', syncConversations, v => result.conversations = v)
  await safe('reviews', syncReviews, v => result.reviews = v)
  // Messages get a deliberately SMALL slice here. The real work happens on the dedicated
  // /api/cron/guest-comms route, which has a 300s budget instead of this route's 60s.
  await safe('messages', () => syncRecentMessages(25, { budgetMs: 8000 }), v => result.messages = v)
  return result
}
