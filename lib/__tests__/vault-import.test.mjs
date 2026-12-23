// Vault import rules. Every login here is made up. Run: node --experimental-strip-types lib/__tests__/vault-import.test.mjs
import { parseCsv, openFile, readLogins, readNotes, readTitle, looksSecret, safeUrl, guessType, guessProperty, guessUnit, guessRole } from '../vault-import.ts'

let pass = 0, fail = 0
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log(`  FAIL  ${name}\n    got  ${a}\n    want ${b}`) } }
const ok = (name, v) => eq(name, !!v, true)

const HEAD = 'Task ID,Created At,Completed At,Last Modified,Name,Section/Column,Assignee,Assignee Email,Start Date,Due Date,Tags,Notes,Projects,Parent task,Blocked By (Dependencies),Blocking (Dependencies)'
const cell = s => /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
let id = 100
const row = (name, notes, o = {}) => [String(id++), '2026-01-01', '', '2026-01-02', name, o.section || '', 'Someone', 'someone@example.com', '', '', o.tags || '', notes, 'Login Credentials', o.parent || '', '', ''].map(cell).join(',')
const file = (...rows) => openFile([HEAD, ...rows].join('\n'))
const read = (...rows) => readLogins(file(...rows), ['3209'])
const one = (...rows) => read(...rows).logins[0]
const short = l => l && [l.title, l.username, l.password, l.url, l.notes]

// The usual shapes
eq('labelled lines', short(one(row('Airbnb main', 'Username: demo@example.com\nPassword: Fake-Pass1!\nhttps://www.airbnb.com/login'))), ['Airbnb main', 'demo@example.com', 'Fake-Pass1!', 'https://www.airbnb.com/login', ''])
eq('one line, two labels', short(one(row('Vrbo', 'User: demo Password: Fake1234'))), ['Vrbo', 'demo', 'Fake1234', '', ''])
eq('label on one line, value on the next', short(one(row('FPL', 'Username\nEmail:\nbills@example.com\nPassword:\nFake 99'))).slice(1, 3), ['bills@example.com', 'Fake 99'])
eq('email then a bare word', [one(row('Slack', 'demo@example.com\nFakeword77')).password, one(row('Slack', 'demo@example.com\nFakeword77')).flags], ['Fakeword77', ['guessed']])
eq('login: a / b', short(one(row('Guesty', 'Login: demo@example.com / Fake!22'))).slice(1, 3), ['demo@example.com', 'Fake!22'])
eq('username/password: a / b', short(one(row('Guesty', 'Username/Password: demo / Fake!22'))).slice(1, 3), ['demo', 'Fake!22'])
eq('Login: is a link', short(one(row('Portal', 'Login: https://portal.example.com/in\nUser: a1\nPW: Fake1'))), ['Portal', 'a1', 'Fake1', 'https://portal.example.com/in', ''])
eq('two words after Username are sealed, not listed', short(one(row('Z', 'Username: demo fake99\nPassword: p'))).slice(1), ['', 'p', '', 'Username: demo fake99'])
eq('spaced dash', short(one(row('Portal', 'Username - demo\nPassword - Fa-ke-1'))).slice(1, 3), ['demo', 'Fa-ke-1'])
eq('bullets', short(one(row('Portal', '• User: demo\n• Pass: Fake1'))).slice(1, 3), ['demo', 'Fake1'])

// What the task's name holds
eq('login in the name', short(one(row('Comcast Eden – user: demo pw: Fake!9', ''))), ['Comcast Eden', 'demo', 'Fake!9', '', ''])
eq('the name never keeps the password', readTitle('Ring (password: Fake!9)').title, 'Ring')
ok('unlabelled password in a name is flagged', one(row('Ring Tr0ub4dor!', 'User: demo')).flags.includes('secret-in-name'))
eq('plain names are not flagged', ['Salato302', '17 West 405', '17West', 'Elser 1615', 'Airbnb 2', 'Unit 302-304', 'Booking.com', 'Crosby #2201'].map(t => one(row(t, 'User: a\nPassword: b1')).flags), Array(8).fill([]))

// Nothing readable is left behind
const left = one(row('Router', 'User: demo\nPassword: Fake1\nSecurity question: first pet = Rex\nCall 305 for help'))
eq('extra lines go to the locked notes', left.notes, 'Security question: first pet = Rex\nCall 305 for help')
eq('old password stays in the locked notes', short(one(row('X', 'User: a\nPassword: New1\nOld password: Old1'))).slice(2), ['New1', '', 'Old password: Old1'])
eq('notes with no password', [one(row('Gate', 'Ask the front desk for 4471')).password, one(row('Gate', 'Ask the front desk for 4471')).notes, one(row('Gate', 'Ask the front desk for 4471')).flags], ['', 'Ask the front desk for 4471', ['no-password']])
eq('a token in a link is not shown', [one(row('Y', 'https://x.example.com/a?token=FAKE\nUser: a\nPass: b')).url, one(row('Y', 'https://x.example.com/a?token=FAKE\nUser: a\nPass: b')).notes], ['https://x.example.com/a', 'https://x.example.com/a?token=FAKE'])
eq('a password in a link is not shown', safeUrl('https://me:FAKE@x.example.com/'), { url: 'https://x.example.com', dropped: true })
eq('javascript: is not a link', safeUrl('javascript:alert(1)').url, '')
const everything = read(row('Odd', 'alpha beta gamma\nUser: u1\nPassword: p1\nUser: u2\nPassword: p2\nomega'), row('Tr0ub4dor!x', ''))
const shown = JSON.stringify(everything.logins.map(l => [l.title, l.username, l.url, l.building, l.unit, l.category, l.tags]))
ok('readable fields hold no password and no note', !/p1|p2|alpha|omega/.test(shown))

// Several logins in one task
const two = read(row('Capri wifi', 'Main\nUsername: a\nPassword: p1\n\nGuest network\nUsername: b\nPassword: p2')).logins
eq('two logins', two.map(l => [l.title, l.username, l.password]), [['Capri wifi', 'a', 'p1'], ['Capri wifi – Guest network', 'b', 'p2']])

// Subtasks
eq('label-only subtasks join their parent', short(one(row('Homebase', ''), row('Username: demo', '', { parent: 'Homebase' }), row('Password: Fake1', '', { parent: 'Homebase' }))), ['Homebase', 'demo', 'Fake1', '', ''])
eq('other subtasks keep the parent name', read(row('Airbnb', 'User: a\nPass: b'), row('Second account', 'User: c\nPass: d', { parent: 'Airbnb' })).logins.map(l => l.title), ['Airbnb', 'Airbnb – Second account'])

// Custom fields and other files
const cf = readLogins(openFile('Task ID,Name,Assignee Email,Notes,Username,Password,Account PIN\n1,Guesty,boss@example.com,see field,demo,Fake1,9911')).logins[0]
eq('custom fields', [cf.username, cf.password, cf.notes], ['demo', 'Fake1', 'see field\nAccount PIN: 9911'])
eq('the assignee is never the username', [guessRole('Assignee Email'), guessRole('Email'), guessRole('Old password')], ['ignore', 'username', 'extra'])
const backup = readLogins(openFile('category,title,username,password,url,building,unit,notes,tags,kind,expires_on,owner,updated_at\r\nutility,FPL,demo,"a,""b",https://fpl.com,eden,2201,hello,"fpl,power",secret,,x@example.com,2026')).logins[0]
eq('the vault\'s own backup file reads back', [backup.category, backup.title, backup.password, backup.building, backup.unit, backup.tags, backup.notes], ['utility', 'FPL', 'a,"b', 'eden', '2201', ['fpl', 'power'], 'hello'])
eq('wrong files say so', [openFile('{"data":[]}').problem.includes('CSV'), openFile('').problem, openFile('a,b\n1,2').problem.includes('name column')], [true, 'The file is empty.', true])
eq('quotes, commas and line breaks', parseCsv('a,b\r\n"x, ""y""\nz",2'), [['a', 'b'], ['x, "y"\nz', '2']])

// Care needed
ok('bank details start unticked', !one(row('Operating', 'Routing number: 000000000\nAccount number: 0000')).include)
const dup = read(row('A', 'User: u\nPass: p'), row('A', 'User: u\nPass: p'), row('A', 'User: u\nPass: q'))
eq('exact repeat dropped, different password flagged', [dup.logins.length, dup.skipped.length, dup.logins.every(l => l.flags.includes('two-passwords'))], [2, 1, true])
eq('empty tasks are listed as skipped', read(row('Heading only', '')).skipped.map(s => s.title), ['Heading only'])

// Sorting
eq('types', [['Airbnb support@', '', ''], ['Comcast Eden', '', ''], ['Lockbox', '', ''], ['PriceLabs', '', ''], ['Gmail reviews', '', ''], ['Canva', '', ''], ['Thing', 'https://www.fpl.com', ''], ['Thing', '', 'Channels'], ['Old Airbnb', '', '']].map(a => guessType(...a)),
  ['channel', 'utility', 'building', 'revenue', 'email', 'apps', 'utility', 'channel', 'archive'])
eq('properties', ['17West Airbnb', '17 west', 'Aria 1201', 'SALATO302 door', 'Park Tower gate', 'Office 365', 'Unit 3209', 'Seaside'].map(t => guessProperty(t, ['3209'])), ['17west', '17west', 'arya', 'salato', 'park-towers', '', '3209', ''])
eq('units', [guessUnit('Elser unit 1615', 'elser'), guessUnit('Salato 302 wifi', 'salato'), guessUnit('Crosby #912', 'crosby'), guessUnit('Airbnb', '')], ['1615', '302', '912', ''])
eq('looksSecret', ['Summer2024', 'demo@example.com', 'Airbnb', '302-304', 'P@ssw0rd', 'www.fpl.com', '2026'].map(t => looksSecret(t)), [true, false, false, false, true, false, false])

console.log(`vault-import: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
