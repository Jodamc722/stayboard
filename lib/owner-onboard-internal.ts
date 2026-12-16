// THE TEAM'S OWN CHECKLIST ON AN ONBOARDING (Jon, 2026-12-16: "Add a few additional details to the onboarding steps for
// owners. Most of it should be internal — an internal checklist, not a guest- or owner-facing checklist. One would be
// setting up the business model in Guesty for all new owners, setting up their Guesty owner portal, and assigning their
// listings").
//   · Three items, kept on the record as `internal` (lib/owner-onboard OORecord). Each: done or not, who, when, a note.
//   · TEAM ONLY. ownerView (lib/owner-onboard) drops `internal`, so /join, /portal and every owner email never see it;
//     lib/__tests__/owner-onboard-internal.test.mjs checks that on the real ownerView.
//   · They sit under the Booking system (guesty) step on the team's report. That step cannot be marked done by hand
//     until all three are ticked (guestyDoneBlocked). A step already done before this shipped is left as it is.
//   · THE TWO-WEEK LIVE RULE (#404, lib/owner-onboard-autolive) still closes the Guesty step on its own. When it does,
//     it ticks whatever is left here with the same "Auto: live since <date>, 2+ weeks" note, by 'auto-live'
//     (autoLiveInternal), so the step and its checklist always agree.
//   · "Guesty shows" (guestyShows): what the synced Guesty data says for each item, as a hint beside the tick. Read
//     from guesty_owners (the owner by email, active, signed in, their listings) and guesty_listings.raw (businessModel,
//     owners). Never ticks anything by itself: a person ticks.
// Pure, no runtime imports: the desk, the routes and the test share it.

export type OOInternalKey = 'bizModel' | 'guestyPortal' | 'listingsAssigned'
export const OO_INTERNAL_ITEMS: { key: OOInternalKey; label: string; help: string }[] = [
  { key: 'bizModel', label: 'Business model set up in Guesty', help: 'The owner’s management-fee (commission) model is set on their listings in Guesty.' },
  { key: 'guestyPortal', label: 'Guesty owner portal set up', help: 'The owner is created in Guesty and invited to Guesty’s owner portal.' },
  { key: 'listingsAssigned', label: 'Listings assigned to owner in Guesty', help: 'Every unit’s Guesty listing is assigned to this owner.' },
]
export const OO_INTERNAL_KEYS = OO_INTERNAL_ITEMS.map(i => i.key)
export type OOInternalItem = { done: boolean; by: string; at: string; note: string }
export type OOInternal = Partial<Record<OOInternalKey, OOInternalItem>>

const BLANK: OOInternalItem = { done: false, by: '', at: '', note: '' }
export const internalItem = (x: OOInternal | null | undefined, k: OOInternalKey): OOInternalItem => ({ ...BLANK, ...(x?.[k] || {}) })
export const internalDone = (x: OOInternal | null | undefined) => OO_INTERNAL_KEYS.filter(k => internalItem(x, k).done).length
export const internalAllDone = (x: OOInternal | null | undefined) => internalDone(x) === OO_INTERNAL_KEYS.length

/**
 * The team's change to the checklist, merged into what is saved. `v` is { key: { done?, note? } } for any of the three
 * keys; anything else is ignored. Ticking stamps who and when; unticking clears them (the note stays).
 */
export function cleanInternal(v: any, prev: OOInternal | null | undefined, by: string, nowIso: string): OOInternal {
  const out: OOInternal = {}
  for (const k of OO_INTERNAL_KEYS) {
    const was = internalItem(prev, k), ch = v && typeof v === 'object' ? v[k] : undefined
    let x = { ...was }
    if (ch && typeof ch === 'object') {
      if (typeof ch.done === 'boolean' && ch.done !== was.done) x = ch.done ? { ...x, done: true, by: String(by || '').slice(0, 160), at: nowIso } : { ...x, done: false, by: '', at: '' }
      if (typeof ch.note === 'string') x.note = ch.note.replace(/\r/g, '').trim().slice(0, 300)
    }
    if (x.done || x.note) out[k] = x
  }
  return out
}

type StepLike = { key: string; status: string }
/**
 * The Guesty step may not go to done by hand until the three are ticked. Only the change itself is stopped: a record
 * whose Guesty step was already done stays done. Returns the message to show, or '' when the change may go.
 */
export function guestyDoneBlocked(prev: StepLike[], next: StepLike[], internal: OOInternal | null | undefined): string {
  const was = prev.find(s => s.key === 'guesty')?.status, now = next.find(s => s.key === 'guesty')?.status
  if (now !== 'done' || was === 'done' || internalAllDone(internal)) return ''
  const left = OO_INTERNAL_ITEMS.filter(i => !internalItem(internal, i.key).done).map(i => i.label)
  return 'Booking system can be marked done once the internal checklist is ticked: ' + left.join(', ') + '.'
}

/**
 * THE TWO-WEEK LIVE RULE AND THIS CHECKLIST (#404): when the rule closes the Guesty step, the items not yet ticked are
 * ticked by 'auto-live' with the rule's own note. Items a person ticked keep their who, when and note. Returns the same
 * object when nothing changes.
 */
export function autoLiveInternal(internal: OOInternal | null | undefined, changed: string[], note: string, nowIso: string): OOInternal | null | undefined {
  if (!changed.includes('guesty') || internalAllDone(internal)) return internal
  const out: OOInternal = { ...(internal || {}) }
  for (const k of OO_INTERNAL_KEYS) { const x = internalItem(internal, k); if (!x.done) out[k] = { done: true, by: 'auto-live', at: nowIso, note: x.note ? x.note + ' · ' + note : note } }
  return out
}

// ── WHAT GUESTY SHOWS ──
export type GOwner = { id: string; name: string; email: string; listingIds: string[]; active: boolean; loggedIn: boolean }
export type GListingFin = { id: string; name: string; businessModel: string; ownerIds: string[] }
export type GuestyHint = { ok: boolean | null; text: string; warn?: string }
export type GuestyShows = Record<OOInternalKey, GuestyHint> & { owner?: { id: string; name: string } | null }

/** The Guesty listing ids on a record: the link's, then each unit's own. */
export function recordListingIds(r: { attach?: { listingId?: string } | null; home?: { listingId?: string } | null; more?: { listingId?: string }[] }): string[] {
  const ids = [r.attach?.listingId, r.home?.listingId, ...(r.more || []).map(h => h?.listingId)].map(x => String(x || '').trim()).filter(x => /^[A-Za-z0-9]{6,40}$/.test(x))
  return Array.from(new Set(ids))
}
/** Every email Guesty might know this owner by: the owner, co-owners, each LLC's Guesty email. Lower case. */
export function recordOwnerEmails(r: { custom?: { ownerEmail?: string } | null; owners?: { email?: string }[]; entities?: { guestyEmail?: string }[] }): string[] {
  return Array.from(new Set([r.custom?.ownerEmail, ...(r.owners || []).map(o => o?.email), ...(r.entities || []).map(e => e?.guestyEmail)].map(e => String(e || '').trim().toLowerCase()).filter(e => e.includes('@'))))
}
/** "Standard 15%" → 15; "0% Commission-master leases" → 0; no percent → null. */
export function modelPct(name: string): number | null {
  const m = String(name || '').match(/(\d+(?:\.\d+)?)\s*%/)
  return m ? Number(m[1]) : null
}

/**
 * Each item's hint from the synced Guesty data. ok: true = Guesty shows it done, false = Guesty shows it is not,
 * null = nothing to check against yet (no listing attached, nothing synced).
 */
export function guestyShows(r: Parameters<typeof recordListingIds>[0] & Parameters<typeof recordOwnerEmails>[0] & { custom?: { ownerName?: string; ownerEmail?: string } | null; deal?: { fee?: number | null } | null }, owners: GOwner[], listings: GListingFin[]): GuestyShows {
  const ids = recordListingIds(r), emails = recordOwnerEmails(r)
  const name = String(r.custom?.ownerName || '').trim().toLowerCase()
  const byEmail = owners.filter(o => emails.includes(String(o.email || '').toLowerCase()))
  const byName = byEmail.length ? [] : owners.filter(o => name && String(o.name || '').trim().toLowerCase() === name)
  const found = byEmail.length ? byEmail : byName
  const mine = new Set(found.map(o => o.id))
  const ls = ids.map(id => listings.find(l => l.id === id)).filter(Boolean) as GListingFin[]

  // the owner portal: the owner exists in Guesty under this email, and is active
  const how = byEmail.length ? '' : ' (matched by name, not email)'
  const portal: GuestyHint = !found.length
    ? { ok: false, text: emails.length ? 'No Guesty owner with ' + emails.join(', ') : 'No owner email on this link to look for' }
    : found.some(o => o.active)
      ? { ok: true, text: 'Owner in Guesty' + how + (found.some(o => o.loggedIn) ? ', has signed in to the owner portal' : ', not signed in to the owner portal yet') }
      : { ok: false, text: 'Owner in Guesty' + how + ' but not active (portal not set up)' }

  // listings assigned: every attached listing carries one of this owner's ids
  let assigned: GuestyHint
  if (!ids.length) assigned = { ok: null, text: 'No Guesty listing attached to this link yet' }
  else if (!found.length) {
    const other = ls.filter(l => l.ownerIds.length).length
    assigned = { ok: false, text: other ? `${other} of ${ids.length} listing${ids.length === 1 ? ' has' : 's have'} an owner in Guesty, not one with this owner’s email` : 'No owner on ' + (ids.length === 1 ? 'the listing' : 'any of the ' + ids.length + ' listings') + ' in Guesty' }
  } else {
    const ownerListing = new Set(found.flatMap(o => o.listingIds))
    const n = ids.filter(id => ownerListing.has(id) || (listings.find(l => l.id === id)?.ownerIds || []).some(o => mine.has(o))).length
    assigned = { ok: n === ids.length, text: `${n} of ${ids.length} listing${ids.length === 1 ? '' : 's'} assigned to this owner in Guesty` }
  }

  // business model: set on every attached listing; compared with the fee sales signed
  let biz: GuestyHint
  if (!ids.length) biz = { ok: null, text: 'No Guesty listing attached to this link yet' }
  else if (!ls.length) biz = { ok: null, text: 'Listing not synced from Guesty yet' }
  else {
    const set = ls.filter(l => l.businessModel)
    const models = Array.from(new Set(set.map(l => l.businessModel)))
    biz = { ok: set.length === ids.length, text: set.length ? models.join(', ') + (set.length < ids.length ? ` (on ${set.length} of ${ids.length} listings)` : '') : 'No business model on ' + (ids.length === 1 ? 'the listing' : 'the listings') }
    const fee = r.deal?.fee
    const off = typeof fee === 'number' ? models.filter(m => { const p = modelPct(m); return p != null && p !== fee }) : []
    if (off.length) biz.warn = `The deal says ${fee}%, Guesty says ${off.join(', ')}`
  }
  return { bizModel: biz, guestyPortal: portal, listingsAssigned: assigned, owner: found[0] ? { id: found[0].id, name: found[0].name } : null }
}
