// THE LAUNCH CHECKLIST (Bernadette via Jon, 2026-12-30): seven things every home in onboarding needs before guests come,
// shown on the onboarding to-dos page. Pure rules, no reads or writes (lib/onboarding-launch-server.ts reads and keeps rows).
// Jon, 2026-12-30: "be smart about it … see if it's been added to the listing/FAQ in Guesty … a scan at least once a day".
// So an item ticks itself only from a real source, and an empty field or placeholder text never counts:
//   Guest portal sent       the home's own Lighthouse guidebook is live and its /g/ link is in the Guesty listing
//   Check-in instructions   Guesty's check-in instructions, or its "Entry Instructions" custom field (a check-in method
//                           alone, like "door code", is not instructions)
//   Parking / Trash         Guesty's parking instructions / trash field (what the unit FAQ is built from)
//   Listed to OTA           listed on Airbnb, Booking.com or Vrbo, and none of the three failed
//   Automations, Building house rules   ticked by a person: Guesty's automations can't be read through our connection,
//                           and Guesty's house rules are the listing's own, not the building's.
// Internal only: nothing here reaches an owner's report or portal (lib/onboarding-progress takes no to-dos).

export type LaunchKey = 'guest_portal' | 'automations' | 'checkin' | 'parking' | 'trash' | 'house_rules' | 'ota'
export const LAUNCH_ITEMS: { key: LaunchKey; title: string; auto: boolean }[] = [
  { key: 'guest_portal', title: 'Guest portal sent', auto: true },
  { key: 'automations', title: 'Automations', auto: false },
  { key: 'checkin', title: 'Check-in instructions', auto: true },
  { key: 'parking', title: 'Parking', auto: true },
  { key: 'trash', title: 'Trash', auto: true },
  { key: 'house_rules', title: 'Building house rules', auto: false },
  { key: 'ota', title: 'Listed to OTA', auto: true },
]
export const LAUNCH_ORDER: Record<string, number> = Object.fromEntries(LAUNCH_ITEMS.map((x, i) => [x.key, i]))
/** Who ticked a row that the scan found done; only these are ever un-ticked again by the scan. */
export const LAUNCH_AUTO_BY = 'Lighthouse (from Guesty)'

/** What the scan read for one listing (the server fills it). */
export type LaunchListing = {
  id: string
  checkInNotes?: string | null   // Guesty check-in instructions, as words
  entry?: string | null          // Guesty "Entry Instructions" custom field
  parking?: string | null
  trash?: unknown
  integrations?: any[] | null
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

const OTAS: [string, string][] = [['airbnb2', 'Airbnb'], ['bookingCom', 'Booking.com'], ['homeaway2', 'Vrbo']]

function one(key: LaunchKey, l: LaunchListing): { done: boolean; detail: string } {
  if (key === 'checkin') {
    if (realText(l.checkInNotes, 20)) return { done: true, detail: 'In Guesty check-in instructions' }
    if (realText(l.entry, 20)) return { done: true, detail: 'In Guesty entry instructions' }
    return { done: false, detail: 'Not in Guesty yet' }
  }
  if (key === 'parking') return realText(l.parking, 10) ? { done: true, detail: 'In Guesty parking instructions' } : { done: false, detail: 'Not in Guesty yet' }
  if (key === 'trash') return realText(l.trash, 5) ? { done: true, detail: 'In Guesty trash details' } : { done: false, detail: 'Not in Guesty yet' }
  if (key === 'guest_portal') {
    const p = l.portal
    if (p?.state === 'live') return { done: true, detail: 'Guidebook live and linked in Guesty' }
    if (p?.state === 'other') return { done: false, detail: 'Guesty links to a guidebook made for another listing' + (p.name ? ' (' + p.name + ')' : '') }
    if (p?.state === 'draft') return { done: false, detail: 'Guesty links to a guidebook that is still a draft' }
    if (p?.state === 'missing') return { done: false, detail: 'Guesty links to a guidebook that no longer exists' }
    return { done: false, detail: l.portalUnlinked ? 'Guidebook live, link not in Guesty yet' : 'No live guidebook yet' }
  }
  // ota
  const ints = Array.isArray(l.integrations) ? l.integrations : []
  const live: string[] = [], not: string[] = []
  let failed = false
  for (const [p, name] of OTAS) {
    const i = ints.find(x => x && x.platform === p)
    const st = String(i?.[p]?.status || '').toUpperCase()
    if (st === 'COMPLETED') live.push(name); else not.push(name + (i ? (st === 'FAILED' ? ' failed' : ' in progress') : ' not connected'))
    if (st === 'FAILED') failed = true
  }
  return { done: live.length > 0 && !failed, detail: [live.length ? live.join(', ') + ' listed' : '', not.join(', ')].filter(Boolean).join(' · ') }
}

/** What the scan shows for an item across the home's listings, or null when it can't tell (a hand item, no listing). */
export function detectLaunch(key: LaunchKey, listings: LaunchListing[]): { done: boolean; detail: string } | null {
  const item = LAUNCH_ITEMS.find(x => x.key === key)
  if (!item || !item.auto || !listings.length) return null
  const each = listings.map(l => one(key, l))
  if (listings.length === 1) return each[0]
  const n = each.filter(e => e.done).length
  return { done: n === each.length, detail: n === each.length ? 'Done for all ' + listings.length + ' units' : 'Done for ' + n + ' of ' + listings.length + ' units' }
}
