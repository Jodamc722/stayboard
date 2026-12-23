// node lib/__tests__/brief-gate-rules.test.mjs
import * as G from '../briefs/brief-gate-rules.ts'
let pass = 0, fail = 0
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL', name, '\n  got ', a, '\n  want', b) } }
const head = (label, n) => `<tr><td colspan="4"><b style="color:red">${label}</b> <span style="color:#999;font-size:12px">· ${n} — nobody's list</span></td></tr>`
const html = '<p>ok</p>' + head('NO ONE ASSIGNED', 2) + head('TO CONFIRM, GUEST IN HOUSE', 1)
eq('header count', G.headerCount(html, 'unassigned'), 2)
eq('spanish header', G.headerCount(head('NADIE ASIGNADO', 3), 'unassigned'), 3)
eq('missing header', G.headerCount('<p></p>', 'toConfirm'), null)
const today = '2026-12-11'
const stays = [
  { listing_id: 'a', check_in: '2026-12-09', check_out: '2026-12-14', status: 'confirmed' },
  { listing_id: 'b', check_in: '2026-12-09', check_out: '2026-12-11', status: 'confirmed' },
  { listing_id: 'c', check_in: '2026-12-10', check_out: '2026-12-15', status: 'inquiry' },
  { listing_id: 'd', check_in: '2026-12-12', check_out: '2026-12-15', status: 'confirmed' },
]
eq('only a confirmed stay past today', G.staysPastToday(['a', 'b', 'c', 'd'], stays, today), ['a'])
// Same-day turn (12-23): the guest leaving today plus the next guest arriving today. Neither is "in house past today".
const turn = [
  { listing_id: 'e', check_in: '2026-12-08', check_out: '2026-12-11', status: 'confirmed' },
  { listing_id: 'e', check_in: '2026-12-11', check_out: '2026-12-15', status: 'confirmed' },
]
eq('same-day turn: arriving guest does not count', G.staysPastToday(['e'], turn, today), [])
eq('clean brief passes', G.checkBrief({ html, counts: { unassigned: 2, toConfirm: 1 } }, ['b'], stays, today), { pass: true, failures: [] })
const r = G.checkBrief({ html: html + '<p>Eden 1101 and [redacted]</p>', counts: { unassigned: 3, toConfirm: 0 } }, ['a', 'b'], stays, today, l => 'Unit ' + l)
eq('every failure named', r.failures, [
  'A masked value is printed ("[redacted]" or "••").',
  'No one assigned: the section header says 2, the count says 3.',
  'To confirm: the section shows 1 but the count is 0.',
  'Called unassigned while a confirmed guest stays past today: Unit a.',
])
eq('bullets count as a mask', G.checkBrief({ html: 'door ••••#', counts: {} }, [], [], today).pass, false)
eq('a count with no section', G.checkBrief({ html: '<p></p>', counts: { unassigned: 1 } }, [], [], today).failures, ['No one assigned: the count says 1 but the section is missing.'])
console.log(`brief-gate-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
