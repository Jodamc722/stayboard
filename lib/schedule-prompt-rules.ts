// ASK THE SCHEDULER — the deterministic half (pure, tested: lib/__tests__/schedule-prompt.test.mjs).
//
// Jon, 2026-12-16: "a prompt feature in the scheduler: e.g. 'please assign an inspection for every unit at
// 17 West and assign it to a person'. It thinks and works, then asks: 'Would you like to assign 17 West 403,
// 407, 408, 409 to Guillermo?' and you say yes."
//
// The model only READS the sentence (lib/schedule-prompt → an Intent). Everything after that is here and
// is plain code: which units, which day for each (lib/occupancy-rules' chooseDate over the calendar's own
// stays and blocks), who, what the task is called, and which units are skipped and why. Nothing here
// writes; the proposal waits for a person to press Yes.
import { matchRoster, type RosterPerson } from './roster-match'
import { chooseDate, isInspectionTask, plusDay, shortDay, type PickBlock, type PickStay, type DayInfo } from './occupancy-rules'
import { taskTabOf, withLabel, TAB_NOUN, type PlanTab, type TabTemplate } from './task-tabs-rules'

// ── TASK TYPES: the team's own task names (the same ones the Add task sheet offers) ──────────────
export type TaskTypeKey = 'inspection' | 'audit' | 'scoring' | 'pest' | 'pm' | 'refresh' | 'batteries' | 'maintenance' | 'clean'
export const TASK_TYPES: { key: TaskTypeKey; words: RegExp; title: string; department: 'inspection' | 'maintenance' | 'housekeeping'; priority: string; noun: string }[] = [
  { key: 'scoring', words: /\bscor(e|ing)\b/i, title: 'Audit Scoring HK', department: 'inspection', priority: 'normal', noun: 'scoring audit' },
  { key: 'audit', words: /\b(hk\s+)?audit\b/i, title: 'Audit HK Checklist', department: 'inspection', priority: 'normal', noun: 'HK audit' },
  { key: 'pest', words: /\bpest\b|\bexterminat/i, title: 'Preventative Pest Control (In-House)', department: 'maintenance', priority: 'normal', noun: 'pest control' },
  { key: 'pm', words: /\bpreventa?tive\b|\bpm\b|\bfilters?\b/i, title: 'Preventative Maintenance Task', department: 'maintenance', priority: 'normal', noun: 'preventative maintenance' },
  { key: 'batteries', words: /\bbatter(y|ies)\b/i, title: 'Replace batteries — door lock, smoke alarm, remotes (after checkout)', department: 'housekeeping', priority: 'normal', noun: 'battery change' },
  { key: 'refresh', words: /\brefresh\b|\blinen\b|\btowels?\b/i, title: 'Refresh / Exchange linen / towels / amenities', department: 'housekeeping', priority: 'normal', noun: 'refresh' },
  { key: 'inspection', words: /\binspect(ion|ions)?\b|\bunit\s*checks?\b|\bwalk\s*through\b/i, title: 'Unit Check', department: 'inspection', priority: 'high', noun: 'inspection' },
  { key: 'maintenance', words: /\bmaint(enance)?\b|\brepair\b|\bfix\b/i, title: 'Preventative Maintenance Task', department: 'maintenance', priority: 'normal', noun: 'maintenance task' },
  // A departure clean is the checkout's (the board's Add clean); "clean" here is a housekeeping job the person names.
  { key: 'clean', words: /\bclean(ing|s)?\b|\bhousekeep/i, title: 'Strip & Walkthrough: Linens, Trash, & Report', department: 'housekeeping', priority: 'normal', noun: 'clean' },
]
export const taskTypeOf = (k: any) => TASK_TYPES.find(t => t.key === k) || null

export type When = { kind: 'next' | 'date' | 'this_week' | 'next_week' | 'range'; date?: string; from?: string; to?: string }
export type Intent = { taskType: TaskTypeKey | null; title: string | null; building: string | null; units: string[]; assignee: string | null; when: When
  /** A label to put after the template's name ("Unit Check / long stay arrival"). */
  label?: string | null }

const isYmd = (v: any) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const str = (v: any) => (typeof v === 'string' ? v : v == null ? '' : String(v)).trim()

// ── THE MODEL'S JOB: read the sentence, nothing else ────────────────────────────────────────────
export function intentPrompt(today: string, buildings: string[]): string {
  return [
    'You read one scheduling request from a vacation-rental operations team and return ONLY a JSON object, no prose.',
    `Today is ${today} (America/New_York). Weeks run Sunday to Saturday.`,
    'Shape: {"label": the label or name suffix the person asked for ("label it X", "call them X") or null, "taskType": one of ' + TASK_TYPES.map(t => '"' + t.key + '"').join(', ') + ' or null, "title": a specific task title only if the person named one else null, "building": the building or property group named (as written) or null, "units": [unit numbers named, e.g. "403"], "assignee": the person named or null, "when": {"kind": "next"|"date"|"this_week"|"next_week"|"range", "date": "YYYY-MM-DD"?, "from": "YYYY-MM-DD"?, "to": "YYYY-MM-DD"?}}',
    '"next" means the next suitable day (no date given). "every unit at X" means building X with units [].',
    'Known buildings: ' + buildings.slice(0, 80).join(', '),
    'Never invent a person, a unit or a date the request does not contain.',
  ].join('\n')
}

/** The model's JSON, checked field by field. Null when it is not usable at all. */
export function normalizeIntent(raw: any, today: string): Intent | null {
  if (!raw || typeof raw !== 'object') return null
  const tt = taskTypeOf(str(raw.taskType).toLowerCase())
  const w = raw.when && typeof raw.when === 'object' ? raw.when : {}
  const kind = ['next', 'date', 'this_week', 'next_week', 'range'].indexOf(str(w.kind)) >= 0 ? str(w.kind) as When['kind'] : 'next'
  let when: When = { kind }
  if (kind === 'date') when = isYmd(w.date) ? { kind, date: w.date } : { kind: 'next' }
  if (kind === 'range') when = isYmd(w.from) && isYmd(w.to) && w.from <= w.to ? { kind, from: w.from, to: w.to } : { kind: 'next' }
  if (when.kind === 'date' && when.date! < today) when = { kind: 'next' }
  const units = Array.isArray(raw.units) ? raw.units.map((u: any) => str(u)).filter((u: string) => /^[a-z0-9-]{1,8}$/i.test(u)) : []
  const intent: Intent = {
    taskType: tt ? tt.key : null,
    title: str(raw.title) ? str(raw.title).slice(0, 120) : null,
    building: str(raw.building) ? str(raw.building).slice(0, 60) : null,
    units, assignee: str(raw.assignee) ? str(raw.assignee).slice(0, 60) : null, when,
    label: str(raw.label) ? str(raw.label).slice(0, 60) : null,
  }
  if (!intent.taskType && !intent.title && !intent.building && !intent.units.length) return null
  return intent
}

// ── THE FALLBACK: when the model is unavailable, plain words ────────────────────────────────────
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 }
const STOP = /^(next|this|the|a|an|every|all|each|on|at|in|for|by|tomorrow|today|week|monday|tuesday|wednesday|thursday|friday|saturday|sunday|unit|units|someone|somebody|a\s+person|person|them|it|him|her|please)$/i

export function keywordParse(prompt: string, today: string): Intent {
  const p = ' ' + String(prompt || '').replace(/\s+/g, ' ').trim() + ' '
  // The task type is read from the sentence WITHOUT its label ("labelled check ac filter" is not a PM task).
  const noLabel = p.replace(/\b(?:label(?:l?ed)?|call(?:ed)?|named?)\s+(?:it|them|each)?\s*["“']?[^"”',.;]+?["”']?(?=\s+(?:and|to|for|assign|next|this|on|at|by|tomorrow|today)\b|[,.;]|\s*$)/i, ' ')
  const tt = TASK_TYPES.find(t => t.words.test(noLabel))
  // When
  let when: When = { kind: 'next' }
  const iso = p.match(/\b(\d{4}-\d{2}-\d{2})\b/)
  const md = p.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/i)
  if (/\bnext\s+week\b/i.test(p)) when = { kind: 'next_week' }
  else if (/\bthis\s+week\b/i.test(p)) when = { kind: 'this_week' }
  else if (/\btomorrow\b/i.test(p)) when = { kind: 'date', date: plusDay(today, 1) }
  else if (/\btoday\b/i.test(p)) when = { kind: 'date', date: today }
  else if (iso) when = { kind: 'date', date: iso[1] }
  else if (md) {
    const m = MONTHS[md[1].toLowerCase().slice(0, 3)]
    let y = Number(today.slice(0, 4))
    const cand = (yy: number) => yy + '-' + String(m).padStart(2, '0') + '-' + String(Number(md[2])).padStart(2, '0')
    if (cand(y) < today) y += 1
    when = { kind: 'date', date: cand(y) }
  }
  if (when.kind === 'date' && when.date! < today) when = { kind: 'next' }
  // Who: the name after "to" / "for" (a capitalised word or two), never a stop word
  let assignee: string | null = null
  const re = /\b(?:to|for)\s+([A-Za-z][A-Za-z'.-]+)(?:\s+([A-Za-z][A-Za-z'.-]+))?/g
  let mm: RegExpExecArray | null
  while ((mm = re.exec(p))) {
    if (STOP.test(mm[1]) || TASK_TYPES.some(t => t.words.test(' ' + mm![1] + ' '))) continue
    if (!/^[A-Z]/.test(mm[1])) continue
    assignee = mm[1] + (mm[2] && !STOP.test(mm[2]) && /^[A-Z]/.test(mm[2]) ? ' ' + mm[2] : '')
    break
  }
  // Where: after "at" / "in"
  let building: string | null = null
  const bm = p.match(/\b(?:at|in)\s+(?:the\s+)?([A-Za-z0-9][A-Za-z0-9 '&-]*?)(?=\s+(?:to|for|on|next|this|by|tomorrow|today|and|label|labelled|labeled|called|named|assign|checking|unit|units|building|during|before|after)\b|[,.?!;]|\s*$)/i)
  if (bm && !/^\d{3,4}$/.test(bm[1].trim())) building = bm[1].trim()
  // "every 17 West unit", then "for 17 West" when nothing said "at"/"in".
  const END = '(?=\\s+(?:to|for|on|next|this|by|tomorrow|today|and|label|labelled|labeled|assign|checking|unit|units|building|during|before|after)\\b|[,.?!;]|\\s*$)'
  if (!building) { const em = p.match(new RegExp('\\bevery\\s+(?:the\\s+)?([A-Za-z0-9][A-Za-z0-9 \'&-]*?)\\s+units?\\b', 'i')); if (em && !/^(single|one|each)$/i.test(em[1].trim())) building = em[1].trim() }
  if (!building) { const fm = p.match(new RegExp('\\bfor\\s+(?:all\\s+(?:of\\s+)?|the\\s+)?(\\d+\\s*[A-Za-z][A-Za-z0-9 \'&-]*?|[A-Z][A-Za-z0-9 \'&-]*?)' + END)); if (fm && !STOP.test(fm[1].trim()) && !/^\d{3,4}$/.test(fm[1].trim())) building = fm[1].trim() }
  // Units: 3–4 digit numbers that are not part of a date
  const units: string[] = []
  const noDates = p.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b/gi, ' ')
  const um = noDates.match(/\b\d{3,4}[a-z]?\b/gi) || []
  for (const u of um) if (units.indexOf(u) < 0) units.push(u)
  if (building) building = building.replace(/(\s+\d{3,4}[a-z]?)+$/i, '').trim() || null
  // Label: "label (it|them) X", "labelled X", "call them X" — up to the next clause.
  const lm = p.match(/\b(?:label(?:l?ed)?|call(?:ed)?|name(?:d)?)\s+(?:it|them|each)?\s*["“']?([^"”',.;]+?)["”']?(?=\s+(?:and|to|for|assign|next|this|on|at|by|tomorrow|today)\b|[,.;]|\s*$)/i)
  const label = lm && lm[1].trim() && !/^(to|for|it|them)$/i.test(lm[1].trim()) ? lm[1].trim().slice(0, 60) : null
  // A building named right after a label ("label X at 17 West") is still the building.
  return { taskType: tt ? tt.key : null, title: null, building, units, assignee, when, label }
}

/**
 * THE FALLBACK, AS A RULE: the model's answer when it is usable, the keyword reader when it is not (no key,
 * budget spent, an error, or JSON that says nothing). `modelRaw` is null when the model was not reached.
 */
export function pickIntent(modelRaw: any, prompt: string, today: string): { intent: Intent; reader: 'model' | 'keywords' } {
  const m = modelRaw == null ? null : normalizeIntent(modelRaw, today)
  return m ? { intent: m, reader: 'model' } : { intent: keywordParse(prompt, today), reader: 'keywords' }
}

// ── WHEN → the days to look at ───────────────────────────────────────────────────────────────────
export function windowFor(when: When, today: string): string[] {
  const span = (a: string, b: string) => { const out: string[] = []; let d = a; while (d <= b && out.length < 62) { out.push(d); d = plusDay(d, 1) } return out }
  const dow = new Date(today + 'T12:00:00Z').getUTCDay()
  switch (when.kind) {
    case 'date': return [when.date!]
    case 'this_week': return span(today, plusDay(today, 6 - dow))
    case 'next_week': { const sun = plusDay(today, 7 - dow); return span(sun, plusDay(sun, 6)) }
    case 'range': return span(when.from! < today ? today : when.from!, when.to!)
    default: return span(today, plusDay(today, 13))
  }
}
export function windowLabel(when: When, w: string[]): string {
  if (!w.length) return ''
  if (when.kind === 'date') return 'on ' + shortDay(w[0])
  const r = shortDay(w[0]) + '–' + shortDay(w[w.length - 1])
  return when.kind === 'next_week' ? 'next week (' + r + ')' : when.kind === 'this_week' ? 'this week (' + r + ')' : r
}

// ── WHERE → the units ────────────────────────────────────────────────────────────────────────────
export type PlanUnit = { listingId: string; unit: string; building: string }
export const squash = (s: any) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
/** "17WEST - 403 - 3BR" → "403": the unit number the team says out loud. */
export function unitNo(nickname: string): string {
  const parts = String(nickname || '').split(/\s+-\s+/).map(x => x.trim()).filter(Boolean)
  return parts.length >= 2 ? parts[1] : String(nickname || '').trim()
}
export function resolveUnits(units: readonly PlanUnit[], building: string | null, nums: readonly string[]): { matched: PlanUnit[]; unknown: string[]; error: string | null } {
  let pool = units.slice()
  if (building) {
    const q = squash(building)
    pool = pool.filter(u => {
      const b = squash(u.building), n = squash(u.unit.split(/\s+-\s+/)[0])
      return (b && (b === q || b.startsWith(q) || q.startsWith(b))) || (n && (n === q || n.startsWith(q)))
    })
    if (!pool.length) return { matched: [], unknown: [], error: 'No live unit is in a building called "' + building + '".' }
  }
  if (nums.length) {
    const matched: PlanUnit[] = [], unknown: string[] = []
    for (const n of nums) {
      const hit = pool.filter(u => squash(unitNo(u.unit)) === squash(n))
      if (hit.length === 1) matched.push(hit[0])
      else if (hit.length > 1) unknown.push(n + ' (in ' + hit.length + ' buildings — say which)')
      else unknown.push(n)
    }
    return { matched, unknown, error: matched.length ? null : 'None of the units named were found' + (building ? ' at ' + building : '') + '.' }
  }
  if (!building) return { matched: [], unknown: [], error: 'Say which building or units (e.g. "every unit at 17 West").' }
  return { matched: pool.sort((a, b) => a.unit.localeCompare(b.unit, 'en', { numeric: true })), unknown: [], error: null }
}

// ── DEDUPE: an open task of the same kind already in the window ────────────────────────────────
export type OpenTask = { id: string; name: string | null; status: string | null; scheduled_date: string | null; reference_property_id: string | null; type_department: string | null; finished_at?: string | null }
const DONE = /complet|finish|close|approv|cancel|delet|void/i
export function findOpenDupe(tasks: readonly OpenTask[], listingId: string, department: string, window: readonly string[], tab?: PlanTab | null): OpenTask | null {
  if (!window.length) return null
  const a = window[0], b = window[window.length - 1]
  // On a task tab, "the same kind" is the tab (a strip is not deduped against a departure clean, both housekeeping).
  return tasks.find(t => String(t.reference_property_id || '') === listingId
    && (tab ? taskTabOf(t.name, t.type_department) === tab : String(t.type_department || '').toLowerCase() === department)
    && !t.finished_at && !DONE.test(String(t.status || ''))
    && !!t.scheduled_date && String(t.scheduled_date).slice(0, 10) >= a && String(t.scheduled_date).slice(0, 10) <= b) || null
}

// ── THE PROPOSAL ─────────────────────────────────────────────────────────────────────────────────
export type ProposalRow = {
  listingId: string; unit: string; unitNo: string
  date: string | null; why: string; warn: string | null; fit: DayInfo['fit'] | null
  skip: string | null
  /** DAY MODE: someone is staying in the unit that day. Not refused — flagged, and the push asks "are you sure?";
   *  the Breezeway task then carries the PTE flag (Jon, 2026-12-17). */
  guest?: string | null
}

// ── DAY MODE (Jon, 2026-12-17: the Ops board's prompt "is always for the day. It doesn't schedule it for the week").
// Every unit gets the board's day. Nothing is skipped for being occupied: a guest (or owner) staying through the day
// is flagged "Guest in unit", and the team must confirm PTE (permission to enter) with customer service.
export function dayRow(day: string, stays: readonly PickStay[], blocks: readonly PickBlock[]): { why: string; guest: string | null } {
  const inHouse = stays.find(s => s.ci <= day && s.co > day && s.ci !== day)
  const out = stays.find(s => s.co === day)
  const arr = stays.find(s => s.ci === day)
  if (inHouse) return { why: (inHouse.owner ? 'owner' : 'guest') + ' staying until ' + shortDay(inHouse.co), guest: (inHouse.owner ? 'Owner in unit' : 'Guest in unit') + (inHouse.guest ? ' (' + inHouse.guest + ')' : '') + ' until ' + shortDay(inHouse.co) }
  if (out && arr) return { why: 'same-day turn: checkout' + (out.coTime ? ' ' + out.coTime : '') + ', arrival' + (arr.ciTime ? ' ' + arr.ciTime : ''), guest: null }
  if (out) return { why: 'checkout today' + (out.coTime ? ' ' + out.coTime : ''), guest: null }
  if (arr) return { why: 'arrival today' + (arr.ciTime ? ' ' + arr.ciTime : '') + ' — do it before', guest: null }
  const b = blocks.find(x => x.from <= day && x.to >= day)
  if (b) return { why: 'blocked' + (b.label ? ': ' + b.label : ''), guest: null }
  return { why: 'vacant', guest: null }
}
export type Proposal = {
  ok: true
  question: string
  taskType: TaskTypeKey | null; title: string; department: string; priority: string; noun: string
  /** The Breezeway template the tab creates from (its checklist travels with the task), or null. */
  templateId: number | null; tab: PlanTab | null
  assignee: { id: number; name: string } | null; assigneeNote: string | null
  window: { from: string; to: string; label: string }
  rows: ProposalRow[]
  notes: string[]
}

export function buildProposal(input: {
  intent: Intent; today: string; units: readonly PlanUnit[]
  stays: readonly (PickStay & { listingId: string })[]; blocks: readonly (PickBlock & { listingId: string })[]
  openTasks: readonly OpenTask[]; roster: readonly RosterPerson[]; notes?: string[]
  /** A task tab: its template decides the task (the "format we want"); the prompt only adds a label. */
  tab?: PlanTab | null; template?: TabTemplate | null
  /** DAY MODE: every task on this day, occupied units flagged instead of skipped. */
  day?: string | null
}): Proposal | { ok: false; error: string; notes: string[] } {
  const { intent, today } = input
  const notes = (input.notes || []).slice()
  const tab = input.tab || null
  const tpl = input.template || null
  const tt = taskTypeOf(intent.taskType)
  if (!tpl && !tt && !intent.title) return { ok: false, error: 'Say what kind of task (inspection, audit, pest control, preventative maintenance, refresh…).', notes }
  const title = tpl ? withLabel(tpl.title, intent.label) : withLabel(intent.title || tt!.title, intent.label)
  const department = tpl ? tpl.department : tt ? tt.department : 'maintenance'
  const priority = tpl ? tpl.priority : tt ? tt.priority : 'normal'
  const noun = tab && tab !== 'other' ? TAB_NOUN[tab] : tt ? tt.noun : 'task'
  const strips = tab === 'strips'
  const res = resolveUnits(input.units, intent.building, intent.units)
  if (res.error) return { ok: false, error: res.error, notes }
  if (res.unknown.length) notes.push('Not found: ' + res.unknown.join(', ') + '.')
  const day = input.day && isYmd(input.day) ? input.day : null
  const window = day ? [day] : windowFor(intent.when, today)
  let assignee: Proposal['assignee'] = null, assigneeNote: string | null = null
  if (intent.assignee) {
    const m = matchRoster(input.roster as RosterPerson[], intent.assignee)
    if (m.ok) assignee = { id: m.id, name: m.person.name }
    else assigneeNote = m.reason.replace(' — assign from the board.', '') + ' Pick a person below.'
  } else assigneeNote = 'Nobody was named — pick a person below, or the tasks go out unassigned.'
  const rows: ProposalRow[] = res.matched.map(u => {
    const base = { listingId: u.listingId, unit: u.unit, unitNo: unitNo(u.unit) }
    const dupe = findOpenDupe(input.openTasks, u.listingId, department, window, tab)
    if (dupe) return { ...base, date: null, why: '', warn: null, fit: null, skip: 'already has an open ' + (tab && tab !== 'other' ? noun : department) + ' task: "' + (dupe.name || 'task') + '" on ' + shortDay(String(dupe.scheduled_date).slice(0, 10)) + ' (#' + dupe.id + ')' }
    const ss = input.stays.filter(s => s.listingId === u.listingId)
    const bs = input.blocks.filter(b => b.listingId === u.listingId)
    if (day) { const d = dayRow(day, ss, bs); return { ...base, date: day, why: d.why, warn: null, fit: null, skip: null, guest: d.guest } }
    const c = chooseDate(ss, bs, window, today, { inspection: isInspectionTask(title, department), checkoutOnly: strips })
    if (c.date === null) return { ...base, date: null, why: '', warn: null, fit: null, skip: c.reason }
    return { ...base, date: c.date, why: c.info.why, warn: c.info.warn, fit: c.info.fit, skip: null }
  })
  const p: Proposal = {
    ok: true, question: '', taskType: tt ? tt.key : null, title, department, priority, noun, templateId: tpl ? tpl.templateId : null, tab, assignee, assigneeNote,
    window: { from: window[0], to: window[window.length - 1], label: day ? 'on ' + shortDay(day) : windowLabel(intent.when, window) }, rows, notes,
  }
  p.question = questionFor(p, intent.building)
  return p
}

const plural = (noun: string, n: number) => (n === 1 ? noun : /h$|s$/.test(noun) ? noun + 'es' : noun + 's')
/** "Assign inspections for 17 West 403, 407, 408, 409 to Guillermo?" */
export function questionFor(p: Pick<Proposal, 'rows' | 'noun' | 'assignee'>, building: string | null): string {
  const live = p.rows.filter(r => !r.skip && r.date)
  if (!live.length) return 'Nothing to assign — every unit was skipped (reasons below).'
  const place = building ? building.replace(/\b([a-z])/g, c => c.toUpperCase()) + ' ' : ''
  const who = p.assignee ? ' to ' + p.assignee.name.split(/\s+/)[0] : ''
  return 'Assign ' + plural(p.noun, live.length) + ' for ' + place + live.map(r => r.unitNo).join(', ') + who + '?'
}
