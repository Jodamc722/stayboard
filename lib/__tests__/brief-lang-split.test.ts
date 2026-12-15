// splitByLang (lib/brief-lang): per-person Spanish Field Run. Fake addresses only.
import assert from 'node:assert/strict'
import { splitByLang } from '../brief-lang'
let n = 0
const t = (name: string, f: () => void) => { f(); n++ }
t('no es list → one English send', () => assert.deepEqual(splitByLang(['a@x.com', 'b@x.com'], 'en', []), [{ lang: 'en', to: ['a@x.com', 'b@x.com'] }]))
t('es people split out, case-insensitive', () => assert.deepEqual(splitByLang(['a@x.com', 'B@x.com', 'c@x.com'], 'en', [' b@X.com ']), [{ lang: 'en', to: ['a@x.com', 'c@x.com'] }, { lang: 'es', to: ['B@x.com'] }]))
t('everyone in es → only a Spanish send', () => assert.deepEqual(splitByLang(['a@x.com'], 'en', ['a@x.com']), [{ lang: 'es', to: ['a@x.com'] }]))
t('market already Spanish → one Spanish send', () => assert.deepEqual(splitByLang(['a@x.com', 'b@x.com'], 'es', ['a@x.com']), [{ lang: 'es', to: ['a@x.com', 'b@x.com'] }]))
t('empty list → nothing', () => assert.deepEqual(splitByLang([], 'en', ['a@x.com']), []))
t('es address not on the list sends nothing extra', () => assert.deepEqual(splitByLang(['a@x.com'], 'en', ['z@x.com']), [{ lang: 'en', to: ['a@x.com'] }]))
console.log(`brief-lang-split: ${n} passed`)
