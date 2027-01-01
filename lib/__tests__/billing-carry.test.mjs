// node lib/__tests__/billing-carry.test.mjs — carry-over months and markets (Jon 2027-01-01). Made-up ids.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const C = await import('../billing-carry.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log('  FAIL  ' + name + ' (got ' + JSON.stringify(got) + ')') } }

const sent = { '2026-10': { at: 'x' }, '2026-11': { at: 'x', ids: ['111', '222'] } }
eq('Nov (with ids) lands on Dec', C.carryTargets(sent, '2026-12'), ['2026-11'])
eq('nothing lands on Jan', C.carryTargets(sent, '2027-01'), [])
eq('Oct has no ids: nothing carried', C.carryTargets(sent, '2026-11'), [])
eq('a sent month takes none', C.carryTargets({ ...sent, '2026-12': { at: 'x', ids: [] } }, '2026-12'), [])
const sent2 = { ...sent, '2026-12': { at: 'x', ids: ['333'] } }
eq('Dec sent: Nov and Dec land on Jan', C.carryTargets(sent2, '2027-01'), ['2026-11', '2026-12'])
eq('year rolls', C.nextMonthOf('2026-12'), '2027-01')
eq('sent ids', Array.from(C.sentIdsOf(sent2)).sort(), ['111', '222', '333'])
eq('stamp ids: billed only, digits, deduped', C.stampIds([{ id: '5', billedAmount: 10 }, { id: '5', billedAmount: 10 }, { id: '6', billedAmount: 0 }, { id: 'lh-1', billedAmount: 9 }]), ['5'])
eq('North folds into Broward', C.billingMarketOf('North'), 'Broward')
eq('Miami', C.billingMarketOf('Miami'), 'Miami')
eq('unknown', C.billingMarketOf(''), null)
eq('param any case', [C.readMarketParam('broward'), C.readMarketParam('MIAMI'), C.readMarketParam('x')], ['Broward', 'Miami', null])
eq('nothing before the floor carries', C.carryTargets({ '2026-10': { ids: ['1'] } }, '2026-11'), [])
eq('the floor month carries', C.carryTargets({ '2026-11': { ids: ['1'] } }, '2026-12'), ['2026-11'])
console.log('billing-carry: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
