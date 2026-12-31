// PREVENTATIVE CADENCES — the jobs that come due on a clock, not on a checkout.
//
// Jon, 2026-08-26: "Next big thing we want to do is push suggestions per day of tasks that should
// be done, battery changes, deep clean ac, filter change, Deep Cleaning (every 6 months), etc.
// This suggestion should be based on staff working, based on the locations they are at, vacancies,
// checkouts, etc." And then the constraint that decides the whole design:
//
//   "we cant have 200 tasks just auto populate, you get that right?"
//
// Yes. There are ~200 units and a handful of cadences each, so on any given morning several hundred
// jobs are technically due. A list of several hundred is a list nobody works — we already have one
// of those (see lib/vacant-work), and it does not get worked. So this file answers ONLY the first
// of the three questions the engine asks:
//
//   1. WHAT IS DUE          — here. Per unit, per cadence, from real completion history.
//   2. WHAT IS POSSIBLE TODAY — lib/suggestions.ts (vacancy, arrival, the window it needs).
//   3. WHO COULD ACTUALLY DO IT — lib/suggestions.ts (who is already working in that building).
//
// Being due earns a job nothing on its own. It earns a place in the ranking.
//
// ── WHERE "LAST DONE" COMES FROM ────────────────────────────────────────────────────────────────
// Nowhere new. A completed Breezeway task whose name matches the cadence's `match` pattern IS the
// record that the job was done. That means the ledger is the same one the field team already keeps
// by closing their tasks — there is no second system to maintain, and a cadence starts working the
// day somebody names a task sensibly. It also means a cadence with a careless pattern will read
// the wrong history, which is why `match` is editable and testable in settings rather than buried.
//
// ── OVERRIDE OVER DEFAULTS ──────────────────────────────────────────────────────────────────────
// Same contract as lib/task-categories.ts: the CODE owns the defaults, the
// stored value is an override, and they are merged on read. A cadence added in code appears without
// anyone editing settings; clearing the override restores exactly what shipped.
export const CADENCE_KEY = 'preventative_cadences'

export type CadenceDef = {
  key: string
  /** What the created task is called. Also what people read in the suggestion. */
  label: string
  /** How often it comes due, in days. */
  everyDays: number
  /** Breezeway department the task is filed under. */
  dept: 'maintenance' | 'housekeeping' | 'inspection'
  /** Regex (source, case-insensitive) matched against task names to find when it was last done. */
  match: string
  /** Can this be done with a guest in the unit? Most cannot. */
  needsVacant: boolean
  /** Clear days the job realistically needs. A one-night gap is not a deep clean. */
  needsDays: number
  /** Rough duration, minutes — used to stop one person being handed six hours of extras. */
  minutes: number
  /** 'off' = ignore entirely. 'suggest' = propose it. 'auto' = create it without asking. */
  mode: 'off' | 'suggest' | 'auto'
  /** A unit never before recorded as having had this done: treat as due, or leave alone? */
  seedIfNever: boolean
  /**
   * OPTIONAL EQUIPMENT GATE. Only units whose amenities match this pattern are eligible.
   *
   * Jon, 2026-08-27: "AC Filter change is for units only with central ac, we need to check
   * amenities etc." A monthly filter change proposed against a unit with a mini-split or a window
   * unit is not merely wasted — it is the kind of wrong suggestion that teaches people the whole
   * band is noise, and this list only works while people trust it.
   *
   * Empty means every unit. A unit with NO amenities recorded at all is never quietly assumed to
   * qualify: it is excluded and COUNTED, so "we cannot tell" reads differently from "it does not
   * have one" — the settings screen prints both.
   */
  requiresAmenity?: string
  /**
   * OPTIONAL BUILDING SCOPE. When non-empty, only units in these buildings are eligible. Buildings
   * are the natural unit of equipment — a tower is plumbed and ducted one way throughout — so this
   * is a handful of choices rather than two hundred.
   */
  scopeBuildings?: string[]
  /** Individual units, for the ones that do not follow their building. */
  scopeUnits?: string[]
  /**
   * NOT OURS AT THESE BUILDINGS (Jon, 2026-12-08: "17west ac filters are done by a vendor, not
   * something we do"). The job exists there, but somebody else does it — the building or its
   * vendor — so for these buildings it is never due, never suggested and never booked for our
   * team. The opposite of scopeBuildings: that list says "only here", this one says "not here",
   * and it wins when a building is on both.
   */
  skipBuildings?: string[]
  /**
   * "THIS CADENCE DOES NOTHING UNTIL SOMEBODY SAYS WHERE IT APPLIES."
   *
   * Set on cadences whose equipment cannot be read from any data we hold. The engine skips them and
   * reports them as INERT, by name, so an unanswered question stays visible instead of looking like
   * a cadence that simply never comes due. Silence is the failure mode this flag exists to prevent.
   */
  needsScope?: boolean
  /**
   * THE SUCCESSOR RULE (Jon, 2026-09-28: "once a task is completed, it creates the next task and
   * manages that for the next 6 months"). When a task matching this cadence is COMPLETED, the next
   * one is put on the ledger for completed + everyDays, and created in Breezeway `leadDays` before
   * it is due (on the unit's best workable day when it needs the unit empty). Missed = it rides
   * forward. Off = the cadence only ever shows up as a daily suggestion, as before.
   */
  successor?: boolean
  /** How many days ahead of next-due the successor task is created. */
  leadDays?: number
  /**
   * ONE JOB PER BUILDING, not per unit (Jon, 2026-09-28: exterior pressure washing, vendor pest
   * control). The ledger still tracks it per unit — the building's units share the completion —
   * but the successor is created once per building, on its first unit, never twenty times.
   */
  perBuilding?: boolean
  /**
   * EQUIPMENT RULE (Jon, 2026-09-28): 'central' = central A/C units only, 'mini-split' = mini-splits
   * only, 'window' = window / PTAC only, 'non-central' = mini-splits AND window / wall units (Jon,
   * 2026-10-03: "mini splits and wall units deep cleaned every 6 months"), 'any' = every unit. The type per unit is inferred and
   * overridable in Settings → Cadences → Equipment (lib/unit-equipment). A unit still unknown is
   * excluded from a specific rule and counted, never assumed.
   */
  equipment?: 'any' | 'central' | 'mini-split' | 'window' | 'non-central'
  /**
   * APPROVAL BEFORE IT IS BOOKED (Jon, 2026-10-07: "some of it should be approved so that we can
   * coordinate properly, and some of it should be automated"). Emails; any ONE of them approves a
   * request on the Upkeep page (admins always can). A cadence with approvers never auto-creates —
   * due → requested → approved → task. Empty = no approval step.
   */
  approvers?: string[]
  /**
   * RIDES THE DEPARTURE (Jon, 2026-10-07: "filter changes ride on departure cleans. No approval
   * needed; the task is created against the departure"). A due job is booked for the unit's next
   * checkout day, so the tech is there when the cleaner is, and the guest is not.
   */
  ridesDeparture?: boolean
  /**
   * THE FOLLOW-ON (Jon, 2026-10-07: "once the A/C is cleaned there has to be a touch-up clean by
   * housekeeping afterwards"). When a task matching this cadence is completed, this second task is
   * created `offsetDays` later for the department named.
   */
  followOn?: { label: string; dept: 'maintenance' | 'housekeeping' | 'inspection'; offsetDays: number; minutes: number }
  /**
   * WHAT THE OWNER IS BILLED (Jon, 2026-10-07): 'cleaning_fee' = the unit's Guesty cleaning fee once
   * more (a deep clean on a $125 unit bills $125 extra — the departure clean is already charged);
   * 'flat' = a fixed amount. Salato is +$300 flat (flatByBuilding). Printed on the task so the person
   * doing it and the person billing it read the same number.
   */
  billing?: { kind: 'cleaning_fee' | 'flat' | 'none'; times?: number; flat?: number; flatByBuilding?: Record<string, number> }
  /**
   * WHO GETS IT (Jon, 2026-11-02: "auto assign team … assign by buildings / units if needed").
   * Breezeway names. `team` is the program's default; a `teamBy` rule for the unit, else for its
   * building, wins over it. Empty everywhere = the old behaviour (whoever is already going there,
   * else the market supervisor).
   */
  team?: string[]
  teamBy?: TeamRule[]
  /**
   * ONLY ONCE IT IS DUE (Jon, 2026-12-31: "it should just be auto assigned once it has three month
   * mark in lighthouse so that way it's not just creating a bunch of tasks"). A job that rides the
   * departure is normally booked up to a week before it is due. With this on, nothing is made before
   * the due day; from that day on the one job is booked on a day that suits the unit's stays
   * (lib/pm-rider).
   */
  atMark?: boolean
  /**
   * ONE JOB PER FRONT DOOR. A unit that is also sold as part of a pair or a whole house ("115/116",
   * "101 FULL") is one set of locks, so only one of its listings carries this job (lib/unit-doors).
   */
  onePerDoor?: boolean
  /** What to do, printed on the task for the person doing it. */
  howTo?: string
}

export type TeamRule = { kind: 'building' | 'unit'; ref: string; label: string; names: string[] }

/** The team for one unit: its unit rule, else its building's rule, else the program default. Null = no team set. */
export function teamFor(c: Pick<CadenceDef, 'team' | 'teamBy'>, listingId: string, building: string | null | undefined, unitName?: string | null): string[] | null {
  const rules = c.teamBy || []
  const u = rules.find(r => r.kind === 'unit' && r.ref === listingId && r.names.length)
  if (u) return u.names
  const b = String(building || '').trim().toLowerCase()
  const br = b ? rules.find(r => r.kind === 'building' && r.ref.trim().toLowerCase() === b && r.names.length) : null
  if (br) return br.names
  // The building's name may be only in the unit's name ("101/1 Lucerne - STU" is filed under "101"):
  // read the same way as a program's building list. Only when the caller passes the unit's name.
  if (unitName) {
    const nr = rules.find(r => r.kind === 'building' && r.names.length && inBuildingList([r.ref], [building, unitName]))
    if (nr) return nr.names
  }
  return c.team && c.team.length ? c.team : null
}

export type CadenceCfg = {
  /** Master switch. Off until somebody turns it on — same contract as task automation. */
  enabled: boolean
  /** Hard ceiling on suggestions produced in a day, across every cadence and unit. THE cap. */
  dailyCap: number
  /** Never suggest more than this many jobs against one unit on one day. */
  perUnitCap: number
  /** Never pile more than this many extra minutes onto one person's day. */
  perPersonMinutes: number
  /**
   * Only suggest work in a building where somebody from that department is already working today.
   * This is the proximity rule, and it is the difference between a plan and a wish: a filter change
   * in a building nobody is visiting is a drive, not a spare twenty minutes.
   */
  requireStaffOnSite: boolean
  /** How overdue a job must be before it may break the proximity rule. 0 disables the escape. */
  escapeAfterDays: number
  cadences: CadenceDef[]
  updatedAt?: string
  updatedBy?: string | null
}

// ── THE SHIPPED CADENCES ────────────────────────────────────────────────────────────────────────
// Intervals Jon named directly are commented as such; the rest are ordinary trade practice and are
// meant to be argued with in settings, which is where they can now be changed.
// Jon, 2026-10-07: "Approvers: Carlo, Alberto, Jon, Guillermo, or Yoslenis. Any one of them." Names
// are matched to Lighthouse users by first name when no email is listed (Settings → Cadences).
/**
 * MAY THIS JOB BLOCK THE UNIT IN GUESTY? (Jon, 2026-11-11: "never block, only blocks should for PM /
 * deep clean".) Only a PM audit or a deep clean — the shipped ones by key, a page-made one by its name.
 * Every other job (A/C filters, batteries, coil and mini-split cleans, dryer vents, water heaters…)
 * is still scheduled on a good day, empty if it needs it, but never takes the unit off sale.
 */
export function canBlock(c: Pick<CadenceDef, 'key' | 'label'>): boolean {
  if (c.key === 'pm_audit' || c.key === 'deep_clean') return true
  const l = String(c.label || '')
  if (/filter|batter|a\/?c\b|hvac|coil|split|dryer|water heater|pest|pressure/i.test(l)) return false
  return /\bPM\b|preventive|preventative|deep\s*clean/i.test(l)
}

export const DEEP_CLEAN_APPROVERS = ['jon@stay-hospitality.com', 'carlo', 'alberto', 'guillermo', 'yoslenis']
export const DEFAULT_CADENCES: CadenceDef[] = [
  {
    // Jon, 2026-08-26: "Ac deep cleans should be every 6 months." Split in two on 2026-10-03 (Jon:
    // "Mini splits and wall units deep cleaned every 6 months, Central AC coils cleaned every 6
    // months"): the central system's coil clean here, the ductless units' deep clean below. Same
    // clock, different equipment, different job — and the Upkeep page counts them apart.
    key: 'ac_deep', label: 'Central A/C coil clean', everyDays: 182, dept: 'maintenance', equipment: 'central',
    match: '(a\\/?c|air ?con|hvac|air ?handler).*(deep|coil|blower|sanit)|deep clean.*(a\\/?c|hvac)|coil clean',
    needsVacant: true, needsDays: 1, minutes: 120, mode: 'suggest', seedIfNever: true,
    // Jon, 2026-10-07: approval, because the touch-up clean afterwards has to be coordinated.
    approvers: DEEP_CLEAN_APPROVERS, followOn: { label: 'Touch-up clean after A/C deep clean', dept: 'housekeeping', offsetDays: 0, minutes: 60 },
    // Jon, 2026-12-08: 17 West manages the coil clean itself, like the filters.
    skipBuildings: ['17WEST'],
  },
  {
    key: 'ac_split_clean', label: 'Mini-split / wall unit deep clean', everyDays: 182, dept: 'maintenance', equipment: 'non-central',
    match: '(mini ?split|wall unit|ptac|window unit|ductless|split).*(deep|clean|sanit|coil)|deep clean.*(split|wall unit|ptac)',
    needsVacant: true, needsDays: 1, minutes: 90, mode: 'suggest', seedIfNever: true,
    approvers: DEEP_CLEAN_APPROVERS, followOn: { label: 'Touch-up clean after A/C deep clean', dept: 'housekeeping', offsetDays: 0, minutes: 60 },
  },
  {
    // MONTHLY, AND CENTRAL SYSTEMS ONLY (Jon, 2026-08-27: "AC Filter change is for units only with
    // central ac, we need to check amenities etc.").
    //
    // THE AMENITY CHECK WAS TRIED AND IT CANNOT ANSWER THIS. Measured against the live portfolio on
    // 2026-08-27: 232 units carry the amenity "Air conditioning" and NOT ONE carries any variant of
    // "central" — the other climate strings recorded anywhere are "Heating" (30) and "Ceiling fan"
    // (22). Guesty's amenity vocabulary simply does not distinguish a central system from a
    // mini-split or a PTAC, so a pattern gate here matched zero units and quietly switched the whole
    // cadence off. A cadence that silently matches nothing is worse than one that is openly
    // unconfigured, so this ships as the latter.
    //
    // `needsScope` means: inert, and SAYING SO, until somebody picks the buildings. Buildings are
    // the right grain — a tower is ducted one way throughout — and it is a handful of choices.
    //
    // Thirty days, not ninety, because a central return in a coastal rental that turns over every
    // few days is a dirty filter for two months out of three on a quarterly cycle.
    // 35 days (Jon, 2026-10-03: "ac filter change for central ac done every 35 days").
    key: 'ac_filter', label: 'A/C filter change (central A/C)', everyDays: 35, dept: 'maintenance',
    // Jon, 2026-09-28: central units only — a mini-split's filter is rinsed at every departure
    // clean; its coils are the 6-month job (A/C deep clean, below, every kind). The central list
    // now comes from the equipment inference (lib/unit-equipment), so this is no longer inert;
    // buildings or units can still be picked to narrow it.
    //
    // ANY FILTER EXCEPT THE ONES THAT ARE NOT THE A/C (audit 2026-09-28). This was bare 'filter',
    // so a water, shower or fridge filter change reset the A/C filter clock. A plain "Filter change
    // 3B" still counts — that is how the team names the A/C job — but a filter NAMED for something
    // else ("water filter", "fridge filter", "range hood filter") does not. Only the word right in
    // front of "filter" decides, so "A/C filter + check for water leak" still counts.
    match: '^(?!.*\\b(water|shower|shower ?head|fridge|refrigerator|ice ?maker|faucet|sink|pool|vacuum|dryer|lint|hood|coffee|brita|pitcher|dishwasher)\\s+filter).*filter',
    equipment: 'central', scopeBuildings: [], scopeUnits: [],
    // 17 West's filters are changed by a vendor, not by us (Jon, 2026-12-08).
    skipBuildings: ['17WEST'],
    // A filter is fifteen minutes and a step stool. It does not need an empty unit, but it is far
    // less awkward in one, so it is ranked below the jobs that genuinely need the window.
    // AUTOMATED, ON THE DEPARTURE (Jon, 2026-10-07): booked for the unit's next checkout, no approval.
    needsVacant: false, needsDays: 0, minutes: 15, mode: 'auto', seedIfNever: true, ridesDeparture: true,
  },
  {
    // Jon, 2026-09-28: "Door lock batteries" (and the smoke detectors while the ladder is out).
    key: 'batteries', label: 'Door lock & smoke batteries', everyDays: 365, dept: 'maintenance',
    match: 'batter(y|ies)',
    // The one job whose failure locks a guest out at midnight. Doable around a guest at a pinch.
    needsVacant: false, needsDays: 0, minutes: 20, mode: 'suggest', seedIfNever: true,
    // Capri and Lucerne have their own 90-day program, right below.
    skipBuildings: ['Capri', 'Lucerne'],
  },
  {
    // CAPRI AND LUCERNE, EVERY THREE MONTHS (Jon, 2026-12-31). Counted per unit from its last finished
    // change. Nothing exists in Breezeway until a unit reaches the mark; then one job is made and
    // assigned to the program's team (set in Settings, not here).
    //
    // The pattern wants a CHANGE of batteries. A guest-reported dead lock, a battery delivery or a
    // remote-only swap is not the round, and must neither restart the clock nor stand in for the job.
    key: 'batteries_capri_lucerne', label: 'Lock & smoke batteries (Capri/Lucerne, 90 days)', everyDays: 90, dept: 'housekeeping',
    match: '^(?!.*(glitch|guest reported|package|deliver))(?!(?!.*(lock|smoke)).*remote).*((replace|change|swap)\\w*\\s+((all|the|door|lock|smoke)\\s+)*batter|smoke batteries)',
    scopeBuildings: ['Capri', 'Lucerne'], scopeUnits: [],
    needsVacant: true, needsDays: 0, minutes: 20, mode: 'auto', seedIfNever: true,
    ridesDeparture: true, atMark: true, onePerDoor: true,
    howTo: 'Replace the batteries in the door lock, the smoke alarm and the remotes.',
  },
  {
    key: 'deep_clean', label: 'Deep clean', everyDays: 182, dept: 'housekeeping',
    // Deliberately NOT matching 'departure clean' — the turnover is not a deep clean.
    match: '(deep|detail|spring) clean',
    needsVacant: true, needsDays: 2, minutes: 240, mode: 'suggest', seedIfNever: true,
    // Jon, 2026-10-07: approval first; billed at the unit's cleaning fee once more; Salato +$300 at a departure.
    approvers: DEEP_CLEAN_APPROVERS, billing: { kind: 'cleaning_fee', times: 1, flatByBuilding: { Salato: 300 } },
  },
  // ── JON'S LIST, 2026-09-28 ──────────────────────────────────────────────────────────────────
  // "Deep cleans, PM audits, deep clean of AC, filter changes / coil clean, door lock batteries,
  // exterior pressure washing for some buildings, pest control (in house), pest control (vendor),
  // every unit inspected every 45–60 days." Intervals he did not name are ordinary practice and are
  // meant to be changed in Settings → Cadences.
  {
    // Every unit walked on a clock. Any completed inspection resets it — a quality inspection after
    // a bad review, a pre-arrival walk, a plain unit check — so the clock measures "when did a
    // supervisor last stand in this unit", which is the question. 50 sits inside "45–60".
    //
    // NOT THE STRIP (audit 2026-09-28). Broward's "Strip & Walkthrough: Linens, Trash, & Report"
    // rides every checkout and says "walkthrough", so an open strip read as an inspection already
    // booked for the unit and the suggestion for a real one was held back. A strip is linen and
    // trash, not a supervisor standing in the unit.
    key: 'unit_inspection', label: 'Unit inspection (every 45–60 days)', everyDays: 50, dept: 'inspection',
    match: '^(?!.*strip).*(inspect|unit check|walk.?through)',
    needsVacant: false, needsDays: 0, minutes: 45, mode: 'suggest', seedIfNever: true,
  },
  {
    // FF&E AUDIT (Jon, 2026-10-03: the Upkeep page tracks "FFE audits"). The walk-through of the
    // furniture, fixtures and equipment in /ffe. Its completion is recorded there (ffe_unit_status)
    // as well as by any Breezeway task named for it; lib/pm-calendar reads both.
    key: 'ffe_audit', label: 'FF&E audit', everyDays: 365, dept: 'inspection',
    match: 'ff ?& ?e|ffe|furnish(ing|ed)? audit|fixture',
    needsVacant: false, needsDays: 0, minutes: 60, mode: 'suggest', seedIfNever: true, successor: false,
  },
  {
    // The maintenance walk: every system checked against a checklist, work orders raised from it.
    key: 'pm_audit', label: 'PM audit', everyDays: 90, dept: 'maintenance',
    match: 'pm audit|preventive|preventative|maintenance audit|maintenance check',
    needsVacant: true, needsDays: 1, minutes: 90, mode: 'suggest', seedIfNever: true,
  },
  {
    key: 'pest_inhouse', label: 'Pest control (in house)', everyDays: 90, dept: 'maintenance',
    // Our own spray / bait pass. A vendor visit is its own cadence below and does not count here.
    match: '^(?!.*(vendor|orkin|terminix|truly|exterminat)).*(pest|spray|bait|roach|bug treat)',
    needsVacant: false, needsDays: 0, minutes: 25, mode: 'suggest', seedIfNever: true,
  },
  {
    // The contract exterminator. Building-level, and only where there is a contract: pick the
    // buildings in Settings; one task per building per visit.
    key: 'pest_vendor', label: 'Pest control (vendor)', everyDays: 90, dept: 'maintenance',
    match: 'pest control.*(vendor|visit)|exterminat|orkin|terminix|truly nolen',
    needsScope: true, scopeBuildings: [], scopeUnits: [], perBuilding: true,
    needsVacant: false, needsDays: 0, minutes: 30, mode: 'suggest', seedIfNever: false,
  },
  {
    // Exterior only, some buildings only (Jon). Building-level; pick the buildings in Settings.
    key: 'pressure_wash', label: 'Exterior pressure washing', everyDays: 180, dept: 'maintenance',
    match: 'pressure wash|power wash',
    needsScope: true, scopeBuildings: [], scopeUnits: [], perBuilding: true,
    needsVacant: false, needsDays: 0, minutes: 180, mode: 'suggest', seedIfNever: false,
  },
  {
    key: 'dryer_vent', label: 'Dryer vent clean', everyDays: 365, dept: 'maintenance',
    match: 'dryer (vent|duct)|lint',
    needsVacant: true, needsDays: 1, minutes: 45, mode: 'suggest', seedIfNever: false,
  },
  {
    key: 'water_heater', label: 'Water heater flush', everyDays: 365, dept: 'maintenance',
    match: 'water heater|hot water tank|anode',
    needsVacant: true, needsDays: 1, minutes: 60, mode: 'suggest', seedIfNever: false,
  },
]

export const CADENCE_DEFAULTS: CadenceCfg = {
  // ON BY DEFAULT, AND SAFE BECAUSE OF WHAT "ON" MEANS HERE.
  //
  // Jon, 2026-08-27: "I also don't see where the suggestions are." They were switched off, because
  // every other automation in this app ships off — but those automations CREATE things, and off is
  // the right default for a thing that acts on its own. This one only ever SHOWS a short list until
  // somebody clicks Add: every cadence ships as 'suggest', none as 'auto', so nothing is created
  // without a human. A feature that has to be discovered in settings before it can be judged is a
  // feature nobody judges. Setting any cadence to 'auto' is still an explicit, owner-only act.
  enabled: true,
  // SIX. Not sixty, and not "however many are due". A coordinator can look at six extra jobs, decide
  // on them in a minute, and still run the day. This is the number that keeps the promise.
  dailyCap: 6,
  perUnitCap: 1,
  perPersonMinutes: 90,
  requireStaffOnSite: true,
  escapeAfterDays: 60,
  cadences: DEFAULT_CADENCES,
}

const isObj = (v: any) => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: any, fb: number, lo: number, hi: number) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : fb
}
// An EMPTY array is a real answer — "scoped to nothing yet" — so it must survive rather than fall
// back to the default the way an absent value does.
/**
 * Is this unit in a building the program is NOT ours at? `names` is everything the unit is known by:
 * its building, its roll-up, its own name. Letters and digits only are compared, so "17 West",
 * "17WEST" and "17west" are one building; a unit name counts by the part before its first dash
 * ("17WEST - 517 - 2BR" is 17WEST). Whole names only: "Eden" never matches "Edenroc".
 */
export function skipsBuilding(skip: string[] | null | undefined, names: (string | null | undefined)[]): boolean {
  return inBuildingList(skip, names)
}

/**
 * Is a unit in one of these buildings? By its building, its bucket or its name: the whole value or the part
 * before its first dash ("17WEST - 517"), spacing and case ignored, and — for a named building of 3+ letters —
 * that name as a whole word anywhere in the unit name (2026-12-30: Lucerne units read "101/1 Lucerne - STU"
 * with building "101", and "Capri 109/110" has building "Capri 109", so a Capri/Lucerne program never saw them).
 * Whole words only: "Eden" never matches "Edenroc".
 */
export function inBuildingList(list: string[] | null | undefined, names: (string | null | undefined)[]): boolean {
  if (!Array.isArray(list) || !list.length) return false
  const norm = (x: any) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const want = list.map(norm).filter(Boolean)
  if (!want.length) return false
  const words = list.map(w => String(w || '').trim()).filter(w => (w.match(/[a-z]/gi) || []).length >= 3)
    .map(w => new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*') + '($|[^a-z0-9])', 'i'))
  for (const n of names) {
    if (!n) continue
    const whole = norm(n), head = norm(String(n).split(/\s+[-–—]\s+/)[0])
    if (want.some(w => w === whole || w === head)) return true
    if (words.some(re => re.test(String(n)))) return true
  }
  return false
}

/** Does this program NAME this unit's building, or the unit itself, in its scope? No scope = false. */
export function isScopedTo(c: Pick<CadenceDef, 'scopeBuildings' | 'scopeUnits'>, listingId: string, names: (string | null | undefined)[]): boolean {
  const norm = (x: any) => String(x || '').trim().toLowerCase()
  return inBuildingList(c.scopeBuildings, names) || (c.scopeUnits || []).some(u => u === listingId || names.some(n => !!n && norm(u) === norm(n)))
}
/**
 * The match order for ONE UNIT: a program scoped to the unit comes before a portfolio-wide one with
 * the same words. Without it, "Replace batteries" at Capri was read as the yearly program (first in
 * the list), so the 90-day program never saw its own jobs. A unit no program is scoped to keeps the
 * order it was given.
 */
export function orderForUnit<T>(order: T[], defOf: (x: T) => Pick<CadenceDef, 'scopeBuildings' | 'scopeUnits'>, listingId: string, names: (string | null | undefined)[]): T[] {
  const mine = order.filter(x => isScopedTo(defOf(x), listingId, names))
  return mine.length ? mine.concat(order.filter(x => mine.indexOf(x) < 0)) : order
}

const strList = (v: any, fb: string[] | undefined): string[] | undefined => {
  if (!Array.isArray(v)) return fb
  return v.map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, 400)
}
const txt = (v: any, fb: string, max: number) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : fb

// SHIPPED PATTERNS THAT WERE LATER TIGHTENED. The settings screen saves the WHOLE resolved config,
// so a stored override carries every cadence's `match` exactly as it shipped on the day somebody
// pressed Save — nobody chose it, it simply came along. A stored pattern equal to one of these is
// read as "not overridden" and takes today's default; a pattern somebody actually typed is kept.
const SUPERSEDED_MATCH: Record<string, string[]> = {
  unit_inspection: ['inspect|unit check|walk.?through|walkthrough'],
  ac_filter: ['filter'],
  // As first saved from the settings page: every task with the word "battery" counted.
  batteries_capri_lucerne: ['batter(y|ies)'],
  ac_deep: ['(a\\/?c|air ?con|hvac|mini ?split).*(deep|coil|blower|sanit)|deep clean.*(a\\/?c|hvac|split)'],
}
// Same idea for the other fields that shipped one way and were changed on Jon's word (2026-10-03):
// a stored value equal to the OLD shipped value came along with a Save, not from a decision.
const SUPERSEDED_FIELDS: Record<string, Partial<Record<'everyDays' | 'label' | 'equipment' | 'needsScope', any[]>>> = {
  // needsScope: the filter cadence shipped INERT ("pick the buildings") before the equipment
  // inference existed; a saved config still carries that true, which left the Upkeep page's filter
  // tile reading "no buildings picked yet" against 112 known central units (2026-10-03).
  ac_filter: { everyDays: [30], needsScope: [true] },
  ac_deep: { label: ['A/C deep clean (coils)', 'A/C deep clean'], equipment: ['any'] },
}
const superseded = (key: string, field: 'everyDays' | 'label' | 'equipment' | 'needsScope', v: any) => ((SUPERSEDED_FIELDS[key] || {})[field] || []).indexOf(v) >= 0

/**
 * THE ORDER TASK NAMES ARE MATCHED IN: programs made on the Upkeep page FIRST, then the shipped ones
 * in their own order (2026-11-09/10 audit).
 *
 * Every reader of task history is "first match wins". A program made on the page is matched by its
 * own name, anchored ("^\\s*Quarterly inspection"), and its tasks are named exactly that — but the
 * shipped patterns are loose ("inspect", "filter", "deep clean") and sat first in the list, so the
 * new program's finished task reset the generic clock instead of its own, and its open task was
 * filed as the generic program's duplicate. One rule, used by lib/pm-calendar, lib/suggestions and
 * lib/pm-dedupe so the three cannot disagree. The stored order (what settings shows) is untouched.
 */
export const isPageMadeMatch = (match: any): boolean => String(match ?? '').startsWith('^\\s*')
export function matchOrder<T extends { match: string }>(cads: T[]): T[] {
  return cads.filter(c => isPageMadeMatch(c.match)).concat(cads.filter(c => !isPageMadeMatch(c.match)))
}

/** A pattern that does not compile is worse than no pattern — it would read every task as a match. */
export function cadenceRe(src: string): RegExp | null {
  try { return new RegExp(src, 'i') } catch { return null }
}
export function patternOk(src: string): boolean {
  return !!src && !!cadenceRe(src)
}

/**
 * Merge a stored override over the shipped defaults.
 *
 * Cadences are matched BY KEY. A shipped cadence the override does not mention keeps its shipped
 * settings; a shipped cadence the override edits takes the edits; a cadence the operator invented
 * is kept as-is; a stored key that no longer exists in code is dropped rather than resurrected.
 */
export function resolveCadences(raw: any): CadenceCfg {
  const d = CADENCE_DEFAULTS
  if (!isObj(raw)) return { ...d, cadences: DEFAULT_CADENCES.map(c => ({ ...c })) }

  const stored: Record<string, any> = {}
  const invented: any[] = []
  if (Array.isArray(raw.cadences)) {
    const shipped = new Set(DEFAULT_CADENCES.map(c => c.key))
    for (const c of raw.cadences.slice(0, 40)) {
      if (!isObj(c)) continue
      const key = txt(c.key, '', 32).toLowerCase().replace(/[^a-z0-9_]/g, '')
      if (!key) continue
      if (shipped.has(key)) stored[key] = c
      else invented.push({ ...c, key })
    }
  }

  const one = (base: CadenceDef, o: any): CadenceDef => {
    const typed = txt(o?.match, base.match, 200)
    const match = (SUPERSEDED_MATCH[base.key] || []).indexOf(typed) >= 0 ? base.match : typed
    return {
      key: base.key,
      label: superseded(base.key, 'label', o?.label) ? base.label : txt(o?.label, base.label, 60),
      everyDays: superseded(base.key, 'everyDays', Number(o?.everyDays)) ? base.everyDays : num(o?.everyDays, base.everyDays, 1, 3650),
      dept: /housekeep|clean/.test(String(o?.dept || '')) ? 'housekeeping'
        : /inspect/.test(String(o?.dept || '')) ? 'inspection'
          : /maint/.test(String(o?.dept || '')) ? 'maintenance' : base.dept,
      // A broken pattern falls back to the shipped one rather than matching everything.
      match: patternOk(match) ? match : base.match,
      needsVacant: o?.needsVacant == null ? base.needsVacant : o.needsVacant === true,
      needsDays: num(o?.needsDays, base.needsDays, 0, 30),
      minutes: num(o?.minutes, base.minutes, 5, 600),
      mode: o?.mode === 'off' ? 'off' : o?.mode === 'auto' ? 'auto' : o?.mode === 'suggest' ? 'suggest' : base.mode,
      seedIfNever: o?.seedIfNever == null ? base.seedIfNever : o.seedIfNever === true,
      // An empty string is a real edit — it means "drop the equipment gate" — so it must survive
      // the usual "falsy falls back to the default" rule that applies to every other field.
      requiresAmenity: typeof o?.requiresAmenity === 'string'
        ? (patternOk(o.requiresAmenity.trim()) || !o.requiresAmenity.trim()
          ? o.requiresAmenity.trim().slice(0, 200) : base.requiresAmenity)
        : base.requiresAmenity,
      scopeBuildings: strList(o?.scopeBuildings, base.scopeBuildings),
      scopeUnits: strList(o?.scopeUnits, base.scopeUnits),
      // Not yet saved = the shipped list; saved, even empty, is the answer.
      skipBuildings: (strList(o?.skipBuildings, base.skipBuildings) || []).slice(0, 60),
      needsScope: o?.needsScope == null || superseded(base.key, 'needsScope', o.needsScope) ? !!base.needsScope : o.needsScope === true,
      successor: o?.successor == null ? (base.successor !== false) : o.successor === true,
      leadDays: num(o?.leadDays, base.leadDays ?? 14, 0, 120),
      perBuilding: o?.perBuilding == null ? !!base.perBuilding : o.perBuilding === true,
      approvers: Array.isArray(o?.approvers) ? strList(o.approvers, base.approvers) : base.approvers,
      ridesDeparture: o?.ridesDeparture == null ? !!base.ridesDeparture : o.ridesDeparture === true,
      followOn: isObj(o?.followOn) && typeof o.followOn.label === 'string' && o.followOn.label.trim()
        ? { label: txt(o.followOn.label, '', 80), dept: /housekeep|clean/.test(String(o.followOn.dept || '')) ? 'housekeeping' : /inspect/.test(String(o.followOn.dept || '')) ? 'inspection' : 'maintenance', offsetDays: num(o.followOn.offsetDays, 0, 0, 30), minutes: num(o.followOn.minutes, 60, 5, 600) }
        : (o?.followOn === null ? undefined : base.followOn),
      billing: isObj(o?.billing) && ['cleaning_fee', 'flat', 'none'].includes(String(o.billing.kind))
        ? { kind: o.billing.kind, times: num(o.billing.times, 1, 0, 5), flat: num(o.billing.flat, 0, 0, 100000), flatByBuilding: isObj(o.billing.flatByBuilding) ? o.billing.flatByBuilding : base.billing?.flatByBuilding }
        : base.billing,
      team: Array.isArray(o?.team) ? (strList(o.team, []) || []).slice(0, 12) : base.team,
      teamBy: Array.isArray(o?.teamBy)
        ? (o.teamBy as any[]).filter(r => isObj(r) && (r.kind === 'building' || r.kind === 'unit') && String(r.ref || '').trim()).slice(0, 200)
          .map(r => ({ kind: r.kind, ref: String(r.ref).trim().slice(0, 80), label: txt(r.label, String(r.ref), 80), names: (strList(r.names, []) || []).slice(0, 12) }))
        : base.teamBy,
      atMark: o?.atMark == null ? !!base.atMark : o.atMark === true,
      onePerDoor: o?.onePerDoor == null ? !!base.onePerDoor : o.onePerDoor === true,
      howTo: txt(o?.howTo, base.howTo || '', 300) || undefined,
      equipment: superseded(base.key, 'equipment', o?.equipment) ? (base.equipment || 'any') : ['any', 'central', 'mini-split', 'window', 'non-central'].includes(String(o?.equipment)) ? o.equipment : (base.equipment || 'any'),
    }
  }

  const cadences = DEFAULT_CADENCES.map(base => one(base, stored[base.key]))
  for (const inv of invented) {
    const blank: CadenceDef = {
      key: inv.key, label: inv.key, everyDays: 180, dept: 'maintenance', match: inv.key,
      needsVacant: true, needsDays: 1, minutes: 60, mode: 'suggest', seedIfNever: false,
      requiresAmenity: '', scopeBuildings: [], scopeUnits: [], skipBuildings: [], needsScope: false, successor: true, leadDays: 14, perBuilding: false, equipment: 'any',
    }
    // An invented cadence with an uncompilable pattern is dropped, not silently made to match all.
    const c = one(blank, inv)
    if (patternOk(txt(inv.match, '', 200))) cadences.push(c)
  }

  return {
    // A stored object WITHOUT the switch keeps the shipped default (on). `raw.enabled === true` read
    // a missing key as off, and runPmRecurrence then said "cadences are switched off" and booked
    // no successor — for a switch nobody had touched. An explicit false still turns it off.
    enabled: raw.enabled == null ? d.enabled : raw.enabled === true,
    dailyCap: num(raw.dailyCap, d.dailyCap, 1, 40),
    perUnitCap: num(raw.perUnitCap, d.perUnitCap, 1, 6),
    perPersonMinutes: num(raw.perPersonMinutes, d.perPersonMinutes, 15, 480),
    requireStaffOnSite: raw.requireStaffOnSite !== false,
    escapeAfterDays: num(raw.escapeAfterDays, d.escapeAfterDays, 0, 365),
    cadences,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
  }
}

/** Days between two YYYY-MM-DD dates, positive when `b` is later. */
export function daysBetween(a: string, b: string): number {
  const x = Date.parse(a + 'T12:00:00Z'), y = Date.parse(b + 'T12:00:00Z')
  return Number.isFinite(x) && Number.isFinite(y) ? Math.round((y - x) / 86400000) : 0
}
