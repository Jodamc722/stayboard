// WHAT GUESTY SHOWS OF THE GUEST-FACING STEPS (Bernadette via Jon, 2026-12-30). These began as a launch checklist of their own;
// since the one onboarding page they are steps on it (lib/onboard-board-rules). Pure rules; lib/onboarding-launch-server reads.
// Jon, 2026-12-30: "be smart about it … see if it's been added to the listing/FAQ in Guesty". So a step ticks itself only
// from a real source, and an empty field or placeholder text never counts:
//   Guest guidebook         the home's own Lighthouse guidebook is live and its /g/ link is in the Guesty listing
//   Check-in instructions   Guesty's check-in instructions, or its "Entry Instructions" custom field (a check-in method
//                           alone, like "door code", is not instructions)
//   Parking / Trash         Guesty's parking instructions / trash field (what the unit FAQ is built from)

import type { LaunchKey } from './onboard-board-rules'

/** What the scan read for one listing (the server fills it). */
export type LaunchListing = {
  id: string
  checkInNotes?: string | null   // Guesty check-in instructions, as words
  entry?: string | null          // Guesty "Entry Instructions" custom field
  parking?: string | null
  trash?: unknown
  /** the guidebook the Guesty listing links to (/g/<id>), if any */
  portal?: { state: 'live' | 'draft' | 'other' | 'missing'; name?: string } | null
  /** a live guidebook exists for this listing but Guesty has no link to it */
  portalUnlinked?: boolean
}

// Words a writer leaves when there's nothing yet. Anything like this, or too short to say anything, doesn't count.
const PLACEHOLDER = /^(tbd|tba|n\/?a|none|na|pending|-+|\.+|x+|test|todo|to do|coming soon|to be (added|confirmed|updated)|will (be )?(add|update|send)\w*.*)$|\bTBD\b|\bTBA\b|lorem ipsum|\{\{|\[insert|\binsert (the|your|here)\b/i
export function realText(v: unknown, min: number): boolean {
  if (typeof v !== 'string') return false
  const s = v.replace(/\s+/g, ' ').trim()
  return s.length >= min && !PLACEHOLDER.test(s)
}

/** One step on one listing. */
export function detectLaunch(key: LaunchKey, l: LaunchListing): { done: boolean; detail: string } {
  if (key === 'checkin') {
    if (realText(l.checkInNotes, 20)) return { done: true, detail: 'In Guesty check-in instructions' }
    if (realText(l.entry, 20)) return { done: true, detail: 'In Guesty entry instructions' }
    return { done: false, detail: 'Not in Guesty yet' }
  }
  if (key === 'parking') return realText(l.parking, 10) ? { done: true, detail: 'In Guesty parking instructions' } : { done: false, detail: 'Not in Guesty yet' }
  if (key === 'trash') return realText(l.trash, 5) ? { done: true, detail: 'In Guesty trash details' } : { done: false, detail: 'Not in Guesty yet' }
  const p = l.portal
  if (p?.state === 'live') return { done: true, detail: 'Guidebook live and linked in Guesty' }
  if (p?.state === 'other') return { done: false, detail: 'Guesty links to a guidebook made for another listing' + (p.name ? ' (' + p.name + ')' : '') }
  if (p?.state === 'draft') return { done: false, detail: 'Guesty links to a guidebook that is still a draft' }
  if (p?.state === 'missing') return { done: false, detail: 'Guesty links to a guidebook that no longer exists' }
  return { done: false, detail: l.portalUnlinked ? 'Guidebook live, link not in Guesty yet' : 'No live guidebook yet' }
}
