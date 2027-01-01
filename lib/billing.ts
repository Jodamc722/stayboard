// BILLABLE HOURS — the money math for /billing (Money → Billable Hours).
//
// Source of truth for WHAT WORK HAPPENED is the Breezeway mirror (breezeway_tasks_sync):
// department, assignee, actual time on task (total_minutes, from the crew's Start/Complete taps),
// the rate on the task (rate_paid) and when it was scheduled/finished. The billing payload the
// list mirror does not carry — costs[], supplies[], bill_to, rate_type — comes from
// breezeway_billing_details (per-task retrieve, see /api/billing/detail). Our own review overlay
// (exclusions, notes, overrides, extra line items) lives in billing_adjustments and NEVER goes to
// Breezeway — their API can't edit cost/supply line items, so the overlay is merged at read time
// and into exports instead.
//
// "Billing owner" = the unit's statement owner from guesty_owners (listing_ids), the same map the
// owner statements/audit use — so a task bills to the person who gets the statement. bill_to on
// the Breezeway side ('owner' | 'guest') flags WHETHER a line is owner-billable.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { isDepartureCleanName } from './breezeway'
import { getEmployeeNames, nameMatchesRoster } from './homebase'
import { getSetting, setSetting, getOpsPresets } from './app-settings'
import { classify, loadModel, type Billable } from './billable-model'
import { isExteriorCleanName, isDeepOrPressureWash } from './billing-engineer-rules'
import { judgeTask, cleanTitle, readRulesSetting, underRules, neverBillHit, vendorHit, isLaborType, RULES_KEY, RULE_FLAG_LABEL, type RuleView } from './billing-rules'
import { marketKnown } from './segments'
import { BILLING_SENT_KEY, carryTargets, sentIdsOf, billingMarketOf } from './billing-carry'

// key identifies a line item across pulls ('cost:<breezewayId>' / 'supply:<id>' / 'extra:<idx>').
// originalAmount is set when OUR override replaced the Breezeway amount (the override wins in
// totals + exports; the original stays visible for the audit trail).
// `type` is Breezeway's cost type ("Labor", "Materials", "Parts"…) or 'Supply' / 'Adjustment' — the
// word the row's breakdown and the expanded list print (Jon, 2026-10-05: "the breakdown or type
// when you expand").
export type BillingLineItem = { key: string; description: string; type: string; amount: number; originalAmount: number | null; bill_to: string | null; kind: 'cost' | 'supply' | 'extra' }

export type BillingTask = {
  id: string
  listingId: string | null
  unit: string
  building: string | null
  ownerId: string | null
  ownerName: string
  department: string
  name: string
  description: string | null
  status: string
  assignees: { id: number | null; name: string | null }[]
  finishedBy: string | null
  scheduledDate: string | null
  finishedAt: string | null
  actualMinutes: number | null
  ratePaid: number | null
  rateType: string | null          // 'hourly' | 'piece' | null (unknown until detail pull)
  crew: 'inhouse' | 'vendor' | null // who did it: our Homebase staff, an outside vendor, or unknown (no assignee)
  billTo: string | null            // task-level bill_to
  items: BillingLineItem[]         // costs + billable supplies + our extra items
  hasDetail: boolean               // billing detail pulled for this task?
  detailSyncedAt: string | null
  // Our overlay
  excluded: boolean
  note: string | null
  overrideAmount: number | null
  billedHours: number | null
  reviewedBy: string | null
  reviewedAt: string | null
  // Two-stage review (migration 076). 'auto' as gmBy means a $0 departure clean nobody needs to see.
  reviewState: ReviewState
  opsBy: string | null; opsAt: string | null
  gmBy: string | null; gmAt: string | null
  /** The amount when it was final-approved (migration 193); null for rows approved before it. */
  gmAmount: number | null
  // Routine access tasks (Jon, 2026-09-10: "unit check without task should not cost anything, use
  // AI to determine if it should have a cost… so auto close unit check… also unit strip is not a
  // billable task"). See ROUTINE TASKS below. null = a normal task.
  routine: RoutineKind | null
  aiVerdict: AiVerdict | null; aiReason: string | null; aiAmount: number | null; aiAt: string | null
  // Computed
  laborAmount: number              // rate math only (before items/override)
  billedAmount: number             // what the owner is billed for this task (0 when excluded)
  reportUrl: string | null
  /** What looks off about this task. Empty means nothing tripped. */
  flags: BillingFlag[]
  /** The work in plain words (lib/billing-rules cleanTitle) — what the tab, exports and statements show. `name` stays the Breezeway original. */
  title: string
  /** The simple rules (Jon, 2026-12-15) when they apply to this task (switch on, dated on/after `from`); null otherwise. */
  rule: RuleView | null
  /** Broward or Miami (North folds into Broward, the team that reviews it); null when the unit's market is unknown. */
  market: 'Broward' | 'Miami' | null
  /** 'YYYY-MM' when this job missed that (sent) month's billables and is carried onto this month (Jon 2027-01-01). */
  carriedFrom: string | null
  /** The billable model's read (lib/billable-model): should this bill the owner, and why. */
  billable: Billable
  /** What it should bill at the house rate (hours rounded up to 15 min, half-hour minimum) plus owner items. */
  suggested: { amount: number; why: string; basis: 'hours' | 'usual' | 'ai' } | null
  /** The crew's report, audited (lib/billing-evidence). null = not checked yet. */
  evidence: import('./billing-evidence').Evidence | null
  /** The reason behind each flag, in numbers ("$420 vs usual $95 for 6 pest jobs"). */
  flagWhy: Partial<Record<BillingFlag, string>>
  /** Similar-job key: the billable category + the title's first words, unit and numbers stripped. */
  kind: string
  /** What similar jobs were billed once approved (lib/billing-pricebook): the same kind of job, or its
   *  type when the kind is too rare. null = too few to compare. */
  usual: { median: number; low: number; high: number; n: number; recommended: number; scope: 'job' | 'type'; recent: { amount: number; unit: string; day: string }[] } | null
}

/** "Pest control - Eden 2104" and "pest control eden 1101" → "pest|pest control". */
export function jobKind(name: string, unit: string, category: string | null | undefined): string {
  let n = String(name || '').toLowerCase()
  for (const w of String(unit || '').toLowerCase().split(/[^a-z0-9]+/).filter(x => x.length > 2)) n = n.split(w).join(' ')
  // The words that say WHERE a job came from, not WHAT it is ("Field Reported Priority / toilet
  // screw covers", "Preventative Maintenance Task || clean bathroom vent") come off first, or every
  // field report would look like the same job.
  const stripped = n.replace(/\[moved to [^\]]+\]/g, ' ')
    .replace(/(preventa?t?ive|preventive) maintenance( task)?|field reported( priority)?|guest (has )?reported( that)?|\bglitch\b|in[\s-]?house|\(code change\)|\bpriority\b|\burgent\b|\btask\b/g, ' ')
  const words = (stripped.replace(/[^a-z\s]/g, ' ').trim() ? stripped : n).replace(/[^a-z\s]/g, ' ').split(/\s+/)
    .filter(w => w.length > 1 && !/^(the|and|for|in|at|of|to|a|an|is|are|was|has|have|had|not|no|it|its|on|be|being|with|from|this|that|there|need|needs|needed|please|unit|apt|suite|stu|studio|br|bdr|room|de|la|el|en|y|que|del|los|las)$/.test(w))
  return (category || 'other') + '|' + (words.slice(0, 3).join(' ') || 'task')
}

export type ReviewState = 'open' | 'ops_approved' | 'gm_approved'
export type AiVerdict = 'no_charge' | 'bill'

export type RoutineKind = 'unit_check' | 'strip'

/**
 * ROUTINE TASKS. A "Unit check" in Breezeway is an access log — 870 of 890 since July carry the
 * template text "This is for any no task to keep log of your unit access." — and a "Strip &
 * Walkthrough" (1,147 since July, no rate, no description) is the bed strip before a clean. Neither
 * costs an owner anything and neither belongs in a review queue: they close themselves ($0, GM
 * 'auto') exactly like a $0 departure clean. The exceptions are the few whose description says
 * something real ("guest reported no hot water", "restock silverware"): those go to the model once
 * (lib/billing-ai), which answers no_charge (→ closes itself) or bill (→ stays open, flagged, with
 * the reason and a suggested amount the reviewer can take with one click). A human price, note,
 * exclusion, ops approval or cost line always wins over the automation.
 */
// isUnitCheckName / isStripName live in lib/task-names (pure, shared with the scheduler's task tabs).
import { isUnitCheckName, isStripName } from './task-names'
export { isUnitCheckName, isStripName }
// A "Departure clean / unit check" is the clean, not the check — the clean rule owns it.
export const routineKindOf = (name: string): RoutineKind | null =>
  isDepartureCleanName(name) ? null : isUnitCheckName(name) ? 'unit_check' : isStripName(name) ? 'strip' : null
const ACCESS_LOG_RE = /keep (a )?log of (your )?unit access|no task to keep log/i
/** A routine task whose description is blank or the access-log template: nothing to judge. */
export const isBareRoutine = (name: string, description: string | null) =>
  !!routineKindOf(name) && (!String(description || '').trim() || ACCESS_LOG_RE.test(String(description || '')))

/**
 * WHAT LOOKS OFF (Jon, 2026-09-10: "it should highlight or identify things that look off. If a
 * price is above 150, it should flag it"). A flag never blocks approval — a reviewer who has looked
 * can still sign it — it just makes sure the eye lands there first.
 */
export type BillingFlag =
  | 'over_150'        // billed amount above $150 — Jon's line
  | 'no_price'        // MAYBE BILL: the billable model is unsure, the task is finished and still $0
  | 'override_far'    // hand-set amount more than 50% or $50 away from what the task computes to
  | 'no_detail'       // billing detail never pulled, so cost lines may be missing
  | 'duplicate'       // same unit, same day, same task name as another task in the window
  | 'long_hours'      // hourly task over 8 billed hours, or over 8 actual hours on the clock
  | 'no_owner'        // could not be attributed to an owner — will not reach a statement
  | 'ai_bill'         // unit check the model says involved real work — reason + suggested amount attached
  | 'ai_pending'      // unit check with a real description that the model has not judged yet
  | 'changed_after_approval' // final-approved, then its amount changed (gm_amount, migration 193)
  | 'exterior_clean'  // a routine "Property Exterior Clean" — usually not billed, unless it was a deep clean or pressure washing
  | 'not_done'        // hours or a rate on a task Breezeway does not call finished — held at $0
  | 'should_bill'     // the billable model says bill / likely, it is finished, and it is still $0
  | 'billed_routine'  // carries money, but the billable model says it is routine (departure clean, check, common area)
  // (Jon, 2026-11-02: "price better, better flags … actually audit the report submitted and flag if
  // nothing meaningful was added")
  | 'price_outlier'   // far above what the same kind of job usually bills in this window
  | 'repeat_unit'     // the same kind of job billed on the same unit within 14 days
  | 'no_time'         // hourly task finished with no time on the clock — bills $0 labour
  | 'underpriced'     // billed well under what the hours at the house rate come to
  | 'no_report'       // billed, and the crew's report has nothing in it — no photos, no notes
  | 'thin_report'     // billed, and the report is missing photos or any real words about the work

export const FLAG_LABEL: Record<BillingFlag, string> = {
  over_150: 'over $150', no_price: 'maybe billable', override_far: 'override far from computed',
  no_detail: 'detail not pulled', duplicate: 'possible duplicate', long_hours: 'long hours', no_owner: 'no owner',
  ai_bill: 'AI: real work — price it', ai_pending: 'AI check pending',
  not_done: 'not finished in Breezeway', changed_after_approval: 'amount changed after final approval', exterior_clean: 'exterior clean — usually not billed',
  should_bill: 'should bill — still $0', billed_routine: 'billed, but looks routine',
  price_outlier: 'price far above usual', repeat_unit: 'same job again within 14 days', no_time: 'hourly, no time logged',
  underpriced: 'under the house rate', no_report: 'no report — nothing added', thin_report: 'thin report',
}
export const OVER_LINE_USD = 150

export type OwnerGroup = {
  ownerId: string | null
  ownerName: string
  units: number
  tasks: number
  billed: number
  /** Review progress over the WHOLE window, never over a filtered view. */
  open: number; opsApproved: number; gmApproved: number; flagged: number
  labor: number
  laborInhouse: number   // labor $ done by our Homebase staff
  laborVendor: number    // labor $ done by outside vendors
  items: number
  actualMinutes: number
}

const num = (v: any): number | null => {
  if (v == null) return null
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^0-9.\-]/g, ''))
  return Number.isFinite(n) ? n : null
}

export function monthRange(month: string): { from: string; to: string } {
  // month = 'YYYY-MM' (ET calendar month; scheduled_date/finished dates are date strings already)
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''))
  if (!m) {
    const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    return monthRange(now.slice(0, 7))
  }
  const y = Number(m[1]); const mo = Number(m[2])
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate()
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${String(last).padStart(2, '0')}` }
}

// Paginated select — the PostgREST 1000-row cap silently truncates a naive select.
async function pageAll(build: (a: number, b: number) => any, cap = 12000): Promise<any[]> {
  const out: any[] = []
  const page = 1000
  for (let a = 0; a < cap; a += page) {
    const { data, error } = await build(a, a + page - 1)
    if (error) throw new Error(error.message)
    const arr = (data || []) as any[]
    out.push(...arr)
    if (arr.length < page) break
  }
  return out
}

// descr is the one raw->> scalar we pull (a single jsonb ->> extraction — never whole raw over
// thousands of rows). It feeds the editable description on the billing row.
const MIRROR_COLS = 'id, home_id, reference_property_id, type_department, name, status, assignees, assignee_name, finished_by_name, finished_at, total_minutes, rate_paid, scheduled_date, report_url, descr:raw->>description'

/** All mirror tasks that belong to a month: scheduled in it, or (undated) finished in it. */
export async function monthTasks(month: string): Promise<any[]> {
  const { from, to } = monthRange(month)
  return rangeTasks(from, to)
}

/** The same pull over ANY date window (Jon, 2026-08-10: a week, a pay period, a quarter). */
export async function rangeTasks(from: string, to: string): Promise<any[]> {
  const db = supabaseAdmin()
  // The two pulls are independent — running them one after the other doubled the wait on the
  // slowest hop of the board for no reason.
  const [scheduled, undated] = await Promise.all([
    pageAll((a, b) => db.from('breezeway_tasks_sync')
      .select(MIRROR_COLS)
      .gte('scheduled_date', from).lte('scheduled_date', to)
      .order('id').range(a, b)),
    pageAll((a, b) => db.from('breezeway_tasks_sync')
      .select(MIRROR_COLS)
      .is('scheduled_date', null)
      .gte('finished_at', from + 'T00:00:00').lte('finished_at', to + 'T23:59:59')
      .order('id').range(a, b)),
  ])
  const seen: Record<string, boolean> = {}
  const out: any[] = []
  for (const t of scheduled.concat(undated)) {
    const id = String(t.id || '')
    if (!id || seen[id]) continue
    // A deleted row is the ghost Breezeway leaves behind when a task is moved to another day —
    // the replacement is its own row on the new date. Keeping both counted every moved clean
    // TWICE on this board: once on the day it was promised, once on the day it happened.
    if (String((t as any).status || '').toLowerCase() === 'deleted') continue
    seen[id] = true
    out.push(t)
  }
  // Tasks added on Billable Hours that Breezeway would not take (lib/task-extras) — same shape, 'lh-' id.
  try {
    const { readLocalTasks, localAsMirrorRows } = await import('./task-extras')
    for (const t of localAsMirrorRows(await readLocalTasks(), from, to)) if (!seen[t.id]) { seen[t.id] = true; out.push(t) }
  } catch { /* the board still loads without them */ }
  return out
}

export type OwnerMap = { byListing: Record<string, { ownerId: string; ownerName: string }> }

export async function ownerMap(): Promise<OwnerMap> {
  const db = supabaseAdmin()
  const byListing: Record<string, { ownerId: string; ownerName: string }> = {}
  try {
    const { data } = await db.from('guesty_owners').select('id, full_name, listing_ids').limit(1000) // deliberate cap: one row per owner, far fewer than 1,000
    for (const o of (data || []) as any[]) {
      const ids = Array.isArray(o.listing_ids) ? o.listing_ids : []
      for (const lid of ids) {
        const k = String(lid || '')
        if (k && !byListing[k]) byListing[k] = { ownerId: String(o.id), ownerName: String(o.full_name || 'Owner ' + o.id) }
      }
    }
  } catch { /* fail-open: everything groups under Unassigned */ }
  return { byListing }
}

export async function listingNames(ids: string[]): Promise<Record<string, { unit: string; building: string | null; city?: string | null }>> {
  const db = supabaseAdmin()
  const out: Record<string, { unit: string; building: string | null; city?: string | null }> = {}
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    if (!chunk.length) break
    try {
      const { data } = await db.from('guesty_listings').select('id, nickname, title, building, address_city').in('id', chunk)
      for (const l of (data || []) as any[]) {
        out[String(l.id)] = { unit: String(l.nickname || l.title || l.id), building: l.building ? String(l.building) : null, city: l.address_city ? String(l.address_city) : null }
      }
    } catch { /* names fall back to the raw id */ }
  }
  return out
}

function detailItems(costs: any, supplies: any, extras: any, overrides: any): BillingLineItem[] {
  const ov: Record<string, any> = overrides && typeof overrides === 'object' ? overrides : {}
  const items: BillingLineItem[] = []
  const push = (key: string, description: string, type: string, amount: number, bill_to: string | null, kind: 'cost' | 'supply' | 'extra') => {
    const o = num(ov[key])
    const adjusted = kind !== 'extra' && o != null && o !== amount
    items.push({ key, description, type, amount: adjusted ? (o as number) : amount, originalAmount: adjusted ? amount : null, bill_to, kind })
  }
  const cArr = Array.isArray(costs) ? costs : []
  for (let i = 0; i < cArr.length; i++) {
    const c = cArr[i]
    const amt = num(c?.cost)
    if (amt == null) continue
    const type = String((c?.type_cost && (c.type_cost.name || c.type_cost.type)) || c?.type || c?.category || 'Cost').trim()
    push('cost:' + (c?.id ?? i), String(c?.description || type), type, amt, c?.bill_to ? String(c.bill_to) : null, 'cost')
  }
  const sArr = Array.isArray(supplies) ? supplies : []
  for (let i = 0; i < sArr.length; i++) {
    const s = sArr[i]
    // unit_cost is per piece: with no total_price, the line is unit_cost × quantity (it billed ×1 before).
    const qty = Number(s?.quantity) > 0 ? Number(s.quantity) : 1
    const unitCost = num(s?.unit_cost)
    const amt = s?.total_price != null ? num(s.total_price) : unitCost == null ? null : Math.round(unitCost * qty * 100) / 100
    if (amt == null) continue
    if (s?.billable === false) continue
    push('supply:' + (s?.id ?? i), String(s?.name || s?.description || 'Supply') + (s?.quantity && Number(s.quantity) > 1 ? ' ×' + Number(s.quantity) : ''), 'Supply', amt, s?.bill_to ? String(s.bill_to) : null, 'supply')
  }
  const eArr = Array.isArray(extras) ? extras : []
  for (let i = 0; i < eArr.length; i++) {
    const e = eArr[i]
    const amt = num(e?.amount)
    if (amt == null) continue
    // Our line items can be typed: a supplies cost added on the board (Jon, 2026-08-21: "be able
    // to add labor cost and supplies cost") displays as a supply. The key stays 'extra:<i>' —
    // that prefix, not the kind, is what marks an item as OURS for editing/round-tripping.
    push('extra:' + i, String(e?.description || 'Adjustment'), e?.kind === 'supply' ? 'Supply' : (String(e?.type || '').trim() || 'Adjustment'), amt, e?.bill_to ? String(e.bill_to) : 'owner', e?.kind === 'supply' ? 'supply' : 'extra')
  }
  return items
}

// The one definition of "done", kept in its own import-free module so the client-side review
// board can use the same rule without importing this file's admin Supabase client. Re-exported
// here because every existing caller reaches for it via lib/billing.
export { TASK_DONE_RE, isTaskDone } from './task-done'
import { isTaskDone } from './task-done'


/**
 * The rate side of the bill: hourly rate × hours, or the flat piece rate.
 *
 * NOTHING BILLS OFF AN UNFINISHED TASK (Jon, 2026-09-18: "billable hours should only be
 * completed, meaning the task in Breezeway should be a completed task"). Hours accrue on a task
 * while it is still open — 21 in-progress tasks are carrying logged minutes right now — and a
 * piece rate is worth its full amount from the moment it is set, so both could reach an owner's
 * statement for work that is not finished. The charge is held at zero until Breezeway says the
 * task is done, and the task is flagged rather than silently dropped so the hours are still
 * visible on the board.
 *
 * `finished` is REQUIRED, not optional-defaulting-to-true, so that any new caller has to answer
 * the question. An optional parameter here would mean the next call site written silently opts
 * out of the rule, which is the failure this is meant to prevent.
 *
 * A human override still wins: every caller applies `override_amount` ahead of this, which is
 * the escape hatch for a job that genuinely needs billing before Breezeway is tidied up.
 */
export function laborAmount(ratePaid: number | null, rateType: string | null, actualMinutes: number | null, billedHours: number | null, finished: boolean): number {
  if (!finished) return 0
  const rate = ratePaid == null ? 0 : ratePaid
  if (!rate) return 0
  if (String(rateType || '').toLowerCase() === 'hourly') {
    const hours = billedHours != null ? billedHours : (actualMinutes != null ? actualMinutes / 60 : 0)
    return Math.round(rate * hours * 100) / 100
  }
  return rate // 'piece' (Breezeway's default) — the rate IS the price of the job
}

// ── Building-level (exterior/common-area) owner attribution ─────────────────
// Breezeway carries building properties with no Guesty listing — "Eden Exterior", "Rustic
// Exterior", trash/common-area routes. Jon: those belong to the BUILDING's owner (Rustic
// exterior → Rustic's owner, Eden exterior → Eden's owner). We resolve the Breezeway property
// NAME via home_id, parse the building token out of it, and assign the owner who owns that
// building's units — only when one owner clearly dominates the building (≥60% of its owned
// units), so a shared building can never quietly misbill.
type TokenOwner = Record<string, { ownerId: string; ownerName: string }>

async function buildingOwnerTokens(owners: OwnerMap): Promise<TokenOwner> {
  const db = supabaseAdmin()
  const tally: Record<string, Record<string, number>> = {}
  try {
    const { data } = await db.from('guesty_listings').select('id, building, nickname').limit(1000) // deliberate cap: one row per listing, ~290 in the portfolio
    for (const l of (data || []) as any[]) {
      const own = owners.byListing[String(l.id)]
      if (!own) continue
      const tokens: string[] = []
      if (l.building) tokens.push(String(l.building))
      const first = String(l.nickname || '').trim().split(/\s+/)[0]
      if (first) tokens.push(first)
      for (const raw of tokens) {
        const tok = raw.toLowerCase().replace(/[^a-z0-9]/g, '')
        if (tok.length < 3 || /^\d+$/.test(tok)) continue
        if (!tally[tok]) tally[tok] = {}
        tally[tok][own.ownerId] = (tally[tok][own.ownerId] || 0) + 1
      }
    }
  } catch { /* attribution just stays off */ }
  const out: TokenOwner = {}
  for (const tok of Object.keys(tally)) {
    const counts = tally[tok]
    const ids = Object.keys(counts)
    let total = 0; let best = ''; let bestN = 0
    for (const id of ids) { total += counts[id]; if (counts[id] > bestN) { bestN = counts[id]; best = id } }
    if (best && total > 0 && bestN / total >= 0.6) {
      const name = ownerNameFor(owners, best)
      if (name) out[tok] = { ownerId: best, ownerName: name }
    }
  }
  return out
}
function ownerNameFor(owners: OwnerMap, ownerId: string): string | null {
  const keys = Object.keys(owners.byListing)
  for (const k of keys) if (owners.byListing[k].ownerId === ownerId) return owners.byListing[k].ownerName
  return null
}
/** Match a building property name ("Eden Exterior") to a building token owner. Longest token wins. */
function ownerFromName(name: string, tokens: TokenOwner): { ownerId: string; ownerName: string } | null {
  const spaced = ' ' + String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' '
  // "17 West Property" must find the token the building "17WEST" makes ("17west"), so a second
  // reading closes the gap between a digit and a letter (Jon, 2026-09-10: "17west property is
  // 17west"). Only that gap — "eden exterior" never becomes "edenexterior".
  const glued = spaced.replace(/(\d) +([a-z])/g, '$1$2').replace(/([a-z]) +(\d)/g, '$1$2')
  let hit: { ownerId: string; ownerName: string } | null = null
  let hitLen = 0
  for (const tok of Object.keys(tokens)) {
    if (tok.length > hitLen && (spaced.indexOf(' ' + tok + ' ') >= 0 || glued.indexOf(' ' + tok + ' ') >= 0)) { hit = tokens[tok]; hitLen = tok.length }
  }
  return hit
}

/**
 * Buildings we no longer manage never reach a statement (Jon, 2026-09-10: "waves property, that
 * is no longer a listing we manage"). The list is the ops preset `groups.skip` — the same one
 * that keeps them out of health scoring and ops plans — so one setting retires a building
 * everywhere. Matched as a whole word against the unit, the building and the Breezeway property.
 */
function skippedBuildingRe(skip: string[]): RegExp | null {
  const words = skip.map(x => String(x || '').trim().toLowerCase().replace(/[^a-z0-9 ]+/g, '')).filter(Boolean)
  if (!words.length) return null
  return new RegExp('(^|[^a-z0-9])(' + words.map(w => w.replace(/ +/g, '[\\s-]*')).join('|') + ')([^a-z0-9]|$)', 'i')
}

/** Assemble the month's billing view: mirror ⋈ details ⋈ adjustments ⋈ owners ⋈ listing names. */
export async function billingMonth(month: string, opts: { carry?: boolean } = {}): Promise<{ tasks: BillingTask[]; owners: OwnerGroup[]; missingDetail: number }> {
  const { from, to } = monthRange(month)
  const base = await billingRange(from, to)
  if (opts.carry === false) return base
  // CARRY-OVER (Jon, 2027-01-01: "anything that wasn't billed previously, meaning wasn't on the billables … needs to be
  // moved to this month. With the old dates, and they should be indicated that these were not billed last"). A sent
  // month whose send recorded its line ids: each finished job in it that bills under today's rules and was NOT on
  // that send shows here, on the first unsent month after it, with its own date and the "Not billed last month" flag.
  // A sent month is never edited. A job already on any send never carries again. A person's $0 final yes stays $0.
  let sent: Record<string, any> = {}
  try { sent = (await getSetting<Record<string, any>>(BILLING_SENT_KEY, {})) || {} } catch { return base }
  const fromMonths = carryTargets(sent, month)
  if (!fromMonths.length) return base
  const onSend = sentIdsOf(sent)
  const have = new Set(base.tasks.map(t => t.id))
  const extra: BillingTask[] = []
  for (const fm of fromMonths) {
    const r = monthRange(fm)
    const src = await billingRange(r.from, r.to, { forceRules: true, carriedFrom: fm })
    for (const t of src.tasks) {
      if (have.has(t.id) || onSend.has(t.id)) continue
      if (!isTaskDone(t.status, t.finishedAt) || t.excluded || !t.rule || t.rule.bucket === 'not_billed') continue
      if (t.reviewState === 'gm_approved' && t.gmBy && t.gmBy !== 'auto' && t.gmAmount === 0) continue
      have.add(t.id); extra.push(t)
    }
  }
  if (!extra.length) return base
  const tasks = [...base.tasks, ...extra]
  return { tasks, owners: ownerGroupsOf(tasks), missingDetail: tasks.filter(t => !t.hasDetail).length }
}

/** Assemble the billing view for ANY date window. billingMonth is this with a month's endpoints. */
// The Homebase roster changes on the order of weeks; fetching it live added a full external
// network hop to every load of the board. Cached in app_settings for 6 hours — the same pattern
// as the timecards cache in the route. Any failure falls back to the live call, and an empty
// roster is never cached so one bad pull cannot blank the crew split for six hours.
async function cachedEmployeeNames(): Promise<string[]> {
  const KEY = 'homebase_roster_cache'
  try {
    const c = await getSetting<{ at: number; names: string[] }>(KEY, { at: 0, names: [] })
    if (c && Array.isArray(c.names) && c.names.length && Date.now() - Number(c.at) < 6 * 3600_000) return c.names
  } catch { /* fall through to live */ }
  const names = await getEmployeeNames()
  if (names.length) setSetting(KEY, { at: Date.now(), names }, 'billing-cache').catch(() => null)
  return names
}

const doerOf = (t: { finishedBy?: string | null; assignees: { name?: string | null }[] }): string => String(t.finishedBy || (t.assignees[0] && t.assignees[0].name) || '')

export async function billingRange(rFrom: string, rTo: string, opts: { forceRules?: boolean; carriedFrom?: string } = {}): Promise<{ tasks: BillingTask[]; owners: OwnerGroup[]; missingDetail: number }> {
  const db = supabaseAdmin()
  const [raw, owners] = await Promise.all([rangeTasks(rFrom, rTo), ownerMap()])
  // Homebase roster - a task's doer that matches an employee is in-house labor,
  // a named doer that matches nobody is an outside vendor. No roster (API down)
  // means crew stays null everywhere rather than mislabelling.
  let staffNames: string[] = []
  try { staffNames = await cachedEmployeeNames() } catch { /* crew stays null */ }
  const ids = raw.map(t => String(t.id))
  const details: Record<string, any> = {}
  const adjs: Record<string, any> = {}
  // A month is ~8 chunks; awaiting each of the sixteen queries in turn cost ~2s of pure
  // round-trip time. The chunks are disjoint, so they can all be in flight at once.
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 400) { const c = ids.slice(i, i + 400); if (c.length) chunks.push(c) }
  await Promise.all(chunks.map(async chunk => {
    await Promise.all([
      (async () => {
        try {
          const { data } = await db.from('breezeway_billing_details').select('task_id, bill_to, rate_type, costs, supplies, synced_at').in('task_id', chunk)
          for (const d of (data || []) as any[]) details[String(d.task_id)] = d
        } catch { /* detail-less rows still render */ }
      })(),
      (async () => {
        try {
          const { data } = await db.from('billing_adjustments').select('*').in('task_id', chunk)
          for (const a of (data || []) as any[]) adjs[String(a.task_id)] = a
        } catch { /* overlay optional */ }
      })(),
    ])
  }))
  const listingIds: string[] = []
  const seenL: Record<string, boolean> = {}
  for (const t of raw) {
    const lid = String(t.reference_property_id || '')
    if (lid && !seenL[lid]) { seenL[lid] = true; listingIds.push(lid) }
  }
  const names = await listingNames(listingIds)

  // Building/exterior tasks: no Guesty listing (or one no owner claims) — resolve the Breezeway
  // property name via home_id and prepare building→owner tokens so "Eden Exterior" bills Eden's
  // owner and "Rustic Exterior" bills Rustic's.
  const orphanHomes: number[] = []
  const seenH: Record<string, boolean> = {}
  for (const t of raw) {
    const lid = String(t.reference_property_id || '')
    const hid = Number(t.home_id)
    if ((!lid || !owners.byListing[lid]) && Number.isFinite(hid) && !seenH[String(hid)]) { seenH[String(hid)] = true; orphanHomes.push(hid) }
  }
  const propName: Record<string, { name: string; ref: string | null }> = {}
  for (let i = 0; i < orphanHomes.length; i += 200) {
    const chunk = orphanHomes.slice(i, i + 200)
    if (!chunk.length) break
    try {
      const { data } = await db.from('breezeway_properties').select('home_id, name, reference_property_id').in('home_id', chunk)
      for (const p of (data || []) as any[]) propName[String(p.home_id)] = { name: String(p.name || ''), ref: p.reference_property_id ? String(p.reference_property_id) : null }
    } catch { /* those tasks just stay unattributed */ }
  }
  const tokens = orphanHomes.length ? await buildingOwnerTokens(owners) : {}

  // Retired buildings (ops preset groups.skip, e.g. Waves) are dropped before anything is billed.
  let skipRe: RegExp | null = null
  try { skipRe = skippedBuildingRe((await getOpsPresets()).groups.skip) } catch { skipRe = null }
  const kept = !skipRe ? raw : raw.filter(t => {
    const lid = String(t.reference_property_id || '')
    const hid = t.home_id != null ? String(t.home_id) : ''
    const nm = names[lid], prop = hid ? propName[hid] : undefined
    const hay = [nm && nm.unit, nm && nm.building, prop && prop.name].filter(Boolean).join(' | ')
    return !skipRe!.test(hay)
  })

  const tasks: BillingTask[] = kept.map(t => {
    const id = String(t.id)
    const lid = String(t.reference_property_id || '') || null
    const d = details[id] || null
    const a = adjs[id] || null
    const hid = t.home_id != null ? String(t.home_id) : ''
    const prop = hid ? propName[hid] : undefined
    let own = lid ? owners.byListing[lid] : undefined
    if (!own && prop && prop.ref) own = owners.byListing[prop.ref]
    if (!own && prop && prop.name) { const hit = ownerFromName(prop.name, tokens); if (hit) own = hit }
    const items = detailItems(d && d.costs, d && d.supplies, a && a.extra_items, a && a.item_overrides)
    const ratePaid = num(t.rate_paid)
    const rateType = d && d.rate_type ? String(d.rate_type) : null
    const billedHours = a && a.billed_hours != null ? Number(a.billed_hours) : null
    const done = isTaskDone(t.status, t.finished_at)
    const labor = laborAmount(ratePaid, rateType, t.total_minutes != null ? Number(t.total_minutes) : null, billedHours, done)
    const itemsTotal = items.reduce((s, x) => s + (String(x.bill_to || 'owner') === 'guest' ? 0 : x.amount), 0)
    const excluded = !!(a && a.excluded)
    const override = a && a.override_amount != null ? Number(a.override_amount) : null
    const billed = excluded ? 0 : (override != null ? override : Math.round((labor + itemsTotal) * 100) / 100)
    // Departure cleans are routine — AUTO-REVIEWED (Jon 2026-08-07) so they never clog the
    // To-review worklist. Guard: one that actually carries a billed amount still needs human
    // eyes, and an explicit human review always wins over the auto mark.
    let reviewedBy = a && a.reviewed_by ? String(a.reviewed_by) : null
    let reviewedAt = a && a.reviewed_at ? String(a.reviewed_at) : null
    if (!reviewedBy && billed === 0 && isDepartureCleanName(t.name)) { reviewedBy = 'auto'; reviewedAt = null }
    // The two-stage state. A $0 departure clean that nobody has touched is signed off as 'auto' —
    // there is nothing to approve and it must not clog either queue — but the moment a human has
    // set any state, or the clean carries money, it is a real row that needs real eyes.
    let reviewState: ReviewState = a && (a.review_state === 'ops_approved' || a.review_state === 'gm_approved') ? a.review_state : 'open'
    let gmBy = a && a.gm_by ? String(a.gm_by) : null
    if (reviewState === 'open' && billed === 0 && isDepartureCleanName(t.name)) { reviewState = 'gm_approved'; gmBy = 'auto' }
    // Routine tasks (unit check, strip) close themselves at $0 unless a human touched them or the model saw real work.
    const descr = t.descr ? String(t.descr) : null
    const routine = routineKindOf(t.name)
    const aiVerdict: AiVerdict | null = a && (a.ai_verdict === 'no_charge' || a.ai_verdict === 'bill') ? a.ai_verdict : null
    const humanTouched = !!a && (a.override_amount != null || !!a.excluded || !!a.ops_by || !!(a.note && !/^AI:/.test(String(a.note))))
    if (reviewState === 'open' && routine && billed === 0 && !humanTouched && (isBareRoutine(t.name, descr) || aiVerdict === 'no_charge')) {
      reviewState = 'gm_approved'; gmBy = 'auto'
    }
    const doerName = (Array.isArray(t.assignees) && t.assignees[0] && t.assignees[0].name ? String(t.assignees[0].name) : '') || String(t.assignee_name || '') || String(t.finished_by_name || '')
    const crew: 'inhouse' | 'vendor' | null = doerName && staffNames.length
      ? (nameMatchesRoster(doerName, staffNames) ? 'inhouse' : 'vendor')
      : null
    return {
      id, listingId: lid,
      unit: lid && names[lid] ? names[lid].unit : (prop && prop.name ? prop.name : (lid || '—')),
      building: lid ? ((names[lid] && names[lid].building) || null) : null,
      ownerId: own ? own.ownerId : null,
      ownerName: own ? own.ownerName : 'Unassigned owner',
      department: String(t.type_department || 'other'),
      name: String(t.name || 'Task ' + id),
      description: descr,
      status: String(t.status || ''),
      assignees: Array.isArray(t.assignees) ? t.assignees : (t.assignee_name ? [{ id: null, name: String(t.assignee_name) }] : []),
      finishedBy: t.finished_by_name ? String(t.finished_by_name) : null,
      scheduledDate: t.scheduled_date ? String(t.scheduled_date).slice(0, 10) : null,
      finishedAt: t.finished_at ? String(t.finished_at) : null,
      actualMinutes: t.total_minutes != null ? Number(t.total_minutes) : null,
      ratePaid, rateType,
      billTo: d && d.bill_to ? String(d.bill_to) : null,
      items,
      hasDetail: !!d,
      detailSyncedAt: d && d.synced_at ? String(d.synced_at) : null,
      excluded,
      note: a && a.note ? String(a.note) : null,
      overrideAmount: override,
      billedHours,
      reviewedBy,
      reviewedAt,
      reviewState,
      opsBy: a && a.ops_by ? String(a.ops_by) : null, opsAt: a && a.ops_at ? String(a.ops_at) : null,
      gmBy, gmAt: a && a.gm_at ? String(a.gm_at) : null,
      gmAmount: a && a.gm_amount != null && Number.isFinite(Number(a.gm_amount)) ? Number(a.gm_amount) : null,
      routine,
      aiVerdict, aiReason: a && a.ai_reason ? String(a.ai_reason) : null,
      aiAmount: a && a.ai_amount != null && Number.isFinite(Number(a.ai_amount)) ? Number(a.ai_amount) : null,
      aiAt: a && a.ai_at ? String(a.ai_at) : null,
      crew,
      laborAmount: labor,
      billedAmount: billed,
      reportUrl: t.report_url ? String(t.report_url) : null,
      flags: [],
      title: cleanTitle(t.name),
      rule: null,
      market: billingMarketOf(lid && names[lid] ? marketKnown(names[lid].building, names[lid].city, names[lid].unit) : prop && prop.name ? marketKnown(null, null, prop.name) : null),
      carriedFrom: opts.carriedFrom || null,
      billable: null as any,
      suggested: null, evidence: null, flagWhy: {}, kind: '', usual: null,
    }
  })

  // ── WHAT LOOKS OFF ──────────────────────────────────────────────────────────────────────────
  // Computed over the whole window because one of the checks (duplicate) needs the neighbours.
  const seenKey: Record<string, number> = {}
  for (const t of tasks) {
    const k = (t.listingId || t.unit) + '|' + (t.scheduledDate || (t.finishedAt || '').slice(0, 10)) + '|' + t.name.trim().toLowerCase()
    seenKey[k] = (seenKey[k] || 0) + 1
  }
  // THE BILLABLE MODEL (lib/billable-model): Jon's rule, what we billed before, and the model's read.
  let bModel: any = null
  try { bModel = await loadModel() } catch { /* rules alone */ }
  for (const t of tasks) {
    t.billable = classify({
      id: t.id, department: t.department, name: t.name, description: t.description, actualMinutes: t.actualMinutes,
      laborAmount: t.laborAmount, itemsOwner: t.items.reduce((s2, x) => s2 + (String(x.bill_to || 'owner') === 'guest' ? 0 : x.amount), 0),
      routine: t.routine, isDeparture: isDepartureCleanName(t.name), aiVerdict: t.aiVerdict,
    }, bModel)
  }
  // INSPECTIONS NEVER BILL (Jon, 2026-11-02: "Inspections should not be charged … never, because
  // work is not done"). An inspection finds the work; the repair it raises is what bills. So an
  // inspection is never suggested a price, never "should bill", and one carrying money is flagged.
  for (const t of tasks) {
    if (/inspection/i.test(t.department) || /\binspect(ion|ed|ing)?\b|walk[\s-]?through/i.test(t.name)) {
      t.billable = { ...(t.billable || {} as any), verdict: 'no', category: 'inspection', reasons: ['Inspections are never billed to owners — the repair it finds is what bills'] }
    }
  }
  // ── PRICE + REPORT CONTEXT (Jon, 2026-11-02) ────────────────────────────────────────────────
  let houseRate = 40
  let rulesSetting = readRulesSetting(null)
  try { rulesSetting = readRulesSetting(await getSetting<any>(RULES_KEY, null)) } catch { /* off */ }
  try { const r = await getSetting<any>('billing_default_rate', null); if (Number(r?.rate) > 0) houseRate = Number(r.rate) } catch { /* $40 */ }
  let evidence: Record<string, any> = {}
  try { const { readEvidence } = await import('./billing-evidence'); evidence = await readEvidence() } catch { /* unchecked */ }
  let book: Record<string, any> = {}, bookCats: Record<string, any> = {}
  try { const { readPricebook } = await import('./billing-pricebook'); const pb = await readPricebook(); book = pb?.kinds || {}; bookCats = pb?.categories || {} } catch { /* no history yet */ }
  // DEEP CLEAN = THE UNIT'S CLEANING FEE (Jon, 2026-12-09: "if departure clean is 150, we then charge 150
  // for the deep clean post departure ... that's the cost").
  const { isUnitDeepCleanName, isBatteryName } = await import('./billing-engineer-rules')
  const feeOf: Record<string, number> = {}
  try {
    const ids = Array.from(new Set(tasks.filter(t => t.listingId && isUnitDeepCleanName(t.name)).map(t => String(t.listingId))))
    if (ids.length) {
      const { cleaningFeeOf } = await import('./admin-desk-shared')
      const { data } = await supabaseAdmin().from('guesty_listings').select('id, rawPrices:raw->prices, rawFinFee:raw->financials->cleaningFee').in('id', ids)
      for (const l of (data || []) as any[]) { const f = cleaningFeeOf(l.rawPrices, l.rawFinFee); if (f) feeOf[String(l.id)] = f }
    }
  } catch { /* no fee: falls back to the usual pricing */ }
  const ownerItems = (t: BillingTask) => t.items.reduce((s2, x) => s2 + (String(x.bill_to || 'owner') === 'guest' ? 0 : x.amount), 0)
  for (const t of tasks) {
    t.kind = jobKind(t.name, t.unit, t.billable?.category)
    t.evidence = evidence[t.id] || null
    // COMPARATIVE PRICING (Jon, 2026-11-02: "study rates and use comparative pricing and have a
    // recommended rate"): the same job when there are 3+ approved, else its type when there are 5+.
    const pk = book[t.kind], pc = bookCats[t.billable?.category || 'other']
    const comp = pk && pk.n >= 3 ? { e: pk, scope: 'job' as const } : pc && pc.n >= 5 ? { e: pc, scope: 'type' as const } : null
    t.usual = comp ? { median: comp.e.median, low: comp.e.low, high: comp.e.high, n: comp.e.n, recommended: comp.e.recommended ?? Math.round(comp.e.median / 5) * 5, scope: comp.scope, recent: comp.e.recent || [] } : null
    const finished = isTaskDone(t.status, t.finishedAt)
    if (!finished || t.excluded || isDepartureCleanName(t.name) || t.billable?.verdict === 'no') continue
    const hrs = t.billedHours != null ? t.billedHours : t.actualMinutes != null && t.actualMinutes > 0 ? t.actualMinutes / 60 : 0
    const items = ownerItems(t)
    const like = t.usual ? (t.usual.scope === 'job' ? t.usual.n + ' similar approved jobs' : t.usual.n + ' approved ' + String(t.billable?.category || 'other').replace('_', ' ') + ' jobs') + ' ($' + Math.round(t.usual.low) + '–$' + Math.round(t.usual.high) + ')' : ''
    const fee = t.listingId && isUnitDeepCleanName(t.name) ? feeOf[String(t.listingId)] : undefined
    if (fee) {
      t.suggested = { amount: Math.round((fee + items) * 100) / 100, basis: 'usual', why: "the unit's cleaning fee $" + Math.round(fee) + (items ? ' + supplies $' + Math.round(items) : '') }
      continue
    }
    if (isBatteryName(t.name)) {
      // Labor is free; only the battery itself, when it is being charged.
      if (items > 0) t.suggested = { amount: Math.round(items * 100) / 100, basis: 'usual', why: 'battery cost only — the labor is free' }
      continue
    }
    if (hrs > 0 && t.crew !== 'vendor') {
      // THE RECOMMENDED RATE: the hours at the house rate, never below what similar jobs were approved
      // at (a 10-minute fix is not billed $7 when that job always bills $40). Far above the norm, the
      // hours still stand, with a note to check the time.
      const billH = Math.max(0.5, Math.ceil(hrs * 4 - 1e-9) / 4)
      const byHours = Math.round((houseRate * billH + items) * 100) / 100
      const hoursWhy = billH + 'h × $' + houseRate + (items ? ' + parts $' + Math.round(items) : '')
      let amount = byHours, why = hoursWhy
      if (t.usual && byHours < t.usual.low) { amount = Math.max(byHours, t.usual.low); why = hoursWhy + ' = $' + Math.round(byHours) + ', raised to the low end of ' + like }
      // Above the norm: the hours still decide (the time was worked), but it says so — check the clock.
      else if (t.usual && byHours > t.usual.high * 1.5) { why = hoursWhy + ' — well above ' + like + '; check the time logged' }
      else if (t.usual) why = hoursWhy + ', in line with ' + like
      t.suggested = { amount: Math.round(amount * 100) / 100, basis: 'hours', why }
    } else if (t.usual) {
      // No time on the clock: what similar jobs were approved at.
      t.suggested = { amount: t.usual.recommended, basis: 'usual', why: 'recommended from ' + like }
    } else if (t.aiAmount != null && t.aiAmount > 0) {
      t.suggested = { amount: t.aiAmount + items, basis: 'ai', why: 'AI estimate' + (items ? ' + parts' : '') }
    }
  }
  // What the same kind of job usually bills here, and when it was billed on the same unit.
  const priced: Record<string, number[]> = {}
  const billedOn: Record<string, { id: string; day: string }[]> = {}
  for (const t of tasks) {
    if (t.excluded || t.billedAmount <= 0) continue
    ;(priced[t.kind] = priced[t.kind] || []).push(t.billedAmount)
    const day = (t.scheduledDate || (t.finishedAt || '').slice(0, 10))
    if (day) (billedOn[(t.listingId || t.unit) + '|' + t.kind] = billedOn[(t.listingId || t.unit) + '|' + t.kind] || []).push({ id: t.id, day })
  }
  const median = (a: number[]) => { const b = a.slice().sort((x, y) => x - y); const m = Math.floor(b.length / 2); return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2 }
  const dayGap = (a: string, b: string) => Math.abs(Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000
  const $ = (n: number) => '$' + (Math.round(n * 100) / 100).toLocaleString('en-US')

  for (const t of tasks) {
    const f: BillingFlag[] = []
    const why: Partial<Record<BillingFlag, string>> = {}
    const finished = isTaskDone(t.status, t.finishedAt)
    if (t.billedAmount > OVER_LINE_USD) { f.push('over_150'); why.over_150 = $(t.billedAmount) + ' — over the $' + OVER_LINE_USD + ' line' }
    const unpriced = finished && !t.excluded && t.billedAmount === 0 && t.overrideAmount == null && t.reviewState !== 'gm_approved'
    if (unpriced && (t.billable.verdict === 'bill' || t.billable.verdict === 'likely')) f.push('should_bill')
    else if (unpriced && t.billable.verdict === 'maybe' && !isDepartureCleanName(t.name) && !t.routine) f.push('no_price')
    if (t.billedAmount > 0 && t.billable.verdict === 'no' && (t.overrideAmount == null || t.billable.category === 'inspection')) { f.push('billed_routine'); if (t.billable.category === 'inspection') why.billed_routine = 'an inspection — inspections are never billed' }
    // Jon, 2026-12-09: a routine "Property Exterior Clean" is flagged, usually not billable, unless it was a
    // deep clean or pressure washing.
    if (isExteriorCleanName(t.name) && !t.excluded) { f.push('exterior_clean'); why.exterior_clean = isDeepOrPressureWash(t.name + ' ' + (t.description || '')) ? 'deep clean or pressure washing — billable' : 'routine exterior clean — usually not billed; bill only if it was a deep clean or pressure washing' }
    if (t.routine && t.reviewState === 'open' && t.overrideAmount == null && !t.excluded) {
      if (t.aiVerdict === 'bill') f.push('ai_bill')
      else if (!t.aiVerdict && t.billedAmount === 0 && !isBareRoutine(t.name, t.description)) f.push('ai_pending')
    }
    if (t.overrideAmount != null) {
      const computed = Math.round((t.laborAmount + t.items.reduce((s2, x) => s2 + (String(x.bill_to || 'owner') === 'guest' ? 0 : x.amount), 0)) * 100) / 100
      const gap = Math.abs(t.overrideAmount - computed)
      if (computed > 0 ? (gap / computed > 0.5 || gap > 50) : t.overrideAmount > 50) { f.push('override_far'); why.override_far = 'set by hand at ' + $(t.overrideAmount) + ', the task computes to ' + $(computed) }
    }
    // Noise cut: a $0 row that is not meant to bill does not need its detail or owner chased.
    const matters = t.billedAmount > 0 || f.includes('should_bill') || f.includes('ai_bill')
    if (!t.hasDetail && !t.excluded && matters) f.push('no_detail')
    const k = (t.listingId || t.unit) + '|' + (t.scheduledDate || (t.finishedAt || '').slice(0, 10)) + '|' + t.name.trim().toLowerCase()
    if ((seenKey[k] || 0) > 1 && !isDepartureCleanName(t.name) && !t.routine) { f.push('duplicate'); why.duplicate = 'same title on the same unit the same day' }
    if ((t.billedHours != null && t.billedHours > 8) || (t.actualMinutes != null && t.actualMinutes > 8 * 60)) { f.push('long_hours'); why.long_hours = (Math.round((t.billedHours ?? (t.actualMinutes || 0) / 60) * 10) / 10) + 'h on one task' }
    // Work that WOULD have billed but is held back by the rule above. Flagged only when there is
    // something to hold back, so the ordinary open task does not light up the board.
    if (!finished && !t.excluded && t.overrideAmount == null &&
        ((t.actualMinutes != null && t.actualMinutes > 0) || t.billedHours != null || (t.ratePaid != null && t.ratePaid > 0))) f.push('not_done')
    if (!t.ownerId && !t.excluded && matters) f.push('no_owner')
    // ── THE NEW CHECKS ──
    if (finished && !t.excluded && t.billedAmount > 0) {
      // Against the approved history first; this window's own prices when there is no history.
      const peers = priced[t.kind] || []
      const ref = t.usual && t.usual.n >= 4 ? { med: t.usual.median, n: t.usual.n, src: 'approved before' } : peers.length >= 4 ? { med: median(peers), n: peers.length, src: 'this window' } : null
      if (ref && ref.med > 0 && t.billedAmount > Math.max(75, ref.med * 2.5)) { f.push('price_outlier'); why.price_outlier = $(t.billedAmount) + ' vs usual ' + $(ref.med) + ' (' + ref.n + ' similar jobs, ' + ref.src + ')' }
      const day = t.scheduledDate || (t.finishedAt || '').slice(0, 10)
      const near = day ? (billedOn[(t.listingId || t.unit) + '|' + t.kind] || []).filter(x => x.id !== t.id && dayGap(x.day, day) <= 14) : []
      if (near.length && !isDepartureCleanName(t.name) && !t.routine && !f.includes('duplicate')) { f.push('repeat_unit'); why.repeat_unit = 'also billed ' + near.map(x => x.day.slice(5)).join(', ') + ' on this unit' }
      if (t.suggested && t.suggested.basis === 'hours' && t.overrideAmount == null && t.billable?.verdict !== 'maybe' && t.billedAmount < t.suggested.amount * 0.8) { f.push('underpriced'); why.underpriced = $(t.billedAmount) + ' — ' + t.suggested.why + ' = ' + $(t.suggested.amount) }
    }
    if (finished && !t.excluded && (t.ratePaid || 0) > 0 && String(t.rateType || '').toLowerCase() === 'hourly' && !(t.actualMinutes && t.actualMinutes > 0) && t.billedHours == null && t.overrideAmount == null) { f.push('no_time'); why.no_time = 'hourly at ' + $(t.ratePaid || 0) + '/h with no time logged — bills $0 labour' }
    if (f.includes('should_bill') && t.suggested) why.should_bill = 'suggest ' + $(t.suggested.amount) + ' (' + t.suggested.why + ')'
    // THE REPORT AUDIT: only where money is involved.
    if (finished && !t.excluded && (t.billedAmount > 0 || f.includes('should_bill')) && t.evidence) {
      if (t.evidence.verdict === 'none') { f.push('no_report'); why.no_report = t.evidence.why }
      else if (t.evidence.verdict === 'thin') { f.push('thin_report'); why.thin_report = t.evidence.why }
    }
    // THE SIMPLE RULES (Jon, 2026-12-15): $40/h on completed time, no delivery, maintenance only, proof
    // before approval. From the switch's date on, the rule's amount IS the bill (a hand-typed amount no
    // longer counts; hours do). November and anything before `from` stay exactly as they were.
    if (opts.forceRules || underRules(rulesSetting, t.scheduledDate)) {
      // Breezeway Labor cost lines are the tech's entered time (Jon 2027-01-01): they set the hours and are NOT added
      // again as owner items, so a job with both is never charged twice.
      const laborEntered = t.items.reduce((s2, x) => s2 + (String(x.bill_to || 'owner') !== 'guest' && x.kind === 'cost' && isLaborType(x.type) ? x.amount : 0), 0)
      t.rule = judgeTask({
        name: t.name, description: t.description, department: t.department, actualMinutes: t.actualMinutes, billedHours: t.billedHours,
        laborEntered, carriedFrom: t.carriedFrom,
        // Off the Homebase roster is not enough to call it a vendor (Penny 1-1: in-house techs missing from Homebase).
        vendor: t.crew === 'vendor' && vendorHit(doerOf(t), rulesSetting.vendors) ? doerOf(t) : null,
        offRoster: t.crew === 'vendor' && !vendorHit(doerOf(t), rulesSetting.vendors) ? doerOf(t) : null,
        itemsOwner: t.carriedFrom ? 0 : ownerItems(t) - laborEntered, excluded: t.excluded, routine: !!t.routine || isDepartureCleanName(t.name),
        evidence: t.evidence ? { photos: Number(t.evidence.photos) || 0, words: Number(t.evidence.words) || 0, answered: Number(t.evidence.answered) || 0, items: Number(t.evidence.items) || 0 } : null,
        legacyFlags: f, hasOwner: !!t.ownerId,
        neverBilled: neverBillHit([t.unit, t.building], rulesSetting.neverBill),
      })
      t.billedAmount = t.excluded ? 0 : t.rule.amount
    }
    // AN APPROVED ROW STAYS QUIET (Jon, 2026-12-09: "Flags and approved should not be repopulated").
    // Once a person has given the final yes, the flags were seen and decided; a later sync or rule change
    // must not light the row up again. Auto sign-offs ($0 routine) keep theirs, so a rule that now says
    // "bill this" still surfaces.
    // A MONEY CONTROL (Security, 2026-12-09): quiet only while the amount still matches what was approved
    // (gm_amount, migration 193), and a possible duplicate or money on a routine job always shows.
    const humanFinal = t.reviewState === 'gm_approved' && !!t.gmBy && t.gmBy !== 'auto'
    const stillAsApproved = humanFinal && t.gmAmount != null && Math.abs(t.billedAmount - t.gmAmount) < 0.01
    const ALWAYS: BillingFlag[] = ['duplicate', 'billed_routine']
    if (humanFinal && t.gmAmount != null && !stillAsApproved) { f.push('changed_after_approval'); why.changed_after_approval = 'approved at ' + $(t.gmAmount) + ', now ' + $(t.billedAmount) }
    t.flags = stillAsApproved ? f.filter(x => ALWAYS.includes(x)) : f
    t.flagWhy = stillAsApproved ? Object.fromEntries(Object.entries(why).filter(([k]) => ALWAYS.includes(k as BillingFlag))) : why
    if (t.rule && f.includes('changed_after_approval') && !t.rule.flags.includes('check_this')) { t.rule.flags.push('check_this'); t.rule.why.check_this = why.changed_after_approval || RULE_FLAG_LABEL.check_this }
    else if (t.rule && f.includes('changed_after_approval')) t.rule.why.check_this = (t.rule.why.check_this ? t.rule.why.check_this + '; ' : '') + (why.changed_after_approval || 'changed after final approval')
  }

  const missingDetail = tasks.filter(t => !t.hasDetail).length
  return { tasks, owners: ownerGroupsOf(tasks), missingDetail }
}

/** One group per owner: counts and totals. */
export function ownerGroupsOf(tasks: BillingTask[]): OwnerGroup[] {
  const groups: Record<string, OwnerGroup> = {}
  const unitsSeen: Record<string, Record<string, boolean>> = {}
  for (const t of tasks) {
    const k = t.ownerId || '—'
    if (!groups[k]) { groups[k] = { ownerId: t.ownerId, ownerName: t.ownerName, units: 0, tasks: 0, billed: 0, open: 0, opsApproved: 0, gmApproved: 0, flagged: 0, labor: 0, laborInhouse: 0, laborVendor: 0, items: 0, actualMinutes: 0 }; unitsSeen[k] = {} }
    const g = groups[k]
    g.tasks += 1
    if (t.reviewState === 'open') g.open += 1
    else if (t.reviewState === 'ops_approved') g.opsApproved += 1
    else g.gmApproved += 1
    if (t.flags.length && t.reviewState !== 'gm_approved') g.flagged += 1
    g.billed = Math.round((g.billed + t.billedAmount) * 100) / 100
    if (!t.excluded) {
      g.labor = Math.round((g.labor + t.laborAmount) * 100) / 100
      if (t.crew === 'vendor') g.laborVendor = Math.round((g.laborVendor + t.laborAmount) * 100) / 100
      else if (t.crew === 'inhouse') g.laborInhouse = Math.round((g.laborInhouse + t.laborAmount) * 100) / 100
      g.items = Math.round((g.items + t.items.reduce((s, x) => s + (String(x.bill_to || 'owner') === 'guest' ? 0 : x.amount), 0)) * 100) / 100
    }
    g.actualMinutes += t.actualMinutes || 0
    const lid = t.listingId || '—'
    if (!unitsSeen[k][lid]) { unitsSeen[k][lid] = true; g.units += 1 }
  }
  return Object.keys(groups).map(k => groups[k]).sort((x, y) => y.billed - x.billed)
}
