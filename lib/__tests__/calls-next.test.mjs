import * as L from '../calls-next.ts'
let pass = 0, fail = 0
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.error('FAIL ' + name + '\n  got  ' + a + '\n  want ' + b) } }
eq('first stay', L.welcomeNext({}), 'Open with: first stay with us, so confirm the arrival time and how they get in')
eq('returning', L.welcomeNext({ repeat: 3 }), 'Open with: welcome back (stay 3 with us), then confirm the arrival time')
eq('early', L.welcomeNext({ repeat: 3, notes: 'Guest asked for early check-in at noon' }), 'Open with: an answer on the early check-in they asked about')
eq('late', L.welcomeNext({ notes: 'late checkout?' }), 'Open with: an answer on the late check-out they asked about')
eq('recovery wins', L.welcomeNext({ recovery: true, notes: 'early arrival' }), 'Open with: we have made changes at this home and want the stay right from the first minute')
eq('sensitive first', L.welcomeNext({ sensitive: true, recovery: true }), 'Read the booking notes before you dial: this stay is marked sensitive')
eq('owes', L.welcomeNext({ owes: 120 }), 'Confirm the arrival time, then the balance still due')
eq('post glitch', L.postNext({ glitches: 1 }), 'Open with: the issue logged during the stay, and whether it was put right')
eq('post glitches', L.postNext({ glitches: 2 }), 'Open with: the 2 issues logged during the stay, and whether it was put right')
eq('post recovery', L.postNext({ recovery: true }), 'Open with: how the stay went, since this home is coming back from a low review')
eq('post plain', L.postNext({}), 'Open with: how the stay went')
eq('due welcome', L.dueOf('welcome', '2026-12-10'), '2026-12-10')
eq('due post', L.dueOf('post', '2026-12-09'), '2026-12-11')
console.log('calls-next: ' + pass + ' passed, ' + fail + ' failed')
if (fail) process.exit(1)
