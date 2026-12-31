// Every owner and staff email is Stay navy (Jon 2026-12-11 "cohesive theme across"; Mia's spec
// marketing/email-navy-spec.md): no gold and no Georgia serif in the shared email shells and the brief
// templates. Urgency colours (red, amber, green) are allowed; they always come with a word.
import { readFileSync } from 'node:fs'

const root = new URL('../..', import.meta.url).pathname
const files = [
  'lib/email-brand.ts', 'lib/email-layout.ts', 'lib/owner-welcome-email.ts', 'lib/brief-plan-rules.ts',
  'lib/briefs/ui.ts', 'lib/briefs/field-run.ts', 'lib/briefs/garden-morning.ts', 'lib/briefs/admin-desk.ts', 'lib/briefs/admin-brief-rules.ts',
  'lib/briefs/gm-morning.ts',
]
const GOLD = /#(?:D2B077|8C6D3A|6F5527|8a7440|FFF8E8|E0B44C|C9A96E|C9A45C|C9A227)\b/i
const bad = []
for (const f of files) {
  readFileSync(root + f, 'utf8').split('\n').forEach((line, i) => {
    if (/^\s*\/\//.test(line)) return
    if (GOLD.test(line)) bad.push(`${f}:${i + 1} a gold colour (navy #0A175F is the brand)`)
    if (/Georgia/.test(line)) bad.push(`${f}:${i + 1} Georgia serif (headlines are uppercase Helvetica/Arial)`)
  })
}
// The game-plan email renders navy (the shell carries no import alias, so it loads bare).
const R = await import('../brief-plan-rules.ts')
const html = R.planEmailHtml({ name: 'Miami', dayLabel: 'Fri, Dec 12', forWhom: 'For the Miami team', tiles: [{ label: 'Cleans', value: '12' }],
  note: 'Bring keys back', noteBy: 'Karla', board: { label: 'Live board', href: 'https://lh.test/board' },
  sections: [{ title: 'Cleans', groups: [{ name: 'Ana', meta: '3 cleans', rows: [{ title: 'Unit 1' }] }] }] })
if (!html.includes('bgcolor="#0A175F"')) bad.push('game plan: no navy band')
if (GOLD.test(html)) bad.push('game plan: gold in the rendered email')
if (!html.includes('background:#07185F;color:#fff')) bad.push('game plan: Live board button is not navy with a white label')
for (const b of bad) console.error('  ✗ ' + b)
console.log(`email-navy: ${bad.length ? bad.length + ' failed' : 'all passed'}`)
if (bad.length) process.exit(1)
