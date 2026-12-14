// node lib/eve/__tests__/agent-post.test.mjs
// Agent posts from Jon's account: translate only, no internal lines, no thank-you translations (Jon 2026-12-13).
const { isAgentPost, forRoom, isShortThanks, stripSentLine } = await import('../agent-post.ts')
let pass = 0, fail = 0
const eq = (n, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${n} (got ${JSON.stringify(got)})`) } }
const E = '<@U0BR6RFTX8R>'
eq('label is agent', isAgentPost(`Jon's AI assistant (Alpha, tests):\nUnit 5 needs towels ${E}`), true)
eq('curly label', isAgentPost(`Jon’s AI assistant (Alpha, tests): hi`), true)
eq('sent using claude is agent', isAgentPost(`Unit 5 needs towels ${E}\n_Sent using <https://claude.ai|Claude>_`), true)
eq('plain sent using', isAgentPost(`Hi\nSent using Claude`), true)
eq('a person is not', isAgentPost(`Unit 5 needs towels ${E}`), false)
eq('mentions of claude elsewhere are not', isAgentPost(`I asked Claude about it`), false)
eq('sent using line removed', forRoom(`Unit 5 needs towels ${E}\n_Sent using <https://claude.ai|Claude>_`), `Unit 5 needs towels ${E}`)
eq('for jon paragraph removed', forRoom(`Jon's AI assistant (Alpha, tests):\nCapri 9 guest asked for a crib.\n\nFor Jon: waiting on your yes\nsecond line\n\nThanks team ${E}`), `Jon's AI assistant (Alpha, tests):\nCapri 9 guest asked for a crib.\n\nThanks team ${E}`)
eq('bold for jon removed', forRoom(`A\n*For Jon:* x\n\nB`), 'A\nB')
eq('spanish sent-from line removed', stripSentLine('Unidad 5 necesita toallas\n*Enviado desde* @Claude'), 'Unidad 5 necesita toallas')
eq('sent from line removed', forRoom('Unit 5 needs towels\n_Sent from_ <https://claude.ai|Claude>'), 'Unit 5 needs towels')
eq('claude elsewhere kept', stripSentLine('Ask Claude for the list'), 'Ask Claude for the list')
eq('jon elsewhere kept', forRoom(`Ask Jon before moving it`), 'Ask Jon before moving it')
eq('thanks is short', isShortThanks(`Jon's AI assistant (Alpha, tests):\nThank you! ${E}`), true)
eq('gracias equipo', isShortThanks(`Gracias equipo :pray: ${E}`), true)
eq('done is short', isShortThanks(`Done, thanks ${E}`), true)
eq('thanks with a next step is not', isShortThanks(`Thanks! Please move the clean for Bravo 3 to 11 AM ${E}`), false)
eq('real post is not', isShortThanks(`Jon's AI assistant (Alpha, tests):\nCapri 9 guest asked for a crib. Who can bring one by 3 PM? ${E}`), false)
console.log(`agent-post: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
