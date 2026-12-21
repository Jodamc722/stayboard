// node lib/__tests__/lost-found-access.test.mjs
// LOST & FOUND FOR THE WHOLE TEAM (Jon, 2026-12-16: "Give all CCS and all team access to it"): every role reaches at
// least edit on lost-found; a role already at view stays at view; a per-person "off" still wins.
const F = await import('../features.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const role = perms => ({ key: 'x', label: 'x', landing: '/command', perms })

eq('Customer Service (no setting) → edit', F.levelsForRole(role({ glitches: 'edit' }))['lost-found'], 'edit')
eq('a role set to off → edit', F.levelsForRole(role({ 'lost-found': 'off', '*': 'off' }))['lost-found'], 'edit')
eq('a role at full keeps full', F.levelsForRole(role({ 'lost-found': 'full' }))['lost-found'], 'full')
eq('Partner (view only) stays view', F.levelsForRole(role({ '*': 'view' }))['lost-found'], 'view')
eq('per-person off wins', F.levelsForRole(role({}), { 'lost-found': 'off' })['lost-found'], 'off')
eq('legacy workspace without it → edit', F.legacyLevels('data')['lost-found'], 'edit')
ok('only lost-found is an everyone-edit page', F.EVERYONE_EDIT_PAGES.length === 1 && F.EVERYONE_EDIT_PAGES[0] === 'lost-found')
eq('other pages untouched', F.levelsForRole(role({}))['claims'], 'off')

console.log(`lost-found-access: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
