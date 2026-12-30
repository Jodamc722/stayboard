// THE ONBOARDING BOARD'S RULES (Jon, 2026-12-30: "all of our onboarding with easy visibility into everything that's going
// on… from distribution to automations being set up, taxes, cleaning fees, if the listing's been optimized, whether
// pricing's been synced with PriceLabs"). One row per home, one cell per set-up step.
//   · A step Lighthouse can see (paperwork, photos, fee, taxes, channels…) reads itself from the onboarding record and
//     the Guesty listing. A step it cannot see (building approval, automations, PriceLabs) is marked by a person.
//   · A person's mark wins over the reading, except that an "in progress" or "to do" mark gives way once the reading
//     says done. The reading always stays visible beside the mark.
//   · INTERNAL ONLY (Jon, 2026-12-30: "For all owners, there should be a setup business model, guesty portal, the
//     distribution channels, etc. That doesn't need to be visible to the owner. They just need the big-ticket items.").
//     The owner's page shows OO_STEPS (lib/owner-onboard) and nothing from here; the test holds that line.
// Pure (no imports), so lib/__tests__/onboard-board.test.mjs runs it in node.

export type BState = 'done' | 'doing' | 'issue' | 'todo' | 'na'
export type BStepKey = 'paperwork' | 'owner' | 'portal' | 'model' | 'approval' | 'details' | 'supplies' | 'walk' | 'breezeway' | 'photos' | 'optimized' | 'fee' | 'taxes' | 'checkin' | 'parking' | 'trash' | 'house_rules' | 'guidebook' | 'pricelabs' | 'channels' | 'automations' | 'call'
/** ONE CHECKLIST (Jon, 2026-12-30: the to-dos and the board "should be kind of unified and be the same thing"). These 22 replace
 *  the board's 15 steps and the launch checklist's 7, and cover the owner's 8 (lib/owner-onboard OO_STEPS), which stay on the
 *  owner's own page. "Live" is the home's status, not a step. */
export type Stage = 'paper' | 'home' | 'listing' | 'live'
export const STAGES: { key: Stage; title: string }[] = [{ key: 'paper', title: 'Paperwork' }, { key: 'home', title: 'The home' }, { key: 'listing', title: 'The listing' }, { key: 'live', title: 'Going live' }]
export const B_STEPS: { key: BStepKey; stage: Stage; label: string; manual?: boolean }[] = [
  { key: 'paperwork', stage: 'paper', label: 'Agreement, W-9 and bank details' },
  { key: 'owner', stage: 'paper', label: 'Owner linked in Guesty' },
  { key: 'portal', stage: 'paper', label: 'Guesty owner portal' },
  { key: 'model', stage: 'paper', label: 'Business model' },
  { key: 'approval', stage: 'paper', label: 'Building approval', manual: true },
  { key: 'details', stage: 'home', label: 'Home details from the owner' },
  { key: 'supplies', stage: 'home', label: 'Supplies check' },
  { key: 'walk', stage: 'home', label: 'Walkthrough' },
  { key: 'breezeway', stage: 'home', label: 'Breezeway home' },
  { key: 'photos', stage: 'listing', label: 'Photos' },
  { key: 'optimized', stage: 'listing', label: 'Listing written' },
  { key: 'fee', stage: 'listing', label: 'Cleaning fee' },
  { key: 'taxes', stage: 'listing', label: 'Taxes' },
  { key: 'checkin', stage: 'listing', label: 'Check-in instructions' },
  { key: 'parking', stage: 'listing', label: 'Parking' },
  { key: 'trash', stage: 'listing', label: 'Trash' },
  { key: 'house_rules', stage: 'listing', label: 'Building house rules', manual: true },
  { key: 'guidebook', stage: 'listing', label: 'Guest guidebook' },
  { key: 'pricelabs', stage: 'live', label: 'PriceLabs pricing', manual: true },
  { key: 'channels', stage: 'live', label: 'Airbnb, Vrbo and Booking.com' },
  { key: 'automations', stage: 'live', label: 'Guesty automations', manual: true },
  { key: 'call', stage: 'live', label: 'Onboarding call' },
]
export const isStep = (k: unknown): k is BStepKey => B_STEPS.some(s => s.key === k)
export const isMark = (s: unknown): s is BState => s === 'done' || s === 'doing' || s === 'issue' || s === 'todo' || s === 'na'

export type BMark = { s: BState; note?: string; by: string; at: string }
/** `value` is the few characters in the cell; `detail` is the plain sentence behind it. */
export type BCell = { state: BState; value?: string; detail: string; mark?: BMark }
export type BChannel = { key: string; label: string; state: 'live' | 'pending' | 'failed' | 'off'; why?: string }

/** What the server reads for one home. Nothing here is a guess: null/'' means not on file. */
export type BFacts = {
  /** the management fee on the agreement, percent */ dealFee: number | null
  agreement: boolean; w9: boolean | 'na'; ach: boolean | 'na'; paperworkOnly: boolean
  detailsStep: string; /** 'na' = the owner is not asked for one */ suppliesStep: string; walkDone: string; photosStep: string
  callAt: string; callDone: boolean; now: number
  listing: null | {
    ownerLinked: boolean; model: string; portal: string | null; photos: number; optimizedAt: string; fee: number | null; feeLikeUnits: number | null
    taxOwn: number | null; taxAccount: number | null; city: string; cityTax: number | null; channels: BChannel[]
  }
  /** check-in, parking, trash and the guidebook, as lib/onboarding-launch reads them; null = no listing */ launch: Record<LaunchKey, { done: boolean; detail: string }> | null
  breezeway: boolean; pacerSent: string; pricelabs: { by: string; at: string } | null
}
export type LaunchKey = 'checkin' | 'parking' | 'trash' | 'guidebook'
const CANT_SEE = 'Lighthouse can’t see this one, so tick it here.'
const MIN_PHOTOS = 5
const MAIN = ['airbnb2', 'homeaway2', 'bookingCom']
export function day(iso: string): string {
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso + 'T12:00:00Z' : iso)
  return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : ''
}
const join = (xs: string[]) => (xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1])
const pct = (n: number) => String(Math.round(n * 100) / 100) + '%'

/** Each step as Lighthouse reads it, before anyone's mark. */
export function readSteps(f: BFacts): Record<BStepKey, BCell> {
  const l = f.listing
  const noListing: BCell = { state: 'todo', detail: 'No Guesty listing yet.' }
  const missing = [!f.agreement ? 'signed agreement' : '', f.w9 === false ? 'W-9' : '', f.ach === false ? 'bank details' : ''].filter(Boolean)
  const have = [f.agreement, f.w9 === true, f.ach === true].filter(Boolean).length
  const out = {} as Record<BStepKey, BCell>
  out.paperwork = missing.length ? { state: have ? 'doing' : 'todo', detail: 'Still needed: ' + join(missing) + '.' } : { state: 'done', detail: 'Agreement, W-9 and bank details are in.' }
  out.owner = !l ? noListing : l.ownerLinked ? { state: 'done', detail: 'The owner is on the Guesty listing.' } : { state: 'todo', detail: 'No owner on the Guesty listing.' }
  // The model's name carries its percent ("Standard 15%"). It has to match the agreement.
  const mp = l ? Number((l.model.match(/(\d+(?:\.\d+)?)\s*%/) || [])[1]) : NaN, agreed = f.dealFee === null ? '' : ' The agreement says ' + pct(f.dealFee) + '.'
  out.model = !l ? noListing : !l.model ? { state: 'todo', detail: 'No business model on the Guesty listing.' + agreed }
    : f.dealFee !== null && Number.isFinite(mp) && mp !== f.dealFee ? { state: 'issue', value: pct(mp), detail: 'Guesty has “' + l.model + '”.' + agreed }
    : { state: 'done', ...(Number.isFinite(mp) ? { value: pct(mp) } : {}), detail: 'Guesty has “' + l.model + '”.' }
  out.portal = !l ? noListing : l.portal === null ? { state: 'done', detail: 'The owner has portal access and the home is on it.' } : { state: 'todo', detail: l.portal + '.' }
  out.approval = { state: 'todo', detail: CANT_SEE }
  out.house_rules = { state: 'todo', detail: CANT_SEE }
  out.details = f.detailsStep === 'done' ? { state: 'done', detail: 'The owner filled in the home.' } : f.detailsStep === 'doing' ? { state: 'doing', detail: 'The owner has started, not finished.' } : { state: 'todo', detail: 'The owner has not started.' }
  out.supplies = f.suppliesStep === 'na' ? { state: 'na', detail: 'The owner was not asked for one.' } : f.suppliesStep === 'done' ? { state: 'done', detail: 'The supplies check is in.' } : { state: f.suppliesStep === 'doing' ? 'doing' : 'todo', detail: f.suppliesStep === 'doing' ? 'Started, not finished.' : 'Not started.' }
  for (const k of ['checkin', 'parking', 'trash', 'guidebook'] as const) out[k] = !f.launch ? noListing : { state: f.launch[k].done ? 'done' : 'todo', detail: f.launch[k].detail.replace(/\.?$/, '.') }
  out.walk = f.walkDone ? { state: 'done', detail: 'Walkthrough finished ' + day(f.walkDone) + '.' } : { state: 'todo', detail: 'Not finished.' }
  out.photos = !l ? noListing : l.photos >= MIN_PHOTOS ? { state: 'done', value: String(l.photos), detail: l.photos + ' photos on the listing.' }
    : { state: l.photos || f.photosStep === 'doing' ? 'doing' : 'todo', value: String(l.photos), detail: (l.photos ? 'Only ' + l.photos : 'No') + ' photos on the listing.' }
  out.optimized = !l ? noListing : l.optimizedAt && l.photos >= MIN_PHOTOS ? { state: 'done', detail: 'Last optimized ' + day(l.optimizedAt) + '.' }
    : { state: l.optimizedAt ? 'doing' : 'todo', detail: l.optimizedAt ? 'Copy was pushed, but the photos are not on yet.' : 'The listing has not been optimized.' }
  out.fee = !l ? noListing : l.fee && l.fee > 0 ? { state: 'done', value: '$' + l.fee, detail: '$' + l.fee + ' in Guesty.' + (l.feeLikeUnits === null ? '' : l.feeLikeUnits === l.fee ? ' Same as this building’s other homes this size.' : ' Most homes this size in the building charge $' + l.feeLikeUnits + '.') }
    : { state: 'todo', detail: 'No cleaning fee in Guesty.' }
  const tax = l ? l.taxOwn ?? l.taxAccount : null
  out.taxes = !l ? noListing : tax === null ? { state: 'todo', detail: 'No taxes on the listing.' }
    : l.taxOwn === null && l.cityTax !== null && Math.abs(l.cityTax - tax) > 0.001 ? { state: 'issue', value: pct(tax), detail: 'Uses the account default of ' + pct(tax) + '. Our other ' + l.city + ' homes charge ' + pct(l.cityTax) + '.' }
    : { state: 'done', value: pct(tax), detail: pct(tax) + (l.taxOwn === null ? ' from the Guesty account default.' : ' set on the listing.') }
  out.automations = { state: 'todo', detail: CANT_SEE }
  out.pricelabs = f.pricelabs ? { state: 'done', detail: 'Marked set up in PriceLabs ' + day(f.pricelabs.at) + '.' }
    : f.pacerSent ? { state: 'doing', value: 'Sent', detail: 'Sent to Pacer ' + day(f.pacerSent) + '. Tick it once the rates are in PriceLabs.' }
    : { state: 'todo', detail: 'Not sent to Pacer yet, and nobody has ticked it as set up.' }
  out.channels = !l ? noListing : channelCell(l.channels)
  out.breezeway = f.breezeway ? { state: 'done', detail: 'The home is in Breezeway.' } : { state: 'todo', detail: 'Not in our copy of the Breezeway list, which can run a few days behind.' }
  // The booked time is Eastern with no zone on it, so it reads up to five hours early here.
  const at = Date.parse(f.callAt)
  out.call = f.callDone ? { state: 'done', detail: 'Onboarding call held.' } : f.callAt && Number.isFinite(at) ? (at >= f.now - 6 * 3_600_000 ? { state: 'doing', value: day(f.callAt.slice(0, 10)), detail: 'Booked for ' + day(f.callAt.slice(0, 10)) + '.' } : { state: 'doing', value: day(f.callAt.slice(0, 10)), detail: 'Was booked for ' + day(f.callAt.slice(0, 10)) + '. Tick it if it happened.' }) : { state: 'todo', detail: 'Not booked.' }
  // An owner who is already running only owes paperwork, plus the two things every owner needs in Guesty.
  if (f.paperworkOnly) for (const s of B_STEPS) if (s.key !== 'paperwork' && !(l && (s.key === 'model' || s.key === 'portal'))) out[s.key] = { state: 'na', detail: 'Already running, so this is not tracked.' }
  return out
}

/** Airbnb, Vrbo and Booking.com decide the cell; the rest are named in the detail. */
export function channelCell(chs: BChannel[]): BCell {
  const main = MAIN.map(k => chs.find(c => c.key === k) || { key: k, label: k, state: 'off' as const })
  const live = main.filter(c => c.state === 'live').length
  const named = (s: BChannel['state'], w: string) => { const xs = chs.filter(c => c.state === s).map(c => c.label + (c.why ? ' (' + c.why + ')' : '')); return xs.length ? w + ': ' + xs.join(', ') + '.' : '' }
  const detail = [named('failed', 'Failed'), named('pending', 'Connecting'), named('off', 'Not connected'), named('live', 'Connected')].filter(Boolean).join(' ')
  const state: BState = main.some(c => c.state === 'failed') ? 'issue' : live === MAIN.length ? 'done' : live || main.some(c => c.state === 'pending') ? 'doing' : 'todo'
  return { state, value: live + '/' + MAIN.length, detail }
}

/** The reading with a person's mark on top. */
export function withMark(auto: BCell, m: BMark | undefined): BCell {
  if (!m) return auto
  if ((m.s === 'doing' || m.s === 'todo') && auto.state === 'done') return { ...auto, mark: m }
  return { ...auto, state: m.s, mark: m }
}

/** WHAT'S IN THE WAY (Jon, 2026-12-30): one line per home, who has it, and the day to follow up. A person or the weekday
 *  onboarding check writes it. Without one, the page shows a step with a problem, or the owner list's next step. */
export type BWay = { text: string; who: string; follow: string; by: string; at: string }
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v + 'T12:00:00Z').toISOString().slice(0, 10) === v
export const cleanDay = (v: unknown): string => { const d = String(v || '').slice(0, 10); return isDay(d) ? d : '' }
/** The line as it is stored, or null when there is nothing to say. */
export function cleanWay(w: any, by: string, at: string): BWay | null {
  const one = (v: unknown, n: number) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n)
  const text = one(w?.text, 200)
  return text ? { text, who: one(w?.who, 60), follow: cleanDay(w?.follow), by, at } : null
}
export type WayLine = { text: string; who: string; follow: string; from: 'team' | 'step' | 'next' }
/** The one line under a home's name. A live home has nothing in the way of going live unless someone wrote it. */
export function wayLine(r: Pick<BRow, 'way' | 'cells' | 'live'>, next: { text: string; who: string } | null): WayLine | null {
  if (r.way) return { text: r.way.text, who: r.way.who, follow: r.way.follow, from: 'team' }
  if (r.live) return null
  const bad = B_STEPS.find(s => r.cells[s.key].state === 'issue')
  if (bad) return { text: bad.label + ': ' + (r.cells[bad.key].mark?.note || r.cells[bad.key].detail), who: '', follow: '', from: 'step' }
  return next?.text ? { text: next.text, who: next.who === 'owner' ? 'Owner' : next.who === 'us' ? 'Us' : '', follow: '', from: 'next' } : null
}
/** The step a to-do repeats, by the plain wording the team uses, so ticking the step can close it. Narrow on purpose: "Order the
 *  supplies from the walk-through" and "Retake the photos" are work of their own. */
export function stepOfTodo(title: string): BStepKey | null {
  const t = title.trim().toLowerCase()
  if (/^(schedule|book) (the |a )?(photos?|photo ?shoot|photographer)\b/.test(t)) return 'photos'
  if (/^(schedule|book|hold) (the |an |\S+[’']s )?onboarding call\b/.test(t)) return 'call'
  if (/^walk (the |through the )?(unit|home|apartment)\b/.test(t)) return 'walk'
  if (/^(create|build|write|create and build|optimi[sz]e) the listing\b/.test(t)) return 'optimized'
  return null
}

/** What the page gets. `key` is an opaque handle: the onboarding code opens the owner's own page, so it stays on the server. */
export type BRow = { key: string; /** the owner's own handle, shared by all their homes */ ref: string; name: string; owner: string; listingId: string; liveDate: string; live: boolean; units: number; cells: Record<BStepKey, BCell>; /** what the team says is in the way */ way: BWay | null }
export function progress(r: Pick<BRow, 'cells'>, steps: { key: BStepKey }[] = B_STEPS): { done: number; total: number } {
  const xs = steps.map(s => r.cells[s.key]).filter(c => c.state !== 'na')
  return { done: xs.filter(c => c.state === 'done').length, total: xs.length }
}
/** Not live first, soonest live date first, no date after the dated ones; then live homes with steps still open. */
export function sortRows<T extends Pick<BRow, 'live' | 'liveDate' | 'name'>>(rows: T[]): T[] {
  return [...rows].sort((a, b) => Number(a.live) - Number(b.live) || (a.liveDate || '9999').localeCompare(b.liveDate || '9999') || a.name.localeCompare(b.name))
}
/** "Icon Brickell 2510 - 2BR" and "W Residences - 1406" read as building and unit: "Icon Brickell 2510", "W Residences 1406". */
export const homeName = (nickname: unknown): string => String(nickname || '').replace(/\s+-\s+(studio|\d+\s*br)\b.*$/i, '').replace(/\s+-\s+/g, ' ').trim()
/** The number most of them share, or null when there is nothing to compare or no majority. */
export function common(xs: number[]): number | null {
  const n = new Map<number, number>()
  for (const x of xs) if (Number.isFinite(x)) n.set(x, (n.get(x) || 0) + 1)
  const top = Array.from(n).sort((a, b) => b[1] - a[1])[0]
  return top && top[1] * 2 > xs.length ? top[0] : null
}

/** `row` is the key of the home the task belongs to, matched on the server. */
export type BTask = { id: string; row: string | null; owner_name: string; property: string | null; title: string; status: 'open' | 'done'; due_date: string | null; assignee: string | null; detail: string | null }
/** Which home a task belongs to: the one named on it, else the owner's first home on the board, else none (null). */
export function taskRow(t: { oo_code: string | null; property: string | null }, rows: { key: string; code: string; name: string }[]): string | null {
  const mine = rows.filter(r => r.code === t.oo_code)
  return (mine.find(r => r.name === t.property) || mine[0])?.key || null
}
/** What may leave the server, field by field: the onboarding code is dropped from every row and task here. */
export function forBrowser(rows: (BRow & { code: string })[], todos: (Omit<BTask, 'row'> & { oo_code: string | null })[] | null): { rows: BRow[]; tasks: BTask[] | null } {
  return {
    rows: rows.map(r => ({ key: r.key, ref: r.ref, name: r.name, owner: r.owner, listingId: r.listingId, liveDate: r.liveDate, live: r.live, units: r.units, cells: r.cells, way: r.way })),
    tasks: todos && todos.map(t => ({ id: t.id, row: taskRow(t, rows), owner_name: t.owner_name, property: t.property, title: t.title, status: t.status, due_date: t.due_date, assignee: t.assignee, detail: t.detail })),
  }
}
export type DueGroup = 'late' | 'today' | 'week' | 'later' | 'none'
export const DUE_TITLES: Record<DueGroup, string> = { late: 'Late', today: 'Today', week: 'Next 7 days', later: 'Later', none: 'No date' }
export function dueGroup(due: string | null, today: string): DueGroup {
  if (!due) return 'none'
  const d = Math.round((Date.parse(due + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86_400_000)
  return d < 0 ? 'late' : d === 0 ? 'today' : d <= 7 ? 'week' : 'later'
}

// ── THE PAGE'S ORDER (Jon, 2026-12-30: "I don't like that it jumps when I click something done"). A home's place comes
// from its live date alone, never from what is ticked, so ticking can't move anything.
export type HomeGroup = 'late' | 'soon' | 'none' | 'live'
export const HOME_GROUPS: { key: HomeGroup; title: string }[] = [{ key: 'late', title: 'Past the live date' }, { key: 'soon', title: 'Going live' }, { key: 'none', title: 'No live date yet' }, { key: 'live', title: 'Live, finishing up' }]
export const homeGroup = (r: Pick<BRow, 'live' | 'liveDate'>, today: string): HomeGroup => (r.live ? 'live' : !r.liveDate ? 'none' : r.liveDate < today ? 'late' : 'soon')
/** The due date, then the wording. Whether it is ticked is left out on purpose. */
export function sortTodos<T extends { id: string; due_date: string | null; title: string }>(xs: T[]): T[] {
  return [...xs].sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
}
