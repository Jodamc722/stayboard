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
//   · A building on the list gets an INSPECTION ROUND: ONE checklist, every requirement its own line,
//     marked Completed, Needed (with what is needed) or Not applicable. Whoever marks a line signs it
//     with their initials, and the line carries the date. Photos can be added to any line; they are
//     optional (Jon, 2026-12-02: "have option to upload photos for each of those … when you completed
//     you sign your name on it, just your initials … each task should be dated when it was completed").
//   · A round opens by itself when the building's interval is up, and whenever an inspection is put
//     on the calendar ("this should be triggered anytime an inspection needs to be scheduled"): the
//     inspection date becomes the round's finish-by day.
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
export type Mark = { state: MarkState; by: string; at: string; note?: string; initials?: string }
export type Photo = { url: string; by: string; at: string }
export type Person = { id: number; name: string }
export type Round = {
  startedOn: string; dueOn: string; marks: Record<string, Mark>; taskId: string | null; taskDay: string | null; taskNote?: string | null
  /** Optional photos per line. They belong to the round, so a line can carry them before it is marked. */
  photos?: Record<string, Photo[]>
  /** The day DBPR is coming, when the round was opened for a scheduled inspection. */
  inspectionOn?: string | null
}
export const MAX_PHOTOS = 6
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

/** Initials as signed: two to four letters, capitals. "j.m." and "jm" are both JM. Anything else is ''. */
export function cleanInitials(v: unknown): string {
  const s = str(v).replace(/[^A-Za-z]/g, '').toUpperCase()
  return s.length >= 2 && s.length <= 4 ? s : ''
}
function cleanMark(v: any): Mark | null {
  const st = str(v?.state)
  if (st !== 'done' && st !== 'needed' && st !== 'na') return null
  const note = str(v?.note).slice(0, 400), initials = cleanInitials(v?.initials)
  return { state: st, by: str(v?.by).slice(0, 120), at: str(v?.at), ...(note ? { note } : {}), ...(initials ? { initials } : {}) }
}
const cleanPhoto = (v: any): Photo | null => (/^https:\/\//.test(str(v?.url)) ? { url: str(v.url).slice(0, 600), by: str(v?.by).slice(0, 120), at: str(v?.at) } : null)
function cleanRound(v: any): Round | null {
  if (!v || typeof v !== 'object' || !YMD.test(str(v.startedOn))) return null
  const marks: Record<string, Mark> = {}
  if (v.marks && typeof v.marks === 'object') for (const k of Object.keys(v.marks)) { const m = cleanMark(v.marks[k]); if (m) marks[k] = m }
  const photos: Record<string, Photo[]> = {}
  if (v.photos && typeof v.photos === 'object') for (const k of Object.keys(v.photos)) {
    const list = (Array.isArray(v.photos[k]) ? v.photos[k] : []).map(cleanPhoto).filter(Boolean).slice(0, MAX_PHOTOS) as Photo[]
    if (list.length) photos[k] = list
  }
  return {
    startedOn: str(v.startedOn), dueOn: YMD.test(str(v.dueOn)) ? str(v.dueOn) : addDays(str(v.startedOn), DEFAULT_WITHIN_DAYS), marks,
    taskId: str(v.taskId) || null, taskDay: YMD.test(str(v.taskDay)) ? str(v.taskDay) : null, taskNote: str(v.taskNote) || null,
    photos, inspectionOn: YMD.test(str(v.inspectionOn)) ? str(v.inspectionOn) : null,
  }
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
export const openRound = (p: DbprPlace, today: string): Round => ({ startedOn: today, dueOn: addDays(today, p.withinDays), marks: {}, taskId: null, taskDay: null, taskNote: null, photos: {}, inspectionOn: null })

/**
 * An inspection is on the calendar: the building's round must be finished the day before it (today,
 * when the inspection is today or tomorrow). Opens a round when none is open; an open one keeps its
 * marks and photos and takes the new date. A date in the past is refused.
 */
export function scheduleInspection(p: DbprPlace, today: string, inspectionOn: string): { ok: boolean; place: DbprPlace; error?: string } {
  if (!YMD.test(str(inspectionOn))) return { ok: false, place: p, error: 'Pick the inspection date.' }
  if (inspectionOn < today) return { ok: false, place: p, error: 'That date has passed.' }
  const before = addDays(inspectionOn, -1)
  const round = p.round || openRound(p, today)
  return { ok: true, place: { ...p, on: true, round: { ...round, inspectionOn, dueOn: before < today ? today : before } } }
}

/** Add a photo to a line of the open round (optional; up to MAX_PHOTOS a line), or take one off by its address. */
export function addPhoto(p: DbprPlace, items: DbprItem[], itemId: string, photo: Photo): { ok: boolean; place: DbprPlace; error?: string } {
  if (!p.round) return { ok: false, place: p, error: 'No inspection round is open for ' + p.label + '.' }
  if (!items.some(i => i.id === itemId)) return { ok: false, place: p, error: 'That line is not on the checklist.' }
  const clean = cleanPhoto(photo)
  if (!clean) return { ok: false, place: p, error: 'That photo did not upload.' }
  const have = (p.round.photos || {})[itemId] || []
  if (have.length >= MAX_PHOTOS) return { ok: false, place: p, error: 'That line already has ' + MAX_PHOTOS + ' photos.' }
  return { ok: true, place: { ...p, round: { ...p.round, photos: { ...(p.round.photos || {}), [itemId]: have.concat([clean]) } } } }
}
export function removePhoto(p: DbprPlace, itemId: string, url: string): DbprPlace {
  if (!p.round) return p
  const photos = { ...(p.round.photos || {}) }
  const left = (photos[itemId] || []).filter(x => x.url !== url)
  if (left.length) photos[itemId] = left; else delete photos[itemId]
  return { ...p, round: { ...p.round, photos } }
}

/**
 * Mark one line (or clear it with state null). Needed says what is needed. Not applicable is free on
 * the lines that say "if applicable"; on any other line it needs the reason it does not apply here
 * (a building with no ice machine), so a line is never waved through without a word. Every mark is
 * SIGNED: the initials of the person marking it are required, and the mark keeps the moment.
 */
export function markItem(p: DbprPlace, items: DbprItem[], itemId: string, state: MarkState | null, by: string, at: string, note?: string, initials?: string): { ok: boolean; place: DbprPlace; error?: string } {
  const it = items.find(i => i.id === itemId)
  if (!it) return { ok: false, place: p, error: 'That line is not on the checklist.' }
  if (!p.round) return { ok: false, place: p, error: 'No inspection round is open for ' + p.label + '.' }
  if (state === 'na' && !it.ifApplicable && !str(note)) return { ok: false, place: p, error: 'Say why this does not apply at ' + p.label + '.' }
  const sign = cleanInitials(initials)
  if (state != null && !sign) return { ok: false, place: p, error: 'Sign with your initials (two to four letters).' }
  const marks = { ...p.round.marks }
  if (state == null) delete marks[itemId]
  else { const n = str(note).slice(0, 400); marks[itemId] = { state, by, at, ...(n ? { note: n } : {}), initials: sign } }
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

/**
 * What the Breezeway task says: the link to that building's live checklist in Lighthouse, and nothing
 * else (Jon, 2026-12-02: "the Breezeway task should just have a link to the Lighthouse checklist for
 * that property"). What is left and how late is in the task's title; the lines themselves are only in
 * Lighthouse, so there is one place to read them and one place to mark them.
 */
export function taskNote(p: DbprPlace, url: string): string {
  return p.label + ' DBPR checklist in Lighthouse: ' + url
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
