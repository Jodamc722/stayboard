// node lib/__tests__/api-v1-text.test.mjs
// lib/api-v1-text.ts imports redact without an extension (Next style), so node can't load it here.
// Run the same call it makes, and check the file still makes it.
import { readFileSync } from 'node:fs'
const R = await import('../eve/redact.ts')
const src = readFileSync(new URL('../api-v1-text.ts', import.meta.url), 'utf8')
const cleanText = (s) => (s == null || s === '') ? (s ?? null) : R.scrubStoredText(s, [], undefined, { keep: R.UNIT_KEEP_RE })
let pass = 0, fail = 0
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m) } }
const noDigitsRun = (s) => !/\d{4,}/.test(s)
const cases = [
  'change door code 123/4: 5678 new door code',
  'Strip & change door code 4821',
  'Unit check / new door code is 9911#',
  'Guest locked out, gave him code 2468',
  'Gate 9911, then door 4821',
]
for (const c of cases) { const out = cleanText(c); ok(noDigitsRun(out.replace(/123\/4/, '')) && out !== c, 'masked: ' + c + ' -> ' + out) }
ok(cleanText('Departure Clean Checklist / long stay check out') === 'Departure Clean Checklist / long stay check out', 'plain name kept')
ok(cleanText('Guest Reported / Glitch - The shower is not draining') === 'Guest Reported / Glitch - The shower is not draining', 'glitch kept')
ok(/17WEST - 504/.test(cleanText('Quality inspection — 17WEST - 504 - 1BR door did not unlock')), 'unit kept')
ok(cleanText(null) === null && cleanText('') === '', 'empty')
ok(src.includes('scrubStoredText(s, [], undefined, { keep: UNIT_KEEP_RE })'), 'api-v1-text.ts makes the same call')
console.log(`api-v1-text: ${pass} passed, ${fail} failed`); if (fail) process.exit(1)
