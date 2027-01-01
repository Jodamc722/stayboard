// BILLABLE HOURS, THE SIMPLE RULES (Jon, 2026-12-15: "We need to make the billable hours management
// process easier, also flag non Maintenance. we should not charge for delivery of items ever … all
// billables are 40 per hour, and if 40 means 1 hour of time completed" · "clean up the task title,
// language and flag tasks with no descriptions, photos or checklists completed. If any are missing
// need to report, team need to fill that in."). Spec: /mnt/project-files/billables (Penny).
//
// Pure: no imports with values, so node tests it and the review board can use it in the browser.
//
//   RATE        $40 an hour, in 15-minute steps ($10). Hours set by a person win; otherwise the
//               Breezeway clock, rounded up to 15 minutes, 30 minutes at least. Parts stay at cost.
//   DELIVERY    a task about delivering / picking up / buying, with no install or repair words, is $0.
//               With work words it bills only the work hours (the reviewer sets them).
//   MAINTENANCE only maintenance bills; anything else is held at $0 until someone decides.
//   PROOF       a description (or the crew's own words), a photo, and every checklist line answered —
//               or it goes to Needs team and cannot be approved.
//   TIME        billed hours more than 15 minutes over the clock = "Time not logged" (Needs team).
//   CHECK THIS  over $150, a clock 4h+ over the billed hours (timer left running), duplicate, repeat
//               on the unit, no owner, changed after approval. A look, not a block.
//
// Three buckets: ready (approve) · needs_team (proof or time missing) · not_billed (read-only).

import { cleanText } from './api-v1-text'
import { noCodes } from './briefs/field-recap'

export const RULE_RATE = 40
export const RULE_STEP_H = 0.25
export const RULE_MIN_H = 0.5
export const TIME_SLACK_MIN = 15
export const TIMER_CAP_MIN = 240
export const CHECK_OVER_USD = 150
export const RULES_KEY = 'billing_rules'

export type RuleFlag = 'missing_proof' | 'time_not_logged' | 'not_maintenance' | 'delivery' | 'check_this' | 'never_billed'
export const RULE_FLAG_LABEL: Record<RuleFlag, string> = {
  missing_proof: 'Missing proof', time_not_logged: 'Time not logged', not_maintenance: 'Not maintenance', delivery: 'Delivery', check_this: 'Check this', never_billed: 'Never billed',
}

// NEVER BILLED BUILDINGS (Jon, 2026-12-31: "17 West is never billable" · "You can show the task for
// 17 West. It just there should be no billable value. Should be just completed."). Built in, so it
// holds with no setting; billing_rules.neverBill can only ADD buildings, never take one off.
export const NEVER_BILL_BUILT_IN: { token: string; label: string }[] = [{ token: '17west', label: '17 West' }]
export const MAX_NEVER_BILL = 20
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
}
export type RuleView = {
  bucket: RuleBucket
  flags: RuleFlag[]
  /** Why, per flag, for the hover. */
  why: Partial<Record<RuleFlag, string>>
  proofMissing: ProofMissing[]
  clockHours: number | null
  hours: number
  hoursFrom: 'set' | 'clock' | 'none'
  labor: number
  amount: number
  title: string
  /** Ready, but the hours must be set by hand before it can be approved (timer left running). */
  needsHours: boolean
}

const str = (v: unknown) => (v == null ? '' : String(v))
const round2 = (n: number) => Math.round(n * 100) / 100

/** Clock minutes → billable hours: up to the next 15 minutes, half an hour at least. null when nothing was clocked. */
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
  const items = Math.max(0, Number(t.itemsOwner) || 0)
  const notMaint = !/^maint/i.test(str(t.department).trim())
  const delivery = isDeliveryText(text)
  const work = hasWorkWords(text)
  // NEVER BILLED: the task still shows, at $0, read-only.
  if (t.neverBilled) {
    flags.push('never_billed'); why.never_billed = t.neverBilled + ': never billed to the owner'
    return { bucket: 'not_billed', flags, why, proofMissing: [], clockHours: ch, hours: 0, hoursFrom: 'none', labor: 0, amount: 0, title, needsHours: false }
  }
  // NOT BILLED: excluded, routine, non-maintenance, or a pure delivery.
  if (t.excluded || t.routine || notMaint || (delivery && !work)) {
    if (notMaint && !t.excluded && !t.routine) { flags.push('not_maintenance'); why.not_maintenance = str(t.department || 'other') + ' — held at $0 until someone decides' }
    if (delivery && !work && !notMaint && !t.excluded) { flags.push('delivery'); why.delivery = 'delivery, pick-up or purchase — never billed' }
    return { bucket: 'not_billed', flags, why, proofMissing: [], clockHours: ch, hours: 0, hoursFrom: 'none', labor: 0, amount: 0, title, needsHours: false }
  }
  if (delivery && work) { flags.push('delivery'); why.delivery = 'delivery is never billed — bill only the install or repair hours' }
  const hours = set != null ? set : ch != null ? ch : 0
  const hoursFrom: RuleView['hoursFrom'] = set != null ? 'set' : ch != null ? 'clock' : 'none'
  const labor = round2(hours * RULE_RATE)
  const amount = round2(labor + items)
  const mins = Number(t.actualMinutes) > 0 ? Number(t.actualMinutes) : 0
  // TIME NOT LOGGED: hours above the clock by more than 15 minutes, or nothing clocked at all.
  if (hours * 60 > mins + TIME_SLACK_MIN) { flags.push('time_not_logged'); why.time_not_logged = (mins ? Math.round(mins) + ' min on the clock' : 'nothing on the clock') + ', ' + hours + 'h billed' }
  else if (hoursFrom === 'none' && items === 0) { flags.push('time_not_logged'); why.time_not_logged = 'nothing on the clock and no hours set' }
  const missing = proofMissing(t.evidence, t.description)
  if (missing.length) { flags.push('missing_proof'); why.missing_proof = 'missing: ' + missing.map(m => (m === 'unchecked' ? 'not checked yet' : m)).join(', ') }
  // CHECK THIS: a look, never a block.
  const checks: string[] = []
  if (amount > CHECK_OVER_USD) checks.push('over $' + CHECK_OVER_USD)
  // Timer left running: the clock 4h+ over the hours set, or 4h+ with no hours set (then it would bill as it stands).
  const runaway = mins > 0 && (set != null ? mins - set * 60 : mins) > TIMER_CAP_MIN
  if (runaway) checks.push('clock ' + Math.round(mins / 60 * 10) / 10 + 'h — timer left running? set the hours')
  if (!t.hasOwner) checks.push('no owner')
  for (const f of t.legacyFlags || []) if (CHECK_LEGACY[f] && f !== 'no_owner') checks.push(CHECK_LEGACY[f])
  if (checks.length) { flags.push('check_this'); why.check_this = checks.join('; ') }
  const bucket: RuleBucket = flags.includes('missing_proof') || flags.includes('time_not_logged') ? 'needs_team' : 'ready'
  // A runaway clock with no hours set is never approved as it stands: the reviewer sets the hours first.
  const needsHours = runaway && set == null
  return { bucket, flags, why, proofMissing: missing, clockHours: ch, hours, hoursFrom, labor, amount, title, needsHours }
}

/**
 * The rules switch: app_settings billing_rules { enabled, from: 'YYYY-MM-DD', report: { enabled,
 * markets: { Broward: { channel, tag }, Miami: { … } } } }. Everything off unless set. The report's
 * rooms and people live here, never in code.
 */
export type ReportMarket = { channel: string; tag: string }
export type RulesSetting = { enabled: boolean; from: string; report: { enabled: boolean; markets: Record<string, ReportMarket> }; neverBill: { token: string; label: string }[] }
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
  return { enabled: !!(o && o.enabled === true), from, report: { enabled: !!(o && o.report && o.report.enabled === true), markets }, neverBill: neverBillList(o && o.neverBill) }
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
