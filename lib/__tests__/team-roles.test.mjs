// node lib/__tests__/team-roles.test.mjs — role courses (Jon 12-14): 7 roles, old tracks read as roles, course order.
import * as R from '../team-roles.ts'
import { readFileSync } from 'node:fs'
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }
ok(R.ROLE_KEYS.length === 7, '7 roles')
ok(R.roleOf('housekeeping') === 'housekeeper' && R.roleOf('ops') === 'supervisor' && R.roleOf('ccs_admin') === 'ccs' && R.roleOf('maintenance') === 'maintenance', 'old person tracks map')
ok(R.roleOf('field_coordinator') === 'field_coordinator' && R.roleOf('nope') === null && R.roleOf(null) === null, 'new keys and junk')
ok(JSON.stringify(R.expandTracks(['ops'])) === '["supervisor","field_coordinator"]', 'ops module goes to the open field roles')
ok(R.expandTracks(['ops_manager']).length === 0, 'reserved roles never read onto a module')
ok(!R.ROLE_KEYS.filter(R.isReserved).some(r => R.rolesForModule('welcome').includes(r)), 'reserved roles never seeded')
ok(R.rolesForModule('slack-channels-ops_manager').length === 0 && R.rolesForModule('role-ops-manager').length === 0, 'reserved-only modules not seeded')
ok(JSON.stringify(R.expandTracks(['housekeeping', 'housekeeper', 'ccs_admin'])) === '["housekeeper","ccs","ccs_manager"]', 'dedupe + order')
ok(R.storedValuesFor(['housekeeper']).includes('housekeeping'), 'db filter keeps old housekeeping rows')
ok(!R.storedValuesFor(['ops_manager']).includes('ops'), 'old ops rows are supervisors, not ops managers')
ok(!R.ROLE_PICK.some(r => r.v === 'ops_manager'), 'reserved roles not offered in pickers')
// every course id is a known module (8 live + seed)
const live = ['welcome', 'apps', 'slack', 'breezeway', 'entering-a-unit', 'red-button', 'door-locks', 'standards']
const seed = JSON.parse(readFileSync('/mnt/project-files/training/team-portals/role-training-seed.json', 'utf8'))
const known = new Set(live.concat(seed.newModules.map(m => m.id)))
for (const r of R.ROLE_KEYS) for (const id of R.COURSE_ORDER[r]) ok(known.has(id), r + ' course has unknown module ' + id)
ok(JSON.stringify(R.COURSE_ORDER) === JSON.stringify(seed.courseOrder), 'course order matches the seed')
ok(!R.COURSE_ORDER.ccs.includes('hk-process') && !R.COURSE_ORDER.ccs.includes('uniform'), 'CCS course has no field modules')
const mods = [{ id: 'standards', tracks: ['housekeeper'] }, { id: 'welcome', tracks: ['housekeeper'] }, { id: 'extra', tracks: ['housekeeper'] }, { id: 'role-ccs', tracks: ['ccs'] }]
ok(R.orderRoleModules(mods, 'housekeeper').map(m => m.id).join() === 'welcome,standards,extra', 'course order, extras after, other roles out')
console.log(`team roles: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
