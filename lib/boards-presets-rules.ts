// ROLE AND MARKET PRESETS FOR MY BOARD — the rules (Jon, 2026-12-12: "we should have some presets for different roles
// and different market areas so like Guillermo's my board should be based on Broward and West Palm. Yoslenis's board
// should be based on Miami. Karla should be based on both. Bernadette based on both but more so customer service /
// guest experience"). Pure, importing only other client-safe rules, so the page, the server and plain node
// (lib/__tests__/boards-presets.test.mjs) all read one copy.
//
// A PRESET = a role + one or more markets, set by an admin (lib/boards-presets applyPreset), stored on the person's
// My board as settings.preset. The person cannot change their own role or markets (lib/boards-rules cleanSettings keeps
// the stored preset and ignores one sent by the person); they still edit their areas and turn sources on and off.
//
// What a preset adds to the "Lighthouse work" source (lib/boards-sources syncWork), on top of the person's own
// Breezeway tasks, glitches and approvals, which are unchanged:
//   field / ops   for their markets: late Breezeway tasks, cleans and inspections nobody has today and tomorrow, and
//                 glitches that have no owner or are past their due date;
//   guest         across its markets: open guest issues (glitches), low reviews still owed a reply, guests waiting on a
//                 reply in the inbox, reservation emails still to send to a building. Refunds waiting approval come
//                 from the existing approvals path, admins only. No field roll-ups;
//   leadership    a light view: late tasks, glitches with no owner or late, low reviews, guests waiting.
// ROLLED UP, NEVER ONE CARD PER ITEM: one card per market per day per kind ('lh:mkt:<market>:<kind>:<day>'), like the
// Breezeway clean day cards. A new day is a new card, yesterday's closes by itself, and one finished by the person
// stays finished for that day only. Every card names its market. No guest name, no door code, no money figure on any
// card: units, categories, stages, stars and counts only.
import { MARKETS, KNOWN_BUILDINGS, buildingOf, isVendorManaged, marketLabel, marketOf, type Market } from './segments'
import { glitchMarket } from './glitch-market'
import { WORK_PREFIX, bwIsMine, glitchIsMine, type BwTask, type Glitch, type SourceCard } from './boards-sources-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const low = (v: unknown) => str(v).trim().toLowerCase()
const oneLine = (v: unknown, n: number) => str(v).replace(/\s+/g, ' ').trim().slice(0, n)

// ── Roles ───────────────────────────────────────────────────────────────────────────────────────
export type PresetRole = 'field' | 'ops' | 'guest' | 'leadership'
/** What a role's board reads for its markets. */
export type Feed = 'late' | 'unassigned' | 'glitches' | 'guestIssues' | 'reviews' | 'waiting' | 'notices'
export type RoleDef = {
  key: PresetRole; label: string; hint: string; areas: string[]
  /** The sources a preset turns on. Email only when the person has connected Google; money never comes from a preset. */
  sources: { gmail: boolean; slack: boolean; work: boolean }
  feeds: Feed[]
}
export const PRESET_ROLES: RoleDef[] = [
  { key: 'field', label: 'Field coordinator', hint: 'Late Breezeway tasks, cleans and inspections nobody has, glitches with no owner or late.',
    areas: ['Cleans', 'Inspections', 'Maintenance', 'Supplies'], sources: { gmail: false, slack: true, work: true }, feeds: ['late', 'unassigned', 'glitches'] },
  { key: 'ops', label: 'Operations manager', hint: 'The field view for the markets, plus owners and vendors as areas.',
    areas: ['Cleans', 'Inspections', 'Maintenance', 'Owners', 'Vendors'], sources: { gmail: true, slack: true, work: true }, feeds: ['late', 'unassigned', 'glitches'] },
  { key: 'guest', label: 'Guest experience', hint: 'Open guest issues, low reviews owed a reply, guests waiting on a reply, reservation emails to send.',
    areas: ['Guest issues', 'Reviews', 'Refunds', 'Reservations'], sources: { gmail: true, slack: true, work: true }, feeds: ['guestIssues', 'reviews', 'waiting', 'notices'] },
  { key: 'leadership', label: 'Leadership', hint: 'A light view of each market: late tasks, glitches with no owner, low reviews, guests waiting.',
    areas: ['Ops', 'Guests', 'Owners', 'Team', 'Growth'], sources: { gmail: true, slack: true, work: true }, feeds: ['late', 'glitches', 'reviews', 'waiting'] },
]
export const roleDef = (k: unknown): RoleDef | null => PRESET_ROLES.find(r => r.key === low(k)) || null

// ── Markets ─────────────────────────────────────────────────────────────────────────────────────
export { MARKETS }
export type { Market }
/** A market as people say it: 'Miami', 'broward', 'North', 'West Palm Beach', 'WPB', 'Palm Beach'. */
export function marketFrom(v: unknown): Market | null {
  const s = low(v).replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!s) return null
  if (s === 'miami' || s === 'miami dade' || s === 'dade') return 'Miami'
  if (s === 'broward' || s === 'fort lauderdale' || s === 'ft lauderdale') return 'Broward'
  if (s === 'north' || s === 'wpb' || s === 'west palm' || s === 'west palm beach' || s === 'palm beach') return 'North'
  return null
}
/** The markets a preset covers, in the app's order. 'all', 'both' or 'every' is all three. Unknown words are dropped. */
export function cleanMarkets(v: unknown): Market[] {
  const raw = Array.isArray(v) ? v : str(v).split(/[,;/]+/)
  if (raw.some(x => /^(all|both|every|everything)$/.test(low(x)))) return MARKETS.slice()
  const got = new Set(raw.map(marketFrom).filter(Boolean) as Market[])
  return MARKETS.filter(m => got.has(m))
}
export const allMarkets = (ms: Market[]) => MARKETS.every(m => ms.includes(m))
/** "Broward and West Palm Beach", "all markets". */
export function marketsLabel(ms: Market[]): string {
  if (!ms.length) return 'no market'
  if (allMarkets(ms)) return 'all markets'
  const l = ms.map(marketLabel)
  return l.length === 1 ? l[0] : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]
}

// ── The stored preset ───────────────────────────────────────────────────────────────────────────
export type Preset = { role: PresetRole; markets: Market[]; setBy: string; setByName: string; setAt: string }
/** A preset as stored, or null when it is not a usable one (no role, no market). */
export function cleanPreset(v: unknown): Preset | null {
  if (!v || typeof v !== 'object') return null
  const p = v as any
  const r = roleDef(p.role)
  const markets = cleanMarkets(p.markets)
  if (!r || !markets.length) return null
  const setBy = low(p.setBy)
  return {
    role: r.key, markets,
    setBy: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(setBy) ? setBy.slice(0, 120) : '',
    setByName: oneLine(p.setByName, 40) || (setBy ? setBy.split('@')[0] : ''),
    setAt: /^\d{4}-\d{2}-\d{2}T/.test(str(p.setAt)) ? str(p.setAt).slice(0, 40) : '',
  }
}
/** Same role and the same markets: applying it again changes nothing. */
export const samePreset = (a: Pick<Preset, 'role' | 'markets'> | null | undefined, b: Pick<Preset, 'role' | 'markets'> | null | undefined) =>
  !!a && !!b && a.role === b.role && a.markets.join(',') === b.markets.join(',')
/** One line for the person's own settings: "Field coordinator · Broward and West Palm Beach · set by Jon". */
export function presetLine(p: Preset | null | undefined): string {
  if (!p) return ''
  return (roleDef(p.role)?.label || p.role) + ' · ' + marketsLabel(p.markets) + (p.setByName ? ' · set by ' + p.setByName : '')
}

/**
 * The areas after a preset: every area the board has stays (cards may be filed under it), and the role's areas that are
 * missing are added after them, matched by name without case. At most 12, as cleanAreas keeps.
 */
export function mergeAreaNames(have: { name: string }[], role: PresetRole): string[] {
  const out = have.map(a => str(a.name)).filter(Boolean)
  for (const n of roleDef(role)?.areas || []) if (out.length < 12 && !out.some(x => low(x) === low(n))) out.push(n)
  return out.slice(0, 12)
}
/** The sources a preset turns on. It never turns one off, never turns on money, and email only with Google connected. */
export function presetSources(role: PresetRole, googleConnected: boolean): { gmail?: true; slack?: true; work?: true } {
  const s = roleDef(role)?.sources
  const out: { gmail?: true; slack?: true; work?: true } = {}
  if (!s) return out
  if (s.work) out.work = true
  if (s.slack) out.slack = true
  if (s.gmail && googleConnected) out.gmail = true
  return out
}

// ── Which market a unit is in ───────────────────────────────────────────────────────────────────
export type ListingRow = { id: string | number; nickname?: string | null; title?: string | null; building?: string | null; address_city?: string | null }
export type HomeRow = { home_id: string | number; reference_property_id?: string | null; name?: string | null }
export type UnitInfo = { name: string; market: Market; vendor: boolean }
export type UnitIndex = { listings: Record<string, UnitInfo>; homes: Record<string, { name: string; listingId: string | null }> }
/** A building we know by name (lib/segments), never a guess: a name with no known building has no market here. */
export function knownMarketOf(name: unknown): Market | null {
  const b = buildingOf(null, str(name))
  return KNOWN_BUILDINGS.find(k => k.label === b)?.market || null
}
/** Listings carry building and city, so their market is the app's own (marketOf). Breezeway homes point at a listing. */
export function unitIndex(listings: ListingRow[], homes: HomeRow[]): UnitIndex {
  const ix: UnitIndex = { listings: {}, homes: {} }
  for (const l of listings || []) {
    const id = str(l?.id)
    if (!id) continue
    const name = str(l.nickname || l.title) || 'Unit'
    ix.listings[id] = { name, market: marketOf(l.building, l.address_city, name), vendor: isVendorManaged(l.building, name) }
  }
  for (const h of homes || []) {
    const id = str(h?.home_id)
    if (id) ix.homes[id] = { name: str(h.name), listingId: str(h.reference_property_id) || null }
  }
  return ix
}
export type Placed = { market: Market | null; name: string; vendor: boolean }
/** A Breezeway task's unit: its listing (reference_property_id, or its home's), else a known building in the home's name. */
export function taskUnit(t: { home_id?: unknown; reference_property_id?: unknown }, ix: UnitIndex): Placed {
  const home = ix.homes[str(t.home_id)]
  const lid = str(t.reference_property_id) || home?.listingId || ''
  const l = lid ? ix.listings[lid] : undefined
  if (l) return { market: l.market, name: home?.name || l.name, vendor: l.vendor }
  const name = home?.name || ''
  return { market: knownMarketOf(name), name, vendor: isVendorManaged(null, name) }
}
/** A unit by listing id, else by its name (the glitch rule in lib/glitch-market), else a known building in the name. */
export function listingUnit(listingId: unknown, unit: unknown, ix: UnitIndex): Placed {
  const l = ix.listings[str(listingId)]
  if (l) return { market: l.market, name: l.name, vendor: l.vendor }
  const name = oneLine(unit, 60)
  const m = (glitchMarket({ listing_id: null, unit: name }, ix.listings) as Market | null) || knownMarketOf(name)
  return { market: m, name, vendor: isVendorManaged(null, name) }
}

// ── The cards ───────────────────────────────────────────────────────────────────────────────────
export const MARKET_PREFIX = WORK_PREFIX + 'mkt:'
/** 'Miami' → 'miami'; null (a unit with no market) → 'other'. */
const mkey = (m: Market | null) => (m ? m.toLowerCase() : 'other')
export const marketKey = (m: Market | null, kind: string, day: string) => MARKET_PREFIX + mkey(m) + ':' + kind + ':' + day
/** The market as written on a card. */
const mname = (m: Market | null) => (m ? marketLabel(m) : 'units with no market')
const dayLabel = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many)
const listOf = (xs: string[], max = 12) => { const u = Array.from(new Set(xs.filter(Boolean))); return u.length ? u.slice(0, max).join('; ') + (u.length > max ? `; and ${u.length - max} more` : '') : null }
/**
 * Which markets' items a board gets: its own markets; a unit with no market only on a board that covers every market,
 * so nothing falls through, and nobody with one market sees another's.
 */
export function wantsMarket(ms: Market[], m: Market | null): boolean {
  return m ? ms.includes(m) : allMarkets(ms)
}
function byMarket<T>(items: T[], at: (x: T) => Market | null, ms: Market[]): [Market | null, T[]][] {
  const g = new Map<Market | null, T[]>()
  for (const x of items) { const m = at(x); if (wantsMarket(ms, m)) g.set(m, [...(g.get(m) || []), x]) }
  const order = (m: Market | null) => (m ? MARKETS.indexOf(m) : 9)
  return Array.from(g.entries()).sort((a, b) => order(a[0]) - order(b[0]))
}

const TASK_CLOSED = new Set(['finished', 'closed', 'deleted', 'cancelled', 'canceled'])
export type MarketTask = BwTask & { reference_property_id?: string | null }
const openTask = (t: MarketTask) => !TASK_CLOSED.has(low(t.status))
export const isUnassigned = (t: MarketTask) => !str(t.assignee_id) && !(Array.isArray(t.assignees) && t.assignees.some((a: any) => str(a?.id)))
export const isCleanOrInspection = (t: MarketTask) => /clean|housekeep|inspect/i.test(str(t.type_department)) || /\b(clean|inspection|inspect)\b/i.test(str(t.name))

/**
 * LATE BREEZEWAY TASKS, one card per market for today: open tasks scheduled before today, not the person's own (those
 * have their own cards), and not in a building an outside vendor cleans (the vendor never closes its tasks, so they
 * would read late forever).
 */
export function lateCards(tasks: MarketTask[], ix: UnitIndex, ms: Market[], today: string, bwId: string | null): SourceCard[] {
  const late = tasks.filter(t => openTask(t) && /^\d{4}-\d{2}-\d{2}/.test(str(t.scheduled_date)) && str(t.scheduled_date).slice(0, 10) < today && !(bwId && bwIsMine(t, bwId)))
    .map(t => ({ t, u: taskUnit(t, ix) })).filter(x => !x.u.vendor)
  return byMarket(late, x => x.u.market, ms).map(([m, xs]) => {
    xs.sort((a, b) => str(a.t.scheduled_date).localeCompare(str(b.t.scheduled_date)))
    return {
      key: marketKey(m, 'late', today), title: plural(xs.length, 'late Breezeway task', 'late Breezeway tasks') + ' · ' + mname(m),
      notes: listOf(xs.map(x => oneLine(x.t.name, 50) + (x.u.name ? ' · ' + oneLine(x.u.name, 40) : '') + ' (since ' + dayLabel(str(x.t.scheduled_date).slice(0, 10)) + ')')),
      due_on: today, summary: null, links: [{ id: 'bw', label: 'Cleaning schedule', url: '/schedule' }], src: 'Breezeway · ' + mname(m), bucket: 'high',
    } as SourceCard
  })
}
/** CLEANS AND INSPECTIONS NOBODY HAS, one card per market per day, today and tomorrow. Vendor buildings left out. */
export function unassignedCards(tasks: MarketTask[], ix: UnitIndex, ms: Market[], today: string): SourceCard[] {
  const out: SourceCard[] = []
  for (const day of [today, addDays(today, 1)]) {
    const open = tasks.filter(t => openTask(t) && str(t.scheduled_date).slice(0, 10) === day && isUnassigned(t) && isCleanOrInspection(t))
      .map(t => ({ t, u: taskUnit(t, ix) })).filter(x => !x.u.vendor)
    for (const [m, xs] of byMarket(open, x => x.u.market, ms)) {
      out.push({
        key: marketKey(m, 'open', day), title: plural(xs.length, 'clean or inspection', 'cleans or inspections') + ' with nobody on ' + (day === today ? 'today' : 'tomorrow') + ' · ' + mname(m),
        notes: listOf(xs.map(x => oneLine(x.t.name, 50) + (x.u.name ? ' · ' + oneLine(x.u.name, 40) : ''))),
        due_on: day, summary: null, links: [{ id: 'bw', label: 'Cleaning schedule', url: '/schedule' }], src: 'Breezeway · ' + mname(m), bucket: day === today ? 'high' : 'inbox',
      })
    }
  }
  return out
}

export type MarketGlitch = Glitch & { listing_id?: string | number | null }
const GLITCH_CLOSED = new Set(['closed', 'done', 'resolved'])
const stage = (g: Glitch) => oneLine(g.status, 30).replace(/_/g, ' ')
const what = (g: Glitch) => oneLine(g.category || g.glitch_type || 'Guest issue', 50)
const due = (g: Glitch) => (/^\d{4}-\d{2}-\d{2}/.test(str(g.due_date)) ? str(g.due_date).slice(0, 10) : null)
const urgent = (g: Glitch) => /urgent|high|p1/i.test(str(g.priority))
/**
 * GLITCHES WITH NO OWNER OR LATE, one card per market for today (field, ops, leadership). The person's own glitches
 * have their own cards and are left out. Built from the category and the unit only: never the guest's name or the overview.
 */
export function glitchGapCards(glitches: MarketGlitch[], ix: UnitIndex, ms: Market[], today: string, me: { bwId: string | null; name: string | null }): SourceCard[] {
  const gaps = glitches.filter(g => !GLITCH_CLOSED.has(low(g.status)) && !glitchIsMine(g, me.bwId, me.name))
    .map(g => ({ g, unassigned: !str(g.assignee).trim() && !str(g.assignee_person_id), late: !!due(g) && due(g)! < today }))
    .filter(x => x.unassigned || x.late).map(x => ({ ...x, u: listingUnit(x.g.listing_id, x.g.unit, ix) }))
  return byMarket(gaps, x => x.u.market, ms).map(([m, xs]) => ({
    key: marketKey(m, 'glitches', today), title: plural(xs.length, 'glitch needs', 'glitches need') + ' an owner or is late · ' + mname(m),
    notes: listOf(xs.map(x => what(x.g) + (x.u.name ? ' · ' + oneLine(x.u.name, 40) : '') + ' (' + [x.unassigned ? 'no owner' : '', x.late ? 'late since ' + dayLabel(due(x.g)!) : ''].filter(Boolean).join(', ') + ')')),
    due_on: today, summary: null, links: [{ id: 'glitch', label: 'Glitches', url: '/glitches' }], src: 'Glitches · ' + mname(m), bucket: xs.some(x => urgent(x.g)) ? 'high' : 'med',
  } as SourceCard))
}
/** OPEN GUEST ISSUES, one card per market for today (guest experience). Category, unit and stage only. */
export function guestIssueCards(glitches: MarketGlitch[], ix: UnitIndex, ms: Market[], today: string, me: { bwId: string | null; name: string | null }): SourceCard[] {
  const open = glitches.filter(g => !GLITCH_CLOSED.has(low(g.status)) && !glitchIsMine(g, me.bwId, me.name)).map(g => ({ g, u: listingUnit(g.listing_id, g.unit, ix) }))
  return byMarket(open, x => x.u.market, ms).map(([m, xs]) => {
    xs.sort((a, b) => Number(urgent(b.g)) - Number(urgent(a.g)))
    return {
      key: marketKey(m, 'guest-issues', today), title: plural(xs.length, 'open guest issue', 'open guest issues') + ' · ' + mname(m),
      notes: listOf(xs.map(x => what(x.g) + (x.u.name ? ' · ' + oneLine(x.u.name, 40) : '') + ' (' + stage(x.g) + ')')),
      due_on: today, summary: null, links: [{ id: 'glitch', label: 'Glitches', url: '/glitches' }], src: 'Glitches · ' + mname(m), bucket: xs.some(x => urgent(x.g)) ? 'high' : 'med',
    } as SourceCard
  })
}

/** A review owed a reply: low stars (3 or fewer of 5), no reply, not dismissed or removed, from the last 30 days. */
export type ReviewRow = { id: string | number; listing_id?: string | null; rating?: number | string | null; has_reply?: boolean | null; dismissed?: boolean | null; removed_at?: string | null; created_at?: string | null }
export const LOW_STARS = 3
export const isLowUnanswered = (r: ReviewRow) => !r.has_reply && !r.dismissed && !r.removed_at && r.rating != null && str(r.rating) !== '' && Number.isFinite(Number(r.rating)) && Number(r.rating) <= LOW_STARS
/** LOW REVIEWS OWED A REPLY, one card per market for today. Stars and unit only: never the review's words or the guest. */
export function reviewCards(rows: ReviewRow[], ix: UnitIndex, ms: Market[], today: string): SourceCard[] {
  const low3 = rows.filter(isLowUnanswered).map(r => ({ r, u: listingUnit(r.listing_id, null, ix) }))
  return byMarket(low3, x => x.u.market, ms).map(([m, xs]) => {
    xs.sort((a, b) => Number(a.r.rating) - Number(b.r.rating))
    return {
      key: marketKey(m, 'reviews', today), title: plural(xs.length, 'low review needs', 'low reviews need') + ' a reply · ' + mname(m),
      notes: listOf(xs.map(x => Math.round(Number(x.r.rating) * 10) / 10 + '★' + (x.u.name ? ' · ' + oneLine(x.u.name, 40) : '') + (str(x.r.created_at) ? ' (' + dayLabel(str(x.r.created_at).slice(0, 10)) + ')' : ''))),
      due_on: today, summary: null, links: [{ id: 'reviews', label: 'Reviews', url: '/reviews' }], src: 'Reviews · ' + mname(m), bucket: xs.some(x => Number(x.r.rating) <= 2) ? 'high' : 'med',
    } as SourceCard
  })
}

/** A guest thread whose last message is the guest's (lib/response-times awaitingSet, the inbox's own rule). */
export type WaitingRow = { conversation_id: string; listing_id: string | null; overdue: boolean }
/** GUESTS WAITING ON A REPLY, one card per market for today. A count and the units: the inbox has the rest. */
export function waitingCards(rows: WaitingRow[], ix: UnitIndex, ms: Market[], today: string): SourceCard[] {
  const xs0 = rows.map(r => ({ r, u: listingUnit(r.listing_id, null, ix) }))
  return byMarket(xs0, x => x.u.market, ms).map(([m, xs]) => {
    const late = xs.filter(x => x.r.overdue).length
    return {
      key: marketKey(m, 'waiting', today), title: plural(xs.length, 'guest is', 'guests are') + ' waiting on a reply · ' + mname(m),
      notes: (late ? late + ' past the reply-by time. ' : '') + (listOf(xs.map(x => x.u.name)) || ''),
      due_on: today, summary: null, links: [{ id: 'inbox', label: 'Inbox', url: '/inbox' }], src: 'Inbox · ' + mname(m), bucket: late ? 'high' : 'med',
    } as SourceCard
  })
}

/** A reservation email owed to a building's front desk (reservation_notices). property_id is the building's slug. */
export type NoticeRow = { id: string; property_id?: string | null; listing_id?: string | null; unit_no?: string | null; arrival_date?: string | null; sent_at?: string | null; deleted_at?: string | null; portal?: boolean }
/** RESERVATION EMAILS TO SEND, arrivals up to tomorrow, one card per market for today. Building, unit and day only. */
export function noticeCards(rows: NoticeRow[], ix: UnitIndex, ms: Market[], today: string): SourceCard[] {
  const tomorrow = addDays(today, 1)
  const open = rows.filter(r => !r.sent_at && !r.deleted_at && str(r.arrival_date).slice(0, 10) <= tomorrow).map(r => {
    const l = ix.listings[str(r.listing_id)]
    const m = l ? l.market : knownMarketOf(r.property_id) || knownMarketOf(r.unit_no)
    const bld = buildingOf(r.property_id, null) || oneLine(r.property_id, 30)
    return { r, m, name: l?.name || [bld, oneLine(r.unit_no, 12)].filter(Boolean).join(' ') }
  })
  return byMarket(open, x => x.m, ms).map(([m, xs]) => ({
    key: marketKey(m, 'notices', today), title: plural(xs.length, 'reservation email', 'reservation emails') + ' to send · ' + mname(m),
    notes: listOf(xs.map(x => x.name + ' (' + (x.r.portal ? 'register in the building portal, ' : '') + 'arrives ' + (str(x.r.arrival_date).slice(0, 10) === today ? 'today' : str(x.r.arrival_date).slice(0, 10) === tomorrow ? 'tomorrow' : dayLabel(str(x.r.arrival_date).slice(0, 10))) + ')')),
    due_on: today, summary: null, links: [{ id: 'notices', label: 'Reservation emails', url: '/reservation-emails' }], src: 'Front desk · ' + mname(m), bucket: 'high',
  } as SourceCard))
}

export type PresetInput = {
  today: string; ix: UnitIndex; me: { bwId: string | null; name: string | null }
  tasks?: MarketTask[]; glitches?: MarketGlitch[]; reviews?: ReviewRow[]; waiting?: WaitingRow[]; notices?: NoticeRow[]
}
/** Every market card a preset adds, for the feeds its role reads. A feed whose rows were not given adds nothing. */
export function presetCards(p: Preset | null | undefined, x: PresetInput): SourceCard[] {
  const r = p ? roleDef(p.role) : null
  if (!p || !r || !p.markets.length) return []
  const out: SourceCard[] = []
  const f = new Set(r.feeds)
  if (f.has('late') && x.tasks) out.push(...lateCards(x.tasks, x.ix, p.markets, x.today, x.me.bwId))
  if (f.has('unassigned') && x.tasks) out.push(...unassignedCards(x.tasks, x.ix, p.markets, x.today))
  if (f.has('glitches') && x.glitches) out.push(...glitchGapCards(x.glitches, x.ix, p.markets, x.today, x.me))
  if (f.has('guestIssues') && x.glitches) out.push(...guestIssueCards(x.glitches, x.ix, p.markets, x.today, x.me))
  if (f.has('reviews') && x.reviews) out.push(...reviewCards(x.reviews, x.ix, p.markets, x.today))
  if (f.has('waiting') && x.waiting) out.push(...waitingCards(x.waiting, x.ix, p.markets, x.today))
  if (f.has('notices') && x.notices) out.push(...noticeCards(x.notices, x.ix, p.markets, x.today))
  // One card per key, whatever happens upstream.
  const seen = new Set<string>()
  return out.filter(c => !seen.has(c.key) && !!seen.add(c.key))
}
/** Which shared reads a preset needs this sweep. */
export const feedsOf = (p: Preset | null | undefined): Set<Feed> => new Set(p ? roleDef(p.role)?.feeds || [] : [])
