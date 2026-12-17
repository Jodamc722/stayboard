// node lib/__tests__/task-lang.test.mjs
const R = await import('../task-lang-rules.ts')
let pass = 0, fail = 0
const ok = (n, v) => { if (v) pass++; else { fail++; console.log('  FAIL  ' + n) } }
const cfg = R.cleanTaskLang({ mode: 'smart', def: 'en', es: [1, 2], en: [3] })
ok('spanish reader → es', R.langFor([1], cfg) === 'es')
ok('two spanish readers → es', R.langFor([1, 2], cfg) === 'es')
ok('mixed team → both', R.langFor([1, 3], cfg) === 'both')
ok('english reader → default', R.langFor([3], cfg) === 'en')
ok('unassigned → default', R.langFor([], cfg) === 'en')
ok('spanish + unmarked → both', R.langFor([1, 9], cfg) === 'both')
ok('default mode ignores people', R.langFor([1], { ...cfg, mode: 'default', def: 'en' }) === 'en')
ok('default es', R.langFor([], { ...cfg, def: 'es' }) === 'es')
ok('english first in the name', R.bilingualName('Pre-arrival inspection — 17W 402', 'Inspección previa — 17W 402') === 'Pre-arrival inspection — 17W 402 || Inspección previa — 17W 402')
ok('already bilingual name kept', R.bilingualName('A || B', 'C') === 'A || B')
ok('description spanish first', R.bilingualDescription('Check AC', 'Revisar AC').startsWith('Revisar AC'))
ok('a person cannot be both', R.cleanTaskLang({ es: [5], en: [5] }).en.length === 0)
console.log(`task-lang: ${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
