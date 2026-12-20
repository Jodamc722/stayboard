// node lib/__tests__/owner-onboard-next.test.mjs
// The owner onboarding list's Status / Progress / Next step rules, the summary and talking points (revamp PR 4).
const L = await import('../owner-onboard-next.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

const today = '2026-12-10'
const now = Date.parse('2026-12-10T15:00:00Z') // 10 AM ET, a Thursday
const T = { owners: 1, invited: 1, signedIn: 1, w9: true, ach: true }
const row = (o = {}) => ({ code: 'oo1', ownerName: 'Taylor Levy', stage: 'Photos', steps: 'dddtttt', liveDate: '2026-12-20', agreement: true, track: T, remind: null, ...o })

// progress
eq('progress 3 of 8', L.progressOf('dddgtttt').label, '3 of 8')
eq('progress empty', L.progressOf('').label, '0 of 8')
eq('progress tip', L.progressOf('dg').tip.split('\n').slice(0, 3), ['Your home: done', 'Supplies check: in progress', 'Payouts and tax: to do'])

// dates
eq('shortDate', L.shortDate('2026-11-01'), 'Nov 1')
eq('when today', L.whenLabel('2026-12-10T20:00:00Z', now), 'today')
eq('when past is today', L.whenLabel('2026-12-08T20:00:00Z', now), 'today')
eq('when tomorrow', L.whenLabel('2026-12-11T15:00:00Z', now), 'tomorrow')
eq('when weekday', L.whenLabel('2026-12-14T15:00:00Z', now), 'Mon')
eq('when far', L.whenLabel('2026-12-22T15:00:00Z', now), 'Dec 22')

// next step
eq('archived', L.nextStep(row({ archived: true }), now), { text: 'Archived', who: 'none' })
eq('no agreement, late → call', L.nextStep(row({ agreement: false, liveDate: '2026-12-01' }), now), { text: 'No signed agreement yet: call the owner', who: 'us', talk: true })
eq('no agreement, not late → normal step', L.nextStep(row({ agreement: false }), now), { text: 'Book and shoot the photos', who: 'us' })
eq('late owner step offers talking points', L.nextStep(row({ liveDate: '2026-12-01' }), now), { text: 'Book and shoot the photos', who: 'us', talk: true })
eq('live with paperwork owed stays under Live', L.chipOf(L.readRow(row({ liveSince: '2026-11-01', track: { ...T, w9: false }, remindOff: 'The home is live.' }), today, now)), 'live')
eq('old row without agreement flag is not a call', L.nextStep(row({ agreement: undefined }), now).text, 'Book and shoot the photos')
eq('escalate wins', L.nextStep(row({ escalate: true, agreement: false, liveDate: '2026-12-01' }), now), { text: 'Three reminders unanswered: call the owner', who: 'us', talk: true })
eq('walkthrough', L.nextStep(row({ walk: 'needed' }), now), { text: 'Book the walkthrough', who: 'us' })
eq('paperwork reminder', L.nextStep(row({ remind: { kind: 'paperwork', n: 2, dueAt: '2026-12-11T15:00:00Z', due: false } }), now), { text: 'W-9 and bank details: reminder 2 goes tomorrow', who: 'owner' })
eq('portal reminder due', L.nextStep(row({ remind: { kind: 'start', n: 1, dueAt: '2026-12-09T15:00:00Z', due: true } }), now), { text: 'Portal setup: reminder 1 goes today', who: 'owner' })
eq('not invited', L.nextStep(row({ track: { ...T, invited: 0, signedIn: 0 } }), now), { text: 'Send the portal email', who: 'us' })
eq('paperwork-only not invited is not "send portal email"', L.nextStep(row({ paperworkOnly: true, track: { ...T, invited: 0 } }), now).text, 'Book and shoot the photos')
eq('reminders off, owner not in', L.nextStep(row({ remindOff: 'Reminders are paused for this owner.', track: { ...T, signedIn: 0 } }), now), { text: 'Reminders are off; follow up with the owner', who: 'us', talk: true })
eq('owner step', L.nextStep(row({ steps: 'dtttttt' }), now), { text: "Waiting on the owner's supplies check", who: 'owner' })
eq('team step', L.nextStep(row({ steps: 'ddddtttt' }), now), { text: 'Write the listing', who: 'us' })
eq('booking link due', L.nextStep(row({ steps: 'dddddttt' }), now), { text: 'Send the booking link for the call', who: 'us' })
eq('call booked', L.nextStep(row({ steps: 'dddddttt', callAt: '2026-12-12T18:00:00Z' }), now), { text: 'Onboarding call Dec 12', who: 'none' })
eq('everything but live', L.nextStep(row({ steps: 'ddddddd' }), now), { text: 'Turn the listing on', who: 'us' })
eq('live and done', L.nextStep(row({ stage: 'Live', steps: 'dddddddd' }), now), { text: 'Done', who: 'none' })
eq('live since, steps open', L.nextStep(row({ liveSince: '2026-11-01', steps: 'ddddd' }), now), { text: 'Live with guests, 3 setup steps still open', who: 'none' })
eq('live, paperwork owed, reminder on', L.nextStep(row({ stage: 'Live', track: { ...T, w9: false }, remind: { kind: 'paperwork', n: 3, dueAt: '2026-12-15T15:00:00Z', due: false } }), now), { text: 'W-9 and bank details: reminder 3 goes Tue', who: 'owner' })
eq('live, paperwork owed, reminders off', L.nextStep(row({ stage: 'Live', track: { ...T, ach: false }, remindOff: 'Reminders are paused for this owner.' }), now), { text: 'W-9 and bank details still missing; reminders are off', who: 'us' })

// status
eq('status archived', L.statusOf(row({ archived: true }), today).key, 'archived')
eq('status live since', L.statusOf(row({ liveSince: '2026-11-01', liveDate: '2026-11-01' }), today), { key: 'live', label: 'Live since Nov 1' })
eq('status live', L.statusOf(row({ stage: 'Live' }), today), { key: 'live', label: 'Live' })
eq('status late', L.statusOf(row({ liveDate: '2026-12-01' }), today), { key: 'late', label: '9 days past live date', daysLate: 9 })
eq('status 1 day late', L.statusOf(row({ liveDate: '2026-12-09' }), today).label, '1 day past live date')
eq('status due today is not late', L.statusOf(row({ liveDate: today }), today).key, 'on-track')
eq('status waiting', L.statusOf(row(), today, { text: 'x', who: 'owner' }), { key: 'waiting', label: 'Waiting on owner' })

// chips: 2023 Miami Road (live date passed, stays since Nov 1, steps open) is Live, not Needs us
const miami = L.readRow(row({ ownerName: 'Miami Road LLC', liveDate: '2026-11-01', liveSince: '2026-11-01', steps: 'ddtdtttt' }), today, now)
eq('miami status', miami.status.label, 'Live since Nov 1')
eq('miami chip', L.chipOf(miami), 'live')
eq('late owner is Needs us even when waiting on them', L.chipOf(L.readRow(row({ liveDate: '2026-12-01', remind: { kind: 'paperwork', n: 1, dueAt: '2026-12-11T15:00:00Z', due: false } }), today, now)), 'us')
eq('waiting chip', L.chipOf(L.readRow(row({ steps: 'dtttttt' }), today, now)), 'owner')
eq('us chip', L.chipOf(L.readRow(row(), today, now)), 'us')
eq('archived no chip', L.chipOf(L.readRow(row({ archived: true }), today, now)), null)
const xs = [miami, L.readRow(row(), today, now), L.readRow(row({ steps: 'dtttttt' }), today, now), L.readRow(row({ archived: true }), today, now)]
eq('chip counts', L.chipCounts(xs), { open: 3, us: 1, owner: 1, live: 1, done: 0 })
// completed (Jon 12-14): live, every step done, nothing pending → only under Completed
const fin = L.readRow(row({ ownerName: 'Done Owner', liveSince: '2026-11-20', stage: 'Live', steps: 'dddddddd' }), today, now)
eq('complete', L.isComplete(fin), true)
eq('complete chip', L.chipOf(fin), 'done')
eq('complete not in open', L.inChip(fin, 'open'), false)
eq('complete in done', L.inChip(fin, 'done'), true)
eq('live with W-9 owed is not complete', L.isComplete(L.readRow(row({ liveSince: '2026-11-20', stage: 'Live', steps: 'dddddddd', track: { ...T, w9: false } }), today, now)), false)
eq('miami (setup steps open) not complete', L.isComplete(miami), false)
// Marked complete by the team (Jon 12-17): live, no agreement file, still Completed; archived never is.
eq('marked complete with no agreement is complete', L.isComplete(L.readRow(row({ liveSince: '2026-11-20', stage: 'Live', steps: 'dddddddd', agreement: false, completed: '2026-12-17' }), today, now)), true)
eq('marked complete sits under done', L.chipOf(L.readRow(row({ stage: 'Live', steps: 'dddddddd', agreement: false, completed: '2026-12-17' }), today, now)), 'done')
eq('archived stays out', L.chipOf(L.readRow(row({ archived: true, completed: '2026-12-17' }), today, now)), null)
// Complete and onboarded (Jon 12-20): live with every step ticked is complete even with a walkthrough flag or a second
// owner not signed in to the portal yet; it reads "Complete · onboarded" and stays on the default list, last.
const taylor = L.readRow(row({ liveSince: '2026-11-03', stage: 'Live', steps: 'dddddddd', walk: 'needed', track: { ...T, owners: 2, invited: 2, signedIn: 1 } }), today, now)
eq('live, all steps, walk flag left over: complete', L.isComplete(taylor), true)
eq('complete label', taylor.status, { key: 'live', label: 'Complete · onboarded' })
eq('complete next is Done', taylor.next, { text: 'Done', who: 'none' })
eq('complete lane', L.laneOf(taylor), 'done')
eq('all steps but no agreement, not marked: not complete', L.isComplete(L.readRow(row({ liveSince: '2026-11-03', stage: 'Live', steps: 'dddddddd', agreement: false }), today, now)), false)
eq('marked complete with W-9 owed: complete, next Done', L.readRow(row({ liveSince: '2026-11-03', stage: 'Live', steps: 'dddddddd', completed: '2026-12-17', track: { ...T, w9: false } }), today, now).next.text, 'Done')
eq('complete owners leave the brief', L.briefOf([taylor], today, now).groups.length, 0)
eq('complete owners leave the summary count', L.summaryFacts([taylor, L.readRow(row(), today, now)], now).active, 1)
// The walkthrough flag (index and owner's page): never "needed" once every step is done or it is marked complete.
const steps = (c) => c.split('').map(x => ({ status: x === 'd' ? 'done' : 'todo' }))
eq('walk needed while in progress', L.walkOf({ submittedAt: 'x', steps: steps('ddtttttt') }, 0), 'needed')
eq('walk not needed once all steps done', L.walkOf({ submittedAt: 'x', steps: steps('dddddddd') }, 0), '')
eq('walk not needed once marked complete', L.walkOf({ submittedAt: 'x', completedAt: '2026-12-17', steps: steps('dddttttt') }, 0), '')
eq('walk done stays done', L.walkOf({ walk: { doneAt: 'x' }, steps: steps('dddddddd') }, 0), 'done')
eq('miami in open', L.inChip(miami, 'open'), true)
// always by live date, soonest first, no date last
const a1 = L.readRow(row({ ownerName: 'A', liveDate: '2027-01-04' }), today, now), a2 = L.readRow(row({ ownerName: 'B', liveDate: '2026-12-20' }), today, now), a3 = L.readRow(row({ ownerName: 'C', liveDate: undefined }), today, now)
eq('by live soonest first', [a1, a3, a2].sort((x, y) => L.byLive(x, y)).map(x => x.row.ownerName), ['B', 'A', 'C'])
eq('completed newest first', [a2, a1].sort((x, y) => L.byLive(x, y, true)).map(x => x.row.ownerName), ['A', 'B'])
eq('pending done labels', L.pendingOf(fin.row, now).doneLabels.slice(0, 2), ['Agreement', 'Intro and portal email'])

// summary
const late = L.readRow(row({ ownerName: 'Panos Vatsis', liveDate: '2026-12-01', agreement: false }), today, now)
const paper = L.readRow(row({ ownerName: 'Ricardo H', steps: 'ddtttttt', remind: { kind: 'paperwork', n: 2, dueAt: '2026-12-11T15:00:00Z', due: false } }), today, now)
const f = L.summaryFacts([late, paper, miami], now)
eq('facts', f, { active: 3, late: [{ name: 'Panos', days: 9, why: 'No signed agreement yet: call the owner' }], paperwork: 1, paperworkNext: 'tomorrow', call: 'Panos', waiting: 1, live: 1 })
eq('plain', L.plainSummary(f), 'Panos is 9 days past the live date with no signed agreement yet. A call is the next step for them. 1 owner still needs to send the W-9 and bank details; the next reminder goes tomorrow.')
eq('guard ok', L.summaryOk('Panos is 9 days late and needs a call. 1 owner owes paperwork; the next reminder goes tomorrow.', f), true)
eq('guard bad number', L.summaryOk('Panos is 12 days late.', f), false)
eq('guard harsh', L.summaryOk('Panos ignored 3 reminders.', f), false)
eq('guard empty', L.summaryOk('', f), false)
eq('plain none late', L.plainSummary({ active: 0, late: [], paperwork: 0, paperworkNext: '', call: '', waiting: 0, live: 0 }), 'No owner is past their live date.')
eq('plain passes its own guard', L.summaryOk(L.plainSummary(f), f), true)

// talking points
const tp = L.talkingPoints({ ownerName: 'Panos Vatsis', property: 'Nomad 718', liveDate: '2026-12-01', steps: [{ key: 'details', status: 'done' }, { key: 'supplies', status: 'done' }, { key: 'paperwork', status: 'todo' }, { key: 'photos', status: 'todo' }], agreement: false, track: { owners: 1, invited: 1, signedIn: 0, w9: false, ach: false }, remindLog: [{ at: '2026-12-02T15:00:00Z', kind: 'start' }, { at: '2026-12-06T15:00:00Z', kind: 'start' }], units: 1 }, today)
eq('talking points', tp, [
  "Start by asking how they're feeling about getting the home live.",
  'Panos, Nomad 718.',
  "We planned to go live Dec 1; let's set a new date together.",
  'Done: home details, supplies check.',
  'Still open: payouts and tax, photos.',
  'No signed agreement on file yet: ask whether they have questions about it.',
  'They have not set up the owner portal yet: offer to walk them through it.',
  'Still needed from them: W-9 and bank details for payouts.',
  '2 reminders sent, the last on Dec 6.',
])
eq('talking points live since', L.talkingPoints({ ownerName: 'Aron', property: '2023 Miami Rd', liveSince: '2026-11-01', steps: [], agreement: true, units: 6 }, today).slice(1, 3), ['Aron, 2023 Miami Rd (6 units).', 'Already taking guests: first check-in Nov 1.'])

// pending on hover (Jon 12-10)
{ const p = L.pendingOf(row(), now); eq('pending: photos, listing open', p.open.map(i => i.label), ['Photos', 'Listing live']); eq('pending done count', p.done, 7); eq('listing live planned date', p.open[1].state, 'Planned Dec 20') }
{ const p = L.pendingOf(row({ agreement: false, track: { owners: 2, invited: 0, signedIn: 0, w9: false, ach: false } }), now)
  eq('pending: agreement, portal, w9, ach', p.open.map(i => i.label).slice(0, 3), ['Agreement', 'Intro and portal email', 'Signed in to the portal']); eq('w9 + ach open', p.open.filter(i => /W-9|ACH/.test(i.label)).length, 2) }
eq('pending reminder', L.pendingOf(row({ remind: { kind: 'paperwork', n: 2, dueAt: '2026-12-11T15:00:00Z', due: false } }), now).reminder, 'W-9 and bank details reminder 2 goes tomorrow')
eq('paperwork-only skips home steps', L.pendingOf(row({ paperworkOnly: true, steps: '' , track: { ...T, w9: false } }), now).open.map(i => i.label), ['W-9'])
eq('reminders off said', L.pendingOf(row({ remindOff: 'x' }), now).reminder, 'Reminders are off')

// the brief on top (Jon 12-14)
{ const ev = L.eventsOf({ intro: { at: '2026-12-08T14:00:00Z' }, steps: [{ key: 'details', status: 'done', date: '2026-12-09' }], payout: { sign: { at: '2026-12-09T16:00:00Z' } }, remind: { log: [{ at: '2026-12-07T15:00:00Z', kind: 'paperwork' }, { at: '2026-12-08T15:00:00Z', kind: 'escalate' }] }, call: { at: '2026-12-30T15:00:00Z' }, callInvite: { at: '2026-12-09T10:00:00Z', error: 'x' }, handoff: { at: '2026-12-09T17:00:00Z', error: 'no' } })
  eq('events: kinds newest first, no failed sends, no future call, no escalate', ev.map(e => e.kind), ['paperwork_in', 'home_in', 'welcome', 'reminder']) }
eq('events tolerate an empty record', L.eventsOf({}), [])
{ const xs = [
    L.readRow(row({ code: 'a', ownerName: 'Panos K', liveDate: '2026-12-01', agreement: false, notes: 'Call after 5', events: [{ at: '2026-12-09T14:00:00Z', kind: 'welcome' }] }), today, now),
    L.readRow(row({ code: 'b', ownerName: 'Ricardo H', liveDate: '2026-12-28', property: 'Arya', units: 12, events: [{ at: '2026-12-09T16:00:00Z', kind: 'paperwork_in' }, { at: '2026-11-01T10:00:00Z', kind: 'welcome' }] }), today, now),
    L.readRow(row({ code: 'c', ownerName: 'Lee M', liveDate: '2027-03-01', steps: 'dtttttt' }), today, now),
    L.readRow(row({ code: 'd', ownerName: 'Sam T', liveSince: '2026-11-20' }), today, now),
    L.readRow(row({ code: 'e', ownerName: 'Old', archived: true, events: [{ at: '2026-12-09T10:00:00Z', kind: 'welcome' }] }), today, now),
  ]
  const b = L.briefOf(xs, today, now)
  eq('brief groups in order, archived out', b.groups.map(g => g.key + ':' + g.rows.map(r => r.code).join('')), ['late:a', 'soon:b', 'owner:c', 'live:d'])
  eq('brief row home + live', b.groups[1].rows[0].home + ' / ' + b.groups[1].rows[0].live, 'Arya (12 units) / Dec 28')
  eq('recent: last 7 days only, newest first', b.recent.map(e => e.code + ':' + e.text), ['b:W-9 and bank details in', 'a:Welcome email sent'])
  eq('counts', b.counts, { welcome: 1, calls: 0, paperwork: 1, homes: 0, reminders: 0 })
  const f = L.briefFacts(xs, b, now)
  eq('soon facts', f.soon, [{ name: 'Ricardo', live: 'Dec 28' }])
  const plain = L.plainBrief(f)
  eq('plain brief', plain.split('. ').slice(-2).join('. '), 'Last 7 days: 1 welcome or portal email, 1 paperwork in. Going live soon: Ricardo (Dec 28).')
  eq('plain brief passes the guard', L.summaryOk(plain, f), true)
  eq('guard still blocks a made-up number', L.summaryOk('Ricardo goes live with 14 units.', f), false)
}

// lanes, step tracker, a record read as a row (Jon 12-17: one place to see it all)
eq('lane: late pulled out of needs us', L.laneOf(L.readRow(row({ liveDate: '2026-12-01' }), today, now)), 'late')
eq('lane: needs us', L.laneOf(L.readRow(row(), today, now)), 'us')
eq('lane: waiting on owner', L.laneOf(L.readRow(row({ steps: 'tttttttt' }), today, now)), 'owner')
eq('lane: live', L.laneOf(L.readRow(row({ liveSince: '2026-11-01', track: { ...T, w9: false }, remindOff: 'x' }), today, now)), 'live')
eq('lane: archived has none', L.laneOf(L.readRow(row({ archived: true }), today, now)), null)
eq('lane order', L.LANE_ORDER, ['late', 'us', 'owner', 'live', 'done'])
eq('step states', L.stepStates('dg').slice(0, 3).map(s => s.state), ['done', 'doing', 'todo'])
eq('step states length', L.stepStates('').length, 8)
{
  const rec = { code: 'oo9', custom: { ownerName: 'Ana Ruiz' }, attach: { property: 'Eden', unitLabel: '2107' }, deal: { liveDate: '2026-12-20' },
    steps: ['done', 'done', 'doing', 'todo', 'todo', 'todo', 'todo', 'todo'].map(status => ({ status })), agreement: { at: 'x' }, marks: { a: 'have' },
    track: T, home: { address: '1' }, more: [{}], remind: { log: [] } }
  const rs = { on: true, why: '', plans: [{ kind: 'paperwork', n: 2, dueAt: Date.parse('2026-12-11T15:00:00Z'), due: false }, { kind: 'start', n: 1, dueAt: Date.parse('2026-12-14T15:00:00Z'), due: false }], escalate: [] }
  const r = L.rowOfRecord(rec, rs)
  eq('record row: steps', r.steps, 'ddgttttt')
  eq('record row: walk needed from marks', r.walk, 'needed')
  eq('record row: earliest reminder', r.remind, { kind: 'paperwork', n: 2, dueAt: '2026-12-11T15:00:00.000Z', due: false })
  eq('record row: units', r.units, 2)
  eq('record row: next step reads like the list', L.nextStep(r, now).text, 'Book the walkthrough')
  eq('record row: reminders off', L.rowOfRecord(rec, { on: false, why: 'Paused', plans: [], escalate: [] }).remindOff, 'Paused')
  eq('record row: all done is Live', L.rowOfRecord({ ...rec, steps: rec.steps.map(() => ({ status: 'done' })) }, null).stage, 'Live')
}
console.log(`owner-onboard-next: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
