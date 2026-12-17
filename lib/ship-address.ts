// A SHIP-TO ADDRESS IN PARTS (Jon, 2026-12-16: "Enhance the Lost and Found tab, have address connection, meaning as
// you type the address it populates, etc."). The Lost & Found item keeps its ship-to as one line (ship_to, read by the
// guest message, the USPS ZIP hint and the Breezeway delivery task); the page edits it in parts: name, street, apt,
// city, state, ZIP, country. Picking an address suggestion (lib/geo, Photon + US Census, no key) fills the parts.
// Pure, no imports, so the plain-node tests load it (lib/__tests__/ship-address.test.mjs).

export type ShipAddr = { name: string; street: string; unit: string; city: string; state: string; zip: string; country: string }
/** What lib/geo returns with a suggestion or a verified address, when it can split it. */
export type GeoParts = { street?: string; city?: string; state?: string; zip?: string; country?: string }

export const EMPTY_ADDR: ShipAddr = { name: '', street: '', unit: '', city: '', state: '', zip: '', country: '' }

const STATES: Record<string, string> = {
  Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT', Delaware: 'DE', 'District of Columbia': 'DC',
  Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME',
  Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV',
  'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK',
  Oregon: 'OR', Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT',
  Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY',
  'Puerto Rico': 'PR', Guam: 'GU', 'U.S. Virgin Islands': 'VI', 'Virgin Islands': 'VI', 'American Samoa': 'AS', 'Northern Mariana Islands': 'MP',
}
const CODES = new Set([...Object.values(STATES), 'AA', 'AE', 'AP'])
const BY_LOWER: Record<string, string> = {}
for (const [k, v] of Object.entries(STATES)) BY_LOWER[k.toLowerCase()] = v
export const STATE_CODES: string[] = Array.from(CODES).sort()

/** "Florida" / "fl" / "FL" → "FL"; anything else → "". */
export function stateCode(v: string): string {
  const s = String(v || '').trim().replace(/\.$/, '')
  if (!s) return ''
  const up = s.toUpperCase()
  if (up.length === 2 && CODES.has(up)) return up
  return BY_LOWER[s.toLowerCase()] || ''
}

/** Empty, "US", "USA", "United States"… — the address is domestic. */
export function isUS(country: string): boolean {
  const c = String(country || '').trim().toLowerCase().replace(/\./g, '')
  return !c || c === 'us' || c === 'usa' || c === 'united states' || c === 'united states of america' || c === 'america'
}

const UNIT_WORD = /^(apt|apartment|unit|suite|ste|#|fl|floor|room|rm|bldg|building|lot|po box|box|dept|spc|space|ph|penthouse)\b/i
const clean = (v: string) => String(v || '').replace(/\s+/g, ' ').trim().replace(/^,|,$/g, '').trim()

/** The one line kept in ship_to: "Ana Ruiz, 12 Elm St Apt 4B, Austin, TX 78701" (", Canada" for abroad). */
export function formatShipTo(a: ShipAddr): string {
  const unit = clean(a.unit)
  const u = !unit ? '' : UNIT_WORD.test(unit) ? unit : 'Apt ' + unit
  const st = isUS(a.country) ? (stateCode(a.state) || clean(a.state)) : clean(a.state)
  const tail = [st, clean(a.zip)].filter(Boolean).join(' ')
  const parts = [clean(a.name), [clean(a.street), u].filter(Boolean).join(' '), clean(a.city), tail]
  if (!isUS(a.country)) parts.push(clean(a.country))
  return parts.filter(Boolean).join(', ')
}

const ZIP_RE = /^\d{5}(-\d{4})?$/
const COUNTRY_WORDS = /^(usa|us|u\.s\.a?\.?|united states( of america)?|canada|mexico|united kingdom|uk|england|germany|france|spain|italy|brazil|australia|ireland|netherlands|switzerland|colombia|argentina|israel|japan|china|india|puerto rico)$/i

/** Best-effort split of a ship_to line typed by hand (or by an older version of the page) back into parts. */
export function parseShipTo(line: string): ShipAddr {
  const out: ShipAddr = { ...EMPTY_ADDR }
  const parts = String(line || '').split(',').map(clean).filter(Boolean)
  if (!parts.length) return out
  if (parts.length > 1 && COUNTRY_WORDS.test(parts[parts.length - 1])) {
    const c = parts.pop() as string
    out.country = isUS(c) ? '' : c
  }
  // "TX 78701" / "Texas 78701" / "TX" then "78701"
  const last = parts[parts.length - 1] || ''
  const m = /^(.*?)\s*(\d{5}(?:-\d{4})?)$/.exec(last)
  if (m && parts.length > 1) {
    out.zip = m[2]; parts.pop()
    if (m[1]) out.state = stateCode(m[1]) || m[1]
    else if (parts.length > 1 && (stateCode(parts[parts.length - 1]) || !/\d/.test(parts[parts.length - 1]))) {
      const s = parts[parts.length - 1]
      if (stateCode(s)) { out.state = stateCode(s); parts.pop() }
    }
  } else if (parts.length > 1 && stateCode(last)) { out.state = stateCode(last); parts.pop() }
  else if (parts.length > 2 && !out.country && /^[A-Za-z][A-Za-z .'-]*\s+[A-Z0-9][A-Z0-9 -]{2,8}$/.test(last) && !/\d{5}/.test(last)) {
    // an abroad "Ontario M5V 2T6" with no country word: keep it as the region line
    out.state = last; parts.pop()
  }
  if (parts.length > 1 && (out.zip || out.state)) out.city = parts.pop() as string
  // the first part with a digit is the street; anything before it is the name, anything after the apt
  const si = parts.findIndex(p => /\d/.test(p) && !UNIT_WORD.test(p))
  if (si < 0) {
    if (parts.length >= 2) { out.name = parts[0]; out.street = parts.slice(1).join(', ') } else out.street = parts[0] || ''
  } else {
    out.name = parts.slice(0, si).join(', ')
    out.street = parts[si]
    out.unit = parts.slice(si + 1).join(', ')
  }
  // "12 Elm St Apt 4B" → street + apt
  const um = /^(.*?\S)\s+((?:apt|apartment|unit|suite|ste|#)\s*\S.*)$/i.exec(out.street)
  if (um && !out.unit) { out.street = um[1]; out.unit = um[2] }
  return out
}

/** What is wrong with the address before it is saved. `problems` block the save; `warnings` only ask. */
export function checkShipAddr(a: ShipAddr): { problems: string[]; warnings: string[] } {
  const problems: string[] = [], warnings: string[] = []
  if (!clean(a.street)) problems.push('Add the street address.')
  else if (!/\d/.test(a.street) && !/p\.?\s*o\.?\s*box/i.test(a.street)) warnings.push('The street has no house number.')
  if (!clean(a.city)) problems.push('Add the city.')
  if (isUS(a.country)) {
    const st = stateCode(a.state)
    if (!clean(a.state)) problems.push('Add the state.')
    else if (!st) problems.push('“' + clean(a.state) + '” is not a US state — use the two-letter code, like FL.')
    const zip = clean(a.zip)
    if (!zip) problems.push('Add the ZIP code.')
    else if (!ZIP_RE.test(zip)) problems.push('The ZIP should be five digits (or ZIP+4, like 33132-1234).')
    else if (st) {
      const zs = zipState(zip)
      if (zs && zs.indexOf(st) < 0) warnings.push('ZIP ' + zip.slice(0, 5) + ' is usually ' + zs.join(' / ') + ', not ' + st + ' — check the state and ZIP.')
    }
  } else if (!clean(a.zip)) warnings.push('No postal code — most countries need one.')
  if (!clean(a.name)) warnings.push('No name on the parcel.')
  return { problems, warnings }
}

// ZIP3 → state (USPS prefix ranges). [from, to, state]
const ZIP3: [number, number, string][] = [
  [5, 5, 'NY'], [6, 7, 'PR'], [8, 8, 'VI'], [9, 9, 'PR'], [10, 27, 'MA'], [28, 29, 'RI'], [30, 38, 'NH'], [39, 49, 'ME'], [50, 54, 'VT'], [55, 55, 'MA'], [56, 59, 'VT'],
  [60, 69, 'CT'], [70, 89, 'NJ'], [90, 99, 'AE'], [100, 149, 'NY'], [150, 196, 'PA'], [197, 199, 'DE'], [200, 205, 'DC'], [201, 201, 'VA'], [206, 219, 'MD'],
  [220, 246, 'VA'], [247, 268, 'WV'], [270, 289, 'NC'], [290, 299, 'SC'], [300, 319, 'GA'], [320, 339, 'FL'], [340, 340, 'AA'], [341, 349, 'FL'],
  [350, 369, 'AL'], [370, 385, 'TN'], [386, 397, 'MS'], [398, 399, 'GA'], [400, 427, 'KY'], [430, 459, 'OH'], [460, 479, 'IN'], [480, 499, 'MI'],
  [500, 528, 'IA'], [530, 549, 'WI'], [550, 567, 'MN'], [569, 569, 'DC'], [570, 577, 'SD'], [580, 588, 'ND'], [590, 599, 'MT'], [600, 629, 'IL'],
  [630, 658, 'MO'], [660, 679, 'KS'], [680, 693, 'NE'], [700, 714, 'LA'], [716, 729, 'AR'], [730, 749, 'OK'], [750, 799, 'TX'], [800, 816, 'CO'],
  [820, 831, 'WY'], [832, 838, 'ID'], [840, 847, 'UT'], [850, 865, 'AZ'], [870, 884, 'NM'], [885, 885, 'TX'], [889, 898, 'NV'], [900, 961, 'CA'],
  [962, 966, 'AP'], [967, 968, 'HI'], [969, 969, 'GU'], [970, 979, 'OR'], [980, 994, 'WA'], [995, 999, 'AK'],
]
/** The state(s) a ZIP belongs to by its first three digits; null when the prefix is not in the list. */
export function zipState(zip: string): string[] | null {
  const m = /^(\d{3})/.exec(String(zip || '').trim())
  if (!m) return null
  const n = Number(m[1])
  const hits = ZIP3.filter(([a, b]) => n >= a && n <= b).map(r => r[2])
  return hits.length ? Array.from(new Set(hits)) : null
}

/**
 * A suggestion was picked: its parts fill the form. The apt and the name the team typed stay. When the map only knew
 * the street ("Elm Street", no number) and the team typed a house number, the number is kept.
 */
export function applyPick(cur: ShipAddr, typed: string, parts: GeoParts): ShipAddr {
  let street = clean(parts.street || '')
  const num = /^\s*(\d+[A-Za-z]?(?:-\d+)?)\s/.exec(typed || '')
  if (street && num && !/^\d/.test(street)) street = num[1] + ' ' + street
  const country = clean(parts.country || '')
  return {
    ...cur,
    street: street || cur.street,
    city: clean(parts.city || '') || cur.city,
    state: (isUS(country) ? stateCode(parts.state || '') : clean(parts.state || '')) || clean(parts.state || '') || cur.state,
    zip: clean(parts.zip || '') || cur.zip,
    country: isUS(country) ? '' : country,
  }
}

/**
 * The guest's address from the Guesty booking (reservation raw.guest): a full address when Guesty has one, else the
 * hometown ("Austin, TX" / "Toronto, Canada") as city, state and country. Name from the booking.
 */
export function fromGuestyGuest(g: { name?: string; address?: any; hometown?: string; country?: string }): ShipAddr | null {
  const a = g.address && typeof g.address === 'object' ? g.address : null
  const pick = (...keys: string[]) => { for (const k of keys) { const v = a ? a[k] : undefined; if (typeof v === 'string' && v.trim()) return v.trim() } return '' }
  const out: ShipAddr = { ...EMPTY_ADDR, name: clean(g.name || '') }
  if (a) {
    out.street = pick('street', 'line1', 'address1', 'streetAddress', 'addressLine1')
    out.unit = pick('line2', 'address2', 'apt', 'unit')
    out.city = pick('city', 'locality')
    out.state = pick('state', 'region', 'province')
    out.zip = pick('zipcode', 'zip', 'postalCode', 'postcode', 'postal_code')
    out.country = pick('country', 'countryName')
    const full = pick('full', 'formatted', 'formattedAddress')
    if (!out.street && full) { const p = parseShipTo(full); Object.assign(out, { ...p, name: out.name }) }
  } else if (typeof g.address === 'string' && g.address.trim()) {
    Object.assign(out, { ...parseShipTo(g.address), name: out.name })
  }
  if (!out.street && !out.city && g.hometown) {
    const p = String(g.hometown).split(',').map(clean).filter(Boolean)
    out.city = p[0] || ''
    const rest = p.slice(1)
    const st = rest.map(stateCode).find(Boolean)
    if (st) out.state = st
    else if (rest.length) out.country = rest[rest.length - 1]
  }
  if (!out.country && g.country) out.country = clean(g.country)
  if (isUS(out.country)) { out.country = ''; out.state = stateCode(out.state) || out.state }
  return out.street || out.city ? out : null
}
