import * as L from '../claims-next.ts'
let pass = 0, fail = 0
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.error('FAIL ' + name + '\n  got  ' + a + '\n  want ' + b) } }
const T = '2026-12-10'
const c = (o) => ({ id: 'x', stage: 'draft', ...o })

eq('sec draft', L.sectionOf(c({})), 'new')
eq('sec review', L.sectionOf(c({ stage: 'review' })), 'pending')
eq('sec ready', L.sectionOf(c({ stage: 'ready' })), 'pending')
eq('sec submitted', L.sectionOf(c({ stage: 'submitted' })), 'submitted')
eq('sec decided', L.sectionOf(c({ stage: 'decided' })), 'decided')
eq('sec decided denied', L.sectionOf(c({ stage: 'decided', outcome: 'denied' })), 'denied')
eq('sec settle won', L.sectionOf(c({ stage: 'settle', outcome: 'won' })), 'settle')
eq('sec settle withdrawn', L.sectionOf(c({ stage: 'settle', outcome: 'withdrawn' })), 'denied')
eq('sec closed', L.sectionOf(c({ stage: 'closed' })), 'closed')

// The 41 from the DB on 2026-12-10 add up.
const mk = (n, o) => Array.from({ length: n }, () => c(o))
const live = [
  ...mk(3, { stage: 'decided', outcome: 'denied' }), ...mk(5, { stage: 'decided' }),
  ...mk(1, { stage: 'settle', outcome: 'partial', waiting_on: 'channel' }), ...mk(4, { stage: 'settle', outcome: 'partial' }),
  ...mk(2, { stage: 'settle', outcome: 'won', waiting_on: 'channel' }), ...mk(11, { stage: 'settle', outcome: 'won' }),
  ...mk(4, { stage: 'settle', waiting_on: 'channel' }), ...mk(1, { stage: 'settle' }),
  ...mk(10, { stage: 'submitted', waiting_on: 'channel' }), ...mk(5, { stage: 'closed', outcome: 'won' }),
]
const n = L.sectionCounts(live)
eq('open 41', n.open, 41)
eq('adds up', n.new + n.pending + n.submitted + n.decided + n.settle + n.denied, n.open)
eq('counts', [n.submitted, n.decided, n.settle, n.denied], [10, 5, 23, 3])

eq('days since', L.daysSince('2026-11-20T15:00:00Z', T), 20)
eq('days since bad', L.daysSince('', T), null)
eq('channel', [L.channelName('airbnb2'), L.channelName('HomeAway'), L.channelName(''), L.channelName('Direct')], ['Airbnb', 'VRBO', 'the channel', 'Direct'])

eq('next submitted quiet', L.nextFor(c({ stage: 'submitted', channel: 'airbnb2', updated_at: '2026-11-20T10:00:00Z' }), T).text, 'Chase Airbnb, last touch 20 days ago')
eq('next submitted fresh', L.nextFor(c({ stage: 'submitted', channel: 'Airbnb', updated_at: '2026-12-08T10:00:00Z' }), T), { text: 'Waiting on Airbnb, last touch 2 days ago', tone: 'slate' })
eq('next decided', L.nextFor(c({ stage: 'decided' }), T).text, 'Record the payout or close it')
eq('next settle nobody waiting', L.nextFor(c({ stage: 'settle', outcome: 'won', payment_verified: true, owner_adjusted: true }), T).text, 'Settle or close')
eq('next settle money', L.nextFor(c({ stage: 'settle', outcome: 'won' }), T).text, 'Check the money landed, then close')
eq('next settle owner', L.nextFor(c({ stage: 'settle', outcome: 'won', payment_verified: true }), T).text, 'Adjust the owner statement, then close')
eq('next settle waiting payout', L.nextFor(c({ stage: 'settle', waiting_on: 'channel', channel: 'VRBO', updated_at: '2026-11-01' }), T).text, 'Chase VRBO for the payout, last touch 39 days ago')
eq('next denied', L.nextFor(c({ stage: 'decided', outcome: 'denied' }), T).text, 'Close it out: denied, nothing received')
eq('next draft passed', L.nextFor(c({ deadline_on: '2026-12-08' }), T), { text: 'Filing deadline (Dec 8) passed: close it, or file only if the channel still accepts it', tone: 'rose' })
eq('next draft missing', L.nextFor(c({ deadline_on: '2026-12-20' }), T, 'damage photos').text, 'Add damage photos, then send it for approval')
eq('next draft call', L.nextFor(c({ deadline_on: '2026-12-20' }), T, 'the guest call').text, 'Call the guest, then send it for approval')
eq('next no receipt', L.nextFor(c({ deadline_on: '2026-12-20', items: [{ receipt_url: '' }] }), T, 'item costs').text, 'Add the real invoice and proof we paid it, then send it for approval')
eq('next no receipt no photos', L.nextFor(c({ deadline_on: '2026-12-20', items: [{}] }), T, 'damage photos').text, 'Add photos and the real invoice, then send it for approval')
eq('lacks receipt', [L.lacksReceipt([]), L.lacksReceipt([{ receipt_url: 'x' }]), L.lacksReceipt([{ receipt_url: 'x' }, {}])], [false, false, true])
eq('next ready', L.nextFor(c({ stage: 'ready', channel: 'Airbnb', deadline_on: '2026-12-20' }), T).text, 'File with Airbnb by Dec 20')
eq('next review', L.nextFor(c({ stage: 'review', deadline_on: '2026-12-20' }), T).text, 'Check the invoice and payment proof match, then approve filing or send it back')
eq('filed: deadline silent', L.nextFor(c({ stage: 'submitted', deadline_on: '2026-11-01', updated_at: '2026-12-09' }), T).text.includes('File by'), false)

const withDates = live.map((x, i) => ({ ...x, updated_at: x.stage === 'submitted' ? (i % 2 ? '2026-10-17' : '2026-12-05') : '2026-11-20' }))
const f = L.summaryFacts(withDates, T, 3)
eq('facts', f, { open: 41, closable: 24, waitingChannel: 17, oldestWaitDays: 54, toChase: 12, unfiled: 0, hkToReview: 3 })
eq('plain', L.plainSummary(f), '24 claims have the channel\'s answer and no open step: likely ready to close. 17 are waiting on the channel, the oldest untouched for 54 days (12 to chase). Nothing is waiting to be filed. 3 housekeeping damage reports to review.')
eq('plain ok', L.summaryOk(L.plainSummary(f), f), true)
eq('guard extra number', L.summaryOk('25 claims are closable.', f), false)
eq('guard harsh', L.summaryOk('24 claims were neglected.', f), false)
eq('plain none', L.plainSummary(L.summaryFacts([], T, 0)), 'No open claims.')

console.log('claims-next: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
