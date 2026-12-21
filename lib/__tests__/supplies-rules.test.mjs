// node lib/__tests__/supplies-rules.test.mjs
// SUPPLIES KITS (Jon, 2026-12-15). Every name and id is made up.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../supplies-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL', name, '\n  got ', a, '\n  want', b) } }

const TP = '00000000-0000-0000-0000-000000000001', POD = '00000000-0000-0000-0000-000000000002', DISH = '00000000-0000-0000-0000-000000000003', LOT = '00000000-0000-0000-0000-000000000004', SOAP = '00000000-0000-0000-0000-000000000005'
const rules = [
  { item_id: TP, profile_id: null, basis: 'per_bath', qty: 2, condition: null, active: true },
  { item_id: POD, profile_id: null, basis: 'per_unit', qty: 4, condition: 'drip_coffee', active: true },
  { item_id: DISH, profile_id: null, basis: 'per_unit', qty: 1, condition: 'dishwasher', active: true },
  { item_id: LOT, profile_id: 'tower-a', basis: 'per_guest', qty: 1, condition: null, active: true },
  { item_id: SOAP, profile_id: null, basis: 'per_bedroom', qty: 1, condition: null, active: false },
]
const unit = { listingId: 'L1', building: 'Tower A', bedrooms: 2, bathrooms: 2, guests: 6, amenities: ['Coffee maker', 'Dishwasher', 'Washer in common space'] }

// conditions
eq('dishwasher yes', R.hasCondition(unit.amenities, 'dishwasher'), true)
eq('washer in common space is not ours', R.hasCondition(unit.amenities, 'washer'), false)
eq('washer exact', R.hasCondition(['Washer'], 'washer'), true)
eq('dishwasher is not washer', R.hasCondition(['Dishwasher'], 'washer'), false)
eq('drip coffee', R.hasCondition(['coffee maker'], 'drip_coffee'), true)
eq('custom words', R.hasCondition(['Keurig'], 'drip_coffee', { ...R.DEFAULT_CONDITION_WORDS, drip_coffee: ['keurig'] }), true)

// kit
eq('kit, other type', R.kitFor(unit, 'standard', rules), [{ itemId: TP, qty: 4 }, { itemId: POD, qty: 4 }, { itemId: DISH, qty: 1 }])
eq('kit, own type adds per guest', R.kitFor(unit, 'tower-a', rules).find(l => l.itemId === LOT), { itemId: LOT, qty: 6 })
eq('inactive rule skipped', R.kitFor(unit, 'standard', rules).some(l => l.itemId === SOAP), false)
eq('no dishwasher no pods', R.kitFor({ ...unit, amenities: [] }, 'standard', rules).map(l => l.itemId), [TP])
eq('studio = one bedroom, zero baths = one', R.kitFor({ ...unit, bedrooms: 0, bathrooms: 0, amenities: [] }, 'x', [{ item_id: SOAP, profile_id: null, basis: 'per_bedroom', qty: 1, condition: null, active: true }, { item_id: TP, profile_id: null, basis: 'per_bath', qty: 2, condition: null, active: true }]), [{ itemId: SOAP, qty: 1 }, { itemId: TP, qty: 2 }])
eq('half bath counts', R.kitFor({ ...unit, bathrooms: 1.5, amenities: [] }, 'x', rules), [{ itemId: TP, qty: 3 }])
eq('override replaces', R.kitFor(unit, 'standard', rules, [{ listing_id: 'L1', item_id: TP, qty: 10 }]).find(l => l.itemId === TP), { itemId: TP, qty: 10 })
eq('override zero removes', R.kitFor(unit, 'standard', rules, [{ listing_id: 'L1', item_id: TP, qty: 0 }]).some(l => l.itemId === TP), false)
eq('override other unit ignored', R.kitFor(unit, 'standard', rules, [{ listing_id: 'L2', item_id: TP, qty: 10 }]).find(l => l.itemId === TP), { itemId: TP, qty: 4 })
eq('two rules same item add', R.kitFor({ ...unit, amenities: [] }, 'x', [rules[0], { ...rules[0], basis: 'per_unit', qty: 1 }]), [{ itemId: TP, qty: 5 }])

// settings
const settings = [{ building: 'Tower A', listing_id: null, hub_id: 'hub-a', profile_id: 'tower-a' }, { building: null, listing_id: 'L9', hub_id: 'hub-b', profile_id: 'standard' }]
eq('building row', R.settingFor({ listingId: 'L1', building: 'tower a' }, settings)?.hub_id, 'hub-a')
eq('listing beats building', R.settingFor({ listingId: 'L9', building: 'Tower A' }, settings)?.hub_id, 'hub-b')
eq('unmapped = null', R.settingFor({ listingId: 'L5', building: 'Elm' }, settings), null)
eq('no building = null', R.settingFor({ listingId: 'L5', building: null }, settings), null)

// numbers
eq('expected', R.expectedOnHand(100, 37.5), 62.5)
eq('never counted = null', R.expectedOnHand(null, 5), null)
eq('expected can go negative (count is off)', R.expectedOnHand(3, 5), -2)
eq('packs', R.packsToOrder({ expected: 40, par: 50, need: 30, unitsPerPack: 12 }), 4)
eq('enough on hand', R.packsToOrder({ expected: 100, par: 50, need: 30, unitsPerPack: 12 }), 0)
eq('unknown on hand = order full', R.packsToOrder({ expected: null, par: 10, need: 2, unitsPerPack: 1 }), 12)

// editor input
eq('rule ok', R.cleanRule({ item_id: TP, basis: 'per_bath', qty: '2', condition: '', profile_id: '' }), { ok: true, row: { item_id: TP, profile_id: null, basis: 'per_bath', qty: 2, condition: null, active: true, qty_studio: null, qty_1br: null, qty_2br: null, qty_3br: null, building: null } })
eq('rule bad basis', R.cleanRule({ item_id: TP, basis: 'per_room', qty: 1 }).ok, false)
eq('rule bad qty', R.cleanRule({ item_id: TP, basis: 'per_unit', qty: -1 }).ok, false)
eq('rule bad item', R.cleanRule({ item_id: 'x', basis: 'per_unit', qty: 1 }).ok, false)
eq('rule bad condition', R.cleanRule({ item_id: TP, basis: 'per_unit', qty: 1, condition: 'pool' }).ok, false)
eq('scope re', R.SUPPLY_SCOPE_RE.exec('supplies:hub-a')?.[1], 'hub-a')
eq('scope re refuses', R.SUPPLY_SCOPE_RE.test('supplies:../x'), false)

// by unit type (Jon, 2026-12-21)
eq('type studio', R.unitTypeOf(0), 'studio')
eq('type 1br', R.unitTypeOf(1), '1br')
eq('type 2br', R.unitTypeOf(2), '2br')
eq('type 3br+', R.unitTypeOf(5), '3br')
eq('type junk = studio', R.unitTypeOf('x'), 'studio')
const typed = { item_id: TP, profile_id: null, basis: 'by_unit_type', qty: 2, condition: null, active: true, qty_studio: 2, qty_1br: 2, qty_2br: 4, qty_3br: 6 }
eq('by type 2br', R.kitFor({ ...unit, amenities: [] }, 'x', [typed]), [{ itemId: TP, qty: 4 }])
eq('by type studio', R.kitFor({ ...unit, bedrooms: 0, amenities: [] }, 'x', [typed]), [{ itemId: TP, qty: 2 }])
eq('by type 4br uses 3br+', R.kitFor({ ...unit, bedrooms: 4, amenities: [] }, 'x', [typed]), [{ itemId: TP, qty: 6 }])
eq('by type blank = none', R.kitFor({ ...unit, bedrooms: 3, amenities: [] }, 'x', [{ ...typed, qty_3br: null }]), [])
eq('by type keeps condition', R.kitFor({ ...unit, amenities: [] }, 'x', [{ ...typed, condition: 'dishwasher' }]), [])
eq('by type + per bath add', R.kitFor({ ...unit, amenities: [] }, 'x', [typed, rules[0]]), [{ itemId: TP, qty: 8 }])
eq('clean by type', R.cleanRule({ item_id: TP, basis: 'by_unit_type', qty_studio: '1', qty_1br: '', qty_2br: '3', qty_3br: 4.5 }), { ok: true, row: { item_id: TP, profile_id: null, basis: 'by_unit_type', qty: 0, condition: null, active: true, qty_studio: 1, qty_1br: 0, qty_2br: 3, qty_3br: 4.5, building: null } })
eq('clean by type refuses negative', R.cleanRule({ item_id: TP, basis: 'by_unit_type', qty_studio: -1 }).ok, false)

// cost
eq('cost each', R.costEach({ last_price_usd: 48, units_per_pack: 96 }), 0.5)
eq('cost each no price', R.costEach({ last_price_usd: null, units_per_pack: 10 }), null)
eq('cost each bad pack = 1', R.costEach({ last_price_usd: 5, units_per_pack: 0 }), 5)
eq('kit cost', R.kitCost([{ itemId: TP, qty: 4 }, { itemId: POD, qty: 2 }], [{ id: TP, last_price_usd: 48, units_per_pack: 96 }, { id: POD, last_price_usd: null, units_per_pack: 1 }]), { cost: 2, unpriced: [POD] })
eq('kit for type 2br, all conditions', R.kitForType('2br', 'standard', rules), [{ itemId: TP, qty: 4 }, { itemId: POD, qty: 4 }, { itemId: DISH, qty: 1 }])
eq('kit for type, no conditions', R.kitForType('studio', 'standard', rules, []), [{ itemId: TP, qty: 2 }])

// loss buffer, separate line
eq('buffer 10%', R.withBuffer(10, 10), { kit: 10, buffer: 1, total: 11 })
eq('buffer 12% rounds', R.withBuffer(7.8, 12), { kit: 7.8, buffer: 0.94, total: 8.74 })
eq('buffer 0', R.withBuffer(5, 0), { kit: 5, buffer: 0, total: 5 })
eq('clean pct ok', R.cleanBufferPct('11.5'), 11.5)
eq('clean pct refuses', R.cleanBufferPct(80), null)

// a property's own list (Jon 12-21: "what a Rustic one bedroom uses versus a Rustic two bedroom")
const own = { ...typed, building: 'Tower A', qty_studio: 1, qty_1br: 1, qty_2br: 3, qty_3br: 5 }
eq('own list wins', R.kitFor({ ...unit, amenities: [] }, 'x', [typed, rules[0], own]), [{ itemId: TP, qty: 3 }])
eq('own list only its items', R.kitFor({ ...unit, amenities: [] }, 'x', [typed, { ...rules[0], item_id: SOAP }, own]).map(l => l.itemId), [TP])
eq('other building ignores it', R.kitFor({ ...unit, building: 'Tower B', amenities: [] }, 'x', [typed, own]), [{ itemId: TP, qty: 4 }])
eq('paused own list = placeholder', R.kitFor({ ...unit, amenities: [] }, 'x', [typed, { ...own, active: false }]), [{ itemId: TP, qty: 4 }])
eq('has list', R.hasBuildingList('tower a', [own]), true)
eq('clean building rule drops type', R.cleanRule({ item_id: TP, basis: 'by_unit_type', building: 'Rustic', profile_id: 'x', qty_1br: 2 }).row.profile_id, null)
eq('kit for type in a building', R.kitForType('2br', 'x', [typed, own], [], 'Tower A'), [{ itemId: TP, qty: 3 }])

console.log(`supplies-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
