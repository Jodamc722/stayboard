// node lib/__tests__/review-voice.test.mjs
// REVIEW REPLIES THAT DO NOT READ AS ONE TEMPLATE (Jon, 2026-12-08).
const R = await import('../review-voice-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))
const at = v => () => v

// who said they'd come back, and who said they wouldn't
ok('will stay again', R.saysWillReturn('Very nice stay, will stay again'))
ok('highly recommend', R.saysWillReturn('Highly recommend!'))
ok('booked it again', R.saysWillReturn('i booked it again right after the first trip'))
ok('next time', R.saysWillReturn('When we will visit the city next time your house will be our choice'))
ok('would not stay again is not a return', !R.saysWillReturn('We would not stay again') && R.saysWontReturn('We would not stay again'))
ok("won't be coming back", R.saysWontReturn("we won't be coming back"))
ok('never booking here', R.saysWontReturn('Never booking here again'))
ok('plain praise says neither', !R.saysWillReturn('Great stay') && !R.saysWontReturn('Great stay'))

// endings
ok('a guest who won\'t return is never invited back', /Do NOT invite/.test(R.closingLine({ band: 'top', review: 'nice but we would not stay again' }, at(0))))
ok('a low score is never invited back', /Do not invite/.test(R.closingLine({ band: 'low', review: 'bad' }, at(0))))
ok('a returning guest gets their own line answered', /answer that once/.test(R.closingLine({ band: 'top', review: 'will book again' }, at(0.9))))
ok('praise: an invitation a third of the time', /may end with a short, specific invitation/.test(R.closingLine({ band: 'top', review: 'lovely place' }, at(0.2))))
ok('praise: no invitation the rest of the time', /No invitation back/.test(R.closingLine({ band: 'top', review: 'lovely place' }, at(0.5))))

// shapes
eq('no text: the bare shape', R.pickShape({ band: 'top', review: '', hasName: true, hasFacts: true }, at(0.9)).key, 'bare')
for (const t of ['hi', 'Ok', 'good!', 'very good', 'Thank you', '👍', '...']) eq('nothing to answer is bare: ' + t, R.pickShape({ band: 'top', review: t, hasName: true, hasFacts: true }, at(0.5)).key, 'bare')
for (const t of ['Great place!', 'Loved it', 'Clean apartment']) ok('short real content is not bare: ' + t, R.pickShape({ band: 'top', review: t, hasName: true, hasFacts: true }, at(0.5)).key !== 'bare')
ok('a short review gets a one-liner', /^one-line/.test(R.pickShape({ band: 'top', review: 'Great place!', hasName: false, hasFacts: true }, at(0.1)).key))
ok('a complaint never gets a praise shape', ['empathy-first', 'topic-first', 'credit-first'].includes(R.pickShape({ band: 'low', review: 'The bed was worn out and the showers clogged. Never again.', hasName: true, hasFacts: true }, at(0.99)).key))
ok('a complaint that liked something can lead with it', R.pickShape({ band: 'mixed', review: 'Great location but the parking was a mess', hasName: true, hasFacts: false }, at(0.99)).key === 'credit-first')
const long = 'Great home base for our family of 2 adults and 2 small kids. They accommodated our requests. Would stay again.'
const keys = new Set(); for (let i = 0; i < 20; i++) keys.add(R.pickShape({ band: 'top', review: long, hasName: true, hasFacts: true }, at(i / 20)).key)
ok('a long happy review can be answered at least five different ways', keys.size >= 5)
ok('the host-fact shape only when there are facts', ![0, .2, .4, .6, .8, .99].some(x => R.pickShape({ band: 'top', review: long, hasName: true, hasFacts: false }, at(x)).key === 'host-fact'))

// what we have been leaning on: our own posted replies from the 2026-12-08 study
const posted = [
  "We're glad the home was clean and that our communication made things easy for you. Thank you for the kind words. We'd love to have you stay with us again. — Stay Hospitality",
  "Moses, we're glad the pool and spa were what you enjoyed most. Thank you for staying with us, and we'd love to have you back. — Stay Hospitality",
  "Thank you for staying with us. We're glad the home felt clean and that the beach was so close. We'd be glad to host you again. — Stay Hospitality",
  "We're glad you enjoyed the view and found the home so clean. We'd love to host you again. — Stay Hospitality",
  "We're happy you love staying with us. We'd be glad to host you again. — Stay Hospitality",
  "We're glad the room and the view suited your stay so well. Thank you for staying with us. We'd love to have you back. — Stay Hospitality",
  "Thank you for staying with us. We're glad we were a pleasure to work with, and we'd love to have you back. — Stay Hospitality",
  "We're so glad your stay was a great one. We'd be happy to host you again. — Stay Hospitality",
]
const hot = R.overusedPhrases(posted)
ok('finds "thank you for staying"', hot.some(p => p.includes('thank you for staying')))
ok('finds the invitation back', hot.some(p => /to host you again|love to have you|to have you back/.test(p)))
ok('the signature is never a habit', !hot.some(p => p.includes('hospitality')))
ok('pure grammar is never a habit', !hot.includes('and that the'))
eq('too few replies: no list', R.overusedPhrases(posted.slice(0, 3)), [])
eq('a fresh reply trips nothing', R.overusedIn('Two little ones and two pack n plays, that is a full apartment. Thanks, Priya.', hot), [])
ok('a worn reply trips at least two', R.overusedIn("Thank you for staying with us. We'd love to host you again.", hot).length >= 2)

// facts for a public reply
eq('no facts, no block', R.replyFactsBlock(null), '')
eq('empty facts, no block', R.replyFactsBlock({ amenities: [] }), '')
const fb = R.replyFactsBlock({ beach: '5-minute walk to the sand', parking: 'On-site garage (paid)', amenities: ['Rooftop pool', 'Gym'] })
ok('facts are offered with the one-at-most rule', fb.includes('AT MOST ONE') && fb.includes('Rooftop pool') && fb.includes('On-site garage'))

// only the facts the review is about (2026-12-08 live run)
const F = { beach: 'Across the street', parking: 'Paid garage on site', amenities: ['Rooftop pool'] }
eq('a review about the stay in general gets no facts', R.relevantFacts(F, 'Very nice stay, clean, will stay again'), null)
eq('a review about parking gets the parking line only', R.relevantFacts(F, 'Great view but parking was confusing'), { parking: 'Paid garage on site' })
eq('a review about the pool gets the amenities', R.relevantFacts(F, 'the pool and spa'), { amenities: ['Rooftop pool'] })
eq('no review text, no facts', R.relevantFacts(F, ''), null)

// one signature, always (2026-12-08)
eq('no signature: added', R.signReply("Thank you, Dana."), 'Thank you, Dana. — Stay Hospitality')
eq('on its own line: put on the same line', R.signReply("Thank you, Dana.\n\n— Stay Hospitality"), 'Thank you, Dana. — Stay Hospitality')
eq('a team signature: replaced', R.signReply("Thank you, Dana. - The Stay Hospitality Team"), 'Thank you, Dana. — Stay Hospitality')
eq('a regards line: replaced', R.signReply("Thank you, Dana.\n\nWarm regards,\nStay Hospitality"), 'Thank you, Dana. — Stay Hospitality')
eq('Boynton keeps its hosts', R.signReply("Thank you, Dana. — Vanessa & Taylor", 'Vanessa & Taylor'), 'Thank you, Dana. — Vanessa & Taylor')
eq('Boynton: a company signature becomes the hosts', R.signReply("Thank you, Dana. — Stay Hospitality", 'Vanessa & Taylor'), 'Thank you, Dana. — Vanessa & Taylor')
eq('never two signatures', R.signReply(R.signReply("Thanks.")), 'Thanks. — Stay Hospitality')
eq('nothing stays nothing', R.signReply(''), '')

// the guest's name for a public reply
eq('first name keeps its own capitals', R.replyFirstName('LaKrystal Howell'), 'LaKrystal')
eq('all caps is fixed', R.replyFirstName('PEDRO RIVERO'), 'Pedro')
eq('lower case is fixed', R.replyFirstName('moses'), 'Moses')
eq('a surname-first Booking name gives none', R.replyFirstName('van Wyk Jayden'), '')
eq('placeholders give none', [R.replyFirstName('Guest'), R.replyFirstName('Airbnb guest'), R.replyFirstName(''), R.replyFirstName('J')], ['', '', '', ''])

console.log(`review-voice: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
