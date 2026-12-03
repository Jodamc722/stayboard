// node lib/eve/__tests__/draft-grade.test.mjs
// EVE LEARNS FROM THE REPLY THE TEAM ACTUALLY SENT (Jon, 2026-12-02): the grade for a draft, who
// counts as the team, which replies teach her, the score, and what a lesson must look like to be kept.
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent("export async function resolve(s, c, n) { try { return await n(s, c) } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return n(s + '.ts', c); throw e } }"))
const { sameAs, addSeen, shouldPromote, PROMOTE_AT } = await import('../draft-grade-rules.ts')
const { similarity, isTeamReply, gradeDraft, teaches, score, byWeek, weekOf, cleanLesson, lessonUser, tokens } = await import('../draft-grade-rules.ts')

let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

const draft = "Hi Franklin, we see your reservation has been updated, so you're all set for the extra night. We're sorry to hear you're all feeling under the weather and hope you're better soon. If you need anything during the extra day, just message us here."
const sentOther = "Hi Franklin, thank you for your time on the call. As discussed, we have extended your checkout date until tomorrow, so you can continue enjoying your stay in the unit. Please feel free to reach out if you have any questions or concerns."
const at = '2026-11-30T13:21:33Z', now = Date.parse('2026-12-02T12:00:00Z')
const host = (body, mins, over = {}) => ({ sender: 'host', sender_name: 'Naveera Altaf', module: 'airbnb2', is_automated: false, body, sent_at: new Date(Date.parse(at) + mins * 60000).toISOString(), ...over })

// ── The same words ───────────────────────────────────────────────────────────────────────────────
ok('greetings and glue words are not content', !tokens('Hi, thank you for the message').includes('hi') && !tokens('Hi, thank you').includes('thank'))
eq('the same text', similarity(draft, draft), 1)
ok('her draft with a line added is still hers', similarity(draft, draft + ' Checkout tomorrow is at 11 AM.') >= 0.8)
ok('a different answer is different', similarity(draft, sentOther) < 0.45)
ok('two words in common is not a match', similarity('Yes, confirmed.', 'Confirmed, your parking pass is active for unit 508 through Friday.') < 0.45)
eq('nothing to compare', similarity('', draft), 0)

// ── Who is the team ──────────────────────────────────────────────────────────────────────────────
ok('a person on a channel is the team', isTeamReply(host('ok', 5)))
ok('the guest is not', !isTeamReply(host('ok', 5, { sender: 'guest' })))
ok('a system line is not', !isTeamReply(host('Reservation dates changed', 5, { sender_name: 'System' })) && !isTeamReply(host('x', 5, { sender: 'system', module: 'log' })))
ok('the arrival hook is not', !isTeamReply(host('Your trip is just around the corner', 5, { sender_name: 'hook' })))
ok('the commitment tracker and internal notes are not', !isTeamReply(host('Commitment Keeper: open commitments', 5, { sender_name: 'Guest commitment tracker' })) && !isTeamReply(host('called guest', 5, { module: 'note' })))
ok('an automated message is not', !isTeamReply(host('Welcome!', 5, { is_automated: true })))

// ── The grade ────────────────────────────────────────────────────────────────────────────────────
let g = gradeDraft(draft, at, [host(sentOther, 6)], now)
eq('the team said something else, six minutes later', [g.outcome, g.minutes, g.by], ['different', 6, 'Naveera Altaf'])
ok('the note says so', g.note.startsWith('the team sent a different reply (') && g.note.endsWith('· Naveera Altaf · 6 min after the draft'))
eq('the team sent her draft', gradeDraft(draft, at, [host(draft, 20)], now).outcome, 'used')
eq('the team kept most of it', gradeDraft(draft, at, [host("Hi Franklin, your reservation has been updated and you're all set for the extra night. Hope you're all feeling better soon! Message us here if you need anything.", 20)], now).outcome, 'used')
const half = "Hi Franklin, your reservation has been updated for the extra night, and we're sorry you're feeling under the weather. Checkout is now Tuesday at 11 AM and housekeeping will come after that, so the parking pass stays valid through Tuesday as well and the front desk has been told."
eq('the team kept the substance and changed the rest', gradeDraft(draft, at, [host(half, 30)], now).outcome, 'edited')
eq('automations in between are skipped', gradeDraft(draft, at, [host('Reservation dates changed', 1, { sender_name: 'System' }), host(draft, 40)], now).minutes, 40)
eq('the first team reply is the one that counts', gradeDraft(draft, at, [host(draft, 90), host(sentOther, 10)], now).outcome, 'different')
eq('nobody answered in a day', gradeDraft(draft, at, [], now).outcome, 'unanswered')
eq('too early to say', gradeDraft(draft, at, [], Date.parse(at) + 3 * 3600_000).outcome, 'pending')
eq('a reply four days later answers something else', gradeDraft(draft, at, [host(draft, 4 * 24 * 60)], Date.parse(at) + 5 * 86400_000).outcome, 'unanswered')
eq('a message from before the draft is not a reply to it', gradeDraft(draft, at, [host(draft, -5)], now).outcome, 'unanswered')
const guestMsg = (body, mins) => ({ sender: 'guest', sender_name: 'Franklin', module: 'airbnb2', body, sent_at: new Date(Date.parse(at) + mins * 60000).toISOString() })
eq('the guest wrote again before the team replied: the reply answers that, not her draft', gradeDraft(draft, at, [guestMsg('Also, can we check out late?', 30), host(sentOther, 60)], now).outcome, 'superseded')
eq('the guest wrote again and nobody replied at all', gradeDraft(draft, at, [guestMsg('Hello?', 30)], now).outcome, 'superseded')
eq('a guest message after the team replied changes nothing', gradeDraft(draft, at, [host(draft, 20), guestMsg('Thanks!', 30)], now).outcome, 'used')
eq('the message she drafted for, landing in the same minute, is not "again"', gradeDraft(draft, at, [guestMsg('same message', 0.5), host(draft, 20)], now).outcome, 'used')
ok('a superseded draft does not teach and is not graded', !teaches(gradeDraft(draft, at, [guestMsg('x y z', 30), host(sentOther, 60)], now)) && score([{ at, outcome: 'superseded' }]).graded === 0)
eq('long waits read in hours', gradeDraft(draft, at, [host(draft, 706)], now).note.endsWith('12h after the draft'), true)

// ── What teaches her ─────────────────────────────────────────────────────────────────────────────
ok('a different reply teaches', teaches(g))
ok('her own draft sent does not', !teaches(gradeDraft(draft, at, [host(draft, 20)], now)))
ok('silence does not', !teaches(gradeDraft(draft, at, [], now)))
ok('a heavy edit teaches, a light one does not', teaches({ outcome: 'edited', sim: 0.5 }) && !teaches({ outcome: 'edited', sim: 0.7 }))

// ── The score ────────────────────────────────────────────────────────────────────────────────────
const rows = [['2026-11-23T10:00:00Z', 'different'], ['2026-11-24T10:00:00Z', 'unanswered'], ['2026-11-25T10:00:00Z', 'used'], ['2026-11-30T10:00:00Z', 'used'], ['2026-12-01T10:00:00Z', 'edited'], ['2026-12-02T10:00:00Z', 'pending'], ['2026-12-02T11:00:00Z', null]].map(([a, o]) => ({ at: a, outcome: o }))
eq('used ÷ graded; pending and ungraded are not graded', score(rows), { graded: 5, used: 2, edited: 1, different: 1, unanswered: 1, usedRate: 40, keptRate: 60 })
eq('nothing graded is no rate, not zero', score([]).usedRate, null)
eq('weeks start on Monday', [weekOf('2026-11-29'), weekOf('2026-11-30'), weekOf('2026-12-02')], ['2026-11-23', '2026-11-30', '2026-11-30'])
eq('week by week', byWeek(rows).map(w => [w.week, w.score.graded, w.score.usedRate]), [['2026-11-23', 3, 33], ['2026-11-30', 2, 50]])

// ── The lesson ───────────────────────────────────────────────────────────────────────────────────
eq('a durable rule is kept', cleanLesson({ durable: true, lesson: '  When a guest asks for a late checkout, check whether another guest arrives that day before offering it. ', why: 'The team declined because of a same-day arrival.' }), { lesson: 'When a guest asks for a late checkout, check whether another guest arrives that day before offering it.', why: 'The team declined because of a same-day arrival.' })
ok('not durable is not kept', cleanLesson({ durable: false, lesson: 'x'.repeat(40) }) === null && cleanLesson(null) === null)
ok('money and code-shaped numbers are never kept', cleanLesson({ durable: true, lesson: 'Late checkout costs $50 at Elser for every guest who asks.' }) === null && cleanLesson({ durable: true, lesson: 'The lockbox code for the building is 48213 for all guests.' }) === null)
ok('a fragment is not a rule', cleanLesson({ durable: true, lesson: 'Call first.' }) === null)
const u = lessonUser('Can we check out late?', draft, sentOther, 'Oasis Sapodilla - 2B', 'airbnb2')
ok('the model is shown the guest, her draft and what was sent', u.includes("THE GUEST'S MESSAGE:\nCan we check out late?") && u.includes('HER DRAFT:\nHi Franklin') && u.includes('WHAT THE TEAM SENT:\nHi Franklin, thank you for your time on the call') && u.startsWith('UNIT: Oasis Sapodilla - 2B\nCHANNEL: airbnb2'))

// ── She learns by watching ───────────────────────────────────────────────────────────────────────
ok('the model is shown what she already holds, numbered', lessonUser('q', 'd', 's', 'u', 'c', ['Check for a same-day arrival before offering late checkout.', 'Ask for a photo of the TV.']).includes('LESSONS SHE ALREADY HOLDS:\n1. Check for a same-day arrival before offering late checkout.\n2. Ask for a photo of the TV.'))
ok('and nothing extra when she holds none', !lessonUser('q', 'd', 's', 'u', 'c').includes('LESSONS SHE ALREADY HOLDS'))
eq('the model points at a lesson she holds', [sameAs({ durable: true, same_as: 2 }, 2), sameAs({ durable: true, same_as: 3 }, 2), sameAs({ durable: true, same_as: null }, 2), sameAs({ durable: false, same_as: 1 }, 2), sameAs({ durable: true, same_as: '1' }, 2)], [1, -1, -1, -1, 0])
let seen = addSeen(null, { conv: 'c1', by: 'Naveera Altaf', at: 'a' })
seen = addSeen(seen, { conv: 'c1', by: 'Naveera Altaf', at: 'b' })
eq('the same thread counts once', seen.length, 1)
seen = addSeen(seen, { conv: 'c2', by: 'Naveera Altaf', at: 'c' })
ok('twice is not enough', !shouldPromote(seen))
ok('three times by one person is one person', !shouldPromote(addSeen(seen, { conv: 'c3', by: 'naveera altaf', at: 'd' })))
ok('three threads, two people: she relies on it without being told', shouldPromote(addSeen(seen, { conv: 'c3', by: 'Hassan Faiz', at: 'd' })) && PROMOTE_AT === 3)
ok('a reply with no name is a time, not a person', !shouldPromote(addSeen(seen, { conv: 'c3', by: '', at: 'd' })))
eq('the list stays short', Array.from({ length: 20 }).reduce((l, _, i) => addSeen(l, { conv: 'x' + i, by: 'A', at: '' }), []).length, 12)

console.log(`draft-grade: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
