// node lib/__tests__/fee-watch.test.mjs
// THE BOOKING AUDIT (Jon, 2026-12-02): which bookings came in with a low cleaning fee, no tax, a low
// rate, a large promotion or no Revenue Fee; the math; when the leadership room hears about it; what
// the Slack message and the morning email read.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const R = await import('../fee-watch-rules.ts')
const { cleanLearned, verdictLesson, channelMap, fixText, FIX_CLEAN, netRatio, usualNet, netFlag, pushedNet } = R
const { flagOf, taxFlag, rateFlag, promoFlag, usualRates, serviceOf, invoiceOf, study, decide, emailDue, nextState, cleanState, cleanEmail, watchMessage, briefHtml, briefSubject, channelOf, noFeeExpected, usd, BRIEF_TO } = R

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const today = '2026-12-02'
let n = 0
const bk = (over = {}) => ({ id: 'r' + (++n), code: 'EXP-' + n, listingId: 'L1', name: 'Elser 1712 - Studio', building: 'Elser', source: 'expedia', day: '2026-11-20', checkIn: '2026-11-22', nights: 2, charged: 18, listingFee: 140, ...over })

eq('channels', ['expedia', 'airbnb2', 'booking.com', 'vrbo', 'homeaway ca', 'be-api', 'Hotels.com'].map(channelOf), ['Expedia', 'Airbnb', 'Booking.com', 'Vrbo', 'Vrbo', 'Direct', 'Expedia'])
ok('owner stay expects no fee', noFeeExpected('owner-guest') && noFeeExpected('manual') && !noFeeExpected('airbnb2'))

// ── The cleaning fee ─────────────────────────────────────────────────────────────────────────────
const f = flagOf(bk())
eq('the $18 booking: short is listing fee minus charged', [f.kind, f.charged, f.expected, f.short, f.channel], ['fee', 18, 140, 122, 'Expedia'])
ok('the flag id carries the kind', f.id === 'fee:' + f.resId)
eq('cents are kept', flagOf(bk({ charged: 13.96 })).short, 126.04)
ok('Expedia at $130 on a $140 listing is not a flag ($10 short)', flagOf(bk({ charged: 130 })) === null)
ok('$110 on $136 is a flag ($26, 81%)', !!flagOf(bk({ charged: 110, listingFee: 136 })))
ok('$120 on $140 is not a flag (86%)', flagOf(bk({ charged: 120 })) === null)
ok('$40 on a $50 listing is not a flag ($10 short)', flagOf(bk({ charged: 40, listingFee: 50 })) === null)
eq('the Service line is split out of the invoice', serviceOf([{ title: 'Accommodation fare', amount: 208.92 }, { title: 'Host channel Fee', amount: -44.82 }, { title: 'Service', amount: 154.54 }, { title: 'Markup', amount: 62.68 }]), 154.54)
eq('no Service line', [serviceOf([{ title: 'Service', amount: 0 }, { title: 'Cleaning fee', amount: 130 }]), serviceOf(null)], [0, 0])
ok('a bundled fee at the normal amount is not a flag', flagOf(bk({ charged: 0, service: 172.18 })) === null)
eq('a bundled fee of $18 is the same error', (x => [x.charged, x.short, x.bundled])(flagOf(bk({ charged: 0, service: 18 }))), [18, 122, true])
ok('a bundled $112 on a $150 listing is a flag', flagOf(bk({ charged: 0, service: 112.15, listingFee: 150 }))?.short === 37.85)
ok('Expedia with neither line is a flag', flagOf(bk({ charged: 0 }))?.short === 140)
ok('Airbnb with no cleaning fee is a flag', flagOf(bk({ charged: 0, source: 'airbnb2' }))?.short === 140)
ok('owner stay is not a flag', flagOf(bk({ charged: 0, source: 'owner' })) === null)
ok('manual booking is not a flag', flagOf(bk({ charged: 0, source: 'manual' })) === null)
ok('exempt listing is not a flag', flagOf(bk({ exempt: true })) === null)
ok('listing with no fee is not a flag here', flagOf(bk({ listingFee: null })) === null)
ok('a higher fee is not a flag', flagOf(bk({ charged: 161 })) === null)

// ── Tax ──────────────────────────────────────────────────────────────────────────────────────────
eq('Booking.com with no tax is a flag', taxFlag(bk({ source: 'booking.com', tax: 0, fare: 640, charged: 140 }))?.detail, 'no tax on $780')
eq('tax at 4.5% is a flag', taxFlag(bk({ source: 'booking.com', tax: 35.1, fare: 640, charged: 140 }))?.detail, '$35 tax on $780 (4.5%)')
ok('the Service line is part of what is taxed', taxFlag(bk({ tax: 30, fare: 200, charged: 0, service: 150 })) === null && !!taxFlag(bk({ tax: 27, fare: 200, charged: 0, service: 150 })))
ok('Expedia at 11% is not a flag', taxFlag(bk({ tax: 38, fare: 200, charged: 130 })) === null)
ok('Airbnb with no tax is not (Airbnb remits it)', taxFlag(bk({ source: 'airbnb2', tax: 0, fare: 640 })) === null)
ok('tax at the usual share is not a flag', taxFlag(bk({ tax: 26.22, fare: 176 })) === null)
ok('tax not read is not a flag', taxFlag(bk({ fare: 176 })) === null)
ok('a stay over 182 nights is exempt', taxFlag(bk({ source: 'direct', tax: 0, fare: 20000, nights: 200 })) === null)
ok('an owner stay is not checked for tax', taxFlag(bk({ source: 'owner', tax: 0, fare: 100 })) === null)

// ── Rate ─────────────────────────────────────────────────────────────────────────────────────────
const hist = [140, 150, 146, 160, 120].map(r => bk({ fare: r * 2 }))
const usual = usualRates(hist)
eq('what the listing usually books at is its median nightly rate', usual.get('L1'), 146)
ok('four bookings are not enough to say', usualRates(hist.slice(0, 4)).size === 0)
ok('a monthly stay does not count toward the usual rate', usualRates(hist.slice(0, 4).concat([bk({ fare: 1400, nights: 28 })])).size === 0)
eq('$63 a night against $146 is a flag', rateFlag(bk({ fare: 126 }), usual)?.detail, '$63 a night · usually $146 (43%)')
ok('$80 a night against $146 is not (55%)', rateFlag(bk({ fare: 160 }), usual) === null)
ok('a $0 fare is a flag', !!rateFlag(bk({ fare: 0 }), usual))
ok('a monthly stay is not checked', rateFlag(bk({ fare: 1400, nights: 28 }), usual) === null)
ok('a listing with no history is not checked', rateFlag(bk({ fare: 20, listingId: 'L9' }), usual) === null)

// ── Promotions and the Revenue Fee ───────────────────────────────────────────────────────────────
eq('the invoice: promotions, not length-of-stay discounts', invoiceOf([{ title: 'Early bird', type: 'PROMOTION', amount: -340.96 }, { title: 'Length of stay discount', type: 'LENGTH_OF_STAY_DISCOUNT', amount: -121 }, { title: 'Discount', type: 'GENERIC_CHANNEL_DISCOUNT', amount: -50 }, { title: 'Revenue Fee', type: 'ADDITIONAL', amount: 18.49 }]), { promo: 390.96, promoName: 'Early bird', revFee: true, los: 121, feeMarkup: 0 })
eq('no Revenue Fee', invoiceOf([{ title: 'Revenue Fee', amount: 0 }]).revFee, false)
eq('a promotion of a quarter of the fare is a flag', (x => [x.short, x.detail])(promoFlag(bk({ source: 'vrbo', fare: 1500, fareGross: 2000, promo: 500, promoName: 'Early Booking' }))), [500, 'Early Booking · $500 off (25%)'])
ok('a promotion of a tenth is not', promoFlag(bk({ source: 'airbnb2', fare: 900, fareGross: 1000, promo: 100, promoName: 'Early bird' })) === null)

// ── Net against what we pushed ───────────────────────────────────────────────────────────────────
// Airbnb, as it runs: pushed $152.95 + $50 cleaning; guest paid $181 + $50; Airbnb's fee $36.37.
eq('Airbnb as it runs: $152.95 pushed, $181 paid, $50 cleaning, $36.37 to Airbnb', pushedNet({ gross: 152.95, adjusted: 181, los: 0, cleaning: 50, feeMarkup: 0, listingFee: 50, channelFee: 36.37 }), { pushed: 202.95, net: 194.63 })
eq('Booking.com: the markup on the cleaning fee is not something we pushed', pushedNet({ gross: 445.22, adjusted: 501.96, los: 0, cleaning: 178.25, feeMarkup: 23.25, listingFee: 155, channelFee: 103.54 }), { pushed: 600.22, net: 576.67 })
eq('Airbnb\u2019s own higher cleaning fee is there to pay Airbnb: pushed is the fee on the listing', pushedNet({ gross: 300, adjusted: 355, los: 0, cleaning: 152, feeMarkup: 0, listingFee: 140, channelFee: 78.6 }).pushed, 440)
eq('our own length-of-stay discount comes off what we pushed', pushedNet({ gross: 542.5, adjusted: 577.8, los: 64.2, cleaning: 0, feeMarkup: 0, listingFee: null, channelFee: 91.35 }), { pushed: 478.3, net: 486.45 })
eq('a fee charged under the listing\u2019s is the fee check\u2019s: it is not counted twice here', pushedNet({ gross: 176, adjusted: 220, los: 0, cleaning: 18, feeMarkup: 0, listingFee: 140, channelFee: 36.3 }).pushed, 194)
eq('the invoice gives the markup on fees', invoiceOf([{ title: 'Cleaning fee', amount: 155 }, { title: 'Markups on fees', amount: 23.25 }]).feeMarkup, 23.25)
const airb = (over = {}) => bk({ source: 'airbnb2', listingId: 'A9', charged: 50, listingFee: 50, pushed: 202.95, net: 194.63, ...over })
eq('net ÷ pushed', Math.round(netRatio(airb()) * 1000) / 1000, 0.959)
ok('not read is not judged', netRatio(bk()) === null && netFlag(bk(), new Map()) === null)
const un = usualNet(Array.from({ length: 12 }, () => airb()).concat([bk({ source: 'vrbo', pushed: 100, net: 99 })]))
eq('what a channel usually nets is the median of its bookings, with ten or more', [Math.round(un.get('Airbnb') * 1000) / 1000, un.has('Vrbo')], [0.959, false])
ok('a booking at the channel\u2019s usual is not a flag', netFlag(airb(), un) === null)
ok('under 90% but within five points of the usual is the channel, not the booking', netFlag(airb({ net: 181 }), new Map([['Airbnb', 0.93]])) === null)
eq('well under: flagged, with what it is short and why', (x => [x.kind, x.short, x.detail])(netFlag(airb({ pushed: 1000, net: 780, promo: 150, promoName: 'Early bird' }), un)), ['net', 220, 'netted $780 of $1,000 pushed (78%) · this channel usually nets 96% · Early bird $150 off'])
ok('a few dollars is not a flag', netFlag(airb({ pushed: 100, net: 85 }), un) === null)
ok('with no usual figure, under 90% alone decides', !!netFlag(bk({ source: 'whimstay', pushed: 400, net: 300 }), new Map()))
ok('an owner stay is not judged', netFlag(bk({ source: 'owner', pushed: 400, net: 0 }), new Map()) === null)

// ── The study ────────────────────────────────────────────────────────────────────────────────────
const fine = { fare: 292, fareGross: 292, tax: 38, promo: 0, revFee: true }
const all = [bk(), bk({ charged: 18, listingFee: 175, day: '2026-11-22' }), bk({ charged: 130 }), bk({ charged: 0, service: 141 }), bk({ charged: 0, service: 139.5 }),
  bk({ name: 'Capri 115/116', building: 'Capri', listingId: 'L2', source: 'airbnb2', charged: 0, listingFee: 180, day: '2026-11-14' }),
  bk({ day: '2026-10-20' }), bk({ source: 'owner', charged: 0 })]
const s = study(all, today)
eq('window', [s.from, s.to], ['2026-11-02', '2026-12-02'])
eq('looked leaves out the old booking and the owner stay', s.looked, 6)
eq('three flags, all fees', [s.flags.length, s.counts.fee, s.bookings], [3, 3, 3])
eq('total short', s.short, 122 + 157 + 180)
eq('groups, largest first', s.groups.map(g => [g.kind, g.building, g.channel, g.n, g.short]), [['fee', 'Elser', 'Expedia', 2, 279], ['fee', 'Capri', 'Airbnb', 1, 180]])
eq('group ranges', [s.groups[0].minExpected, s.groups[0].maxExpected, s.groups[0].first, s.groups[0].last], [140, 175, '2026-11-20', '2026-11-22'])
eq('bundled Expedia bookings are counted', s.bundled, { n: 2, of: 5 })
ok('and said as a note', s.notes[0].startsWith('2 of 5 Expedia bookings carry the cleaning fee as one "Service" line'))
eq('newest first', s.flags[0].day, '2026-11-22')

// A fuller window: every kind at once. Twelve Airbnb bookings carry a Revenue Fee, one does not.
const air = Array.from({ length: 12 }, () => bk({ source: 'airbnb2', listingId: 'A1', name: 'Capri 205', building: 'Capri', charged: 140, tax: 0, ...fine }))
const full = study(air.concat([
  bk({ id: 'norev', source: 'airbnb2', listingId: 'A1', name: 'Capri 205', building: 'Capri', charged: 140, ...fine, revFee: false }),
  bk({ id: 'notax', source: 'booking.com', listingId: 'B1', charged: 140, ...fine, tax: 0 }),
  bk({ id: 'cheap', source: 'airbnb2', listingId: 'A1', name: 'Capri 205', building: 'Capri', charged: 140, ...fine, fare: 100, fareGross: 100 }),
  bk({ id: 'promo', source: 'vrbo', listingId: 'V1', charged: 140, ...fine, tax: 215, fare: 1500, fareGross: 2000, promo: 500, promoName: 'Early Booking' }),
  bk({ id: 'low', charged: 18, ...fine, notePromo: 'Black Friday' }),
]), today)
eq('one of each kind', full.counts, { fee: 1, net: 0, tax: 1, rate: 1, promo: 1, revfee: 1 })
eq('ordered by kind', full.flags.map(x => x.id), ['fee:low', 'tax:notax', 'rate:cheap', 'promo:promo', 'revfee:norev'])
eq('promotions are counted by channel and name', full.promos.map(p => [p.channel, p.name, p.n, p.amount]), [['Expedia', 'Black Friday', 1, 0], ['Vrbo', 'Early Booking', 1, 500]])
const part = study(Array.from({ length: 6 }, () => bk({ charged: 130, ...fine })).concat(Array.from({ length: 6 }, () => bk({ charged: 130, ...fine, revFee: false }))), today)
ok('a channel where only some carry the Revenue Fee is a note, not flags', part.counts.revfee === 0 && part.notes.includes('6 of 12 Expedia bookings have no Revenue Fee line.'))

// ── When it speaks ───────────────────────────────────────────────────────────────────────────────
let st = cleanState(null)
let d = decide(s, st, today)
ok('first sight posts all three', d.post && d.fresh.length === 3)
ok('a message that did not go out marks nothing', Object.keys(nextState(s, st, today, 'now', false).seen).length === 0)
st = nextState(s, st, today, '2026-12-02T15:00:00Z', true)
ok('said once', !decide(s, st, today).post)
ok('the desk picture is kept', cleanState(JSON.parse(JSON.stringify(st))).last.flags.length === 3)
const more = study(all.concat([bk({ id: 'new1', day: '2026-12-02', charged: 15.86 })]), today)
d = decide(more, st, today)
eq('only the new booking is new', d.fresh, ['fee:new1'])
ok('Monday recap once', decide(s, st, '2026-12-07').post && decide(s, st, '2026-12-07').why === 'Monday recap' && !decide(s, { ...st, lastDay: '2026-12-07' }, '2026-12-07').post)
ok('a quiet window says nothing, Monday or not', !decide(study([bk({ charged: 130 })], '2026-12-07'), cleanState(null), '2026-12-07').post)
ok('a booking that left the window is forgotten', !('fee:r1' in nextState(study(all, '2026-12-25'), st, '2026-12-25', 'now', true).seen))

// ── The email ────────────────────────────────────────────────────────────────────────────────────
const mail = cleanEmail(null)
eq('it goes to Bethany, Bernadette, customer care, Karla and Jon until the setting says otherwise', mail, { auto: true, to: BRIEF_TO })
eq('the setting can change who', cleanEmail({ to: ['A@x.com', 'a@x.com', 'not an address'] }).to, ['a@x.com'])
ok('not before 8 am Eastern', !emailDue(st, mail, today, 7) && emailDue(st, mail, today, 8))
ok('once a day', !emailDue(nextState(s, st, today, 'now', false, true), mail, today, 10))
ok('a failed send is tried again', emailDue(nextState(s, st, today, 'now', false, false), mail, today, 10))
ok('off is off, and nobody is nobody', !emailDue(st, { auto: false, to: BRIEF_TO }, today, 10) && !emailDue(st, { auto: true, to: [] }, today, 10))
eq('subject', briefSubject(full), 'Booking audit, Dec 2: 5 issues on 5 bookings')
eq('subject on a clean day', briefSubject(study([bk({ charged: 130 })], today)), 'Booking audit, Dec 2: no issues')
const html = briefHtml(more, 'https://x.test', '2026-12-01')
ok('the email has the sections, the new booking and the link', html.includes('Low cleaning fee (4, $583 short)') && html.includes('Booked since the last brief (1)') && html.includes('/reservations/new1/summary') && html.includes('https://x.test/admin'))
ok('the email escapes names', briefHtml(study([bk({ name: 'A <b> & C' })], today), 'https://x.test', '2026-11-01').includes('A &lt;b&gt; &amp; C'))

// ── The Slack words ──────────────────────────────────────────────────────────────────────────────
const m = watchMessage(more, d.fresh, 'https://x.test', 'cc <@U1>')
ok('headline counts', m.body.startsWith(':red_circle: *Booking audit: 4 issues on 4 bookings* · 1 new'))
ok('section head carries the dollars short', m.body.includes('*Low cleaning fee (4, $583 short)*'))
ok('group line', m.body.includes('• *Elser · Expedia* · 3 bookings charged $15.86 to $18, listing fee $140 to $175 · $403 short · booked Nov 20 to Dec 2'))
ok('new booking line', m.body.includes('*New:*') && m.body.includes('charged $15.86 of $140'))
ok('Expedia note, link and the leadership tags', m.body.includes('2 of 6 Expedia bookings carry the cleaning fee as one "Service" line') && m.body.includes('<https://x.test/admin|Open the list>') && m.body.endsWith('cc <@U1>'))
ok('a recap tags nobody', !watchMessage(more, [], 'https://x.test', 'cc <@U1>').body.includes('<@U1>'))
eq('summary', m.summary, 'Booking audit: 4 issues on 4 bookings')
ok('first message has no separate New list', !watchMessage(s, s.flags.map(x => x.id), 'https://x.test').body.includes('*New:*'))
const fm = watchMessage(full, [], 'https://x.test').body
ok('every kind has its section', ['*Low cleaning fee (1, $122 short)*', '*No tax or low tax (1)*', '*Low rate (1)*', '*Large promotion (1)*', '*No Revenue Fee (1)*'].every(x => fm.includes(x)))
ok('promotions line', fm.includes('*Promotions on these bookings:* Expedia Black Friday: 1 · Vrbo Early Booking: 1 ($500 off)'))
eq('usd', [usd(18), usd(13.96), usd(2941)], ['$18', '$13.96', '$2,941'])

// ── It learns: verdicts ──────────────────────────────────────────────────────────────────────────
eq('a learned map keeps only real lines', Object.keys(cleanLearned({ 'fee|Capri|Airbnb': { verdict: 'expected', note: 'monthly stays' }, 'bad key': { verdict: 'real' }, 'tax|Eden|Booking.com': { verdict: 'maybe' }, 'fee|Elser|Expedia': { fixedAt: '2026-11-30' } })), ['fee|Capri|Airbnb', 'fee|Elser|Expedia'])
const lrn = cleanLearned({ 'fee|Capri|Airbnb': { verdict: 'expected', note: 'Capri 115/116 is a monthly unit, no fee', by: 'jon@stay-hospitality.com', at: 'now' }, 'fee|Elser|Expedia': { verdict: 'real', note: 'fee was set to 18' } })
const ls = study(all, today, lrn)
eq('an Expected line is set aside: off the flags and the counts', [ls.flags.length, ls.counts.fee, ls.bookings, ls.short], [2, 2, 2, 279])
eq('and kept under Learned with the reason', ls.muted.map(g => [g.key, g.verdict, g.note, g.n]), [['fee|Capri|Airbnb', 'expected', 'Capri 115/116 is a monthly unit, no fee', 1]])
eq('with a note saying how many', [ls.mutedFlags, ls.notes[ls.notes.length - 1]], [1, '1 flag is set aside on 1 line the team marked expected or a false alarm.'])
eq('a Real line stays open and carries the word', ls.groups.map(g => [g.key, g.verdict]), [['fee|Elser|Expedia', 'real']])
ok('a set-aside flag is never announced', decide(ls, cleanState(null), today).fresh.every(id => !id.includes('r' + 0)) && decide(ls, cleanState(null), today).fresh.length === 2)
ok('undoing the verdict brings it back', study(all, today, {}).flags.length === 3)
eq('what Eve is taught: expected', verdictLesson('tax|Eden|Booking.com', 'expected', 'Booking.com remits the county tax at Eden'), 'Booking audit, Eden on Booking.com: bookings with no tax or low tax are expected and not a problem. Booking.com remits the county tax at Eden.')
ok('what Eve is taught: real and false alarm', verdictLesson('fee|Elser|Expedia', 'real', '').endsWith('are a real problem that needs fixing.') && verdictLesson('rate|17WEST|Airbnb', 'false', 'those were owner referrals.').endsWith('were a false alarm: the check was wrong there. those were owner referrals.'))

// ── It learns: a fix is checked ──────────────────────────────────────────────────────────────────
const cleanE = (day) => bk({ charged: 130, day })
const fixBase = [bk({ day: '2026-11-20' }), bk({ day: '2026-11-22' })]
const fx = (fixedAt, extra) => study(fixBase.concat(extra), today, fixedAt ? cleanLearned({ 'fee|Elser|Expedia': { fixedAt } }) : {}).groups[0].fix
eq('a flagged booking after the fix reopens it', fx('2026-11-21', []), { state: 'reopened', since: '2026-11-21', clean: 0, flagged: 1 })
eq('one clean booking after the fix is not proof yet', fx('2026-11-23', [cleanE('2026-11-24')]), { state: 'waiting', since: '2026-11-23', clean: 1, flagged: 0 })
eq('three clean bookings verify it', fx('2026-11-23', [cleanE('2026-11-24'), cleanE('2026-11-25'), cleanE('2026-11-30')])?.state, 'verified')
eq('a booking made the day of the fix does not count either way', fx('2026-11-22', [])?.state, 'waiting')
eq('nobody marked it, but three clean bookings followed the last flag: looks fixed', fx(null, [cleanE('2026-11-24'), cleanE('2026-11-25'), cleanE('2026-11-30')]), { state: 'looks-fixed', since: '2026-11-22', clean: 3, flagged: 0 })
ok('nothing is said about a line with no fix and no clean run', fx(null, [cleanE('2026-11-24')]) === undefined && FIX_CLEAN === 3)
const reo = study(fixBase.concat([bk({ id: 'again', day: '2026-12-01' })]), today, cleanLearned({ 'fee|Elser|Expedia': { fixedAt: '2026-11-25' } }))
eq('the words for a line that came back', fixText(reo.groups[0]), 'still coming in after the fix on Nov 25 (1 since)')
ok('Slack and the email say it came back', watchMessage(reo, ['fee:again'], 'https://x.test').body.includes('_still coming in after the fix on Nov 25 (1 since)_') && briefHtml(reo, 'https://x.test', '2026-12-01').includes('still coming in after the fix on Nov 25'))

// ── It learns: the channel map ───────────────────────────────────────────────────────────────────
const cm = channelMap([
  ...Array.from({ length: 10 }, () => bk({ charged: 130, ...fine, revFee: false })), ...Array.from({ length: 2 }, () => bk({ charged: 0, service: 131, ...fine, revFee: false })),
  ...Array.from({ length: 12 }, () => bk({ source: 'airbnb2', charged: 140, ...fine, tax: 0 })),
  ...Array.from({ length: 4 }, () => bk({ source: 'vrbo', charged: 140, ...fine })),
])
eq('channels with ten bookings or more', cm.map(c => [c.channel, c.n]), [['Expedia', 12], ['Airbnb', 12]])
const ex = cm[0], ab = cm[1]
eq('Expedia: the fee does not follow Guesty, and by how much', [ex.feeFollows, ex.feeDiff, ex.says[0]], [0, -10, 'Cleaning fee does not follow the Guesty listing (0% match): it usually arrives $10 under it, so it is set or marked up on the channel side.'])
ok('Expedia: bundled share, tax share, no Revenue Fee', ex.says.includes('17% of bookings carry the fee as one bundled Service line, not a cleaning fee.') && ex.says.includes('Tax passed to us is usually 9% of fare and cleaning.') && ex.says.includes('Does not carry the Revenue Fee.'))
ok('a channel with no net figures says nothing about net', !ab.says.join(' ').includes('Nets '))
eq('Airbnb: follows Guesty, remits its own tax, carries the Revenue Fee', ab.says, ['Cleaning fee follows the Guesty listing (100% match it to the dollar).', 'Passes no tax to us on 100% of bookings (the channel remits it).', 'Carries the Revenue Fee.'])
ok('an error booking does not move the usual gap', channelMap(Array.from({ length: 9 }, () => bk({ charged: 130, ...fine })).concat([bk({ charged: 18, ...fine })]))[0].feeDiff === -10)
const netMap = channelMap(Array.from({ length: 12 }, () => airb()).concat(Array.from({ length: 12 }, () => bk({ charged: 130, pushed: 300, net: 310 }))))
eq('the map says what each channel nets of what we push', netMap.slice().sort((x, y) => y.channel.localeCompare(x.channel)).map(c => [c.channel, c.net, c.says[0]]), [['Expedia', 1.033, 'Nets 103.3% of what we push after its fee: the markup covers the channel, $120 over across 12 bookings.'], ['Airbnb', 0.959, 'Nets 95.9% of what we push after its fee: the markup does not cover the channel, $100 under across 12 bookings.']])
ok('the study carries the map and the email shows it', Array.isArray(full.channels) && briefHtml(study(Array.from({ length: 12 }, () => bk({ charged: 130, ...fine })), today), 'https://x.test', today).includes('How each channel is behaving'))

console.log(`fee-watch: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
