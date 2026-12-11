// OWNER CONTACTS (Jon, 2026-12-10: "have a owner contact page with all owner details, please pull
// from guesty, like vendor"). The rules that turn a guesty_owners row into one contact card, and the
// search the page uses. No imports, so plain node can test it (lib/__tests__/owner-contacts.test.mjs).
//
// Everything here is read from our mirror of Guesty's /owners (lib/guesty-owner-sync syncOwners,
// twice a day, or the page's "Pull from Guesty"). Nothing is typed in by hand: to change a phone or
// an email, change it in Guesty and pull.

export type OwnerRow = {
  id: string; full_name?: string | null; email?: string | null; phone?: string | null
  listing_ids?: string[] | null; synced_at?: string | null; raw?: any
}
export type ListingLite = { id: string; nickname?: string | null; title?: string | null; building?: string | null; address_city?: string | null }
export type OwnerUnit = { id: string; name: string; building: string; city: string }
export type OwnerContact = {
  id: string
  name: string
  /** The company on the owner's Guesty record, when it is not just the name again. */
  company: string
  email: string
  phone: string
  /** Mailing address, one line. */
  address: string
  units: OwnerUnit[]
  /** Distinct buildings, most units first. */
  buildings: string[]
  active: boolean
  /** Has the owner ever signed in to the Guesty owner portal. */
  portalSeen: boolean
  lastLogin: string
  since: string
  notes: string
  /** What the record lacks, in plain words: 'phone', 'email', 'units'. */
  missing: string[]
}

const str = (v: any) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim())
const day = (v: any) => { const s = str(v); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '' }

/** A Guesty address object, or a plain string, as one line. */
export function addressLine(a: any): string {
  if (!a) return ''
  if (typeof a === 'string') return a.trim()
  if (typeof a !== 'object') return ''
  const full = str(a.full || a.formatted)
  if (full) return full
  const cityLine = [str(a.city), [str(a.state), str(a.zipcode || a.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return [str(a.street), cityLine, str(a.country)].filter(Boolean).join(', ')
}

/** One contact card from one mirror row. `withNotes: false` leaves Guesty's free-text notes out. */
export function ownerContact(row: OwnerRow, listings: Record<string, ListingLite>, withNotes = true): OwnerContact {
  const raw = row.raw && typeof row.raw === 'object' ? row.raw : {}
  const biz = raw.businessInformation && typeof raw.businessInformation === 'object' ? raw.businessInformation : {}
  const name = str(row.full_name) || str(raw.fullName) || [str(raw.firstName), str(raw.lastName)].filter(Boolean).join(' ') || str(biz.businessName) || 'Owner with no name'
  const company = str(biz.businessName)
  const seen: Record<string, boolean> = {}
  const units: OwnerUnit[] = []
  for (const id of row.listing_ids || []) {
    if (!id || seen[id]) continue
    seen[id] = true
    const l = listings[id]
    // A listing Guesty still names on the owner but that is gone from our mirror is not shown as a unit.
    if (!l) continue
    units.push({ id, name: str(l.nickname) || str(l.title) || 'Unit', building: str(l.building), city: str(l.address_city) })
  }
  units.sort((a, b) => a.building.localeCompare(b.building) || a.name.localeCompare(b.name, undefined, { numeric: true }))
  const count: Record<string, number> = {}
  for (const u of units) if (u.building) count[u.building] = (count[u.building] || 0) + 1
  const buildings = Object.keys(count).sort((a, b) => count[b] - count[a] || a.localeCompare(b))
  const email = str(row.email) || str(raw.email)
  const phone = str(row.phone) || str(raw.phone)
  const missing: string[] = []
  if (!phone) missing.push('phone')
  if (!email) missing.push('email')
  if (!units.length) missing.push('units')
  return {
    id: String(row.id), name, company: company && company.toLowerCase() !== name.toLowerCase() ? company : '',
    email, phone, address: addressLine(raw.personalAddress) || addressLine(biz.address),
    units, buildings, active: raw.active !== false, portalSeen: raw.hasLoggedInAtLeastOnce === true,
    lastLogin: day(raw.lastLoggedInAt), since: day(raw.createdAt), notes: withNotes ? str(raw.notes) : '', missing,
  }
}

/** Owners with units first, by name; the ones with no unit at the bottom. */
export function sortOwners(list: OwnerContact[]): OwnerContact[] {
  return list.slice().sort((a, b) => Number(!a.units.length) - Number(!b.units.length) || a.name.localeCompare(b.name))
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Every word must be somewhere on the card: name, company, email, phone digits, a unit, a building, a city. */
export function findOwners(list: OwnerContact[], text: string): OwnerContact[] {
  const words = norm(text || '').split(/\s+/).filter(Boolean)
  if (!words.length) return list
  return list.filter(o => {
    const digits = o.phone.replace(/\D/g, '')
    const hay = norm([o.name, o.company, o.email, o.phone, o.address, o.buildings.join(' '), o.units.map(u => u.name + ' ' + u.city).join(' ')].join(' '))
    return words.every(w => {
      const d = w.replace(/\D/g, '')
      return hay.indexOf(w) >= 0 || (d.length >= 4 && d.length === w.replace(/[\s().+-]/g, '').length && digits.indexOf(d) >= 0)
    })
  })
}
