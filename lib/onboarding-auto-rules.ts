// EVERY NEW LISTING GETS ITS ONBOARDING TASKS IN BREEZEWAY (Jon, 2026-12-29: "once the listing is created, create a
// Breezeway task for the onboarding clean, the walkthrough, check the leak, and then just keep moving those tasks until
// they're completed ... do that for all units that are newly created"; 2026-12-21 for the clean and its price). The rules,
// pure, so plain node can test them (lib/__tests__/onboarding-auto.test.mjs). Reads and writes: lib/onboarding-auto.ts.
// Moving them forward every day until they are done: lib/onboarding-cleans.ts, with openDay() below.
//
//   CLEAN   two days before the live date on the owner onboarding record (the Ops desk's own rule, onboardCleanDay).
//   WALK    the day after the listing appears, or a week before the live date when that is later. Never after the clean.
//   CHECK   one per open, high priority problem on the unit's onboarding record (a leak, something broken), on the walk's
//           day. Smaller on-site jobs (a lock to change, a TV to hang) are lines inside the walkthrough.
//
// WHICH. A listing is new when it was created on or after START, or was already waiting on a live date on or after it.
// Walkthroughs and checks start with listings made from Dec 29: the ones before had theirs added by hand. Never a listing
// that is off, one whose bookings are outside Guesty (Botanica, the Garden), a home guests have already stayed in, a home
// that was only re-created, a "1+2" listing whose parts have their own, or an unlisted one with no onboarding record.
//
// NEVER TWICE. One clean and one walkthrough per listing, ever: any already there, open or finished, made by anybody,
// counts. So does one Lighthouse filed earlier that somebody has since deleted. One check per to-do.
import { houseRule } from './billing-engineer-rules'
import { onboardCleanDay } from './ops-desk-r2-rules'

export const ONB_AUTO_KEY = 'onboarding_cleans'          // app_settings: AutoState
export const ONB_AUTO_START = '2026-12-22'
export const ONB_TASK_NAME = 'Onboarding clean'           // the Ops desk button's name, so the create guard sees one job
export const ONB_WALK_NAME = 'Onboarding walkthrough'
export const ONB_WALK_START = '2026-12-29'

export type AutoListing = { id: string; name: string; building: string; active: boolean; listed: boolean; createdAt: string; fee: number | null }
export type OnbTask = { id: string; listingId: string; name: string; department: string; status: string; date: string; finishedAt: string | null }
type Filed = Record<string, { taskId: string; date: string }>
/** made: listing → its clean · walk: listing → its walkthrough · checks: to-do → its check · billed: task → charge */
export type AutoState = { made: Filed; walk: Filed; checks: Filed; billed: Record<string, number> }

export function cleanState(v: any): AutoState {
  const o = (x: any) => (x && typeof x === 'object' && !Array.isArray(x) ? { ...x } : {})
  return { made: o(v?.made), walk: o(v?.walk), checks: o(v?.checks), billed: o(v?.billed) }
}

const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const isYmd = (s: any): s is string => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))
/** The Eastern day of a Guesty timestamp: a listing made at 7 PM is that day's, not the next. */
export const dayET = (iso: string): string => { const t = Date.parse(iso); return Number.isFinite(t) ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t)) : '' }

const gone = (t: OnbTask) => /delet|cancel|void/i.test(t.status)
const NOT_THE_CLEAN = /post[\s\-_]*onboarding|ready check/i

/** Does this task mean the home already has its onboarding clean? Wide on purpose: a miss here is a second clean. */
export function coversOnboardingClean(t: OnbTask): boolean {
  const n = String(t.name || '')
  if (gone(t) || !/onboarding/i.test(n) || NOT_THE_CLEAN.test(n)) return false
  return /clean|limpieza/i.test(n) || /house|clean/i.test(t.department)
}
/** Does the home already have its onboarding walkthrough, under any of the names people give it? */
export const coversOnboardingWalk = (t: OnbTask): boolean => !gone(t) && /onboarding/i.test(t.name) && !NOT_THE_CLEAN.test(t.name) && /walk|inspect|inventory/i.test(t.name)
/** Is it one the owner is billed for? The billing desk's own rule decides. */
export const isBillableOnboarding = (t: OnbTask): boolean => !gone(t) && /onboarding/i.test(t.name) && houseRule(t.department, t.name)?.verdict === 'bill'

/** "Capri 101 - 1BR" and "Capri 101" are one home. */
export const homeKey = (name: string): string => String(name || '').toLowerCase().replace(/\s+-\s+.*$/, '').replace(/^the\s+/, '').replace(/[^a-z0-9+/]+/g, '')
/** The names of the parts of "Bunkhouse 1+2" or "Capri 109/110": [] when it is not that kind of name. "906/1" is a
 *  unit number, so a slash counts only when both sides are full unit numbers of the same length. */
export function comboParts(name: string): string[] {
  const base = String(name || '').replace(/\s+-\s+.*$/, '').trim()
  const m = /^(.*?)(\w+)\s*\+\s*(\w+)$/.exec(base) || /^(.*?)(\d{3,})\s*\/\s*(\d{3,})$/.exec(base)
  if (!m || (base.includes('/') && m[2].length !== m[3].length)) return []
  return [m[1] + m[2], m[1] + m[3]].map(homeKey)
}

/** New enough for the automation: made since START, or made shortly before it and still to go live. */
export function isNewListing(l: AutoListing, live: string): boolean {
  const made = dayET(l.createdAt)
  if (!made) return false
  if (made >= ONB_AUTO_START) return true
  return isYmd(live) && live >= ONB_AUTO_START && made >= addDays(ONB_AUTO_START, -60)
}

// ── The problems written on the onboarding record ────────────────────────────────────────────────
export type OnbTodo = { id: string; listingId: string; title: string; detail: string; priority: string; createdAt: string }
const PROBLEM = /\bleak|water damage|\bmou?ld\b|mildew|\bbroken\b|\bdamaged?\b|\bcrack|\bstain|\brepair|not working|does(n'?t| not) work|\bclog|\bsmell|\bodou?r|\broach|\bpest/i
const ON_SITE = /\b(locks?|install|hang|mount|replace|swap|fix|missing|change|check|test)\b/i
/** Desk work, whatever else the line says: nobody goes to the unit for it. */
const DESK = /\b(listing|photos?|guesty|airbnb|vrbo|booking\.com|invoice|quote|e-?mail|call|send|schedule|order|price|pricing|payout|calendar|stay)\b/i
export function todoKind(t: Pick<OnbTodo, 'title' | 'priority'>): 'check' | 'line' | null {
  if (t.priority !== 'high' || DESK.test(t.title)) return null
  return PROBLEM.test(t.title) ? 'check' : ON_SITE.test(t.title) ? 'line' : null
}
/** "Check the leak above the shower" → "Onboarding check — leak above the shower". */
export const checkName = (title: string): string => ('Onboarding check — ' + title.trim().replace(/\s+/g, ' ').replace(/^check\s+(on\s+|for\s+)?((the|a|an)\s+)?/i, '')).slice(0, 120)
/** A to-do on a record with several units goes to the one whose number is in its property line; unclear = nobody's. */
export function unitOfTodo(property: string, units: { listingId: string; name: string }[]): string {
  if (units.length === 1) return units[0].listingId
  const nums = (x: string): string[] => String(x || '').match(/\d+/g) || []
  const want = new Set(nums(property))
  const hit = units.filter(u => nums(u.name.replace(/\s+-\s+.*$/, '')).some(n => want.has(n)))
  return hit.length === 1 ? hit[0].listingId : ''
}

// ── A day the unit is free ──────────────────────────────────────────────────────────────────────
export type Stay = { checkIn: string; checkOut: string }
/** The first day from `from` on that nobody is staying through. Arrival and checkout days are workable. */
export function openDay(from: string, stays: Stay[]): string {
  let d = from
  for (let n = 0; n < 400; n++) { const s = stays.find(x => x.checkIn < d && x.checkOut > d); if (!s) return d; d = s.checkOut }
  return d
}
/** The tasks that move to the next day until they are done. Not "Post-Onboarding Ready Check", nor a bare "Onboarding". */
export const ROLLS = /^\s*(\[moved to [^\]]+\]\s*)?onboarding\s+(clean|walk|inspection|check)/i

export type FilePlan = { kind: 'clean' | 'walk' | 'check'; listingId: string; name: string; task: string; date: string; homeId: number; notes: string[]; todoId?: string }
export type WaitRow = { listingId: string; name: string; why: string }
export type PlanInput = {
  today: string
  listings: AutoListing[]                 // every listing, so parts and re-created homes can be seen
  live: Record<string, string>            // listing id → live date on its onboarding record
  known: Record<string, boolean>          // listing id → it is on an onboarding record
  homes: Record<string, number>           // listing id → Breezeway home
  stays: Record<string, Stay[]>           // listing id → its held stays, first check-in first
  stayedBefore: Record<string, boolean>   // listing id → the same home hosted guests under an older listing
  tasks: OnbTask[]
  todos: OnbTodo[]                        // open to-dos on the onboarding records
  state: Pick<AutoState, 'made' | 'walk' | 'checks'>
  outside: (building: string, name: string) => boolean
}

export function planOnboarding(i: PlanInput): { file: FilePlan[]; wait: WaitRow[] } {
  const file: FilePlan[] = [], wait: WaitRow[] = []
  const keys = new Set(i.listings.filter(l => l.active).map(l => homeKey(l.name)))
  const cleaned = new Set(i.tasks.filter(coversOnboardingClean).map(t => t.listingId))
  const walked = new Set(i.tasks.filter(coversOnboardingWalk).map(t => t.listingId))
  for (const l of i.listings) {
    const live = i.live[l.id] || ''
    if (!l.active || !isNewListing(l, live) || i.outside(l.building, l.name)) continue
    const own = dayET(l.createdAt) >= ONB_WALK_START
    const todos = i.todos.filter(t => t.listingId === l.id)
    const needClean = !i.state.made[l.id] && !cleaned.has(l.id)
    const needWalk = own && !i.state.walk[l.id] && !walked.has(l.id)
    // On a listing from before Dec 29, only problems written down after its tasks were added by hand.
    const checks = todos.filter(t => todoKind(t) === 'check' && !i.state.checks[t.id] && (own || dayET(t.createdAt) > ONB_WALK_START))
      .filter(t => !i.tasks.some(x => x.listingId === l.id && !gone(x) && sameName(x.name, checkName(t.title))))
    if (!needClean && !needWalk && !checks.length) continue
    const say = (why: string) => { wait.push({ listingId: l.id, name: l.name, why }) }
    const stays = i.stays[l.id] || [], first = stays.map(s => s.checkIn).sort()[0] || ''
    if (first && first <= i.today) { say('guests have already stayed here'); continue }
    if (i.stayedBefore[l.id]) { say('the same home, re-created in Guesty'); continue }
    const parts = comboParts(l.name)
    if (parts.length && parts.every(p => keys.has(p))) { say('its parts are listed on their own'); continue }
    if (!l.listed && !i.known[l.id]) { say('not switched on, and not on an onboarding record'); continue }
    if (!i.homes[l.id]) { say('not in Breezeway yet'); continue }

    let clean = isYmd(live) ? onboardCleanDay(live, i.today) : addDays(i.today, l.listed ? 1 : 3)
    // Always before the first guest, whatever the live date says.
    if (first && addDays(first, -1) < clean) clean = addDays(first, -1) < i.today ? i.today : addDays(first, -1)
    let walk = addDays(i.today, 1)
    if (isYmd(live) && addDays(live, -7) > walk) walk = addDays(live, -7)
    if (walk > clean) walk = clean

    const row = (kind: FilePlan['kind'], task: string, date: string, notes: string[] = [], todoId?: string) => file.push({ kind, listingId: l.id, name: l.name, task, date, homeId: i.homes[l.id], notes, ...(todoId ? { todoId } : {}) })
    if (needWalk) row('walk', ONB_WALK_NAME, walk, todos.filter(t => todoKind(t) === 'line').map(t => t.title))
    for (const t of checks) row('check', checkName(t.title), walk, t.detail ? [t.detail] : [], t.id)
    if (needClean) row('clean', ONB_TASK_NAME, clean)
  }
  return { file, wait }
}
/** A hand-made check often carries the unit after the name: "Onboarding check — leak above the shower — Bay 12". */
const flat = (x: string) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const sameName = (have: string, want: string) => flat(have) === flat(want) || flat(have).startsWith(flat(want) + ' ')

// ── What the crew reads ─────────────────────────────────────────────────────────────────────────
const ACCESS = 'Please wait for Jon to confirm access before anyone goes.'
const UNTIL = 'If it can\'t be done that day, Lighthouse moves it to the next day until it\'s done.'
export function taskText(p: Pick<FilePlan, 'kind' | 'notes'>, charges: boolean): string {
  if (p.kind === 'walk') return ['First walkthrough of our new unit. ' + ACCESS, [
    '1) Take photos and videos of every room.', '2) Count the linen, towels, kitchen items and supplies, and say what is missing.',
    '3) Test the AC, every appliance, the Wi-Fi and the door lock.', '4) Note anything broken or missing, with photos.',
    ...p.notes.map((n, k) => (5 + k) + ') Also look at this: ' + n.replace(/\.$/, '') + '.'),
  ].join('\n'), UNTIL].join('\n\n')
  if (p.kind === 'check') return ['A problem noted while onboarding this unit. ' + ACCESS, ...p.notes, 'Take photos, and write what you find in this task.', UNTIL].join('\n\n')
  return ['Full clean of the whole home before its first guest. Please use this task for the clean, not a departure clean. ' + ACCESS, UNTIL,
    charges ? 'Office: Lighthouse adds the owner charge when this is finished, so no cost line is needed here.' : 'Office: the owner is charged this listing\'s own cleaning fee. Please add that line here when the clean is finished.'].join('\n\n')
}

// ── The charge (OFF until Jon turns it on: task_creators.onboardingCharge) ──────────────────────────────────────────────────────────────────────────────────
// Breezeway's API cannot write a cost line, so the charge goes where Billable Hours puts its own: the task's price on
// the billing desk (billing_adjustments.override_amount). That price REPLACES the task's lines rather than adding to
// them, so a cost line typed in Breezeway afterwards can never make it two charges.

/** What a clean at this listing bills: null = nothing to charge, or no fee to charge it at (see why). */
export function onboardingPrice(l: Pick<AutoListing, 'name' | 'building' | 'fee'>): { amount: number | null; why: string } {
  const s = l.building + ' ' + l.name
  if (/17\s*-?\s*west/i.test(s)) return { amount: null, why: '17 West is not billed' }
  if (l.fee == null || !(l.fee > 0)) return { amount: null, why: 'no cleaning fee in Guesty yet' }
  return { amount: Math.round(l.fee * 100) / 100, why: 'cleaning fee' }
}

export type Adj = { override_amount?: any; excluded?: any; extra_items?: any; item_overrides?: any; review_state?: any; ops_by?: any; gm_by?: any } | null | undefined
const filled = (v: any) => (Array.isArray(v) ? v.length > 0 : !!v && typeof v === 'object' && Object.keys(v).length > 0)
/** Has a person (or an earlier run) already settled this task's money? */
export const adjSettled = (a: Adj): boolean => !!a && (a.override_amount != null || a.excluded === true || filled(a.extra_items) || filled(a.item_overrides) || !!a.ops_by || !!a.gm_by || (!!a.review_state && a.review_state !== 'open'))
export const hasLines = (t: { costs?: any; supplies?: any; rate_paid?: any } | null | undefined): boolean => !!t && (filled(t.costs) || filled(t.supplies) || Number(t.rate_paid) > 0)

/** The one task to put the charge on, among a listing's onboarding cleans. null = already charged, already settled, or
 *  not finished yet. `settled` is asked per task: anything settled on one of them settles the home. */
export function taskToCharge(tasks: OnbTask[], settled: (t: OnbTask) => boolean): OnbTask | null {
  const mine = tasks.filter(isBillableOnboarding)
  if (mine.some(settled)) return null
  return mine.filter(t => !!t.finishedAt).sort((a, b) => String(a.finishedAt).localeCompare(String(b.finishedAt)))[0] || null
}
