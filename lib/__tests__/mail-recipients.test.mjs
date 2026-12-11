import * as M from '../mail-recipients.ts'
let pass = 0, fail = 0
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log('FAIL', name, '\n  got ', a, '\n  want', b) } }
eq('bare', M.bareAddress('Sam Doe <Sam@Example.com>'), 'sam@example.com')
eq('gmail dots and tag', M.mailboxKey('J.Doe+x@GoogleMail.com'), 'jdoe@gmail.com')
eq('other domains keep dots', M.mailboxKey('j.doe@example.com'), 'j.doe@example.com')
eq('to wins over cc', M.dedupeRecipients(['owner@example.com'], ['Owner@example.com', 'team@example.com', 'team@example.com']), { to: ['owner@example.com'], cc: ['team@example.com'], bcc: [] })
eq('gmail spellings are one', M.dedupeRecipients(['a.b@gmail.com'], ['ab@gmail.com', 'A.B+x@gmail.com'], ['ab@gmail.com', 'z@example.com']), { to: ['a.b@gmail.com'], cc: [], bcc: ['z@example.com'] })
eq('blanks dropped', M.dedupeRecipients(['', ' x@example.com '], [' ']), { to: ['x@example.com'], cc: [], bcc: [] })
console.log(`mail-recipients: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
