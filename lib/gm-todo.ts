// GM DESK TO-DO (server). The rows are the board's (lib/gm-board.ts readBoard); this adds each row's To-do fields
// from gm_todo_meta (migration 261) and Jon's edits to them, each with a version and Undo. Rules: lib/gm-todo-rules.ts.
// JON ONLY: called from /api/gm/todo and /api/gm/board, which are requireAdmin('owner'). Nothing here sends anything.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { readBoard, doneItem } from './gm-board'
import { etDay } from './gm-board-rules'
import { maskSecrets } from './gm-desk-rules'
import {
  applyJonMeta, cleanTitle, dueForSection, emptyMeta, freshSubtasks, isKey, isTodoSection, lockFields, metaFromRow, metaRow, nextRepeat, placeTodo, undoMeta,
  type Meta, type MetaChange, type TodoItem,
} from './gm-todo-rules'

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const nowIso = () => new Date().toISOString()
type Res<T = {}> = ({ ok: true } & T) | { ok: false; error: string; status?: number; notReady?: boolean }

export class TodoNotReady extends Error {}
const check = <T extends { error: any }>(r: T): T => {
  if (r.error) {
    const m = str(r.error?.message)
    if (/gm_todo_(meta|versions)/.test(m) && /does not exist|schema cache|relation/i.test(m)) throw new TodoNotReady('The To-do fields need migration 261.')
    throw new Error(m || 'The to-do list could not be read.')
  }
  return r
}

async function metasFor(keys: string[]): Promise<Map<string, Meta>> {
  const out = new Map<string, Meta>()
  const db = supabaseAdmin()
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = check(await db.from('gm_todo_meta').select('*').in('key', keys.slice(i, i + 200)))
    for (const r of (data || []) as any[]) out.set(str(r.key), metaFromRow(r))
  }
  return out
}
async function metaOf(key: string): Promise<Meta> {
  const { data } = check(await supabaseAdmin().from('gm_todo_meta').select('*').eq('key', key).maybeSingle())
  return data ? metaFromRow(data) : emptyMeta(key)
}
/** Save a meta row and its version. The write lands only if the row still has the updated_at we read. */
async function saveMeta(before: Meta, next: Meta, changes: MetaChange[], by: string): Promise<Res<{ meta: Meta }>> {
  const db = supabaseAdmin()
  const at = nowIso()
  let r
  if (!before.updated_at) {
    r = await db.from('gm_todo_meta').insert({ ...metaRow(next), updated_at: at }).select('*')
    if (r.error && /duplicate key/i.test(str(r.error.message))) return { ok: false, error: 'This changed on another screen. It has been reloaded.' }
  } else {
    r = await db.from('gm_todo_meta').update({ ...metaRow(next), updated_at: at }).eq('key', before.key).eq('updated_at', before.updated_at).select('*')
  }
  check(r)
  if (!(r.data || []).length) return { ok: false, error: 'This changed on another screen. It has been reloaded.' }
  if (changes.length) check(await db.from('gm_todo_versions').insert({ key: before.key, by, changes }))
  return { ok: true, meta: metaFromRow((r.data as any[])[0]) }
}

/** The To-do rows: the board, with each row's stored fields on top. */
export async function readTodo(email: string) {
  const b = await readBoard(email)
  const keys = b.items.flatMap(i => [i.key, ...(i.kids || []).map(k => k.key)])
  let metas = new Map<string, Meta>(), notReady = false
  try { metas = await metasFor(keys) } catch (e) { if (e instanceof TodoNotReady) notReady = true; else throw e }
  return { ...b, items: placeTodo(b.items, metas) as TodoItem[], notReady }
}

/** Jon's change in the task panel: section, area, repeat, subtasks, or one new comment. */
export async function setTodo(key: unknown, patch: unknown, by: string): Promise<Res<{ meta: Meta }>> {
  if (!isKey(key)) return { ok: false, error: 'Bad item.', status: 400 }
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, error: 'Nothing to change.', status: 400 }
  const p = { ...(patch as Record<string, unknown>) }
  // A comment can be read by Eve later: a pasted code or sign-in link is masked first, as on the agent desk.
  if (typeof p.comment === 'string') p.comment = maskSecrets(p.comment)
  if (Array.isArray(p.subtasks)) p.subtasks = (p.subtasks as any[]).map(s => ({ ...s, t: maskSecrets(str(s?.t)) }))
  const before = await metaOf(key)
  const r = applyJonMeta(before, p, 'Jon')
  if (!r.ok) return { ok: false, error: r.why }
  return saveMeta(before, r.next, r.changes, by)
}

/** Jon set the title, owner, due date or order on the row itself: Eve leaves those alone from now on. */
export async function lockTodo(key: string, fields: string[], by: string): Promise<void> {
  if (!isKey(key)) return
  const before = await metaOf(key)
  const next = lockFields(before, fields)
  if (next === before) return
  await saveMeta(before, next, [], by)
}

export async function todoVersions(key: unknown) {
  if (!isKey(key)) return []
  const { data } = check(await supabaseAdmin().from('gm_todo_versions').select('id,key,at,by,changes,undone_at').eq('key', key).order('id', { ascending: false }).limit(50))
  return ((data || []) as any[]).map(v => ({ id: Number(v.id), at: str(v.at), by: str(v.by), changes: Array.isArray(v.changes) ? v.changes : [], undone_at: v.undone_at ? str(v.undone_at) : null }))
}

export async function undoTodo(versionId: unknown, by: string): Promise<Res<{ meta: Meta }>> {
  const id = Number(versionId)
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: 'Bad change id.', status: 400 }
  const db = supabaseAdmin()
  const { data: v } = check(await db.from('gm_todo_versions').select('id,key,changes,undone_at').eq('id', id).maybeSingle())
  if (!v) return { ok: false, error: 'That change is gone.' }
  if ((v as any).undone_at) return { ok: false, error: 'That change was already undone.' }
  const before = await metaOf(str((v as any).key))
  const r = undoMeta(before, (v as any).changes || [])
  if (!r.ok) return { ok: false, error: r.why }
  const s = await saveMeta(before, r.next, r.changes, by + ' (undo)')
  if (s.ok) check(await db.from('gm_todo_versions').update({ undone_at: nowIso(), undone_by: by }).eq('id', id).is('undone_at', null))
  return s
}

/** "Add a task" inside a section: a desk item of kind task, placed in that section by Jon. Nothing is sent. */
export async function addTask(title: unknown, section: unknown, by: string, extra: { due?: string | null; repeat?: Meta['repeat']; subtasks?: Meta['subtasks']; place?: boolean } = {}): Promise<Res<{ key: string }>> {
  const t = maskSecrets(cleanTitle(title))
  if (!t) return { ok: false, error: 'Write the task first.' }
  if (!isTodoSection(section)) return { ok: false, error: 'Unknown section.', status: 400 }
  const today = etDay()
  const due = extra.due !== undefined ? extra.due : dueForSection(section, today)
  const db = supabaseAdmin()
  const ins = await db.from('gm_desk_items').insert({
    kind: 'task', source_key: 'todo:' + crypto.randomUUID(), bucket: section === 'waiting' ? 'waiting' : 'needs_you', title: t, sender: 'Your to-do',
    what: '', todo: t, plan: '', status: 'open', due, receipt: [{ at: nowIso(), by: 'Jon', what: 'added to the to-do list' }], last_msg_at: nowIso(),
  }).select('id').single()
  if (ins.error || !ins.data) return { ok: false, error: 'The task did not save. Try again.' }
  const key = 'desk:' + str((ins.data as any).id)
  // A repeat's next copy is not placed by hand: its date decides the section, so it shows up when it is due.
  const place = extra.place !== false
  const meta = { ...emptyMeta(key), section: place ? section : null, repeat: extra.repeat || null, subtasks: extra.subtasks || [], set_by_jon: [...(place ? ['section'] : []), ...(extra.repeat ? ['repeat'] : [])] }
  const s = await saveMeta(emptyMeta(key), meta, place ? [{ field: 'section', before: null, after: section }] : [], by)
  if (!s.ok) return s
  return { ok: true, key }
}

/**
 * Done on a To-do row: the board's Done (every member closes), and a repeating row comes back as a new task on its
 * next date, with the same subtasks unticked (a meeting's questions return each time).
 */
export async function doneTodo(email: string, key: unknown, members: { source: string; id: string }[], row: { title: string; due: string | null }): Promise<Res<{ next?: string }>> {
  if (!isKey(key)) return { ok: false, error: 'Bad item.', status: 400 }
  const meta = await metaOf(key)
  const r = await doneItem(email, members)
  if (!r.ok) return r
  if (!meta.repeat) return { ok: true }
  const day = nextRepeat(meta.repeat, row.due, etDay())
  const a = await addTask(row.title, 'week', email, { due: day, repeat: meta.repeat, subtasks: freshSubtasks(meta.subtasks), place: false })
  return a.ok ? { ok: true, next: day } : { ok: false, error: 'Done, but the next one did not save: ' + a.error }
}
