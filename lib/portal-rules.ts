// PORTAL BUILDINGS — the rules (Jon, 2026-12-21, Icon Brickell Tower 3: "We also need to add that to
// the Front Desk notices instead of a notice. It's something that they have to complete in the link").
//
// Some buildings no longer take an arrival email. The guest is registered on the building's own
// portal, and its front desk is told from there. For those the notice on the desk is a STEP: open
// the portal, copy the details in, mark it registered.
//
// An email is finished once it is sent. A registration is not: if the booking moves or cancels
// afterwards, what the building holds is wrong, so the row has to come back. decidePortal() below is
// that rule, kept apart from the database so it can be tested on its own.
//
// PURE MODULE: no runtime imports, no DB.

/** What was typed into the portal, frozen when somebody marked it done. */
export type PortalRegistered = {
  at: string; by: string
  listing_id: string | null; unit_no: string
  arrival_date: string; departure_date: string | null
  names: string[]
  removed?: boolean            // taken back out of the portal after a cancellation or a move
}

/** Why a registered row is back on the list. */
export type PortalChange = { kind: 'changed' | 'cancelled' | 'moved'; at: string; note: string }

/** What the row is asking somebody to do. */
export type PortalTask = 'register' | 'update' | 'remove'

export type PortalNotice = {
  unit_no?: string | null; listing_id?: string | null
  arrival_date?: string | null; departure_date?: string | null
  guest_name?: string | null; guest_phone?: string | null; guest_names?: string | null
  adults?: number | null; children?: number | null
  sent_at?: string | null; sent_by?: string | null
  portal_registered?: PortalRegistered | null; portal_change?: PortalChange | null
}

/** The booking as it stands now. `unit` and `inBuilding` come from the listing it is on today. */
export type PortalBooking = {
  status: string; listing_id: string; unit: string; inBuilding: boolean
  arrival: string; departure: string | null; phone?: string | null
}

const day = (v: any): string => String(v ?? '').slice(0, 10)
const LIVE = /^(confirmed|checked_?in|checked_?out)$/i
const DEAD = /^(cancell?ed|declined|expired|closed)$/i

/** One name per line, blanks and repeats dropped. The lead guest is the starting point. */
export function portalNames(n: Pick<PortalNotice, 'guest_name' | 'guest_names'>): string[] {
  const src = String(n.guest_names || '').trim() || String(n.guest_name || '')
  const out: string[] = []
  for (const raw of src.split(/[\n;]+/)) {
    const s = raw.replace(/\s+/g, ' ').trim().slice(0, 120)
    if (s && !out.some(x => x.toLowerCase() === s.toLowerCase())) out.push(s)
  }
  return out.slice(0, 20)
}

/** Guests on the booking, or null when Guesty never said. */
export function guestTotal(n: Pick<PortalNotice, 'adults' | 'children'>): number | null {
  const t = (Number(n.adults) || 0) + (Number(n.children) || 0)
  return t > 0 ? t : null
}

export function portalTask(n: Pick<PortalNotice, 'portal_change' | 'portal_registered'>): PortalTask {
  const k = n.portal_change && n.portal_change.kind
  if (k === 'cancelled' || k === 'moved') return 'remove'
  if (k === 'changed') return 'update'
  return 'register'
}

export const TASK_LABEL: Record<PortalTask, string> = {
  register: 'Register in portal', update: 'Update the portal', remove: 'Remove from portal',
}
export const TASK_DONE: Record<PortalTask, string> = { register: 'Registered', update: 'Updated', remove: 'Removed' }

/** 12/28/2026: how a date goes into a US web form. */
export function usDate(d?: string | null): string {
  const m = day(d).match(/^(\d{4})-(\d{2})-(\d{2})$/)
  return m ? m[2] + '/' + m[3] + '/' + m[1] : ''
}

export type PortalField = { key: string; label: string; value: string }
/** The lines to copy, in the order the building's notice asks for them. Empty ones are left out. */
export function portalFields(n: PortalNotice, notes: string): PortalField[] {
  const names = portalNames(n)
  return [
    { key: 'unit', label: 'Unit', value: String(n.unit_no || '') },
    { key: 'names', label: names.length > 1 ? 'Guests' : 'Guest', value: names.join('\n') },
    { key: 'arrival', label: 'Arrival', value: usDate(n.arrival_date) },
    { key: 'departure', label: 'Departure', value: usDate(n.departure_date) },
    { key: 'phone', label: 'Phone', value: String(n.guest_phone || '') },
    { key: 'notes', label: 'Notes', value: String(notes || '').trim() },
  ].filter(f => f.value)
}

const span = (a?: string | null, b?: string | null) => usDate(a) + (b ? ' to ' + usDate(b) : '')

export type PortalPatch = {
  listing_id?: string | null; unit_no?: string; arrival_date?: string; departure_date?: string | null
  guest_phone?: string; reservation_id?: null; dupe_key?: null
  sent_at?: string | null; sent_by?: string | null
  portal_registered?: PortalRegistered | null; portal_change?: PortalChange | null
}
export type PortalDecision = { action: 'none' } | { action: 'retire' } | { action: 'patch'; patch: PortalPatch; reopened: boolean; rekey: boolean }

/**
 * What a booking's current state means for its row.
 *
 *   not registered yet, booking gone       → retire the row: the building never heard of them
 *   not registered yet, dates moved        → correct the row in place
 *   registered, dates or unit moved        → back on the list as "Update the portal"
 *   registered, cancelled or moved away    → back on the list as "Remove from portal"
 *   changed back before anyone acted       → closed again, nothing to do
 *
 * A booking we cannot find, or one in a state we do not recognise, changes nothing.
 */
export function decidePortal(n: PortalNotice, b: PortalBooking | null, nowIso: string): PortalDecision {
  const none: PortalDecision = { action: 'none' }
  if (!b) return none
  const live = LIVE.test(b.status), dead = DEAD.test(b.status)
  if (!live && !dead) return none
  const reg = n.portal_registered || null
  const held = !!reg && !reg.removed          // the building is holding a registration
  const kind = n.portal_change ? n.portal_change.kind : null

  if (dead || !b.inBuilding) {
    if (!held) return reg && reg.removed ? none : { action: 'retire' }
    if (kind === 'cancelled' || kind === 'moved') return none
    const why = dead ? 'cancelled' as const : 'moved' as const
    const note = (why === 'cancelled' ? 'Booking cancelled' : 'Guest moved to another building')
      + '. The portal still has ' + reg!.unit_no + ', ' + span(reg!.arrival_date, reg!.departure_date) + '.'
    // Free the dates, so whoever books the unit next is filed. A moved guest also gives up the
    // booking id, so the building they went to files its own notice.
    const patch: PortalPatch = { sent_at: null, sent_by: null, dupe_key: null, portal_change: { kind: why, at: nowIso, note } }
    if (why === 'moved') patch.reservation_id = null
    return { action: 'patch', patch, reopened: true, rekey: false }
  }

  const patch: PortalPatch = {}
  // Guesty owns the dates and the unit. The unit label is only rewritten when the listing itself
  // changed, so a label somebody tidied by hand stays.
  let rekey = false
  if (b.listing_id && String(n.listing_id || '') !== b.listing_id) { patch.listing_id = b.listing_id; patch.unit_no = b.unit; rekey = true }
  if (day(b.arrival) && day(n.arrival_date) !== day(b.arrival)) { patch.arrival_date = day(b.arrival); rekey = true }
  if (day(b.departure) && day(n.departure_date) !== day(b.departure)) { patch.departure_date = day(b.departure); rekey = true }
  if (!String(n.guest_phone || '').trim() && String(b.phone || '').trim()) patch.guest_phone = String(b.phone).trim().slice(0, 60)

  let reopened = false
  if (held) {
    const dates = day(reg!.arrival_date) !== day(b.arrival) || (!!day(b.departure) && day(reg!.departure_date) !== day(b.departure))
    const unit = !!reg!.listing_id && String(reg!.listing_id) !== b.listing_id
    if (dates || unit) {
      const note = 'The portal still has ' + reg!.unit_no + ', ' + span(reg!.arrival_date, reg!.departure_date) + '. It is now '
        + (unit ? b.unit + ', ' : '') + span(b.arrival, b.departure) + '.'
      if (kind !== 'changed' || n.portal_change!.note !== note) {
        reopened = kind !== 'changed'
        patch.portal_change = { kind: 'changed', at: nowIso, note }
        patch.sent_at = null; patch.sent_by = null
        if (kind === 'cancelled' || kind === 'moved') rekey = true
      }
    } else if (kind) {
      patch.portal_change = null; patch.sent_at = reg!.at; patch.sent_by = reg!.by; rekey = true
    }
  } else if (reg && reg.removed) {
    // Taken out of the portal, then the booking came back to life: a fresh registration.
    patch.portal_registered = null; patch.portal_change = null; patch.sent_at = null; patch.sent_by = null
    reopened = true; rekey = true
  }
  return Object.keys(patch).length ? { action: 'patch', patch, reopened, rekey } : none
}

/** What marking a row done writes: the snapshot everything above compares against. */
export function registeredFrom(n: PortalNotice, by: string, nowIso: string): PortalRegistered {
  const base = {
    at: nowIso, by, listing_id: n.listing_id || null, unit_no: String(n.unit_no || ''),
    arrival_date: day(n.arrival_date), departure_date: day(n.departure_date) || null, names: portalNames(n),
  }
  return portalTask(n) === 'remove' ? { ...base, removed: true } : base
}
