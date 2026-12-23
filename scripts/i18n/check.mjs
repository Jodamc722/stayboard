// THE SPANISH CHECK. Every line a team screen can show must have its Spanish in public/i18n. New English with no Spanish
// is listed with its file and line, and the check fails, so a new screen cannot ship half translated.
//   node scripts/i18n/check.mjs            fails on missing lines on team screens
//   node scripts/i18n/check.mjs --todo f   writes the missing lines to f as { "English": "" }, ready to fill in and move
// To add: put "English": "Español" in the part of the app it belongs to (core, field, desks, rest; server for text made
// in lib/ or app/api). Values stay as {0}, {1}. Text that must stay as it is: translate="no" on its element.
import fs from 'node:fs'
import path from 'node:path'
import { root } from './extract-lib.mjs'
import { screenFiles, serverFiles, linesOf, readable } from './scope.mjs'
import { fold } from '../../lib/i18n/text.mjs'
import { PARTS } from '../../lib/i18n/parts.mjs'

const dir = path.join(root, 'public/i18n'), have = new Map(), bad = []
for (const p of PARTS) {
  const d = JSON.parse(fs.readFileSync(path.join(dir, p + '.json'), 'utf8'))
  for (const k in d) {
    have.set(fold(k), p)
    const want = (k.match(/\{\d+\}/g) || []).sort().join()
    for (const v of typeof d[k] === 'string' ? [d[k]] : Object.values(d[k])) if (!v || (v.match(/\{\d+\}/g) || []).sort().join() !== want) bad.push(`${p}.json  ${JSON.stringify(k)} -> ${JSON.stringify(v)}`)
  }
}
const missing = new Map(), files = screenFiles()
let total = 0
for (const part in files) for (const f of files[part]) if (!f.startsWith('lib/')) for (const x of linesOf(f)) { total++; const k = fold(x.k); if (!have.has(k) && !missing.has(k)) missing.set(k, { ...x, f, part }) }
let server = 0
for (const f of serverFiles()) for (const x of linesOf(f)) if (readable(x.k) && !have.has(fold(x.k))) server++

const i = process.argv.indexOf('--todo')
if (i > 0) fs.writeFileSync(process.argv[i + 1], JSON.stringify(Object.fromEntries([...missing.values()].map(m => [m.k, ''])), null, 1))
if (bad.length) console.log(`Spanish that lost or gained a value like {0}, or is empty (${bad.length}):\n` + bad.slice(0, 40).join('\n'))
if (missing.size) {
  console.log(`\n${missing.size} line(s) on team screens have no Spanish yet. Add them to public/i18n (see scripts/i18n/check.mjs):`)
  for (const m of [...missing.values()].slice(0, 80)) console.log(`  ${m.f}:${m.line}  [${m.part}.json]  ${JSON.stringify(m.k)}`)
}
console.log(`\nSpanish: ${have.size} entries, ${total} lines on team screens checked, ${missing.size} missing. (${server} server lines are left in English on purpose or not yet read; those do not fail.)`)
if (bad.length || missing.size) process.exit(1)
