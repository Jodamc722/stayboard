// THE MANAGER'S TEAM TOOLS (Jon, 2026-12-09):
//   "allow roles to determine onboarding path, first few cleans must be inspected and auto assigned to
//    supervisor with note training inspection. Also need to be able to reset a quiz if we need to do
//    retraining, a place to track their access to units, also a way to see this all in logs and be able
//    to select / download shirt size for ordering."
//
// ROLE PATHS. Which lessons a role takes is already decided module by module (lib/training-modules: each
// module lists its roles). What a role path adds here: which apps that role must set up, and how many of
// their first departure cleans a supervisor inspects (housekeeping: 3 by default). Kept in app_settings
// `onboarding_paths`, edited on Training → Course → Role paths.
//
// QUIZ RESET re-opens lessons without logging an issue and without an email: the lesson and its quiz must
// be done again on their page. (Retraining with an issue and an email stays on the Record tab.)
//
// ACCESS (migration 189) is what a person HOLDS — a key, a fob, a garage remote, a building app — never a
// code or a password. Returning closes the row and keeps it.
//
// THE LOG is team_activity across everyone, newest first, with the person's name: everything the portal and
// the managers record (lessons, quizzes, sign-off, about, documents, access, resets, training inspections).
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { getSetting, getSettingFresh, setSetting } from './app-settings'
import { personByKey, listPeople } from './training'

import { roleOf, type Role } from './team-roles'
export type Track = Role
export type AppKey = 'homebase' | 'breezeway' | 'slack' | 'lighthouse'
export const APP_KEYS: AppKey[] = ['homebase', 'breezeway', 'slack', 'lighthouse']
export type Path = { apps: AppKey[]; inspectFirst: number }
const FIELD_APPS: AppKey[] = ['homebase', 'breezeway', 'slack', 'lighthouse']
const OFFICE_APPS: AppKey[] = ['homebase', 'slack', 'lighthouse']
export const PATH_DEFAULTS: Record<Track, Path> = {
  housekeeper: { apps: FIELD_APPS, inspectFirst: 3 },
  supervisor: { apps: FIELD_APPS, inspectFirst: 0 },
  ops_manager: { apps: FIELD_APPS, inspectFirst: 0 },
  maintenance: { apps: FIELD_APPS, inspectFirst: 0 },
  field_coordinator: { apps: FIELD_APPS, inspectFirst: 0 },
  ccs: { apps: OFFICE_APPS, inspectFirst: 0 },
  ccs_manager: { apps: OFFICE_APPS, inspectFirst: 0 },
}
/** Paths saved before 12-14 are keyed by the old tracks; read them as the role they map to. */
const LEGACY_PATH_KEY: Partial<Record<Track, string>> = { housekeeper: 'housekeeping', supervisor: 'ops', ops_manager: 'ops', field_coordinator: 'ops', ccs: 'ccs_admin', ccs_manager: 'ccs_admin' }
const KEY = 'onboarding_paths'
const str = (v: any) => (v == null ? '' : String(v))
const clean = (v: any, max: number) => str(v).replace(/\s+/g, ' ').trim().slice(0, max)
const ymdET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const isMissing = (e: any) => /does not exist|schema cache|42P01|42703|PGRST20[45]/i.test(str(e?.message || e))

function normPath(raw: any, d: Path): Path {
  const apps = Array.isArray(raw?.apps) ? APP_KEYS.filter(a => raw.apps.indexOf(a) >= 0) : d.apps
  const n = Number(raw?.inspectFirst)
  return { apps: apps.length ? apps : d.apps, inspectFirst: Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n))) : d.inspectFirst }
}
export async function getPaths(fresh = false): Promise<Record<Track, Path>> {
  const raw = await (fresh ? getSettingFresh : getSetting)<Record<string, any>>(KEY, {})
  const out = {} as Record<Track, Path>
  for (const t of Object.keys(PATH_DEFAULTS) as Track[]) out[t] = normPath(raw?.[t] ?? (LEGACY_PATH_KEY[t] ? raw?.[LEGACY_PATH_KEY[t]!] : undefined), PATH_DEFAULTS[t])
  return out
}
export async function savePath(track: string, inp: any, by: string): Promise<{ ok: boolean; error?: string; paths?: Record<Track, Path> }> {
  track = roleOf(track) || track
  if (!(track in PATH_DEFAULTS)) return { ok: false, error: 'Which role?' }
  const cur = await getPaths(true)
  const next = { ...cur, [track]: normPath({ ...cur[track as Track], ...inp }, PATH_DEFAULTS[track as Track]) }
  const r = await setSetting(KEY, next, by)
  return r.ok ? { ok: true, paths: next } : { ok: false, error: r.error }
}

async function log(personKey: string, kind: string, detail: Record<string, any>, by: string | null) {
  try { await supabaseAdmin().from('team_activity').insert({ person_key: personKey, kind, detail, by }) } catch { /* trail only */ }
}

// ---------------------------------------------------------------- quiz / lesson reset (no issue, no email)
export async function resetLessons(personKey: string, itemIds: string[], by: string): Promise<{ ok: boolean; error?: string; reset?: number }> {
  const p = await personByKey(personKey)
  if (!p) return { ok: false, error: 'That person is not on file.' }
  const ids = Array.from(new Set((itemIds || []).map(str).filter(Boolean)))
  if (!ids.length) return { ok: false, error: 'Pick a lesson to reset.' }
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  const due = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10)
  let reset = 0
  for (const id of ids) {
    const { data: have } = await db.from('training_assignments').select('id,round').eq('item_id', id).eq('person_key', p.key).maybeSingle()
    const r = have
      ? await db.from('training_assignments').update({ completed_at: null, completed_lang: null, completed_via: null, assigned_at: now, assigned_by: by, due_on: due, reason: 'reset', round: (Number((have as any).round) || 1) + 1 }).eq('id', (have as any).id)
      : await db.from('training_assignments').insert({ item_id: id, person_key: p.key, assigned_by: by, assigned_at: now, due_on: due, reason: 'reset' })
    if (!r.error) reset++
  }
  await log(p.key, 'reset', { items: ids }, by)
  return { ok: true, reset }
}

// ---------------------------------------------------------------- access
export const ACCESS_KINDS = ['key', 'fob', 'garage', 'lockbox', 'app', 'smartlock', 'other'] as const
export type AccessRow = { id: string; personKey: string; kind: string; place: string; label: string | null; givenOn: string; givenBy: string | null; returnedOn: string | null; returnedBy: string | null; note: string | null }
const accessOf = (r: any): AccessRow => ({ id: str(r.id), personKey: str(r.person_key), kind: str(r.kind), place: str(r.place), label: r.label ?? null, givenOn: str(r.given_on), givenBy: r.given_by ?? null, returnedOn: r.returned_on ?? null, returnedBy: r.returned_by ?? null, note: r.note ?? null })
export async function accessFor(personKey: string | null): Promise<{ ok: boolean; rows: AccessRow[]; error?: string }> {
  let q = supabaseAdmin().from('team_access').select('*').order('returned_on', { ascending: true, nullsFirst: true }).order('given_on', { ascending: false }).limit(500)
  if (personKey) q = q.eq('person_key', personKey)
  const { data, error } = await q
  if (error) return { ok: false, rows: [], error: isMissing(error) ? 'Run migration 189 in Supabase first.' : error.message }
  return { ok: true, rows: ((data || []) as any[]).map(accessOf) }
}
// A code or password typed into a label or note is refused: this list is what they hold, not the secret.
const looksSecret = (s: string) => /\b(code|pin|password|pass|pw)\b\s*[:#=]?\s*\S*\d{3,}/i.test(s) || /^\s*\d{4,8}\s*$/.test(s)
export async function addAccess(inp: { personKey: string; kind: string; place: string; label?: string; givenOn?: string; note?: string }, by: string): Promise<{ ok: boolean; error?: string }> {
  const p = await personByKey(str(inp.personKey))
  if (!p) return { ok: false, error: 'That person is not on file.' }
  const kind = (ACCESS_KINDS as readonly string[]).indexOf(inp.kind) >= 0 ? inp.kind : 'other'
  const place = clean(inp.place, 120), label = clean(inp.label, 120), note = clean(inp.note, 300)
  if (!place) return { ok: false, error: 'Which building or unit?' }
  if (looksSecret(label) || looksSecret(note)) return { ok: false, error: 'Leave codes and passwords out. Write what they hold, like "Key #14" or "Fob 2231".' }
  const givenOn = /^\d{4}-\d{2}-\d{2}$/.test(str(inp.givenOn)) ? str(inp.givenOn) : ymdET()
  const { error } = await supabaseAdmin().from('team_access').insert({ person_key: p.key, kind, place, label: label || null, given_on: givenOn, given_by: by, note: note || null })
  if (error) return { ok: false, error: isMissing(error) ? 'Run migration 189 in Supabase first.' : error.message }
  await log(p.key, 'access', { kind, place, label: label || null, given: true }, by)
  return { ok: true }
}
export async function returnAccess(id: string, by: string, undo = false): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('team_access').select('*').eq('id', str(id)).maybeSingle()
  if (error || !data) return { ok: false, error: error?.message || 'Not found.' }
  const r = accessOf(data)
  const { error: e2 } = await db.from('team_access').update(undo ? { returned_on: null, returned_by: null } : { returned_on: ymdET(), returned_by: by }).eq('id', r.id)
  if (e2) return { ok: false, error: e2.message }
  await log(r.personKey, 'access', { kind: r.kind, place: r.place, label: r.label, returned: !undo }, by)
  return { ok: true }
}

// ---------------------------------------------------------------- the team log
export type LogRow = { at: string; personKey: string; name: string; kind: string; detail: any; by: string | null }
export async function teamLog(opts: { days?: number; person?: string | null; kinds?: string[] | null; limit?: number }): Promise<{ ok: true; rows: LogRow[]; titles: Record<string, string> }> {
  const db = supabaseAdmin()
  const since = new Date(Date.now() - Math.max(1, Math.min(365, opts.days || 30)) * 864e5).toISOString()
  let q = db.from('team_activity').select('person_key,kind,detail,by,at').gte('at', since).order('at', { ascending: false }).limit(Math.min(3000, opts.limit || 1500))
  if (opts.person) q = q.eq('person_key', opts.person)
  if (opts.kinds && opts.kinds.length) q = q.in('kind', opts.kinds)
  const [{ data }, people, { data: items }] = await Promise.all([q, listPeople().catch(() => []), db.from('training_items').select('id,title_en')])
  const nameOf: Record<string, string> = {}
  for (const p of people) nameOf[p.key] = p.name
  const titles: Record<string, string> = {}
  for (const i of (items || []) as any[]) titles[str(i.id)] = str(i.title_en)
  return { ok: true, titles, rows: ((data || []) as any[]).map(r => ({ at: str(r.at), personKey: str(r.person_key), name: nameOf[str(r.person_key)] || str(r.person_key).replace(/^crew:/, ''), kind: str(r.kind), detail: r.detail || {}, by: r.by ?? null })) }
}

// ---------------------------------------------------------------- shirts
export type ShirtRow = { key: string; name: string; market: string | null; track: string | null; size: string | null }
export async function shirtList(): Promise<{ ok: true; rows: ShirtRow[] }> {
  const { data } = await supabaseAdmin().from('training_people').select('key,name,market,role_track,active,about,email').order('name')
  const isTest = (p: any) => /^test\b/i.test(str(p.name)) || /\+[^@]*test[^@]*@/i.test(str(p.email))
  return {
    ok: true,
    rows: ((data || []) as any[]).filter(p => p.active !== false && p.role_track && !isTest(p))
      .map(p => ({ key: str(p.key), name: str(p.name), market: p.market ?? null, track: roleOf(p.role_track), size: str(p.about?.shirt) || null })),
  }
}
