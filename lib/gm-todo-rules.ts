// GM DESK TO-DO — the rules for what the To-do tab adds to a board row (migration 261, gm_todo_meta).
// Pure, so the page, the server and plain node (lib/__tests__/gm-todo-rules.test.mjs) read one copy.
//
// A row is a board item (lib/gm-board-rules.ts): an email on the desk, one of Jon's board cards or an agent's ask.
// The To-do keeps, per row key: section, area, repeat, subtasks and comments (Jon, in the task panel), and the rank
// fields that Eve's guarded op writes later (step B). Any field Jon sets goes into set_by_jon, and Eve never changes
// a field listed there ("Jon wins").
import { AREAS, SECTIONS, plusDays, type Area, type BoardItem, type Section } from './gm-board-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))

/** The sections a row can be put in by hand ('old' is a fold the board makes, not a place). */
export const TODO_SECTIONS = SECTIONS.filter(s => s.id !== 'old') as { id: Exclude<Section, 'old'>; name: string }[]
export type TodoSection = Exclude<Section, 'old'>
export const isTodoSection = (v: unknown): v is TodoSection => TODO_SECTIONS.some(s => s.id === v)

export const REPEATS = [
  { id: 'daily', name: 'Every day' },
  { id: 'weekdays', name: 'Every weekday' },
  { id: 'weekly', name: 'Every week' },
  { id: 'monthly', name: 'Every month' },
] as const
export type Repeat = typeof REPEATS[number]['id']
export const isRepeat = (v: unknown): v is Repeat => REPEATS.some(r => r.id === v)

export type Subtask = { id: string; t: string; done: boolean; at: string | null }
export type Comment = { id: string; by: string; at: string; t: string }
export type Meta = {
  key: string
  section: TodoSection | null
  area: Area | null
  repeat: Repeat | null
  subtasks: Subtask[]
  comments: Comment[]
  rank: number | null
  rank_reason: string
  ranked_at: string | null
  set_by_jon: string[]
  /** Migration 266: who Jon gave it to, a proof waiting for Jon's tap, and proofs he said no to. */
  given: Given | null
  looks_done: Proof | null
  kept: string[]
  updated_at: string
}
/** Something that says a row is finished: a stable id for it, the line Jon reads, where to look, and when it happened. */
export type Proof = { ref: string; line: string; link: string | null; at: string | null }
export type GivenReply = { state: 'done' | 'working'; note: string; at: string }
/** A row Jon gave to a teammate. `token` opens the teammate's own page; it never leaves the server. */
export type Given = { email: string; name: string; words: string; due: string | null; at: string; told: 'slack' | 'no'; token: string; reply: GivenReply | null }
export function cleanProof(v: any): Proof | null {
  return v && typeof v === 'object' && str(v.ref) && str(v.line) ? { ref: str(v.ref), line: str(v.line), link: /^https:\/\//.test(str(v.link)) ? str(v.link) : null, at: v.at ? str(v.at) : null } : null
}
export function cleanGiven(v: any): Given | null {
  if (!v || typeof v !== 'object' || !str(v.email) || !str(v.name)) return null
  const r = v.reply
  return { email: str(v.email), name: str(v.name), words: str(v.words), due: v.due ? str(v.due) : null, at: str(v.at), told: v.told === 'slack' ? 'slack' : 'no', token: str(v.token),
    reply: r && (r.state === 'done' || r.state === 'working') ? { state: r.state, note: str(r.note), at: str(r.at) } : null }
}
/** The fields the task panel may change. rank, rank_reason and ranked_at are Eve's (step B), never the page's. */
export const JON_FIELDS = ['section', 'area', 'repeat', 'subtasks', 'comments'] as const
export type JonField = typeof JON_FIELDS[number]
/** Fields that, set by Jon, Eve must leave alone. title, owner and due live on the source row but lock here too. */
export const LOCKABLE = ['section', 'area', 'repeat', 'title', 'owner', 'due', 'order'] as const
export type MetaChange = { field: string; before: unknown; after: unknown }

export const MAX_SUBTASKS = 40
export const MAX_COMMENTS = 100
export const SUBTASK_MAX = 200
export const COMMENT_MAX = 2000

export const KEY_RE = /^(desk|card|task|loop):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isKey = (k: unknown): k is string => KEY_RE.test(str(k))

export function emptyMeta(key: string): Meta {
  return { key, section: null, area: null, repeat: null, subtasks: [], comments: [], rank: null, rank_reason: '', ranked_at: null, set_by_jon: [], given: null, looks_done: null, kept: [], updated_at: '' }
}

const newId = () => Math.random().toString(36).slice(2, 10)

/** A stored row, cleaned for the page. */
export function metaFromRow(r: any): Meta {
  const key = str(r?.key)
  const area = (AREAS as readonly string[]).includes(str(r?.area)) ? (r.area as Area) : null
  return {
    key,
    section: isTodoSection(r?.section) ? r.section : null,
    area,
    repeat: isRepeat(r?.repeat) ? r.repeat : null,
    subtasks: Array.isArray(r?.subtasks) ? r.subtasks.map((s: any) => ({ id: str(s?.id), t: str(s?.t), done: !!s?.done, at: s?.at ? str(s.at) : null })).filter((s: Subtask) => s.id && s.t) : [],
    comments: Array.isArray(r?.comments) ? r.comments.map((c: any) => ({ id: str(c?.id), by: str(c?.by), at: str(c?.at), t: str(c?.t) })).filter((c: Comment) => c.id && c.t) : [],
    rank: Number.isFinite(Number(r?.rank)) && r?.rank != null ? Math.round(Number(r.rank)) : null,
    rank_reason: str(r?.rank_reason),
    ranked_at: r?.ranked_at ? str(r.ranked_at) : null,
    set_by_jon: Array.isArray(r?.set_by_jon) ? r.set_by_jon.map(str).filter(Boolean) : [],
    given: cleanGiven(r?.given),
    looks_done: cleanProof(r?.looks_done),
    kept: Array.isArray(r?.kept) ? r.kept.map(str).filter(Boolean) : [],
    updated_at: str(r?.updated_at),
  }
}

/** Subtasks from the page: keeps ids it knows, gives new ones an id, trims, caps. */
export function cleanSubtasks(raw: unknown, before: Subtask[] = [], now = new Date().toISOString()): { ok: true; list: Subtask[] } | { ok: false; why: string } {
  if (!Array.isArray(raw)) return { ok: false, why: 'Subtasks must be a list.' }
  if (raw.length > MAX_SUBTASKS) return { ok: false, why: `At most ${MAX_SUBTASKS} subtasks.` }
  const had = new Map(before.map(s => [s.id, s]))
  const out: Subtask[] = []
  for (const x of raw as any[]) {
    const t = str(x?.t).replace(/\s+/g, ' ').trim().slice(0, SUBTASK_MAX)
    if (!t) continue
    const old = had.get(str(x?.id))
    const done = !!x?.done
    out.push({ id: old ? old.id : newId(), t, done, at: done ? (old?.done ? old.at : now) : null })
  }
  return { ok: true, list: out }
}

/** A new comment from Jon. Comments are only ever added; the list keeps the newest MAX_COMMENTS. */
export function addComment(list: Comment[], text: unknown, by: string, now = new Date().toISOString()): { ok: true; list: Comment[] } | { ok: false; why: string } {
  const t = str(text).replace(/\r\n/g, '\n').trim().slice(0, COMMENT_MAX)
  if (!t) return { ok: false, why: 'Write a comment first.' }
  return { ok: true, list: [...list, { id: newId(), by, at: now, t }].slice(-MAX_COMMENTS) }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * Jon's change to a row's To-do fields. Refused whole if any field is unknown. Section, area and repeat that Jon sets
 * go into set_by_jon (clearing one takes it back out, so Eve may place it again). Returns the version's changes.
 * `comment` adds one comment; `subtasks` replaces the list.
 */
export function applyJonMeta(meta: Meta, patch: Record<string, unknown>, by = 'Jon', now = new Date().toISOString()): { ok: true; next: Meta; changes: MetaChange[] } | { ok: false; why: string } {
  const keys = Object.keys(patch || {})
  if (!keys.length) return { ok: false, why: 'Nothing to change.' }
  for (const k of keys) if (k !== 'comment' && !(JON_FIELDS as readonly string[]).includes(k)) return { ok: false, why: 'Unknown field: ' + k.slice(0, 40) }
  const next: Meta = { ...meta, subtasks: [...meta.subtasks], comments: [...meta.comments], set_by_jon: [...meta.set_by_jon] }
  const changes: MetaChange[] = []
  const lock = (f: string, on: boolean) => {
    const has = next.set_by_jon.includes(f)
    if (on && !has) next.set_by_jon.push(f)
    if (!on && has) next.set_by_jon = next.set_by_jon.filter(x => x !== f)
  }
  for (const k of keys) {
    const raw = patch[k]
    if (k === 'section') {
      const v = raw == null || raw === '' ? null : raw
      if (v !== null && !isTodoSection(v)) return { ok: false, why: 'Unknown section.' }
      if (!same(next.section, v)) { changes.push({ field: 'section', before: next.section, after: v }); next.section = v as TodoSection | null }
      lock('section', v !== null)
    } else if (k === 'area') {
      const v = raw == null || raw === '' ? null : str(raw)
      if (v !== null && !(AREAS as readonly string[]).includes(v)) return { ok: false, why: 'Unknown area.' }
      if (!same(next.area, v)) { changes.push({ field: 'area', before: next.area, after: v }); next.area = v as Area | null }
      lock('area', v !== null)
    } else if (k === 'repeat') {
      const v = raw == null || raw === '' || raw === 'never' ? null : raw
      if (v !== null && !isRepeat(v)) return { ok: false, why: 'Unknown repeat.' }
      if (!same(next.repeat, v)) { changes.push({ field: 'repeat', before: next.repeat, after: v }); next.repeat = v as Repeat | null }
      lock('repeat', v !== null)
    } else if (k === 'subtasks') {
      const r = cleanSubtasks(raw, meta.subtasks, now)
      if (!r.ok) return r
      if (!same(next.subtasks, r.list)) { changes.push({ field: 'subtasks', before: next.subtasks, after: r.list }); next.subtasks = r.list }
    } else if (k === 'comment') {
      const r = addComment(next.comments, raw, by, now)
      if (!r.ok) return r
      changes.push({ field: 'comments', before: next.comments, after: r.list }); next.comments = r.list
    } else if (k === 'comments') {
      return { ok: false, why: 'Comments can only be added.' }
    }
  }
  if (!changes.length && same(next.set_by_jon, meta.set_by_jon)) return { ok: false, why: 'Nothing changed.' }
  return { ok: true, next, changes }
}

/** Mark a source field (title, owner, due, order) as Jon's: called when Jon edits it on the row. */
export function lockFields(meta: Meta, fields: string[]): Meta {
  const add = fields.filter(f => (LOCKABLE as readonly string[]).includes(f) && !meta.set_by_jon.includes(f))
  return add.length ? { ...meta, set_by_jon: [...meta.set_by_jon, ...add] } : meta
}

/** Undo one version: every field goes back to its before value, unless the row moved on since. */
export function undoMeta(meta: Meta, changes: MetaChange[]): { ok: true; next: Meta; changes: MetaChange[] } | { ok: false; why: string } {
  if (!changes.length) return { ok: false, why: 'Nothing to undo.' }
  const next: Meta = { ...meta }
  const back: MetaChange[] = []
  for (const c of changes) {
    if (!['section', 'area', 'repeat', 'subtasks', 'comments', 'rank', 'rank_reason'].includes(c.field)) return { ok: false, why: 'That change cannot be undone here.' }
    const cur = (next as any)[c.field]
    if (!same(cur, c.after)) return { ok: false, why: 'This changed again since. Undo the newer change first.' }
    ;(next as any)[c.field] = c.before ?? (c.field === 'subtasks' || c.field === 'comments' ? [] : c.field === 'rank_reason' ? '' : null)
    back.push({ field: c.field, before: cur, after: (next as any)[c.field] })
  }
  return { ok: true, next, changes: back }
}

/** The columns a meta write sets. */
export function metaRow(m: Meta): Record<string, unknown> {
  return { key: m.key, section: m.section, area: m.area, repeat: m.repeat, subtasks: m.subtasks, comments: m.comments, set_by_jon: m.set_by_jon }
}

// ── Placing rows ─────────────────────────────────────────────────────────────────────────────────────────────────

export type TodoItem = Omit<BoardItem, 'kids'> & {
  kids?: TodoItem[]
  /** The section the board's own rules gave it, before Jon or Eve moved it. */
  autoSection: Section
  repeat: Repeat | null
  subtasks: Subtask[]
  comments: Comment[]
  rank: number | null
  rankReason: string
  setByJon: string[]
  given: Omit<Given, 'token'> | null
  looksDone: Proof | null
}

/**
 * The To-do rows: the board's items with each row's stored fields laid on top. A section Jon set (or Eve set, once B
 * lands) wins over the board's own pick, including the "old" fold. Group rows keep the board's place.
 * Within a section: Eve's rank first (ranked rows above unranked), then the board's own order.
 */
export function placeTodo(items: BoardItem[], metas: Map<string, Meta>): TodoItem[] {
  const lay = (it: BoardItem, inGroup: boolean): TodoItem => {
    const group = !!it.kids?.length
    const m = group ? null : metas.get(it.key) || null
    const { kids, ...rest } = it
    const g = m?.given || null
    const { token: _t, ...given } = g || ({} as Given)
    return {
      ...rest,
      // Given to a teammate: they have it, whatever the source says.
      ...(g ? { owner: 'p:' + g.name.toLowerCase(), ownerName: g.name, waitingOn: g.name, waitKind: 'people' as const } : {}),
      ...(kids ? { kids: kids.map(k => lay(k, true)) } : {}),
      autoSection: it.section,
      // A row inside a group stays with its group; the group keeps the board's place.
      section: (!inGroup && m?.section) || it.section,
      area: m?.area || it.area,
      repeat: m?.repeat || null,
      subtasks: m?.subtasks || [],
      comments: m?.comments || [],
      rank: m?.rank ?? null,
      rankReason: m?.rank_reason || '',
      setByJon: m?.set_by_jon || [],
      given: g ? given : null,
      looksDone: m?.looks_done || null,
    }
  }
  const out = items.map((it, i) => ({ t: lay(it, false), i }))
  out.sort((a, b) => {
    const sa = SECTIONS.findIndex(s => s.id === a.t.section), sb = SECTIONS.findIndex(s => s.id === b.t.section)
    if (sa !== sb) return sa - sb
    const ra = a.t.rank ?? Infinity, rb = b.t.rank ?? Infinity
    if (ra !== rb) return ra - rb
    return a.i - b.i
  })
  return out.map(x => x.t)
}

/** "3 of 5" for a row with subtasks, else ''. */
export function subtaskLine(list: Subtask[]): string {
  return list.length ? `${list.filter(s => s.done).length} of ${list.length}` : ''
}

// ── New tasks and repeats ────────────────────────────────────────────────────────────────────────────────────────

/** The due date a new task gets from the section it was typed into. */
export function dueForSection(section: TodoSection, today: string): string | null {
  return section === 'urgent' || section === 'today' ? today : null
}

/** A new task's title: one line, no more than 200 characters. */
export function cleanTitle(v: unknown): string {
  return str(v).replace(/\s+/g, ' ').trim().slice(0, 200)
}

/** The next date for a repeating task, counted from its due date (or today when it has none, or is overdue). */
export function nextRepeat(repeat: Repeat, due: string | null, today: string): string {
  const from = due && due > today ? due : today
  if (repeat === 'daily') return plusDays(from, 1)
  if (repeat === 'weekly') return plusDays(from, 7)
  if (repeat === 'weekdays') {
    let d = plusDays(from, 1)
    while ([0, 6].includes(new Date(d + 'T12:00:00Z').getUTCDay())) d = plusDays(d, 1)
    return d
  }
  // Monthly: same day next month, or the month's last day when it has fewer days.
  const [y, m, dd] = from.split('-').map(Number)
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate()
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`
}

/** The subtasks a repeat starts with: the same list, none ticked (a meeting's questions come back each time). */
export function freshSubtasks(list: Subtask[]): Subtask[] {
  return list.map(s => ({ id: newId(), t: s.t, done: false, at: null }))
}

// ── Eve orders the list (piece B; Jon 12-30: "Eve should be in charge of organizing the to-do list and what's important") ──
// Eve reads ONLY each row's title, section and due date (Vic 12-30), never a body, and never a legal or private row.
// She writes ONLY rank, rank_reason and ranked_at, through one guarded server op (eveApply), and never a row whose
// order Jon set himself ('order' in set_by_jon). Every change is a version with Undo. She never closes, sends or assigns.

export const EVE_TOP = 5
export const EVE_REASON_MAX = 140
export const EVE_MAX_ROWS = 120
/** Bumped when the ordering rules change, so the next run re-orders even if the list did not. */
export const EVE_RULES = 'rules-2'

// The prompt asks for Jon's order, and these rules make sure of it whatever the model returns (GM desk 12-30, after the
// first live run put a subscription notice above a budget due today and a guest's leak at 12th):
//   tier 0  a guest in the unit with a hazard (safety words + a guest word in the title), even if Eve left it out;
//   tier 1  due tomorrow or sooner (overdue included), even if Eve left it out;
//   tier 2  the rest of Eve's picks, in her order;
//   tier 3  small money (subscriptions, receipts, statements, confirmations) with no date today.
// Then rows about the same subject (the same unit or deal number) sit right under the best one, and the top list shows
// each subject once. A reason that names a role the row does not (owner, manager…) is dropped, not shown.
const HAZARD = /\b(leak\w*|flood\w*|no hot water|hot water|scald\w*|no cold water|too hot|no heat|heat(er|ing)? (is )?(out|not working|broken)|a\/?c (is )?(out|not working|down)|no a\/?c|lock(ed)? out|lock (is )?(broken|not working)|door lock|can.?t (get|go) in|unlock|gas|smoke|carbon monoxide|electric\w*|sparks?|outlet|breaker|power out|no power)\b/i
const SMALL_MONEY = /\b(subscriptions?|renewal|renews|receipts?|statements?|payment (received|confirmation|confirmed|processed)|order confirm\w*|autopay|streaming|membership|your (card|bill) (was|has been) charged)\b/i
const ROLES = ['owner', 'manager', 'guest', 'vendor', 'cleaner', 'tenant', 'attorney', 'lawyer', 'accountant', 'buyer', 'seller', 'contractor', 'supervisor']

/** A hazard in a unit people may be in. On Jon's own list a hazard row is about a live problem unless it says the unit is
 *  empty or the work waits for checkout ("Unit 1 hot water: plumber due" counts; "replace heater after checkout" does not). */
export const isGuestHazard = (title: unknown) => HAZARD.test(str(title)) && !/\b(vacant|empty|after (check-?out|checkout)|between stays)\b/i.test(str(title))
export const isSmallMoney = (title: unknown) => SMALL_MONEY.test(str(title))
/** The subject a row is about: its first unit or deal number (3 or 4 digits, not a year or an amount). '' = none. */
export function subjectOf(title: unknown): string {
  const re = /(?<![\d,.$#])\b(\d{3,4})\b(?![,.]\d)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(str(title)))) {
    const n = m[1]
    if (/^20(2\d|3\d)$/.test(n) || /^19\d\d$/.test(n)) continue
    return n
  }
  return ''
}
/** A reason that names a role the row itself does not (the model called an owner "a manager") is dropped. */
export function reasonFits(reason: string, title: unknown): boolean {
  const r = reason.toLowerCase(), t = str(title).toLowerCase()
  return !ROLES.some(w => new RegExp('\\b' + w + 's?\\b').test(r) && !new RegExp('\\b' + w + 's?\\b').test(t))
}
const dayDiff = (from: string, to: string) => Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86400000)

/** Eve's picks put through Jon's rules (above). Returns ranks 1..n over every row that should be ranked. */
export function eveOrder(picks: EvePick[], rows: EveRow[], today: string): EvePick[] {
  const byKey = new Map(rows.map(r => [r.key, r]))
  const eveAt = new Map(picks.map((p, i) => [p.key, i]))
  const dueIn = (r: EveRow) => (r.due && /^\d{4}-\d{2}-\d{2}$/.test(r.due) ? dayDiff(today, r.due) : null)
  const soon = (r: EveRow) => { const d = dueIn(r); return d != null && d <= 1 }
  // Small money is checked before the date: an overdue receipt is still small money (GM desk 12-30).
  const tier = (r: EveRow) => isGuestHazard(r.title) ? 0 : isSmallMoney(r.title) ? 3 : soon(r) ? 1 : 2
  const keys = new Set<string>(picks.map(p => p.key).filter(k => byKey.has(k)))
  for (const r of rows) if (r.section !== 'old' && (tier(r) <= 1)) keys.add(r.key)
  const list = Array.from(keys).map(k => byKey.get(k)!)
  // Inside a tier: Eve's order; rows she left out come after hers, soonest due first.
  const pos = (r: EveRow) => eveAt.has(r.key) ? eveAt.get(r.key)! : 1000 + (dueIn(r) ?? 999)
  // Deadlines: due today, then due tomorrow, then already overdue (a date that is about to pass beats one that a row's
  // own soft date has already passed); Eve's order inside each.
  const when = (r: EveRow) => { if (tier(r) !== 1) return 0; const d = dueIn(r) as number; return d === 0 ? 0 : d === 1 ? 1 : 2 }
  list.sort((a, b) => tier(a) - tier(b) || when(a) - when(b) || pos(a) - pos(b))
  // Same subject: the others go right under the first (best) one.
  const out: EveRow[] = [], placed = new Set<string>()
  for (const r of list) {
    if (placed.has(r.key)) continue
    out.push(r); placed.add(r.key)
    const subj = subjectOf(r.title)
    if (!subj) continue
    for (const o of list) if (!placed.has(o.key) && subjectOf(o.title) === subj) { out.push(o); placed.add(o.key) }
  }
  const reasons = new Map(picks.map(p => [p.key, p.reason]))
  return out.slice(0, 40).map((r, i) => {
    let reason = reasons.get(r.key) || ''
    if (reason && !reasonFits(reason, r.title)) reason = ''
    if (!reason) {
      const d = dueIn(r)
      reason = isGuestHazard(r.title) ? 'Guest safety: a guest is in the unit with this problem.' : d != null && d < 0 ? 'Overdue.' : d === 0 ? 'Due today.' : d === 1 ? 'Due tomorrow.' : ''
    }
    return { key: r.key, rank: i + 1, reason }
  })
}

export const EVE_PROMPT = `You are Eve, chief of staff to Jon, who runs Stay Hospitality (vacation rentals and a hotel in Florida).
Order Jon's open to-do rows by importance. Each input line is: key | section | due date or - | title. The first line gives today's date.
Order of importance:
1. A guest in the unit with a safety or comfort failure: leak, no hot water or scalding water, heat or AC out, a lock or door they cannot use, gas, smoke, electrical. This holds even when the row is a task.
2. A hard deadline: overdue, due today or due tomorrow (filings, taxes, budgets, closings, anything with a date that passes).
3. Money Jon must approve, or money lost if it waits (a refund window, a late fee, a payout on hold). Subscriptions, card receipts, statements and payment confirmations are NOT this: put them with the rest unless something stops today.
4. An owner or guest waiting on Jon more than a day.
5. The rest, by due date.
When several rows are about the same thing (the same unit, owner or deal), put the most important one first and the others right after it.
Return ONLY a JSON array, most important first, of up to 40 objects: {"key": the key exactly as given, "reason": why it is at this place, one short plain sentence under 100 characters, using only words that appear in that row (never call someone an owner, manager, guest or vendor unless the row says so), no names of guests, no codes, no dollar amounts}.
Leave out rows that do not matter today. Never invent a key.`

export type EveRow = { key: string; section: string; due: string | null; title: string }
export type EvePick = { key: string; rank: number; reason: string }

/** The lines Eve reads: title, section and due date only. Legal and private rows are left out by the caller. */
export function eveInput(rows: EveRow[]): string {
  return rows.slice(0, EVE_MAX_ROWS).map(r => [r.key, r.section, r.due || '-', str(r.title).replace(/[\n|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160)].join(' | ')).join('\n')
}

/** A fingerprint of what Eve would read, so the run only calls her when the list changed. */
export function eveHash(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0
  return (h >>> 0).toString(36) + ':' + text.length
}

/**
 * Eve's answer, cleaned: only keys she was given, each once, rank 1..n in her order, a short reason. The caller masks
 * the reason for codes and links (maskSecrets) before it is stored.
 */
export function readEve(raw: unknown, allowed: Set<string>): EvePick[] {
  let arr: any = null
  const t = str(raw).trim()
  try { arr = JSON.parse(t) } catch { const m = t.match(/\[[\s\S]*\]/); if (m) { try { arr = JSON.parse(m[0]) } catch { arr = null } } }
  if (!Array.isArray(arr)) return []
  const out: EvePick[] = [], seen = new Set<string>()
  for (const x of arr) {
    const key = str(x?.key).trim()
    if (!allowed.has(key) || seen.has(key)) continue
    seen.add(key)
    const reason = str(x?.reason).replace(/\$\s?\d[\d,]*(\.\d+)?/g, '').replace(/\s+/g, ' ').trim().slice(0, EVE_REASON_MAX)
    out.push({ key, rank: out.length + 1, reason })
    if (out.length >= 40) break
  }
  return out
}

/**
 * The guarded write for one row: rank, rank_reason and ranked_at only. Refused when Jon set the order himself.
 * A row Eve left out loses its rank (it no longer matters today), unless Jon's order holds it.
 */
export function applyEve(meta: Meta, pick: EvePick | null, now: string): { ok: true; next: Meta; changes: MetaChange[] } | { ok: false; why: string } {
  if (meta.set_by_jon.includes('order')) return { ok: false, why: 'Jon set the order of this row.' }
  const rank = pick ? pick.rank : null
  const reason = pick ? pick.reason : ''
  if (meta.rank === rank && meta.rank_reason === reason) return { ok: false, why: 'Nothing changed.' }
  const changes: MetaChange[] = []
  if (meta.rank !== rank) changes.push({ field: 'rank', before: meta.rank, after: rank })
  if (meta.rank_reason !== reason) changes.push({ field: 'rank_reason', before: meta.rank_reason, after: reason })
  return { ok: true, next: { ...meta, rank, rank_reason: reason, ranked_at: now }, changes }
}

/** Eve's top rows for the head of the To-do: ranked, not waiting on others, best first. */
export function eveTop<T extends { rank: number | null; section: string; kids?: unknown[]; title?: string }>(rows: T[], n = EVE_TOP): T[] {
  // One row per subject in the top list (the same unit three times would crowd out everything else).
  const seen = new Set<string>(), out: T[] = []
  for (const r of rows.filter(r => r.rank != null && r.section !== 'waiting' && r.section !== 'old' && !r.kids).sort((a, b) => (a.rank as number) - (b.rank as number))) {
    const subj = subjectOf(r.title)
    if (subj && seen.has(subj)) continue
    if (subj) seen.add(subj)
    out.push(r)
    if (out.length >= n) break
  }
  return out
}

/** Rows Eve may read: no desk row (or desk member joined to the row) that is private or on Jon's hand-marked legal list. */
export function eveEligible<T extends { source: string; id: string; also: { source: string; id: string }[] }>(rows: T[], priv: Set<string>, legal: Set<string>): T[] {
  const bad = (id: string) => priv.has(id) || legal.has(id.toLowerCase())
  return rows.filter(r => !(r.source === 'desk' && bad(r.id)) && !r.also.some(m => m.source === 'desk' && bad(m.id)))
}
