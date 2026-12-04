// THE OPEN ITEMS OF A PLACE (Jon, 2026-12-04, on the Eden letter: "I don't understand the issues at
// all. Can we make it clean and easy to understand. Also let's add all the issues on a live link,
// where it shows all tasks from reports"). Pure, so plain node can test it
// (lib/__tests__/walk-issues.test.mjs).
//
// A checklist line is written for the person walking ("Wood-slat accent wall and under-stair
// storage: no rot, loose boards or pests?"). An owner cannot read a NO on that line. So every line
// a walk flags is turned into an ITEM in plain words: a short title, one or two sentences on what
// was seen and where, its photos. Items are kept in one list per program:
//
//   - a walk adds the new ones and marks the ones it saw again;
//   - an item can be tied to a Breezeway task, and then its status is the task's, live;
//   - a person can add an item (something raised in an earlier report), reword one, add a status
//     line, mark it done or hide it.
//
// The weekly letter and the live page (/walks/open/<code>) are both written from this list, so they
// always agree, and the page keeps moving between letters.

export const ISSUES_KEY = (programId: string) => 'walk_issues:' + programId
export const ISSUE_CODES_KEY = 'walk_issue_codes'      // { [code]: programId }

export type Issue = {
  id: string
  title: string            // "Rust on the rooftop A/C units"
  detail: string           // what was seen and where, one or two sentences
  photos: string[]
  taskId: string           // Breezeway task, '' when none
  source: 'walk' | 'manual'
  reportCode: string       // the walk it was first seen on, '' when a person added it
  raisedOn: string         // YYYY-MM-DD
  lastSeenOn: string       // the last walk that flagged it again
  /** What a person set. A task that is finished makes an open item done on its own. */
  state: 'open' | 'done' | 'hidden'
  doneOn: string
  /** A line for the owners on where it stands: "Replacement arrives December 10 to 14". */
  note: string
  /** The writer could not tell what the problem is from the note and photos: a person should say. */
  unsure?: boolean
  updatedAt?: string
}
export type IssueList = { code: string; programId: string; items: Issue[]; updatedAt: string | null }

const str = (v: unknown) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim()
const DATE = /^\d{4}-\d{2}-\d{2}$/
const day = (v: unknown) => (DATE.test(str(v).slice(0, 10)) ? str(v).slice(0, 10) : '')
const urls = (v: unknown) => (Array.isArray(v) ? v : []).map(x => str(x)).filter(u => /^https:\/\//.test(u)).slice(0, 6)
/** A sentence case title with no trailing stop: "rust on the a/c bases." → "Rust on the a/c bases". */
export const tidyTitle = (v: unknown) => { const t = str(v).replace(/[.\s]+$/, '').slice(0, 110); return t ? t[0].toUpperCase() + t.slice(1) : '' }
/** Team handles and task-speak have no place in a line an owner reads. */
export const tidyText = (v: unknown) => str(v).replace(/@([a-z][\w.-]*)/gi, (_m, n) => n[0].toUpperCase() + n.slice(1)).slice(0, 400)

export function cleanIssue(raw: any): Issue | null {
  if (!raw || typeof raw !== 'object') return null
  const title = tidyTitle(raw.title)
  const id = str(raw.id).replace(/[^a-z0-9]/gi, '').slice(0, 24)
  if (!title || !id) return null
  const state = raw.state === 'done' || raw.state === 'hidden' ? raw.state : 'open'
  return {
    id, title, detail: tidyText(raw.detail), photos: urls(raw.photos), taskId: str(raw.taskId).replace(/\D+/g, '').slice(0, 15),
    source: raw.source === 'walk' ? 'walk' : 'manual', reportCode: str(raw.reportCode).slice(0, 40),
    raisedOn: day(raw.raisedOn), lastSeenOn: day(raw.lastSeenOn) || day(raw.raisedOn), state, doneOn: state === 'done' ? day(raw.doneOn) : '',
    note: tidyText(raw.note).slice(0, 200), ...(raw.unsure === true ? { unsure: true } : {}), ...(str(raw.updatedAt) ? { updatedAt: str(raw.updatedAt) } : {}),
  }
}
export function cleanList(raw: any, programId: string): IssueList {
  const items: Issue[] = []
  const seen = new Set<string>()
  for (const x of Array.isArray(raw?.items) ? raw.items : []) { const i = cleanIssue(x); if (i && !seen.has(i.id)) { seen.add(i.id); items.push(i) } }
  return { code: /^[0-9a-f]{12,32}$/i.test(str(raw?.code)) ? str(raw.code).toLowerCase() : '', programId, items: items.slice(0, 400), updatedAt: str(raw?.updatedAt) || null }
}

// ── where an item stands ─────────────────────────────────────────────────────────────────────────
export type TaskLite = { id: string; status: string; scheduledDate: string | null; finishedAt: string | null }
export type Standing = { kind: 'open' | 'scheduled' | 'progress' | 'done'; label: string; doneOn: string }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const shortDay = (ymd: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(ymd)); return m ? MONTHS[Number(m[2]) - 1] + ' ' + Number(m[3]) : '' }
const DONE = /^(finished|closed|completed|complete|done|approved)$/i
const GONE = /^(deleted|cancelled|canceled)$/i
/** The day in New York an ISO time falls on. */
export const etDay = (iso: string | null | undefined): string => {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return day(iso)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}
/**
 * Where an item stands, for the page and the letter. What a person set wins when it says done; a
 * finished task makes it done; a started task is "in progress"; a task with a day ahead of today is
 * "scheduled"; anything else is open. A deleted task says nothing, so the item is simply open.
 */
export function standing(i: Pick<Issue, 'state' | 'doneOn' | 'taskId'>, task: TaskLite | null | undefined, today: string): Standing {
  if (i.state === 'done') return { kind: 'done', label: 'Done' + (i.doneOn ? ' ' + shortDay(i.doneOn) : ''), doneOn: i.doneOn }
  if (task && !GONE.test(str(task.status))) {
    if (DONE.test(str(task.status)) || task.finishedAt) { const d = etDay(task.finishedAt) || ''; return { kind: 'done', label: 'Done' + (d ? ' ' + shortDay(d) : ''), doneOn: d } }
    if (/progress|started/i.test(str(task.status))) return { kind: 'progress', label: 'In progress', doneOn: '' }
    const s = day(task.scheduledDate)
    if (s && s > today) return { kind: 'scheduled', label: 'Scheduled ' + shortDay(s), doneOn: '' }
  }
  return { kind: 'open', label: 'Open', doneOn: '' }
}

export type ListedIssue = Issue & { standing: Standing }
export type ListView = { open: ListedIssue[]; done: ListedIssue[] }
/** The list as a reader sees it: what is open, oldest first; what was done in the last `keepDays`, newest first. Hidden items are in neither. */
export function listView(list: IssueList, tasks: TaskLite[], today: string, keepDays = 60): ListView {
  const by = new Map(tasks.map(t => [str(t.id), t]))
  const all = list.items.filter(i => i.state !== 'hidden').map(i => ({ ...i, standing: standing(i, i.taskId ? by.get(i.taskId) : null, today) }))
  const floor = new Date(Date.parse(today + 'T12:00:00Z') - keepDays * 86400000).toISOString().slice(0, 10)
  return {
    open: all.filter(i => i.standing.kind !== 'done').sort((a, b) => (a.raisedOn || '9') < (b.raisedOn || '9') ? -1 : (a.raisedOn || '9') > (b.raisedOn || '9') ? 1 : 0),
    done: all.filter(i => i.standing.kind === 'done' && (!i.standing.doneOn || i.standing.doneOn >= floor)).sort((a, b) => (a.standing.doneOn < b.standing.doneOn ? 1 : a.standing.doneOn > b.standing.doneOn ? -1 : 0)),
  }
}

// ── the lines a walk flags, and what the writer makes of them ────────────────────────────────────
export type WalkLine = { section: string; action: string; note: string; photos: string[]; state: 'pass' | 'issue' | 'open' }
export type Flagged = { n: number; section: string; action: string; answer: 'NO' | 'YES'; note: string; photos: string[]; closeOut: boolean }
const closeOut = (section: unknown) => /close.?out/i.test(str(section))
const sectionNo = (s: unknown) => { const m = /^\s*(\d+)/.exec(str(s)); return m ? Number(m[1]) : 9999 }

/**
 * The lines worth a sentence: answered NO on the building, answered YES with a note, and the
 * walker's close-out notes. A close-out line answered NO with no note is the walker on the walk
 * itself ("unresolved items carried forward"), and says nothing to an owner. Route order.
 */
export function flaggedLines(items: WalkLine[]): Flagged[] {
  const sorted = (Array.isArray(items) ? items : []).map((x, i) => ({ x, i })).sort((a, b) => sectionNo(a.x.section) - sectionNo(b.x.section) || a.i - b.i).map(o => o.x)
  const out: Flagged[] = []
  for (const x of sorted) {
    const co = closeOut(x.section), note = str(x.note)
    if (x.state === 'issue' && !co) out.push({ n: out.length + 1, section: str(x.section), action: str(x.action), answer: 'NO', note, photos: x.photos || [], closeOut: false })
    else if (x.state !== 'open' && note) out.push({ n: out.length + 1, section: str(x.section), action: str(x.action), answer: x.state === 'issue' ? 'NO' : 'YES', note, photos: x.photos || [], closeOut: co })
  }
  return out
}

/** What the writer says about one flagged line. */
export type Plain = { n: number; kind: 'attention' | 'fixed' | 'skip'; title: string; detail: string; sameAs: string; unsure: boolean }

/** The model's JSON, made safe: only lines that exist, only ids that are open, nothing empty. */
export function cleanPlain(raw: any, flagged: Flagged[], openIds: string[]): Plain[] {
  const out: Plain[] = []
  const seen = new Set<number>()
  for (const r of Array.isArray(raw?.items) ? raw.items : Array.isArray(raw) ? raw : []) {
    const n = Math.round(Number(r?.n ?? r?.line))
    if (!flagged.some(f => f.n === n) || seen.has(n)) continue
    const kind = r?.kind === 'fixed' || r?.kind === 'skip' ? r.kind : 'attention'
    const title = tidyTitle(r?.title), detail = tidyText(r?.detail)
    if (kind !== 'skip' && !title) continue
    seen.add(n)
    out.push({ n, kind, title, detail, sameAs: openIds.indexOf(str(r?.sameAs)) >= 0 ? str(r.sameAs) : '', unsure: r?.unsure === true })
  }
  // A flagged line the model said nothing about is not dropped: it falls back to its own words.
  for (const f of flagged) if (!seen.has(f.n)) out.push(fallbackPlain(f))
  return out.sort((a, b) => a.n - b.n)
}

const headOf = (action: string) => {
  const a = str(action).replace(/\?+$/, '')
  let cut = a.length
  for (const mark of [':', ', no ', ' sound', ' intact', ' working']) { const i = a.indexOf(mark); if (i > 0 && i < cut) cut = i }
  return a.slice(0, cut).replace(/\s*\([^)]*\)/g, '').replace(/[\s,;.]+$/, '').trim().slice(0, 90) || a.slice(0, 90)
}
/**
 * With no writer (AI off, over budget, or it failed) a line speaks in its own words: the note when
 * there is one, else that it was marked and needs a closer look. Marked unsure so a person rewords it.
 */
export function fallbackPlain(f: Flagged): Plain {
  if (f.closeOut) return { n: f.n, kind: 'fixed', title: tidyTitle(f.note.split(/[.\n]/)[0]) || 'Follow-up', detail: '', sameAs: '', unsure: false }
  if (f.answer === 'YES') return { n: f.n, kind: 'attention', title: tidyTitle(headOf(f.action)), detail: tidyText(f.note), sameAs: '', unsure: true }
  return { n: f.n, kind: 'attention', title: tidyTitle(headOf(f.action)), detail: tidyText(f.note) || 'Marked as an issue on the walk. It needs a closer look.', sameAs: '', unsure: true }
}

/** A short id for a new item. `seed` keeps tests steady. */
export const newIssueId = (seed?: string) => (seed || Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^a-z0-9]/gi, '').slice(0, 12)

export type WalkMerge = {
  list: IssueList
  /** New on this walk, in route order. */
  fresh: Issue[]
  /** Open items this walk flagged again. */
  seenAgain: string[]
  /** What the walker said was put right. */
  fixed: { title: string; detail: string }[]
}
/**
 * A walk's flagged lines folded into the list. A line that is the same thing as an open item marks
 * that item seen again and never adds a second one; a new line adds an item. Filing the same walk
 * twice changes nothing: its items are found by the walk's code and their line.
 */
export function mergeWalk(list: IssueList, plain: Plain[], flagged: Flagged[], walk: { code: string; date: string }, ids?: string[]): WalkMerge {
  const items = list.items.map(i => ({ ...i }))
  const fresh: Issue[] = [], seenAgain: string[] = [], fixed: { title: string; detail: string }[] = []
  let k = 0
  for (const p of plain) {
    const f = flagged.find(x => x.n === p.n)
    if (!f || p.kind === 'skip') continue
    if (p.kind === 'fixed') { fixed.push({ title: p.title, detail: p.detail }); continue }
    const same = p.sameAs ? items.find(i => i.id === p.sameAs && i.state === 'open') : null
    if (same) {
      if (!same.lastSeenOn || walk.date > same.lastSeenOn) same.lastSeenOn = walk.date
      if (!same.photos.length && f.photos.length) same.photos = f.photos.slice(0, 3)
      if (seenAgain.indexOf(same.id) < 0) seenAgain.push(same.id)
      continue
    }
    const tag = walk.code + ':' + p.n
    const had = items.find(i => i.reportCode === tag)
    if (had) {
      // Written again (a better writer, a corrected fact): the new words stand, unless a person has since put it in their own.
      if (!had.updatedAt) { had.title = p.title; had.detail = p.detail; if (p.unsure) had.unsure = true; else delete had.unsure }
      if (had.state !== 'hidden') fresh.push(had)
      continue
    }
    const it: Issue = {
      id: newIssueId(ids ? ids[k++] : undefined), title: p.title, detail: p.detail, photos: f.photos.slice(0, 3), taskId: '', source: 'walk',
      reportCode: tag, raisedOn: walk.date, lastSeenOn: walk.date, state: 'open', doneOn: '', note: '', ...(p.unsure ? { unsure: true } : {}),
    }
    items.push(it); fresh.push(it)
  }
  return { list: { ...list, items }, fresh, seenAgain, fixed }
}

/** One item added or changed by a person. Returns the list unchanged with an error when it cannot be. */
export function saveIssue(list: IssueList, input: any, today: string, id?: string): { list: IssueList; issue?: Issue; error?: string } {
  const cur = list.items.find(i => i.id === str(input?.id))
  const merged = cur ? { ...cur, ...input, id: cur.id, source: cur.source, reportCode: cur.reportCode } : { ...input, id: newIssueId(id), source: 'manual', reportCode: '', raisedOn: day(input?.raisedOn) || today }
  if (merged.state === 'done' && !day(merged.doneOn)) merged.doneOn = today
  // A person has put it in their own words: it is no longer a guess, unless they say it still is.
  if (cur && (input?.title !== undefined || input?.detail !== undefined) && input?.unsure === undefined) merged.unsure = false
  const issue = cleanIssue({ ...merged, updatedAt: new Date().toISOString() })
  if (!issue) return { list, error: 'An item needs a title.' }
  return { list: { ...list, items: cur ? list.items.map(i => (i.id === issue.id ? issue : i)) : list.items.concat([issue]) }, issue }
}

// ── the writer's brief ───────────────────────────────────────────────────────────────────────────
export const PLAIN_SYSTEM = `You turn a property walk checklist into plain words for the building's owners.

You are given the lines a walker flagged on an exterior walk: the checklist line, the answer (NO means the line failed), the walker's note if any, and photos. The checklist line is written for the walker and is not readable by an owner. For each flagged line write what an owner needs to know.

Return JSON only: {"items":[{"n":1,"kind":"attention","title":"...","detail":"...","sameAs":"","unsure":false}]}
One entry per flagged line, same n.

kind:
- "attention": something is wrong or wearing and someone should deal with it.
- "fixed": the note says something was repaired or resolved. Title says what was fixed.
- "skip": nothing an owner needs to hear (a remark about who keeps a record, a line that passed with a note that reports no problem).

title: what and where in at most eight plain words, like "Rust on the rooftop A/C units" or "Weeds in the planting beds". Never the checklist wording. No trailing full stop.
detail: one or two short sentences on what was seen and what it needs. Plain words, no jargon, no checklist phrases, no staff handles (write "Gehron", never "@gehron"). Say where on the property using the section name when it helps ("rear building (3024)").

Use only what the note and the photos show. Do not invent a cause, a cost, a date or a company name. Write as the management company speaking to the owner: never "I", never "the photos show", "the note says", "this line" or "the checklist". If a line was answered NO with no note, look hard at its photos and describe the wear or damage you can see (staining, rot, rust, weeds, cracks, something broken or missing). If nothing is clearly wrong in them, name the part of the property in the title and make the detail exactly "Marked for a closer look on this week's walk. We are confirming what it needs." Set "unsure": true whenever the words come from photos alone.
If the note covers two different things, write about the one that needs attention.

sameAs: if a flagged line is the same problem as one of the OPEN ITEMS listed (same thing, same place), put that item's id, else "".

FACTS ABOUT THIS PROPERTY, when given, are true and override the walker's words: use the property's own names for things.`

/** The text half of the writer's message. The photos ride beside it, each after a "Photo for line n" marker. */
export function plainBrief(a: { programName: string; place: string; date: string; facts: string; flagged: Flagged[]; open: { id: string; title: string; detail: string }[] }): string {
  const lines = a.flagged.map(f => `LINE ${f.n}\nSection: ${f.section || '-'}\nChecklist line: ${f.action}\nAnswer: ${f.answer}${f.closeOut ? ' (close-out: the walker on the week)' : ''}\nNote: ${f.note || '(none)'}\nPhotos: ${f.photos.length}`)
  return [
    `Property: ${a.programName}${a.place ? ', ' + a.place : ''}. Walk of ${a.date}.`,
    a.facts ? 'FACTS ABOUT THIS PROPERTY:\n' + a.facts : '',
    a.open.length ? 'OPEN ITEMS (already reported, still open):\n' + a.open.map(o => `- ${o.id}: ${o.title}${o.detail ? ' — ' + o.detail.slice(0, 140) : ''}`).join('\n') : 'OPEN ITEMS: none',
    'FLAGGED LINES:\n\n' + lines.join('\n\n'),
  ].filter(Boolean).join('\n\n')
}
/** The picture sent to the writer: Breezeway's own, cut down so twenty of them cost little. */
export function writerPhoto(url: string): string {
  const m = /^https:\/\/s3\.amazonaws\.com\/brzw-photos\/([A-Za-z0-9._-]+)$/.exec(str(url))
  return m ? 'https://images.breezeway.io/640x640xfill/brzw-photos/' + m[1] : str(url)
}
/**
 * Photos one writing may look at: two a line, four when a line was marked NO with no note (the
 * photos are then all there is to go on), twenty-four in all.
 */
export const writerPhotoCount = (f: Pick<Flagged, 'answer' | 'note'>) => (f.answer === 'NO' && !str(f.note) ? 4 : 2)
export const WRITER_PHOTOS_MAX = 24
