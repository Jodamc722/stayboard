// node lib/__tests__/board-prompt.test.mjs
// ASK OR DELEGATE FROM A CARD (Jon, 2026-12-12): who a prompt goes to, question vs job, the card chat.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const P = await import('../board-prompt-rules.ts')
const B = await import('../boards-rules.ts')
const { ROUTES, routeByWords, mentioned, intentOf, pickRoute, routeLine, parseModelRoute, chatLines, isAgentKey, ROUTE_PROMPT, PROMPT_CAP } = P
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Every route goes to a real agent
for (const r of ROUTES) ok('route agent exists: ' + r.agent, isAgentKey(r.agent))
ok('eve is an agent', isAgentKey('eve'))
ok('a made-up key is not', !isAgentKey('zorro'))

// The work-type table
const to = t => routeByWords(t)?.agent || null
eq('refund → service', to('Guest wants a refund for the broken AC'), 'service')
eq('garden → adam', to('Check the Garden Hotel night audit'), 'adam')
eq('owner statement → money', to('Send the owner statement for November'), 'money')
eq('review reply → reviews', to('Draft a reply to the 2 star review'), 'reviews')
eq('pricing → revenue', to('Lower the price for next weekend'), 'revenue')
eq('ads → marketing', to('Make an Instagram ad for the pool'), 'marketing')
eq('lighthouse bug → builder', to('The Lighthouse page crashes when I open it'), 'builder')
eq('linen → inventory', to('Order more towels and sheets'), 'inventory')
eq('cleaning → housekeeping', to('Schedule a deep clean'), 'housekeeping')
eq('leak → maintenance', to('Leak under the kitchen sink, get a plumber quote'), 'maintenance')
eq('parking → properties', to('What is the parking situation at the building'), 'properties')
eq('payroll → team', to('Fix payroll for the new hire'), 'team')
eq('early check-in → guests', to('Guest asks for early check-in'), 'guests')
eq('nothing matched', to('Think about next year'), null)
eq('"pr" in lowercase is not a code ask', to('pr for the opening'), null)
eq('the reason comes with it', routeByWords('Order more towels')?.why, 'inventory and linen')

// @names
eq('@hank anywhere', mentioned('please @hank check this'), { agent: 'properties', rest: 'please check this' })
eq('Name: at the start', mentioned('Max: fix the export button'), { agent: 'builder', rest: 'fix the export button' })
eq('by key', mentioned('@reviews, reply to it'), { agent: 'reviews', rest: 'reply to it' })
eq('not a name', mentioned('Note: the pool is closed'), null)
eq('an email address is not a mention', mentioned('send it to bob@example.com'), null)

// Question vs job
eq('what… → question', intentOf('What did Hank find?'), 'question')
eq('status → question', intentOf('status on this'), 'question')
eq('a trailing ? → question', intentOf('the vendor came yesterday?'), 'question')
eq('fix → do', intentOf('Fix the AC in 1205'), 'do')
eq('can you send → do', intentOf('Can you send the quote to the owner?'), 'do')
eq('can you tell → question', intentOf('Can you tell me where this is?'), 'question')
eq('Name: then a verb → do', intentOf('Hank: check the parking rules'), 'do')
eq('please follow up → do', intentOf('please follow up with the vendor'), 'do')
eq('plain note → do', intentOf('The owner wants new towels'), 'do')

// Who gets it, in order
eq('the picker wins', pickRoute({ override: 'team', prompt: '@hank fix the leak' }).agent, 'team')
eq('a bad pick is ignored', pickRoute({ override: 'zorro', prompt: 'fix the leak' }).agent, 'maintenance')
eq('an @name beats the table', pickRoute({ prompt: '@ray fix the leak' }), { agent: 'revenue', why: 'you named them', by: 'you' })
eq('the prompt before the card', pickRoute({ prompt: 'order towels', context: 'Leak in 1205' }).agent, 'inventory')
eq('the card when the prompt says nothing', pickRoute({ prompt: 'handle this', context: 'Leak in 1205' }).agent, 'maintenance')
eq('the model when no words hit', pickRoute({ prompt: 'handle this', context: 'Next year', model: { agent: 'roadmap', why: 'future plans' } }), { agent: 'roadmap', why: 'future plans', by: 'model' })
eq('a model pick that is not an agent → Eve', pickRoute({ prompt: 'handle this', model: { agent: 'zorro', why: 'x' } }).agent, 'eve')
eq('nothing → Eve', pickRoute({ prompt: 'handle this' }), { agent: 'eve', why: 'Eve hands it on', by: 'default' })

// Lines
const hank = B.HANDOFF_AGENTS.find(a => a.key === 'properties')
eq('sent line', routeLine({ agent: 'properties', why: 'building facts', by: 'words' }), 'Sent to ' + hank.full + ': building facts')
ok('added line', routeLine({ agent: 'properties', why: 'already on it', by: 'you' }, true).startsWith('Added for '))
ok('route prompt lists every agent', B.HANDOFF_AGENTS.every(a => ROUTE_PROMPT.includes(a.key + ':')))
eq('model JSON', parseModelRoute('Sure: {"agent":"maintenance","why":"repair job"}'), { agent: 'maintenance', why: 'repair job' })
eq('model junk', parseModelRoute('maintenance'), null)
eq('model unknown agent', parseModelRoute('{"agent":"zorro"}'), null)

// The chat: merged, sorted, codes masked, Jon's own desk events not doubled
const lines = chatLines(
  [{ created_at: '2026-12-12T10:00:00Z', author: 'jon', kind: 'instruction', body: 'Check the lockbox, code 4821' },
   { created_at: '2026-12-12T10:05:00Z', author: 'eve', kind: 'answer', body: 'Hank is on it.' }],
  [{ at: '2026-12-12T10:01:00Z', agent: 'properties', kind: 'update', title: 'Jon handed this over', detail: null },
   { at: '2026-12-12T10:03:00Z', agent: 'properties', kind: 'update', title: 'Looked at it', detail: 'Lockbox is fine' },
   { at: '2026-12-12T10:04:00Z', agent: 'properties', kind: 'pr', title: 'PR', detail: null }])
eq('chat order and who', lines.map(l => l.who), ['You', hank.name, 'Eve'])
ok('codes masked', !lines[0].text.includes('4821'))
eq('detail over title', lines[1].text, 'Lockbox is fine')
ok('a cap', PROMPT_CAP > 0 && PROMPT_CAP <= 30)
// Hand it off with no pick (Jon 12-14): the card's own words route it, else Eve
eq('handoff by card words', pickRoute({ prompt: '', context: 'Restock towels and sheets at a fake unit' }).agent, 'inventory')
eq('handoff with nothing to go on goes to Eve', pickRoute({ prompt: '', context: 'Think about this' }).agent, 'eve')
ok('eve is a desk agent', isAgentKey('eve'))

console.log(`${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
