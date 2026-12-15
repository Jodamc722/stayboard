// node lib/__tests__/crew-share.test.mjs
// MORE THAN ONE PERSON ON A TASK (lib/crew-share, Jon 12-15). Fake names and ids only.
const C = await import('../crew-share.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log('  FAIL  ' + name + ' got ' + JSON.stringify(got)) } }
const office = n => n === 'Desk Person'

eq('switch defaults off', C.readMultiAssign(null), { enabled: false, shareCredit: false })
eq('switch reads true only', C.readMultiAssign({ enabled: 'yes', shareCredit: true }), { enabled: false, shareCredit: true })

eq('off = the old single doer', C.crewShares(['Ana Uno', 'Bea Dos'], office, 'Ana Uno', false), [{ name: 'Ana Uno', share: 1 }])
eq('no doer = nobody', C.crewShares(['Ana Uno'], office, null, true), [])
eq('one person = share 1', C.crewShares(['Ana Uno'], office, 'Ana Uno', true), [{ name: 'Ana Uno', share: 1 }])
eq('two cleaners split', C.crewShares(['Ana Uno', 'Bea Dos'], office, 'Ana Uno', true), [{ name: 'Ana Uno', share: 0.5 }, { name: 'Bea Dos', share: 0.5 }])
eq('office person never credited', C.crewShares(['Desk Person', 'Ana Uno'], office, 'Ana Uno', true), [{ name: 'Ana Uno', share: 1 }])
eq('three split thirds', C.crewShares(['Ana Uno', 'Bea Dos', 'Cora Tres'], office, 'Ana Uno', true).map(x => +x.share.toFixed(4)), [0.3333, 0.3333, 0.3333])
eq('repeats once', C.crewShares(['Ana Uno', 'Ana Uno', 'Bea Dos'], office, 'Ana Uno', true).length, 2)
eq('shares add to 1', C.crewShares(['Ana Uno', 'Bea Dos', 'Cora Tres'], office, 'Ana Uno', true).reduce((a, x) => a + x.share, 0).toFixed(6), '1.000000')

eq('helpers: drop main, repeats, bad ids', C.cleanHelpers(9000001, [{ id: 9000001 }, { id: 9000002, name: 'Bea' }, { id: 9000002 }, { id: -4 }, { id: 'x' }, { id: 9000003, name: 'Cora' }]), [{ id: 9000002, name: 'Bea' }, { id: 9000003, name: 'Cora' }])
eq('helpers: at most two', C.cleanHelpers(1, [{ id: 2 }, { id: 3 }, { id: 4 }]).length, 2)
eq('helpers: none', C.cleanHelpers(1, null), [])
eq('max crew', C.MAX_CREW, 3)

console.log(`crew-share: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
