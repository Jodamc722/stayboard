// THE GUESTY OWNER, MADE WHEN THE LISTING IS (Jon, 2026-12-09: "when listing is created can you then create
// the guesty owner portal"). Pure rules: which new listing belongs to which owner onboarding, and who the
// Guesty owner is (the owner, or the LLC with its own Guesty email). The work is lib/owner-portal-auto.ts.
//
// A listing is matched only when it is safe to:
//  - it is new (created in the last LOOKBACK_DAYS) and no Guesty owner holds it yet;
//  - its street matches an open onboarding's home address;
//  - when that home names a unit, the listing's name carries the same unit number ("Arya 1615 - Studio",
//    "2023/1 - 2BR" carries 2023 and 1);
//  - when the home names no unit (a house, or a building that is all theirs), no other Guesty owner
//    already holds a listing on that street, so a condo tower is never handed to the wrong owner;
//  - exactly one onboarding fits. Two that fit is a question for a person, not a guess.
// Nothing is sent to the owner: the portal invite stays Jon's call.
import { streetKey } from './onboard-mail-rules'

export const PORTAL_AUTO_KEY = 'owner_portal_auto'
export const LOOKBACK_DAYS = 45

export type PAListing = { id: string; name: string; address: string; createdAt: string; ownerEmail: string | null }
export type PAEntity = { id: string; name: string; guestyEmail: string }
export type PAHome = { address: string; unit: string; entity?: string; /** the Guesty listing the team attached to this home on the onboarding record */ listingId?: string }
export type PARecord = { code: string; archived?: boolean; ownerName: string; ownerEmail: string; ownerPhone: string; property: string; homes: PAHome[]; entities: PAEntity[] }
export type PAOwner = { email: string; firstName: string; lastName: string; fullName: string; phone: string; businessName: string }
export type PAMatch = { listingId: string; code: string; owner: PAOwner }
export type PASkip = { listingId: string; why: string }
export type PAState = { done: Record<string, { ownerId: string; code: string; at: string }>; skipped: Record<string, string>; lastRun: string | null; lastError: string | null }

const str = (v: unknown) => (v == null ? '' : String(v)).trim()
/** The street only: the part before the first comma, so a city or state never reads as a street word, and with the
 *  unit taken off ("485 Brickell Ave Apt 2510", "3101 Bayshore Dr #1406"), so it matches the record's bare address. */
export const streetOf = (address: string) => streetKey(str(address).split(',')[0].replace(/\s*(#|\b(apt|apartment|unit|suite|ste)\b).*$/i, ''))

export function cleanPAState(v: unknown): PAState {
  const o: any = v && typeof v === 'object' ? v : {}
  const done: PAState['done'] = {}
  if (o.done && typeof o.done === 'object') for (const [k, x] of Object.entries<any>(o.done)) if (x && typeof x === 'object' && x.ownerId) done[k] = { ownerId: str(x.ownerId), code: str(x.code), at: str(x.at) }
  const skipped: Record<string, string> = {}
  if (o.skipped && typeof o.skipped === 'object') for (const [k, x] of Object.entries(o.skipped)) skipped[k] = str(x).slice(0, 200)
  return { done, skipped, lastRun: o.lastRun ? str(o.lastRun) : null, lastError: o.lastError ? str(o.lastError) : null }
}

/** The unit numbers a listing's name carries: "Arya 2011/2 - Studio" → 2011, 2, 2011/2. */
export function unitTokens(name: string): string[] {
  const out = new Set<string>()
  for (const m of Array.from(str(name).toLowerCase().matchAll(/\b(\d{1,5})(?:\/(\d{1,3}))?\b/g))) {
    out.add(m[1]); if (m[2]) { out.add(m[2]); out.add(m[1] + '/' + m[2]) }
  }
  return Array.from(out)
}
/** The unit an address carries after #, Apt, Unit or Suite: "3101 Bayshore Dr #1406, ..." → "1406". */
export const unitInAddress = (address: string) => { const m = /(?:#|\b(?:apt|apartment|unit|suite|ste)\b\.?)\s*([a-z0-9-]+)/i.exec(str(address).split(',')[0]); return m ? m[1].toLowerCase() : '' }
const unitKey = (u: string) => str(u).toLowerCase().replace(/^(unit|apt|apartment|suite|ste|#)\s*/, '').replace(/\s+/g, '')

/** Who the Guesty owner is for this home: its LLC (own Guesty email) when there are LLCs, else the owner. */
export function ownerFor(r: PARecord, h: PAHome): PAOwner | null {
  const words = str(r.ownerName).split(/\s+/).filter(Boolean)
  const firstName = words[0] || '', lastName = words.slice(1).join(' ') || words[0] || ''
  const ent = r.entities.find(e => e.id === h.entity) || r.entities[0] || null
  const email = str(ent?.guestyEmail || r.ownerEmail).toLowerCase()
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !firstName) return null
  return { email, firstName, lastName, fullName: str(r.ownerName), phone: str(r.ownerPhone), businessName: str(ent?.name) }
}

export function matchListings(listings: PAListing[], records: PARecord[], ownedStreets: Map<string, Set<string>>, state: PAState, today: Date): { matches: PAMatch[]; skips: PASkip[] } {
  const since = today.getTime() - LOOKBACK_DAYS * 86400000
  const matches: PAMatch[] = [], skips: PASkip[] = []
  const open = records.filter(r => !r.archived && r.homes.length)
  for (const l of listings) {
    if (l.ownerEmail || state.done[l.id]) continue
    const t = Date.parse(l.createdAt)
    if (!Number.isFinite(t) || t < since) continue
    // The team already attached this listing to a home on an onboarding record: that is the owner, whatever the
    // address or unit spelling says (Jon 12-29, "link the units to the owners": Salato 306 had no home address,
    // Amrit's unit reads "H1101"). Two records naming the same listing is a question for a person.
    const linked: { r: PARecord; h: PAHome }[] = []
    for (const r of open) { const h = r.homes.find(x => str(x.listingId) === l.id); if (h) linked.push({ r, h }) }
    const street = streetOf(l.address)
    if (!street && !linked.length) continue
    const tokens = unitTokens(l.name)
    const fits: { r: PARecord; h: PAHome }[] = [...linked]
    for (const r of linked.length ? [] : open) {
      for (const h of r.homes) {
        if (streetOf(h.address || '') !== street) continue
        // A unit written only in the record's address ("3101 Bayshore Dr #1406") still has to match (Vic, PR 656).
        const u = unitKey(h.unit) || unitInAddress(h.address || '')
        if (u) { if (tokens.includes(u)) { fits.push({ r, h }); break } continue }
        const owners = ownedStreets.get(street)
        const mine = ownerFor(r, h)?.email
        if (owners && Array.from(owners).some(e => e !== mine)) continue
        fits.push({ r, h }); break
      }
    }
    const codes = Array.from(new Set(fits.map(f => f.r.code)))
    if (!codes.length) continue
    if (codes.length > 1) { skips.push({ listingId: l.id, why: 'more than one onboarding fits: ' + codes.join(', ') }); continue }
    const owner = ownerFor(fits[0].r, fits[0].h)
    if (!owner) { skips.push({ listingId: l.id, why: 'onboarding ' + codes[0] + ' has no owner name or email' }); continue }
    matches.push({ listingId: l.id, code: codes[0], owner })
  }
  return { matches, skips }
}
