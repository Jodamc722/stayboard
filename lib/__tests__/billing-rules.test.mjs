// node lib/__tests__/billing-rules.test.mjs
// BILLABLE HOURS, THE SIMPLE RULES (Jon, 2026-12-15). Every name and number is made up.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"), import.meta.url)
const R = await import('../billing-rules.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const EV = { photos: 3, words: 12, answered: 4, items: 4 }
// proof tests below set hours so only proof decides
const T = (o = {}) => ({ name: 'Fix leaking faucet', description: 'Kitchen faucet drips under the sink', department: 'maintenance', actualMinutes: 50, billedHours: null, itemsOwner: 0, excluded: false, routine: false, evidence: EV, legacyFlags: [], hasOwner: true, ...o })

// ── hours ──
eq('clock rounds up to 15 min', R.clockHours(50), 1)
eq('15 minutes at least (reference)', R.clockHours(3), 0.25)
eq('no clock, null', R.clockHours(0), null)
eq('typed hours snap up', R.stepHours(1.1), 1.25)
eq('typed exact', R.stepHours(2), 2)

// ── MANUAL TIME ONLY (Jon 2027-01-01): the clock never bills ──
const a = R.judgeTask(T())
eq('clock alone: no time entered, needs team, $0', [a.bucket, a.hours, a.hoursFrom, a.amount, a.flags], ['needs_team', 0, 'none', 0, ['no_time_entered']])
ok('the clock is named for reference', /clock 1h, reference only/.test(a.why.no_time_entered || ''))
ok('not approvable', !R.canApprove(a))
const s1 = R.judgeTask(T({ billedHours: 1 }))
eq('hours set bill', [s1.bucket, s1.hours, s1.hoursFrom, s1.amount, s1.flags], ['ready', 1, 'set', 40, []])
ok('approvable', R.canApprove(s1))
eq('parts at cost on top', R.judgeTask(T({ billedHours: 1, itemsOwner: 12.5 })).amount, 52.5)
eq('hours set far over the clock still bill (the clock is not the time)', R.judgeTask(T({ actualMinutes: 4, billedHours: 1.5 })).bucket, 'ready')
const lab = R.judgeTask(T({ laborEntered: 60 }))
eq('Breezeway labor line sets the hours', [lab.hours, lab.hoursFrom, lab.amount, lab.bucket], [1.5, 'labor_line', 60, 'ready'])
eq('labor line rounds up to 15 minutes', R.judgeTask(T({ laborEntered: 25 })).hours, 0.75)
eq('labor line $5 = 15 minutes, the smallest charge', R.judgeTask(T({ laborEntered: 5 })).amount, 10)
eq('hours set win over the labor line', R.judgeTask(T({ billedHours: 2, laborEntered: 40 })).hours, 2)
eq('typed 10 minutes bills 15', R.judgeTask(T({ billedHours: 1 / 6 })).amount, 10)
eq('parts only, no time: still a check', R.judgeTask(T({ actualMinutes: null, itemsOwner: 30 })).flags, ['no_time_entered'])

// ── delivery ──
const d = R.judgeTask(T({ name: 'Deliver towels to unit', description: '' }))
eq('pure delivery is $0, not billed', [d.bucket, d.amount, d.flags], ['not_billed', 0, ['delivery']])
eq('pick up palm leaves', R.judgeTask(T({ name: 'Pick up palm leaves', description: '' })).bucket, 'not_billed')
eq('purchase run', R.judgeTask(T({ name: 'Purchase velcro', description: '' })).bucket, 'not_billed')
const dw = R.judgeTask(T({ name: 'Replace signs, they arrived at the laundry' }))
eq('delivery with work bills the work hours typed', [dw.bucket, dw.flags.includes('delivery'), dw.amount], ['needs_team', true, 0])
eq('…once the hours are set', R.judgeTask(T({ name: 'Replace signs, they arrived at the laundry', billedHours: 1 })).amount, 40)

// ── not maintenance ──
const h = R.judgeTask(T({ department: 'housekeeping', name: 'Onboarding clean' }))
eq('housekeeping held at $0', [h.bucket, h.amount, h.flags], ['not_billed', 0, ['not_maintenance']])
eq('inspection held', R.judgeTask(T({ department: 'inspection' })).bucket, 'not_billed')
eq('excluded is not billed, no flag', R.judgeTask(T({ excluded: true })).flags, [])

// ── proof ──
eq('no photos', R.judgeTask(T({ evidence: { ...EV, photos: 0 } })).proofMissing, ['photos'])
eq('checklist half done', R.judgeTask(T({ evidence: { ...EV, answered: 2 } })).proofMissing, ['checklist'])
eq('no checklist on the template is fine', R.judgeTask(T({ evidence: { ...EV, answered: 0, items: 0 } })).proofMissing, [])
eq('no words anywhere', R.judgeTask(T({ description: '', evidence: { ...EV, words: 1 } })).proofMissing, ['description'])
eq('the description counts', R.judgeTask(T({ evidence: { ...EV, words: 0 } })).proofMissing, [])
const u = R.judgeTask(T({ evidence: null }))
eq('never checked goes to the team', [u.bucket, u.proofMissing], ['needs_team', ['unchecked']])

// ── check this ──
const big = R.judgeTask(T({ actualMinutes: 300, billedHours: 4.5 }))
ok('over $150 is a check', big.flags.includes('check_this') && /over \$150/.test(big.why.check_this))
ok('a check still approves', R.canApprove(big))
const run = R.judgeTask(T({ actualMinutes: 2000 }))
ok('a runaway clock bills nothing', run.amount === 0 && run.flags.includes('no_time_entered') && !run.needsHours)
const runSet = R.judgeTask(T({ actualMinutes: 2000, billedHours: 2 }))
ok('runaway with hours set bills the hours', R.canApprove(runSet) && runSet.amount === 80)

// ── vendor and carry-over (Jon 2027-01-01) ──
const v = R.judgeTask(T({ billedHours: 2, vendor: 'Acme Pest Co' }))
eq('vendor job: not billed', [v.bucket, v.amount, v.flags], ['not_billed', 0, ['vendor_job']])
const off = R.judgeTask(T({ billedHours: 2, offRoster: 'Pat Crew' }))
eq('off roster, not a listed vendor: still bills, Check this', [off.bucket, off.amount, off.flags], ['ready', 80, ['check_this']])
ok('off-roster why names the first name only', /doer Pat not on Homebase roster/.test(off.why.check_this) && !/Crew/.test(off.why.check_this))
const vl = R.vendorList(['Acme Pest', 'x', 'OPAL WORKS'])
eq('vendor list: built-in first, adds only, no dupes or short names', vl, ['opal works', 'acme pest'])
ok('vendor hit: whole words', R.vendorHit('Opal Works LLC', vl) && R.vendorHit('acme  pest co', vl) && !R.vendorHit('Opalworks', vl) && !R.vendorHit('', vl))
eq('setting keeps the built-in vendor', R.readRulesSetting({ vendors: [] }).vendors, ['opal works'])
const c = R.judgeTask(T({ billedHours: 1, carriedFrom: '2026-11' }))
eq('carried: flagged, still bills', [c.bucket, c.amount, c.flags], ['ready', 40, ['not_billed_last_month']])
const ci = R.judgeTask(T({ billedHours: 1, itemsOwner: 55, carriedFrom: '2026-11' }))
eq('carried: labor only, items never carry', ci.amount, 40)
const cz = R.judgeTask(T({ actualMinutes: 90, itemsOwner: 55, carriedFrom: '2026-11' }))
eq('carried, no time entered: $0, needs team, Check this', [cz.amount, cz.bucket, cz.flags.includes('check_this'), cz.flags.includes('no_time_entered')], [0, 'needs_team', true, true])
ok('carried no-time why', /carried from 2026-11 with no time entered/.test(cz.why.check_this))
ok('carried why names the month', /2026-11/.test(c.why.not_billed_last_month))
eq('bad carriedFrom is ignored', R.judgeTask(T({ billedHours: 1, carriedFrom: 'nov' })).flags, [])
ok('labor type', R.isLaborType('Labor') && R.isLaborType('labour ') && !R.isLaborType('Materials') && !R.isLaborType('Laborious'))
ok('legacy duplicate rolls in', R.judgeTask(T({ legacyFlags: ['duplicate'] })).flags.includes('check_this'))
ok('no owner rolls in', /no owner/.test(R.judgeTask(T({ hasOwner: false })).why.check_this || ''))

// ── titles ──
eq('field reported prefix', R.cleanTitle('Field Reported Priority/replace dog signs broken'), 'Replace dog signs broken')
eq('guest reported glitch', R.cleanTitle('Guest Reported / Glitch - An unpleasant smell, possibly coming from the septic'), 'An unpleasant smell, possibly coming from the septic')
eq('preventative', R.cleanTitle('Preventative Maintenance Task/ Change AC filter'), 'Change AC filter')
// Vic (PR 395): code shapes the first regex missed. No digits may survive; unit numbers still do.
for (const t of ['Gate code is 4455', 'Fix door 1234', 'Reset entry 7788# today', 'Keypad 2468 battery low']) {
  const out = R.cleanTitle(t); eq('no code: ' + t, /\d{3,}/.test(out) || /redacted|•/.test(out), false)
}
eq('gate code reads clean', R.cleanTitle('Gate code is 4455'), 'Gate code')
eq('unit kept', R.cleanTitle('17WEST 402 AC leak'), '17WEST 402 AC leak')
eq('moved and late', R.cleanTitle('[Moved to Dec 3] Unclog sink · 4 days late'), 'Unclog sink')
eq('all caps calmed', R.cleanTitle('REPAIR DOOR LOCK'), 'Repair door lock')
eq('version stripped', R.cleanTitle('Harbor Walk 1.0'), 'Harbor Walk')
ok('codes removed', !/4471/.test(R.cleanTitle('Reset lockbox code 4471 at front')))
ok('60 characters at most', R.cleanTitle('Replace ' + 'very long words '.repeat(10)).length <= 61)
eq('empty gets a name', R.cleanTitle(''), 'Maintenance task')

// ── the switch ──
eq('off unless set', R.readRulesSetting(null), { enabled: false, from: '2026-12-01', report: { enabled: false, markets: {} }, neverBill: [{ token: '17west', label: '17 West' }], vendors: ['opal works'] })
eq('on from a date', R.readRulesSetting('{"enabled":true,"from":"2026-12-01"}').from, '2026-12-01')
const rs = R.readRulesSetting({ enabled: true, report: { enabled: true, markets: { Harbor: { channel: 'C0TESTROOM1', tag: 'U0TESTPERS1' }, Bad: { channel: '#room' } } } })
eq('report rooms by id only', rs.report, { enabled: true, markets: { Harbor: { channel: 'C0TESTROOM1', tag: 'U0TESTPERS1' } } })
ok('November stays as sent', !R.underRules({ enabled: true, from: '2026-12-01' }, '2026-11-30'))
ok('December is under the rules', R.underRules({ enabled: true, from: '2026-12-01' }, '2026-12-02'))
ok('off means never', !R.underRules({ enabled: false, from: '2026-12-01' }, '2026-12-02'))

// ── the missing-proof report ──
const P = (n, missing) => ({ id: 'x' + n, unit: 'Harbor ' + n, title: 'Fix thing ' + n, missing, finishedBy: 'Pat Q' })
const txt = R.proofReportText('Harbor', [P(1, ['photos']), P(2, ['description', 'checklist'])], 'https://x.test/billing', 'U0TESTPERS1')
ok('opener and tag', txt.startsWith("Jon's AI assistant (Gus, maintenance): <@U0TESTPERS1>"))
ok('English line', /1\. Harbor 1 · Fix thing 1 · add photos \(Pat\)/.test(txt))
ok('Spanish after', txt.indexOf('falta notas, lista') > txt.indexOf('add notes, checklist'))
ok('the link', /<https:\/\/x\.test\/billing\|Needs team list>/.test(txt))
ok('no Jon tag', !/U04G9B24ECT/.test(txt))
const many = R.proofReportText('Harbor', [1, 2, 3, 4, 5, 6, 7].map(n => P(n, ['photos'])), 'https://x.test')
ok('five at most, the rest counted', /5\. Harbor 5/.test(many) && !/6\. Harbor 6/.test(many) && /and 2 more/.test(many))
eq('nothing missing, nothing said', R.proofReportText('Harbor', [P(1, ['unchecked'])], 'https://x.test'), '')

// ── never billed buildings (17 West, Jon 2026-12-31) ──
const NB = R.neverBillList(undefined)
eq('17 West built in', NB.map(x => x.token), ['17west'])
eq('setting only adds', R.neverBillList(['Harbor Point', '17WEST', '<b>x</b>', 'a']).map(x => x.token), ['17west', 'harborpoint'])
eq('17WEST unit', R.neverBillHit(['17WEST 401', null], NB), '17 West')
eq('17 West Property', R.neverBillHit(['17 West Property'], NB), '17 West')
eq('building token', R.neverBillHit(['Room 9', '17west'], NB), '17 West')
eq('117WEST no', R.neverBillHit(['117WEST 2'], NB), null)
eq('17 Westside no', R.neverBillHit(['17 Westside 3'], NB), null)
eq('other building no', R.neverBillHit(['Harbor 12', 'Harbor'], NB), null)
const nb = R.judgeTask(T({ neverBilled: '17 West', itemsOwner: 30, actualMinutes: 90 }))
eq('never billed: $0, not billed', [nb.bucket, nb.amount, nb.hours, nb.flags], ['not_billed', 0, 0, ['never_billed']])
eq('never billed: why', nb.why.never_billed, '17 West: never billed to the owner')
eq('never billed: still titled', nb.title, 'Fix leaking faucet')
eq('setting read keeps built-in', R.readRulesSetting({ enabled: true, neverBill: ['Harbor'] }).neverBill.map(x => x.label), ['17 West', 'Harbor'])
eq('setting read with none', R.readRulesSetting(null).neverBill.map(x => x.label), ['17 West'])

// ── rule 13: billables only in billables channels (Jon 2027-01-01) ──
eq('channels: none by default', R.billingChannels(null), [])
eq('channels: cleaned', R.billingChannels({ channels: ['C0BILLS001', 'bad', 'C0BILLS001', 'G0BILLS002'] }), ['C0BILLS001', 'G0BILLS002'])
eq('channels: string form', R.billingChannels('{"channels":["C0BILLS001"]}'), ['C0BILLS001'])
ok('billables to ops refused', !!R.billingChannelRefusal('Please check December billables', 'C0OPSMAINT', []))
ok('Spanish refused', !!R.billingChannelRefusal('Revisen los cobros al dueño de diciembre', 'C0OPSMAINT', ['C0BILLS001']))
ok('invoice refused', !!R.billingChannelRefusal('Invoice for the AC repair', 'C0OPSMAINT', ['C0BILLS001']))
eq('billables channel ok', R.billingChannelRefusal('Please check December billables', 'C0BILLS001', ['C0BILLS001']), null)
eq('ops text ok', R.billingChannelRefusal('Harbor 12 clean is done, photos in Breezeway', 'C0OPSMAINT', []), null)

console.log(`billing-rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
