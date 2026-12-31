// GM DESK TO-DO (server). The rows are the board's (lib/gm-board.ts readBoard); this adds each row's To-do fields
// from gm_todo_meta (migration 261) and Jon's edits to them, each with a version and Undo. Rules: lib/gm-todo-rules.ts.
// JON ONLY: called from /api/gm/todo and /api/gm/board, which are requireAdmin('owner'). Nothing here sends anything.
import 'server-only'
import { guestSafety } from './gm-safety'
import { supabaseAdmin } from './supabase-admin'
import { readBoard, doneItem, reopenItem } from './gm-board'
import { patchItem } from './gm-desk'
import { etDay } from './gm-board-rules'
import { maskSecrets, LEGAL_PREFIX, LEGAL_IDS_KEY, readLegalIds } from './gm-desk-rules'
import { anthropicMessages, textOf } from './anthropic-call'
import { modelPairFor } from './ai-models'
import { budgetBlock } from './ai-budget'
import { getSettingFresh, setSetting } from './app-settings'
import { ownerEmail } from './access'
import {
  applyEve, eveHash, eveInput, eveOrder, readEve, EVE_PROMPT, EVE_RULES, EVE_MAX_ROWS, type EveRow,
  applyJonMeta, cleanTitle, dueForSection, emptyMeta, freshSubtasks, isKey, isTodoSection, lockFields, metaFromRow, metaRow, nextRepeat, placeTodo, undoMeta,
  type Given, type Proof, type Meta, type MetaChange, type TodoItem, eveEligible,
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

export async function metasFor(keys: string[]): Promise<Map<string, Meta>> {
  const out = new Map<string, Meta>()
  const db = supabaseAdmin()
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = check(await db.from('gm_todo_meta').select('*').in('key', keys.slice(i, i + 200)))
    for (const r of (data || []) as any[]) out.set(str(r.key), metaFromRow(r))
  }
  return out
}
export async function metaOf(key: string): Promise<Meta> {
  const { data } = check(await supabaseAdmin().from('gm_todo_meta').select('*').eq('key', key).maybeSingle())
  return data ? metaFromRow(data) : emptyMeta(key)
}
/** Save a meta row and its version. The write lands only if the row still has the updated_at we read. `extra` holds the
 *  migration 266 columns, written only when a caller sets them, so everything else works before it is applied. */
export async function saveMeta(before: Meta, next: Meta, changes: MetaChange[], by: string, extra: { given?: Given | null; looks_done?: Proof | null; kept?: string[] } = {}): Promise<Res<{ meta: Meta }>> {
  const db = supabaseAdmin()
  const at = nowIso()
  let r
  if (!before.updated_at) {
    r = await db.from('gm_todo_meta').insert({ ...metaRow(next), ...extra, updated_at: at }).select('*')
    if (r.error && /duplicate key/i.test(str(r.error.message))) return { ok: false, error: 'This changed on another screen. It has been reloaded.' }
  } else {
    r = await db.from('gm_todo_meta').update({ ...metaRow(next), ...extra, updated_at: at }).eq('key', before.key).eq('updated_at', before.updated_at).select('*')
  }
  check(r)
  if (!(r.data || []).length) return { ok: false, error: 'This changed on another screen. It has been reloaded.' }
  if (changes.length) check(await db.from('gm_todo_versions').insert({ key: before.key, by, changes }))
  return { ok: true, meta: metaFromRow((r.data as any[])[0]) }
}

/** The To-do rows: the board, with each row's stored fields on top. */
export async function readTodo(email: string) {
  const [b, safety] = await Promise.all([readBoard(email), guestSafety()])
  const keys = b.items.flatMap(i => [i.key, ...(i.kids || []).map(k => k.key)])
  let metas = new Map<string, Meta>(), notReady = false
  try { metas = await metasFor(keys) } catch (e) { if (e instanceof TodoNotReady) notReady = true; else throw e }
  const eve = notReady ? null : await getSettingFresh<any>(EVE_KEY, null).catch(() => null)
  return { ...b, items: placeTodo(b.items, metas) as TodoItem[], notReady, safety, eve: eve?.at ? { at: str(eve.at), picked: Number(eve.picked) || 0 } : null }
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
export async function doneTodo(email: string, key: unknown, members: { source: string; id: string }[], row: { title: string; due: string | null }): Promise<Res<{ next?: string; nextKey?: string }>> {
  if (!isKey(key)) return { ok: false, error: 'Bad item.', status: 400 }
  const meta = await metaOf(key)
  const r = await doneItem(email, members)
  if (!r.ok) return r
  if (!meta.repeat) return { ok: true }
  const day = nextRepeat(meta.repeat, row.due, etDay())
  const a = await addTask(row.title, 'week', email, { due: day, repeat: meta.repeat, subtasks: freshSubtasks(meta.subtasks), place: false })
  return a.ok ? { ok: true, next: day, nextKey: a.key } : { ok: false, error: 'Done, but the next one did not save: ' + a.error }
}

// ── Eve's order (piece B) ────────────────────────────────────────────────────────────────────────────────────────
export const EVE_KEY = 'gm_todo_eve'                // { hash, at, picked, changed } of the last run
const EVE_EVERY_MIN = 30                            // at most one paid call per half hour, and only when the list changed

/** Eve's guarded write: rank, rank_reason and ranked_at only, with a version (by 'Eve') that Undo can put back. */
async function saveEve(before: Meta, next: Meta, changes: MetaChange[]): Promise<boolean> {
  const db = supabaseAdmin()
  const at = nowIso()
  const row = { rank: next.rank, rank_reason: next.rank_reason, ranked_at: next.ranked_at, updated_at: at }
  const r = before.updated_at
    ? await db.from('gm_todo_meta').update(row).eq('key', before.key).eq('updated_at', before.updated_at).select('key')
    : await db.from('gm_todo_meta').insert({ key: before.key, ...row }).select('key')
  if (r.error || !(r.data || []).length) return false        // Jon changed it at the same moment: his edit wins, Eve tries next run
  check(await db.from('gm_todo_versions').insert({ key: before.key, by: 'Eve', changes }))
  return true
}

/**
 * Eve orders the open To-do rows. Reads only title, section and due date; leaves out legal and private rows and the
 * "old items" fold; runs in the desk's own AI lane (gm-desk-sort) and budget; calls the model only when the list changed
 * (or Jon asks). Writes rank and reason only, never a row whose order Jon set. Never closes, sends or assigns.
 */
export async function eveRun(opts: { by: string; force?: boolean }): Promise<Res<{ skipped?: string; picked?: number; changed?: number }>> {
  const b = await readBoard(ownerEmail())
  const rows0 = b.items.filter(i => !i.kids?.length && isKey(i.key) && i.section !== 'old' && i.source !== 'loop' && !i.title.startsWith(LEGAL_PREFIX))
  // Legal rows Jon marked by hand (gm_desk_legal_ids, PR 640) keep their own titles and private:false, so the checks
  // below would miss them: read the list first, and fail closed (no model call) if it cannot be read.
  const legal = await readLegalIds(() => supabaseAdmin().from('app_settings').select('value').eq('key', LEGAL_IDS_KEY).limit(1))
  if (!legal) return { ok: false, error: 'Could not read the legal list. Eve did not run.' }
  // Private and legal desk rows are never read, ranked or mentioned (checked on the row itself, not only its title),
  // including desk rows joined to a card or agent ask.
  const deskIds = Array.from(new Set(rows0.flatMap(r => [...(r.source === 'desk' ? [r.id] : []), ...r.also.filter(m => m.source === 'desk').map(m => m.id)])))
  const priv = new Set<string>()
  for (let i = 0; i < deskIds.length; i += 200) {
    const { data, error } = await supabaseAdmin().from('gm_desk_items').select('id').in('id', deskIds.slice(i, i + 200)).eq('private', true)
    if (error) return { ok: false, error: 'Could not check for private rows.' }
    for (const r of (data || []) as any[]) priv.add(str(r.id))
  }
  const rows = eveEligible(rows0, priv, legal).slice(0, EVE_MAX_ROWS)
  const input: EveRow[] = rows.map(r => ({ key: r.key, section: r.section, due: r.due, title: maskSecrets(r.title) }))
  const text = eveInput(input)
  const hash = eveHash(EVE_RULES + '\n' + text)
  const last = await getSettingFresh<any>(EVE_KEY, {})
  const lastAt = Date.parse(str(last?.at))
  if (!opts.force) {
    if (last?.hash === hash) return { ok: true, skipped: 'nothing changed' }
    if (Number.isFinite(lastAt) && Date.now() - lastAt < EVE_EVERY_MIN * 60_000) return { ok: true, skipped: 'ran recently' }
  }
  if (!rows.length) return { ok: true, skipped: 'nothing open' }
  const key = process.env.ANTHROPIC_API_KEY
  if (!key) return { ok: false, error: 'The AI key is not set.' }
  if (await budgetBlock('gm-desk-sort').catch(() => null)) return { ok: true, skipped: 'AI budget reached' }
  const { model, fallback } = await modelPairFor('gm-desk-sort')
  const r = await anthropicMessages(key, { model, max_tokens: 3000, system: EVE_PROMPT, messages: [{ role: 'user', content: 'Today: ' + etDay() + '\n' + text }] }, fallback, 'gm-desk-sort')
  if (!r.ok) return { ok: false, error: 'Eve could not be reached just now.' }
  const picks = eveOrder(readEve(textOf(r.data), new Set(rows.map(x => x.key))), input, etDay()).map(p => ({ ...p, reason: maskSecrets(p.reason) }))
  if (!picks.length) return { ok: false, error: 'Eve gave no usable order.' }
  const byKey = new Map(picks.map(p => [p.key, p]))
  const metas = await metasFor(rows.map(x => x.key))
  const now = nowIso()
  let changed = 0
  for (const row of rows) {
    const before = metas.get(row.key) || emptyMeta(row.key)
    const a = applyEve(before, byKey.get(row.key) || null, now)
    if (!a.ok) continue
    if (await saveEve(before, a.next, a.changes)) changed++
  }
  await setSetting(EVE_KEY, { hash, at: now, picked: picks.length, changed, by: opts.by }).catch(() => {})
  return { ok: true, picked: picks.length, changed }
}

/**
 * Undo of Done on a repeating row: the new copy goes (only if nobody touched it since it was made) and the old row
 * opens again with its ticks. Nothing is deleted: the copy is marked dropped, with a version.
 */
export async function undoRepeat(email: string, nextKey: unknown, members: { source: string; id: string }[]): Promise<Res> {
  if (!isKey(nextKey) || !str(nextKey).startsWith('desk:')) return { ok: false, error: 'Bad item.', status: 400 }
  const id = str(nextKey).slice(5)
  const { data: it, error } = await supabaseAdmin().from('gm_desk_items').select('id,kind,status,created_at,updated_at,source_key').eq('id', id).maybeSingle()
  if (error || !it) return { ok: false, error: 'The next copy is gone.' }
  const row = it as any
  const untouched = row.kind === 'task' && str(row.source_key).startsWith('todo:') && row.status === 'open' && Math.abs(Date.parse(row.updated_at) - Date.parse(row.created_at)) < 5000
  const vs = await todoVersions(nextKey)
  if (!untouched || vs.length > 0) return { ok: false, error: 'The next copy was changed since. Close it by hand if you do not want it.' }
  const d = await patchItem(id, { status: 'no' }, 'jon', email)
  if (!d.ok) return { ok: false, error: d.why }
  return reopenItem(email, members)
}
