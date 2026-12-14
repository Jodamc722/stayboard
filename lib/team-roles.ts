// ROLE COURSES (Jon 2026-12-14: "it should be 1 per portal, meaning your role. We should have training portal in
// there team portal for there role"). Each person has ONE role; their Team portal's Training tab is that role's
// course, in the order below. Pure, client-safe: pickers, the portal and the server all read this file.
//
// The old 4 tracks are still stored on older rows (training_people.role_track, module tracks in app_settings).
// They are read through roleOf / expandTracks, never rewritten in bulk:
//   housekeeping → housekeeper, maintenance → maintenance, ops → supervisor, ccs_admin → ccs   (a person)
//   ops → supervisor + field_coordinator, ccs_admin → ccs + ccs_manager                          (a module)
//   (reserved roles are left out everywhere a module's roles are read or written)

export type Role = 'housekeeper' | 'supervisor' | 'ops_manager' | 'maintenance' | 'field_coordinator' | 'ccs' | 'ccs_manager'
export const ROLE_KEYS: Role[] = ['housekeeper', 'supervisor', 'ops_manager', 'maintenance', 'field_coordinator', 'ccs', 'ccs_manager']

/** pickable:false = a reserved role: not offered in pickers, not shown in the course admin, not put on any stored
 *  module and not seeded. Flip it to true to open the role. */
export const ROLES: { key: Role; label: { en: string; es: string }; audience: string[]; pickable: boolean }[] = [
  { key: 'housekeeper', label: { en: 'Housekeeper', es: 'Limpieza' }, audience: ['housekeeping'], pickable: true },
  { key: 'supervisor', label: { en: 'Field Operations Supervisor', es: 'Supervisor de operaciones' }, audience: ['supervision', 'inspection'], pickable: true },
  { key: 'ops_manager', label: { en: 'Operations Manager', es: 'Gerente de operaciones' }, audience: ['supervision', 'inspection'], pickable: false },
  { key: 'maintenance', label: { en: 'Maintenance (Property Care)', es: 'Mantenimiento' }, audience: ['maintenance'], pickable: true },
  { key: 'field_coordinator', label: { en: 'Field Operations Coordinator', es: 'Coordinador de operaciones' }, audience: ['supervision', 'inspection'], pickable: true },
  { key: 'ccs', label: { en: 'Customer Care Specialist', es: 'Atención al cliente' }, audience: ['ccs', 'office'], pickable: true },
  { key: 'ccs_manager', label: { en: 'Customer Care Manager', es: 'Gerente de atención al cliente' }, audience: ['ccs', 'office'], pickable: true },
]
export const isReserved = (r: string): boolean => ROLES.some(x => x.key === r && !x.pickable)
/** For pickers and the course admin: { v, label } of the open roles. */
export const ROLE_PICK: { v: Role; label: string }[] = ROLES.filter(r => r.pickable).map(r => ({ v: r.key, label: r.label.en }))
export const roleLabel = (r: string | null | undefined): string => ROLES.find(x => x.key === r)?.label.en || ''

const LEGACY_PERSON: Record<string, Role> = { housekeeping: 'housekeeper', maintenance: 'maintenance', ops: 'supervisor', ccs_admin: 'ccs' }
const LEGACY_MODULE: Record<string, Role[]> = {
  housekeeping: ['housekeeper'], maintenance: ['maintenance'],
  ops: ['supervisor', 'ops_manager', 'field_coordinator'], ccs_admin: ['ccs', 'ccs_manager'],
}

/** A person's role from a stored value (new key or old track). */
export function roleOf(v: any): Role | null {
  const s = v == null ? '' : String(v)
  if ((ROLE_KEYS as string[]).indexOf(s) >= 0) return s as Role
  return LEGACY_PERSON[s] || null
}
/** A module's roles from stored tracks (new keys and old tracks mixed), deduped, in ROLE_KEYS order. */
export function expandTracks(list: any): Role[] {
  const out = new Set<Role>()
  for (const v of Array.isArray(list) ? list : []) {
    const s = String(v)
    if ((ROLE_KEYS as string[]).indexOf(s) >= 0) out.add(s as Role)
    else for (const r of LEGACY_MODULE[s] || []) out.add(r)
  }
  return ROLE_KEYS.filter(r => out.has(r) && !isReserved(r))
}
/** Stored role_track values that read as one of these roles (for a DB .in() filter while old rows remain). */
export function storedValuesFor(roles: Role[]): string[] {
  const out = new Set<string>(roles)
  for (const [old, r] of Object.entries(LEGACY_PERSON)) if (roles.indexOf(r) >= 0) out.add(old)
  return Array.from(out)
}

/** THE COURSE, per role, in order (Tess 12-14, role-training-seed.json courseOrder). Module ids. */
export const COURSE_ORDER: Record<Role, string[]> = {
  housekeeper: ['welcome', 'uniform', 'apps', 'homebase-clock', 'slack', 'slack-channels-housekeeper', 'breezeway', 'entering-a-unit', 'red-button', 'hk-process', 'standards', 'door-locks'],
  supervisor: ['welcome', 'uniform', 'apps', 'homebase-clock', 'slack', 'slack-channels-supervisor', 'breezeway', 'entering-a-unit', 'red-button', 'hk-process', 'standards', 'role-supervisor', 'homebase-manager', 'door-locks'],
  ops_manager: ['welcome', 'uniform', 'apps', 'homebase-clock', 'slack', 'slack-channels-ops_manager', 'breezeway', 'entering-a-unit', 'red-button', 'hk-process', 'standards', 'role-ops-manager', 'homebase-manager', 'door-locks'],
  maintenance: ['welcome', 'uniform', 'apps', 'homebase-clock', 'slack', 'slack-channels-maintenance', 'breezeway', 'entering-a-unit', 'red-button', 'standards', 'role-maintenance', 'door-locks'],
  field_coordinator: ['welcome', 'uniform', 'apps', 'homebase-clock', 'slack', 'slack-channels-field_coordinator', 'breezeway', 'entering-a-unit', 'red-button', 'hk-process', 'standards', 'role-field-coordinator', 'door-locks'],
  ccs: ['welcome', 'apps', 'slack', 'slack-channels-ccs', 'red-button', 'role-ccs'],
  ccs_manager: ['welcome', 'apps', 'slack', 'slack-channels-ccs_manager', 'red-button', 'role-ccs', 'role-ccs-manager'],
}
/** The open roles whose course lists this module id (empty = not seeded yet). */
export const rolesForModule = (id: string): Role[] => ROLE_KEYS.filter(r => !isReserved(r) && COURSE_ORDER[r].indexOf(id) >= 0)

/** A role's modules, in course order: the COURSE_ORDER ids first, then any other module put on the role by a
 *  manager (by its own sort order). Only modules that list the role are included. */
export function orderRoleModules<M extends { id: string; tracks: string[] }>(mods: M[], role: Role): M[] {
  const mine = mods.filter(m => m.tracks.indexOf(role) >= 0)
  const order = COURSE_ORDER[role]
  const at = (m: M) => { const i = order.indexOf(m.id); return i < 0 ? 1000 : i }
  return mine.map((m, i) => ({ m, i })).sort((a, b) => at(a.m) - at(b.m) || a.i - b.i).map(x => x.m)
}
