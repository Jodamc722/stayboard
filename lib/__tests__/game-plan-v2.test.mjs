// node lib/__tests__/game-plan-v2.test.mjs
// MORNING PLAN, Option A (lib/briefs/game-plan-v2.ts): the rules and the render. Made-up names only.
const R = await import('../briefs/game-plan-v2.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

eq('short keeps 8', R.short('one two three four five six seven eight'), 'one two three four five six seven eight')
eq('short cuts', R.short('one two three four five six seven eight nine', 8), 'one two three four five six seven eight…')
eq('hour 4:00 PM', R.hourOf('4:00 PM'), '4 PM')
eq('hour 3:30 PM', R.hourOf('3:30 PM'), '3:30 PM')
const d = (unit, tone = 'amber') => ({ unit, action: 'x', tag: 'T', tone })
eq('doFirst cap + dedupe', R.pickDoFirst([d('A 1'), d('a 1'), d('B 2'), d('C 3'), d('D 4')]).map(x => x.unit), ['A 1', 'B 2', 'C 3'])
eq('doFirst units split', Array.from(R.doFirstUnits([d('Rustic 9 + Rustic 21')])), ['rustic 9', 'rustic 21'])
const run = R.runOf([{ unit: 'U1', what: 'curtain' }, { unit: 'U2', what: 'door' }, { unit: 'U3' }, { unit: 'U4' }, { unit: 'U5' }, { unit: 'U6' }], new Set(['u2']), 5)
eq('run: DO FIRST stop first and red', run.stops[0], { label: 'U2 · door', red: true })
eq('run: more', run.more, 1)
eq('subject', R.planSubject({ market: 'Broward', tiles: { hot: 9 }, doFirst: [d('Eden 9')] }, 'Fri 11'), 'Plan · Broward · Fri 11 · 9 ⚡ · Eden 9')

const model = {
  market: 'Broward', dayEn: 'Fri Dec 11', dayEs: 'Viernes 11 dic',
  tiles: { fixToday: 2, hot: 9, cleans: 22, unassigned: 0 },
  doFirst: [{ unit: 'Unit <1>', action: 'Fix door.', tag: '⚠️ SAFETY · SEGURIDAD', who: 'Tess', time: '8:00 AM', tone: 'red' }],
  cleans: [{ name: 'Pat', rows: [{ unit: 'A 1', hot: true, time: '4:00 PM' }, { unit: 'A 2' }], note: 'Check A 2 first' }],
  others: [{ name: 'Gil', role: 'Maintenance / Mantenimiento', stops: [{ label: 'Unit <1> door', red: true }, { label: 'B 3 AC' }] }],
  yesterday: [{ lead: 'C 4', text: 'Confirm pickup', who: 'Lee' }], coming: [{ lead: 'Sat', text: 'Hang curtain' }],
  boardUrl: 'https://example.test/day?market=Broward',
}
const html = R.renderPlan(model, esc)
ok('no style block', !/<style/i.test(html))
ok('escapes text', html.includes('Unit &lt;1&gt;') && !html.includes('Unit <1>'))
ok('all set tile', html.includes('cleans, all set'))
ok('⚡ chip with hour', html.includes('⚡ 4 PM'))
ok('later label', html.includes('>later<'))
ok('cleaner count', html.includes('2 · <b style="color:#B54708">1 ⚡</b>'))
ok('red run stop', html.includes('<span style="color:#B42318;font-weight:800">Unit &lt;1&gt; door</span> → B 3 AC'))
ok('sections in order', ['DO FIRST', 'CLEANS', 'MAINTENANCE', 'FROM YESTERDAY', 'COMING UP', 'Live board'].map(x => html.indexOf(x)).every((v, i, a) => v > 0 && (i === 0 || v > a[i - 1])))
ok('preheader = first DO FIRST', html.includes('mso-hide:all">Unit &lt;1&gt;: Fix door.'))
const bad = R.renderPlan({ ...model, tiles: { ...model.tiles, unassigned: 3 }, yesterday: [], coming: [], doFirst: [] }, esc)
ok('unassigned tile: big number = unassigned', bad.includes('>3</div><div style="font-size:13px;line-height:16px;font-weight:700;color:#B42318;padding-top:4px">no cleaner</div>') && bad.includes('sin asignar') && bad.includes('of 22 cleans · de 22'))
const zero = R.renderPlan({ ...model, tiles: { ...model.tiles, fixToday: 0 } }, esc)
ok('0 fix tile is grey', zero.includes('background:#F2F4F7;border-radius:12px;padding:12px 6px 10px;text-align:center"><div style="font-size:30px;line-height:32px;font-weight:800;color:#475467">0<'))
ok('header short', html.includes('MAINTENANCE · MANTENIMIENTO') && !html.includes('OTROS'))
const esH = R.renderPlan({ ...model, lang: 'es' }, esc)
ok('es: sub-line + later', esH.includes('En orden. ⚡ = llega huésped hoy') && esH.includes('>después<') && !esH.includes('>later<'))
const fl = R.renderPlan({ ...model, cleans: [{ name: 'No cleaner yet', rows: [{ unit: 'Z 1' }], flag: true }], others: [{ name: 'No tech yet', role: 'Maintenance', stops: [{ label: 'Z 2' }], flag: true }] }, esc)
ok('flag cards amber', (fl.match(/background:#FEF0C7;border-radius:8px/g) || []).length === 2 && (fl.match(/width="4" style="background:#B54708/g) || []).length === 2)
eq('clip short stays', R.clip('Fix the door.'), 'Fix the door.')
const long = 'Guest says the lounge door lock is broken and the door will not close all the way so they cannot leave the unit safely'
ok('clip ~110, word cut, no ellipsis', R.clip(long).length <= 110 && !R.clip(long).endsWith('…') && long.startsWith(R.clip(long)) && R.clip(long).length > 80)
ok('empty sections hidden', !bad.includes('FROM YESTERDAY') && !bad.includes('COMING UP'))
ok('nothing urgent', bad.includes('Nothing urgent'))
eq('drop masked code', R.dropMasked('Guest says the lounge door lock is broken, code [redacted].'), 'Guest says the lounge door lock is broken.')
eq('drop masked dots', R.dropMasked('New door code is •••• from today'), 'from today')
eq('drop masked no punct', R.dropMasked('Fix lounge door lock code [redacted]'), 'Fix lounge door lock')
eq('drop keeps clean text', R.dropMasked('AC leak in the bedroom'), 'AC leak in the bedroom')
ok('flag count right-aligned', R.renderPlan({ ...model, cleans: [{ name: 'No cleaner yet', rows: [{ unit: 'Z 1' }], flag: true }] }, esc).includes('<td align="right" style="color:#B54708'))
console.log(`game-plan-v2: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
