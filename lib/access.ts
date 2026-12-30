// Central access control for StayBoard. Roles: 'admin' (full app + user management) and 'member'.
// 2026-08-04: permission LEVELS. Each user points at a DB role (app_users.access_role → app_roles)
// that assigns off/view/edit/full per tab (lib/features.ts). Legacy workspace + features columns
// remain the fail-open fallback (pre-migration-021, missing table, or transient errors), and
// features[key] === false is still honored as a per-person hard-off on top of the role.
// FAIL-OPEN by design so a missing/empty table or a transient error never locks anyone out,
// and the hardcoded SUPERADMIN can never be locked out.
import 'server-only'
import { NextResponse } from 'next/server'
import { createClient } from './supabase-server'
import { supabaseAdmin } from './supabase-admin'
import { normWorkspace, type Workspace, type Level, type RoleDef, levelsForRole, legacyLevels, landingFor, atLeast, workspaceDef, FEATURES, applyHandPicked } from './features'
import { gardenLevels, gardenLanding, gardenMax, GARDEN_ALL_FULL, type GLevel } from './garden/pages'

export type Role = 'admin' | 'member'
export type Access = {
  user: any; email: string | null; role: Role | null; allowed: boolean; bootstrap: boolean
  features: Record<string, boolean>
  workspace: Workspace
  profile: Record<string, any>
  prefs: Record<string, any>
  accessRole: string | null                 // app_roles.key this user is assigned to (null = legacy)
  levels: Record<string, Level>             // resolved per-feature level for THIS user
  landing: string
  // BUSINESS UNITS (migration 118). One login, two businesses: which ones this person may enter,
  // and — separately — what their hotel role lets them do page by page. null = not on the hotel.
  businesses: ('vr' | 'garden')[]
  garden: GardenAccess | null
}
export type GardenAccess = { role: string; roleLabel: string; levels: Record<string, GLevel>; landing: string }

// SUPERADMINS: hardcoded full-access owners who can never be locked out, and who need NO app_users row — the checks
// below short-circuit before app_users is ever read. Because they have no row, they do not appear in any list that
// reads app_users (the Users page, the directory, the garden team).
const SUPERADMINS = ['jon@stay-hospitality.com', 'jodamc722@gmail.com']
const SUPERADMIN = SUPERADMINS[0]   // the owner's primary login (unchanged references)
// HIDDEN: never shown anywhere a person could see them — not in the user list, the directory, or the activity log.
// A hidden superadmin leaves no trace in the team's view of who exists or what they did (Jon, 2026-11-13).
const HIDDEN_EMAILS = ['jodamc722@gmail.com']
// SUPER SUPER ADMIN / ROOT (Jon, 2026-11-13: "only jodamc722@gmail.com has super super admin and can never be removed
// ever"). The ultimate owner: full access that no account — not even the other superadmin — can ever disable, delete,
// demote or overwrite. It is hardcoded here, so it exists whether or not any database row does, and the user-management
// API refuses every write that targets it.
const ROOT = 'jodamc722@gmail.com'
/** The one account that can never be removed, demoted or disabled by anyone. */
export function isRoot(email: string | null | undefined): boolean {
  return String(email || '').toLowerCase().trim() === ROOT
}
/** Should this email be scrubbed from every list and log a person could read? */
export function isHidden(email: string | null | undefined): boolean {
  return HIDDEN_EMAILS.includes(String(email || '').toLowerCase().trim())
}
/** Strip hidden users from a list of rows (each with an `email`), for anything a person could open. */
export function hideUsers<T extends { email?: string | null }>(rows: T[]): T[] {
  return (rows || []).filter(r => !isHidden(r?.email))
}

const ALL_FULL = (): Record<string, Level> => {
  const out: Record<string, Level> = {}
  for (const f of FEATURES) out[f.key] = 'full'
  return out
}

const base = (over: Partial<Access>): Access => ({
  user: null, email: null, role: null, allowed: false, bootstrap: false,
  features: {}, workspace: 'gm', profile: {}, prefs: {},
  accessRole: null, levels: {}, landing: '/', businesses: [], garden: null, ...over,
})

// ---- app_roles cache (60s, per server instance). Fail-open: null = table missing/error. ----
let _rolesAt = 0
let _rolesVal: RoleDef[] | null = null
export async function getRoles(): Promise<RoleDef[] | null> {
  if (Date.now() - _rolesAt < 60_000) return _rolesVal
  try {
    const sb = supabaseAdmin()
    const { data, error } = await sb.from('app_roles').select('*').order('sort', { ascending: true })
    _rolesAt = Date.now()
    _rolesVal = error || !Array.isArray(data) ? null : (data as any as RoleDef[])
  } catch { _rolesAt = Date.now(); _rolesVal = null }
  return _rolesVal
}
export function bustRolesCache() { _rolesAt = 0 }

// Resolve levels + landing for a user row given the (possibly null) roles list.
export function resolveLevels(row: { role?: string | null; access_role?: string | null; workspace?: string | null; features?: any },
  roles: RoleDef[] | null): { levels: Record<string, Level>; landing: string; accessRole: string | null } {
  const features = (row.features && typeof row.features === 'object') ? row.features : null
  // An admin has everything — except the hand-picked features, which stay per person (lib/features).
  if (row.role === 'admin') return { levels: applyHandPicked(ALL_FULL(), features), landing: '/command', accessRole: 'admin' }
  const roleDef = roles && row.access_role ? roles.find(r => r.key === row.access_role) || null : null
  if (roleDef) {
    const levels = levelsForRole(roleDef, features)
    return { levels, landing: landingFor(levels, roleDef.landing), accessRole: roleDef.key }
  }
  // Legacy fallback: workspace bundle (allowed pages = full, like before levels existed).
  const ws = normWorkspace(row.workspace)
  const levels = legacyLevels(ws, features)
  return { levels, landing: landingFor(levels, workspaceDef(ws).landing), accessRole: null }
}


// ---- Business units (migration 118) ------------------------------------------------------------
// The hotel's roles live in garden_roles, cached like app_roles. null = table missing (pre-118).
let _gRolesAt = 0
let _gRolesVal: any[] | null = null
export async function getGardenRoles(): Promise<any[] | null> {
  if (Date.now() - _gRolesAt < 60_000) return _gRolesVal
  try {
    const { data, error } = await supabaseAdmin().from('garden_roles').select('*').order('sort', { ascending: true })
    _gRolesAt = Date.now()
    _gRolesVal = error || !Array.isArray(data) ? null : data
  } catch { _gRolesAt = Date.now(); _gRolesVal = null }
  return _gRolesVal
}
export function bustGardenRolesCache() { _gRolesAt = 0 }

const OWNER_UNITS = () => ({ businesses: ['vr', 'garden'] as ('vr' | 'garden')[], garden: { role: 'gm', roleLabel: 'General manager', levels: GARDEN_ALL_FULL(), landing: '/garden' } as GardenAccess })

/** The hotel side of one app_users row. garden_role decides; before 118, the old per-person key. */
export function resolveGarden(row: any, gRoles: any[] | null): GardenAccess | null {
  const key = typeof row?.garden_role === 'string' && row.garden_role ? row.garden_role : null
  if (key && gRoles) {
    const def = gRoles.find(r => r.key === key)
    if (!def) return null
    const levels = gardenLevels(def.perms)
    return { role: def.key, roleLabel: def.label, levels, landing: gardenLanding(levels, def.landing) }
  }
  if (row?.garden_role === undefined) {
    const lv = String(row?.features?.garden || '').toLowerCase()
    if (['view', 'edit', 'full'].includes(lv)) { const levels = gardenLevels(Object.fromEntries(Object.keys(GARDEN_ALL_FULL()).map(k => [k, lv]))); return { role: 'legacy', roleLabel: 'Hand-picked', levels, landing: '/garden' } }
  }
  return null
}
export const hasVr = (row: any) => !Array.isArray(row?.businesses) || row.businesses.includes('vr')
const unitsOf = (row: any, g: GardenAccess | null): ('vr' | 'garden')[] => [...(hasVr(row) ? ['vr' as const] : []), ...(g ? ['garden' as const] : [])]
async function withUnits(row: any, r: { levels: Record<string, Level>; landing: string; accessRole: string | null }) {
  const g = resolveGarden(row, await getGardenRoles())
  const levels = { ...r.levels }
  let landing = r.landing
  if (!hasVr(row)) {
    // Hotel-only: nothing on the VR side, whatever the VR role or legacy workspace would say.
    for (const f of FEATURES) levels[f.key] = 'off'
    landing = g ? g.landing : '/no-access'
  }
  levels.garden = (g ? gardenMax(g.levels) : 'off') as Level
  return { levels, landing, accessRole: r.accessRole, garden: g }
}

export async function getAccess(): Promise<Access> {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return base({})
  const email = String(user.email || '').toLowerCase()
  if (isSuperadmin(email)) return base({ user, email, role: 'admin', allowed: true, workspace: 'admin', accessRole: 'admin', levels: ALL_FULL(), landing: '/command', ...OWNER_UNITS() })
  try {
    const sb = supabaseAdmin()
    // select('*') so optional columns (workspace/profile/prefs/access_role) are read when present
    // and simply absent when their migration hasn't run yet.
    const { data, error } = await sb.from('app_users').select('*').eq('email', email).maybeSingle()
    if (error) {
      // FAIL CLOSED (2026-08-29 security audit). This used to grant full admin on any read error —
      // a transient Supabase blip promoted whoever hit it next to app-wide admin. Deny instead;
      // the superadmin still gets in so an outage never locks the owner out of his own tool.
      if (isSuperadmin(email)) return base({ user, email, role: 'admin', allowed: true, bootstrap: true, levels: ALL_FULL() })
      return base({ user, email })
    }
    if (!data) {
      // BOOTSTRAP only on a PROVEN empty allowlist (2026-09-28 audit, B-3). A failed or timed-out
      // count comes back as { count: null, error } — it used to read as "empty" and hand a stranger
      // every feature at full. Same rule as middleware.ts: an error is a no.
      const { count, error: countErr } = await sb.from('app_users').select('email', { count: 'exact', head: true }).eq('status', 'active')
      if (!countErr && count === 0) return base({ user, email, role: 'member', allowed: true, bootstrap: true, levels: ALL_FULL() })
      return base({ user, email })
    }
    if (data.status !== 'active') return base({ user, email })
    const features = (data.features && typeof data.features === 'object') ? data.features as Record<string, boolean> : {}
    const role: Role = data.role === 'admin' ? 'admin' : 'member'
    const roles = await getRoles()
    const { levels, landing, accessRole, garden } = await withUnits(data as any, resolveLevels(data as any, roles))
    return base({
      user, email, role, allowed: true, features,
      workspace: role === 'admin' ? 'admin' : normWorkspace((data as any).workspace),
      profile: ((data as any).profile && typeof (data as any).profile === 'object') ? (data as any).profile : {},
      prefs: ((data as any).prefs && typeof (data as any).prefs === 'object') ? (data as any).prefs : {},
      accessRole, levels, landing, businesses: unitsOf(data as any, garden), garden,
    })
  } catch {
    // FAIL CLOSED, same reasoning as the read-error path above.
    if (isSuperadmin(email)) return base({ user, email, role: 'admin', allowed: true, bootstrap: true, levels: ALL_FULL() })
    return base({ user, email })
  }
}

/** The owner's primary login, for server jobs that read his own board with no session (GM desk To-do, Eve's order). */
export const ownerEmail = (): string => SUPERADMIN

export function isSuperadmin(email: string | null | undefined): boolean {
  return SUPERADMINS.includes(String(email || '').toLowerCase().trim())
}

/**
 * READ EVERYTHING (Jon, 2026-12-11: "Give eric access read everything in the app"). True for the owner, and for a person
 * whose own app_users.features.read_all is true (set on /users by the owner only; no role can grant it). It opens the
 * READ side of owner-only gates: page views and GET handlers. Every write keeps its isSuperadmin / requireAdmin('owner')
 * check. Never used for /private, the vault, integration connects or root invites.
 */
export function canReadAll(access: Pick<Access, 'email' | 'features' | 'allowed'> | null | undefined): boolean {
  if (!access) return false
  if (isSuperadmin(access.email)) return true
  return !!access.allowed && (access.features as any)?.read_all === true
}

/**
 * The same resolution as getAccess(), but for a caller that has NO browser session — today that is
 * Telegram (lib/eve/telegram.ts), tomorrow anything else that authenticates a person some other way.
 *
 * TWO DELIBERATE DIFFERENCES FROM getAccess(), both in the same direction:
 *
 *  1. FAIL-CLOSED. Everywhere above, a missing row or a dead table resolves to MORE access, because
 *     locking a signed-in employee out of a board is worse than showing them one. That trade does
 *     not survive the trip off-platform: here the caller proved nothing to Supabase, so anything
 *     other than an active app_users row returns null and the bridge refuses to answer. A database
 *     blip must never turn an unknown Telegram handle into a manager.
 *
 *  2. NO BOOTSTRAP. The "allowlist is empty, let the first person in" path exists so a fresh
 *     install is usable. An empty allowlist reached from a chat app is just an open door.
 *
 * The caller is responsible for having verified WHICH email this is. This function only decides
 * what that email is allowed to see.
 */
export async function accessForEmail(email: string | null | undefined): Promise<Access | null> {
  const e = String(email || '').toLowerCase().trim()
  if (!e) return null
  const user = { id: `offline:${e}`, email: e }
  if (isSuperadmin(e)) {
    return base({ user, email: e, role: 'admin', allowed: true, workspace: 'admin', accessRole: 'admin', levels: ALL_FULL(), landing: '/command', ...OWNER_UNITS() })
  }
  try {
    const sb = supabaseAdmin()
    const { data, error } = await sb.from('app_users').select('*').eq('email', e).maybeSingle()
    if (error || !data) return null
    if ((data as any).status !== 'active') return null
    const features = ((data as any).features && typeof (data as any).features === 'object') ? (data as any).features as Record<string, boolean> : {}
    const role: Role = (data as any).role === 'admin' ? 'admin' : 'member'
    const roles = await getRoles()
    const { levels, landing, accessRole, garden } = await withUnits(data as any, resolveLevels(data as any, roles))
    return base({
      user, email: e, role, allowed: true, features,
      workspace: role === 'admin' ? 'admin' : normWorkspace((data as any).workspace),
      profile: ((data as any).profile && typeof (data as any).profile === 'object') ? (data as any).profile : {},
      prefs: ((data as any).prefs && typeof (data as any).prefs === 'object') ? (data as any).prefs : {},
      accessRole, levels, landing, businesses: unitsOf(data as any, garden), garden,
    })
  } catch { return null }
}

// ---- Who may see dollar amounts. ---------------------------------------------------------------
// Jon 2026-08-10: "only view of that data should be me ... meaning i should be able to toggle on
// and off per user". So: the owner always, plus whoever the owner has explicitly switched on at
// /users → Edit access → Dollar amounts. Everyone else gets the same boards in percentages.
//
// NO ROLE GRANTS THIS. Not admin, not manager, not GM. Deciding it by role would mean promoting
// someone to admin quietly hands them the payroll, which is exactly the coupling Jon asked to
// break — access to a tab and permission to see amounts on it are now separate questions.
//
// Deliberately NOT fail-open. Everywhere else in this file a missing table or a bad row resolves to
// MORE access, because locking the team out of a board is worse than showing them one. Money runs
// the other way: anything other than an explicit `true` is a no. In particular nothing here reads
// `workspace`, because normWorkspace() turns a missing column into 'gm' — trusting it would hand
// dollars to every un-migrated user, the exact leak this function exists to close.
//
// The owner is checked by email, not by the flag, so no edit to any row can lock him out — and
// getAccess() short-circuits for SUPERADMIN before it ever reads app_users, so his `features` is
// always {} anyway.
export function canSeeMoney(access: Pick<Access, 'email' | 'features'>): boolean {
  if (isSuperadmin(access.email)) return true
  return (access.features as any)?.money === true
}

// ---- Door codes (Jon, 2026-08-26). Same shape as canSeeMoney and for the same reason: a door code
// is physical access to a home that may have a guest asleep in it, so the answer has to come from
// something explicitly set for that person, never from a role default and never from a missing
// value. An unset user, an un-migrated row, a new hire — all of them land on 'off'.
//
// The owner is 'direct' by email, not by the stored value, so no edit to any row can lock him out
// of his own building at midnight. getAccess() short-circuits for SUPERADMIN before it reads
// app_users anyway, so his `features` is always {}.
export type DoorCodePolicy = 'off' | 'ask' | 'direct'
export function doorCodePolicy(access: Pick<Access, 'email' | 'features'>): DoorCodePolicy {
  if (isSuperadmin(access.email)) return 'direct'
  const v = String((access.features as any)?.door_codes || '').toLowerCase()
  return v === 'direct' ? 'direct' : v === 'ask' ? 'ask' : 'off'
}

/** May this person release SOMEONE ELSE'S parked request. Never their own — see releaseByToken. */
export function canApproveDoorCodes(access: Pick<Access, 'email' | 'features'>): boolean {
  if (isSuperadmin(access.email)) return true
  return (access.features as any)?.door_code_approver === true
}

// ---- Central write guard for API routes. ----
// Usage:  const g = await requireLevel('glitches', 'edit'); if (!g.ok) return g.res
// Semantics: signed-out → 401. Signed in but below the needed level on that feature → 403 with a
// human message. Bootstrap/fail-open states resolve to full (never lock out on infra errors).
export type Gate = { ok: true; access: Access; res?: undefined } | { ok: false; res: NextResponse; access: Access }

// ---- THE ONE LOGIN CHECK FOR API ROUTES (2026-09-18 audit, P0-2). ---------------------------
// `createClient().auth.getUser()` on its own proves only that the caller holds a Supabase session
// for this project. It says nothing about whether they still work here: a deactivated employee
// (app_users.status='disabled') keeps a valid session until it expires, and 86 routes let that
// session through. Every page already goes through middleware that consults the allowlist; this
// is the same bar for API routes. Signed-out → 401. Signed in but not on the allowlist, or on it
// but disabled → 403. `access.user` is the same Supabase user object routes used to read.
// Usage:  const g = await requireUser(); if (!g.ok) return g.res; const user = g.access.user
export async function requireUser(): Promise<Gate> {
  const access = await getAccess()
  if (!access.user) return { ok: false, res: NextResponse.json({ error: 'unauthorized' }, { status: 401 }), access }
  if (!access.allowed) return { ok: false, res: NextResponse.json({ error: 'no-access' }, { status: 403 }), access }
  return { ok: true, access }
}

// ---- THE ONE ADMIN CHECK. 'admin' = app_users.role === 'admin' (or the owner); 'owner' = the
// superadmin email only. Settings routes used to spell this four different ways.
/** The READ side of an owner-only route: the owner, or a person with read_all (canReadAll). GET handlers only. */
export async function requireOwnerRead(): Promise<Gate> {
  const g = await requireUser()
  if (!g.ok) return g
  if (!canReadAll(g.access)) return { ok: false, res: NextResponse.json({ error: 'forbidden', message: 'Only the owner can see this.' }, { status: 403 }), access: g.access }
  return g
}

export async function requireAdmin(need: 'admin' | 'owner' = 'admin'): Promise<Gate> {
  const g = await requireUser()
  if (!g.ok) return g
  const isOwner = isSuperadmin(g.access.email)
  if (need === 'owner' && !isOwner) return { ok: false, res: NextResponse.json({ error: 'forbidden', message: 'Only the owner can do this.' }, { status: 403 }), access: g.access }
  if (need === 'admin' && !isOwner && g.access.role !== 'admin') return { ok: false, res: NextResponse.json({ error: 'forbidden', message: 'Admins only.' }, { status: 403 }), access: g.access }
  return g
}

export async function requireLevel(featureKey: string, need: 'view' | 'edit' | 'full'): Promise<Gate> {
  const g = await requireUser()
  if (!g.ok) return g
  const access = g.access
  const have = access.levels[featureKey]
  // ACTIVITY (Jon, 2026-08-22): every gated API call is one metadata row — who, which feature,
  // how much power, allowed or refused. This is THE choke point every protected endpoint passes
  // through, so the whole app is covered without touching a single route. Fire-and-forget.
  try {
    const { logActivity } = await import('./activity')
    logActivity({ email: access.email || '', kind: 'api', feature: featureKey, need, allowed: atLeast(have, need) })
  } catch { /* logging never blocks access */ }
  if (!atLeast(have, need)) {
    const label = FEATURES.find(f => f.key === featureKey)?.label || featureKey
    const msg = need === 'full'
      ? `Your role has ${have || 'no'} access on ${label} — this action needs full access. Ask Jon to adjust your role.`
      : `Your role has ${have || 'no'} access on ${label} — this action needs edit access. Ask Jon to adjust your role.`
    return { ok: false, res: NextResponse.json({ error: 'forbidden', message: msg }, { status: 403 }), access }
  }
  return { ok: true, access }
}

// ---- A ROUTE SEVERAL PAGES SHARE (2026-09-18 review). /api/comments is posted from Glitches,
// Today in Ops and Command; /api/guidebook/upload is the generic file upload the Reports desk uses;
// the amenity / hero routes are called from Listings, Properties and Reports as well as the
// Optimizer. Gating those on ONE tab's level locks out people who reach them from another tab
// they legitimately hold (a CS agent with glitches:edit and plan:off could not comment on a
// glitch). This passes when the person holds `need` on ANY of the listed features. Logging goes
// under the first key that satisfies, or the first key when refused.
export async function requireAnyLevel(featureKeys: string[], need: 'view' | 'edit' | 'full'): Promise<Gate> {
  const g = await requireUser()
  if (!g.ok) return g
  const access = g.access
  const hit = featureKeys.find(k => atLeast(access.levels[k], need)) || null
  const logKey = hit || featureKeys[0]
  try {
    const { logActivity } = await import('./activity')
    logActivity({ email: access.email || '', kind: 'api', feature: logKey, need, allowed: !!hit })
  } catch { /* logging never blocks access */ }
  if (!hit) {
    const labels = featureKeys.map(k => FEATURES.find(f => f.key === k)?.label || k).join(' / ')
    const msg = `Your role does not have ${need} access on ${labels} — this action needs ${need} access on one of them. Ask Jon to adjust your role.`
    return { ok: false, res: NextResponse.json({ error: 'forbidden', message: msg }, { status: 403 }), access }
  }
  return { ok: true, access }
}
