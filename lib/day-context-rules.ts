// THE DAY PICTURE FOR ASK AI (Jon 2026-12-17: "the agent is looking at the day"). Pure: what each unit and person
// looks like on one day in one market, a short text version for ONE Haiku call, and the checks that keep the AI's
// draft inside that picture (units and people it names must exist in it). The task guard still has the final say.

export type CtxUnit = { id: string; unit: string; building: string; arriving: boolean; departing: boolean; inHouse: boolean; ownerBlock: boolean; tasks: string[] }
export type CtxPerson = { name: string; onShift: boolean; loadPct: number; freeMin: number; cleans: number }
export type DayContext = { date: string; market: string; units: CtxUnit[]; people: CtxPerson[] }

type Stay = { listingId: string; ci: string; co: string }
type Block = { listingId: string; from: string; to: string; kind: string }

/** One unit's state on `date`: a stay holds nights ci..co-1; checkout day is departing, not in house. */
export function unitDay(id: string, date: string, stays: Stay[], blocks: Block[]) {
  let arriving = false, departing = false, inHouse = false, ownerBlock = false
  for (const s of stays) {
    if (s.listingId !== id) continue
    if (s.ci === date) arriving = true
    if (s.co === date) departing = true
    if (s.ci < date && s.co > date) inHouse = true
  }
  for (const b of blocks) if (b.listingId === id && b.kind === 'owner' && b.from <= date && b.to >= date) ownerBlock = true
  return { arriving, departing, inHouse, ownerBlock }
}

const stateWord = (u: CtxUnit) => [u.inHouse ? 'guest in house' : '', u.ownerBlock ? 'owner block' : '', u.departing ? 'checkout' : '', u.arriving ? 'arrival' : '',
  !u.inHouse && !u.ownerBlock && !u.departing && !u.arriving ? 'vacant' : ''].filter(Boolean).join('+')

/** The day as short lines for the model: one line per unit, one per person. Capped so one call stays small. */
export function contextText(c: DayContext, maxUnits = 160): string {
  const lines = [`Day ${c.date}, market ${c.market}. Units (name | state | tasks already that day):`]
  for (const u of c.units.slice(0, maxUnits)) lines.push(`- ${u.unit} | ${stateWord(u)}${u.tasks.length ? ' | ' + u.tasks.slice(0, 3).join('; ') : ''}`)
  if (c.units.length > maxUnits) lines.push(`(+${c.units.length - maxUnits} more units not listed)`)
  lines.push('People (name | on shift | load):')
  for (const p of c.people.slice(0, 40)) lines.push(`- ${p.name} | ${p.onShift ? 'on shift' : 'off'} | ${p.loadPct}% loaded, ${Math.max(0, Math.round(p.freeMin / 60 * 10) / 10)}h free, ${p.cleans} cleans`)
  return lines.join('\n')
}

/** The rules the model is given on top of the day. */
export const CONTEXT_RULES = [
  'Use ONLY the units and people in the day below. Never name a unit or person that is not listed.',
  'Work that needs an empty unit (strip, deep clean, HK audit, preventive maintenance) goes on vacant units or after checkout; never on "guest in house" or "owner block".',
  'A stayover clean only on "guest in house". A departure clean only on "checkout".',
  'When the person is not named, prefer someone on shift with the most hours free.',
  'Add "units": the unit names you pick (exactly as listed), and "reason": one short sentence.',
].join('\n')

/** Keep the AI's draft inside the day: unit names must match a listed unit, the person must be listed (on shift first). */
export function draftFromContext(c: DayContext, raw: { units?: unknown; person?: unknown }): { unitIds: string[]; unknownUnits: string[]; person: string | null; personNote: string | null } {
  const want = Array.isArray(raw.units) ? raw.units.map(x => String(x || '').trim()).filter(Boolean).slice(0, 60) : []
  const unitIds: string[] = [], unknownUnits: string[] = []
  for (const w of want) {
    const lw = w.toLowerCase()
    const hit = c.units.find(u => u.unit.toLowerCase() === lw) || c.units.find(u => u.unit.toLowerCase().endsWith(' ' + lw))
    if (hit) { if (!unitIds.includes(hit.id)) unitIds.push(hit.id) } else unknownUnits.push(w)
  }
  const pn = String(raw.person || '').trim().toLowerCase()
  let person: string | null = null, personNote: string | null = null
  if (pn) {
    const p = c.people.find(x => x.name.toLowerCase() === pn) || c.people.find(x => x.name.toLowerCase().startsWith(pn) || x.name.toLowerCase().split(/\s+/)[0] === pn.split(/\s+/)[0])
    if (p) { person = p.name; if (!p.onShift) personNote = p.name + ' is not on shift that day.' }
    else personNote = 'Nobody called "' + String(raw.person).slice(0, 60) + '" works in this market that day.'
  }
  return { unitIds, unknownUnits, person, personNote }
}

/** Why a unit was or wasn't a fit that day, in a few words, for the line after its name (Mia 2026-12-17). */
export function unitWhy(u: CtxUnit): string {
  const st = [u.inHouse ? 'guest in house' : '', u.ownerBlock ? 'owner block' : '', u.departing ? 'checkout' : '', u.arriving ? 'arrival' : ''].filter(Boolean)
  if (st.length) return st.join(', ')
  if (u.tasks.length) return 'has ' + u.tasks[0].toLowerCase()
  return 'vacant'
}
/** Who has the most hours free, from the same capacity numbers the Board shows (on shift first). */
export function freest(c: DayContext): CtxPerson | null {
  const on = c.people.filter(p => p.onShift)
  return (on.length ? on : c.people).slice().sort((a, b) => b.freeMin - a.freeMin)[0] || null
}
/** The draft's sentence, written from the data, never by the model: "Picked 3 vacant on 12/18; Luis has the most hours free." */
export function draftReason(c: DayContext, unitIds: string[], person: string | null, personNamed: boolean): string {
  const picked = c.units.filter(u => unitIds.includes(u.id))
  const vacant = picked.filter(u => unitWhy(u) === 'vacant').length
  const md = c.date.slice(5).replace('-', '/')
  const what = picked.length ? 'Picked ' + picked.length + (vacant === picked.length ? ' vacant' : '') + ' on ' + md : 'No units picked for ' + md
  const p = person ? c.people.find(x => x.name === person) : null
  const who = p ? (personNamed ? p.name.split(/\s+/)[0] + ' (' + Math.round(p.freeMin / 6) / 10 + 'h free)' : p.name.split(/\s+/)[0] + ' has the most hours free (' + Math.round(p.freeMin / 6) / 10 + 'h)') : ''
  return what + (who ? '; ' + who : '') + '.'
}

const norm = (x: string) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '')
/** The candidates a request names: its units, else its building, else none (never a blanket list, Jon 2026-12-17).
 *  `all` lets a planned type (strip, departure…) fall back to every unit in the market, where the guard's whitelist
 *  then keeps only the eligible ones. */
export function candidateUnits(c: DayContext, ask: { building?: string | null; units?: readonly string[] }, all: boolean): CtxUnit[] {
  const b = norm(ask.building || '')
  const inB = b ? c.units.filter(u => norm(u.building).includes(b) || b.includes(norm(u.building)) || norm(u.unit).startsWith(b)) : c.units
  const nums = (ask.units || []).map(x => String(x).toLowerCase()).filter(Boolean)
  if (nums.length) return inB.filter(u => nums.some(n => u.unit.toLowerCase() === n || u.unit.toLowerCase().split(/[\s·-]+/).includes(n)))
  if (b) return inB
  return all ? c.units : []
}
/** A person named in the request, against the day's roster: one match, none, or more than one (then ask). */
export function resolvePerson(c: DayContext, name: string | null | undefined): { person: CtxPerson | null; note: string | null } {
  const n = String(name || '').trim().toLowerCase().slice(0, 60)
  if (!n) return { person: null, note: null }
  const exact = c.people.filter(p => p.name.toLowerCase() === n)
  const hits = exact.length ? exact : c.people.filter(p => p.name.toLowerCase().split(/\s+/).some(w => w === n.split(/\s+/)[0]) || p.name.toLowerCase().startsWith(n))
  if (!hits.length) return { person: null, note: 'Nobody called "' + n + '" works in this market that day. Who should do it?' }
  if (hits.length > 1) return { person: null, note: '"' + n + '" could be ' + hits.slice(0, 4).map(p => p.name).join(' or ') + '. Which one?' }
  if (!hits[0].onShift) return { person: null, note: hits[0].name + ' is not on shift that day. Assign anyway, or pick someone on shift?' }
  return { person: hits[0], note: null }
}
/** "Jorge: 3.5h free now, 0.5h after 4 tasks (45m each, estimate)". */
export function hoursAfter(p: CtxPerson, n: number, perTaskMin: number): string {
  const h = (m: number) => Math.round(m / 6) / 10 + 'h'
  const after = p.freeMin - n * perTaskMin
  return p.name.split(/\s+/)[0] + ': ' + h(p.freeMin) + ' free now, ' + (after >= 0 ? h(after) + ' after' : h(-after) + ' over after') + ' ' + n + ' task' + (n === 1 ? '' : 's') + ' (' + perTaskMin + 'm each, estimate)'
}
/** The desk plans today (and tomorrow at most). A request for another day asks to switch. */
export function dateLock(today: string, asked: string): string | null {
  const tomorrow = new Date(Date.parse(today + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10)
  return asked === today || asked === tomorrow ? null : 'This desk plans today and tomorrow. Switch the day to ' + asked + ' to plan it.'
}

/** Which board market a named building belongs to (Miami | Broward | North), from every live unit. Null when no
 *  building matches or it spans markets. Ask AI uses it to move the desk when a building is on another desk. */
export function marketOfBuilding(units: readonly { building: string; unit: string; market: string | null }[], name: string | null | undefined): string | null {
  const b = norm(name || '')
  if (!b) return null
  const hits = units.filter(u => norm(u.building).includes(b) || b.includes(norm(u.building)) || norm(u.unit).startsWith(b))
  const ms = Array.from(new Set(hits.map(u => u.market).filter(Boolean))) as string[]
  return ms.length === 1 ? ms[0] : null
}
