// BILLABLE HOURS, THE SIMPLE RULES (Jon, 2026-12-15: "We need to make the billable hours management
// process easier, also flag non Maintenance. we should not charge for delivery of items ever … all
// billables are 40 per hour, and if 40 means 1 hour of time completed" · "clean up the task title,
// language and flag tasks with no descriptions, photos or checklists completed. If any are missing
// need to report, team need to fill that in."). Spec: /mnt/project-files/billables (Penny).
//
// Pure: no imports with values, so node tests it and the review board can use it in the browser.
//
//   RATE        $40 an hour, in 15-minute steps ($10), 15 minutes at least. Parts stay at cost.
//   TIME        (Jon, 2027-01-01: "just because a breezeway task is started and ended, that's not the actual time.
//               Whatever's manually entered in for that job is what the cost is. If there's nothing entered in,
//               that means we need to check it"). Hours come ONLY from time a person entered: hours set in
//               Lighthouse, else the job's Breezeway Labor cost lines ÷ $40. The Breezeway clock is shown for
//               reference and never bills. Nothing entered = "No time entered" (Needs team).
//   VENDOR      (Jon, 2027-01-01) a job an outside vendor did is Not billed. A vendor is a doer on the vendor list
//               (VENDOR_BUILT_IN + billing_rules.vendors), never just "not on Homebase": an off-roster doer is Check this.
//   CARRIED     (Jon, 2027-01-01) a billable job that missed an earlier month's billables shows on the first unsent
//               month, with its own date and a "Not billed last month" flag.
//   DELIVERY    a task about delivering / picking up / buying, with no install or repair words, is $0.
//               With work words it bills only the work hours (the reviewer sets them).
//   MAINTENANCE only maintenance bills; anything else is held at $0 until someone decides.
//   PROOF       a description (or the crew's own words), a photo, and every checklist line answered —
//               or it goes to Needs team and cannot be approved.
//   CHECK THIS  over $150, duplicate, repeat
//               on the unit, no owner, changed after approval. A look, not a block.
//
// Three buckets: ready (approve) · needs_team (proof or time missing) · not_billed (read-only).

import { cleanText } from './api-v1-text'
import { noCodes } from './briefs/field-recap'

export const RULE_RATE = 40
export const RULE_STEP_H = 0.25
export const RULE_MIN_H = 0.25
export const TIME_SLACK_MIN = 15
export const TIMER_CAP_MIN = 240
export const CHECK_OVER_USD = 150
export const RULES_KEY = 'billing_rules'

export type RuleFlag = 'missing_proof' | 'time_not_logged' | 'no_time_entered' | 'not_maintenance' | 'delivery' | 'check_this' | 'never_billed' | 'not_billed_last_month' | 'vendor_job'
export const RULE_FLAG_LABEL: Record<RuleFlag, string> = {
  missing_proof: 'Missing proof', time_not_logged: 'Time not logged', no_time_entered: 'No time entered', not_maintenance: 'Not maintenance', delivery: 'Delivery', check_this: 'Check this', never_billed: 'Never billed', not_billed_last_month: 'Not billed last month', vendor_job: 'Vendor job',
}
export const RULE_FLAG_LABEL_ES: Record<RuleFlag, string> = {
  missing_proof: 'Falta prueba', time_not_logged: 'Tiempo sin registrar', no_time_entered: 'Sin tiempo ingresado', not_maintenance: 'No es mantenimiento', delivery: 'Entrega', check_this: 'Revisar', never_billed: 'Nunca se cobra', not_billed_last_month: 'No cobrado el mes pasado', vendor_job: 'Trabajo de proveedor',
}
/** A Breezeway cost line the tech typed as labor ("Labor", "Labour"): entered time, in dollars at $40/h. */
export const isLaborType = (type: unknown) => /^\s*labou?r\b/i.test(str(type))

// NEVER BILLED BUILDINGS (Jon, 2026-12-31: "17 West is never billable" · "You can show the task for
// 17 West. It just there should be no billable value. Should be just completed."). Built in, so it
// holds with no setting; billing_rules.neverBill can only ADD buildings, never take one off.
export const NEVER_BILL_BUILT_IN: { token: string; label: string }[] = [{ token: '17west', label: '17 West' }]
export const MAX_NEVER_BILL = 20

// THE VENDOR LIST (Penny 1-1 audit): only these doers are outside vendors. billing_rules.vendors can only ADD names.
export const VENDOR_BUILT_IN: string[] = ['opal works']
export const MAX_VENDORS = 30
const foldName = (v: unknown) => str(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
export function vendorList(v: unknown): string[] {
  const out = [...VENDOR_BUILT_IN]
  for (const x of (Array.isArray(v) ? v : []).slice(0, MAX_VENDORS)) { const k = foldName(x); if (k.length >= 3 && out.indexOf(k) < 0) out.push(k) }
  return out
}
/** True when the doer's name holds a listed vendor name as whole words ("Opal Works LLC" matches "opal works"). */
export function vendorHit(name: unknown, list: string[]): boolean {
  const n = ' ' + foldName(name) + ' '
  return n.trim() !== '' && list.some(k => n.indexOf(' ' + k + ' ') >= 0)
}
const tokenOf = (v: unknown) => str(v).toLowerCase().replace(/[^a-z0-9]+/g, '')
/** The setting's list, cleaned (letters, digits, spaces; 2-30 chars; deduped; capped) plus the built-in ones. */
export function neverBillList(v: unknown): { token: string; label: string }[] {
  const out = [...NEVER_BILL_BUILT_IN]
  const arr = Array.isArray(v) ? v : []
  for (const x of arr.slice(0, MAX_NEVER_BILL)) {
    const label = str(x).trim()
    if (!/^[A-Za-z0-9 ]{2,30}$/.test(label)) continue
    const token = tokenOf(label)
    if (token.length >= 2 && !out.some(o => o.token === token)) out.push({ token, label })
  }
  return out
}
/**
 * Which never-billed building this unit / building / property name belongs to, or null. Matched as a whole
 * word, and a second reading closes the gap between a digit and a letter, so "17 West Property", "17WEST 401"
 * and "17west" all match the 17west token, while "117WEST" or "17 Westside" do not.
 */
export function neverBillHit(names: (string | null | undefined)[], list: { token: string; label: string }[]): string | null {
  const spaced = ' ' + names.filter(Boolean).map(x => str(x).toLowerCase().replace(/[^a-z0-9]+/g, ' ')).join(' ') + ' '
  const glued = spaced.replace(/(\d) +([a-z])/g, '$1$2').replace(/([a-z]) +(\d)/g, '$1$2')
  for (const b of list) if (spaced.indexOf(' ' + b.token + ' ') >= 0 || glued.indexOf(' ' + b.token + ' ') >= 0) return b.label
  return null
}
export type RuleBucket = 'ready' | 'needs_team' | 'not_billed'
export type ProofMissing = 'description' | 'photos' | 'checklist' | 'unchecked'

export type RuleInput = {
  name: string
  description: string | null
  department: string
  actualMinutes: number | null
  /** Hours a person set on the task (billing_adjustments.billed_hours); null = none. */
  billedHours: number | null
  /** Owner-billable parts / supplies, at cost. */
  itemsOwner: number
  excluded: boolean
  routine: boolean
  /** Stored report audit (lib/billing-evidence); null = never checked. */
  evidence: { photos: number; words: number; answered: number; items: number } | null
  /** Old-system flags that roll into "Check this". */
  legacyFlags: string[]
  hasOwner: boolean
  /** The never-billed building this task is in (neverBillHit), or null. */
  neverBilled?: string | null
  /** Owner-billable Breezeway Labor cost lines, in dollars (entered time at $40/h). Not in itemsOwner. */
  laborEntered?: number
  /** 'YYYY-MM' when this job missed that month's billables and is carried onto a later month. */
  carriedFrom?: string | null
  /** The doer's name when a listed vendor (vendorHit) did the job, else null. */
  vendor?: string | null
  /** The doer's name when they are on neither the Homebase roster nor the vendor list: billed as usual, Check this. */
  offRoster?: string | null
}
export type RuleView = {
  bucket: RuleBucket
  flags: RuleFlag[]
  /** Why, per flag, for the hover. */
  why: Partial<Record<RuleFlag, string>>
  proofMissing: ProofMissing[]
  clockHours: number | null
  hours: number
  /** set = hours typed in Lighthouse · labor_line = Breezeway Labor cost lines ÷ $40 · none = nothing entered. Never the clock. */
  hoursFrom: 'set' | 'labor_line' | 'none'
  labor: number
  amount: number
  title: string
  /** Ready, but the hours must be set by hand before it can be approved (timer left running). */
  needsHours: boolean
}

const str = (v: unknown) => (v == null ? '' : String(v))
const round2 = (n: number) => Math.round(n * 100) / 100

/** Clock minutes → hours, up to the next 15 minutes. REFERENCE ONLY (Jon 2027-01-01): the clock never bills. null when nothing was clocked. */
export function clockHours(minutes: number | null): number | null {
  const m = Number(minutes)
  if (!Number.isFinite(m) || m <= 0) return null
  return Math.max(RULE_MIN_H, Math.ceil(m / 15) * RULE_STEP_H)
}
/** Any hours a person types snap UP to the 15-minute step. */
export function stepHours(h: number): number {
  const n = Number(h)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.ceil(n / RULE_STEP_H - 1e-9) * RULE_STEP_H
}

const DELIVERY_RE = /\b(deliver(y|ed|ing|ies)?|drop(ped)?[\s-]?off|pick(ed)?[\s-]?up|bring|brought|transport(ed)?|arrived|purchas(e|ed|ing)|buy|bought|errand|run to (the )?store|home depot run)\b/i
const WORK_RE = /\b(install(ed|ing)?|repair(ed|ing)?|replac(e|ed|ing)|fix(ed|ing)?|mount(ed|ing)?|assembl(e|ed|ing|y)|unclog(ged)?|hang(ing)?|patch(ed)?|seal(ed)?|caulk(ed)?|paint(ed)?|wire|wiring|adjust(ed)?)\b/i
export const isDeliveryText = (s: string) => DELIVERY_RE.test(str(s))
export const hasWorkWords = (s: string) => WORK_RE.test(str(s))

// ── Clean titles ────────────────────────────────────────────────────────────────────────────────
const PREFIXES: RegExp[] = [
  /^\s*\[moved to [^\]]*\]\s*/i,
  /^\s*field reported( priority)?\s*[/:\-–]\s*/i,
  /^\s*guest reported\s*(\/\s*glitch)?\s*[-–:/]\s*/i,
  /^\s*preventative maintenance( task)?\s*[/:\-–]\s*/i,
  /^\s*(priority|urgent|glitch|copy( of)?)\s*[/:\-–]\s*/i,
]
const NOISE: RegExp[] = [
  /\s*·\s*\d+\s+days?\s+late\b.*$/i,
  /\s*·\s*\d+\s+of\s+\d+\s+left\b.*$/i,
  /\s*\bv?\d+\.\d+\s*$/,
  /\s*\(copy\)\s*/gi,
  /\b(glitch|priority)\b\s*[-:]?\s*/gi,
]
const MASKED = /\s*(\[redacted\]|•+#?)/g
const CODEISH = /\b(code|clave|c[oó]digo|pin|lockbox)\b\s*[:#-]?\s*[A-Za-z]*\d[\w-]*/gi
const SMALL = new Set(['a', 'an', 'and', 'at', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with'])

/**
 * The work in plain words, sentence case, at most 60 characters: the prefixes and noise our and
 * Breezeway's titles collect are stripped, ALL CAPS is calmed, anything code-like is removed.
 */
export function cleanTitle(name: unknown): string {
  // The shared redactors first (Vic, PR 395): "Gate code is 4455", "door 1234", "keypad 2468" are masked, then the
  // mask itself is dropped so the owner sees "Gate code", not dots.
  let s = noCodes(cleanText(str(name).replace(/\s+/g, ' ').trim()) ?? '').replace(MASKED, ' ')
  for (let i = 0; i < 3; i++) for (const re of PREFIXES) s = s.replace(re, '')
  for (const re of NOISE) s = s.replace(re, ' ')
  s = s.replace(CODEISH, ' ').replace(/\s*[/|]\s*/g, ' / ').replace(/\s+/g, ' ').replace(/^[\s\-–:/·.,]+|[\s\-–:/·,]+$/g, '').trim()
  const letters = s.replace(/[^A-Za-z]/g, '')
  if (letters.length >= 4 && letters === letters.toUpperCase()) s = s.toLowerCase()
  // Sentence case: the first letter up; words shouted in caps (not short acronyms like AC, GFCI) down.
  s = s.split(' ').map((w, i) => {
    if (i === 0) return w
    if (/^[A-Z]{2,4}$/.test(w)) return w // AC, GFCI, TV
    if (/^[A-Z][a-z]+$/.test(w) && SMALL.has(w.toLowerCase())) return w.toLowerCase()
    return w
  }).join(' ')
  s = s.charAt(0).toUpperCase() + s.slice(1)
  if (s.length > 60) { const cut = s.slice(0, 60); const sp = cut.lastIndexOf(' '); s = (sp > 30 ? cut.slice(0, sp) : cut).replace(/[\s,;:/-]+$/, '') + '…' }
  // Final pass with the same maskers, so nothing the steps above reshaped can carry a code out.
  s = noCodes(cleanText(s) ?? '').replace(MASKED, '').replace(/\s+(is|es|=)$/i, '').trim()
  return s || 'Maintenance task'
}

/** What the proof is missing. Evidence never read = 'unchecked' (the nightly pass fills it). */
export function proofMissing(ev: RuleInput['evidence'], description: string | null): ProofMissing[] {
  if (!ev) return ['unchecked']
  const out: ProofMissing[] = []
  const descWords = str(description).replace(/\s+/g, ' ').trim().split(' ').filter(w => /[a-z]{2,}/i.test(w)).length
  if (Number(ev.words || 0) < 5 && descWords < 4) out.push('description')
  if (!(Number(ev.photos || 0) > 0)) out.push('photos')
  if (Number(ev.items || 0) > 0 && Number(ev.answered || 0) < Number(ev.items || 0)) out.push('checklist')
  return out
}

const CHECK_LEGACY: Record<string, string> = {
  duplicate: 'possible duplicate', repeat_unit: 'same job on this unit within 14 days', no_owner: 'no owner', changed_after_approval: 'changed after final approval',
}

export function judgeTask(t: RuleInput): RuleView {
  const text = str(t.name) + ' ' + str(t.description)
  const title = cleanTitle(t.name)
  const flags: RuleFlag[] = [], why: RuleView['why'] = {}
  const ch = clockHours(t.actualMinutes)
  const set = t.billedHours != null && Number(t.billedHours) > 0 ? stepHours(Number(t.billedHours)) : null
  const carried = /^\d{4}-\d{2}$/.test(str(t.carriedFrom)) ? str(t.carriedFrom) : ''
  // A carried job bills its typed-in labor only: its cost/supply lines went out on an earlier list (Jon 1-1, no double bill).
  const items = carried ? 0 : Math.max(0, Number(t.itemsOwner) || 0)
  const laborIn = Math.max(0, Number(t.laborEntered) || 0)
  const entered = set == null && laborIn > 0 ? stepHours(laborIn / RULE_RATE) : null
  const carryFlag = () => { if (carried) { flags.push('not_billed_last_month'); why.not_billed_last_month = 'finished in ' + carried + ', not on that month\'s billables' } }
  const notMaint = !/^maint/i.test(str(t.department).trim())
  const delivery = isDeliveryText(text)
  const work = hasWorkWords(text)
  // NEVER BILLED: the task still shows, at $0, read-only.
  if (t.neverBilled) {
    flags.push('never_billed'); why.never_billed = t.neverBilled + ': never billed to the owner'
    return { bucket: 'not_billed', flags, why, proofMissing: [], clockHours: ch, hours: 0, hoursFrom: 'none', labor: 0, amount: 0, title, needsHours: false }
  }
  // VENDOR JOB (Jon, 2027-01-01: only work our own team fixes bills at $40 an hour; a vendor's fix we do not charge).
  if (t.vendor && !t.excluded) {
    flags.push('vendor_job'); why.vendor_job = 'done by ' + str(t.vendor).split(/\s+/)[0] + ', not our team — no labor charge'
    return { bucket: 'not_billed', flags, why, proofMissing: [], clockHours: ch, hours: 0, hoursFrom: 'none', labor: 0, amount: 0, title, needsHours: false }
  }
  // NOT BILLED: excluded, routine, non-maintenance, or a pure delivery.
  if (t.excluded || t.routine || notMaint || (delivery && !work)) {
    if (notMaint && !t.excluded && !t.routine) { flags.push('not_maintenance'); why.not_maintenance = str(t.department || 'other') + ' — held at $0 until someone decides' }
    if (delivery && !work && !notMaint && !t.excluded) { flags.push('delivery'); why.delivery = 'delivery, pick-up or purchase — never billed' }
    return { bucket: 'not_billed', flags, why, proofMissing: [], clockHours: ch, hours: 0, hoursFrom: 'none', labor: 0, amount: 0, title, needsHours: false }
  }
  if (delivery && work) { flags.push('delivery'); why.delivery = 'delivery is never billed — bill only the install or repair hours' }
  carryFlag()
  const hours = set != null ? set : entered != null ? entered : 0
  const hoursFrom: RuleView['hoursFrom'] = set != null ? 'set' : entered != null ? 'labor_line' : 'none'
  const labor = round2(hours * RULE_RATE)
  const amount = round2(labor + items)
  // NO TIME ENTERED (Jon 2027-01-01): nothing typed in = the team checks it, whatever the clock says.
  if (hoursFrom === 'none') { flags.push('no_time_entered'); why.no_time_entered = 'no hours set and no Labor line in Breezeway' + (ch != null ? ' (clock ' + ch + 'h, reference only)' : '') }
  const missing = proofMissing(t.evidence, t.description)
  if (missing.length) { flags.push('missing_proof'); why.missing_proof = 'missing: ' + missing.map(m => (m === 'unchecked' ? 'not checked yet' : m)).join(', ') }
  // CHECK THIS: a look, never a block.
  const checks: string[] = []
  if (amount > CHECK_OVER_USD) checks.push('over $' + CHECK_OVER_USD)
  if (!t.hasOwner) checks.push('no owner')
  for (const f of t.legacyFlags || []) if (CHECK_LEGACY[f] && f !== 'no_owner') checks.push(CHECK_LEGACY[f])
  if (carried && hoursFrom === 'none') checks.push('carried from ' + carried + ' with no time entered: stays $0')
  if (t.offRoster) checks.push('doer ' + str(t.offRoster).split(/\s+/)[0] + ' not on Homebase roster')
  if (checks.length) { flags.push('check_this'); why.check_this = checks.join('; ') }
  const bucket: RuleBucket = flags.includes('missing_proof') || flags.includes('no_time_entered') ? 'needs_team' : 'ready'
  // The clock no longer bills, so a timer left running can't inflate a bill: nothing waits on hours beyond "No time entered".
  const needsHours = false
  return { bucket, flags, why, proofMissing: missing, clockHours: ch, hours, hoursFrom, labor, amount, title, needsHours }
}

/**
 * The rules switch: app_settings billing_rules { enabled, from: 'YYYY-MM-DD', report: { enabled,
 * markets: { Broward: { channel, tag }, Miami: { … } } } }. Everything off unless set. The report's
 * rooms and people live here, never in code.
 */
export type ReportMarket = { channel: string; tag: string }
export type RulesSetting = { enabled: boolean; from: string; report: { enabled: boolean; markets: Record<string, ReportMarket> }; neverBill: { token: string; label: string }[]; vendors: string[] }
export function readRulesSetting(raw: unknown): RulesSetting {
  let o: any = raw
  if (typeof o === 'string') { try { o = JSON.parse(o) } catch { o = null } }
  const from = o && /^\d{4}-\d{2}-\d{2}$/.test(str(o.from)) ? str(o.from) : '2026-12-01'
  const markets: Record<string, ReportMarket> = {}
  const rm = o && o.report && typeof o.report.markets === 'object' && o.report.markets ? o.report.markets : {}
  for (const k of Object.keys(rm).slice(0, 6)) {
    const ch = str(rm[k] && rm[k].channel).trim(), tag = str(rm[k] && rm[k].tag).trim()
    if (/^[CG][A-Z0-9]{6,15}$/.test(ch)) markets[k] = { channel: ch, tag: /^U[A-Z0-9]{6,15}$/.test(tag) ? tag : '' }
  }
  return { enabled: !!(o && o.enabled === true), from, report: { enabled: !!(o && o.report && o.report.enabled === true), markets }, neverBill: neverBillList(o && o.neverBill), vendors: vendorList(o && o.vendors) }
}

// ── The missing-proof report (Gus's path, 2026-12-15) ────────────────────────────────────────────
// Next morning, one post per market: what the team still has to add in Breezeway, at most 5 lines,
// English then Spanish, no @Jon, a link to the Needs team list. Deliveries and non-maintenance never
// appear (they are not billed). A line leaves by itself once the proof is in Breezeway.
export type ProofItem = { id: string; unit: string; title: string; missing: ProofMissing[]; finishedBy: string }
const MISSING_EN: Record<string, string> = { description: 'notes', photos: 'photos', checklist: 'checklist' }
const MISSING_ES: Record<string, string> = { description: 'notas', photos: 'fotos', checklist: 'lista' }
export const PROOF_REPORT_MAX = 5
export function proofReportText(market: string, items: ProofItem[], link: string, tag = '', opener = "Jon's AI assistant (Gus, maintenance):"): string {
  const list = items.filter(i => i.missing.some(m => m !== 'unchecked')).slice(0, PROOF_REPORT_MAX)
  if (!list.length) return ''
  const more = items.length - list.length
  const miss = (i: ProofItem, w: Record<string, string>) => i.missing.filter(m => m !== 'unchecked').map(m => w[m]).join(', ')
  const en = list.map((i, n) => (n + 1) + '. ' + i.unit + ' · ' + i.title + ' · add ' + miss(i, MISSING_EN) + (i.finishedBy ? ' (' + i.finishedBy.split(' ')[0] + ')' : ''))
  const es = list.map((i, n) => (n + 1) + '. ' + i.unit + ' · ' + i.title + ' · falta ' + miss(i, MISSING_ES))
  return [
    opener + (tag ? ' <@' + tag + '>' : ''),
    market + ': these finished jobs need proof in Breezeway before they can be billed.',
    ...en,
    more > 0 ? '…and ' + more + ' more on the list.' : '',
    '',
    'Estos trabajos terminados necesitan prueba en Breezeway antes de cobrarlos.',
    ...es,
    '<' + link + '|Needs team list>',
  ].filter((x, i, a) => x !== '' || (i > 0 && a[i - 1] !== '')).join('\n')
}
/** Can this line be approved under the rules? Only Ready, with its hours settled. */
export const canApprove = (r: RuleView | null | undefined) => !r || (r.bucket === 'ready' && !r.needsHours)

/** Whether a task falls under the rules: switch on and dated on/after `from` (November stays as sent). */
export const underRules = (s: RulesSetting, date: string | null) => s.enabled && !!date && str(date).slice(0, 10) >= s.from

// RULE 13 (Jon 2027-01-01): billables, billing proof, owner charges and invoices never go in an operations channel,
// only in the billables channels. A market posts only to a channel on this allowlist (app_settings billing_channels
// = { channels: ['C…'] }), empty by default, so every post is held until the billables channels exist.
export const BILLING_CHANNELS_KEY = 'billing_channels'
export function billingChannels(v: unknown): string[] {
  let o: any = v
  if (typeof o === 'string') { try { o = JSON.parse(o) } catch { o = null } }
  const arr = o && Array.isArray(o.channels) ? o.channels : []
  return Array.from(new Set(arr.map((x: any) => String(x || '').trim()).filter((x: string) => /^[CG][A-Z0-9]{6,15}$/.test(x)))).slice(0, 10) as string[]
}
/** Billables wording, English and Spanish: what rule 13 keeps out of operations channels. */
export const BILLING_WORDS_RE = /\b(billables?|billing|billed|bill(?:ing)? (?:to )?the owner|invoices?|owner charges?|charged? (?:to )?the owner|payouts?|facturab\w*|facturas?|facturaci[oó]n|cobrables?|cobros? al (?:due[nñ]o|propietario))\b/i
/** null, or why a Slack post is refused under rule 13: billables wording aimed at a channel not on the billables list. */
export function billingChannelRefusal(text: string, channel: string, allowed: string[]): string | null {
  if (!BILLING_WORDS_RE.test(String(text || ''))) return null
  if (allowed.includes(String(channel || '').trim())) return null
  return 'rule 13 (Jon 2027-01-01): billables, billing proof, owner charges and invoices never go in an operations channel, only in a billables channel (app_settings billing_channels). Held; queue it again to a billables channel'
}
