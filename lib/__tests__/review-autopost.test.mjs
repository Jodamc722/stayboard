// node lib/__tests__/review-autopost.test.mjs
// Auto-posting review replies (Jon via Hospitality, 2026-12-10): thresholds per channel, every sensitive topic
// holds, off means nothing posts, the hold and the daily cap.
const { autopostVerdict, cleanSettings, sensitiveTopics, SENSITIVE, startOfDayET, pushLog, MAX_WORDS, isForJon, hasDigitRun, usesSurname, retryable, unknownOutcome, blockedByEarlierPost, distanceClaim, replyWindowClosed } = await import('../review-autopost-rules.ts')
const { codeNearDigits, looksLikeDoorCode } = await import('../eve/redact.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

const NOW = Date.parse('2026-12-10T18:00:00Z')
const ON = cleanSettings({ on: true, minStars: 3, holdMinutes: 60, dailyCap: 15 })
const old = new Date(NOW - 61 * 60_000).toISOString()
const base = { rating: 5, channel: 'Airbnb', content: 'Lovely place, great location, would stay again.', privateText: null, draft: 'Thank you, Maria! We are glad the location worked so well for you. Come back soon.', draftAt: old, lint: [], style: [] }
const act = (over = {}, s = ON, today = 0) => autopostVerdict({ ...base, ...over }, s, NOW, today).act

// ── switch ──
eq('defaults are off', cleanSettings({}).on, false)
eq('on only when exactly true', cleanSettings({ on: 'true' }).on, false)
eq('off: a clean 5-star reply does not post', act({}, cleanSettings({})), 'wait')
eq('paused: does not post', act({}, cleanSettings({ on: true, paused: true })), 'wait')
eq('on: a clean 5-star reply posts', act(), 'post')
eq('minStars can never go below 3', cleanSettings({ minStars: 1 }).minStars, 3)

// ── thresholds per channel (all stored out of 5) ──
for (const ch of ['Airbnb', 'Vrbo', 'Booking.com']) {
  eq(`${ch} 5 posts`, act({ channel: ch, rating: 5 }), 'post')
  eq(`${ch} 3 posts`, act({ channel: ch, rating: 3 }), 'post')
  eq(`${ch} 2.5 held`, act({ channel: ch, rating: 2.5 }), 'hold')
  eq(`${ch} 2 held`, act({ channel: ch, rating: 2 }), 'hold')
  eq(`${ch} 1 held`, act({ channel: ch, rating: 1 }), 'hold')
}
eq('no rating held', act({ rating: null }), 'hold')
eq('low rating held even when off', act({ rating: 2 }, cleanSettings({})), 'hold')

// ── every sensitive topic holds ──
const samples = {
  'pests': ['There were bugs in the room', 'insects by the window', 'We found bed bugs on the sheets', 'saw a cockroach in the kitchen', 'there were ants everywhere', 'a mouse ran by'],
  'mold': ['There was mold in the shower', 'smelled of mildew'],
  'injury or safety': ['my son got hurt on the balcony', 'I slipped on the wet floor', 'we ended up at the hospital', 'the railing felt unsafe', 'gas leak in the unit', 'the fire alarm kept going off', "the door wouldn't lock", 'the door did not lock', 'we got locked out', 'the bathroom flooded', 'sewage smell in the shower', 'a gas smell in the kitchen'],
  'discrimination': ['the host was racist', 'we felt discriminated against'],
  'police': ['we had to call the police', 'neighbors called the cops'],
  'theft': ['our laptop was stolen', 'someone broke in'],
  'damage claim': ['they charged us for a damage deposit', 'we were accused of breaking the TV'],
  'dispute or legal': ['I will dispute this charge', 'talking to my lawyer', 'filing a chargeback', 'this is a scam'],
  'camera or privacy': ['there was a hidden camera', 'cameras pointed at the pool', 'no privacy at all'],
}
for (const [topic, list] of Object.entries(samples)) for (const t of list) {
  eq(`"${t}" -> ${topic}`, sensitiveTopics(t).includes(topic), true)
  eq(`"${t}" holds a 5-star post`, act({ content: 'Great stay. ' + t }), 'hold')
}
eq('every topic has a sample', Object.keys(samples).sort(), SENSITIVE.map(([k]) => k).sort())
eq('private feedback is read too', act({ privateText: 'there was mold under the sink' }), 'hold')
// no false alarms on ordinary praise
for (const t of ['We fell in love with the place', 'Great hospitality from the team', 'The fire pit was amazing', 'Close to restaurants and shops', 'Spotless and quiet']) eq(`"${t}" is not sensitive`, sensitiveTopics(t), [])

// ── reply checks ──
eq('a blocking lint flag holds', act({ lint: [{ key: 'money', label: 'mentions a refund', block: true }] }), 'hold')
eq('names the unit holds', act({ lint: [{ key: 'unit', label: 'names the unit', block: false }] }), 'hold')
eq('arguing holds', act({ lint: [{ key: 'argue', label: 'reads as arguing', block: false }] }), 'hold')
eq('sorry under a top score holds', act({ lint: [{ key: 'sorry', label: 'apologises under a top score', block: false }] }), 'hold')
eq('"long" alone does not hold', act({ lint: [{ key: 'long', label: '131 words', block: false }] }), 'post')

// ── codes and names (Security / Hospitality) ──
eq('a 4-digit code holds', act({ draft: 'Thanks Maria! Sorry the code 4821 gave you trouble.' }), 'hold')
eq('an 8-digit run holds', act({ draft: 'Thanks Maria, ref 12345678 is closed.' }), 'hold')
eq('3 digits alone is fine', act({ draft: 'Thanks Maria! Glad the 3 of you enjoyed it.' }), 'post')
eq('redact flag holds', act({ codeHit: true }), 'hold')
eq('redact sees a code near the word code', codeNearDigits('the door code is 4821') || looksLikeDoorCode('the door code is 4821'), true)
eq('redact quiet on plain praise', codeNearDigits(base.draft) || looksLikeDoorCode(base.draft), false)
eq('digit run helper', [hasDigitRun('pin 0042'), hasDigitRun('call 12'), hasDigitRun('123456789')], [true, false, false])
eq('surname in reply holds', act({ guestName: 'Maria Gonzalez', draft: 'Thank you, Maria Gonzalez! Come back soon.' }), 'hold')
eq('first name only posts', act({ guestName: 'Maria Gonzalez' }), 'post')
eq('one-word name never trips', usesSurname('Thanks Maria!', 'Maria'), null)
eq('short last name ignored', usesSurname('Thanks Li Wu!', 'Li Wu'), null)

// ── low ratings reach Jon even while off ──
eq('2 stars is for Jon', isForJon(2, ON), true)
eq('2.5 stars is for Jon', isForJon(2.5, ON), true)
eq('no rating is for Jon', isForJon(null, ON), true)
eq('3 stars is not', isForJon(3, ON), false)
eq('any style flag holds', act({ style: [{ key: 'stock', label: 'template wording', block: false }] }), 'hold')
eq('129 words posts', act({ draft: Array(MAX_WORDS - 1).fill('word').join(' ') }), 'post')
eq('130 words holds', act({ draft: Array(MAX_WORDS).fill('word').join(' ') }), 'hold')
eq('empty draft holds', act({ draft: '  ' }), 'hold')

// ── the hold and the cap ──
eq('59 minutes waits', act({ draftAt: new Date(NOW - 59 * 60_000).toISOString() }), 'wait')
eq('60 minutes posts', act({ draftAt: new Date(NOW - 60 * 60_000).toISOString() }), 'post')
eq('bad draft time waits', act({ draftAt: 'nope' }), 'wait')
eq('14 posted today: posts', act({}, ON, 14), 'post')
eq('15 posted today: waits', act({}, ON, 15), 'wait')
eq('cap 0: nothing posts', act({}, cleanSettings({ on: true, dailyCap: 0 })), 'wait')

// ── helpers ──
eq('midnight ET in winter', startOfDayET(NOW), '2026-12-10T05:00:00.000Z')
eq('midnight ET in summer', startOfDayET(Date.parse('2026-07-04T12:00:00Z')), '2026-07-04T04:00:00.000Z')
eq('just after midnight UTC is still the day before in ET', startOfDayET(Date.parse('2026-12-10T03:00:00Z')), '2026-12-09T05:00:00.000Z')
const big = pushLog(Array.from({ length: 60 }, (_, i) => ({ at: 'x', reviewId: 'o' + i, action: 'held' })), [{ at: 'a', reviewId: 'n1', action: 'posted' }, { at: 'b', reviewId: 'n2', action: 'posted' }])
eq('log keeps 50', big.length, 50)
eq('log newest first', big.slice(0, 3).map(e => e.reviewId), ['n2', 'n1', 'o0'])

// ── retry vs hold (Remi 12-11 429 case; Vic 12-11: a timeout or 5xx may already be live, never retry it) ──
eq('guesty 429 retries', retryable({ status: 502, error: 'Guesty 429: {"error":"Too many requests"}' }), true)
eq('token refresh retries', retryable({ status: 503, error: 'Guesty token is refreshing - try again in a moment.' }), true)
eq('guesty 503 does not retry', retryable({ status: 502, error: 'Guesty 503: down' }), false)
eq('timeout does not retry', retryable({ status: 504, error: 'Guesty did not answer in 20 seconds' }), false)
eq('guesty 400 does not retry', retryable({ status: 502, error: 'Guesty 400: bad reply' }), false)
eq('guesty 503 is unknown', unknownOutcome({ status: 502, error: 'Guesty 503: down' }), true)
eq('timeout is unknown', unknownOutcome({ status: 504, error: 'Guesty did not answer in 20 seconds' }), true)
eq('guesty 429 is not unknown', unknownOutcome({ status: 502, error: 'Guesty 429: slow down' }), false)
eq('guesty 403 is not unknown', unknownOutcome({ status: 502, error: 'Guesty 403: forbidden' }), false)
eq('no hold: not blocked', blockedByEarlierPost(null), false)
eq('rule hold: not blocked here', blockedByEarlierPost('review mentions pests'), false)
eq('unknown blocks', blockedByEarlierPost('post unknown: posting started 2026-12-11T22:00:00Z'), true)
eq('hard failure blocks', blockedByEarlierPost('post failed: Guesty 400: bad'), true)
eq('old 429 hold is released', blockedByEarlierPost('post failed: Guesty 429: {"error":"Too many requests"}'), false)
eq('old 5xx hold blocks', blockedByEarlierPost('post failed: Guesty 502: bad gateway'), true)

// Joy 12-21: distance claims hold unless the guest used the same phrase.
eq('walking distance holds', distanceClaim('A clean home with Lincoln Road within walking distance.', 'Great stay, very clean'), 'within walking distance')
eq('walking distance ok when guest said it', distanceClaim('Glad the shops within walking distance helped.', 'Everything within walking distance!'), null)
eq('steps from holds', distanceClaim('Steps from the beach, as you saw.', 'Loved it'), 'Steps from')
eq('minutes from holds', distanceClaim('Just minutes from the shops.', 'Loved it'), 'minutes from')
eq('walk to holds', distanceClaim('Hope you enjoyed the walk to the bay.', null), 'walk to')
eq('next door holds', distanceClaim('With the beach right next door, enjoy!', 'Loved it'), 'right next door')
eq('close by ok when guest said it', distanceClaim('Glad everything was close by.', 'Everything close by, great'), null)
eq('a block from holds', distanceClaim('A block from the park.', 'Nice'), 'A block from')
eq('plain reply passes', distanceClaim('Thank you for staying with us, Ana.', 'Nice place'), null)

// The channel closed the reply window (2026-12-28): only an explicit false closes it.
eq('window: false closes', replyWindowClosed(false), true)
eq('window: "false" closes', replyWindowClosed('false'), true)
eq('window: true open', replyWindowClosed(true), false)
eq('window: missing open', replyWindowClosed(undefined), false)
eq('window: null open', replyWindowClosed(null), false)

// Legal holds (12-31)
{
  const { cleanLegalHolds, onLegalHold, legalVerdict, LEGAL_HOLD } = await import('../review-autopost-rules.ts')
  const codes = cleanLegalHolds({ codes: [' HA-abcDEF12 ', 'HMTEST0001', 'HMTEST0001', 'bad code!', '', null, 'x'] })
  eq('legal: cleaned, deduped, junk dropped', JSON.stringify(codes), JSON.stringify(['HA-abcDEF12', 'HMTEST0001']))
  eq('legal: not an object = empty', cleanLegalHolds(null).length, 0)
  eq('legal: exact match holds', onLegalHold('HMTEST0001', codes), true)
  eq('legal: case matters', onLegalHold('ha-abcdef12', codes), false)
  eq('legal: no code = no hold', onLegalHold('', codes), false)
  eq('legal: other stay not held', onLegalHold('HMOTHER999', codes), false)
  eq('legal hold blocks the post', blockedByEarlierPost(LEGAL_HOLD + 'no automatic reply'), true)
  eq('legal verdict: on the list = held', legalVerdict('HMTEST0001', codes), 'held')
  eq('legal verdict: other stay = clear', legalVerdict('HMOTHER999', codes), 'clear')
  eq('legal verdict: holds set, stay unmatched = unknown (skipped)', legalVerdict(undefined, codes), 'unknown')
  eq('legal verdict: holds set, empty code = unknown', legalVerdict('  ', codes), 'unknown')
  eq('legal verdict: no holds = clear even unmatched', legalVerdict(undefined, []), 'clear')
  eq('legal: capped', cleanLegalHolds({ codes: Array.from({ length: 300 }, (_, i) => 'HMCODE' + String(i).padStart(4, '0')) }).length, 200)
}

console.log(`review-autopost: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
