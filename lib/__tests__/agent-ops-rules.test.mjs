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

ok(R.cleanArgs('garden_status', { room: '2103', from: '2027-10-25', to: '2027-10-31' }).ok, 'status ok')
ok(!R.cleanArgs('garden_status', { room: '2103', from: '2027-10-31', to: '2027-10-25' }).ok, 'status bad window')

// mayRun
const sup = w => w === 'boss@example.com'
const REF = 'cmsg_01ABCDEFGHIJKLMNOP'
ok(R.mayRun({ id: 1, op: 'review_reply', args: {}, dry: true, status: 'queued' }, 0, sup).run, 'dry runs without approver')
const nl = R.mayRun({ id: 2, op: 'review_reply', args: {}, dry: false, approved_by: '  ', status: 'queued' }, 0, sup)
ok(!nl.run && nl.status === 'blocked', 'live without approver blocked')
const na = R.mayRun({ id: 2, op: 'review_reply', args: {}, dry: false, approved_by: 'someone@example.com', approval_ref: REF, status: 'queued' }, 0, sup)
ok(!na.run && na.status === 'blocked', 'non-superadmin approver blocked')
const nr = R.mayRun({ id: 2, op: 'review_reply', args: {}, dry: false, approved_by: 'boss@example.com', approval_ref: 'Jon said so', status: 'queued' }, 0, sup)
ok(!nr.run && nr.status === 'blocked', 'approval_ref must be a cmsg_ id')
ok(R.mayRun({ id: 3, op: 'review_reply', args: {}, dry: false, approved_by: 'boss@example.com', approval_ref: REF, status: 'queued' }, 0, sup).run, 'live with superadmin + ref runs')
ok(!R.mayRun({ id: 3, op: 'review_reply', args: {}, dry: false, approved_by: 'boss@example.com', approval_ref: REF, status: 'queued' }, 0).run, 'default approver check denies')
const bud = R.mayRun({ id: 4, op: 'review_reply', args: {}, dry: false, approved_by: 'boss@example.com', approval_ref: REF, status: 'queued' }, R.MAX_LIVE_PER_RUN, sup)
ok(!bud.run && bud.status === null, 'live budget waits, not blocked')
ok(!R.mayRun({ id: 5, op: 'review_reply', args: {}, dry: true, status: 'done' }, 0, sup).run, 'done rows never rerun')
const uk = R.mayRun({ id: 6, op: 'nope', args: {}, dry: true, status: 'queued' }, 0, sup)
ok(!uk.run && uk.status === 'refused', 'unknown op refused')

// slack join limits
ok(R.slackJoinRefusal({ id: 'C04LTJFT8GL', creator: 'U0X' }) === null, 'plain public channel ok')
ok(!!R.slackJoinRefusal({ id: 'C1', is_private: true }), 'private refused')
ok(!!R.slackJoinRefusal({ id: 'C1', is_ext_shared: true }), 'Slack Connect refused')
ok(!!R.slackJoinRefusal({ id: 'C1', is_shared: true }), 'shared refused')
ok(!!R.slackJoinRefusal({ id: 'C04JB4FG6JD' }), 'GM channel refused')
ok(!!R.slackJoinRefusal({ id: 'C1', creator: 'U01M7TQ8ACF' }), 'excluded creator refused')
ok(!!R.slackJoinRefusal({ id: 'C1', creator: 'U01N1ABRFG9' }), 'excluded creator 2 refused')

ok(R.slackJoinRefusal({ id: 'C01MURXK2QL', creator: 'U01M7TQ8ACF' }) === null, '#everybody exempt from creator check')
ok(!!R.slackJoinRefusal({ id: 'C01MURXK2QL', creator: 'U01M7TQ8ACF', is_ext_shared: true }), 'exception still refuses shared')
ok(!!R.slackJoinRefusal({ id: 'C01MURXK2QL', creator: 'U01M7TQ8ACF', is_private: true }), 'exception still refuses private')
ok(!!R.slackJoinRefusal({ id: 'C0OTHER123', creator: 'U01M7TQ8ACF' }), 'other channel by same creator still refused')
ok(!!R.slackJoinRefusal({ id: 'C0OTHER456', creator: 'U01N1ABRFG9' }), 'other creator still refused')

// reply text and stuck rows
ok(R.replyTextOk('Thanks Ana!', 'Thanks Ana!'), 'unchanged text ok')
ok(!R.replyTextOk('door code 4821', 'door code ••••'), 'masked text refused')
ok(R.isStuck('2026-12-11T10:00:00Z', Date.parse('2026-12-11T10:16:00Z')), 'stuck after 15 min')
ok(!R.isStuck('2026-12-11T10:00:00Z', Date.parse('2026-12-11T10:10:00Z')), 'not stuck at 10 min')

ok(R.actorOf({ id: 7, op: 'x', args: {}, dry: false, approved_by: 'jon' }) === 'agent-ops#7 (approved jon)', 'actor')

// garden_member (Jon 2026-12-11: a Garden Hotel login)
{ const g = R.cleanArgs('garden_member', { email: ' Margaux@Stay-Hospitality.com ', gardenRole: 'gm', name: 'Margaux' })
  ok(g.ok && g.args.email === 'margaux@stay-hospitality.com' && g.args.gardenRole === 'gm', 'garden_member clean')
  ok(!R.cleanArgs('garden_member', { email: 'x', gardenRole: 'gm' }).ok, 'garden_member bad email')
  ok(!R.cleanArgs('garden_member', { email: 'a@b.com', gardenRole: 'admin' }).ok, 'garden_member role outside garden_roles')
  ok(!R.cleanArgs('garden_member', { email: 'a@b.com', gardenRole: 'gm', name: '<b>x</b>' }).ok, 'garden_member name with markup')
  ok(R.cleanArgs('garden_member', { email: 'a@b.com', garden_role: 'manager' }).ok, 'garden_member accepts garden_role spelling')
  ok(!R.cleanArgs('garden_member', { email: 'a@b.com', gardenRole: 'owner' }).ok, 'garden_member never grants the hotel owner role') }

// guidebook_retag (Lucy 12-11)
{ const g = R.cleanArgs('guidebook_retag', { bookId: ' 83E63454-4CC7-4690-B5C7-407B3EAE6760 ' })
  ok(g.ok && g.args.bookId === '83e63454-4cc7-4690-b5c7-407b3eae6760', 'guidebook_retag clean')
  ok(!R.cleanArgs('guidebook_retag', { bookId: 'abc' }).ok, 'guidebook_retag bad id')
  ok(R.OPS.includes('guidebook_retag'), 'guidebook_retag listed') }
// bz_task (fixture ids only)
{ const base = { homeId: 1000001, department: 'maintenance', name: 'AC noise check: Alpha 101', description: 'Listen at the air handler.', scheduledDate: '2026-12-13', dueDate: '2026-12-15', priority: 'normal', assigneeIds: [100001] }
  const c = R.cleanArgs('bz_task', base)
  ok(c.ok && c.args.homeId === 1000001 && c.args.assigneeIds[0] === 100001 && c.args.dueDate === '2026-12-15', 'bz_task accepts a full row')
  ok(R.OPS.includes('bz_task'), 'bz_task is a known op')
  ok(!R.cleanArgs('bz_task', { ...base, homeId: 'x' }).ok, 'bz_task needs a numeric home id')
  ok(!R.cleanArgs('bz_task', { ...base, department: 'owner' }).ok, 'bz_task refuses an unknown department')
  ok(!R.cleanArgs('bz_task', { ...base, name: '<b>x</b>' }).ok, 'bz_task refuses HTML in the name')
  ok(!R.cleanArgs('bz_task', { ...base, dueDate: '2026-12-12' }).ok, 'bz_task due before scheduled is refused')
  ok(!R.cleanArgs('bz_task', { ...base, assigneeIds: [1, 2, 3, 4] }).ok, 'bz_task caps assignees at 3')
  ok(R.cleanArgs('bz_task', { ...base, assigneeIds: undefined, assigneeId: 7 }).args.assigneeIds[0] === 7, 'bz_task takes a single assigneeId')
  ok(R.bzDateRefusal('2026-12-11', '2026-12-12') === 'scheduledDate is in the past', 'bz_task refuses a past date')
  ok(R.bzDateRefusal('2027-03-01', '2026-12-12') !== null, 'bz_task refuses over 60 days out')
  ok(R.bzDateRefusal('2026-12-13', '2026-12-12') === null, 'bz_task tomorrow is fine')
  ok(R.dueLine('2026-12-15') === 'Due by Dec 15', 'due line') }

// guesty_listing_create (Jon 2026-12-12: onboarding listings made by the server)
{ const base = { nickname: 'Alpha 1', street: '100 Bravo Street', unit: 'Unit 1', city: 'Charlie', state: 'FL', zipcode: '33316', accommodates: 6, bedrooms: 2, bathrooms: 1, blockUntil: '2027-03-01' }
  const g = R.cleanArgs('guesty_listing_create', base)
  ok(g.ok && g.args.title === 'Alpha 1' && g.args.country === 'United States' && g.args.propertyType === 'Apartment', 'listing defaults')
  ok(R.cleanArgs('guesty_listing_create', { ...base, nickname: 'Alpha 1+2' }).ok, 'combo nickname with +')
  ok(!R.cleanArgs('guesty_listing_create', { ...base, nickname: '<b>x</b>' }).ok, 'nickname markup refused')
  ok(!R.cleanArgs('guesty_listing_create', { ...base, zipcode: '3331' }).ok, 'bad zip refused')
  ok(!R.cleanArgs('guesty_listing_create', { ...base, blockUntil: '' }).ok, 'blockUntil required')
  ok(!R.cleanArgs('guesty_listing_create', { ...base, bathrooms: 1.3 }).ok, 'bathrooms in halves')
  ok(R.cleanArgs('guesty_listing_create', { ...base, bathrooms: '1.5' }).ok, 'bathrooms string half ok')
  ok(!R.cleanArgs('guesty_listing_create', { ...base, accommodates: 0 }).ok, 'accommodates >= 1')
  ok(!R.cleanArgs('guesty_listing_create', { ...base, propertyType: 'Castle' }).ok, 'property type list')
  ok(!R.cleanArgs('guesty_listing_create', { ...base, tags: ['a', 'b', 'c', 'd', 'e', 'f'] }).ok, 'max 5 tags')
  const b = R.glBody(g.args)
  ok(b.active === true && b.isListed === false && b.tags[0] === 'onboarding' && b.address.apt === 'Unit 1', 'body active, tagged, unit')
  ok(b.address.full === '100 Bravo Street Unit 1, Charlie, FL 33316, United States', 'full address')
  ok(!('channels' in b) && !('prices' in b) && !('pictures' in b), 'no channels, prices (unless given) or photos')
  ok(R.glBody({ ...g.args, tags: ['onboarding', 'combo'] }).tags.join() === 'onboarding,combo', 'onboarding tag once')
  ok(R.glNickKey('  Alpha   1 ') === R.glNickKey('alpha 1'), 'nickname key')
  ok(R.glBlockRefusal('2026-12-12', '2026-12-12') !== null, 'block must end after today')
  ok(R.glBlockRefusal('2027-03-01', '2026-12-12') === null, 'block ok')
  ok(R.glBlockRefusal('2028-03-01', '2026-12-12') !== null, 'block too far')
  ok(R.OPS.includes('guesty_listing_create'), 'op listed')
  const p = R.cleanArgs('guesty_listing_create', { ...base, basePrice: 1000 })
  ok(p.ok && p.args.basePrice === 1000 && R.glBody(p.args).prices.basePrice === 1000 && R.glBody(p.args).prices.currency === 'USD', 'base price in body')
  ok(R.cleanArgs('guesty_listing_create', { ...base, basePrice: '1000' }).ok, 'base price as string')
  ok(!R.cleanArgs('guesty_listing_create', { ...base, basePrice: 10 }).ok, 'base price too low')
  ok(!R.cleanArgs('guesty_listing_create', { ...base, basePrice: 99999 }).ok, 'base price too high')
  ok(!R.cleanArgs('guesty_listing_create', { ...base, basePrice: 1000.5 }).ok, 'base price whole dollars')
  ok(!('basePrice' in g.args), 'no base price unless given') }

console.log(`agent ops rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
