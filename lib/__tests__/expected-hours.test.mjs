// node --experimental-strip-types --no-warnings lib/__tests__/expected-hours.test.mjs
// Expected hours per cleaner (Jon 12-30; rules from Hazel). Fake names only.
const R = await import('../expected-hours-rules.ts')
const { notFieldOf, readExpectedCfg, allowOf, withAllow, round15, hm, short, expectedDay, slackText, movedEnough, dollars } = R

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const RT = { Miami: 21.23, Broward: 20.76, North: null }
eq('cfg default', readExpectedCfg(null), { allow: null, send: false, taskLine: false, cleansFirst: false, rates: RT })
eq('cfg bad allow', readExpectedCfg({ allow: 0.9, send: 'yes', taskLine: 1 }), { allow: null, send: false, taskLine: false, cleansFirst: false, rates: RT })
eq('cfg set', readExpectedCfg({ allow: 0.15, send: true, rates: { North: 20, Miami: 'x' } }), { allow: 0.15, send: true, taskLine: false, cleansFirst: false, rates: { Miami: null, Broward: 20.76, North: 20 } })
// Jon 12-30: Rustic 1BR is $35 in Eric's P&L; 81 min ÷ 0.8 = 101 min at $20.76 = $35
eq('Rustic 1BR dollars', dollars(withAllow(81, 0.2), 20.76), 35)
eq('no rate, no dollars', dollars(100, null), null)
eq('allow from DRR', allowOf({ allow: null, send: false }, { budgetAllow: 0.2 }), 0.2)
eq('allow setting wins', allowOf({ allow: 0.1, send: false }, { budgetAllow: 0.2 }), 0.1)
eq('allow fallback', allowOf({ allow: null, send: false }, {}), 0.2)
eq('÷0.8', withAllow(80, 0.2), 100)
eq('round15', [round15(404 / 0.8), round15(7), round15(8)], [510, 0, 15])
eq('hm', [hm(405), hm(180), hm(45)], ['6 h 45 m', '3 h', '45 m'])
eq('short', short(81), '1h21')

// Hazel's Broward sample, Mirian: 4 Eden cleans at 81 min = 324 min cleaning → 405 → 6 h 45 m
const MIN = { a: 81, b: 81, c: 81, d: 81, e: 139, s: 347, r: 81 }
const unitMin = (lid) => (lid in MIN ? MIN[lid] : null)
const sup = new Set(['Sam Super'])
const notField = n => sup.has(n)
const cards = [
  { id: '1', unit: 'Eden 1102', listingId: 'a', kind: 'departures', done: false, assignees: ['Ana Alpha'] },
  { id: '2', unit: 'Eden 2105', listingId: 'b', kind: 'departures', done: false, assignees: ['Ana Alpha'] },
  { id: '3', unit: 'Eden 2201', listingId: 'c', kind: 'departures', done: false, assignees: ['Ana Alpha', 'Sam Super'] },
  { id: '4', unit: 'Eden 2204', listingId: 'd', kind: 'departures', done: false, assignees: ['Ana Alpha'] },
  { id: '5', unit: '3316/2', listingId: 'e', kind: 'departures', done: false, assignees: ['Bea Beta'] },
  { id: '6', unit: 'Salato 401', listingId: 's', kind: 'departures', done: false, assignees: ['Cara Gamma', 'Dee Delta'] },
  { id: '7', unit: 'Rustic 4', listingId: 'r', kind: 'departures', done: false, assignees: [] },
  { id: '8', unit: 'Capri 210', listingId: 'x', kind: 'departures', done: false, assignees: ['Bea Beta'] },
  { id: '9', unit: 'Eden 1102', listingId: 'a', kind: 'inspections', done: false, assignees: ['Sam Super'] },
]
const d = expectedDay(cards, unitMin, notField, 0.2)
const ana = d.people.find(p => p.name === 'Ana Alpha')
eq('Ana cleaning (supervisor not credited)', ana.cleanMin, 324)
eq('Ana expected 6h45', ana.expectedMin, 405)
eq('supervisor never a row', d.people.some(p => p.name === 'Sam Super'), false)
const cara = d.people.find(p => p.name === 'Cara Gamma')
eq('shared clean split', cara.cleanMin, 174)
eq('shared clean expected', cara.expectedMin, round15(173.5 / 0.8))
eq('inspections not counted', d.total.cleans, 8)
eq('missing listed', d.missing.map(m => m.unit), ['Capri 210'])
const bea = d.people.find(p => p.name === 'Bea Beta')
eq('missing adds no minutes', bea.cleanMin, 139)
eq('Bea 3 h', bea.expectedMin, 180)
eq('unassigned', [d.unassigned.cleans.length, d.unassigned.cleanMin, d.unassigned.expectedMin], [1, 81, 105])
eq('not complete with unassigned', d.complete, false)
eq('complete when all assigned', expectedDay(cards.filter(c => c.id !== '7'), unitMin, notField, 0.2).complete, true)
eq('only supervisor on a clean = unassigned', expectedDay([{ id: 'z', unit: 'U', listingId: 'a', kind: 'departures', done: false, assignees: ['Sam Super'] }], unitMin, notField, 0.2).unassigned.cleans.length, 1)

const t = slackText(d, { market: 'Broward', dateLabelEn: 'Thu Dec 31', dateLabelEs: 'jueves 31 de dic.', link: 'https://x/expected-hours?d=1', agent: 'Hazel, housekeeping' })
ok('slack opener', t.startsWith("Jon's AI assistant (Hazel, housekeeping): Expected hours, Thu Dec 31, Broward: Ana 6 h 45 m"))
ok('slack unassigned', /Not assigned: 1 clean, 1 h 45 m/.test(t) && /Sin asignar: 1 limpieza, 1 h 45 m/.test(t))
ok('slack first names only', !/Alpha|Beta/.test(t))
ok('slack two lines', t.split('\n').length === 2)

const prev = Object.fromEntries(d.people.map(p => [p.name, p.expectedMin]).concat([['__unassigned', d.unassigned.expectedMin]]))
eq('no move', movedEnough(prev, d), false)
eq('15 min move ignored', movedEnough({ ...prev, 'Ana Alpha': 420 }, d), false)
eq('30 min move counts', movedEnough({ ...prev, 'Ana Alpha': 435 }, d), true)
eq('new person counts', movedEnough({}, d), true)

// Hazel 12-30: list entries match the full name only; supervisors by first name.
const full = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
const nf = notFieldOf({ sup: ['Yara'], list: ['George', 'Opal Works'] }, full)
eq('supervisor by first name', nf('Yara Lastname'), true)
eq('one-word list entry does not drop another George', nf('George Other'), false)
eq('one-word list entry matches that exact name', nf('george'), true)
eq('full-name list entry', [nf('Opal Works'), nf('Opal Other')], [true, false])
// Hazel 12-30: supervisor-held clean labelled; two departure cleans on one unit flagged.
const h = expectedDay([{ id: 'z', unit: 'U', listingId: 'a', kind: 'departures', done: false, assignees: ['Sam Super'] }], unitMin, notField, 0.2)
eq('held by supervisor', h.unassigned.cleans[0].held, 'Sam Super')
const dd = expectedDay([{ id: 'p', unit: 'R5', listingId: 'e', kind: 'departures', done: false, assignees: ['Ana Alpha'] }, { id: 'q', unit: 'R5', listingId: 'e', kind: 'departures', done: false, assignees: [] }], unitMin, notField, 0.2)
eq('duplicate counted once, assigned kept and flagged', [dd.people[0].cleans[0].dup, dd.unassigned.cleans.length, dd.total.cleans, dd.dups], [true, 0, 1, [{ id: 'q', unit: 'R5', listingId: 'e', keptId: 'p' }]])
const d2 = R.dedupeDepartures([{ id: '20', unit: 'R5', listingId: 'e', kind: 'departures', done: false, assignees: [] }, { id: '10', unit: 'R5', listingId: 'e', kind: 'departures', done: false, assignees: [] }, { id: '5', unit: 'R5', listingId: 'e', kind: 'inspections', done: false, assignees: [] }])
eq('none assigned: older kept, inspection untouched', [d2.keep.map(c => c.id), d2.dups.map(x => x.id)], [['10', '5'], ['20']])
const d3 = R.dedupeDepartures([{ id: '1', unit: 'R5', listingId: 'e', kind: 'departures', done: false, assignees: [] }, { id: '2', unit: 'R5', listingId: 'e', kind: 'departures', done: true, assignees: [] }])
eq('finished kept over open', d3.keep.map(c => c.id), ['2'])
eq('single clean not flagged', d.people.find(p => p.name === 'Bea Beta').cleans.some(c => c.dup), false)
// Field Run (Bree spec): chips by first name, row share, unassigned "about", totals across Broward + North
{
  const { personMinFor, rowMinFor, unassignedMinFor, briefTotals, briefMarkets } = R
  const ppl = [{ name: 'Ana Alpha', cleans: [], cleanMin: 0, expectedMin: 405 }, { name: 'Bea Beta', cleans: [], cleanMin: 0, expectedMin: 180 }, { name: 'Bea Gamma', cleans: [], cleanMin: 0, expectedMin: 60 }]
  eq('chip by first name', personMinFor('Ana', ppl), 405)
  eq('two Beas, no chip', personMinFor('Bea', ppl), null)
  eq('not on the day, no chip', personMinFor('Cora', ppl), null)
  const um = { L1: 81, L2: 120 }
  const nf = n => /Sup/.test(n)
  eq('row 81 min', rowMinFor('L1', ['Ana Alpha'], um, 0.2, nf), 101)
  eq('row shared by 2', rowMinFor('L2', ['Ana Alpha', ' Bea Beta'], um, 0.2, nf), 75)
  eq('supervisor not counted in share', rowMinFor('L2', ['Ana Alpha', 'Sue Sup'], um, 0.2, nf), 150)
  eq('unassigned row full time', rowMinFor('L1', ['UNASSIGNED'], um, 0.2, nf), 101)
  eq('no DRR time, no row', rowMinFor('L9', ['Ana Alpha'], um, 0.2, nf), null)
  eq('unassigned about', unassignedMinFor(['L1', 'L2', 'L9'], um, 0.2), 255)
  const dA = { people: [ppl[0], ppl[1]], total: { expectedMin: 585 } }, dB = { people: [{ ...ppl[0], name: 'ana alpha' }, ppl[2]], total: { expectedMin: 120 } }
  eq('totals across days, people once', briefTotals([{ ...dA, missing: [{ id: 'm', unit: 'X' }] }, { ...dB, missing: [] }]), { expectedMin: 705, people: 3, noTime: 1 })
  eq('Broward covers North', briefMarkets('Broward'), ['Broward', 'North'])
  eq('Miami alone', briefMarkets('Miami'), ['Miami'])
}
// Breezeway task block (Jon 12-30): replaced, never stacked; shared shows each person's part
{
  const { expectedTaskBlock, withExpectedBlock, taskPlan } = R
  const b = expectedTaskBlock(81, 0.2, 1)
  eq('block lines', b.split('\n'), ['[EXPECTED TIME]', 'Expected time / Tiempo esperado: 1 h 41 m', 'Start the task when you arrive and finish it when you leave. / Inicie la tarea al llegar y termínela al salir.', '[/EXPECTED TIME]'])
  ok('shared line', expectedTaskBlock(81, 0.2, 2).includes('Shared by 2: 51 m each / Compartida entre 2: 51 m cada una'))
  const desc = 'Linen in closet.\n\n[STAY SCHEDULE]\nNote\n[/STAY SCHEDULE]'
  const once = withExpectedBlock(desc, b)
  eq('appended after the rest', once, desc + '\n\n' + b)
  eq('replaced, not stacked', withExpectedBlock(once, expectedTaskBlock(100, 0.2, 1)).split('[EXPECTED TIME]').length, 2)
  eq('same block is a no-op', withExpectedBlock(once, b), once)
  eq('removed when off', withExpectedBlock(once, null), desc)
  eq('empty description', withExpectedBlock('', b), b)
  const mid = 'A\n\n' + b + '\n\nB'
  eq('block in the middle moves to the end', withExpectedBlock(mid, b), 'A\n\nB\n\n' + b)
  const plan = taskPlan({ people: [{ name: 'Ana', cleans: [{ id: '1', unit: 'U', min: 81, share: 0.5, done: false }, { id: '2', unit: 'V', min: 90, share: 1, done: true }], cleanMin: 0, expectedMin: 0 }], unassigned: { cleans: [{ id: '3', unit: 'W', min: 60, share: 1, done: false }, { id: '4', unit: 'X', min: null, share: 1, done: false }], cleanMin: 0, expectedMin: 0 } })
  eq('plan: open cleans with a time', plan, { 1: { min: 81, people: 2 }, 3: { min: 60, people: 1 } })
}
// Combined lock-off listings are work (Hazel 12-30: Arya 1002 Full's Dec 31 clean dropped out of the totals).
{
  const { isWorkListing } = R
  for (const st of ['active', 'listed', null, '']) eq('work listing ' + st, isWorkListing(st), true)
  for (const st of ['inactive', 'Archived', 'deleted', 'disabled']) eq('not work ' + st, isWorkListing(st), false)
  // A combined departure and its two halves arriving the same day are three listings: one clean, never deduped together.
  const units = { full: 'Arya 1002 Full - 2BR', a: 'Arya 1002-1 - Studio', b: 'Arya 1002-2 - 1BR' }
  const d = expectedDay([
    { id: '9', unit: units.full, listingId: 'full', kind: 'departures', done: false, assignees: [] },
    { id: '10', unit: 'Capri 109/110 Full', listingId: 'capri', kind: 'departures', done: false, assignees: ['Ana Fake'] },
  ], (lid) => ({ full: 181, capri: 150 })[lid] ?? null, () => false, 0.2)
  eq('combined counted', d.total.cleans, 2)
  eq('combined minutes', d.total.cleanMin, 331)
  eq('combined unassigned', d.unassigned.cleans.map(c => c.id), ['9'])
}
// Lock-off parts (Hazel 12-30, Arya 1705 + 1705/1): one turn, counted once, people split.
{
  const { lockOffParents, foldLockOffs } = R
  const U = [
    { listingId: 'a1705', unit: 'Arya 1705 - 2BR' }, { listingId: 'a1705s', unit: 'Arya 1705/1 - Suite' },
    { listingId: 'a1002f', unit: 'Arya 1002 Full - 2BR' }, { listingId: 'a1002a', unit: 'Arya 1002-1 - Studio' }, { listingId: 'a1002b', unit: 'Arya 1002-2 - 1BR' },
    { listingId: 'capri', unit: 'Capri 109/110 Full - 2BR' }, { listingId: 'c109', unit: 'Capri 109 - Studio' },
    { listingId: 'eden', unit: 'Eden 2102- 1BR' }, { listingId: 'pomp', unit: 'Pompano 906 · 5- 1BR' },
  ]
  // Hazel 12-30: Capri 109/110 is the two rooms 109 and 110 booked as one, so Capri 109 is a part of the pair now.
  eq('parents', lockOffParents(U), { a1705s: 'a1705', a1002a: 'a1002f', a1002b: 'a1002f', c109: 'capri' })
  {
    const { withCombinedMinutes } = R
    const V = [
      { listingId: 'f1418', unit: 'Arya 1418 Full - 2BR' }, { listingId: 'p1418a', unit: 'Arya 1418/1 - Studio' }, { listingId: 'p1418b', unit: 'Arya 1418/2 - 1BR' },
      { listingId: 'c115116', unit: 'Capri 115/116' }, { listingId: 'c115', unit: 'Capri 115 - 1BR' }, { listingId: 'c116', unit: 'Capri 116 - Suite' },
      { listingId: 'c109110', unit: 'Capri 109/110 - 2br/2ba' }, { listingId: 'c109', unit: 'Capri 109 - Studio' }, { listingId: 'c110', unit: 'Capri 110 - 1BR' },
    ]
    const par = lockOffParents(V)
    eq('1418 + Capri pairs', par, { p1418a: 'f1418', p1418b: 'f1418', c115: 'c115116', c116: 'c115116', c109: 'c109110', c110: 'c109110' })
    const mins = { p1418a: 90, p1418b: 120, c115: 100, c116: 110, c109110: 200, c109: 80 }
    const um = withCombinedMinutes(par, (lid) => mins[lid] ?? null)
    eq('Full with no time = sum of its sides', um('f1418'), 210)
    eq('pair with no time = sum of its rooms', um('c115116'), 210)
    eq('own time wins', um('c109110'), 200)
    eq('a part keeps its own', um('p1418a'), 90)
    eq('estimate is flagged', [um.estimated('f1418'), um.estimated('c115116'), um.estimated('c109110'), um.estimated('p1418a')], [true, true, false, false])
    {
      const { taskPlan } = R
      const day = { allow: 0, people: [{ name: 'Ana Test', cleanMin: 0, expectedMin: 0, cleans: [{ id: 't1', unit: 'x', min: 210, share: 1, done: false, est: true }, { id: 't2', unit: 'y', min: 90, share: 1, done: false }] }], unassigned: { cleans: [], cleanMin: 0, expectedMin: 0 }, missing: [] }
      eq('estimates never go to Breezeway', Object.keys(taskPlan(day)), ['t2'])
    }
    eq('missing side = no time', withCombinedMinutes(par, (lid) => ({ p1418a: 90 })[lid] ?? null)('f1418'), null)
  }
  const cards = [
    { id: '1', unit: 'Arya 1705', listingId: 'a1705', kind: 'departures', done: false, assignees: ['Ana Fake'], linked: true },
    { id: '2', unit: 'Arya 1705/1', listingId: 'a1705s', kind: 'departures', done: false, assignees: ['Bea Fake'], linked: false },
  ]
  const f = foldLockOffs(cards, lockOffParents(U))
  eq('part folded', f.dups, [{ id: '2', unit: 'Arya 1705/1', listingId: 'a1705s', keptId: '1' }])
  eq('people join the combined clean', f.cards.map(c => c.assignees), [['Ana Fake', 'Bea Fake']])
  const d = expectedDay(cards, (lid) => ({ a1705: 181, a1705s: 102 })[lid] ?? null, () => false, 0.2, lockOffParents(U))
  eq('turn counted once', [d.total.cleans, d.total.cleanMin], [1, 181])
  eq('hours split', d.people.map(p => [p.name, p.cleanMin]), [['Ana Fake', 91], ['Bea Fake', 91]])
  eq('flagged', d.dups.map(x => x.id), ['2'])
  // A part with its own booking that day is its own clean.
  const own = expectedDay([cards[0], { ...cards[1], linked: true }], (lid) => ({ a1705: 181, a1705s: 102 })[lid] ?? null, () => false, 0.2, lockOffParents(U))
  eq('own booking kept', own.total.cleans, 2)
  // No combined departure: the parts stand on their own.
  const alone = expectedDay([{ id: '5', unit: 'Arya 1002-1', listingId: 'a1002a', kind: 'departures', done: false, assignees: [], linked: false }], () => 90, () => false, 0.2, lockOffParents(U))
  eq('part alone counted', alone.total.cleans, 1)
}
// ---- Cleans first (Hazel 12-30) ----
{
  const { staffingLine, shiftMinutes, shiftMarket, turnsFirst, cleansFirstRank } = R
  eq('cfg cleansFirst on', readExpectedCfg({ cleansFirst: true }).cleansFirst, true)
  eq('cfg cleansFirst only true', readExpectedCfg({ cleansFirst: 'yes' }).cleansFirst, false)
  eq('shift 8:00-16:30', shiftMinutes('2026-12-31T13:00:00Z', '2026-12-31T21:30:00Z'), 510)
  eq('shift bad', shiftMinutes(null, '2026-12-31T21:30:00Z'), 0)
  eq('shift reversed', shiftMinutes('2026-12-31T21:30:00Z', '2026-12-31T13:00:00Z'), 0)
  const s1 = staffingLine({ expectedMin: 34 * 60, shiftMin: 28 * 60, noTime: 0 })
  eq('Hazel short EN', s1.en, 'Turns today: 34 h expected · 28 h on shift · short about 6 h (1 more cleaner)')
  eq('Hazel short ES', s1.es, 'Limpiezas hoy: 34 h esperadas · 28 h en turno · faltan unas 6 h (1 persona más)')
  const s2 = staffingLine({ expectedMin: 30 * 60, shiftMin: 32 * 60, noTime: 0 })
  eq('Hazel covered EN', s2.en, 'Turns today: 30 h expected · 32 h on shift · covered')
  eq('Hazel covered ES', s2.es, 'Limpiezas hoy: 30 h esperadas · 32 h en turno · cubierto')
  eq('under 1 h gap is covered', staffingLine({ expectedMin: 600, shiftMin: 570, noTime: 0 }).short, false)
  eq('exactly 1 h gap is short', staffingLine({ expectedMin: 600, shiftMin: 540, noTime: 0 }).heads, 1)
  eq('17 h short = 3 more', staffingLine({ expectedMin: 25 * 60, shiftMin: 8 * 60, noTime: 0 }).heads, 3)
  eq('round to 15 min', staffingLine({ expectedMin: 35 * 60 + 20, shiftMin: 0, noTime: 0 }).expectedH, 35.25)
  eq('zero on shift', staffingLine({ expectedMin: 225, shiftMin: 0, noTime: 0 }).en, 'Turns today: 3 h 45 m expected · 0 h on shift · short about 3 h 45 m (1 more cleaner)')
  // Bree 12-30: per-market lines add up to the brief's 15-minute total (Broward 2296 + North 225 min -> 38 h 15 m + 3 h 45 m = 42 h)
  eq('lines add up', staffingLine({ expectedMin: 2296, shiftMin: 0, noTime: 0 }).expectedH + staffingLine({ expectedMin: 225, shiftMin: 0, noTime: 0 }).expectedH, 42)
  const s3 = staffingLine({ expectedMin: 35 * 60 + 30, shiftMin: 24 * 60, noTime: 2 })
  eq('half hours + missing EN', s3.en, 'Turns today: 35 h 30 m expected · 24 h on shift · short about 11 h 30 m (2 more cleaners) · 2 cleans missing time')
  eq('missing ES', s3.es.endsWith('· 2 limpiezas sin tiempo'), true)
  eq('label', staffingLine({ expectedMin: 60, shiftMin: 60, noTime: 1 }, { en: 'Turns Thu, Dec 31', es: 'Limpiezas jue, 31 dic' }).en, 'Turns Thu, Dec 31: 1 h expected · 1 h on shift · covered · 1 clean missing time')
  eq('market by cleans', shiftMarket({ Broward: 3, North: 1 }, 'Miami'), 'Broward')
  eq('market tie -> area', shiftMarket({ Broward: 1, North: 1 }, 'Palm Beach'), 'North')
  eq('market area only', shiftMarket({}, 'Miami-Dade'), 'Miami')
  eq('market unknown', shiftMarket({}, ''), null)
  const L = [
    { id: 'a', turn: false, ci: null, un: false, mv: false },
    { id: 'b', turn: true, ci: '16:00', un: false, mv: false },
    { id: 'c', turn: true, ci: '15:00', un: false, mv: false },
    { id: 'd', turn: false, ci: null, un: true, mv: false },
    { id: 'e', turn: true, ci: '15:00', un: true, mv: false },
    { id: 'f', turn: true, ci: '9:00', un: false, mv: true },
    { id: 'g', turn: true, ci: null, un: false, mv: false },
  ]
  eq('turns first order', turnsFirst(L, { turn: x => x.turn, checkIn: x => x.ci, unassigned: x => x.un, moved: x => x.mv }).map(x => x.id), ['e', 'c', 'b', 'g', 'd', 'a', 'f'])
  eq('rank urgent', cleansFirstRank({ urgent: true, kind: 'maintenance' }), 0)
  eq('rank turn', cleansFirstRank({ kind: 'departures', sameDayTurn: true }), 1)
  eq('rank departure', cleansFirstRank({ kind: 'departures' }), 2)
  eq('rank ready check today', cleansFirstRank({ kind: 'inspections', arrivalToday: true }), 3)
  eq('rank inspection not today', cleansFirstRank({ kind: 'inspections' }), 4)
  eq('rank PM', cleansFirstRank({ kind: 'maintenance' }), 4)
}

// ---- Field Run counts (Bree 12-31)
{
  const R2 = await import('../expected-hours-rules.ts')
  const dups = [{ id: 'p1', unit: 'Alpha 1002-1', listingId: 'L1', keptId: 'F' }, { id: 'p2', unit: 'Alpha 1002-2', listingId: 'L2', keptId: 'F' }, { id: 'x2', unit: 'Beta 5', listingId: 'B5', keptId: 'x1' }]
  const m = R2.foldedParts(dups, [{ id: 'F', unit: 'Alpha 1002 Full' }, { id: 'x1', unit: 'Beta 5' }])
  ok('folded parts point at the combined clean', m.get('L1') === 'Alpha 1002 Full' && m.get('L2') === 'Alpha 1002 Full')
  ok('a same-unit duplicate is not a fold', !m.has('B5'))
  ok('no chip for 0 m', R2.chipMin(0) === null && R2.chipMin(null) === null && R2.chipMin(45) === 45)
}
// Jon 1-2: a unit with no time of its own borrows the median of its building's same-size units (est.), never 0.
{
  const units = [
    { listingId: 'A1', building: 'Fakeview', bedrooms: 3 }, { listingId: 'A2', building: 'Fakeview', bedrooms: 3 },
    { listingId: 'A3', building: 'Fakeview', bedrooms: 3 }, { listingId: 'A4', building: 'Fakeview', bedrooms: 3 },
    { listingId: 'B1', building: 'Fakeview', bedrooms: 1 }, { listingId: 'C1', building: 'Other', bedrooms: 3 },
    { listingId: 'D1', building: 'Lonely', bedrooms: 2 }, { listingId: 'E1', building: 'Fakeview', bedrooms: null },
  ]
  const own = { A1: 300, A2: 348, A3: 360 }
  const m = R.sameSizeMinutes(units, lid => own[lid] ?? null)
  eq('same size: median of 3', m.get('A4')?.min, 348)
  ok('same size: label names the building', /Fakeview \(3BR, 3 units\)/.test(m.get('A4')?.from || ''))
  ok('same size: a unit with its own time is left alone', !m.has('A1'))
  ok('B1 falls back to 1BR anywhere: none has a time, so a typical unit', !m.has('B1') || /all markets/.test(m.get('B1').from))
  ok('E1 (size unknown) takes a typical unit', /typical unit/.test(m.get('E1')?.from || ''))
  const even = R.sameSizeMinutes(units.slice(0, 4), lid => ({ A1: 300, A2: 350 })[lid] ?? null)
  eq('same size: median of 2 is their mean', even.get('A4')?.min, 325)
}
// Jon 1-2 "use intuition": no same-size unit in the building -> same size in the market, then anywhere; never 0.
{
  const units = [
    { listingId: 'P1', building: 'Faketower', bedrooms: 0, market: 'Miami', unit: 'Faketower 205 - Studio' },
    { listingId: 'P2', building: 'Faketower', bedrooms: null, market: 'Miami', unit: 'Faketower 1019 - 1BR' },
    { listingId: 'S1', building: 'Sunny', bedrooms: 0, market: 'Miami', unit: 'Sunny 1' }, { listingId: 'S2', building: 'Sunny', bedrooms: 0, market: 'Miami', unit: 'Sunny 2' },
    { listingId: 'S3', building: 'Sunny', bedrooms: 1, market: 'Broward', unit: 'Sunny 3' },
    { listingId: 'X1', building: 'Mystery', bedrooms: null, market: 'Miami', unit: 'Mystery home' },
  ]
  const own = { S1: 80, S2: 90, S3: 110 }
  const m = R.sameSizeMinutes(units, lid => own[lid] ?? null)
  eq('studio -> same size in market', [m.get('P1')?.min, m.get('P1')?.from], [85, 'same size in Miami (studio, 2 units)'])
  eq('1BR from the name -> same size, all markets', [m.get('P2')?.min, m.get('P2')?.from], [110, 'same size, all markets (1BR, 1 unit)'])
  eq('unknown size -> typical Miami unit', [m.get('X1')?.min, m.get('X1')?.from], [85, 'typical unit in Miami (2 units)'])
  eq('bedrooms from name', [R.bedroomsFromName('Eden 1201 - Suite'), R.bedroomsFromName('Capri 109/110 - 2br/2ba'), R.bedroomsFromName('Arya 906')], [0, 2, null])
}
// Jon 1-2 "notify me": a unit is raised the first day it is assumed, not daily; one that gets Eric's time drops out.
{
  const d1 = R.mergeAssumed(null, [{ listingId: 'P1', unit: 'Faketower 205', from: 'x' }], '2027-01-02')
  eq('first sight is added', [d1.added, d1.units.P1.firstSeen], [['P1'], '2027-01-02'])
  const d2 = R.mergeAssumed({ units: d1.units }, [{ listingId: 'P1', unit: 'Faketower 205', from: 'y' }, { listingId: 'P2', unit: 'Faketower 1019', from: 'z' }], '2027-01-03')
  eq('next day: only the new one is added, first day kept', [d2.added, d2.units.P1.firstSeen, d2.units.P1.from], [['P2'], '2027-01-02', 'y'])
  const d3 = R.mergeAssumed({ units: d2.units }, [{ listingId: 'P2', unit: 'Faketower 1019', from: 'z' }], '2027-01-04')
  ok('a unit with its own time drops out', !d3.units.P1 && d3.added.length === 0)
  ok('bad store reads as empty', R.mergeAssumed('junk', [], '2027-01-05').added.length === 0)
}
console.log(`expected-hours: ${pass} pass, ${fail} fail`)
if (fail) process.exit(1)
