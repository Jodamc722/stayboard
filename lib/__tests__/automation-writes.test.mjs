// node lib/__tests__/automation-writes.test.mjs
// AUTOMATION WRITES CHECK (lib/eve/automation-writes.ts, Vic 12-17). Fake ids, fake addresses.
const R = await import('../eve/automation-writes.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const now = new Date('2026-12-17T18:00:00Z')
const ago = (h) => new Date(now.getTime() - h * 3600_000).toISOString()
const base = { now, ops: [], listings: [], intakeListingIds: [], emails: [], outbox: [], eveLog: [], rungs: {} }
const run = (over) => R.automationWriteFindings({ ...base, ...over })
const has = (fs, id) => fs.some(f => f.id === id)

ok('empty is clean', run({}).length === 0)
ok('stable json', R.stableJson({ b: 1, a: [2, { d: 1, c: 2 }] }) === R.stableJson({ a: [2, { c: 2, d: 1 }], b: 1 }))
ok('et hour', R.etHour('2026-12-17T03:00:00Z') === 22)

// 1
ok('unknown', has(run({ ops: [{ id: 1, op: 'bz_task', args: {}, dry: false, status: 'unknown', created_at: ago(2) }] }), 'ops_unknown'))
ok('unknown old ignored', !has(run({ ops: [{ id: 1, op: 'bz_task', args: {}, dry: false, status: 'unknown', created_at: ago(40) }] }), 'ops_unknown'))
ok('stuck', has(run({ ops: [{ id: 1, op: 'x', args: {}, dry: false, status: 'running', created_at: ago(1) }] }), 'ops_stuck'))
ok('running fresh ok', !has(run({ ops: [{ id: 1, op: 'x', args: {}, dry: false, status: 'running', created_at: new Date(now.getTime() - 60_000).toISOString() }] }), 'ops_stuck'))
const dupOps = [{ id: 1, op: 'bz_task', args: { a: 1, b: 2 }, dry: false, status: 'done', created_at: ago(3) }, { id: 2, op: 'bz_task', args: { b: 2, a: 1 }, dry: false, status: 'done', created_at: ago(2) }]
ok('duplicate live', has(run({ ops: dupOps }), 'ops_duplicate'))
ok('dry pair not duplicate', !has(run({ ops: dupOps.map(o => ({ ...o, dry: true })) }), 'ops_duplicate'))
ok('refused retry not duplicate', !has(run({ ops: [dupOps[0], { ...dupOps[1], status: 'refused' }] }), 'ops_duplicate'))
ok('1 is critical', run({ ops: dupOps }).every(f => f.severity === 'critical'))

// 2
const L = 'aaaaaaaaaaaaaaaaaaaaaaaa'
ok('orphan listing', has(run({ listings: [{ id: L, createdAt: ago(5), source: 'create_new_via_OAPI' }] }), 'listing_unapproved'))
ok('listing with approved op', !has(run({ listings: [{ id: L, createdAt: ago(5), source: 'create_new_via_OAPI' }], ops: [{ id: 9, op: 'guesty_listing_create', args: {}, dry: false, status: 'done', approved_by: 'jon@example.test', result: { listingId: L }, created_at: ago(50) }] }), 'listing_unapproved'))
ok('unapproved op does not count', has(run({ listings: [{ id: L, createdAt: ago(5), source: 'create_new_via_OAPI' }], ops: [{ id: 9, op: 'guesty_listing_create', args: {}, dry: false, status: 'done', approved_by: null, result: { listingId: L }, created_at: ago(5) }] }), 'listing_unapproved'))
ok('listing from intake', !has(run({ listings: [{ id: L, createdAt: ago(5), source: 'create_new_via_OAPI' }], intakeListingIds: [L] }), 'listing_unapproved'))
ok('UI-made listing ignored', !has(run({ listings: [{ id: L, createdAt: ago(5), source: 'duplicate' }] }), 'listing_unapproved'))

// 3
const mail = { source: 'staff-day', to_emails: ['a@example.test', 'b@example.test'], subject: 'Daily', ok: true, sent_at: ago(3) }
ok('dup email', has(run({ emails: [mail, { ...mail, to_emails: ['b@example.test', 'A@example.test'], sent_at: ago(1) }] }), 'email_duplicate'))
ok('daily email a day apart ok', !has(run({ emails: [{ ...mail, sent_at: ago(30) }, { ...mail, sent_at: ago(6.5) }] }), 'email_duplicate'))
ok('different subject ok', !has(run({ emails: [mail, { ...mail, subject: 'Other' }] }), 'email_duplicate'))
ok('failed send not dup', !has(run({ emails: [mail, { ...mail, ok: false }] }), 'email_duplicate'))
ok('hr cc', has(run({ emails: [{ ...mail, cc_emails: ['hr@example.test'] }] }), 'email_never_to'))
ok('payroll to', has(run({ emails: [{ ...mail, to_emails: ['payroll@example.test'] }] }), 'email_never_to'))
ok('no addresses in findings', !JSON.stringify(run({ emails: [mail, mail, { ...mail, cc_emails: ['hr@example.test'] }] })).includes('@'))

// 4
ok('outbox failed', has(run({ outbox: [{ id: 'o1', status: 'failed', created_at: ago(2) }] }), 'slack_outbox'))
ok('outbox pending old', has(run({ outbox: [{ id: 'o1', status: 'pending', created_at: ago(2) }] }), 'slack_outbox'))
ok('outbox pending fresh', !has(run({ outbox: [{ id: 'o1', status: 'pending', created_at: new Date(now.getTime() - 600_000).toISOString() }] }), 'slack_outbox'))
ok('outbox sent', !has(run({ outbox: [{ id: 'o1', status: 'sent', created_at: ago(2) }] }), 'slack_outbox'))

// 5
ok('quiet now', has(run({ ops: [{ id: 1, op: 'slack_post', args: { now: true }, dry: false, status: 'done', created_at: '2026-12-17T03:00:00Z' }] }), 'slack_quiet_now'))
ok('day now ok', !has(run({ ops: [{ id: 1, op: 'slack_post', args: { now: true }, dry: false, status: 'done', created_at: '2026-12-17T16:00:00Z' }] }), 'slack_quiet_now'))
ok('refused slack', has(run({ ops: [{ id: 1, op: 'slack_post', args: {}, dry: false, status: 'refused', created_at: ago(1) }] }), 'slack_refused'))
const post = { id: 1, op: 'slack_post', args: {}, dry: false, status: 'done', requested_by: 'bree', result: { ts: '111.222' }, created_at: ago(3) }
ok('foreign edit', has(run({ ops: [post, { id: 2, op: 'slack_update', args: { ts: '111.222' }, dry: false, status: 'done', requested_by: 'ivy', created_at: ago(1) }] }), 'slack_foreign_edit'))
ok('own edit ok', !has(run({ ops: [post, { id: 2, op: 'slack_delete', args: { ts: '111.222' }, dry: false, status: 'done', requested_by: 'bree', created_at: ago(1) }] }), 'slack_foreign_edit'))
ok('5 is warn', run({ ops: [{ id: 1, op: 'slack_post', args: {}, dry: false, status: 'refused', created_at: ago(1) }] }).every(f => f.severity === 'warn'))

// 6
ok('over rung', has(run({ eveLog: [{ id: 1, action: 'slack_post', rung: 3, allowed: true, at: ago(1) }], rungs: { slack_post: 2 } }), 'eve_over_rung'))
ok('at rung ok', !has(run({ eveLog: [{ id: 1, action: 'slack_post', rung: 2, allowed: true, at: ago(1) }], rungs: { slack_post: 2 } }), 'eve_over_rung'))
ok('not allowed ok', !has(run({ eveLog: [{ id: 1, action: 'slack_post', rung: 3, allowed: false, at: ago(1) }], rungs: { slack_post: 2 } }), 'eve_over_rung'))

console.log(`automation writes: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
