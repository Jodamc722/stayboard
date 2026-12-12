// ROLE AND MARKET PRESETS — the server side (Jon, 2026-12-12). The rules and the reasons are in lib/boards-presets-rules.ts.
//
// Only an admin sets a preset: a superadmin, or an app_users row with role 'admin'. The preset lives on the person's
// My board (boards.settings.preset), written here and nowhere else: lib/boards-rules cleanSettings carries the stored
// one over on every other write and ignores one a request sends, so a person cannot change their own role or markets.
//
// applyPreset is IDEMPOTENT: the same role and markets again changes nothing (not even who set it or when), so the lead
// can run the seed twice, from a script or the Team presets screen, without moving anything.
//   - no My board yet: one is made, already set up, with the role's areas and the role's sources (email only when the
//     person has connected Google; money never), and the preset;
//   - a My board: the preset is set, the role's missing areas are added after theirs (none is taken away, so no card
//     loses its area), and when the preset is new or changed the role's sources are turned on (never off).
// No card is written here: the next hourly run (or the person's Check now) fills the board.
import 'server-only'
import { supabaseAdmin } from './supabase-admin'
import { accessForEmail, hideUsers, isSuperadmin } from './access'
import { roster } from './mentions'
import { DEFAULT_NAME, DEFAULT_SETTINGS, cleanAreas, cleanSettings, type BoardSettings } from './boards-rules'
import { cleanMarkets, cleanPreset, mergeAreaNames, presetSources, roleDef, samePreset, type Market, type Preset, type PresetRole } from './boards-presets-rules'

const str = (v: any): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const low = (v: any) => str(v).trim().toLowerCase()
const nowIso = () => new Date().toISOString()
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

/** May this person set presets: a superadmin, or an active app_users row with role 'admin'. */
export async function maySetPresets(email: string): Promise<boolean> {
  const e = low(email)
  if (!e) return false
  if (isSuperadmin(e)) return true
  const a = await accessForEmail(e).catch(() => null)
  return a?.role === 'admin'
}
/** The name shown under the preset: "Set by Jon". */
async function nameOf(email: string): Promise<string> {
  if (isSuperadmin(email)) return 'Jon'
  const { data } = await supabaseAdmin().from('app_users').select('profile').eq('email', low(email)).maybeSingle()
  const n = str((data as any)?.profile?.name || (data as any)?.profile?.full_name).trim()
  return (n.split(/\s+/)[0] || low(email).split('@')[0]).slice(0, 40)
}

export type PresetResult = { ok: true; created: boolean; changed: boolean; preset: Preset | null } | { ok: false; error: string }

/**
 * Set (or, with no role, clear) one person's preset. `adminEmail` is checked here, whoever calls: the API route and a
 * seed script go through the same door.
 */
export async function applyPreset(adminEmail: string, personEmail: string, inp: { role?: any; markets?: any }, retried = false): Promise<PresetResult> {
  const admin = low(adminEmail)
  const person = low(personEmail)
  if (!(await maySetPresets(admin))) return { ok: false, error: 'Only an admin can set team presets.' }
  if (!EMAIL.test(person)) return { ok: false, error: 'That is not an email address.' }
  if (!isSuperadmin(person) && !(await accessForEmail(person).catch(() => null))) return { ok: false, error: person + ' is not an active Lighthouse login.' }
  const clearing = inp.role == null || str(inp.role).trim() === ''
  const role = roleDef(inp.role)
  const markets: Market[] = cleanMarkets(inp.markets)
  if (!clearing && !role) return { ok: false, error: 'Pick a role.' }
  if (!clearing && !markets.length) return { ok: false, error: 'Pick at least one market.' }

  const sb = supabaseAdmin()
  const cols = 'id,areas,settings'
  const { data: have, error } = await sb.from('boards').select(cols).eq('kind', 'personal').eq('owner_email', person).maybeSingle()
  if (error) return { ok: false, error: 'The boards could not be read. Try again in a moment.' }
  const prevSettings: Partial<BoardSettings> = (have as any)?.settings && typeof (have as any).settings === 'object' ? (have as any).settings : {}
  const prevPreset = cleanPreset(prevSettings.preset)

  if (clearing) {
    if (!have || !prevPreset) return { ok: true, created: false, changed: false, preset: null }
    // Areas and sources stay as they are: only the role's market cards stop (the next run closes them).
    const settings = cleanSettings({ ...prevSettings, preset: null }, prevSettings, { preset: true })
    const r = await sb.from('boards').update({ settings, updated_at: nowIso() }).eq('id', (have as any).id)
    return r.error ? { ok: false, error: 'Could not save. Try again in a moment.' } : { ok: true, created: false, changed: true, preset: null }
  }
  const want = { role: role!.key as PresetRole, markets }
  if (have && samePreset(prevPreset, want) && prevSettings.setupDone === true) return { ok: true, created: false, changed: false, preset: prevPreset }

  const preset: Preset = { ...want, setBy: admin, setByName: await nameOf(admin), setAt: nowIso() }
  const { data: tok } = await sb.from('google_tokens').select('user_email').eq('user_email', person).maybeSingle()
  const sources = presetSources(want.role, !!tok)
  if (!have) {
    const row = {
      kind: 'personal', owner_email: person, name: DEFAULT_NAME,
      areas: cleanAreas(mergeAreaNames([], want.role)),
      settings: cleanSettings({ setupDone: true, rollover: true, summaries: true, money: false, ...sources, preset }, DEFAULT_SETTINGS, { preset: true }),
      updated_at: nowIso(),
    }
    const r = await sb.from('boards').insert(row).select('id').single()
    if (!r.error) return { ok: true, created: true, changed: true, preset }
    // The person made their board a moment ago (the one-personal-board index): set the preset on it instead.
    if ((r.error as any).code !== '23505' || retried) return { ok: false, error: 'Could not make the board. Try again in a moment.' }
    return applyPreset(admin, person, inp, true)
  }
  // An existing board: their areas stay, the role's missing ones are added; sources turn on only when the preset moved.
  const areasNow = cleanAreas((have as any).areas)
  const names = mergeAreaNames(areasNow, want.role)
  const areas = cleanAreas([...areasNow, ...names.slice(areasNow.length).map(n => ({ name: n }))])
  const moved = !samePreset(prevPreset, want)
  const settings = cleanSettings({ ...prevSettings, setupDone: true, ...(moved ? sources : {}), preset: moved ? preset : prevPreset }, prevSettings, { preset: true })
  const r = await sb.from('boards').update({ areas, settings, updated_at: nowIso() }).eq('id', (have as any).id)
  if (r.error) return { ok: false, error: 'Could not save. Try again in a moment.' }
  return { ok: true, created: false, changed: true, preset: settings.preset || null }
}

export type TeamRow = { email: string; name: string; appRole: string | null; hasBoard: boolean; setupDone: boolean; preset: Preset | null }
/** Active team members (the VR business, as the mentions roster has them) with their board and preset. Admins only. */
export async function listPresets(adminEmail: string): Promise<{ ok: true; people: TeamRow[] } | { ok: false; error: string }> {
  if (!(await maySetPresets(adminEmail))) return { ok: false, error: 'Only an admin can see team presets.' }
  const people = hideUsers(await roster())
  if (!people.length) return { ok: true, people: [] }
  const emails = people.map(p => p.email)
  const boards = new Map<string, any>()
  for (let i = 0; i < emails.length; i += 100) {
    const { data, error } = await supabaseAdmin().from('boards').select('owner_email,settings').eq('kind', 'personal').in('owner_email', emails.slice(i, i + 100))
    if (error) return { ok: false, error: 'The boards could not be read. Try again in a moment.' }
    for (const b of (data || []) as any[]) boards.set(low(b.owner_email), b)
  }
  const rows: TeamRow[] = people.map(p => {
    const b = boards.get(p.email)
    const s = b?.settings && typeof b.settings === 'object' ? b.settings : {}
    return { email: p.email, name: p.name, appRole: p.role ?? null, hasBoard: !!b, setupDone: s.setupDone === true, preset: cleanPreset(s.preset) }
  })
  return { ok: true, people: rows.sort((a, b) => a.name.localeCompare(b.name)) }
}
