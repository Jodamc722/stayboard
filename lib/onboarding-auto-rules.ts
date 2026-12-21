// EVERY NEW LISTING GETS ONE ONBOARDING CLEAN, BILLED AT ITS OWN CLEANING FEE (Jon, 2026-12-21: "make sure every
// time a new listing is created and goes live in Guesty that there's an onboarding clean, based on the actual
// cleaning fee"). The rules, pure, so plain node can test them (lib/__tests__/onboarding-auto.test.mjs). The reads and
// writes are lib/onboarding-auto.ts.
//
// WHEN. "Active" in Guesty is set the day the empty listing is made, and "listed" comes on after the clean and the
// photos, so neither is the right moment. The clean is dated two days before the live date on the owner onboarding
// record (the Ops desk's own rule, onboardCleanDay) and filed up to a week ahead of that. A listing with no live date
// is picked up when it is switched on (listed) in Guesty.
//
// WHICH. Only listings created on or after START, or already waiting on a live date on or after it. Everything that was
// running before is left alone. Never a listing that is off, one whose bookings are outside Guesty (Botanica, the
// Garden), a home guests have already stayed in, a home that was only re-created, or a "1+2" listing whose parts have
// their own.
//
// NEVER TWICE. One clean per listing, ever: any onboarding clean already there, open or finished, made by anybody,
// counts. So does one Lighthouse filed earlier that somebody has since deleted.
import { houseRule } from './billing-engineer-rules'
import { onboardCleanDay } from './ops-desk-r2-rules'

export const ONB_AUTO_KEY = 'onboarding_cleans'          // app_settings: AutoState
export const ONB_AUTO_START = '2026-12-22'
export const ONB_TASK_NAME = 'Onboarding clean'           // the Ops desk button's name, so the create guard sees one job
export const ONB_LEAD_DAYS = 7

export type AutoListing = { id: string; name: string; building: string; active: boolean; listed: boolean; createdAt: string; fee: number | null }
export type OnbTask = { id: string; listingId: string; name: string; department: string; status: string; date: string; finishedAt: string | null }
export type AutoState = { made: Record<string, { taskId: string; date: string }>; billed: Record<string, number> }

export function cleanState(v: any): AutoState {
  const o = (x: any) => (x && typeof x === 'object' && !Array.isArray(x) ? { ...x } : {})
  return { made: o(v?.made), billed: o(v?.billed) }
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

export type FilePlan = { listingId: string; name: string; date: string; homeId: number }
export type WaitRow = { listingId: string; name: string; why: string }
export type PlanInput = {
  today: string
  listings: AutoListing[]                 // every listing, so parts and re-created homes can be seen
  live: Record<string, string>            // listing id → live date on its onboarding record
  homes: Record<string, number>           // listing id → Breezeway home
  firstStay: Record<string, string>       // listing id → first check-in of a held stay
  stayedBefore: Record<string, boolean>   // listing id → the same home hosted guests under an older listing
  tasks: OnbTask[]
  made: AutoState['made']
  outside: (building: string, name: string) => boolean
}

export function planOnboardingCleans(i: PlanInput): { file: FilePlan[]; wait: WaitRow[] } {
  const file: FilePlan[] = [], wait: WaitRow[] = []
  const keys = new Set(i.listings.filter(l => l.active).map(l => homeKey(l.name)))
  const covered = new Set(i.tasks.filter(coversOnboardingClean).map(t => t.listingId))
  for (const l of i.listings) {
    const live = i.live[l.id] || ''
    if (!l.active || !isNewListing(l, live) || i.made[l.id] || covered.has(l.id) || i.outside(l.building, l.name)) continue
    const say = (why: string) => { wait.push({ listingId: l.id, name: l.name, why }) }
    const first = i.firstStay[l.id] || ''
    if (first && first <= i.today) { say('guests have already stayed here'); continue }
    if (i.stayedBefore[l.id]) { say('the same home, re-created in Guesty'); continue }
    const parts = comboParts(l.name)
    if (parts.length && parts.every(p => keys.has(p))) { say('its parts are listed on their own'); continue }
    if (!isYmd(live) && !l.listed) { say('no live date yet, and not switched on in Guesty'); continue }
    let day = onboardCleanDay(isYmd(live) ? live : null, i.today)
    // Always before the first guest, whatever the live date says.
    if (first && addDays(first, -1) < day) day = addDays(first, -1) < i.today ? i.today : addDays(first, -1)
    if (day > addDays(i.today, ONB_LEAD_DAYS)) { say('due ' + day + ', filed a week before'); continue }
    if (!i.homes[l.id]) { say('not in Breezeway yet'); continue }
    file.push({ listingId: l.id, name: l.name, date: day, homeId: i.homes[l.id] })
  }
  return { file, wait }
}

// ── The charge ──────────────────────────────────────────────────────────────────────────────────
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
