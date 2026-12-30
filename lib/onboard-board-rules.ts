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
export type BStepKey = 'paperwork' | 'owner' | 'model' | 'portal' | 'approval' | 'walk' | 'photos' | 'optimized' | 'fee' | 'taxes' | 'automations' | 'pricelabs' | 'channels' | 'breezeway' | 'call'
export const B_STEPS: { key: BStepKey; label: string; short: string; manual?: boolean }[] = [
  { key: 'paperwork', label: 'Owner paperwork', short: 'Paperwork' },
  { key: 'owner', label: 'Owner linked in Guesty', short: 'Owner' },
  { key: 'model', label: 'Business model', short: 'Model' },
  { key: 'portal', label: 'Guesty owner portal', short: 'Portal' },
  { key: 'approval', label: 'Building approval', short: 'Approval', manual: true },
  { key: 'walk', label: 'Walkthrough', short: 'Walk' },
  { key: 'photos', label: 'Photos', short: 'Photos' },
  { key: 'optimized', label: 'Listing optimized', short: 'Optimized' },
  { key: 'fee', label: 'Cleaning fee', short: 'Fee' },
  { key: 'taxes', label: 'Taxes', short: 'Taxes' },
  { key: 'automations', label: 'Automations', short: 'Automations', manual: true },
  { key: 'pricelabs', label: 'PriceLabs pricing', short: 'PriceLabs', manual: true },
  { key: 'channels', label: 'Distribution channels', short: 'Channels' },
  { key: 'breezeway', label: 'Breezeway home', short: 'Breezeway' },
  { key: 'call', label: 'Onboarding call', short: 'Call' },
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
  walkDone: string; suppliesDone: boolean; photosStep: string
  callAt: string; callDone: boolean; now: number
  listing: null | {
    ownerLinked: boolean; model: string; portal: string | null; photos: number; optimizedAt: string; fee: number | null; feeLikeUnits: number | null
    taxOwn: number | null; taxAccount: number | null; city: string; cityTax: number | null; channels: BChannel[]
  }
  automationsTicked: boolean; breezeway: boolean; pacerSent: string; pricelabs: { by: string; at: string } | null
}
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
  out.approval = { state: 'todo', detail: 'Lighthouse cannot see building approvals, so mark it here.' }
  out.walk = f.walkDone ? { state: 'done', detail: 'Walkthrough finished ' + day(f.walkDone) + '.' } : { state: 'todo', detail: f.suppliesDone ? 'The owner’s supplies check is in; our walkthrough is not finished.' : 'Not walked yet.' }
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
  // The to-dos page's launch checklist has the same item, ticked by a person, so a tick there counts here.
  out.automations = f.automationsTicked ? { state: 'done', detail: 'Ticked on the launch checklist.' } : { state: 'todo', detail: 'Lighthouse cannot see Guesty automations. Tick it on the launch checklist, or mark it here.' }
  out.pricelabs = f.pricelabs ? { state: 'done', detail: 'Marked set up in PriceLabs ' + day(f.pricelabs.at) + '.' }
    : f.pacerSent ? { state: 'doing', value: 'Sent', detail: 'Sent to Pacer ' + day(f.pacerSent) + '. Mark it done once the rates are in PriceLabs.' }
    : { state: 'todo', detail: 'Not sent to Pacer yet, and nobody has marked it set up.' }
  out.channels = !l ? noListing : channelCell(l.channels)
  out.breezeway = f.breezeway ? { state: 'done', detail: 'The home is in Breezeway.' } : { state: 'todo', detail: 'Not in our copy of the Breezeway list, which can run a few days behind.' }
  // The booked time is Eastern with no zone on it, so it reads up to five hours early here.
  const at = Date.parse(f.callAt)
  out.call = f.callDone ? { state: 'done', detail: 'Onboarding call held.' } : f.callAt && Number.isFinite(at) ? (at >= f.now - 6 * 3_600_000 ? { state: 'doing', value: day(f.callAt.slice(0, 10)), detail: 'Booked for ' + day(f.callAt.slice(0, 10)) + '.' } : { state: 'doing', value: day(f.callAt.slice(0, 10)), detail: 'Was booked for ' + day(f.callAt.slice(0, 10)) + '. Mark it done if it happened.' }) : { state: 'todo', detail: 'Not booked.' }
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

/** What the page gets. `key` is an opaque handle: the onboarding code opens the owner's own page, so it stays on the server. */
export type BRow = { key: string; /** the owner's own handle, shared by all their homes */ ref: string; name: string; owner: string; listingId: string; liveDate: string; live: boolean; units: number; cells: Record<BStepKey, BCell> }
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
export type BTask = { id: string; row: string | null; owner_name: string; property: string | null; title: string; status: 'open' | 'done'; due_date: string | null; assignee: string | null }
/** Which home a task belongs to: the one named on it, else the owner's first home on the board, else none (null). */
export function taskRow(t: { oo_code: string | null; property: string | null }, rows: { key: string; code: string; name: string }[]): string | null {
  const mine = rows.filter(r => r.code === t.oo_code)
  return (mine.find(r => r.name === t.property) || mine[0])?.key || null
}
/** What may leave the server, field by field: the onboarding code is dropped from every row and task here. */
export function forBrowser(rows: (BRow & { code: string })[], todos: (Omit<BTask, 'row'> & { oo_code: string | null })[] | null): { rows: BRow[]; tasks: BTask[] | null } {
  return {
    rows: rows.map(r => ({ key: r.key, ref: r.ref, name: r.name, owner: r.owner, listingId: r.listingId, liveDate: r.liveDate, live: r.live, units: r.units, cells: r.cells })),
    tasks: todos && todos.map(t => ({ id: t.id, row: taskRow(t, rows), owner_name: t.owner_name, property: t.property, title: t.title, status: t.status, due_date: t.due_date, assignee: t.assignee })),
  }
}
export type DueGroup = 'late' | 'today' | 'week' | 'later' | 'none'
export const DUE_TITLES: Record<DueGroup, string> = { late: 'Overdue', today: 'Today', week: 'Next 7 days', later: 'Later', none: 'No date' }
export function dueGroup(due: string | null, today: string): DueGroup {
  if (!due) return 'none'
  const d = Math.round((Date.parse(due + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86_400_000)
  return d < 0 ? 'late' : d === 0 ? 'today' : d <= 7 ? 'week' : 'later'
}

// ── THE TO-DOS PAGE'S ORDER (Jon, 2026-12-30: "I don't like that it jumps when I click something done"). An owner's place
// comes from their live date alone, never from what is ticked, so ticking can't move anything.
export type OwnerGroup = 'late' | 'soon' | 'setup' | 'live' | 'other'
export const OWNER_GROUPS: { key: OwnerGroup; title: string }[] = [
  { key: 'late', title: 'Past the live date' }, { key: 'soon', title: 'Going live in the next 30 days' }, { key: 'setup', title: 'Being set up' },
  { key: 'live', title: 'Live, finishing up' }, { key: 'other', title: 'Not in onboarding' },
]
export function ownerGroup(o: { inOnboarding: boolean; live: boolean; liveDate: string }, today: string): OwnerGroup {
  if (!o.inOnboarding) return 'other'
  if (o.live) return 'live'
  if (!o.liveDate) return 'setup'
  const d = Math.round((Date.parse(o.liveDate + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86_400_000)
  return d < 0 ? 'late' : d <= 30 ? 'soon' : 'setup'
}
export function sortOwners<T extends { live: string; name: string }>(xs: T[]): T[] {
  return [...xs].sort((a, b) => (a.live || '9999').localeCompare(b.live || '9999') || a.name.localeCompare(b.name))
}
/** High priority, then the due date, then the wording. Whether it is ticked is left out on purpose. */
export function sortTodos<T extends { id: string; priority: string; due_date: string | null; title: string }>(xs: T[]): T[] {
  return [...xs].sort((a, b) => Number(b.priority === 'high') - Number(a.priority === 'high') || (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
}
