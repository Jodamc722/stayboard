// node lib/eve/__tests__/still-open-rules.test.mjs
// Eve checks again before she posts (Jon, 2026-12-27). Invented messages in the shapes the rooms really use.
const { unitKey, saidAbout, readSignal, roomSays, cleanVerdict, askVerdict, sameJob, guestVerdict, tooOldToSend } = await import('../still-open-rules.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }
const T = '2026-01-10T'
const say = (text, unit, at = T + '15:00:00Z') => { const r = roomSays([{ text, at }], unit); return r ? r.signal : null }

// ── names
eq('17west', unitKey('17WEST - 402 - 2BR'), { building: '17west', code: '402', words: [] })
eq('17 west spelled out', unitKey('17 West 403 - 3BR').code, '403')
eq('eden', unitKey('Eden 2102- 1BR'), { building: 'eden', code: '2102', words: [] })
eq('lucerne slash', unitKey('101/4 Lucerne - STU'), { building: 'lucerne', code: '101/4', words: [] })
eq('arya slash', unitKey('Arya 906/2 - Studio'), { building: 'arya', code: '906/2', words: [] })
eq('icon', unitKey('Icon Brickell 2806 - 1BR'), { building: 'icon', code: '2806', words: [] })
eq('oasis word', unitKey('Oasis Mango - 2BR'), { building: 'oasis', code: null, words: ['mango'] })
eq('rustic', unitKey('Rustic 7 - 1BR').code, '7')

// ── done, in the ways it is written
for (const [t, u] of [
  ['Eden 2105 ready', 'Eden 2105 - Studio'], ['2105 is ready', 'Eden 2105 - Studio'], ['2105 lista', 'Eden 2105 - Studio'], ['Ya terminé el 2105', 'Eden 2105 - Studio'],
  ['Rustic 12, 14 and 18 ready', 'Rustic 14 - 1BR'], ['Rustic 12, 14 and 18 ready', 'Rustic 18 - 1BR'], ['Listos: 402, 403', '17WEST - 402 - 2BR'], ['2105 it’s clean', 'Eden 2105 - Studio'],
  ['17 west 402 done ✅', '17WEST - 402 - 2BR'], ['Oasis mango is ready', 'Oasis Mango - 2BR'], ['101/4 Lucerne is clean', '101/4 Lucerne - STU'], ['Rustic 12. Ready!', 'Rustic 12 - 1BR'],
  ['403 completed, 404 still dirty', '17WEST - 403 - 3BR'], ['Eden 2204 terminada', 'Eden 2204 - Suite'], ['pelican 1 areas clean', 'Pelican 1 - 1BR'],
]) eq('done: ' + t, say(t, u), 'done')

// ── NOT done: every one of these has a done word in it
for (const [t, u] of [
  ['2105 is not ready', 'Eden 2105 - Studio'], ['Is 2105 ready?', 'Eden 2105 - Studio'], ['2105 will be ready at 3:45', 'Eden 2105 - Studio'], ['2105 ready at 3:45', 'Eden 2105 - Studio'],
  ['2105 should be ready soon', 'Eden 2105 - Studio'], ['2105 ready to be cleaned', 'Eden 2105 - Studio'], ['2105 lista para limpiar', 'Eden 2105 - Studio'], ['403 completed, 404 still dirty', '17WEST - 404 - 2BR'],
  ['who has the 402 clean', '17WEST - 402 - 2BR'], ['the 402 clean needs a name', '17WEST - 402 - 2BR'], ['2105 todavía no está lista', 'Eden 2105 - Studio'], ['When 2105 is ready send Ana to 2204', 'Eden 2105 - Studio'],
  ['Rustic 12 ready', 'Rustic 1 - 1BR'], ['Rustic 12 ready', 'Pelican 1 - 1BR'], ['Elser 4504 ready', 'Arya 4504 - Studio'], ['ready by 2 pm', 'Rustic 2 - 1BR'], ['need 12 towels, Rustic is ready', 'Rustic 12 - 1BR'],
  ['Please make sure 2105 is ready', 'Eden 2105 - Studio'], ['guest paid $402 already done', '17WEST - 402 - 2BR'],
]) eq('not done: ' + t, say(t, u), null)

eq('doing', say('starting 2105 now', 'Eden 2105 - Studio'), 'doing')
eq('almost ready counts as under way', say('2105 almost ready', 'Eden 2105 - Studio'), 'doing')
eq('extended', say('Eden 2102 guest extended until Friday', 'Eden 2102- 1BR'), 'stays')
eq('extended es', say('el huésped del 2102 se queda', 'Eden 2102- 1BR'), 'stays')
eq('asked whether it is extended', say('is 2102 extended?', 'Eden 2102- 1BR'), null)
eq('still inside', say('2102 the guest is still inside', 'Eden 2102- 1BR'), 'waiting')
eq("hasn't left", say("Rustic 7 guest hasn't left", 'Rustic 7 - 1BR'), 'waiting')
eq('late checkout', say('Rustic 7 has a late checkout 1pm', 'Rustic 7 - 1BR'), 'waiting')
eq('owner in', say('Hendricks 5 owner is already in', 'Hendricks 5 - Studio'), 'guest_in')
eq('police', say('Police are at Rustic 7, do not enter', 'Rustic 7 - 1BR'), 'hold')

eq('clean, and nobody went in', say('No one has entered Eden 2105; it’s clean.', 'Eden 2105 - Studio'), 'done')
eq('a list under a heading', [say('Rooms ready to welcome guests.\nEden 2107\nEden 1202', 'Eden 2107 - Suite'), say('Rooms ready to welcome guests.\nEden 2107\nEden 1202', 'Eden 1202 - Suite')], ['done', 'done'])
eq('a list of work under a heading', say('Cleanings for today:\nEden 2107\nEden 1202', 'Eden 2107 - Suite'), null)
eq('another job in the unit is done', [say('Eden 1204 shelf is done', 'Eden 1204 - Suite'), say('Towels delivered to 1809, done', 'Elser 1809 - 3BR')], [null, null])
eq('the same guest moving between units is not a stay', say('the guest checking in at 304 is the same guest checking out from 302', 'Salato 302'), null)
eq('extended, new booking', say('noted, Eden 2102 has extended making a new reservation. please ask them if they need linen', 'Eden 2102- 1BR'), 'stays')
eq('whole building', say('Arya ready', 'Arya 1115 - Studio'), 'done')
eq('whole building, other one', say('Arya ready', 'Elser 4504 - Studio'), null)
eq('three units not out', say('Rustic 5, 7, and 8 have not come out; please call them.', 'Rustic 8 - 1BR'), 'waiting')
eq('leaves at noon', say('3316/1 checking out 12:00 pm', '3316/1 - 2BR'), 'waiting')
eq('asked to say if occupied', say('please notify if hendricks 5 is already occupied by the owner', 'Hendricks 5 - Studio'), null)
eq('someone inside', say('Hendricks 5, I knocked and the door is locked, there is someone inside.', 'Hendricks 5 - Studio'), 'guest_in')
eq('ya está limpia', say('La 1809 ya está limpia y la aspiradora se quedó en la habitación', 'Elser 1809 - 3BR'), 'done')
eq('word unit completed', say('Sapodilla house completed', 'Oasis Sapodilla - 2B'), 'done')

// ── newest wins; a hold stands until it is cleared; a bot never counts
const L = (text, hh, bot) => ({ text, at: T + hh + ':00Z', bot })
eq('newest wins', roomSays([L('2105 ready', '14:00'), L('2105 is starting now', '15:00')], 'Eden 2105').signal, 'doing')
eq('not ready after ready is unknown, keeps ready', roomSays([L('2105 ready', '14:00')], 'Eden 2105').signal, 'done')
eq('hold stands', roomSays([L('police at Rustic 7', '14:00'), L('Rustic 7 ready', '15:00')], 'Rustic 7').signal, 'hold')
eq('hold cleared', roomSays([L('police at Rustic 7', '14:00'), L('Rustic 7 is all clear', '15:00'), L('Rustic 7 ready', '16:00')], 'Rustic 7').signal, 'done')
eq('left after not out', roomSays([L('Rustic 5, 7 and 8 have not come out', '14:00'), L('Rustic 8 Checked out.', '14:10')], 'Rustic 8'), null)
eq('the others are still waiting', roomSays([L('Rustic 5, 7 and 8 have not come out', '14:00'), L('Rustic 8 Checked out.', '14:10')], 'Rustic 7').signal, 'waiting')
eq('bot is not proof', roomSays([L('2105 ready', '14:00', true)], 'Eden 2105'), null)
eq('old messages ignored', roomSays([L('2105 ready', '14:00')], 'Eden 2105', Date.parse(T + '14:30:00Z')), null)

// ── the clean verdict
const open = { id: '1', state: 'open', assignee: 'Ana', date: '2026-01-10' }
const base = { unit: 'Eden 2105 - Studio', today: '2026-01-10', lines: [] }
eq('open → post, with who has it NOW', cleanVerdict({ ...base, live: open }), { go: 'post', why: 'still open in Breezeway', assignee: 'Ana' })
eq('finished live', cleanVerdict({ ...base, live: { ...open, state: 'done' } }).go, 'drop')
eq('started live', cleanVerdict({ ...base, live: { ...open, state: 'running' } }).go, 'drop')
eq('deleted live', cleanVerdict({ ...base, live: { ...open, state: 'gone' } }).go, 'drop')
eq('moved to another day', cleanVerdict({ ...base, live: { ...open, date: '2026-01-12' } }).why, 'moved to 2026-01-12 in Breezeway')
eq('duplicate task done', cleanVerdict({ ...base, live: { ...open, assignee: null }, siblings: [{ id: '2', state: 'done', assignee: 'Bea', date: '2026-01-10' }] }).go, 'drop')
eq('duplicate task has the name', cleanVerdict({ ...base, live: { ...open, assignee: null }, siblings: [{ id: '2', state: 'open', assignee: 'Bea', date: '2026-01-10' }] }).assignee, 'Bea')
eq('guest stays (Guesty)', cleanVerdict({ ...base, live: open, guest: 'stays' }).go, 'drop')
eq('ready in Slack, open in Breezeway', cleanVerdict({ ...base, live: open, lines: [L('2105 ready', '14:00')] }).go, 'drop')
eq('said they were starting three hours ago', cleanVerdict({ ...base, live: open, lines: [L('starting 2105', '11:00')], nowMs: Date.parse(T + '14:30:00Z') }).go, 'post')
eq('incident → hold', cleanVerdict({ ...base, live: open, lines: [L('police at 2105', '14:00')] }).go, 'hold')
eq('Breezeway down → not asked', cleanVerdict({ ...base, live: null }).go, 'unread')
eq('Breezeway down but Slack says ready', cleanVerdict({ ...base, live: { ...open, state: 'unread' }, lines: [L('2105 ready', '14:00')] }).go, 'drop')

// ── approval cards
const ask = { action: 'task_assign', needsTask: true, ageMin: 200 }
eq('already has a cleaner', askVerdict({ ...ask, live: open }).go, 'drop')
eq('nobody yet', askVerdict({ ...ask, live: { ...open, assignee: null } }).go, 'post')
eq('started', askVerdict({ ...ask, live: { ...open, assignee: null, state: 'running' } }).go, 'drop')
eq('note on a finished task', askVerdict({ ...ask, action: 'task_note', live: { ...open, state: 'done' } }).go, 'drop')
eq('note on a running task still goes', askVerdict({ ...ask, action: 'task_note', live: { ...open, state: 'running' } }).go, 'post')
eq('not read', askVerdict({ ...ask, live: null }).go, 'unread')
eq('gives it to Jon', askVerdict({ ...ask, self: true, live: { ...open, assignee: null } }).go, 'drop')
eq('task exists', askVerdict({ action: 'task_create', needsTask: false, ageMin: 1, similar: [open] }).go, 'drop')
eq('no such task', askVerdict({ action: 'task_create', needsTask: false, ageMin: 1, similar: [] }).go, 'post')
eq('same job', sameJob('Eden 2105 - dryer burning smell / microwave not heating', 'Dryer not working, burning smell'), true)
eq('other job', sameJob('Eden 2105 - dryer burning smell', 'Pest control (in house)'), false)

// ── safety alerts
const G = (from, text, hh, auto) => ({ from, text, at: T + hh + ':00Z', auto })
const at = T + '02:00:00Z'
eq('nobody answered', guestVerdict([], at).state, 'open')
eq('auto reply is not an answer', guestVerdict([G('us', 'Thanks for your message', '02:01', true)], at).state, 'open')
eq('answered', guestVerdict([G('us', 'Try 1 then #', '02:05')], at).state, 'handled')
eq('guest is in', guestVerdict([G('us', 'Try it now', '02:05'), G('guest', "I'm in, thanks", '02:09')], at).state, 'settled')
eq('thank you alone is not settled', guestVerdict([G('us', 'Someone is coming', '02:05'), G('guest', 'Thank you', '02:09')], at).state, 'handled')
eq('still locked out', guestVerdict([G('us', 'Try it now', '02:05'), G('guest', 'still not working', '02:09')], at).state, 'open')
eq('we say it works', guestVerdict([G('us', "I'm glad it is working now. Enjoy your stay", '02:05')], at).state, 'settled')
eq('in the lobby is not in', guestVerdict([G('guest', "we're in the lobby", '02:05')], at).state, 'open')
eq('after it is over, another question changes nothing', guestVerdict([G('guest', 'We are in. Thanks', '02:05'), G('guest', "the wifi doesn't work", '03:00')], at).state, 'settled')
eq('locked out again after we called it fixed', guestVerdict([G('us', "I'm glad it is working", '02:05'), G('guest', "The door won't open again", '02:20')], at).state, 'open')
eq('a leak is not over on a no worries', guestVerdict([G('us', 'Glad you are checked in. We are sending someone', '02:05'), G('guest', 'no worries, thanks', '02:20')], at, 'leak').state, 'handled')
eq('a leak that stopped is over', guestVerdict([G('guest', 'It stopped, thank you', '02:20')], at, 'leak').state, 'settled')
eq('messages before the report do not count', guestVerdict([G('us', 'Welcome!', '01:00')], at).state, 'open')

// ── a message that waited too long
const now = Date.parse(T + '15:00:00Z')
eq('late cleans from 40 min ago', tooOldToSend('late_cleans', T + '14:20:00Z', now), true)
eq('late cleans just written', tooOldToSend('late_cleans', T + '14:55:00Z', now), false)
eq('approved a minute ago', tooOldToSend('late_cleans', T + '14:00:00Z', now, T + '14:59:00Z'), false)
eq('a listing notice can wait', tooOldToSend('airbnb_offline', T + '02:00:00Z', now), false)

console.log(`still-open-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
