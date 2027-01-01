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
  { const { homeId, ...noHome } = base; const L = 'aaaaaaaaaaaaaaaaaaaaaaaa'
    const byL = R.cleanArgs('bz_task', { ...noHome, listingId: L })
    ok(byL.ok && byL.args.homeId === 0 && byL.args.listingId === L, 'bz_task by Guesty listing id (home found by the runner)')
    ok(!R.cleanArgs('bz_task', { ...noHome, listingId: 'short' }).ok, 'bz_task refuses a malformed listing id')
    ok(!R.cleanArgs('bz_task', noHome).ok, 'bz_task needs a home id or a listing id')
    ok(!R.cleanArgs('bz_task', { ...base, homeId: 0 }).ok, 'bz_task home id 0 without a listing is refused')
    ok(R.cleanArgs('bz_task', { ...base, listingId: L }).args.homeId === 1000001, 'bz_task home id wins when both are given') }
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

// nickname (Jon 12-29): internal name only, trimmed, plain characters, never the public title
{ const id = 'a'.repeat(24)
  const c = R.cleanArgs('guesty_listing_set', { listingId: id, nickname: '  Test   999 ' })
  ok(c.ok && c.args.patch.nickname === 'Test 999' && !('title' in c.args.patch), 'nickname clean and trimmed')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, nickname: '' }).ok, 'empty nickname refused')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, nickname: 'x'.repeat(61) }).ok, 'long nickname refused')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, nickname: 'A <b>' }).ok, 'odd characters refused')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, nickname: 'Test 1', active: false }).ok, 'archive stays alone')
  ok(R.glPatchMismatch({ nickname: 'Test 1' }, { nickname: 'Test 1' }).length === 0 && R.glPatchMismatch({ nickname: 'Test 1' }, { nickname: 'Old' })[0] === 'nickname', 'nickname read-back') }
// size, check-in time, Wi-Fi network name (Jon 12-31, the ops by-hand list): never a Wi-Fi password
{ const id = 'a'.repeat(24)
  const c = R.cleanArgs('guesty_listing_set', { listingId: id, areaSquareFeet: 680, defaultCheckInTime: '16:00', wifiName: '  Test   Guest ' })
  ok(c.ok && c.args.patch.areaSquareFeet === 680 && c.args.patch.defaultCheckInTime === '16:00' && c.args.patch.wifiName === 'Test Guest', 'size, time and network name taken')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, wifiName: 'Net', wifiPassword: 'pw' }).ok, 'Wi-Fi password refused')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, wifiPassword: 'pw' }).ok, 'password alone refused')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, areaSquareFeet: 50 }).ok && !R.cleanArgs('guesty_listing_set', { listingId: id, areaSquareFeet: 680.5 }).ok, 'size range and whole number')
  for (const t of ['4 PM', '16:0', '09:00', '23:00', '24:00', '16:60']) ok(!R.cleanArgs('guesty_listing_set', { listingId: id, defaultCheckInTime: t }).ok, 'bad check-in time ' + t)
  ok(R.cleanArgs('guesty_listing_set', { listingId: id, defaultCheckInTime: '15:30' }).ok, '15:30 ok')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, wifiName: 'Net<script>' }).ok && !R.cleanArgs('guesty_listing_set', { listingId: id, wifiName: '' }).ok, 'odd or empty network name refused')
  const p = { areaSquareFeet: 680, defaultCheckInTime: '16:00', wifiName: 'Test Guest' }
  ok(!R.glPatchMismatch(p, { areaSquareFeet: 680, defaultCheckInTime: '16:00', wifiName: 'Test Guest' }).length, 'read-back matches')
  ok(R.glPatchMismatch(p, { areaSquareFeet: '680', defaultCheckInTime: '15:00', wifiName: 'Old' }).join() === 'defaultCheckInTime,wifiName', 'read-back finds the differences (size as text ok)') }
// archive (Jon 2026-12-14 "delete them"): active:false alone, new + unlisted + no channel + no bookings + unlinked
{ const id = 'a'.repeat(24), now = Date.parse('2026-12-14T12:00:00Z')
  const c = R.cleanArgs('guesty_listing_set', { listingId: id, active: false })
  ok(c.ok && c.args.patch.active === false, 'archive clean')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, active: true }).ok, 'never turns a listing on')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, active: false, isListed: false }).ok, 'archive is alone')
  const l = { createdAt: '2026-12-12T15:33:05Z', isListed: false, integrations: [] }
  ok(R.glArchiveRefusal(l, 0, [], now) === null, 'new duplicate archives')
  { const b = R.glArchiveBody(); ok(b.active === false && b.pms.active === false && b.pms.cleaningStatus.active === false && b.postBookingService.reservationTask === false && !('title' in b), 'archive body = documented deactivate body, nothing else') }
  ok(/days/.test(R.glArchiveRefusal({ ...l, createdAt: '2026-10-01T00:00:00Z' }, 0, [], now) || ''), 'old listing refused')
  ok(/days/.test(R.glArchiveRefusal({ ...l, createdAt: '' }, 0, [], now) || ''), 'no createdAt refused')
  ok(/unlisted/.test(R.glArchiveRefusal({ ...l, isListed: true }, 0, [], now) || ''), 'listed refused')
  ok(/channel/.test(R.glArchiveRefusal({ ...l, integrations: [{ platform: 'airbnb2' }] }, 0, [], now) || ''), 'channel refused')
  ok(/could not confirm/.test(R.glArchiveRefusal(l, null, [], now) || ''), 'unknown bookings refused')
  ok(/reservation/.test(R.glArchiveRefusal(l, 2, [], now) || ''), 'booked refused')
  ok(/onboarding record/.test(R.glArchiveRefusal(l, 0, ['oo:abc'], now) || ''), 'linked listing refused')
  ok(R.glPatchMismatch({ active: false }, { active: true })[0] === 'active' && !R.glPatchMismatch({ active: false }, { active: false }).length, 'read-back active')
}
// calendarBlocked (Jon 12-14: new listings stay closed until the team opens them)
{ const id = 'b'.repeat(24)
  const c = R.cleanArgs('guesty_listing_set', { listingId: id, calendarBlocked: true })
  ok(c.ok && c.args.patch.calendarBlocked === true && Object.keys(c.args.patch).length === 1, 'calendarBlocked alone')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, calendarBlocked: false }).ok, 'never opens the calendar')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, calendarBlocked: 'yes' }).ok, 'only literal true')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, calendarBlocked: true, active: false }).ok, 'not with archive')
  ok(R.glPatchMismatch({ calendarBlocked: true }, { calendarRules: { defaultAvailability: 'AVAILABLE' } })[0] === 'calendarBlocked', 'AVAILABLE differs')
  ok(R.glPatchMismatch({ calendarBlocked: true }, {})[0] === 'calendarBlocked', 'missing rules differ')
  ok(!R.glPatchMismatch({ calendarBlocked: true }, { calendarRules: { defaultAvailability: 'BLOCKED' } }).length, 'BLOCKED matches')
  ok(R.GL_BLOCKED_BODY.calendarRules.defaultAvailability === 'BLOCKED' && Object.keys(R.GL_BLOCKED_BODY.calendarRules).length === 1, 'body sends one key')
  const a = { calendarRules: { defaultAvailability: 'AVAILABLE', defaultAvailabilityUpdatedAt: 'x', advanceNotice: { updatedAt: '1', airbnb2: { isCutOffHoursEnabled: true } }, rentalPeriods: [] } }
  const b = { calendarRules: { defaultAvailability: 'BLOCKED', defaultAvailabilityUpdatedAt: 'y', defaultAvailabilityUpdatedBy: 'z', advanceNotice: { updatedAt: '2', airbnb2: { isCutOffHoursEnabled: true } }, rentalPeriods: [] } }
  ok(R.glRulesPrint(a) === R.glRulesPrint(b), 'print ignores default + stamps')
  const c2 = { calendarRules: { ...b.calendarRules, advanceNotice: { airbnb2: { isCutOffHoursEnabled: false } } } }
  ok(R.glRulesPrint(a) !== R.glRulesPrint(c2), 'print catches a wiped rule')
}
// basePrice + cleaningFee (Jon 12-17 onboarding launch: only on a calendar kept shut)
{ const id = 'c'.repeat(24)
  const c = R.cleanArgs('guesty_listing_set', { listingId: id, basePrice: 2500, cleaningFee: 300, calendarBlocked: true })
  ok(c.ok && c.args.patch.basePrice === 2500 && c.args.patch.cleaningFee === 300, 'prices accepted')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, basePrice: 10 }).ok && !R.cleanArgs('guesty_listing_set', { listingId: id, basePrice: 99.5 }).ok, 'base range + whole dollars')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, cleaningFee: 1500 }).ok && R.cleanArgs('guesty_listing_set', { listingId: id, cleaningFee: 0 }).ok, 'cleaning range')
  ok(/BLOCKED/.test(R.glPriceRefusal({ basePrice: 1000 }, { calendarRules: { defaultAvailability: 'AVAILABLE' } }) || ''), 'refused on an open default')
  ok(R.glPriceRefusal({ basePrice: 1000, calendarBlocked: true }, {}) === null && R.glPriceRefusal({ basePrice: 1000 }, { calendarRules: { defaultAvailability: 'BLOCKED' } }) === null && R.glPriceRefusal({ bedrooms: 2 }, {}) === null, 'ok when blocked or no price')
  const b = R.glPriceBody({ basePrice: 1000, cleaningFee: 165 }, { prices: { currency: 'USD', basePrice: 100 } })
  ok(b.prices.basePrice === 1000 && b.prices.cleaningFee === 165 && b.prices.currency === 'USD', 'price body')
  const l2 = { prices: { currency: 'USD', basePrice: 100, cleaningFee: 50, securityDepositFee: 500, extraPersonFee: 0, guestsIncludedInRegularFee: 2, weeklyPriceFactor: 0.9, updatedAt: 'x' } }
  const b2 = R.glPriceBody({ basePrice: 1000 }, l2)
  ok(b2.prices.securityDepositFee === 500 && b2.prices.weeklyPriceFactor === 0.9 && b2.prices.cleaningFee === 50 && b2.prices.basePrice === 1000 && !('updatedAt' in b2.prices), 'other price fields carried')
  ok(R.glPricesPrint(l2) === R.glPricesPrint({ prices: { ...l2.prices, basePrice: 1000, cleaningFee: 165, updatedAt: 'y' } }), 'print ignores the two fields + stamps')
  ok(R.glPricesPrint(l2) !== R.glPricesPrint({ prices: { currency: 'USD', basePrice: 1000 } }), 'print catches a wiped deposit')
  const ex = R.glPriceExtras(l2)
  ok(ex.securityDepositFee === 500 && ex.guestsIncludedInRegularFee === 2 && !('extraPersonFee' in ex) && !('basePrice' in ex), 'extras for the card')
  ok(R.glPatchMismatch({ basePrice: 1000, cleaningFee: 165 }, { prices: { basePrice: 1000, cleaningFee: 100 } }).join() === 'cleaningFee', 'price read-back')
}
// guesty_listing_set + onboard_link_listing (Jon 2026-12-12)
{ const id = 'a'.repeat(24)
  ok(R.cleanArgs('guesty_listing_set', { listingId: id, isListed: true }).ok, 'set ok')
  const sz = R.cleanArgs('guesty_listing_set', { listingId: id, bedrooms: 2, bathrooms: '1.5', accommodates: 6 })
  ok(sz.ok && sz.args.patch.bedrooms === 2 && sz.args.patch.bathrooms === 1.5 && !('isListed' in sz.args.patch), 'size patch')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id }).ok, 'empty patch refused')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, bedrooms: 2.5 }).ok, 'bedrooms whole')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, bathrooms: 1.2 }).ok, 'bathrooms halves')
  const ad = R.cleanArgs('guesty_listing_set', { listingId: id, address: { street: '100 Bravo Street', city: 'Charlie', state: 'FL', zipcode: '33316' } })
  ok(ad.ok && ad.args.patch.address.full === '100 Bravo Street, Charlie, FL 33316, United States' && !('apt' in ad.args.patch.address), 'building address, no unit')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, address: { street: '<x>', city: 'C', state: 'FL', zipcode: '33316' } }).ok, 'address markup refused')
  ok(R.glPatchMismatch({ bedrooms: 2, isListed: true }, { bedrooms: 1, isListed: true }).join() === 'bedrooms', 'mismatch lists only differing')
  ok(R.glPatchMismatch({ address: { street: 'A St' } }, { address: { street: 'A St' } }).length === 0, 'address match')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: id, isListed: 'yes' }).ok, 'isListed must be boolean')
  ok(!R.cleanArgs('guesty_listing_set', { listingId: 'x', isListed: true }).ok, 'bad listing id')
  const c = R.cleanArgs('onboard_link_listing', { code: 'e1c02df8a08d4e', listingId: id })
  ok(c.ok && c.args.unit === 'main' && c.args.replace === false, 'link defaults')
  ok(!R.cleanArgs('onboard_link_listing', { code: 'nope', listingId: id }).ok, 'bad code')
  ok(!R.cleanArgs('onboard_link_listing', { code: 'e1c02df8a08d4e', listingId: id, unit: '../x' }).ok, 'bad unit')
  const rec = () => ({ attach: { listingId: '' }, home: { unit: '' }, more: [{ uid: 'abc123', unit: '2' }] })
  let r = rec(), m = R.linkUnit(r, 'main', id, false)
  ok(m.ok && r.home.listingId === id && r.attach.listingId === id, 'main sets home and attach')
  r = rec(); m = R.linkUnit(r, 'abc123', id, false)
  ok(m.ok && r.more[0].listingId === id && r.attach.listingId === '', 'uid sets only that unit')
  ok(!R.linkUnit(rec(), 'zzz999', id, false).ok, 'unknown uid refused')
  r = rec(); r.attach.listingId = 'b'.repeat(24)
  ok(!R.linkUnit(r, 'main', id, false).ok, 'different listing refused without replace')
  r = rec(); r.attach.listingId = 'b'.repeat(24); m = R.linkUnit(r, 'main', id, true)
  ok(m.ok && m.was === 'b'.repeat(24) && r.home.listingId === id, 'replace allowed and reports was')
  r = rec(); r.home.listingId = id
  ok(R.linkUnit(r, 'main', id, false).ok, 'same listing again is fine')
  r = { attach: { listingId: '' }, home: null, more: [] }; m = R.linkUnit(r, 'main', id, false)
  ok(m.ok && r.attach.listingId === id && r.home === null, 'no home yet: attach only')
  r = { attach: { listingId: 'b'.repeat(24) }, home: null }
  ok(!R.linkUnit(r, 'main', id, false).ok, 'no home, different attach refused')
  ok(!R.linkUnit({ home: null }, 'main', id, false).ok, 'no home and no attach refused') }

// guesty_listing_update (2026-12-13): copy fixes on live listings, dry diff, read-back
{ const id = 'a'.repeat(24)
  ok(R.OPS.includes('guesty_listing_update'), 'op listed')
  const c = R.cleanArgs('guesty_listing_update', { listingId: id, replace: [{ field: 'summary', find: 'rooftop pool', with: '8th-floor pool' }], amenitiesAdd: ['Gym'], accommodates: '2' })
  ok(c.ok && c.args.replace[0].all === false && c.args.accommodates === 2, 'update args clean')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id }).ok, 'nothing to change')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: 'x', set: { title: 'A' } }).ok, 'bad id')
  for (const k of ['prices', 'basePrice', 'pictures', 'address', 'houseRules', 'channels', 'isListed']) ok(!R.cleanArgs('guesty_listing_update', { listingId: id, set: { title: 'A' }, [k]: 1 }).ok, 'refuses ' + k)
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, set: { pictures: 'x' } }).ok, 'set only listed fields')
  ok(R.cleanArgs('guesty_listing_update', { listingId: id, set: { houseRules: 'Max 7 guests. Quiet hours 10 PM to 9 AM.' } }).ok, 'house rules can be set')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, set: { houseRules: 'x'.repeat(601) } }).ok, 'house rules capped at 600')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, set: { houseRules: 'Door code 4821' } }).ok, 'house rules: no 4+ digit runs')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, replace: [{ field: 'houseRules', find: 'Max 4', with: 'Code 12345' }] }).ok, 'house rules replace: no 4+ digits')
  { const pl = R.luPlan({ listingId: id, set: { houseRules: 'Max 7 guests.' }, replace: [], amenitiesAdd: [], amenitiesRemove: [] }, { title: 'T', sections: { houseRules: 'Max 4 guests.' }, amenities: [], accommodates: 4 })
    ok(pl.ok && pl.changes.some(c => c.field === 'houseRules' && c.after === 'Max 7 guests.'), 'house rules diff') }
  { const pl = R.luPlan({ listingId: id, set: {}, replace: [{ field: 'houseRules', find: 'Max 4', with: 'Max 7', all: false }], amenitiesAdd: [], amenitiesRemove: [] }, { title: 'T', sections: { houseRules: 'Max 4 guests. Gate 4821.' }, amenities: [], accommodates: 4 })
    ok(!pl.ok, 'house rules replace refuses when the result keeps a 4+ digit run') }
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, set: { title: '<b>x</b>' } }).ok, 'markup refused')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, set: { title: 'x'.repeat(101) } }).ok, 'title cap')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, set: { summary: 'A' }, replace: [{ field: 'summary', find: 'a', with: 'b' }] }).ok, 'set and replace same field')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, replace: [{ field: 'summary', find: ' ', with: 'b' }] }).ok, 'blank find')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, replace: [{ field: 'summary', find: 'a' }] }).ok, 'missing with')
  ok(R.cleanArgs('guesty_listing_update', { listingId: id, replace: [{ field: 'notes', find: ' and valet', with: '' }] }).ok, 'empty with = delete')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, amenitiesAdd: ['Gym'], amenitiesRemove: ['gym'] }).ok, 'add and remove same amenity')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, accommodates: 0 }).ok, 'accommodates range')
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, replace: Array.from({ length: 21 }, () => ({ field: 'summary', find: 'a', with: 'b' })) }).ok, 'replace cap')
  const live = { title: 'Alpha Bay, rooftop pool', sections: { summary: 'Guests love the rooftop pool, hot tub and valet parking.', space: 'One queen bed.', notes: '' }, amenities: ['Gym', 'Washer', 'TV'], accommodates: 4 }
  const args = (o) => R.cleanArgs('guesty_listing_update', { listingId: id, ...o }).args
  let p = R.luPlan(args({ replace: [{ field: 'summary', find: 'rooftop pool', with: '8th-floor pool' }, { field: 'summary', find: ' and valet parking', with: '' }] }), live)
  ok(p.ok && p.text.summary === 'Guests love the 8th-floor pool, hot tub.' && p.changes.length === 1, 'two replaces on one field chain')
  p = R.luPlan(args({ replace: [{ field: 'summary', find: 'in-unit laundry', with: 'x' }] }), live)
  ok(!p.ok && /not in the live summary/.test(p.error), 'missing find refused')
  const twice = { ...live, sections: { summary: 'pool pool' } }
  ok(!R.luPlan(args({ replace: [{ field: 'summary', find: 'pool', with: 'spa' }] }), twice).ok, 'two hits need all')
  p = R.luPlan(args({ replace: [{ field: 'summary', find: 'pool', with: 'spa', all: true }] }), twice)
  ok(p.ok && p.text.summary === 'spa spa', 'all replaces every hit')
  p = R.luPlan(args({ set: { title: 'Alpha Bay, rooftop pool' } }), live)
  ok(p.ok && p.changes.length === 0, 'same text = no change')
  ok(!R.luPlan(args({ amenitiesRemove: ['Iron'] }), live).ok, 'remove not on listing refused')
  p = R.luPlan(args({ amenitiesAdd: ['Hot tub', 'gym'], amenitiesRemove: ['washer'] }), live)
  ok(p.ok && p.amenities.join() === 'Gym,TV,Hot tub' && p.changes[0].after === 'add: Hot tub' && p.changes[0].before === 'remove: Washer', 'amenity add/remove, case-insensitive, no dupes')
  p = R.luPlan(args({ amenitiesAdd: ['gym'] }), live)
  ok(p.ok && p.amenities === null && !p.changes.length, 'amenity already there')
  p = R.luPlan(args({ accommodates: 2 }), live)
  ok(p.ok && p.accommodates === 2 && p.changes[0].before === '4', 'accommodates diff')
  ok(R.luPlan(args({ accommodates: 4 }), live).changes.length === 0, 'same guests no change')
  p = R.luPlan(args({ set: { title: 'Alpha Bay, 8th-floor pool' }, amenitiesAdd: ['Hot tub'], accommodates: 2 }), live)
  ok(R.luMismatch(p, { ...live, title: 'Alpha Bay, 8th-floor pool', amenities: ['tv', 'washer', 'gym', 'hot tub'], accommodates: 2 }).length === 0, 'read-back matches')
  ok(R.luMismatch(p, live).join() === 'title,amenities,accommodates', 'read-back lists what was not taken')
  const sn = R.luSnippet('x'.repeat(200) + 'rooftop pool' + 'y'.repeat(200), 'x'.repeat(200) + '8th-floor pool' + 'y'.repeat(200))
  ok(sn.before.startsWith('…') && sn.before.endsWith('…') && sn.before.includes('rooftop') && sn.after.includes('8th-floor') && sn.before.length < 200, 'snippet keeps context only')
  ok(R.luSnippet('abc', 'abc').before === 'abc', 'snippet same text')
  const pub = { summary: 'A', houseRules: 'No parties', space: 'B', interactionWithGuests: null }
  const full = R.luFullPub(pub, { summary: 'A2' })
  ok(full.summary === 'A2' && full.houseRules === 'No parties' && full.space === 'B' && !('interactionWithGuests' in full), 'full pub keeps every live key')
  ok(R.luUntouchedChanged(pub, { summary: 'A2', houseRules: 'No parties', space: 'B' }, ['summary']).length === 0, 'untouched same')
  ok(R.luUntouchedChanged(pub, { summary: 'A2', space: 'B' }, ['summary']).join() === 'untouched houseRules', 'wiped house rules flagged') }

// guesty_listing_update unit (2026-12-13, Eve/Lola: the address showed the wrong apartment number)
{ const id = 'a'.repeat(24)
  const addr = { apt: '2403', street: '100 Fake Street', city: 'Miami', state: 'Florida', zipcode: '33100', country: 'United States of America', full: '100 Fake Street 2403, Miami, Florida 33100, United States of America', lat: 25.1, lng: -80.1 }
  const c = R.cleanArgs('guesty_listing_update', { listingId: id, unit: '4102' })
  ok(c.ok && c.args.unit === '4102', 'unit accepted alone')
  ok(R.cleanArgs('guesty_listing_update', { listingId: id, unit: '' }).ok, 'empty unit = remove it')
  const rm = R.luUnitAddress(addr, '')
  ok(rm.ok && rm.address.apt === '' && rm.address.full === '100 Fake Street, Miami, Florida 33100, United States of America', 'unit removed, building kept')
  ok(R.luUnitAddress({ ...addr, apt: '', full: '100 Fake Street, Miami, Florida 33100, United States of America' }, '').address === null, 'already removed: no change')
  for (const bad of ['41 02', '4102<', 'x'.repeat(11), '-12']) ok(!R.cleanArgs('guesty_listing_update', { listingId: id, unit: bad }).ok, 'unit refused: ' + JSON.stringify(bad))
  ok(!R.cleanArgs('guesty_listing_update', { listingId: id, unit: '4102', address: { street: 'x' } }).ok, 'address object still refused')
  const u = R.luUnitAddress(addr, '4102')
  ok(u.ok && u.address.apt === '4102' && u.address.full === '100 Fake Street 4102, Miami, Florida 33100, United States of America', 'apt and full changed')
  ok(u.ok && u.address.lat === 25.1 && u.address.zipcode === '33100' && u.address.street === '100 Fake Street', 'other keys kept')
  const same = R.luUnitAddress({ ...addr, apt: '4102', full: '100 Fake Street 4102, Miami, Florida 33100, United States of America' }, '4102')
  ok(same.ok && same.address === null, 'already right: no change')
  const none = R.luUnitAddress({ ...addr, apt: '', full: '100 Fake Street, Miami, Florida 33100, United States of America' }, '4102')
  ok(none.ok && none.address.full === '100 Fake Street 4102, Miami, Florida 33100, United States of America', 'adds a missing unit')
  // short street + "#303" marker (Salato 303, 12-14)
  const sh = { apt: 'Unit 303', street: '9 Test Avenue', city: 'Testville', state: 'Florida', zipcode: '33000', country: 'United States', full: '9 Test Ave #303, Testville, FL 33000, USA', lat: 26.1, lng: -80.1 }
  const r1 = R.luUnitAddress(sh, '')
  ok(r1.ok && r1.address.apt === '' && r1.address.full === '9 Test Ave, Testville, FL 33000, USA' && r1.address.lat === 26.1, 'remove: "#303" stripped, rest kept')
  const r2 = R.luUnitAddress({ ...sh, full: '9 Test Ave Unit 303, Testville, FL 33000, USA' }, '')
  ok(r2.ok && r2.address.full === '9 Test Ave, Testville, FL 33000, USA', 'remove: "Unit 303" stripped')
  const r3 = R.luUnitAddress({ ...sh, full: '9 Test Ave, Testville, FL 33000, USA' }, '')
  ok(r3.ok && r3.address.apt === '' && r3.address.full === '9 Test Ave, Testville, FL 33000, USA', 'remove: full already clean, only apt cleared')
  ok(!R.luUnitAddress({ ...sh, full: '9 Test Ave #303, Testville, FL 33000, USA' }, '404').ok, 'a new unit on a short street is still refused')
  ok(!R.luUnitAddress({ ...sh, apt: '', full: '9 Test Ave 12 Main, Testville, FL 33000, USA' }, '').ok, 'odd line with no marker is refused')
  ok(!R.luUnitAddress({ ...sh, street: '905 Test Avenue', full: '9 Test Ave #303, Testville, FL 33000, USA' }, '').ok, 'a house number is never a prefix match')
  ok(!R.luUnitAddress({ ...addr, full: 'Somewhere else, Miami' }, '4102').ok, 'odd full refused')
  ok(!R.luUnitAddress(null, '4102').ok, 'no address refused')
  { const cap = { street: '100 Fake Street', apt: 'Fake 102', city: 'Miami', full: '100 Fake Street Fake 115, Miami, Florida 33100, United States of America' }
    const r = R.luUnitAddress(cap, '')
    ok(r.ok && r.address.apt === '' && r.address.full === '100 Fake Street, Miami, Florida 33100, United States of America' && r.address.city === 'Miami', 'copied unit removed when apt and full disagree')
    ok(!R.luUnitAddress(cap, '102').ok, 'setting a unit when apt and full disagree is still refused')
    ok(!R.luUnitAddress({ ...cap, full: '100 Fake Street North Side Of The Big Old Building 115, Miami' }, '').ok, 'long piece refused')
    ok(!R.luUnitAddress({ ...cap, full: '100 Fake Street Annex, Miami' }, '').ok, 'piece with no number refused')
    ok(!R.luUnitAddress({ ...cap, city: 'North Miami', zipcode: '33160', full: '100 Fake Street North Miami 33160, USA' }, '').ok, 'city/zip piece refused') }
  const live = { title: 'T', sections: {}, amenities: [], accommodates: 2, address: addr }
  const p = R.luPlan({ listingId: id, set: {}, replace: [], amenitiesAdd: [], amenitiesRemove: [], unit: '4102' }, live)
  ok(p.ok && p.changes.length === 1 && p.changes[0].field === 'unit' && p.address.apt === '4102', 'plan has the unit change')
  ok(R.luMismatch(p, { ...live, address: p.address }).length === 0, 'read back matches')
  ok(R.luMismatch(p, live).join() === 'unit', 'not taken flagged')
  ok(R.luMismatch(p, { ...live, address: { ...p.address, zipcode: '33101' } }).join() === 'untouched address.zipcode', 'other address key changed flagged')
  // Vic 12-14: Guesty rewrites full into its short form; a unit change still reads as taken
  const st = { street: '100 Northeast Fake Street', apt: 'Bldg 115', full: '100 Northeast Fake Street Bldg 115, Miami, Florida 33100, United States' }
  ok(R.luUnitTaken({ ...st, apt: '', full: '100 Northeast Fake Street, Miami, Florida 33100, United States' }, { ...st, apt: '', full: '100 NE Fake St, Miami, FL 33100, USA' }, st.full), 'removal taken despite Guesty short form')
  ok(!R.luUnitTaken({ ...st, apt: '', full: 'x' }, { ...st, street: '200 Other Road', apt: '', full: '200 Other Rd, Miami, FL 33100, USA' }, st.full), 'street key changed: not taken')
  ok(!R.luUnitTaken({ ...st, apt: '', full: 'x' }, { ...st, apt: '', full: '100 NE Fake St Bldg 115, Miami, FL 33100, USA' }, st.full), 'old unit still in full: not taken')
  ok(!R.luUnitTaken({ ...st, apt: '', full: 'x' }, { ...st, apt: 'Bldg 115', full: '100 NE Fake St, Miami, FL 33100, USA' }, st.full), 'apt not cleared: not taken')
  ok(R.luUnitTaken({ ...st, apt: '', full: 'x' }, { ...st, apt: '', full: '100 NE Fake St, Miami, FL 33115, USA' }, '100 Northeast Fake Street 115, Miami, FL 33100'), 'old unit digits inside a zip do not count')
  ok(R.luUnitTaken({ ...st, apt: '4102', full: 'x' }, { ...st, apt: '4102', full: '100 NE Fake St 4102, Miami, FL 33100, USA' }, st.full), 'new unit taken in short form')
  ok(!R.luUnitTaken({ ...st, apt: '4102', full: 'x' }, { ...st, apt: '4102', full: '100 NE Fake St 2403, Miami, FL 33100, USA' }, st.full), 'wrong unit in full: not taken') }

// guesty_listing_photos_reorder (fake listing)
{ const L = 'aaaaaaaaaaaaaaaaaaaaaaaa'
  const c = (o) => R.cleanArgs('guesty_listing_photos_reorder', { listingId: L, ...o })
  ok(c({ moves: [{ caption: 'pool', toIndex: 3 }] }).ok, 'reorder ok')
  ok(c({ moves: [{ pictureId: 'pic00007', toIndex: '2' }] }).args.moves[0].toIndex === 2, 'toIndex string')
  ok(!c({ moves: [] }).ok, 'no moves')
  ok(!c({ moves: [{ caption: 'pool', toIndex: 1 }], remove: 'x' }).ok, 'remove must be ids')
  ok(!c({ moves: Array.from({ length: 11 }, (_, i) => ({ caption: 'x' + i, toIndex: i + 1 })) }).ok, 'too many moves')
  ok(!c({ moves: [{ caption: 'pool', pictureId: 'pic00007', toIndex: 1 }] }).ok, 'both id and caption')
  ok(!c({ moves: [{ toIndex: 1 }] }).ok, 'neither id nor caption')
  ok(!c({ moves: [{ caption: 'pool', toIndex: 0 }] }).ok, 'toIndex 0')
  ok(!c({ moves: [{ caption: 'a', toIndex: 2 }, { caption: 'b', toIndex: 2 }] }).ok, 'same place twice')
  ok(!c({ moves: [{ caption: 'pool', toIndex: 1 }], pictures: [] }).ok, 'pictures refused')
  ok(!c({ moves: [{ caption: 'pool', toIndex: 1 }], delete: ['x'] }).ok, 'delete refused')
  ok(!c({ moves: [{ caption: 'pool', toIndex: 1 }], upload: 'x' }).ok, 'upload refused')
  ok(!R.cleanArgs('guesty_listing_photos_reorder', { listingId: 'x', moves: [{ caption: 'p', toIndex: 1 }] }).ok, 'bad listing id')
  const pics = ['Living room', 'Bedroom', 'Kitchen', 'Bathroom', 'Balcony view', 'Gym', 'Pool deck at Alpha Tower', 'Lobby'].map((caption, i) => ({ id: 'pic0000' + (i + 1), caption }))
  let p = R.prPlan([{ caption: 'POOL deck', toIndex: 3 }], pics)
  ok(p.ok && p.order.join() === 'pic00001,pic00002,pic00007,pic00003,pic00004,pic00005,pic00006,pic00008', 'pool to #3, rest shift')
  ok(p.ok && p.changed && p.before[2].caption === 'Kitchen' && p.after[2].caption === 'Pool deck at Alpha Tower', 'before/after rows')
  p = R.prPlan([{ pictureId: 'pic00007', toIndex: 1 }, { caption: 'lobby', toIndex: 8 }], pics)
  ok(p.ok && p.order[0] === 'pic00007' && p.order[7] === 'pic00008' && p.order.length === 8, 'cover move + last stays')
  p = R.prPlan([{ caption: 'Living', toIndex: 1 }], pics)
  ok(p.ok && !p.changed, 'already there = no change')
  ok(!R.prPlan([{ caption: 'room', toIndex: 1 }], pics).ok, 'caption hits 2 refused')
  ok(!R.prPlan([{ caption: 'spa', toIndex: 1 }], pics).ok, 'caption hits 0 refused')
  ok(!R.prPlan([{ pictureId: 'nope0001', toIndex: 1 }], pics).ok, 'unknown id refused')
  ok(!R.prPlan([{ caption: 'gym', toIndex: 9 }], pics).ok, 'past the end refused')
  ok(!R.prPlan([{ caption: 'gym', toIndex: 1 }, { pictureId: 'pic00006', toIndex: 2 }], pics).ok, 'same photo twice refused')
  ok(!R.prPlan([{ caption: 'gym', toIndex: 1 }], []).ok, 'no photos')
  ok(!R.prPlan([{ caption: 'gym', toIndex: 1 }], [{ id: 'a', caption: 'gym' }, { id: 'a', caption: 'x' }]).ok, 'duplicate ids refused')
  p = R.prPlan([{ caption: 'pool', toIndex: 2 }], pics)
  ok(R.prMismatch(p.order, [...p.order]) === null, 'read-back matches')
  ok(/count changed/.test(R.prMismatch(p.order, p.order.slice(1))), 'read-back count')
  ok(/not the same set/.test(R.prMismatch(p.order, [...p.order.slice(1), 'other'])), 'read-back set')
  ok(/from #2/.test(R.prMismatch(p.order, pics.map(x => x.id))), 'read-back order')
  // captions (12-18)
  const cc = (o) => R.cleanArgs('guesty_listing_photos_reorder', { listingId: L, ...o })
  ok(cc({ captions: [{ pictureId: 'pic00002', caption: 'Bedroom with two full beds' }] }).ok, 'captions only ok')
  ok(!cc({}).ok, 'nothing to do refused')
  ok(!cc({ captions: [{ caption: 'x' }] }).ok, 'caption needs a picture id')
  ok(!cc({ captions: [{ pictureId: 'pic00002', caption: 'Door code 4821' }] }).ok, 'digits refused')
  ok(!cc({ captions: [{ pictureId: 'pic00002', caption: '<b>x</b>' }] }).ok, 'tags refused')
  ok(!cc({ captions: [{ pictureId: 'pic00002', caption: 'a' }, { pictureId: 'pic00002', caption: 'b' }] }).ok, 'same photo twice refused')
  ok(!cc({ captions: [{ pictureId: 'pic00002', caption: 'x'.repeat(251) }] }).ok, 'too long refused')
  let k = R.prCaptionPlan([{ pictureId: 'pic00002', caption: 'Bedroom with two full beds' }, { pictureId: 'pic00003', caption: 'Kitchen' }], pics)
  ok(k.ok && k.changes.length === 1 && k.changes[0].n === 2 && k.changes[0].before === 'Bedroom', 'caption plan drops equal ones')
  ok(!R.prCaptionPlan([{ pictureId: 'nope0001', caption: 'x' }], pics).ok, 'caption on unknown photo refused')
  p = R.prPlan([], pics); ok(p.ok && !p.changed && p.order.length === 8, 'no moves = same order')
  ok(!R.prPlan([], [{ id: 'a', caption: 'x' }, { id: 'a', caption: 'y' }]).ok, 'captions-only still refuses duplicate ids') }

// training_sync (Tess, 2026-12-14). Fake agents and lines only.
{ const good = { playbooks: [{ agent: 'bree', name: 'Bree', job: 'Team briefs', thread_id: 'cmsg_01TLkxVSaMyT8E9pjAAXLsWq3a2EF1', body_md: '# Bree\n- count before send' }],
    results: [{ week: '2026-12-14', agent: 'bree', q_no: 1, question: 'What do you check before a send?', grade: 'pass', note: 'named the count check' }],
    misses: [{ key: 'bree-2026-12-13-1', agent: 'bree', at: '2026-12-13', what: 'posted counts before checking', instead: 'count, then post', source: 'jon' }],
    rules: [{ key: 'r-2026-12-13-opener', at: '2026-12-13', rule: 'Slack posts open with the assistant label', test_no: 4, source_text: 'say it is from my AI assistant' }],
    log: [{ day: '2026-12-14', line: 'fade 3, caps 0, proposals 2', numbers: { fade: 3, caps: 0 } }],
    report: { week: '2026-12-14', summary: '22 of 26 agents passed.', body_md: 'details' } }
  const c = R.cleanArgs('training_sync', good)
  ok(c.ok && c.args.playbooks.length === 1 && c.args.results[0].grade === 'pass' && c.args.misses[0].resolved_at === null && c.args.rules[0].active === true && c.args.report.week === '2026-12-14', 'training_sync clean: ' + (c.error || ''))
  const bad = (patch, m) => ok(!R.cleanArgs('training_sync', { ...good, ...patch }).ok, m)
  bad({ misses: [{ ...good.misses[0], what: 'gave the door code 4821 to a guest' }] }, 'door code refused')
  bad({ results: [{ ...good.results[0], note: 'quoted $150 cleaning' }] }, 'money refused')
  bad({ rules: [{ ...good.rules[0], rule: 'call 305-555-0100 first' }] }, 'phone refused')
  bad({ playbooks: [{ ...good.playbooks[0], body_md: 'mail ops@example.com' }] }, 'email refused')
  bad({ playbooks: [{ ...good.playbooks[0], body_md: 'see https://x.test/?token=abc' }] }, 'link refused')
  bad({ results: [{ ...good.results[0], grade: 'great' }] }, 'bad grade')
  bad({ playbooks: [{ ...good.playbooks[0], agent: 'Bree Smith' }] }, 'agent key shape')
  bad({ report: { ...good.report, summary: 'word '.repeat(81) } }, 'summary over 80 words')
  bad({ log: [{ day: '2026-12-14', line: 'x', numbers: { 'a b': 1 } }] }, 'numbers names plain')
  ok(!R.cleanArgs('training_sync', {}).ok, 'nothing to sync')
  ok(R.cleanArgs('training_sync', { rules: [{ ...good.rules[0], rule: 'unit 1406 gets 3 towels' }] }).ok, 'a unit number is fine')
}
// standing approval: only for STANDING_OPS, and still checked
{ const isA = (w) => w === 'boss@example.com'
  const st = { training_sync: { by: 'boss@example.com', ref: 'cmsg_01TLkxVSaMyT8E9pjAAXLsWq' }, guesty_listing_update: { by: 'boss@example.com', ref: 'cmsg_01TLkxVSaMyT8E9pjAAXLsWq' } }
  ok(R.mayRun({ id: 1, op: 'training_sync', args: {}, dry: false }, 0, isA, st).run === true, 'standing yes runs training_sync')
  ok(R.mayRun({ id: 2, op: 'guesty_listing_update', args: {}, dry: false }, 0, isA, st).run === false, 'standing never covers a guesty op')
  ok(R.mayRun({ id: 3, op: 'training_sync', args: {}, dry: false }, 0, isA, {}).run === false, 'no standing = blocked')
  ok(R.mayRun({ id: 4, op: 'training_sync', args: {}, dry: false }, 0, isA, { training_sync: { by: 'someone@example.com', ref: 'cmsg_01TLkxVSaMyT8E9pjAAXLsWq' } }).run === false, 'standing by a non-approver is blocked')
  ok(R.mayRun({ id: 5, op: 'training_sync', args: {}, dry: false }, 0, isA, { training_sync: { by: 'boss@example.com', ref: 'nope' } }).run === false, 'standing needs a cmsg ref')
  const m1 = R.mayRun({ id: 6, op: 'training_sync', args: {}, dry: false }, 0, isA, st)
  ok(m1.run && m1.standing && m1.standing.by === 'boss@example.com', 'standing run says so (audit trail)')
  const m2 = R.mayRun({ id: 7, op: 'training_sync', args: {}, dry: false, approved_by: 'boss@example.com', approval_ref: 'cmsg_01TLkxVSaMyT8E9pjAAXLsWq' }, 0, isA, st)
  ok(m2.run && !m2.standing, 'a per-row yes is not marked standing')
}
// standing scope + private terms (Vic 2026-12-14). Fake names only.
{ const base = { playbooks: [], results: [], misses: [], rules: [], log: [], report: null }
  const rule = { key: 'r-new', at: '2026-12-14', rule: 'x', test_no: null, source_text: '', active: true }
  ok(R.tsStandingRefusal({ ...base, results: [{}], rules: [rule] }, []) === null, 'standing: results + new rule ok')
  ok(/playbook/.test(R.tsStandingRefusal({ ...base, playbooks: [{ agent: 'bree' }] }, []) || ''), 'standing: playbook needs a per-row yes')
  ok(/already exists/.test(R.tsStandingRefusal({ ...base, rules: [rule] }, ['r-new']) || ''), 'standing: editing an existing rule refused')
  ok(/off/.test(R.tsStandingRefusal({ ...base, rules: [{ ...rule, active: false }] }, []) || ''), 'standing: rule off refused')
  const terms = R.tsPrivateTerms(['Zed Quillon'], ['earn-out'])
  ok(terms.includes('zed quillon') && terms.includes('quillon') && terms.includes('zed'), 'terms from names')
  ok(R.tsPrivateRefusal(['Quillon leaves soon'], terms) !== null, 'private: last name refused')
  ok(R.tsPrivateRefusal(['fine', 'the earn out tracker'], terms) !== null, 'private: earn out (space) refused')
  ok(R.tsPrivateRefusal(['the EARNOUT tab'], terms) !== null, 'private: earnout refused')
  ok(!/quillon|earn/i.test(R.tsPrivateRefusal(['Quillon'], terms) || ''), 'private: message never repeats the term')
  ok(R.tsPrivateRefusal(['zedd and quillons are fine', 'learn outside'], terms) === null, 'private: whole words only')
  ok(R.tsPrivateRefusal(['anything'], []) === null, 'private: empty list passes')
}

// guesty_block_nights (2026-12-14): block only, refused over any booked night
{ const id = 'b'.repeat(24)
  ok(R.cleanArgs('guesty_block_nights', { listingId: id, from: '2026-12-14', to: '2027-01-12', note: 'Held for a mold check' }).ok, 'block clean')
  ok(!R.cleanArgs('guesty_block_nights', { listingId: id, from: '2026-12-14', to: '2027-01-12', note: '' }).ok, 'note required')
  ok(!R.cleanArgs('guesty_block_nights', { listingId: id, from: '2026-12-14', to: '2027-01-12', note: 'door code 4821' }).ok, 'note lint')
  ok(R.bnDateRefusal('2026-12-14', '2027-01-12', '2026-12-14') === null, 'dates ok')
  ok(/past/.test(R.bnDateRefusal('2026-12-13', '2027-01-12', '2026-12-14') || ''), 'past refused')
  ok(/before/.test(R.bnDateRefusal('2026-12-20', '2026-12-19', '2026-12-14') || ''), 'to before from')
  ok(/nights/.test(R.bnDateRefusal('2026-12-14', '2027-06-01', '2026-12-14') || ''), 'too long')
  ok(R.nightsBetween('2026-12-14', '2026-12-16') === 3, 'nights inclusive')
  const free = [{ date: '2026-12-14', blocks: {} }, { date: '2026-12-15', blocks: { m: true } }, { date: '2026-12-16', blocks: {} }]
  ok(R.bnCalendarRefusal(free, '2026-12-14', '2026-12-16') === null, 'free nights pass (existing block ok)')
  ok(/answered for 2 of 3/.test(R.bnCalendarRefusal(free.slice(0, 2), '2026-12-14', '2026-12-16') || ''), 'missing night refused')
  ok(/booked/.test(R.bnCalendarRefusal([...free.slice(0, 2), { date: '2026-12-16', reservationId: 'x' }], '2026-12-14', '2026-12-16') || ''), 'reservation id refused')
  ok(/booked/.test(R.bnCalendarRefusal([...free.slice(0, 2), { date: '2026-12-16', blocks: { r: true } }], '2026-12-14', '2026-12-16') || ''), 'r block refused')
  ok(R.bnHolds('confirmed') && !R.bnHolds('inquiry') && !R.bnHolds('canceled'), 'holding statuses')
}

// team approval for blocks (Jon 12-14). Fake emails only.
{ const isA = (w) => w === 'boss@example.com'
  const team = { guesty_block_nights: ['Lead@Example.com'] }
  const row = (o) => ({ id: 9, op: 'guesty_block_nights', args: {}, dry: false, ...o })
  ok(R.mayRun(row({ approved_by: 'lead@example.com', approval_ref: 'slack:C083X66C17W:1797251306.222989' }), 0, isA, {}, team).run === true, 'team member + slack ref runs a block')
  ok(R.mayRun(row({ approved_by: 'boss@example.com', approval_ref: 'cmsg_01TLkxVSaMyT8E9pjAAXLsWq' }), 0, isA, {}, team).run === true, 'Jon override still works')
  ok(R.mayRun(row({ approved_by: 'boss@example.com', approval_ref: 'slack:C083X66C17W:1797251306.222989' }), 0, isA, {}, team).run === false, 'Jon needs a cmsg ref, not slack')
  ok(R.mayRun(row({ approved_by: 'other@example.com', approval_ref: 'slack:C083X66C17W:1797251306.222989' }), 0, isA, {}, team).run === false, 'non-team refused')
  ok(R.mayRun(row({ approved_by: 'lead@example.com', approval_ref: 'nope' }), 0, isA, {}, team).run === false, 'team needs a ref')
  ok(R.mayRun({ id: 10, op: 'guesty_listing_update', args: {}, dry: false, approved_by: 'lead@example.com', approval_ref: 'slack:C083X66C17W:1797251306.222989' }, 0, isA, {}, { guesty_listing_update: ['lead@example.com'] }).run === false, 'team list never covers other ops')
}

// team yes is proved (Vic 12-14). Fake ids.
{ const now = Date.parse('2026-12-14T13:00:00Z'), ts = String(now / 1000 - 3600) + '.000100'
  const ent = R.teamEntryFor({ guesty_block_nights: [{ email: 'Lead@Example.com', slack: 'U0TEST1' }, 'two@example.com'] }, 'guesty_block_nights', 'lead@example.com')
  ok(ent && ent.slack === 'U0TEST1', 'entry with slack id')
  ok(R.teamYesRefusal(ent, { user: 'U0TEST1', ts, text: 'yes block it' }, null, now) === null, 'yes by the right person passes')
  ok(/not written/.test(R.teamYesRefusal(ent, { user: 'U0OTHER', ts, text: 'yes' }, null, now) || ''), 'wrong author refused')
  ok(/could not be read/.test(R.teamYesRefusal(ent, null, null, now) || ''), 'unreadable refused')
  ok(/hours old/.test(R.teamYesRefusal(ent, { user: 'U0TEST1', ts: String(now / 1000 - 72 * 3600) + '.000100', text: 'yes' }, null, now) || ''), 'old yes refused')
  const e2 = R.teamEntryFor({ guesty_block_nights: ['two@example.com'] }, 'guesty_block_nights', 'two@example.com')
  ok(R.teamYesRefusal(e2, { user: 'U0X', ts, text: 'ok' }, 'two@example.com', now) === null && R.teamYesRefusal(e2, { user: 'U0X', ts, text: 'ok' }, 'x@example.com', now) !== null, 'email-only entry checks the profile email')
}

// bz_task_close (2026-12-14): stale duplicates finished, never deleted
{
  const it = { taskId: 135203268, laterTaskId: 135519274, laterDone: '2026-02-26' }
  const c = R.cleanArgs('bz_task_close', { tasks: [it] })
  ok(c.ok && c.args.tasks.length === 1 && c.args.tasks[0].laterTaskId === 135519274, 'close clean')
  ok(R.cleanArgs('bz_task_close', { tasks: [{ breezeway_task_id: '135203268', later_task_id: '135519274', later_done: '2026-02-26' }] }).ok, 'csv column names accepted')
  ok(!R.cleanArgs('bz_task_close', { tasks: [] }).ok, 'empty list')
  ok(!R.cleanArgs('bz_task_close', { tasks: Array.from({ length: 11 }, (_, i) => ({ taskId: i + 1, laterTaskId: 999, laterDone: '2026-01-01' })) }).ok, 'over 10 refused')
  ok(!R.cleanArgs('bz_task_close', { tasks: [it, it] }).ok, 'duplicate task refused')
  ok(!R.cleanArgs('bz_task_close', { tasks: [{ ...it, laterTaskId: it.taskId }] }).ok, 'own later task refused')
  ok(!R.cleanArgs('bz_task_close', { tasks: [{ ...it, laterDone: 'Feb 26' }] }).ok, 'bad date refused')
  ok(!R.cleanArgs('bz_task_close', { tasks: [{ ...it, taskId: 'abc' }] }).ok, 'bad id refused')
  ok(R.bzCloseNote(it) === 'Duplicate: done in task 135519274 on 2026-02-26. Closed by Lighthouse.', 'note text')
  const me = { status: 'created', homeId: 5, dept: 'maintenance', name: 'Preventative Pest Control', createdAt: '2026-01-10T10:00:00Z', finishedAt: null, minutes: 0, costLines: 0, ratePaid: 0 }
  const later = { status: 'completed', homeId: 5, dept: 'maintenance', name: 'Pest Control Protocol', createdAt: '2026-02-20T10:00:00Z', finishedAt: '2026-02-26T19:30:00Z', minutes: 45, costLines: 1, ratePaid: 0 }
  const D = (a, b) => R.bzCloseDecision(it, a, b)
  ok(D(me, later).close === true, 'real duplicate closes')
  ok(D({ ...me, status: 'in_progress' }, { ...later, status: 'approved' }).close === true, 'in progress + approved closes')
  ok(D({ ...me, status: 'completed' }, later).close === false, 'already done skipped')
  ok(D(me, { ...later, status: 'created' }).close === false, 'later not done skipped')
  ok(D(null, later).close === false && D(me, null).close === false, 'missing skipped')
  ok(D(me, { ...later, homeId: 6 }).why === 'different home', 'different home skipped')
  ok(D(me, { ...later, dept: 'housekeeping' }).why === 'different department', 'different department skipped')
  ok(D({ ...me, createdAt: '2026-03-01T00:00:00Z' }, later).close === false, 'later created first skipped')
  ok(D(me, { ...later, finishedAt: '2026-03-05T12:00:00Z' }).close === false, 'finish date mismatch skipped')
  ok(D(me, { ...later, finishedAt: '2026-02-27T03:00:00Z' }).close === true, 'finish within a day ok (UTC evening)')
  ok(D({ ...me, minutes: 30 }, later).close === false && D({ ...me, costLines: 2 }, later).close === false && D({ ...me, ratePaid: 20 }, later).close === false, 'time/cost/rate skipped')
  ok(R.bzHasCloseNote([{ body: ' Duplicate: done in task 1 on 2026-01-01. Closed by Lighthouse.' }]) && !R.bzHasCloseNote([{ body: 'fixed it' }]), 'prior note found')
}

// onboard_record_create (Jon 2026-12-14): one record for units already in Guesty
{
  const U = (unit, listingId, x = {}) => ({ unit, listingId, bedrooms: 0, bathrooms: 1, guests: 2, ...x })
  const base = { ownerName: 'Pat Example', ownerEmail: 'Pat@Example.com', ownerPhone: '+1 555 010 0000', property: 'Testview', llc: 'Example LLC', address: '1 Test St, Miami, FL 33133', fee: 13, liveDate: '2026-11-06', paperworkOnly: true, stepsDone: ['details', 'supplies', 'photos', 'listing', 'guesty', 'call', 'live'], units: [U('101', 'a'.repeat(24)), U('102', 'b'.repeat(24), { bedrooms: 1, guests: 4 })], draftInvite: true }
  const ok1 = R.cleanArgs('onboard_record_create', base)
  ok(ok1.ok && ok1.args.ownerEmail === 'pat@example.com' && ok1.args.units.length === 2 && ok1.args.units[1].guests === 4 && ok1.args.paperworkOnly && ok1.args.draftInvite, 'oc: clean args pass')
  ok(R.OPS.includes('onboard_record_create'), 'oc: op is known')
  ok(!R.cleanArgs('onboard_record_create', { ...base, ownerEmail: 'nope' }).ok, 'oc: bad email refused')
  ok(!R.cleanArgs('onboard_record_create', { ...base, fee: 60 }).ok, 'oc: fee over 50 refused')
  ok(!R.cleanArgs('onboard_record_create', { ...base, fee: undefined }).ok, 'oc: fee missing refused')
  ok(!R.cleanArgs('onboard_record_create', { ...base, liveDate: '11/06/2026' }).ok, 'oc: bad date refused')
  ok(!R.cleanArgs('onboard_record_create', { ...base, stepsDone: ['live', 'party'] }).ok, 'oc: unknown step refused')
  ok(!R.cleanArgs('onboard_record_create', { ...base, units: [U('101', 'xyz')] }).ok, 'oc: bad listing id refused')
  ok(!R.cleanArgs('onboard_record_create', { ...base, units: [U('101', 'a'.repeat(24)), U('102', 'a'.repeat(24))] }).ok, 'oc: same listing twice refused')
  ok(!R.cleanArgs('onboard_record_create', { ...base, units: [U('101', 'a'.repeat(24)), U('101', 'b'.repeat(24))] }).ok, 'oc: same unit label twice refused')
  ok(!R.cleanArgs('onboard_record_create', { ...base, units: [] }).ok, 'oc: no units refused')
  ok(!R.cleanArgs('onboard_record_create', { ...base, units: Array.from({ length: 31 }, (_, i) => U(String(i), i.toString(16).padStart(24, '0'))) }).ok, 'oc: 31 units refused')
  ok(!R.cleanArgs('onboard_record_create', { ...base, ownerPhone: 'call me' }).ok, 'oc: phone with letters refused')
  ok((() => { const r = R.cleanArgs('onboard_record_create', { ...base, paperworkOnly: 'yes', draftInvite: 1 }); return r.ok && !r.args.paperworkOnly && !r.args.draftInvite })(), 'oc: draft and paperwork default off')
  ok((() => { const r = R.cleanArgs('onboard_record_create', { ...base, ownerName: '<b>Pat</b>' }); return r.ok && !/[<>]/.test(r.args.ownerName) })(), 'oc: angle brackets stripped from text')
  const st = R.ocSteps(base.stepsDone, '2026-12-14')
  ok(st.map(x => x.key).join(',') === 'details,supplies,paperwork,photos,listing,guesty,call,live', 'oc: steps in order')
  ok(st.filter(x => x.status !== 'done').map(x => x.key + ':' + x.status).join(',') === 'paperwork:doing', 'oc: paperwork is the one under way')
  ok(st.filter(x => x.status === 'done').every(x => x.date === '2026-12-14'), 'oc: done steps dated')
  ok(!R.mayRun({ id: 1, op: 'onboard_record_create', args: base, dry: false }, 0).run, 'oc: a live row still needs Jon')
}

// bz_task_delete (Jon 12-15): same list and guard as close; never on a standing yes (fake ids)
{
  const it = { taskId: 9000001, laterTaskId: 9000002, laterDone: '2026-02-26' }
  const c = R.cleanArgs('bz_task_delete', { tasks: [it] })
  ok(c.ok && c.args.op === 'bz_task_delete' && c.args.tasks[0].laterTaskId === 9000002, 'delete clean')
  ok(!R.cleanArgs('bz_task_delete', { tasks: Array.from({ length: 11 }, (_, i) => ({ taskId: i + 1, laterTaskId: 999, laterDone: '2026-01-01' })) }).ok, 'delete: over 10 refused')
  ok(!R.cleanArgs('bz_task_delete', { tasks: [{ ...it, laterTaskId: it.taskId }] }).ok, 'delete: own later task refused')
  ok(!R.STANDING_OPS.includes('bz_task_delete'), 'delete never standing')
}

{ // bz_task_comment (Jon 12-18, Salato pre-walk)
  const c = (o) => R.cleanArgs('bz_task_comment', { authorId: 7, ...o })
  ok(c({ taskId: 181772874, body: 'Make duplicate keys for 303 and 603 / Hacer copias de llaves' }).ok, 'plain comment ok')
  ok(c({ taskId: 1, body: 'Sheet https://docs.google.com/spreadsheets/d/abc' }).ok, 'google link ok')
  ok(!c({ taskId: 1, body: 'see https://evil.example.com/x' }).ok, 'other host refused')
  ok(!c({ taskId: 1, body: 'http://docs.google.com/x' }).ok, 'http refused')
  ok(!c({ taskId: 1, body: 'door code 4821#' }).ok, 'code refused')
  ok(!c({ taskId: 1, body: 'call 305-555-1212' }).ok, 'phone refused')
  ok(!c({ taskId: 1, body: '<b>x</b>' }).ok, 'html refused')
  ok(!c({ taskId: 1, body: '' }).ok, 'empty refused')
  ok(!c({ taskId: 'abc', body: 'x' }).ok, 'bad id refused')
  ok(!c({ taskId: 1, body: 'Keys', walkCodes: ['b2ae57da742844'] }).ok, 'walk codes refused (owner code in URL)')
  ok(!c({ taskId: 1, body: 'https://lighthouse-stay.vercel.app/join/abc/walk?k=1' }).ok, 'lighthouse links refused')
  ok(!R.STANDING_OPS.includes('bz_task_comment'), 'comment never standing')
  ok(!R.cleanArgs('bz_task_comment', { taskId: 1, body: 'Keys' }).ok, 'author required')
}

{ // guesty_rooms_set (Jon 12-18, Amrit 1101; fake ids)
  const id = 'a'.repeat(24)
  const c = R.cleanArgs('guesty_rooms_set', { listingId: id, bedrooms: [{ KING_BED: 1 }, { DOUBLE_BED: 2, SINGLE_BED: 1 }], accommodates: 7 })
  ok(c.ok && c.args.bedrooms.length === 2 && c.args.accommodates === 7, 'rooms clean')
  ok(!R.cleanArgs('guesty_rooms_set', { listingId: id, bedrooms: [{ FUTON: 1 }] }).ok, 'unknown bed type refused')
  ok(!R.cleanArgs('guesty_rooms_set', { listingId: id, bedrooms: [{}] }).ok, 'empty room refused')
  ok(!R.cleanArgs('guesty_rooms_set', { listingId: 'x', bedrooms: [{ KING_BED: 1 }] }).ok, 'bad id refused')
  ok(!R.STANDING_OPS.includes('guesty_rooms_set'), 'rooms never standing')
  const sp = [
    { _id: 's14', type: 'BEDROOM', roomNumber: 14, beds: { KING_BED: 1 } },
    { _id: 's15', type: 'BEDROOM', roomNumber: 15, beds: { QUEEN_BED: 1 } },
    { _id: 's16', type: 'BEDROOM', roomNumber: 16, beds: {} },
    { _id: 's0', type: 'SHARED_SPACE', roomNumber: 0, beds: { SOFA_BED: 1 } },
    { _id: 'b1', type: 'FULL_BATHROOM', roomNumber: 30 },
  ]
  const p = R.grPlan(sp, [{ KING_BED: 1 }, { DOUBLE_BED: 2, SINGLE_BED: 1 }])
  ok(p.length === 2 && p[0].kind === 'edit' && p[0].spaceId === 's15' && p[0].beds.QUEEN_BED === 0 && p[0].beds.DOUBLE_BED === 2, 'room 2 edited, queen zeroed')
  ok(p[1].kind === 'remove' && p[1].spaceId === 's16' && p[1].hasBeds === false, 'extra empty bedroom removed; shared space and bath kept')
  const pr = R.grPlan(sp, [{ KING_BED: 1 }])
  ok(pr.some(x => x.kind === 'remove' && x.spaceId === 's15' && x.hasBeds), 'remove of a bedroom with beds is flagged')
  ok(c.args.allowRemove === false && R.cleanArgs('guesty_rooms_set', { listingId: id, bedrooms: [{ KING_BED: 1 }], allowRemove: true }).args.allowRemove === true, 'allowRemove defaults false')
  const p3 = R.grPlan(sp.slice(0, 1), [{ KING_BED: 1 }, { QUEEN_BED: 1 }, { SINGLE_BED: 2 }])
  ok(p3.length === 2 && p3.every(x => x.kind === 'add') && p3[1].name === 'Bedroom 3', 'missing bedrooms added')
  const cb = R.cleanArgs('guesty_rooms_set', { listingId: id, bedrooms: [{ KING_BED: 1 }], bathrooms: 3.5 })
  ok(cb.ok && cb.args.baths.full === 3 && cb.args.baths.half === 1, 'bathrooms 3.5 = 3 full + 1 half')
  ok(!R.cleanArgs('guesty_rooms_set', { listingId: id, bedrooms: [{ KING_BED: 1 }], bathrooms: 2.3 }).ok, 'bathrooms in halves only')
  const bp = R.grBathPlan([{ _id: 'f1', type: 'FULL_BATHROOM', roomNumber: 1 }, { _id: 'h1', type: 'HALF_BATHROOM', roomNumber: 2 }, { _id: 'h2', type: 'HALF_BATHROOM', roomNumber: 3 }], { full: 3, half: 1 })
  ok(bp.filter(x => x.kind === 'addBath').length === 2 && bp.some(x => x.kind === 'remove' && x.spaceId === 'h2'), 'bath plan adds 2 full, removes extra half')
  ok(R.grBathPlan([], null).length === 0, 'no bathrooms asked, none touched')
  ok(R.grMatches([{ _id: 'x', type: 'BEDROOM', roomNumber: 1, beds: { KING_BED: 1, QUEEN_BED: 0 } }], [{ KING_BED: 1 }]), 'zero counts ignored in match')
}

{ // spDetailsRefusal (Tess 12-21)
  const D = R.spDetailsRefusal
  ok(D('Jon\'s AI assistant (Ivy, Inventory): call 305-555-1212', false), 'phone refused')
  ok(D('reach (305) 555 1212 today', true), 'phone with parens refused')
  ok(D('mail ann@example.com', false), 'email refused')
  ok(D('Service: $0 (was $134.81)', true), 'money refused under standing')
  ok(!D('Service: $0 (was $134.81)', false), 'money ok on Jon yes')
  ok(D('about 250 dollars', true), 'words money refused under standing')
  ok(!D('Pompano 906 · 3 ready by 2026-12-21 4:00 PM; task 181772874; <@U0A0MS29MNG>', true), 'units dates ids mentions ok')
  ok(!D('Expedia reservation EXP-1234567890-1FICQ, PT 101', true), 'OTA confirmation id is not a phone')
  ok(D('guest +1 305.555.1212', false), 'dotted phone refused')
}

{ // photo_import_push (Jon 12-23; fake ids and links)
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaa'
  const c = R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: 'https://listings.swift-pix.com/listings/x/download-center?signature=y' })
  ok(c.ok && c.args.max === 100, 'photo push args ok, max defaults to 100')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: 'https://evil.example.com/swift-pix.com/x' }).ok, 'other host refused')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: 'http://listings.swift-pix.com/x' }).ok, 'http refused')
  ok(!R.cleanArgs('photo_import_push', { listingId: 'x', deliveryUrl: 'https://aryeo.com/x' }).ok, 'bad id refused')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: 'https://aryeo.com/x', max: 0 }).ok, 'max 0 refused')
  ok(!R.STANDING_OPS.includes('photo_import_push'), 'photo push never standing')
}

{ // photo_import_push mirror / enhance on a sibling's Guesty photos (Jon 12-28; fake ids)
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaa'
  const g1 = 'https://assets.guesty.com/f/U01FAKEFAKEFAKEFAKEFAKE0001/v1', g2 = 'https://assets.guesty.com/f/U01FAKEFAKEFAKEFAKEFAKE0002/v1'
  const c = R.cleanArgs('photo_import_push', { listingId: id, photos: [{ url: g1, caption: 'Living area', mirror: true, enhance: true }, { url: g2, caption: 'Pool' }] })
  ok(c.ok && c.args.photos[0].mirror === true && c.args.photos[0].enhance === true && c.args.photos[1].mirror === undefined, 'sibling photos: no delivery needed, mirror/enhance kept per photo')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, photos: [{ url: g1, caption: '', mirror: 'yes' }] }).ok, 'mirror must be boolean')
  const u1 = '11111111-2222-7333-8444-555555555555'
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: 'https://aryeo.com/x', photos: [{ url: `https://cdn.aryeo.com/listings/s/${u1}.jpeg`, caption: '', mirror: true }] }).ok, 'mirror refused on a delivery photo')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, photos: [{ url: `https://cdn.aryeo.com/listings/s/${u1}.jpeg`, caption: '' }] }).ok, 'delivery photos still need deliveryUrl')
}

{ // photo_import_push replace (Ray 12-23; fake ids, slugs and uuids)
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaa'
  const d = 'https://listings.swift-pix.com/listings/x/download-center?signature=y'
  const u1 = '11111111-2222-7333-8444-555555555555', u2 = '11111111-2222-7333-8444-666666666666'
  ok(R.aryeoOriginal(`https://cdn.aryeo.com/listings/1-fake-st-9-miami-fl-1/large-${u1}.jpeg`) === `https://cdn.aryeo.com/listings/1-fake-st-9-miami-fl-1/${u1}.jpeg`, 'large- prefix stripped to the original')
  ok(R.aryeoOriginal(`https://cdn.aryeo.com/listings/s/${u1}.jpg`) === `https://cdn.aryeo.com/listings/s/${u1}.jpg`, 'original kept')
  ok(R.aryeoOriginal(`https://evil.com/listings/s/${u1}.jpeg`) === null, 'other host refused')
  ok(R.aryeoOriginal(`https://cdn.aryeo.com/listings/s/${u1}.jpeg?x=1`) === null, 'query refused')
  ok(R.aryeoOriginal(`http://cdn.aryeo.com/listings/s/${u1}.jpeg`) === null, 'http refused')
  ok(R.aryeoOriginal(`https://cdn.aryeo.com/listings/s/logo.png`) === null, 'non-uuid / png refused')
  const ph = [{ url: `https://cdn.aryeo.com/listings/s/large-${u1}.jpeg`, caption: 'Living room' }, { url: `https://cdn.aryeo.com/listings/s/${u2}.jpeg`, caption: '' }]
  const c = R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, replace: true, photos: ph })
  ok(c.ok && c.args.replace && c.args.photos.length === 2 && !c.args.photos[0].url.includes('large-') && c.args.photos[0].caption === 'Living room', 'replace args ok, order + captions kept')
  const fill = R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, photos: ph })
  ok(fill.ok && !fill.args.replace && fill.args.photos.length === 2, 'photos without replace = fill an empty listing from originals')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, photos: Array.from({ length: 101 }, (_, i) => ({ url: `https://cdn.aryeo.com/listings/s/11111111-2222-7333-8444-${String(i).padStart(12, '0')}.jpeg` })) }).ok, 'over 100 refused')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, replace: true }).ok, 'replace without photos refused')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, replace: true, photos: [ph[0], { url: `https://cdn.aryeo.com/listings/s/${u1}.jpeg` }] }).ok, 'repeat refused (large- and original are the same photo)')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, replace: true, photos: [{ url: ph[1].url, caption: 'x'.repeat(201) }] }).ok, 'long caption refused')
  const plain = R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d })
  ok(plain.ok && plain.args.replace === false && plain.args.photos.length === 0, 'plain push unchanged')
  const ours = n => Array.from({ length: n }, (_, i) => ({ original: `https://p.supabase.co/storage/v1/object/public/unit-photos/${id}/1-${i}.jpg` }))
  ok(R.onlyOurPhotos(ours(3), id), 'all ours -> may replace')
  ok(!R.onlyOurPhotos([...ours(2), { original: 'https://assets.guesty.com/x.jpg' }], id), 'one foreign photo -> no')
  ok(!R.onlyOurPhotos(ours(2), 'bbbbbbbbbbbbbbbbbbbbbbbb'), 'another listing\'s folder -> no')
  ok(!R.onlyOurPhotos([], id), 'empty -> no')
}

{ // replace expectSet (Vic 12-23)
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaa', d = 'https://listings.swift-pix.com/listings/x/download-center?signature=y'
  const ph = [{ url: 'https://cdn.aryeo.com/listings/s/11111111-2222-7333-8444-555555555555.jpeg', caption: 'x' }]
  const a = await R.pictureSetKey([{ _id: 'p1' }, { _id: 'p2' }]), b = await R.pictureSetKey([{ _id: 'p2' }, { _id: 'p1' }]), c = await R.pictureSetKey([{ _id: 'p1' }, { _id: 'p3' }])
  ok(/^[0-9a-f]{16}$/.test(a) && a === b && a !== c, 'set key: 16 hex, order-free, changes with the set')
  const ok1 = R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, replace: true, photos: ph, expectSet: a })
  ok(ok1.ok && ok1.args.expectSet === a, 'expectSet kept')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, replace: true, photos: ph, expectSet: 'xyz' }).ok, 'bad expectSet refused')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, expectSet: a }).ok, 'expectSet without replace refused')
}

// Listing changes only on a yes given in this project (Jon 12-23); other live ops keep any cmsg_ ref.
{
  const here = R.PROJECT_REF_PREFIX + 'Abc123'
  for (const op of R.LISTING_OPS) {
    const out = R.mayRun({ id: 20, op, args: {}, dry: false, approved_by: 'boss@example.com', approval_ref: 'cmsg_01LHEXzzOtherChat99', status: 'queued' }, 0, sup)
    ok(out.run === false && out.status === 'blocked' && /Agents project only/.test(out.reason), 'outside ref blocked: ' + op)
    ok(R.mayRun({ id: 21, op, args: {}, dry: false, approved_by: 'boss@example.com', approval_ref: here, status: 'queued' }, 0, sup).run, 'project ref runs: ' + op)
    ok(R.mayRun({ id: 22, op, args: {}, dry: true, status: 'queued' }, 0, sup).run, 'dry needs no ref: ' + op)
  }
  ok(R.mayRun({ id: 23, op: 'review_reply', args: {}, dry: false, approved_by: 'boss@example.com', approval_ref: 'cmsg_01LHEXzzOtherChat99', status: 'queued' }, 0, sup).run, 'non-listing op unaffected')
  const pics = [{ caption: 'Living room' }, { caption: 'Kitchen ' }, { caption: 'Pool' }]
  ok(R.sameAsImport(pics, ['Living room', 'Kitchen', 'Pool']), 'same captions in order = our import')
  ok(!R.sameAsImport(pics, ['Kitchen', 'Living room', 'Pool']), 'reordered set is not ours')
  ok(!R.sameAsImport(pics, ['Living room', 'Kitchen']), 'count differs')
  ok(!R.sameAsImport([{ caption: '' }, { caption: '' }], ['', '']), 'blank captions prove nothing')
  ok(!R.sameAsImport([], []), 'empty set')
  ok(!R.sameAsImport(pics, ['Living room', 'Kitchen', 'Balcony']), 'one caption changed')
}

// Borrowed building photos (Jon 12-23): only Guesty asset URLs, exact shape.
{
  const g = 'https://assets.guesty.com/f/A1SU01MAFPVMSQCG9GPBDR549S6TX4/v1'
  ok(R.guestyAsset(g) === g, 'guesty asset ok')
  ok(!R.guestyAsset(g + '?x=1') && !R.guestyAsset('http://assets.guesty.com/f/A1SU01MAFPVMSQCG9GPBDR549S6TX4/v1') && !R.guestyAsset('https://evil.com/f/A1SU01MAFPVMSQCG9GPBDR549S6TX4/v1') && !R.guestyAsset('https://assets.guesty.com/f/../x/v1'), 'other shapes refused')
  const a = R.cleanArgs('photo_import_push', { listingId: '6b2af41a2a506300cb08af89', deliveryUrl: 'https://listings.swift-pix.com/sites/fake/download', replace: true, photos: [{ url: 'https://cdn.aryeo.com/listings/fake-slug/01a28f46-990c-7e7e-81b1-6f4eb3f642ca.jpeg', caption: 'Living room' }, { url: g, caption: 'Building pool' }] })
  ok(a.ok && a.args.photos[1].url === g, 'mixed list accepted')
  ok(!R.cleanArgs('photo_import_push', { listingId: '6b2af41a2a506300cb08af89', deliveryUrl: 'https://listings.swift-pix.com/sites/fake/download', replace: true, photos: [{ url: g, caption: 'a' }, { url: g, caption: 'b' }] }).ok, 'repeat refused')
}

{ // photo_import_push replaceAny (Jon 12-24, Bunkhouse; fake ids)
  const id = 'abcdef0123456789abcdef01', d = 'https://listings.swift-pix.com/listings/x/download-center'
  const ph = [{ url: 'https://cdn.aryeo.com/listings/fake-slug/01a2a078-e5a2-738d-8212-3dbaa05d35f7.jpeg', caption: 'Living room' }]
  const c = R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, replace: true, replaceAny: true, photos: ph })
  ok(c.ok && c.args.replaceAny === true && c.args.replace === true, 'replaceAny with replace accepted')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, replaceAny: true, photos: ph }).ok, 'replaceAny without replace refused')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, replace: true, replaceAny: 'yes', photos: ph }).ok, 'replaceAny must be boolean')
  const n = R.cleanArgs('photo_import_push', { listingId: id, deliveryUrl: d, replace: true, photos: ph })
  ok(n.ok && n.args.replaceAny === undefined, 'no replaceAny by default')
}

// photo remove + minNights (Jon 12-27; fake listing)
{ const L = 'bbbbbbbbbbbbbbbbbbbbbbbb'
  const c = (o) => R.cleanArgs('guesty_listing_photos_reorder', { listingId: L, ...o })
  ok(c({ remove: ['pic00001'] }).ok, 'remove alone ok')
  ok(c({ remove: ['pic00001'], expectCount: 20 }).args.expectCount === 20, 'expectCount kept')
  ok(!c({ remove: ['x'] }).ok, 'bad remove id')
  ok(!c({ remove: ['pic00001', 'pic00001'] }).ok, 'removed twice')
  ok(!c({ remove: Array.from({ length: 26 }, (_, i) => 'pic' + String(i).padStart(5, '0')) }).ok, 'too many removes')
  ok(!c({ remove: 'pic00001' }).ok, 'remove must be a list')
  ok(!c({ remove: ['pic00001'], captions: [{ pictureId: 'pic00001', caption: 'x' }] }).ok, 'remove + caption same photo')
  ok(!c({ remove: ['pic00001'], moves: [{ pictureId: 'pic00001', toIndex: 1 }] }).ok, 'remove + move same photo')
  ok(!c({ remove: ['pic00001'], expectCount: 0 }).ok, 'expectCount 0')
  const pics = Array.from({ length: 20 }, (_, i) => ({ id: 'pic' + String(i + 1).padStart(5, '0'), caption: 'Photo ' + (i + 1) }))
  let r = R.prRemovePlan(['pic00003', 'pic00007'], pics, undefined, true)
  ok(r.ok && r.left.length === 18 && r.removed.map(x => x.n).join() === '3,7', 'dry remove without expectCount')
  ok(!R.prRemovePlan(['pic00003'], pics, undefined, false).ok, 'live remove needs expectCount')
  ok(!R.prRemovePlan(['pic00003'], pics, 21, false).ok, 'count changed since dry run')
  ok(R.prRemovePlan(['pic00003'], pics, 20, false).ok, 'live remove with matching count')
  ok(!R.prRemovePlan(['pic99999'], pics, 20, false).ok, 'id not on listing')
  ok(!R.prRemovePlan(pics.slice(0, 6).map(p => p.id), pics, 20, false).ok, 'would leave under 15')
  ok(R.prRemovePlan(pics.slice(0, 5).map(p => p.id), pics, 20, false).ok, 'leaves exactly 15')
  r = R.prRemovePlan([], pics, undefined, false)
  ok(r.ok && r.left.length === 20, 'no remove passes through')
  r = R.prRemovePlan(['pic00001'], pics, 20, false)
  const pl = R.prPlan([{ pictureId: 'pic00005', toIndex: 1 }], r.left)
  ok(pl.ok && pl.order.length === 19 && pl.order[0] === 'pic00005' && !pl.order.includes('pic00001'), 'moves apply to the photos left')
  ok(R.prMismatch(pl.order, pl.order) === null, 'read-back of kept set')
  const lu = (o) => R.cleanArgs('guesty_listing_update', { listingId: L, ...o })
  ok(lu({ minNights: 7 }).ok && lu({ minNights: '7' }).args.minNights === 7, 'minNights alone ok')
  ok(!lu({ minNights: 0 }).ok && !lu({ minNights: 91 }).ok && !lu({ minNights: 2.5 }).ok, 'minNights range')
  const args = { listingId: L, set: {}, replace: [], amenitiesAdd: [], amenitiesRemove: [], minNights: 7 }
  const live = { title: 'T', sections: {}, amenities: [], accommodates: 4, terms: { minNights: 1, maxNights: 365 } }
  let p = R.luPlan(args, live)
  ok(p.ok && p.terms.minNights === 7 && p.terms.maxNights === 365 && p.changes[0].field === 'minNights', 'terms kept whole, minNights changed')
  ok(R.luMismatch(p, { ...live, terms: { minNights: 7, maxNights: 365 } }).length === 0, 'minNights read back')
  ok(R.luMismatch(p, live).includes('minNights'), 'minNights not taken')
  ok(R.luMismatch(p, { ...live, terms: { minNights: 7 } }).includes('untouched maxNights'), 'maxNights wiped is caught')
  ok(!R.luPlan(args, { ...live, terms: null }).ok, 'unreadable terms refuse')
  ok(!R.luPlan({ ...args, minNights: 30 }, { ...live, terms: { minNights: 1, maxNights: 14 } }).ok, 'min above max refused')
  p = R.luPlan(args, { ...live, terms: { minNights: 7, maxNights: 365 } })
  ok(p.ok && p.terms === null && !p.changes.length, 'already 7 is no change')
  p = R.luPlan({ ...args, minNights: undefined }, live)
  ok(!p.ok || p.terms === null, 'no minNights, no terms write')
}

// owner_invite (fake record)
{ const c = (o) => R.cleanArgs('owner_invite', o)
  const code = 'abcdef01234567'
  ok(c({ code, expectEmail: 'Pat@Example.test' }).ok && c({ code, expectEmail: 'pat@example.test' }).args.owner === 'p', 'invite ok, owner defaults to p')
  ok(c({ code, expectEmail: 'PAT@example.test' }).args.expectEmail === 'pat@example.test', 'expectEmail lowercased')
  ok(c({ code, owner: 'co12ab', expectEmail: 'pat@example.test' }).ok, 'co-owner id')
  ok(!c({ code, expectEmail: '' }).ok, 'expectEmail required')
  ok(!c({ code: 'xyz', expectEmail: 'pat@example.test' }).ok, 'bad code')
  ok(!c({ code, owner: 'A B', expectEmail: 'pat@example.test' }).ok, 'bad owner id')
  ok(!R.STANDING_OPS.includes('owner_invite'), 'never standing')
}

// staff_invite (fake address)
{ const c = (o) => R.cleanArgs('staff_invite', o)
  ok(c({ email: 'Pat.Crew@Example.test', accessRole: 'maintenance' }).ok, 'maintenance ok')
  ok(c({ email: 'Pat.Crew@Example.test', accessRole: 'maintenance' }).args.email === 'pat.crew@example.test', 'email lowercased')
  ok(!c({ email: 'pat@example.test', accessRole: 'admin' }).ok, 'never admin')
  ok(!c({ email: 'pat@example.test', accessRole: 'manager' }).ok, 'no manager')
  ok(!c({ email: 'pat@example.test' }).ok, 'role required')
  ok(!c({ email: 'a@example.test, b@example.test', accessRole: 'ops' }).ok, 'one address only')
  ok(!c({ email: 'nope', accessRole: 'ops' }).ok, 'bad email')
  ok(!R.STANDING_OPS.includes('staff_invite'), 'never standing')
  ok(R.OPS.includes('staff_invite'), 'in OPS')
}

// photo_import_push Drive photos (Jon 12-29, W 1406)
{
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaa'
  ok(R.driveFile('https://drive.google.com/file/d/1m_GeTOygE0KHhHKVVr48lLFVUejyYGhf/view?usp=drivesdk') === 'https://drive.google.com/file/d/1m_GeTOygE0KHhHKVVr48lLFVUejyYGhf', 'share link canonical')
  ok(R.driveFile('https://drive.google.com/file/d/1m_GeTOygE0KHhHKVVr48lLFVUejyYGhf/view') === 'https://drive.google.com/file/d/1m_GeTOygE0KHhHKVVr48lLFVUejyYGhf', 'view link canonical')
  ok(R.driveFile('https://evil.example/file/d/1m_GeTOygE0KHhHKVVr48lLFVUejyYGhf') === null, 'other host refused')
  ok(R.driveFileId('https://drive.google.com/file/d/1m_GeTOygE0KHhHKVVr48lLFVUejyYGhf') === '1m_GeTOygE0KHhHKVVr48lLFVUejyYGhf', 'id')
  const c = R.cleanArgs('photo_import_push', { listingId: id, photos: [{ url: 'https://drive.google.com/file/d/1m_GeTOygE0KHhHKVVr48lLFVUejyYGhf', caption: 'Living room' }] })
  ok(c.ok && c.args.deliveryUrl === '' && c.args.photos[0].url.startsWith('https://drive.google.com/file/d/'), 'drive photos need no delivery')
  ok(!R.cleanArgs('photo_import_push', { listingId: id, photos: [{ url: 'https://drive.google.com/file/d/1m_GeTOygE0KHhHKVVr48lLFVUejyYGhf', caption: 'x', mirror: true }] }).ok, 'no mirror on a Drive photo')
}

// ── billing_adjust / billing_translate (Penny 12-31) ──
{
  const A = (o) => R.cleanArgs('billing_adjust', o)
  const a1 = A({ taskId: '12345678', billedHours: 1.1 })
  ok(a1.ok && a1.args.billedHours === 1.25 && a1.args.excluded === undefined, 'hours snap up to 15 min, only that key')
  ok(A({ taskId: 12345678, excluded: true }).ok, 'numeric task id ok, excluded')
  ok(A({ taskId: '1', billedHours: null }).ok && A({ taskId: '1', billedHours: null }).args.billedHours === null, 'null clears hours')
  ok(A({ taskId: '1', note: '' }).args.note === null, 'empty note clears')
  ok(!A({ taskId: '1' }).ok, 'nothing to change refused')
  ok(!A({ taskId: 'abc', excluded: true }).ok, 'bad task id')
  ok(!A({ taskId: '1', billedHours: 0 }).ok && !A({ taskId: '1', billedHours: 25 }).ok && !A({ taskId: '1', billedHours: '2' }).ok, 'hours range and type')
  ok(!A({ taskId: '1', excluded: 'yes' }).ok, 'excluded must be boolean')
  ok(!A({ taskId: '1', overrideAmount: 50 }).ok && !A({ taskId: '1', extra_items: [] }).ok && !A({ taskId: '1', reviewed: true, excluded: true }).ok, 'no amounts, items or review state')
  ok(!A({ taskId: '1', note: 'call 305-555-0100' }).ok && !A({ taskId: '1', note: 'pat@x.test' }).ok && !A({ taskId: '1', note: 'door code 4455' }).ok, 'note: no phone, email, code')
  ok(!A({ taskId: '1', note: 'a\nb' }).ok && !A({ taskId: '1', note: '<b>x</b>' }).ok && !A({ taskId: '1', note: 'x'.repeat(301) }).ok, 'note: one plain line, capped')
  ok(A({ taskId: '1', note: 'Jon audit: timer left running, set to 1h' }).ok, 'plain note ok')
  const T = (o) => R.cleanArgs('billing_translate', o)
  ok(T({ month: '2026-12' }).ok && T({ month: '2026-12' }).args.ids === null, 'translate month')
  ok(!T({ month: '2026-13' }).ok && !T({ month: '12-2026' }).ok, 'bad month')
  ok(T({ month: '2026-12', ids: ['111', 222] }).ok && !T({ month: '2026-12', ids: [] }).ok && !T({ month: '2026-12', ids: ['x'] }).ok, 'ids')
  ok(R.OPS.includes('billing_adjust') && R.OPS.includes('billing_translate'), 'in OPS')
  ok(!R.STANDING_OPS.includes('billing_adjust') && !R.STANDING_OPS.includes('billing_translate'), 'never on a standing yes')
  const live = R.mayRun({ id: 1, op: 'billing_adjust', args: {}, dry: false, approved_by: null, approval_ref: null }, 0, () => true, {})
  ok(!live.run, 'live needs an approval')
}

console.log(`agent ops rules: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
