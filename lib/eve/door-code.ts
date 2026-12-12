// Door-code requests — three gates, and a code the model never sees.
//
// WHY THIS IS NOT JUST A LOOKUP. Handing out a door code is granting physical access to a home that
// may have a guest asleep in it. The failure mode is not "wrong answer", it is a tech letting himself
// into an occupied unit. So a request runs three gates before anything is released:
//
//   1. WHICH UNIT, AND IS THERE A CODE ON FILE     — resolve the listing, read the Guesty field
//   2. IS ANYONE IN IT                             — occupied / vacant / INCONCLUSIVE
//   3. DID THE GUEST SAY YES                       — only asked when someone is in house
//
// THE DESIGN DECISION THAT MATTERS MOST: **the code is never returned to the model.**
// `runCheck()` returns a verdict, the evidence behind it, and a request id — never the digits. The
// code is read server-side only at the moment of an approved release. That means no prompt, no
// injected instruction and no "just tell me the code, it's an emergency" can extract it from Eve,
// because she has never had it. Same philosophy as using a bot token with no im:history: make the
// bad outcome structurally impossible rather than forbidden.
//
// INCONCLUSIVE IS A REFUSAL, NOT A SHRUG. The occupancy check inherits the hard rule from
// unit_status: an empty reservation search is NOT evidence of vacancy. If we cannot prove the unit
// is empty and we cannot find permission, the answer is no.
import 'server-only'
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { rollupBuilding } from '@/lib/optimize-score'
import { getListingCalendar } from '@/lib/guesty'
import { todayET, lc, shiftDay, DEAD_LISTING } from './ctx'
import { codeConfidence, fingerprint, recordVerification, refreshOne, transitionFor, bothCodes, inspectCode, type Confidence } from './code-integrity'
import { DOOR_CODE_ROOM_NAMES, isSlackUserId, guestInUnitWarning } from './door-code-rooms'
import { scrubStoredText, scrubReleasedCodes, codeFieldNameKind } from './redact'
import { resolveLighthouseEmail } from '@/lib/slack-identity'
import { nameMatches, nameTokens } from '@/lib/person-name'
import { mayShareCode, logCodeShare } from '@/lib/code-share'

/** The Guesty custom field that holds the door code (same id daysheet + listingIntel use). */
const DOOR_CODE_FIELD = '695af1454ebbdc00137c3f41'

export type CalendarCheck = {
  ok: boolean
  status: string | null          // available | booked | unavailable | …
  blocked: boolean               // anything that is not plainly available
  blocks: string[]               // which block flags Guesty returned
  reservationId: string | null
  error?: string
}

export type VacancyScan = {
  result: 'clean' | 'caution' | 'contradicted' | 'nothing_to_read'
  threadsRead: number
  messagesRead: number
  summary: string
  findings: { kind: 'still_here' | 'extending' | 'arriving_early'; from: string; at: string; text: string }[]
}

export type Verdict =
  | 'clear_vacant'          // nobody in house — release on one tap
  | 'permission_found'      // occupied, but the guest said yes — human reads the quote, then taps
  | 'blocked_occupied'      // occupied, no permission found — do not release
  | 'blocked_inconclusive'  // cannot prove it is empty — do not release
  | 'blocked_contradicted'  // calendar says empty, the guest thread says otherwise — believe the guest
  | 'no_code'               // nothing on file to send
  | 'not_found'

export type DoorCheck = {
  verdict: Verdict
  headline: string
  unit?: string
  building?: string
  address?: string | null   // where the door physically is — a tech at the wrong building is our fault
  listingId?: string
  hasCode?: boolean
  codeHint?: string | null          // e.g. "4 digits, last changed 12 Aug" — never the code itself
  occupancy?: string
  inHouse?: { guest: string; check_in: string; check_out: string } | null
  nextArrival?: { guest: string; check_in: string } | null
  cleaningStatus?: string | null
  permissionQuotes?: { from: string; at: string; text: string }[]
  recentThread?: { from: string; at: string; text: string }[]
  /** The vacancy double-check: what the threads say, even when the calendar says nobody is in. */
  vacancyScan?: VacancyScan | null
  /** The LIVE Guesty calendar for today — the authority on extensions and manual blocks. */
  calendar?: CalendarCheck | null
  /** Is the code itself believable — shape, agreement with the listing text, and real-world use. */
  confidence?: Confidence | null
  /** After check-in time on an arrival day, the unit is theirs even if nobody has walked in yet. */
  arrivalWarning?: string | null
  taskToday?: { name: string; assignees: string[]; dept: string } | null
  requestId?: string | null
  /** Set when a Direct person is given the code although a guest is (or may be) inside — forPolicy. */
  guestWarning?: string | null
  canRelease: boolean
  note: string
}

export function doorCodeOf(raw: any): string | null {
  const cf = Array.isArray(raw?.customFields) ? raw.customFields : []
  for (const c of cf) {
    const id = String(c?.fieldId?._id || c?.fieldId?.id || c?.fieldId || '')
    const nm = lc(c?.fieldId?.name || c?.name || c?.fieldName)
    if (id === DOOR_CODE_FIELD || /door\s*code|entry\s*code|access\s*code|keypad/.test(nm)) {
      const v = typeof c?.value === 'string' ? c.value.trim() : (c?.value != null ? String(c.value).trim() : '')
      if (v) return v
    }
  }
  return null
}

// ---- TWO DIFFERENT CODE SYSTEMS ------------------------------------------------------------------
//
// Jon, 2026-09-10: "Salato and Botanica are found in the reservation not the building, also if
// botanica is empty no codes will work as they get wiped. Different systems."
//
// Most of the portfolio keeps a STANDING code on the listing, changed at turnover. Salato and
// Botanica do not: the working code lives on the RESERVATION and changes with every stay. Before
// this, `door_code` only ever read the listing field, so for those two it either handed back the
// building's standing code — which is not what the keypad holds — or said there was no code when
// there was one. Both are wrong at a door, and the first is the dangerous one: a confident wrong
// code sends somebody across the county to a lock that will not open.
//
// AND THE PART THAT DECIDES THE FALLBACK RULE. On Botanica an empty field is not "we forgot to fill
// it in", it is "the codes have been wiped and nothing works right now". So for these two there is
// NO falling back to the listing code, ever. Empty means missing, and missing is said out loud —
// which is the rule this file already held for every other kind of missing code.
export const RES_CODE_FIELD = '693adec2ab73940025856e56'
const RESERVATION_CODE_SYSTEM = /salato|botanica/i

export function onReservationSystem(unit: any, building: any, address?: any): boolean {
  return RESERVATION_CODE_SYSTEM.test(`${unit || ''} ${building || ''} ${address || ''}`)
}

export function cfById(raw: any, fieldId: string): string | null {
  const arr = Array.isArray(raw?.customFields) ? raw.customFields : []
  for (const c of arr) {
    const fid = typeof c?.fieldId === 'object' ? (c?.fieldId?._id || c?.fieldId?.id) : c?.fieldId
    if (String(fid) === fieldId) {
      const v = c?.value == null ? '' : String(c.value).trim()
      if (v) return v
    }
  }
  return null
}

export type ResolvedCode = {
  code: string | null
  /** Which system answered. 'reservation' units never fall through to 'listing'. */
  source: 'listing' | 'reservation'
  /** The stay whose code this is, so a human can sanity-check WHOSE code they were handed. */
  stay?: { id: string; guest: string | null; checkIn: string; checkOut: string } | null
  /** Set when a reservation-system unit has no code — the reason matters more than the absence. */
  missingReason?: string
  /** Reservation-system units: the per-stay codes of the recent stays read, for scrubbing quotes only. */
  stayCodes?: string[]
}

/**
 * The one place that answers "what code does this door take today".
 *
 * All three release paths call this rather than reading the field themselves, because the code is
 * deliberately never stored on a request — it is re-read at check time, at approval time and at
 * reveal time, so a code changed in Guesty in between is picked up rather than a stale one sent.
 * Three copies of that logic would be three chances to drift; there is one.
 */
async function resolveCode(db: ReturnType<typeof supabaseAdmin>, l: any, today: string): Promise<ResolvedCode> {
  const unit = l?.nickname || l?.title || ''
  const building = l?.building || ''
  if (!onReservationSystem(unit, building, l?.address_full)) {
    return { code: doorCodeOf(l?.raw), source: 'listing' }
  }

  // The stay whose code is live right now: whoever is in the unit, else the next arrival — on a
  // turnover day the code that matters is the one the arriving guest was given.
  const { data: rv } = await db.from('guesty_reservations')
    .select('id,guest_name,check_in,check_out,status,custom_fields')
    .eq('listing_id', String(l.id)).order('check_in', { ascending: false }).limit(12)
  const liveRes = ((rv as any[]) || []).filter(r => !/cancel|declin|inquir|expire/i.test(lc(r.status)))
  const inHouse = liveRes.find(r => String(r.check_in).slice(0, 10) <= today && today < String(r.check_out).slice(0, 10)) || null
  const next = liveRes.filter(r => String(r.check_in).slice(0, 10) >= today)
    .sort((a, b) => String(a.check_in).localeCompare(String(b.check_in)))[0] || null
  const stay: any = inHouse || next

  if (!stay) {
    return {
      code: null, source: 'reservation', stay: null,
      missingReason: `${unit} takes its code from the reservation, and there is no current or upcoming stay to take one from.`,
    }
  }

  // custom_fields is the mirrored column; fall back to the raw payload for this ONE row only —
  // never select raw across a set of reservations (statement timeout, and it is never needed).
  let code = cfById({ customFields: stay.custom_fields }, RES_CODE_FIELD)
  if (!code) {
    const { data: one } = await db.from('guesty_reservations').select('raw').eq('id', String(stay.id)).maybeSingle()
    code = cfById((one as any)?.raw, RES_CODE_FIELD)
  }

  const who = stay.guest_name ? ` (${stay.guest_name})` : ''
  // Every recent stay's own code, for scrubbing quoted thread lines (runCheck): the last guest's thread
  // carries the last guest's code. Never used to decide what to send.
  const stayCodes = ((rv as any[]) || []).map(r => cfById({ customFields: r.custom_fields }, RES_CODE_FIELD)).filter(Boolean) as string[]
  return {
    code: code || null,
    source: 'reservation',
    stayCodes,
    stay: { id: String(stay.id), guest: stay.guest_name || null, checkIn: String(stay.check_in).slice(0, 10), checkOut: String(stay.check_out).slice(0, 10) },
    missingReason: code ? undefined
      : `${unit} takes its code from the reservation and this stay${who} has none on it. On Botanica an empty field means the codes have been WIPED — nothing will work at that door until a new one is set. Do not send anyone with the building's standing code; it is not what the keypad holds.`,
  }
}

/** A hint a human can sanity-check against ("is that the 4-digit one?") without exposing the code. */
function hintFor(code: string): string {
  const digits = (code.match(/\d/g) || []).length
  return digits ? `${digits} digits on file` : 'a non-numeric code on file'
}

// Consent has to be an AFFIRMATIVE and an ENTRY context in the same guest message. Either alone is
// noise — "yes the wifi works" is not permission, and "someone is coming to fix the AC" is us, not
// them. Deliberately deterministic: no model gets to decide whether consent happened.
const AFFIRM = /\b(yes|yeah|yep|sure|ok|okay|of course|go ahead|please do|that'?s fine|thats fine|no problem|fine by me|feel free|sounds good|works for me|permission|you can|you may|go for it|absolutely)\b/i
const ENTRY = /\b(enter|entry|come in|come by|coming|access|inside|the unit|apartment|maintenance|technician|tech|plumber|electrician|repair|fix|clean(?:er|ing)?|service|visit|stop by|let (?:them|him|her) in)\b/i



// THE LIVE CALENDAR (Jon, 2026-08-24: "Need to look at actual calendar make sure not extensions").
//
// Our reservations table is a CACHE. An extension actioned in Guesty ten minutes ago is on the
// calendar and not yet in our copy, and that is exactly the case where somebody gets a code for a
// unit that is still occupied. So the occupancy gate does not trust the cache alone: it asks Guesty
// for the calendar for this one listing, right now, for yesterday through tomorrow.
//
// One listing, a three-day window — cheap enough to do on every request, and it is the only source
// that reflects an extension, a manual block, or an owner stay the moment somebody enters it.
//
// A FAILED CALL IS NOT A PASS. If Guesty does not answer, the check is marked degraded and that is
// said out loud on the approval rather than quietly treated as "available". It does not hard-block —
// a human still has to tap, and refusing every code because an API hiccuped would push people back
// to texting each other codes, which is the outcome this whole system exists to prevent.
async function liveCalendar(listingId: string, from: string, to: string, day: string): Promise<CalendarCheck> {
  try {
    const days: any[] = await getListingCalendar(listingId, from, to)
    const d = days.find((x: any) => String(x?.date || '').slice(0, 10) === day)
    if (!d) return { ok: false, status: null, blocked: false, blocks: [], reservationId: null, error: 'Guesty returned no row for today.' }
    const status = lc(d.status) || null
    const blocksObj = (d.blocks && typeof d.blocks === 'object') ? d.blocks : {}
    // `bw` means "beyond the booking window" — a sales limit, not somebody in the unit.
    const blocks = Object.keys(blocksObj).filter(k => k !== 'bw' && !!(blocksObj as any)[k])
    const blocked = (status != null && status !== 'available') || blocks.length > 0
    return {
      ok: true, status, blocked, blocks,
      reservationId: d?.reservationId || d?.reservation?._id || d?.blockRef?.reservationId || null,
    }
  } catch (e: any) {
    return { ok: false, status: null, blocked: false, blocks: [], reservationId: null, error: String(e?.message || e).slice(0, 200) }
  }
}

const BLOCK_WORD: Record<string, string> = {
  b: 'a manual block', m: 'a manual block', r: 'a reservation',
  o: 'an owner stay', a: 'an advance-notice hold', bd: 'a booked date',
}

// THE VACANCY DOUBLE-CHECK (Jon, 2026-08-24: "it should also scan the messages... if unit is vacant
// does not have to but need to have a double check before approving").
//
// The calendar is not the unit. A guest who asked for a late checkout an hour ago is still in there
// whether or not anyone actioned it in Guesty; a guest who is "outside the building already" is
// about to be. So when the reservations say vacant we do NOT skip the threads — we read them and
// look for the three ways the calendar is routinely wrong:
//
//   still_here     — they have not actually left, or they came back for something
//   extending      — they asked for another night or a late checkout and nobody has actioned it
//   arriving_early — the next guest is early, or already standing outside
//
// Permission is NOT required here; an empty unit needs nobody's consent. This is a contradiction
// check, and a contradiction outranks the calendar every time — same rule as gate 2, where an empty
// reservation search is not proof of vacancy. Silence in the threads is the reassuring answer, and
// it is reported as such rather than left implied.
const STILL_HERE = /\b(still (?:here|in|at|inside)|haven'?t left|have not left|not left yet|not out yet|leaving late|running late|came back|coming back|back at the (?:unit|apartment)|left (?:my|our|some|a) .{0,20}(?:inside|in the (?:unit|apartment|room))|forgot .{0,20}(?:inside|in the (?:unit|apartment|room)))\b/i
const EXTEND = /\b(extra night|another night|one more night|extend(?:ing|ed)? (?:my|our|the)? ?stay|stay(?:ing)? (?:an? )?(?:extra|longer|one more)|late check.?out|later check.?out|check.?out later)\b/i
const EARLY = /\b(early check.?in|check.?in early|checking in early|arriv(?:e|ing) early|here early|already here|we'?re outside|i'?m outside|outside the (?:building|door|unit)|can we (?:come|get) in (?:early|now)|in the lobby)\b/i

// NO CODE RIDES OUT IN A QUOTE (2026-09-29 review). A guest thread holds OUR check-in messages too —
// "your door code is 4821#, building 1234#" — and the guest's own "the code 4821 isn't working".
// Whatever this check quotes (a permission quote, a vacancy finding, the note built from one, the
// guest's recent lines) goes to Eve, into the approval card in Slack and onto the /doorcode reply. So
// OUR messages are not quoted at all (recentThread is the guest's side only), and every guest line
// loses every code this unit is known to hold — the door code and the one before it, each code field
// on the listing (building, back-up, old, program…), the recent stays' own codes — in any spelling,
// plus anything else that reads as a code. Scrubbed whole, then cut. The patterns below still read
// the ORIGINAL words; only what is quoted is scrubbed.
const QUOTE_MARK = '[code]'
const quoteText = (text: string, secrets: string[]) => scrubStoredText(text, secrets, QUOTE_MARK).slice(0, 500)

let _codeKinds: { at: number; kinds: Record<string, 'code' | 'device'> } | null = null
/** Which Guesty custom fields hold a code, by id — from their names and slugs (lib/eve/redact.ts). */
async function codeFieldKinds(db: ReturnType<typeof supabaseAdmin>): Promise<Record<string, 'code' | 'device'>> {
  if (_codeKinds && Date.now() - _codeKinds.at < 10 * 60_000) return _codeKinds.kinds
  const kinds: Record<string, 'code' | 'device'> = { [DOOR_CODE_FIELD]: 'code', [RES_CODE_FIELD]: 'code' }
  try {
    const { data } = await db.from('guesty_custom_fields').select('id,name,slug').order('id').limit(500)
    for (const d of ((data as any[]) || [])) {
      const k = [codeFieldNameKind(d?.name), codeFieldNameKind(d?.slug)]
      if (k.indexOf('code') >= 0) kinds[String(d.id)] = 'code'
      else if (k.indexOf('device') >= 0) kinds[String(d.id)] = 'device'
    }
    _codeKinds = { at: Date.now(), kinds }
  } catch { /* the door code and the patterns still apply */ }
  return kinds
}

/** Every code written on the listing's own code fields — each number in them, and the value itself. */
function listingCodeValues(raw: any, kinds: Record<string, 'code' | 'device'>): string[] {
  const out: string[] = []
  for (const c of (Array.isArray(raw?.customFields) ? raw.customFields : [])) {
    const id = String(c?.fieldId?._id || c?.fieldId?.id || c?.fieldId || '')
    const v = c?.value == null ? '' : String(c.value).trim()
    if (!v || !kinds[id]) continue
    const runs = v.match(/\d{3,}/g) || []
    if (runs.length) { out.push(...runs); continue }
    // A short code with letters or short digit groups in it ("AB12", "12-34") is scrubbed as written.
    if (kinds[id] === 'code' && /\d/.test(v) && v.length <= 16) out.push(v)
  }
  return out
}

/** Guest-side messages on one reservation's thread, newest first. `raw` is for matching only. */
async function guestThread(db: any, reservationId: string, secrets: string[], limit = 40): Promise<{ from: string; at: string; text: string; raw: string; isGuest: boolean }[]> {
  const out: { from: string; at: string; text: string; raw: string; isGuest: boolean }[] = []
  try {
    const { data: conv } = await db.from('guesty_conversations').select('id,guest_name')
      .eq('reservation_id', reservationId).order('last_message_at', { ascending: false }).limit(1)
    const cid = (conv || [])[0]?.id
    if (!cid) return out
    const { data: msgs } = await db.from('guesty_messages')
      .select('sender,sender_name,body,sent_at').eq('conversation_id', cid)
      .order('sent_at', { ascending: false }).limit(limit)
    for (const m of (msgs || [])) {
      const text = String((m as any).body || '').trim()
      if (!text) continue
      const isGuest = /guest|inbound/i.test(lc((m as any).sender))
      out.push({ from: isGuest ? 'GUEST' : ((m as any).sender_name || 'us'), at: String((m as any).sent_at), text: quoteText(text, secrets), raw: text, isGuest })
    }
  } catch { /* a thread we cannot read is reported as unread, never as clean */ }
  return out
}

async function scanVacancy(db: any, threads: { id: string; who: string; role: 'departed' | 'arriving' }[], secrets: string[], windowDays = 3): Promise<VacancyScan> {
  const cutoff = Date.now() - windowDays * 86400000
  const findings: VacancyScan['findings'] = []
  let threadsRead = 0
  let messagesRead = 0

  for (const t of threads) {
    const msgs = await guestThread(db, t.id, secrets)
    if (!msgs.length) continue
    threadsRead++
    for (const m of msgs) {
      if (!m.isGuest) continue
      const at = Date.parse(m.at)
      if (!Number.isFinite(at) || at < cutoff) continue
      messagesRead++
      const who = `${t.who} (${t.role === 'departed' ? 'checked out' : 'arriving'})`
      if (t.role === 'departed' && STILL_HERE.test(m.raw)) findings.push({ kind: 'still_here', from: who, at: m.at, text: m.text })
      else if (t.role === 'departed' && EXTEND.test(m.raw)) findings.push({ kind: 'extending', from: who, at: m.at, text: m.text })
      else if (t.role === 'arriving' && EARLY.test(m.raw)) findings.push({ kind: 'arriving_early', from: who, at: m.at, text: m.text })
    }
  }

  if (!threadsRead) {
    return {
      result: 'nothing_to_read', threadsRead: 0, messagesRead: 0, findings: [],
      summary: 'No guest thread I could read for the last checkout or the next arrival, so the calendar is the only evidence of vacancy I have. Treat that as thinner than it looks.',
    }
  }
  if (findings.length) {
    const kinds = Array.from(new Set(findings.map(f => f.kind)))
    const words: Record<string, string> = {
      still_here: 'the last guest may not actually be out',
      extending: 'the last guest asked to stay longer and I cannot see that it was actioned',
      arriving_early: 'the next guest is arriving early, possibly already there',
    }
    return {
      result: 'contradicted', threadsRead, messagesRead, findings: findings.slice(0, 4),
      summary: `The calendar says vacant but the thread says otherwise: ${kinds.map(k => words[k]).join('; ')}. Read the message below before anyone goes near the door.`,
    }
  }
  return {
    result: 'clean', threadsRead, messagesRead, findings: [],
    summary: `Read ${messagesRead} guest message${messagesRead === 1 ? '' : 's'} across ${threadsRead} thread${threadsRead === 1 ? '' : 's'} from the last ${windowDays} days — nothing about staying late, extending, or arriving early. Nothing contradicts vacancy.`,
  }
}

export async function runCheck(input: { unit?: string; listingId?: string; requestedBy?: string; requesterSlackId?: string; reason?: string }): Promise<DoorCheck> {
  const db = supabaseAdmin()
  const today = todayET()

  // ---- Gate 1: resolve the unit and the code ----
  const q = String(input?.unit || '').trim()
  const id = String(input?.listingId || '').trim()
  if (!q && !id) return { verdict: 'not_found', headline: 'No unit given.', canRelease: false, note: 'Tell me which unit.' }

  let sel = db.from('guesty_listings').select('id,nickname,title,status,building,address_full,address_city,raw')
  if (id) sel = sel.eq('id', id)
  else sel = sel.or(`nickname.ilike.%${q}%,title.ilike.%${q}%`)
  const { data: ls } = await sel.order('id').limit(8)
  const matches = (ls || [])
  if (!matches.length) {
    return { verdict: 'not_found', headline: `No unit matches "${q || id}".`, canRelease: false, note: 'Give me the exact unit name or a listing id — I will not guess which door this is.' }
  }
  const live = matches.filter((l: any) => !DEAD_LISTING.test(lc(l.status)))
  const l: any = live[0] || matches[0]
  const unit = l.nickname || l.title || 'Unknown unit'
  const building = rollupBuilding(l.building, unit)
  const resolved = await resolveCode(db, l, today)
  const code = resolved.code

  const address = l.address_full || l.raw?.address?.full || l.address_city || null

  // A code we hold is not the same as a code that works. Weigh it before promising anything.
  // Refresh THIS unit first: the first observer of a change is the only one that can record what
  // the code used to be, and the old code is what the keypad still holds until housekeeping has
  // been in. Getting that wrong sends somebody to a door with a number that stopped working.
  //
  // NOT for the reservation-code units. That whole machinery models a standing code that changes
  // occasionally, so it reads every ordinary turnover on Salato and Botanica as "the code moved"
  // and would offer the PREVIOUS guest's code as the one the keypad still holds. On those units it
  // is not stale, it is revoked — so they are left out of the state table entirely rather than
  // being fed per-stay codes that would poison it.
  const tracked = resolved.source === 'listing'
  if (code && tracked) await refreshOne(String(l.id), code, inspectCode(code).digits)
  const confidence = code && tracked ? await codeConfidence(String(l.id), code, l.raw) : null
  if (confidence) confidence.transition = await transitionFor(String(l.id), today)

  const base: DoorCheck = {
    verdict: 'no_code', headline: '', unit, building, address, listingId: String(l.id),
    hasCode: !!code, codeHint: code ? hintFor(code) : null, confidence,
    canRelease: false, note: '',
  }
  if (!code) {
    return {
      ...base, verdict: 'no_code',
      headline: `No door code on file for ${unit}.`,
      note: resolved.missingReason
        || 'Nothing to send. Add it to the door-code custom field in Guesty first.',
    }
  }

  // Every code this unit is known to hold — the one on file, the one the keypad may still hold, each
  // code field on the listing, the recent stays' own codes — scrubbed out of every line this check
  // quotes (quoteText, above).
  const secrets: string[] = [code, ...(resolved.stayCodes || [])]
  if (tracked) {
    try { const pair = await bothCodes(String(l.id), code); if (pair.previous) secrets.push(pair.previous) } catch { /* the patterns still apply */ }
  }
  try { secrets.push(...listingCodeValues(l.raw, await codeFieldKinds(db))) } catch { /* the patterns still apply */ }

  // ---- Gate 2: is anyone in it? ----
  const { data: rv } = await db.from('guesty_reservations')
    .select('id,guest_name,listing_id,check_in,check_out,status,confirmation_code')
    .eq('listing_id', l.id).order('check_out', { ascending: false }).limit(60)
  const liveRes = (rv || []).filter((r: any) => !/cancel|declin|inquir|expire/i.test(lc(r.status)))
  const inHouse = liveRes.find((r: any) => String(r.check_in).slice(0, 10) <= today && today < String(r.check_out).slice(0, 10)) || null
  const upcoming = liveRes.filter((r: any) => String(r.check_in).slice(0, 10) > today)
    .sort((a: any, b: any) => String(a.check_in).localeCompare(String(b.check_in)))[0] || null
  const lastOut = liveRes.filter((r: any) => String(r.check_out).slice(0, 10) <= today)
    .sort((a: any, b: any) => String(b.check_out).localeCompare(String(a.check_out)))[0] || null
  const cleaningStatus = (l.raw && (l.raw.cleaningStatus || l.raw?.pms?.cleaningStatus)) || null
  const arrivesToday = upcoming && String(upcoming.check_in).slice(0, 10) === today

  // Ask Guesty directly, because our reservations table is a cache and an extension lands here first.
  const calendar = await liveCalendar(String(l.id), shiftDay(today, -1), shiftDay(today, 1), today)

  // THE 3PM RULE (Jon: "After 3 pm it should state arrival and to be careful with entering").
  // Once check-in time has passed on an arrival day the unit belongs to that guest whether or not
  // anyone has watched them walk in. Guests turn up early, get let in by a neighbour, or check in
  // on the app from the lobby — none of which reaches our reservation row. "Vacant" stops being a
  // fact at 3pm and becomes a countdown.
  const checkInTime = String(l.raw?.defaultCheckInTime || l.raw?.checkInTime || '15:00').slice(0, 5)
  const nowET = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date())
  const pastCheckIn = arrivesToday && nowET >= checkInTime
  const arrivalWarning = arrivesToday
    ? (pastCheckIn
        ? `⚠️ ${upcoming.guest_name} ARRIVES TODAY and it is already ${nowET} — past the ${checkInTime} check-in. Treat this unit as occupied: knock, wait, announce yourself, and do not walk in. Guests let themselves in early far more often than our records show it.`
        : `${upcoming.guest_name} arrives today at ${checkInTime}. Whatever is being done in there needs to be finished and out before then.`)
    : null

  // Is there real work booked on this unit today? Not a gate, but it is the difference between a
  // scheduled tech and someone who just fancies the code.
  let taskToday: DoorCheck['taskToday'] = null
  try {
    const { data: tk } = await db.from('breezeway_tasks_sync')
      .select('name,assignees,type_department,status')
      .eq('reference_property_id', l.id).eq('scheduled_date', today).order('id').limit(10)
    const t: any = (tk || [])[0]
    // The task's name goes onto the approval card and to Eve: without this unit's own codes in it (only
    // the known codes — a pattern would take the unit number out of "Keypad battery — 1102").
    if (t) taskToday = { name: scrubReleasedCodes(String(t.name || ''), secrets, QUOTE_MARK), assignees: Array.isArray(t.assignees) ? t.assignees.map((a: any) => String(a?.name || '')).filter(Boolean) : [], dept: t.type_department }
  } catch { /* not a gate */ }

  const common = { ...base, calendar, arrivalWarning, inHouse: inHouse ? { guest: inHouse.guest_name, check_in: String(inHouse.check_in).slice(0, 10), check_out: String(inHouse.check_out).slice(0, 10) } : null, nextArrival: upcoming ? { guest: upcoming.guest_name, check_in: String(upcoming.check_in).slice(0, 10) } : null, cleaningStatus, taskToday }

  // ---- Gate 2b: the live calendar overrules the cache ----
  // Our reservations say nobody is in, and Guesty says today is not available. That gap IS the
  // extension case: somebody stayed on, or an owner stay or a block went in, and our copy has not
  // caught up. There is no reservation to read a thread against, so there is nothing to weigh — the
  // answer is no.
  if (!inHouse && calendar.ok && calendar.blocked) {
    const why = calendar.blocks.length
      ? calendar.blocks.map(b => BLOCK_WORD[b] || `a "${b}" block`).join(' and ')
      : `status "${calendar.status}"`
    return {
      ...common, verdict: 'blocked_contradicted', canRelease: false,
      headline: `BLOCKED — our records say ${unit} is empty, the live Guesty calendar says it is not.`,
      occupancy: `Guesty shows today as ${calendar.status || 'not available'}${calendar.blocks.length ? ` (${why})` : ''}, while no reservation in our copy covers today.`,
      note: 'Our reservation table is a cache; the calendar is the live answer, and it wins. This is what an extension looks like before it syncs. Find out what is on that date in Guesty before anyone gets a code.',
    }
  }

  // ---- Gate 3: permission, only when someone is in house ----
  if (inHouse) {
    const quotes: DoorCheck['permissionQuotes'] = []
    const thread: DoorCheck['recentThread'] = []
    try {
      const { data: conv } = await db.from('guesty_conversations').select('id,guest_name')
        .eq('reservation_id', inHouse.id).order('last_message_at', { ascending: false }).limit(1)
      const cid = (conv || [])[0]?.id
      if (cid) {
        const { data: msgs } = await db.from('guesty_messages')
          .select('sender,sender_name,body,sent_at').eq('conversation_id', cid)
          .order('sent_at', { ascending: false }).limit(40)
        for (const m of (msgs || [])) {
          const isGuest = /guest|inbound/i.test(lc((m as any).sender))
          const text = String((m as any).body || '').trim()
          if (!text) continue
          // The guest's side only: OUR messages are the check-in templates that carry the codes, and
          // nothing here needs them. Matched on the guest's own words; quoted without any code in them.
          if (!isGuest) continue
          const row = { from: 'GUEST', at: String((m as any).sent_at), text: quoteText(text, secrets) }
          thread.push(row)
          if (AFFIRM.test(text) && ENTRY.test(text)) quotes.push(row)
        }
        thread.reverse()
      }
    } catch { /* fall through to blocked */ }

    if (quotes.length) {
      return {
        ...common, verdict: 'permission_found',
        headline: `${unit} is OCCUPIED — but ${inHouse.guest_name} appears to have agreed to entry.`,
        occupancy: `Occupied: ${inHouse.guest_name}, ${String(inHouse.check_in).slice(0, 10)} to ${String(inHouse.check_out).slice(0, 10)}.`,
        permissionQuotes: quotes.slice(0, 4), recentThread: thread.slice(-12),
        canRelease: true,
        calendar,
        note: 'READ THE QUOTE BEFORE RELEASING. I matched an affirmative plus an entry reference in a guest message — that is a pattern match, not a judgement. You decide whether it actually means yes.',
      }
    }
    return {
      ...common, verdict: 'blocked_occupied',
      headline: `BLOCKED — ${unit} is occupied and I cannot find permission to enter.`,
      occupancy: `Occupied: ${inHouse.guest_name}, ${String(inHouse.check_in).slice(0, 10)} to ${String(inHouse.check_out).slice(0, 10)}.`,
      recentThread: thread.slice(-12), canRelease: false,
      note: `There is a guest in this unit and nothing in the recent thread reads as consent. Message ${inHouse.guest_name} and ask before anyone goes near the door.`,
    }
  }

  // Nobody in house. Still refuse if the signals contradict "empty".
  const recentCheckout = !!lastOut && (Date.now() - new Date(String(lastOut.check_out).slice(0, 10) + 'T00:00:00').getTime()) <= 1 * 86400000
  if (!liveRes.length) {
    return {
      ...common, verdict: 'blocked_inconclusive',
      headline: `Cannot confirm ${unit} is empty.`,
      occupancy: 'No reservation on file for this listing — which is INCONCLUSIVE, not proof of vacancy.',
      canRelease: false,
      note: 'I have no booking history for this listing, so I cannot prove nobody is inside. Confirm the unit is empty by another route before releasing anything.',
    }
  }
  // The calendar says empty. Read the threads anyway before agreeing with it.
  const toScan: { id: string; who: string; role: 'departed' | 'arriving' }[] = []
  if (lastOut) toScan.push({ id: lastOut.id, who: lastOut.guest_name || 'last guest', role: 'departed' })
  if (upcoming) toScan.push({ id: upcoming.id, who: upcoming.guest_name || 'next guest', role: 'arriving' })
  const vacancyScan = await scanVacancy(db, toScan, secrets)

  if (vacancyScan.result === 'contradicted') {
    const f = vacancyScan.findings[0]
    return {
      ...common, vacancyScan, verdict: 'blocked_contradicted',
      headline: `BLOCKED — the calendar says ${unit} is empty, the guest thread says otherwise.`,
      occupancy: `No reservation covers today, but: ${vacancyScan.summary}`,
      permissionQuotes: vacancyScan.findings.map(x => ({ from: x.from, at: x.at, text: x.text })),
      canRelease: false,
      note: `${f.from} wrote: "${f.text.slice(0, 240)}" (${String(f.at).slice(0, 10)}). A message beats the calendar — confirm the unit is actually empty, or fix the reservation, before anyone gets a code.`,
    }
  }

  const cautions: string[] = []
  if (lc(cleaningStatus) === 'dirty') cautions.push('cleaning status is DIRTY')
  if (recentCheckout) cautions.push(`last checkout was ${String(lastOut.check_out).slice(0, 10)}`)
  if (arrivesToday) cautions.push(pastCheckIn ? `a guest ARRIVES TODAY and check-in time has already passed (${upcoming.guest_name})` : `a guest ARRIVES TODAY (${upcoming.guest_name})`)
  if (vacancyScan.result === 'nothing_to_read') cautions.push('no guest thread to cross-check against')
  if (!calendar.ok) cautions.push('the LIVE Guesty calendar could not be read, so an extension made in the last few minutes would not show here')

  return {
    ...common, vacancyScan, verdict: 'clear_vacant',
    headline: `${unit} is vacant right now.` + (cautions.length ? ` Heads up: ${cautions.join(', ')}.` : ''),
    occupancy: 'No guest in house.',
    canRelease: true,
    note: (cautions.length
      ? `Vacant, but ${cautions.join(' and ')} — worth a thought about timing before someone walks in.`
      : (taskToday ? `Vacant, and there is work booked on it today (${taskToday.name}).` : 'Vacant, and no work is booked on it today — worth asking why the code is needed.'))
      + ` Double-check: ${vacancyScan.summary}`
      + (calendar.ok ? ' The live Guesty calendar agrees the unit is free today.' : ` Calendar check DEGRADED: ${calendar.error || 'no answer from Guesty'}.`)
      + (arrivalWarning ? ` ${arrivalWarning}` : ''),
  }
}

/**
 * Park an approved-pending request. Stored in eve_actions (migration 045) with a one-time token, so
 * the release link cannot be replayed. The CODE IS NOT STORED HERE — only the listing id.
 */
export async function createRequest(check: DoorCheck, who: { email?: string; slackUserId?: string; name?: string; reason?: string }): Promise<{ ok: boolean; requestId?: string; token?: string; confirmToken?: string; error?: string }> {
  if (!check.canRelease || !check.listingId) return { ok: false, error: 'This check did not clear — nothing to park.' }
  // Exactly one Slack person or none: the release is DM'd to this id, and "U1,U2" would open a group DM.
  const slackUserId = isSlackUserId(who.slackUserId) ? String(who.slackUserId).trim() : undefined
  who = { ...who, slackUserId }
  const db = supabaseAdmin()
  const token = randomBytes(24).toString('hex')
  // A SECOND token that survives the release. The first is burned the moment the code is revealed;
  // this one is what the "did it work" prompt rides on afterwards, which is the only place real
  // ground truth about a code ever comes from.
  const confirmToken = randomBytes(18).toString('hex')
  try {
    const { data, error } = await db.from('eve_actions').insert({
      created_by: who.email || who.slackUserId || 'unknown',
      kind: 'door_code',
      payload: {
        listingId: check.listingId, unit: check.unit, building: check.building, address: check.address || null,
        requesterSlackId: who.slackUserId || null, requesterEmail: who.email || null,
        // A Customer Service agent with no Lighthouse login asks by their Slack identity (lib/eve/
        // door-code-rooms.ts); the name is what the approver reads, the Slack id is where it goes.
        requesterName: who.name || null,
        reason: who.reason || null, token, confirmToken,
      },
      why: check.headline,
      evidence: {
        verdict: check.verdict, occupancy: check.occupancy,
        permissionQuotes: check.permissionQuotes || null, taskToday: check.taskToday || null,
        vacancyScan: check.vacancyScan || null,
        arrivalWarning: check.arrivalWarning || null,
        calendar: check.calendar || null,
        confidence: check.confidence || null,
      },
      status: 'proposed',
      // Physical access should not sit approvable overnight.
      expires_at: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
    }).select('id').maybeSingle()
    if (error) return { ok: false, error: error.message.slice(0, 200) }
    return { ok: true, requestId: (data as any)?.id, token, confirmToken }
  } catch (e: any) { return { ok: false, error: String(e?.message || e).slice(0, 200) } }
}

/**
 * THE ONE DOOR. Every way of asking for a code — Eve's tool, the web API, the /doorcode slash
 * command, Telegram — comes through here, because four entry points each deciding for themselves
 * whether a person is allowed a code is four places for the policy to drift apart. The check has
 * already run; this decides what happens with the result.
 *
 * Three outcomes, from the per-person setting (Users & admin → People → Door codes):
 *   off     the default, and what an unset or unknown person resolves to. Nothing is parked and
 *           nothing is posted; they are told to ask someone who has access.
 *   ask     parked as `proposed` with a one-time token and posted to the approvals channel. An
 *           APPROVER — not them — releases it.
 *   direct  read and returned now. Still occupancy-checked, still written to the audit trail with
 *           a fingerprint of what was handed over. Jon is always here, by email, so no edit to any
 *           row can lock the owner out of his own building at midnight.
 *
 * Note what this function does NOT do: it never decides whether the unit is safe to enter. That is
 * runCheck()'s job and it has already happened. `direct` skips the approval, never the gates.
 */
export type DoorRequestOutcome =
  | { kind: 'denied'; message: string }
  | { kind: 'parked'; requestId?: string; token?: string; confirmToken?: string }
  | { kind: 'released'; code: string; previousCode?: string | null; expect?: 'new' | 'old' | 'only_one'; transitionNote?: string | null; confirmToken?: string | null }
  | { kind: 'error'; message: string }

/**
 * The check as it applies to THIS person (Jon, 2026-12-07 — lib/eve/door-code-rooms.ts guestInUnitWarning).
 * For someone set to Direct, a guest in the unit is a warning they are given with the code, not a refusal.
 * Returns the same check for everyone else and for every verdict that is not about occupancy. Every entry
 * point calls this right after runCheck and before it looks at canRelease.
 */
export function forPolicy(check: DoorCheck, policy: 'off' | 'ask' | 'direct'): DoorCheck {
  if (check.canRelease || !check.listingId || !check.hasCode) return check
  const warn = guestInUnitWarning({ verdict: check.verdict, policy, unit: check.unit, guest: check.inHouse?.guest, checkOut: check.inHouse?.check_out })
  if (!warn) return check
  return {
    ...check, canRelease: true, guestWarning: warn,
    headline: `${check.unit || 'The unit'}: released with a warning — a guest is or may be inside.`,
    arrivalWarning: [warn, check.arrivalWarning].filter(Boolean).join('\n'),
    note: warn,
  }
}

export async function requestDoorCode(
  check: DoorCheck,
  who: { email?: string; slackUserId?: string; name?: string; reason?: string; policy: 'off' | 'ask' | 'direct' },
): Promise<DoorRequestOutcome> {
  if (who.policy === 'off') {
    return { kind: 'denied', message: `You are not set up to receive door codes. Customer Service can request one in ${DOOR_CODE_ROOM_NAMES}; for your own access, ask Jon to switch it on in Users & admin → People.` }
  }
  if (!check.canRelease || !check.listingId) {
    return { kind: 'denied', message: check.note || 'That check did not clear, so there is nothing to release.' }
  }

  // THE CODE-SHARING LIST (Jon, 2026-12-09: "Door codes can be seen by agents but are only permitted to be
  // shared with particular users only"). In front of everything below: someone not on lib/code-share's
  // allowlist is refused once it is enforced (app_settings code_share_enforce), and every check is logged.
  const { data: lb } = await supabaseAdmin().from('guesty_listings').select('building').eq('id', check.listingId).maybeSingle()
  const share = await mayShareCode({ email: who.email || null, slackId: who.slackUserId || null }, String((lb as any)?.building || '') || null)
  const logShare = (allowed: boolean, reason: string) => logCodeShare({
    agent: 'eve', asker: who.email || who.slackUserId || null, askerName: who.name || null, listingId: check.listingId, unit: check.unit || null,
    kind: 'door_code', channel: who.slackUserId ? 'slack' : 'lighthouse', allowed, reason,
  })
  if (!share.allowed) {
    await logShare(false, share.reason)
    return { kind: 'denied', message: 'You are not on the list of people a door code can be given to. Ask your manager.' }
  }

  // TEAM LIMITS (Jon, 2026-12-12 — Settings → Eve → Agent mode → Team limits). Someone limited on door
  // codes, or past their requests for the day, is never released a code on their own say-so: a Direct
  // release steps down to Ask, so an approver decides — the door-code version of "drafted for Jon". Every
  // entry point (chat, Slack /doorcode, Telegram, the web) comes through here, so one check covers them.
  let personLimit = ''
  if (who.policy === 'direct' && who.email) {
    try {
      const { getAgentSettings, applyPersonLimit } = await import('./agent-mode')
      const s = await getAgentSettings()
      const v = await applyPersonLimit({ ok: true, rung: 2, mode: 'propose', reason: 'door code request', needsApproval: true, enabled: s.enabled, settings: s }, 'door_code_release', who.email)
      if (v.personLimit) { personLimit = v.personLimit; who = { ...who, policy: 'ask' } }
    } catch { /* the settings could not be read: the person's own door-code setting stands, as before */ }
  }

  const parked = await createRequest(check, { email: who.email, slackUserId: who.slackUserId, name: who.name, reason: [who.reason, personLimit].filter(Boolean).join(' — ') || undefined })
  if (!parked.ok || !parked.token) return { kind: 'error', message: parked.error || 'Could not park the request.' }
  if (personLimit) {
    try { const { logAgent } = await import('./agent-mode'); await logAgent({ action: 'door_code_release', rung: 2, allowed: false, mode: 'propose', reason: personLimit.replace('drafted for Jon', 'parked for an approver'), summary: `door code for ${check.unit || 'unit'}: Direct stepped down to an approver`, ref: parked.requestId || null, by: 'chat', actor: who.email || null }) } catch { /* the log never blocks */ }
  }

  if (who.policy === 'ask') {
    await logShare(true, share.reason + ' Parked for an approver.')
    return { kind: 'parked', requestId: parked.requestId, token: parked.token, confirmToken: parked.confirmToken }
  }

  // direct — release immediately against the row we just wrote, so the audit trail is identical to
  // an approved one: same fingerprint, same decided_by, same executed_at, same confirm-token loop.
  // selfReleaseOk because there is no approval being skipped here; the entitlement IS the setting.
  const out = await releaseByToken(parked.token, who.email || who.slackUserId || 'direct', { selfReleaseOk: true })
  if (!out.ok || !out.code) return { kind: 'error', message: out.error || 'Could not read the code.' }
  await logShare(true, share.reason + ' Released (Direct).')
  return {
    kind: 'released', code: out.code, previousCode: out.previousCode ?? null,
    expect: out.expect, transitionNote: out.transitionNote ?? null, confirmToken: out.confirmToken ?? null,
  }
}

/**
 * The one request a link's token belongs to. Looked up BY the token (2026-09-29): this used to read
 * 200 door-code rows in no order and search them in memory, so once there were more than 200 a live
 * link could come back "no longer valid" — and the Customer Service rooms are about to make these
 * routine. A blanked token (released or turned down) matches nothing, as before.
 */
async function rowByToken(db: ReturnType<typeof supabaseAdmin>, key: 'token' | 'confirmToken', t: string): Promise<{ row: any | null; error?: string }> {
  const { data, error } = await db.from('eve_actions').select('*').eq('kind', 'door_code')
    .eq(`payload->>${key}`, t).order('created_at', { ascending: false }).limit(1)
  if (error) return { row: null, error: error.message }
  return { row: ((data as any[]) || [])[0] || null }
}

/**
 * Release. This is the ONLY place the code is read, and it happens after a human has approved.
 * One-time: the token is cleared so a forwarded link is dead on arrival.
 */
export async function releaseByToken(token: string, approvedBy: string, opts?: { selfReleaseOk?: boolean }): Promise<{
  ok: boolean; code?: string; previousCode?: string | null; expect?: 'new' | 'old' | 'only_one'
  transitionNote?: string | null; arrivalWarning?: string | null
  unit?: string; slackUserId?: string | null; slackChannel?: string | null; slackTs?: string | null
  confirmToken?: string | null; error?: string
}> {
  const db = supabaseAdmin()
  const t = String(token || '').trim()
  if (!t) return { ok: false, error: 'no token' }
  const { row, error } = await rowByToken(db, 'token', t)
  if (error) return { ok: false, error: 'lookup failed' }
  if (!row) return { ok: false, error: 'This link is no longer valid. Door-code links work once and then expire.' }
  // NOBODY RELEASES THEIR OWN REQUEST (Jon, 2026-08-26). Until now an admin could ask for a code
  // through the API and then open their own approval link, which made the approval step a formality
  // rather than a control. The one exception is the direct path, where there is no approval to skip:
  // the person is entitled to the code outright and this call is just how it gets read and audited.
  const requester = String(row?.payload?.requesterEmail || '').trim().toLowerCase()
  const approver = String(approvedBy || '').trim().toLowerCase()
  const SELF = 'You asked for this one, so somebody else has to release it. That is the whole point of the approval.'
  if (!opts?.selfReleaseOk && requester && approver && requester === approver) {
    return { ok: false, error: SELF }
  }
  // TEAM LIMITS ON SAYING YES (Jon, 2026-12-12). Being allowed to approve door codes is still Users & admin
  // → People (the page checks it); someone who ALSO has an entry in Settings → Eve → Agent mode → Team
  // limits may release only if that entry lets them approve door codes (./agent-rules mayApprove). No
  // entry: unchanged. Settings that cannot be read: unchanged (the page's own permission still holds).
  if (!opts?.selfReleaseOk && approver) {
    try {
      const { getAgentSettings, personRuleOf } = await import('./agent-mode')
      const s = await getAgentSettings()
      const rule = personRuleOf(s, approver)
      const { isSuperadmin } = await import('@/lib/access')
      if (rule && !isSuperadmin(approver) && !(Array.isArray(rule.approve) && rule.approve.indexOf('door_code_release') >= 0)) {
        return { ok: false, error: 'Your approvals are limited (Settings → Eve → Agent mode → Team limits) and do not include door codes. Ask another approver.' }
      }
    } catch { /* unchanged */ }
  }
  // ...AND NOT BY WAY OF A SECOND ADDRESS (2026-09-29 review). A request from Slack carries the Slack id
  // Slack signed; since the Customer Service rooms let anyone there ask, a Slack profile on another
  // address (jon@staysoflo.com, a personal mailbox) could park a request its owner then approves from
  // their Lighthouse login. The Slack id is resolved the same way the room resolved it, and if it is the
  // approver, it is theirs.
  const requesterSlack = String(row?.payload?.requesterSlackId || '').trim()
  if (!opts?.selfReleaseOk && requesterSlack && approver) {
    const who = await resolveLighthouseEmail(requesterSlack).catch(() => null)
    const same = [who?.email, who?.profileEmail].some(e => String(e || '').trim().toLowerCase() === approver)
    if (same) return { ok: false, error: SELF }
    // ...or by NAME, for an approver whose Slack account is on an address nothing links to: refusing is
    // the safe way round. Both full names, or the very same name — a shared first name alone is not it.
    if (who?.slackName) {
      try {
        const { data: me } = await db.from('app_users').select('profile').eq('email', approver).maybeSingle()
        const mine = String((me as any)?.profile?.name || '').trim()
        const A = nameTokens(mine), B = nameTokens(who.slackName)
        if (A.length && B.length && (A.join(' ') === B.join(' ') || (A.length > 1 && B.length > 1 && nameMatches(mine, who.slackName)))) {
          return { ok: false, error: SELF }
        }
      } catch { /* the address checks above still stand */ }
    }
  }
  if (row.status === 'executed') return { ok: false, error: 'That code was already sent.' }
  if (row.status === 'rejected' || row.status === 'expired') return { ok: false, error: `This request was ${row.status}.` }
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    await db.from('eve_actions').update({ status: 'expired' }).eq('id', row.id)
    return { ok: false, error: 'This request expired. Ask again and it will re-run the checks against how things stand now.' }
  }

  // Re-read the code NOW, server-side. It was never stored on the request and never shown to Eve.
  const { data: ls } = await db.from('guesty_listings').select('id,raw,nickname,title,building,address_full').eq('id', row.payload.listingId).limit(1)
  const listing: any = (ls || [])[0]
  const resolved = await resolveCode(db, listing, todayET())
  const code = resolved.code
  if (!code) {
    return { ok: false, error: resolved.missingReason || 'The door code has disappeared from Guesty since this was checked.' }
  }

  // ONE RELEASE PER REQUEST, EVEN AT THE SAME SECOND (2026-09-29): the update only lands on a row that
  // is still proposed, so two approvers tapping together cannot both release it.
  const { data: won, error: upErr } = await db.from('eve_actions').update({
    status: 'executed', decided_by: approvedBy, decided_at: new Date().toISOString(),
    executed_at: new Date().toISOString(),
    // Blank the token so the link is single-use, and record WHO got it without recording WHAT.
    // Burn the release token, KEEP the confirm token: the question "did it work" only becomes
    // answerable after this point, and it is the whole reason we will ever know a code is right.
    payload: { ...row.payload, token: null },
    result: { codeFp: fingerprint(code), sentTo: row.payload.requesterSlackId || row.payload.requesterEmail || 'unknown', at: new Date().toISOString() },
  }).eq('id', row.id).eq('status', 'proposed').select('id')
  if (upErr) return { ok: false, error: 'Could not record the release, so nothing was released. Try again.' }
  if (!((won as any[]) || []).length) return { ok: false, error: 'That code was already sent.' }

  // BOTH CODES GO OUT. The keypad holds the old one until housekeeping changes it at the end of the
  // clean, so handing over only the newest value is handing over the one that does not open the
  // door yet. Which to try first is stated; both are shown, because being wrong about the order
  // costs a retry and being wrong about the set costs a wasted trip.
  const pair = await bothCodes(String(row.payload.listingId), code)
  const tr = await transitionFor(String(row.payload.listingId), todayET())

  return {
    ok: true, code, previousCode: pair.previous, expect: tr.expect, transitionNote: tr.reason,
    arrivalWarning: row?.evidence?.arrivalWarning || null,
    unit: row.payload.unit, slackUserId: row.payload.requesterSlackId || null,
    slackChannel: row.payload.slackChannel || null, slackTs: row.payload.slackTs || null,
    confirmToken: row.payload.confirmToken || null,
  }
}

const CONFIRM_WINDOW_MS = 30 * 24 * 60 * 60 * 1000

/**
 * "Did it actually open the door?" — answered from a link in the release DM, by whoever was
 * standing there. Deliberately needs no login: the token is the credential, it is single-purpose,
 * and it reveals nothing. Requiring a session here would mean the field techs, who are exactly the
 * people who know the answer, could never give it.
 */
export async function confirmByToken(confirmToken: string, which: 'new' | 'old' | 'neither', note?: string): Promise<{ ok: boolean; unit?: string; which?: string; error?: string }> {
  const db = supabaseAdmin()
  const t = String(confirmToken || '').trim()
  if (!t) return { ok: false, error: 'no token' }
  const { row } = await rowByToken(db, 'confirmToken', t)
  if (!row) return { ok: false, error: 'That link is not one of ours, or it is too old to match.' }
  if (row.status !== 'executed') return { ok: false, error: 'That code was never released, so there is nothing to confirm.' }
  // This link needs no login, so it does not live forever: "which one opened it" is a question for the
  // days after a release (it used to match only the latest 400 requests; now by token, with an age cap).
  const releasedAt = row.executed_at ? Date.parse(row.executed_at) : 0
  if (!releasedAt || Date.now() - releasedAt > CONFIRM_WINDOW_MS) return { ok: false, error: 'That link is not one of ours, or it is too old to match.' }
  const fp = row?.result?.codeFp
  if (!fp) return { ok: false, error: 'This release predates outcome tracking.' }

  const by = row.payload?.requesterEmail || row.payload?.requesterSlackId || 'the requester'
  // "The old one worked" is not a failure of the code — it is a FACT ABOUT THE LOCK: housekeeping
  // has not changed it yet. Recording that as a plain no would flag a perfectly good new code as
  // broken and send somebody to change something that is already correct.
  const res = await recordVerification({
    listingId: String(row.payload.listingId), codeFp: String(fp), worked: which === 'new', by,
    actionId: String(row.id), note: note || null, which,
    skipStateUpdate: which === 'old',
  })
  if (!res.ok) return { ok: false, error: res.error }
  return { ok: true, unit: row.payload.unit, which }
}


/**
 * Re-read a just-released code for the approver's own screen, keyed by the CONFIRM token.
 *
 * The release page used to carry the code home in the redirect query string, which put it in
 * browser history, in every proxy and access log on the way, and in the Referer of anything the
 * page then loaded. It cannot use the release token instead — that one is deliberately burned by
 * releaseByToken so a forwarded link is dead. The confirm token survives, is already public in the
 * DM buttons, and on its own reveals nothing: this function is only ever called from a page that
 * has already checked the viewer is an approver.
 *
 * Only for a row that has actually been released, and only within a short window afterwards — this
 * is "show me what I just released", not a way back to an old code.
 */
const REVEAL_WINDOW_MS = 15 * 60 * 1000

export async function revealByConfirmToken(confirmToken: string): Promise<{
  ok: boolean; unit?: string; code?: string; previousCode?: string | null
  expect?: 'new' | 'old' | 'only_one'; transitionNote?: string | null; arrivalWarning?: string | null; error?: string
}> {
  const db = supabaseAdmin()
  const t = String(confirmToken || '').trim()
  if (!t) return { ok: false, error: 'no token' }
  const { row } = await rowByToken(db, 'confirmToken', t)
  if (!row) return { ok: false, error: 'That link is not one of ours, or it is too old to match.' }
  if (row.status !== 'executed') return { ok: false, error: 'That request was never released.' }
  const at = row.executed_at ? Date.parse(row.executed_at) : 0
  if (!at || Date.now() - at > REVEAL_WINDOW_MS) {
    return { ok: false, error: 'This page only shows a code for a few minutes after it is released. Ask again and it will re-run the checks.' }
  }
  const { data: ls } = await db.from('guesty_listings').select('id,raw,nickname,title,building,address_full').eq('id', row.payload.listingId).limit(1)
  const listing: any = (ls || [])[0]
  const resolved = await resolveCode(db, listing, todayET())
  const code = resolved.code
  if (!code) return { ok: false, error: resolved.missingReason || 'The code is no longer on file for this unit.' }
  // A per-stay code has no meaningful "previous": the last guest's code is revoked, not lagging.
  // Offering it here is exactly the mistake this whole change exists to stop.
  const pair = resolved.source === 'reservation'
    ? { current: code, previous: null as string | null }
    : await bothCodes(String(row.payload.listingId), code)
  const tr = resolved.source === 'reservation'
    ? { expect: 'per_stay' as any, reason: 'This unit takes a new code every stay; there is no older code still on the keypad.' }
    : await transitionFor(String(row.payload.listingId), todayET())
  return {
    ok: true, unit: row.payload.unit, code,
    previousCode: pair.previous ?? null, expect: tr.expect, transitionNote: tr.reason ?? null,
    arrivalWarning: row?.evidence?.arrivalWarning ?? null,
  }
}

/** Remember where the approval was posted, so the same message can be updated when it resolves. */
export async function attachSlackPost(requestId: string, channel: string, ts: string): Promise<void> {
  if (!requestId || !channel || !ts) return
  const db = supabaseAdmin()
  try {
    const { data } = await db.from('eve_actions').select('payload').eq('id', requestId).maybeSingle()
    const payload = ((data as any)?.payload) || {}
    await db.from('eve_actions').update({ payload: { ...payload, slackChannel: channel, slackTs: ts } }).eq('id', requestId)
  } catch { /* cosmetic only — never block a release on it */ }
}

export type PendingRequest = {
  id: string
  token: string | null
  unit: string
  building: string | null
  address: string | null
  verdict: string
  headline: string
  occupancy: string | null
  quote: { from: string; at: string; text: string } | null
  taskToday: { name: string; assignees: string[] } | null
  vacancyScan: VacancyScan | null
  arrivalWarning: string | null
  calendar: CalendarCheck | null
  confidence: Confidence | null
  requestedBy: string
  reason: string | null
  createdAt: string
  expiresAt: string | null
  minutesLeft: number | null
  status: string
}

function toPending(row: any): PendingRequest {
  const ev = row?.evidence || {}
  const pl = row?.payload || {}
  const exp = row?.expires_at ? new Date(row.expires_at).getTime() : 0
  return {
    id: String(row.id),
    token: pl.token || null,
    unit: pl.unit || 'Unknown unit',
    building: pl.building || null,
    address: pl.address || null,
    verdict: ev.verdict || 'unknown',
    headline: row.why || '',
    occupancy: ev.occupancy || null,
    quote: Array.isArray(ev.permissionQuotes) && ev.permissionQuotes[0] ? ev.permissionQuotes[0] : null,
    taskToday: ev.taskToday || null,
    vacancyScan: ev.vacancyScan || null,
    arrivalWarning: ev.arrivalWarning || null,
    calendar: ev.calendar || null,
    confidence: ev.confidence || null,
    requestedBy: pl.requesterEmail || (pl.requesterName ? `${pl.requesterName} (Slack)` : '') || pl.requesterSlackId || row.created_by || 'unknown',
    reason: pl.reason || null,
    createdAt: row.created_at,
    expiresAt: row.expires_at || null,
    minutesLeft: exp ? Math.max(0, Math.round((exp - Date.now()) / 60000)) : null,
    status: row.status,
  }
}

/**
 * What is waiting on a human right now. Never includes a code — this feeds a screen, and screens
 * get left open, screenshotted and shoulder-surfed.
 */
export async function listPending(limit = 20): Promise<PendingRequest[]> {
  const db = supabaseAdmin()
  const { data } = await db.from('eve_actions').select('*').eq('kind', 'door_code')
    .eq('status', 'proposed').order('created_at', { ascending: false }).limit(limit)
  const now = Date.now()
  return (data || [])
    .filter((r: any) => !r.expires_at || new Date(r.expires_at).getTime() > now)
    .map(toPending)
}

/** The context behind one release link, so the approver decides on evidence rather than on trust. */
export async function peekRequest(token: string): Promise<{ ok: boolean; request?: PendingRequest; error?: string }> {
  const t = String(token || '').trim()
  if (!t) return { ok: false, error: 'no token' }
  const db = supabaseAdmin()
  const { row } = await rowByToken(db, 'token', t)
  if (!row) return { ok: false, error: 'This link is no longer valid. Door-code links work once and then expire.' }
  return { ok: true, request: toPending(row) }
}

/** Turn a request down. Same one-tap weight as approving it, so "no" is as cheap as "yes". */
export async function rejectByToken(token: string, by: string): Promise<{ ok: boolean; unit?: string; slackUserId?: string | null; slackChannel?: string | null; slackTs?: string | null; error?: string }> {
  const db = supabaseAdmin()
  const t = String(token || '').trim()
  if (!t) return { ok: false, error: 'no token' }
  const { row } = await rowByToken(db, 'token', t)
  if (!row) return { ok: false, error: 'This link is no longer valid.' }
  if (row.status !== 'proposed') return { ok: false, error: `This request was already ${row.status}.` }
  // Only a request still waiting can be turned down — never one released a second ago (the same race
  // as releaseByToken's).
  const { data: won } = await db.from('eve_actions').update({
    status: 'rejected', decided_by: by, decided_at: new Date().toISOString(),
    payload: { ...row.payload, token: null },
  }).eq('id', row.id).eq('status', 'proposed').select('id')
  if (!((won as any[]) || []).length) return { ok: false, error: 'This request was already decided.' }
  return {
    ok: true, unit: row.payload.unit, slackUserId: row.payload.requesterSlackId || null,
    slackChannel: row.payload.slackChannel || null, slackTs: row.payload.slackTs || null,
  }
}
