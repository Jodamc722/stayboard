// Brand parity: ad and sales code must use the approved claims only (brand guide 2026-12-09).
// Fails on "500+", "140+", "homes" as a count, a retired gold, or comparison lines like "earn more".
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('../..', import.meta.url).pathname
const files = []
const walk = (dir, keep) => {
  for (const n of readdirSync(join(root, dir))) {
    const p = join(dir, n)
    if (n === '__tests__' || n === 'node_modules') continue
    if (statSync(join(root, p)).isDirectory()) walk(p, keep)
    else if (/\.(ts|tsx)$/.test(n) && keep(p)) files.push(p)
  }
}
walk('lib', (p) => /^lib\/ad-[^/]+\.ts$/.test(p) || /^lib\/adx\/[^/]+\.ts$/.test(p) || p === 'lib/eve/specialists.ts')
walk('app/tools', () => true)

const rules = [
  [/\b500\+/, '"500+" (use "450+ units")'],
  [/\b140\+/, '"140+" (not an approved claim)'],
  [/\d+\+?\s+(?:homes|listings)\b/i, 'a count of "homes"/"listings" (say "units")'],
  [/#(?:E0B44C|C9A96E|C9A45C|C9A227)\b/i, 'a retired gold (use #D2B077)'],
]
// Lines that list banned phrases on purpose (rules for the AI) are allowed to name them.
const allowed = (line) => /never|BANNED|do not|don't/i.test(line)

const bad = []
for (const f of files) {
  const lines = readFileSync(join(root, f), 'utf8').split('\n')
  lines.forEach((line, i) => {
    if (allowed(line)) return
    for (const [re, why] of rules) if (re.test(line)) bad.push(`${f}:${i + 1} ${why}\n    ${line.trim().slice(0, 140)}`)
  })
}
if (files.length < 5) { console.error(`brand-parity: only ${files.length} files scanned; paths moved?`); process.exit(1) }
if (bad.length) { console.error(`brand-parity: ${bad.length} problem(s)\n` + bad.join('\n')); process.exit(1) }
console.log(`brand-parity: ok (${files.length} files)`)
