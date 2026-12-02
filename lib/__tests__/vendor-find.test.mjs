// node lib/__tests__/vendor-find.test.mjs
// THE VENDOR LIST (Jon, 2026-12-02): finding who to call from everyday words. The Vendors page and Eve
// both search with these rules.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const { findVendors, tradeOfWord, tradeLabel, dialable, TRADE_LIST, TRADE_WORDS } = await import('../vendor-find.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// A made-up list in the shape of the real one. No real names or numbers live in the repository.
const list = [
  { key: 'north-pipe', label: 'North Pipe Co', contact_name: 'Dana', trade: 'plumbing', address: 'Fort Lauderdale / Miami', phone: '(954) 555-0101', notes: 'New option, not used yet' },
  { key: 'sam', label: 'Sam', trade: 'plumbing', address: 'Fort Lauderdale', notes: 'Plumber and handyman', regular: true },
  { key: 'lee', label: 'Lee', trade: 'hvac', notes: 'A.C. technician' },
  { key: 'ace-bugs', label: 'Ace Bugs', trade: 'pest', address: 'Salato', notes: 'Pest control and inspection' },
  { key: 'top-roof', label: 'Top Roof', trade: 'roofing', phone: '954.555.0102; 954.555.0103' },
  { key: 'white-linen', label: 'White Linen', contact_name: 'Kim', trade: 'linen', notes: 'Owner: Jo, second contact' },
  { key: 'crew-agency', label: 'Crew Agency (Miami)', contact_name: 'Cesar', trade: 'staffing', address: 'Miami / Elser' },
  { key: 'mystery', label: 'Bulk Trash' },
]
const names = (text) => findVendors(list, text).vendors.map(v => v.key)

eq('no words: the whole list, regulars first, then by name', names(''), ['sam', 'ace-bugs', 'mystery', 'crew-agency', 'lee', 'north-pipe', 'top-roof', 'white-linen'])
eq('"plumber" is the plumbing trade', names('plumber'), ['sam', 'north-pipe'])
eq('a whole question', names('who is our plumber in Fort Lauderdale?'), ['sam', 'north-pipe'])
eq('"a/c" is hvac, and not Ace', names('a/c'), ['lee'])
eq('"ac guy"', names('the ac guy'), ['lee'])
eq('"A.C." too', names('A.C. tech'), ['lee'])
eq('roofer', names('roofer'), ['top-roof'])
eq('pest at Salato', names('who does pest control at Salato'), ['ace-bugs'])
eq('exterminator', names('exterminator'), ['ace-bugs'])
eq('by contact name', names('kim'), ['white-linen'])
eq('a second contact in the notes is found', names('jo'), ['white-linen'])
eq('towels is linen', names('towels'), ['white-linen'])
eq('staffing by building', names('staffing elser'), ['crew-agency'])
eq('by area alone', names('miami'), ['crew-agency', 'north-pipe'])
eq('handyman finds the one whose notes say so', names('handyman'), ['sam'])
eq('trash by its name, with no trade saved', names('bulk trash'), ['mystery'])
eq('nothing fits', names('electrician'), [])
const loose = findVendors(list, 'plumber in Boca')
eq('no vendor fits every word: the plumbers, marked loose', [loose.vendors.map(v => v.key), loose.loose], [['sam', 'north-pipe'], true])
ok('an exact answer is not loose', findVendors(list, 'plumber').loose === false)
ok('an inactive vendor is the caller\'s to leave out (the list is searched as given)', findVendors([{ key: 'x', label: 'Old Roof', trade: 'roofing', active: false }], 'roof').vendors.length === 1)

// Words and labels
eq('plumber', tradeOfWord('plumber'), 'plumbing')
eq('A/C', tradeOfWord('A/C'), 'hvac')
eq('the trade itself', tradeOfWord('roofing'), 'roofing')
eq('an unknown word', tradeOfWord('zebra'), '')
eq('labels', [tradeLabel('hvac'), tradeLabel('plumbing'), tradeLabel('fire safety'), tradeLabel(''), tradeLabel('general')], ['A/C', 'Plumbing', 'Fire safety', '', 'Handyman'])
ok('every trade with words is on the list', Object.keys(TRADE_WORDS).every(t => TRADE_LIST.indexOf(t) >= 0))
ok('other is last', TRADE_LIST[TRADE_LIST.length - 1] === 'other')

// The number to dial
eq('dotted', dialable('954.555.0101'), '9545550101')
eq('formatted', dialable('(954) 555-0101'), '9545550101')
eq('with the country code', dialable('+1 754 555 0101'), '7545550101')
eq('two numbers: the first', dialable('954.555.0102; 954.555.0103'), '9545550102')
eq('too short to dial', dialable('9 9077 4300'), '')
eq('none', dialable(null), '')

console.log(`vendor-find: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
