// node lib/eve/__tests__/teammate-voice.test.mjs
// How Eve's own posts read (Jon, 2026-12-27: a team member, clear and direct, not a data import). Invented names.
const V = await import('../teammate-voice.ts')
let pass = 0, fail = 0
const ok = (name, c) => { if (c) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

for (const [u, w] of [['17WEST - 403 - 3BR', '17 West 403'], ['Eden 1202 - Suite', 'Eden 1202'], ['Eden 2102- 1BR', 'Eden 2102'], ['101/4 Lucerne - STU', 'Lucerne 101/4'], ['906/7 - Studio', '906/7'], ['Oasis Mango - 2BR', 'Oasis Mango'], ['Icon Brickell 2806 - 1BR', 'Icon 2806'], ['PT 205 - Studio', 'Park Towers 205'], ['17WEST - 406 - 3B LOFT', '17 West 406'], ['Crosby 912', 'Crosby 912']]) eq('unit ' + u, V.sayUnit(u), w)
eq('time', [V.sayTime('4:00 PM'), V.sayTime('16:30'), V.sayTime('11:00')], ['4 PM', '4:30 PM', '11 AM'])

// Cleans
const A = { unit: 'Eden 1202 - Suite', who: 'Ana A', tags: ['<@U1>'], arrivingAt: '4:00 PM' }, N = { unit: 'Rustic 8 - 1BR', who: null, tags: [], arrivingAt: '4:00 PM' }
eq('one, assigned', V.cleansText({ area: 'Broward', items: [A] }).split('\n')[0], "<@U1>, *Eden 1202* hasn't been started, and its guests arrive at 4 PM. Can you get there next?")
eq('one, nobody', V.cleansText({ area: 'Broward', items: [N] }), 'Nobody has the clean at *Rustic 8* yet, and its guests arrive at 4 PM. Who can take it?')
eq('no arrival, no guests', V.cleansText({ area: 'Broward', items: [{ ...N, arrivingAt: null }] }), 'Nobody has the clean at *Rustic 8* yet. Who can take it?')
const two = V.cleansText({ area: 'Broward', items: [A, N], heldUnits: ['Rustic 7 - 1BR'] })
ok('several: the count and the time lead', two.startsWith('Two Broward cleans still need a start before guests arrive at 4 PM.'))
ok('each person tagged once', two.split('<@U1>').length === 2)
ok('asks for the open one by name', two.includes('Who can take Rustic 8?'))
ok('says what it leaves out', two.includes("I'm leaving Rustic 7 out"))
ok('a later pass adds, it does not restart', V.cleansText({ area: 'Broward', items: [N], again: true }).startsWith('One more: nobody has the clean'))
ok('@here goes first', V.cleansText({ area: 'Miami', items: [N], here: true }).startsWith('<!here> Nobody'))
eq('both names when neither can be tagged', V.cleansText({ area: 'B', items: [{ ...A, tags: [], who: 'Ana A + Bea B' }] }).split(',')[0], 'Ana A and Bea B')

// Safety
const S = { tags: ['<@U1>'], guest: 'Dana', unit: 'Eden 1202 - Suite', quote: 'the code does not work', link: 'https://x', answeredAt: null }
ok('lockout, nobody answered', V.safetyText({ ...S, kind: 'lockout' }).startsWith('<@U1> *Dana at Eden 1202 is locked out.*') && V.safetyText({ ...S, kind: 'lockout' }).includes('Nobody has answered yet.'))
ok('leak, answered', V.safetyText({ ...S, kind: 'leak', answeredAt: '2:14 AM' }).includes("We answered at 2:14 AM, but the guest hasn't said it's sorted."))
ok('not readable says so', V.safetyText({ ...S, kind: 'fire', unread: true }).includes("couldn't open the conversation"))
ok('a call', V.safetyText({ ...S, kind: 'injury', call: true, saidAt: '9 AM' }).includes('They told us on a call at 9 AM.'))

// Lists, nudges, extensions
ok('one ask', V.approvalsText({ lines: ['*1.* x'], more: 0, upkeep: 0, upkeepUrl: 'u' }) === 'I can do this one if you say *yes* here.\n\n*1.* x')
ok('the numbers to answer with match the list', V.deskText({ asks: ['*1.* a', '*2.* b'], drafts: ['*3.* c'], more: 0 }).includes('*3 send*'))
eq('ask', V.sayAsk('put Ana on the same-day clean at 17 West 403 - 3BR (guest lands 4:00 PM)?'), 'Put Ana on the same-day clean at 17 West 403 (the guest arrives at 4 PM)?')
ok('nudge is a question about a person', V.askNudge({ who: '<@U1>', guest: 'Dana', unit: null, kind: 'a refund', minutes: 45 }).startsWith('<@U1>, did anyone get back to Dana about a refund?'))
eq('nothing open, nothing said', V.shiftText([]), '')
ok('two cleaners, right grammar', V.extensionText({ unit: '906/6 - Studio', from: 'Sun, Jan 10', to: 'Wed, Jan 13', cleaners: ['Ana A', 'Bea B'], removed: true }).includes('Ana A and Bea B are off it'))

// Jon's check-in
eq('a turn', V.sayLine('Miami: ⚡ 17WEST - 510 - 2BR: not started, guest at 4 PM'), "17 West 510 hasn't been started, guests at 4 PM.")
eq('running long', V.sayLine('Broward: ⏱ 2023/2: 1 h 16 m over standard'), 'The clean at 2023/2 is running 1 h 16 m over.')
eq('team', V.sayLine('Miami: Team: 27.6 h left / 19.8 h capacity (139%) · consider moving 3 cleans'), 'Miami has more cleaning than people: 27.6 hours of work, 19.8 hours of crew. Moving three cleans would fix it.')
eq('an unknown line passes through', V.sayLine('Check in on Ana (Miami): no task activity since 11 AM'), 'Check in on Ana (Miami): no task activity since 11 AM')
eq('nothing left, no message', V.checkinText({ hour: '1 PM', lines: [], more: 0, settled: 4 }), '')

// Never in anything she posts: the old furniture, and dashes used as pauses
const all = [two, V.safetyText({ ...S, kind: 'leak' }), V.checkinText({ hour: '1 PM', lines: ['Miami: ⚡ Elser 1 - Studio: not started, guest at 4 PM'], more: 3, settled: 1, boardUrl: 'https://x' }), V.shiftText([{ guest: 'Dana', unit: 'Eden 1', kind: 'x', summary: 'wants a late checkout', owner: null, minutes: 90, times: 1 }]),
  V.ownersText({ tags: ['<@U1>'], items: [{ unit: 'Eden 1202 - Suite', owner: 'Pat', time: '4:00 PM', clean: 'in progress', missing: ['the wifi'], noCode: true, confirmUrl: 'https://x' }] })]
ok('no board talk', all.every(t => !/where the day stands|heads up on the board|quick pulse|worst first|Thanks all|just needs a start/i.test(t)))
ok('no dashes, no icons', all.every(t => !/[—–]|:[a-z_]+:|🙏|🚨/u.test(t)))

console.log(`teammate-voice: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
