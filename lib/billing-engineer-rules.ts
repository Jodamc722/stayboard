// THE BILLING ENGINEER — the rules and the words, with no imports so plain node can test them
// (lib/__tests__/billing-engineer.test.mjs). The runner that reads the data and talks to Slack is
// lib/billing-engineer.ts.
//
// Jon, 2026-12-09: "Need an expert on billables, studies them, see how we charge, needs a training
// manager, this can be our engineer, who manages the upkeep, ask questions, tracks data, manages
// billables, if a task is completed and billable not done it sends in slack to the person who
// completed and know if they speak spanish. This should be intuitive and smart."
//
// WHAT BILLS (Jon, 2026-12-09, replacing the 2026-09-30 rule that extra cleans were billable):
//   - Only maintenance work is billed to owners.
//   - Onboarding cleans are billable (to the new owner).
//   - A/C filter changes are not billed.
//   - Routine exterior cleans are flagged and usually not billed, unless it is a deep clean or
//     pressure washing.
//   - Housekeeping work (deliveries, inventory, purchases, towels and linens, sofa deep cleans) is not
//     billed; departure cleans are never billed separately.
// houseRule() says that, and lib/billable-model applies it before anything else.
//
// THE NUDGE. A maintenance task the model calls billable, finished in the last few days, with no cost
// on it, by one of our own people: the person who finished it gets one short DM, in Spanish or English,
// at most once a day, listing every such task of theirs. It never prices, approves or changes a task.
//
// THE MODE. Jon has not decided yet between proposing (each nudge drafted for his approval during the
// first week) and sending straight away. Propose is the default; nothing reaches Slack in propose mode
// unless a person presses Send on a draft.

export type Lang = 'en' | 'es'
export type EngineerMode = 'propose' | 'send'

// ── What bills ──────────────────────────────────────────────────────────────────────────────────
export type RuleVerdict = { verdict: 'bill' | 'no' | 'maybe'; category: 'extra_clean' | 'pm' | 'building' | 'pest' | 'other'; reason: string }

export const isOnboardingCleanName = (name: string): boolean => {
  const n = String(name || '')
  return /onboarding[\s\-_]*clean/i.test(n) && !/post[\s\-_]*onboarding|ready check/i.test(n)
}
/** "A/C filter change", "AC filter", "Cambio de filtro", "replace air filter". Not "water filter". */
export const isAcFilterName = (name: string): boolean => {
  const n = String(name || '')
  if (/water|fridge|refrigerat|nevera|faucet|shower|dryer|lint/i.test(n)) return false
  return /\ba\/?c\b[^a-z]*(air )?filters?|air[\s-]*filters?|filter[\s-]*change|change[\s-]*(the )?filters?|cambi(o|ar)[\s-]*(de[\s-]*)?(los[\s-]*)?filtros?|filtros?[\s-]*(del[\s-]*)?a\/?c/i.test(n)
}
export const isExteriorCleanName = (name: string): boolean => /exterior[\s-]*(clean|check|walk)|limpieza[\s-]*exterior/i.test(String(name || ''))
/** A unit deep clean (not the building's exterior). Jon, 2026-12-09: "Deep clean is just a cleaning fee
 *  add to a departure clean, so if departure clean is 150, we then charge 150 for the deep clean post
 *  departure" — billed at the unit's cleaning fee. */
export const isUnitDeepCleanName = (name: string): boolean => /deep[\s-]*clean|limpieza[\s-]*profunda/i.test(String(name || '')) && !/sofa|couch|carpet|rug|mattress|upholster|exterior|a\/?c|coil/i.test(String(name || ''))
/** Jon, 2026-12-09: "Batteries replacement is free unless billing for battery cost, need to ask." */
export const isBatteryName = (name: string): boolean => /batter(y|ies)|bater[ií]as?|pilas?\b/i.test(String(name || ''))
/** Jon, 2026-12-09 (billable rule, all buildings): only maintenance is billed. These are never billed,
 *  whatever department they sit in: deliveries / items arriving, inventory, purchases and shopping,
 *  towels and linens, mid-stay cleans, sofa deep cleans, and re-cleans after a guest complaint.
 *  Installing, assembling or mounting an owner's item is maintenance and is NOT caught here. */
export const notBillableKind = (name: string, description?: string | null): string | null => {
  const n = String(name || '')
  const text = n + ' ' + String(description || '')
  if (/install|assembl|mount|instalar|ensamblar|armar|montar/i.test(n)) return null
  if (/re[\s-]*clean|reclean|guest complaint|queja/i.test(n) && !/onboarding/i.test(n)) return 'A re-clean after a guest complaint — not billed'
  if (/mid[\s-]*stay/i.test(n)) return 'Mid-stay clean — not billed'
  if (/(sofa|couch|sof[aá])[\s-]*(deep[\s-]*)?(clean|limpieza)|(deep[\s-]*clean|limpieza)[\s\w-]*(sofa|couch)/i.test(n)) return 'Sofa deep clean — not billed'
  if (/towel|linen|toalla|s[aá]bana|ropa de cama/i.test(n) && !/repair|fix|replac|broke|bar\b|rack|hook|closet|holder/i.test(n)) return 'Towels / linens — not billed'
  if (/inventor/i.test(n)) return 'Inventory — not billed'
  if (/purchas|shopping|\bshop\b|\bbuy\b|bought|compra/i.test(n)) return 'Purchase / shopping — not billed'
  if (/deliver|delivery|arriv(al|ed|es|ing)|entrega|package|paquete/i.test(n) && !/repair|fix|replace/i.test(text)) return 'Delivery / item arriving — not billed'
  return null
}
export const isDeepOrPressureWash = (text: string): boolean => /deep[\s-]*clean|pressure[\s-]*wash|power[\s-]*wash|lavado a presi[oó]n|limpieza profunda/i.test(String(text || ''))

/**
 * Jon's standing rules, before any history or model. null = the rules say nothing; the billable model
 * decides as it always has.
 */
export function houseRule(department: string, name: string, description?: string | null): RuleVerdict | null {
  const dept = String(department || '').toLowerCase()
  const n = String(name || '')
  if (isOnboardingCleanName(n)) return { verdict: 'bill', category: 'extra_clean', reason: 'Onboarding clean — billable to the new owner' }
  // A HOUSEKEEPING task named just "Onboarding" is the new unit's setup clean (Jon, 2026-12-14: "Call it onboarding so we
  // can track billable tasks": bed setup, strip and laundry, touch-up clean). Housekeeping only: three older maintenance
  // tasks named "Onboarding" (Sep 1) stay as they were.
  if (/house|clean/.test(dept) && /^\s*onboarding\s*$/i.test(n)) return { verdict: 'bill', category: 'extra_clean', reason: 'Onboarding (housekeeping) — billable to the new owner' }
  if (isAcFilterName(n)) return { verdict: 'no', category: 'pm', reason: 'A/C filter change — not billed' }
  // Jon, 2026-12-09: "In House is always billed but can vary, learn" — in-house pest control always
  // bills; the price comes from what past jobs were approved at (the price book).
  if (/pest|fumig|roach|cucaracha|insect|exterminat|ant[s]?\b|hormiga|rodent|rat[s]?\b|mice|bed[\s-]*bug/i.test(n)) return { verdict: 'bill', category: 'pest', reason: 'In-house pest control — always billed; the price varies and is learned from past jobs' }
  const nb = notBillableKind(n, description)
  if (nb) return { verdict: 'no', category: 'other', reason: nb }
  if (isBatteryName(n)) return { verdict: 'maybe', category: 'pm', reason: 'Battery replacement — the labor is free; bill only the battery cost, and only if we are charging for it (ask)' }
  if (isUnitDeepCleanName(n)) return { verdict: 'bill', category: 'extra_clean', reason: "Deep clean — billed at the unit's cleaning fee (the same as its departure clean)" }
  if (isExteriorCleanName(n)) {
    return isDeepOrPressureWash(n + ' ' + String(description || ''))
      ? { verdict: 'bill', category: 'building', reason: 'Exterior deep clean or pressure washing — billable' }
      : { verdict: 'no', category: 'building', reason: 'Routine exterior clean — usually not billed (flag it if it was more than routine)' }
  }
  if (dept === 'housekeeping') return { verdict: 'no', category: 'other', reason: 'Housekeeping — only maintenance is billed to owners' }
  return null
}

// ── Settings ────────────────────────────────────────────────────────────────────────────────────
export type EngineerCfg = {
  mode: EngineerMode
  /** How far back a finished task still earns a nudge. */
  lookbackDays: number
  /** Language set by hand for a person, by normalised name. Wins over the team profile. */
  lang: Record<string, Lang>
  /** People never nudged (normalised names): vendors on a person's name, managers. */
  skip: string[]
  /** Who may press Send besides an admin (emails). Jon, 2026-12-09: "Karla, Bernadette and I can press
   *  send" / "so can supervisors". */
  senders: string[]
}
export const DEFAULT_SENDERS = ['karla@stay-hospitality.com', 'bernadette@stay-hospitality.com', 'guillermo.stayhospitality@gmail.com', 'rhyosenis575@gmail.com']
export const DEFAULT_CFG: EngineerCfg = { mode: 'propose', lookbackDays: 3, lang: {}, skip: [], senders: DEFAULT_SENDERS }
/** May this person press Send on a nudge? An admin, or someone on the senders list. */
export const canSend = (cfg: Pick<EngineerCfg, 'senders'>, email: string | null | undefined, isAdmin: boolean): boolean => isAdmin || (!!email && cfg.senders.includes(String(email).trim().toLowerCase()))
export const normName = (s: any): string => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim()
export function normCfg(v: any): EngineerCfg {
  const mode: EngineerMode = v?.mode === 'send' ? 'send' : 'propose'
  const lb = Math.round(Number(v?.lookbackDays))
  const lookbackDays = Number.isFinite(lb) && lb >= 1 && lb <= 14 ? lb : DEFAULT_CFG.lookbackDays
  const lang: Record<string, Lang> = {}
  if (v?.lang && typeof v.lang === 'object') for (const k of Object.keys(v.lang)) { const nk = normName(k); if (nk && (v.lang[k] === 'en' || v.lang[k] === 'es')) lang[nk] = v.lang[k] }
  const skip = Array.isArray(v?.skip) ? Array.from(new Set(v.skip.map(normName).filter(Boolean))).slice(0, 100) as string[] : []
  const senders = Array.isArray(v?.senders) ? Array.from(new Set(v.senders.map((e: any) => String(e || '').trim().toLowerCase()).filter((e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))).slice(0, 30) as string[] : DEFAULT_SENDERS.slice()
  return { mode, lookbackDays, lang, skip, senders }
}

// ── Which tasks are missing their cost ──────────────────────────────────────────────────────────
export type EngTask = {
  id: string; name: string; unit: string; department: string
  finishedDay: string | null      // ET yyyy-mm-dd, null = not finished
  doer: string | null             // who finished it, else the first assignee
  vendor: boolean                 // done by an outside vendor
  verdict: 'bill' | 'likely' | 'maybe' | 'no'
  /** A cost is on it: a Breezeway cost or supply line for the owner, our override, or an added line. */
  costEntered: boolean
  /** A person already decided it: left off the statement, or approved at $0. */
  decided: boolean
  /** Gus's maintenance type (lib/task-types typeOf); null = planned or not a repair. Absent = not computed. */
  type?: string | null
}
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000)
export const addDays = (ymd: string, n: number): string => new Date(Date.parse(ymd + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)

/** The work the rules bill: maintenance, plus onboarding cleans whatever their department. */
export const inScope = (t: Pick<EngTask, 'department' | 'name'>): boolean =>
  String(t.department || '').toLowerCase() === 'maintenance' || isOnboardingCleanName(t.name)
export const isBillable = (t: Pick<EngTask, 'verdict' | 'department' | 'name'>): boolean => inScope(t) && (t.verdict === 'bill' || t.verdict === 'likely')
export const isCaptured = (t: Pick<EngTask, 'costEntered' | 'decided'>): boolean => t.costEntered || t.decided

// ── Not a repair (Gus, first send run 12-11) ──
// Guest asks and info calls, status/arrival/delivery notes: nothing to photograph, time or price.
const NOT_A_REPAIR = /\b(has requested|requested|requesting|extra (sheets?|towels?|linens?|pillows?|blankets?|toilet paper)|unable to (locate|find)|can'?t (locate|find)|how (to|do)|where (is|are)|status|arriv(e|es|ing|al|als)|update|deliver(y|ies|ed|ing)?|new items)\b/i
const stripMoved = (n: string) => String(n || '').replace(/^\s*\[Moved to [^\]]+\]\s*/i, '')
export const notARepair = (name: string): boolean => NOT_A_REPAIR.test(stripMoved(name))
/** The close-out gate (photo + time) is for reactive repairs only: no PM (filter work) and no guest asks. */
export const closeOutApplies = (name: string): boolean => !notARepair(name) && !isAcFilterName(stripMoved(name)) && !/\bfilters?\b[^\n]{0,20}\bclean/i.test(stripMoved(name))
/** A cost nudge only for a typed repair (or an onboarding clean), never for status, arrival, delivery or request notes. */
export const costNudgeApplies = (t: Pick<EngTask, 'name' | 'type'>): boolean =>
  isOnboardingCleanName(t.name) || ((t.type === undefined || t.type !== null) && !notARepair(t.name))

/** Company-style names (vendors), never DMed: "Opal Works", "Acme Plumbing LLC". */
const COMPANY = /\b(works|llc|inc|corp|co|company|services?|solutions|group|plumbing|electric(al)?|roofing|pest|hvac|a\/c|glass|locksmith|appliances?|contractors?)\b\.?$|\b(llc|inc|corp)\b/i
export function isVendorName(name: string, vendorLabels: string[] = [], vendorDoers: string[] = []): boolean {
  const n = String(name || '').replace(/\s+/g, ' ').trim()
  if (!n) return false
  const words = n.split(' '); const half = words.length % 2 === 0 ? words.slice(0, words.length / 2).join(' ') : ''
  const base = half && half.toLowerCase() === words.slice(words.length / 2).join(' ').toLowerCase() ? half : n  // "Opal Works Opal Works"
  const low = base.toLowerCase()
  if (COMPANY.test(base)) return true
  return vendorLabels.some(v => String(v || '').trim().toLowerCase() === low) || vendorDoers.some(v => String(v || '').trim().toLowerCase() === low || String(v || '').trim().toLowerCase() === n.toLowerCase())
}

/** Finished in the window, billable, nothing on it, and somebody of ours to ask. */
export function missingCost(t: EngTask, today: string, lookbackDays: number): boolean {
  if (!t.finishedDay || !isBillable(t) || isCaptured(t) || t.vendor || !t.doer) return false
  if (!costNudgeApplies(t)) return false
  const age = daysBetween(t.finishedDay, today)
  return age >= 0 && age <= lookbackDays
}

/** One person → their tasks missing a cost, oldest first. Skipped people are left out. */
export function byPerson(tasks: EngTask[], today: string, cfg: EngineerCfg): Record<string, EngTask[]> {
  const out: Record<string, EngTask[]> = {}
  const skip = new Set(cfg.skip)
  for (const t of tasks) {
    if (!missingCost(t, today, cfg.lookbackDays)) continue
    const who = String(t.doer).replace(/\s+/g, ' ').trim()
    if (skip.has(normName(who))) continue
    ;(out[who] = out[who] || []).push(t)
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => String(a.finishedDay).localeCompare(String(b.finishedDay)) || a.unit.localeCompare(b.unit))
  return out
}

// ── Language ────────────────────────────────────────────────────────────────────────────────────
/**
 * Spanish or English. The hand-set override first, then the team profile's language (lib/training
 * training_people.lang, the Lang field the team pages use). Nobody on record → both, Spanish first:
 * the field crews are Spanish-first, and a wrong guess in one language is worse than a message in two.
 */
export function langFor(name: string, profileLang: Lang | null | undefined, cfg: EngineerCfg): Lang | 'both' {
  const o = cfg.lang[normName(name)]
  if (o) return o
  if (profileLang === 'en' || profileLang === 'es') return profileLang
  return 'both'
}

/** Once a day per person. `log` is person → the last ET day they were sent one. */
export const canSendToday = (log: Record<string, string>, name: string, today: string): boolean => log[normName(name)] !== today

// ── The words ───────────────────────────────────────────────────────────────────────────────────
const first = (name: string) => String(name || '').trim().split(/\s+/)[0] || ''
const dayLabel = (ymd: string, lang: Lang) => {
  const d = new Date(ymd + 'T12:00:00Z')
  return d.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}
/** Slack-safe text: & < > escaped, so a task name can never ping a channel or become a link (Security 2026-12-11). */
export const slackEscape = (x: string): string => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** What every unit label and task name in a crew DM goes through. The runner passes noCodes(cleanText(…)) + slackEscape;
 *  the default (tests, and a caller that forgets) still escapes. */
export type Cleaner = (x: string) => string
const DEFAULT_CLEAN: Cleaner = x => slackEscape(String(x || ''))
function lines(tasks: EngTask[], lang: Lang, clean: Cleaner = DEFAULT_CLEAN): string {
  return tasks.slice(0, 12).map(t => '• *' + clean(t.unit) + '* — ' + clean(t.name.replace(/\s+/g, ' ').slice(0, 90)) + (t.finishedDay ? ' _(' + dayLabel(t.finishedDay, lang) + ')_' : '')).join('\n')
    + (tasks.length > 12 ? '\n' + (lang === 'es' ? `…y ${tasks.length - 12} más` : `…and ${tasks.length - 12} more`) : '')
}
/**
 * The DM. House tone: say what is open, how to close it, stay on their side. Never a scoreboard,
 * never "why isn't this done". Unit names and task titles stay exactly as typed in Breezeway.
 */
export function nudgeText(name: string, tasks: EngTask[], lang: Lang | 'both', clean: Cleaner = DEFAULT_CLEAN): string {
  const n = tasks.length
  const es = [
    `Hola ${clean(first(name))} :wave: — ${n === 1 ? 'esta tarea que completaste no tiene' : `estas ${n} tareas que completaste no tienen`} el costo anotado en Breezeway:`,
    lines(tasks, 'es', clean),
    `Por favor abre la tarea en Breezeway y agrega el costo (mano de obra y materiales, con el recibo si compraste algo). Si no lleva costo, responde aquí y lo cerramos. ¡Gracias! :pray:`,
  ].join('\n')
  const en = [
    `Hi ${clean(first(name))} :wave: — ${n === 1 ? 'this task you completed has' : `these ${n} tasks you completed have`} no cost entered in Breezeway:`,
    lines(tasks, 'en', clean),
    `Please open the task in Breezeway and add the cost (labor and materials, with the receipt if you bought anything). If it has no cost, reply here and we'll close it. Thanks! :pray:`,
  ].join('\n')
  if (lang === 'es') return es
  if (lang === 'en') return en
  return es + '\n\n———\n\n' + en
}

// ── The weekly score ────────────────────────────────────────────────────────────────────────────
/** Monday of the ET week a day falls in. */
export function weekOf(ymd: string): string {
  const d = new Date(ymd + 'T12:00:00Z')
  const dow = (d.getUTCDay() + 6) % 7
  return addDays(ymd, -dow)
}
export type Score = { billable: number; captured: number; missing: number; score: number | null }
export type WeekScore = Score & { week: string }
export type PersonScore = Score & { name: string; vendor: boolean }
const mk = (b: number, c: number): Score => ({ billable: b, captured: c, missing: b - c, score: b ? Math.round((100 * c) / b) : null })

/**
 * Billable capture: of the finished work the rules bill, the share with a cost on it (or a person's
 * decision that it bills nothing). One number per week, Monday to Sunday ET, newest first.
 */
export function weeklyScores(tasks: EngTask[], today: string, weeks = 4): WeekScore[] {
  const out: WeekScore[] = []
  const thisWeek = weekOf(today)
  for (let i = 0; i < weeks; i++) {
    const w = addDays(thisWeek, -7 * i)
    const end = addDays(w, 6)
    let b = 0, c = 0
    for (const t of tasks) {
      if (!t.finishedDay || t.finishedDay < w || t.finishedDay > end || !isBillable(t)) continue
      b++; if (isCaptured(t)) c++
    }
    out.push({ week: w, ...mk(b, c) })
  }
  return out
}
/** The same score per person over the tasks given, most missing first. */
export function personScores(tasks: EngTask[]): PersonScore[] {
  const acc: Record<string, { name: string; vendor: boolean; b: number; c: number }> = {}
  for (const t of tasks) {
    if (!t.finishedDay || !isBillable(t)) continue
    const who = String(t.doer || 'Nobody named').replace(/\s+/g, ' ').trim()
    const k = normName(who) || 'nobody'
    const a = acc[k] = acc[k] || { name: who, vendor: t.vendor, b: 0, c: 0 }
    a.b++; if (isCaptured(t)) a.c++
  }
  return Object.values(acc).map(a => ({ name: a.name, vendor: a.vendor, ...mk(a.b, a.c) }))
    .sort((x, y) => y.missing - x.missing || x.name.localeCompare(y.name))
}

/** The training manager: three or more missed in a week is a refresher to suggest, not a scolding. */
export const REFRESHER_AT = 3
export const needsRefresher = (p: PersonScore): boolean => !p.vendor && p.missing >= REFRESHER_AT

// ── Questions for Jon ───────────────────────────────────────────────────────────────────────────
/** Asked instead of guessed. The fixed ones come from studying the billing records on 2026-12-09. */
export const STANDING_QUESTIONS: string[] = [
  'Guest-reported fixes: only about 45% of finished guest-reported maintenance tasks have a cost. Is a quick fix (a reset, a battery, a remote) billed, or only real repairs and parts?',
  'Vendor jobs: who should hear about a vendor task with no cost, since the vendor is not on our Slack? The office, or the person who booked the vendor?',
  'Who else should be able to approve nudges in week one, besides you?',
]
export function dataQuestions(unknownLang: string[], refreshers: string[]): string[] {
  const q: string[] = []
  if (unknownLang.length) q.push(`Language: ${unknownLang.slice(0, 8).join(', ')}${unknownLang.length > 8 ? ' and others' : ''} ${unknownLang.length === 1 ? 'has' : 'have'} no language on the team profile, so they would get Spanish and English. Which language does each prefer?`)
  if (refreshers.length) q.push(`${refreshers.slice(0, 6).join(', ')} missed ${REFRESHER_AT} or more costs this week. Should I suggest a Breezeway cost-entry refresher for them on the training page?`)
  return q
}

// ── The close-out gate (Jon 2026-12-11, Gus's audit; lib/maintenance-lists closeOut) ─────────────────────────────────
export type CloseOutItem = { unit: string; name: string; missing: string[] }
const MISSING_ES: Record<string, string> = { photo: 'foto', time: 'tiempo', cost: 'costo' }
/** The close-out lines added to a person's draft: a finished repair still missing a photo or logged time. */
export function closeOutText(items: CloseOutItem[], lang: Lang | 'both', clean: Cleaner = DEFAULT_CLEAN): string {
  if (!items.length) return ''
  const row = (i: CloseOutItem, l: Lang) => `• ${clean(i.unit)} — ${clean(i.name)} (${l === 'es' ? 'falta ' + i.missing.map(m => MISSING_ES[m] || m).join(', ') : 'missing ' + i.missing.join(', ')})`
  const es = ['Para cerrar estas reparaciones falta:', ...items.slice(0, 8).map(i => row(i, 'es')), 'Agrega la foto y el tiempo en Breezeway, por favor.'].join('\n')
  const en = ['To close these repairs out, still missing:', ...items.slice(0, 8).map(i => row(i, 'en')), 'Please add the photo and the time in Breezeway.'].join('\n')
  return lang === 'es' ? es : lang === 'en' ? en : es + '\n\n' + en
}
