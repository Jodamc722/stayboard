// node lib/__tests__/eve-question-context.test.mjs — every question Eve asks carries its context (Jon, 2026-12-09).
const C = await import('../eve/item-context.ts')
let pass = 0, fail = 0
const ok = (n, c, x = '') => { if (c) pass++; else { fail++; console.log('  FAIL  ' + n + (x ? '  ' + x : '')) } }

ok('bare question refused', !C.hasContext({ scope: 'portfolio', source: 'system', evidence: null }))
ok('the old Slack shape is refused without its room', !C.hasContext({ source: 'system' }))
ok('a Slack source counts', C.hasContext({ source: 'slack:#vr-miami-hk' }))
ok('a unit counts', C.hasContext({ evidence: { unit: '1204' } }))
ok('a building scope counts', C.hasContext({ scope: 'building:Eden' }))
ok('eve and review sources count', C.hasContext({ source: 'eve' }) && C.hasContext({ source: 'review' }))
ok('the channel playbook counts', C.hasContext({ scope: 'channel:airbnb', source: 'system', evidence: { ota: { channel: 'airbnb' } } }))
ok('calibration counts', C.hasContext({ scope: 'portfolio', source: 'system', evidence: { calibration: true, building: 'Capri' } }))

const q = { question: 'Is the pool at Eden closed on Mondays?', why: 'I tell guests it is open daily', scope: 'building:Eden', kind: 'gap', source: 'slack:#vr-broward-maintenance',
  evidence: { unit: '204', speaker: 'Karla', quote: 'pool guy says closed Mondays now', link: 'https://slack.com/archives/C1/p123' } }
const c = C.questionContext(q)
ok('about names unit and building', c.about === 'Unit 204 · Eden', c.about)
ok('from names the room and links it', c.from === 'Slack #vr-broward-maintenance' && c.fromLink === 'https://slack.com/archives/C1/p123')
ok('who and quote', c.who === 'Karla' && /closed Mondays/.test(c.quote))
ok('every button says what it does', c.buttons.length === 2 && c.buttons.every(b => b.does.length > 10))
ok('if nobody answers', /Nothing changes/.test(c.ifNothing))
ok('the default she assumes is shown', /^She assumes: open daily/.test(C.questionContext({ ...q, evidence: { what_i_will_assume: 'open daily' } }).ifNothing))
ok('a page question links to the page, not out', C.questionContext({ ...q, evidence: { link: '/channels' } }).fromLink === null)
ok('portfolio reads as All properties', C.questionContext({ question: 'x', scope: 'portfolio', source: 'review' }).about === 'All properties')
ok('review origin', C.questionOrigin({ source: 'review' }).label === 'Her weekly review')

const l = C.loopContext({ unit: '401', channelName: 'vr-miami', raisedBy: 'Ernesto', owner: 'Karla', quote: 'towels to 401 tonight', slackLink: 'https://slack.com/x', loopKind: 'commitment' })
ok('loop: about, from, who', l.about === 'Unit 401' && l.from === 'Slack #vr-miami' && l.who === 'Said by Ernesto, handled by Karla')
ok('loop: guest ask default', /keeps reminding the team/.test(C.loopContext({ loopKind: 'guest_ask' }).ifNothing))
ok('loop: small is not chased', /No reminders/.test(C.loopContext({ small: true }).ifNothing))

// Security, 2026-12-09: quotes scrubbed, first names only, vendor rooms quiet, https links only.
const sc = C.questionContext({ ...q, evidence: { ...q.evidence, guest: 'Maria Lopez', quote: 'call Maria at (305) 555-1234 or maria.l@gmail.com' } })
ok('phone scrubbed', !/555-1234/.test(sc.quote) && /\[phone\]/.test(sc.quote), sc.quote)
ok('email scrubbed', !/gmail/.test(sc.quote) && /\[email\]/.test(sc.quote))
ok('unit numbers survive the scrub', C.scrubQuote('towels to 1204 tonight') === 'towels to 1204 tonight')
ok('guest by first name only', /Guest Maria$/.test(sc.about) && !/Lopez/.test(sc.about), sc.about)
ok('vendor room: no quote', C.questionContext({ ...q, evidence: { ...q.evidence, vendor_room: true } }).quote === null)
ok('javascript: link refused', C.questionOrigin({ evidence: { link: 'javascript:alert(1)' } }).link === null)
ok('http link refused', C.questionOrigin({ evidence: { link: 'http://slack.com/x' } }).link === null)
ok('loop: link must be https', C.loopContext({ slackLink: 'javascript:x' }).fromLink === null)
ok('loop: vendor room quiet', C.loopContext({ quote: 'x', vendorRoom: true }).quote === null)
ok('loop: guest first name', C.loopContext({ guest: 'John Smith' }).about === 'Guest John')
ok('button wording', c.buttons[1].label === 'Skip' && C.loopContext({}).buttons[1].label === "Don't follow this")

console.log(`eve-question-context: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
