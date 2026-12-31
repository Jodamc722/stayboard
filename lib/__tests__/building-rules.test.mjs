// node lib/__tests__/building-rules.test.mjs
const R = await import('../building-rules-shape.ts')
let pass = 0, fail = 0
const ok = (n, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + n) } }
const eq = (n, g, w) => ok(n + ` (got ${JSON.stringify(g)})`, JSON.stringify(g) === JSON.stringify(w))
eq('Gale home', R.aliasBuilding('Gale 2008'), 'Gale')
eq('W home', R.aliasBuilding('W 1406'), 'W Residences')
eq('Residences label', R.aliasBuilding('Residences 1406'), 'W Residences')
eq('Crosby with The', R.aliasBuilding('The Crosby 2201'), 'Crosby')
eq('17WEST is not the W', R.aliasBuilding('17WEST - 401 - 3BR'), null)
eq('Icon left to segments', R.aliasBuilding('Icon 2510'), null)
eq('no name', R.aliasBuilding(null), null)
const base = { building: 'Test Bldg', category: 'fees', rule: '  $50   per  stay ' }
{ const c = R.cleanRule(base); ok('clean ok', c.ok && c.row.rule === '$50 per stay' && c.row.status === 'confirmed' && c.row.applies_to === 'team' && c.row.sort === 100 && c.row.onboarding === false) }
ok('needs a building', !R.cleanRule({ ...base, building: ' ' }).ok)
ok('needs the rule', !R.cleanRule({ ...base, rule: '' }).ok)
ok('unknown category refused', !R.cleanRule({ ...base, category: 'nope' }).ok)
ok('script link refused', !R.cleanRule({ ...base, source_link: 'javascript:alert(1)' }).ok)
ok('bad date refused', !R.cleanRule({ ...base, learned_on: 'soon' }).ok)
ok('who it goes to is a role, not an address or a phone', !R.cleanRule({ ...base, send_to: 'a@b.com' }).ok && !R.cleanRule({ ...base, send_to: 'Front desk 305-555-0100' }).ok && R.cleanRule({ ...base, send_to: 'The front desk' }).ok)
eq('lead days', [R.cleanRule({ ...base, lead_days: '10' }).row.lead_days, R.cleanRule(base).row.lead_days, R.cleanRule({ ...base, lead_days: -1 }).ok], [10, null, false])
eq('sort 0 kept', R.cleanRule({ ...base, sort: 0 }).row.sort, 0)
eq('new building gets every question', R.gaps([]).length, R.STANDARD.length)
eq('answered question drops off', R.gaps([{ category: 'fees', status: 'confirmed' }]).some(g => g.category === 'fees'), false)
eq('unconfirmed answer still asked', R.gaps([{ category: 'fees', status: 'to_confirm' }]).some(g => g.category === 'fees'), true)
eq('a house has nothing to ask', R.gaps([{ category: 'house', status: 'confirmed' }]), [])
const r = { building: 'Test Bldg', category: 'access', rule: 'Fobs at the front desk', todo: null, source: null }
ok('search all words', R.matches(r, 'test FOB') && !R.matches(r, 'fob pets') && R.matches(r, ''))
eq('to-do falls back to the rule', R.todoText(r), 'Fobs at the front desk')
eq('order follows the categories', [{ category: 'parking', sort: 1, rule: 'b' }, { category: 'approval', sort: 9, rule: 'a' }].sort(R.byOrder)[0].category, 'approval')
{ const all = R.APPLIES.flatMap(([a]) => ['confirmed', 'to_confirm'].map(status => ({ applies_to: a, status })))
  eq('guest mode: only confirmed guest rules, never a team, vendor, owner or listing one', R.rowsFor(all, R.audience('guest')), [{ applies_to: 'guests', status: 'confirmed' }])
  eq('guest mode is the default', [undefined, null, '', 'TEAM', 'guests'].map(R.audience), Array(5).fill('guest'))
  eq('a building with no guest rules gives a guest nothing', R.rowsFor([{ applies_to: 'team', status: 'confirmed' }], 'guest'), [])
  eq('team mode sees all', R.rowsFor(all, R.audience('team')).length, all.length) }
// The Eve tool must go through that filter, and nothing internal may be added outside team mode.
{ const src = (await import('node:fs')).readFileSync(new URL('../eve/property.ts', import.meta.url), 'utf8'), t = src.slice(src.indexOf("name: 'building_rules'"), src.indexOf("name: 'faq_search'"))
  ok('Eve reads rows only through rowsFor', t.includes('rowsFor(r.rows, who)') && (t.match(/r\.rows/g) || []).length === 2 && t.includes('const plan = team && building ? await planFor(building, r.rows) : null') && t.includes('still_to_ask: plan ? plan.ask : undefined, new_home_steps: plan ? '))
  ok('Eve says who may hear it', t.includes('Only rules with for = guests may be told to a guest.')) }
console.log(`building-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
