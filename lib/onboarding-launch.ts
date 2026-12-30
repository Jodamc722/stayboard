// THE LAUNCH CHECKLIST (Bernadette via Jon, 2026-12-30): seven things every home in onboarding needs before guests come,
// shown on the onboarding to-dos page. Pure rules, no reads or writes (lib/onboarding-launch-server.ts keeps the rows).
// Four can be read from the Guesty listing (and the unit FAQ). "Guest portal sent", "Automations" and "Building house rules"
// are ticked by a person: Guesty's house rules are the listing's own, not the building's. Internal only:
// nothing here reaches an owner's report or portal (lib/onboarding-progress takes no to-dos).

export type LaunchKey = 'guest_portal' | 'automations' | 'checkin' | 'parking' | 'trash' | 'house_rules' | 'ota'
export const LAUNCH_ITEMS: { key: LaunchKey; title: string; auto: boolean }[] = [
  { key: 'guest_portal', title: 'Guest portal sent', auto: false },
  { key: 'automations', title: 'Automations', auto: false },
  { key: 'checkin', title: 'Check-in instructions', auto: true },
  { key: 'parking', title: 'Parking', auto: true },
  { key: 'trash', title: 'Trash', auto: true },
  { key: 'house_rules', title: 'Building house rules', auto: false },
  { key: 'ota', title: 'Listed to OTA', auto: true },
]
export const LAUNCH_ORDER: Record<string, number> = Object.fromEntries(LAUNCH_ITEMS.map((x, i) => [x.key, i]))
/** Who ticked a row that Guesty showed as done; only these are ever un-ticked again by the rules. */
export const LAUNCH_AUTO_BY = 'Lighthouse (from Guesty)'

/** The few Guesty fields the checklist reads, per listing. */
export type LaunchListing = { id: string; checkIn?: string | null; parking?: string | null; trash?: unknown; houseRules?: string | null; integrations?: any[] | null }

const OTAS: [string, string][] = [['airbnb2', 'Airbnb'], ['bookingCom', 'Booking.com'], ['homeaway2', 'Vrbo']]
const filled = (v: unknown, min: number) => typeof v === 'string' && v.trim().length >= min

/** One listing: done or not, and a short line for the OTA item. */
function one(key: LaunchKey, l: LaunchListing): { done: boolean; detail: string } {
  if (key === 'checkin') return { done: filled(l.checkIn, 20), detail: '' }
  if (key === 'parking') return { done: filled(l.parking, 10), detail: '' }
  if (key === 'trash') return { done: filled(l.trash, 5), detail: '' }
  if (key === 'house_rules') return { done: filled(l.houseRules, 20), detail: '' }
  const ints = Array.isArray(l.integrations) ? l.integrations : []
  const live: string[] = [], not: string[] = []
  let failed = false
  for (const [p, name] of OTAS) {
    const i = ints.find(x => x && x.platform === p)
    const st = String(i?.[p]?.status || '').toUpperCase()
    if (st === 'COMPLETED') live.push(name); else not.push(name + (i ? (st === 'FAILED' ? ' failed' : ' in progress') : ' not connected'))
    if (st === 'FAILED') failed = true
  }
  // listed on at least one of the three, and none of them failed (a site left unconnected can be on purpose)
  return { done: live.length > 0 && !failed, detail: [live.length ? live.join(', ') + ' listed' : '', not.join(', ')].filter(Boolean).join(' · ') }
}

/** What Guesty shows for an item across the home's listings, or null when it can't tell (a manual item, no listing). */
export function detectLaunch(key: LaunchKey, listings: LaunchListing[]): { done: boolean; detail: string } | null {
  const item = LAUNCH_ITEMS.find(x => x.key === key)
  if (!item || !item.auto || !listings.length) return null
  const each = listings.map(l => one(key, l))
  const n = each.filter(e => e.done).length
  const done = n === each.length
  const multi = listings.length > 1
  if (key === 'ota') return { done, detail: multi ? (done ? 'Listed on all ' + listings.length + ' units' : 'Listed on ' + n + ' of ' + listings.length + ' units') : each[0].detail }
  return { done, detail: done ? '' : multi ? 'In Guesty for ' + n + ' of ' + listings.length + ' units' : 'Not in Guesty yet' }
}
