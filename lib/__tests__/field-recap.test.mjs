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
eq('redact null → item counted, not shown', [R.recapSection({ followups: [{ text: 'x', unit: 'U1' }] }, {}, esc, 6, () => null).lines.length, R.recapSection({ followups: [{ text: 'x', unit: 'U1' }] }, {}, esc, 6, () => null).extra], [0, 1])
eq('plain numbers stay', R.noCodes('unit 1406, 3 towels'), 'unit 1406, 3 towels')

// reportLinkSafe (Vic 12-15): an owner sees a report link only when no answer carries a code. Fake answers only.
eq('unreadable = unsafe', R.reportLinkSafe(null), false)
eq('no rows = safe', R.reportLinkSafe([]), true)
eq('Door Code answer hides', R.reportLinkSafe([{ action: 'Beds made', response: 'Yes' }, { action: 'Door Code:', response: '1234' }]), false)
eq('code question with yes stays', R.reportLinkSafe([{ action: 'Door code works?', response: 'Yes' }]), true)
eq('código in section', R.reportLinkSafe([{ action: 'Escriba', section_name: 'Clave de la puerta', response: '9911' }]), false)
eq('code in a note hides', R.reportLinkSafe([{ action: 'Kitchen', response: 'Yes', note: 'lockbox 5530 at the gate' }]), false)
eq('plain answers stay', R.reportLinkSafe([{ action: 'Towels', response: '6' }, { action: ['Living', 'room'], response: 'Clean', note: 'unit 1406, 3 towels' }]), true)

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
eq('closed task drops off; the masked one is counted, not shown', s.lines.length, 1)
eq('closed count', s.closedOvernight, 1)
ok('unit in bold', s.lines[0].html.startsWith('<b>Harbor 103</b>'))
ok('code never shown', !JSON.stringify(s).includes('5566') && !JSON.stringify(s).includes('••••'))
ok('escaped', s.lines[0].html.includes('&lt;restock&gt;'))
eq('done line', s.doneLine, 'Harbor 104: Deep clean')
eq('coming line', s.comingLine, 'Owner visit Friday')
eq('note', s.note, 'Quiet night')
eq('masked item in extra', s.extra, 1)

const many = { followups: Array.from({ length: 9 }, (_, i) => ({ text: 'item ' + i })) }
const m = R.recapSection(many, {}, esc)
eq('capped at 6', m.lines.length, 6)
eq('+3 more', m.extra, 3)
eq('cap option', R.recapSection(many, {}, esc, 4).extra, 5)

const allClosed = R.recapSection({ followups: [{ text: 'x', bw_task_id: 'a' }], done: [{ text: 'y' }] }, { a: 'Completed' }, esc)
eq('all closed still shows done', allClosed.lines.length, 0)
eq('done kept', allClosed.doneLine, 'y')
eq('only closed, nothing else → no section', R.recapSection({ followups: [{ text: 'x', bw_task_id: 'a' }] }, { a: 'cancelled' }, esc), null)
eq('long single word cut hard', R.recapSection({ followups: [{ text: 'z'.repeat(500) }] }, {}, esc).lines[0].html.length, 280)

// Word-boundary cuts and doubled phrases (Field Run review 2026-12-11)
eq('cut at word', R.cutWords('He asked for more towels today', 14), 'He asked for…')
ok('cut never mid-word', !/\bto…$/.test(R.cutWords('Please check the stain removal on the sofa', 20)))
eq('short stays', R.cutWords('short', 10), 'short')
eq('doubled phrase', R.dropRepeats('the key is inside is inside the unit'), 'the key is inside the unit')
eq('single words left alone', R.dropRepeats('Bora Bora no no'), 'Bora Bora no no')
eq('triple phrase', R.dropRepeats('call back call back call back now'), 'call back now')

// Market unit numbers survive the redactor (fix 1B). A fake redactor that masks every 3-5 digit number near door/code/lock.
const fakeRedact = s => s.replace(/(door|code|lock)[^.]{0,40}/gi, m => m.replace(/\b\d{3,5}\b/g, '[redacted]'))
const units = R.unitNumbersOf(['Eden 1101 - Suite', 'Eden 1103 - Suite', 'Oscar 2204', '17WEST - 402 - 2BR', 'Rustic 14 - 1BR'])
eq('unit numbers from nicknames', [...units].sort(), ['1101', '1103', '2204', '402'])
const one = (text, keep = units) => R.keepUnitNumbers(text, keep, x => R.noCodes(fakeRedact(x)))
eq('kept before the code word; masked within 30 chars after it', one('Eden 1101 and 1103 shared one door code, so a guest for 1103 entered 1101'), 'Eden 1101 and 1103 shared one door code, so a guest for [redacted] entered 1101')
eq('unit before lock kept, unit after lock masked', one('Oscar: 2204 lock, 1101 caulking'), 'Oscar: 2204 lock, [redacted] caulking')
eq('no keep set: masked as before', one('door codes failed (402 x5)', null), 'door codes failed ([redacted] x5)')
eq('single unit after door words masked even with set', one('door codes failed (402 x5)'), 'door codes failed ([redacted] x5)')
ok('unit-shaped code after "code" masked: ' + one('new code 1103 for the gate'), !one('new code 1103 for the gate').includes('1103'))
ok('after "code is" masked: ' + one('the code is 1101'), !one('the code is 1101').includes('1101'))
eq('pin: masked', one('pin: 2204 works'), 'pin: •••• works')
eq('before # masked', one('enter 1101# at the door'), 'enter ••••# at the door')
ok('non-unit code still masked: ' + one('door code 4821 for 1101'), !one('door code 4821 for 1101').includes('4821'))
ok('non-unit 4 digits near lock masked: ' + one('lock 9911 broken'), !one('lock 9911 broken').includes('9911'))
ok('unit after a code is masked too', !one('door code 4821 for 1101').includes('1101'))
eq('code word, own redactor off', R.keepUnitNumbers('the code is 1101', units, R.noCodes), 'the code is ••••')
eq('pin, own redactor off', R.keepUnitNumbers('pin: 2204 works', units, R.noCodes), 'pin: •••• works')
// Security review of PR 253: must mask even when the number is a unit (units 1101, 1103, 4821 here)
const vicUnits = new Set(['1101', '1103', '4821', '1406'])
const only = (x) => R.keepUnitNumbers(x, vicUnits, R.noCodes)
for (const [x, num] of [['door 1103', '1103'], ['gate 1103', '1103'], ['lock 1103', '1103'], ['entry 4821', '4821'], ['the code is now 1103', '1103'], ['code for 1406 is 4821', '4821'], ['wifi 1101', '1101'], ['alarm: 1101', '1101'], ['access 1103 then left', '1103']]) ok('masks: ' + x + ' → ' + only(x), !only(x).includes(num))
// Lists of unit numbers are kept unless the code word is right before them
// Security review of PR 253, round 2: no list carve-out. All must mask (units 402, 408, 513, 1101, 1103).
const vic2 = new Set(['402', '408', '513', '1101', '1103'])
for (const x of ['codes 402, 408', 'door codes are 402, 408', 'new codes: 402, 408', 'codes are now 1101, 1103', 'gate is 402, 408', 'codes were 402,408', 'pin 402 408', 'door code for 402 is 1103, 408']) { const o = R.keepUnitNumbers(x, vic2, R.noCodes); ok('masks: ' + x + ' → ' + o, !/\d/.test(o)) }
eq('units before the code words kept', R.recapSection({ followups: [{ text: '17 West 402, 408, 513: door codes failed all day' }] }, {}, esc, 6, fakeRedact, vic2).lines[0].html, '17 West 402, 408, 513: door codes failed all day')
ok('token never leaks', !/⁣|UNIT[A-Z]/.test(one('402 402 402 door 1101 1103 2204')))

// Never a mask in the email (Mia): masked sentences drop; an all-masked item becomes +N more
eq('masked sentence dropped', R.dropMasked('Eden 1101 and 1103 shared one door code. New code for 1103 is ••••.'), 'Eden 1101 and 1103 shared one door code.')
eq('[redacted] sentence dropped', R.dropMasked('Lock [redacted] broken; towels done'), 'towels done')
const allMasked = R.recapSection({ followups: [{ text: 'door code 4821', unit: 'Eden' }, { text: 'Order towels' }] }, {}, esc, 6, fakeRedact, units)
eq('all-masked item counted in extra', [allMasked.lines.length, allMasked.extra, allMasked.lines[0].html], [1, 1, 'Order towels'])
const onlyMasked = R.recapSection({ followups: [{ text: 'door code 4821' }] }, {}, esc, 6, fakeRedact, units)
eq('only masked items still give a section with +N', [onlyMasked.lines.length, onlyMasked.extra], [0, 1])
ok('no mask ever in a rendered line', !/redacted|••/.test(JSON.stringify(R.recapSection({ followups: [{ text: 'Eden 1101 and 1103 shared one door code, so a guest for 1103 entered 1101. Fixed by noon.' }] }, {}, esc, 6, fakeRedact, units))))
// maskAnswer (Vic 12-11): the code word is in the question, the answer is a bare number.
eq('answer to "Door Code:" is dots', R.maskAnswer('Door Code:', '4821'), '••••')
eq('answer to "Gate PIN" is dots', R.maskAnswer('Gate PIN', 'A1b2'), '••••')
eq('wifi password answer is dots', R.maskAnswer('Wifi password', 'beachhouse'), '••••')
eq('yes/no on a door question keeps its meaning', [R.maskAnswer('Door working?', 'No'), R.maskAnswer('Lockbox OK', 'yes')], ['No', 'yes'])
eq('other questions: only the noCodes mask', R.maskAnswer('Towels count', '12'), '12')
eq('other questions: a code inside the answer still masked', R.maskAnswer('Notes', 'new door code 5521'), 'new door code ••••')
eq('empty answer stays empty', R.maskAnswer('Door Code:', ''), '')
ok('"locked" is not a code question', R.maskAnswer('Is the balcony locked?', '2 doors') === '2 doors')
console.log(`field-recap: ${pass}/${pass + fail}`)
if (fail) process.exit(1)
