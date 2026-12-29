// PORTFOLIO SEGMENTATION — the single source of truth for "which building is this?" and
// "which market is it in?". Every board, brief, KPI and export routes through here, so a unit
// cannot read Miami on one screen and Broward on another.
//
// WHY THIS IS A REGISTRY AND NOT A HEURISTIC (Jon, 2026-08-10: "make sure we have the markets
// organized properly, don't see Arya in Miami, Nomad, etc"):
// The old version derived market from the unit's CITY with only a handful of building overrides,
// and derived the building name by grabbing the first word of the listing name that was longer
// than two characters. Both broke in ways that were invisible until you went looking:
//   • Lake Worth Beach and Riviera Beach are Palm Beach County — in no list at all — so four
//     Lucerne units and Amrit fell through to the Miami default while their neighbours read North.
//   • "Nomad 409" became its own building, separate from any other Nomad unit.
//   • "Capri 115/116" became a second Capri.
//   • First-word grabbing invented buildings out of thin air: "Full", "Miami", "2023", "713".
// So both questions are answered from ONE explicit table below. A building sits in exactly one
// market; that is a fact about the world, not something to infer from a text field that a human
// typed into Guesty. City is now only the fallback for a unit that matches no known building.
//
// TO ADD A BUILDING: add one row to BUILDINGS. That is the whole job — every screen picks it up.

export type Market = 'Miami' | 'Broward' | 'North'

type BuildingDef = {
  label: string      // the canonical name shown everywhere
  market: Market
  re: RegExp         // matched against "<guesty building> <listing name>", lowercased
  lux?: boolean      // Jon's lux tier
  vendor?: boolean   // cleaned by an outside company, not our crew
}

// ORDER MATTERS. Named buildings are matched before numeric ones, so "Elser 906 - Studio" is an
// Elser unit and not the 906 building. Within that, most specific first.
const BUILDINGS: BuildingDef[] = [
  // ── Miami-Dade + Miami Beach ──────────────────────────────────────────────
  { label: '17WEST', market: 'Miami', lux: true, re: /\b17\s*-?\s*west\b|\b17west\b/ },
  { label: 'Arya', market: 'Miami', lux: true, re: /\barya\b/ },
  { label: 'Elser', market: 'Miami', lux: true, re: /\belser\b/ },
  { label: 'Nomad', market: 'Miami', lux: true, re: /\bnomad\b/ },
  { label: 'District 225', market: 'Miami', lux: true, re: /\bdistrict\s*-?\s*225\b|\bdist\s*-?\s*225\b|\bdistrict225\b/ },
  // In house since 2026-12-22 (Jon: "park towers is done in house right now").
  { label: 'Park Towers', market: 'Miami', re: /\bpark\s*towers?\b|\bpt\b/ },
  { label: 'Miami House', market: 'Miami', re: /\bmiami\s*house\b/ },
  { label: 'Icon', market: 'Miami', re: /\bicon\b/ },
  // ── Broward ───────────────────────────────────────────────────────────────
  // Botanica sits in Broward geographically but an outside vendor cleans it (and does not close
  // Breezeway tasks — see DEFAULT_VENDOR_BUILDINGS in lib/ops-presets.ts, where it has always been
  // listed). Without this flag the two vendor lists disagreed and Botanica read as one of ours.
  { label: 'Botanica', market: 'Broward', vendor: true, re: /\bbotanica\b/ },
  { label: 'Eden', market: 'Broward', re: /\beden\b/ },
  { label: 'Rustic', market: 'Broward', re: /\brustic\b/ },
  { label: 'Hendricks', market: 'Broward', re: /\bhendricks?\b/ },
  // Oasis units are named after plants, not numbers — folded in so they don't scatter.
  { label: 'Oasis', market: 'Broward', re: /\boasis\b|\bmahogany\b|\broyal\s*palm\b|\bbougainvillea\b|\bbamboo\b|\bsapodilla\b|\bjasmine\b/ },
  { label: 'Waves', market: 'Broward', re: /\bwaves\b/ },
  { label: 'Pelican', market: 'Broward', re: /\bpelican\b/ },
  // Salato is a luxury building (Jon, 2026-09-23: "Salato is luxury and always top of call list if
  // booked"). The flag is what puts its arrivals at the head of the calls desk — CALL_LUX in
  // lib/call-desk.ts reads it, and `lux` outranks every other tier.
  { label: 'Salato', market: 'Broward', lux: true, re: /\bsalato\b/ },
  { label: '336 Arthur', market: 'Broward', re: /\barthur\b/ },
  { label: '7071 SW', market: 'Broward', re: /\b7071\b/ },
  { label: '906', market: 'Broward', re: /\b906\b/ },
  { label: '3316', market: 'Broward', re: /\b3316\b/ },
  { label: '1587', market: 'Broward', re: /\b1587\b/ },
  // 2023 Miami Rd, Fort Lauderdale (listings "2023/1"…"2023/6"; Jon 2026-12-11).
  { label: '2023 Miami Rd', market: 'Broward', re: /\b2023\b/ },
  // ── North (the Palm Beach County cluster) ─────────────────────────────────
  // Capri, Lucerne and Boynton are cleaned by our own crew (Jon, 2026-12-07: "We do them inhouse
  // now"). North is a market of ours like Miami and Broward; only Amrit is still a vendor's.
  { label: 'Capri', market: 'North', re: /\bcapri\b/ },
  { label: 'Lucerne', market: 'North', re: /\bluc[ee]rne\b|\blucenre\b/ },
  // The Boynton Beach property. Its listings are named "Surfside 1 - Studio"; people call it Boynton.
  { label: 'Surfside', market: 'North', re: /\bsurfside\b|\bboynton\b/ },
  { label: 'Amrit', market: 'North', vendor: true, lux: true, re: /\bamrit\b/ },
]

// City fallback, used ONLY when a unit matches no building above. Kept generous on purpose —
// a new building in a known city lands in the right market before anyone edits this file.
const BROWARD_CITIES = [
  'fort lauderdale', 'ft lauderdale', 'ft. lauderdale', 'lauderdale', 'hollywood', 'pompano',
  'pembroke pines', 'hallandale', 'dania', 'davie', 'plantation', 'sunrise', 'oakland park',
  'wilton manors', 'deerfield', 'coral springs', 'miramar', 'weston', 'tamarac', 'lauderhill',
  'margate', 'coconut creek', 'parkland', 'cooper city', 'lighthouse point', 'sea ranch lakes',
  // Hillsboro Beach is Broward and was not on this list, so its listing fell through the bottom
  // of marketOf and was counted as Miami. Found while checking which cities the book actually
  // holds (2026-09-18); it is one listing today, and it was one listing in the wrong column.
  'hillsboro beach',
]
// PALM BEACH COUNTY = North. This list did not exist before, which is exactly why Lucerne and
// Amrit units with no building text were being called Miami.
const NORTH_CITIES = [
  'lake worth', 'riviera beach', 'west palm', 'palm beach', 'boynton', 'delray', 'lantana',
  'jupiter', 'wellington', 'greenacres', 'royal palm beach', 'juno beach', 'north palm',
]

// Exact aliases for raw Guesty building text that carries no recognisable name of its own.
const EXACT_ALIASES: Record<string, string> = { '101': 'Lucerne' }

function norm(s: any): string { return String(s ?? '').toLowerCase().trim() }
function hay(building?: string | null, name?: string | null): string {
  return (' ' + norm(building) + ' ' + norm(name) + ' ').replace(/[_/,]+/g, ' ')
}
function defFor(building?: string | null, name?: string | null): BuildingDef | null {
  const alias = EXACT_ALIASES[norm(building)]
  if (alias) { const hit = BUILDINGS.find(d => d.label === alias); if (hit) return hit }
  const h = hay(building, name)
  for (const d of BUILDINGS) if (d.re.test(h)) return d
  return null
}

/**
 * The canonical building name — "Nomad", not "Nomad 409"; "Capri", not "Capri 115/116".
 * Falls back to a cleaned first-word guess so a brand-new building still groups with itself,
 * and returns null when there is genuinely nothing to go on.
 */
export function buildingOf(building?: string | null, name?: string | null): string | null {
  const d = defFor(building, name)
  if (d) return d.label
  // Unknown building: strip unit numbers/sizes and take the first real word, so a new property
  // groups with its own units instead of scattering. Never invents a market.
  for (const src of [building, name]) {
    const s = String(src || '').replace(/^[^A-Za-z0-9]+/, '').trim()
    if (!s) continue
    for (const w of s.split(/[\s\-/]+/).filter(Boolean)) {
      const clean = w.replace(/[^A-Za-z0-9]/g, '')
      if (clean.length < 3) continue
      if (/^\d+$/.test(clean)) continue
      if (/^\d+(br|bd|bed|beds|ba|bath|baths)$/i.test(clean)) continue
      if (/^(bed|br|stu|studio|suite|king|queen|apt|unit|the|and|for|with|near|from)$/i.test(clean)) continue
      return clean
    }
  }
  return null
}

// ── UNIT LABELS: BUILDING FIRST ─────────────────────────────────────────────
// Jon, 2026-12-17: "label our properties with the building name first, so Arya 906". Every page
// that names a unit uses unitLabel(), so nothing prints a bare number that could be a unit of
// another building (the 906 building in Pompano vs Arya unit 906). Number-named buildings get a
// place word so they cannot be read as a unit: "Pompano 906 · 3 - Studio".
const DISPLAY: Record<string, string> = {
  '906': 'Pompano 906', '3316': 'Pompano 3316', '1587': 'Pompano 1587',
  '7071 SW': 'Plantation 7071', '2023 Miami Rd': 'Miami Rd 2023',
  // Mia 12-17: people read it "17 West 409", not "17WEST 409" (the label key stays 17WEST for grouping).
  '17WEST': '17 West',
}
/** The building as people should read it on a label ("Pompano 906", "Arya"), or null. */
export function buildingDisplay(building?: string | null, name?: string | null): string | null {
  const d = defFor(building, name)
  return d ? (DISPLAY[d.label] || d.label) : null
}
/**
 * "Arya 906/1 - Studio" stays as is; "906/3 - Studio" becomes "Pompano 906 · 3 - Studio";
 * "101/1 Lucerne - STU" becomes "Lucerne 101/1 - STU"; "17WEST - 401 - 3BR" becomes "17 West 401 - 3BR".
 * A unit we cannot place keeps its own name. Never doubles the building.
 */
export function unitLabel(name?: string | null, building?: string | null): string {
  const raw = String(name ?? '').replace(/\s+/g, ' ').trim()
  if (!raw) return raw
  const d = defFor(building, raw)
  if (!d) return raw
  const disp = DISPLAY[d.label] || d.label
  // Find the building's own words in the name (same normalising as hay(), so indexes line up).
  const low = raw.toLowerCase().replace(/[_/,]/g, ' ')
  const re = new RegExp(d.re.source, 'g')
  const m = re.exec(low)
  let rest = raw, dashed = false
  if (m) {
    const at = m.index, end = at + m[0].length
    const lead = raw.slice(0, at).replace(/^the\s+/i, '')
    const joined = (lead + ' ' + raw.slice(end))
    dashed = /^[\s/·]*-/.test(joined)
    rest = joined.replace(/^[\s\-/·]+/, '').replace(/\s+-\s*$/, '').replace(/\s+/g, ' ').trim()
  }
  if (!rest) return disp
  // "1587 - 3BR": the size keeps its dash. A unit number after a number-named building gets a dot.
  const size = /^(\d+\s*(br|bd|b\b|ba)|studio|stu\b|suite|full\b)/i.test(rest)
  const sep = dashed && size ? ' - ' : (/\d$/.test(disp) && /^\d/.test(rest) ? ' · ' : ' ')
  return disp + sep + rest
}

export function isLux(building?: string | null, name?: string | null): boolean {
  return !!defFor(building, name)?.lux
}
export function isVendorManaged(building?: string | null, name?: string | null): boolean {
  return !!defFor(building, name)?.vendor
}

/**
 * The market when something actually says so (a known building, or a Broward / North city), else
 * null. Miami-Dade cities still count as an answer. Used where a wrong guess goes out to staff: the
 * housekeeping sheet pushed to one market's channel (Jon, 2026-12-17, 906 on the Miami push).
 */
export function marketKnown(building?: string | null, city?: string | null, name?: string | null): Market | null {
  const d = defFor(building, name)
  if (d) return d.market
  const c = norm(city)
  if (c) {
    if (NORTH_CITIES.some(n => c.includes(n))) return 'North'
    if (BROWARD_CITIES.some(n => c.includes(n))) return 'Broward'
    return 'Miami'
  }
  return null
}

/** A Breezeway home that is a BUILDING, not a Guesty unit ("17 West Property", "Eden Building", "Rustic Exterior": common areas,
 *  pool, trash, weekly walks). Data check 12-21 (Dana): these tasks belonged to no market. Returns the known building and its
 *  market, or null when the name is not a building we know (it never guesses a market). Callers use it only for homes with no
 *  Guesty listing, and keep these tasks out of the departure KPI budget. */
export function buildingHome(name?: string | null): { building: string; market: Market } | null {
  const d = defFor(null, name)
  return d ? { building: d.label, market: d.market } : null
}

/** Building first (a building sits in one market), then city, then Miami-Dade as the default. */
export function marketOf(building?: string | null, city?: string | null, name?: string | null): Market {
  return marketKnown(building, city, name) || 'Miami'
}

export function tierOf(lux: boolean): 'Lux' | 'Other' { return lux ? 'Lux' : 'Other' }
export const MARKETS: Market[] = ['Miami', 'Broward', 'North']

// ── WHAT WE CALL A MARKET IN FRONT OF AN OWNER ──────────────────────────────
// Jon, 2026-09-18: "can we add West Palm Beach to our markets".
//
// It was already a market. Palm Beach County has been its own segment since the Lucerne/Amrit
// fix, with its own ADR and occupancy defaults, and the book carries 20 listings there today
// (Lake Worth Beach 18, Riviera Beach 2 — Capri, Lucerne and Amrit). What was missing is that we
// never SAID it: the deck told owners we run "Miami and Broward", and the season slide printed
// the internal codename, so an owner in Lake Worth read "comparable 2-bedrooms in North
// benchmark around $260 ADR". "North" is a column heading, not a place.
//
// The internal key stays 'North' on purpose. It is the key for MARKET_DEFAULTS, for the saved
// uplift configuration and for every stored segment value; renaming it to make one slide read
// better would silently detach those. Display names belong in a display map.
export const MARKET_LABEL: Record<string, string> = {
  miami: 'Miami',
  broward: 'Broward',
  north: 'West Palm Beach',
}

/** The owner-facing name of a market, from either the Market value or its lowercase key. */
export function marketLabel(market?: string | null): string {
  const k = String(market || '').toLowerCase().trim()
  return MARKET_LABEL[k] || (k ? k.charAt(0).toUpperCase() + k.slice(1) : '')
}
/** Every building we know about, for filter menus and coverage checks. */
export const KNOWN_BUILDINGS: { label: string; market: Market; lux: boolean; vendor: boolean }[] =
  BUILDINGS.map(b => ({ label: b.label, market: b.market, lux: !!b.lux, vendor: !!b.vendor }))

/** A Guesty listing kept for testing or as a placeholder: its nickname starts with "!" (Lighthouse revamp PR 0, 2026-12-10). */
export const isTestListing = (nickname: unknown): boolean => /^\s*!/.test(String(nickname ?? ''))

// ── OPS DESK DISPLAY LABELS (Mia live-data review 12-18, Pillar: Absolute clarity) ─────────────────────
// Staff should see "Elser 4506", not the Guesty nickname, and "Guest issue: AC is leaking", not the raw Breezeway
// title. Display only: ids, guards and pushes keep the raw strings.

const SIZE = /^(\d+\s*(br|bd|ba|bed|beds|bath)s?|studio|stu|suite|loft|full|king|queen|penthouse|ph|apt|unit|luxury|spacious|cozy|modern|the|and|&|-|·|:)$/i
const COMMON = /^(building|property|exterior|common|lobby)$/i

/** The unit part alone: "4506", "405", "1418/2", "4", "Mango House". "Common areas" for building-wide homes. */
export function unitOnly(unit?: string | null, building?: string | null): string {
  const label = unitLabel(unit, building)
  const disp = buildingDisplay(building, unit) || ''
  let rest = disp && label.toLowerCase().startsWith(disp.toLowerCase()) ? label.slice(disp.length) : label
  rest = rest.replace(/^[\s·:\-|]+/, '').replace(/\((full|do not assign)\)/ig, '').replace(/do not assign/ig, '').trim()
  if (!rest) return disp ? 'Common areas' : label
  const parts = rest.split('|').map(s => s.trim()).filter(Boolean)
  for (const p of parts) {
    const num = p.split(/[\s,]+/).find(w => /^\d+[A-Za-z]?(\/\d+)?$/.test(w) && !/^\d+\s*(br|bd|ba)$/i.test(w))
    if (num) return num
  }
  const words = (parts[0] || rest).split(/[\s,]+/).filter(w => w && !SIZE.test(w) && !/^\d+(br|bd|ba)$/i.test(w))
  if (!words.length || words.every(w => COMMON.test(w))) return 'Common areas'
  return words.slice(0, 3).join(' ')
}
/** Building as people read it: "Pompano 906", "17 West", "Miami Rd 2023"; else the raw building. */
export function deskBuilding(building?: string | null, unit?: string | null): string {
  return buildingDisplay(building, unit) || String(building || unit || 'Other').trim() || 'Other'
}
/** Short unit with its building first: "Elser 4506", "17 West 405", "Pompano 906 · 4", "Oasis Mango House". */
export function deskUnit(unit?: string | null, building?: string | null): string {
  const b = buildingDisplay(building, unit)
  const u = unitOnly(unit, building)
  if (!b) return u
  if (u === 'Common areas') return b + ' common areas'
  return b + (/\d$/.test(b) && /^\d/.test(u) ? ' · ' : ' ') + u
}

const PREFIX: [RegExp, string][] = [
  [/^guest\s*reported\s*\/?\s*glitch\s*[-:]?\s*/i, 'Guest issue: '],
  [/^the guest has reported that\s*/i, 'Guest issue: '],
  [/^guest\s*requested\s*[-:]\s*/i, 'Guest request: '],
  [/^field\s*reported\s*priority\s*[\/\-:]\s*/i, 'Field issue: '],
  [/^preventative maintenance task\s*[\/\-:]\s*/i, 'PM: '],
]
/** Clean a Breezeway task title for a row. Drops a trailing "— <same unit>", picks English in "ES || EN", cuts at a word. */
export function deskTitle(name?: string | null, unit?: string | null, building?: string | null, max = 60): string {
  let s = String(name || '').replace(/⚠.*$/, '').replace(/\s+/g, ' ').trim()
  if (s.includes('||')) s = s.split('||').map(x => x.trim()).filter(Boolean).pop() || s
  s = s.replace(/\s+HK$/i, '')
  if (/^departure clean( checklist)?$/i.test(s)) return 'Departure clean'
  if (/^arrival inspection$/i.test(s)) return 'Arrival inspection'
  let pre = ''
  for (const [re, w] of PREFIX) if (re.test(s)) { pre = w; s = s.replace(re, ''); break }
  // "A/C filter change — Capri 111 - Studio": drop the unit repeated after a dash.
  const b = (buildingDisplay(building, unit) || '').toLowerCase()
  const u = unitOnly(unit, building).toLowerCase()
  const w0 = String(unit || '').trim().split(/\s+/)[0]?.toLowerCase() || ''
  s = s.replace(/\s+[—–]\s+(.+)$/, (m, tail: string) => { const t = tail.toLowerCase(); return (b && t.includes(b.split(' ')[0])) || (u && /\d/.test(u) && t.includes(u)) || (w0.length > 2 && t.includes(w0)) ? '' : m })
  // "Onboarding Clean" → "Onboarding clean" (Mia 12-18): a short all-Title-Case title reads as a label, not a name.
  if (/^[A-Z][a-z]+( [A-Z][a-z]+){1,3}$/.test(s) && !(b && s.toLowerCase().includes(b.split(' ')[0]))) s = s.charAt(0) + s.slice(1).toLowerCase()
  s = s.replace(/^[\s\-/:]+/, '').trim()
  if (pre) s = s.charAt(0).toUpperCase() + s.slice(1)
  // Mia 12-21: no trailing period on a row title ("Broken cabinet latch." -> "Broken cabinet latch").
  s = s.replace(/(?<!\.)\.\s*$/, '')
  let out = pre + s
  if (out.length > max) { const cut = out.slice(0, max); const sp = cut.lastIndexOf(' '); out = (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:\-—]+$/, '') + '…' }
  return out || 'Task'
}
/** "yessica" -> "Yessica", "mary ann" -> "Mary Ann". Leaves "McKay" alone. */
export const personName = (n?: string | null) => String(n || '').trim().split(/\s+/).map(w => w ? w.charAt(0).toUpperCase() + w.slice(1) : w).join(' ')
/** Guest-reported (made by Customer Care, or titled so) or door/lock maintenance: belongs in Needs you (Mia 12-18).
 *  Returns the tag the reason line leads with: 'Door/lock' or 'Guest issue' ('' = not urgent). */
export function urgentIssue(kind: string, name?: string | null, state?: string, guestReported?: boolean): '' | 'Door/lock' | 'Guest issue' {
  if (kind !== 'maintenance' || state === 'done') return ''
  const s = String(name || '')
  if (/\b(door|lock|locking|locked out)\b/i.test(s)) return 'Door/lock'
  if (state === 'not started' && (guestReported || /guest\s*reported|glitch|guest has reported|^guest issue:/i.test(s))) return 'Guest issue'
  return ''
}
