// OWNER CONTACTS (Jon, 2026-12-11: "have a owner contact page with all owner details please pull from guesty
// like vendor"). One card per Guesty owner, laid out like /vendors, read from the Guesty mirror
// (guesty_owners, refreshed twice a day) with what Lighthouse knows on top from owner onboarding: the LLC,
// the fee and live date, whether the agreement, W-9 and ACH are in, and a link to the onboarding record.
//
// PURE: no database, no server-only imports, so node tests can run it. The loader is
// lib/owner-contacts-data.ts.
//
// WHAT IT NEVER CARRIES: the tax ID or bank numbers, not even their last four. The W-9 and ACH show
// only "received" or "missing". The mailing address is on the card for the people who may open the page,
// and dropped by forAgents() for anything an agent reads.

export type OCOwnerRow = { id: string; full_name: string | null; email: string | null; phone: string | null; listing_ids: string[] | null; synced_at: string | null; raw: any }
export type OCListing = { id: string; nickname: string | null; building: string | null; active: boolean }
export type OCStatement = { owner_id: string; period_month: string | null; period_end: string | null; due_to_owner: number | null; status: string | null }
/** What the loader keeps of one onboarding record (never the payout itself). */
export type OCOnboarding = {
  code: string; archived: boolean
  names: string[]            // first owner, co-owners
  entities: string[]         // LLC names
  emails: string[]           // owners' emails and each LLC's Guesty email, lower case
  listingIds: string[]
  fee: number | null; liveDate: string
  agreement: boolean; w9: boolean | 'na'; ach: boolean | 'na'
  paperworkOnly: boolean
  stage: string
}
export type OCNote = { owner_id: string; note: string; updated_by: string | null; updated_at: string | null }

export type OCAddress = { street: string; city: string; state: string; zipcode: string; country: string }
export type OCUnit = { id: string; name: string; building: string; active: boolean }
export type OCCard = {
  id: string; name: string; firstName: string; lastName: string
  email: string; phone: string
  address: OCAddress | null; addressLine: string
  active: boolean; createdAt: string
  portal: { loggedIn: boolean; lastAt: string }
  units: OCUnit[]
  /** The onboarding records that match this owner (by email or by unit). */
  onboarding: { code: string; stage: string; archived: boolean }[]
  entity: string
  fee: number | null; liveDate: string
  agreement: 'on file' | 'missing' | ''
  w9: 'received' | 'missing' | ''; ach: 'received' | 'missing' | ''
  /** Onboarding knows this owner by a name that shares nothing with Guesty's (a typo in one of them). */
  mismatch: string
  statement: { month: string; status: string; due: number | null } | null
  note: OCNote | null
}
export type OCBoard = {
  owners: OCCard[]
  /** Active listings that no Guesty owner has. */
  noOwner: OCUnit[]
  /** Onboarding records whose owner is not in Guesty yet. */
  notInGuesty: { code: string; name: string; stage: string; units: string[] }[]
  syncedAt: string
}

const s = (v: any) => (v == null ? '' : String(v)).trim()
const low = (v: any) => s(v).toLowerCase()
const uniq = <T,>(xs: T[]) => xs.filter((x, i) => xs.indexOf(x) === i)

export function addressOf(raw: any): OCAddress | null {
  const a = raw && typeof raw === 'object' ? raw.personalAddress : null
  if (!a || typeof a !== 'object') return null
  const out = { street: s(a.street), city: s(a.city), state: s(a.state), zipcode: s(a.zipcode), country: s(a.country) }
  return out.street || out.city || out.state || out.zipcode ? out : null
}
export function addressLine(a: OCAddress | null): string {
  if (!a) return ''
  const cityLine = [a.city, [a.state, a.zipcode].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return [a.street, cityLine, a.country && !/^(us|usa|united states)$/i.test(a.country) ? a.country : ''].filter(Boolean).join(', ')
}

/** Words of a name worth comparing: letters only, three or more, without company words. */
const SKIP = ['llc', 'inc', 'corp', 'corporation', 'company', 'holding', 'holdings', 'group', 'trust', 'the', 'and', 'ltd', 'properties', 'property', 'investments', 'realty', 'mr', 'mrs', 'ms', 'dr']
export function nameWords(n: string): string[] {
  return low(n).replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3 && SKIP.indexOf(w) < 0)
}
/** Guesty's name shares no word with any name onboarding has for the owner (people and LLCs). '' = fine. */
export function nameMismatch(guestyName: string, known: string[]): string {
  const g = nameWords(guestyName)
  const names = known.map(s).filter(Boolean)
  if (!g.length || !names.length) return ''
  const k = names.map(nameWords).reduce((a, b) => a.concat(b), [] as string[])
  if (!k.length) return ''
  if (g.some(w => k.indexOf(w) >= 0)) return ''
  return names[0]
}

const latest = (xs: OCStatement[]) => xs.slice().sort((a, b) => s(b.period_end || b.period_month).localeCompare(s(a.period_end || a.period_month)))[0]

export function buildBoard(input: { owners: OCOwnerRow[]; listings: OCListing[]; onboarding: OCOnboarding[]; statements: OCStatement[]; notes?: OCNote[] }): OCBoard {
  const lmap = new Map<string, OCListing>()
  for (const l of input.listings) lmap.set(l.id, l)
  const unitOf = (id: string): OCUnit => { const l = lmap.get(id); return { id, name: s(l?.nickname) || id, building: s(l?.building), active: !!l?.active } }
  const owned = new Set<string>()
  const matched = new Set<string>()
  const stmts = new Map<string, OCStatement[]>()
  for (const st of input.statements) { const a = stmts.get(st.owner_id) || []; a.push(st); stmts.set(st.owner_id, a) }
  const notes = new Map<string, OCNote>()
  for (const n of input.notes || []) notes.set(n.owner_id, n)

  const owners: OCCard[] = input.owners.map((o): OCCard => {
    const raw = o.raw && typeof o.raw === 'object' ? o.raw : {}
    const ids = (o.listing_ids || []).map(String)
    ids.forEach(id => owned.add(id))
    const email = low(o.email || raw.email)
    // An onboarding record is this owner's when it names the same email, or one of the same units.
    const obs = input.onboarding.filter(r => (email && r.emails.indexOf(email) >= 0) || r.listingIds.some(id => ids.indexOf(id) >= 0))
    obs.forEach(r => matched.add(r.code))
    // The live one first: an archived record only speaks when it is all there is.
    const live = obs.filter(r => !r.archived)
    const use = live.length ? live : obs
    const first = use[0]
    const both = (k: 'w9' | 'ach'): OCCard['w9'] => {
      const vs = use.map(r => r[k]).filter(v => v !== 'na')
      return !vs.length ? '' : vs.every(v => v === true) ? 'received' : 'missing'
    }
    const name = s(o.full_name || raw.fullName) || [s(raw.firstName), s(raw.lastName)].filter(Boolean).join(' ')
    const st = latest(stmts.get(o.id) || [])
    const address = addressOf(raw)
    return {
      id: o.id, name, firstName: s(raw.firstName), lastName: s(raw.lastName),
      email: s(o.email || raw.email), phone: s(o.phone || raw.phone),
      address, addressLine: addressLine(address),
      active: raw.active !== false, createdAt: s(raw.createdAt),
      portal: { loggedIn: !!raw.hasLoggedInAtLeastOnce, lastAt: s(raw.lastLoggedInAt) },
      units: ids.map(unitOf).sort((a, b) => a.name.localeCompare(b.name)),
      onboarding: obs.map(r => ({ code: r.code, stage: r.stage, archived: r.archived })),
      entity: uniq(use.map(r => r.entities).reduce((a, b) => a.concat(b), [] as string[]).filter(Boolean)).join(', '),
      fee: first ? first.fee : null, liveDate: first ? first.liveDate : '',
      agreement: !use.length ? '' : use.some(r => r.agreement) ? 'on file' : 'missing',
      w9: both('w9'), ach: both('ach'),
      mismatch: nameMismatch(name, use.map(r => r.names.concat(r.entities)).reduce((a, b) => a.concat(b), [] as string[])),
      statement: st ? { month: s(st.period_month), status: s(st.status), due: st.due_to_owner == null ? null : Number(st.due_to_owner) } : null,
      note: notes.get(o.id) || null,
    }
  }).sort((a, b) => (a.lastName || a.name).localeCompare(b.lastName || b.name) || a.name.localeCompare(b.name))

  const noOwner = input.listings.filter(l => l.active && !owned.has(l.id)).map(l => unitOf(l.id)).sort((a, b) => a.name.localeCompare(b.name))
  const notInGuesty = input.onboarding.filter(r => !r.archived && !matched.has(r.code))
    .map(r => ({ code: r.code, name: r.names[0] || r.entities[0] || 'Owner', stage: r.stage, units: r.listingIds.map(id => unitOf(id).name) }))
  const syncedAt = input.owners.map(o => s(o.synced_at)).sort().pop() || ''
  return { owners, noOwner, notInGuesty, syncedAt }
}

// ---- Filters and search (the page's buttons) -------------------------------------------------------------
export type OCFilter = 'all' | 'active' | 'inactive' | 'paperwork' | 'nounits' | 'mismatch'
export function filterCards(cards: OCCard[], f: OCFilter): OCCard[] {
  return cards.filter(c =>
    f === 'all' ? true
    : f === 'active' ? c.active
    : f === 'inactive' ? !c.active
    : f === 'paperwork' ? c.w9 === 'missing' || c.ach === 'missing'
    : f === 'nounits' ? !c.units.length
    : f === 'mismatch' ? !!c.mismatch
    : true)
}
/** Every word must be found in the name, LLC, email, phone, a unit or its building. */
export function searchCards(cards: OCCard[], q: string): OCCard[] {
  const words = low(q).split(/\s+/).filter(Boolean)
  if (!words.length) return cards
  return cards.filter(c => {
    const hay = [c.name, c.entity, c.email, c.phone.replace(/\D/g, ''), c.phone, ...c.units.map(u => u.name + ' ' + u.building)].join(' ').toLowerCase()
    return words.every(w => hay.indexOf(w) >= 0)
  })
}

/** What an agent may read: everything on the card but the mailing address and the team notes. */
export function forAgents(b: OCBoard): OCBoard {
  return { ...b, owners: b.owners.map(c => ({ ...c, address: null, addressLine: '', note: null })) }
}

/** A team note: plain text, one per owner, capped. */
export function cleanNote(v: any, max = 2000): string {
  return s(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max)
}
