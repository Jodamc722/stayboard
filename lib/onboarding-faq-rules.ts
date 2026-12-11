// THE FAQ STARTS AT ONBOARDING (Jon, 2026-12-11: "FAQ should be generated when listing or units is created in
// onboarding"). A unit the owner described in onboarding gets its FAQ page right away, built from what the owner
// told us (address, beds, baths, guests, parking, how to get in, Wi-Fi), before any Guesty listing exists. Its id
// is `oo-<code>-<n>`. Once the unit has a Guesty listing (the home's listingId, or attach.listingId for the first
// unit), the listing's own FAQ page takes over and the onboarding page is dropped. Pure: no imports with effects.

export type OBHome = { address?: string; unit?: string; bedrooms?: number; bathrooms?: number; guests?: number; parking?: string; access?: string; wifiName?: string; wifiPass?: string; listingId?: string }
export type OBRecord = { code: string; archived?: boolean; attach?: { property?: string; listingId?: string } | null; home?: OBHome | null; more?: OBHome[] | null }
export type OBUnit = {
  listingId: string; building: string; unit: string; nickname: string
  bedrooms: number | null; bathrooms: number | null; maxGuests: number | null
  address: string; parking: string; checkInSteps: string; wifiName: string; wifiPass: string
}

const str = (v: unknown) => (v == null ? '' : String(v)).trim()
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)
export const OB_PREFIX = 'oo-'
export const isOnboardingId = (id: string) => String(id || '').startsWith(OB_PREFIX)
export const onboardingId = (code: string, i: number) => OB_PREFIX + code + '-' + (i + 1)

/** The units an onboarding still owes the FAQ: every described unit with no Guesty listing yet. */
export function onboardingUnits(r: OBRecord): OBUnit[] {
  if (!r || r.archived || !r.home) return []
  const homes = [r.home, ...(r.more || [])]
  const many = homes.length > 1
  const place = str(r.attach?.property) || str(r.home.address).split(',')[0] || 'New home'
  const out: OBUnit[] = []
  homes.forEach((h, i) => {
    if (!h) return
    const listed = str(h.listingId) || (i === 0 ? str(r.attach?.listingId) : '')
    if (listed) return
    const unit = str(h.unit) ? 'Unit ' + str(h.unit).replace(/^unit\s*/i, '') : many ? 'Unit ' + (i + 1) : ''
    out.push({
      listingId: onboardingId(r.code, i), building: place, unit, nickname: unit ? place + ' · ' + unit : place,
      bedrooms: num(h.bedrooms), bathrooms: num(h.bathrooms), maxGuests: num(h.guests),
      address: str(h.address), parking: str(h.parking), checkInSteps: str(h.access), wifiName: str(h.wifiName), wifiPass: str(h.wifiPass),
    })
  })
  return out
}

/** Units of an onboarding that now have their Guesty listing: the onboarding FAQ page hands over to the listing's
 *  (Jon, 2026-12-11: "we can link it to a Guesty listing once we get it up" — and what the team wrote moves with it). */
export function onboardingLinks(r: OBRecord): { from: string; to: string }[] {
  if (!r || !r.home) return []
  const homes = [r.home, ...(r.more || [])]
  const out: { from: string; to: string }[] = []
  homes.forEach((h, i) => {
    const to = str(h?.listingId) || (i === 0 ? str(r.attach?.listingId) : '')
    if (to) out.push({ from: onboardingId(r.code, i), to })
  })
  return out
}
/** Quirks from both pages, the listing's first, without repeats. */
export function mergeQuirks(listing: unknown, onboarding: unknown): any[] {
  const a = Array.isArray(listing) ? listing : [], b = Array.isArray(onboarding) ? onboarding : []
  const seen = new Set(a.map(q => JSON.stringify(q)))
  return [...a, ...b.filter(q => !seen.has(JSON.stringify(q)))]
}
