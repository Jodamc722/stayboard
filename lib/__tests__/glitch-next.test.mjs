// node lib/__tests__/glitch-next.test.mjs — the next step on every glitch card (revamp PR 1, 2026-12-10).
const R = await import('../glitch-next.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }
const T = '2026-12-10'
const n = (c) => R.nextStep({ status: 'pool', ...c }, T)
const line = (c) => { const s = n(c); return s ? R.nextLine(s) : null }
ok('closed has no step', n({ status: 'closed' }) === null && n({ status: 'resolved' }) === null)
ok('open, no task', line({}) === 'Next: open a Breezeway task for the crew. Guest team.', line({}))
ok('open, no task, guest in house', /in house: open a Breezeway task now/.test(line({ check_in: '2026-12-08', check_out: '2026-12-12' })))
ok('vendor visit instead of a task', /confirm the Acme visit/.test(line({ vendor_name: 'Acme' })))
ok('task deleted', line({ breezeway_task_id: '1', task_status: 'deleted' }) === 'Next: the Breezeway task was deleted; reopen it or close the card. Guest team.')
ok('task done: tell the guest', /crew finished; tell the guest/.test(line({ status: 'ops', breezeway_task_id: '1', task_status: 'completed', assignee: 'Karla Valle' })) && /Karla\.$/.test(line({ status: 'ops', breezeway_task_id: '1', task_status: 'completed', assignee: 'Karla Valle' })))
ok('open with a task, no owner', /pick an owner and move it to With ops/.test(line({ breezeway_task_id: '1', task_status: 'created' })))
ok('ops running', /crew is on it/.test(line({ status: 'ops', breezeway_task_id: '1', task_status: 'in_progress' })))
ok('ops past due', /past its due date \(Dec 8\)/.test(line({ status: 'ops', breezeway_task_id: '1', task_status: 'created', due_date: '2026-12-08' })))
ok('ops not started, due later', /start the task by Dec 12/.test(line({ status: 'ops', breezeway_task_id: '1', task_status: 'created', due_date: '2026-12-12' })))
ok('ops no due date', /set a due date/.test(line({ status: 'ops', breezeway_task_id: '1', task_status: 'created' })))
ok('follow-up', line({ status: 'guest_followup' }) === 'Next: send the guest the follow-up, then close. Guest team.')
ok('follow-up after checkout', /guest checked out Nov 3, likely safe to close/.test(line({ status: 'guest_followup', check_in: '2026-10-30', check_out: '2026-11-03' })))
ok('refund over the cap: sign off', (() => { const s = n({ status: 'refund', refund_approved: 220, refund_needs_approval: true }); return s.canSignOff && s.refundAmount === 220 && /sign off the \$220 refund/.test(s.text) })())
ok('refund with advisor number', /advisor suggests \$85; approve it or change it/.test(line({ status: 'refund', refund_recommended: 85 })))
ok('refund advisor says none', /suggests no refund/.test(line({ status: 'refund', refund_recommended: 0 })))
ok('refund, no advice yet', /run the refund advisor/.test(line({ status: 'refund' })))
ok('manager review', line({ status: 'manager_review' }) === 'Next: approve the close, or send it back with a note. Manager.')
ok('every open lane has a step', ['pool', 'ops', 'incident', 'guest_followup', 'refund', 'manager_review', ''].every(s => n({ status: s })))
const BLAME = /\b(fail|failed|missed|overdue|late|forgot|nobody)\b/i
const all = [{}, { breezeway_task_id: '1', task_status: 'deleted' }, { status: 'ops', breezeway_task_id: '1', task_status: 'created', due_date: '2026-12-01' }, { status: 'guest_followup' }, { status: 'refund' }]
ok('no blame words', all.every(c => !BLAME.test(line(c))))
ok('in house uses the stay dates', R.inHouse({ status: 'pool', check_in: '2026-12-10', check_out: '2026-12-11' }, T) && !R.inHouse({ status: 'pool', check_in: '2026-12-05', check_out: '2026-12-10' }, T))
// summary
const cards = [
  { id: 'a', status: 'pool', unit: 'Eden 2 - 2BR', check_in: '2026-12-08', check_out: '2026-12-12', due_date: '2026-12-09' },
  { id: 'b', status: 'ops', unit: 'Capri 101', breezeway_task_id: '1', task_status: 'completed' },
  { id: 'c', status: 'guest_followup', unit: 'Arya 2008', check_in: '2026-10-30', check_out: '2026-11-03' },
  { id: 'd', status: 'refund', unit: 'Nomad 4', refund_approved: 220, refund_needs_approval: true },
  { id: 'e', status: 'closed', unit: 'Old', refund_approved: 50, refund_needs_approval: true },
  { id: 'f', status: 'resolved', unit: 'Older' },
]
const F = R.summaryFacts(cards, T, 5)
ok('facts: open uses the one count', F.open === 4, JSON.stringify(F))
ok('facts: past due, in house, likely close, refunds incl. closed cards', F.pastDue === 1 && F.inHouse === 1 && F.inHouseUnits[0] === 'Eden 2' && F.likelyClose === 2 && F.refundsWaiting === 2 && F.heard === 5)
const plain = R.plainSummary(F)
ok('plain line', plain.startsWith('4 glitches open, 1 past due. 1 guest is in house with an open issue (Eden 2).') && /Eve heard 5 issues/.test(plain), plain)
ok('plain line passes its own check', R.summaryOk(plain, F))
ok('a made-up number is refused', !R.summaryOk('There are 7 glitches open.', F))
ok('blame words are refused', !R.summaryOk('4 glitches open and the team missed 1.', F))
ok('unit numbers are allowed', R.summaryOk('Capri 101 and Arya 2008 look ready to close; 4 are open.', F))
ok('heard is clamped', R.summaryFacts([], T, 'x').heard === 0 && R.summaryFacts([], T, 5000).heard === 999)
console.log(`glitch-next: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
