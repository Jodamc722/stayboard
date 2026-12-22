// AUTO-CREATED ARRIVAL INSPECTIONS (Jon, 2026-08-18):
//
//   "Can we create and assign inspections automatically based on big arrivals, VIP, and owner
//    stays. This should be auto created in Breezeway and assigned to Roberto, and the specific
//    supervisor in market please, and be shared in the brief as todo / priorities section."
//
// WHAT FIRES ONE. A confirmed reservation arriving in the next three days that is any of:
//   • BIG    — $1,000+ reservation value, and VALUE ONLY (Jon, 2026-08-22: "the automation of
//              inspection task should only be for reservations 1k or bigger"). Nights no longer
//              qualify a booking on their own — a long cheap stay does not earn an inspection.
//   • VIP    — a Guesty custom field or guest tag that says VIP.
//   • OWNER  — the same signals the daysheet uses: owner source, or the guest name matching
//              the owner on file. (Manual blocks do NOT fire — most are maintenance holds, and an
//              inspector standing in a hold serves nobody.)
//
// WHO GETS IT. Roberto (ops, both markets) plus the market's supervisor — Yoslenis in Miami,
// Guillermo in Broward; North rides with Miami's supervisor until Jon says otherwise. Names are
// resolved against Breezeway's people list at run time, so a payroll change never breaks the code.
//
// EXACTLY ONCE. auto_inspections keys on reservation_id: a reservation fires one inspection in its
// lifetime, however often the cron runs. A row with no task_id is a failed creation and is retried.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { createBreezewayTask, updateBreezewayTask, cancelBreezewayTask, deleteBreezewayTask, matchBreezewayPerson, breezewayConfigured } from './breezeway'
import { marketOf } from './segments'
import { getSetting, setSetting, getOpsPresets } from './app-settings'
import { noBreezewayRegex } from './ops-presets'
import { dutyIsOurs } from './eve/operating-model'
import { getNoService, skipsInspectionsIn } from './no-service'
import { worstFeedbackReview, keywordsOf } from './review-feedback'
import { ratingDisplay } from './review-scale'
import { pageRows } from './db-page'
import { neverAssignGuard } from './never-assign'
import { isTaskDone, isTaskGone } from './task-categories'

const str = (v: any) => typeof v === 'string' ? v : (v == null ? '' : String(v))
function ymdET(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d)
}

const OWNER_SRC = /^owner/i

// ── SETTINGS, NOT CONSTANTS (Jon, 2026-08-18: "the auto assign should be a customization in the
// user setting — task automation"). Everything a manager would want to turn is stored in
// app_settings under 'task_automation' and edited on /users → App settings → Task automation.
// SAFE BY DEFAULT: enabled:false until someone flips it on — same contract as the ops brief.
export const TASK_AUTOMATION_KEY = 'task_automation'
export type TaskAutomationCfg = {
  enabled: boolean
  bigArrivals: boolean; bigValue: number; bigNights: number   // the "big" bar — defaults match the Command Center
  vip: boolean
  ownerStays: boolean
  daysAhead: number                                            // how far ahead to look for arrivals
  assignAlways: string                                         // on every inspection, whatever the market
  supervisors: Record<string, string>                          // market → supervisor name
  // Arrival-day Gmail drafts for front-desk notices (Jon, 2026-08-18) — its own switch, same roof.
  // slackChannel (Jon, 2026-08-19): "notify in customer care channel" when new drafts land.
  noticeDrafts: { enabled: boolean; fromEmail: string; slackChannel: string }
  // Low-review inspections (Jon, 2026-08-25: "auto assign bad review 3 and below task as
  // inspection in breezeway for checkouts, also move forward to checkout if not completed").
  lowReviews: boolean; lowReviewMax: number
  // ── ARRIVAL INTO A UNIT WITH A BAD REVIEW (Jon, 2026-09-30) ─────────────────────────────────────
  // "Quality inspection should be auto-generated. It shouldn't be required or asked for." The
  // Command Center used to ASK — a "Create inspection" button on every arrival into a unit whose
  // recent review named a defect. With this on (and the master switch), the cron files it instead:
  // same rule as that row (lib/review-feedback), same assignees, and nobody is asked.
  arrivalFeedback: boolean
  // ── EVERY DEEP CLEAN GETS A SUPERVISOR INSPECTION (Jon, 2026-10-16) ─────────────────────────────
  // "Deep clean inspection completed by Supervisor only — this should be auto created post deep
  // clean, all deep cleans need inspection." A finished deep clean files "Deep clean inspection —
  // <unit>" for the market supervisor the same day (runDeepCleanInspections). Own switch, same roof.
  deepCleanInspections: boolean
  // ── TRIP CONSOLIDATION (Jon, 2026-08-27) ──────────────────────────────────────────────────────
  // "If maintenance is going into a unit, automatically push all of the pending maintenance tasks
  // in that unit to that date." Built and running; these are the knobs it was hardcoding.
  // `lookBackDays` is the line between "pending" and "abandoned" — Jon: "I would only look back 30
  // days." Older than that and dragging a job onto today's visit reads as something forgotten
  // rather than something to do.
  tripSweep: {
    enabled: boolean
    lookBackDays: number      // how far back a task can be and still count as pending
    maxFutureDays: number     // how far forward we will pull work — beyond this it was parked on purpose
    sameDeptOnly: boolean     // a maintenance visit should not conscript the housekeeping deep clean
  }
  // ── STALE DEPARTURE CLEANS (Jon, 2026-08-27) ──────────────────────────────────────────────────
  // "Any old departure cleans that have not been closed 7 days post departure, please close."
  //
  // Crews finish turns and forget to close the task. A week after the guest left, the unit has been
  // cleaned, re-let and cleaned again — an open clean from that long ago is not outstanding work,
  // it is a stale record, and every one of them inflates the late count and makes the board's
  // deadline numbers mean less. Closing them is bookkeeping, not a shortcut.
  staleCleans: {
    enabled: boolean
    afterDays: number         // days past the scheduled date before a clean is considered stale
    /** Never touch a clean on a unit that is occupied right now — that one may be real. */
    skipOccupied: boolean
    maxPerRun: number         // a ceiling, so a bad day can never mass-close the portfolio
  }
  // START HERE (Jon 2026-12-15): today's open departure clean on a unit that has sat empty since an
  // earlier checkout (BFC) gets a "START HERE" note at the top of its description, so it is cleaned first.
  bfcStartHere: { enabled: boolean; maxPerRun: number }
  // Inspections nobody automated. Same shape, same guards — but it is a different rule with a
  // different blast radius, so it gets its own switch rather than riding on the cleans'.
  strayInspections: {
    enabled: boolean
    afterDays: number         // days past the scheduled date before an inspection counts as stray
    maxPerRun: number
  }
}
export const TASK_AUTOMATION_DEFAULTS: TaskAutomationCfg = {
  enabled: false,
  bigArrivals: true, bigValue: 1000, bigNights: 7,
  vip: true,
  ownerStays: true,
  daysAhead: 3,
  assignAlways: 'Roberto',
  supervisors: { Miami: 'Yoslenis', Broward: 'Guillermo', North: 'Yoslenis' },
  // Default channel = #vr-customercareteam (verified id, 2026-08-19). The bot must be invited
  // to the channel for the post to land — private channels need membership.
  noticeDrafts: { enabled: false, fromEmail: 'support@stay-hospitality.com', slackChannel: 'G01TT278P2L' },
  lowReviews: true, lowReviewMax: 3,
  arrivalFeedback: true,
  deepCleanInspections: true,
  tripSweep: { enabled: true, lookBackDays: 30, maxFutureDays: 21, sameDeptOnly: true },
  // OFF until somebody turns it on. This one CLOSES records, and an automation that closes things
  // has to be switched on deliberately by a person who understands what it will do.
  staleCleans: { enabled: false, afterDays: 7, skipOccupied: true, maxPerRun: 40 },
  bfcStartHere: { enabled: false, maxPerRun: 30 },
  // SEVEN DAYS, not one (Jon, 2026-08-31: "this again is 7 day old or more"). The first cut closed
  // anything scheduled before today, which is not "stray" — it is "Tuesday's inspection that
  // somebody is doing Thursday". A week is the point where nobody is coming back for it.
  // PROPOSE, DO NOT ACT — off until the review queue exists (Jon, 2026-08-31: "there can be a
  // review section in Today in Ops where we can delete or manage… maybe that's safer").
  // He is right, and it changes what "enabled" should default to. This automation cancels
  // inspections and reschedules maintenance without a person in the loop; the dry run that feeds
  // the audit panel needs none of that, and runs regardless. So it stays off, the proposals stay
  // visible, and a human turns it on — or approves item by item once the queue is built.
  strayInspections: { enabled: false, afterDays: 7, maxPerRun: 40 },
}
export async function getTaskAutomation(): Promise<TaskAutomationCfg> {
  const s = await getSetting<any>(TASK_AUTOMATION_KEY, null)
  const d = TASK_AUTOMATION_DEFAULTS
  if (!s || typeof s !== 'object') return d
  return {
    enabled: s.enabled === true,
    bigArrivals: s.bigArrivals !== false,
    bigValue: Number.isFinite(Number(s.bigValue)) && Number(s.bigValue) > 0 ? Number(s.bigValue) : d.bigValue,
    bigNights: Number.isFinite(Number(s.bigNights)) && Number(s.bigNights) > 0 ? Number(s.bigNights) : d.bigNights,
    vip: s.vip !== false,
    ownerStays: s.ownerStays !== false,
    daysAhead: Number.isFinite(Number(s.daysAhead)) && Number(s.daysAhead) >= 1 && Number(s.daysAhead) <= 7 ? Number(s.daysAhead) : d.daysAhead,
    assignAlways: typeof s.assignAlways === 'string' && s.assignAlways.trim() ? s.assignAlways.trim() : d.assignAlways,
    supervisors: {
      Miami: str(s.supervisors?.Miami).trim() || d.supervisors.Miami,
      Broward: str(s.supervisors?.Broward).trim() || d.supervisors.Broward,
      North: str(s.supervisors?.North).trim() || d.supervisors.North,
    },
    noticeDrafts: {
      enabled: s.noticeDrafts?.enabled === true,
      fromEmail: typeof s.noticeDrafts?.fromEmail === 'string' && /@/.test(s.noticeDrafts.fromEmail)
        ? s.noticeDrafts.fromEmail.trim().toLowerCase() : d.noticeDrafts.fromEmail,
      slackChannel: typeof s.noticeDrafts?.slackChannel === 'string' ? s.noticeDrafts.slackChannel.trim() : d.noticeDrafts.slackChannel,
    },
    lowReviews: s.lowReviews !== false,
    lowReviewMax: Number.isFinite(Number(s.lowReviewMax)) && Number(s.lowReviewMax) >= 1 && Number(s.lowReviewMax) <= 4
      ? Number(s.lowReviewMax) : d.lowReviewMax,
    arrivalFeedback: s.arrivalFeedback !== false,
    deepCleanInspections: s.deepCleanInspections !== false,
    tripSweep: {
      enabled: s.tripSweep?.enabled !== false,
      lookBackDays: numIn(s.tripSweep?.lookBackDays, d.tripSweep.lookBackDays, 1, 365),
      maxFutureDays: numIn(s.tripSweep?.maxFutureDays, d.tripSweep.maxFutureDays, 1, 120),
      sameDeptOnly: s.tripSweep?.sameDeptOnly !== false,
    },
    strayInspections: {
      enabled: s.strayInspections?.enabled !== false,
      afterDays: numIn(s.strayInspections?.afterDays, d.strayInspections.afterDays, 1, 90),
      maxPerRun: numIn(s.strayInspections?.maxPerRun, d.strayInspections.maxPerRun, 1, 500),
    },
    staleCleans: {
      enabled: s.staleCleans?.enabled === true,
      afterDays: numIn(s.staleCleans?.afterDays, d.staleCleans.afterDays, 1, 90),
      skipOccupied: s.staleCleans?.skipOccupied !== false,
      maxPerRun: numIn(s.staleCleans?.maxPerRun, d.staleCleans.maxPerRun, 1, 500),
    },
    bfcStartHere: {
      enabled: s.bfcStartHere?.enabled === true,
      maxPerRun: numIn(s.bfcStartHere?.maxPerRun, d.bfcStartHere.maxPerRun, 1, 100),
    },
  }
}

function numIn(v: any, fb: number, lo: number, hi: number): number {
  const n = Number(v)
  return Number.isFinite(n) && n >= lo && n <= hi ? Math.round(n) : fb
}

/**
 * The configured assignees (ops lead + every market supervisor) → Breezeway person ids, once per run.
 * NEVER-ASSIGN (lib/never-assign, Jon 2026-09-30): a name on that list — or one that resolves to a
 * person on it — comes back null, so the inspection goes to whoever else is configured, or nobody.
 */
async function resolveAssignees(cfg: TaskAutomationCfg): Promise<Record<string, number | null>> {
  const names = Array.from(new Set([cfg.assignAlways, ...Object.values(cfg.supervisors)].filter(Boolean)))
  const idOf: Record<string, number | null> = {}
  let guard: Awaited<ReturnType<typeof neverAssignGuard>> | null = null
  try { guard = await neverAssignGuard() } catch { guard = null }
  for (const n of names) {
    if (guard && guard.blocks(n)) { idOf[n] = null; continue }
    let id: number | null = null
    try { id = await matchBreezewayPerson(n) } catch { id = null }
    idOf[n] = id != null && guard && guard.ids.has(Number(id)) ? null : id
  }
  return idOf
}

function normName(s: string): string { return str(s).toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim() }
function nameMatches(a: string, b: string): boolean {
  const x = normName(a), y = normName(b)
  if (!x || !y) return false
  if (x === y) return true
  const xs = x.split(' ').filter(w => w.length > 2), ys = y.split(' ').filter(w => w.length > 2)
  if (!xs.length || !ys.length) return false
  return xs[xs.length - 1] === ys[ys.length - 1] && xs[0][0] === ys[0][0]
}

/** Truthy the way Guesty custom fields are truthy. */
const truthy = (v: any) => v === true || v === 1 || (typeof v === 'string' && /^(y|yes|true|done|complete|1|x)/i.test(v.trim()))
function vipFlag(r: any): boolean {
  const cf = Array.isArray(r?.custom_fields) ? r.custom_fields : []
  for (const f of cf) {
    const nm = str(f?.fieldName || f?.name || (f?.fieldId && f.fieldId.displayName) || '').toLowerCase()
    if (nm.includes('vip') && truthy(f?.value)) return true
  }
  const tags = (r?.raw && (r.raw.tags || (r.raw.guest && r.raw.guest.tags))) || []
  return Array.isArray(tags) && tags.some((t: any) => /vip/i.test(str(t)))
}

export type AutoInspection = {
  reservation_id: string; listing_id: string | null; unit_name: string; guest_name: string
  check_in: string; reason: string; market: string; task_id: string | null; assignees: string[]
}

/** The rows the brief and Command Center show: inspections for arrivals today .. +N days. */
export async function upcomingAutoInspections(days = 2): Promise<(AutoInspection & { status: string | null })[]> {
  const db = supabaseAdmin()
  const today = ymdET(new Date())
  const until = ymdET(new Date(Date.now() + days * 86400000))
  // Arrival rows only: the deep clean inspections (dc: keys) are not tied to an arrival and read
  // like one on the brief's arrival card ("… lands at 4pm"); they show as ordinary open inspections.
  const { data } = await db.from('auto_inspections').select('*').gte('check_in', today).lte('check_in', until).not('reservation_id', 'like', 'dc:%').order('check_in')
  // A row filed before the no-service rule (Jon, 2026-11-06) must not read as owed on the brief.
  const ns = await getNoService()
  const rows = ((data || []) as any[]).filter(r => !skipsInspectionsIn(ns, r.unit_name))
  if (!rows.length) return []
  const ids = rows.map(r => str(r.task_id)).filter(Boolean)
  const st: Record<string, string> = {}
  if (ids.length) {
    const { data: ts } = await db.from('breezeway_tasks_sync').select('id,status').in('id', ids)
    for (const t of ts || []) st[str(t.id)] = str(t.status)
  }
  return rows.map(r => ({ ...r, assignees: Array.isArray(r.assignees) ? r.assignees : [], status: r.task_id ? (st[str(r.task_id)] || null) : null }))
}

/**
 * The engine. Finds firing reservations, creates + assigns the Breezeway inspection, records it.
 * dryRun lists what WOULD fire without touching Breezeway — the cron's ?preview.
 */
export async function runAutoInspections(opts: { dryRun?: boolean } = {}): Promise<{
  ok: boolean; enabled?: boolean; scanned: number; candidates: any[]; created: number; failed: number; skippedNoBreezeway: number
  skippedNoService?: number; skipped?: { reservation_id: string; unit_name: string; reason: string }[]
}> {
  const cfg = await getTaskAutomation()
  // Disabled = the cron is a no-op; a dry-run preview still shows what WOULD fire so the
  // settings card can demonstrate the rule before anyone commits to it.
  if (!cfg.enabled && !opts.dryRun) return { ok: true, enabled: false, scanned: 0, candidates: [], created: 0, failed: 0, skippedNoBreezeway: 0 }
  const db = supabaseAdmin()
  const today = ymdET(new Date())
  const in3 = ymdET(new Date(Date.now() + cfg.daysAhead * 86400000))

  const [{ data: resRows }, { data: owners }, { data: listings }, { data: existing }, { data: bzProps }, { data: vipProfiles }] = await Promise.all([
    db.from('guesty_reservations')
      .select('id, listing_id, listing_name, guest_name, guest_email, check_in, check_out, nights, status, source, money_total, custom_fields, raw')
      .gte('check_in', today).lte('check_in', in3).eq('status', 'confirmed').limit(500),
    db.from('guesty_owners').select('full_name, listing_ids').limit(1000), // deliberate cap: one row per owner, far fewer than 1,000
    db.from('guesty_listings').select('id, nickname, title, building, address_city').limit(1000), // deliberate cap: one row per listing, ~290 in the portfolio
    db.from('auto_inspections').select('reservation_id, task_id'),
    db.from('breezeway_properties').select('reference_property_id, home_id').limit(1000), // deliberate cap: one row per Breezeway property (~200)
    // VIP from the Guests tab (guest_profiles.vip) — a profile VIP is a VIP arrival, whatever
    // Guesty's fields say. Table may not exist pre-migration-043; treat that as "no profiles".
    db.from('guest_profiles').select('email, name').eq('vip', true).limit(1000).then(r => r, () => ({ data: [] as any[] })), // deliberate cap: VIP-flagged guest profiles, set by hand on the Guests tab
  ])
  const vipEmails = new Set((vipProfiles || []).map((p: any) => str(p.email).toLowerCase()).filter(e => e && /@/.test(e)))
  const vipNames = (vipProfiles || []).map((p: any) => str(p.name)).filter(Boolean)

  const ownerOf: Record<string, string> = {}
  for (const o of owners || []) {
    const nm = str((o as any).full_name)
    for (const id of (Array.isArray((o as any).listing_ids) ? (o as any).listing_ids : [])) if (nm) ownerOf[str(id)] = nm
  }
  const lmeta: Record<string, any> = {}
  for (const l of listings || []) lmeta[str((l as any).id)] = l
  const done = new Set((existing || []).filter((e: any) => e.task_id).map((e: any) => str(e.reservation_id)))
  const failedBefore = new Set((existing || []).filter((e: any) => !e.task_id).map((e: any) => str(e.reservation_id)))
  const homeOf: Record<string, number> = {}
  for (const p of bzProps || []) homeOf[str((p as any).reference_property_id)] = Number((p as any).home_id)

  // Why each reservation fires — first match wins, in the order Jon listed them.
  const candidates: any[] = []
  const oursInsp = await dutyIsOurs('inspections')
  // NO-SERVICE BUILDINGS (Jon, 2026-11-06: "We do not need to do any inspections or welcome calls
  // for any Botanica units. So don't draft them or auto create them."). Counted, not silently lost.
  const ns = await getNoService()
  const skipped: { reservation_id: string; unit_name: string; reason: string }[] = []
  for (const r of resRows || []) {
    const rid = str((r as any).id)
    if (done.has(rid)) continue
    const lid = str((r as any).listing_id)
    const value = Number((r as any).money_total) || 0
    const nights = Number((r as any).nights) || 0
    const ownerName = ownerOf[lid] || ''
    const isVip = vipFlag(r)
      || vipEmails.has(str((r as any).guest_email).toLowerCase())
      || vipNames.some(n => nameMatches(str((r as any).guest_name), n))
    // VALUE ONLY (Jon, 2026-08-22): nights >= bigNights no longer triggers on its own.
    const reason = (cfg.bigArrivals && value >= cfg.bigValue) ? 'big arrival'
      : (cfg.vip && isVip) ? 'VIP'
        : (cfg.ownerStays && (OWNER_SRC.test(str((r as any).source)) || (ownerName && nameMatches(str((r as any).guest_name), ownerName)))) ? 'owner stay'
          : ''
    if (!reason) continue
    const meta = lmeta[lid] || {}
    if (skipsInspectionsIn(ns, meta.building, meta.nickname, meta.title, (r as any).listing_name)) {
      skipped.push({ reservation_id: rid, unit_name: str(meta.nickname || meta.title || (r as any).listing_name), reason: 'no-inspection building' })
      continue
    }
    // NOT OUR INSPECTIONS (Jon, 2026-10-16): a hotel or vendor building (Botanica, Opal's three) files
    // and assigns its own — the operating model says so, and nothing is created or asked.
    if (!oursInsp(meta.building, meta.nickname || meta.title)) continue
    const market = marketOf(meta.building, meta.address_city, meta.nickname || meta.title)
    candidates.push({
      reservation_id: rid, listing_id: lid || null,
      unit_name: str(meta.nickname || meta.title || (r as any).listing_name),
      guest_name: str((r as any).guest_name) || 'Guest',
      check_in: str((r as any).check_in).slice(0, 10), check_out: str((r as any).check_out).slice(0, 10),
      nights, value, reason, market, retry: failedBefore.has(rid),
      hasBreezeway: Number.isFinite(homeOf[lid]),
    })
  }

  if (opts.dryRun || !breezewayConfigured()) {
    return { ok: true, scanned: (resRows || []).length, candidates, created: 0, failed: 0, skippedNoBreezeway: candidates.filter(c => !c.hasBreezeway).length, skippedNoService: skipped.length, skipped }
  }

  // Resolve assignees once per run, not per task (never-assign people come back null).
  const idOf = await resolveAssignees(cfg)

  let created = 0, failed = 0, skippedNoBreezeway = 0
  for (const c of candidates) {
    if (!c.hasBreezeway) { skippedNoBreezeway++; continue }
    const sup = cfg.supervisors[c.market] || cfg.supervisors.Miami
    const wanted = Array.from(new Set([cfg.assignAlways, sup].filter(Boolean)))
    const assigneeIds = wanted.map(n => idOf[n]).filter((n): n is number => Number.isFinite(n as any))
    const assignedNames = wanted.filter(n => Number.isFinite(idOf[n] as any))

    // THE ARRIVAL DAY RIDES THE NAME (2026-11-09 audit): the one-open-task guard in createBreezewayTask
    // matches on unit + name, so two big arrivals back to back at one unit shared a name — the first
    // stay's inspection was MOVED to the second arrival and the first guest got no walk.
    const arrives = (() => { const d = new Date(c.check_in + 'T12:00:00Z'); return isNaN(d.getTime()) ? str(c.check_in) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) })()
    const name = `Pre-arrival inspection — ${c.unit_name || 'unit'} (${c.reason}, arrives ${arrives})`
    const description =
      `AUTO-CREATED: ${c.reason.toUpperCase()} arriving ${c.check_in}.\n` +
      `Guest: ${c.guest_name} · ${c.nights || '?'} night${c.nights === 1 ? '' : 's'}${c.value ? ' · $' + Math.round(c.value).toLocaleString('en-US') : ''}\n` +
      `Walk the unit AFTER the turn and BEFORE the guest lands: cleanliness to standard, AC cooling, ` +
      `hot water, wifi, door code working, no maintenance flags. Photograph anything off and file it before check-in.\n\n` +
      `Created automatically by Lighthouse (big arrival / VIP / owner stay rule).`
    // ARRIVAL DAY, not the day before (Jon, 2026-08-18: "it should be assigned for the day of
    // arrival, that way we can guarantee an inspection — maybe we have a checkout"). The day
    // before, the unit may still be occupied or mid-turn; on arrival day the clean is done or
    // finishing, so the inspection can actually happen — after the turn, before the guest.
    const scheduled = c.check_in >= today ? c.check_in : today

    try {
      const r = await createBreezewayTask({
        name, type_department: 'inspection', type_priority: c.reason === 'big arrival' ? 'high' : 'urgent',
        scheduled_date: scheduled, description, home_id: homeOf[c.listing_id], source: 'insp-prearrival',
      })
      if (!r.ok || !r.data?.id) throw new Error('Breezeway ' + r.status)
      const taskId = str(r.data.id)
      // REUSED (the guard found this job already open): it keeps its people, its date and its mirror row.
      const reused = !!r.reused
      if (!reused && assigneeIds.length) { try { await updateBreezewayTask(taskId, { assignments: assigneeIds }) } catch { /* shows unassigned; humans see it in the brief */ } }
      // Write-through so the boards see it before the next 30-minute sync (same as add-task).
      if (!reused) try {
        await db.from('breezeway_tasks_sync').upsert({
          id: taskId, reference_property_id: c.listing_id, name, status: 'created',
          scheduled_date: scheduled, type_department: 'inspection', assignees: assignedNames,
          raw: r.data && typeof r.data === 'object' ? r.data : {}, synced_at: new Date().toISOString(),
        }, { onConflict: 'id' })
      } catch { /* sync catches up */ }
      await db.from('auto_inspections').upsert({
        reservation_id: c.reservation_id, listing_id: c.listing_id, unit_name: c.unit_name,
        guest_name: c.guest_name, check_in: c.check_in, reason: c.reason, market: c.market,
        task_id: taskId, assignees: reused ? [] : assignedNames,
      }, { onConflict: 'reservation_id' })
      if (!reused) created++
    } catch (e) {
      failed++
      // Record the failure with no task_id so the next run retries it, and the row is visible.
      try {
        await db.from('auto_inspections').upsert({
          reservation_id: c.reservation_id, listing_id: c.listing_id, unit_name: c.unit_name,
          guest_name: c.guest_name, check_in: c.check_in, reason: c.reason, market: c.market,
          task_id: null, assignees: [],
        }, { onConflict: 'reservation_id' })
      } catch { /* nothing else to do */ }
      console.error('auto-inspections: create failed for', c.reservation_id, e)
    }
  }
  return { ok: true, scanned: (resRows || []).length, candidates, created, failed, skippedNoBreezeway, skippedNoService: skipped.length, skipped }
}

// ── LOW-REVIEW INSPECTIONS (Jon, 2026-08-25) ───────────────────────────────────────────────────
//
//   "Can we auto assign bad review 3 and below task as inspection in breezeway for checkouts,
//    also move forward to checkout if not completed."
//
// A review at or under the threshold fires ONE quality inspection on that unit, scheduled for the
// unit's NEXT CHECKOUT — the first moment the unit is empty and inspectable. If nobody completes
// it by then, the next run MOVES it to the following checkout, and keeps moving it until someone
// actually walks the unit. Same assignees as arrival inspections (Roberto + market supervisor),
// same exactly-once table (auto_inspections, keyed 'rev:<reviewId>'), same master switch plus its
// own toggle + threshold in Task automation.
//
// Channel scales differ (Airbnb is /5, Booking is /10): anything over 5 is halved before the
// threshold test, matching how the health model reads the same table.

const REV_KEY = (id: string) => 'rev:' + id

// FORWARD ONLY (Jon, 2026-08-25: "Should only create for new reviews that pop up, not looking
// back. Start from reviews posted today"). The first run stamps a watermark — today — and only
// reviews posted ON OR AFTER it can ever fire. Without this, switching the rule on would create
// an inspection for every bad review of the last month at once, which is a queue nobody asked
// for and a Breezeway board nobody trusts. The watermark is written once and then left alone.
const LOW_REVIEW_SINCE_KEY = 'low_review_inspections_since'
async function lowReviewSince(dryRun?: boolean): Promise<string> {
  const today = ymdET(new Date())
  const cur = await getSetting<any>(LOW_REVIEW_SINCE_KEY, null).catch(() => null)
  const val = typeof cur === 'string' ? cur : (cur && typeof cur.since === 'string' ? cur.since : '')
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val
  // A preview must not silently set the line the real run will use.
  if (!dryRun) { try { await setSetting(LOW_REVIEW_SINCE_KEY, { since: today }, 'auto-inspections') } catch { /* next run stamps it */ } }
  return today
}

/**
 * Will the low-review rule file this review's inspection by itself? Read-only (never stamps the
 * watermark) — Eve's bad-review watch asks it so she does not ask for what the cron will do.
 */
export async function lowReviewRuleCovers(cfg: TaskAutomationCfg, rating: number, createdAt: string): Promise<boolean> {
  if (!cfg.enabled || !cfg.lowReviews) return false
  if (!(Number.isFinite(rating) && rating > 0 && rating <= cfg.lowReviewMax)) return false
  const cur = await getSetting<any>(LOW_REVIEW_SINCE_KEY, null).catch(() => null)
  const since = typeof cur === 'string' ? cur : (cur && typeof cur.since === 'string' ? cur.since : '')
  // Before the rule's first run there is no line yet; that run stamps TODAY, so today's reviews count.
  const line = /^\d{4}-\d{2}-\d{2}$/.test(since) ? since : ymdET(new Date())
  return String(createdAt || '').slice(0, 10) >= line
}

// WHAT THE REVIEW ACTUALLY SAID (Jon, 2026-08-25: "It should also add any other notes as well,
// things to check, should be specific in description"). A generic "walk the unit" line teaches an
// inspector nothing. These map the guest's own words to the specific thing to open, run or
// measure — so the task says CHECK THE A/C AT THE THERMOSTAT, not "check the unit".
const REVIEW_THEMES: { match: RegExp; check: string }[] = [
  { match: /\b(dirty|filth|unclean|not clean|stain|hair|dust|grime|mold|mould|mildew)\b/i,
    check: 'CLEANLINESS — white-glove the bathroom grout, shower door, under the bed, behind the toilet, inside the microwave and fridge. Photograph anything a paying guest would flinch at.' },
  { match: /\b(a\/?c|air ?con|hvac|hot in|too warm|not cool|cooling|thermostat)\b/i,
    check: 'A/C — run it 15 minutes and measure the vent temperature against the thermostat set point. Check the filter, the drain line and that the return is not blocked.' },
  { match: /\b(hot water|no water|water pressure|shower|cold shower|plumb|leak|drain|clog|toilet)\b/i,
    check: 'WATER — run every shower and tap to full hot, time how long it takes. Check pressure, drains for slow flow, and look under every sink for leaks.' },
  { match: /\b(wifi|wi-fi|internet|router|streaming|connection)\b/i,
    check: 'WIFI — connect a phone, run a speed test, and confirm the network name and password match the guidebook and the door card.' },
  { match: /\b(noise|noisy|loud|construction|thin wall|hear)\b/i,
    check: 'NOISE — stand in the bedroom with everything off and listen. Check window and door seals, and note any construction or mechanical source we can warn future guests about.' },
  { match: /\b(smell|odor|odour|musty|stink|smoke)\b/i,
    check: 'ODOR — check the A/C drain pan, under-sink traps, the washer drum, the trash cabinet and soft furnishings. Find the source; do not mask it.' },
  { match: /\b(bed|mattress|pillow|sheet|linen|towel|uncomfortable|sag)\b/i,
    check: 'BEDDING — check the mattress for sagging or stains, count and inspect pillows, sheets and towels, and replace anything thin, greying or pilled.' },
  { match: /\b(kitchen|dish|cook|pan|pot|utensil|coffee|stove|oven|microwave|fridge|freezer)\b/i,
    check: 'KITCHEN — inventory pots, pans, utensils, glassware and coffee supplies against the standard, and test the stove, oven, microwave and fridge/freezer temperature.' },
  { match: /\b(check-?in|door ?code|lock|key|keypad|access|entry|couldn.t get in|locked out)\b/i,
    check: 'ACCESS — test the door code end to end from the guest instructions, check lock battery level, and confirm the building/elevator access steps still match reality.' },
  { match: /\b(parking|garage|valet|spot)\b/i,
    check: 'PARKING — walk the route a guest takes, confirm the spot number, clearance and any pass or fob works, and check the instructions still match the building.' },
  { match: /\b(bug|roach|ant|pest|insect|rodent|mice|mouse)\b/i,
    check: 'PEST — inspect under sinks, behind appliances, along baseboards and in cabinets. If there is any evidence, raise pest control before the next arrival, not after.' },
  { match: /\b(tv|television|remote|cable|netflix|channel)\b/i,
    check: 'TV — power on every set, test the remote and batteries, and confirm streaming apps sign in.' },
  { match: /\b(light|lamp|bulb|dark|electric|outlet|switch)\b/i,
    check: 'ELECTRICAL — switch every light and lamp, replace dead bulbs, and test outlets and USB points the guest would reach for.' },
  { match: /\b(broken|damage|missing|not work|doesn.t work|didn.t work|out of order)\b/i,
    check: 'FUNCTION — operate every appliance, fixture, blind and door in the unit. Anything that does not work becomes a work order today, not a note.' },
  { match: /\b(photo|picture|look like|not as described|misleading|smaller)\b/i,
    check: 'LISTING ACCURACY — compare the room to the listing photos and description. Flag anything that no longer matches so marketing can reshoot or reword it.' },
  { match: /\b(pool|gym|amenit|elevator|lobby|common)\b/i,
    check: 'BUILDING AMENITIES — check the amenities the guest named are open and accessible, and that our instructions match the building rules and hours.' },
]
function themesIn(text: string): string[] {
  const t = str(text)
  const out: string[] = []
  for (const th of REVIEW_THEMES) if (th.match.test(t) && out.indexOf(th.check) < 0) out.push(th.check)
  return out.slice(0, 6)
}

/**
 * THE COMPLAINT IN THE TITLE (Jon, 2026-10-16: "fill out field of guest complaint so team can see
 * it"). Breezeway's API cannot pre-fill a checklist answer, so the guest's words go where the crew
 * cannot miss them: the task NAME, which every list and the top of the task shows, in front of the
 * description that carries the full quote. Theme labels first (CLEANLINESS, A/C …), then the
 * guest's own words, cut to fit — "2★ cleanliness, A/C: "hair in the shower and the AC barely…"".
 */
export function complaintGist(quote: string, themeChecks: string[], max = 90): string {
  const labels = themeChecks.map(c => str(c).split(' \u2014 ')[0].trim().toLowerCase()).filter(Boolean).slice(0, 3)
  const q = str(quote).replace(/[\s"\u201c\u201d]+/g, ' ').trim()
  let out = labels.join(', ')
  if (q) {
    const room = Math.max(24, max - out.length - (out ? 2 : 0))
    const cut = q.length > room ? q.slice(0, room - 1).replace(/\s+\S*$/, '') + '\u2026' : q
    out = (out ? out + ': ' : '') + '"' + cut + '"'
  }
  return out.slice(0, max + 4)
}

/**
 * EVERYTHING ELSE WE ALREADY KNOW ABOUT THIS UNIT. An inspector standing in the room should not
 * have to remember that the same unit drew two other bad reviews this quarter and has an open
 * A/C ticket — the task carries it. One batched read per source.
 */
type UnitCtx = {
  glitches: { text: string; ageDays: number | null }[]
  maint: { name: string; date: string }[]
  priorLow: { rating: number; at: string; quote: string }[]
}
async function unitContext(db: any, listingIds: string[], excludeReviewIds: string[]): Promise<Record<string, UnitCtx>> {
  const out: Record<string, UnitCtx> = {}
  if (!listingIds.length) return out
  for (const id of listingIds) out[id] = { glitches: [], maint: [], priorLow: [] }
  const since90 = ymdET(new Date(Date.now() - 90 * 86400000))
  const since45 = ymdET(new Date(Date.now() - 45 * 86400000))
  const today = ymdET(new Date())
  const [g, m, r] = await Promise.all([
    db.from('glitches').select('listing_id, overview, category, created_at, status')
      .in('listing_id', listingIds)
      .not('status', 'in', '("done","resolved","closed")').limit(300)
      .then((x: any) => x, () => ({ data: [] })),
    db.from('breezeway_tasks_sync').select('reference_property_id, name, scheduled_date, status, finished_at, type_department')
      .in('reference_property_id', listingIds)
      .gte('scheduled_date', since45).lte('scheduled_date', today)
      .is('finished_at', null).limit(500)
      .then((x: any) => x, () => ({ data: [] })),
    db.from('guesty_reviews').select('id, listing_id, rating, content, created_at')
      .in('listing_id', listingIds).gte('created_at', since90 + 'T00:00:00Z').is('removed_at', null)
      .order('created_at', { ascending: false }).limit(400)
      .then((x: any) => x, () => ({ data: [] })),
  ])
  for (const row of ((g.data || []) as any[])) {
    const lid = str(row.listing_id); if (!out[lid]) continue
    const created = row.created_at ? Date.parse(row.created_at) : 0
    out[lid].glitches.push({
      text: (str(row.overview) || str(row.category) || 'Open issue').replace(/\s+/g, ' ').trim().slice(0, 120),
      ageDays: created ? Math.floor((Date.now() - created) / 86400000) : null,
    })
  }
  for (const row of ((m.data || []) as any[])) {
    const lid = str(row.reference_property_id); if (!out[lid]) continue
    const st = str(row.status).toLowerCase()
    if (/complet|finish|close|approv|cancel|delete/.test(st)) continue
    // Cleans are the turn itself, not a standing problem — they are noise on this list.
    if (/housekeep/i.test(str(row.type_department)) || /departure clean|turnover clean/i.test(str(row.name))) continue
    out[lid].maint.push({ name: str(row.name).slice(0, 90), date: str(row.scheduled_date).slice(0, 10) })
  }
  const excl = new Set(excludeReviewIds.map(String))
  for (const row of ((r.data || []) as any[])) {
    const lid = str(row.listing_id); if (!out[lid]) continue
    if (excl.has(str(row.id))) continue
    const n = Number(row.rating); const norm = Number.isFinite(n) ? (n > 5 ? n / 2 : n) : NaN
    if (!Number.isFinite(norm) || norm > 3) continue
    out[lid].priorLow.push({
      rating: Math.round(norm * 10) / 10, at: str(row.created_at).slice(0, 10),
      quote: str(row.content).replace(/\s+/g, ' ').trim().slice(0, 110),
    })
  }
  for (const id of listingIds) {
    out[id].glitches = out[id].glitches.slice(0, 5)
    out[id].maint = out[id].maint.slice(0, 5)
    out[id].priorLow = out[id].priorLow.slice(0, 4)
  }
  return out
}

/** The unit's next upcoming checkout on the calendar, per listing — batched in one read. */
async function nextCheckouts(db: any, listingIds: string[], today: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  if (!listingIds.length) return out
  const { data } = await db.from('guesty_reservations')
    .select('listing_id, check_out, status')
    .in('listing_id', listingIds)
    .gte('check_out', today)
    .in('status', ['confirmed', 'checked_in'])
    .order('check_out', { ascending: true })
    .limit(1000) // deliberate cap: Jon to decide — the low-review inspection automation creates and moves tasks off this (soonest first; a unit whose next checkout falls past the 1,000th row reads as "waiting")
  for (const r of (data || []) as any[]) {
    const lid = str(r.listing_id)
    if (lid && !out[lid]) out[lid] = str(r.check_out).slice(0, 10)
  }
  return out
}

/**
 * Every unfinished review inspection (auto_inspections 'rev:<reviewId>' rows — the low-review rule's
 * and the arrival-feedback rule's alike) whose day has passed rides to the unit's next checkout.
 * Jon, 2026-09-28: "A bad review inspection is not time-sensitive — it can just move to the next
 * checkout." Returns how many moved.
 */
async function moveReviewInspectionsForward(db: any, existing: any[], today: string): Promise<number> {
  let movedForward = 0
  const open = (existing || []).filter((e: any) => e.task_id)
  const ids = open.map((e: any) => str(e.task_id))
  if (!ids.length) return 0
  const { data: ts } = await db.from('breezeway_tasks_sync')
    .select('id, name, status, finished_at, scheduled_date').in('id', ids)
  const tmap: Record<string, any> = {}
  for (const t of ts || []) tmap[str((t as any).id)] = t
  const needMove = open.filter((e: any) => {
    const t = tmap[str(e.task_id)]
    if (!t || t.finished_at) return false
    if (/complet|finish|close|approv|delete|cancel/i.test(str(t.status))) return false
    return str(t.scheduled_date).slice(0, 10) < today
  })
  const moveLids = Array.from(new Set(needMove.map((e: any) => str(e.listing_id)).filter(Boolean)))
  const moveNext = await nextCheckouts(db, moveLids, today)
  // NO-INSPECTION BUILDINGS (Jon, 2026-11-06): an inspection filed before the rule (or by hand) at
  // such a building is not rolled forward to a new day — Lighthouse does not chase it. The open
  // ones Lighthouse filed are cancelled by retireNoServiceInspections (2026-11-20).
  const ns = await getNoService()
  const metaOf: Record<string, any> = {}
  if (moveLids.length) {
    try {
      const { data: ls } = await db.from('guesty_listings').select('id, nickname, title, building').in('id', moveLids.slice(0, 300))
      for (const l of (ls || []) as any[]) metaOf[str(l.id)] = l
    } catch { /* names unknown: the task's own name is still checked below */ }
  }
  for (const e of needMove) {
    const m0 = metaOf[str(e.listing_id)] || {}
    if (skipsInspectionsIn(ns, m0.building, m0.nickname, m0.title, e.unit_name, tmap[str(e.task_id)]?.name)) continue
    const nxt = moveNext[str(e.listing_id)]
    if (!nxt) continue  // nothing on the calendar yet — it moves when a booking lands
    const t = tmap[str(e.task_id)]
    try {
      const r = await updateBreezewayTask(str(e.task_id), { name: str(t.name) || 'Quality inspection', scheduled_date: nxt })
      if (!r.ok) throw new Error('Breezeway ' + r.status)
      await db.from('breezeway_tasks_sync').update({ scheduled_date: nxt, synced_at: new Date().toISOString() }).eq('id', str(e.task_id))
      await db.from('auto_inspections').update({ check_in: nxt }).eq('reservation_id', str(e.reservation_id))
      movedForward++
    } catch (err) { console.error('review inspections: move failed for', e.reservation_id, err) }
  }
  return movedForward
}

export async function runLowReviewInspections(opts: { dryRun?: boolean } = {}): Promise<{
  ok: boolean; enabled?: boolean; scanned: number; candidates: any[]
  created: number; failed: number; movedForward: number; alreadyCovered: number; waitingForCheckout: number
  /** Reviews not filed this run because an inspection is already open on the unit. */
  coveredByOpen?: number
  skippedNoService?: number; skipped?: { reviewId: string; unit_name: string; reason: string }[]
}> {
  const cfg = await getTaskAutomation()
  if ((!cfg.enabled || !cfg.lowReviews) && !opts.dryRun) {
    return { ok: true, enabled: false, scanned: 0, candidates: [], created: 0, failed: 0, movedForward: 0, alreadyCovered: 0, waitingForCheckout: 0 }
  }
  const db = supabaseAdmin()
  const today = ymdET(new Date())
  // Never look back past the day the rule was switched on.
  const since = await lowReviewSince(opts.dryRun)

  const [{ data: revRows }, { data: listings }, { data: existing }, { data: bzProps }] = await Promise.all([
    db.from('guesty_reviews')
      .select('id, listing_id, rating, content, guest_name, channel, created_at')
      .gte('created_at', since + 'T00:00:00Z').is('removed_at', null)
      .order('created_at', { ascending: false }).limit(500),
    db.from('guesty_listings').select('id, nickname, title, building, address_city').limit(1000), // deliberate cap: one row per listing, ~290 in the portfolio
    db.from('auto_inspections').select('reservation_id, listing_id, task_id, check_in').like('reservation_id', 'rev:%'),
    db.from('breezeway_properties').select('reference_property_id, home_id').limit(1000), // deliberate cap: one row per Breezeway property (~200)
  ])
  const lmeta: Record<string, any> = {}
  for (const l of listings || []) lmeta[str((l as any).id)] = l
  const homeOf: Record<string, number> = {}
  for (const p of bzProps || []) homeOf[str((p as any).reference_property_id)] = Number((p as any).home_id)
  const done = new Set((existing || []).filter((e: any) => e.task_id).map((e: any) => str(e.reservation_id)))

  // Normalise 10-scale channels to 5 before the threshold test.
  const norm = (v: any) => { const n = Number(v); return Number.isFinite(n) ? (n > 5 ? n / 2 : n) : NaN }

  let lowRows = ((revRows || []) as any[]).filter(r => {
    const n = norm(r.rating)
    return Number.isFinite(n) && n > 0 && n <= cfg.lowReviewMax && !done.has(REV_KEY(str(r.id)))
  })
  // ALREADY WALKED = ALREADY DONE (Jon, 2026-09-28: "the same bad review should not populate the
  // same bad review inspection"). A review whose unit had a quality inspection FINISH on or after
  // the review's day is covered — by the automation, by Eve, by a person in Breezeway, it does not
  // matter who. It gets a receipt pointing at that task so it is never re-checked, and no second
  // inspection is created for it.
  let alreadyCovered = 0
  try {
    const { coveredReviewIds } = await import('./review-inspections')
    const covered = await coveredReviewIds(db, lowRows)
    if (covered.size) {
      const keep: any[] = []
      for (const r of lowRows) {
        const hit = covered.get(str(r.id))
        if (!hit) { keep.push(r); continue }
        alreadyCovered++
        if (opts.dryRun) continue
        const meta = lmeta[str(r.listing_id)] || {}
        await db.from('auto_inspections').upsert({
          reservation_id: REV_KEY(str(r.id)), listing_id: str(r.listing_id) || null,
          unit_name: str(meta.nickname || meta.title || 'Unit'), guest_name: str(r.guest_name) || 'Guest',
          check_in: hit.scheduledDate || hit.finishedAt.slice(0, 10),
          reason: 'low review ' + (Math.round(norm(r.rating) * 10) / 10) + '\u2605 \u2014 covered by a finished walk',
          market: marketOf(meta.building, meta.address_city, meta.nickname || meta.title), task_id: hit.id, assignees: [],
        }, { onConflict: 'reservation_id' }).then(() => {}, () => {})
      }
      lowRows = keep
    }
  } catch { /* the mirror is unavailable: fall back to the receipts alone */ }
  const lids = Array.from(new Set(lowRows.map(r => str(r.listing_id)).filter(Boolean)))
  const nextOut = await nextCheckouts(db, lids, today)

  const oursInspLow = await dutyIsOurs('inspections')
  // NO-SERVICE BUILDINGS (Jon, 2026-11-06: "don't draft them or auto create them") — counted.
  const ns = await getNoService()
  const skipped: { reviewId: string; unit_name: string; reason: string }[] = []
  const candidates = lowRows.filter(r => {
    const m = lmeta[str(r.listing_id)] || {}
    if (skipsInspectionsIn(ns, m.building, m.nickname, m.title)) {
      skipped.push({ reviewId: str(r.id), unit_name: str(m.nickname || m.title || 'Unit'), reason: 'no-inspection building' })
      return false
    }
    return oursInspLow(m.building, m.nickname || m.title)
  }).map(r => {
    const lid = str(r.listing_id)
    const meta = lmeta[lid] || {}
    return {
      reviewId: str(r.id), listing_id: lid || null,
      unit_name: str(meta.nickname || meta.title || 'Unit'),
      guest_name: str(r.guest_name) || 'Guest',
      rating: Math.round(norm(r.rating) * 10) / 10,
      channel: str(r.channel), at: str(r.created_at).slice(0, 10),
      quote: str(r.content).replace(/\s+/g, ' ').trim().slice(0, 400),
      market: marketOf(meta.building, meta.address_city, meta.nickname || meta.title),
      nextCheckout: nextOut[lid] || null,
      hasBreezeway: Number.isFinite(homeOf[lid]),
    }
  })

  // ── MOVE FORWARD: an unfinished low-review inspection whose day has passed rides to the next
  // checkout. The description promised this; the cron keeps the promise. ──
  const movedForward = (!opts.dryRun && breezewayConfigured()) ? await moveReviewInspectionsForward(db, existing || [], today) : 0

  if (opts.dryRun || !breezewayConfigured()) {
    return { ok: true, scanned: (revRows || []).length, candidates, created: 0, failed: 0, movedForward, alreadyCovered, waitingForCheckout: candidates.filter(c => !c.nextCheckout).length, skippedNoService: skipped.length, skipped }
  }

  const idOf = await resolveAssignees(cfg)

  // Pull the unit's own history once for the whole batch, so each description can carry it.
  let ctx: Record<string, UnitCtx> = {}
  try {
    ctx = await unitContext(db, Array.from(new Set(candidates.map(c => str(c.listing_id)).filter(Boolean))), candidates.map(c => c.reviewId))
  } catch { ctx = {} }

  // ANY OPEN INSPECTION ON THE UNIT COVERS IT (2026-11-09, the same rule the arrival-feedback pass
  // uses): a pre-arrival walk, another review's quality inspection or one a person filed is already
  // going through that door — a second inspection is the duplicate. The review is left without a
  // receipt, so it is looked at again next run; once that walk finishes it reads as covered. One per
  // unit per run for the same reason: two low reviews on one unit are one inspection. If the mirror
  // cannot be read, nothing is created this run.
  const openOn = new Set<string>()
  let openReadFailed = false
  {
    const cl = Array.from(new Set(candidates.map(c => str(c.listing_id)).filter(Boolean)))
    if (cl.length) {
      try {
        const { data: openRows, error: openErr } = await db.from('breezeway_tasks_sync').select('id, reference_property_id, name, status, scheduled_date')
          .in('reference_property_id', cl.slice(0, 300)).is('finished_at', null)
          .gte('scheduled_date', ymdET(new Date(Date.now() - 45 * 86400000))).lte('scheduled_date', ymdET(new Date(Date.now() + 90 * 86400000)))
          .or('name.ilike.%inspect%,name.ilike.%unit%check%,name.ilike.%quality%')
          .order('scheduled_date').limit(1000)
        if (openErr) openReadFailed = true
        for (const t of (openRows || []) as any[]) {
          if (/complet|finish|close|approv|cancel|delet|void/i.test(str(t.status))) continue
          openOn.add(str(t.reference_property_id))
        }
      } catch { openReadFailed = true }
    }
  }
  if (openReadFailed) console.error('low-review inspections: the open-inspection read failed — nothing created this run')

  let created = 0, failed = 0, waitingForCheckout = 0, coveredByOpen = 0
  for (const c of candidates) {
    if (!c.hasBreezeway) continue
    if (openReadFailed) continue
    if (openOn.has(str(c.listing_id))) { coveredByOpen++; continue }
    // No upcoming checkout = nowhere sensible to stand the inspector. The review stays
    // unrecorded so the next run re-checks — it fires the moment a checkout appears.
    if (!c.nextCheckout) { waitingForCheckout++; continue }
    const sup = cfg.supervisors[c.market] || cfg.supervisors.Miami
    const wanted = Array.from(new Set([cfg.assignAlways, sup].filter(Boolean)))
    const assigneeIds = wanted.map(n => idOf[n]).filter((n): n is number => Number.isFinite(n as any))
    const assignedNames = wanted.filter(n => Number.isFinite(idOf[n] as any))

    // A SPECIFIC BRIEF, NOT A REMINDER (Jon, 2026-08-25). Four blocks: what the guest said,
    // what that means to check, what else we already know is wrong with this unit, and the
    // baseline everyone walks anyway.
    const cx = ctx[str(c.listing_id)] || { glitches: [], maint: [], priorLow: [] }
    const themes = themesIn(c.quote + ' ' + c.unit_name)
    // The complaint rides the title (Jon, 2026-10-16) — "Quality inspection — " stays in front for
    // lib/task-audit's REVIEW_RULE and the briefs.
    const gist = complaintGist(c.quote, themes)
    const name = `Quality inspection — ${c.unit_name} (${c.rating}★${gist ? ' ' + gist : ' review'})`.slice(0, 140)
    const notes: string[] = []
    if (cx.priorLow.length) {
      notes.push('REPEAT: ' + cx.priorLow.length + ' other review' + (cx.priorLow.length === 1 ? '' : 's') +
        ' at or under 3\u2605 on this unit in 90 days \u2014 ' +
        cx.priorLow.map(p => p.rating + '\u2605 ' + p.at + (p.quote ? ' "' + p.quote + '"' : '')).join(' | '))
    }
    if (cx.glitches.length) {
      notes.push('OPEN GUEST ISSUES: ' + cx.glitches.map(x => x.text + (x.ageDays != null ? ' (' + x.ageDays + 'd old)' : '')).join(' | '))
    }
    if (cx.maint.length) {
      notes.push('OPEN MAINTENANCE ON THIS UNIT: ' + cx.maint.map(x => x.name + ' (' + x.date + ')').join(' | '))
    }
    const description =
      `AUTO-CREATED from a ${c.rating}/5 guest review on ${c.channel || 'the channel'} (${c.at}).\n\n` +
      `WHAT THE GUEST SAID\n` +
      (c.quote ? `"${c.quote}"\n\u2014 ${c.guest_name}\n\n` : `${c.guest_name} left the rating without written comments.\n\n`) +
      (themes.length
        ? `CHECK SPECIFICALLY \u2014 drawn from the review\n` + themes.map(t => '\u2022 ' + t).join('\n') + '\n\n'
        : `CHECK SPECIFICALLY\n\u2022 No specific complaint in the text \u2014 the score is the signal. Walk the unit as a first-time guest and find what earned ${c.rating}/5.\n\n`) +
      (notes.length ? `ALSO ON THIS UNIT \u2014 already on our books\n` + notes.map(n => '\u2022 ' + n).join('\n') + '\n\n' : '') +
      `BASELINE (every quality inspection)\n` +
      `\u2022 A/C cooling, hot water, wifi connects, door code works, TV and lights on\n` +
      `\u2022 Cleanliness to standard \u2014 bathroom, kitchen, floors, linens, under and behind furniture\n` +
      `\u2022 Linen and towel par levels, consumables restocked, guidebook and codes accurate\n` +
      `\u2022 Photograph EVERYTHING you find \u2014 good and bad \u2014 and file it on this task\n\n` +
      `Anything that needs a trade becomes a work order today, not a note. Scheduled on this unit's ` +
      `next checkout; if it is not completed by then, Lighthouse moves it to the following checkout ` +
      `automatically. (Low-review rule, Users & admin \u2192 Task automation.)`

    try {
      const r = await createBreezewayTask({
        name, type_department: 'inspection', type_priority: 'high',
        scheduled_date: c.nextCheckout, description, home_id: homeOf[str(c.listing_id)], source: 'insp-low-review',
      })
      if (!r.ok || !r.data?.id) throw new Error('Breezeway ' + r.status)
      const taskId = str(r.data.id)
      // REUSED (the guard found this job already open): it keeps its people, its date and its mirror row.
      const reused = !!r.reused
      if (!reused && assigneeIds.length) { try { await updateBreezewayTask(taskId, { assignments: assigneeIds }) } catch { /* visible unassigned */ } }
      if (!reused) try {
        await db.from('breezeway_tasks_sync').upsert({
          id: taskId, reference_property_id: c.listing_id, name, status: 'created',
          scheduled_date: c.nextCheckout, type_department: 'inspection', assignees: assignedNames,
          raw: r.data && typeof r.data === 'object' ? r.data : {}, synced_at: new Date().toISOString(),
        }, { onConflict: 'id' })
      } catch { /* sync catches up */ }
      await db.from('auto_inspections').upsert({
        reservation_id: REV_KEY(c.reviewId), listing_id: c.listing_id, unit_name: c.unit_name,
        guest_name: c.guest_name, check_in: c.nextCheckout, reason: 'low review ' + c.rating + '★',
        market: c.market, task_id: taskId, assignees: reused ? [] : assignedNames,
      }, { onConflict: 'reservation_id' })
      if (!reused) created++
      openOn.add(str(c.listing_id))
    } catch (e) {
      failed++
      console.error('low-review inspections: create failed for review', c.reviewId, e)
    }
  }
  return { ok: true, scanned: (revRows || []).length, candidates, created, failed, movedForward, alreadyCovered, waitingForCheckout, coveredByOpen, skippedNoService: skipped.length, skipped }
}

// ── ARRIVAL INTO A UNIT WITH A BAD REVIEW (Jon, 2026-09-30) ─────────────────────────────────────
//
//   "Quality inspection should be auto-generated. It shouldn't be required or asked for."
//
// The Command Center showed a "Create inspection" button on every arrival (today, tomorrow) into a
// unit whose recent review named a defect, and waited for a person to press it. This files it.
//
// WHICH ARRIVALS. Confirmed, arriving today .. +daysAhead (the same window as the other arrival
// inspections), into a unit whose worst recent review qualifies by lib/review-feedback — the exact
// rule the Command Center row used: the worst of the last five reviews in 180 days, ≤2★, or ≤3★
// naming a defect. Skipped when:
//   • a quality inspection FINISHED on or after that review's day (lib/review-inspections) — walked;
//   • an inspection is already OPEN on the unit — the one walk covers it (the Command Center said
//     "an inspection is already open — make sure it covers the complaint" in that case too);
//   • the review already has its receipt (the low-review rule, Eve, or an earlier run filed it);
//   • the building has no Breezeway (a vendor runs it).
//
// ONE RECEIPT PER REVIEW, which makes it at most one per reservation. The receipt is keyed
// 'rev:<reviewId>' in auto_inspections — the SAME key the low-review rule and Eve's bad-review watch
// use — with reason 'bad review …'. Keying it by the reservation instead would let the low-review
// rule file a second inspection for the same review (Jon, 2026-09-28: "the same bad review should
// not populate the same bad review inspection"), and would make the morning-after retire step cancel
// it. A bad-review inspection is not time-sensitive: unfinished, it rides to the next checkout
// (moveReviewInspectionsForward), and it is never recreated once walked.
//
// Same assignees as the other arrival inspections (ops lead + market supervisor, minus anyone on
// the never-assign list), same naming convention ("Quality inspection — <unit> (<defect>)", which
// lib/task-audit recognises), scheduled on the arrival day — after the turn, before the guest.
export async function runArrivalFeedbackInspections(opts: { dryRun?: boolean } = {}): Promise<{
  ok: boolean; enabled?: boolean; scanned: number; candidates: any[]; created: number; failed: number
  covered: number; skippedNoBreezeway: number; movedForward: number; skippedNoService?: number
}> {
  const cfg = await getTaskAutomation()
  const none0 = { ok: true, scanned: 0, candidates: [] as any[], created: 0, failed: 0, covered: 0, skippedNoBreezeway: 0, movedForward: 0 }
  if ((!cfg.enabled || !cfg.arrivalFeedback) && !opts.dryRun) return { ...none0, enabled: false }
  const db = supabaseAdmin()
  const today = ymdET(new Date())
  const until = ymdET(new Date(Date.now() + cfg.daysAhead * 86400000))
  const back180 = ymdET(new Date(Date.now() - 180 * 86400000))
  const back45 = ymdET(new Date(Date.now() - 45 * 86400000))

  // Unfinished review inspections ride forward even when the low-review rule itself is off — this
  // rule files 'rev:' rows too, and they must not sit on a day that has passed. (With that rule on,
  // it does the moving, once per run.)
  let movedForward = 0
  if (!opts.dryRun && breezewayConfigured() && !cfg.lowReviews) {
    try {
      const { data: existing } = await db.from('auto_inspections').select('reservation_id, listing_id, task_id, check_in')
        .like('reservation_id', 'rev:%').not('task_id', 'is', null).order('check_in', { ascending: false }).limit(500)
      movedForward = await moveReviewInspectionsForward(db, (existing || []) as any[], today)
    } catch (e) { console.error('arrival-feedback inspections: move-forward failed', e) }
  }
  const none = { ...none0, movedForward }

  const [{ data: resRows }, { data: listings }, { data: bzProps }, presets] = await Promise.all([
    db.from('guesty_reservations')
      .select('id, listing_id, listing_name, guest_name, check_in, status')
      .gte('check_in', today).lte('check_in', until).eq('status', 'confirmed')
      .order('check_in').order('id').limit(500),
    db.from('guesty_listings').select('id, nickname, title, building, address_city').limit(1000), // deliberate cap: one row per listing, ~290 in the portfolio
    db.from('breezeway_properties').select('reference_property_id, home_id').limit(1000), // deliberate cap: one row per Breezeway property (~200)
    getOpsPresets().catch(() => null as any),
  ])
  const arrivals = ((resRows || []) as any[]).filter(r => str(r.listing_id))
  if (!arrivals.length) return { ...none, enabled: cfg.enabled && cfg.arrivalFeedback }
  const lmeta: Record<string, any> = {}
  for (const l of listings || []) lmeta[str((l as any).id)] = l
  const homeOf: Record<string, number> = {}
  for (const p of bzProps || []) homeOf[str((p as any).reference_property_id)] = Number((p as any).home_id)
  const noBzRe = noBreezewayRegex((presets && presets.vendorBuildings) || [])
  const oursInspArr = await dutyIsOurs('inspections')
  // NO-SERVICE BUILDINGS (Jon, 2026-11-06): no feedback walk is filed there — counted below.
  const ns = await getNoService()
  let skippedNoService = 0
  const lids = Array.from(new Set(arrivals.map(r => str(r.listing_id))))

  // The units' reviews (newest first, the Command Center's own read) and their open inspections.
  const [revRead, openRows] = await Promise.all([
    pageRows<any>((a, b) => db.from('guesty_reviews').select('id,listing_id,rating,content,guest_name,channel,created_at')
      .in('listing_id', lids.slice(0, 300)).eq('excluded_from_score', false).gte('created_at', back180 + 'T00:00:00Z')
      .order('created_at', { ascending: false }).order('id').range(a, b), 4),
    db.from('breezeway_tasks_sync').select('id, reference_property_id, name, status, scheduled_date')
      .in('reference_property_id', lids.slice(0, 300)).is('finished_at', null)
      .gte('scheduled_date', back45).lte('scheduled_date', ymdET(new Date(Date.now() + 14 * 86400000)))
      .or('name.ilike.%inspect%,name.ilike.%unit%check%,name.ilike.%quality%')
      .order('scheduled_date').limit(500),
  ])
  if (revRead.truncated) console.error('arrival-feedback inspections: the review read stopped early — some units were not checked')
  const reviewsOf: Record<string, any[]> = {}
  for (const r of revRead.rows) (reviewsOf[str(r.listing_id)] = reviewsOf[str(r.listing_id)] || []).push(r)
  const openOn = new Set<string>()
  for (const t of ((openRows as any)?.data || []) as any[]) {
    if (/complet|finish|close|approv|cancel|delet|void/i.test(str(t.status))) continue
    openOn.add(str(t.reference_property_id))
  }

  // The qualifying review per unit, then the two "already handled" answers in one read each.
  const worstOf: Record<string, any> = {}
  for (const lid of lids) { const w = worstFeedbackReview(reviewsOf[lid] || []); if (w) worstOf[lid] = w }
  const worsts = Object.values(worstOf)
  if (!worsts.length) return { ...none, enabled: cfg.enabled && cfg.arrivalFeedback, scanned: arrivals.length }
  const { data: receipts } = await db.from('auto_inspections').select('reservation_id, task_id')
    .in('reservation_id', worsts.map((w: any) => REV_KEY(str(w.id))))
  const filed = new Set(((receipts || []) as any[]).filter(r => r.task_id).map(r => str(r.reservation_id)))
  let walked = new Map<string, any>()
  try {
    const { coveredReviewIds } = await import('./review-inspections')
    walked = await coveredReviewIds(db, worsts as any[])
  } catch { /* the mirror is unavailable: the receipts and the open check still hold */ }

  const candidates: any[] = []
  let covered = 0
  const seenUnit = new Set<string>()
  for (const r of arrivals) {                  // soonest arrival first — it gets the walk
    const lid = str(r.listing_id)
    if (seenUnit.has(lid)) continue
    const w = worstOf[lid]
    if (!w) continue
    seenUnit.add(lid)
    const meta = lmeta[lid] || {}
    const unit = str(meta.nickname || meta.title || r.listing_name) || 'Unit'
    if (skipsInspectionsIn(ns, meta.building, meta.nickname, meta.title, r.listing_name)) { skippedNoService++; continue }
    if (noBzRe.test(str(meta.building) + ' ' + unit)) continue
    if (!oursInspArr(meta.building, unit)) continue
    if (walked.has(str(w.id)) || filed.has(REV_KEY(str(w.id))) || openOn.has(lid)) { covered++; continue }
    const quote = str(w.content).replace(/\s+/g, ' ').trim().slice(0, 220)
    const rating = Number(w.rating)
    candidates.push({
      // The shape the Task automation preview lists (reservation_id / unit_name / guest_name / reason).
      reservation_id: str(r.id), reviewId: str(w.id), listing_id: lid, unit_name: unit,
      guest_name: str(r.guest_name) || 'Guest', check_in: str(r.check_in).slice(0, 10),
      reason: 'bad review', rating, stars: ratingDisplay(rating, w.channel) + (/booking/i.test(str(w.channel)) ? '' : '★'),
      channel: str(w.channel), reviewAt: str(w.created_at).slice(0, 10), quote, keywords: keywordsOf(quote),
      market: marketOf(meta.building, meta.address_city, meta.nickname || meta.title),
      hasBreezeway: Number.isFinite(homeOf[lid]),
    })
  }

  const skippedNoBreezeway = candidates.filter(c => !c.hasBreezeway).length
  if (opts.dryRun || !breezewayConfigured()) {
    return { ok: true, scanned: arrivals.length, candidates, created: 0, failed: 0, covered, skippedNoBreezeway, movedForward, skippedNoService }
  }

  const idOf = await resolveAssignees(cfg)
  let created = 0, failed = 0
  for (const c of candidates) {
    if (!c.hasBreezeway) continue
    const sup = cfg.supervisors[c.market] || cfg.supervisors.Miami
    const wanted = Array.from(new Set([cfg.assignAlways, sup].filter(Boolean)))
    const assigneeIds = wanted.map(n => idOf[n]).filter((n): n is number => Number.isFinite(n as any))
    const assignedNames = wanted.filter(n => Number.isFinite(idOf[n] as any))
    const kw: string[] = c.keywords
    // The complaint rides the title (Jon, 2026-10-16): the keywords the review named, then the quote.
    const gist = complaintGist(c.quote, [], 70)
    const name = `Quality inspection — ${c.unit_name} (${[kw.slice(0, 3).join(', '), gist].filter(Boolean).join(': ') || c.stars})`.slice(0, 140)
    const description =
      `AUTO-CREATED: quality inspection before ${c.guest_name} arrives ${c.check_in}.\n\n` +
      `Look specifically at${kw.length ? ': ' + kw.join(', ') : ' the areas the guest named'}.\n` +
      `Recent guest feedback (${c.stars}, ${c.channel || 'the channel'}, ${c.reviewAt}): “${c.quote}”\n\n` +
      `Walk the unit AFTER the turn and BEFORE the guest lands. Photograph what you find, good and bad, and ` +
      `anything that needs a trade becomes a work order today. Not walked by the arrival → Lighthouse moves ` +
      `it to the unit's next checkout.\n\n` +
      `Created automatically by Lighthouse (bad review before an arrival — Users & admin → Task automation).`
    const scheduled = c.check_in >= today ? c.check_in : today
    try {
      const r = await createBreezewayTask({
        name, type_department: 'inspection', type_priority: 'high',
        scheduled_date: scheduled, description, home_id: homeOf[c.listing_id], source: 'insp-arrival-feedback',
      })
      if (!r.ok || !r.data?.id) throw new Error('Breezeway ' + r.status)
      const taskId = str(r.data.id)
      // REUSED (the guard found this job already open): it keeps its people, its date and its mirror row.
      const reused = !!r.reused
      if (!reused && assigneeIds.length) { try { await updateBreezewayTask(taskId, { assignments: assigneeIds }) } catch { /* shows unassigned; humans see it in the brief */ } }
      if (!reused) try {
        await db.from('breezeway_tasks_sync').upsert({
          id: taskId, reference_property_id: c.listing_id, name, status: 'created',
          scheduled_date: scheduled, type_department: 'inspection', assignees: assignedNames,
          raw: r.data && typeof r.data === 'object' ? r.data : {}, synced_at: new Date().toISOString(),
        }, { onConflict: 'id' })
      } catch { /* sync catches up */ }
      await db.from('auto_inspections').upsert({
        reservation_id: REV_KEY(c.reviewId), listing_id: c.listing_id, unit_name: c.unit_name,
        guest_name: c.guest_name, check_in: scheduled,
        reason: 'bad review ' + (Math.round(c.rating * 10) / 10) + '★ — before arrival ' + c.check_in,
        market: c.market, task_id: taskId, assignees: reused ? [] : assignedNames,
      }, { onConflict: 'reservation_id' })
      if (!reused) created++
    } catch (e) {
      // No receipt on failure: the next run finds the same review and tries again.
      failed++
      console.error('arrival-feedback inspections: create failed for', c.reservation_id, e)
    }
  }
  return { ok: true, scanned: arrivals.length, candidates, created, failed, covered, skippedNoBreezeway, movedForward, skippedNoService }
}

// ── ARRIVAL INSPECTIONS ARE TIME-SENSITIVE: MISSED = GONE ───────────────────────────────────────
// Jon, 2026-09-28: "If the VIP or owner stay [inspection] is not completed, it should delete the
// task. Because that is a time-sensitive inspection. A bad review inspection is not time-sensitive
// — it can just move to the next checkout."
//
// A pre-arrival inspection exists to catch problems BEFORE a particular guest walks in. Once that
// guest has walked in, the walk it asked for cannot happen any more; an open task for it is not
// outstanding work, it is a stale record that inflates the late count and hides the inspections
// that still matter. So the morning after the arrival, an unfinished one is CANCELLED in Breezeway
// (cancelled, not completed — completing would write into the record that a walk happened, and it
// did not). A finished one is left exactly as it is: the field team did it, and a finished
// inspection is never re-created because auto_inspections keys on the reservation.
//
// The low-review inspection (REV_KEY rows) is the opposite case and is deliberately NOT here: it
// rides forward to the next checkout until somebody walks the unit (runLowReviewInspections).
// Runs whenever the automation master switch is on — no separate switch, because the task it
// retires is one this same automation created.
export async function retireArrivalInspections(opts: { dryRun?: boolean } = {}): Promise<{
  ok: boolean; enabled?: boolean; found: number; retired: { taskId: string; unit: string; reason: string; checkIn: string }[]; failed: { taskId: string; error: string }[]
}> {
  const cfg = await getTaskAutomation()
  if (!cfg.enabled && !opts.dryRun) return { ok: true, enabled: false, found: 0, retired: [], failed: [] }
  const db = supabaseAdmin()
  const today = ymdET(new Date())
  const from = ymdET(new Date(Date.now() - 60 * 86400000))
  const out = { ok: true, found: 0, retired: [] as { taskId: string; unit: string; reason: string; checkIn: string }[], failed: [] as { taskId: string; error: string }[] }
  const { data: rows } = await db.from('auto_inspections')
    .select('reservation_id, listing_id, unit_name, reason, check_in, task_id')
    .not('task_id', 'is', null).gte('check_in', from).lt('check_in', today)
    .not('reservation_id', 'like', 'rev:%')
    // The deep clean inspection (dc: rows, runDeepCleanInspections) is not tied to an arrival either:
    // it stays open until a supervisor walks it, because the owner is not billed until it passes.
    .not('reservation_id', 'like', 'dc:%')
    .limit(500)
  const cand = ((rows || []) as any[]).filter(r => r.task_id)
  if (!cand.length) return out
  const { data: ts } = await db.from('breezeway_tasks_sync').select('id, status, finished_at').in('id', cand.map(r => str(r.task_id)))
  const tmap: Record<string, any> = {}
  for (const t of ((ts || []) as any[])) tmap[str(t.id)] = t
  const stale = cand.filter(r => {
    const t = tmap[str(r.task_id)]
    if (!t) return false                                    // not in the mirror: leave it, the sync will tell us
    if (t.finished_at) return false                         // done — the team did it
    return !/complet|finish|close|approv|cancel|delet|void/i.test(str(t.status))
  })
  out.found = stale.length
  if (opts.dryRun || !breezewayConfigured()) {
    return { ...out, retired: stale.map(r => ({ taskId: str(r.task_id), unit: str(r.unit_name), reason: str(r.reason), checkIn: str(r.check_in).slice(0, 10) })) }
  }
  for (const r of stale) {
    const taskId = str(r.task_id)
    try {
      const res = await cancelBreezewayTask(taskId)
      if (!res.ok) throw new Error('Breezeway would not cancel (' + res.status + ')')
      try { await db.from('breezeway_tasks_sync').update({ status: 'cancelled', synced_at: new Date().toISOString() }).eq('id', taskId) } catch { /* next sync */ }
      // The receipt keeps its task_id (exactly-once stays intact) and says why the task is gone.
      try { await db.from('auto_inspections').update({ reason: str(r.reason).replace(/ — retired.*$/, '') + ' — retired, arrival passed unwalked' }).eq('reservation_id', str(r.reservation_id)) } catch { /* cosmetic */ }
      out.retired.push({ taskId, unit: str(r.unit_name), reason: str(r.reason), checkIn: str(r.check_in).slice(0, 10) })
    } catch (e: any) {
      out.failed.push({ taskId, error: String(e?.message || e).slice(0, 140) })
    }
  }
  return out
}

// ── NO-INSPECTION BUILDINGS: THE ONES ALREADY ON THE BOARD (Jon, 2026-11-20) ────────────────────
//
//   "Remove quality inspections for Botanica as that is not managed by our operations."
//
// The Nov 6 rule stopped Lighthouse FILING inspections at a no-inspection building, and stopped it
// rolling the old ones forward, but left them open "for a person to close". Nobody did: twelve sat
// on the supervisors' lists and in the Field Run every morning. This retires them: every OPEN
// inspection Lighthouse itself files by name (quality, pre-arrival) at a no-inspection building is
// removed from Breezeway. A task a person named by hand is not touched, and a finished one never is.
const LIGHTHOUSE_INSPECTION = /^\s*(\[Moved to [^\]]+\]\s*)?(quality inspection|pre-arrival inspection)\b/i
export async function retireNoServiceInspections(opts: { dryRun?: boolean } = {}): Promise<{
  ok: boolean; found: number; retired: { taskId: string; name: string; date: string }[]; failed: { taskId: string; error: string }[]
}> {
  const db = supabaseAdmin()
  const out = { ok: true, found: 0, retired: [] as { taskId: string; name: string; date: string }[], failed: [] as { taskId: string; error: string }[] }
  const ns = await getNoService()
  if (!(ns.inspections || []).length) return out
  const from = ymdET(new Date(Date.now() - 60 * 86400000))
  const { data: rows } = await db.from('breezeway_tasks_sync')
    .select('id, name, status, finished_at, scheduled_date, reference_property_id')
    .or('name.ilike.%quality inspection%,name.ilike.%pre-arrival inspection%')
    .gte('scheduled_date', from).limit(1000)
  const open = ((rows || []) as any[]).filter(t => LIGHTHOUSE_INSPECTION.test(str(t.name)) && !t.finished_at
    && !/complet|finish|close|approv|cancel|delet|void/i.test(str(t.status)))
  if (!open.length) return out
  const lids = Array.from(new Set(open.map(t => str(t.reference_property_id)).filter(Boolean)))
  const metaOf: Record<string, any> = {}
  try {
    const { data: ls } = await db.from('guesty_listings').select('id, nickname, title, building').in('id', lids.slice(0, 300))
    for (const l of (ls || []) as any[]) metaOf[str(l.id)] = l
  } catch { /* the task's own name is still checked */ }
  const stale = open.filter(t => { const m = metaOf[str(t.reference_property_id)] || {}; return skipsInspectionsIn(ns, m.building, m.nickname, m.title, t.name) })
  out.found = stale.length
  const row = (t: any) => ({ taskId: str(t.id), name: str(t.name).slice(0, 120), date: str(t.scheduled_date).slice(0, 10) })
  if (opts.dryRun || !breezewayConfigured()) return { ...out, retired: stale.map(row) }
  for (const t of stale) {
    try {
      // DELETE, not cancel: Breezeway answers 200 to a cancel and leaves the task at "Created"
      // (see cancelBreezewayTask), so all twelve refused on the first run. Jon's word was "remove".
      const res = await deleteBreezewayTask(str(t.id))
      if (!res.ok) throw new Error('Breezeway would not delete (' + res.status + ')')
      try { await db.from('breezeway_tasks_sync').delete().eq('id', str(t.id)) } catch { /* the next sync drops it */ }
      out.retired.push(row(t))
    } catch (e: any) { out.failed.push({ taskId: str(t.id), error: String(e?.message || e).slice(0, 140) }) }
  }
  return out
}

// ── EVERY DEEP CLEAN GETS A SUPERVISOR INSPECTION (Jon, 2026-10-16) ─────────────────────────────
//
//   "Deep clean inspection completed by Supervisor only — this should be auto created post deep
//    clean, all deep cleans need inspection."
//
// A deep clean that FINISHES — the Breezeway mirror says so, by webhook or sync — files a
// "Deep clean inspection — <unit>" the same day for the market supervisor (plus the ops lead),
// carrying the Deep Clean Inspection 1.0 template (lib/breezeway BZ_TEMPLATES, inferred from the
// name): pass or fail of every deep-clean area with the supervisor's own photo, then PASS → OK to
// bill the owner. Exactly once per deep clean: the receipt is an auto_inspections row keyed
// dc:<deep clean task id>, so a re-synced or re-opened clean never files twice.
//
// NOT a cadence follow-on, on purpose. The cadence engine (lib/pm-recurrence) only runs when the
// cadences switch is on and only knows units in a program's scope; this rule is "all deep cleans",
// including one somebody booked by hand in Breezeway, so it reads the mirror directly and rides the
// hourly auto-inspections cron.
//
// WHAT COUNTS AS A DEEP CLEAN: a housekeeping task whose name STARTS "deep clean" (the Upkeep page
// books "Deep clean — <unit>"; a hand-made "Deep Clean 1.0 …" counts too), finished inside the last
// 14 days. Not the A/C deep clean (maintenance — its follow-on is housekeeping's touch-up), not that
// touch-up, not a departure clean, not an inspection. A building whose inspections are not ours
// (the operating model: a hotel or vendor runs it) files nothing.
//
// NEVER RETIRED (retireArrivalInspections skips dc: rows): a deep clean inspection is not tied to an
// arrival. It stays open until a supervisor walks it, because the owner is not billed until it passes.
const DC_KEY = (taskId: string) => 'dc:' + taskId
const DEEP_CLEAN_NAME = /^deep[ -]?clean(ing)?\b/i
const DEEP_CLEAN_NOT = /(inspection|touch[ -]?up|a\/?c\b|hvac|air ?con|air ?handler|mini ?split|wall unit|ptac|ductless|coil|departure|turnover)/i
export async function runDeepCleanInspections(opts: { dryRun?: boolean } = {}): Promise<{
  ok: boolean; enabled?: boolean; scanned: number; candidates: any[]; created: number; failed: number; alreadyFiled: number; notOurs: number; skippedNoService?: number; error?: string
}> {
  const cfg = await getTaskAutomation()
  const none = { ok: true, scanned: 0, candidates: [] as any[], created: 0, failed: 0, alreadyFiled: 0, notOurs: 0 }
  if ((!cfg.enabled || !cfg.deepCleanInspections) && !opts.dryRun) return { ...none, enabled: false }
  const db = supabaseAdmin()
  const today = ymdET(new Date())
  const since = new Date(Date.now() - 14 * 86400000).toISOString()

  // Finished deep cleans, newest first. The name test is done here too — ilike is only the coarse cut.
  const { data: doneRows, error } = await db.from('breezeway_tasks_sync')
    .select('id, reference_property_id, name, status, scheduled_date, finished_at, type_department, assignees, raw')
    .ilike('name', 'deep%clean%').not('finished_at', 'is', null).gte('finished_at', since)
    .order('finished_at', { ascending: false }).limit(300)
  if (error) return { ...none, ok: false, error: error.message }
  const cleans = ((doneRows || []) as any[]).filter(t => {
    const n = str(t.name)
    if (!DEEP_CLEAN_NAME.test(n) || DEEP_CLEAN_NOT.test(n)) return false
    const d = str(t.type_department).toLowerCase()
    if (d && !/housekeep|clean/.test(d)) return false
    return isTaskDone(t.status, t.finished_at) && !isTaskGone(t.status)
  })
  if (!cleans.length) return none

  const lids = Array.from(new Set(cleans.map(t => str(t.reference_property_id)).filter(Boolean)))
  const [{ data: filed }, { data: listings }, { data: bzProps }, { data: openInsp }] = await Promise.all([
    db.from('auto_inspections').select('reservation_id, task_id').like('reservation_id', 'dc:%').limit(2000),
    db.from('guesty_listings').select('id, nickname, title, building, address_city').in('id', lids.slice(0, 300)),
    db.from('breezeway_properties').select('reference_property_id, home_id').in('reference_property_id', lids.slice(0, 300)),
    // An open deep clean inspection already on the unit covers a clean that finished before it was
    // scheduled — somebody filed it by hand, or an earlier run did and the receipt was lost.
    db.from('breezeway_tasks_sync').select('id, reference_property_id, name, scheduled_date, finished_at, status')
      .ilike('name', 'deep%clean%inspection%').in('reference_property_id', lids.slice(0, 300)).is('finished_at', null).limit(300),
  ])
  const done = new Set(((filed || []) as any[]).map(r => str(r.reservation_id)))
  const lmeta: Record<string, any> = {}
  for (const l of listings || []) lmeta[str((l as any).id)] = l
  const homeOf: Record<string, number> = {}
  for (const p of bzProps || []) homeOf[str((p as any).reference_property_id)] = Number((p as any).home_id)
  const openOn: Record<string, any[]> = {}
  for (const t of ((openInsp || []) as any[])) { if (isTaskGone(t.status)) continue; (openOn[str(t.reference_property_id)] = openOn[str(t.reference_property_id)] || []).push(t) }
  const oursInsp = await dutyIsOurs('inspections')
  // NO-SERVICE BUILDINGS (Jon, 2026-11-06: "don't draft them or auto create them") — counted.
  const ns = await getNoService()
  let skippedNoService = 0

  const candidates: any[] = []
  let alreadyFiled = 0, notOurs = 0
  const seenUnit = new Set<string>()
  for (const t of cleans) {
    const taskId = str(t.id)
    if (done.has(DC_KEY(taskId))) { alreadyFiled++; continue }
    const lid = str(t.reference_property_id)
    const meta = lmeta[lid] || {}
    if (skipsInspectionsIn(ns, meta.building, meta.nickname, meta.title, t.raw?.property?.name)) { skippedNoService++; continue }
    if (!oursInsp(meta.building, meta.nickname || meta.title)) { notOurs++; continue }
    // Two deep cleans on one unit inside the window (a redo after a fail): one inspection, the newest.
    if (seenUnit.has(lid)) { continue }
    seenUnit.add(lid)
    const finishedDay = str(t.finished_at).slice(0, 10) || str(t.scheduled_date).slice(0, 10)
    const who = (() => {
      const fb = t?.raw?.finished_by?.name
      if (fb) return str(fb)
      const a = Array.isArray(t.assignees) ? t.assignees : []
      return a.map((p: any) => str(p && typeof p === 'object' ? p.name : p)).filter(Boolean).join(', ')
    })()
    const market = marketOf(meta.building, meta.address_city, meta.nickname || meta.title)
    const unit = str(meta.nickname || meta.title || lid)
    const covering = (openOn[lid] || []).find(o => str(o.scheduled_date).slice(0, 10) >= finishedDay)
    candidates.push({
      deepCleanTaskId: taskId, listing_id: lid, unit_name: unit, building: str(meta.building), market,
      finishedDay, cleanedBy: who, hasBreezeway: Number.isFinite(homeOf[lid]), coveredBy: covering ? str(covering.id) : null,
    })
  }

  if (opts.dryRun || !breezewayConfigured()) return { ...none, scanned: cleans.length, candidates, alreadyFiled, notOurs, skippedNoService }

  const idOf = await resolveAssignees(cfg)
  let created = 0, failed = 0
  for (const c of candidates) {
    if (!c.hasBreezeway) continue
    const sup = cfg.supervisors[c.market] || cfg.supervisors.Miami
    const wanted = Array.from(new Set([cfg.assignAlways, sup].filter(Boolean)))
    const assigneeIds = wanted.map(n => idOf[n]).filter((n): n is number => Number.isFinite(n as any))
    const assignedNames = wanted.filter(n => Number.isFinite(idOf[n] as any))
    // Already covered by an open deep clean inspection: take the receipt, create nothing.
    if (c.coveredBy) {
      try {
        await db.from('auto_inspections').upsert({
          reservation_id: DC_KEY(c.deepCleanTaskId), listing_id: c.listing_id, unit_name: c.unit_name,
          guest_name: c.cleanedBy ? 'Deep clean by ' + c.cleanedBy : 'Deep clean', check_in: today,
          reason: 'deep clean inspection — already open (#' + c.coveredBy + ')', market: c.market, task_id: c.coveredBy, assignees: assignedNames,
        }, { onConflict: 'reservation_id' })
      } catch { /* the next run sees the open task again */ }
      alreadyFiled++
      continue
    }
    const name = `Deep clean inspection — ${c.unit_name}`
    const scheduled = c.finishedDay >= today ? c.finishedDay : today
    const description =
      `SUPERVISORS ONLY. AUTO-CREATED: a deep clean finished on ${c.unit_name} on ${c.finishedDay}` +
      ` (Breezeway task #${c.deepCleanTaskId}${c.cleanedBy ? ', by ' + c.cleanedBy : ''}). Every deep clean is inspected before the owner is billed.\n\n` +
      `Walk the unit against the cleaner's deep clean photos (open task #${c.deepCleanTaskId}) and check each area yourself: ` +
      `oven, fridge inside and behind, stove and hood, cabinets; grout and fixtures; closets, under furniture, mattresses; ` +
      `windows and blinds, baseboards and high surfaces, walls and switches; laundry and balcony if the unit has them. ` +
      `Pass or fail each one with your own photo. A fail sends the cleaner back today — the owner is not billed until this passes.\n\n` +
      `Created automatically by Lighthouse (deep clean rule — every deep clean gets a supervisor inspection; Users & admin → Task automation).`
    try {
      const r = await createBreezewayTask({
        name, type_department: 'inspection', type_priority: 'high',
        scheduled_date: scheduled, description, home_id: homeOf[c.listing_id], source: 'insp-deep-clean',
      })
      if (!r.ok || !r.data?.id) throw new Error('Breezeway ' + r.status)
      const taskId = str(r.data.id)
      // REUSED (the guard found this job already open): it keeps its people, its date and its mirror row.
      const reused = !!r.reused
      if (!reused && assigneeIds.length) { try { await updateBreezewayTask(taskId, { assignments: assigneeIds }) } catch { /* shows unassigned; humans see it in the brief */ } }
      if (!reused) try {
        await db.from('breezeway_tasks_sync').upsert({
          id: taskId, reference_property_id: c.listing_id, name, status: 'created',
          scheduled_date: scheduled, type_department: 'inspection', assignees: assignedNames,
          raw: r.data && typeof r.data === 'object' ? r.data : {}, synced_at: new Date().toISOString(),
        }, { onConflict: 'id' })
      } catch { /* sync catches up */ }
      await db.from('auto_inspections').upsert({
        reservation_id: DC_KEY(c.deepCleanTaskId), listing_id: c.listing_id, unit_name: c.unit_name,
        guest_name: c.cleanedBy ? 'Deep clean by ' + c.cleanedBy : 'Deep clean', check_in: scheduled,
        reason: 'deep clean inspection (deep clean #' + c.deepCleanTaskId + ' finished ' + c.finishedDay + ')',
        market: c.market, task_id: taskId, assignees: reused ? [] : assignedNames,
      }, { onConflict: 'reservation_id' })
      if (!reused) created++
    } catch (e) {
      // No receipt on failure: the next run finds the same finished deep clean and tries again.
      failed++
      console.error('deep clean inspections: create failed for deep clean', c.deepCleanTaskId, e)
    }
  }
  return { ok: true, scanned: cleans.length, candidates, created, failed, alreadyFiled, notOurs, skippedNoService }
}

// ── THE TEMPLATES, ON THE TASKS ALREADY ON THE BOARD (Jon, 2026-10-16: "start using big arrival
// inspection immediately") ───────────────────────────────────────────────────────────────────────
//
// createBreezewayTask infers the 1.0 template from the task name (lib/breezeway templateForTask),
// which covers everything created from now on. The inspections and deep cleans ALREADY open were
// created before the templates existed, so the crew would open a bare title on tomorrow's big
// arrival. Breezeway's update call takes template_id, so this pass walks the open tasks whose
// names the rule recognises, asks Breezeway whether each already carries a template, and attaches
// the right one where it does not. The task keeps its id, date, assignees and comments.
//
// WHAT AN UPDATE DOES AND DOES NOT DO (measured 2026-10-16 on task 170070746): PATCH template_id
// links the task to the template but copies NO requirements — the checklist stayed empty. What
// fills it is Breezeway itself: Settings → Tasks → Templates → the template → Edit → Save →
// "New and existing tasks that use this template". So this pass does the linking, and a person
// (or the next template edit) does the push — one click per template, not one per task. The read-
// back after the first attach is kept as information (`verified`), never as a reason to stop.
//
// Exactly once per task (receipt in app_settings template_backfill), capped per run, open tasks
// only, scheduled yesterday or later.
const TEMPLATE_BACKFILL_KEY = 'template_backfill'
export async function backfillInspectionTemplates(opts: { dryRun?: boolean; max?: number } = {}): Promise<{
  ok: boolean; scanned: number; alreadyTemplated: number; attached: { taskId: string; name: string; templateId: number }[]
  skipped: number; failed: { taskId: string; error: string }[]; verified: boolean | null; stopped?: string; error?: string
}> {
  const { templateForTask, retrieveBreezewayTask, updateBreezewayTask, bzApi } = await import('./breezeway')
  const out: { ok: boolean; scanned: number; alreadyTemplated: number; attached: { taskId: string; name: string; templateId: number }[]; skipped: number; failed: { taskId: string; error: string }[]; verified: boolean | null; stopped?: string } =
    { ok: true, scanned: 0, alreadyTemplated: 0, attached: [], skipped: 0, failed: [], verified: null }
  if (!breezewayConfigured()) return { ...out, ok: false, error: 'Breezeway not configured' }
  const db = supabaseAdmin()
  const today = ymdET(new Date())
  const from = ymdET(new Date(Date.now() - 86400000))
  const state = await getSetting<any>(TEMPLATE_BACKFILL_KEY, null).catch(() => null)
  const done: Record<string, number | string> = state && typeof state.done === 'object' && state.done ? { ...state.done } : {}

  const { data: rows, error } = await db.from('breezeway_tasks_sync')
    .select('id, reference_property_id, name, type_department, scheduled_date, status, finished_at')
    .is('finished_at', null).gte('scheduled_date', from)
    .or('name.ilike.Pre-arrival inspection%,name.ilike.Quality inspection%,name.ilike.Deep clean%,name.ilike.%coil clean%,name.ilike.%deep clean%')
    .order('scheduled_date').limit(400)
  if (error) return { ...out, ok: false, error: error.message }
  // NOT OUR INSPECTIONS (the operating model): a hotel or vendor building runs its own walks — an
  // old open "Quality inspection" on a Botanica unit is theirs to shape, not ours to re-template.
  const open = ((rows || []) as any[]).filter(t => !isTaskGone(t.status) && !isTaskDone(t.status, t.finished_at))
  const lids = Array.from(new Set(open.map(t => str(t.reference_property_id)).filter(Boolean)))
  const { data: listings } = lids.length ? await db.from('guesty_listings').select('id, nickname, title, building').in('id', lids.slice(0, 300)) : { data: [] as any[] }
  const lmeta: Record<string, any> = {}
  for (const l of listings || []) lmeta[str((l as any).id)] = l
  const oursInsp = await dutyIsOurs('inspections')
  const cand = open
    .filter(t => { const m = lmeta[str(t.reference_property_id)]; return !m || oursInsp(m.building, m.nickname || m.title) })
    .map(t => ({ id: str(t.id), name: str(t.name), dept: str(t.type_department), templateId: templateForTask(t.name, t.type_department) }))
    .filter(t => t.templateId && !done[t.id])
  out.scanned = cand.length
  const max = Math.max(1, Math.min(opts.max ?? 40, 80))
  let verifiedThisRun: boolean | null = state && state.verifiedAt ? true : null
  let changed = false
  for (const t of cand) {
    if (out.attached.length >= max) { out.skipped++; continue }
    try {
      const cur = await retrieveBreezewayTask(t.id)
      if (!cur.ok) throw new Error('read ' + cur.status)
      const has = Number(cur.data?.template_id) > 0
      if (has) { out.alreadyTemplated++; done[t.id] = 'had ' + Number(cur.data.template_id); changed = true; continue }
      if (opts.dryRun) { out.attached.push({ taskId: t.id, name: t.name, templateId: t.templateId! }); continue }
      // `name` is required on update by Breezeway's schema — send the one it already has.
      const r = await updateBreezewayTask(t.id, { name: str(cur.data?.name || t.name), template_id: t.templateId })
      if (!r.ok) throw new Error('update ' + r.status + ' ' + str(r.text).slice(0, 120))
      out.attached.push({ taskId: t.id, name: t.name, templateId: t.templateId! })
      done[t.id] = t.templateId!
      changed = true
      // The first attach of the run is read back, for the record: did a checklist land on its own?
      if (verifiedThisRun == null) {
        const req = await bzApi('/task/' + encodeURIComponent(t.id) + '/requirements')
        const n = Array.isArray(req.data) ? req.data.length : Array.isArray(req.data?.results) ? req.data.results.length : Array.isArray(req.data?.data) ? req.data.data.length : 0
        verifiedThisRun = req.ok && n > 0
      }
    } catch (e: any) {
      out.failed.push({ taskId: t.id, error: String(e?.message || e).slice(0, 140) })
    }
  }
  out.verified = verifiedThisRun
  if (out.attached.length && !opts.dryRun && verifiedThisRun === false) {
    out.stopped = `linked ${out.attached.length} task(s) to their template; the checklist lands when the template is saved in Breezeway with "New and existing tasks" (Settings → Tasks → Templates)`
  }
  if (changed && !opts.dryRun) {
    const { attachFailsToLand: _drop, ...rest } = (state || {}) as any
    await setSetting(TEMPLATE_BACKFILL_KEY, { ...rest, done, verifiedAt: verifiedThisRun ? (state?.verifiedAt || new Date().toISOString()) : state?.verifiedAt || null, lastRun: today, pendingTemplateSave: verifiedThisRun === false ? Array.from(new Set(out.attached.map(a => a.templateId))) : [] }, 'cron:auto-inspections').catch(() => {})
  }
  return out
}
