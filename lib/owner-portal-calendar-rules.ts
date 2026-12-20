// THE OWNER'S MULTI-CALENDAR, THE RULES (Jon, 2026-12-20: "set up a multi calendar view for listings and make sure each
// of those onboarding portals are linked to particular units"; "Don't make the multi calendar active, but you can build
// it. Don't give them access to view it, only me for now."). Pure helpers, no I/O, so the API and the tests share them.
//
// WHAT AN OWNER MAY SEE, AND NOTHING ELSE: for each of their own units, which nights are booked (with the channel and
// the length of the stay), which are their own owner stays, which are held for maintenance or otherwise blocked, and
// which are open. Never a guest's name, email, phone, notes or money, never a block's free note (the team writes
// internal things there), and never another owner's unit.

export type PortalUnit = { label: string; listingId: string }
export type NightKind = 'booked' | 'owner' | 'maintenance' | 'blocked' | 'open'
export type OwnerStay = { listingId: string; checkIn: string; checkOut: string; nights: number; channel: string }
export type OwnerBlock = { listingId: string; date: string; kind: 'owner' | 'maintenance' | 'blocked' }
export type CalNight = { date: string; kind: NightKind; arrive?: boolean; depart?: boolean; channel?: string }
export type UnitRow = { label: string; listingId: string; nights: CalNight[]; booked: number; owner: number; held: number; open: number }

type HomeLike = { unit?: string; listingId?: string } | null | undefined
type RecLike = { attach?: { property?: string; listingId?: string; unitLabel?: string }; home?: HomeLike; more?: HomeLike[] | null }

const LISTING = /^[A-Za-z0-9]{6,40}$/
const clean = (v: unknown) => (typeof v === 'string' && LISTING.test(v.trim()) ? v.trim() : '')

/** Every unit on a portal and the Guesty listing it is linked to ('' when it has none). The first unit falls back to
 *  the link's main listing (lib/owner-onboard-listings unitListing). A link with no home saved yet is one unit. */
export function portalUnits(r: RecLike): PortalUnit[] {
  const homes: HomeLike[] = [r.home || null, ...(r.more || [])]
  const out: PortalUnit[] = []
  const seen = new Set<string>()
  homes.forEach((h, i) => {
    if (i > 0 && !h) return
    const id = clean(h?.listingId) || (i === 0 ? clean(r.attach?.listingId) : '')
    if (id && seen.has(id)) return
    if (id) seen.add(id)
    // "6 units (2023/1 to 2023/6)" names the link, not a unit
    const many = (s: string) => /^\d+\s+units?\b/i.test(s)
    const own = String(h?.unit || '').trim(), main = i === 0 ? String(r.attach?.unitLabel || '').trim() : ''
    const label = (own && !many(own) ? own : main && !many(main) ? main : '') || 'Unit ' + (i + 1)
    out.push({ label, listingId: id })
  })
  return out
}

/** The channel as an owner would say it ("airbnb2" → "Airbnb"). Unknown sources read "Direct". */
export function channelName(source: unknown): string {
  const s = String(source || '').toLowerCase()
  if (/airbnb/.test(s)) return 'Airbnb'
  if (/vrbo|homeaway/.test(s)) return 'Vrbo'
  if (/booking/.test(s)) return 'Booking.com'
  if (/expedia|hotels\.com/.test(s)) return 'Expedia'
  if (/owner/.test(s)) return 'Owner'
  return 'Direct'
}

/** What a Guesty block means to an owner, from its reason and flags. Reservation and booking-window days are not blocks. */
export function blockKind(reasons: (string | null | undefined)[], flags: string[]): OwnerBlock['kind'] | null {
  const f = flags.map(x => x.toLowerCase())
  if (f.some(k => ['r', 'reserved', 'reservation', 'booked', 'b'].includes(k))) return null
  const meaningful = f.filter(k => !['bw', 'bookingwindow', 'a', 'advancenotice', 'an', 'lm', 'lead'].includes(k))
  const text = reasons.filter(Boolean).join(' ').toLowerCase()
  if (!text && f.length && !meaningful.length) return null
  if (/owner/.test(text) || f.includes('o')) return 'owner'
  if (/maint|repair|clean|inspect|pm\b/.test(text)) return 'maintenance'   // Guesty's 'm' flag means a manual block, not maintenance
  return 'blocked'
}

const ymd = (d: Date) => d.toISOString().slice(0, 10)
/** The day after 'day' (YYYY-MM-DD), in plain calendar terms. */
export const nextDay = (day: string) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return ymd(d) }
export function daysFrom(start: string, n: number): string[] { const out: string[] = []; let d = start; for (let i = 0; i < n; i++) { out.push(d); d = nextDay(d) } return out }

/** One row per unit, one cell per night. A guest stay wins over a block on the same night (Guesty marks both). */
export function buildRows(units: PortalUnit[], stays: OwnerStay[], blocks: OwnerBlock[], start: string, n: number): UnitRow[] {
  const days = daysFrom(start, n)
  return units.map(u => {
    const mine = u.listingId ? stays.filter(s => s.listingId === u.listingId) : []
    const held = new Map<string, OwnerBlock['kind']>()
    if (u.listingId) for (const b of blocks) if (b.listingId === u.listingId) held.set(b.date, b.kind)
    const nights: CalNight[] = days.map(date => {
      const stay = mine.find(s => s.checkIn <= date && date < s.checkOut)
      const arrive = mine.some(s => s.checkIn === date), depart = mine.some(s => s.checkOut === date)
      const base: CalNight = stay ? { date, kind: stay.channel === 'Owner' ? 'owner' : 'booked', channel: stay.channel } : { date, kind: held.get(date) || 'open' }
      if (arrive) base.arrive = true
      if (depart) base.depart = true
      return base
    })
    const count = (k: NightKind) => nights.filter(x => x.kind === k).length
    return { label: u.label, listingId: u.listingId, nights, booked: count('booked'), owner: count('owner'), held: count('maintenance') + count('blocked'), open: count('open') }
  })
}

// ── THE OWNER'S OVERVIEW (Jon, 2026-12-20: "keep that portal active … a more complete place for owners"; "Don't put the
// Owner statements at all"). After go-live the portal opens on an overview: the work coming up at their units and who to
// call; the calendar only once it is switched on for owners. No statements, payouts or money of any kind.

/** The unit is live: the Live step is done, or the team marked the onboarding complete. */
export const isLiveOwner = (r: { steps?: { key: string; status: string }[]; completedAt?: string }) =>
  !!r.completedAt || (r.steps || []).some(s => s.key === 'live' && s.status === 'done')

/** What a Breezeway job is called on an owner's page. Task names are the team's own words (guest complaints, Spanish
 *  notes, "12 days late"), so they never reach the owner: only one of these plain labels does. Housekeeping turnovers
 *  and the arrival inspection before each guest are routine and left out (null). */
export function workLabel(department: unknown, name: unknown): string | null {
  const d = String(department || '').toLowerCase(), n = String(name || '').toLowerCase()
  if (d === 'housekeeping') return /deep/.test(n) ? 'Deep clean' : null
  if (/llegada|arrival|pre-arrival|check-?in/.test(n)) return null
  if (/deep clean/.test(n)) return 'Deep clean'
  if (/pest|fumig/.test(n)) return 'Pest control'
  if (/\ba\/?c\b|hvac|coil|air filter|ac filter/.test(n)) return 'A/C service'
  if (/batter/.test(n)) return 'Lock and smoke detector batteries'
  if (/\bpm\b|preventive|preventative/.test(n)) return 'Preventive maintenance'
  if (d === 'inspection') return 'Unit inspection'
  if (d === 'maintenance') return 'Maintenance visit'
  return null
}

/** Only jobs still to happen show as upcoming. */
export const isOpenJob = (status: unknown) => /^(created|scheduled|assigned|in_progress|started|paused)$/i.test(String(status || ''))
