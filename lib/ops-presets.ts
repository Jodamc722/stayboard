// OPS PRESETS — the operating rules a GM should be able to change without a developer.
//
// Everything in here used to be a hardcoded constant scattered across the app (the vendor-cleaning
// rule alone was copy-pasted into 6 files and had already drifted out of sync). It now lives in one
// place, with the DB (app_settings key 'ops_presets') able to override any part of it.
//
// SAFETY CONTRACT: the DEFAULTS below are byte-for-byte today's behaviour. Every consumer merges
// stored settings over these defaults, so a missing/corrupt/unreadable settings row changes nothing.
// This file is ISOMORPHIC (no server-only imports) — client components use the same helpers.

// ---------------------------------------------------------------- vendor cleaning

// A building whose cleans are done by an outside vendor/hotel staff rather than our own team.
// Set enabled=false to bring it IN HOUSE: its cleans then count toward our cleaner demand, its
// cleaning fees come back into revenue, and it sits in its geographic market again.
export type VendorBuilding = {
  id: string            // stable key, never shown
  label: string         // vendor display name, e.g. "Park Towers"
  terms: string[]       // substring matches against building/unit name (spaces = flexible whitespace)
  wordTerms?: string[]  // whole-word matches, for short ambiguous codes like "pt"
  enabled: boolean      // true = vendor-cleaned. false = we clean it (in house).
  untracked?: boolean   // vendor does NOT close Breezeway tasks -> no 4pm deadline / no at-risk alarm
  noBreezeway?: boolean // building is NOT in Breezeway at all -> boards build its day from GUESTY
  /** The Breezeway account every UNASSIGNED task in this building goes to (lib/vendor-assign). The
   *  vendor then picks its own person; a task that already has anybody on it is never touched. */
  assignTo?: string
  /** The company that cleans it, when that is not the Breezeway account above (Jon, 2026-10-01:
   *  "PT … is always done by Anthony's team, which is Probol"). vendorCompanyOf() reads it. */
  company?: string
  /** For a row that is switched off: the first day our own crew cleaned it (YYYY-MM-DD). A report
   *  about days before it still reads the building as the vendor's (vendorRegex with `asOf`), so
   *  bringing a building in house does not rewrite the months a vendor cleaned it. */
  inHouseFrom?: string
}

export const DEFAULT_VENDOR_BUILDINGS: VendorBuilding[] = [
  // Botanica's vendor never closes the Breezeway task, so its cleans sit at 'not started' forever.
  // Tracking them against the 4pm deadline produced 11 false 'at risk' alerts out of 17.
  // Botanica was removed from Breezeway entirely (2026-07), so there are no tasks to read: its
  // checkouts come straight from Guesty and no Breezeway action is offered on them.
  // The vendor is GARDEN (Jon, 2026-09-23: "since we do not clean botanica, remove it from auto
  // have it assigned to Garden"). The id stays `botanica` — it is the matching key and the building
  // is still Botanica; only the crew that cleans it has a name now, and every board that used to
  // read "Botanica staff" reads "Garden staff".
  { id: 'botanica',    label: 'Garden',      terms: ['botanica'],            enabled: true, untracked: true, noBreezeway: true },
  // PARK TOWERS CAME IN HOUSE (Jon, 2026-12-22: "park towers is done in house right now"). Off like
  // Capri and Lucerne: our crew cleans it, it counts toward our cleaner demand and sits in Miami.
  // Reports about days before inHouseFrom still read it as Probol's.
  { id: 'park-towers', label: 'Park Towers', terms: ['park tower'],          wordTerms: ['pt'], enabled: false, company: 'Probol', inHouseFrom: '2026-12-22' },
  // OPAL'S THREE (Jon, 2026-09-23): "Lucerne and Capri are managed by Opal staff, and Opal is in
  // Breezeway. Can we make sure that they're always assigned to Opal? They have different cleaners
  // that they use, but that's up to them to assign." Then: "Same for Amrit, that's Opal's team as
  // well." So every unassigned Breezeway task in these buildings goes to the Opal Works account and
  // Opal hands it to its own cleaner. Labels stay the building names: the vendor-invoice check in
  // lib/labor-econ reconciles per building and would merge the three if they all read "Opal".
  //
  // CAPRI AND LUCERNE CAME IN HOUSE (Jon, 2026-12-07: "fix north tag and lucerne, capri and
  // Boynton. We do them inhouse now"). Their rows stay, switched off: off means our crew cleans
  // them, so they count toward our cleaner demand, sit in North like any building of ours, and
  // their unassigned tasks are no longer handed to the Opal Works account. Amrit was not named,
  // so it stays Opal's. Boynton (Surfside) was never on this list.
  { id: 'amrit',       label: 'Amrit',       terms: ['amrit'],               enabled: true, assignTo: 'Opal Works' },
  { id: 'capri',       label: 'Capri',       terms: ['capri'],               enabled: false, assignTo: 'Opal Works', inHouseFrom: '2026-12-07' },
  { id: 'lucerne',     label: 'Lucerne',     terms: ['lucerne', 'lucenre'],  enabled: false, assignTo: 'Opal Works', inHouseFrom: '2026-12-07' },  // 'lucenre' = common misspelling
]

/** WHICH REGISTRY VENDORS BECOME VENDOR BUILDINGS (Jon, 2026-12-30: "We currently clean all of Capri,
 *  Lucerne, and Boynton in-house. The only vendor that cleans as of today is Amrit.").
 *  The /users vendor list also holds handymen, locksmiths and pest control tagged to the buildings
 *  they serve (19 of them on Capri and Lucerne, 12-16). Merged as-is, each made its buildings read
 *  "vendor-cleaned" on every board, brief and KPI, and the in-house crew there (Diana, Leana) looked
 *  like a vendor's. Now only a CLEANING company's buildings ride in, and never a building a preset
 *  row already decides (an in-house row such as Capri, or the vendor's own preset row). */
export const CLEANING_VENDOR_RE = /\b(clean|cleaning|cleaners?|housekeep\w*|maid|janitor\w*|turnover)\b/i
export function registryVendorRows(presetRows: VendorBuilding[], vendors: { key: string; label: string; buildings: string[]; notes?: string | null; active?: boolean }[]): VendorBuilding[] {
  const have = new Set(presetRows.map(v => v.id))
  const decided = presetRows.flatMap(v => [...(v.terms || []), ...(v.wordTerms || [])]).map(t => String(t).toLowerCase().trim()).filter(Boolean)
  const words = (x: string) => x.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  // Same building when one name's words all appear in the other's ("Capri" vs "capri", "Park Towers" vs "park tower").
  const sameAs = (a: string, b: string) => { const A = words(a), B = words(b); if (!A.length || !B.length) return false; const [s, l] = A.length <= B.length ? [A, B] : [B, A]; return s.every(w => l.some(x => x === w || x.replace(/s$/, '') === w.replace(/s$/, ''))) }
  const takenBy = (b: string) => decided.some(t => sameAs(b, t))
  const out: VendorBuilding[] = []
  for (const v of vendors) {
    if (v.active === false || have.has('vendor:' + v.key)) continue
    if (!CLEANING_VENDOR_RE.test(v.label + ' ' + (v.notes || ''))) continue
    const buildings = (v.buildings || []).map(String).filter(b => b.trim() && !takenBy(b))
    if (!buildings.length) continue
    out.push({ id: 'vendor:' + v.key, label: v.label, terms: [], wordTerms: buildings, enabled: true, untracked: false, noBreezeway: false })
  }
  return out
}

function esc(s: string): string { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }
// "park tower" -> "park\s*tower" so it also matches "parktowers" / "park  towers".
function termRe(t: string): string { return esc(t.trim()).replace(/\\?\s+/g, '\\s*') }

function patternsFor(v: VendorBuilding): string[] {
  const out = (v.terms || []).filter(Boolean).map(termRe)
  for (const w of (v.wordTerms || []).filter(Boolean)) out.push(`\\b${esc(w.trim())}\\b`)
  return out
}

/** Was this building a vendor's on `asOf` (YYYY-MM-DD)? True while it is switched on; and for a row
 *  switched off with an `inHouseFrom`, true for any day before that one. No `asOf` = today's answer. */
export function vendorOn(v: VendorBuilding, asOf?: string | null): boolean {
  if (!v) return false
  if (v.enabled) return true
  return !!asOf && !!v.inHouseFrom && String(asOf).slice(0, 10) < v.inHouseFrom
}

/**
 * Regex matching any ENABLED vendor building. Never matches when the list is empty.
 * `asOf` is for a report about a past period: pass the period's FIRST day, and a building that came
 * in house after it still reads as the vendor's for that report (our own crew's cleans there then
 * count as "our crew in a vendor building", which every report already knows how to show).
 */
export function vendorRegex(list: VendorBuilding[], asOf?: string | null): RegExp {
  const pats = (list || []).filter(v => vendorOn(v, asOf)).flatMap(patternsFor)
  return pats.length ? new RegExp(pats.join('|'), 'i') : /(?!)/
}

/** Regex matching enabled vendor buildings whose vendor doesn't close Breezeway tasks. */
export function untrackedRegex(list: VendorBuilding[]): RegExp {
  const pats = (list || []).filter(v => v && v.enabled && v.untracked).flatMap(patternsFor)
  return pats.length ? new RegExp(pats.join('|'), 'i') : /(?!)/
}

/** Regex matching enabled vendor buildings that do not exist in Breezeway at all (Guesty-only). */
export function noBreezewayRegex(list: VendorBuilding[]): RegExp {
  const pats = (list || []).filter(v => v && v.enabled && v.noBreezeway).flatMap(patternsFor)
  return pats.length ? new RegExp(pats.join('|'), 'i') : /(?!)/
}

/** Vendor display name for a unit/building string, or null when we clean it ourselves. */
export function vendorNameOf(list: VendorBuilding[], s: string): string | null {
  const hay = String(s || '')
  for (const v of (list || [])) {
    if (!v || !v.enabled) continue
    const pats = patternsFor(v)
    if (pats.length && new RegExp(pats.join('|'), 'i').test(hay)) return v.label
  }
  return null
}

/** The COMPANY that cleans a vendor building — Opal Works for Amrit, Probol for Park
 *  Towers — or null when it is ours. vendorNameOf returns the building's label; this returns who. */
export function vendorCompanyOf(list: VendorBuilding[], s: string): string | null {
  const hay = String(s || '')
  for (const v of (list || [])) {
    if (!v || !v.enabled) continue
    const pats = patternsFor(v)
    if (pats.length && new RegExp(pats.join('|'), 'i').test(hay)) return v.company || v.assignTo || v.label
  }
  return null
}

/**
 * Is this person a vendor's Breezeway ACCOUNT (the `assignTo` of any row, switched on or off)? Returns
 * the account's name, or null. "Opal Works Opal Works" is the Opal Works account. A clean such an
 * account finished is the vendor's clean wherever it was — including in a building that has since come
 * in house, where its tasks sit until one of our cleaners is put on them.
 */
export function vendorAccountOf(list: VendorBuilding[], person: any): string | null {
  const who = String(person || '').toLowerCase().replace(/\s+/g, ' ').trim()
  if (!who) return null
  for (const v of (list || [])) {
    const a = String((v && v.assignTo) || '').toLowerCase().replace(/\s+/g, ' ').trim()
    if (a && (who === a || who.startsWith(a + ' ') || who.endsWith(' ' + a))) return String(v.assignTo)
  }
  return null
}

// ---------------------------------------------------------------- roster & staffing

export type Roster = {
  teams: Record<string, string[]>          // market -> cleaner first names (seeds the weekly sheet)
  nonCleaners: Record<string, string>      // name -> role; on the roster but NOT counted as a cleaner
  rate: Record<string, number>             // market -> cleans per cleaner per day
  growth: number                           // % buffer added on top of projected cleaner need
}

export const DEFAULT_ROSTER: Roster = {
  teams: {
    Miami: ['Roberto', 'Yoslenis', 'Ernesto', 'George', 'Maraly', 'Abel', 'Elyani', 'Monica', 'Yaribel', 'Alejandro', 'Dayrene', 'Michael', 'Shaany', 'Helem', 'Yunisleydis', 'Yaneisis', 'Mileydis', 'Fernanda'],
    Broward: ['Roberto', 'Guillermo', 'Maribel', 'Vilma', 'Miriam', 'Kenia', 'Paola', 'Yessica', 'Maryurie', 'Eber', 'Leydi'],
    North: [],
  },
  nonCleaners: { Guillermo: 'supervisor', Roberto: 'ops', Yoslenis: 'supervisor', George: 'handyman', Ernesto: 'handyman' },
  rate: { Miami: 5, Broward: 4, North: 4 },
  growth: 10,
}

// ---------------------------------------------------------------- timing rules

export type Timing = {
  deadlineMin: number        // minutes past ET midnight the unit must be clean by (960 = 4:00pm)
  atRiskMin: number          // flag a not-started clean when fewer than this many minutes remain
  auditDueDays: number       // how often every unit gets audited
  longStayNights: number     // a stay at or over this many nights is a LONG STAY: more mess on the
                             // way out, and a bigger booking to have ready on the way in
  areaRadiusKm: number       // how close two buildings must be to belong to the same runner's area
  cleanMinutes: { studio: number; two: number; threePlus: number; unknown: number }  // benchmark per clean
}

export const DEFAULT_TIMING: Timing = {
  deadlineMin: 16 * 60,
  atRiskMin: 2 * 60,
  auditDueDays: 365,
  longStayNights: 10,
  areaRadiusKm: 4,
  cleanMinutes: { studio: 90, two: 120, threePlus: 180, unknown: 120 },
}

/** Benchmark minutes for a clean, by bedroom count (null/undefined = unknown). */
export function benchmarkMinutes(t: Timing, bedrooms: number | null | undefined): number {
  const c = t?.cleanMinutes || DEFAULT_TIMING.cleanMinutes
  if (bedrooms == null) return c.unknown
  if (bedrooms <= 1) return c.studio
  if (bedrooms === 2) return c.two
  return c.threePlus
}

// ---------------------------------------------------------------- building groups & tiers

export type Groups = {
  parents: string[]              // buildings that roll their units up (Botanica 2206 -> Botanica)
  oasisUnits: string[]           // Oasis is named by unit, not number — these roll up to Oasis
  aliases: Record<string, string>// odd unit name -> building
  lux: string[]                  // lux tier — prioritised in ops planning and welcome calls
  north: string[]                // the northern market cluster
  skip: string[]                 // buildings excluded from health scoring and ops plans
}

export const DEFAULT_GROUPS: Groups = {
  parents: ['Botanica', 'Oasis', 'Arya', '3316', 'Salato'],
  oasisUnits: ['mahogany', 'royal palm', 'bougainvillea', 'bamboo', 'sapodilla', 'jasmine'],
  aliases: { '101': 'Lucerne' },
  lux: ['elser', 'amrit', 'nomad', 'arya', '17 west', '17west', 'district 225', 'district225', 'dist 225', 'salato'],
  north: ['capri', 'lucerne', 'lucenre', 'amrit'],
  skip: ['waves'],
}

// ---------------------------------------------------------------- the whole preset

export type OpsPresets = {
  vendorBuildings: VendorBuilding[]
  roster: Roster
  timing: Timing
  groups: Groups
}

export const DEFAULT_PRESETS: OpsPresets = {
  vendorBuildings: DEFAULT_VENDOR_BUILDINGS,
  roster: DEFAULT_ROSTER,
  timing: DEFAULT_TIMING,
  groups: DEFAULT_GROUPS,
}

const arr = (v: any, fb: any[]) => (Array.isArray(v) ? v : fb)
const num = (v: any, fb: number) => (typeof v === 'number' && isFinite(v) ? v : fb)
const obj = (v: any, fb: any) => (v && typeof v === 'object' && !Array.isArray(v) ? v : fb)

/**
 * Merge a stored (possibly partial, possibly junk) settings blob over the defaults.
 * Anything missing or the wrong shape falls back to today's hardcoded behaviour.
 */
// Settings saved BEFORE a flag existed in code must not silently lose it: unknown/undefined flags
// fall back to the code default for that building id. Explicit false always wins.
const DEFAULT_VENDOR_BY_ID: Record<string, VendorBuilding> = {}
for (const d of DEFAULT_VENDOR_BUILDINGS) DEFAULT_VENDOR_BY_ID[d.id] = d
function flag(v: any, key: 'untracked' | 'noBreezeway'): boolean {
  if (v && v[key] === true) return true
  if (v && v[key] === false) return false
  const d = DEFAULT_VENDOR_BY_ID[String(v && v.id)]
  return !!(d && d[key])
}

export function mergePresets(stored: any): OpsPresets {
  const s = obj(stored, {})
  const r = obj(s.roster, {})
  const t = obj(s.timing, {})
  const g = obj(s.groups, {})
  const cm = obj(t.cleanMinutes, {})
  return {
    vendorBuildings: arr(s.vendorBuildings, DEFAULT_VENDOR_BUILDINGS)
      .filter((v: any) => v && typeof v.id === 'string')
      .map((v: any) => ({
        id: String(v.id),
        // A settings row saved before the vendor had a name still carries the building's own label.
        // Nobody renamed it to that on purpose, so the code default (Garden) wins; any label a
        // person actually typed is kept.
        label: (String(v.id) === 'botanica' && /^botanica$/i.test(String(v.label || '').trim()))
          ? 'Garden' : String(v.label || v.id),
        terms: arr(v.terms, []).map((x: any) => String(x)).filter(Boolean),
        wordTerms: arr(v.wordTerms, []).map((x: any) => String(x)).filter(Boolean),
        enabled: v.enabled !== false,
        untracked: flag(v, 'untracked'),
        noBreezeway: flag(v, 'noBreezeway'),
        // A settings row saved before assignTo existed keeps the code default for its building.
        assignTo: typeof v.assignTo === 'string' ? (v.assignTo.trim() || undefined)
          : DEFAULT_VENDOR_BUILDINGS.find(d => d.id === String(v.id))?.assignTo,
        company: typeof v.company === 'string' ? (v.company.trim() || undefined)
          : DEFAULT_VENDOR_BUILDINGS.find(d => d.id === String(v.id))?.company,
        inHouseFrom: typeof v.inHouseFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.inHouseFrom) ? v.inHouseFrom
          : DEFAULT_VENDOR_BUILDINGS.find(d => d.id === String(v.id))?.inHouseFrom,
      })),
    roster: {
      teams: obj(r.teams, DEFAULT_ROSTER.teams),
      nonCleaners: obj(r.nonCleaners, DEFAULT_ROSTER.nonCleaners),
      rate: obj(r.rate, DEFAULT_ROSTER.rate),
      growth: num(r.growth, DEFAULT_ROSTER.growth),
    },
    timing: {
      deadlineMin: num(t.deadlineMin, DEFAULT_TIMING.deadlineMin),
      atRiskMin: num(t.atRiskMin, DEFAULT_TIMING.atRiskMin),
      auditDueDays: num(t.auditDueDays, DEFAULT_TIMING.auditDueDays),
      longStayNights: num(t.longStayNights, DEFAULT_TIMING.longStayNights),
      areaRadiusKm: num(t.areaRadiusKm, DEFAULT_TIMING.areaRadiusKm),
      cleanMinutes: {
        studio: num(cm.studio, DEFAULT_TIMING.cleanMinutes.studio),
        two: num(cm.two, DEFAULT_TIMING.cleanMinutes.two),
        threePlus: num(cm.threePlus, DEFAULT_TIMING.cleanMinutes.threePlus),
        unknown: num(cm.unknown, DEFAULT_TIMING.cleanMinutes.unknown),
      },
    },
    groups: {
      parents: arr(g.parents, DEFAULT_GROUPS.parents).map((x: any) => String(x)).filter(Boolean),
      oasisUnits: arr(g.oasisUnits, DEFAULT_GROUPS.oasisUnits).map((x: any) => String(x)).filter(Boolean),
      aliases: obj(g.aliases, DEFAULT_GROUPS.aliases),
      lux: arr(g.lux, DEFAULT_GROUPS.lux).map((x: any) => String(x)).filter(Boolean),
      north: arr(g.north, DEFAULT_GROUPS.north).map((x: any) => String(x)).filter(Boolean),
      skip: arr(g.skip, DEFAULT_GROUPS.skip).map((x: any) => String(x)).filter(Boolean),
    },
  }
}
