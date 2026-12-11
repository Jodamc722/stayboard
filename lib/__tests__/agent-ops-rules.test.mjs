// Agent ops queue rules (lib/agent-ops-rules.ts).
const R = await import('../agent-ops-rules.ts')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }

// args
ok(R.cleanArgs('review_reply', { reviewId: '6af4ae2bb3e184c8530a7814', text: ' Thanks Ana! ' }).ok, 'reply ok')
ok(R.cleanArgs('review_reply', { reviewId: '6af4ae2bb3e184c8530a7814', text: ' Thanks Ana! ' }).args.text === 'Thanks Ana!', 'reply trimmed')
ok(!R.cleanArgs('review_reply', { reviewId: 'x', text: 'hi' }).ok, 'bad review id')
ok(!R.cleanArgs('review_reply', { reviewId: '6af4ae2bb3e184c8530a7814', text: '  ' }).ok, 'empty text')
ok(!R.cleanArgs('review_reply', { reviewId: '6af4ae2bb3e184c8530a7814', text: 'a'.repeat(2001) }).ok, 'too long')
ok(R.cleanArgs('agreement_import', { code: '2d17aa9ec2944a', fileId: '1AbCdEfGhIjKlMnOp' }).ok, 'agreement ok')
ok(R.cleanArgs('agreement_import', { code: '2d17aa9ec2944a', fileId: '1AbCdEfGhIjKlMnOp' }).args.replace === false, 'replace default false')
ok(!R.cleanArgs('agreement_import', { code: '../etc', fileId: '1AbCdEfGhIjKlMnOp' }).ok, 'bad code')
ok(!R.cleanArgs('agreement_import', { code: '2d17aa9ec2944a', fileId: 'https://x/y?z' }).ok, 'url not an id')
ok(R.cleanArgs('garden_port', { guestyId: '6b09ccf269932b0440e7cef2', baseFallback: true }).args.baseFallback === true, 'port ok')
ok(R.cleanArgs('garden_port', { guestyId: '6b09ccf269932b0440e7cef2', baseFallback: 'yes' }).args.baseFallback === false, 'only true is true')
ok(!R.cleanArgs('garden_port', { guestyId: '123' }).ok, 'bad guesty id')
ok(R.cleanArgs('garden_reconcile', { room: '2101', from: '2026-12-20', to: '2026-12-29' }).ok, 'reconcile ok')
ok(!R.cleanArgs('garden_reconcile', { room: '2101', from: '2026-12-29', to: '2026-12-20' }).ok, 'from after to')
ok(!R.cleanArgs('garden_reconcile', { room: '2101', from: '2026-01-01', to: '2026-12-29' }).ok, 'window too long')
ok(!R.cleanArgs('drop_table', {}).ok, 'unknown op')
ok(!R.cleanArgs('review_reply', null).ok, 'null args')

ok(R.cleanArgs('slack_join', { channel: 'C04LTJFT8GL' }).ok, 'slack join ok')
ok(!R.cleanArgs('slack_join', { channel: 'G0123456789' }).ok, 'private-style id refused')
ok(!R.cleanArgs('slack_join', { channel: '#everybody' }).ok, 'name not id')

// mayRun
ok(R.mayRun({ id: 1, op: 'review_reply', args: {}, dry: true, status: 'queued' }, 0).run, 'dry runs without approver')
const nl = R.mayRun({ id: 2, op: 'review_reply', args: {}, dry: false, approved_by: '  ', status: 'queued' }, 0)
ok(!nl.run && nl.refuse, 'live without approver refused')
ok(R.mayRun({ id: 3, op: 'review_reply', args: {}, dry: false, approved_by: 'jon', status: 'queued' }, 0).run, 'live with approver runs')
const bud = R.mayRun({ id: 4, op: 'review_reply', args: {}, dry: false, approved_by: 'jon', status: 'queued' }, R.MAX_LIVE_PER_RUN)
ok(!bud.run && !bud.refuse, 'live budget waits, not refused')
ok(!R.mayRun({ id: 5, op: 'review_reply', args: {}, dry: true, status: 'done' }, 0).run, 'done rows never rerun')
const uk = R.mayRun({ id: 6, op: 'nope', args: {}, dry: true, status: 'queued' }, 0)
ok(!uk.run && uk.refuse, 'unknown op refused')
ok(R.actorOf({ id: 7, op: 'x', args: {}, dry: false, approved_by: 'jon' }) === 'agent-ops#7 (approved jon)', 'actor')

console.log(`agent ops rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
