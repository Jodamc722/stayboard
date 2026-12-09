// node lib/__tests__/task-questions-tag.test.mjs
const T = await import('../task-questions-tag.ts')
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }
ok(T.isHelpQuestion('@Stay Help where are the extra towels?'), 'tag at the start')
ok(T.isHelpQuestion('No soap in 402 @stay help'), 'lower case at the end')
ok(T.isHelpQuestion('@StayHelp key box empty'), 'no space')
ok(!T.isHelpQuestion('Maria did you take the vacuum?'), 'a crew question is not ours')
ok(!T.isHelpQuestion('@Stay Helper'), 'another name')
ok(T.questionText('@Stay Help  where are the   towels?') === 'where are the towels?', 'tag taken out')
console.log(`task-questions-tag: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
