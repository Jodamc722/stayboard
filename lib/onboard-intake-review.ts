// THE INTAKE REVIEW: CHECK A NEW OWNER AGAINST WHAT LIGHTHOUSE KNOWS BEFORE ANY WELCOME IS DRAFTED
// (Jon, 2026-12-10: "need a agent to review it, prep it before sending or putting in draft", after a welcome greeted an
// owner by their title alone and named a building that did not match the address or unit).
//
// The case: a CRM handoff named one of our buildings, but its address was in another city, the unit number did not
// exist there, and the notes named a different building. The intake copied the building as written, and the welcome
// opened "Hi Dr,".
//
// Pure, so it is tested (lib/__tests__/onboard-intake-review.test.mjs). Two kinds of finding:
//   hold: the welcome is NOT drafted. Jon and the salesperson are told what does not match. Nothing is corrected here.
//   note: the welcome is drafted, and the finding is listed in Jon's note next to it.

export type ReviewListing = { nickname: string; building?: string | null; address?: string | null }
export type ReviewOwner = { name: string; email: string; listings: number }
export type ReviewInput = {
  ownerName: string
  ownerEmail: string
  building: string
  address: string
  units: string[]
  fee: number | null
  feeTerms?: string
  /** the raw handoff text: it is searched for another building's name */
  text: string
  /** what the signed agreement itself says, read from the PDF (empty or null when it does not say) */
  agreement?: { ownerName?: string; address?: string; unit?: string; fee?: number | null; feeTerms?: string } | null
  cc: string[]
  /** outside addresses that may be copied: each market's supervisor (Jon confirmed both, 2026-12-10) */
  supervisors?: Record<string, string[]>
  /** the unit's market from its address ('miami', 'broward' or '') */
  area?: string
  listings: ReviewListing[]
  guestyOwners: ReviewOwner[]
}
export type Finding = { level: 'hold' | 'note'; what: string }
export type Review = { greeting: string; findings: Finding[]; hold: boolean }

export const STANDARD_FEE = 15
const COMPANY = /@stay-hospitality\.com$/i
const GENERIC = new Set(['the', 'residences', 'residence', 'hotel', 'building', 'tower', 'towers', 'condo', 'condos', 'condominium', 'apartments', 'apartment', 'apts', 'at', 'of', 'on', 'house', 'suites', 'unit'])
const words = (v: string) => String(v || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
const DIRS: Record<string, string> = { northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw', north: 'n', south: 's', east: 'e', west: 'w' }
const DIR_SHORT = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'])

/** "100 NE 2nd Ave, Miami" -> "100 2nd"; "305 Briny Avenue" -> "305 briny": the house number and the street's own word. */
export function street2(v: string): string {
  const w = words(v).replace(/\b(northeast|northwest|southeast|southwest|north|south|east|west)\b/g, d => DIRS[d]).split(' ')
  const i = w.findIndex(x => /^\d{2,6}$/.test(x))
  if (i < 0) return ''
  const name = w.slice(i + 1).find(x => !DIR_SHORT.has(x))
  return name ? w[i] + ' ' + name : ''
}
/** "Salato Residences" -> "salato"; "The Elser Hotel" -> "elser". */
export function buildingKey(v: string): string {
  return words(v).split(' ').find(x => x && !GENERIC.has(x)) || ''
}
const unitsIn = (nickname: string, key: string) => (words(nickname).match(/\b\d{3,4}\b/g) || []).filter(n => n !== key)

type Bldg = { key: string; name: string; streets: Set<string>; where: string; units: Set<string> }
/** The buildings we run, from the Guesty listings: where each one is and which unit numbers it has. */
export function catalog(listings: ReviewListing[]): Map<string, Bldg> {
  const m = new Map<string, Bldg>()
  for (const l of listings) {
    const key = buildingKey(String(l.building || '').split(/\s+/)[0] || '') || buildingKey(l.nickname)
    if (!key || /^\d+$/.test(key)) continue
    const b = m.get(key) || { key, name: key.charAt(0).toUpperCase() + key.slice(1), streets: new Set<string>(), where: '', units: new Set<string>() }
    const st = street2(l.address || '')
    if (st) b.streets.add(st)
    if (!b.where && l.address) b.where = String(l.address).split(',').slice(0, 2).join(',').trim()
    for (const u of unitsIn(l.nickname, key)) b.units.add(u)
    m.set(key, b)
  }
  return m
}

const TITLE = /^(dr|doctor|mr|mrs|ms|miss|mx|prof|professor|rev|reverend)\.?\s+/i
const TITLE_SHOW: Record<string, string> = { dr: 'Dr', doctor: 'Dr', mr: 'Mr', mrs: 'Mrs', ms: 'Ms', miss: 'Miss', mx: 'Mx', prof: 'Professor', professor: 'Professor', rev: 'Reverend', reverend: 'Reverend' }
/** How the welcome greets the owner: "Dr Sam Rivera" -> "Dr Rivera", "Pat Lee" -> "Pat". Never a bare title. */
export function greetingName(full: string): string {
  const n = String(full || '').trim().replace(/\s+/g, ' ')
  const t = TITLE.exec(n)
  if (t) {
    const rest = n.slice(t[0].length).split(' ').filter(Boolean)
    const last = rest[rest.length - 1] || ''
    return last ? TITLE_SHOW[t[1].toLowerCase()] + ' ' + last : 'there'
  }
  if (/^(dr|doctor|mr|mrs|ms|miss|mx|prof|rev)\.?$/i.test(n)) return 'there'
  return n.split(' ')[0] || 'there'
}
const nameTokens = (v: string) => words(String(v || '').replace(TITLE, '')).split(' ').filter(x => x.length > 1)
/** Same two names in the other order: "Sam Rivera" vs "Rivera Sam". */
export function reversedName(a: string, b: string): boolean {
  const x = nameTokens(a), y = nameTokens(b)
  return x.length >= 2 && y.length >= 2 && x[0] === y[y.length - 1] && x[x.length - 1] === y[0] && x[0] !== x[x.length - 1]
}
/** Buildings the text names: "the Gale Hotel building" -> gale. */
export function buildingsNamed(text: string): { key: string; phrase: string }[] {
  const out: { key: string; phrase: string }[] = []
  const re = /\b([A-Z][A-Za-z'’]+(?:\s+[A-Z][A-Za-z'’]+)?)\s+(Hotel|Building|Residences|Tower|Towers|Condos?|Condominium)\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(String(text || '')))) {
    const key = buildingKey(m[1])
    if (key && !out.some(o => o.key === key)) out.push({ key, phrase: m[0] })
  }
  return out
}
const num = (v: string) => (/\d{3,4}/.exec(String(v || '')) || [''])[0]
const COUNT_WORDS = 'one|two|three|four|five|six|seven|eight|nine|ten|\\d{1,2}'
const COUNT_RE = new RegExp('^\\(?(' + COUNT_WORDS + ')\\)?\\s*(\\(\\d{1,2}\\)\\s*)?(residential\\s+)?(units?|homes?|apartments?|apts?|condos?|doors?)$', 'i')
/** A unit field that holds a count, not a unit: "2 units", "two (2) units". Emails then read "Unit 2 units". */
export function isUnitCount(v: string): boolean {
  return COUNT_RE.test(String(v || '').trim().replace(/\s+/g, ' '))
}

const a0 = (i: ReviewInput) => !!num(i.agreement?.unit || '')
export function reviewIntake(i: ReviewInput): Review {
  const f: Finding[] = []
  const hold = (what: string) => f.push({ level: 'hold', what })
  const note = (what: string) => f.push({ level: 'note', what })
  const cat = catalog(i.listings)
  const bkey = buildingKey(i.building)
  const b = bkey ? cat.get(bkey) : undefined
  const st = street2(i.address)

  // Building against address, both ways.
  if (b && st && b.streets.size && !b.streets.has(st)) hold(`The handoff says ${i.building || b.name} at ${i.address}, but ${b.name} is at ${b.where || Array.from(b.streets).join(' / ')} in Guesty.`)
  if (st) for (const other of Array.from(cat.values())) if (other.key !== bkey && other.streets.has(st)) { hold(`${i.address} is ${other.name} in Guesty, not ${i.building || 'the building named'}.`); break }
  // NO CHECK THAT THE UNIT IS IN GUESTY (Jon, 2026-12-11: "when we sign its likely not a unit in guesty most times…
  // please review and ensure it does not"). A newly signed unit is expected to be missing from Guesty; its listing is
  // made later (the 40-day listing plan). Nothing here holds, notes or words anything about it.
  // A unit field that is a count, not a unit number.
  const counts = i.units.filter(isUnitCount)
  if (counts.length) note(`The unit field says "${counts.join('", "')}", a count, not unit numbers. Get each unit's number before listings are made${a0(i) ? '' : ' (the agreement does not name them either)'}.`)
  // The text naming a different building.
  for (const n of buildingsNamed(i.text)) if (n.key !== bkey) hold(`The handoff mentions "${n.phrase}", but the building field says ${i.building || 'nothing'}.`)

  // The signed agreement against the handoff.
  const a = i.agreement || null
  if (a) {
    // compared by number, written as each side wrote it ("H1101" stays "H1101")
    const au = num(a.unit || '')
    const hs = i.units.filter(u => num(u))
    if (au && hs.length && !hs.map(num).includes(au)) hold(`The agreement is for unit ${String(a.unit).trim()}; the handoff says unit ${hs.join(', ')}.`)
    const ast = street2(a.address || '')
    if (ast && st && ast !== st) hold(`The agreement's address (${a.address}) is not the handoff's (${i.address}).`)
    if (a.fee != null && i.fee != null && a.fee !== i.fee) hold(`The agreement says a ${a.fee}% fee; the handoff says ${i.fee}%.`)
    if (a.ownerName && reversedName(a.ownerName, i.ownerName)) note(`The agreement names the owner "${a.ownerName}"; the handoff says "${i.ownerName}". Check which is the first name.`)
  }
  // The fee.
  const fee = i.fee ?? a?.fee ?? null
  const terms = a?.feeTerms || i.feeTerms || ''
  if (fee != null && fee !== STANDARD_FEE) note(`Management fee ${fee}%, not the standard ${STANDARD_FEE}%${terms ? ': ' + terms : ''}.`)
  // Already an owner in Guesty.
  const em = String(i.ownerEmail || '').toLowerCase()
  const g = em ? i.guestyOwners.find(o => String(o.email || '').toLowerCase() === em) : undefined
  if (g) {
    note(`Already a Guesty owner as "${g.name}", ${g.listings ? `with ${g.listings} listing${g.listings === 1 ? '' : 's'}` : 'with no listings'}.`)
    if (reversedName(g.name, i.ownerName)) note(`Guesty has the name the other way round ("${g.name}").`)
  }
  // Who is copied: the company and the approved supervisors only.
  const sup = i.supervisors || {}
  const areaOfCc = (c: string) => Object.keys(sup).find(k => sup[k].some(x => x.toLowerCase() === c.toLowerCase())) || ''
  const outside = i.cc.filter(c => c && !COMPANY.test(c) && !areaOfCc(c))
  if (outside.length) hold(`Copied outside the company and not on the approved list: ${outside.join(', ')}.`)
  for (const c of i.cc) { const a = areaOfCc(c); if (a && i.area && a !== i.area) hold(`${c} is the ${a} supervisor, but the unit is in ${i.area}.`) }

  const greeting = greetingName(i.ownerName)
  if (TITLE.test(String(i.ownerName || '').trim())) note(`The welcome greets the owner as "${greeting}".`)
  return { greeting, findings: f, hold: f.some(x => x.level === 'hold') }
}

/** The findings as plain lines for an email or the desk. */
export const findingLines = (r: Pick<Review, 'findings'>) => r.findings.map(x => (x.level === 'hold' ? 'Check: ' : 'Note: ') + x.what)
