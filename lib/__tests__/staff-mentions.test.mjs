// node lib/__tests__/staff-mentions.test.mjs: guest reviews that name a team member. Fake names only (public repo).
import { readFileSync } from 'node:fs'
const { buildIndex, findMentions, firstName, fold, sentimentFor, mentionRow, quoteAround } = await import('../staff-mentions.ts')
let pass = 0, fail = 0
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`) } }

const people = [
  { name: 'Alpha Bravo', table: 'staff', slack: 'U1' },
  { name: 'Justine Kilo', table: 'staff' },
  { name: 'Hélèna Lima', table: 'garden_staff' },
  { name: 'Oscarito Mike', table: 'staff' },
  { name: 'Oscarito November', table: 'garden_staff' },
  { name: 'Alpha', table: 'guest_msgs' },
  { name: 'Check-in', table: 'guest_msgs' },
  { name: 'Auto', table: 'guest_msgs' },
  { name: 'Jon Papa', table: 'staff' },
  { name: 'Al', table: 'staff' },
]
const idx = buildIndex(people)
const names = (r) => r.map(m => m.first)

eq('first name', firstName('Alpha Bravo'), 'Alpha')
eq('first name junk', firstName('#123 desk'), '')
eq('fold accents', fold('Hélèna'), 'helena')
eq('index skips junk, Jon and short names', Array.from(idx.keys()).sort(), ['alpha', 'helena', 'justine', 'oscarito'])
eq('bare sender name folds into the roster person', idx.get('alpha').map(p => p.name), ['Alpha Bravo'])

eq('whole word', names(findMentions('Alpha was great, thank you!', null, idx)), ['alpha'])
eq('no prefix hits', names(findMentions('Justice was served, helemaal top', null, idx)), [])
eq('possessive', names(findMentions("Alpha's help was great", null, idx)), ['alpha'])
eq('accent-insensitive', names(findMentions('Helena made it perfect', null, idx)), ['helena'])
eq('case-insensitive', names(findMentions('thanks ALPHA', null, idx)), ['alpha'])
eq('once per name', findMentions('Alpha. Alpha again.', null, idx).length, 1)
eq('private note counts and is marked', findMentions('Nice stay', 'Alpha fixed the AC', idx).map(m => m.inPrivate), [true])
eq('public wins over private', findMentions('Alpha rocks', 'Alpha again', idx).map(m => m.inPrivate), [false])
eq('guest own name skipped', names(findMentions('Alpha and family loved it', null, idx, 'Alpha Zulu')), [])
eq('Jon not counted', names(findMentions('Jon was kind', null, idx)), [])

const q = findMentions('Great place. The host Alpha was very prompt and kind! Pool was cold.', null, idx)[0].quote
eq('quote is the sentence', q, 'The host Alpha was very prompt and kind!')
eq('long quote trimmed', quoteAround('x'.repeat(400), 10).length, 238)

eq('sentiment 5', sentimentFor(5), 'positive')
eq('sentiment 4', sentimentFor(4), 'positive')
eq('sentiment 3', sentimentFor(3), 'mixed')
eq('sentiment 2', sentimentFor(2), 'negative')
eq('sentiment none', sentimentFor(null), 'mixed')

const one = mentionRow('r1', 5, findMentions('Alpha was great', null, idx)[0])
eq('one person row', [one.staff_name, one.staff_table, one.slack_user_id, one.candidates], ['Alpha Bravo', 'staff', 'U1', []])
const two = mentionRow('r2', 2, findMentions('Oscarito never came', null, idx)[0])
eq('ambiguous row', [two.staff_name, two.staff_table, two.candidates, two.sentiment], ['Oscarito', 'ambiguous', ['Oscarito Mike', 'Oscarito November'], 'negative'])

// Same scrub the loader passes (noCodes(cleanText(q))); api-v1-text imports redact extensionless, so call its parts here.
const { scrubStoredText, UNIT_KEEP_RE } = await import('../eve/redact.ts')
const { noCodes } = await import('../briefs/field-recap.ts')
const scrubQuote = q => noCodes(scrubStoredText(q, [], undefined, { keep: UNIT_KEEP_RE }) || '')
const coded = mentionRow('r3', 2, findMentions('Alpha said the code 4821 would work but it did not', null, idx)[0], scrubQuote)
eq('code scrubbed from quote', /4821/.test(coded.quote), false)
eq('loader passes the scrub', /r.rating, m, scrubQuote\)/.test(readFileSync(new URL('../staff-mentions-data.ts', import.meta.url), 'utf8')) && /noCodes\(cleanText\(q\)/.test(readFileSync(new URL('../staff-mentions-data.ts', import.meta.url), 'utf8')), true)
eq('quote keeps the words', /Alpha said the code/.test(coded.quote), true)

console.log(`staff-mentions: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
