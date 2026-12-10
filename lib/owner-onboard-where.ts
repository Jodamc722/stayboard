// HOW THE ONBOARDING EMAILS NAME THE HOME (Jon, 2026-12-09: "audit the email the way it came in for 9 units").
// TVLTL's 9 Surfside units came out as "the listing for Surfside, unit Surfside 1 is written": one unit named, the
// property said twice, the rest of the units missing. Every owner email and the team's handoff now name the home
// from here: one unit ("Surfside 1", "Elser, unit 4"), or all of them ("your 9 units at Surfside").
// Pure, no imports, so the plain-node tests load it.

type Home = { unit: string; bedrooms?: number; bathrooms?: number; guests?: number }
type Rec = { attach: { property: string; unitLabel: string }; home: Home | null; more?: Home[] }

export type Where = {
  /** units on the link (0 while the home is not filled in) */
  n: number
  /** more than one unit */
  many: boolean
  /** "Surfside 1" · "Elser, unit 4" · "9 units at Surfside" · "2023 Miami Road, 6 units (2023/1 to 2023/6)" */
  where: string
  /** for a subject line: "Surfside 1" · "Surfside, 9 units" */
  subject: string
  /** "home" or "homes" */
  noun: string
  /** each unit's name, in order: "Surfside 1", "Surfside 2", … */
  labels: string[]
  /** the units in one line: "Surfside 1 to 9" when they run in order, else "A, B and C" */
  range: string
  /** TO OWNERS, HOMES (Hospitality, 2026-12-09): "9 homes at Surfside"; one unit as `where` */
  ownerWhere: string
  /** to owners, in a subject: "Surfside, 9 homes" */
  ownerSubject: string
  /** the property alone, as owners know it: "Surfside" ('' when unknown) */
  place: string
  /** the range without the property said again: "1 to 9" */
  shortRange: string
}

const clean = (s: string) => String(s || '').replace(/\s+/g, ' ').trim()

/** A link's unit label in a sentence: "4" -> "Unit 4", but a count stays a count: "2 units" -> "2 units", never "Unit 2 units". */
export function unitPhrase(label: string, word = 'Unit'): string {
  const l = clean(label)
  if (!l) return ''
  return /\bunits\b/i.test(l) ? l : word + ' ' + l
}

/** One unit, its property not said twice: ("Surfside", "Surfside 1") → "Surfside 1"; ("Elser", "4") → "Elser, unit 4". */
export function oneUnit(property: string, unit: string): string {
  const p = clean(property), u = clean(unit)
  if (!u) return p
  if (!p) return /\bunits?\b/i.test(u) ? u : 'unit ' + u
  if (u.toLowerCase().includes(p.toLowerCase())) return u
  return p + ', ' + (/\bunits?\b/i.test(u) ? u : 'unit ' + u)
}

/** "A", "A and B", "A, B and C"; a run with one prefix and numbers in order → "Surfside 1 to 9". */
export function unitRange(labels: string[]): string {
  const xs = labels.map(clean).filter(Boolean)
  if (xs.length >= 3) {
    const m = xs.map(x => x.match(/^(.*?)(\d+)$/))
    if (m.every(Boolean)) {
      const pre = m[0]![1], nums = m.map(x => Number(x![2]))
      if (m.every(x => x![1] === pre) && nums.every((v, i) => i === 0 || v === nums[i - 1] + 1)) return `${xs[0]} to ${nums[nums.length - 1]}`
    }
  }
  if (xs.length <= 1) return xs[0] || ''
  return xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]
}

/** The owner-facing forms, from the team's. */
function forOwners(w: Omit<Where, 'ownerWhere' | 'ownerSubject' | 'shortRange' | 'place'>, property: string, count: number): Where {
  const p = clean(property)
  const shortRange = p && w.range.toLowerCase().startsWith(p.toLowerCase() + ' ') ? w.range.slice(p.length + 1) : w.range
  return { ...w, ownerWhere: w.many ? `${count} homes at ${p || 'your property'}` : w.where, ownerSubject: w.many ? (p ? `${p}, ${count} homes` : `${count} homes`) : w.subject, shortRange, place: p }
}

export function homeWhere(r: Rec): Where {
  const property = clean(r.attach?.property)
  const units = r.home ? [r.home, ...(r.more || [])] : []
  const n = units.length
  // the first unit's own label, else the link's ("Surfside 1"); later units their own, else their place
  const labels = units.map((u, i) => {
    const own = clean(u.unit) || (i === 0 && n > 1 && !/\bunits\b/i.test(clean(r.attach?.unitLabel)) ? clean(r.attach?.unitLabel) : '')
    const name = own || String(i + 1)
    return /^\d+[a-z]?$/i.test(name) ? 'Unit ' + name : name
  })
  if (n > 1) {
    return forOwners({ n, many: true, where: `${n} units at ${property || 'your property'}`, subject: property ? `${property}, ${n} units` : `${n} units`, noun: 'homes', labels, range: unitRange(labels) }, property, n)
  }
  // not filled in yet, but the link says how many ("6 units (2023/1 to 2023/6)")
  const said = Number((clean(r.attach?.unitLabel).match(/^(\d+)\s+units\b/i) || [])[1] || 0)
  if (said > 1) return forOwners({ n, many: true, where: `${said} units at ${property || 'your property'}`, subject: property ? `${property}, ${said} units` : `${said} units`, noun: 'homes', labels: [], range: (clean(r.attach.unitLabel).match(/\((.*)\)/) || [])[1] || '' }, property, said)
  const one = oneUnit(property, clean(r.attach?.unitLabel) || clean(units[0]?.unit))
  return forOwners({ n, many: false, where: one, subject: one, noun: 'home', labels: n ? [one] : [], range: one }, property, n)
}
