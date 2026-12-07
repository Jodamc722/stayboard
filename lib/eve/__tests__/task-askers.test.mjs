// node lib/eve/__tests__/task-askers.test.mjs
// WHO MAY ASK EVE FOR A BREEZEWAY TASK IN SLACK, AND WHEN THEIR ASK IS THE YES (Jon, 2026-12-07: "I
// should be able to request Breezway tax creation from Slack same for our supervisors and field
// coordinator Karla, operations manager, Roberto, etc.").
const T = await import('../task-askers.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

// Who.
ok('an admin may ask', T.mayAskForTasks({ admin: true, accessRole: 'admin' }))
ok('the owner may ask even with no role on record', T.mayAskForTasks({ admin: true, accessRole: null }))
eq('a Manager (field coordinator, operations manager, supervisor) and Ops may ask', ['manager', 'ops', 'Manager', ' OPS '].map(r => T.mayAskForTasks({ accessRole: r })), [true, true, true, true])
eq('Customer Service, maintenance, sales, data, marketing and a partner may not', ['cs', 'cs_manager', 'maintenance', 'sales', 'data', 'marketing_team', 'partner_viewer'].map(r => T.mayAskForTasks({ accessRole: r })), [false, false, false, false, false, false, false])
eq('nobody we cannot place may ask', [T.mayAskForTasks(null), T.mayAskForTasks(undefined), T.mayAskForTasks({}), T.mayAskForTasks({ accessRole: '' })], [false, false, false, false])
eq('the one action their ask approves is making a task', T.TASK_ASK_ACTIONS, ['task_create'])

// A plain yes, and her offer.
eq('a plain yes in English and Spanish', ['yes', 'Yes.', 'yes please', 'ok', 'sure!', 'sí', 'si', 'Sí, por favor', 'dale', 'please do'].map(T.saidYes), [true, true, true, true, true, true, true, true, true, true])
eq('a yes with something after it is a new instruction, not a plain yes', ['yes but tomorrow', 'yes assign it to Dana', 'no', 'not yet', '', 'yesterday the AC broke'].map(T.saidYes), [false, false, false, false, false, false])
ok('she offered to make a task', T.offeredTask('The drain is still clogged and nothing is open for it. Want me to create a maintenance task for today?'))
ok('she offered, in Spanish', T.offeredTask('No hay nada abierto para eso. ¿Quieres que cree una tarea de mantenimiento para hoy?'))
ok('an answer that only mentions a task is not an offer', !T.offeredTask('The task is open in Breezeway, assigned to Dana and due today.'))
ok('an offer of something else is not an offer of a task', !T.offeredTask('Want me to post that in the channel?'))

// When the ask is the yes.
const base = { action: 'task_create', ownYes: ['task_create'], mode: 'propose', rung: 2, asked: true, question: 'create a task for the drain', prevAnswer: '' }
ok('a task asker who asks in words: created now', T.ownYesApplies(base))
ok('a plain yes to her offer: created now', T.ownYesApplies({ ...base, asked: false, question: 'yes', prevAnswer: 'Nothing is open for it. Want me to create a maintenance task for today?' }))
ok('a plain yes with no offer before it is nothing', !T.ownYesApplies({ ...base, asked: false, question: 'yes', prevAnswer: 'It is assigned to Dana and due today.' }))
ok('a plain yes with no previous message is nothing', !T.ownYesApplies({ ...base, asked: false, question: 'yes', prevAnswer: undefined }))
ok('not asked for and not a yes: nothing', !T.ownYesApplies({ ...base, asked: false, question: 'what is late today?' }))
ok('somebody who is not a task asker gets no lift', !T.ownYesApplies({ ...base, ownYes: null }) && !T.ownYesApplies({ ...base, ownYes: [] }))
eq('only making a task is lifted, whatever a caller puts on the list', ['slack_post', 'guest_reply_send', 'guesty_write', 'task_cancel', 'task_assign'].map(a => T.ownYesApplies({ ...base, action: a, ownYes: ['task_create', a] })), [false, false, false, false, false])
eq('the off switch holds: draft, observe and off are not lifted', [['draft', 1], ['observe', 0], ['observe', 2], ['deferred', 2]].map(([mode, rung]) => T.ownYesApplies({ ...base, mode, rung })), [false, false, false, false])
ok('a rung that already acts needs no lift', !T.ownYesApplies({ ...base, mode: 'act', rung: 3 }))

// One action only, where they may not otherwise direct her.
eq('limited to making a task', ['task_create', 'slack_post', 'task_cancel', 'guest_reply_send'].map(a => T.actionAllowedHere(a, ['task_create'])), [true, false, false, false])
eq('no limit set: the rungs decide', ['task_create', 'slack_post'].map(a => [T.actionAllowedHere(a, null), T.actionAllowedHere(a, undefined), T.actionAllowedHere(a, [])]), [[true, true, true], [true, true, true]])

// The link to the task (Jon, 2026-12-07: "it should link the taks once created").
const L = 'https://app.breezeway.io/task/'
eq('a task id becomes its Breezeway link', T.taskLink('170713965'), L + '170713965')
eq('nothing that is not a plain id becomes a link', ['', null, undefined, '12 34', '1/2', 'a?b=1', 'x'.repeat(41)].map(T.taskLink), ['', '', '', '', '', '', ''])
eq('the link is added when she left it out', T.withTaskLinks('Created the deep clean on Unit A for Dec 13, task #555.', [{ ref: '555', link: L + '555' }]), 'Created the deep clean on Unit A for Dec 13, task #555.\n<' + L + '555|Open task #555 in Breezeway>')
eq('a reply that already has the link is left as it is', T.withTaskLinks('Created it: ' + L + '555', [{ ref: '555', link: L + '555' }]), 'Created it: ' + L + '555')
ok('another task with a longer number is not mistaken for this one', T.withTaskLinks('See ' + L + '5551', [{ ref: '555', link: L + '555' }]).endsWith('<' + L + '555|Open task #555 in Breezeway>'))
eq('nothing made, nothing added', [T.withTaskLinks('Hello', []), T.withTaskLinks('Hello', null), T.withTaskLinks('Hello', undefined)], ['Hello', 'Hello', 'Hello'])
eq('the same task twice is one line', T.withTaskLinks('Done.', [{ ref: '7', link: L + '7' }, { ref: '7', link: L + '7' }]), 'Done.\n<' + L + '7|Open task #7 in Breezeway>')
eq('at most three lines', T.withTaskLinks('Done.', ['1', '2', '3', '4', '5'].map(r => ({ ref: r, link: L + r }))).split('\n').length, 4)
eq('the link is built from the id, never from what a caller passed as the link', T.withTaskLinks('Done.', [{ ref: '9', link: 'https://example.invalid/x' }]), 'Done.\n<' + L + '9|Open task #9 in Breezeway>')
ok('a ref that is not an id adds nothing', T.withTaskLinks('Done.', [{ ref: 'not an id', link: '' }]) === 'Done.')

console.log(`task askers: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
