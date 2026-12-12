// A LISTING DRAFT FOR EVERY ONBOARDING UNIT (Jon, 2026-12-11: "We should also auto draft a listing for each unit,
// bunkhouse unit one and bunkhouse unit two would be an example"). Each unit an owner describes in onboarding gets
// a draft on the New unit intake board (unit_intake), filled from what the owner told us. Nothing goes to Guesty:
// the team finishes the draft (rate, fees, copy) and pushes it the usual way. When it is pushed, the new listing is
// linked back to the onboarding unit (which also hands its FAQ page over). Pure: no imports with effects.

export type OIHome = { address?: string; unit?: string; bedrooms?: number; bathrooms?: number; guests?: number; sqft?: number; beds?: Record<string, number>; parking?: string; access?: string; wifiName?: string; wifiPass?: string; listingId?: string }
export type OIRecord = { code: string; archived?: boolean; attach?: { property?: string; listingId?: string } | null; custom?: { ownerName?: string } | null; home?: OIHome | null; more?: OIHome[] | null }
export type OIDraft = { unitIndex: number; nickname: string; building: string; data: Record<string, any> }

const str = (v: unknown) => (v == null ? '' : String(v)).trim()
const pos = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)

/** The short name the team uses: what is in brackets ("101 SE 23rd Street (Bunkhouse)" → "Bunkhouse"), else the
 *  property name without a leading street number ("Seville House"), else the street. */
export function shortName(property: string, address: string): string {
  const p = str(property)
  const br = p.match(/\(([^)]+)\)/)
  if (br && str(br[1])) return str(br[1])
  if (p && !/^\d/.test(p)) return p
  return p || str(address).split(',')[0] || 'New home'
}

/** "101 Southeast 23rd Street, Fort Lauderdale, FL 33316" → street, city, state, zip. */
export function splitAddress(a: string): { street: string; city: string; state: string; zip: string } {
  const parts = str(a).split(',').map(s => s.trim()).filter(Boolean).filter(s => !/^(usa|us|united states( of america)?)$/i.test(s))
  const street = parts[0] || ''
  const city = parts.length >= 3 ? parts[1] : ''
  const last = parts[parts.length - 1] || ''
  const m = last.match(/^([A-Za-z .]+?)\s+(\d{5})(?:-\d{4})?$/)
  const state = m ? m[1].trim() : parts.length >= 3 ? last : ''
  const zip = m ? m[2] : ''
  return { street, city, state: /^florida$/i.test(state) ? 'FL' : state, zip }
}

/** Fort Lauderdale and the rest of Broward vs Miami-Dade, from the city; blank when unsure (the team picks). */
export function marketOf(city: string): string {
  const c = str(city).toLowerCase()
  if (/fort lauderdale|ft\.? lauderdale|pompano|hollywood|dania|hallandale|deerfield|lauderdale|plantation|davie|wilton manors|oakland park|coral springs|sunrise/.test(c)) return 'Broward'
  if (/miami|coral gables|doral|aventura|homestead|hialeah|key biscayne|bal harbour|surfside|sunny isles/.test(c)) return 'Miami'
  if (/lake worth|boynton|delray|boca|west palm|palm beach|jupiter|lantana/.test(c)) return 'North'
  return ''
}

/** One draft per unit with no Guesty listing yet. `have` = unit indexes that already have a draft (never redone). */
export function intakeDrafts(r: OIRecord, have: Set<number>): OIDraft[] {
  if (!r || r.archived || !r.home) return []
  const homes = [r.home, ...(r.more || [])]
  const many = homes.length > 1
  const name = shortName(str(r.attach?.property), str(r.home.address))
  const out: OIDraft[] = []
  homes.forEach((h, i) => {
    if (!h || have.has(i)) return
    if (str(h.listingId) || (i === 0 && str(r.attach?.listingId))) return
    const unitNo = str(h.unit).replace(/^unit\s*/i, '') || (many ? String(i + 1) : '')
    const nickname = unitNo ? name + ' Unit ' + unitNo : name
    const a = splitAddress(str(h.address))
    const beds = h.beds && typeof h.beds === 'object' ? Object.values(h.beds).reduce((s, n) => s + (Number(n) || 0), 0) : 0
    const data: Record<string, any> = {
      nickname, building: name, unitNumber: unitNo, ...a, country: 'United States', currency: 'USD',
      bedrooms: typeof h.bedrooms === 'number' && h.bedrooms >= 0 ? h.bedrooms : undefined,
      bathrooms: pos(h.bathrooms), beds: beds || undefined, occupancy: pos(h.guests), sqft: pos(h.sqft),
      wifiName: str(h.wifiName) || undefined, wifiPass: str(h.wifiPass) || undefined,
      parking: str(h.parking) || undefined, buildingAccess: str(h.access) || undefined,
      market: marketOf(a.city) || undefined, owner: str(r.custom?.ownerName) || undefined,
      notes: 'Drafted from the owner onboarding (' + (str(r.attach?.property) || name) + (many ? ', unit ' + (i + 1) + ' of ' + homes.length : '') + ').',
      onboarding: { code: r.code, unit: i },
    }
    for (const k of Object.keys(data)) if (data[k] === undefined || data[k] === '') delete data[k]
    out.push({ unitIndex: i, nickname, building: name, data })
  })
  return out
}
