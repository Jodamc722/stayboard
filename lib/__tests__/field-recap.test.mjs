// node lib/__tests__/field-recap.test.mjs
// YESTERDAY, WHAT NEEDS FOLLOW-UP (lib/briefs/field-recap.ts): the supervisor recap inside the Field Run.
const R = await import('../briefs/field-recap.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

eq('code after "code"', R.noCodes('door code 4821 works'), 'door code •••• works')
eq('code with colon', R.noCodes('Code: 123456'), 'Code: ••••')
eq('código', R.noCodes('código es 9911'), 'código es ••••')
eq('pin', R.noCodes('pin 0042'), 'pin ••••')
eq('# unit-ish', R.noCodes('lockbox # 7788'), 'lockbox # ••••')
for (const x of ['door 4821', 'lockbox 5530 at Eden', 'gate is 1234', '4821# to enter', 'keypad 908172', 'code for 1406 is 4821']) ok('masked: ' + x + ' → ' + R.noCodes(x), !/\d{4}/.test(R.noCodes(x).replace('1406', '')) && R.noCodes(x).includes('••••'))
eq('code for unit: overmasks', R.noCodes('code for 1406 is 4821'), 'code for •••• is ••••')
eq('redact runs first', R.recapSection({ followups: [{ text: 'secret thing' }] }, {}, esc, 6, () => '[hidden]').lines[0].html, '[hidden]')
eq('redact null → empty', R.recapSection({ followups: [{ text: 'x', unit: 'U1' }] }, {}, esc, 6, () => null).lines[0].html, '')
eq('plain numbers stay', R.noCodes('unit 1406, 3 towels'), 'unit 1406, 3 towels')

eq('day before', R.dayBefore('2026-12-11'), '2026-12-10')
eq('day before across a month', R.dayBefore('2027-01-01'), '2026-12-31')

eq('no row', R.recapSection(null, {}, esc), null)
eq('empty row', R.recapSection({ followups: [], done: [], coming: [], note: '' }, {}, esc), null)
eq('ids', R.recapTaskIds({ followups: [{ text: 'a', bw_task_id: 11 }, { text: 'b' }], done: [{ text: 'c', bw_task_id: '12' }], coming: [{ text: 'd', bw_task_id: 11 }] }), ['11', '12'])
eq('no ids on null', R.recapTaskIds(null), [])

const row = {
  followups: [
    { unit: 'Harbor 101', text: 'AC leaking, tech booked', bw_task_id: 1 },
    { unit: 'Harbor 102', text: 'Guest said door code 5566 sticks', bw_task_id: 2 },
    { unit: 'Harbor 103', text: 'Towels short <restock>' },
    { text: '   ' },
  ],
  done: [{ unit: 'Harbor 104', text: 'Deep clean' }],
  coming: [{ text: 'Owner visit Friday' }],
  note: 'Quiet night',
}
const s = R.recapSection(row, { '1': 'finished', '2': 'in_progress' }, esc)
eq('closed task drops off', s.lines.length, 2)
eq('closed count', s.closedOvernight, 1)
ok('unit in bold', s.lines[0].html.startsWith('<b>Harbor 102</b>'))
ok('code hidden', !s.lines[0].html.includes('5566') && s.lines[0].html.includes('••••'))
ok('escaped', s.lines[1].html.includes('&lt;restock&gt;'))
eq('done line', s.doneLine, 'Harbor 104: Deep clean')
eq('coming line', s.comingLine, 'Owner visit Friday')
eq('note', s.note, 'Quiet night')
eq('no extra', s.extra, 0)

const many = { followups: Array.from({ length: 9 }, (_, i) => ({ text: 'item ' + i })) }
const m = R.recapSection(many, {}, esc)
eq('capped at 6', m.lines.length, 6)
eq('+3 more', m.extra, 3)
eq('cap option', R.recapSection(many, {}, esc, 4).extra, 5)

const allClosed = R.recapSection({ followups: [{ text: 'x', bw_task_id: 'a' }], done: [{ text: 'y' }] }, { a: 'Completed' }, esc)
eq('all closed still shows done', allClosed.lines.length, 0)
eq('done kept', allClosed.doneLine, 'y')
eq('only closed, nothing else → no section', R.recapSection({ followups: [{ text: 'x', bw_task_id: 'a' }] }, { a: 'cancelled' }, esc), null)
eq('long text trimmed', R.recapSection({ followups: [{ text: 'z'.repeat(500) }] }, {}, esc).lines[0].html.length, 280)

console.log(`field-recap: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
