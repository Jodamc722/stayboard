// OWNERS TO ADD TO THE GUESTY PORTAL, EVERY FRIDAY (Jon, 2026-12-23: "They should be automatic every Friday to add owners
// to their Guesty portal"). Pure rules, no imports: who is still to add, what each one needs, and which day it goes out.
// The reads and the send are lib/guesty-portal-weekly.
//
// HOW AN OWNER COMES OFF THE LIST. Nobody ticks anything. Guesty's owner record carries `active`, its "Enable portal
// access" switch: owners Lighthouse creates (lib/owner-portal-auto) start with it off, and every owner who has ever signed
// in has it on (checked on all 58 owners, 2026-12-23). An onboarding owner is done when a Guesty owner with access on
// holds every one of their listings.

export const START_DAY = '2026-12-28'   // the week of Christmas 2026 was covered by Jon's own note

export type GPOwner = { id: string; name: string; email: string; active: boolean; listingIds: string[]; syncedAt: string }
export type GPRecord = { code: string; name: string; home: string; emails: string[]; listingIds: string[]; createdAt: string; liveDate: string }
export type GPListing = { id: string; name: string; active: boolean }
/** assign: units no Guesty owner holds. known: Guesty already has an owner with this email. access: portal access is off. */
export type GPRow = { code: string; name: string; units: string[]; assign: string[]; known: boolean; access: boolean; isNew: boolean; liveDate: string }
export type GPList = { todo: GPRow[]; waiting: { code: string; name: string; home: string; isNew: boolean }[]; newDone: { code: string; name: string }[] }

const low = (v: unknown) => String(v ?? '').trim().toLowerCase()
const DAY = 86_400_000
const uniq = (xs: string[]) => Array.from(new Set(xs.filter(Boolean)))

/** The mirror keeps owners Guesty has since deleted: only rows from the newest pull (within 36 hours of it) count. */
export function currentOwners(owners: GPOwner[]): GPOwner[] {
  const newest = Math.max(0, ...owners.map(o => Date.parse(o.syncedAt) || 0))
  return owners.filter(o => (Date.parse(o.syncedAt) || 0) >= newest - 1.5 * DAY)
}

export function portalList(records: GPRecord[], allOwners: GPOwner[], listings: GPListing[], now: number, skip: string[] = []): GPList {
  const owners = currentOwners(allOwners)
  const lmap = new Map(listings.map(l => [l.id, l] as [string, GPListing]))
  const holders = new Map<string, GPOwner[]>()
  for (const o of owners) for (const id of o.listingIds) holders.set(id, [...(holders.get(id) || []), o])
  const nameOf = (id: string) => lmap.get(id)?.name || ''
  const out: GPList = { todo: [], waiting: [], newDone: [] }
  for (const r of records) {
    if (skip.includes(r.code)) continue
    const isNew = now - Date.parse(r.createdAt) < 7 * DAY
    // A listing switched off in Guesty (a duplicate, a placeholder) needs no owner.
    const ids = uniq(r.listingIds).filter(id => lmap.get(id)?.active)
    if (!ids.length) { out.waiting.push({ code: r.code, name: r.name, home: r.home, isNew }); continue }
    const byEmail = owners.filter(o => o.email && r.emails.map(low).includes(low(o.email)))
    const holding = uniq(ids.flatMap(id => (holders.get(id) || []).map(o => o.id))).map(id => owners.find(o => o.id === id)!)
    const free = ids.filter(id => !(holders.get(id) || []).length)
    // Access is judged on the owners who hold the units, else on the owner Guesty has under this email.
    const theirs = holding.length ? holding : byEmail
    const access = !theirs.length || theirs.some(o => !o.active)
    if (!free.length && !access) { if (isNew) out.newDone.push({ code: r.code, name: r.name }); continue }
    // Everything of theirs should show in the portal, so the units Guesty already put on that owner are named too.
    const units = uniq([...ids, ...holding.filter(o => !o.active).flatMap(o => o.listingIds.filter(id => lmap.get(id)?.active))].map(nameOf))
    out.todo.push({ code: r.code, name: r.name, units: units.length ? units : [r.home], assign: uniq(free.map(nameOf)), known: theirs.length > 0, access, isNew, liveDate: r.liveDate })
  }
  // No owner in Guesty first, then the soonest live date.
  out.todo.sort((a, b) => Number(!a.assign.length) - Number(!b.assign.length) || (a.liveDate || '9999').localeCompare(b.liveDate || '9999') || a.name.localeCompare(b.name))
  return out
}

/** What one owner needs, as a sentence. */
export function stepsFor(r: GPRow): string {
  const some = r.assign.length > 0 && r.assign.length < r.units.length
  const what = some ? r.assign.join(' and ') : r.units.length > 1 ? 'the units' : 'the unit'
  if (!r.assign.length) return 'Turn on portal access'
  if (!r.known) return `Create the owner, assign ${what} and turn on portal access`
  return r.access ? `Assign ${what} and turn on portal access` : `Assign ${what}`
}

/** Nothing to add and nobody new this week: no email. */
export const hasNews = (l: GPList) => l.todo.length > 0 || l.newDone.length > 0 || l.waiting.some(w => w.isNew)

// ---- The day --------------------------------------------------------------------------------------------------------
const at = (day: string) => new Date(day + 'T12:00:00Z')
const iso = (d: Date) => d.toISOString().slice(0, 10)
const shift = (day: string, n: number) => iso(new Date(at(day).getTime() + n * DAY))

/** New Year's Day, July 4, Thanksgiving (and the Friday after) and Christmas; one that falls on a Saturday is kept on the Friday. */
export function isHoliday(day: string): boolean {
  const fixed = (d: string) => ['01-01', '07-04', '12-25'].includes(d.slice(5))
  const dow = at(day).getUTCDay(), dom = Number(day.slice(8))
  if (fixed(day) || (dow === 5 && fixed(shift(day, 1)))) return true
  return day.slice(5, 7) === '11' && ((dow === 4 && dom >= 22 && dom <= 28) || (dow === 5 && dom >= 23 && dom <= 29))
}
/** The Friday of this day's Monday-to-Sunday week. */
export const fridayOf = (day: string) => shift(day, 4 - ((at(day).getUTCDay() + 6) % 7))
/** The day that week's email goes out: Friday, or the last working day before it when Friday is a holiday. */
export function sendDayOf(day: string): string {
  let d = fridayOf(day)
  while (isHoliday(d)) d = shift(d, -1)
  return d
}
export const isSendDay = (day: string) => day >= START_DAY && sendDayOf(day) === day
