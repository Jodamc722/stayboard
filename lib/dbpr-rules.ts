// THE DBPR INSPECTION CHECKLIST — the rules, pure, so plain node can test them
// (lib/__tests__/dbpr.test.mjs). Reading, saving and the Breezeway task are lib/dbpr.ts.
//
// Jon, 2026-12-02: "create a DBPR inspection process … to ensure that we stay up-to-date and that we
// can auto assign specific checklist and task to make sure that we complete the inspections. Here is
// the requirements needed and they should be individual tasks." And: "if this is completed or needed,
// we can manage it in Lighthouse. It doesn't need to be Breezeway task so it can be its own individual
// live checklist that we assign one task in Breezeway until all the items are checked."
//
// HOW IT WORKS
//   · A building on the list gets an INSPECTION ROUND: every requirement is its own line, marked
//     Completed, Needed (with what is needed) or Not applicable, each with who and when.
//   · While any line is unchecked or Needed, ONE task is open in Breezeway for the building, assigned
//     to the people picked for it. It is never a second task: an unfinished one is moved to today, and
//     its title says how many lines are left and how many days late the round is.
//   · When every line is Completed (or Not applicable), the round closes, the Breezeway task is
//     completed, and the next round opens by itself after the building's interval.
//
// The requirements are the physical-inspection items of the DBPR lodging checklist (form HR 5024-038),
// as Jon listed them for Eden. They are the default for every building and can be changed per account
// in the saved setting; nothing here is a legal opinion on which items apply to which licence.

export const DBPR_KEY = 'dbpr_inspections'
export const DBPR_FORM_URL = 'https://www2.myfloridalicense.com/hr/forms/documents/5024_038.pdf'
export const TASK_NAME = 'DBPR Inspection Checklist'
/** A round reopens this many days after the last one was completed (twice a year), unless the building says otherwise. */
export const DEFAULT_EVERY_DAYS = 182
/** A round is meant to be finished within this many days of opening; after that the task reads late. */
export const DEFAULT_WITHIN_DAYS = 14

export type DbprItem = { id: string; section: string; text: string; ifApplicable?: boolean }
export type MarkState = 'done' | 'needed' | 'na'
export type Mark = { state: MarkState; by: string; at: string; note?: string }
export type Person = { id: number; name: string }
export type Round = { startedOn: string; dueOn: string; marks: Record<string, Mark>; taskId: string | null; taskDay: string | null; taskNote?: string | null }
export type Finished = { startedOn: string; completedOn: string; by: string; done: number; na: number; taskId: string | null }
export type DbprPlace = {
  id: string; ref: string; label: string; on: boolean
  everyDays: number; withinDays: number; people: Person[]
  round: Round | null; history: Finished[]
}
export type DbprState = { places: DbprPlace[]; items: DbprItem[] | null; seeded: number; lastRun: string | null; lastError: string | null }

const I = (id: string, section: string, text: string, ifApplicable = false): DbprItem => ({ id, section, text, ...(ifApplicable ? { ifApplicable: true } : {}) })
export const DEFAULT_ITEMS: DbprItem[] = [
  I('ps-mop-sink', 'Plumbing & Sanitation', 'Mop sink or curbed cleaning facility with hot and cold running water.'),
  I('ps-backflow', 'Plumbing & Sanitation', 'Backflow preventers or vacuum breakers on all threaded faucets.'),
  I('ps-garbage', 'Plumbing & Sanitation', 'Adequate garbage storage and disposal.'),
  I('ps-ice-machine', 'Plumbing & Sanitation', 'Ice machine with overhead protection and approved water supply.'),
  I('ps-sanitizing', 'Plumbing & Sanitation', 'Proper glassware and utensil sanitizing facilities.'),
  I('ps-laundry', 'Plumbing & Sanitation', 'Clean and sanitary laundry room.'),
  I('fl-alarms', 'Fire & Life Safety', 'Hardwired, interconnected smoke and carbon monoxide alarms.'),
  I('fl-hearing', 'Fire & Life Safety', 'Hearing-impaired smoke detectors: one per 50 rooms, maximum of five.'),
  I('fl-extinguisher', 'Fire & Life Safety', '2A:10B:C fire extinguisher on each level.'),
  I('fl-equipment', 'Fire & Life Safety', 'Fire extinguishing equipment and LP gas appliances properly installed, approved and maintained.'),
  I('fl-flammables', 'Fire & Life Safety', 'Flammable materials safely stored.'),
  I('fl-landline', 'Fire & Life Safety', 'Working landline with 911 access.'),
  I('fl-exits', 'Fire & Life Safety', 'Emergency exits clear and unobstructed.'),
  I('gr-locks', 'Guest Room Security', 'Secondary locks on all exterior guest room doors and connecting doors.'),
  I('pn-trafficking', 'Posters, Signs & Notices', 'Human trafficking awareness poster, minimum 11" × 15", displayed in an area visible to employees.'),
  I('pn-surcharge', 'Posters, Signs & Notices', 'Telephone surcharge notice, minimum 3" × 5", posted by the telephone, if applicable.', true),
  I('pn-evacuation', 'Posters, Signs & Notices', 'Emergency evacuation map posted in each bedroom.'),
  I('pn-sanitization', 'Posters, Signs & Notices', 'DBPR Notice of Exception to Sanitization Requirements, if applicable.', true),
  I('be-exterior', 'Building & Exterior', 'Exterior clean and well-maintained.'),
  I('be-walkways', 'Building & Exterior', 'Walkways free of trip hazards, rubbish and obstructions.'),
  I('be-boiler', 'Building & Exterior', 'Boiler certification, if applicable: water heaters exceeding 400,000 BTU/hr, 210°F or 120 gallons.', true),
  I('be-balcony', 'Building & Exterior', 'Balcony inspection and certification, if three or more stories.', true),
]

const str = (v: any) => (v == null ? '' : String(v)).trim()
const YMD = /^\d{4}-\d{2}-\d{2}$/
const int = (v: any, d: number, lo: number, hi: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : d }
export const addDays = (ymd: string, n: number) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000)
export const slug = (s: string) => str(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)

/** The requirements in force: the saved list when there is one, else the default. */
export function itemsOf(s: Pick<DbprState, 'items'>): DbprItem[] { return s.items && s.items.length ? s.items : DEFAULT_ITEMS }
/** The sections in the order their first item appears. */
export function sectionsOf(items: DbprItem[]): { section: string; items: DbprItem[] }[] {
  const out: { section: string; items: DbprItem[] }[] = []
  for (const it of items) { let s = out.find(x => x.section === it.section); if (!s) { s = { section: it.section, items: [] }; out.push(s) } s.items.push(it) }
  return out
}

function cleanMark(v: any): Mark | null {
  const st = str(v?.state)
  if (st !== 'done' && st !== 'needed' && st !== 'na') return null
  const note = str(v?.note).slice(0, 400)
  return { state: st, by: str(v?.by).slice(0, 120), at: str(v?.at), ...(note ? { note } : {}) }
}
function cleanRound(v: any): Round | null {
  if (!v || typeof v !== 'object' || !YMD.test(str(v.startedOn))) return null
  const marks: Record<string, Mark> = {}
  if (v.marks && typeof v.marks === 'object') for (const k of Object.keys(v.marks)) { const m = cleanMark(v.marks[k]); if (m) marks[k] = m }
  return { startedOn: str(v.startedOn), dueOn: YMD.test(str(v.dueOn)) ? str(v.dueOn) : addDays(str(v.startedOn), DEFAULT_WITHIN_DAYS), marks, taskId: str(v.taskId) || null, taskDay: YMD.test(str(v.taskDay)) ? str(v.taskDay) : null, taskNote: str(v.taskNote) || null }
}
export function cleanPlace(v: any): DbprPlace | null {
  const ref = str(v?.ref), label = str(v?.label) || ref, id = slug(str(v?.id) || ref)
  if (!ref || !id) return null
  const seen = new Set<number>()
  const people: Person[] = (Array.isArray(v?.people) ? v.people : []).map((p: any) => ({ id: Number(p?.id), name: str(p?.name) }))
    .filter((p: Person) => Number.isFinite(p.id) && p.id > 0 && p.name && !seen.has(p.id) && !!seen.add(p.id)).slice(0, 8)
  const history: Finished[] = (Array.isArray(v?.history) ? v.history : []).filter((h: any) => YMD.test(str(h?.completedOn)))
    .map((h: any) => ({ startedOn: str(h.startedOn), completedOn: str(h.completedOn), by: str(h.by), done: int(h.done, 0, 0, 999), na: int(h.na, 0, 0, 999), taskId: str(h.taskId) || null })).slice(-20)
  return { id, ref, label, on: v?.on !== false, everyDays: int(v?.everyDays, DEFAULT_EVERY_DAYS, 7, 1100), withinDays: int(v?.withinDays, DEFAULT_WITHIN_DAYS, 1, 120), people, round: cleanRound(v?.round), history }
}
export function cleanState(v: unknown): DbprState {
  const x = (v && typeof v === 'object' ? v : {}) as any
  const places: DbprPlace[] = []
  for (const p of Array.isArray(x.places) ? x.places : []) { const c = cleanPlace(p); if (c && !places.some(q => q.id === c.id)) places.push(c) }
  const items: DbprItem[] = (Array.isArray(x.items) ? x.items : []).map((i: any) => ({ id: slug(i?.id), section: str(i?.section), text: str(i?.text), ...(i?.ifApplicable ? { ifApplicable: true } : {}) }))
    .filter((i: DbprItem) => i.id && i.section && i.text)
  return { places, items: items.length ? items : null, seeded: int(x.seeded, 0, 0, 99), lastRun: x.lastRun || null, lastError: x.lastError || null }
}

export type Progress = { total: number; done: number; na: number; needed: number; unchecked: number; left: number; complete: boolean }
/** Where a round stands. `left` is what keeps the round open: lines not yet checked plus lines marked Needed. */
export function progress(items: DbprItem[], round: Round | null): Progress {
  let done = 0, na = 0, needed = 0
  for (const it of items) { const m = round?.marks[it.id]; if (m?.state === 'done') done++; else if (m?.state === 'na') na++; else if (m?.state === 'needed') needed++ }
  const total = items.length, unchecked = total - done - na - needed, left = unchecked + needed
  return { total, done, na, needed, unchecked, left, complete: !!round && total > 0 && left === 0 }
}

/** The day the next round opens: the interval after the last completion; a building never done is due now. */
export function nextDue(p: DbprPlace, today: string): string {
  const last = p.history.length ? p.history[p.history.length - 1].completedOn : ''
  return last ? addDays(last, p.everyDays) : today
}
export const openRound = (p: DbprPlace, today: string): Round => ({ startedOn: today, dueOn: addDays(today, p.withinDays), marks: {}, taskId: null, taskDay: null, taskNote: null })

/**
 * Mark one line (or clear it with state null). Needed says what is needed. Not applicable is free on
 * the lines that say "if applicable"; on any other line it needs the reason it does not apply here
 * (a building with no ice machine), so a line is never waved through without a word.
 */
export function markItem(p: DbprPlace, items: DbprItem[], itemId: string, state: MarkState | null, by: string, at: string, note?: string): { ok: boolean; place: DbprPlace; error?: string } {
  const it = items.find(i => i.id === itemId)
  if (!it) return { ok: false, place: p, error: 'That line is not on the checklist.' }
  if (!p.round) return { ok: false, place: p, error: 'No inspection round is open for ' + p.label + '.' }
  if (state === 'na' && !it.ifApplicable && !str(note)) return { ok: false, place: p, error: 'Say why this does not apply at ' + p.label + '.' }
  const marks = { ...p.round.marks }
  if (state == null) delete marks[itemId]
  else { const n = str(note).slice(0, 400); marks[itemId] = { state, by, at, ...(n ? { note: n } : {}) } }
  return { ok: true, place: { ...p, round: { ...p.round, marks } } }
}

/** Close a completed round into the history. The caller completes the Breezeway task. */
export function finishRound(p: DbprPlace, items: DbprItem[], today: string, by: string): DbprPlace {
  if (!p.round) return p
  const pr = progress(items, p.round)
  return { ...p, round: null, history: p.history.concat([{ startedOn: p.round.startedOn, completedOn: today, by, done: pr.done, na: pr.na, taskId: p.round.taskId }]).slice(-20) }
}

/** How many days past its finish-by day an open round is. */
export const lateDays = (round: Round | null, today: string) => (round ? Math.max(0, daysBetween(round.dueOn, today)) : 0)

export function taskTitle(p: DbprPlace, pr: Progress, late: number): string {
  return TASK_NAME + ': ' + p.label + ' · ' + pr.left + ' of ' + pr.total + ' left' + (late > 0 ? ' · ' + late + ' day' + (late === 1 ? '' : 's') + ' late' : '')
}
/** A title is this checklist's when it starts with the task name and the building. */
export const isOurTitle = (name: unknown, p: DbprPlace) => str(name).replace(/^\s*\[Moved to [^\]]+\]\s*/i, '').toLowerCase().indexOf((TASK_NAME + ': ' + p.label).toLowerCase()) === 0

/** What the person holding the Breezeway task reads: where the live checklist is, and what is still open. */
export function taskNote(p: DbprPlace, items: DbprItem[], url: string): string {
  const round = p.round
  const lines: string[] = [
    'The live checklist is in Lighthouse: ' + url,
    'Mark each line there as Completed, or Needed with what is missing. This task closes by itself when every line is checked; do not complete it here.',
  ]
  if (round) lines.push('Finish by ' + round.dueOn + '.')
  const open: string[] = []
  for (const s of sectionsOf(items)) {
    const rows = s.items.filter(it => { const m = round?.marks[it.id]; return !m || m.state === 'needed' })
    if (!rows.length) continue
    open.push(s.section.toUpperCase())
    for (const it of rows) { const m = round?.marks[it.id]; open.push((m?.state === 'needed' ? '• NEEDED: ' : '• ') + it.text + (m?.note ? ' (' + m.note + ')' : '')) }
  }
  if (open.length) lines.push('', 'STILL OPEN', ...open)
  return lines.join('\n').slice(0, 3800)
}

export type Step = { open: boolean; wantTask: boolean; title: string; late: number; why: string }
/**
 * What a run does for one building today. `open` = start a new round now. `wantTask` = a Breezeway
 * task should be open today (the caller files it, or moves the one it has).
 */
export function step(p: DbprPlace, items: DbprItem[], today: string): Step {
  const none = { open: false, wantTask: false, title: '', late: 0 }
  if (!p.on) return { ...none, why: 'switched off' }
  if (!p.round) {
    const due = nextDue(p, today)
    if (due > today) return { ...none, why: 'next round opens ' + due }
    const fresh = { ...p, round: openRound(p, today) }
    return { open: true, wantTask: true, title: taskTitle(fresh, progress(items, fresh.round), 0), late: 0, why: p.history.length ? 'the interval is up' : 'first round' }
  }
  const pr = progress(items, p.round), late = lateDays(p.round, today)
  if (pr.complete) return { ...none, why: 'every line is checked' }
  return { open: false, wantTask: true, title: taskTitle(p, pr, late), late, why: pr.left + ' left' }
}
