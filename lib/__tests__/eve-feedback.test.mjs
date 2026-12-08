// node lib/__tests__/eve-feedback.test.mjs
// A REACTION IS A GRADE (Jon, 2026-12-08).
const F = await import('../eve/feedback-rules.ts')
let pass = 0, fail = 0
const ok = (name, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + name) } }
const eq = (name, got, want) => ok(name + ` (got ${JSON.stringify(got)})`, JSON.stringify(got) === JSON.stringify(want))

eq('well done', ['+1', 'thumbsup', 'white_check_mark', 'tada', 'fire', '100', 'clap'].map(F.reactionValue), [1, 1, 1, 1, 1, 1, 1])
eq('bad job', ['-1', 'thumbsdown', 'x', 'no_entry', 'face_palm', 'grimacing', 'thinking_face'].map(F.reactionValue), [-1, -1, -1, -1, -1, -1, -1])
eq('not a grade', ['eyes', 'joy', 'wave', 'pushpin', '', null].map(F.reactionValue), [0, 0, 0, 0, 0, 0])
eq('a skin tone is the same grade', [F.reactionValue('+1::skin-tone-4'), F.reactionValue('thumbsdown::skin-tone-2')], [1, -1])
eq('colons are fine', F.reactionValue(':tada:'), 1)

const t0 = '2026-12-08T12:00:00Z', t1 = '2026-12-08T12:05:00Z'
let g = F.applyReaction([], { by: 'karla@x', emoji: '+1', added: true, at: t0 })
eq('a well done is one grade', g.length, 1)
eq('the same emoji twice by one person is one grade', F.applyReaction(g, { by: 'karla@x', emoji: '+1', added: true, at: t1 }).length, 1)
eq('taking it off removes it', F.applyReaction(g, { by: 'karla@x', emoji: '+1', added: false, at: t1 }), [])
eq('a non-grade emoji adds nothing', F.applyReaction(g, { by: 'karla@x', emoji: 'eyes', added: true, at: t1 }).length, 1)

eq('one well done: rated up', F.netRating(g), 1)
const two = F.applyReaction(g, { by: 'roberto@x', emoji: '-1', added: true, at: t1 })
eq('one up, one down: cancels', F.netRating(two), null)
const changed = F.applyReaction(g, { by: 'karla@x', emoji: 'x', added: true, at: t1 })
eq('a person who changes their mind counts once, by the latest', F.netRating(changed), -1)
eq('no grades: no rating', F.netRating([]), null)

eq('an admin moves beliefs at full strength, anyone else at half', [F.gradeStrength({ admin: true }), F.gradeStrength({ admin: false })], [1, 0.5])
ok('the ask names the person and how to answer', /Thanks, Karla\. What should I have said\? Reply here tagging <@U1>/.test(F.askWhatWasWrong('Karla', '<@U1>')))

const by = F.gradesByAgent([{ specialist: 'guest_care', rating: 1 }, { specialist: 'guest_care', rating: 1 }, { specialist: 'guest_care', rating: -1 }, { specialist: 'guest_care', rating: null }, { specialist: null, rating: -1 }])
eq('per agent', by.guest_care, { up: 2, down: 1, answers: 4, score: 67 })
eq('an answer with no agent is Eve herself', by.eve, { up: 0, down: 1, answers: 1, score: 0 })

console.log(`eve-feedback: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
