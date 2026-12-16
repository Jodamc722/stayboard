// node lib/eve/__tests__/handoff-rules.test.mjs
//
// EVE AS CHIEF OF STAFF (Jon, 2026-12-09): desk_handoff's lanes, the desk row it writes, and the line she says.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const R = await import('../handoff-rules.ts')
const { LANES, LANE_KEYS, laneOf, shapeHandoff, handoffLine, doneLine, lanesForPrompt } = R

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) pass++; else { fail++; console.log('  FAIL  ' + name + (extra ? '  ' + extra : '')) } }

console.log('\nevery lane is a desk agent (lib/agent-desk.ts DESK_AGENTS), and the other way round')
{
  const src = readFileSync(join(here, '..', '..', 'agent-desk.ts'), 'utf8')
  const desk = Array.from(src.matchAll(/\{\s*key:\s*'([a-z]+)',\s*name:/g)).map(m => m[1]).filter(k => k !== 'eve')
  for (const k of LANE_KEYS) ok(`lane ${k} is on the desk`, k === 'jon' || desk.includes(k))
  for (const k of desk) ok(`desk agent ${k} has a lane`, LANE_KEYS.includes(k))
  ok('every lane has an area on the desk', LANES.every(l => /'(statements|billables|email|slack|onboarding|guests|ops|revenue|marketing|team|app|other)'/.test(`'${l.area}'`)))
}

console.log('\nBea takes billables off Penny (Jon, 2026-12-16)')
{
  ok('billing lane lands in Billables', laneOf('billing')?.area === 'billables')
  ok('Penny keeps statements', laneOf('money')?.area === 'statements' && !/billable|invoice/.test(laneOf('money').takes))
  ok('Bea takes billables and invoices', /billables/.test(laneOf('billing').takes) && /invoices/.test(laneOf('billing').takes))
  ok('Bea in the prompt', lanesForPrompt().includes('billing (Bea · Billables): billables'))
  const r = shapeHandoff({ agent_key: 'billing', title: 'Clear 1,034 old approved billables' })
  ok('a billing handoff is shaped', r.ok && r.row.agent === 'billing' && r.row.area === 'billables')
}

console.log('\nshapeHandoff')
{
  const r = shapeHandoff({ agent_key: 'Builder', title: '  Fix the tracker close button for Elser 4708  ', detail: 'Jon asked to close it; the button is admin-only.', priority: 'now', link: 'https://lighthouse-stay.vercel.app/tasks' }, { askedBy: 'Jon', where: 'Slack <#C1>' })
  ok('valid handoff', r.ok)
  ok('agent key lower-cased', r.row.agent === 'builder')
  ok('state next, source eve_slack (not the Chief of Staff agent\'s eve)', r.row.state === 'next' && r.row.source === 'eve_slack')
  ok('title trimmed', r.row.title === 'Fix the tracker close button for Elser 4708')
  ok('priority kept', r.row.priority === 'now')
  ok('area from the lane', r.row.area === 'app')
  ok('detail names who asked and where', /Asked by Jon in Slack <#C1>, handed over by Eve/.test(r.row.detail))
  ok('https link kept', r.row.link === 'https://lighthouse-stay.vercel.app/tasks')
  ok('unknown lane refused', !shapeHandoff({ agent_key: 'admin', title: 'Close the tracker item' }).ok)
  ok('empty lane refused', !shapeHandoff({ title: 'Close the tracker item' }).ok)
  ok('too-short title refused', !shapeHandoff({ agent_key: 'data', title: 'fix' }).ok)
  ok('bad priority becomes week', shapeHandoff({ agent_key: 'data', title: 'Check the Eden revenue feed', priority: 'asap' }).row.priority === 'week')
  ok('javascript: link dropped', shapeHandoff({ agent_key: 'data', title: 'Check the Eden revenue feed', link: 'javascript:alert(1)' }).row.link === null)
  ok('http link dropped', shapeHandoff({ agent_key: 'data', title: 'Check the Eden revenue feed', link: 'http://x.com' }).row.link === null)
  ok('long title clipped to 140', shapeHandoff({ agent_key: 'data', title: 'x'.repeat(300) }).row.title.length === 140)
  ok('jon is a lane', shapeHandoff({ agent_key: 'jon', title: 'Approve the $900 AC replacement in Capri 101' }).ok)
}

console.log('\nwhat she says')
{
  ok('handoff line names who and where', /^Customer Service has ".+" now\. You can follow it on Lighthouse → Agents, and I'll post here when it's done\.$/.test(handoffLine('service', 'Refund case for Eden 1102')))
  ok('handoff line never says admin', !/admin/i.test(LANE_KEYS.map(k => handoffLine(k, 't')).join(' ')))
  ok('jon line says his call', /Jon's call/.test(handoffLine('jon', 'x')))
  ok('done line', doneLine('builder', 'Fix the tracker', 'Merged as #191.') === 'Done: "Fix the tracker" (Builder). Merged as #191.')
  ok('done line, no note', doneLine('data', 'Check feed') === 'Done: "Check feed" (Data).')
  ok('prompt lists every lane', LANE_KEYS.every(k => lanesForPrompt().includes(k + ' (')))
  ok('laneOf null for junk', laneOf('nobody') === null)
}

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) process.exit(1)
